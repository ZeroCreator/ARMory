let timeTasks = [];
let displayedTimeTasks = [];
let periodTimeMetrics = new Map();
let periodReportActive = false;
let periodReportError = null;
let periodReportRequestId = 0;
let timeProjects = {};
let timeFilterOptions = {};
let timeStatuses = {};
const selectedTimeTaskIds = new Set();
const knownTimeTaskIds = new Set();
const pendingTimeControls = new Set();
let timeSort = { key: 'created_at', direction: 'desc' };
let editingTimeTaskId = null;
let contextTimeTaskId = null;
let timeTaskSelectionInitialized = false;
let taskTimeAuthRedirecting = false;
let taskTimeLoadPromise = null;
let taskTimeReloadQueued = false;
let taskTimeMetadataReloadQueued = false;
let taskTimeDataLoaded = false;
let taskTimeMetadataLoaded = false;
let taskTimeEventsConnected = false;
let currentTimePage = 1;
const TIME_TASKS_PER_PAGE = 30;
const taskTimeGetRetryDelays = [250, 1000];
const taskTimeRequestTimeout = 15000;
const taskTimeAuthRedirectStorageKey = 'armory.task-time.auth-redirected';

class TaskTimeAuthenticationError extends Error {
    constructor() {
        super('Authentication required');
        this.name = 'TaskTimeAuthenticationError';
    }
}

function taskTimeResponseContentType(response) {
    return (response.headers?.get?.('content-type') || '').toLocaleLowerCase();
}

function taskTimeResponsePath(response) {
    if (!response.url) return '';
    try {
        return new URL(response.url, window.location.origin).pathname;
    } catch (error) {
        return '';
    }
}

function isOAuth2ProxyResponse(response) {
    return taskTimeResponsePath(response).startsWith('/oauth2/');
}

function isKnownTaskTimeLoginPage(text) {
    return /<form\b[^>]+action=["'][^"']*\/(?:oauth2\/start|auth\/login)\b/i.test(text)
        || /<title>\s*(?:sign\s*in|вход\b)[^<]*<\/title>/i.test(text);
}

async function isTaskTimeAuthenticationResponse(response) {
    const responsePath = taskTimeResponsePath(response);
    if (response.headers?.get?.('x-armory-auth-source')
        || isOAuth2ProxyResponse(response)
        || responsePath === '/auth/login'
        || responsePath === '/auth/set-password'
        || (response.status === 401 && response.headers?.get?.('www-authenticate'))) {
        return true;
    }

    if (!taskTimeResponseContentType(response).includes('text/html')
        || typeof response.clone !== 'function') {
        return false;
    }

    try {
        return isKnownTaskTimeLoginPage(await response.clone().text());
    } catch (error) {
        return false;
    }
}

function navigateToTaskTimeLogin(url) {
    window.location.assign(url);
}

function taskTimeAuthLoginUrl(response) {
    const target = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const responsePath = taskTimeResponsePath(response);
    const applicationAuth = response?.headers?.get?.('x-armory-auth-source') === 'application'
        || responsePath === '/auth/login'
        || responsePath === '/auth/set-password';
    const loginPath = applicationAuth ? '/auth/login' : '/oauth2/start';
    const targetParameter = applicationAuth ? 'next' : 'rd';
    return `${loginPath}?${targetParameter}=${encodeURIComponent(target)}`;
}

function hasTaskTimeAuthRedirected() {
    try {
        return window.sessionStorage?.getItem(taskTimeAuthRedirectStorageKey) === '1';
    } catch (error) {
        return false;
    }
}

function clearTaskTimeAuthRedirectMarker() {
    try {
        window.sessionStorage?.removeItem(taskTimeAuthRedirectStorageKey);
    } catch (error) {
        // Хранилище браузера может быть недоступно в приватном режиме.
    }
}

function redirectToTaskTimeLogin(response) {
    if (taskTimeAuthRedirecting || hasTaskTimeAuthRedirected()) return;
    taskTimeAuthRedirecting = true;
    try {
        window.sessionStorage?.setItem(taskTimeAuthRedirectStorageKey, '1');
    } catch (error) {
        // Хранилище браузера может быть недоступно в приватном режиме.
    }

    navigateToTaskTimeLogin(taskTimeAuthLoginUrl(response));
}

async function getTaskTimeResponseError(response) {
    const contentType = taskTimeResponseContentType(response);
    if (contentType.includes('json') && typeof response.json === 'function') {
        try {
            const body = await response.json();
            if (typeof body === 'string') return body;
            if (body?.detail) return body.detail;
            if (body?.error) return body.error;
        } catch (error) {
            // Ответ с ошибкой может быть невалидным JSON.
        }
    }

    if (typeof response.text === 'function') {
        const text = (await response.text()).trim();
        if (text && !/<(?:!doctype|html|head|body)\b/i.test(text)) return text;
    }
    return `HTTP ${response.status}`;
}

async function ensureTaskTimeResponse(response) {
    if (await isTaskTimeAuthenticationResponse(response)) {
        redirectToTaskTimeLogin(response);
        throw new TaskTimeAuthenticationError();
    }
    if (response.ok) return response;
    throw new Error(await getTaskTimeResponseError(response));
}

async function fetchTaskTimeResponse(url, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const maxAttempts = method === 'GET' ? taskTimeGetRetryDelays.length + 1 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), taskTimeRequestTimeout);
        try {
            const response = await fetch(url, {
                credentials: 'same-origin',
                cache: 'no-store',
                ...options,
                signal: options.signal || controller.signal,
            });
            const authenticationResponse = await isTaskTimeAuthenticationResponse(response);
            const retryableResponse = authenticationResponse
                || [408, 425, 429, 500, 502, 503, 504].includes(response.status);
            if (retryableResponse && attempt < maxAttempts - 1) {
                await new Promise(resolve => window.setTimeout(resolve, taskTimeGetRetryDelays[attempt]));
                continue;
            }
            return ensureTaskTimeResponse(response);
        } catch (error) {
            const retryableError = error instanceof TypeError || error?.name === 'AbortError';
            if (!retryableError || attempt >= maxAttempts - 1) throw error;
            await new Promise(resolve => window.setTimeout(resolve, taskTimeGetRetryDelays[attempt]));
        } finally {
            window.clearTimeout(timeoutId);
        }
    }
    throw new Error('Task time request failed');
}

