from datetime import datetime, timedelta
from io import BytesIO
from types import SimpleNamespace

import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI
from openpyxl import load_workbook
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from app.database import Base, get_db
from app.models import Project, Task, TaskStatus, TaskTimeSession
from app.routers import tasks


@pytest_asyncio.fixture
async def time_api(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as db:
        db.add(Project(id=1, name="<project-name>"))
        db.add_all([
            TaskStatus(id=4, project_id=1, name="К выполнению", sort_order=0),
            TaskStatus(id=1, project_id=1, name="В работе", sort_order=0),
            TaskStatus(id=2, project_id=1, name="Тестирование", sort_order=1),
            TaskStatus(id=3, project_id=1, name="Деплой", sort_order=2),
        ])
        db.add_all([
            Task(id=1, project_id=1, status_id=2, title="<task-title>", estimated_minutes=30),
            Task(id=2, project_id=1, status_id=2, title="<other-task-title>", estimated_minutes=15),
            Task(id=3, project_id=1, status_id=2, title="<task-without-plan>", manual_actual_seconds=120),
            Task(id=4, project_id=1, status_id=4, title="<unstarted-task>", estimated_minutes=20),
        ])
        await db.commit()

    async def db_dependency():
        async with sessions() as db:
            yield db

    monkeypatch.setattr(tasks, "get_settings", lambda: SimpleNamespace(mcp_api_key="<mcp-api-key>", timezone="UTC"))
    events = []
    monkeypatch.setattr(tasks, "broadcast", events.append)
    app = FastAPI()
    app.include_router(tasks.global_router)
    app.include_router(tasks.router)
    app.dependency_overrides[get_db] = db_dependency
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="https://<service-host>",
        headers={"Authorization": "Bearer <mcp-api-key>"},
    ) as client:
        yield client, sessions, events
    await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize(("phase", "source", "target"), [
    ("work", 1, 2),
    ("testing", 2, 3),
    ("work", 1, 3),
    ("testing", 2, 1),
    ("testing", 2, 2),
    ("testing", 1, 2),
])
async def test_manual_time_completion_follows_work_to_testing_transition(time_api, phase, source, target):
    client, sessions, events = time_api
    await client.patch("/api/projects/1/tasks/1", json={"status_id": source})
    await client.post("/api/tasks/1/time/manual/start", json={"phase": phase})
    async with sessions() as db:
        interval = (await db.execute(select(TaskTimeSession))).scalar_one()
        interval.started_at = datetime.utcnow() - timedelta(minutes=2)
        await db.commit()
    paused = await client.post("/api/tasks/1/time/manual/pause")
    assert paused.json()["time_tracking_status"] == "paused"
    events.clear()
    changed = await client.patch("/api/tasks/1/time/status", json={"status_id": target})
    assert changed.status_code == 200
    expected_status = "completed" if (source, target) == (1, 2) else "paused"
    assert changed.json()["time_tracking_status"] == expected_status
    assert changed.json()["actual_seconds"] == paused.json()["actual_seconds"]
    assert changed.json()["manual_time_phase"] is None
    listed = (await client.get("/api/tasks")).json()
    assert next(task for task in listed if task["id"] == 1)["time_tracking_status"] == expected_status
    if source != target:
        assert events[-1]["type"] == "task_changed"
    resumed = await client.post("/api/tasks/1/time/manual/start", json={"phase": "testing"})
    assert resumed.json()["time_tracking_status"] == "running"
    assert resumed.json()["actual_seconds"] >= paused.json()["actual_seconds"]


@pytest.mark.asyncio
async def test_agent_time_phase_is_independent_from_kanban_status(time_api):
    client, _, _ = time_api
    await client.patch("/api/projects/1/tasks/1", json={"status_id": 1})

    testing = await client.post(
        "/api/tasks/1/time/start",
        json={"worker_id": "<testing-worker>", "phase": "testing"},
    )
    work = await client.post(
        "/api/tasks/2/time/start",
        json={"worker_id": "<work-worker>", "phase": "work"},
    )

    assert testing.status_code == 200
    assert testing.json()["phase"] == "testing"
    assert work.status_code == 200
    assert work.json()["phase"] == "work"
    task_one = (await client.get("/api/tasks/1")).json()
    task_two = (await client.get("/api/tasks/2")).json()
    assert task_one["status_id"] == 1
    assert task_one["active_time_phase"] == "testing"
    assert task_two["status_id"] == 2
    assert task_two["active_time_phase"] == "work"


