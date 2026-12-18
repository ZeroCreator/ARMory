const API_BASE = '/api';

class ApiNetworkError extends Error {
    constructor(cause) {
        super(cause?.message || String(cause));
        this.name = 'ApiNetworkError';
    }
}

async function api(url, options = {}) {
    let res;
    try {
        res = await fetch(url, options);
    } catch (error) {
        throw new ApiNetworkError(error);
    }
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
    }
    if (res.status === 204) return null;
    return res.json();
}

function formatDateDayMonthYear(value) {
    if (!value) return '';
    const rawValue = value instanceof Date ? '' : String(value).trim();
    const dateOnly = rawValue.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) return `${dateOnly[3]}.${dateOnly[2]}.${dateOnly[1]}`;

    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    }).format(date);
}

function formatDateTimeDayMonthYear(value) {
    if (value === null || value === undefined || value === '') return '';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const time = new Intl.DateTimeFormat('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
    }).format(date);
    return `${formatDateDayMonthYear(date)} ${time}`;
}

function formatDate(iso) {
    return iso ? formatDateTimeDayMonthYear(iso) : '';
}

function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024*1024) return (bytes/1024).toFixed(1) + ' KB';
    return (bytes/1024/1024).toFixed(1) + ' MB';
}

function showToast(message, type = 'success') {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.className = 'toast-container p-3';
        container.style.position = 'fixed';
        container.style.bottom = '1rem';
        container.style.right = '1rem';
        container.style.left = 'auto';
        container.style.top = 'auto';
        container.style.zIndex = '9999';
        document.body.appendChild(container);
    }

    const toastEl = document.createElement('div');
    toastEl.className = `toast align-items-center text-bg-${type} border-0 rounded-pill`;
    toastEl.setAttribute('role', 'alert');
    toastEl.innerHTML = `
        <div class="d-flex">
            <div class="toast-body">${escapeHtml(message)}</div>
            <button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button>
        </div>
    `;
    container.appendChild(toastEl);
    const toast = new bootstrap.Toast(toastEl, { delay: 3000 });
    toast.show();
    toastEl.addEventListener('hidden.bs.toast', () => toastEl.remove());
}

function showConfirm(message, title = 'Подтверждение') {
    return new Promise((resolve) => {
        const modalEl = document.getElementById('customDialogModal');
        const titleEl = document.getElementById('custom-dialog-title');
        const messageEl = document.getElementById('custom-dialog-message');
        const inputEl = document.getElementById('custom-dialog-input');
        const confirmBtn = document.getElementById('custom-dialog-confirm');
        const cancelBtn = document.getElementById('custom-dialog-cancel');
        const closeBtn = document.getElementById('custom-dialog-close');
        if (!modalEl || !messageEl || !confirmBtn || !cancelBtn) {
            resolve(false);
            return;
        }

        titleEl.textContent = title;
        messageEl.textContent = message;
        inputEl.style.display = 'none';
        inputEl.value = '';
        confirmBtn.textContent = 'OK';

        const cleanup = () => {
            confirmBtn.onclick = null;
            cancelBtn.onclick = null;
            closeBtn.onclick = null;
            modalEl.removeEventListener('hidden.bs.modal', onHidden);
        };
        const onHidden = () => {
            cleanup();
            resolve(false);
        };

        confirmBtn.onclick = () => {
            cleanup();
            bootstrap.Modal.getInstance(modalEl)?.hide();
            resolve(true);
        };
        cancelBtn.onclick = () => {
            cleanup();
            bootstrap.Modal.getInstance(modalEl)?.hide();
            resolve(false);
        };
        closeBtn.onclick = () => {
            cleanup();
            bootstrap.Modal.getInstance(modalEl)?.hide();
            resolve(false);
        };
        modalEl.addEventListener('hidden.bs.modal', onHidden);

        bootstrap.Modal.getOrCreateInstance(modalEl).show();
    });
}

function showPrompt(message, defaultValue = '', title = 'Ввод') {
    return new Promise((resolve) => {
        const modalEl = document.getElementById('customDialogModal');
        const titleEl = document.getElementById('custom-dialog-title');
        const messageEl = document.getElementById('custom-dialog-message');
        const inputEl = document.getElementById('custom-dialog-input');
        const confirmBtn = document.getElementById('custom-dialog-confirm');
        const cancelBtn = document.getElementById('custom-dialog-cancel');
        const closeBtn = document.getElementById('custom-dialog-close');
        if (!modalEl || !messageEl || !inputEl || !confirmBtn || !cancelBtn) {
            resolve(null);
            return;
        }

        titleEl.textContent = title;
        messageEl.textContent = message;
        inputEl.style.display = 'block';
        inputEl.value = defaultValue || '';
        confirmBtn.textContent = 'Сохранить';

        const cleanup = () => {
            confirmBtn.onclick = null;
            cancelBtn.onclick = null;
            closeBtn.onclick = null;
            modalEl.removeEventListener('hidden.bs.modal', onHidden);
        };
        const onHidden = () => {
            cleanup();
            resolve(null);
        };
        const submit = () => {
            const value = inputEl.value.trim();
            cleanup();
            bootstrap.Modal.getInstance(modalEl)?.hide();
            resolve(value || null);
        };

        confirmBtn.onclick = submit;
        cancelBtn.onclick = () => {
            cleanup();
            bootstrap.Modal.getInstance(modalEl)?.hide();
            resolve(null);
        };
        closeBtn.onclick = () => {
            cleanup();
            bootstrap.Modal.getInstance(modalEl)?.hide();
            resolve(null);
        };
        inputEl.onkeydown = (e) => {
            if (e.key === 'Enter') submit();
        };
        modalEl.addEventListener('hidden.bs.modal', onHidden);

        bootstrap.Modal.getOrCreateInstance(modalEl).show();
        setTimeout(() => inputEl.focus(), 100);
    });
}

function isLocalhost() {
    const host = window.location.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
}


function autoExpandTextarea(ta) {
    if (!ta) return;
    ta.classList.add('expanded-textarea');
    ta.style.height = 'auto';
    ta.style.height = ta.scrollHeight + 'px';
}

function collapseTextarea(ta) {
    if (!ta) return;
    ta.classList.remove('expanded-textarea');
    ta.style.height = '';
}

function toggleTextareaExpand(btn) {
    const wrap = btn.closest('.mb-3') || btn.parentElement;
    const ta = wrap?.querySelector('textarea.expandable-textarea');
    if (!ta) return;
    const isExpanded = ta.classList.contains('expanded-textarea');
    if (isExpanded) {
        collapseTextarea(ta);
        btn.innerHTML = '<i class="bi bi-arrows-angle-expand me-1"></i> Развернуть';
    } else {
        autoExpandTextarea(ta);
        btn.innerHTML = '<i class="bi bi-arrows-angle-contract me-1"></i> Свернуть';
    }
}


// ═══════════════════════════════════════════════════
// Категории
// ═══════════════════════════════════════════════════

const CATEGORY_ICONS = {
    image:        'bi-image',
    video:        'bi-camera-video',
    audio:        'bi-music-note-beamed',
    pdf:          'bi-file-earmark-pdf',
    word:         'bi-file-earmark-word',
    spreadsheet:  'bi-file-earmark-excel',
    presentation: 'bi-file-earmark-slides',
    archive:      'bi-file-zip',
    code:         'bi-file-code',
    text:         'bi-file-text',
    drive:        'bi-google',
    docs:         'bi-file-earmark-word',
    sheets:       'bi-file-earmark-spreadsheet',
    slides:       'bi-file-earmark-slides',
    youtube:      'bi-youtube',
    figma:        'bi-palette',
    notion:       'bi-journal-text',
    github:       'bi-github',
    gitlab:       'bi-git',
    link:         'bi-link-45deg',
    file:         'bi-file-earmark',
    note:         'bi-sticky',
};

const CATEGORY_LABELS = {
    image:        'Изображение',
    video:        'Видео',
    audio:        'Аудио',
    pdf:          'PDF',
    word:         'Word',
    spreadsheet:  'Excel',
    presentation: 'PowerPoint',
    archive:      'Архив',
    code:         'Код',
    text:         'Текст',
    drive:        'Google Drive',
    docs:         'Google Docs',
    sheets:       'Google Sheets',
    slides:       'Google Slides',
    youtube:      'YouTube',
    figma:        'Figma',
    notion:       'Notion',
    github:       'GitHub',
    gitlab:       'GitLab',
    link:         'Ссылка',
    file:         'Файл',
    note:         'Заметка',
};

function getCategoryIcon(cat) {
    return CATEGORY_ICONS[cat] || CATEGORY_ICONS.file;
}

function getCategoryLabel(cat) {
    return CATEGORY_LABELS[cat] || null;
}

function getItemLabel(item) {
    const known = getCategoryLabel(getItemCategory(item));
    if (known) return known;
    if (item.file_name) {
        const parts = item.file_name.split('.');
        if (parts.length > 1) return parts.pop().toUpperCase();
    }
    return item.item_type === 'link' ? 'Ссылка' : 'Файл';
}

function detectCategoryFromItem(item) {
    if (item.item_type === 'link') {
        const u = (item.url || '').toLowerCase();
        if (u.includes('youtube.com') || u.includes('youtu.be')) return 'youtube';
        if (u.includes('drive.google.com')) return 'drive';
        if (u.includes('docs.google.com/document')) return 'docs';
        if (u.includes('docs.google.com/spreadsheets')) return 'sheets';
        if (u.includes('docs.google.com/presentation')) return 'slides';
        if (u.includes('figma.com')) return 'figma';
        if (u.includes('notion.so')) return 'notion';
        if (u.includes('github.com')) return 'github';
        if (u.includes('gitlab.com')) return 'gitlab';
        return 'link';
    }
    const fn = (item.file_name || '').toLowerCase();
    const ext = fn.split('.').pop();
    const map = {
        jpg:'image', jpeg:'image', png:'image', gif:'image', svg:'image', webp:'image',
        mp4:'video', avi:'video', mov:'video', mkv:'video', webm:'video',
        mp3:'audio', wav:'audio', ogg:'audio', flac:'audio',
        pdf:'pdf',
        doc:'word', docx:'word', rtf:'word',
        xls:'spreadsheet', xlsx:'spreadsheet', ods:'spreadsheet', csv:'spreadsheet',
        ppt:'presentation', pptx:'presentation', odp:'presentation',
        zip:'archive', rar:'archive', '7z':'archive', tar:'archive', gz:'archive',
        py:'code', js:'code', ts:'code', html:'code', css:'code', json:'code', yaml:'code', yml:'code', toml:'code', sql:'code',
        txt:'text', md:'text', log:'text',
    };
    return map[ext] || 'file';
}

function getItemCategory(item) {
    return item.category && item.category !== 'file'
        ? item.category
        : detectCategoryFromItem(item);
}

// ═══════════════════════════════════════════════════
// ПРОЕКТЫ
// ═══════════════════════════════════════════════════

let allProjects = [];
let currentProjectsPage = 1;
const PROJECTS_PER_PAGE = 12;

async function loadProjects() {
    const container = document.getElementById('projects-list');
    try {
        const projects = await api(`${API_BASE}/projects`);
        allProjects = projects;
        currentProjectsPage = 1;
        renderProjectsPage();
        if (document.getElementById('calendar-events-container')) {
            renderCalendarEventsList();
        }
        startUnreadStream();
    } catch (e) {
        container.innerHTML = `<div class="alert alert-danger">Ошибка загрузки: ${e.message}</div>`;
        document.getElementById('projects-pagination').innerHTML = '';
    }
}

let unreadEventSource = null;

function startUnreadStream() {
    if (unreadEventSource || !window.EventSource) return;
    if (!document.getElementById('projects-list') && !document.getElementById('task-time-table')) return;
    const eventsUrl = new URL(`${API_BASE}/events`, window.location.origin);
    if (dailyNewsDate) eventsUrl.searchParams.set('daily_date', dailyNewsDate);
    unreadEventSource = new EventSource(eventsUrl);
    unreadEventSource.addEventListener('kanban', event => {
        try {
            window.dispatchEvent(new CustomEvent('armory:kanban', { detail: JSON.parse(event.data) }));
        } catch (error) {
            console.error('Не удалось обработать событие Kanban:', error);
        }
    });
    unreadEventSource.addEventListener('open', () => {
        window.dispatchEvent(new Event('armory:events-connected'));
    });
    unreadEventSource.addEventListener('unread', (e) => {
        loadUnreadCountsAndUpdateBells();
    });
    unreadEventSource.addEventListener('daily', () => {
        loadDailyNews();
    });
    unreadEventSource.onerror = (e) => {
        console.error('events stream error:', e);
    };
}

async function loadUnreadCountsAndUpdateBells() {
    try {
        const counts = await api(`${API_BASE}/projects/unread`);
        updateUnreadBells(counts);
    } catch (e) {
        console.error('load unread counts failed:', e);
    }
}

function updateUnreadBells(counts) {
    Object.entries(counts).forEach(([id, count]) => {
        const existing = allProjects.find(p => p.id === parseInt(id, 10));
        if (existing) existing.unread_comments_count = count;
    });

    document.querySelectorAll('.project-col').forEach(col => {
        const id = parseInt(col.dataset.id, 10);
        const count = counts[id] || 0;
        const card = col.querySelector('.project-card');
        if (!card) return;
        let bell = card.querySelector('.project-unread-bell');
        if (count > 0) {
            if (!bell) {
                bell = document.createElement('div');
                bell.className = 'project-unread-bell';
                bell.innerHTML = '<i class="bi bi-bell-fill"></i>';
                card.insertBefore(bell, card.firstChild);
            }
        } else if (bell) {
            bell.remove();
        }
    });
}

window.addEventListener('pagehide', () => {
    if (unreadEventSource) {
        unreadEventSource.close();
        unreadEventSource = null;
    }
});

window.addEventListener('pageshow', () => {
    if (document.getElementById('projects-list') || document.getElementById('task-time-table')) {
        startUnreadStream();
    }
    if (document.getElementById('projects-list')) {
        loadUnreadCountsAndUpdateBells();
    }
});

function renderProjectsPage() {
    const container = document.getElementById('projects-list');
    const paginationContainer = document.getElementById('projects-pagination');
    const projects = allProjects;

    if (!projects.length) {
        container.innerHTML = `
            <div class="empty-state">
                <i class="bi bi-folder"></i>
                <p>Проектов пока нет. Создайте первый проект!</p>
            </div>`;
        paginationContainer.innerHTML = '';
        return;
    }

    const totalPages = Math.ceil(projects.length / PROJECTS_PER_PAGE);
    const start = (currentProjectsPage - 1) * PROJECTS_PER_PAGE;
    const end = start + PROJECTS_PER_PAGE;
    const pageProjects = projects.slice(start, end);

    container.innerHTML = pageProjects.map((p, idx) => `
        <div class="col-lg-6 col-xl-6 col-xxl-4 project-col fade-in" data-id="${p.id}">
            <div class="project-card" data-href="/projects/${p.id}" oncontextmenu="handleShareContextMenu(event, '/projects/${p.id}')">
                ${p.unread_comments_count > 0 ? '<div class="project-unread-bell"><i class="bi bi-bell-fill"></i></div>' : ''}
                <div class="project-drag-handle"><i class="bi bi-grip-vertical"></i></div>
                <div>
                    <div class="project-title">${escapeHtml(p.name)}</div>
                    <div class="project-desc">${escapeHtml(p.description || 'Без описания')}</div>
                </div>
                <div class="project-meta d-flex justify-content-between">
                    <span><i class="bi bi-folder me-1"></i>${p.sections?.length ?? 0} разделов, <i class="bi bi-files me-1"></i>${p.documents?.length ?? 0} групп</span>
                    <span>${formatDate(p.updated_at)}</span>
                </div>
            </div>
        </div>
    `).join('');

    container.querySelectorAll('.project-card').forEach(card => {
        card.addEventListener('click', (e) => {
            if (e.target.closest('.project-drag-handle')) return;
            location.href = card.dataset.href;
        });
    });

    renderPagination('projects-pagination', currentProjectsPage, totalPages, (page) => {
        currentProjectsPage = page;
        renderProjectsPage();
    }, container);

    initProjectSortable();
}

function renderProjectsPagination(totalPages) {
    let html = '';
    for (let i = 1; i <= totalPages; i++) {
        const activeClass = i === currentProjectsPage ? 'active' : '';
        html += `<button class="pagination-btn ${activeClass}" data-page="${i}">${i}</button>`;
    }
    return html;
}

/**
 * Рендерит числовую пагинацию в указанный контейнер.
 * @param {string} containerId - id DOM-элемента для пагинации
 * @param {number} currentPage - текущая страница (1-based)
 * @param {number} totalPages - общее число страниц
 * @param {function(number):void} onPageChange - колбэк, вызываемый с новой страницей (1-based)
 * @param {HTMLElement|null} scrollTarget - элемент, к которому прокрутить после смены страницы
 */
