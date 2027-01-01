"""
ProJectDocsHub — веб-приложение для сбора и управления документами проектов.

Author: Shkola Olga
"""
import asyncio
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlencode

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.types import ASGIApp, Receive, Scope, Send

from app.auth import (
    build_session_cookie,
    get_authenticated_email_from_scope,
    get_email_from_scope,
)
from app.config import get_settings
from app.database import AsyncSessionLocal, Base, engine
from app.extensions import enabled_extensions
from app.routers import (
    affairs,
    alexandrite,
    assignees,
    backup,
    branding,
    calendar,
    collabora,
    comments,
    documents,
    events,
    extensions,
    mcp_oauth,
    projects,
    scheduler,
    sidebar,
    tasks,
    wopi,
)
from app.routers import auth as auth_router
from app.routers import mcp as mcp_router
from app.telegram import check_and_send_calendar_reminders

settings = get_settings()
local_storage_directory = Path(settings.local_storage_path).resolve()
logger = logging.getLogger(__name__)


def _is_auth_bypass_path(path: str) -> bool:
    """Маршруты с отдельной схемой авторизации, не зависящей от пользовательской сессии."""
    if path == "/mcp/oauth/complete":
        return False
    return path == "/mcp" or path.startswith("/mcp/") or path == "/wopi" or path.startswith("/wopi/")


def _is_auth_public_path(path: str) -> bool:
    return (
        path == "/auth"
        or path.startswith("/auth/")
        or path == "/static"
        or path.startswith("/static/")
        or path in {
            "/.well-known/oauth-protected-resource",
            "/.well-known/oauth-protected-resource/mcp",
            "/.well-known/oauth-authorization-server/mcp",
        }
    )


class RequireAuthMiddleware:
    """Не допускает анонимный доступ в публичном режиме ARMory."""

    def __init__(self, app: ASGIApp, settings):
        self.app = app
        self.settings = settings

    def _should_refresh_session(self, scope: Scope, path: str, email: str | None) -> bool:
        return bool(
            self.settings.auth_required
            and scope["type"] == "http"
            and self.settings.auth_mode.casefold() == "magic_link"
            and email
            and not _is_auth_bypass_path(path)
            and not _is_auth_public_path(path)
        )

    async def _send_with_refreshed_session(
        self,
        message: dict,
        send: Send,
        email: str,
    ) -> None:
        if message["type"] == "http.response.start":
            headers = list(message.get("headers", []))
            headers.append((b"set-cookie", build_session_cookie(email, self.settings).encode("latin-1")))
            message = {**message, "headers": headers}
        await send(message)

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        path = scope.get("path", "")
        email = get_email_from_scope(scope, self.settings)
        session_email = None
        if self.settings.auth_mode.casefold() == "magic_link":
            session_email = get_authenticated_email_from_scope(scope, self.settings)
        if email:
            scope.setdefault("state", {})["user_email"] = email

        if (
            not self.settings.auth_required
            or scope["type"] not in {"http", "websocket"}
            or _is_auth_bypass_path(path)
            or _is_auth_public_path(path)
            or email
        ):
            if self._should_refresh_session(scope, path, session_email):
                async def send_with_refreshed_session(message: dict):
                    await self._send_with_refreshed_session(message, send, session_email)

                await self.app(scope, receive, send_with_refreshed_session)
            else:
                await self.app(scope, receive, send)
            return

        if scope["type"] == "websocket":
            await send({
                "type": "websocket.close",
                "code": 1008,
                "reason": "Authentication required",
            })
            return

        if path == "/api" or path.startswith("/api/"):
            response = JSONResponse(
                status_code=401,
                content={"detail": "Authentication required"},
                headers={
                    "Cache-Control": "no-store",
                    "X-Armory-Auth-Source": "application",
                },
            )
        else:
            query_string = scope.get("query_string", b"").decode("latin-1")
            target = path + (f"?{query_string}" if query_string else "")
            location = "/auth/login?" + urlencode({"next": target})
            response = RedirectResponse(
                location,
                status_code=303,
                headers={"Cache-Control": "no-store"},
            )
        await response(scope, receive, send)


async def _reminder_loop():
    while True:
        try:
            async with AsyncSessionLocal() as session:
                await check_and_send_calendar_reminders(session)
        except Exception:
            logger.exception("Ошибка в цикле напоминаний календаря")
        await asyncio.sleep(60)


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

        # Создаём data-директории, если их нет
        local_storage_directory.mkdir(parents=True, exist_ok=True)
        Path(settings.alexandrite_vault_path).expanduser().mkdir(parents=True, exist_ok=True)
        Path("data/backups").mkdir(parents=True, exist_ok=True)

    reminder_task = None
    if settings.telegram_reminder_enabled:
        reminder_task = asyncio.create_task(_reminder_loop())

    async with mcp_router.mcp_server.session_manager.run():
        mcp_session_cleanup_task = asyncio.create_task(mcp_router.cleanup_mcp_sessions_loop())
        try:
            yield
        finally:
            mcp_session_cleanup_task.cancel()
            try:
                await mcp_session_cleanup_task
            except asyncio.CancelledError:
                pass

    if reminder_task:
        reminder_task.cancel()
        try:
            await reminder_task
        except asyncio.CancelledError:
            pass

    await engine.dispose()