async function fetchTaskTimeJson(url, options = {}) {
    const response = await fetchTaskTimeResponse(url, options);
    return response.json();
}

window.addEventListener('armory:kanban', event => {
    const data = event.detail;
    if (!IS_GLOBAL && data.project_id != null && data.project_id !== PROJECT_ID) return;
    if (['task_changed', 'board_changed'].includes(data.type)) loadTaskTimeData(true, true);
    if (data.type === 'task_time_changed') loadTaskTimeData(true, false);
});
window.addEventListener('armory:events-connected', () => {
    if (taskTimeEventsConnected && taskTimeDataLoaded) loadTaskTimeData(true, true);
    taskTimeEventsConnected = true;
});

document.addEventListener('DOMContentLoaded', async () => {
    document.getElementById('task-time-edit-form').addEventListener('submit', saveTaskTimeValues);
    document.getElementById('task-time-table-body').addEventListener('contextmenu', showTaskTimeContextMenu);
    document.getElementById('task-time-context-menu').addEventListener('click', handleTaskTimeContextAction);
    document.addEventListener('click', hideTaskTimeContextMenu);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') hideTaskTimeContextMenu();
    });
    document.addEventListener('scroll', hideTaskTimeContextMenu, true);
    window.addEventListener('resize', hideTaskTimeContextMenu);
    startUnreadStream();
    await loadTaskTimeData();
    window.setInterval(loadTaskTimeData, 60000);
});

async function loadTaskTimeData(force = false, refreshMetadata = force) {
    if (taskTimeAuthRedirecting) return;
    if (taskTimeLoadPromise) {
        if (force) taskTimeReloadQueued = true;
        if (refreshMetadata) taskTimeMetadataReloadQueued = true;
        return taskTimeLoadPromise;
    }

    taskTimeLoadPromise = loadTaskTimeDataNow(refreshMetadata || !taskTimeMetadataLoaded);
    try {
        return await taskTimeLoadPromise;
    } finally {
        taskTimeLoadPromise = null;
        if (taskTimeReloadQueued && !taskTimeAuthRedirecting) {
            const shouldRefreshMetadata = taskTimeMetadataReloadQueued;
            taskTimeReloadQueued = false;
            taskTimeMetadataReloadQueued = false;
            window.setTimeout(() => loadTaskTimeData(true, shouldRefreshMetadata), 0);
        } else {
            taskTimeReloadQueued = false;
            taskTimeMetadataReloadQueued = false;
        }
    }
}