function renderPagination(containerId, currentPage, totalPages, onPageChange, scrollTarget) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (totalPages <= 1) {
        container.innerHTML = '';
        return;
    }

    // Строгое представление: 3 цифры + многоточие + последняя страница
    const windowSize = 3;
    const half = Math.floor(windowSize / 2);
    let start = Math.max(1, currentPage - half);
    let end = Math.min(totalPages, currentPage + half);

    if (end - start + 1 < windowSize) {
        if (start === 1) {
            end = Math.min(totalPages, start + windowSize - 1);
        } else if (end === totalPages) {
            start = Math.max(1, end - windowSize + 1);
        }
    }

    const pages = [];
    for (let i = start; i <= end; i++) pages.push(i);
    if (end < totalPages) {
        pages.push('ellipsis');
        pages.push(totalPages);
    }

    let html = '';
    html += `<button class="pagination-btn pagination-btn-nav" data-page="${currentPage - 1}" aria-label="Назад" ${currentPage === 1 ? 'disabled' : ''}>` +
            `<i class="bi bi-chevron-left"></i></button>`;

    pages.forEach(p => {
        if (p === 'ellipsis') {
            html += `<span class="pagination-btn pagination-btn-ellipsis" aria-hidden="true">...</span>`;
        } else {
            const activeClass = p === currentPage ? 'active' : '';
            html += `<button class="pagination-btn ${activeClass}" data-page="${p}" aria-label="Страница ${p}">${p}</button>`;
        }
    });

    html += `<button class="pagination-btn pagination-btn-nav" data-page="${currentPage + 1}" aria-label="Вперёд" ${currentPage === totalPages ? 'disabled' : ''}>` +
            `<i class="bi bi-chevron-right"></i></button>`;

    container.innerHTML = html;

    container.querySelectorAll('.pagination-btn[data-page]').forEach(btn => {
        btn.addEventListener('click', () => {
            if (btn.disabled) return;
            const page = parseInt(btn.dataset.page, 10);
            onPageChange(page);
            if (scrollTarget) scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
    });
}

let projectSortable = null;

function initProjectSortable() {
    const el = document.getElementById('projects-list');
    if (!el) return;
    if (projectSortable) projectSortable.destroy();

    projectSortable = Sortable.create(el, {
        animation: 150,
        handle: '.project-drag-handle',
        draggable: '.project-col',
        forceFallback: true,
        fallbackClass: 'sortable-drag',
        ghostClass: 'sortable-ghost',
        dragClass: 'sortable-drag',
        onEnd: function () {
            const ids = Array.from(el.children)
                .filter(child => child.classList.contains('project-col'))
                .map(child => parseInt(child.dataset.id));
            if (ids.length > 1) {
                reorderProjects(ids);
            }
        }
    });
}

async function reorderProjects(projectIds) {
    try {
        await api(`${API_BASE}/projects/reorder`, {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({project_ids: projectIds})
        });
        // Обновить локальный порядок для текущей страницы
        const start = (currentProjectsPage - 1) * PROJECTS_PER_PAGE;
        const end = Math.min(start + PROJECTS_PER_PAGE, allProjects.length);
        const projectMap = new Map(allProjects.map(p => [p.id, p]));
        const reordered = projectIds.map(id => projectMap.get(id)).filter(Boolean);
        allProjects = allProjects.slice(0, start).concat(reordered).concat(allProjects.slice(end));
    } catch (e) {
        console.error('Reorder projects failed:', e);
        loadProjects();
    }
}

async function createProject() {
    const form = document.getElementById('project-form');
    const data = Object.fromEntries(new FormData(form));
    if (!data.name.trim()) {
        showToast('Введите название проекта', 'warning');
        return;
    }
    try {
        await api(`${API_BASE}/projects`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(data)
        });
        form.reset();
        bootstrap.Modal.getInstance(document.getElementById('projectModal')).hide();
        loadProjects();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

// ═══════════════════════════════════════════════════
// ДЕТАЛИ ПРОЕКТА
// ═══════════════════════════════════════════════════

async function loadProject(id) {
    const header = document.getElementById('project-header');
    try {
        const p = await api(`${API_BASE}/projects/${id}`);
        header.innerHTML = `
            <div class="d-flex justify-content-between align-items-start fade-in" oncontextmenu="handleShareContextMenu(event, '/projects/${p.id}')">
                <div>
                    <h2>${escapeHtml(p.name)}</h2>
                    <p class="text-muted mb-0">${escapeHtml(p.description || 'Без описания')}</p>
                </div>
                <button class="btn btn-outline-primary" data-bs-toggle="modal" data-bs-target="#editProjectModal" onclick="fillEditForm(${JSON.stringify(p).replace(/"/g,'&quot;')})">
                    <i class="bi bi-pencil"></i> Редактировать
                </button>
            </div>
            <hr>`;
    } catch (e) {
        header.innerHTML = `<div class="alert alert-danger">Ошибка загрузки проекта: ${e.message}</div>`;
    }
}

function fillEditForm(p) {
    const f = document.getElementById('edit-project-form');
    f.name.value = p.name;
    f.description.value = p.description || '';
    f.dataset.id = p.id;
}

async function updateProject() {
    const f = document.getElementById('edit-project-form');
    const id = f.dataset.id;
    const data = { name: f.name.value, description: f.description.value };
    try {
        await api(`${API_BASE}/projects/${id}`, {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(data)
        });
        bootstrap.Modal.getInstance(document.getElementById('editProjectModal')).hide();
        loadProject(id);
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

async function deleteProject() {
    if (!(await showConfirm('Удалить проект и все документы?'))) return;
    const f = document.getElementById('edit-project-form');
    const id = f.dataset.id;
    try {
        await api(`${API_BASE}/projects/${id}`, { method: 'DELETE' });
        location.href = '/';
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

// ═══════════════════════════════════════════════════
// РАЗДЕЛЫ
// ═══════════════════════════════════════════════════

let sectionsCache = [];
let sectionSortable = null;
let projectEventSource = null;
let projectReloadTimer = null;

function connectProjectEvents(projectId) {
    if (!window.EventSource || projectEventSource) return;
    projectEventSource = new EventSource(`${API_BASE}/events`);
    projectEventSource.addEventListener('project', (e) => {
        try {
            const event = JSON.parse(e.data);
            const projectIds = event.project_ids || [event.project_id];
            if (!projectIds.includes(projectId)) return;
            clearTimeout(projectReloadTimer);
            projectReloadTimer = setTimeout(() => {
                if (event.type === 'project_changed') loadProject(projectId);
                else if (event.type === 'calendar_changed') loadProjectCalendarEvents();
                else loadSections(projectId);
            }, 150);
        } catch (err) {
            console.error('Failed to parse project SSE event:', err);
        }
    });
    projectEventSource.addEventListener('unread', (e) => {
        try {
            const event = JSON.parse(e.data);
            if (event.project_id === projectId && event.type === 'comments_changed') loadProjectComments(projectId);
        } catch (err) {
            console.error('Failed to parse comments SSE event:', err);
        }
    });
    window.addEventListener('beforeunload', () => {
        projectEventSource?.close();
        projectEventSource = null;
    });
}

async function saveProjectCollapseState(kind, id, collapsed) {
    const data = new FormData();
    data.set('collapsed', String(collapsed));
    const resource = kind === 'section' ? `sections/${id}` : `documents/${id}`;
    await api(`${API_BASE}/projects/${PROJECT_ID}/${resource}`, {
        method: 'PATCH',
        body: data,
    });
}

async function toggleSection(sectionId) {
    const card = document.querySelector(`.section-card[data-id="${sectionId}"]`);
    if (!card) return;
    const body = card.querySelector('.section-body');
    const icon = card.querySelector('.section-toggle-icon');
    if (body) body.classList.toggle('d-none');
    const collapsed = body ? body.classList.contains('d-none') : true;
    if (icon) {
        icon.classList.toggle('bi-chevron-down');
        icon.classList.toggle('bi-chevron-right');
    }
    try {
        await saveProjectCollapseState('section', sectionId, collapsed);
    } catch (e) {
        console.error('Failed to save section state:', e);
        loadSections(PROJECT_ID);
    }
}

async function toggleGroup(groupId) {
    const card = document.querySelector(`.doc-group[data-id="${groupId}"]`);
    if (!card) return;
    const body = card.querySelector('.doc-group-body');
    const icon = card.querySelector('.group-toggle-icon');
    if (body) body.classList.toggle('d-none');
    const collapsed = body ? body.classList.contains('d-none') : true;
    if (icon) {
        icon.classList.toggle('bi-chevron-down');
        icon.classList.toggle('bi-chevron-right');
    }
    try {
        await saveProjectCollapseState('group', groupId, collapsed);
    } catch (e) {
        console.error('Failed to save group state:', e);
        loadSections(PROJECT_ID);
    }
}

async function expandSection(sectionId) {
    const card = document.querySelector(`.section-card[data-id="${sectionId}"]`);
    if (!card) return;
    const body = card.querySelector('.section-body');
    if (body && !body.classList.contains('d-none')) return;
    const icon = card.querySelector('.section-toggle-icon');
    if (body) body.classList.remove('d-none');
    if (icon) {
        icon.classList.remove('bi-chevron-right');
        icon.classList.add('bi-chevron-down');
    }
    try {
        await saveProjectCollapseState('section', sectionId, false);
    } catch (e) {
        console.error('Failed to expand section:', e);
    }
}

async function expandGroup(groupId) {
    const card = document.querySelector(`.doc-group[data-id="${groupId}"]`);
    if (!card) return;
    const body = card.querySelector('.doc-group-body');
    const wasCollapsed = body && body.classList.contains('d-none');
    const icon = card.querySelector('.group-toggle-icon');
    if (body) body.classList.remove('d-none');
    if (icon) {
        icon.classList.remove('bi-chevron-right');
        icon.classList.add('bi-chevron-down');
    }
    if (wasCollapsed) {
        try {
            await saveProjectCollapseState('group', groupId, false);
        } catch (e) {
            console.error('Failed to expand group:', e);
        }
    }
    const sectionCard = card.closest('.section-card');
    if (sectionCard) {
        const sectionId = parseInt(sectionCard.dataset.id, 10);
        if (sectionId) expandSection(sectionId);
    }
}

async function loadSections(projectId) {
    const container = document.getElementById('documents-list');
    const header = document.getElementById('content-header');
    try {
        const [sections, ungrouped] = await Promise.all([
            api(`${API_BASE}/projects/${projectId}/sections`),
            api(`${API_BASE}/projects/${projectId}/documents`)
        ]);
        sectionsCache = sections || [];
        const hasContent = (sections && sections.length) || (ungrouped && ungrouped.length);
        if (!hasContent) {
            if (header) header.textContent = 'Разделы и группы';
            container.innerHTML = `
                <div class="empty-state">
                    <i class="bi bi-file-earmark-text"></i>
                    <p>Разделов и групп пока нет. Создайте первый раздел или группу!</p>
                </div>`;
            return;
        }
        if (header) {
            if (sections && sections.length) {
                header.textContent = 'Разделы';
            } else {
                header.textContent = 'Группы';
            }
        }
        let html = '';
        if (sections && sections.length) {
            html += sections.map((s, idx) => renderSection(s, idx)).join('');
        }
        if (ungrouped && ungrouped.length) {
            html += renderUngrouped(ungrouped);
        }
        container.innerHTML = html;
        initSectionSortable(projectId);
        document.querySelectorAll('.section-body, .ungrouped-block').forEach(el => {
            initGroupSortable(projectId, el);
        });
        document.querySelectorAll('.doc-group-body').forEach(el => {
            initItemSortable(projectId, el);
        });
        handleOpenItemFromUrl();
    } catch (e) {
        container.innerHTML = `<div class="alert alert-danger">Ошибка загрузки: ${e.message}</div>`;
    }
}

function toggleItemHighlight(itemEl) {
    if (!itemEl) return;
    const isHighlighted = itemEl.classList.contains('doc-item-highlighted');
    document.querySelectorAll('.doc-item-highlighted').forEach(el => el.classList.remove('doc-item-highlighted'));
    if (!isHighlighted) {
        itemEl.classList.add('doc-item-highlighted');
    }
}

function handleOpenItemFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const openItemId = params.get('open_item');
    const openSectionId = params.get('open_section');
    const openGroupId = params.get('open_group');

    if (openSectionId) {
        const sectionId = parseInt(openSectionId, 10);
        if (sectionId) {
            expandSection(sectionId);
            const el = document.querySelector(`.section-card[data-id="${sectionId}"]`);
            if (el) {
                setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 100);
            }
        }
    }

    if (openGroupId) {
        const groupId = parseInt(openGroupId, 10);
        if (groupId) {
            expandGroup(groupId);
            const el = document.querySelector(`.doc-group[data-id="${groupId}"]`);
            if (el) {
                setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 100);
            }
        }
    }

    if (!openItemId) {
        clearOpenUrlParams();
        return;
    }

    const itemId = parseInt(openItemId, 10);
    if (!itemId) {
        clearOpenUrlParams();
        return;
    }

    const itemEl = document.querySelector(`.doc-item[data-id="${itemId}"]`);
    if (!itemEl) {
        clearOpenUrlParams();
        return;
    }

    // Развернуть раздел, если элемент внутри раздела
    const sectionCard = itemEl.closest('.section-card');
    if (sectionCard) {
        const sectionId = parseInt(sectionCard.dataset.id, 10);
        expandSection(sectionId);
    }

    // Развернуть группу
    const groupEl = itemEl.closest('.doc-group');
    if (groupEl) {
        const groupId = parseInt(groupEl.dataset.id, 10);
        expandGroup(groupId);
    }

    // Подсветить элемент
    toggleItemHighlight(itemEl);

    // Прокрутить к элементу
    setTimeout(() => {
        itemEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);

    // Открыть предпросмотр файла
    let itemData = null;
    try {
        itemData = JSON.parse(itemEl.dataset.item.replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
    } catch (e) {
        console.warn('Failed to parse item data for preview', e);
    }
    if (itemData && itemData.item_type !== 'link') {
        setTimeout(() => {
            openItemPreview(itemData);
        }, 400);
    }

    // Очистить параметры URL, чтобы при обновлении страницы не открывалось повторно
    clearOpenUrlParams();
}

function clearOpenUrlParams() {
    if (!window.history.replaceState) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('open_item');
    url.searchParams.delete('open_section');
    url.searchParams.delete('open_group');
    window.history.replaceState({}, '', url.toString());
}

function renderSection(section, idx) {
    const collapsed = section.collapsed !== false;
    const docsHtml = (section.documents || []).map((d, iidx) => renderGroup(d, iidx)).join('');
    const descHtml = section.description ? `<div class="section-desc small">${escapeHtml(section.description)}</div>` : '';
    return `
        <div class="section-card mb-3 fade-in" data-id="${section.id}">
            <div class="section-header" onclick="toggleSection(${section.id})" oncontextmenu="handleShareContextMenu(event, '/projects/${PROJECT_ID}?open_section=${section.id}')">
                <div class="d-flex align-items-center gap-2 flex-fill">
                    <div class="doc-drag-handle section-drag-handle" onclick="event.stopPropagation()"><i class="bi bi-grip-vertical"></i></div>
                    <i class="bi ${collapsed ? 'bi-chevron-right' : 'bi-chevron-down'} section-toggle-icon"></i>
                    <div>
                        <div class="d-flex align-items-center gap-2">
                            <h5 class="mb-0 section-title">${escapeHtml(section.name)}</h5>
                            <span class="text-muted small">${section.documents?.length || 0} групп</span>
                        </div>
                        ${descHtml}
                    </div>
                </div>
                <div class="section-actions" onclick="event.stopPropagation()">
                    <button class="btn btn-sm btn-outline-primary" onclick="showAddGroupModal(${section.id})"><i class="bi bi-plus-lg"></i></button>
                    <button class="btn btn-sm btn-outline-secondary" onclick="showEditSectionModal(${section.id}, '${escapeHtml(section.name).replace(/'/g, "\\'")}', '${escapeHtml(section.description || '').replace(/'/g, "\\'")}')"><i class="bi bi-pencil"></i></button>
                    <button class="btn btn-sm btn-outline-danger" onclick="deleteSection(${section.id})"><i class="bi bi-trash"></i></button>
                </div>
            </div>
            <div class="section-body ${collapsed ? 'd-none' : ''}" data-section-id="${section.id}">
                ${docsHtml || '<div class="text-muted small py-2">Нет групп — добавьте группу в этот раздел</div>'}
            </div>
        </div>`;
}

function renderUngrouped(docs) {
    const docsHtml = docs.map((d, idx) => renderGroup(d, idx)).join('');
    return `
        <div class="ungrouped-block mb-4" data-section-id="">
            ${docsHtml}
        </div>`;
}

function renderGroup(doc, idx) {
    const itemsHtml = (doc.items || []).map((item, iidx) => renderItem(doc, item, iidx)).join('');
    const emptyItems = !doc.items || !doc.items.length
        ? '<div class="text-muted small ps-2">Нет материалов — добавьте ссылку или файл</div>'
        : '';
    const descHtml = doc.description ? `<div class="group-desc small">${escapeHtml(doc.description)}</div>` : '';

    const groupCollapsed = doc.collapsed !== false;
    return `
        <div class="doc-group fade-in" data-id="${doc.id}">
            <div class="doc-group-header" onclick="toggleGroup(${doc.id})" oncontextmenu="handleShareContextMenu(event, '/projects/${PROJECT_ID}?open_group=${doc.id}')">
                <div class="d-flex justify-content-between align-items-center">
                    <div class="d-flex align-items-center gap-2">
                        <div class="doc-drag-handle" onclick="event.stopPropagation()"><i class="bi bi-grip-vertical"></i></div>
                        <i class="bi ${groupCollapsed ? 'bi-chevron-right' : 'bi-chevron-down'} group-toggle-icon"></i>
                        <div>
                            <h5 class="mb-0 doc-group-title">${escapeHtml(doc.title)}</h5>
                            ${descHtml}
                        </div>
                    </div>
                    <div class="doc-group-actions" onclick="event.stopPropagation()">
                        <button class="btn btn-sm btn-outline-primary" onclick="event.stopPropagation(); showAddItemModal(${doc.id})">
                            <i class="bi bi-plus-lg"></i>
                        </button>
                        <button class="btn btn-sm btn-outline-secondary" onclick="event.stopPropagation(); showEditGroupModal(${doc.id}, '${escapeHtml(doc.title).replace(/'/g, "\\'")}', ${doc.section_id === null ? 'null' : doc.section_id}, '${escapeHtml(doc.description || '').replace(/'/g, "\\'")}')">
                            <i class="bi bi-pencil"></i>
                        </button>
                        <button class="btn btn-sm btn-outline-danger" onclick="event.stopPropagation(); deleteGroup(${doc.id})">
                            <i class="bi bi-trash"></i>
                        </button>
                    </div>
                </div>
            </div>
            <div class="doc-group-body ${groupCollapsed ? 'd-none' : ''}">
                ${itemsHtml}
                ${emptyItems}
            </div>
        </div>`;
}

function renderItem(doc, item, idx) {
    const cat = getItemCategory(item);
    const iconClass = getCategoryIcon(cat);
    const label = getItemLabel(item);
    const isLink = item.item_type === 'link';
    const isNote = item.item_type === 'note';
    const displayTitle = item.title || (isLink ? truncate(item.url, 45) : (item.file_name || 'Заметка'));
    let subtitle = '';
    if (isLink) {
        try {
            subtitle = escapeHtml(new URL(item.url).hostname);
        } catch (e) {
            subtitle = escapeHtml(truncate(item.url, 40));
        }
    } else if (isNote) {
        subtitle = escapeHtml(truncate(item.content, 60));
    } else {
        subtitle = escapeHtml(item.file_name || '') + (item.file_size ? ' · ' + formatSize(item.file_size) : '');
    }
    let titleHtml;
    if (isLink) {
        titleHtml = `<a href="${escapeHtml(item.url)}" target="_blank" class="link-title">${escapeHtml(displayTitle)}</a>`;
    } else {
        titleHtml = escapeHtml(displayTitle);
    }
    const previewBtn = (isLink)
        ? ''
        : `<button class="btn btn-sm btn-outline-brown" onclick='event.stopPropagation(); openItemPreview(${JSON.stringify({...item, category: cat, document_id: doc.id}).replace(/'/g, "&#39;")})'><i class="bi bi-eye"></i></button>`;
    const downloadBtn = (isLink || isNote)
        ? ''
        : `<a href="${API_BASE}/projects/${PROJECT_ID}/documents/${doc.id}/items/${item.id}/download" class="btn btn-sm btn-outline-success"><i class="bi bi-download"></i></a>`;
    const alexandriteBtn = (isLink || isNote)
        ? ''
        : `<button class="btn btn-sm btn-outline-primary" onclick='event.stopPropagation(); openItemInAlexandrite(${JSON.stringify(item).replace(/'/g, "&#39;")})' title="Открыть в Alexandrite"><i class="bi bi-gem"></i></button>`;

    const itemData = JSON.stringify({...item, category: cat, document_id: doc.id}).replace(/"/g, '&quot;').replace(/'/g, "&#39;");
    return `
        <div class="doc-item d-flex align-items-center gap-2 py-2 ${idx > 0 ? 'border-top' : ''}" data-id="${item.id}" data-document-id="${doc.id}" data-item="${itemData}" oncontextmenu="handleProjectItemContextMenu(event, ${doc.id}, ${item.id})">
            <div class="doc-item-drag-handle" onclick="event.stopPropagation()" title="Переместить"><i class="bi bi-grip-vertical"></i></div>
            <div class="doc-item-icon ${cat}"><i class="bi ${iconClass}"></i></div>
            <div class="doc-item-info flex-fill" onclick='${isLink ? `event.stopPropagation(); toggleItemHighlight(this.closest(".doc-item"))` : `event.stopPropagation(); toggleItemHighlight(this.closest(".doc-item")); openItemPreview(${JSON.stringify({...item, category: cat, document_id: doc.id}).replace(/'/g, "&#39;")})`}'>
                <div class="doc-item-title d-flex align-items-center gap-2">
                    ${titleHtml}
                    <span class="doc-category ${cat}">${escapeHtml(label)}</span>
                </div>
                <div class="doc-item-meta">${subtitle}</div>
            </div>
            <div class="doc-item-actions d-flex gap-1">
                ${alexandriteBtn}
                <button class="btn btn-sm btn-outline-secondary" onclick='event.stopPropagation(); showEditItemModal(${doc.id}, ${JSON.stringify(item).replace(/'/g, "&#39;")})'><i class="bi bi-pencil"></i></button>
                ${previewBtn}
                ${downloadBtn}
                <button class="btn btn-sm btn-outline-danger" onclick="event.stopPropagation(); deleteItem(${doc.id}, ${item.id})"><i class="bi bi-trash"></i></button>
            </div>
        </div>`;
}

// ═══════════════════════════════════════════════════
// КОНТЕКСТНОЕ МЕНЮ ФАЙЛОВ ПРОЕКТА
// ═══════════════════════════════════════════════════

let projectItemContextTarget = null;

function handleProjectItemContextMenu(event, docId, itemId) {
    event.preventDefault();
    event.stopPropagation();
    const itemEl = event.currentTarget;
    let item = null;
    try {
        item = JSON.parse(itemEl.dataset.item.replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
    } catch (e) {
        console.warn('Failed to parse item data', e);
    }
    projectItemContextTarget = { docId, itemId, item, element: itemEl };
    const menu = document.getElementById('project-item-context-menu');
    // Набор пунктов — как у кнопок строки: у файла всё, у заметки без скачивания
    // и Alexandrite, у ссылки только «Изменить» и «Удалить».
    const isFile = item && item.item_type === 'file';
    const isLink = item && item.item_type === 'link';
    menu.querySelectorAll('.project-item-context-item').forEach(el => {
        const action = el.dataset.action;
        if (['alexandrite', 'download'].includes(action)) {
            el.style.display = isFile ? 'flex' : 'none';
        } else if (action === 'preview') {
            el.style.display = isLink ? 'none' : 'flex';
        } else {
            el.style.display = 'flex';
        }
    });
    // Скрыть разделители, после которых нет видимых пунктов
    menu.querySelectorAll('.sidebar-context-divider').forEach(divider => {
        let next = divider.nextElementSibling;
        let anyVisible = false;
        while (next && !next.classList.contains('sidebar-context-divider')) {
            if (next.style.display !== 'none') anyVisible = true;
            next = next.nextElementSibling;
        }
        divider.style.display = anyVisible ? '' : 'none';
    });
    menu.style.display = 'block';
    const x = Math.min(event.clientX, window.innerWidth - 220);
    const y = Math.min(event.clientY, window.innerHeight - 80);
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
}

function hideProjectItemContextMenu() {
    const menu = document.getElementById('project-item-context-menu');
    if (menu) menu.style.display = 'none';
    projectItemContextTarget = null;
}

function copyProjectItemShareLink(docId, itemId) {
    const url = `${window.location.origin}/projects/${PROJECT_ID}?open_item=${itemId}`;
    copyTextToClipboard(url);
    showToast('Ссылка скопирована в буфер обмена');
}

// ═══════════════════════════════════════════════════
// КОНТЕКСТНОЕ МЕНЮ ОБМЕНА ССЫЛКАМИ (проекты, разделы, группы)
// ═══════════════════════════════════════════════════

let shareContextTarget = null;

function handleShareContextMenu(event, url) {
    event.preventDefault();
    event.stopPropagation();
    shareContextTarget = { url };
    const menu = document.getElementById('share-context-menu');
    if (!menu) return;
    menu.style.display = 'block';
    const x = Math.min(event.clientX, window.innerWidth - 220);
    const y = Math.min(event.clientY, window.innerHeight - 80);
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
}

function hideShareContextMenu() {
    const menu = document.getElementById('share-context-menu');
    if (menu) menu.style.display = 'none';
    shareContextTarget = null;
}

function copyShareContextLink() {
    if (!shareContextTarget || !shareContextTarget.url) return;
    const url = `${window.location.origin}${shareContextTarget.url}`;
    copyTextToClipboard(url);
    showToast('Ссылка скопирована в буфер обмена');
}

function copyTextToClipboard(text) {
    const fallbackCopy = (txt) => {
        const ta = document.createElement('textarea');
        ta.value = txt;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.setSelectionRange(0, txt.length);
        try {
            document.execCommand('copy');
        } catch (e) {
            console.error('Fallback copy error:', e);
        }
        document.body.removeChild(ta);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch((err) => {
            console.warn('Clipboard API failed, using fallback:', err);
            fallbackCopy(text);
        });
    } else {
        fallbackCopy(text);
    }
}

// ═══════════════════════════════════════════════════
// CRUD РАЗДЕЛОВ
// ═══════════════════════════════════════════════════

async function createSection() {
    const form = document.getElementById('section-form');
    const data = new FormData(form);
    if (!data.get('name').trim()) {
        showToast('Введите название раздела', 'warning');
        return;
    }
    try {
        await api(`${API_BASE}/projects/${PROJECT_ID}/sections`, {
            method: 'POST',
            body: data
        });
        form.reset();
        bootstrap.Modal.getInstance(document.getElementById('sectionModal')).hide();
        loadSections(PROJECT_ID);
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

function showEditSectionModal(sectionId, name, description) {
    const f = document.getElementById('edit-section-form');
    f.section_id.value = sectionId;
    f.name.value = name;
    f.description.value = description || '';
    new bootstrap.Modal(document.getElementById('editSectionModal')).show();
}

async function updateSection() {
    const f = document.getElementById('edit-section-form');
    const sectionId = f.section_id.value;
    const name = f.name.value;
    const description = f.description.value;
    if (!name.trim()) {
        showToast('Введите название', 'warning');
        return;
    }
    const fd = new FormData();
    fd.append('name', name);
    if (description) fd.append('description', description);
    try {
        await api(`${API_BASE}/projects/${PROJECT_ID}/sections/${sectionId}`, {
            method: 'PATCH',
            body: fd
        });
        bootstrap.Modal.getInstance(document.getElementById('editSectionModal')).hide();
        loadSections(PROJECT_ID);
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

async function deleteSection(sectionId) {
    if (!(await showConfirm('Удалить раздел и всё его содержимое? Это действие нельзя отменить.'))) return;
    try {
        await api(`${API_BASE}/projects/${PROJECT_ID}/sections/${sectionId}`, { method: 'DELETE' });
        loadSections(PROJECT_ID);
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

function deleteSectionFromModal() {
    const f = document.getElementById('edit-section-form');
    const sectionId = f.section_id.value;
    bootstrap.Modal.getInstance(document.getElementById('editSectionModal')).hide();
    deleteSection(sectionId);
}

function initSectionSortable(projectId) {
    const el = document.getElementById('documents-list');
    if (!el) return;
    if (sectionSortable) sectionSortable.destroy();

    sectionSortable = Sortable.create(el, {
        animation: 150,
        handle: '.section-drag-handle',
        draggable: '.section-card',
        forceFallback: true,
        fallbackClass: 'sortable-drag',
        ghostClass: 'sortable-ghost',
        dragClass: 'sortable-drag',
        onEnd: function (evt) {
            const ids = Array.from(el.children)
                .filter(child => child.classList.contains('section-card'))
                .map(child => parseInt(child.dataset.id));
            if (ids.length > 1) {
                reorderSections(projectId, ids);
            }
        }
    });
}

function initGroupSortable(projectId, el) {
    if (!el) return;
    const existing = el._sortable;
    if (existing) existing.destroy();

    el._sortable = Sortable.create(el, {
        animation: 150,
        group: {
            name: 'project-document-groups',
            pull: true,
            put: true,
        },
        handle: '.doc-drag-handle',
        draggable: '.doc-group',
        forceFallback: true,
        fallbackClass: 'sortable-drag',
        ghostClass: 'sortable-ghost',
        dragClass: 'sortable-drag',
        onEnd: function (evt) {
            const target = evt.to || el;
            const ids = Array.from(target.children)
                .filter(child => child.classList.contains('doc-group'))
                .map(child => parseInt(child.dataset.id));
            if (ids.length) {
                const rawSectionId = target.dataset.sectionId;
                const sectionId = rawSectionId ? parseInt(rawSectionId, 10) : null;
                reorderDocuments(projectId, ids, sectionId);
            }
        }
    });
}

function initItemSortable(projectId, el) {
    if (!el) return;
    const groupEl = el.closest('.doc-group');
    const docId = groupEl ? parseInt(groupEl.dataset.id) : null;
    if (!docId) return;
    const existing = el._itemSortable;
    if (existing) existing.destroy();

    el._itemSortable = Sortable.create(el, {
        animation: 150,
        group: {
            name: 'project-document-items',
            pull: true,
            put: true,
        },
        handle: '.doc-item-drag-handle',
        draggable: '.doc-item',
        forceFallback: true,
        fallbackClass: 'sortable-drag',
        ghostClass: 'doc-item-sortable-ghost',
        dragClass: 'doc-item-sortable-drag',
        chosenClass: 'doc-item-sortable-chosen',
        onStart: function (evt) {
            const sourceGroup = evt.from?.closest('.doc-group');
            if (sourceGroup) sourceGroup.classList.add('doc-group-drag-source');
        },
        onMove: function (evt) {
            document.querySelectorAll('.doc-group-drop-target').forEach(group => {
                group.classList.remove('doc-group-drop-target');
            });
            const sourceGroup = evt.from?.closest('.doc-group');
            const targetGroup = evt.to?.closest('.doc-group') || evt.related?.closest('.doc-group');
            if (targetGroup && targetGroup !== sourceGroup) {
                targetGroup.classList.add('doc-group-drop-target');
            }
            return true;
        },
        onEnd: function (evt) {
            const target = evt.to || el;
            const targetGroup = target.closest('.doc-group');
            const targetDocId = targetGroup ? parseInt(targetGroup.dataset.id, 10) : null;
            document.querySelectorAll('.doc-group-drop-target, .doc-group-drag-source').forEach(group => {
                group.classList.remove('doc-group-drop-target', 'doc-group-drag-source');
            });
            const ids = Array.from(target.children)
                .filter(child => child.classList.contains('doc-item'))
                .map(child => parseInt(child.dataset.id));
            if (targetDocId && ids.length) {
                reorderItems(projectId, targetDocId, ids);
            }
        }
    });
}

async function reorderDocuments(projectId, documentIds, sectionId = undefined) {
    try {
        const body = {document_ids: documentIds};
        if (sectionId !== undefined) body.section_id = sectionId;
        await api(`${API_BASE}/projects/${projectId}/documents/reorder`, {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(body)
        });
    } catch (e) {
        console.error('Reorder documents failed:', e);
        loadSections(projectId);
    }
}

async function reorderItems(projectId, docId, itemIds) {
    try {
        await api(`${API_BASE}/projects/${projectId}/documents/${docId}/items/reorder`, {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({item_ids: itemIds})
        });
    } catch (e) {
        console.error('Reorder items failed:', e);
        loadSections(projectId);
    }
}

async function reorderSections(projectId, sectionIds) {
    try {
        await api(`${API_BASE}/projects/${projectId}/sections/reorder`, {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({section_ids: sectionIds})
        });
    } catch (e) {
        console.error('Reorder sections failed:', e);
        loadSections(projectId);
    }
}

// ═══════════════════════════════════════════════════
// CRUD ГРУПП
// ═══════════════════════════════════════════════════

function fillSectionSelects() {
    const options = sectionsCache.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
    const base = '<option value="">Без раздела</option><option value="-1">Без раздела</option>';
    const sel1 = document.getElementById('group-section-select');
    const sel2 = document.getElementById('edit-group-section-select');
    if (sel1) sel1.innerHTML = '<option value="">Без раздела</option>' + options;
    if (sel2) sel2.innerHTML = '<option value="-1">Без раздела</option>' + options;
}

function showAddGroupModal(sectionId) {
    fillSectionSelects();
    document.getElementById('group-form').reset();
    const sel = document.getElementById('group-section-select');
    if (sel && sectionId) sel.value = sectionId;
    new bootstrap.Modal(document.getElementById('groupModal')).show();
}

async function createGroup() {
    const form = document.getElementById('group-form');
    const data = new FormData(form);
    if (!data.get('title').trim()) {
        showToast('Введите название группы', 'warning');
        return;
    }
    const sectionId = data.get('section_id');
    try {
        await api(`${API_BASE}/projects/${PROJECT_ID}/documents`, {
            method: 'POST',
            body: data
        });
        form.reset();
        bootstrap.Modal.getInstance(document.getElementById('groupModal')).hide();
        await loadSections(PROJECT_ID);
        if (sectionId) {
            const id = parseInt(sectionId, 10);
            if (id > 0) expandSection(id);
        }
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

function showEditGroupModal(docId, title, sectionId, description) {
    fillSectionSelects();
    const f = document.getElementById('edit-group-form');
    f.doc_id.value = docId;
    f.title.value = title;
    f.querySelector('[name="description"]').value = description || '';
    f.querySelector('[name="section_id"]').value = sectionId === null ? '-1' : sectionId;
    new bootstrap.Modal(document.getElementById('editGroupModal')).show();
}

async function updateGroup() {
    const f = document.getElementById('edit-group-form');
    const docId = f.doc_id.value;
    const title = f.title.value;
    const description = f.querySelector('[name="description"]').value;
    const sectionId = f.querySelector('[name="section_id"]').value;
    if (!title.trim()) {
        showToast('Введите название', 'warning');
        return;
    }
    const fd = new FormData();
    fd.append('title', title);
    if (description) fd.append('description', description);
    fd.append('section_id', sectionId);
    try {
        await api(`${API_BASE}/projects/${PROJECT_ID}/documents/${docId}`, {
            method: 'PATCH',
            body: fd
        });
        bootstrap.Modal.getInstance(document.getElementById('editGroupModal')).hide();
        loadSections(PROJECT_ID);
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

async function deleteGroup(docId) {
    if (!(await showConfirm('Удалить группу и все материалы в ней?'))) return;
    try {
        await api(`${API_BASE}/projects/${PROJECT_ID}/documents/${docId}`, { method: 'DELETE' });
        loadSections(PROJECT_ID);
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

function deleteGroupFromModal() {
    const f = document.getElementById('edit-group-form');
    const docId = f.doc_id.value;
    bootstrap.Modal.getInstance(document.getElementById('editGroupModal')).hide();
    deleteGroup(docId);
}

// ═══════════════════════════════════════════════════
// CRUD ЭЛЕМЕНТОВ
// ═══════════════════════════════════════════════════

function showAddItemModal(docId) {
    document.getElementById('item-document-id').value = docId;
    document.getElementById('item-form').reset();
    toggleItemType();
    new bootstrap.Modal(document.getElementById('itemModal')).show();
}

function toggleItemType() {
    const type = document.getElementById('item-type-select').value;
    document.getElementById('item-url-field').classList.toggle('d-none', type !== 'link');
    document.getElementById('item-file-field').classList.toggle('d-none', type !== 'file');
    document.getElementById('item-content-field').classList.toggle('d-none', type !== 'note');
}

async function createItem() {
    const form = document.getElementById('item-form');
    const fd = new FormData(form);
    const docId = fd.get('document_id');
    const type = fd.get('item_type');
    if (type === 'link' && !fd.get('url').trim()) {
        showToast('Введите ссылку', 'warning');
        return;
    }
    if (type === 'file' && !fd.get('file').size) {
        showToast('Выберите файл', 'warning');
        return;
    }
    if (type === 'note' && !fd.get('content').trim()) {
        showToast('Введите текст заметки', 'warning');
        return;
    }

    try {
        await api(`${API_BASE}/projects/${PROJECT_ID}/documents/${docId}/items`, {
            method: 'POST',
            body: fd
        });
        form.reset();
        toggleItemType();
        bootstrap.Modal.getInstance(document.getElementById('itemModal')).hide();
        await loadSections(PROJECT_ID);
        expandGroup(parseInt(docId, 10));
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

function updateEditItemFileName(input, fallbackName = '') {
    const selectedFile = document.getElementById('edit-item-selected-file');
    if (!selectedFile) return;
    selectedFile.textContent = input?.files?.[0]?.name || fallbackName;
}

function showEditItemModal(docId, item) {
    const f = document.getElementById('edit-item-form');
    f.reset();
    updateEditItemFileName(f.file, item.item_type === 'file' ? item.file_name : '');
    f.doc_id.value = docId;
    f.item_id.value = item.id;
    f.title.value = item.title || '';
    const urlWrap = document.getElementById('edit-item-url-wrap');
    const contentWrap = document.getElementById('edit-item-content-wrap');
    const fileWrap = document.getElementById('edit-item-file-wrap');
    if (item.item_type === 'link') {
        urlWrap.classList.remove('d-none');
        contentWrap.classList.add('d-none');
        fileWrap.classList.add('d-none');
        f.url.value = item.url || '';
        f.content.value = '';
    } else if (item.item_type === 'note') {
        urlWrap.classList.add('d-none');
        contentWrap.classList.remove('d-none');
        fileWrap.classList.add('d-none');
        f.url.value = '';
        f.content.value = item.content || '';
    } else {
        urlWrap.classList.add('d-none');
        contentWrap.classList.add('d-none');
        fileWrap.classList.remove('d-none');
        f.url.value = '';
        f.content.value = '';
    }
    new bootstrap.Modal(document.getElementById('editItemModal')).show();
}

async function updateItem() {
    const f = document.getElementById('edit-item-form');
    const docId = f.doc_id.value;
    const itemId = f.item_id.value;
    const fd = new FormData();
    fd.append('title', f.title.value);
    if (!f.url.parentElement.classList.contains('d-none')) {
        fd.append('url', f.url.value);
    }
    if (!f.content.parentElement.classList.contains('d-none')) {
        fd.append('content', f.content.value);
    }
    if (!f.file.parentElement.classList.contains('d-none') && f.file.files[0]) {
        fd.append('file', f.file.files[0]);
    }
    try {
        await api(`${API_BASE}/projects/${PROJECT_ID}/documents/${docId}/items/${itemId}`, {
            method: 'PATCH',
            body: fd
        });
        bootstrap.Modal.getInstance(document.getElementById('editItemModal')).hide();
        loadSections(PROJECT_ID);
        showToast('Изменения сохранены');
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

function deleteItemFromEditModal() {
    const f = document.getElementById('edit-item-form');
    const docId = f.doc_id.value;
    const itemId = f.item_id.value;
    bootstrap.Modal.getInstance(document.getElementById('editItemModal')).hide();
    deleteItem(docId, itemId);
}

async function deleteItem(docId, itemId) {
    if (!(await showConfirm('Удалить этот элемент?'))) return;
    try {
        await api(`${API_BASE}/projects/${PROJECT_ID}/documents/${docId}/items/${itemId}`, { method: 'DELETE' });
        loadSections(PROJECT_ID);
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

function openItemInAlexandrite(item) {
    if (!item.file_path) {
        showToast('Файл не найден', 'warning');
        return;
    }
    const root = encodeURIComponent(LOCAL_STORAGE_PATH || './data/uploads');
    const path = encodeURIComponent(item.file_path);
    window.open(`/alexandrite?root=${root}&open=${path}`, '_blank');
}

function openTaskAttachmentInAlexandrite(attachmentId) {
    const attachment = window.kanbanAttachments?.[attachmentId];
    if (!attachment || !attachment.file_path) {
        showToast('Файл не найден', 'warning');
        return;
    }
    const root = encodeURIComponent(LOCAL_STORAGE_PATH || './data/uploads');
    const path = encodeURIComponent(attachment.file_path);
    window.open(`/alexandrite?root=${root}&open=${path}`, '_blank');
}

async function openItemLocally(item) {
    try {
        await api(getItemOpenUrl(item), { method: 'POST' });
        showToast('Файл открыт в приложении');
    } catch (e) {
        showToast(`Не удалось открыть файл: ${e.message}`, 'warning');
    }
}

// ═══════════════════════════════════════════════════
// ПРЕДПРОСМОТР
// ═══════════════════════════════════════════════════

function getYoutubeEmbedUrl(url) {
    if (!url) return '';
    const match = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]+)/);
    return match ? `https://www.youtube.com/embed/${match[1]}` : url;
}

function getItemPreviewUrl(item) {
    if (item.item_type === 'link') return item.url;
    return `${API_BASE}/projects/${PROJECT_ID}/documents/${item.document_id}/items/${item.id}/preview`;
}

function getItemDownloadUrl(item) {
    return `${API_BASE}/projects/${PROJECT_ID}/documents/${item.document_id}/items/${item.id}/download`;
}

function getItemOpenUrl(item) {
    return `${API_BASE}/projects/${PROJECT_ID}/documents/${item.document_id}/items/${item.id}/open`;
}

async function openItemPreview(item) {
    const cat = getItemCategory(item);
    const isOffice = item.item_type === 'file' && ['word', 'spreadsheet', 'presentation'].includes(cat);

    if (isOffice) {
        if (isLocalhost()) {
            return openItemLocally(item);
        }
        return openItemInCollabora(item);
    }

    const modalEl = document.getElementById('previewModal');
    const content = document.getElementById('preview-content');
    const title = document.getElementById('preview-title');
    const downloadBtn = document.getElementById('preview-download');

    title.textContent = item.file_name || item.title || 'Просмотр';
    downloadBtn.href = getItemDownloadUrl(item);
    downloadBtn.style.display = item.item_type === 'link' ? 'none' : 'inline-block';
    content.innerHTML = '<div class="text-center p-5"><div class="spinner-border"></div></div>';

    const modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
    modal.show();

    switch (cat) {
        case 'note': {
            content.innerHTML = `
                <div class="p-4">
                    <div class="note-preview">
                        <h5 class="mb-3">${escapeHtml(item.title || 'Заметка')}</h5>
                        <div class="note-text">${escapeHtml(item.content || '')}</div>
                    </div>
                </div>`;
            break;
        }
        case 'image': {
            content.innerHTML = `<div class="text-center p-3"><img src="${getItemPreviewUrl(item)}" class="img-fluid rounded" style="max-height:75vh;" onerror="previewError()"></div>`;
            break;
        }
        case 'video': {
            content.innerHTML = `<div class="p-3"><video controls class="w-100 rounded" style="max-height:75vh;"><source src="${getItemPreviewUrl(item)}">Ваш браузер не поддерживает видео.</video></div>`;
            break;
        }
        case 'audio': {
            content.innerHTML = `<div class="p-5 text-center"><audio controls class="w-100"><source src="${getItemPreviewUrl(item)}">Ваш браузер не поддерживает аудио.</audio></div>`;
            break;
        }
        case 'pdf': {
            content.innerHTML = `<iframe src="${getItemPreviewUrl(item)}" class="w-100 border-0" style="height:75vh;"></iframe>`;
            break;
        }
        case 'youtube': {
            const embed = getYoutubeEmbedUrl(item.url);
            content.innerHTML = `<div class="ratio ratio-16x9"><iframe src="${embed}" allowfullscreen></iframe></div>`;
            break;
        }
        case 'text':
        case 'code': {
            if (item.item_type === 'link') {
                content.innerHTML = `<iframe src="${escapeHtml(item.url)}" class="w-100 border-0" style="height:75vh;"></iframe>`;
            } else if (isMarkdownFile(item.file_name)) {
                try {
                    const resp = await fetch(getItemPreviewUrl(item));
                    if (!resp.ok) throw new Error('HTTP ' + resp.status);
                    const text = await resp.text();
                    const html = typeof marked !== 'undefined'
                        ? marked.parse(text)
                        : escapeHtml(text).replace(/\n/g, '<br>');
                    content.innerHTML = `<div class="markdown-preview">${html}</div>`;
                } catch (e) {
                    previewError();
                }
            } else {
                try {
                    const resp = await fetch(getItemPreviewUrl(item));
                    if (!resp.ok) throw new Error('HTTP ' + resp.status);
                    const text = await resp.text();
                    content.innerHTML = `<div class="p-3"><pre class="preview-code"><code>${escapeHtml(text)}</code></pre></div>`;
                } catch (e) {
                    previewError();
                }
            }
            break;
        }
        default: {
            if (item.item_type === 'file' && cat === 'archive') {
                const label = getItemLabel(item);
                content.innerHTML = `
                    <div class="empty-state py-5">
                        <i class="bi bi-file-earmark-x"></i>
                        <p>Предпросмотр недоступен для этого формата (${escapeHtml(label)})</p>
                        <a href="${getItemDownloadUrl(item)}" class="btn btn-success">
                            <i class="bi bi-download me-1"></i> Скачать файл
                        </a>
                    </div>`;
            } else if (item.item_type === 'link') {
                content.innerHTML = `<iframe src="${escapeHtml(item.url)}" class="w-100 border-0" style="height:75vh;"></iframe>`;
            } else {
                content.innerHTML = `<iframe src="${getItemPreviewUrl(item)}" class="w-100 border-0" style="height:75vh;"></iframe>`;
            }
        }
    }
}

function openCollaboraInModal(item, url) {
    const modalEl = document.getElementById('previewModal');
    const modalDialog = modalEl.querySelector('.modal-dialog');
    const content = document.getElementById('preview-content');
    const title = document.getElementById('preview-title');
    const downloadBtn = document.getElementById('preview-download');

    title.textContent = item.file_name || item.title || 'Документ';
    downloadBtn.href = getItemDownloadUrl(item);
    downloadBtn.style.display = 'inline-block';
    content.innerHTML = `<iframe src="${escapeHtml(url)}" class="w-100 border-0" style="height:75vh;" sandbox="allow-scripts allow-same-origin allow-popups allow-forms"></iframe>`;

    modalDialog.classList.add('modal-fullscreen');
    const modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
    modal.show();
}

async function openItemInCollabora(item) {
    try {
        const data = await api(`${API_BASE}/projects/${PROJECT_ID}/documents/${item.document_id}/items/${item.id}/collabora`);
        const newWindow = window.open(data.url, '_blank');
        if (!newWindow) {
            // Браузер заблокировал popup — открываем в модалке как fallback.
            openCollaboraInModal(item, data.url);
        }
    } catch (e) {
        const modalEl = document.getElementById('previewModal');
        const content = document.getElementById('preview-content');
        const title = document.getElementById('preview-title');
        const downloadBtn = document.getElementById('preview-download');

        title.textContent = item.file_name || item.title || 'Документ';
        downloadBtn.href = getItemDownloadUrl(item);
        downloadBtn.style.display = 'inline-block';
        content.innerHTML = `
            <div class="empty-state py-5">
                <i class="bi bi-exclamation-triangle"></i>
                <p>Не удалось открыть в Collabora: ${escapeHtml(e.message)}</p>
                <a href="${getItemDownloadUrl(item)}" class="btn btn-success">
                    <i class="bi bi-download me-1"></i> Скачать файл
                </a>
            </div>`;
        const modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
        modal.show();
    }
}

function isMarkdownFile(fileName) {
    if (!fileName) return false;
    const ext = fileName.split('.').pop().toLowerCase();
    return ext === 'md' || ext === 'markdown';
}

function previewError() {
    const content = document.getElementById('preview-content');
    content.innerHTML = `
        <div class="empty-state py-5">
            <i class="bi bi-exclamation-triangle"></i>
            <p>Не удалось загрузить предпросмотр</p>
        </div>`;
}

// ═══════════════════════════════════════════════════
// ПРЕДПРОСМОТР ВЛОЖЕНИЙ ЗАДАЧ KANBANА
// ═══════════════════════════════════════════════════

window.kanbanAttachments = window.kanbanAttachments || {};

function detectCategoryFromAttachment(attachment) {
    if (attachment.attachment_type === 'link' || attachment.attachment_type === 'git') {
        return detectCategoryFromItem({ item_type: 'link', url: attachment.url });
    }
    const fileName = (attachment.file_path || '').toLowerCase();
    return detectCategoryFromItem({ item_type: 'file', file_name: fileName });
}

function getTaskAttachmentFileUrl(attachment) {
    if (!attachment.file_path) return '';
    return `/uploads/${encodeURIComponent(attachment.file_path)}`;
}

function getTaskAttachmentDownloadUrl(attachment) {
    return getTaskAttachmentFileUrl(attachment);
}

function renderTaskAttachmentActions(attachment) {
    if (attachment.attachment_type === 'link' || attachment.attachment_type === 'git') {
        if (!attachment.url) return '';
        const url = escapeHtml(attachment.url);
        return `
            <a href="${url}" target="_blank" rel="noopener" class="btn btn-sm btn-outline-brown" title="Открыть" onclick="event.stopPropagation()"><i class="bi bi-box-arrow-up-right"></i></a>
            <button type="button" class="btn btn-sm btn-success" onclick="event.stopPropagation(); copyTaskAttachmentById(${attachment.id})" title="Копировать ссылку"><i class="bi bi-link-45deg"></i></button>
        `;
    }
    if (attachment.attachment_type !== 'file' || !attachment.file_path) return '';
    const fileUrl = escapeHtml(getTaskAttachmentDownloadUrl(attachment));
    return `
        <button type="button" class="btn btn-sm btn-outline-primary" onclick="event.stopPropagation(); openTaskAttachmentInAlexandrite(${attachment.id})" title="Открыть в Alexandrite"><i class="bi bi-gem"></i></button>
        <button type="button" class="btn btn-sm btn-outline-brown" onclick="event.stopPropagation(); openTaskAttachmentPreview(${attachment.id})" title="Предпросмотр"><i class="bi bi-eye"></i></button>
        <a href="${fileUrl}" class="btn btn-sm btn-outline-success" title="Скачать" download onclick="event.stopPropagation()"><i class="bi bi-download"></i></a>
    `;
}

async function openTaskAttachmentPreview(attachmentId) {
    const attachment = window.kanbanAttachments?.[attachmentId];
    if (!attachment) return;

    const cat = detectCategoryFromAttachment(attachment);

    if (attachment.attachment_type === 'link' || attachment.attachment_type === 'git') {
        if (attachment.url) window.open(attachment.url, '_blank');
        return;
    }

    const officeCategories = ['word', 'spreadsheet', 'presentation'];
    if (officeCategories.includes(cat)) {
        if (isLocalhost()) {
            return openTaskAttachmentLocally(attachment);
        }
    }

    const modalEl = document.getElementById('previewModal');
    if (!modalEl) return;
    const content = document.getElementById('preview-content');
    const title = document.getElementById('preview-title');
    const downloadBtn = document.getElementById('preview-download');
    const modalDialog = modalEl.querySelector('.modal-dialog');

    title.textContent = attachment.title || attachment.file_path || 'Просмотр';
    downloadBtn.href = getTaskAttachmentDownloadUrl(attachment);
    downloadBtn.style.display = 'inline-block';
    modalDialog?.classList.remove('modal-fullscreen');
    content.innerHTML = '<div class="text-center p-5"><div class="spinner-border"></div></div>';

    const modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
    modal.show();

    switch (cat) {
        case 'image': {
            content.innerHTML = `<div class="text-center p-3"><img src="${getTaskAttachmentFileUrl(attachment)}" class="img-fluid rounded" style="max-height:75vh;" onerror="previewError()"></div>`;
            break;
        }
        case 'video': {
            content.innerHTML = `<div class="p-3"><video controls class="w-100 rounded" style="max-height:75vh;"><source src="${getTaskAttachmentFileUrl(attachment)}">Ваш браузер не поддерживает видео.</video></div>`;
            break;
        }
        case 'audio': {
            content.innerHTML = `<div class="p-5 text-center"><audio controls class="w-100"><source src="${getTaskAttachmentFileUrl(attachment)}">Ваш браузер не поддерживает аудио.</audio></div>`;
            break;
        }
        case 'pdf': {
            content.innerHTML = `<iframe src="${getTaskAttachmentFileUrl(attachment)}" class="w-100 border-0" style="height:75vh;"></iframe>`;
            break;
        }
        case 'word':
        case 'spreadsheet':
        case 'presentation': {
            if (attachment.project_id && attachment.task_id) {
                await openTaskAttachmentInCollabora(attachment);
            } else {
                content.innerHTML = `
                    <div class="empty-state py-5">
                        <i class="bi bi-file-earmark-x"></i>
                        <p>Предпросмотр office-файлов доступен только внутри проекта</p>
                        <a href="${getTaskAttachmentDownloadUrl(attachment)}" class="btn btn-success">
                            <i class="bi bi-download me-1"></i> Скачать файл
                        </a>
                    </div>`;
            }
            return;
        }
        case 'text':
        case 'code': {
            if (isMarkdownFile(attachment.title || attachment.file_path)) {
                try {
                    const resp = await fetch(getTaskAttachmentFileUrl(attachment));
                    if (!resp.ok) throw new Error('HTTP ' + resp.status);
                    const text = await resp.text();
                    const html = typeof marked !== 'undefined'
                        ? marked.parse(text)
                        : escapeHtml(text).replace(/\n/g, '<br>');
                    content.innerHTML = `<div class="markdown-preview">${html}</div>`;
                } catch (e) {
                    previewError();
                }
            } else {
                try {
                    const resp = await fetch(getTaskAttachmentFileUrl(attachment));
                    if (!resp.ok) throw new Error('HTTP ' + resp.status);
                    const text = await resp.text();
                    content.innerHTML = `<div class="p-3"><pre class="preview-code"><code>${escapeHtml(text)}</code></pre></div>`;
                } catch (e) {
                    previewError();
                }
            }
            break;
        }
        default: {
            content.innerHTML = `
                <div class="empty-state py-5">
                    <i class="bi bi-file-earmark-x"></i>
                    <p>Предпросмотр недоступен для этого формата</p>
                    <a href="${getTaskAttachmentDownloadUrl(attachment)}" class="btn btn-success">
                        <i class="bi bi-download me-1"></i> Скачать файл
                    </a>
                </div>`;
        }
    }
}

async function openTaskAttachmentInCollabora(attachment) {
    const modalEl = document.getElementById('previewModal');

    try {
        const data = await api(`${API_BASE}/projects/${attachment.project_id}/tasks/${attachment.task_id}/attachments/${attachment.id}/collabora`);
        const newWindow = window.open(data.url, '_blank');
        if (newWindow) {
            // Если вкладка успешно открылась, закрываем модалку предпросмотра.
            const modal = bootstrap.Modal.getInstance(modalEl);
            if (modal) modal.hide();
            return;
        }
        // Браузер заблокировал popup — открываем в модалке как fallback.
        const content = document.getElementById('preview-content');
        const title = document.getElementById('preview-title');
        const downloadBtn = document.getElementById('preview-download');
        const modalDialog = modalEl.querySelector('.modal-dialog');

        title.textContent = attachment.title || attachment.file_path || 'Документ';
        downloadBtn.href = getTaskAttachmentDownloadUrl(attachment);
        downloadBtn.style.display = 'inline-block';
        content.innerHTML = `<iframe src="${escapeHtml(data.url)}" class="w-100 border-0" style="height:75vh;" sandbox="allow-scripts allow-same-origin allow-popups allow-forms"></iframe>`;
        modalDialog?.classList.add('modal-fullscreen');
        const modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
        modal.show();
    } catch (e) {
        const content = document.getElementById('preview-content');
        const title = document.getElementById('preview-title');
        const downloadBtn = document.getElementById('preview-download');

        title.textContent = attachment.title || attachment.file_path || 'Документ';
        downloadBtn.href = getTaskAttachmentDownloadUrl(attachment);
        downloadBtn.style.display = 'inline-block';
        content.innerHTML = `
            <div class="empty-state py-5">
                <i class="bi bi-exclamation-triangle"></i>
                <p>Не удалось открыть в Collabora: ${escapeHtml(e.message)}</p>
                <a href="${getTaskAttachmentDownloadUrl(attachment)}" class="btn btn-success">
                    <i class="bi bi-download me-1"></i> Скачать файл
                </a>
            </div>`;
        const modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
        modal.show();
    }
}

async function openTaskAttachmentLocally(attachment) {
    if (!attachment.file_path) {
        showToast('Файл не найден', 'warning');
        return;
    }
    if (!attachment.project_id || !attachment.task_id) {
        showToast('Не удалось определить задачу', 'warning');
        return;
    }
    try {
        await api(`${API_BASE}/projects/${attachment.project_id}/tasks/${attachment.task_id}/attachments/${attachment.id}/open`, { method: 'POST' });
        showToast('Файл открыт в приложении');
    } catch (e) {
        showToast(`Не удалось открыть файл: ${e.message}`, 'warning');
    }
}

// ═══════════════════════════════════════════════════
// БОКОВЫЕ ПАНЕЛИ
// ═══════════════════════════════════════════════════

async function loadSidebars() {
    try {
        const [leftBlocks, rightBlocks] = await Promise.all([
            api(`${API_BASE}/sidebar/blocks?position=left`),
            api(`${API_BASE}/sidebar/blocks?position=right`)
        ]);
        renderSidebarBlocks('left', leftBlocks);
        renderSidebarBlocks('right', rightBlocks);
    } catch (e) {
        console.error('Sidebar load error:', e);
    }
}

async function toggleSidebarBlock(blockId) {
    const block = document.querySelector(`.sidebar-block[data-id="${blockId}"]`);
    if (!block) return;
    const list = block.querySelector('.sidebar-link-list');
    const icon = block.querySelector('.sidebar-block-toggle i');
    const collapsed = list && !list.classList.contains('d-none');

    if (list) list.classList.toggle('d-none');
    if (icon) {
        icon.classList.toggle('bi-chevron-down');
        icon.classList.toggle('bi-chevron-right');
    }

    try {
        await api(`${API_BASE}/sidebar/blocks/${blockId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ collapsed }),
        });
    } catch (e) {
        console.error('Failed to save sidebar block state:', e);
    }
}

function renderSidebarBlocks(position, blocks) {
    const container = document.getElementById(`sidebar-${position}-blocks`);
    if (!container) return;
    if (!blocks || !blocks.length) {
        container.innerHTML = `<div class="text-muted small text-center py-3">Нет блоков</div>`;
        return;
    }
    container.innerHTML = blocks.map(block => {
        const collapsed = block.collapsed !== false;
        const blockNote = block.note ? `<span class="sidebar-note-badge" onclick="event.stopPropagation(); openSidebarNoteModal('block', ${block.id})" title="${escapeHtml(block.note)}"><i class="bi bi-sticky"></i></span>` : '';
        return `
        <div class="sidebar-block fade-in" data-id="${block.id}" data-type="block" oncontextmenu="handleSidebarContextMenu(event, 'block', ${block.id}, '${escapeHtml(block.title).replace(/'/g, "\\'")}')">
            <div class="sidebar-block-header">
                <div class="sidebar-block-title-wrap">
                    <h4 class="sidebar-block-title">${escapeHtml(block.title)}</h4>
                </div>
                ${blockNote}
                <div class="sidebar-block-toggle" onclick="event.stopPropagation(); toggleSidebarBlock(${block.id})" title="Свернуть/развернуть"><i class="bi ${collapsed ? 'bi-chevron-right' : 'bi-chevron-down'}"></i></div>
                <div class="sidebar-drag-handle" title="Переместить блок" onclick="event.stopPropagation()"><i class="bi bi-grip-vertical"></i></div>
            </div>
            <ul class="sidebar-link-list ${collapsed ? 'd-none' : ''}" data-block-id="${block.id}">
                ${(block.links || []).map(link => {
                    const linkNote = link.note ? `<span class="sidebar-note-badge" onclick="event.stopPropagation(); openSidebarNoteModal('link', ${link.id})" title="${escapeHtml(link.note)}"><i class="bi bi-sticky"></i></span>` : '';
                    return `
                    <li class="sidebar-link-item" data-id="${link.id}" data-type="link" oncontextmenu="handleSidebarContextMenu(event, 'link', ${link.id}, '${escapeHtml(link.title).replace(/'/g, "\\'")}')">
                        <a href="${escapeHtml(link.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">
                            ${escapeHtml(link.title)}
                        </a>
                        ${linkNote}
                        <div class="sidebar-link-drag-handle" title="Переместить" onclick="event.stopPropagation()"><i class="bi bi-grip-vertical"></i></div>
                    </li>
                `}).join('')}
            </ul>
        </div>
    `}).join('');
    initSidebarBlockSortable(position);
    container.querySelectorAll('.sidebar-link-list').forEach(ul => {
        initSidebarLinkSortable(ul);
    });
}

function showAddBlockModal(position) {
    document.getElementById('sidebar-block-position').value = position;
    document.getElementById('sidebar-block-form').reset();
    const modalEl = document.getElementById('sidebarBlockModal');
    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    modal.show();
}

async function createSidebarBlock() {
    const form = document.getElementById('sidebar-block-form');
    const data = Object.fromEntries(new FormData(form));
    if (!data.title.trim()) {
        showToast('Введите название блока', 'warning');
        return;
    }
    try {
        await api(`${API_BASE}/sidebar/blocks`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(data)
        });
        bootstrap.Modal.getOrCreateInstance(document.getElementById('sidebarBlockModal')).hide();
        loadSidebars();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

async function deleteSidebarBlock(blockId) {
    if (!(await showConfirm('Удалить блок и все ссылки в нем?'))) return;
    try {
        await api(`${API_BASE}/sidebar/blocks/${blockId}`, { method: 'DELETE' });
        loadSidebars();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

function showAddLinkModal(blockId) {
    document.getElementById('sidebar-link-block-id').value = blockId;
    document.getElementById('sidebar-link-form').reset();
    const modalEl = document.getElementById('sidebarLinkModal');
    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    modal.show();
}

async function createSidebarLink() {
    const form = document.getElementById('sidebar-link-form');
    const data = Object.fromEntries(new FormData(form));
    const blockId = data.block_id;
    if (!data.title.trim() || !data.url.trim()) {
        showToast('Заполните все поля', 'warning');
        return;
    }
    try {
        await api(`${API_BASE}/sidebar/blocks/${blockId}/links`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({title: data.title, url: data.url})
        });
        bootstrap.Modal.getOrCreateInstance(document.getElementById('sidebarLinkModal')).hide();
        loadSidebars();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

async function deleteSidebarLink(linkId) {
    if (!(await showConfirm('Удалить ссылку?'))) return;
    try {
        await api(`${API_BASE}/sidebar/links/${linkId}`, { method: 'DELETE' });
        loadSidebars();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

// ═══════════════════════════════════════════════════
// СОРТИРОВКА БОКОВОЙ ПАНЕЛИ
// ═══════════════════════════════════════════════════

let sidebarBlockSortables = {};
let sidebarLinkSortables = {};

function initSidebarBlockSortable(position) {
    const el = document.getElementById(`sidebar-${position}-blocks`);
    if (!el) return;
    if (sidebarBlockSortables[position]) sidebarBlockSortables[position].destroy();

    sidebarBlockSortables[position] = Sortable.create(el, {
        animation: 150,
        handle: '.sidebar-drag-handle',
        draggable: '.sidebar-block',
        ghostClass: 'sortable-ghost',
        dragClass: 'sortable-drag',
        onEnd: function () {
            const ids = Array.from(el.children)
                .filter(child => child.classList.contains('sidebar-block'))
                .map(child => parseInt(child.dataset.id));
            if (ids.length > 1) {
                reorderSidebarBlocks(ids);
            }
        }
    });
}

function initSidebarLinkSortable(ul) {
    if (!ul) return;
    const blockId = ul.dataset.blockId;
    if (!blockId) return;
    if (sidebarLinkSortables[blockId]) sidebarLinkSortables[blockId].destroy();

    sidebarLinkSortables[blockId] = Sortable.create(ul, {
        animation: 150,
        handle: '.sidebar-link-drag-handle',
        draggable: '.sidebar-link-item',
        ghostClass: 'sortable-ghost',
        dragClass: 'sortable-drag',
        onEnd: function () {
            const ids = Array.from(ul.children)
                .filter(child => child.classList.contains('sidebar-link-item'))
                .map(child => parseInt(child.dataset.id));
            if (ids.length > 1) {
                reorderSidebarLinks(blockId, ids);
            }
        }
    });
}

async function reorderSidebarBlocks(blockIds) {
    try {
        await api(`${API_BASE}/sidebar/blocks/reorder`, {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({block_ids: blockIds})
        });
    } catch (e) {
        console.error('Reorder sidebar blocks failed:', e);
        loadSidebars();
    }
}

async function reorderSidebarLinks(blockId, linkIds) {
    try {
        await api(`${API_BASE}/sidebar/blocks/${blockId}/links/reorder`, {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({link_ids: linkIds})
        });
    } catch (e) {
        console.error('Reorder sidebar links failed:', e);
        loadSidebars();
    }
}

// ═══════════════════════════════════════════════════
// КОНТЕКСТНОЕ МЕНЮ БОКОВОЙ ПАНЕЛИ
// ═══════════════════════════════════════════════════

let sidebarContextTarget = null;

function handleSidebarContextMenu(event, type, id, title) {
    event.preventDefault();
    event.stopPropagation();
    let url = null;
    if (type === 'link') {
        const targetEl = event.target && event.target.nodeType === Node.ELEMENT_NODE ? event.target : event.target.parentElement;
        const linkEl = targetEl ? targetEl.closest('.sidebar-link-item') : null;
        const a = linkEl ? linkEl.querySelector('a') : null;
        url = a ? a.getAttribute('href') : null;
        if (!url) console.warn('Sidebar context menu: link href not found', event.target, linkEl, a);
    }
    sidebarContextTarget = { type, id, title, url };
    console.log('Sidebar context menu target:', sidebarContextTarget);
    const menu = document.getElementById('sidebar-context-menu');
    const firstItem = menu.querySelector('[data-action="add-link"]');
    if (type === 'link') {
        firstItem.innerHTML = '<i class="bi bi-link-45deg"></i> Скопировать ссылку';
    } else {
        firstItem.innerHTML = '<i class="bi bi-plus-lg"></i> Добавить ссылку';
    }
    menu.style.display = 'block';
    const x = Math.min(event.clientX, window.innerWidth - 180);
    const y = Math.min(event.clientY, window.innerHeight - 120);
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
}

function hideSidebarContextMenu() {
    const menu = document.getElementById('sidebar-context-menu');
    if (menu) menu.style.display = 'none';
    sidebarContextTarget = null;
}

document.addEventListener('click', (e) => {
    if (!e.target.closest('#sidebar-context-menu')) hideSidebarContextMenu();
    if (!e.target.closest('#project-item-context-menu')) hideProjectItemContextMenu();
    if (!e.target.closest('#share-context-menu')) hideShareContextMenu();

    // Сбросить подсветку строки файла при клике вне строки
    if (!e.target.closest('.doc-item')) {
        document.querySelectorAll('.doc-item-highlighted').forEach(el => el.classList.remove('doc-item-highlighted'));
    }
});
document.addEventListener('scroll', (e) => {
    hideSidebarContextMenu();
    hideProjectItemContextMenu();
    hideShareContextMenu();
}, true);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        hideSidebarContextMenu();
        hideProjectItemContextMenu();
        hideShareContextMenu();
    }
});

// Меню подключается в шаблоне после app.js — вешаем обработчик после загрузки DOM
document.addEventListener('DOMContentLoaded', () => {
    const projectItemContextMenu = document.getElementById('project-item-context-menu');
    if (projectItemContextMenu) {
        projectItemContextMenu.addEventListener('click', (e) => {
            const item = e.target.closest('.project-item-context-item');
            if (!item || !projectItemContextTarget) return;
            const action = item.dataset.action;
            const { docId, itemId, item: itemData } = projectItemContextTarget;
            hideProjectItemContextMenu();
            if (action === 'copy-link') {
                copyProjectItemShareLink(docId, itemId);
            } else if (action === 'preview' && itemData) {
                openItemPreview(itemData);
            } else if (action === 'alexandrite' && itemData) {
                openItemInAlexandrite(itemData);
            } else if (action === 'download' && itemData) {
                window.location.href = getItemDownloadUrl(itemData);
            } else if (action === 'edit') {
                showEditItemModal(docId, itemData);
            } else if (action === 'delete') {
                deleteItem(docId, itemId);
            }
        });
    }

    const shareContextMenu = document.getElementById('share-context-menu');
    if (shareContextMenu) {
        shareContextMenu.addEventListener('click', (e) => {
            const item = e.target.closest('.sidebar-context-item');
            if (!item || !shareContextTarget) return;
            if (item.dataset.action === 'copy-link') {
                copyShareContextLink();
            }
            hideShareContextMenu();
        });
    }
});

const sidebarContextMenu = document.getElementById('sidebar-context-menu');
if (sidebarContextMenu) {
    sidebarContextMenu.addEventListener('click', (e) => {
    const item = e.target.closest('.sidebar-context-item');
    if (!item || !sidebarContextTarget) return;
    const action = item.dataset.action;
    const { type, id, url } = sidebarContextTarget;
    hideSidebarContextMenu();
    if (action === 'add-link') {
        if (type === 'block') {
            showAddLinkModal(id);
        } else if (type === 'link' && url) {
            const text = url;
            console.log('Trying to copy link:', text);
            const fallbackCopy = (txt) => {
                const ta = document.createElement('textarea');
                ta.value = txt;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.top = '-9999px';
                ta.style.left = '-9999px';
                document.body.appendChild(ta);
                ta.focus();
                ta.setSelectionRange(0, txt.length);
                try {
                    const ok = document.execCommand('copy');
                    console.log('Fallback copy result:', ok);
                } catch (e) {
                    console.error('Fallback copy error:', e);
                }
                document.body.removeChild(ta);
            };
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text)
                    .then(() => console.log('Clipboard API copy success'))
                    .catch((err) => {
                        console.warn('Clipboard API failed, using fallback:', err);
                        fallbackCopy(text);
                    });
            } else {
                console.log('Clipboard API unavailable, using fallback');
                fallbackCopy(text);
            }
        }
    } else if (action === 'note') {
        openSidebarNoteModal(type, id);
    } else if (action === 'edit') {
        if (type === 'block') openEditBlockModal(id);
        else openEditLinkModal(id);
    } else if (action === 'delete') {
        if (type === 'block') deleteSidebarBlock(id);
        else deleteSidebarLink(id);
    }
});
}

// ── Редактирование блока ──

async function openEditBlockModal(blockId) {
    try {
        const blocks = await api(`${API_BASE}/sidebar/blocks`);
        const block = blocks.find(b => b.id === blockId);
        if (!block) {
            showToast('Блок не найден', 'warning');
            return;
        }
        document.getElementById('edit-sidebar-block-id').value = blockId;
        document.getElementById('edit-sidebar-block-title').value = block.title || '';
        new bootstrap.Modal(document.getElementById('editSidebarBlockModal')).show();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

async function updateSidebarBlock() {
    const id = document.getElementById('edit-sidebar-block-id').value;
    const title = document.getElementById('edit-sidebar-block-title').value;
    if (!title.trim()) {
        showToast('Введите название', 'warning');
        return;
    }
    try {
        await api(`${API_BASE}/sidebar/blocks/${id}`, {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({title})
        });
        bootstrap.Modal.getInstance(document.getElementById('editSidebarBlockModal')).hide();
        loadSidebars();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

// ── Редактирование ссылки ──

async function openEditLinkModal(linkId) {
    try {
        const blocks = await api(`${API_BASE}/sidebar/blocks`);
        let link = null;
        for (const block of blocks) {
            link = (block.links || []).find(l => l.id === linkId);
            if (link) break;
        }
        if (!link) {
            showToast('Ссылка не найдена', 'warning');
            return;
        }
        document.getElementById('edit-sidebar-link-id').value = linkId;
        document.getElementById('edit-sidebar-link-title').value = link.title || '';
        document.getElementById('edit-sidebar-link-url').value = link.url || '';
        new bootstrap.Modal(document.getElementById('editSidebarLinkModal')).show();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

async function updateSidebarLink() {
    const id = document.getElementById('edit-sidebar-link-id').value;
    const title = document.getElementById('edit-sidebar-link-title').value;
    const url = document.getElementById('edit-sidebar-link-url').value;
    if (!title.trim() || !url.trim()) {
        showToast('Заполните все поля', 'warning');
        return;
    }
    try {
        await api(`${API_BASE}/sidebar/links/${id}`, {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({title, url})
        });
        bootstrap.Modal.getInstance(document.getElementById('editSidebarLinkModal')).hide();
        loadSidebars();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

// ── Заметка ──

function resizeSidebarNoteTextarea(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
}

async function openSidebarNoteModal(type, id) {
    try {
        let note = '';
        if (type === 'block') {
            const blocks = await api(`${API_BASE}/sidebar/blocks`);
            const block = blocks.find(b => b.id === id);
            note = block?.note || '';
        } else {
            const blocks = await api(`${API_BASE}/sidebar/blocks`);
            for (const block of blocks) {
                const link = (block.links || []).find(l => l.id === id);
                if (link) { note = link.note || ''; break; }
            }
        }
        document.getElementById('sidebar-note-target-id').value = id;
        document.getElementById('sidebar-note-target-type').value = type;
        const textarea = document.getElementById('sidebar-note-text');
        textarea.value = note;
        const modalElement = document.getElementById('sidebarNoteModal');
        modalElement.addEventListener('shown.bs.modal', () => resizeSidebarNoteTextarea(textarea), { once: true });
        bootstrap.Modal.getOrCreateInstance(modalElement).show();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

async function saveSidebarNote() {
    const id = document.getElementById('sidebar-note-target-id').value;
    const type = document.getElementById('sidebar-note-target-type').value;
    const note = document.getElementById('sidebar-note-text').value;
    try {
        if (type === 'block') {
            await api(`${API_BASE}/sidebar/blocks/${id}`, {
                method: 'PATCH',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({note})
            });
        } else {
            await api(`${API_BASE}/sidebar/links/${id}`, {
                method: 'PATCH',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({note})
            });
        }
        bootstrap.Modal.getInstance(document.getElementById('sidebarNoteModal')).hide();
        loadSidebars();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

// ═══════════════════════════════════════════════════
// ПЛАНИРОВЩИК (из bd-arm)
// ═══════════════════════════════════════════════════

async function fillSchedulerTasks() {
    const select = document.getElementById('project-select');
    if (!select) return;
    try {
        const data = await api(`${API_BASE}/scheduler/tasks`);
        const tasks = data.tasks || [];
        if (!tasks.length) {
            select.innerHTML = '<option value="" disabled selected>-- Нет доступных задач --</option>';
            return;
        }
        select.innerHTML = '<option value="" disabled selected>-- Выберите задачу --</option>' +
            tasks.map(t => `<option value="${escapeHtml(t.key)}">${escapeHtml(t.name)}</option>`).join('');
    } catch (e) {
        select.innerHTML = '<option value="" disabled selected>-- Ошибка загрузки --</option>';
    }
}

function initDateTimePicker(pickerId, options = {}) {
    const hiddenInput = document.getElementById(pickerId);
    if (!hiddenInput || hiddenInput.dataset.datetimePickerInitialized) return;
    hiddenInput.dataset.datetimePickerInitialized = 'true';
    const displayInput = document.getElementById(`${pickerId}-display`);
    const toggleBtn = hiddenInput.closest('.datetime-picker')?.querySelector('.datetime-picker-toggle');
    if (!displayInput || typeof Datepicker === 'undefined') return;

    const wrap = hiddenInput.closest('.datetime-picker-wrap');
    const defaultTime = options.defaultTime || wrap?.dataset.defaultTime || '00:00';
    const defaultDate = options.defaultDate || wrap?.dataset.defaultDate === 'true';
    const orientation = options.orientation || wrap?.dataset.orientation || 'auto';

    const pad2 = (n) => String(n).padStart(2, '0');
    const fmtDate = (d) => `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
    const fmtTime = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    const nowTime = () => fmtTime(new Date());
    const resolvedTime = () => defaultTime === 'now' ? nowTime() : (defaultTime || '00:00');
    const isoFromParts = (date, time) => {
        const y = date.getFullYear();
        const m = pad2(date.getMonth() + 1);
        const d = pad2(date.getDate());
        return `${y}-${m}-${d}T${time}`;
    };

    const applyTimeMask = (val) => {
        let digits = val.replace(/\D/g, '').slice(0, 4);
        if (digits.length > 2) digits = digits.slice(0, 2) + ':' + digits.slice(2);
        return digits;
    };

    const parseDatePart = (s) => {
        if (!s) return null;
        const datePart = s.trim().split(/\s+/)[0];
        const [d, m, y] = datePart.split('.');
        if (!d || !m || !y) return null;
        const date = new Date(Number(y), Number(m) - 1, Number(d));
        if (isNaN(date.getTime())) return null;
        return date;
    };

    let currentTime = '';
    let currentDate = null;

    const syncDisplay = () => {
        if (currentDate && currentTime) {
            hiddenInput.value = isoFromParts(currentDate, currentTime);
            displayInput.value = `${fmtDate(currentDate)} ${currentTime}`;
        } else if (currentDate) {
            hiddenInput.value = isoFromParts(currentDate, resolvedTime());
            displayInput.value = fmtDate(currentDate);
        } else {
            hiddenInput.value = '';
            displayInput.value = '';
        }
    };

    const updateFromHidden = () => {
        const iso = hiddenInput.value.trim();
        if (!iso) {
            currentDate = null;
            currentTime = '';
            displayInput.value = '';
            return;
        }
        const d = new Date(iso);
        if (isNaN(d.getTime())) return;
        currentDate = d;
        currentTime = fmtTime(d);
        displayInput.value = `${fmtDate(d)} ${currentTime}`;
    };

    const updatePopupTime = (pickerEl) => {
        const picker = pickerEl || document.querySelector('.datepicker.active .datepicker-picker');
        if (!picker) return;
        const popupTime = picker.querySelector('.datetime-picker-popup-time');
        if (popupTime) popupTime.value = currentTime;
    };

    const modalContainer = displayInput.closest('.modal-content');
    const dp = new Datepicker(displayInput, {
        language: 'ru',
        format: 'dd.mm.yyyy',
        todayHighlight: true,
        autohide: false,
        updateOnBlur: false,
        weekStart: 1,
        clearButton: false,
        orientation,
        ...(modalContainer ? { container: modalContainer } : {})
    });

    const onChangeDate = (e) => {
        const d = e.detail?.date;
        if (!d || isNaN(d.getTime())) return;
        currentDate = d;
        syncDisplay();
        updatePopupTime();
    };
    displayInput.addEventListener('changeDate', onChangeDate);

    const setPickerDate = (dateObj) => {
        displayInput.removeEventListener('changeDate', onChangeDate);
        try { dp.setDate(dateObj); } catch (e) {}
        displayInput.addEventListener('changeDate', onChangeDate);
        // Datepicker оставляет в displayInput только дату — восстанавливаем дату+время
        if (currentDate && currentTime) {
            displayInput.value = `${fmtDate(currentDate)} ${currentTime}`;
        } else if (currentDate) {
            displayInput.value = `${fmtDate(currentDate)} ${resolvedTime()}`;
        } else {
            displayInput.value = '';
        }
    };

    hiddenInput.addEventListener('change', () => {
        updateFromHidden();
        if (currentDate) setPickerDate(currentDate);
        else setPickerDate('');
        updatePopupTime();
    });

    if (!hiddenInput.value && defaultDate) {
        const now = new Date();
        currentDate = now;
        currentTime = resolvedTime();
        syncDisplay();
        setPickerDate(now);
    } else {
        updateFromHidden();
        if (currentDate) setPickerDate(currentDate);
    }

    const showPicker = () => {
        displayInput.focus();
        dp.show();
    };

    if (toggleBtn) {
        toggleBtn.addEventListener('click', showPicker);
        toggleBtn.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                showPicker();
            }
        });
    }

    displayInput.addEventListener('click', showPicker);
    displayInput.addEventListener('focus', showPicker);

    displayInput.addEventListener('show', (e) => {
        const pickerEl = e.detail?.datepicker?.picker?.element;
        const picker = pickerEl?.querySelector('.datepicker-picker');
        if (!picker) return;
        let footer = picker.querySelector('.datepicker-footer');
        if (!footer) {
            footer = document.createElement('div');
            footer.className = 'datepicker-footer';
            picker.appendChild(footer);
        }
        footer.innerHTML = '<div class="datetime-picker-footer"><span class="datetime-picker-footer-label">Время</span><input type="text" class="form-control form-control-sm datetime-picker-popup-time" placeholder="ЧЧ:ММ" maxlength="5"></div>';
        const popupTime = footer.querySelector('.datetime-picker-popup-time');
        popupTime.value = currentTime;

        const applyTime = () => {
            currentTime = applyTimeMask(popupTime.value);
            popupTime.value = currentTime;
            if (!currentDate && defaultDate) {
                currentDate = new Date();
                setPickerDate(currentDate);
            }
            if (currentDate) syncDisplay();
            updatePopupTime(picker);
        };

        popupTime.addEventListener('input', (ev) => {
            ev.stopPropagation();
            popupTime.value = applyTimeMask(ev.target.value);
            currentTime = popupTime.value;
            if (!currentDate && defaultDate) {
                currentDate = new Date();
                setPickerDate(currentDate);
            }
            if (currentDate) syncDisplay();
            updatePopupTime(picker);
        });
        popupTime.addEventListener('keydown', (ev) => {
            ev.stopPropagation();
            if (ev.key === 'Enter') {
                ev.preventDefault();
                applyTime();
                dp.hide();
            }
        });
        popupTime.addEventListener('mousedown', (ev) => ev.stopPropagation());
        popupTime.addEventListener('click', (ev) => ev.stopPropagation());
        popupTime.addEventListener('blur', () => {
            if (currentTime && !/^([01]\d|2[0-3]):([0-5]\d)$/.test(currentTime)) {
                currentTime = '';
            }
            syncDisplay();
            updatePopupTime(picker);
        });
    });

    window[`_dtp_${pickerId}`] = {
        setValue: (iso) => { hiddenInput.value = iso || ''; hiddenInput.dispatchEvent(new Event('change')); },
        getValue: () => hiddenInput.value
    };
}


function initScheduler() {
    const scheduleBtn = document.getElementById('schedule-btn');
    const executeBtn = document.getElementById('execute-btn');
    const refreshBtn = document.getElementById('refresh-atq');
    const removeBtn = document.getElementById('remove-btn');
    const statusEl = document.getElementById('status-message');
    const atqEl = document.getElementById('atq-output');
    const cronContainer = document.getElementById('cron-jobs-container');
    const taskIdInput = document.getElementById('task-id');
    const datetimeInput = document.getElementById('scheduler-datetime');

    if (!scheduleBtn) return;

    // Единый datetime picker уже инициализируется автозагрузкой (default_time='now', default_date=true)
    // Убеждаемся, что он готов, если DOM появился позже авто-инициализации
    if (datetimeInput && !datetimeInput.dataset.datetimePickerInitialized) {
        initDateTimePicker('scheduler-datetime', { defaultTime: 'now', defaultDate: true });
    }

    const showStatus = (text, isError) => {
        if (!statusEl) return;
        statusEl.textContent = text;
        statusEl.className = 'scheduler-status mt-3 ' + (isError ? 'error' : 'success');
        setTimeout(() => { statusEl.textContent = ''; statusEl.className = 'scheduler-status mt-3'; }, 5000);
    };

    const refreshAtq = async () => {
        if (!atqEl) return;
        try {
            const data = await api(`${API_BASE}/scheduler/atq`);
            atqEl.textContent = data.output || 'Нет задач в очереди';
        } catch (error) {
            atqEl.textContent = 'Ошибка загрузки очереди';
        }
    };

    const refreshCron = async () => {
        if (!cronContainer) return;
        try {
            const data = await api(`${API_BASE}/scheduler/cron`);
            const jobs = data.jobs || [];
            if (jobs.length === 0) {
                cronContainer.innerHTML = '<span class="text-muted small">Нет регулярных задач</span>';
                return;
            }
            cronContainer.innerHTML = jobs.map(job => `
                <div class="d-flex align-items-center justify-content-between gap-2 p-2 border rounded mb-1">
                    <div class="text-truncate small">
                        <span class="badge bg-secondary">${escapeHtml(job.target)}</span>
                        <code class="ms-1">${escapeHtml(job.cron)}</code>
                        <span class="text-muted ms-1">${escapeHtml(job.command)}</span>
                    </div>
                    <button class="btn btn-sm btn-outline-danger" onclick="removeCronJob('${escapeHtml(job.job_id)}')" title="Удалить">
                        <i class="bi bi-trash"></i>
                    </button>
                </div>
            `).join('');
        } catch (error) {
            cronContainer.innerHTML = '<span class="text-danger small">Ошибка загрузки cron-задач</span>';
        }
    };

    window.removeCronJob = async (jobId) => {
        try {
            const data = await api(`${API_BASE}/scheduler/remove-cron`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({job_id: jobId})
            });
            if (data.error) {
                showStatus(data.error, true);
            } else {
                showStatus(data.message || 'Задача удалена!', false);
            }
            refreshCron();
        } catch (error) {
            showStatus(error.message, true);
        }
    };

    const updateScheduleType = () => {
        const type = document.querySelector('input[name="schedule_type"]:checked')?.value || 'once';
        document.getElementById('once-fields').style.display = type === 'once' ? 'flex' : 'none';
        document.getElementById('recurring-fields').style.display = type === 'recurring' ? 'flex' : 'none';
    };

    document.querySelectorAll('input[name="schedule_type"]').forEach(radio => {
        radio.addEventListener('change', updateScheduleType);
    });

    const cronInterval = document.getElementById('cron-interval');
    const cronExpression = document.getElementById('cron-expression');
    if (cronInterval && cronExpression) {
        cronInterval.addEventListener('change', () => {
            if (cronInterval.value !== 'custom') {
                cronExpression.value = cronInterval.value;
            }
        });
    }

    scheduleBtn.addEventListener('click', async () => {
        const project = document.getElementById('project-select').value;
        if (!project) {
            showStatus('Выберите задачу', true);
            return;
        }
        const type = document.querySelector('input[name="schedule_type"]:checked')?.value || 'once';
        const payload = {project, schedule_type: type};
        if (type === 'once') {
            const datetimeVal = datetimeInput?.value.trim();
            if (!datetimeVal) {
                showStatus('Укажите дату и время', true);
                return;
            }
            if (!/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):([0-5]\d)$/.test(datetimeVal)) {
                showStatus('Некорректная дата или время', true);
                return;
            }
            payload.datetime = datetimeVal;
        } else {
            const cron = cronExpression?.value.trim();
            if (!cron) {
                showStatus('Укажите cron-выражение', true);
                return;
            }
            payload.cron = cron;
        }
        try {
            const data = await api(`${API_BASE}/scheduler/schedule`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(payload)
            });
            if (data.error) {
                showStatus(data.error, true);
            } else {
                showStatus(data.message || 'Задача успешно добавлена!', false);
            }
            refreshAtq();
            refreshCron();
        } catch (error) {
            showStatus(error.message, true);
        }
    });

    if (executeBtn) {
        executeBtn.addEventListener('click', async () => {
            const project = document.getElementById('project-select').value;
            if (!project) {
                showStatus('Выберите задачу', true);
                return;
            }
            try {
                const data = await api(`${API_BASE}/scheduler/execute`, {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({project})
                });
                if (data.error) {
                    showStatus(data.error, true);
                } else {
                    showStatus(data.message || 'Задача выполнена!', false);
                }
            } catch (error) {
                showStatus(error.message, true);
            }
        });
    }

    removeBtn.addEventListener('click', async () => {
        const taskId = taskIdInput.value.trim();
        if (!taskId) {
            showStatus('Введите ID задачи', true);
            return;
        }
        try {
            await api(`${API_BASE}/scheduler/remove-task`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({task_id: taskId})
            });
            showStatus(`Задача ${taskId} успешно удалена!`, false);
            taskIdInput.value = '';
            refreshAtq();
        } catch (error) {
            showStatus(error.message, true);
        }
    });

    refreshBtn.addEventListener('click', () => {
        refreshAtq();
        refreshCron();
    });
    refreshAtq();
    refreshCron();
    updateScheduleType();
}