@pytest.mark.asyncio
@pytest.mark.parametrize("pause_before_transition", [False, True])
async def test_work_to_testing_status_switch_completes_time_phase(time_api, pause_before_transition):
    client, sessions, _ = time_api
    changed = await client.patch("/api/projects/1/tasks/1", json={"status_id": 1})
    assert changed.status_code == 200

    started = await client.post(
        "/api/tasks/1/time/start",
        json={"worker_id": "<worker-id>", "phase": "work"},
    )
    assert started.status_code == 200

    if pause_before_transition:
        paused = await client.post(
            "/api/tasks/1/time/pause",
            json={"worker_id": "<worker-id>"},
        )
        assert paused.status_code == 200
        assert paused.json()["time_tracking_status"] == "paused"

    changed = await client.patch("/api/projects/1/tasks/1", json={"status_id": 2})
    assert changed.status_code == 200
    assert changed.json()["time_tracking_status"] == "completed"
    assert changed.json()["manual_time_phase"] is None

    async with sessions() as db:
        intervals = (
            await db.execute(
                select(TaskTimeSession)
                .where(TaskTimeSession.task_id == 1)
                .order_by(TaskTimeSession.started_at.asc(), TaskTimeSession.id.asc())
            )
        ).scalars().all()
        assert [
            (interval.phase, interval.ended_at is None, interval.completed)
            for interval in intervals
        ] == [
            ("work", False, True),
        ]


@pytest.mark.asyncio
@pytest.mark.parametrize(("phase", "expected_status_id"), [("work", 1), ("testing", 2)])
async def test_manual_timer_accumulates_selected_phase_and_blocks_status_until_paused(
    time_api,
    phase,
    expected_status_id,
):
    client, sessions, events = time_api
    client.headers.pop("Authorization")
    started = await client.post("/api/tasks/1/time/manual/start", json={"phase": phase})
    assert started.status_code == 200
    assert started.json()["manual_time_phase"] == phase
    assert started.json()["active_time_phase"] == phase
    assert started.json()["status_id"] == expected_status_id
    assert events[-1]["type"] == ("task_changed" if phase == "work" else "task_time_changed")
    async with sessions() as db:
        interval = (await db.execute(select(TaskTimeSession))).scalar_one()
        interval.started_at = datetime.utcnow() - timedelta(minutes=3)
        await db.commit()
    assert (await client.post("/api/tasks/1/time/manual/start", json={"phase": phase})).status_code == 409
    assert (await client.patch("/api/tasks/1/time/status", json={"status_id": 1})).status_code == 409
    paused = await client.post("/api/tasks/1/time/manual/pause")
    assert paused.status_code == 200
    assert paused.json()["manual_time_phase"] is None
    assert paused.json()["time_tracking_status"] == "paused"
    assert paused.json()[f"{phase}_seconds"] >= 180
    assert paused.json()["actual_seconds"] == paused.json()[f"{phase}_seconds"]
    assert (await client.patch("/api/tasks/1/time/status", json={"status_id": 999})).status_code == 404
    changed = await client.patch("/api/tasks/1/time/status", json={"status_id": 1})
    assert changed.status_code == 200
    assert changed.json()["time_tracking_status"] == "paused"
    assert changed.json()["status_id"] == 1
    if phase == "testing":
        assert events[-1]["type"] == "task_changed"
    resumed = await client.post("/api/tasks/1/time/manual/start", json={"phase": phase})
    assert resumed.json()[f"{phase}_seconds"] >= 180
    assert (await client.get("/api/tasks")).json()[0]["manual_time_phase"] == phase


@pytest.mark.asyncio
async def test_task_text_append_preserves_history_and_replacement_mode(time_api):
    client, _, _ = time_api

    initial = await client.patch(
        "/api/projects/1/tasks/1",
        json={"description": "<old-description>", "result": "<old-result>"},
    )
    assert initial.status_code == 200

    appended = await client.patch(
        "/api/projects/1/tasks/1",
        json={
            "description_append": "<new-input>",
            "result_append": "<new-result>",
        },
    )
    assert appended.status_code == 200
    assert appended.json()["description"] == "<old-description>\n\n<new-input>"
    assert appended.json()["result"] == "<old-result>\n\n<new-result>"

    replaced = await client.patch(
        "/api/projects/1/tasks/1",
        json={"description": "<replacement>", "result": "<replacement-result>"},
    )
    assert replaced.status_code == 200
    assert replaced.json()["description"] == "<replacement>"
    assert replaced.json()["result"] == "<replacement-result>"

    invalid = await client.patch(
        "/api/projects/1/tasks/1",
        json={"description": "<replacement>", "description_append": "<new-input>"},
    )
    assert invalid.status_code == 422


