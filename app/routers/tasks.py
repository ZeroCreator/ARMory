import asyncio
from datetime import date, datetime, time, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from pydantic import BaseModel

import io
import hmac
import os
import platform
import subprocess
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.styles.colors import Color
from sqlalchemy import select, update, delete, func, distinct, or_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings, get_settings
from app.auth import get_current_email
from app.database import get_db
from app.events import broadcast
from app.models import (
    Assignee,
    Project,
    Task,
    TaskAssignee,
    TaskAttachment,
    TaskStatus,
    TaskStatusHistory,
    TaskTimeAdjustment,
    TaskTimeSession,
)
from app.routers.collabora import build_collabora_iframe_url
from app.routers.wopi import OFFICE_EXTENSIONS, encode_file_id
from app.storage import StorageBackend, get_storage
from app.schemas import (
    GlobalKanbanColumnCreate,
    GlobalKanbanColumnUpdate,
    KanbanBoardOut,
    KanbanColumnOut,
    KanbanExportOut,
    KanbanFiltersOut,
    KanbanGlobalOut,
    KanbanImportIn,
    KanbanProjectExport,
    KanbanTaskExport,
    KanbanTaskStatusUpdate,
    TaskAttachmentCreate,
    TaskAttachmentOut,
    TaskAttachmentUpdate,
    TaskBulkAttachment,
    TaskBulkAddAttachmentsRequest,
    TaskBulkCreate,
    TaskBulkOut,
    TaskBulkRequest,
    TaskBulkUpdate,
    TaskBulkUpdateRequest,
    TaskCreate,
    TaskOut,
    TaskReorderRequest,
    TaskStatusCreate,
    TaskStatusHistoryOut,
    TaskTimePause,
    TaskManualTimeStart,
    TaskTimeStatusUpdate,
    TaskTimeTrackingStatusUpdate,
    TaskTimeStart,
    TaskTimeStateOut,
    TaskTimeExportRequest,
    TaskTimeReportOut,
    TaskStatusOut,
    TaskStatusReorderRequest,
    TaskStatusUpdate,
    TaskUpdate,
    TaskListTelegramConfig,
)

router = APIRouter(prefix="/api/projects/{project_id}", tags=["tasks"])
global_router = APIRouter(prefix="/api", tags=["kanban"])


class CurrentUserOut(BaseModel):
    email: Optional[str] = None


def _normalize_filter_values(values: Optional[list[str]]) -> list[str]:
    normalized = []
    for value in values or []:
        normalized.extend(part.strip() for part in str(value).split(",") if part.strip())
    return list(dict.fromkeys(normalized))


def _append_task_text(current: Optional[str], addition: Optional[str]) -> Optional[str]:
    if not addition:
        return current
    if not current:
        return addition
    return f"{current}\n\n{addition}"


@global_router.get("/me", response_model=CurrentUserOut)
async def get_current_user(request: Request, db: AsyncSession = Depends(get_db)):
    """Возвращает email авторизованного или настроенного локального исполнителя."""
    settings: Settings = request.app.state.settings
    if settings.auth_required:
        return {"email": get_current_email(request)}

    local_name = " ".join((settings.mcp_local_assignee_name or "").split()).casefold()
    if not local_name:
        return {"email": None}

    result = await db.execute(select(Assignee))
    matches = [
        assignee for assignee in result.scalars().all()
        if " ".join(assignee.name.split()).casefold() == local_name
    ]
    return {"email": matches[0].email if len(matches) == 1 else None}


@global_router.get("/me/debug")
async def debug_current_user(request: Request):
    """Отладочный endpoint: возвращает все потенциальные auth-заголовки."""
    auth_headers = {}
    for key, value in request.headers.items():
        if any(
            x in key.lower()
            for x in ["forwarded", "remote", "auth", "user", "email", "preferred"]
        ):
            auth_headers[key] = value
    return {"headers": auth_headers, "all": dict(request.headers)}


async def _get_project(project_id: int, db: AsyncSession) -> Project:
    result = await db.execute(select(Project).where(Project.id == project_id))
    project = result.scalar_one_or_none()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


async def _get_status(project_id: int, status_id: int, db: AsyncSession) -> TaskStatus:
    result = await db.execute(
        select(TaskStatus).where(TaskStatus.id == status_id, TaskStatus.project_id == project_id)
    )
    status = result.scalar_one_or_none()
    if not status:
        raise HTTPException(status_code=404, detail="Task status not found")
    return status


async def _get_task(project_id: int, task_id: int, db: AsyncSession) -> Task:
    result = await db.execute(
        select(Task)
        .options(
            selectinload(Task.status),
            selectinload(Task.attachments),
            selectinload(Task.assignees),
            selectinload(Task.time_sessions),
            selectinload(Task.time_adjustments),
        )
        .where(Task.id == task_id, Task.project_id == project_id)
    )
    task = result.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


def _extract_assignee_emails(data) -> list[str]:
    """Извлекает список email исполнителей из данных задачи."""
    emails = []
    if getattr(data, "assignee_emails", None):
        emails = [e.strip() for e in data.assignee_emails if e and e.strip()]
    if not emails and getattr(data, "assignee_email", None):
        emails = [data.assignee_email.strip()]
    return emails


async def _apply_task_assignees(task: Task, emails: list[str], db: AsyncSession) -> None:
    """Обновляет исполнителей задачи и legacy-поле assignee_email."""
    normalized = sorted(set(e.lower() for e in emails if e))
    task.assignee_email = normalized[0] if normalized else None

    existing = {a.assignee_email.lower(): a for a in task.assignees}
    to_keep = set()
    for email in normalized:
        if email in existing:
            to_keep.add(email)
        else:
            ta = TaskAssignee(task_id=task.id, assignee_email=email)
            db.add(ta)
            to_keep.add(email)

    for email, ta in existing.items():
        if email not in to_keep:
            await db.delete(ta)


async def _record_status_history(
    db: AsyncSession,
    task_id: int,
    status_id: int,
    entered_at: Optional[datetime] = None,
    previous_status_id: int | None = None,
) -> None:
    """Создать запись о переходе задачи в указанную колонку."""
    completed_time = await _complete_task_time_on_testing(
        db,
        task_id=task_id,
        previous_status_id=previous_status_id,
        status_id=status_id,
    )
    if not completed_time:
        await _close_task_time_sessions(db, task_id=task_id)
    db.add(TaskStatusHistory(
        task_id=task_id,
        status_id=status_id,
        entered_at=entered_at or datetime.utcnow(),
    ))


async def _complete_task_time_on_testing(
    db: AsyncSession,
    *,
    task_id: int,
    previous_status_id: int | None,
    status_id: int,
) -> bool:
    """Завершить учёт времени при переходе задачи из работы в тестирование."""
    if previous_status_id is None or previous_status_id == status_id:
        return False

    statuses_result = await db.execute(
        select(TaskStatus.id, TaskStatus.name).where(
            TaskStatus.id.in_([previous_status_id, status_id])
        )
    )
    status_names = {status_id: name.strip().casefold() for status_id, name in statuses_result.all()}
    work_status_names = {"в работе", "в процессе", "выполняется", "in progress", "doing", "active"}
    testing_status_names = {"тестирование", "testing", "qa"}
    if (
        status_names.get(previous_status_id) not in work_status_names
        or status_names.get(status_id) not in testing_status_names
    ):
        return False

    sessions_result = await db.execute(
        select(TaskTimeSession).where(
            TaskTimeSession.task_id == task_id,
        )
    )
    sessions = sessions_result.scalars().all()
    if not sessions:
        return False

    now = datetime.utcnow()
    for session in sessions:
        if session.ended_at is None:
            session.ended_at = now
        session.completed = True
    return True


async def _close_task_time_sessions(
    db: AsyncSession,
    *,
    task_id: int | None = None,
    worker_id: str | None = None,
    ended_at: datetime | None = None,
) -> int:
    """Закрывает активные интервалы по задаче и/или исполнителю MCP."""
    query = update(TaskTimeSession).where(TaskTimeSession.ended_at.is_(None))
    if task_id is not None:
        query = query.where(TaskTimeSession.task_id == task_id)
    if worker_id is not None:
        query = query.where(TaskTimeSession.worker_id == worker_id)
    result = await db.execute(query.values(ended_at=ended_at or datetime.utcnow()))
    return result.rowcount or 0


def _default_task_time_phase(task: Task) -> str:
    """Определяет этап для запуска времени из общего статуса учёта."""
    active_phase = task.active_time_phase
    if active_phase in {"work", "testing"}:
        return active_phase

    if task.time_sessions:
        latest_session = max(
            task.time_sessions,
            key=lambda session: (session.started_at, session.id or 0),
        )
        if latest_session.phase in {"work", "testing"}:
            return latest_session.phase

    status_name = task.status.name.strip().casefold() if task.status else ""
    return "testing" if status_name in {"тестирование", "testing", "qa"} else "work"


def _as_naive_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _task_time_period_bounds(
    date_from: date | None,
    date_to: date | None,
    timezone_name: str,
) -> tuple[datetime | None, datetime | None]:
    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(status_code=422, detail="Начало периода не может быть позже его окончания")

    reporting_timezone = ZoneInfo(timezone_name)
    period_start = None
    period_end = None
    if date_from is not None:
        period_start = datetime.combine(date_from, time.min, tzinfo=reporting_timezone)
        period_start = period_start.astimezone(timezone.utc).replace(tzinfo=None)
    if date_to is not None:
        period_end = datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=reporting_timezone)
        period_end = period_end.astimezone(timezone.utc).replace(tzinfo=None)
    return period_start, period_end


def _seconds_in_task_time_period(
    started_at: datetime,
    ended_at: datetime | None,
    period_start: datetime | None,
    period_end: datetime | None,
    now: datetime,
) -> int:
    interval_start = _as_naive_utc(started_at)
    interval_end = _as_naive_utc(ended_at or now)
    clipped_start = max(interval_start, period_start) if period_start is not None else interval_start
    clipped_end = min(interval_end, period_end) if period_end is not None else interval_end
    return max(0, int((clipped_end - clipped_start).total_seconds()))


def _manual_time_baseline_in_period(
    sessions: list[TaskTimeSession],
    baseline_seconds: int,
    period_start: datetime | None,
    period_end: datetime | None,
    now: datetime,
    phases: set[str],
) -> bool:
    if baseline_seconds <= 0:
        return False

    remaining = baseline_seconds
    baseline_intervals: list[tuple[datetime, datetime]] = []
    for session in sorted(sessions, key=lambda item: (item.started_at, item.id or 0)):
        if session.phase not in phases:
            continue
        interval_start = _as_naive_utc(session.started_at)
        interval_end = _as_naive_utc(session.ended_at or now)
        duration = max(0, int((interval_end - interval_start).total_seconds()))
        if duration == 0:
            continue
        included_seconds = min(duration, remaining)
        baseline_intervals.append((interval_start, interval_start + timedelta(seconds=included_seconds)))
        remaining -= included_seconds
        if remaining == 0:
            break

    if remaining:
        return False

    return all(
        (period_start is None or interval_start >= period_start)
        and (period_end is None or interval_end <= period_end)
        for interval_start, interval_end in baseline_intervals
    )


def _task_time_period_values(
    task: Task,
    period_start: datetime | None,
    period_end: datetime | None,
    now: datetime,
) -> dict[str, int | bool]:
    values = {"work": 0, "testing": 0, "actual": 0}
    adjustments = {"work": 0, "testing": 0, "actual": 0}
    period_has_time = False

    for session in task.time_sessions:
        if session.phase not in {"work", "testing"}:
            continue
        seconds = _seconds_in_task_time_period(
            session.started_at,
            session.ended_at,
            period_start,
            period_end,
            now,
        )
        if seconds:
            values[session.phase] += seconds
            period_has_time = True

    for adjustment in task.time_adjustments:
        if adjustment.phase not in values:
            continue
        created_at = _as_naive_utc(adjustment.created_at)
        if period_start is not None and created_at < period_start:
            continue
        if period_end is not None and created_at >= period_end:
            continue
        adjustments[adjustment.phase] += adjustment.seconds_delta
        period_has_time = True

    if task.manual_work_seconds is not None and _manual_time_baseline_in_period(
        task.time_sessions,
        task.manual_work_session_baseline,
        period_start,
        period_end,
        now,
        {"work"},
    ):
        adjustments["work"] += task.manual_work_seconds - task.manual_work_session_baseline
        period_has_time = True
    if task.manual_testing_seconds is not None and _manual_time_baseline_in_period(
        task.time_sessions,
        task.manual_testing_session_baseline,
        period_start,
        period_end,
        now,
        {"testing"},
    ):
        adjustments["testing"] += task.manual_testing_seconds - task.manual_testing_session_baseline
        period_has_time = True

    values["work"] += adjustments["work"]
    values["testing"] += adjustments["testing"]
    if task.manual_actual_seconds is not None:
        if _manual_time_baseline_in_period(
            task.time_sessions,
            task.manual_actual_session_baseline,
            period_start,
            period_end,
            now,
            {"work", "testing"},
        ):
            adjustments["actual"] += task.manual_actual_seconds - task.manual_actual_session_baseline
            period_has_time = True
        values["actual"] = (
            values["work"] - adjustments["work"]
            + values["testing"] - adjustments["testing"]
            + adjustments["actual"]
        )
    else:
        values["actual"] = values["work"] + values["testing"] + adjustments["actual"]
    values["has_time"] = period_has_time
    return values