// ═══════════════════════════════════════════════════
// КАЛЕНДАРЬ
// ═══════════════════════════════════════════════════

let calendarInstance = null;
let calendarEventsCache = [];
let activeReminderIds = new Set();
let activeRemindersCache = [];
let dailyEventReminders = [];
let dismissedReminderIds = new Set();

function initSchedulerTabs() {
    const tabEl = document.querySelectorAll('#schedulerTab button[data-bs-toggle="tab"]');
    tabEl.forEach(tab => {
        tab.addEventListener('shown.bs.tab', event => {
            const target = event.target.getAttribute('data-bs-target');
            if (target === '#calendar-pane' && !calendarInstance) {
                initCalendar();
            }
            if (target === '#calendar-pane') {
                loadCalendarEvents();
            }
            if (calendarInstance) {
                requestAnimationFrame(() => {
                    setTimeout(() => calendarInstance.updateSize(), 150);
                });
            }
        });
    });

    window.addEventListener('resize', () => {
        if (calendarInstance) calendarInstance.updateSize();
    });

}

function initCollapsibleBackupSections() {
    const titles = document.querySelectorAll('.collapsible-section-title');
    titles.forEach(title => {
        const key = title.dataset.collapseKey;
        const targetId = title.getAttribute('data-bs-target');
        const targetEl = document.querySelector(targetId);
        if (!targetEl) return;

        const defaultExpanded = title.dataset.collapseDefault === 'true';
        const saved = key ? localStorage.getItem(`collapse_${key}`) : null;
        const shouldShow = saved === null ? defaultExpanded : saved === 'true';
        const collapse = bootstrap.Collapse.getOrCreateInstance(targetEl, { toggle: false });
        if (shouldShow) {
            collapse.show();
            title.setAttribute('aria-expanded', 'true');
        } else {
            collapse.hide();
            title.setAttribute('aria-expanded', 'false');
        }

        targetEl.addEventListener('shown.bs.collapse', () => {
            title.setAttribute('aria-expanded', 'true');
            if (key) localStorage.setItem(`collapse_${key}`, 'true');
        });
        targetEl.addEventListener('hidden.bs.collapse', () => {
            title.setAttribute('aria-expanded', 'false');
            if (key) localStorage.setItem(`collapse_${key}`, 'false');
        });
    });
}