@pytest.mark.asyncio
async def test_time_tracking_status_can_be_changed_manually_without_changing_kanban_status(time_api):
    client, sessions, events = time_api
    paused = await client.patch(
        "/api/tasks/4/time/tracking-status",
        json={"time_tracking_status": "paused"},
    )
    assert paused.status_code == 200
    assert paused.json()["time_tracking_status"] == "paused"
    assert paused.json()["status_id"] == 4

    async with sessions() as db:
        session = (await db.execute(select(TaskTimeSession))).scalar_one()
        assert session.phase == "work"
        assert session.ended_at is not None
        assert session.completed is False

    completed = await client.patch(
        "/api/tasks/4/time/tracking-status",
        json={"time_tracking_status": "completed"},
    )
    assert completed.status_code == 200
    assert completed.json()["time_tracking_status"] == "completed"
    assert completed.json()["status_id"] == 4

    running = await client.patch(
        "/api/tasks/4/time/tracking-status",
        json={"time_tracking_status": "running"},
    )
    assert running.status_code == 200
    assert running.json()["time_tracking_status"] == "running"
    assert running.json()["manual_time_phase"] == "work"
    assert running.json()["status_id"] == 4

    paused_again = await client.patch(
        "/api/tasks/4/time/tracking-status",
        json={"time_tracking_status": "paused"},
    )
    assert paused_again.status_code == 200
    assert paused_again.json()["time_tracking_status"] == "paused"
    assert all(event["type"] == "task_time_changed" for event in events)


@pytest.mark.asyncio
async def test_agent_takes_over_manual_timer_and_cannot_be_stopped_from_manual_controls(time_api):
    client, sessions, _ = time_api
    await client.post("/api/tasks/1/time/manual/start", json={"phase": "work"})
    async with sessions() as db:
        interval = (await db.execute(select(TaskTimeSession))).scalar_one()
        interval.started_at = datetime.utcnow() - timedelta(minutes=2)
        await db.commit()
    response = await client.post("/api/tasks/1/time/start", json={"worker_id": "<worker-id>", "phase": "testing"})
    assert response.status_code == 200
    task = (await client.get("/api/tasks/1")).json()
    assert task["manual_time_phase"] is None
    assert task["work_seconds"] >= 120
    assert task["time_tracking_status"] == "running"
    assert (await client.post("/api/tasks/1/time/manual/pause")).status_code == 409
    assert (await client.post("/api/tasks/1/time/manual/start", json={"phase": "work"})).status_code == 409
    assert (await client.patch("/api/tasks/1/time/status", json={"status_id": 1})).status_code == 409
    assert (await client.post("/api/tasks/1/time/pause", json={"worker_id": "manual:task:1"})).status_code == 422
    await client.post("/api/tasks/1/time/pause", json={"worker_id": "<worker-id>", "completed": True})
    assert (await client.post("/api/tasks/1/time/manual/start", json={"phase": "testing"})).status_code == 200