async function loadTaskTimeDataNow(refreshMetadata) {
    const tableBody = document.getElementById('task-time-table-body');
    const taskUrl = IS_GLOBAL ? '/api/tasks' : `/api/projects/${PROJECT_ID}/tasks`;
    const filterUrl = IS_GLOBAL ? '/api/kanban/filters' : `/api/projects/${PROJECT_ID}/kanban/filters`;
    let tasksResponse;
    try {
        tasksResponse = await fetchTaskTimeJson(taskUrl);
    } catch (error) {
        if (error instanceof TaskTimeAuthenticationError) return;
        console.error('Не удалось обновить список задач учета времени:', error);
        if (!taskTimeDataLoaded) {
            displayedTimeTasks = [];
            const exportButton = document.getElementById('task-time-export-xlsx');
            if (exportButton) exportButton.disabled = true;
            const message = error instanceof Error ? error.message : String(error);
            tableBody.innerHTML = `<tr><td colspan="${IS_GLOBAL ? 11 : 10}" class="text-center text-danger py-4">${escapeTimeHtml(message)}</td></tr>`;
        }
        return;
    }

    timeTasks = Array.isArray(tasksResponse) ? tasksResponse : [];
    const availableTaskIds = new Set(timeTasks.map(task => Number(task.id)));
    selectedTimeTaskIds.forEach(taskId => {
        if (!availableTaskIds.has(taskId)) selectedTimeTaskIds.delete(taskId);
    });
    taskTimeDataLoaded = true;
    clearTaskTimeAuthRedirectMarker();
    allTasks = timeTasks;
    projectsMap = timeProjects;
    filterOptions = timeFilterOptions;
    assigneesMap = Object.fromEntries((timeFilterOptions.assignees || []).map(assignee => [assignee.email, assignee.name]));
    const reportRequest = refreshTaskTimeReportData();
    applyTimeFilters(false);
    await reportRequest;
    populateTimeFilters();
    applyTimeFilters(false);

    if (!refreshMetadata) return;

    const projectIds = [...new Set(timeTasks.map(task => task.project_id))];
    const metadataResults = await Promise.allSettled([
        fetchTaskTimeJson(filterUrl),
        ...projectIds.map(projectId => fetchTaskTimeJson(`/api/projects/${projectId}/task-statuses`)),
    ]);
    const [filterResult, ...statusResults] = metadataResults;
    if (filterResult?.status === 'fulfilled' && filterResult.value && typeof filterResult.value === 'object') {
        timeFilterOptions = filterResult.value;
        const projects = Array.isArray(timeFilterOptions.projects) ? timeFilterOptions.projects : [];
        timeProjects = Object.fromEntries(projects.map(project => [project.id, project.name]));
        allTasks = timeTasks;
        projectsMap = timeProjects;
        filterOptions = timeFilterOptions;
        assigneesMap = Object.fromEntries((timeFilterOptions.assignees || []).map(assignee => [assignee.email, assignee.name]));
    }
    const nextStatuses = { ...timeStatuses };
    statusResults.forEach((result, index) => {
        if (result.status === 'fulfilled' && Array.isArray(result.value)) {
            nextStatuses[projectIds[index]] = result.value;
        }
    });
    timeStatuses = nextStatuses;
    const metadataFailures = metadataResults.filter(result => result.status === 'rejected');
    if (metadataFailures.length) {
        console.error('Не удалось обновить дополнительные данные учета времени:', metadataFailures.map(result => result.reason));
    }
    taskTimeMetadataLoaded = metadataFailures.length === 0;
    populateTimeFilters();
    applyTimeFilters(false);
}

function populateTimeFilters() {
    const statusSelect = document.getElementById('time-filter-status');
    const statuses = [...new Set(timeTasks.filter(task => !task.is_closed).map(task => task.status?.name).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'ru'));
    populateTimeSelect(statusSelect, statuses.map(status => ({ value: status, label: status })), 'Все статусы');

    const projectSelect = document.getElementById('time-filter-project');
    if (projectSelect) {
        const projects = [...new Set(timeTasks.filter(task => !task.is_closed).map(task => task.project_id))]
            .map(id => ({ value: id, label: timeProjects[id] || `Проект #${id}` }))
            .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
        populateTimeSelect(projectSelect, projects, 'Все проекты');
    }

    populateTimeSelect(
        document.getElementById('time-filter-priority'),
        (timeFilterOptions.priorities || []).map(priority => ({
            value: priority,
            label: ({ low: 'Низкий', medium: 'Средний', high: 'Высокий' })[priority] || priority,
        })),
    );
    populateTimeSelect(
        document.getElementById('time-filter-assignee'),
        (timeFilterOptions.assignees || []).map(assignee => ({ value: assignee.email, label: assignee.name })),
    );
    populateTimeSelect(
        document.getElementById('time-filter-list'),
        (timeFilterOptions.list_names || []).map(list => ({ value: list, label: list })),
    );

    populateTagFilterOptions('time-filter-tags', timeFilterOptions.tags);
}

function getTaskTimePeriodFilterValues() {
    return {
        dateFrom: document.getElementById('time-filter-period-from').value,
        dateTo: document.getElementById('time-filter-period-to').value,
    };
}

async function refreshTaskTimeReportData() {
    const { dateFrom, dateTo } = getTaskTimePeriodFilterValues();
    const requestId = ++periodReportRequestId;
    const nextPeriodActive = Boolean(dateFrom || dateTo);
    periodReportError = null;
    if (!nextPeriodActive) {
        periodReportActive = false;
        periodTimeMetrics = new Map();
        return;
    }

    const params = new URLSearchParams();
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    if (PROJECT_ID != null) params.set('project_id', String(PROJECT_ID));

    try {
        const report = await fetchTaskTimeJson(`/api/tasks/time/report?${params.toString()}`);
        if (requestId !== periodReportRequestId) return;
        periodReportActive = true;
        periodTimeMetrics = new Map(report.map(task => [Number(task.id), {
            work_seconds: task.period_work_seconds,
            testing_seconds: task.period_testing_seconds,
            actual_seconds: task.period_actual_seconds,
            has_time: task.period_has_time,
        }]));
    } catch (error) {
        if (error instanceof TaskTimeAuthenticationError) {
            return;
        }
        if (requestId !== periodReportRequestId) return;
        periodReportError = error instanceof Error ? error.message : String(error);
    }
}

async function loadTaskTimeReport(resetPage = true) {
    const reportRequest = refreshTaskTimeReportData();
    applyTimeFilters(resetPage);
    await reportRequest;
    applyTimeFilters(resetPage);
}

function populateTimeSelect(select, options, defaultLabel = 'Все') {
    if (typeof setFilterOptions === 'function') {
        setFilterOptions(select, options, defaultLabel);
        return;
    }
    const previousValue = select.value;
    select.innerHTML = `<option value="">${escapeTimeHtml(defaultLabel)}</option>` + options.map(option =>
        `<option value="${escapeTimeHtml(String(option.value))}">${escapeTimeHtml(String(option.label))}</option>`
    ).join('');
    select.value = previousValue;
}