async function loadCalendarEvents() {
    try {
        const events = await api(`${API_BASE}/calendar/events`);
        calendarEventsCache = events || [];
        renderCalendarEventsList();
        if (calendarInstance) {
            calendarInstance.removeAllEvents();
            calendarEventsCache.forEach(e => {
                calendarInstance.addEvent({
                    id: String(e.id),
                    title: e.title,
                    start: e.start_date,
                    end: e.end_date,
                    allDay: e.all_day,
                    color: e.color,
                    extendedProps: { description: e.description, note: e.note, reminder_minutes: e.reminder_minutes }
                });
            });
        }
    } catch (e) {
        console.error('Calendar load error:', e);
        const container = document.getElementById('calendar-events-container');
        if (container) container.innerHTML = `<div class="alert alert-danger small">Ошибка загрузки событий</div>`;
    }
}

function renderCalendarEventsList() {
    const container = document.getElementById('calendar-events-container');
    if (!container) return;
    const now = new Date();

    let rangeStart, rangeEnd;
    if (calendarInstance && calendarInstance.getDate) {
        const d = calendarInstance.getDate();
        rangeStart = new Date(d.getFullYear(), d.getMonth(), 1);
        rangeEnd = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    } else {
        rangeStart = new Date(now.getFullYear(), now.getMonth(), 1);
        rangeEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    }

    const inRange = [...calendarEventsCache]
        .filter(e => {
            if (!e.start_date) return false;
            const start = new Date(e.start_date);
            if (e.all_day) {
                const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
                return startDay < rangeEnd && startDay >= rangeStart;
            }
            return start < rangeEnd && start >= rangeStart;
        })
        .sort((a, b) => new Date(a.start_date) - new Date(b.start_date));

    if (!inRange.length) {
        container.innerHTML = `<div class="text-muted small text-center py-3">Нет событий в этом месяце</div>`;
        return;
    }

    container.innerHTML = inRange.map(e => {
        const start = new Date(e.start_date);
        const isPast = start < now;
        const isOverdue = isPast && activeReminderIds.has(e.id);
        const dateStr = formatDateDayMonthYear(start);
        const timeStr = e.all_day ? 'весь день' : start.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit'});
        const project = e.project_id == null ? null : allProjects.find(p => p.id === e.project_id);
        const projectStr = project ? `<div class="calendar-event-project">${escapeHtml(project.name)}</div>` : '';
        const reminderStr = e.reminder_minutes != null ? ` · <i class="bi bi-bell"></i> за ${e.reminder_minutes} мин` : '';
        return `
        <div class="calendar-event-item ${isPast ? 'past' : ''} ${isOverdue ? 'overdue' : ''}" data-calendar-event-id="${e.id}" onclick="editCalendarEvent(${e.id})">
            <div class="calendar-event-bar" style="background:${escapeHtml(e.color || '#a78bfa')}"></div>
            <div class="calendar-event-info">
                ${projectStr}
                <div class="calendar-event-title">${escapeHtml(e.title)}</div>
                <div class="calendar-event-meta">${dateStr} · ${timeStr}${reminderStr}</div>
            </div>
        </div>`;
    }).join('');
}