def _require_mcp_time_request(request: Request) -> None:
    """Разрешает управление временем только сервисному MCP-клиенту."""
    settings = get_settings()
    authorization = request.headers.get("authorization", "")
    scheme, _, token = authorization.partition(" ")
    if (
        not settings.mcp_api_key
        or scheme.casefold() != "bearer"
        or not hmac.compare_digest(token.strip(), settings.mcp_api_key)
    ):
        raise HTTPException(status_code=403, detail="MCP service authorization required")


def _task_has_assignee(task: Task, email: str) -> bool:
    """Проверяет, назначен ли указанный email исполнителем задачи."""
    if not email:
        return False
    email_lower = email.lower()
    if task.assignee_email and task.assignee_email.lower() == email_lower:
        return True
    return any(a.assignee_email.lower() == email_lower for a in task.assignees)


def _format_task_assignees(task: Task, assignees_map: dict[str, str]) -> str:
    """Возвращает строку с именами/емейлами исполнителей задачи через запятую."""
    names = []
    for email in task.assignee_emails:
        name = assignees_map.get(email) or email
        if name:
            names.append(name)
    return ", ".join(names) or "—"


# ═══════════════════════════════════════════════════
# Колонки (статусы)
# ═══════════════════════════════════════════════════

@router.get("/task-statuses", response_model=list[TaskStatusOut])
async def list_task_statuses(project_id: int, db: AsyncSession = Depends(get_db)):
    await _get_project(project_id, db)
    result = await db.execute(
        select(TaskStatus)
        .where(TaskStatus.project_id == project_id)
        .order_by(TaskStatus.sort_order.asc(), TaskStatus.created_at.asc())
    )
    return result.scalars().all()


@router.post("/task-statuses", response_model=TaskStatusOut, status_code=201)
async def create_task_status(
    project_id: int,
    data: TaskStatusCreate,
    db: AsyncSession = Depends(get_db),
):
    await _get_project(project_id, db)
    max_order = await db.execute(
        select(TaskStatus.sort_order)
        .where(TaskStatus.project_id == project_id)
        .order_by(TaskStatus.sort_order.desc())
        .limit(1)
    )
    max_val = max_order.scalar_one_or_none() or 0
    status = TaskStatus(
        project_id=project_id,
        name=data.name,
        color=data.color or "#a78bfa",
        sort_order=max_val + 1,
    )
    db.add(status)
    await db.commit()
    await db.refresh(status)
    broadcast({"type": "board_changed", "project_id": project_id})
    return status


@router.patch("/task-statuses/reorder", status_code=204)
async def reorder_task_statuses(
    project_id: int,
    data: TaskStatusReorderRequest,
    db: AsyncSession = Depends(get_db),
):
    await _get_project(project_id, db)
    for idx, status_id in enumerate(data.status_ids):
        await db.execute(
            update(TaskStatus)
            .where(TaskStatus.id == status_id, TaskStatus.project_id == project_id)
            .values(sort_order=idx)
        )
    await db.commit()
    broadcast({"type": "board_changed", "project_id": project_id})
    return None


@router.patch("/task-statuses/{status_id}", response_model=TaskStatusOut)
async def update_task_status(
    project_id: int,
    status_id: int,
    data: TaskStatusUpdate,
    db: AsyncSession = Depends(get_db),
):
    status = await _get_status(project_id, status_id, db)
    if data.name is not None:
        status.name = data.name
    if data.color is not None:
        status.color = data.color
    status.updated_at = datetime.utcnow()
    await db.commit()
    await db.refresh(status)
    broadcast({"type": "board_changed", "project_id": project_id})
    return status


@router.delete("/task-statuses/{status_id}", status_code=204)
async def delete_task_status(
    project_id: int,
    status_id: int,
    db: AsyncSession = Depends(get_db),
):
    status = await _get_status(project_id, status_id, db)
    await db.delete(status)
    await db.commit()
    broadcast({"type": "board_changed", "project_id": project_id})
    return None


# ═══════════════════════════════════════════════════
# Задачи
# ═══════════════════════════════════════════════════

@router.get("/tasks", response_model=list[TaskOut])
async def list_tasks(project_id: int, db: AsyncSession = Depends(get_db)):
    await _get_project(project_id, db)
    result = await db.execute(
        select(Task)
        .options(selectinload(Task.status), selectinload(Task.attachments), selectinload(Task.time_sessions))
        .where(Task.project_id == project_id)
        .order_by(Task.is_closed.asc(), Task.sort_order.asc(), Task.created_at.asc())
    )
    return result.scalars().all()


@router.get("/tasks/board", response_model=KanbanBoardOut)
async def get_kanban_board(
    project_id: int,
    priority: Optional[list[str]] = Query(default=None),
    assignee_email: Optional[list[str]] = Query(default=None),
    list_name: Optional[list[str]] = Query(default=None),
    tags: Optional[list[str]] = Query(default=None),
    created_after: Optional[datetime] = None,
    created_before: Optional[datetime] = None,
    due_after: Optional[datetime] = None,
    due_before: Optional[datetime] = None,
    db: AsyncSession = Depends(get_db),
):
    await _get_project(project_id, db)
    statuses_result = await db.execute(
        select(TaskStatus)
        .where(TaskStatus.project_id == project_id)
        .order_by(TaskStatus.sort_order.asc(), TaskStatus.created_at.asc())
    )
    statuses = statuses_result.scalars().all()

    tasks_query = (
        select(Task)
        .options(selectinload(Task.status), selectinload(Task.attachments), selectinload(Task.time_sessions))
        .where(Task.project_id == project_id)
    )
    priority_values = _normalize_filter_values(priority)
    assignee_values = _normalize_filter_values(assignee_email)
    list_values = _normalize_filter_values(list_name)
    tag_values = _normalize_filter_values(tags)

    if priority_values:
        tasks_query = tasks_query.where(Task.priority.in_(priority_values))
    if assignee_values:
        tasks_query = tasks_query.outerjoin(
            TaskAssignee, Task.id == TaskAssignee.task_id
        ).where(
            or_(
                *[
                    or_(
                        Task.assignee_email.ilike(f"%{value}%"),
                        TaskAssignee.assignee_email.ilike(f"%{value}%"),
                    )
                    for value in assignee_values
                ]
            )
        ).distinct()
    if list_values:
        tasks_query = tasks_query.where(Task.list_name.in_(list_values))
    if tag_values:
        tasks_query = tasks_query.where(
            or_(*[Task.tags.ilike(f"%{value}%") for value in tag_values])
        )
    if created_after is not None:
        tasks_query = tasks_query.where(Task.created_at >= created_after)
    if created_before is not None:
        tasks_query = tasks_query.where(Task.created_at <= created_before)
    if due_after is not None:
        tasks_query = tasks_query.where(Task.due_date >= due_after)
    if due_before is not None:
        tasks_query = tasks_query.where(Task.due_date <= due_before)

    tasks_result = await db.execute(
        tasks_query.order_by(Task.is_closed.asc(), Task.sort_order.asc(), Task.created_at.asc())
    )
    tasks = tasks_result.scalars().all()

    return KanbanBoardOut(statuses=statuses, tasks=tasks)


@router.get("/kanban/filters", response_model=KanbanFiltersOut)
async def project_kanban_filters(project_id: int, db: AsyncSession = Depends(get_db)):
    """Доступные значения фильтров для kanban проекта."""
    project = await _get_project(project_id, db)

    priorities_result = await db.execute(
        select(distinct(Task.priority))
        .where(Task.priority.isnot(None), Task.project_id == project_id)
    )
    priorities = [p[0] for p in priorities_result.fetchall() if p[0]]

    assignees_result = await db.execute(select(Assignee).order_by(Assignee.name.asc()))
    assignees = assignees_result.scalars().all()

    tags_result = await db.execute(
        select(Task.tags).where(Task.tags.isnot(None), Task.project_id == project_id)
    )
    tag_set = set()
    for (tags_str,) in tags_result.fetchall():
        for tag in tags_str.split(","):
            tag = tag.strip()
            if tag:
                tag_set.add(tag)

    list_names_result = await db.execute(
        select(distinct(Task.list_name))
        .where(Task.list_name.isnot(None), Task.project_id == project_id)
    )
    list_names = [ln[0] for ln in list_names_result.fetchall() if ln[0]]

    return KanbanFiltersOut(
        projects=[{"id": project.id, "name": project.name}],
        priorities=sorted(priorities),
        assignees=assignees,
        tags=sorted(tag_set),
        list_names=sorted(list_names),
    )


@router.post("/tasks", response_model=TaskOut, status_code=201)
async def create_task(
    project_id: int,
    data: TaskCreate,
    db: AsyncSession = Depends(get_db),
):
    await _get_project(project_id, db)
    await _get_status(project_id, data.status_id, db)

    max_order = await db.execute(
        select(Task.sort_order)
        .where(Task.project_id == project_id, Task.status_id == data.status_id)
        .order_by(Task.sort_order.desc())
        .limit(1)
    )
    max_val = max_order.scalar_one_or_none() or 0

    task = Task(
        project_id=project_id,
        status_id=data.status_id,
        title=data.title or "",
        description=data.description,
        priority=data.priority or "medium",
        is_closed=data.is_closed or False,
        start_date=data.start_date,
        due_date=None if data.is_closed else data.due_date,
        assignee_email=None,
        tags=data.tags,
        list_name=data.list_name,
        result=data.result,
        estimated_minutes=data.estimated_minutes,
        sort_order=max_val + 1,
        time_sessions=[],
    )
    db.add(task)
    await db.flush()
    await db.refresh(task)

    await _record_status_history(db, task.id, task.status_id, entered_at=task.created_at)

    assignee_emails = _extract_assignee_emails(data)
    await _apply_task_assignees(task, assignee_emails, db)

    await db.commit()
    await db.refresh(task, attribute_names=["status", "attachments", "assignees", "time_sessions"])
    broadcast({"type": "task_changed", "project_id": project_id, "task_id": task.id, "status_id": task.status_id})
    return task


async def _get_or_create_todo_status(project_id: int, db: AsyncSession) -> TaskStatus:
    """Найти или создать статус 'К выполнению' в проекте."""
    result = await db.execute(
        select(TaskStatus)
        .where(TaskStatus.project_id == project_id, TaskStatus.name == "К выполнению")
    )
    status = result.scalar_one_or_none()
    if status:
        return status

    max_order = await db.execute(
        select(TaskStatus.sort_order)
        .where(TaskStatus.project_id == project_id)
        .order_by(TaskStatus.sort_order.desc())
        .limit(1)
    )
    max_val = max_order.scalar_one_or_none() or 0
    status = TaskStatus(
        project_id=project_id,
        name="К выполнению",
        color="#a78bfa",
        sort_order=max_val + 1,
    )
    db.add(status)
    await db.flush()
    await db.refresh(status)
    return status


async def _bulk_create_tasks(
    project_id: int,
    tasks_data: list[TaskBulkCreate],
    attachments_data: list[TaskBulkAttachment],
    db: AsyncSession,
) -> list[Task]:
    """Создать несколько задач. Если статус не указан — используется 'К выполнению'."""
    default_status = await _get_or_create_todo_status(project_id, db)

    # Определяем status_id для каждой задачи и считаем max_order внутри каждого статуса
    status_ids = []
    for task_data in tasks_data:
        status_id = task_data.status_id
        if status_id:
            await _get_status(project_id, status_id, db)
        else:
            status_id = default_status.id
        status_ids.append(status_id)

    max_orders: dict[int, int] = {}
    for status_id in set(status_ids):
        max_order_result = await db.execute(
            select(Task.sort_order)
            .where(Task.project_id == project_id, Task.status_id == status_id)
            .order_by(Task.sort_order.desc())
            .limit(1)
        )
        max_orders[status_id] = max_order_result.scalar_one_or_none() or 0

    created_tasks: list[Task] = []
    for idx, task_data in enumerate(tasks_data):
        status_id = status_ids[idx]
        max_orders[status_id] += 1
        task = Task(
            project_id=project_id,
            status_id=status_id,
            title=task_data.title or "",
            description=task_data.description,
            priority=task_data.priority or "medium",
            is_closed=False,
            start_date=task_data.start_date,
            due_date=task_data.due_date,
            assignee_email=None,
            tags=task_data.tags,
            list_name=task_data.list_name,
            estimated_minutes=task_data.estimated_minutes,
            sort_order=max_orders[status_id],
            assignees=[],
            time_sessions=[],
        )
        db.add(task)
        created_tasks.append(task)

    await db.flush()

    for task in created_tasks:
        await _record_status_history(db, task.id, task.status_id, entered_at=task.created_at)

    for task, task_data in zip(created_tasks, tasks_data):
        assignee_emails = _extract_assignee_emails(task_data)
        await _apply_task_assignees(task, assignee_emails, db)
        for attachment_data in attachments_data:
            attachment = TaskAttachment(
                task_id=task.id,
                attachment_type=attachment_data.attachment_type,
                title=attachment_data.title,
                url=attachment_data.url,
                file_path=attachment_data.file_path,
            )
            db.add(attachment)

    await db.commit()

    for task in created_tasks:
        await db.refresh(task, attribute_names=["status", "attachments", "assignees", "time_sessions"])

    return created_tasks


@router.post("/tasks/bulk", response_model=TaskBulkOut, status_code=201)
async def create_tasks_bulk(
    project_id: int,
    data: TaskBulkRequest,
    db: AsyncSession = Depends(get_db),
):
    """Массовое создание задач в проекте в колонке 'К выполнению'."""
    await _get_project(project_id, db)
    if not data.tasks:
        raise HTTPException(status_code=400, detail="No tasks provided")

    created = await _bulk_create_tasks(project_id, data.tasks, data.attachments, db)
    broadcast({"type": "board_changed", "project_id": project_id})
    return TaskBulkOut(created=created, count=len(created))