function applyTimeFilters(resetPage = true) {
    updateFilterClearButtons();
    if (resetPage) currentTimePage = 1;
    if (periodReportError) {
        displayedTimeTasks = [];
        document.getElementById('task-time-table-body').innerHTML = `<tr><td colspan="${IS_GLOBAL ? 11 : 10}" class="text-center text-danger py-4">${escapeTimeHtml(periodReportError)}</td></tr>`;
        document.getElementById('task-time-table-foot').innerHTML = '';
        document.getElementById('task-time-export-xlsx').disabled = true;
        renderTaskTimePagination(0);
        updateTimeTaskSelectionControl([]);
        return;
    }
    const search = document.getElementById('time-filter-search').value.trim().toLocaleLowerCase('ru');
    const statuses = getFilterValues('time-filter-status');
    const projects = getFilterValues('time-filter-project');
    const priorities = getFilterValues('time-filter-priority');
    const assignees = getFilterValues('time-filter-assignee');
    const listNames = getFilterValues('time-filter-list');
    const tags = getFilterValues('time-filter-tags');
    const dueBefore = document.getElementById('time-filter-due-before').value;
    const workStartedAfter = document.getElementById('time-filter-work-started-after').value;
    const workStartedBefore = document.getElementById('time-filter-work-started-before').value;
    const selectedOnly = document.getElementById('time-filter-selected-only')?.checked || false;
    const filtered = timeTasks.filter(task => {
        if (task.is_closed) return false;
        if (!hasTimeValues(task)) return false;
        if (statuses.length && !statuses.includes(task.status?.name)) return false;
        if (projects.length && !projects.includes(String(task.project_id))) return false;
        if (priorities.length && !priorities.includes(task.priority)) return false;
        if (assignees.length && !(task.assignee_emails || [task.assignee_email]).some(email => assignees.includes(email))) return false;
        if (listNames.length && !listNames.includes(task.list_name)) return false;
        const taskWorkStarted = String(task.work_started_at || '').slice(0, 10);
        if (workStartedAfter && (!taskWorkStarted || taskWorkStarted < workStartedAfter)) return false;
        if (workStartedBefore && (!taskWorkStarted || taskWorkStarted > workStartedBefore)) return false;
        const taskDue = String(task.due_date || '').slice(0, 10);
        if (dueBefore && (!taskDue || taskDue > dueBefore)) return false;
        if (selectedOnly && !selectedTimeTaskIds.has(Number(task.id))) return false;
        if (search) {
            const haystack = `${task.title || ''} ${task.description || ''} ${timeProjects[task.project_id] || ''} ${task.tags || ''} ${task.list_name || ''}`.toLocaleLowerCase('ru');
            if (!haystack.includes(search)) return false;
        }
        if (!taskMatchesTagFilter(task.tags, tags)) return false;
        return true;
    });
    filtered.sort((a, b) => {
        const left = getTimeSortValue(a, timeSort.key);
        const right = getTimeSortValue(b, timeSort.key);
        const comparison = typeof left === 'number' && typeof right === 'number'
            ? left - right
            : String(left).localeCompare(String(right), 'ru');
        return timeSort.direction === 'asc' ? comparison : -comparison;
    });
    displayedTimeTasks = filtered;
    renderTaskTimeTable(filtered);
}

function resetTimeFilters() {
    [
        'time-filter-search',
        'time-filter-project',
        'time-filter-status',
        'time-filter-priority',
        'time-filter-assignee',
        'time-filter-list',
        'time-filter-tags',
        'time-filter-due-before',
        'time-filter-period-from',
        'time-filter-period-to',
        'time-filter-work-started-after',
        'time-filter-work-started-before',
    ].forEach(id => {
        clearFilterValues(id);
    });
    const selectedOnly = document.getElementById('time-filter-selected-only');
    if (selectedOnly) selectedOnly.checked = false;
    updateFilterClearButtons();
    loadTaskTimeReport();
}

function syncTimeTaskSelection(tasks) {
    const sourceTasks = timeTasks.length ? timeTasks : tasks;
    const availableTaskIds = new Set(sourceTasks.map(task => Number(task.id)));
    if (!timeTaskSelectionInitialized) {
        availableTaskIds.forEach(taskId => selectedTimeTaskIds.add(taskId));
        timeTaskSelectionInitialized = true;
    } else {
        availableTaskIds.forEach(taskId => {
            if (!knownTimeTaskIds.has(taskId)) selectedTimeTaskIds.add(taskId);
        });
    }
    selectedTimeTaskIds.forEach(taskId => {
        if (!availableTaskIds.has(taskId)) selectedTimeTaskIds.delete(taskId);
    });
    knownTimeTaskIds.forEach(taskId => {
        if (!availableTaskIds.has(taskId)) knownTimeTaskIds.delete(taskId);
    });
    availableTaskIds.forEach(taskId => knownTimeTaskIds.add(taskId));
}