function highlightCalendarEvent(eventId) {
    const container = document.getElementById('calendar-events-container');
    if (!container) return;

    const item = container.querySelector(`[data-calendar-event-id="${eventId}"]`);
    if (!item) return;

    const shouldHighlight = !item.classList.contains('is-highlighted');
    container.querySelectorAll('.calendar-event-item.is-highlighted').forEach(item => {
        item.classList.remove('is-highlighted');
    });

    if (!shouldHighlight) return;

    item.classList.add('is-highlighted');
    item.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function initCalendar() {
    const calendarEl = document.getElementById('calendar');
    if (!calendarEl || typeof FullCalendar === 'undefined') return;
    calendarInstance = new FullCalendar.Calendar(calendarEl, {
        initialView: 'dayGridMonth',
        locale: 'ru',
        firstDay: 1,
        headerToolbar: {
            left: 'prev,next today',
            center: 'title',
            right: 'dayGridMonth,timeGridWeek,listWeek'
        },
        height: 'auto',
        eventTimeFormat: {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        },
        eventContent: function(info) {
            if (info.view.type !== 'dayGridMonth') return;

            const content = document.createElement('span');
            content.className = 'calendar-day-event-content';

            const dot = document.createElement('span');
            dot.className = 'calendar-day-event-dot';
            dot.style.background = info.event.backgroundColor || '#a78bfa';
            content.appendChild(dot);

            if (!info.event.allDay && info.timeText) {
                const time = document.createElement('span');
                time.className = 'calendar-day-event-time';
                time.textContent = info.timeText;
                content.appendChild(time);
            }

            return { domNodes: [content] };
        },
        eventClick: function(info) {
            if (info.view.type === 'dayGridMonth') {
                info.jsEvent.preventDefault();
                info.jsEvent.stopPropagation();
                highlightCalendarEvent(parseInt(info.event.id));
                return;
            }
            editCalendarEvent(parseInt(info.event.id));
        },
        dateClick: function(info) {
            showCalendarEventModal(null, info.dateStr);
        },
        datesSet: function() {
            renderCalendarEventsList();
        },
        events: []
    });
    calendarInstance.render();
}

function fillCalendarEventProjectSelect(selectedProjectId = null) {
    const select = document.getElementById('calendar-event-project');
    if (!select) return;
    select.innerHTML = '<option value="">Без проекта</option>' + allProjects.map(project =>
        `<option value="${project.id}">${escapeHtml(project.name)}</option>`
    ).join('');
    select.value = selectedProjectId == null ? '' : String(selectedProjectId);
}

function showCalendarEventModal(eventId, dateStr) {
    const form = document.getElementById('calendar-event-form');
    const titleEl = document.getElementById('calendar-event-modal-title');
    const deleteBtn = document.getElementById('calendar-event-delete-btn');
    form.reset();
    if (eventId) {
        const event = calendarEventsCache.find(e => e.id === eventId);
        if (!event) return;
        fillCalendarEventProjectSelect(event.project_id);
        titleEl.textContent = 'Редактировать событие';
        document.getElementById('calendar-event-id').value = event.id;
        document.getElementById('calendar-event-title').value = event.title || '';
        document.getElementById('calendar-event-description').value = event.description || '';
        document.getElementById('calendar-event-start').value = event.start_date ? event.start_date.slice(0, 16) : '';
        document.getElementById('calendar-event-end').value = event.end_date ? event.end_date.slice(0, 16) : '';
        document.getElementById('calendar-event-color').value = event.color || '#a78bfa';
        document.getElementById('calendar-event-all-day').checked = event.all_day || false;
        document.getElementById('calendar-event-reminder').value = event.reminder_minutes != null ? event.reminder_minutes : '';
        deleteBtn.style.display = 'inline-block';
    } else {
        fillCalendarEventProjectSelect();
        titleEl.textContent = 'Новое событие';
        document.getElementById('calendar-event-id').value = '';
        document.getElementById('calendar-event-color').value = '#a78bfa';
        document.getElementById('calendar-event-reminder').value = '';
        if (dateStr) {
            document.getElementById('calendar-event-start').value = dateStr + 'T09:00';
        }
        deleteBtn.style.display = 'none';
    }
    ['calendar-event-start', 'calendar-event-end'].forEach(id => {
        document.getElementById(id)?.dispatchEvent(new Event('change'));
    });
    new bootstrap.Modal(document.getElementById('calendarEventModal')).show();
}

function editCalendarEvent(eventId) {
    showCalendarEventModal(eventId);
}

async function saveCalendarEvent() {
    const id = document.getElementById('calendar-event-id').value;
    const title = document.getElementById('calendar-event-title').value;
    const description = document.getElementById('calendar-event-description').value;
    const start = document.getElementById('calendar-event-start').value;
    const end = document.getElementById('calendar-event-end').value;
    const color = document.getElementById('calendar-event-color').value;
    const allDay = document.getElementById('calendar-event-all-day').checked;
    const reminderRaw = document.getElementById('calendar-event-reminder').value;
    const reminderMinutes = reminderRaw === '' ? null : parseInt(reminderRaw, 10);
    if (!title.trim() || !start) {
        showToast('Введите название и дату начала', 'warning');
        return;
    }
    const projectSelect = document.getElementById('calendar-event-project');
    const payload = { title, description, start_date: start, end_date: end || null, color, all_day: allDay, reminder_minutes: reminderMinutes };
    if (projectSelect) {
        payload.project_id = projectSelect.value ? Number(projectSelect.value) : null;
    } else if (typeof PROJECT_ID !== 'undefined') {
        payload.project_id = PROJECT_ID;
    }
    try {
        if (id) {
            await api(`${API_BASE}/calendar/events/${id}`, {
                method: 'PATCH',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(payload)
            });
        } else {
            await api(`${API_BASE}/calendar/events`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(payload)
            });
        }
        bootstrap.Modal.getInstance(document.getElementById('calendarEventModal')).hide();
        loadCalendarEvents();
        if (document.getElementById('project-calendar-events-container')) loadProjectCalendarEvents();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

async function deleteCalendarEvent() {
    const id = document.getElementById('calendar-event-id').value;
    if (!id || !(await showConfirm('Удалить событие?'))) return;
    try {
        await api(`${API_BASE}/calendar/events/${id}`, { method: 'DELETE' });
        bootstrap.Modal.getInstance(document.getElementById('calendarEventModal')).hide();
        loadCalendarEvents();
        if (document.getElementById('project-calendar-events-container')) loadProjectCalendarEvents();
    } catch (e) {
        showToast('Ошибка: ' + e.message, 'danger');
    }
}

// ═══════════════════════════════════════════════════
// МИНИ-КАЛЕНДАРЬ ПРОЕКТА (правый сайдбар)
// ═══════════════════════════════════════════════════

let projectCalendarInstance = null;

function initProjectCalendar() {
    const el = document.getElementById('project-calendar');
    if (!el || typeof FullCalendar === 'undefined' || el.offsetParent === null) return;
    projectCalendarInstance = new FullCalendar.Calendar(el, {
        initialView: 'dayGridMonth',
        locale: 'ru',
        firstDay: 1,
        headerToolbar: {
            left: 'prev,next',
            center: 'title',
            right: ''
        },
        height: 'auto',
        eventClick: function(info) {
            editCalendarEvent(parseInt(info.event.id));
        },
        dateClick: function(info) {
            showCalendarEventModal(null, info.dateStr);
        },
        datesSet: function() {
            renderProjectCalendarEventsList();
        },
        events: []
    });
    projectCalendarInstance.render();

    window.addEventListener('resize', () => {
        if (projectCalendarInstance) projectCalendarInstance.updateSize();
    });
}

async function loadProjectCalendarEvents() {
    try {
        const projectId = typeof PROJECT_ID !== 'undefined' ? PROJECT_ID : null;
        const url = projectId != null ? `${API_BASE}/calendar/events?project_id=${projectId}` : `${API_BASE}/calendar/events`;
        const events = await api(url);
        calendarEventsCache = events || [];
        renderProjectCalendarEventsList();
        if (projectCalendarInstance) {
            projectCalendarInstance.removeAllEvents();
            calendarEventsCache.forEach(e => {
                projectCalendarInstance.addEvent({
                    id: String(e.id),
                    title: e.title,
                    start: e.start_date,
                    end: e.end_date,
                    allDay: e.all_day,
                    color: e.color,
                    extendedProps: { description: e.description, note: e.note, reminder_minutes: e.reminder_minutes }
                });
            });
        }
    } catch (e) {
        console.error('Project calendar load error:', e);
        const container = document.getElementById('project-calendar-events-container');
        if (container) container.innerHTML = `<div class="alert alert-danger small">Ошибка загрузки событий</div>`;
    }
}

function renderProjectCalendarEventsList() {
    const container = document.getElementById('project-calendar-events-container');
    if (!container) return;
    const now = new Date();

    let rangeStart, rangeEnd;
    if (projectCalendarInstance && projectCalendarInstance.getDate) {
        const d = projectCalendarInstance.getDate();
        rangeStart = new Date(d.getFullYear(), d.getMonth(), 1);
        rangeEnd = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    } else {
        rangeStart = new Date(now.getFullYear(), now.getMonth(), 1);
        rangeEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    }

    const inRange = [...calendarEventsCache]
        .filter(e => {
            if (!e.start_date) return false;
            const start = new Date(e.start_date);
            if (e.all_day) {
                const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
                return startDay < rangeEnd && startDay >= rangeStart;
            }
            return start < rangeEnd && start >= rangeStart;
        })
        .sort((a, b) => new Date(a.start_date) - new Date(b.start_date));

    if (!inRange.length) {
        container.innerHTML = `<div class="text-muted small text-center py-3">Нет событий в этом месяце</div>`;
        return;
    }

    container.innerHTML = inRange.map(e => {
        const start = new Date(e.start_date);
        const isPast = start < now;
        const isOverdue = isPast && activeReminderIds.has(e.id);
        const dateStr = formatDateDayMonthYear(start);
        const timeStr = e.all_day ? 'весь день' : start.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit'});
        const reminderStr = e.reminder_minutes != null ? ` · <i class="bi bi-bell"></i> за ${e.reminder_minutes} мин` : '';
        return `
        <div class="calendar-event-item ${isPast ? 'past' : ''} ${isOverdue ? 'overdue' : ''}" onclick="editCalendarEvent(${e.id})">
            <div class="calendar-event-bar" style="background:${escapeHtml(e.color || '#a78bfa')}"></div>
            <div class="calendar-event-info">
                <div class="calendar-event-title">${escapeHtml(e.title)}</div>
                <div class="calendar-event-meta">${dateStr} · ${timeStr}${reminderStr}</div>
            </div>
        </div>`;
    }).join('');
}

// ═══════════════════════════════════════════════════
// БЭКАП / СИНХРОНИЗАЦИЯ
// ═══════════════════════════════════════════════════

function setBackupSyncDate(elementId, value) {
    const element = document.getElementById(elementId);
    if (element) element.textContent = value || '—';
}

async function loadBackupStats() {
    const localEl = document.getElementById('backup-local-stats');
    const yandexEl = document.getElementById('backup-yandex-stats');
    try {
        const data = await api(`${API_BASE}/backup/stats`);
        const ls = data.local;
        const sync = data.sync || {};
        setBackupSyncDate('backup-last-sync-value', sync.last_sync);
        setBackupSyncDate('alexandrite-last-sync-value', sync.alexandrite_last_sync);
        localEl.innerHTML = `
            <div class="row g-3">
                <div class="col-md-6">
                    <div class="backup-stat-row"><span>Проекты</span><span class="badge bg-purple">${ls.projects}</span></div>
                    <div class="backup-stat-row"><span>Разделы</span><span class="badge bg-purple">${ls.sections}</span></div>
                    <div class="backup-stat-row"><span>Группы</span><span class="badge bg-purple">${ls.documents}</span></div>
                    <div class="backup-stat-row"><span>Ссылки</span><span class="badge bg-info">${ls.links}</span></div>
                    <div class="backup-stat-row"><span>Файлы</span><span class="badge bg-primary">${ls.files}</span></div>
                    <div class="backup-stat-row"><span>Заметки</span><span class="badge bg-warning text-dark">${ls.notes}</span></div>
                </div>
                <div class="col-md-6">
                    <div class="backup-stat-row"><span>Заметки к ссылкам</span><span class="badge bg-warning text-dark">${ls.sidebar_link_notes}</span></div>
                    <div class="backup-stat-row"><span>Боковые блоки</span><span class="badge bg-brown">${ls.sidebar_blocks}</span></div>
                    <div class="backup-stat-row"><span>Боковые ссылки</span><span class="badge bg-brown">${ls.sidebar_links}</span></div>
                    <div class="backup-stat-row"><span>События календаря</span><span class="badge bg-success">${ls.calendar_events}</span></div>
                    <div class="backup-stat-row"><span>Задачи kanban</span><span class="badge bg-orange">${ls.tasks}</span></div>
                    <div class="backup-stat-row"><span>Общий размер файлов</span><span class="backup-stat-value backup-size-value">${formatSize(ls.total_files_size)}</span></div>
                </div>
            </div>
        `;

        const ys = data.yandex;
        const backupTargetInputs = [...document.querySelectorAll('input[name="backup-target"]')];
        backupTargetInputs.forEach((input) => {
            const cloudTarget = input.value === 'yandex' || input.value === 'both';
            input.disabled = cloudTarget && !ys.connected;
            input.closest('.backup-target')?.classList.toggle('is-disabled', input.disabled);
        });
        if (!ys.connected) {
            const localTarget = backupTargetInputs.find((input) => input.value === 'local');
            if (localTarget) localTarget.checked = true;
        }
        if (ys.connected) {
            yandexEl.innerHTML = `
                <div class="backup-stat-row"><span>Статус</span><span class="badge bg-success backup-status-badge">Подключен</span></div>
                <div class="backup-stat-row"><span>Пользователь</span><span class="backup-stat-value">${escapeHtml(ys.info)}</span></div>
                <div class="backup-stat-row"><span>Использовано</span><span class="backup-stat-value">${escapeHtml(ys.used)} / ${escapeHtml(ys.total)}</span></div>
            `;
        } else {
            yandexEl.innerHTML = `
                <div class="backup-stat-row"><span>Статус</span><span class="badge bg-danger">Не подключен</span></div>
                <div class="backup-stat-row"><span class="backup-stat-value">${escapeHtml(ys.info)}</span></div>
            `;
        }
    } catch (e) {
        localEl.innerHTML = `<div class="alert alert-danger small">Ошибка загрузки статистики</div>`;
        yandexEl.innerHTML = `<div class="alert alert-danger small">Ошибка загрузки статистики</div>`;
    }
}

let _backupStatusTimer = null;
function setBackupStatus(text, isError) {
    const el = document.getElementById('backup-status');
    if (!el) return;
    if (_backupStatusTimer) {
        clearTimeout(_backupStatusTimer);
        _backupStatusTimer = null;
    }
    el.textContent = text;
    el.className = 'backup-status mt-3 ' + (isError ? 'error' : 'success');
    if (!isError) {
        _backupStatusTimer = setTimeout(() => { el.textContent = ''; el.className = 'backup-status mt-3'; }, 8000);
    }
}

function setBackupProgress(visible, percent = 0, text = '') {
    const container = document.getElementById('backup-progress');
    const bar = document.getElementById('backup-progress-bar');
    const label = document.getElementById('backup-progress-text');
    const percentEl = document.getElementById('backup-progress-percent');
    if (!container) return;
    container.style.display = visible ? 'block' : 'none';
    if (!visible) return;
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    bar.style.width = p + '%';
    bar.setAttribute('aria-valuenow', p);
    if (label) label.textContent = text;
    if (percentEl) percentEl.textContent = p + '%';
}

function setBackupArchiveProgress(visible, percent = 0, text = '') {
    const container = document.getElementById('backup-create-progress');
    const bar = document.getElementById('backup-create-progress-bar');
    const label = document.getElementById('backup-create-progress-text');
    const percentEl = document.getElementById('backup-create-progress-percent');
    if (!container) return;
    container.style.display = visible ? 'block' : 'none';
    if (!visible) return;
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    bar.style.width = p + '%';
    bar.setAttribute('aria-valuenow', p);
    if (label) label.textContent = text;
    if (percentEl) percentEl.textContent = p + '%';
}

function setAlexandriteBackupProgress(visible, percent = 0, text = '') {
    const container = document.getElementById('alexandrite-backup-progress');
    const bar = document.getElementById('alexandrite-backup-progress-bar');
    const label = document.getElementById('alexandrite-backup-progress-text');
    const percentEl = document.getElementById('alexandrite-backup-progress-percent');
    if (!container) return;
    container.style.display = visible ? 'block' : 'none';
    if (!visible) return;
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    bar.style.width = p + '%';
    bar.setAttribute('aria-valuenow', p);
    if (label) label.textContent = text;
    if (percentEl) percentEl.textContent = p + '%';
}

function setAlexandriteArchiveProgress(visible, percent = 0, text = '') {
    const container = document.getElementById('alexandrite-create-progress');
    const bar = document.getElementById('alexandrite-create-progress-bar');
    const label = document.getElementById('alexandrite-create-progress-text');
    const percentEl = document.getElementById('alexandrite-create-progress-percent');
    if (!container) return;
    container.style.display = visible ? 'block' : 'none';
    if (!visible) return;
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    bar.style.width = p + '%';
    bar.setAttribute('aria-valuenow', p);
    if (label) label.textContent = text;
    if (percentEl) percentEl.textContent = p + '%';
}

function computeBackupPercent(data) {
    if (data.status === 'uploading' && data.total_size > 0) {
        return Math.round((data.processed_size / data.total_size) * 100);
    }
    // Процент по количеству файлов, а не по объёму — визуально понятнее
    if (data.total && data.total > 0) {
        return Math.round((data.processed / data.total) * 100);
    }
    if (data.total_size && data.total_size > 0) {
        return Math.round((data.processed_size / data.total_size) * 100);
    }
    return 0;
}

function formatBackupProgressText(data, label) {
    const parts = [label];
    if (data.status === 'uploading') {
        parts.push('загрузка на Яндекс.Диск');
    } else if (data.processed !== undefined && data.total) {
        parts.push(`${data.processed} из ${data.total}`);
    }
    if (data.current_file) {
        parts.push(data.current_file);
    }
    return parts.join(' · ');
}

function pollBackupJobStatus(jobId, kind) {
    const isArchive = kind === 'archive';
    const setProgress = isArchive ? setBackupArchiveProgress : setBackupProgress;
    const labelBase = isArchive ? 'Создание бэкапа' : 'Синхронизация';
    let retryDelay = 1000;
    const poll = async () => {
        try {
            const data = await api(`${API_BASE}/backup/job/${jobId}`);
            retryDelay = 1000;
            if (data.status === 'starting' || data.status === 'packing') {
                setProgress(true, 0, data.status === 'packing' ? 'Упаковка файлов...' : 'Подготовка...');
                setBackupStatus(`${labelBase}: подготовка...`, false);
                setTimeout(poll, 1000);
            } else if (data.status === 'running' || data.status === 'uploading') {
                const percent = computeBackupPercent(data);
                const current = formatBackupProgressText(data, labelBase);
                setProgress(true, percent, current);
                setBackupStatus(`${labelBase}: ${percent}%`, false);
                setTimeout(poll, 2000);
            } else if (data.status === 'completed') {
                setProgress(false);
                if (isArchive) {
                    const targetMessages = {
                        local: 'Бэкап создан локально.',
                        yandex: 'Бэкап создан на Яндекс.Диске.',
                        both: 'Бэкап создан локально и на Яндекс.Диске.',
                    };
                    setBackupStatus(`${targetMessages[data.target] || 'Бэкап создан.'} Файл: ${data.archive}`, false);
                    loadBackupArchives();
                } else {
                    const s = data.stats || {};
                    setBackupSyncDate('backup-last-sync-value', data.last_sync || s.last_sync);
                    setBackupStatus(
                        `Сохранено на Яндекс.Диск. БД: ${s.db_uploaded ? 'да' : 'нет'}, файлов загружено: ${s.files_uploaded}, пропущено: ${s.files_skipped}.`,
                        false
                    );
                }
                document.getElementById('sync-export-btn').disabled = false;
                document.getElementById('backup-create-btn').disabled = false;
            } else if (data.status === 'error') {
                setProgress(false);
                setBackupStatus(`${labelBase}: ошибка — ${data.error || ''}`, true);
                document.getElementById('sync-export-btn').disabled = false;
                document.getElementById('backup-create-btn').disabled = false;
            }
        } catch (e) {
            if (e instanceof ApiNetworkError) {
                const delay = retryDelay;
                retryDelay = Math.min(retryDelay * 2, 30000);
                setTimeout(poll, delay);
                return;
            }
            setProgress(false);
            setBackupStatus(`Ошибка ${labelBase.toLowerCase()}: ` + e.message, true);
            document.getElementById('sync-export-btn').disabled = false;
            document.getElementById('backup-create-btn').disabled = false;
        }
    };
    poll();
}

async function syncExport() {
    const btn = document.getElementById('sync-export-btn');
    btn.disabled = true;
    setBackupStatus('Запуск сохранения на Яндекс.Диск...', false);
    try {
        const res = await api(`${API_BASE}/backup/sync-export`, { method: 'POST' });
        pollBackupJobStatus(res.job_id, 'export');
    } catch (e) {
        setBackupStatus('Ошибка запуска синхронизации: ' + e.message, true);
        btn.disabled = false;
    }
}

async function syncImport() {
    if (!(await showConfirm('Загрузить данные с Яндекс.Диска?\nТекущие локальные данные будут заменены!'))) return;
    const btn = document.getElementById('sync-import-btn');
    btn.disabled = true;
    setBackupStatus('Загрузка базы данных и файлов с Яндекс.Диска...', false);
    try {
        const res = await api(`${API_BASE}/backup/sync-import`, { method: 'POST' });
        const s = res.stats;
        setBackupStatus(
            `Загружено с Яндекс.Диска. Проектов: ${s.projects_restored}, групп: ${s.documents_restored}, элементов: ${s.document_items_restored}, ` +
            `файлов скачано: ${s.files_downloaded}, пропущено: ${s.files_skipped}.`,
            false
        );
        setBackupSyncDate('backup-last-sync-value', s.last_sync);
        loadBackupStats();
        loadBackupArchives();
    } catch (e) {
        setBackupStatus('Ошибка загрузки: ' + e.message, true);
    } finally {
        btn.disabled = false;
    }
}

async function loadBackupArchives() {
    const localTbody = document.querySelector('#backup-local-archives-table tbody');
    const yandexTbody = document.querySelector('#backup-yandex-archives-table tbody');
    if (!localTbody || !yandexTbody) return;

    const renderArchiveRows = (archives, source) => {
        if (archives.length === 0) {
            return '<tr><td colspan="4" class="text-muted small">Нет доступных бэкапов</td></tr>';
        }

        return archives.map((archive) => {
            const name = escapeHtml(archive.name);
            const sourceValue = source === 'yandex' ? 'yandex' : 'local';
            const downloadUrl = `${API_BASE}/backup/download?source=${sourceValue}&name=${encodeURIComponent(archive.name)}`;
            return `
                <tr>
                    <td>${name}</td>
                    <td>${formatSize(archive.size)}</td>
                    <td>${escapeHtml(archive.modified || '-')}</td>
                    <td class="text-end">
                        <a class="scheduler-btn scheduler-btn-green btn-sm" href="${downloadUrl}" download>
                            <i class="bi bi-download"></i><span class="btn-text ms-1">Скачать</span>
                        </a>
                        <button class="scheduler-btn scheduler-btn-purple btn-sm ms-1" onclick="restoreArchive('${name}', '${sourceValue}')">
                            <i class="bi bi-cloud-download"></i><span class="btn-text ms-1">Восстановить</span>
                        </button>
                        <button class="scheduler-btn scheduler-btn-red btn-sm ms-1" onclick="deleteArchive('${name}', '${sourceValue}')">
                            <i class="bi bi-trash"></i><span class="btn-text ms-1">Удалить</span>
                        </button>
                    </td>
                </tr>
            `;
        }).join('');
    };

    const renderArchives = (archives) => {
        const localArchives = archives.filter((archive) => archive.source !== 'yandex');
        const yandexArchives = archives.filter((archive) => archive.source === 'yandex');
        const localCount = document.getElementById('backup-local-archive-count');
        const yandexCount = document.getElementById('backup-yandex-archive-count');

        localTbody.innerHTML = renderArchiveRows(localArchives, 'local');
        yandexTbody.innerHTML = renderArchiveRows(yandexArchives, 'yandex');
        if (localCount) localCount.textContent = localArchives.length;
        if (yandexCount) yandexCount.textContent = yandexArchives.length;
    };

    try {
        const data = await api(`${API_BASE}/backup/archives`);
        const archives = data.archives || [];
        renderArchives(archives);
    } catch (e) {
        const msg = e.message && e.message.includes('не настроен')
            ? 'Яндекс.Диск не настроен'
            : 'Ошибка загрузки архивов';
        localTbody.innerHTML = `<tr><td colspan="4" class="text-danger small">${escapeHtml(msg)}</td></tr>`;
        yandexTbody.innerHTML = `<tr><td colspan="4" class="text-danger small">${escapeHtml(msg)}</td></tr>`;
    }
}

async function createArchive() {
    const btn = document.getElementById('backup-create-btn');
    btn.disabled = true;
    document.getElementById('sync-export-btn').disabled = true;
    const target = document.querySelector('input[name="backup-target"]:checked')?.value || 'local';
    setBackupStatus('Создание бэкапа...', false);
    try {
        const res = await api(`${API_BASE}/backup/create`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({backup_target: target}),
        });
        pollBackupJobStatus(res.job_id, 'archive');
    } catch (e) {
        setBackupStatus('Ошибка создания бэкапа: ' + e.message, true);
        btn.disabled = false;
        document.getElementById('sync-export-btn').disabled = false;
    }
}

async function restoreArchive(name, source = 'yandex') {
    const sourceLabel = source === 'yandex' ? 'Яндекс.Диск' : 'локально';
    if (!(await showConfirm(`Восстановить данные из архива ${name} (${sourceLabel})?\nТекущие локальные данные будут заменены!`))) return;
    setBackupStatus('Восстановление из архива...', false);
    try {
        const res = await api(`${API_BASE}/backup/restore`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({name, source}),
        });
        setBackupStatus(
            `Восстановлено из архива. Проектов: ${res.stats.projects_restored}, групп: ${res.stats.documents_restored}, элементов: ${res.stats.document_items_restored}.`,
            false
        );
        loadBackupStats();
        loadBackupArchives();
    } catch (e) {
        setBackupStatus('Ошибка восстановления: ' + e.message, true);
    }
}

