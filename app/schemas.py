from pydantic import BaseModel, ConfigDict, Field, model_validator
from datetime import date, datetime
from typing import List, Literal, Optional
from app.models import DocType


class ProjectBase(BaseModel):
    name: str
    description: Optional[str] = None


class ProjectCreate(ProjectBase):
    pass


class ProjectUpdate(ProjectBase):
    name: Optional[str] = None
    description: Optional[str] = None


class ExtensionEnabledUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool


class ExtensionUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    url: str = Field(min_length=1, max_length=1000)
    description: str = Field(default="", max_length=500)
    health_url: Optional[str] = Field(default=None, max_length=1000)
    icon: str = Field(default="bi-box", max_length=100)


class DocumentItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    document_id: int
    title: Optional[str] = None
    item_type: DocType
    url: Optional[str] = None
    file_path: Optional[str] = None
    file_name: Optional[str] = None
    file_size: Optional[int] = None
    mime_type: Optional[str] = None
    category: Optional[str] = None
    content: Optional[str] = None
    sort_order: int = 0
    created_at: datetime


class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    project_id: int
    section_id: Optional[int] = None
    title: str
    description: Optional[str] = None
    category: Optional[str] = None
    sort_order: int = 0
    collapsed: bool = True
    created_at: datetime
    updated_at: datetime
    items: List[DocumentItemOut] = []


class SectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    project_id: int
    name: str
    description: Optional[str] = None
    sort_order: int = 0
    collapsed: bool = True
    created_at: datetime
    documents: List[DocumentOut] = []


class SectionCreate(BaseModel):
    name: str
    description: Optional[str] = None


class SectionUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None


class DocumentCreate(BaseModel):
    title: str
    description: Optional[str] = None
    category: Optional[str] = None


class DocumentUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    category: Optional[str] = None
    section_id: Optional[int] = None


class DocumentItemCreate(BaseModel):
    item_type: DocType
    url: Optional[str] = None
    content: Optional[str] = None


class DocumentItemUpdate(BaseModel):
    item_type: Optional[DocType] = None
    url: Optional[str] = None
    content: Optional[str] = None


class ReorderRequest(BaseModel):
    document_ids: List[int]
    section_id: Optional[int] = None


class DocumentItemReorderRequest(BaseModel):
    item_ids: List[int]


class SectionReorderRequest(BaseModel):
    section_ids: List[int]


class ProjectReorderRequest(BaseModel):
    project_ids: List[int]


class ProjectOut(ProjectBase):
    model_config = ConfigDict(from_attributes=True)
    id: int
    sort_order: int = 0
    created_at: datetime
    updated_at: datetime
    documents: List[DocumentOut] = []
    sections: List[SectionOut] = []
    unread_comments_count: int = 0


class ProjectDetailOut(ProjectOut):
    pass


class ProjectSummaryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str


class SidebarLinkOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    block_id: int
    title: str
    url: str
    note: Optional[str] = None
    sort_order: int = 0
    created_at: datetime


class SidebarLinkCreate(BaseModel):
    title: str
    url: str
    note: Optional[str] = None


class SidebarLinkUpdate(BaseModel):
    title: Optional[str] = None
    url: Optional[str] = None
    note: Optional[str] = None


class SidebarBlockOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    position: str
    title: str
    note: Optional[str] = None
    sort_order: int = 0
    collapsed: bool = True
    created_at: datetime
    links: List[SidebarLinkOut] = []


class SidebarBlockCreate(BaseModel):
    position: str
    title: str
    note: Optional[str] = None


class SidebarBlockUpdate(BaseModel):
    title: Optional[str] = None
    position: Optional[str] = None
    note: Optional[str] = None
    sort_order: Optional[int] = None
    collapsed: Optional[bool] = None


class SidebarBlockReorderRequest(BaseModel):
    block_ids: List[int]


class SidebarLinkReorderRequest(BaseModel):
    link_ids: List[int]


# ═══════════════════════════════════════════════════
# Комментарии проекта
# ═══════════════════════════════════════════════════

class ProjectCommentCreate(BaseModel):
    content: str


class ProjectCommentUpdate(BaseModel):
    content: str


class ProjectCommentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    project_id: int
    author_email: str
    author_name: str
    content: str
    created_at: datetime
    updated_at: datetime
    is_edited: bool = False


# ═══════════════════════════════════════════════════
# Глоссарий
# ═══════════════════════════════════════════════════

# ═══════════════════════════════════════════════════
# Kanban
# ═══════════════════════════════════════════════════

class AssigneeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    email: str
    created_at: datetime


class AssigneeCreate(BaseModel):
    name: str
    email: str


class TaskStatusOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    project_id: int
    name: str
    color: str = "#a78bfa"
    sort_order: int = 0
    created_at: datetime


class TaskStatusCreate(BaseModel):
    name: str
    color: Optional[str] = "#a78bfa"


class TaskStatusUpdate(BaseModel):
    name: Optional[str] = None
    color: Optional[str] = None