function updateTimeTaskSelectionControl(tasks = getCurrentTimeTaskPage()) {
    const selectAll = document.getElementById('time-task-select-all');
    if (!selectAll) return;
    const taskIds = tasks.map(task => Number(task.id));
    const selectedCount = taskIds.filter(taskId => selectedTimeTaskIds.has(taskId)).length;
    selectAll.checked = taskIds.length > 0 && selectedCount === taskIds.length;
    selectAll.indeterminate = selectedCount > 0 && selectedCount < taskIds.length;
}

function toggleAllTimeTaskSelection(selected) {
    const sourceTasks = getCurrentTimeTaskPage();
    syncTimeTaskSelection(sourceTasks);
    sourceTasks.forEach(task => {
        const taskId = Number(task.id);
        if (selected) selectedTimeTaskIds.add(taskId);
        else selectedTimeTaskIds.delete(taskId);
    });
    applyTimeFilters();
}

async function exportTaskTimeXlsx() {
    if (!displayedTimeTasks.length) return;
    try {
        const response = await fetchTaskTimeResponse('/api/tasks/time/export/xlsx', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                task_ids: displayedTimeTasks.map(task => task.id),
                project_id: PROJECT_ID,
                date_from: getTaskTimePeriodFilterValues().dateFrom || null,
                date_to: getTaskTimePeriodFilterValues().dateTo || null,
            }),
        });
        const blob = await response.blob();
        const disposition = response.headers.get('content-disposition');
        const filename = disposition?.match(/filename="?([^";]+)"?/i)?.[1] || 'task_time.xlsx';
        const downloadUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(downloadUrl);
    } catch (error) {
        if (error instanceof TaskTimeAuthenticationError) return;
        console.error('Не удалось выгрузить таблицу учёта времени:', error);
        if (typeof showToast === 'function') showToast(`Ошибка выгрузки: ${error.message}`, 'danger');
    }
}

function hasTimeValues(task) {
    if (periodReportActive) return periodTimeMetrics.has(Number(task.id));
    const statusName = String(task.status?.name || '').trim().toLocaleLowerCase('ru');
    return task.estimated_minutes != null
        || (task.work_seconds || 0) > 0
        || (task.testing_seconds || 0) > 0
        || (task.actual_seconds || 0) > 0
        || task.time_tracking_status != null
        || ['в работе', 'тестирование'].includes(statusName);
}

function getTaskTimeRowClass(task) {
    if (task.time_tracking_status === 'completed') return 'task-time-row-completed';
    if (task.time_tracking_status === 'paused') return 'task-time-row-paused';
    const statusName = String(task.status?.name || '').trim().toLocaleLowerCase('ru');
    if (task.time_tracking_status === 'running' || statusName === 'в работе') {
        return 'task-time-row-in-work';
    }
    return '';
}

function getDeviationClass(deviation) {
    if (deviation > 0) return 'task-time-deviation-over';
    if (deviation < 0) return 'task-time-deviation-under';
    return 'text-muted';
}

function formatTaskTimeDeviation(deviation) {
    return deviation == null || deviation === 0 ? '—' : formatSignedEffortTime(deviation);
}

function getTaskTimeDeviation(task) {
    const statusName = String(task.status?.name || '').trim().toLocaleLowerCase('ru');
    if (task.estimated_minutes != null && statusName === 'к выполнению') return null;
    const estimate = (task.estimated_minutes || 0) * 60;
    return getTaskTimeDisplayValue(task, 'actual') - estimate;
}

function getTaskTimeDisplayValue(task, field) {
    if (!periodReportActive) return task[`${field}_seconds`] || 0;
    return periodTimeMetrics.get(Number(task.id))?.[`${field}_seconds`] || 0;
}

function getTimeSortValue(task, key) {
    if (key === 'created_at') {
        const createdAt = Date.parse(task.created_at || '');
        return Number.isNaN(createdAt) ? Number(task.id) || 0 : createdAt;
    }
    if (key === 'project') return timeProjects[task.project_id] || '';
    if (key === 'title') return task.title || task.description || '';
    if (key === 'status') return task.status?.name || '';
    if (key === 'time_tracking_status') return getTimeTrackingLabel(task.time_tracking_status);
    if (['work_seconds', 'testing_seconds', 'actual_seconds'].includes(key)) {
        return getTaskTimeDisplayValue(task, key.replace('_seconds', ''));
    }
    return task[key] ?? -1;
}

function sortTaskTime(key) {
    if (timeSort.key === key) {
        timeSort.direction = timeSort.direction === 'asc' ? 'desc' : 'asc';
    } else {
        timeSort = { key, direction: 'asc' };
    }
    applyTimeFilters();
}

function toggleTimeTaskSelection(taskId, selected) {
    const normalizedTaskId = Number(taskId);
    if (selected) selectedTimeTaskIds.add(normalizedTaskId);
    else selectedTimeTaskIds.delete(normalizedTaskId);
    if (document.getElementById('time-filter-selected-only')?.checked) applyTimeFilters();
    else updateTimeTaskSelectionControl();
}

function getTimeTrackingLabel(status) {
    return ({ running: 'В работе', completed: 'Завершено', paused: 'Остановлено' })[status] || '—';
}