async function deleteArchive(name, source = 'yandex') {
    const sourceLabel = source === 'yandex' ? 'Яндекс.Диска' : 'локального хранилища';
    if (!(await showConfirm(`Удалить архив ${name} из ${sourceLabel}?`))) return;
    try {
        await api(`${API_BASE}/backup/delete`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({name, source}),
        });
        setBackupStatus(`Архив ${name} удалён.`, false);
        loadBackupArchives();
    } catch (e) {
        setBackupStatus('Ошибка удаления: ' + e.message, true);
    }
}

// ═══════════════════════════════════════════════════
// БЭКАП / СИНХРОНИЗАЦИЯ ALEXANDRITE
// ═══════════════════════════════════════════════════

async function loadAlexandriteBackupStats() {
    const localEl = document.getElementById('alexandrite-backup-local-stats');
    if (!localEl) return;
    try {
        const data = await api(`${API_BASE}/backup/alexandrite/stats`);
        const ls = data.local;
        setBackupSyncDate('alexandrite-last-sync-value', data.sync?.last_sync);
        localEl.innerHTML = `
            <div class="backup-stat-row"><span>Папка</span><span class="backup-stat-value small text-truncate" style="max-width:60%" title="${escapeHtml(ls.path)}">${escapeHtml(ls.path)}</span></div>
            <div class="backup-stat-row"><span>Файлов</span><span class="badge bg-purple">${ls.files}</span></div>
            <div class="backup-stat-row"><span>Папок</span><span class="badge bg-brown">${ls.directories}</span></div>
            <div class="backup-stat-row"><span>Общий размер</span><span class="backup-stat-value backup-size-value">${formatSize(ls.total_size)}</span></div>
        `;
    } catch (e) {
        localEl.innerHTML = `<div class="alert alert-danger small">Ошибка загрузки статистики Alexandrite</div>`;
    }
}