@pytest.mark.asyncio
@pytest.mark.parametrize(("phase", "status_id", "status_name"), [("work", 1, "В работе"), ("testing", 2, "Тестирование")])
async def test_pause_completion_and_resume_are_independent_of_kanban(time_api, phase, status_id, status_name):
    client, sessions, _ = time_api
    changed = await client.patch("/api/projects/1/tasks/1", json={"status_id": status_id})
    assert changed.status_code == 200
    initial = (await client.get("/api/tasks/1")).json()
    assert initial["time_tracking_status"] is None

    body = {"worker_id": "<worker-id>", "phase": phase}
    started = await client.post("/api/tasks/1/time/start", json=body)
    assert started.status_code == 200
    assert started.json()["time_tracking_status"] == "running"
    async with sessions() as db:
        interval = (await db.execute(select(TaskTimeSession))).scalar_one()
        interval.started_at = datetime.utcnow() - timedelta(minutes=3)
        await db.commit()

    paused = await client.post("/api/tasks/1/time/pause", json={"worker_id": "<worker-id>"})
    assert paused.status_code == 200
    assert paused.json()["time_tracking_status"] == "paused"
    before_finish = (await client.get("/api/tasks/1")).json()
    completed_body = {"worker_id": "<worker-id>", "completed": True}
    finished = await client.post("/api/tasks/1/time/pause", json=completed_body)
    assert finished.json()["time_tracking_status"] == "completed"
    after_finish = (await client.get("/api/tasks/1")).json()
    assert after_finish["status"]["name"] == status_name
    assert after_finish[f"{phase}_seconds"] == before_finish[f"{phase}_seconds"]
    assert after_finish["actual_seconds"] >= 180
    assert finished.json()["ended_at"] == paused.json()["ended_at"]

    repeated = await client.post("/api/tasks/1/time/pause", json={"worker_id": "<worker-id>"})
    assert repeated.json()["time_tracking_status"] == "completed"
    resumed = await client.post("/api/tasks/1/time/start", json=body)
    assert resumed.json()["time_tracking_status"] == "running"
    async with sessions() as db:
        task = (await db.execute(select(Task).options(selectinload(Task.time_sessions)).where(Task.id == 1))).scalar_one()
        assert len(task.time_sessions) == 2
        assert task.time_sessions[0].completed is True
        assert task.time_sessions[1].completed is False
        assert task.actual_seconds >= 180


@pytest.mark.asyncio
async def test_parallel_workers_and_switching_tasks_keep_running_status_and_notify_both_tasks(time_api):
    client, _, events = time_api
    for worker in ("<first-worker>", "<second-worker>"):
        response = await client.post("/api/tasks/1/time/start", json={"worker_id": worker, "phase": "testing"})
        assert response.status_code == 200
    finished = await client.post("/api/tasks/1/time/pause", json={"worker_id": "<second-worker>", "completed": True})
    assert finished.json()["active"] is False
    assert finished.json()["time_tracking_status"] == "running"
    events.clear()
    switched = await client.post("/api/tasks/2/time/start", json={"worker_id": "<first-worker>", "phase": "testing"})
    assert switched.status_code == 200
    assert {event["task_id"] for event in events} == {1, 2}
    first = (await client.get("/api/tasks/1")).json()
    assert first["time_tracking_status"] == "paused"
    assert (await client.get("/api/tasks/2")).json()["time_tracking_status"] == "running"


@pytest.mark.asyncio
@pytest.mark.parametrize("project_id", [None, 1])
async def test_time_status_is_in_list_but_not_exported_to_xlsx(time_api, project_id):
    client, _, _ = time_api
    await client.post("/api/tasks/1/time/start", json={"worker_id": "<worker-id>", "phase": "testing"})
    await client.post("/api/tasks/1/time/pause", json={"worker_id": "<worker-id>", "completed": True})
    url = "/api/tasks" if project_id is None else f"/api/projects/{project_id}/tasks"
    listed = (await client.get(url)).json()
    assert next(task for task in listed if task["id"] == 1)["time_tracking_status"] == "completed"
    exported = await client.post("/api/tasks/time/export/xlsx", json={"task_ids": [1, 2], "project_id": project_id})
    assert exported.status_code == 200
    sheet = load_workbook(BytesIO(exported.content)).active
    headers = [cell.value for cell in sheet[1]]
    assert sheet.cell(2, headers.index("Статус") + 1).value == "Тестирование"
    assert "Статус времени" not in headers
    assert sheet.cell(4, headers.index("План") + 1).value == "45 мин"
    assert sheet.cell(4, headers.index("Факт") + 1).value == "0 мин"
    assert sheet.max_column == (9 if project_id is None else 8)


@pytest.mark.asyncio
async def test_time_deviation_uses_zero_for_missing_plan_and_skips_unstarted_plan(time_api):
    client, _, _ = time_api
    updated = await client.patch(
        "/api/projects/1/tasks/2",
        json={"actual_seconds": 15 * 60},
    )
    assert updated.status_code == 200
    exported = await client.post(
        "/api/tasks/time/export/xlsx",
        json={"task_ids": [1, 2, 3, 4], "project_id": 1},
    )
    assert exported.status_code == 200
    sheet = load_workbook(BytesIO(exported.content)).active
    headers = [cell.value for cell in sheet[1]]
    deviation_column = headers.index("Отклонение") + 1
    rows = {sheet.cell(row, 1).value: row for row in range(2, sheet.max_row)}

    assert sheet.cell(rows[1], deviation_column).value == "−30 мин"
    assert sheet.cell(rows[2], deviation_column).value == "—"
    assert sheet.cell(rows[3], deviation_column).value == "+2 мин"
    assert sheet.cell(rows[4], deviation_column).value == "—"
    assert sheet.cell(sheet.max_row, deviation_column).value == "−28 мин"