function renderTimeTrackingStatusControl(task) {
    const currentStatus = task.time_tracking_status || '';
    const disabled = pendingTimeControls.has(task.id);
    const options = ['running', 'paused', 'completed'].map(status =>
        `<option value="${status}" ${status === currentStatus ? 'selected' : ''}>${escapeTimeHtml(getTimeTrackingLabel(status))}</option>`
    ).join('');
    return `<select class="form-select form-select-sm task-time-tracking-status" aria-label="Статус времени" ${disabled ? 'disabled' : ''}
        onchange="changeTimeTrackingStatus(${task.id}, this.value)">${currentStatus ? '' : '<option value="" selected>—</option>'}${options}</select>`;
}

function renderTimeStatusControl(task) {
    const statuses = timeStatuses[task.project_id] || (task.status ? [{ ...task.status, id: task.status_id }] : []);
    const disabled = task.time_tracking_status === 'running' || pendingTimeControls.has(task.id);
    const statusColor = statuses.find(status => Number(status.id) === Number(task.status_id))?.color;
    const statusColorStyle = /^#[0-9a-f]{6}$/i.test(statusColor || '')
        ? `style="--task-time-kanban-status-color: ${statusColor}"`
        : '';
    return `<select class="form-select form-select-sm task-time-status" ${statusColorStyle} aria-label="Статус" ${disabled ? 'disabled' : ''}
        onchange="changeTimeTaskStatus(${task.id}, this.value)">${statuses.map(status =>
        `<option value="${status.id}" ${status.id === task.status_id ? 'selected' : ''}>${escapeTimeHtml(status.name)}</option>`
    ).join('')}</select>`;
}

async function changeTimeTrackingStatus(taskId, status) {
    if (!status) return;
    await sendTimeTaskControl(taskId, 'tracking-status', 'PATCH', { time_tracking_status: status });
}

function renderTimeTimerControl(task, phase) {
    const running = task.time_tracking_status === 'running';
    const manual = running && task.manual_time_phase === phase;
    const unavailable = running && !manual;
    const label = unavailable ? 'ручной таймер не доступен' : manual ? 'остановить таймер' : 'запустить таймер';
    const mode = unavailable ? 'secondary' : manual ? 'danger' : 'success';
    return `<span title="${label}" class="task-time-timer-wrapper"><button type="button"
        class="btn btn-sm task-time-timer task-time-timer-${mode}" aria-label="${label}"
        ${unavailable || pendingTimeControls.has(task.id) ? 'disabled' : ''}
        onclick="controlTimeTaskTimer(${task.id}, '${phase}')"><i class="bi bi-clock" aria-hidden="true"></i></button></span>`;
}

function getTaskTimeEffortCellClass(task, phase) {
    const activePhase = task.active_time_phase || task.manual_time_phase;
    if (task.time_tracking_status !== 'running' || activePhase !== phase) return '';
    return `task-time-effort-cell-active task-time-effort-cell-${phase}`;
}

async function changeTimeTaskStatus(taskId, statusId) {
    const task = timeTasks.find(item => item.id === taskId);
    if (!task || task.time_tracking_status === 'running') return;
    await sendTimeTaskControl(taskId, 'status', 'PATCH', { status_id: Number(statusId) });
}

async function controlTimeTaskTimer(taskId, phase) {
    const task = timeTasks.find(item => item.id === taskId);
    if (!task) return;
    const running = task.time_tracking_status === 'running';
    if (running && task.manual_time_phase !== phase) return;
    await sendTimeTaskControl(taskId, running ? 'manual/pause' : 'manual/start', 'POST', running ? undefined : { phase });
}

async function sendTimeTaskControl(taskId, action, method, payload) {
    if (pendingTimeControls.has(taskId)) return;
    pendingTimeControls.add(taskId);
    renderTaskTimeTable(displayedTimeTasks);
    try {
        await fetchTaskTimeResponse(`/api/tasks/${taskId}/time/${action}`, {
            method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
            body: payload === undefined ? undefined : JSON.stringify(payload),
        });
    } catch (error) {
        if (!(error instanceof TaskTimeAuthenticationError) && typeof showToast === 'function') {
            showToast(error.message, 'danger');
        }
    } finally {
        pendingTimeControls.delete(taskId);
        await loadTaskTimeData(true, false);
    }
}

function getCurrentTimeTaskPage() {
    const totalPages = Math.max(1, Math.ceil(displayedTimeTasks.length / TIME_TASKS_PER_PAGE));
    currentTimePage = Math.min(Math.max(currentTimePage, 1), totalPages);
    const start = (currentTimePage - 1) * TIME_TASKS_PER_PAGE;
    return displayedTimeTasks.slice(start, start + TIME_TASKS_PER_PAGE);
}

function renderTaskTimePagination(totalPages) {
    const pagination = document.getElementById('task-time-pagination');
    if (!pagination) return;
    if (typeof renderPagination !== 'function') {
        pagination.innerHTML = '';
        return;
    }
    renderPagination(
        'task-time-pagination',
        currentTimePage,
        totalPages,
        page => {
            currentTimePage = page;
            renderTaskTimeTable(displayedTimeTasks);
        },
        document.getElementById('task-time-table'),
    );
}