function pollAlexandriteExportStatus(jobId) {
    const btn = document.getElementById('alexandrite-sync-export-btn');
    let retryDelay = 1000;
    const poll = async () => {
        try {
            const data = await api(`${API_BASE}/backup/alexandrite/export-status/${jobId}`);
            retryDelay = 1000;
            if (data.status === 'starting') {
                setBackupStatus('Подготовка к загрузке папки Alexandrite...', false);
                setAlexandriteBackupProgress(true, 0, 'Подготовка...');
                setTimeout(poll, 1000);
            } else if (data.status === 'running') {
                const percent = computeBackupPercent(data);
                const current = formatBackupProgressText(data, 'Загрузка Alexandrite');
                setBackupStatus(`Загрузка Alexandrite: ${percent}%`, false);
                setAlexandriteBackupProgress(true, percent, current);
                setTimeout(poll, 2000);
            } else if (data.status === 'completed') {
                const failedText = data.failed ? `, не удалось: ${data.failed}` : '';
                setBackupSyncDate('alexandrite-last-sync-value', data.last_sync);
                setBackupStatus(`Готово. Загружено: ${data.uploaded}${failedText}.`, false);
                setAlexandriteBackupProgress(false);
                loadAlexandriteBackupStats();
                if (btn) btn.disabled = false;
            } else if (data.status === 'error') {
                setBackupStatus('Ошибка загрузки Alexandrite: ' + (data.error || ''), true);
                setAlexandriteBackupProgress(false);
                if (btn) btn.disabled = false;
            }
        } catch (e) {
            if (e instanceof ApiNetworkError) {
                const delay = retryDelay;
                retryDelay = Math.min(retryDelay * 2, 30000);
                setTimeout(poll, delay);
                return;
            }
            setBackupStatus('Ошибка получения статуса загрузки Alexandrite: ' + e.message, true);
            setAlexandriteBackupProgress(false);
            if (btn) btn.disabled = false;
        }
    };
    poll();
}

async function syncAlexandriteExport() {
    const btn = document.getElementById('alexandrite-sync-export-btn');
    btn.disabled = true;
    setBackupStatus('Запуск загрузки папки Alexandrite на Яндекс.Диск...', false);
    setAlexandriteBackupProgress(true, 0, 'Запуск...');
    try {
        const res = await api(`${API_BASE}/backup/alexandrite/export-async`, { method: 'POST' });
        pollAlexandriteExportStatus(res.job_id);
    } catch (e) {
        setBackupStatus('Ошибка запуска синхронизации Alexandrite: ' + e.message, true);
        setAlexandriteBackupProgress(false);
        btn.disabled = false;
    }
}

async function syncAlexandriteImport() {
    if (!(await showConfirm('Загрузить папку Alexandrite с Яндекс.Диска?\nТекущие локальные файлы Alexandrite будут заменены!'))) return;
    const btn = document.getElementById('alexandrite-sync-import-btn');
    btn.disabled = true;
    setBackupStatus('Загрузка папки Alexandrite с Яндекс.Диска...', false);
    try {
        const res = await api(`${API_BASE}/backup/alexandrite/import`, { method: 'POST' });
        const s = res.stats;
        setBackupStatus(
            `Папка Alexandrite загружена с Яндекс.Диска. Файлов скачано: ${s.files_downloaded}, пропущено: ${s.files_skipped}.`,
            false
        );
        setBackupSyncDate('alexandrite-last-sync-value', s.last_sync);
        loadAlexandriteBackupStats();
        loadAlexandriteArchives();
    } catch (e) {
        setBackupStatus('Ошибка загрузки Alexandrite: ' + e.message, true);
    } finally {
        btn.disabled = false;
    }
}

async function createAlexandriteArchive() {
    const btn = document.getElementById('alexandrite-archive-btn');
    btn.disabled = true;
    const target = document.querySelector('input[name="alexandrite-backup-target"]:checked')?.value || 'local';
    setBackupStatus('Создание архива Alexandrite...', false);
    setAlexandriteArchiveProgress(true, 0, 'Создание архива Alexandrite...');
    try {
        const res = await api(`${API_BASE}/backup/alexandrite/archive`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({backup_target: target}),
        });
        const targetMessages = {
            local: 'Бэкап создан локально.',
            yandex: 'Бэкап создан на Яндекс.Диске.',
            both: 'Бэкап создан локально и на Яндекс.Диске.',
        };
        setBackupStatus(`${targetMessages[res.target || target] || 'Бэкап создан.'} Файл: ${res.archive}`, false);
        setAlexandriteArchiveProgress(false);
        loadAlexandriteArchives();
    } catch (e) {
        setBackupStatus('Ошибка создания архива Alexandrite: ' + e.message, true);
        setAlexandriteArchiveProgress(false);
    } finally {
        btn.disabled = false;
    }
}

async function loadAlexandriteArchives() {
    const localTbody = document.querySelector('#alexandrite-local-archives-table tbody');
    const yandexTbody = document.querySelector('#alexandrite-yandex-archives-table tbody');
    if (!localTbody || !yandexTbody) return;

    const renderArchiveRows = (archives, source) => {
        if (archives.length === 0) {
            return '<tr><td colspan="4" class="text-muted small">Нет доступных бэкапов</td></tr>';
        }

        return archives.map((archive) => {
            const name = escapeHtml(archive.name);
            const sourceValue = source === 'yandex' ? 'yandex' : 'local';
            const downloadUrl = `${API_BASE}/backup/alexandrite/download?source=${sourceValue}&name=${encodeURIComponent(archive.name)}`;
            return `
                <tr>
                    <td>${name}</td>
                    <td>${formatSize(archive.size)}</td>
                    <td>${escapeHtml(archive.modified || '-')}</td>
                    <td class="text-end">
                        <a class="scheduler-btn scheduler-btn-green btn-sm" href="${downloadUrl}" download>
                            <i class="bi bi-download"></i><span class="btn-text ms-1">Скачать</span>
                        </a>
                        <button class="scheduler-btn scheduler-btn-purple btn-sm ms-1" onclick="restoreAlexandriteArchive('${name}', '${sourceValue}')">
                            <i class="bi bi-cloud-download"></i><span class="btn-text ms-1">Восстановить</span>
                        </button>
                        <button class="scheduler-btn scheduler-btn-red btn-sm ms-1" onclick="deleteAlexandriteArchive('${name}', '${sourceValue}')">
                            <i class="bi bi-trash"></i><span class="btn-text ms-1">Удалить</span>
                        </button>
                    </td>
                </tr>
            `;
        }).join('');
    };

    try {
        const data = await api(`${API_BASE}/backup/alexandrite/archives`);
        const archives = data.archives || [];
        const localArchives = archives.filter((archive) => archive.source !== 'yandex');
        const yandexArchives = archives.filter((archive) => archive.source === 'yandex');
        const localCount = document.getElementById('alexandrite-local-archive-count');
        const yandexCount = document.getElementById('alexandrite-yandex-archive-count');

        localTbody.innerHTML = renderArchiveRows(localArchives, 'local');
        yandexTbody.innerHTML = renderArchiveRows(yandexArchives, 'yandex');
        if (localCount) localCount.textContent = localArchives.length;
        if (yandexCount) yandexCount.textContent = yandexArchives.length;
    } catch (e) {
        const msg = e.message && e.message.includes('не настроен')
            ? 'Яндекс.Диск не настроен'
            : 'Ошибка загрузки архивов Alexandrite';
        localTbody.innerHTML = `<tr><td colspan="4" class="text-danger small">${escapeHtml(msg)}</td></tr>`;
        yandexTbody.innerHTML = `<tr><td colspan="4" class="text-danger small">${escapeHtml(msg)}</td></tr>`;
    }
}

async function restoreAlexandriteArchive(name, source = 'yandex') {
    const sourceLabel = source === 'yandex' ? 'Яндекс.Диска' : 'локального хранилища';
    if (!(await showConfirm(`Восстановить папку Alexandrite из архива ${name} (${sourceLabel})?\nТекущие локальные файлы Alexandrite будут заменены!`))) return;
    setBackupStatus('Восстановление папки Alexandrite из архива...', false);
    try {
        const res = await api(`${API_BASE}/backup/alexandrite/restore`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({name, source}),
        });
        setBackupStatus(
            `Папка Alexandrite восстановлена из архива. Файлов: ${res.stats.files}, папок: ${res.stats.directories}.`,
            false
        );
        loadAlexandriteBackupStats();
        loadAlexandriteArchives();
    } catch (e) {
        setBackupStatus('Ошибка восстановления Alexandrite: ' + e.message, true);
    }
}

async function deleteAlexandriteArchive(name, source = 'yandex') {
    const sourceLabel = source === 'yandex' ? 'Яндекс.Диска' : 'локального хранилища';
    if (!(await showConfirm(`Удалить архив Alexandrite ${name} из ${sourceLabel}?`))) return;
    try {
        await api(`${API_BASE}/backup/alexandrite/delete`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({name, source}),
        });
        setBackupStatus(`Архив Alexandrite ${name} удалён.`, false);
        loadAlexandriteArchives();
    } catch (e) {
        setBackupStatus('Ошибка удаления архива Alexandrite: ' + e.message, true);
    }
}

// ═══════════════════════════════════════════════════
// УТИЛИТЫ
// ═══════════════════════════════════════════════════

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function linkifyText(value) {
    const text = String(value || '');
    const urlPattern = /https?:\/\/[^\s<>"']+/gi;
    let html = '';
    let lastIndex = 0;
    for (const match of text.matchAll(urlPattern)) {
        let url = match[0];
        let trailing = '';
        while (/[.,;:!?)]$/.test(url)) {
            trailing = url.slice(-1) + trailing;
            url = url.slice(0, -1);
        }
        html += escapeHtml(text.slice(lastIndex, match.index));
        const safeUrl = escapeHtml(url);
        html += `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">${safeUrl}</a>${escapeHtml(trailing)}`;
        lastIndex = match.index + match[0].length;
    }
    return html + escapeHtml(text.slice(lastIndex));
}

function truncate(str, len) {
    if (!str) return '';
    return str.length > len ? str.slice(0, len) + '…' : str;
}

// ═══════════════════════════════════════════════════
// АКТИВНЫЕ НАПОМИНАНИЯ КАЛЕНДАРЯ
// ═══════════════════════════════════════════════════

function formatReminderTime(reminder) {
    if (!reminder.start_date) return '';
    const start = new Date(reminder.start_date);
    const dateStr = formatDateDayMonthYear(start);
    if (reminder.all_day) return dateStr + ' (весь день)';
    const timeStr = start.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit'});
    return `${dateStr} ${timeStr}`;
}

function renderActiveReminders(reminders = activeRemindersCache) {
    const container = document.getElementById('active-reminders-container');
    if (!container) return;

    const now = new Date();
    const merged = new Map();
    [...(reminders || []), ...dailyEventReminders].forEach(reminder => {
        if (reminder?.id == null || dismissedReminderIds.has(reminder.id)) return;
        merged.set(reminder.id, reminder);
    });
    const visible = [...merged.values()];
    activeReminderIds = new Set(visible.map(r => r.id));

    container.querySelectorAll('.active-reminder-card').forEach(card => {
        const id = parseInt(card.dataset.id, 10);
        if (!activeReminderIds.has(id)) {
            card.remove();
        }
    });

    visible.forEach(reminder => {
        let card = container.querySelector(`.active-reminder-card[data-id="${reminder.id}"]`);
        const start = reminder.start_date ? new Date(reminder.start_date) : null;
        const isOverdue = start && start <= now;

        if (card) {
            card.classList.toggle('overdue', isOverdue);
            return;
        }

        card = document.createElement('div');
        card.className = 'active-reminder-card' + (isOverdue ? ' overdue' : '');
        card.dataset.id = reminder.id;
        card.innerHTML = `
            <button class="active-reminder-close" onclick="dismissActiveReminder(${reminder.id})" aria-label="Закрыть">×</button>
            <div class="active-reminder-title"><i class="bi bi-bell-fill"></i> ${escapeHtml(reminder.title)}</div>
            <div class="active-reminder-time">🕐 Начало: ${formatReminderTime(reminder)}</div>
            ${reminder.description ? `<div class="active-reminder-desc">${escapeHtml(reminder.description)}</div>` : ''}
        `;
        container.appendChild(card);
    });

    if (calendarEventsCache.length) {
        renderCalendarEventsList();
    }
}

async function loadActiveReminders() {
    const container = document.getElementById('active-reminders-container');
    if (!container) {
        console.log('[reminders] container not found');
        return;
    }
    try {
        const reminders = await api(`${API_BASE}/calendar/active-reminders`);
        activeRemindersCache = reminders || [];
        renderActiveReminders();
    } catch (e) {
        console.error('[reminders] load error:', e);
    }
}

async function dismissActiveReminder(id) {
    const reminderId = Number(id);
    dismissedReminderIds.add(reminderId);
    activeRemindersCache = activeRemindersCache.filter(reminder => reminder.id !== reminderId);
    dailyEventReminders = dailyEventReminders.filter(reminder => reminder.id !== reminderId);
    renderActiveReminders();
    try {
        await api(`${API_BASE}/calendar/events/${reminderId}/dismiss`, { method: 'POST' });
    } catch (e) {
        console.error('[reminders] dismiss error:', e);
    }
}

// ═══════════════════════════════════════════════════
// ЧАТ-ПАНЕЛЬ ПРОЕКТА
// ═══════════════════════════════════════════════════

let projectAffairNotes = [];
let currentProjectAffairNote = null;
let projectNoteContextTarget = null;
let projectCommentContextTarget = null;
let projectAffairUrlApplied = false;
let projectCommentUrlApplied = false;