@global_router.post("/kanban/tasks/bulk", response_model=TaskBulkOut, status_code=201)
async def create_tasks_bulk_global(
    data: TaskBulkRequest,
    db: AsyncSession = Depends(get_db),
):
    """Массовое создание задач в общем kanban. Каждая задача должна содержать project_id."""
    if not data.tasks:
        raise HTTPException(status_code=400, detail="No tasks provided")

    # Сгруппировать задачи по проектам и проверить существование проектов.
    tasks_by_project: dict[int, list[TaskBulkCreate]] = {}
    for task_data in data.tasks:
        if not task_data.project_id:
            raise HTTPException(status_code=400, detail="Each task must have project_id")
        tasks_by_project.setdefault(task_data.project_id, []).append(task_data)

    for pid in tasks_by_project:
        await _get_project(pid, db)

    created: list[Task] = []
    for project_id, project_tasks in tasks_by_project.items():
        project_created = await _bulk_create_tasks(project_id, project_tasks, data.attachments, db)
        created.extend(project_created)

    broadcast({"type": "board_changed", "global": True})
    return TaskBulkOut(created=created, count=len(created))


@global_router.post("/tasks/attachments/upload", response_model=TaskAttachmentOut, status_code=201)
async def upload_global_attachment_file(
    title: Optional[str] = Form(None),
    file: UploadFile = File(...),
):
    """Загрузить файл для последующего массового прикрепления к задачам (глобально)."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="File name is required")

    uploads_dir = _task_uploads_dir()
    ext = Path(file.filename).suffix
    unique_name = f"{uuid.uuid4().hex}{ext}"
    file_path = uploads_dir / unique_name

    await asyncio.to_thread(_save_uploaded_file, file.file, file_path)

    rel_path = f"tasks/{unique_name}"
    return TaskAttachmentOut(
        id=0,
        task_id=0,
        attachment_type="file",
        title=title or file.filename,
        file_path=rel_path,
        created_at=datetime.utcnow(),
    )


@global_router.post("/tasks/attachments/bulk", status_code=204)
async def add_attachments_to_selected_tasks_global(
    data: TaskBulkAddAttachmentsRequest,
    db: AsyncSession = Depends(get_db),
):
    """Добавить общие вложения к выбранным задачам (глобально, задачи из разных проектов)."""
    if not data.task_ids:
        raise HTTPException(status_code=400, detail="No task IDs provided")
    if not data.attachments:
        raise HTTPException(status_code=400, detail="No attachments provided")

    tasks_result = await db.execute(
        select(Task).where(Task.id.in_(data.task_ids))
    )
    tasks = tasks_result.scalars().all()
    found_ids = {t.id for t in tasks}
    missing = set(data.task_ids) - found_ids
    if missing:
        raise HTTPException(status_code=404, detail=f"Tasks not found: {sorted(missing)}")

    for task in tasks:
        for attachment_data in data.attachments:
            attachment = TaskAttachment(
                task_id=task.id,
                attachment_type=attachment_data.attachment_type,
                title=attachment_data.title,
                url=attachment_data.url,
                file_path=attachment_data.file_path,
            )
            db.add(attachment)

    await db.commit()
    for task in tasks:
        broadcast({"type": "task_changed", "project_id": task.project_id, "task_id": task.id, "status_id": task.status_id})
    return None


@global_router.get("/tasks", response_model=list[TaskOut])
async def list_tasks_global(
    project_id: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
):
    """Список всех задач (с возможностью фильтрации по проекту)."""
    query = select(Task).options(selectinload(Task.status), selectinload(Task.attachments), selectinload(Task.time_sessions))
    if project_id is not None:
        await _get_project(project_id, db)
        query = query.where(Task.project_id == project_id)
    result = await db.execute(query.order_by(Task.is_closed.asc(), Task.created_at.asc()))
    return result.scalars().all()


@global_router.get("/tasks/time/report", response_model=list[TaskTimeReportOut])
async def list_task_time_report(
    project_id: Optional[int] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
):
    if date_from is None and date_to is None:
        raise HTTPException(status_code=422, detail="Укажите хотя бы одну границу периода")
    settings = get_settings()
    period_start, period_end = _task_time_period_bounds(date_from, date_to, settings.timezone)
    query = select(Task).options(
        selectinload(Task.status),
        selectinload(Task.attachments),
        selectinload(Task.time_sessions),
        selectinload(Task.time_adjustments),
    )
    if project_id is not None:
        await _get_project(project_id, db)
        query = query.where(Task.project_id == project_id)
    result = await db.execute(query.order_by(Task.is_closed.asc(), Task.created_at.asc()))
    now = datetime.utcnow()
    report_tasks = []
    for task in result.scalars().all():
        period_values = _task_time_period_values(task, period_start, period_end, now)
        if not period_values["has_time"]:
            continue
        task_data = TaskOut.model_validate(task).model_dump()
        report_tasks.append(TaskTimeReportOut(
            **task_data,
            period_work_seconds=period_values["work"],
            period_testing_seconds=period_values["testing"],
            period_actual_seconds=period_values["actual"],
            period_has_time=period_values["has_time"],
        ))
    return report_tasks


@global_router.get("/tasks/{task_id}", response_model=TaskOut)
async def get_task_global(task_id: int, db: AsyncSession = Depends(get_db)):
    """Получить задачу по глобальному ID (без указания проекта)."""
    result = await db.execute(
        select(Task)
        .options(selectinload(Task.status), selectinload(Task.attachments), selectinload(Task.time_sessions))
        .where(Task.id == task_id)
    )
    task = result.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@global_router.post("/tasks/{task_id}/time/start", response_model=TaskTimeStateOut)
async def start_task_time(
    task_id: int,
    data: TaskTimeStart,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Начинает активный интервал агента и закрывает его предыдущую активную задачу."""
    _require_mcp_time_request(request)
    if data.worker_id.startswith("manual:"):
        raise HTTPException(status_code=422, detail="Reserved worker identifier")
    await db.execute(update(Task).where(Task.id == task_id).values(updated_at=Task.updated_at))
    result = await db.execute(
        select(Task)
        .where(Task.id == task_id)
    )
    task = result.scalar_one_or_none()
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    if task.is_closed:
        raise HTTPException(status_code=409, detail="Closed tasks cannot track time")
    active_result = await db.execute(
        select(TaskTimeSession).where(
            TaskTimeSession.worker_id == data.worker_id,
            TaskTimeSession.ended_at.is_(None),
        )
    )
    active_session = active_result.scalar_one_or_none()
    if active_session and active_session.task_id == task_id and active_session.phase == data.phase:
        return TaskTimeStateOut(
            active=True,
            time_tracking_status="running",
            task_id=active_session.task_id,
            phase=active_session.phase,
            started_at=active_session.started_at,
        )

    previous_task = await db.get(Task, active_session.task_id) if active_session else None
    now = datetime.utcnow()
    await _close_task_time_sessions(db, task_id=task_id, worker_id=f"manual:task:{task_id}", ended_at=now)
    await _close_task_time_sessions(db, worker_id=data.worker_id, ended_at=now)
    time_session = TaskTimeSession(
        task_id=task_id,
        worker_id=data.worker_id,
        phase=data.phase,
        started_at=now,
    )
    db.add(time_session)
    await db.commit()
    await db.refresh(time_session)
    if previous_task is not None and previous_task.id != task_id:
        broadcast({"type": "task_time_changed", "project_id": previous_task.project_id, "task_id": previous_task.id})
    broadcast({"type": "task_time_changed", "project_id": task.project_id, "task_id": task_id})
    return TaskTimeStateOut(
        active=True,
        time_tracking_status="running",
        task_id=task_id,
        phase=data.phase,
        started_at=time_session.started_at,
    )


