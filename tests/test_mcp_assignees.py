import asyncio
from pathlib import Path
from types import SimpleNamespace

import pytest
from mcp.server.fastmcp import FastMCP

from app.agent_integration import mcp_logic


@pytest.fixture
def settings(monkeypatch):
    settings = SimpleNamespace(
        auth_required=False,
        auth_mode="magic_link",
        auth_secret=None,
        mcp_local_assignee_name="  <local-assignee>  ",
        armory_public_url="https://<your-domain>",
    )
    monkeypatch.setattr(mcp_logic, "get_settings", lambda: settings)
    monkeypatch.setattr(mcp_logic, "get_access_token", lambda: None)
    return settings


def make_context(scope):
    request = SimpleNamespace(scope=scope) if scope is not None else None
    return SimpleNamespace(request_context=SimpleNamespace(request=request))


def test_http_worker_id_survives_mcp_session_recreation(settings):
    first = SimpleNamespace(
        request_context=SimpleNamespace(
            request=SimpleNamespace(headers={"mcp-session-id": "<session-id>"}),
        ),
        session=object(),
    )
    second = SimpleNamespace(
        request_context=SimpleNamespace(
            request=SimpleNamespace(headers={"mcp-session-id": "<session-id>"}),
        ),
        session=object(),
    )

    assert mcp_logic._worker_id(first) == mcp_logic._worker_id(second)


def test_http_worker_id_without_session_uses_api_key(settings):
    settings.mcp_api_key = "<mcp-api-key>"
    first = SimpleNamespace(
        request_context=SimpleNamespace(request=SimpleNamespace(headers={})),
        session=object(),
    )
    second = SimpleNamespace(
        request_context=SimpleNamespace(request=SimpleNamespace(headers={})),
        session=object(),
    )

    assert mcp_logic._worker_id(first) == mcp_logic._worker_id(second)


def test_stdio_worker_id_survives_context_recreation(settings):
    first = SimpleNamespace(request_context=SimpleNamespace(request=None), session=object())
    second = SimpleNamespace(request_context=SimpleNamespace(request=None), session=object())

    assert mcp_logic._worker_id(first) == mcp_logic._worker_id(second)


def test_http_mcp_transport_does_not_require_in_memory_session_ids():
    from app.agent_integration.server import mcp_server

    assert mcp_server.settings.stateless_http is True


@pytest.mark.parametrize("auth_required", [False, True])
@pytest.mark.parametrize("transport", ["http", "stdio"])
@pytest.mark.parametrize("local_name", ["  <local-assignee>  ", None, " \t "])
def test_default_assignee_depends_on_local_mode(settings, auth_required, transport, local_name):
    settings.auth_required = auth_required
    settings.mcp_local_assignee_name = local_name
    scope = {"headers": [(b"authorization", b"Bearer <mcp-api-key>")]} if transport == "http" else None

    result = mcp_logic._default_task_assignee_name(make_context(scope))

    if transport == "http" and auth_required:
        assert result == (None, "authenticated_user_missing")
    elif local_name and local_name.strip():
        assert result == ("<local-assignee>", None)
    else:
        assert result == (None, None)


@pytest.mark.parametrize("auth_required", [False, True])
@pytest.mark.parametrize("identity_source", ["oauth", "state", "session"])
def test_authenticated_identity_takes_precedence(settings, monkeypatch, auth_required, identity_source):
    settings.auth_required = auth_required
    email = "<authenticated-email>"
    scope = {"headers": []}
    if identity_source == "oauth":
        scope["user"] = SimpleNamespace(access_token=SimpleNamespace(user_email=email.upper()))
    elif identity_source == "state":
        scope["state"] = {"user_email": email.upper()}
    else:
        monkeypatch.setattr(mcp_logic, "get_authenticated_email_from_scope", lambda *_: email)
    monkeypatch.setattr(
        mcp_logic,
        "_api_request",
        lambda *_: [{"email": email, "name": "  <authenticated-assignee>  "}],
    )

    assert mcp_logic._default_task_assignee_name(make_context(scope)) == (
        "<authenticated-assignee>", None,
    )


def test_authenticated_identity_uses_mcp_auth_context(settings, monkeypatch):
    settings.auth_required = True
    email = "<authenticated-email>"
    monkeypatch.setattr(
        mcp_logic,
        "get_access_token",
        lambda: SimpleNamespace(user_email=email.upper()),
    )
    monkeypatch.setattr(
        mcp_logic,
        "_api_request",
        lambda *_: [{"email": email, "name": "<authenticated-assignee>"}],
    )

    assert mcp_logic._default_task_assignee_name(make_context(None)) == (
        "<authenticated-assignee>", None,
    )