async function loadProjectAffairNotes(projectId) {
    const container = document.getElementById('project-affair-notes');
    if (!container) return;
    try {
        const overview = await api(`${API_BASE}/affairs/overview`);
        const notes = (overview.notes || []).filter(note => Number(note.project_id) === Number(projectId));
        projectAffairNotes = notes;
        container.innerHTML = notes.length ? notes.map(note => `
            <article class="project-affair-note ${note.is_completed ? 'is-completed' : ''}" role="button" tabindex="0" onclick="openProjectAffairNote(${note.id})" oncontextmenu="openProjectNoteContextMenu(event, ${note.id})" onkeydown="if (event.target === event.currentTarget && event.key === 'Enter') openProjectAffairNote(${note.id})">
                <span class="project-affair-note-topline">
                    <span class="project-affair-note-meta"><time>${formatDate(note.updated_at)}</time>${note.show_in_news ? '<i class="bi bi-newspaper" title="Показывается в новостной ленте"></i>' : ''}</span>
                    <span class="project-affair-note-actions">
                        <button type="button" onclick="editProjectAffairNoteFromCard(event, ${note.id})" title="Редактировать" aria-label="Редактировать заметку"><i class="bi bi-pencil"></i></button>
                        <button type="button" onclick="addProjectAffairNoteToKanban(event, ${note.id})" title="Добавить в Kanban и ToDo" aria-label="Добавить заметку в Kanban и ToDo"><i class="bi bi-kanban"></i></button>
                        <button type="button" class="is-danger" onclick="deleteProjectAffairNote(event, ${note.id})" title="Удалить" aria-label="Удалить заметку"><i class="bi bi-trash"></i></button>
                    </span>
                </span>
                <strong>${escapeHtml(note.title)}</strong>
                ${note.description ? `<span>${linkifyText(note.description)}</span>` : ''}
            </article>
        `).join('') : '<div class="project-chat-empty"><i class="bi bi-journal-text"></i><br>Заметок пока нет</div>';
        if (!projectAffairUrlApplied) {
            projectAffairUrlApplied = true;
            const linkedNoteId = Number(new URLSearchParams(window.location.search).get('note'));
            if (linkedNoteId && notes.some(note => note.id === linkedNoteId)) openProjectAffairNote(linkedNoteId);
        }
    } catch (e) {
        container.innerHTML = `<div class="project-chat-empty">Ошибка загрузки: ${escapeHtml(e.message)}</div>`;
    }
}

function showProjectContextMenu(menu, event) {
    event.preventDefault();
    event.stopPropagation();
    hideProjectAffairContextMenus();
    menu.style.display = 'block';
    menu.style.left = `${Math.min(event.clientX, window.innerWidth - 230)}px`;
    menu.style.top = `${Math.min(event.clientY, window.innerHeight - 230)}px`;
}

function openProjectNoteContextMenu(event, noteId) {
    projectNoteContextTarget = projectAffairNotes.find(note => note.id === Number(noteId)) || null;
    const menu = document.getElementById('project-note-context-menu');
    if (projectNoteContextTarget && menu) showProjectContextMenu(menu, event);
}

function openProjectCommentContextMenu(event, commentId) {
    const comment = (window._lastLoadedComments || []).find(item => item.id === Number(commentId));
    if (!comment) return;
    projectCommentContextTarget = comment;
    const menu = document.getElementById('project-comment-context-menu');
    menu.querySelectorAll('.project-comment-own-action').forEach(item => item.classList.toggle('d-none', comment.author_email !== projectChatCurrentUser));
    showProjectContextMenu(menu, event);
}

function hideProjectAffairContextMenus() {
    document.getElementById('project-note-context-menu')?.style.setProperty('display', 'none');
    document.getElementById('project-comment-context-menu')?.style.setProperty('display', 'none');
}

function initProjectAffairContextMenus() {
    const noteMenu = document.getElementById('project-note-context-menu');
    const commentMenu = document.getElementById('project-comment-context-menu');
    if (!noteMenu || !commentMenu || noteMenu.dataset.initialized) return;
    noteMenu.dataset.initialized = 'true';
    noteMenu.addEventListener('click', async event => {
        const action = event.target.closest('[data-action]')?.dataset.action;
        const note = projectNoteContextTarget;
        if (!action || !note) return;
        hideProjectAffairContextMenus();
        if (action === 'copy-link') {
            const url = new URL(window.location.href);
            url.searchParams.set('note', note.id);
            copyTextToClipboard(url.toString());
            showToast('Ссылка на заметку скопирована', 'success');
        }
        if (action === 'open') openProjectAffairNote(note.id);
        if (action === 'edit') editProjectAffairNoteFromCard(event, note.id);
        if (action === 'kanban') addProjectAffairNoteToKanban(event, note.id);
        if (action === 'delete') await deleteProjectAffairNote(event, note.id);
    });
    commentMenu.addEventListener('click', async event => {
        const action = event.target.closest('[data-action]')?.dataset.action;
        const comment = projectCommentContextTarget;
        if (!action || !comment) return;
        hideProjectAffairContextMenus();
        if (action === 'copy-link') {
            const url = new URL(window.location.href);
            url.searchParams.set('comment', comment.id);
            copyTextToClipboard(url.toString());
            showToast('Ссылка на обсуждение скопирована', 'success');
        }
        if (action === 'copy') {
            copyTextToClipboard(comment.content);
            showToast('Текст обсуждения скопирован', 'success');
        }
        if (action === 'edit') startEditProjectComment(comment.id);
        if (action === 'delete') await deleteProjectComment(comment.id);
    });
    document.addEventListener('click', event => {
        if (!event.target.closest('#project-note-context-menu, #project-comment-context-menu')) hideProjectAffairContextMenus();
    });
}

function openProjectAffairNote(noteId) {
    const note = projectAffairNotes.find(item => item.id === Number(noteId));
    if (!note) return;
    currentProjectAffairNote = note;
    document.getElementById('project-affair-modal-title').textContent = note.title || 'Заметка';
    const content = document.getElementById('project-affair-modal-content');
    content.innerHTML = note.description ? linkifyText(note.description) : 'У заметки нет дополнительного текста.';
    content.classList.toggle('is-empty', !note.description);
    cancelProjectAffairNoteEdit();
    bootstrap.Modal.getOrCreateInstance(document.getElementById('projectAffairNoteModal')).show();
}

function editProjectAffairNote() {
    if (!currentProjectAffairNote) return;
    document.getElementById('project-affair-edit-title').value = currentProjectAffairNote.title || '';
    document.getElementById('project-affair-edit-description').value = currentProjectAffairNote.description || '';
    document.getElementById('project-affair-edit-news').checked = !!currentProjectAffairNote.show_in_news;
    document.getElementById('project-affair-modal-content').classList.add('d-none');
    document.getElementById('project-affair-modal-footer').classList.add('d-none');
    document.getElementById('project-affair-edit-form').classList.remove('d-none');
    document.getElementById('project-affair-edit-title').focus();
}

function editProjectAffairNoteFromCard(event, noteId) {
    event.stopPropagation();
    openProjectAffairNote(noteId);
    editProjectAffairNote();
}

function addProjectAffairNoteToKanban(event, noteId) {
    event?.stopPropagation();
    const note = projectAffairNotes.find(item => item.id === Number(noteId));
    if (!note) return;
    sessionStorage.setItem('affairs-kanban-task-draft', JSON.stringify({
        project_id: Number(note.project_id),
        title: note.title,
        description: note.description || '',
        due_date: note.due_date || null,
    }));
    window.location.href = `/projects/${note.project_id}/kanban?newTask=affair`;
}

function addCurrentProjectAffairNoteToKanban() {
    if (currentProjectAffairNote) addProjectAffairNoteToKanban(null, currentProjectAffairNote.id);
}

async function deleteProjectAffairNote(event = null, noteId = null) {
    event?.stopPropagation();
    const id = Number(noteId || currentProjectAffairNote?.id);
    if (!id || !await showConfirm('Удалить эту заметку?', 'Удаление')) return;
    try {
        await api(`${API_BASE}/affairs/${id}`, { method: 'DELETE' });
        if (currentProjectAffairNote?.id === id) {
            bootstrap.Modal.getInstance(document.getElementById('projectAffairNoteModal'))?.hide();
            currentProjectAffairNote = null;
        }
        await loadProjectAffairNotes(PROJECT_ID);
        showToast('Заметка удалена', 'success');
    } catch (e) {
        showToast(e.message || 'Не удалось удалить заметку', 'danger');
    }
}

function cancelProjectAffairNoteEdit() {
    document.getElementById('project-affair-edit-form')?.classList.add('d-none');
    document.getElementById('project-affair-modal-content')?.classList.remove('d-none');
    document.getElementById('project-affair-modal-footer')?.classList.remove('d-none');
}

async function saveProjectAffairNote(event) {
    event.preventDefault();
    if (!currentProjectAffairNote) return;
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    const title = String(data.title || '').trim();
    const description = String(data.description || '').trim();
    if (!title) {
        showToast('Введите заголовок заметки', 'warning');
        return;
    }
    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    try {
        const updated = await api(`${API_BASE}/affairs/${currentProjectAffairNote.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, description: description || null, show_in_news: data.show_in_news === 'on' }),
        });
        currentProjectAffairNote = updated;
        document.getElementById('project-affair-modal-title').textContent = updated.title;
        const content = document.getElementById('project-affair-modal-content');
        content.innerHTML = updated.description ? linkifyText(updated.description) : 'У заметки нет дополнительного текста.';
        content.classList.toggle('is-empty', !updated.description);
        cancelProjectAffairNoteEdit();
        await loadProjectAffairNotes(PROJECT_ID);
        showToast('Заметка обновлена', 'success');
    } catch (e) {
        showToast(e.message || 'Не удалось обновить заметку', 'danger');
    } finally {
        submitButton.disabled = false;
    }
}

async function createProjectAffairNote(event, projectId) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    const title = String(data.title || '').trim();
    const text = String(data.text || '').trim();
    if (!title && !text) return;
    const lines = text.split(/\r?\n/);
    const firstLine = lines.shift() || '';
    const noteTitle = title || (firstLine.length <= 255 ? firstLine : `${firstLine.slice(0, 252)}…`);
    const description = title ? text : (firstLine.length <= 255 ? lines.join('\n').trim() : text);
    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    try {
        await api(`${API_BASE}/affairs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                project_id: Number(projectId),
                is_shared: true,
                show_in_news: data.show_in_news === 'on',
                title: noteTitle,
                description: description || null,
            }),
        });
        form.reset();
        await loadProjectAffairNotes(projectId);
        showToast('Заметка сохранена', 'success');
    } catch (e) {
        showToast(e.message || 'Не удалось сохранить заметку', 'danger');
    } finally {
        submitButton.disabled = false;
    }
}

let projectChatCurrentUser = null;
let projectChatRefreshInterval = null;
let projectChatCurrentProjectId = null;
let editingCommentId = null;
let editingCommentContent = '';

function getInitials(name) {
    if (!name) return '?';
    const parts = name.split(/[\s@]+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
}

function initProjectChat(projectId) {
    const panel = document.getElementById('project-chat-panel');
    if (!panel) return;

    projectChatCurrentProjectId = projectId;
    document.body.classList.add('project-chat-page');

    const input = document.getElementById('project-chat-input');
    if (input) {
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendProjectComment(projectId);
            }
        });
    }

    loadProjectChatUser().then(() => {
        loadProjectComments(projectId);
        if (!projectChatRefreshInterval) {
            projectChatRefreshInterval = setInterval(() => {
                const sidebar = document.querySelector('.project-sidebar-left');
                const sidebarVisible = sidebar && getComputedStyle(sidebar).display !== 'none';
                if (sidebarVisible || panel.classList.contains('open')) {
                    loadProjectComments(projectChatCurrentProjectId);
                }
            }, 15000);
        }
    });
}

async function loadProjectChatUser() {
    try {
        const me = await api(`${API_BASE}/me`);
        projectChatCurrentUser = me.email || null;
    } catch (e) {
        projectChatCurrentUser = null;
    }
}

function toggleProjectSidebar(sidebar) {
    const layout = document.querySelector('.project-layout');
    const left = document.querySelector('.project-sidebar-left');
    const right = document.querySelector('.project-sidebar-right');
    if (sidebar === 'chat' && left) {
        const isOpen = left.classList.toggle('open');
        layout?.classList.toggle('sidebar-left-open', isOpen);
        if (isOpen && projectChatCurrentProjectId) {
            loadProjectComments(projectChatCurrentProjectId);
            const input = document.getElementById('project-chat-input');
            if (input) setTimeout(() => input.focus(), 100);
        }
    } else if (sidebar === 'calendar' && right) {
        const isOpen = right.classList.toggle('open');
        layout?.classList.toggle('sidebar-right-open', isOpen);
        if (isOpen) {
            if (!projectCalendarInstance) initProjectCalendar();
            loadProjectCalendarEvents();
            requestAnimationFrame(() => {
                if (projectCalendarInstance) projectCalendarInstance.updateSize();
            });
        }
    }
}

async function loadProjectComments(projectId) {
    const container = document.getElementById('project-chat-messages');
    if (!container) return;
    if (editingCommentId) return; // не перезаписывать форму редактирования
    try {
        const comments = await api(`${API_BASE}/projects/${projectId}/comments`);
        window._lastLoadedComments = comments;
        renderProjectComments(comments);
        // Пометить прочитанными после рендера
        api(`${API_BASE}/projects/${projectId}/comments/read`, { method: 'POST' }).catch(() => {});
    } catch (e) {
        container.innerHTML = `<div class="project-chat-empty">Ошибка загрузки: ${escapeHtml(e.message)}</div>`;
    }
}

function renderProjectComments(comments) {
    const container = document.getElementById('project-chat-messages');
    if (!container) return;

    if (!comments || !comments.length) {
        container.innerHTML = `<div class="project-chat-empty"><i class="bi bi-chat-dots"></i><br>Сообщений пока нет</div>`;
        return;
    }

    const wasAtBottom = container.scrollHeight - container.scrollTop <= container.clientHeight + 5;

    container.innerHTML = comments.map(c => {
        const isOwn = projectChatCurrentUser && c.author_email === projectChatCurrentUser;
        const isEditing = editingCommentId === c.id;
        const actions = isOwn && !isEditing
            ? `<span class="project-chat-actions">
                <button class="project-chat-action-btn" onclick="startEditProjectComment(${c.id})" title="Изменить"><i class="bi bi-pencil"></i></button>
                <button class="project-chat-action-btn" onclick="deleteProjectComment(${c.id})" title="Удалить"><i class="bi bi-trash"></i></button>
              </span>`
            : '';
        const editedLabel = c.is_edited
            ? `<span class="project-chat-edited" title="Изменено ${formatDate(c.updated_at)}">(изм.)</span>`
            : '';
        const body = isEditing
            ? `<div class="project-chat-edit">
                <textarea class="project-chat-input" id="project-chat-edit-${c.id}" rows="2">${escapeHtml(editingCommentContent || c.content)}</textarea>
                <div class="project-chat-edit-actions">
                  <button class="btn btn-sm btn-primary" onclick="saveEditProjectComment(${c.id})">Сохранить</button>
                  <button class="btn btn-sm btn-secondary" onclick="cancelEditProjectComment()">Отмена</button>
                </div>
              </div>`
            : `<div class="project-chat-text">${linkifyText(c.content)}</div>`;
        return `
            <div class="project-chat-message ${isOwn ? 'own' : ''}" data-id="${c.id}" oncontextmenu="openProjectCommentContextMenu(event, ${c.id})">
                <div class="project-chat-message-header">
                    <span class="project-chat-author">
                        <span class="project-chat-avatar">${escapeHtml(getInitials(c.author_name || c.author_email))}</span>
                        ${escapeHtml(c.author_name || c.author_email)}
                    </span>
                    <span class="project-chat-time">${formatDate(c.created_at)} ${editedLabel} ${actions}</span>
                </div>
                ${body}
            </div>
        `;
    }).join('');

    if (wasAtBottom) {
        container.scrollTop = container.scrollHeight;
    }
    if (!projectCommentUrlApplied) {
        projectCommentUrlApplied = true;
        const linkedCommentId = Number(new URLSearchParams(window.location.search).get('comment'));
        const linkedComment = linkedCommentId ? container.querySelector(`.project-chat-message[data-id="${linkedCommentId}"]`) : null;
        if (linkedComment) {
            const sidebar = document.querySelector('.project-sidebar-left');
            if (sidebar && getComputedStyle(sidebar).display === 'none') toggleProjectSidebar('chat');
            requestAnimationFrame(() => {
                linkedComment.scrollIntoView({ block: 'center', behavior: 'smooth' });
                linkedComment.classList.add('is-linked');
                setTimeout(() => linkedComment.classList.remove('is-linked'), 3000);
            });
        }
    }
}

async function sendProjectComment(projectId) {
    const input = document.getElementById('project-chat-input');
    if (!input) return;
    const content = input.value.trim();
    if (!content) return;

    const btn = document.querySelector('.project-chat-send');
    if (btn) btn.disabled = true;

    try {
        await api(`${API_BASE}/projects/${projectId}/comments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content })
        });
        input.value = '';
        await loadProjectComments(projectId);
        const container = document.getElementById('project-chat-messages');
        if (container) container.scrollTop = container.scrollHeight;
    } catch (e) {
        showToast('Ошибка отправки: ' + e.message, 'danger');
    } finally {
        if (btn) btn.disabled = false;
    }
}

function startEditProjectComment(commentId) {
    editingCommentId = commentId;
    editingCommentContent = '';
    const container = document.getElementById('project-chat-messages');
    const textEl = container?.querySelector(`.project-chat-message[data-id="${commentId}"] .project-chat-text`);
    if (textEl) editingCommentContent = textEl.textContent || '';
    renderProjectComments(window._lastLoadedComments || []);
    const ta = document.getElementById(`project-chat-edit-${commentId}`);
    if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
    }
}

function cancelEditProjectComment() {
    editingCommentId = null;
    editingCommentContent = '';
    renderProjectComments(window._lastLoadedComments || []);
}

async function saveEditProjectComment(commentId) {
    const ta = document.getElementById(`project-chat-edit-${commentId}`);
    if (!ta) return;
    const content = ta.value.trim();
    if (!content) return;
    try {
        await api(`${API_BASE}/projects/${projectChatCurrentProjectId}/comments/${commentId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content })
        });
        editingCommentId = null;
        editingCommentContent = '';
        await loadProjectComments(projectChatCurrentProjectId);
    } catch (e) {
        showToast('Ошибка изменения: ' + e.message, 'danger');
    }
}

async function deleteProjectComment(commentId) {
    if (!confirm('Удалить сообщение?')) return;
    try {
        await api(`${API_BASE}/projects/${projectChatCurrentProjectId}/comments/${commentId}`, {
            method: 'DELETE'
        });
        await loadProjectComments(projectChatCurrentProjectId);
    } catch (e) {
        showToast('Ошибка удаления: ' + e.message, 'danger');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    loadActiveReminders();
    setInterval(loadActiveReminders, 60000);

    const previewModal = document.getElementById('previewModal');
    if (previewModal) {
        previewModal.addEventListener('hidden.bs.modal', () => {
            previewModal.querySelector('.modal-dialog')?.classList.remove('modal-fullscreen');
        });
    }

    document.querySelectorAll('.datetime-picker-wrap').forEach(wrap => {
        const hidden = wrap.querySelector('.datetime-picker-hidden');
        if (!hidden || !hidden.id) return;
        initDateTimePicker(hidden.id, { defaultTime: wrap.dataset.defaultTime, defaultDate: wrap.dataset.defaultDate === 'true' });
    });
});

// ═══════════════════════════════════════════════════
// ДНЕВНЫЕ НОВОСТИ НА ГЛАВНОЙ
// ═══════════════════════════════════════════════════

let dailyNewsDate = null;

function positionDailyNews() {
    const panel = document.getElementById('daily-news-panel');
    const navbar = document.querySelector('.custom-navbar');
    if (!panel || panel.hidden) return;
    panel.style.top = `${(navbar ? navbar.getBoundingClientRect().bottom : 0) + 14}px`;
}

async function closeDailyNews() {
    const panel = document.getElementById('daily-news-panel');
    if (!panel) return;
    panel.hidden = true;
    try {
        await api(`${API_BASE}/affairs/daily/dismiss`, { method: 'POST' });
    } catch (error) {
        console.error('Daily news dismiss error:', error);
    }
}

function formatDailyNewsDate(item) {
    const date = new Date(item.date);
    if (Number.isNaN(date.getTime())) return '';
    const time = date.toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'});
    if (item.type === 'task') {
        const dateText = formatDateDayMonthYear(date);
        return item.is_overdue ? `Просрочено · ${dateText} ${time}` : `Сегодня · ${time}`;
    }
    return `Сегодня · ${time}`;
}

function renderDailyNews(data) {
    const panel = document.getElementById('daily-news-panel');
    const container = document.getElementById('daily-news-content');
    if (!panel || !container) return;
    if (!data.projects?.length) {
        panel.hidden = true;
        container.innerHTML = '';
        return;
    }

    const icons = {task: 'bi-check2-square', event: 'bi-calendar-event', note: 'bi-sticky', comment: 'bi-chat-dots'};
    const labels = {task: 'Задача', event: 'Событие', note: 'Заметка', comment: 'Обсуждение'};
    container.innerHTML = data.projects.map(project => `
        <section class="daily-news-project">
            <a class="daily-news-project-title" href="/projects/${project.id}">${escapeHtml(project.name)}</a>
            <div class="daily-news-items">
                ${project.items.map(item => `
                    <a class="daily-news-item ${item.is_overdue ? 'is-overdue' : ''}" href="${escapeHtml(item.url)}">
                        <i class="bi ${icons[item.type] || 'bi-circle'} daily-news-item-icon"></i>
                        <span class="daily-news-item-body">
                            <span class="daily-news-item-kind">${labels[item.type] || ''}</span>
                            <span class="daily-news-item-title">${escapeHtml(item.title)}</span>
                            ${item.description ? `<span class="daily-news-item-description">${escapeHtml(item.description)}</span>` : ''}
                            <time>${formatDailyNewsDate(item)}</time>
                        </span>
                    </a>
                `).join('')}
            </div>
        </section>
    `).join('');
    panel.hidden = false;
    positionDailyNews();
}

async function loadDailyNews() {
    const panel = document.getElementById('daily-news-panel');
    if (!panel) return;
    try {
        const data = await api(`${API_BASE}/affairs/daily`);
        if (dailyNewsDate && dailyNewsDate !== data.date) {
            dismissedReminderIds.clear();
        }
        dailyNewsDate = data.date;
        dailyEventReminders = (data.projects || [])
            .flatMap(project => project.items || [])
            .filter(item => item.type === 'event' && item.id != null && !item.dismissed_at)
            .map(item => ({
                id: item.id,
                title: item.title,
                description: item.description,
                start_date: item.date,
                all_day: item.all_day,
                reminder_minutes: item.reminder_minutes,
            }));
        renderDailyNews(data);
        renderActiveReminders();
    } catch (error) {
        console.error('Daily news load error:', error);
    }
}

window.addEventListener('resize', positionDailyNews);