function renderTaskTimeTable(tasks) {
    hideTaskTimeContextMenu();
    const body = document.getElementById('task-time-table-body');
    const foot = document.getElementById('task-time-table-foot');
    syncTimeTaskSelection(tasks);
    document.getElementById('task-time-export-xlsx').disabled = !tasks.length;
    const projectColumnCount = IS_GLOBAL ? 1 : 0;
    const columnCount = 10 + projectColumnCount;
    if (!tasks.length) {
        body.innerHTML = `<tr><td colspan="${columnCount}" class="text-center text-muted py-4">Нет задач</td></tr>`;
        foot.innerHTML = '';
        currentTimePage = 1;
        renderTaskTimePagination(0);
        updateTimeTaskSelectionControl([]);
        return;
    }

    const totalPages = Math.ceil(tasks.length / TIME_TASKS_PER_PAGE);
    currentTimePage = Math.min(Math.max(currentTimePage, 1), totalPages);
    const start = (currentTimePage - 1) * TIME_TASKS_PER_PAGE;
    const pageTasks = tasks.slice(start, start + TIME_TASKS_PER_PAGE);

    let plannedTotal = 0;
    let plannedCount = 0;
    let workTotal = 0;
    let testingTotal = 0;
    let actualTotal = 0;
    let deviationTotal = 0;
    tasks.forEach(task => {
        if (task.estimated_minutes != null) {
            plannedTotal += task.estimated_minutes * 60;
            plannedCount += 1;
        }
        workTotal += getTaskTimeDisplayValue(task, 'work');
        testingTotal += getTaskTimeDisplayValue(task, 'testing');
        actualTotal += getTaskTimeDisplayValue(task, 'actual');
        deviationTotal += getTaskTimeDeviation(task) ?? 0;
    });

    body.innerHTML = pageTasks.map(task => {
        const estimate = task.estimated_minutes == null ? null : task.estimated_minutes * 60;
        const workSeconds = getTaskTimeDisplayValue(task, 'work');
        const testingSeconds = getTaskTimeDisplayValue(task, 'testing');
        const actual = getTaskTimeDisplayValue(task, 'actual');
        const deviation = getTaskTimeDeviation(task);
        const deviationClass = getDeviationClass(deviation);
        const projectCell = IS_GLOBAL ? `<td>${escapeTimeHtml(timeProjects[task.project_id] || `Проект #${task.project_id}`)}</td>` : '';
        return `<tr class="${getTaskTimeRowClass(task)}" data-task-id="${task.id}">
            <td class="task-time-select-cell"><input class="form-check-input task-time-row-selector" type="checkbox"
                data-task-id="${task.id}" ${selectedTimeTaskIds.has(Number(task.id)) ? 'checked' : ''}
                aria-label="Выбрать задачу" onchange="toggleTimeTaskSelection(${task.id}, this.checked)"></td>
            <td>${task.id}</td>
            ${projectCell}
            <td><div class="d-flex align-items-center gap-2">
                <button class="task-time-title flex-grow-1" type="button" data-task-id="${task.id}" onclick="openTaskTimeEditor(${task.id})">${escapeTimeHtml(task.title || task.description || '—')}</button>
                <button class="btn btn-sm btn-outline-primary flex-shrink-0" type="button" title="Редактировать задачу" aria-label="Редактировать задачу" onclick="openTaskViewModal(${task.id})"><i class="bi bi-pencil-square" aria-hidden="true"></i></button>
            </div></td>
            <td>${renderTimeStatusControl(task)}</td>
            <td>${renderTimeTrackingStatusControl(task)}</td>
            <td class="text-nowrap">${estimate == null ? '—' : formatEffortTime(estimate)}</td>
            <td class="text-nowrap ${getTaskTimeEffortCellClass(task, 'work')}"><div class="task-time-effort"><span>${formatTaskTimePeriodEffort(workSeconds)}</span>${renderTimeTimerControl(task, 'work')}</div></td>
            <td class="text-nowrap ${getTaskTimeEffortCellClass(task, 'testing')}"><div class="task-time-effort"><span>${formatTaskTimePeriodEffort(testingSeconds)}</span>${renderTimeTimerControl(task, 'testing')}</div></td>
            <td class="text-nowrap fw-semibold">${formatTaskTimePeriodEffort(actual)}</td>
            <td class="text-nowrap ${deviationClass}">${formatTaskTimeDeviation(deviation)}</td>
        </tr>`;
    }).join('');

    const totalDeviationClass = getDeviationClass(deviationTotal);
    foot.innerHTML = `<tr>
        <td colspan="${5 + projectColumnCount}" class="text-end">Итого</td>
        <td>${plannedCount ? formatEffortTime(plannedTotal) : '—'}</td>
        <td>${formatTaskTimePeriodEffort(workTotal)}</td>
        <td>${formatTaskTimePeriodEffort(testingTotal)}</td>
        <td>${formatTaskTimePeriodEffort(actualTotal)}</td>
        <td class="${totalDeviationClass}">${formatTaskTimeDeviation(deviationTotal)}</td>
    </tr>`;
    renderTaskTimePagination(totalPages);
    updateTimeTaskSelectionControl(pageTasks);
}

function showTaskTimeContextMenu(event) {
    const row = event.target.closest('tr[data-task-id]');
    if (!row) return;
    event.preventDefault();
    event.stopPropagation();
    contextTimeTaskId = Number(row.dataset.taskId);
    const menu = document.getElementById('task-time-context-menu');
    menu.style.display = 'block';
    menu.style.left = `${Math.max(0, Math.min(event.clientX, window.innerWidth - menu.offsetWidth))}px`;
    menu.style.top = `${Math.max(0, Math.min(event.clientY, window.innerHeight - menu.offsetHeight))}px`;
}