@pytest.mark.parametrize(
    ("directory", "error"),
    [
        ({"error": "unavailable"}, "assignee_directory_unavailable"),
        ([], "authenticated_user_not_in_assignee_directory"),
        ([{"email": "<authenticated-email>", "name": " "}], "authenticated_user_display_name_missing"),
    ],
)
def test_authenticated_identity_errors_do_not_assign_local_user(settings, monkeypatch, directory, error):
    scope = {"state": {"user_email": "<authenticated-email>"}}
    monkeypatch.setattr(mcp_logic, "_api_request", lambda *_: directory)

    assert mcp_logic._default_task_assignee_name(make_context(scope)) == (None, error)


@pytest.mark.parametrize("auth_required", [False, True])
@pytest.mark.parametrize("input_paths", [None, ["<project-directory>", "<project-directory>/file with spaces.txt", "<project-directory>"]])
def test_create_task_over_http_assigns_local_user_only_in_local_mode(settings, monkeypatch, auth_required, input_paths):
    settings.auth_required = auth_required
    directory = [
        {"name": "<local-assignee>", "email": "<local-email>"},
        {"name": "AI Assistant", "email": "<agent-email>"},
        {"name": "<additional-assignee>", "email": "<additional-email>"},
    ]
    created_payload = {}
    saved_attachments = []

    def upload_task_file(project_id, task_id, input_path):
        file_name = Path(input_path).name or "attachment"
        attachment = {
            "id": len(saved_attachments) + 1,
            "task_id": task_id,
            "attachment_type": "file",
            "title": file_name,
            "file_path": f"tasks/{file_name}",
        }
        saved_attachments.append((project_id, task_id, input_path))
        return attachment

    def api_request(method, path, json_body=None):
        if method == "GET" and path == "/api/assignees":
            return directory
        if method == "POST" and path == "/api/assignees/mcp-agent":
            return directory[1]
        if method == "GET" and path == "/api/projects":
            return [{"id": 1, "name": "<project-name>"}]
        if method == "GET" and path == "/api/projects/1/task-statuses":
            return [{"id": 2, "name": "К выполнению", "sort_order": 0}]
        if method == "POST" and path == "/api/projects/1/tasks":
            created_payload.update(json_body)
            return {"id": 3, "project_id": 1, **json_body}
        pytest.fail(f"Unexpected API request: {method} {path}")

    monkeypatch.setattr(mcp_logic, "_api_request", api_request)
    monkeypatch.setattr(mcp_logic, "_upload_task_file", upload_task_file)
    server = FastMCP("<test-server>")
    mcp_logic.register_tools(server)
    tool = server._tool_manager.get_tool("create_task")
    ctx = make_context({"headers": [(b"authorization", b"Bearer <mcp-api-key>")]})

    result = asyncio.run(tool.fn(
        title="<task-title>", estimated_minutes=15, project_id=1, ctx=ctx,
        assignee_names=["<additional-assignee>"],
        input_paths=input_paths,
    ))

    expected_emails = ["<additional-email>", "<agent-email>"]
    expected_names = ["<additional-assignee>", "AI Assistant"]
    if not auth_required:
        expected_emails.insert(0, "<local-email>")
        expected_names.insert(0, "<local-assignee>")
        assert "assignee_resolution_error" not in result
    else:
        assert result["assignee_resolution_error"] == "authenticated_user_missing"
    assert created_payload["assignee_emails"] == expected_emails
    assert result["assignee_names"] == expected_names
    assert result["assignee_prompt_required"] is False
    assert saved_attachments == [
        (1, 3, path)
        for path in dict.fromkeys(input_paths or [])
    ]
    if input_paths:
        assert len(result["attachments"]) == 2


def test_update_input_paths_preserves_attachments_and_reports_retryable_errors(monkeypatch):
    existing = {"id": 4, "attachment_type": "link", "url": "<project-directory>"}
    task = {"id": 3, "project_id": 1, "status_id": 2, "attachments": [existing]}
    saved = []
    failing_path = "<project-directory>/unavailable.txt"

    def upload_task_file(project_id, task_id, input_path):
        if input_path == failing_path:
            return {"error": "HTTP 503"}
        file_name = Path(input_path).name or "attachment"
        attachment = {
            "id": len(saved) + 5,
            "task_id": task_id,
            "attachment_type": "file",
            "title": file_name,
            "file_path": f"tasks/{file_name}",
        }
        saved.append((project_id, task_id, input_path))
        return attachment

    def api_request(method, path, json_body=None):
        if method == "GET" and path == "/api/tasks/3":
            return task
        pytest.fail(f"Unexpected API request: {method} {path}")

    monkeypatch.setattr(mcp_logic, "_api_request", api_request)
    monkeypatch.setattr(mcp_logic, "_upload_task_file", upload_task_file)
    server = FastMCP("<test-server>")
    mcp_logic.register_tools(server)
    tool = server._tool_manager.get_tool("update_task")
    paths = ["<project-directory>", "<project-directory>/file with spaces.txt", failing_path, " "]
    result = asyncio.run(tool.fn(task_id=3, input_paths=paths))

    assert result["task_id"] == 3
    expected_base_file = {
        "id": 5,
        "task_id": 3,
        "attachment_type": "file",
        "title": "<project-directory>",
        "file_path": "tasks/<project-directory>",
    }
    expected_file = {
        "id": 6,
        "task_id": 3,
        "attachment_type": "file",
        "title": "file with spaces.txt",
        "file_path": "tasks/file with spaces.txt",
    }
    assert result["attachments"] == [existing, expected_base_file, expected_file]
    assert result["input_paths_errors"] == [{"path": failing_path, "error": {"error": "HTTP 503"}}]
    assert len(saved) == 2
    assert task["attachments"] == [existing]

    task["attachments"] = result["attachments"]
    repeated = asyncio.run(tool.fn(task_id=3, project_id=1, input_paths=paths))
    assert repeated["attachments"] == result["attachments"]
    assert len(saved) == 2