app = FastAPI(
    title=settings.app_name,
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
)
app.add_middleware(RequireAuthMiddleware, settings=settings)

# Статика и шаблоны
app.mount("/static", StaticFiles(directory="app/static"), name="static")
app.mount(
    "/uploads",
    StaticFiles(directory=local_storage_directory, check_dir=False),
    name="uploads",
)
templates = Jinja2Templates(directory="app/templates")
templates.env.globals["enabled_extensions"] = enabled_extensions
templates.env.globals["company_logo_url"] = branding.company_logo_url
templates.env.globals["personal_notes_enabled"] = settings.personal_notes_enabled
app.state.templates = templates
app.state.settings = settings

# Роутеры
app.include_router(auth_router.router)
app.include_router(branding.router)
app.include_router(projects.router)
app.include_router(documents.router)
app.include_router(documents.section_router)
app.include_router(sidebar.router)
app.include_router(scheduler.router)
app.include_router(calendar.router)
app.include_router(backup.router)
app.include_router(alexandrite.router)
app.include_router(wopi.router)
app.include_router(collabora.router)
app.include_router(tasks.router)
app.include_router(tasks.global_router)
app.include_router(assignees.router)
app.include_router(mcp_oauth.router)
app.mount("/mcp", mcp_router.mcp_asgi_app, name="mcp")
app.include_router(events.router)
app.include_router(comments.router)
app.include_router(affairs.router)
app.include_router(extensions.router)


@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    return templates.TemplateResponse(
        "index.html",
        {"request": request, "title": settings.app_name},
    )


@app.get("/synchronization", response_class=HTMLResponse)
async def synchronization_page(request: Request):
    return templates.TemplateResponse(
        "index.html",
        {"request": request, "title": settings.app_name, "sync_page": True},
    )


@app.get("/projects/{project_id}", response_class=HTMLResponse)
async def project_page(request: Request, project_id: int):
    return templates.TemplateResponse(
        "project.html",
        {
            "request": request,
            "project_id": project_id,
            "title": settings.app_name,
            "local_storage_path": settings.local_storage_path,
        },
    )


@app.get("/projects/{project_id}/kanban", response_class=HTMLResponse)
async def kanban_page(request: Request, project_id: int):
    return templates.TemplateResponse(
        "kanban.html",
        {
            "request": request,
            "project_id": project_id,
            "title": settings.app_name,
            "local_storage_path": settings.local_storage_path,
        },
    )


@app.get("/kanban", response_class=HTMLResponse)
async def global_kanban_page(request: Request):
    return templates.TemplateResponse(
        "kanban_global.html",
        {
            "request": request,
            "title": settings.app_name,
            "local_storage_path": settings.local_storage_path,
        },
    )


@app.get("/affairs", response_class=HTMLResponse)
async def affairs_page(request: Request):
    if not settings.personal_notes_enabled:
        raise HTTPException(status_code=404, detail="Раздел «Дела» отключён")

    return templates.TemplateResponse(
        "affairs.html",
        {
            "request": request,
            "title": settings.app_name,
            "personal_notes_enabled": settings.personal_notes_enabled,
        },
    )


@app.get("/projects/{project_id}/tasks", response_class=HTMLResponse)
async def project_tasks_list_page(request: Request, project_id: int):
    return templates.TemplateResponse(
        "tasks_list.html",
        {
            "request": request,
            "project_id": project_id,
            "title": settings.app_name,
            "local_storage_path": settings.local_storage_path,
        },
    )


@app.get("/projects/{project_id}/tasks/time", response_class=HTMLResponse)
async def project_task_time_page(request: Request, project_id: int):
    return templates.TemplateResponse(
        "tasks_time.html",
        {
            "request": request,
            "project_id": project_id,
            "title": settings.app_name,
        },
    )


@app.get("/tasks", response_class=HTMLResponse)
async def global_tasks_list_page(request: Request):
    return templates.TemplateResponse(
        "tasks_list.html",
        {
            "request": request,
            "project_id": None,
            "title": settings.app_name,
            "local_storage_path": settings.local_storage_path,
        },
    )


@app.get("/tasks/time", response_class=HTMLResponse)
async def global_task_time_page(request: Request):
    return templates.TemplateResponse(
        "tasks_time.html",
        {
            "request": request,
            "project_id": None,
            "title": settings.app_name,
        },
    )


@app.get("/alexandrite", response_class=HTMLResponse)
async def alexandrite_page(request: Request):
    return templates.TemplateResponse(
        "alexandrite.html",
        {"request": request, "title": settings.app_name},
    )


# Документация ARMory (MkDocs site)
site_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "site"))
if os.path.isdir(site_dir):
    app.mount("/docs", StaticFiles(directory=site_dir, html=True), name="docs")
    app.mount("/site", StaticFiles(directory=site_dir, html=True), name="landing-docs")

# Лендинг ARMory
landing_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "armory-landing"))
if os.path.isdir(landing_dir):
    app.mount("/landing", StaticFiles(directory=landing_dir, html=True), name="landing")