function hideTaskTimeContextMenu() {
    const menu = document.getElementById('task-time-context-menu');
    if (menu) menu.style.display = 'none';
    contextTimeTaskId = null;
}

function handleTaskTimeContextAction(event) {
    const action = event.target.closest('[data-action]')?.dataset.action;
    const task = timeTasks.find(item => item.id === contextTimeTaskId);
    if (!action || !task) return;
    hideTaskTimeContextMenu();
    if (action === 'copy-link') copyTaskLink(task.project_id, task.id);
    if (action === 'edit-time') openTaskTimeEditor(task.id);
    if (action === 'edit-task') openTaskViewModal(task.id);
}

function openTaskTimeEditor(taskId) {
    const task = timeTasks.find(item => item.id === taskId);
    if (!task) return;
    editingTimeTaskId = taskId;
    document.getElementById('task-time-edit-title').textContent = task.title || task.description || '—';
    setTaskTimeInputs('plan', task.estimated_minutes == null ? null : task.estimated_minutes * 60);
    setTaskTimeInputs('work', task.work_seconds || 0);
    setTaskTimeInputs('testing', task.testing_seconds || 0);
    setTaskTimeInputs('actual', task.actual_seconds || 0);
    document.getElementById('task-time-edit-form').dataset.initial = JSON.stringify({
        plan: task.estimated_minutes,
        work: Math.floor((task.work_seconds || 0) / 60),
        testing: Math.floor((task.testing_seconds || 0) / 60),
        actual: Math.floor((task.actual_seconds || 0) / 60),
    });
    bootstrap.Modal.getOrCreateInstance(document.getElementById('task-time-edit-modal')).show();
}

function setTaskTimeInputs(field, seconds) {
    const totalMinutes = seconds == null ? null : Math.floor(seconds / 60);
    const values = totalMinutes == null
        ? ['', '', '']
        : [Math.floor(totalMinutes / 1440), Math.floor((totalMinutes % 1440) / 60), totalMinutes % 60];
    ['days', 'hours', 'minutes'].forEach((unit, index) => {
        document.getElementById(`task-time-edit-${field}-${unit}`).value = values[index];
    });
}

function getTaskTimeInputMinutes(field) {
    const days = Number(document.getElementById(`task-time-edit-${field}-days`).value || 0);
    const hours = Number(document.getElementById(`task-time-edit-${field}-hours`).value || 0);
    const minutes = Number(document.getElementById(`task-time-edit-${field}-minutes`).value || 0);
    const allEmpty = ['days', 'hours', 'minutes'].every(unit =>
        document.getElementById(`task-time-edit-${field}-${unit}`).value === ''
    );
    if (field === 'plan' && allEmpty) return null;
    return days * 1440 + hours * 60 + minutes;
}

async function saveTaskTimeValues(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity() || editingTimeTaskId == null) return;
    const task = timeTasks.find(item => item.id === editingTimeTaskId);
    if (!task) return;
    const initial = JSON.parse(form.dataset.initial || '{}');
    const plan = getTaskTimeInputMinutes('plan');
    const work = getTaskTimeInputMinutes('work');
    const testing = getTaskTimeInputMinutes('testing');
    const actual = getTaskTimeInputMinutes('actual');
    const payload = {};
    if ((plan ?? null) !== (initial.plan ?? null)) payload.estimated_minutes = plan;
    if (work !== initial.work) payload.work_seconds = work * 60;
    if (testing !== initial.testing) payload.testing_seconds = testing * 60;
    if (actual !== initial.actual) payload.actual_seconds = actual * 60;
    if (!Object.keys(payload).length) {
        bootstrap.Modal.getInstance(document.getElementById('task-time-edit-modal'))?.hide();
        return;
    }

    const submitButton = form.querySelector('[type="submit"]');
    submitButton.disabled = true;
    try {
        await fetchTaskTimeResponse(`/api/projects/${task.project_id}/tasks/${task.id}`, {
            method: 'PATCH',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        bootstrap.Modal.getInstance(document.getElementById('task-time-edit-modal'))?.hide();
        await loadTaskTimeData(true, false);
    } catch (error) {
        if (error instanceof TaskTimeAuthenticationError) return;
        console.error('Не удалось сохранить время задачи:', error);
    } finally {
        submitButton.disabled = false;
    }
}

function formatEffortTime(seconds) {
    const totalMinutes = Math.floor(Math.max(0, Number(seconds) || 0) / 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    const parts = [];
    if (hours) parts.push(`${hours} ч`);
    if (minutes || !hours) parts.push(`${minutes} мин`);
    return parts.join(' ');
}

function formatTaskTimePeriodEffort(seconds) {
    const value = Number(seconds) || 0;
    return value < 0 ? `−${formatEffortTime(Math.abs(value))}` : formatEffortTime(value);
}

function formatSignedEffortTime(seconds) {
    if (seconds === 0) return '0 мин';
    return `${seconds > 0 ? '+' : '−'}${formatEffortTime(Math.abs(seconds))}`;
}

function escapeTimeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[character]));
}