class TaskStatusReorderRequest(BaseModel):
    status_ids: List[int]


class TaskStatusHistoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    task_id: int
    status_id: int
    status_name: Optional[str] = None
    entered_at: datetime


class TaskAttachmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    task_id: int
    attachment_type: str
    title: Optional[str] = None
    url: Optional[str] = None
    file_path: Optional[str] = None
    created_at: datetime


def _validate_task_attachment_payload(
    attachment_type: str,
    url: Optional[str],
    file_path: Optional[str],
) -> None:
    """Проверяет, что поля вложения соответствуют его типу."""
    if attachment_type not in {"file", "link", "git"}:
        raise ValueError("Attachment type must be file, link, or git")
    if attachment_type == "file":
        if not file_path:
            raise ValueError("File attachments require an uploaded file")
        if file_path.casefold().startswith(("http://", "https://")):
            raise ValueError("File attachments require a stored file path")
        if url:
            raise ValueError("File attachments cannot contain a URL")
        return
    if not url:
        raise ValueError("Link attachments require a URL")
    if file_path:
        raise ValueError("Link attachments cannot contain a file")


class TaskAttachmentCreate(BaseModel):
    attachment_type: Literal["file", "link", "git"]
    title: Optional[str] = None
    url: Optional[str] = None
    file_path: Optional[str] = None

    @model_validator(mode="after")
    def validate_payload(self):
        _validate_task_attachment_payload(self.attachment_type, self.url, self.file_path)
        return self


class TaskAttachmentUpdate(BaseModel):
    title: Optional[str] = None
    url: Optional[str] = None


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    project_id: int
    status_id: int
    title: str
    description: Optional[str] = None
    priority: str = "medium"
    is_closed: bool = False
    start_date: Optional[datetime] = None
    work_started_at: Optional[datetime] = None
    due_date: Optional[datetime] = None
    assignee_email: Optional[str] = None
    assignee_emails: List[str] = []
    tags: Optional[str] = None
    list_name: Optional[str] = None
    result: Optional[str] = None
    estimated_minutes: Optional[int] = None
    sort_order: int = 0
    created_at: datetime
    updated_at: datetime
    status: Optional[TaskStatusOut] = None
    attachments: List[TaskAttachmentOut] = []
    work_seconds: int = 0
    testing_seconds: int = 0
    actual_seconds: int = 0
    time_tracking_status: Optional[Literal["running", "completed", "paused"]] = None
    manual_time_phase: Optional[Literal["work", "testing"]] = None
    active_time_phase: Optional[Literal["work", "testing"]] = None


class TaskTimeReportOut(TaskOut):
    period_work_seconds: int
    period_testing_seconds: int
    period_actual_seconds: int
    period_has_time: bool


class TaskCreate(BaseModel):
    status_id: int
    title: Optional[str] = None
    description: Optional[str] = None
    priority: Optional[str] = "medium"
    is_closed: Optional[bool] = False
    start_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    assignee_email: Optional[str] = None
    assignee_emails: Optional[List[str]] = None
    tags: Optional[str] = None
    list_name: Optional[str] = None
    result: Optional[str] = None
    estimated_minutes: Optional[int] = Field(default=None, ge=0)


class TaskUpdate(BaseModel):
    status_id: Optional[int] = None
    title: Optional[str] = None
    description: Optional[str] = None
    description_append: Optional[str] = None
    priority: Optional[str] = None
    is_closed: Optional[bool] = None
    start_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    assignee_email: Optional[str] = None
    assignee_emails: Optional[List[str]] = None
    tags: Optional[str] = None
    list_name: Optional[str] = None
    result: Optional[str] = None
    result_append: Optional[str] = None
    estimated_minutes: Optional[int] = Field(default=None, ge=0)
    work_seconds: Optional[int] = Field(default=None, ge=0)
    testing_seconds: Optional[int] = Field(default=None, ge=0)
    actual_seconds: Optional[int] = Field(default=None, ge=0)

    @model_validator(mode="after")
    def validate_text_update_modes(self):
        if self.description is not None and self.description_append is not None:
            raise ValueError("Поля description и description_append нельзя передавать одновременно")
        if self.result is not None and self.result_append is not None:
            raise ValueError("Поля result и result_append нельзя передавать одновременно")
        return self


class TaskReorderRequest(BaseModel):
    status_id: int
    task_ids: List[int]


class TaskBulkCreate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    priority: Optional[str] = "medium"
    status_id: Optional[int] = None
    start_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    assignee_email: Optional[str] = None
    assignee_emails: Optional[List[str]] = None
    tags: Optional[str] = None
    list_name: Optional[str] = None
    project_id: Optional[int] = None
    estimated_minutes: Optional[int] = Field(default=None, ge=0)


class TaskBulkAttachment(BaseModel):
    attachment_type: Literal["file", "link", "git"]
    title: Optional[str] = None
    url: Optional[str] = None
    file_path: Optional[str] = None

    @model_validator(mode="after")
    def validate_payload(self):
        _validate_task_attachment_payload(self.attachment_type, self.url, self.file_path)
        return self