def test_update_task_status_does_not_start_time_phase(monkeypatch):
    requests = []
    task = {
        "id": 3,
        "project_id": 1,
        "status_id": 1,
        "status": {"name": "В работе"},
        "attachments": [],
    }
    updated = {
        "id": 3,
        "project_id": 1,
        "status_id": 2,
        "status": {"name": "Тестирование"},
        "attachments": [],
    }

    def api_request(method, path, json_body=None):
        requests.append((method, path, json_body))
        return task if method == "GET" else updated

    monkeypatch.setattr(mcp_logic, "_api_request", api_request)
    monkeypatch.setattr(mcp_logic, "_task_link", lambda project_id, task_id: "<task-link>")
    server = FastMCP("<test-server>")
    mcp_logic.register_tools(server)
    tool = server._tool_manager.get_tool("update_task")

    result = asyncio.run(tool.fn(task_id=3, status_id=2))

    assert result["status_id"] == 2
    assert requests == [
        ("GET", "/api/tasks/3", None),
        ("PATCH", "/api/projects/1/tasks/3", {"status_id": 2}),
    ]


def test_update_task_forwards_append_fields(monkeypatch):
    requests = []
    updated = {
        "id": 3,
        "project_id": 1,
        "status_id": 1,
        "description": "<old-description>\n\n<new-input>",
        "result": "<old-result>\n\n<new-result>",
        "attachments": [],
    }

    def api_request(method, path, json_body=None):
        requests.append((method, path, json_body))
        if method == "GET":
            return {"id": 3, "project_id": 1, "attachments": []}
        return updated

    monkeypatch.setattr(mcp_logic, "_api_request", api_request)
    monkeypatch.setattr(mcp_logic, "_task_link", lambda project_id, task_id: "<task-link>")
    server = FastMCP("<test-server>")
    mcp_logic.register_tools(server)
    tool = server._tool_manager.get_tool("update_task")

    result = asyncio.run(tool.fn(
        task_id=3,
        description_append="<new-input>",
        result_append="<new-result>",
    ))

    assert result["description"] == "<old-description>\n\n<new-input>"
    assert requests == [
        ("GET", "/api/tasks/3", None),
        (
            "PATCH",
            "/api/projects/1/tasks/3",
            {"description_append": "<new-input>", "result_append": "<new-result>"},
        ),
    ]


@pytest.mark.parametrize(
    ("method", "path", "allowed"),
    [
        ("POST", "/api/projects/1/tasks/3/attachments", True),
        ("DELETE", "/api/projects/1/tasks/3/attachments/4", False),
        ("POST", "/api/projects/1/tasks/3/attachments/upload", True),
        ("POST", "/api/projects/1/tasks/3/attachments/4/open", False),
    ],
)
def test_mcp_service_attachment_access_is_limited(method, path, allowed):
    from app.auth import _mcp_service_email

    settings = SimpleNamespace(mcp_api_key="<mcp-api-key>", ai_assignee_email="<agent-email>")
    result = _mcp_service_email(
        {"method": method, "path": path},
        {"authorization": "Bearer <mcp-api-key>"},
        settings,
    )
    assert (result is not None) is allowed


@pytest.mark.parametrize("completed", [False, True])
def test_pause_task_time_passes_explicit_completion_without_changing_kanban(monkeypatch, completed):
    requests = []
    expected_status = "completed" if completed else "paused"

    def api_request(method, path, json_body=None):
        requests.append((method, path, json_body))
        return {"active": False, "time_tracking_status": expected_status}

    monkeypatch.setattr(mcp_logic, "_api_request", api_request)
    monkeypatch.setattr(mcp_logic, "_worker_id", lambda ctx: "<worker-id>")
    server = FastMCP("<test-server>")
    mcp_logic.register_tools(server)
    tool = server._tool_manager.get_tool("pause_task_time")
    result = asyncio.run(tool.fn(task_id=3, ctx=make_context(None), completed=completed))

    assert requests == [("POST", "/api/tasks/3/time/pause", {"worker_id": "<worker-id>", "completed": completed})]
    assert result["time_tracking"]["time_tracking_status"] == expected_status