@global_router.post("/tasks/{task_id}/time/pause", response_model=TaskTimeStateOut)
async def pause_task_time(
    task_id: int,
    data: TaskTimePause,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Сохраняет паузу или явное завершение последнего интервала агента."""
    _require_mcp_time_request(request)
    if data.worker_id.startswith("manual:"):
        raise HTTPException(status_code=422, detail="Reserved worker identifier")
    active_result = await db.execute(
        select(TaskTimeSession)
        .where(
            TaskTimeSession.task_id == task_id,
            TaskTimeSession.worker_id == data.worker_id,
        )
        .order_by(TaskTimeSession.started_at.desc(), TaskTimeSession.id.desc())
        .limit(1)
    )
    time_session = active_result.scalar_one_or_none()
    task = await db.get(Task, task_id)
    if time_session is None:
        return TaskTimeStateOut(active=False, time_tracking_status=task.time_tracking_status if task else None)

    changed = time_session.ended_at is None or (data.completed and not time_session.completed)
    if changed:
        time_session.ended_at = time_session.ended_at or datetime.utcnow()
        time_session.completed = data.completed
        await db.commit()
    if task is not None:
        await db.refresh(task, attribute_names=["time_sessions"])
        if changed:
            broadcast({"type": "task_time_changed", "project_id": task.project_id, "task_id": task_id})
    return TaskTimeStateOut(
        active=False,
        time_tracking_status=task.time_tracking_status if task else None,
        task_id=task_id,
        phase=time_session.phase,
        started_at=time_session.started_at,
        ended_at=time_session.ended_at,
    )


async def _get_time_control_task(task_id: int, db: AsyncSession) -> Task:
    """Блокирует запись задачи перед проверкой и изменением учёта времени."""
    await db.execute(update(Task).where(Task.id == task_id).values(updated_at=Task.updated_at))
    result = await db.execute(select(Task).options(
        selectinload(Task.status),
        selectinload(Task.attachments),
        selectinload(Task.time_sessions),
        selectinload(Task.time_adjustments),
    ).where(Task.id == task_id))
    task = result.scalar_one_or_none()
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@global_router.post("/tasks/{task_id}/time/manual/start", response_model=TaskOut)
async def start_manual_task_time(task_id: int, data: TaskManualTimeStart, db: AsyncSession = Depends(get_db)):
    """Запускает ручной таймер и переводит задачу в работу для соответствующей фазы."""
    task = await _get_time_control_task(task_id, db)
    if task.is_closed:
        raise HTTPException(status_code=409, detail="Closed tasks cannot track time")
    if task.time_tracking_status == "running":
        raise HTTPException(status_code=409, detail="ручной таймер не доступен")

    status_changed = False
    if data.phase == "work":
        statuses_result = await db.execute(
            select(TaskStatus).where(TaskStatus.project_id == task.project_id)
        )
        work_status_names = {"в работе", "в процессе", "выполняется", "in progress", "doing", "active"}
        work_status = next(
            (
                status for status in statuses_result.scalars().all()
                if status.name.strip().casefold() in work_status_names
            ),
            None,
        )
        if work_status and task.status_id != work_status.id:
            await _apply_task_update(task, TaskUpdate(status_id=work_status.id), task.project_id, db)
            status_changed = True

    db.add(TaskTimeSession(task_id=task_id, worker_id=f"manual:task:{task_id}", phase=data.phase))
    await db.commit()
    await db.refresh(task, attribute_names=["status", "time_sessions"])
    broadcast({
        "type": "task_changed" if status_changed else "task_time_changed",
        "project_id": task.project_id,
        "task_id": task_id,
        "status_id": task.status_id,
    })
    return task


@global_router.post("/tasks/{task_id}/time/manual/pause", response_model=TaskOut)
async def pause_manual_task_time(task_id: int, db: AsyncSession = Depends(get_db)):
    """Останавливает ручной таймер, не затрагивая интервалы агента."""
    task = await _get_time_control_task(task_id, db)
    if any(session.ended_at is None and session.worker_id != f"manual:task:{task_id}"
           for session in task.time_sessions):
        raise HTTPException(status_code=409, detail="ручной таймер не доступен")
    changed = await _close_task_time_sessions(db, task_id=task_id, worker_id=f"manual:task:{task_id}")
    await db.commit()
    await db.refresh(task, attribute_names=["time_sessions"])
    if changed:
        broadcast({"type": "task_time_changed", "project_id": task.project_id, "task_id": task_id})
    return task


@global_router.patch("/tasks/{task_id}/time/tracking-status", response_model=TaskOut)
async def update_time_tracking_status(
    task_id: int,
    data: TaskTimeTrackingStatusUpdate,
    db: AsyncSession = Depends(get_db),
):
    """Вручную меняет статус учёта времени и сохраняет его в интервалах задачи."""
    task = await _get_time_control_task(task_id, db)
    if data.time_tracking_status == task.time_tracking_status:
        return task
    if data.time_tracking_status == "running":
        if task.is_closed:
            raise HTTPException(status_code=409, detail="Closed tasks cannot track time")
        phase = data.phase or _default_task_time_phase(task)
        db.add(TaskTimeSession(
            task_id=task_id,
            worker_id=f"manual:task:{task_id}",
            phase=phase,
        ))
    else:
        now = datetime.utcnow()
        active_sessions = [session for session in task.time_sessions if session.ended_at is None]
        if active_sessions:
            for session in active_sessions:
                session.ended_at = now
                session.completed = data.time_tracking_status == "completed"
        else:
            latest_session = max(
                task.time_sessions,
                key=lambda session: (session.ended_at, session.started_at, session.id or 0),
                default=None,
            )
            if latest_session is not None:
                latest_session.completed = data.time_tracking_status == "completed"
            else:
                db.add(TaskTimeSession(
                    task_id=task_id,
                    worker_id=f"manual:task:{task_id}",
                    phase=data.phase or _default_task_time_phase(task),
                    started_at=now,
                    ended_at=now,
                    completed=data.time_tracking_status == "completed",
                ))

    await db.commit()
    await db.refresh(task, attribute_names=["status", "time_sessions"])
    broadcast({"type": "task_time_changed", "project_id": task.project_id, "task_id": task_id})
    return task


@global_router.patch("/tasks/{task_id}/time/status", response_model=TaskOut)
async def update_time_task_status(task_id: int, data: TaskTimeStatusUpdate, db: AsyncSession = Depends(get_db)):
    """Меняет колонку Kanban независимо от этапа и состояния учёта времени."""
    task = await _get_time_control_task(task_id, db)
    if task.time_tracking_status == "running":
        raise HTTPException(status_code=409, detail="ручной таймер не доступен")
    await _get_status(task.project_id, data.status_id, db)
    if task.status_id != data.status_id:
        await _apply_task_update(task, TaskUpdate(status_id=data.status_id), task.project_id, db)
        await db.commit()
        await db.refresh(task, attribute_names=["status", "time_sessions"])
        broadcast({"type": "task_changed", "project_id": task.project_id, "task_id": task_id, "status_id": task.status_id})
    return task


@router.patch("/tasks/reorder", status_code=204)
async def reorder_tasks(
    project_id: int,
    data: TaskReorderRequest,
    db: AsyncSession = Depends(get_db),
):
    await _get_project(project_id, db)
    await _get_status(project_id, data.status_id, db)

    old_statuses_result = await db.execute(
        select(Task.id, Task.status_id)
        .where(Task.id.in_(data.task_ids), Task.project_id == project_id)
    )
    old_statuses = {row.id: row.status_id for row in old_statuses_result.all()}

    for idx, task_id in enumerate(data.task_ids):
        await db.execute(
            update(Task)
            .where(Task.id == task_id, Task.project_id == project_id)
            .values(status_id=data.status_id, sort_order=idx)
        )
        old_status_id = old_statuses.get(task_id)
        if old_status_id != data.status_id:
            await _record_status_history(
                db,
                task_id,
                data.status_id,
                previous_status_id=old_status_id,
            )

    await db.commit()
    broadcast({"type": "board_changed", "project_id": project_id})
    return None


@router.get("/task-status-history")
async def get_task_status_history(
    project_id: int,
    task_ids: str = '',
    db: AsyncSession = Depends(get_db),
):
    """Получить историю переходов задач по колонкам."""
    await _get_project(project_id, db)
    ids = [int(x) for x in task_ids.split(',') if x.strip().isdigit()] if task_ids else []
    if not ids:
        return {"items": []}
    query = (
        select(TaskStatusHistory, TaskStatus.name)
        .join(TaskStatus, TaskStatusHistory.status_id == TaskStatus.id)
        .where(TaskStatusHistory.task_id.in_(ids))
        .order_by(TaskStatusHistory.entered_at.asc())
    )
    result = await db.execute(query)
    items = [
        TaskStatusHistoryOut(
            id=history.id,
            task_id=history.task_id,
            status_id=history.status_id,
            status_name=status_name,
            entered_at=history.entered_at,
        )
        for history, status_name in result.all()
    ]
    return {"items": items}


@router.get("/tasks/{task_id}", response_model=TaskOut)
async def get_task(
    project_id: int,
    task_id: int,
    db: AsyncSession = Depends(get_db),
):
    return await _get_task(project_id, task_id, db)


async def _apply_task_update(
    task: Task,
    data: TaskUpdate,
    project_id: int,
    db: AsyncSession,
) -> bool:
    """Применить поля TaskUpdate к одной задаче. Возвращает True, если статус изменился."""
    update_data = data.model_dump(exclude_unset=True)
    status_changed = False
    previous_status_id = task.status_id

    if "status_id" in update_data:
        await _get_status(project_id, update_data["status_id"], db)
        if task.status_id != update_data["status_id"]:
            task.status_id = update_data["status_id"]
            status_changed = True

    if "title" in update_data:
        task.title = update_data["title"] or ""
    if "priority" in update_data:
        task.priority = update_data["priority"]
    if "description" in update_data:
        task.description = update_data["description"]
    if "description_append" in update_data:
        task.description = _append_task_text(task.description, update_data["description_append"])
    if "start_date" in update_data:
        task.start_date = update_data["start_date"]
    if "due_date" in update_data:
        task.due_date = update_data["due_date"]
    if "assignee_emails" in update_data or "assignee_email" in update_data:
        emails = _extract_assignee_emails(data)
        await _apply_task_assignees(task, emails, db)
    if "tags" in update_data:
        task.tags = update_data["tags"]
    if "list_name" in update_data:
        task.list_name = update_data["list_name"]
    if "result" in update_data:
        task.result = update_data["result"]
    if "result_append" in update_data:
        task.result = _append_task_text(task.result, update_data["result_append"])
    if "estimated_minutes" in update_data:
        task.estimated_minutes = update_data["estimated_minutes"]
    has_phase_time_update = "work_seconds" in update_data or "testing_seconds" in update_data
    if has_phase_time_update or "actual_seconds" in update_data:
        current_work_seconds = task.work_seconds
        current_testing_seconds = task.testing_seconds
        target_work_seconds = update_data.get("work_seconds", current_work_seconds)
        target_testing_seconds = update_data.get("testing_seconds", current_testing_seconds)
        adjustment_created_at = datetime.utcnow()

        if "work_seconds" in update_data:
            _record_task_time_adjustment(
                task,
                db,
                phase="work",
                seconds_delta=target_work_seconds - current_work_seconds,
                created_at=adjustment_created_at,
            )
        if "testing_seconds" in update_data:
            _record_task_time_adjustment(
                task,
                db,
                phase="testing",
                seconds_delta=target_testing_seconds - current_testing_seconds,
                created_at=adjustment_created_at,
            )

        if "actual_seconds" in update_data:
            target_actual_seconds = update_data["actual_seconds"]
        elif has_phase_time_update:
            task.manual_actual_seconds = None
            task.manual_actual_session_baseline = (
                task._tracked_time_for_phase("work") + task._tracked_time_for_phase("testing")
            )
            target_actual_seconds = target_work_seconds + target_testing_seconds
        else:
            target_actual_seconds = None

        if target_actual_seconds is not None:
            _record_task_time_adjustment(
                task,
                db,
                phase="actual",
                seconds_delta=target_actual_seconds - task.actual_seconds,
                created_at=adjustment_created_at,
            )

    if "is_closed" in update_data:
        was_closed = task.is_closed
        task.is_closed = update_data["is_closed"]
        if update_data["is_closed"] and not was_closed:
            await _close_task_time_sessions(db, task_id=task.id)
            task.due_date = None
            max_order = await db.execute(
                select(func.max(Task.sort_order))
                .where(Task.project_id == project_id, Task.status_id == task.status_id)
            )
            task.sort_order = (max_order.scalar_one_or_none() or 0) + 1
        elif not update_data["is_closed"] and was_closed:
            task.sort_order = 0
        elif status_changed:
            await db.execute(
                update(Task)
                .where(
                    Task.project_id == project_id,
                    Task.status_id == task.status_id,
                    Task.id != task.id,
                )
                .values(sort_order=Task.sort_order + 1)
            )
            task.sort_order = 0
    elif status_changed:
        await db.execute(
            update(Task)
            .where(
                Task.project_id == project_id,
                Task.status_id == task.status_id,
                Task.id != task.id,
            )
            .values(sort_order=Task.sort_order + 1)
        )
        task.sort_order = 0

    if status_changed:
        await _record_status_history(
            db,
            task.id,
            task.status_id,
            previous_status_id=previous_status_id,
        )

    task.updated_at = datetime.utcnow()
    return status_changed


def _record_task_time_adjustment(
    task: Task,
    db: AsyncSession,
    *,
    phase: str,
    seconds_delta: int,
    created_at: datetime,
) -> None:
    if not seconds_delta:
        return
    adjustment = TaskTimeAdjustment(
        task_id=task.id,
        phase=phase,
        seconds_delta=seconds_delta,
        created_at=created_at,
    )
    task.time_adjustments.append(adjustment)
    db.add(adjustment)


@router.patch("/tasks/{task_id}", response_model=TaskOut)
async def update_task(
    project_id: int,
    task_id: int,
    data: TaskUpdate,
    db: AsyncSession = Depends(get_db),
):
    task = await _get_task(project_id, task_id, db)
    old_result = task.result
    status_changed = await _apply_task_update(task, data, project_id, db)

    await db.commit()
    await db.refresh(task, attribute_names=["status", "attachments", "assignees", "time_sessions", "time_adjustments"])
    broadcast({"type": "task_changed", "project_id": project_id, "task_id": task.id, "status_id": task.status_id})
    new_result = None
    update_data = data.model_dump(exclude_unset=True)
    if "result" in update_data or "result_append" in update_data:
        new_result = task.result
    if new_result and not old_result:
        broadcast({"type": "task_completed", "project_id": project_id, "task_id": task.id, "message": f"Задача №{task.id} выполнена"})
    return task


@router.patch("/tasks/bulk", status_code=204)
async def update_tasks_bulk(
    project_id: int,
    data: TaskBulkUpdateRequest,
    db: AsyncSession = Depends(get_db),
):
    """Массовое обновление задач проекта."""
    await _get_project(project_id, db)
    if not data.task_ids:
        raise HTTPException(status_code=400, detail="No task IDs provided")

    result = await db.execute(
        select(Task)
        .options(selectinload(Task.assignees))
        .where(Task.project_id == project_id, Task.id.in_(data.task_ids))
    )
    tasks = result.scalars().all()
    found_ids = {t.id for t in tasks}
    missing = set(data.task_ids) - found_ids
    if missing:
        raise HTTPException(status_code=404, detail=f"Tasks not found: {sorted(missing)}")

    for task in tasks:
        await _apply_task_update(task, data.update, project_id, db)

    await db.commit()
    for task in tasks:
        await db.refresh(task)
        broadcast({"type": "task_changed", "project_id": project_id, "task_id": task.id, "status_id": task.status_id})
    return None


@global_router.patch("/tasks/bulk", status_code=204)
async def update_tasks_bulk_global(
    data: TaskBulkUpdateRequest,
    db: AsyncSession = Depends(get_db),
):
    """Массовое обновление задач из общего списка (разные проекты).
    Смена статуса недоступна, т.к. колонки привязаны к проектам."""
    if not data.task_ids:
        raise HTTPException(status_code=400, detail="No task IDs provided")
    if data.update.status_id is not None:
        raise HTTPException(status_code=400, detail="status_id is not allowed in global bulk update")

    result = await db.execute(
        select(Task)
        .options(selectinload(Task.assignees))
        .where(Task.id.in_(data.task_ids))
    )
    tasks = result.scalars().all()
    found_ids = {t.id for t in tasks}
    missing = set(data.task_ids) - found_ids
    if missing:
        raise HTTPException(status_code=404, detail=f"Tasks not found: {sorted(missing)}")

    for task in tasks:
        await _apply_task_update(task, data.update, task.project_id, db)

    await db.commit()
    for task in tasks:
        await db.refresh(task)
        broadcast({"type": "task_changed", "project_id": task.project_id, "task_id": task.id, "status_id": task.status_id})
    return None


@router.delete("/tasks/{task_id}", status_code=204)
async def delete_task(
    project_id: int,
    task_id: int,
    db: AsyncSession = Depends(get_db),
):
    task = await _get_task(project_id, task_id, db)
    status_id = task.status_id
    await db.delete(task)
    await db.commit()
    broadcast({"type": "task_changed", "project_id": project_id, "task_id": task_id, "status_id": status_id, "deleted": True})
    return None


@router.get("/tasks/{task_id}/export", response_model=KanbanTaskExport)
async def export_single_task(
    project_id: int,
    task_id: int,
    db: AsyncSession = Depends(get_db),
):
    """Экспорт одной задачи в формате KanbanTaskExport."""
    task = await _get_task(project_id, task_id, db)
    status = await _get_status(project_id, task.status_id, db)
    return {
        "id": task.id,
        "title": task.title,
        "description": task.description,
        "priority": task.priority,
        "is_closed": bool(task.is_closed),
        "start_date": task.start_date,
        "due_date": task.due_date,
        "assignee_email": task.assignee_email,
        "assignee_emails": task.assignee_emails,
        "tags": task.tags,
        "list_name": task.list_name,
        "result": task.result,
        "estimated_minutes": task.estimated_minutes,
        "sort_order": task.sort_order,
        "status_name": status.name,
        "attachments": [
            {
                "attachment_type": a.attachment_type,
                "title": a.title,
                "url": a.url,
                "file_path": a.file_path,
            }
            for a in task.attachments
        ],
    }


@router.post("/tasks/import", response_model=TaskOut, status_code=201)
async def import_single_task(
    project_id: int,
    data: KanbanTaskExport,
    db: AsyncSession = Depends(get_db),
):
    """Импорт одной задачи. Если ID занят — создаётся задача с новым номером."""
    await _get_project(project_id, db)

    status_result = await db.execute(
        select(TaskStatus).where(
            TaskStatus.project_id == project_id,
            TaskStatus.name == data.status_name,
        )
    )
    status = status_result.scalar_one_or_none()
    if not status:
        max_order = await db.execute(
            select(func.max(TaskStatus.sort_order))
            .where(TaskStatus.project_id == project_id)
        )
        status = TaskStatus(
            project_id=project_id,
            name=data.status_name,
            color="#a78bfa",
            sort_order=(max_order.scalar_one_or_none() or 0) + 1,
        )
        db.add(status)
        await db.flush()
        await db.refresh(status)

    task_id_to_use = data.id
    if task_id_to_use:
        existing_result = await db.execute(
            select(Task).where(Task.project_id == project_id, Task.id == task_id_to_use)
        )
        if existing_result.scalar_one_or_none():
            task_id_to_use = None

    task_kwargs = {
        "project_id": project_id,
        "status_id": status.id,
        "title": data.title,
        "description": data.description,
        "priority": data.priority,
        "is_closed": data.is_closed,
        "start_date": data.start_date,
        "due_date": data.due_date,
        "assignee_email": None,
        "tags": data.tags,
        "list_name": data.list_name,
        "result": data.result,
        "estimated_minutes": data.estimated_minutes,
        "sort_order": data.sort_order,
        "time_sessions": [],
    }
    if task_id_to_use:
        task_kwargs["id"] = task_id_to_use

    task = Task(**task_kwargs)
    db.add(task)
    await db.flush()
    await db.refresh(task)

    emails = _extract_assignee_emails(data)
    await _apply_task_assignees(task, emails, db)

    for attachment_data in data.attachments or []:
        attachment = TaskAttachment(
            task_id=task.id,
            attachment_type=attachment_data.attachment_type,
            title=attachment_data.title,
            url=attachment_data.url,
            file_path=attachment_data.file_path,
        )
        db.add(attachment)

    await db.commit()
    await db.refresh(task, attribute_names=["status", "attachments", "assignees", "time_sessions"])
    return task


# ═══════════════════════════════════════════════════
# Вложения к задачам (файлы, ссылки, git)
# ═══════════════════════════════════════════════════


def _task_uploads_dir() -> Path:
    settings = get_settings()
    base = Path(settings.local_storage_path).resolve()
    uploads = base / "tasks"
    uploads.mkdir(parents=True, exist_ok=True)
    return uploads


def _save_uploaded_file(file_obj, destination: Path) -> int:
    """Сохраняет загруженный файл порциями и возвращает его размер."""
    size = 0
    with destination.open("wb") as output:
        while chunk := file_obj.read(1024 * 1024):
            output.write(chunk)
            size += len(chunk)
    return size


@router.post("/attachments/upload", response_model=TaskAttachmentOut, status_code=201)
async def upload_bulk_attachment_file(
    project_id: int,
    title: Optional[str] = Form(None),
    file: UploadFile = File(...),
):
    """Загрузить файл для последующего массового прикрепления к задачам."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="File name is required")

    uploads_dir = _task_uploads_dir()
    ext = Path(file.filename).suffix
    unique_name = f"{uuid.uuid4().hex}{ext}"
    file_path = uploads_dir / unique_name

    await asyncio.to_thread(_save_uploaded_file, file.file, file_path)

    rel_path = f"tasks/{unique_name}"
    return TaskAttachmentOut(
        id=0,
        task_id=0,
        attachment_type="file",
        title=title or file.filename,
        file_path=rel_path,
        created_at=datetime.utcnow(),
    )


@router.post("/tasks/{task_id}/attachments", response_model=TaskAttachmentOut, status_code=201)
async def add_task_attachment(
    project_id: int,
    task_id: int,
    data: TaskAttachmentCreate,
    db: AsyncSession = Depends(get_db),
):
    task = await _get_task(project_id, task_id, db)
    attachment = TaskAttachment(
        task_id=task.id,
        attachment_type=data.attachment_type,
        title=data.title,
        url=data.url,
        file_path=data.file_path,
    )
    db.add(attachment)
    await db.commit()
    await db.refresh(attachment)
    return attachment


@router.post("/tasks/{task_id}/attachments/upload", response_model=TaskAttachmentOut, status_code=201)
async def upload_task_attachment_file(
    project_id: int,
    task_id: int,
    title: Optional[str] = Form(None),
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
):
    task = await _get_task(project_id, task_id, db)
    if not file.filename:
        raise HTTPException(status_code=400, detail="File name is required")

    uploads_dir = _task_uploads_dir()
    ext = Path(file.filename).suffix
    unique_name = f"{uuid.uuid4().hex}{ext}"
    file_path = uploads_dir / unique_name

    await asyncio.to_thread(_save_uploaded_file, file.file, file_path)

    rel_path = f"tasks/{unique_name}"
    attachment = TaskAttachment(
        task_id=task.id,
        attachment_type="file",
        title=title or file.filename,
        file_path=rel_path,
    )
    db.add(attachment)
    await db.commit()
    await db.refresh(attachment)
    return attachment


@router.delete("/tasks/{task_id}/attachments/{attachment_id}", status_code=204)
async def delete_task_attachment(
    project_id: int,
    task_id: int,
    attachment_id: int,
    db: AsyncSession = Depends(get_db),
):
    task = await _get_task(project_id, task_id, db)
    result = await db.execute(
        select(TaskAttachment).where(
            TaskAttachment.id == attachment_id,
            TaskAttachment.task_id == task.id,
        )
    )
    attachment = result.scalar_one_or_none()
    if not attachment:
        raise HTTPException(status_code=404, detail="Attachment not found")

    if attachment.attachment_type == "file" and attachment.file_path:
        try:
            full_path = Path(get_settings().local_storage_path).resolve() / attachment.file_path
            if full_path.exists():
                full_path.unlink()
        except OSError:
            pass

    await db.delete(attachment)
    await db.commit()
    return None


@router.get("/tasks/{task_id}/attachments/{attachment_id}/collabora")
async def collabora_task_attachment(
    project_id: int,
    task_id: int,
    attachment_id: int,
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
    settings: Settings = Depends(get_settings),
):
    """Вернуть URL iframe для редактирования вложения задачи в Collabora Online."""
    if not settings.collabora_enabled:
        raise HTTPException(status_code=503, detail="Collabora Online is not enabled")

    task = await _get_task(project_id, task_id, db)
    result = await db.execute(
        select(TaskAttachment).where(
            TaskAttachment.id == attachment_id,
            TaskAttachment.task_id == task.id,
        )
    )
    attachment = result.scalar_one_or_none()
    if not attachment:
        raise HTTPException(status_code=404, detail="Attachment not found")

    if attachment.attachment_type != "file" or not attachment.file_path:
        raise HTTPException(status_code=400, detail="Not a file attachment")

    ext = Path(attachment.file_path).suffix.lower()
    if ext not in OFFICE_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Unsupported file type for Collabora")

    local_path = await storage.get_local_path(attachment.file_path)
    if not local_path or not os.path.exists(local_path):
        raise HTTPException(status_code=400, detail="File is not available locally")

    file_id = encode_file_id(project_file_path=attachment.file_path)
    iframe_url = await build_collabora_iframe_url(file_id, ext, settings)
    return {
        "url": iframe_url,
        "wopi_src": f"{settings.collabora_wopi_internal_url.rstrip('/')}/wopi/files/{file_id}",
    }


@router.post("/tasks/{task_id}/attachments/{attachment_id}/open")
async def open_task_attachment(
    request: Request,
    project_id: int,
    task_id: int,
    attachment_id: int,
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
):
    """Открыть файл-вложение задачи в системном приложении. Только localhost."""
    task = await _get_task(project_id, task_id, db)
    result = await db.execute(
        select(TaskAttachment).where(
            TaskAttachment.id == attachment_id,
            TaskAttachment.task_id == task.id,
        )
    )
    attachment = result.scalar_one_or_none()
    if not attachment:
        raise HTTPException(status_code=404, detail="Attachment not found")

    if attachment.attachment_type != "file" or not attachment.file_path:
        raise HTTPException(status_code=400, detail="Not a file attachment")

    client_host = request.client.host if request.client else None
    if client_host not in ("127.0.0.1", "::1", "localhost"):
        raise HTTPException(status_code=403, detail="Remote open not allowed")

    local_path = await storage.get_local_path(attachment.file_path)
    if not local_path or not os.path.exists(local_path):
        raise HTTPException(status_code=404, detail="File not found")

    def _get_gui_env():
        env = os.environ.copy()
        uid = str(os.getuid())
        runtime_dir = f"/run/user/{uid}"
        env["XDG_RUNTIME_DIR"] = runtime_dir
        env["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path={runtime_dir}/bus"
        display = None
        try:
            result = subprocess.run(
                ["pgrep", "-a", "-u", uid, "-f", "Xwayland|Xorg"],
                capture_output=True, text=True, timeout=5
            )
            for line in result.stdout.strip().split("\n"):
                if not line:
                    continue
                parts = line.split()
                for i, part in enumerate(parts):
                    if part in ("Xwayland", "Xorg") and i + 1 < len(parts):
                        candidate = parts[i + 1]
                        if candidate.startswith(":"):
                            display = candidate
                            break
                if display:
                    break
        except Exception:
            pass
        if not display:
            try:
                result = subprocess.run(
                    ["ps", "e", "-u", uid],
                    capture_output=True, text=True, timeout=5
                )
                for line in result.stdout.split("\n"):
                    if "DISPLAY=:" in line:
                        for part in line.split():
                            if part.startswith("DISPLAY=:"):
                                display = part.split("=", 1)[1]
                                break
                    if display:
                        break
            except Exception:
                pass
        if display:
            env["DISPLAY"] = display

        xauthority = None
        try:
            result = subprocess.run(
                ["ps", "e", "-u", uid],
                capture_output=True, text=True, timeout=5
            )
            for line in result.stdout.split("\n"):
                if "XAUTHORITY=" in line:
                    for part in line.split():
                        if part.startswith("XAUTHORITY="):
                            xauthority = part.split("=", 1)[1]
                            break
                if xauthority:
                    break
        except Exception:
            pass
        if xauthority:
            env["XAUTHORITY"] = xauthority

        return env

    system = platform.system()
    try:
        if system == "Windows":
            os.startfile(local_path)
        elif system == "Darwin":
            subprocess.Popen(["open", local_path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            gui_env = _get_gui_env()
            subprocess.Popen(
                ["xdg-open", local_path],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                env=gui_env,
            )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to open file: {str(e)}")

    return {"status": "opened", "path": local_path}


@router.patch("/tasks/{task_id}/attachments/{attachment_id}", response_model=TaskAttachmentOut)
async def update_task_attachment(
    project_id: int,
    task_id: int,
    attachment_id: int,
    title: Optional[str] = Form(None),
    url: Optional[str] = Form(None),
    file: UploadFile = File(None),
    db: AsyncSession = Depends(get_db),
):
    task = await _get_task(project_id, task_id, db)
    result = await db.execute(
        select(TaskAttachment).where(
            TaskAttachment.id == attachment_id,
            TaskAttachment.task_id == task.id,
        )
    )
    attachment = result.scalar_one_or_none()
    if not attachment:
        raise HTTPException(status_code=404, detail="Attachment not found")

    if title is not None:
        attachment.title = title.strip() or None

    if attachment.attachment_type in ("link", "git"):
        if url is not None:
            normalized_url = url.strip()
            if not normalized_url:
                raise HTTPException(status_code=400, detail="Link attachments require a URL")
            attachment.url = normalized_url
    elif file and file.filename:
        uploads_dir = _task_uploads_dir()
        ext = Path(file.filename).suffix
        unique_name = f"{uuid.uuid4().hex}{ext}"
        file_path = uploads_dir / unique_name

        await asyncio.to_thread(_save_uploaded_file, file.file, file_path)

        if attachment.file_path:
            try:
                old_full_path = Path(get_settings().local_storage_path).resolve() / attachment.file_path
                if old_full_path.exists():
                    old_full_path.unlink()
            except OSError:
                pass

        attachment.file_path = f"tasks/{unique_name}"
        if not attachment.title:
            attachment.title = file.filename

    await db.commit()
    await db.refresh(attachment)
    return attachment


@router.post("/tasks/attachments/bulk", status_code=204)
async def add_attachments_to_selected_tasks(
    project_id: int,
    data: TaskBulkAddAttachmentsRequest,
    db: AsyncSession = Depends(get_db),
):
    """Добавить общие вложения к выбранным задачам проекта."""
    await _get_project(project_id, db)
    if not data.task_ids:
        raise HTTPException(status_code=400, detail="No task IDs provided")
    if not data.attachments:
        raise HTTPException(status_code=400, detail="No attachments provided")

    tasks_result = await db.execute(
        select(Task).where(Task.project_id == project_id, Task.id.in_(data.task_ids))
    )
    tasks = tasks_result.scalars().all()
    found_ids = {t.id for t in tasks}
    missing = set(data.task_ids) - found_ids
    if missing:
        raise HTTPException(status_code=404, detail=f"Tasks not found: {sorted(missing)}")

    for task in tasks:
        for attachment_data in data.attachments:
            attachment = TaskAttachment(
                task_id=task.id,
                attachment_type=attachment_data.attachment_type,
                title=attachment_data.title,
                url=attachment_data.url,
                file_path=attachment_data.file_path,
            )
            db.add(attachment)

    await db.commit()
    for task in tasks:
        broadcast({"type": "task_changed", "project_id": project_id, "task_id": task.id, "status_id": task.status_id})
    return None


# ═══════════════════════════════════════════════════
# Экспорт / импорт kanban проекта
# ═══════════════════════════════════════════════════

async def _build_project_export(project_id: int, db: AsyncSession) -> dict:
    """Собрать данные для экспорта одного проекта."""
    project = await _get_project(project_id, db)

    statuses_result = await db.execute(
        select(TaskStatus)
        .where(TaskStatus.project_id == project_id)
        .order_by(TaskStatus.sort_order.asc(), TaskStatus.created_at.asc())
    )
    statuses = statuses_result.scalars().all()

    tasks_result = await db.execute(
        select(Task)
        .options(selectinload(Task.attachments))
        .where(Task.project_id == project_id)
        .order_by(Task.is_closed.asc(), Task.sort_order.asc(), Task.created_at.asc())
    )
    tasks = tasks_result.scalars().all()

    status_map = {s.id: s.name for s in statuses}

    return {
        "name": project.name,
        "description": project.description,
        "statuses": [
            {
                "name": s.name,
                "color": s.color,
                "sort_order": s.sort_order,
            }
            for s in statuses
        ],
        "tasks": [
            {
                "id": t.id,
                "title": t.title,
                "description": t.description,
                "priority": t.priority,
                "is_closed": t.is_closed,
                "start_date": t.start_date,
                "due_date": t.due_date,
                "assignee_email": t.assignee_email,
                "assignee_emails": t.assignee_emails,
                "tags": t.tags,
                "list_name": t.list_name,
                "estimated_minutes": t.estimated_minutes,
                "sort_order": t.sort_order,
                "status_name": status_map.get(t.status_id, ""),
                "attachments": [
                    {
                        "attachment_type": a.attachment_type,
                        "title": a.title,
                        "url": a.url,
                        "file_path": a.file_path,
                    }
                    for a in t.attachments
                ],
            }
            for t in tasks
        ],
    }


async def _import_project_data(
    project_id: int,
    project_data: KanbanProjectExport,
    db: AsyncSession,
) -> tuple[int, int]:
    """Импортировать статусы и задачи в указанный проект."""
    imported_statuses = 0
    imported_tasks = 0

    status_name_to_id = {}
    for status_data in project_data.statuses:
        status_result = await db.execute(
            select(TaskStatus).where(
                TaskStatus.project_id == project_id,
                TaskStatus.name == status_data.name,
            )
        )
        status = status_result.scalar_one_or_none()
        if not status:
            status = TaskStatus(
                project_id=project_id,
                name=status_data.name,
                color=status_data.color,
                sort_order=status_data.sort_order,
            )
            db.add(status)
            await db.flush()
            await db.refresh(status)
            imported_statuses += 1
        else:
            status.color = status_data.color
            status.sort_order = status_data.sort_order
        status_name_to_id[status.name] = status.id

    for task_data in project_data.tasks:
        status_id = status_name_to_id.get(task_data.status_name)
        if not status_id:
            status_result = await db.execute(
                select(TaskStatus).where(
                    TaskStatus.project_id == project_id,
                    TaskStatus.name == task_data.status_name,
                )
            )
            status = status_result.scalar_one_or_none()
            if not status:
                continue
            status_id = status.id

        task_result = await db.execute(
            select(Task).where(
                Task.project_id == project_id,
                Task.title == task_data.title,
                Task.status_id == status_id,
            )
        )
        task = task_result.scalar_one_or_none()
        if not task:
            task = Task(
                project_id=project_id,
                status_id=status_id,
                title=task_data.title,
                description=task_data.description,
                priority=task_data.priority,
                is_closed=task_data.is_closed,
                start_date=task_data.start_date,
                due_date=task_data.due_date,
                assignee_email=None,
                tags=task_data.tags,
                list_name=task_data.list_name,
                estimated_minutes=task_data.estimated_minutes,
                sort_order=task_data.sort_order,
            )
            db.add(task)
            imported_tasks += 1
        else:
            task.description = task_data.description
            task.priority = task_data.priority
            task.is_closed = task_data.is_closed
            task.start_date = task_data.start_date
            task.due_date = task_data.due_date
            task.assignee_email = None
            task.tags = task_data.tags
            task.list_name = task_data.list_name
            task.estimated_minutes = task_data.estimated_minutes
            task.sort_order = task_data.sort_order

        await db.flush()
        await db.refresh(task)

        emails = _extract_assignee_emails(task_data)
        await _apply_task_assignees(task, emails, db)

        attachments_to_import = list(task_data.attachments or [])
        if attachments_to_import:
            old_attachments_result = await db.execute(
                select(TaskAttachment).where(TaskAttachment.task_id == task.id)
            )
            for old in old_attachments_result.scalars().all():
                if old.attachment_type == "file" and old.file_path:
                    try:
                        full_path = Path(get_settings().local_storage_path).resolve() / old.file_path
                        if full_path.exists():
                            full_path.unlink()
                    except OSError:
                        pass
                await db.delete(old)

            for attachment_data in attachments_to_import:
                attachment = TaskAttachment(
                    task_id=task.id,
                    attachment_type=attachment_data.attachment_type,
                    title=attachment_data.title,
                    url=attachment_data.url,
                    file_path=attachment_data.file_path,
                )
                db.add(attachment)

    return imported_statuses, imported_tasks


@router.get("/kanban/export", response_model=KanbanExportOut)
async def export_project_kanban(project_id: int, db: AsyncSession = Depends(get_db)):
    """Экспорт колонок и задач kanban конкретного проекта."""
    project_export = await _build_project_export(project_id, db)
    return {
        "version": 1,
        "exported_at": datetime.utcnow(),
        "projects": [project_export],
    }


@router.post("/kanban/import")
async def import_project_kanban(
    project_id: int,
    data: KanbanImportIn,
    db: AsyncSession = Depends(get_db),
):
    """Импорт колонок и задач kanban в конкретный проект."""
    await _get_project(project_id, db)

    imported_statuses = 0
    imported_tasks = 0

    for project_data in data.projects:
        statuses, tasks = await _import_project_data(project_id, project_data, db)
        imported_statuses += statuses
        imported_tasks += tasks

    await db.commit()
    return {
        "success": True,
        "imported_statuses": imported_statuses,
        "imported_tasks": imported_tasks,
    }


# ═══════════════════════════════════════════════════
# Общий kanban
# ═══════════════════════════════════════════════════

@global_router.get("/kanban", response_model=KanbanGlobalOut)
async def global_kanban(
    project_id: Optional[list[int]] = Query(default=None),
    priority: Optional[list[str]] = Query(default=None),
    assignee_email: Optional[list[str]] = Query(default=None),
    list_name: Optional[list[str]] = Query(default=None),
    tags: Optional[list[str]] = Query(default=None),
    created_after: Optional[datetime] = None,
    created_before: Optional[datetime] = None,
    due_after: Optional[datetime] = None,
    due_before: Optional[datetime] = None,
    db: AsyncSession = Depends(get_db),
):
    """Все задачи всех проектов с фильтрами для общего kanban."""
    query = select(Task).options(
        selectinload(Task.status),
        selectinload(Task.attachments),
        selectinload(Task.time_sessions),
    )

    project_ids = set(project_id or [])
    priority_values = _normalize_filter_values(priority)
    assignee_values = _normalize_filter_values(assignee_email)
    list_values = _normalize_filter_values(list_name)
    tag_values = _normalize_filter_values(tags)

    if project_ids:
        query = query.where(Task.project_id.in_(project_ids))
    if priority_values:
        query = query.where(Task.priority.in_(priority_values))
    if assignee_values:
        query = query.outerjoin(
            TaskAssignee, Task.id == TaskAssignee.task_id
        ).where(
            or_(
                *[
                    or_(
                        Task.assignee_email.ilike(f"%{value}%"),
                        TaskAssignee.assignee_email.ilike(f"%{value}%"),
                    )
                    for value in assignee_values
                ]
            )
        ).distinct()
    if list_values:
        query = query.where(Task.list_name.in_(list_values))
    if tag_values:
        query = query.where(
            or_(*[Task.tags.ilike(f"%{value}%") for value in tag_values])
        )
    if created_after is not None:
        query = query.where(Task.created_at >= created_after)
    if created_before is not None:
        query = query.where(Task.created_at <= created_before)
    if due_after is not None:
        query = query.where(Task.due_date >= due_after)
    if due_before is not None:
        query = query.where(Task.due_date <= due_before)

    result = await db.execute(query.order_by(Task.is_closed.asc(), Task.sort_order.asc(), Task.created_at.asc()))
    tasks = result.scalars().all()

    # Колонки — уникальные названия статусов с приоритетным цветом (самый частый)
    color_query = select(TaskStatus.name, TaskStatus.color, func.count(TaskStatus.id).label("cnt"))
    if project_ids:
        color_query = color_query.where(TaskStatus.project_id.in_(project_ids))
    color_query = color_query.group_by(TaskStatus.name, TaskStatus.color)
    color_result = await db.execute(color_query)

    column_colors = {}
    for name, color, cnt in color_result.fetchall():
        if name not in column_colors or cnt > column_colors[name]["cnt"]:
            column_colors[name] = {"color": color, "cnt": cnt}

    # Порядок колонок определяется минимальным sort_order среди статусов с таким именем
    order_query = select(TaskStatus.name, func.min(TaskStatus.sort_order).label("min_order"))
    if project_ids:
        order_query = order_query.where(TaskStatus.project_id.in_(project_ids))
    order_query = order_query.group_by(TaskStatus.name)
    order_result = await db.execute(order_query)
    column_order = {name: min_order for name, min_order in order_result.fetchall()}

    columns = [KanbanColumnOut(name=name, color=data["color"]) for name, data in column_colors.items()]
    columns.sort(key=lambda c: (column_order.get(c.name, 0), c.name))

    return KanbanGlobalOut(columns=columns, tasks=tasks)


@global_router.get("/kanban/filters", response_model=KanbanFiltersOut)
async def global_kanban_filters(db: AsyncSession = Depends(get_db)):
    """Доступные значения фильтров для общего kanban."""
    projects_result = await db.execute(
        select(Project.id, Project.name).order_by(Project.name.asc())
    )
    projects = [{"id": project_id, "name": name} for project_id, name in projects_result.all()]

    priorities_result = await db.execute(select(distinct(Task.priority)).where(Task.priority.isnot(None)))
    priorities = [p[0] for p in priorities_result.fetchall() if p[0]]

    assignees_result = await db.execute(select(Assignee).order_by(Assignee.name.asc()))
    assignees = assignees_result.scalars().all()

    tags_result = await db.execute(select(Task.tags).where(Task.tags.isnot(None)))
    tag_set = set()
    for (tags_str,) in tags_result.fetchall():
        for tag in tags_str.split(","):
            tag = tag.strip()
            if tag:
                tag_set.add(tag)

    list_names_result = await db.execute(
        select(distinct(Task.list_name)).where(Task.list_name.isnot(None))
    )
    list_names = [ln[0] for ln in list_names_result.fetchall() if ln[0]]

    return KanbanFiltersOut(
        projects=projects,
        priorities=sorted(priorities),
        assignees=assignees,
        tags=sorted(tag_set),
        list_names=sorted(list_names),
    )


@global_router.get("/kanban/columns", response_model=list[KanbanColumnOut])
async def list_global_kanban_columns(db: AsyncSession = Depends(get_db)):
    """Уникальные колонки общего kanban с самым частым цветом."""
    color_query = select(TaskStatus.name, TaskStatus.color, func.count(TaskStatus.id).label("cnt")).group_by(
        TaskStatus.name, TaskStatus.color
    )
    color_result = await db.execute(color_query)

    column_colors = {}
    for name, color, cnt in color_result.fetchall():
        if name not in column_colors or cnt > column_colors[name]["cnt"]:
            column_colors[name] = {"color": color, "cnt": cnt}

    order_query = select(TaskStatus.name, func.min(TaskStatus.sort_order).label("min_order")).group_by(
        TaskStatus.name
    )
    order_result = await db.execute(order_query)
    column_order = {name: min_order for name, min_order in order_result.fetchall()}

    columns = [KanbanColumnOut(name=name, color=data["color"]) for name, data in column_colors.items()]
    columns.sort(key=lambda c: (column_order.get(c.name, 0), c.name))
    return columns


@global_router.post("/kanban/columns", response_model=list[TaskStatusOut], status_code=201)
async def create_global_kanban_column(
    data: GlobalKanbanColumnCreate,
    db: AsyncSession = Depends(get_db),
):
    """Создать колонку с указанным именем во всех проектах, где её ещё нет."""
    projects_result = await db.execute(select(Project))
    projects = projects_result.scalars().all()
    if not projects:
        raise HTTPException(status_code=400, detail="No projects found")

    created = []
    for project in projects:
        existing = await db.execute(
            select(TaskStatus).where(TaskStatus.project_id == project.id, TaskStatus.name == data.name)
        )
        if existing.scalar_one_or_none():
            continue

        max_order = await db.execute(
            select(TaskStatus.sort_order)
            .where(TaskStatus.project_id == project.id)
            .order_by(TaskStatus.sort_order.desc())
            .limit(1)
        )
        max_val = max_order.scalar_one_or_none() or 0
        status = TaskStatus(
            project_id=project.id,
            name=data.name,
            color=data.color or "#a78bfa",
            sort_order=max_val + 1,
        )
        db.add(status)
        await db.flush()
        await db.refresh(status)
        created.append(status)

    await db.commit()
    broadcast({"type": "board_changed", "global": True})
    return created


@global_router.patch("/kanban/columns/{name}", response_model=list[TaskStatusOut])
async def update_global_kanban_column(
    name: str,
    data: GlobalKanbanColumnUpdate,
    db: AsyncSession = Depends(get_db),
):
    """Переименовать или перекрасить колонку во всех проектах."""
    result = await db.execute(select(TaskStatus).where(TaskStatus.name == name))
    statuses = result.scalars().all()
    if not statuses:
        raise HTTPException(status_code=404, detail="Column not found")

    new_name = data.new_name.strip() if data.new_name else None
    if new_name:
        for status in statuses:
            conflict = await db.execute(
                select(TaskStatus).where(
                    TaskStatus.project_id == status.project_id,
                    TaskStatus.name == new_name,
                    TaskStatus.id != status.id,
                )
            )
            if conflict.scalar_one_or_none():
                raise HTTPException(
                    status_code=400,
                    detail=f"Column '{new_name}' already exists in project",
                )
            status.name = new_name

    if data.color:
        for status in statuses:
            status.color = data.color

    await db.commit()
    for status in statuses:
        await db.refresh(status)
    broadcast({"type": "board_changed", "global": True})
    return statuses


@global_router.delete("/kanban/columns/{name}", status_code=204)
async def delete_global_kanban_column(
    name: str,
    db: AsyncSession = Depends(get_db),
):
    """Удалить колонку во всех проектах, если в них нет задач."""
    result = await db.execute(select(TaskStatus).where(TaskStatus.name == name))
    statuses = result.scalars().all()
    if not statuses:
        raise HTTPException(status_code=404, detail="Column not found")

    for status in statuses:
        tasks_result = await db.execute(select(Task.id).where(Task.status_id == status.id).limit(1))
        if tasks_result.scalar_one_or_none():
            raise HTTPException(
                status_code=400,
                detail=f"Column '{name}' has tasks in some projects",
            )

    for status in statuses:
        await db.delete(status)
    await db.commit()
    broadcast({"type": "board_changed", "global": True})
    return None


@global_router.patch("/kanban/tasks/{task_id}/status", response_model=TaskOut)
async def update_task_status_by_column_name(
    task_id: int,
    data: KanbanTaskStatusUpdate,
    db: AsyncSession = Depends(get_db),
):
    """Обновить статус задачи, найдя статус проекта по названию колонки."""
    result = await db.execute(
        select(Task)
        .options(selectinload(Task.status), selectinload(Task.attachments), selectinload(Task.time_sessions))
        .where(Task.id == task_id)
    )
    task = result.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    status_result = await db.execute(
        select(TaskStatus)
        .where(TaskStatus.project_id == task.project_id, TaskStatus.name == data.column_name)
        .order_by(TaskStatus.sort_order.asc())
        .limit(1)
    )
    status = status_result.scalar_one_or_none()
    if not status:
        global_color_result = await db.execute(
            select(TaskStatus.color, func.count(TaskStatus.id).label("color_count"))
            .where(TaskStatus.name == data.column_name)
            .group_by(TaskStatus.color)
            .order_by(func.count(TaskStatus.id).desc(), TaskStatus.color.asc())
            .limit(1)
        )
        global_color = global_color_result.scalar_one_or_none()
        if global_color is None:
            raise HTTPException(
                status_code=400,
                detail=f"Status '{data.column_name}' not found in project",
            )

        global_order_result = await db.execute(
            select(func.min(TaskStatus.sort_order)).where(TaskStatus.name == data.column_name)
        )
        sort_order = global_order_result.scalar_one()
        await db.execute(
            update(TaskStatus)
            .where(
                TaskStatus.project_id == task.project_id,
                TaskStatus.sort_order >= sort_order,
            )
            .values(sort_order=TaskStatus.sort_order + 1)
        )
        status = TaskStatus(
            project_id=task.project_id,
            name=data.column_name,
            color=global_color,
            sort_order=sort_order,
        )
        db.add(status)
        await db.flush()

    if data.insert_top and task.status_id != status.id:
        await db.execute(
            update(Task)
            .where(
                Task.project_id == task.project_id,
                Task.status_id == status.id,
                Task.id != task.id,
            )
            .values(sort_order=Task.sort_order + 1)
        )
        task.sort_order = 0

    previous_status_id = task.status_id
    status_changed = previous_status_id != status.id
    task.status_id = status.id
    task.updated_at = datetime.utcnow()
    if status_changed:
        await _record_status_history(
            db,
            task.id,
            status.id,
            previous_status_id=previous_status_id,
        )
    await db.commit()
    await db.refresh(task, attribute_names=["status", "attachments", "time_sessions"])
    broadcast({"type": "board_changed", "project_id": task.project_id, "global": True})
    return task


@global_router.get("/task-status-history")
async def get_global_task_status_history(
    task_ids: str = '',
    db: AsyncSession = Depends(get_db),
):
    """Получить историю переходов задач по колонкам (глобально)."""
    ids = [int(x) for x in task_ids.split(',') if x.strip().isdigit()] if task_ids else []
    if not ids:
        return {"items": []}
    query = (
        select(TaskStatusHistory, TaskStatus.name)
        .join(TaskStatus, TaskStatusHistory.status_id == TaskStatus.id)
        .where(TaskStatusHistory.task_id.in_(ids))
        .order_by(TaskStatusHistory.entered_at.asc())
    )
    result = await db.execute(query)
    items = [
        TaskStatusHistoryOut(
            id=history.id,
            task_id=history.task_id,
            status_id=history.status_id,
            status_name=status_name,
            entered_at=history.entered_at,
        )
        for history, status_name in result.all()
    ]
    return {"items": items}


@global_router.post("/tasks/telegram-list-config", status_code=204)
async def save_telegram_task_list_config(data: TaskListTelegramConfig):
    """Сохранить конфигурацию списка задач для отправки в Telegram."""
    config_path = Path("data/telegram_task_list.json")
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config_path.write_text(data.model_dump_json(indent=2), encoding="utf-8")
    return None


@global_router.get("/kanban/export", response_model=KanbanExportOut)
async def export_global_kanban(db: AsyncSession = Depends(get_db)):
    """Экспорт всех колонок и задач kanban по проектам."""
    projects_result = await db.execute(select(Project).order_by(Project.name.asc()))
    projects = projects_result.scalars().all()

    export_projects = []
    for project in projects:
        export_projects.append(await _build_project_export(project.id, db))

    return {
        "version": 1,
        "exported_at": datetime.utcnow(),
        "projects": export_projects,
    }


@global_router.post("/kanban/import")
async def import_global_kanban(
    data: KanbanImportIn,
    db: AsyncSession = Depends(get_db),
):
    """Импорт колонок и задач kanban из JSON-дампа."""
    imported_projects = 0
    imported_statuses = 0
    imported_tasks = 0

    for project_data in data.projects:
        project_result = await db.execute(
            select(Project).where(Project.name == project_data.name)
        )
        project = project_result.scalar_one_or_none()
        if not project:
            project = Project(
                name=project_data.name,
                description=project_data.description,
            )
            db.add(project)
            await db.flush()
            await db.refresh(project)
        imported_projects += 1

        statuses, tasks = await _import_project_data(project.id, project_data, db)
        imported_statuses += statuses
        imported_tasks += tasks

    await db.commit()
    broadcast({"type": "board_changed", "global": True})
    return {
        "success": True,
        "imported_projects": imported_projects,
        "imported_statuses": imported_statuses,
        "imported_tasks": imported_tasks,
    }


# ═══════════════════════════════════════════════════
# Экспорт диаграммы Ганта в Excel
# ═══════════════════════════════════════════════════

def _format_task_effort(seconds: int) -> str:
    """Форматирует активное время в часах и минутах."""
    total_minutes = max(0, int(seconds or 0)) // 60
    hours, minutes = divmod(total_minutes, 60)
    parts = []
    if hours:
        parts.append(f"{hours} ч")
    if minutes or not hours:
        parts.append(f"{minutes} мин")
    return " ".join(parts)


def _format_task_time_period_effort(seconds: int) -> str:
    if seconds < 0:
        return f"−{_format_task_effort(abs(seconds))}"
    return _format_task_effort(seconds)


def _format_signed_task_effort(seconds: int) -> str:
    """Форматирует отклонение фактического времени от планового."""
    if seconds == 0:
        return "—"
    sign = "+" if seconds > 0 else "−"
    return f"{sign}{_format_task_effort(abs(seconds))}"


def _get_task_time_deviation(task: Task, actual_seconds: int | None = None) -> int | None:
    if (
        task.estimated_minutes is not None
        and task.status
        and task.status.name.strip().casefold() == "к выполнению"
    ):
        return None
    estimate_seconds = (task.estimated_minutes or 0) * 60
    return (task.actual_seconds if actual_seconds is None else actual_seconds) - estimate_seconds


@global_router.post("/tasks/time/export/xlsx")
async def export_task_time_xlsx(
    data: TaskTimeExportRequest,
    db: AsyncSession = Depends(get_db),
):
    """Экспортирует текущий набор задач учёта времени в XLSX."""
    query = select(Task).options(
        selectinload(Task.status),
        selectinload(Task.project),
        selectinload(Task.time_sessions),
        selectinload(Task.time_adjustments),
    ).where(Task.id.in_(set(data.task_ids)), Task.is_closed.is_(False))
    if data.project_id is not None:
        await _get_project(data.project_id, db)
        query = query.where(Task.project_id == data.project_id)

    result = await db.execute(query)
    tasks_by_id = {task.id: task for task in result.scalars().all()}
    tasks = [
        tasks_by_id[task_id]
        for task_id in dict.fromkeys(data.task_ids)
        if task_id in tasks_by_id
    ]
    period_values_by_task_id = {}
    if data.date_from is not None or data.date_to is not None:
        period_start, period_end = _task_time_period_bounds(
            data.date_from,
            data.date_to,
            get_settings().timezone,
        )
        now = datetime.utcnow()
        period_values_by_task_id = {
            task.id: values
            for task in tasks
            if (values := _task_time_period_values(task, period_start, period_end, now))["has_time"]
        }
        tasks = [task for task in tasks if task.id in period_values_by_task_id]
    else:
        tasks = [
            task for task in tasks
            if task.estimated_minutes is not None
            or task.work_seconds > 0
            or task.testing_seconds > 0
            or task.actual_seconds > 0
        ]
    if not tasks:
        raise HTTPException(status_code=404, detail="Нет задач для экспорта")

    include_project = data.project_id is None
    headers = ["#"]
    if include_project:
        headers.append("Проект")
    headers.extend(["Задача", "Статус", "План", "В работе", "Тестирование", "Факт", "Отклонение"])

    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Учет времени"
    header_fill = PatternFill(start_color="E9ECEF", end_color="E9ECEF", fill_type="solid")
    actual_fill = PatternFill(start_color="E6F4F1", end_color="E6F4F1", fill_type="solid")
    total_fill = PatternFill(start_color="EDE7F6", end_color="EDE7F6", fill_type="solid")
    actual_column = headers.index("Факт") + 1
    thin_side = Side(style="thin", color="DEE2E6")
    border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)
    worksheet.append(headers)
    for cell in worksheet[1]:
        cell.fill = actual_fill if cell.column == actual_column else header_fill
        cell.font = Font(bold=True, color="212529")
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border

    planned_total = 0
    planned_count = 0
    work_total = 0
    testing_total = 0
    actual_total = 0
    deviation_total = 0
    for task in tasks:
        estimate = task.estimated_minutes * 60 if task.estimated_minutes is not None else None
        period_values = period_values_by_task_id.get(task.id)
        work_seconds = period_values["work"] if period_values else task.work_seconds
        testing_seconds = period_values["testing"] if period_values else task.testing_seconds
        actual_seconds = period_values["actual"] if period_values else task.actual_seconds
        deviation = _get_task_time_deviation(
            task,
            actual_seconds if period_values is not None else None,
        )
        row = [task.id]
        if include_project:
            row.append(task.project.name if task.project else "")
        row.extend([
            (task.title or task.description or "—").strip() or "—",
            task.status.name if task.status else "—",
            _format_task_effort(estimate) if estimate is not None else "—",
            _format_task_time_period_effort(work_seconds),
            _format_task_time_period_effort(testing_seconds),
            _format_task_time_period_effort(actual_seconds),
            _format_signed_task_effort(deviation) if deviation is not None else "—",
        ])
        worksheet.append(row)
        for cell in worksheet[worksheet.max_row]:
            if isinstance(cell.value, str):
                cell.data_type = "s"
            if cell.column == actual_column:
                cell.fill = actual_fill
            cell.border = border
            cell.alignment = Alignment(vertical="center", wrap_text=cell.column in (2, 3))
        deviation_cell = worksheet.cell(worksheet.max_row, len(headers))
        if deviation is not None and deviation != 0:
            deviation_cell.font = Font(color="C92A2A" if deviation > 0 else "2B8A3E")

        if estimate is not None:
            planned_total += estimate
            planned_count += 1
        work_total += work_seconds
        testing_total += testing_seconds
        actual_total += actual_seconds
        deviation_total += deviation or 0

    total_row = worksheet.max_row + 1
    label_end = 3 + int(include_project)
    worksheet.merge_cells(start_row=total_row, start_column=1, end_row=total_row, end_column=label_end)
    total_label = worksheet.cell(total_row, 1, "Итого")
    total_label.font = Font(bold=True)
    total_label.alignment = Alignment(horizontal="right")
    for column, value in {
        headers.index("План") + 1: _format_task_effort(planned_total) if planned_count else "—",
        headers.index("В работе") + 1: _format_task_effort(work_total),
        headers.index("Тестирование") + 1: _format_task_effort(testing_total),
        headers.index("Факт") + 1: _format_task_effort(actual_total),
        headers.index("Отклонение") + 1: _format_signed_task_effort(deviation_total),
    }.items():
        cell = worksheet.cell(total_row, column, value)
        if isinstance(value, str):
            cell.data_type = "s"
        cell.font = Font(bold=True)
    if deviation_total != 0:
        worksheet.cell(total_row, headers.index("Отклонение") + 1).font = Font(
            bold=True,
            color="C92A2A" if deviation_total > 0 else "2B8A3E",
        )
    for column in range(1, len(headers) + 1):
        worksheet.cell(total_row, column).fill = total_fill

    widths = {"#": 8, "Проект": 28, "Задача": 45, "Статус": 22, "План": 18, "В работе": 18, "Тестирование": 18, "Факт": 18, "Отклонение": 18}
    for index, header in enumerate(headers, start=1):
        worksheet.column_dimensions[worksheet.cell(1, index).column_letter].width = widths[header]
    worksheet.freeze_panes = "A2"
    worksheet.auto_filter.ref = f"A1:{worksheet.cell(1, len(headers)).column_letter}{len(tasks) + 1}"

    output = io.BytesIO()
    workbook.save(output)
    output.seek(0)
    filename = f"task_time_export_{datetime.utcnow().strftime('%Y%m%d_%H%M%S')}.xlsx"
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@global_router.get("/gantt/export/xlsx")
async def export_gantt_xlsx(
    project_id: Optional[list[int]] = Query(default=None),
    search: Optional[str] = None,
    status: Optional[list[str]] = Query(default=None),
    priority: Optional[list[str]] = Query(default=None),
    assignee_email: Optional[list[str]] = Query(default=None),
    list_name: Optional[list[str]] = Query(default=None),
    closed: Optional[list[int]] = Query(default=None),
    tags: Optional[list[str]] = Query(default=None),
    hide_no_deadline: bool = False,
    status_overlay: bool = False,
    sort_by: Optional[str] = None,
    sort_order: Optional[str] = "asc",
    db: AsyncSession = Depends(get_db),
):
    """Экспорт диаграммы Ганта в .xlsx с учётом фильтров."""
    try:
        query = select(Task).options(
            selectinload(Task.status),
            selectinload(Task.project),
            selectinload(Task.assignees),
            selectinload(Task.time_sessions),
        )

        project_ids = set(project_id or [])
        status_values = _normalize_filter_values(status)
        priority_values = _normalize_filter_values(priority)
        assignee_values = _normalize_filter_values(assignee_email)
        list_values = _normalize_filter_values(list_name)
        tag_values = _normalize_filter_values(tags)

        if project_ids:
            for selected_project_id in project_ids:
                await _get_project(selected_project_id, db)
            query = query.where(Task.project_id.in_(project_ids))
        if priority_values:
            query = query.where(Task.priority.in_(priority_values))
        if assignee_values:
            query = query.outerjoin(
                TaskAssignee, Task.id == TaskAssignee.task_id
            ).where(
                or_(
                    *[
                        or_(
                            Task.assignee_email.ilike(f"%{value}%"),
                            TaskAssignee.assignee_email.ilike(f"%{value}%"),
                        )
                        for value in assignee_values
                    ]
                )
            ).distinct()
        if list_values:
            query = query.where(Task.list_name.in_(list_values))
        closed_values = {int(value) for value in (closed or []) if int(value) in (0, 1)}
        if len(closed_values) == 1:
            query = query.where(Task.is_closed == bool(next(iter(closed_values))))
        if status_values:
            query = query.where(Task.status.has(
                or_(*[TaskStatus.name.ilike(f"%{value}%") for value in status_values])
            ))
        if search is not None:
            search_lower = f"%{search.lower()}%"
            query = query.where(
                func.lower(Task.title).ilike(search_lower)
                | func.lower(Task.description).ilike(search_lower)
            )
        if tag_values:
            query = query.where(
                or_(*[func.lower(Task.tags).ilike(f"%{value.lower()}%") for value in tag_values])
            )
        if hide_no_deadline:
            query = query.where(Task.due_date.isnot(None))

        sort_column_map = {
            "created_at": Task.created_at,
            "due_date": Task.due_date,
            "priority": Task.priority,
            "title": Task.title,
            "id": Task.id,
            "updated_at": Task.updated_at,
            "assignee_name": Task.assignee_email,
        }
        if sort_by == "status_name":
            query = query.join(TaskStatus, Task.status_id == TaskStatus.id)
            order_column = TaskStatus.name
        else:
            order_column = sort_column_map.get(sort_by, Task.created_at)

        is_desc = str(sort_order or "asc").lower() == "desc"
        query = query.order_by(order_column.desc() if is_desc else order_column.asc())

        result = await db.execute(query)
        tasks = result.scalars().all()

        if not tasks:
            raise HTTPException(status_code=404, detail="Нет задач для экспорта")

        # Карта имён ответственных
        assignees_result = await db.execute(select(Assignee))
        assignees = {a.email: a.name for a in assignees_result.scalars().all()}

        # Статусы Kanban для оверлея: 3-я и 4-я колонки
        status_overlay_map = {}
        if status_overlay:
            project_ids = list({t.project_id for t in tasks})
            for pid in project_ids:
                statuses_result = await db.execute(
                    select(TaskStatus)
                    .where(TaskStatus.project_id == pid)
                    .order_by(TaskStatus.sort_order.asc())
                )
                project_statuses = statuses_result.scalars().all()
                if len(project_statuses) > 2:
                    status_overlay_map[pid] = {
                        "testing": project_statuses[2].id,
                        "deploy": project_statuses[3].id if len(project_statuses) > 3 else None,
                    }

            task_ids = [t.id for t in tasks]
            history_by_task = {}
            if task_ids:
                history_result = await db.execute(
                    select(TaskStatusHistory)
                    .where(TaskStatusHistory.task_id.in_(task_ids))
                    .order_by(TaskStatusHistory.entered_at.asc())
                )
                for record in history_result.scalars().all():
                    history_by_task.setdefault(record.task_id, []).append(record)

            def get_first_status_date(task_id: int, status_id: Optional[int]):
                if not status_id:
                    return None
                for record in history_by_task.get(task_id, []):
                    if record.status_id == status_id and record.entered_at:
                        return record.entered_at.date()
                return None
        else:
            def get_first_status_date(task_id: int, status_id: Optional[int]):
                return None

        # Даты
        def date_part(dt):
            if not dt:
                return None
            return dt.date() if hasattr(dt, "date") else dt

        all_dates = []
        for t in tasks:
            s = date_part(t.start_date) or date_part(t.created_at)
            e = date_part(t.due_date)
            if s:
                all_dates.append(s)
            if e:
                all_dates.append(e)

        if not all_dates:
            raise HTTPException(status_code=400, detail="У отфильтрованных задач отсутствуют даты")

        min_date = min(all_dates) - timedelta(days=2)
        max_date = max(all_dates) + timedelta(days=2)
        total_days = (max_date - min_date).days + 1

        wb = Workbook()
        wb.remove(wb.active)

        # ── Лист Гант ──
        ws = wb.create_sheet("Гант")

        header_fill = PatternFill(start_color="E9ECEF", end_color="E9ECEF", fill_type="solid")
        today_fill = PatternFill(start_color="DEE2E6", end_color="DEE2E6", fill_type="solid")
        fills = {
            "low": PatternFill(start_color="C3E6CB", end_color="C3E6CB", fill_type="solid"),
            "medium": PatternFill(start_color="FFECB5", end_color="FFECB5", fill_type="solid"),
            "high": PatternFill(start_color="F5C6CB", end_color="F5C6CB", fill_type="solid"),
            "closed": PatternFill(start_color="D6D8DB", end_color="D6D8DB", fill_type="solid"),
        }

        thin_border_side = Side(style="thin", color="DEE2E6")
        thin_border = Border(
            left=thin_border_side, right=thin_border_side,
            top=thin_border_side, bottom=thin_border_side
        )

        # Заголовки
        headers = ["#", "Название", "Исполнитель", "Начало", "Конец", "Длит.", "План", "Факт"]
        day_headers = []
        day_dates = []
        for i in range(total_days):
            d = min_date + timedelta(days=i)
            day_dates.append(d)
            month = d.strftime("%b").lower().rstrip(".")
            day_headers.append(f"{month}\n{d.day}")
        ws.append(headers + day_headers)

        today = datetime.utcnow().date()

        for col_idx, cell in enumerate(ws[1], start=1):
            cell.fill = header_fill
            cell.font = Font(bold=True, color="212529")
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            if col_idx > 8:
                cell.number_format = "DD.MM"
                ws.column_dimensions[cell.column_letter].width = 4.5

        ws.column_dimensions["A"].width = 6
        ws.column_dimensions["B"].width = 35
        ws.column_dimensions["C"].width = 20
        ws.column_dimensions["D"].width = 12
        ws.column_dimensions["E"].width = 12
        ws.column_dimensions["F"].width = 10
        ws.column_dimensions["G"].width = 14
        ws.column_dimensions["H"].width = 14

        for t in tasks:
            start = date_part(t.start_date) or date_part(t.created_at)
            end = date_part(t.due_date)
            if not start and not end:
                continue
            if not start:
                start = end

            title = (t.title or "").strip() or (t.description or "").strip() or "—"
            assignee_str = _format_task_assignees(t, assignees)
            start_str = start.strftime("%d.%m.%Y") if start else ""
            end_str = end.strftime("%d.%m.%Y") if end else ""
            duration = (end - start).days + 1 if end else ""
            planned_effort = _format_task_effort(t.estimated_minutes * 60) if t.estimated_minutes is not None else ""
            actual_effort = _format_task_effort(t.actual_seconds)

            testing_date = None
            deploy_date = None
            if status_overlay:
                mapping = status_overlay_map.get(t.project_id, {})
                testing_date = get_first_status_date(t.id, mapping.get("testing"))
                deploy_date = get_first_status_date(t.id, mapping.get("deploy"))

            row_cells = [t.id, title, assignee_str, start_str, end_str, duration, planned_effort, actual_effort]
            ws.append(row_cells)
            row_num = ws.max_row

            fill = fills["closed"] if t.is_closed else fills.get(t.priority, fills["medium"])

            for i, d in enumerate(day_dates):
                col_num = 9 + i
                cell = ws.cell(row=row_num, column=col_num)
                cell.border = thin_border
                is_active = False
                if end:
                    visible_start = max(start, min_date)
                    visible_end = min(end, max_date)
                    is_active = visible_start <= d <= visible_end
                if is_active:
                    cell.fill = fill
                elif d == today:
                    cell.fill = today_fill

                if status_overlay:
                    labels = []
                    if testing_date == d:
                        labels.append("T")
                    if deploy_date == d:
                        labels.append("D")
                    if end and d == end and end <= today:
                        if not deploy_date or deploy_date > end:
                            if not testing_date or testing_date > end:
                                labels.append("!")
                            else:
                                labels.append("ϟ")
                    if labels:
                        black_font = InlineFont(rFont='Arial Unicode MS', b=True, sz=10, color=Color(rgb='FF000000'))
                        danger_font = InlineFont(rFont='Arial', b=True, sz=14, color=Color(rgb='FF000000'))
                        blocks = []
                        for idx, label in enumerate(labels):
                            if idx > 0:
                                blocks.append(TextBlock(black_font, " "))
                            if label == "!":
                                blocks.append(TextBlock(danger_font, label))
                            else:
                                blocks.append(TextBlock(black_font, label))
                        cell.value = CellRichText(blocks)
                        cell.alignment = Alignment(horizontal="center", vertical="center")

        # Форматирование строк
        for row in ws.iter_rows(min_row=2, max_row=ws.max_row, min_col=1, max_col=8):
            for cell in row:
                cell.alignment = Alignment(vertical="center")
                if cell.column == 2:
                    cell.alignment = Alignment(vertical="center", wrap_text=True)

        ws.freeze_panes = "I2"

        # ── Лист Задачи ──
        ws_tasks = wb.create_sheet("Задачи")
        ws_tasks.append([
            "#", "Проект", "Название", "Описание", "Статус", "Приоритет",
            "Ответственный", "План", "В работе", "Тестирование", "Факт", "Отклонение",
            "Начало", "Дедлайн", "Дата тестирования", "Деплой", "Теги", "Список", "Создано", "Закрыто"
        ])
        for row in ws_tasks[1]:
            row.fill = header_fill
            row.font = Font(bold=True)
            row.alignment = Alignment(horizontal="center", vertical="center")

        for t in tasks:
            testing_date_str = ""
            deploy_date_str = ""
            if status_overlay:
                mapping = status_overlay_map.get(t.project_id, {})
                testing_date = get_first_status_date(t.id, mapping.get("testing"))
                deploy_date = get_first_status_date(t.id, mapping.get("deploy"))
                if testing_date:
                    testing_date_str = testing_date.strftime("%d.%m.%Y")
                if deploy_date:
                    deploy_date_str = deploy_date.strftime("%d.%m.%Y")

            deviation = _get_task_time_deviation(t)
            ws_tasks.append([
                t.id,
                t.project.name if t.project else "",
                (t.title or "").strip() or (t.description or "").strip() or "—",
                t.description or "",
                t.status.name if t.status else "",
                t.priority or "",
                _format_task_assignees(t, assignees),
                _format_task_effort(t.estimated_minutes * 60) if t.estimated_minutes is not None else "",
                _format_task_effort(t.work_seconds),
                _format_task_effort(t.testing_seconds),
                _format_task_effort(t.actual_seconds),
                _format_signed_task_effort(deviation) if deviation is not None else "",
                t.start_date.strftime("%d.%m.%Y %H:%M") if t.start_date else "",
                t.due_date.strftime("%d.%m.%Y %H:%M") if t.due_date else "",
                testing_date_str,
                deploy_date_str,
                t.tags or "",
                t.list_name or "",
                t.created_at.strftime("%d.%m.%Y %H:%M") if t.created_at else "",
                "Да" if t.is_closed else "Нет",
            ])

        for col in ws_tasks.columns:
            max_length = 0
            col_letter = col[0].column_letter
            for cell in col:
                try:
                    if cell.value:
                        max_length = max(max_length, len(str(cell.value)))
                except Exception:
                    pass
            ws_tasks.column_dimensions[col_letter].width = min(max_length + 2, 50)

        output = io.BytesIO()
        wb.save(output)
        output.seek(0)

        filename = f"gantt_export_{datetime.utcnow().strftime('%Y%m%d_%H%M%S')}.xlsx"
        return StreamingResponse(
            output,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f"attachment; filename={filename}"},
        )
    except HTTPException:
        raise
    except Exception as e:
        import logging
        logging.exception("Gantt XLSX export failed")
        raise HTTPException(status_code=500, detail=f"Ошибка формирования XLSX: {e}")