class TaskBulkRequest(BaseModel):
    tasks: List[TaskBulkCreate]
    attachments: List[TaskBulkAttachment] = []


class TaskBulkOut(BaseModel):
    created: List[TaskOut]
    count: int


class TaskBulkAddAttachmentsRequest(BaseModel):
    task_ids: List[int]
    attachments: List[TaskBulkAttachment] = []


class TaskBulkUpdate(BaseModel):
    status_id: Optional[int] = None
    priority: Optional[str] = None
    start_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    assignee_email: Optional[str] = None
    assignee_emails: Optional[List[str]] = None
    tags: Optional[str] = None
    list_name: Optional[str] = None
    is_closed: Optional[bool] = None


class TaskBulkUpdateRequest(BaseModel):
    task_ids: List[int]
    update: TaskBulkUpdate


class KanbanBoardOut(BaseModel):
    statuses: List[TaskStatusOut]
    tasks: List[TaskOut]


class KanbanColumnOut(BaseModel):
    name: str
    color: str


class GlobalKanbanColumnCreate(BaseModel):
    name: str
    color: Optional[str] = "#a78bfa"


class GlobalKanbanColumnUpdate(BaseModel):
    new_name: Optional[str] = None
    color: Optional[str] = None


class KanbanFiltersOut(BaseModel):
    projects: List[ProjectSummaryOut]
    priorities: List[str]
    assignees: List[AssigneeOut]
    tags: List[str]
    list_names: List[str]


class KanbanGlobalOut(BaseModel):
    columns: List[KanbanColumnOut]
    tasks: List[TaskOut]


class KanbanTaskStatusUpdate(BaseModel):
    column_name: str
    insert_top: bool = False


class TaskListTelegramConfig(BaseModel):
    is_global: bool = False
    project_id: int | None = None
    filters: dict = {}
    format: str = "todo"
    columns: List[str] = ["title", "status_name", "priority", "assignee_name", "due_date"]
    caption: str = "📋 <b>Список задач</b>"


class KanbanAttachmentExport(BaseModel):
    attachment_type: Literal["file", "link", "git"]
    title: Optional[str] = None
    url: Optional[str] = None
    file_path: Optional[str] = None

    @model_validator(mode="after")
    def validate_payload(self):
        _validate_task_attachment_payload(self.attachment_type, self.url, self.file_path)
        return self


class KanbanTaskExport(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = None
    title: Optional[str] = None
    description: Optional[str] = None
    priority: str = "medium"
    is_closed: bool = False
    start_date: Optional[datetime] = None
    due_date: Optional[datetime] = None
    assignee_email: Optional[str] = None
    assignee_emails: List[str] = []
    tags: Optional[str] = None
    list_name: Optional[str] = None
    result: Optional[str] = None
    estimated_minutes: Optional[int] = None
    sort_order: int = 0
    status_name: str
    attachments: List[KanbanAttachmentExport] = []


class TaskManualTimeStart(BaseModel):
    phase: Literal["work", "testing"]


class TaskTimeStatusUpdate(BaseModel):
    status_id: int = Field(gt=0)


class TaskTimeTrackingStatusUpdate(BaseModel):
    time_tracking_status: Literal["running", "completed", "paused"]
    phase: Optional[Literal["work", "testing"]] = None


class TaskTimeStart(BaseModel):
    worker_id: str = Field(min_length=1, max_length=128)
    phase: Literal["work", "testing"]


class TaskTimePause(BaseModel):
    worker_id: str = Field(min_length=1, max_length=128)
    completed: bool = False


class TaskTimeStateOut(BaseModel):
    active: bool
    time_tracking_status: Optional[Literal["running", "completed", "paused"]] = None
    task_id: Optional[int] = None
    phase: Optional[Literal["work", "testing"]] = None
    started_at: Optional[datetime] = None
    ended_at: Optional[datetime] = None


class TaskTimeExportRequest(BaseModel):
    task_ids: List[int] = Field(min_length=1)
    project_id: Optional[int] = Field(default=None, ge=1)
    date_from: Optional[date] = None
    date_to: Optional[date] = None

    @model_validator(mode="after")
    def validate_period(self):
        if self.date_from is not None and self.date_to is not None and self.date_from > self.date_to:
            raise ValueError("Начало периода не может быть позже его окончания")
        return self


class KanbanStatusExport(BaseModel):
    name: str
    color: str = "#a78bfa"
    sort_order: int = 0


class KanbanProjectExport(BaseModel):
    name: str
    description: Optional[str] = None
    statuses: List[KanbanStatusExport]
    tasks: List[KanbanTaskExport]


class KanbanExportOut(BaseModel):
    version: int = 1
    exported_at: datetime
    projects: List[KanbanProjectExport]


class KanbanImportIn(BaseModel):
    version: int
    exported_at: Optional[datetime] = None
    projects: List[KanbanProjectExport]