@pytest.mark.asyncio
async def test_time_deviation_uses_filtered_period_in_xlsx(time_api):
    client, sessions, _ = time_api
    async with sessions() as db:
        db.add_all([
            TaskTimeSession(
                task_id=1,
                worker_id="<period-worker>",
                phase="work",
                started_at=datetime(2026, 1, 9, 10, 0),
                ended_at=datetime(2026, 1, 9, 10, 20),
                completed=True,
            ),
            TaskTimeSession(
                task_id=1,
                worker_id="<period-worker>",
                phase="testing",
                started_at=datetime(2026, 1, 10, 10, 0),
                ended_at=datetime(2026, 1, 10, 10, 10),
                completed=True,
            ),
        ])
        await db.commit()

    exported = await client.post(
        "/api/tasks/time/export/xlsx",
        json={"task_ids": [1], "project_id": 1, "date_from": "2026-01-10", "date_to": "2026-01-10"},
    )
    assert exported.status_code == 200
    sheet = load_workbook(BytesIO(exported.content)).active
    headers = [cell.value for cell in sheet[1]]
    actual_column = headers.index("Факт") + 1
    deviation_column = headers.index("Отклонение") + 1
    assert sheet.cell(2, actual_column).value == "10 мин"
    assert sheet.cell(2, deviation_column).value == "−20 мин"
    assert sheet.cell(3, actual_column).value == "10 мин"
    assert sheet.cell(3, deviation_column).value == "−20 мин"


@pytest.mark.asyncio
async def test_time_report_slices_task_sessions_to_requested_period(time_api):
    client, sessions, _ = time_api
    async with sessions() as db:
        db.add_all([
            TaskTimeSession(
                task_id=1,
                worker_id="<previous-month-worker>",
                phase="work",
                started_at=datetime(2026, 11, 15, 10, 0),
                ended_at=datetime(2026, 11, 15, 10, 10),
                completed=True,
            ),
            TaskTimeSession(
                task_id=1,
                worker_id="<current-month-worker>",
                phase="work",
                started_at=datetime(2026, 12, 10, 10, 0),
                ended_at=datetime(2026, 12, 10, 10, 10),
                completed=True,
            ),
            TaskTimeSession(
                task_id=1,
                worker_id="<current-month-testing-worker>",
                phase="testing",
                started_at=datetime(2026, 12, 11, 10, 0),
                ended_at=datetime(2026, 12, 11, 10, 5),
                completed=True,
            ),
        ])
        await db.commit()

    report = await client.get(
        "/api/tasks/time/report",
        params={"project_id": 1, "date_from": "2026-12-01", "date_to": "2026-12-28"},
    )
    assert report.status_code == 200
    assert len(report.json()) == 1
    task = report.json()[0]
    assert task["period_work_seconds"] == 10 * 60
    assert task["period_testing_seconds"] == 5 * 60
    assert task["period_actual_seconds"] == 15 * 60


@pytest.mark.asyncio
async def test_time_report_applies_legacy_manual_time_baseline_inside_period(time_api):
    client, sessions, _ = time_api
    async with sessions() as db:
        task = (await db.execute(select(Task).where(Task.id == 1))).scalar_one()
        task.estimated_minutes = 600
        task.manual_work_seconds = 10 * 60 * 60 + 15 * 60
        task.manual_work_session_baseline = 242191
        task.manual_actual_session_baseline = 243271
        db.add_all([
            TaskTimeSession(
                task_id=1,
                worker_id="<baseline-work-worker-one>",
                phase="work",
                started_at=datetime(2026, 12, 2, 14, 9),
                ended_at=datetime(2026, 12, 2, 14, 9) + timedelta(seconds=1880),
                completed=True,
            ),
            TaskTimeSession(
                task_id=1,
                worker_id="<baseline-testing-worker>",
                phase="testing",
                started_at=datetime(2026, 12, 2, 14, 40),
                ended_at=datetime(2026, 12, 2, 14, 40) + timedelta(seconds=1080),
                completed=True,
            ),
            TaskTimeSession(
                task_id=1,
                worker_id="<baseline-work-worker-two>",
                phase="work",
                started_at=datetime(2026, 12, 2, 15, 43),
                ended_at=datetime(2026, 12, 2, 15, 43) + timedelta(seconds=35),
                completed=True,
            ),
            TaskTimeSession(
                task_id=1,
                worker_id="<baseline-work-worker-three>",
                phase="work",
                started_at=datetime(2026, 12, 4, 13, 22),
                ended_at=datetime(2026, 12, 4, 13, 22) + timedelta(seconds=240276),
                completed=True,
            ),
            TaskTimeSession(
                task_id=1,
                worker_id="<period-work-worker>",
                phase="work",
                started_at=datetime(2026, 12, 10, 10, 0),
                ended_at=datetime(2026, 12, 10, 10, 0) + timedelta(seconds=7975),
                completed=True,
            ),
            TaskTimeSession(
                task_id=1,
                worker_id="<period-testing-worker>",
                phase="testing",
                started_at=datetime(2026, 12, 10, 13, 0),
                ended_at=datetime(2026, 12, 10, 13, 0) + timedelta(seconds=1933),
                completed=True,
            ),
        ])
        await db.commit()

    report = await client.get(
        "/api/tasks/time/report",
        params={"project_id": 1, "date_from": "2026-12-01", "date_to": "2026-12-28"},
    )
    assert report.status_code == 200
    task = next(item for item in report.json() if item["id"] == 1)
    assert task["work_seconds"] == 10 * 60 * 60 + 15 * 60 + 7975
    assert task["period_work_seconds"] == 10 * 60 * 60 + 15 * 60 + 7975
    assert task["period_testing_seconds"] == 3013
    assert task["period_actual_seconds"] == 10 * 60 * 60 + 15 * 60 + 7975 + 3013

    exported = await client.post(
        "/api/tasks/time/export/xlsx",
        json={"task_ids": [1], "project_id": 1, "date_from": "2026-12-01", "date_to": "2026-12-28"},
    )
    sheet = load_workbook(BytesIO(exported.content)).active
    headers = [cell.value for cell in sheet[1]]
    row = {header: sheet.cell(2, column + 1).value for column, header in enumerate(headers)}
    assert row["В работе"] == "12 ч 27 мин"
    assert row["Тестирование"] == "50 мин"
    assert row["Факт"] == "13 ч 18 мин"
    assert row["Отклонение"] == "+3 ч 18 мин"

    after_baseline = await client.get(
        "/api/tasks/time/report",
        params={"project_id": 1, "date_from": "2026-12-08", "date_to": "2026-12-28"},
    )
    after_task = next(item for item in after_baseline.json() if item["id"] == 1)
    assert after_task["period_work_seconds"] == 7975
    assert after_task["period_testing_seconds"] == 1933


@pytest.mark.asyncio
async def test_kanban_filters_accept_multiple_values(time_api):
    client, sessions, _ = time_api
    async with sessions() as db:
        task_one = (await db.execute(select(Task).where(Task.id == 1))).scalar_one()
        task_two = (await db.execute(select(Task).where(Task.id == 2))).scalar_one()
        task_one.priority = "low"
        task_one.tags = "alpha"
        task_two.priority = "high"
        task_two.tags = "beta"
        await db.commit()

    params = [
        ("priority", "low"),
        ("priority", "high"),
        ("tags", "alpha"),
        ("tags", "beta"),
    ]
    project_board = await client.get("/api/projects/1/tasks/board", params=params)
    assert project_board.status_code == 200
    assert {task["id"] for task in project_board.json()["tasks"]} == {1, 2}

    global_board = await client.get(
        "/api/kanban",
        params=[("project_id", "1"), ("project_id", "999"), *params],
    )
    assert global_board.status_code == 200
    assert {task["id"] for task in global_board.json()["tasks"]} == {1, 2}

    gantt_export = await client.get("/api/gantt/export/xlsx", params=params + [("project_id", "1")])
    assert gantt_export.status_code == 200
    sheet = load_workbook(BytesIO(gantt_export.content))["Задачи"]
    title_column = [cell.value for cell in sheet[1]].index("Название") + 1
    assert {sheet.cell(row, title_column).value for row in range(2, sheet.max_row + 1)} == {
        "<task-title>",
        "<other-task-title>",
    }


@pytest.mark.asyncio
async def test_global_kanban_filters_return_project_summaries(time_api):
    client, _, _ = time_api

    response = await client.get("/api/kanban/filters")

    assert response.status_code == 200
    assert response.json()["projects"] == [{"id": 1, "name": "<project-name>"}]
