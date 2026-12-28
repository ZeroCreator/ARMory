import shutil
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

STATIC_ROOT = Path(__file__).resolve().parents[1] / "app" / "static" / "js"


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=shutil.which("google-chrome") or shutil.which("chromium"),
            headless=True,
        )
        yield browser
        browser.close()


@pytest.fixture(params=["project", "global"])
def board_page(browser, request):
    page = browser.new_page()
    page.set_content('<div id="kanban-board"></div>')
    page.add_script_tag(content="""
        const API_BASE = '/api';
        const PROJECT_ID = 1;
        window.EventSource = class extends EventTarget {
            constructor() { super(); window.eventSource = this; }
            close() {}
        };
        window.emitKanbanEvent = data => {
            const event = new Event('kanban');
            event.data = JSON.stringify(data);
            window.eventSource.dispatchEvent(event);
        };
        window.fullReloads = 0;
        window.apiCalls = 0;
        async function api() {
            window.apiCalls++;
            return structuredClone(window.nextTask);
        }
    """)
    page.add_script_tag(path=str(STATIC_ROOT / "kanban_common.js"))
    script = "kanban.js" if request.param == "project" else "kanban_global.js"
    page.add_script_tag(path=str(STATIC_ROOT / script))
    page.evaluate("""kind => {
        window.boardKind = kind;
        loadKanbanBoard = () => { window.fullReloads++; };
        const board = document.getElementById('kanban-board');
        for (const [id, name] of [[1, 'first'], [2, 'second']]) {
            const column = document.createElement('div');
            column.className = 'kanban-column';
            column.innerHTML = `<span class="kanban-column-count"></span>
                <div class="kanban-column-body" data-status-id="${id}" data-column-name="${name}"></div>`;
            board.append(column);
        }
        window.nextTask = {
            id: 1, project_id: 1, status_id: 1, status: {name: 'first'},
            title: '<task-title>', priority: 'medium', attachments: [],
        };
        kanbanData.tasks = [structuredClone(window.nextTask)];
        board.querySelector('.kanban-column-body').innerHTML = renderTaskCard(window.nextTask);
        updateKanbanColumnCounts();
        window.originalCard = board.querySelector('.kanban-card');
        window.originalTitle = board.querySelector('.kanban-card-title');
        window.originalColumn = board.querySelector('.kanban-column');
        window.originalCard.classList.add('kanban-card-highlighted');
        if (kind === 'project') connectKanbanEvents(1);
        else connectGlobalKanbanEvents();
    }""", request.param)
    yield page
    page.close()


def test_agent_move_and_time_events_preserve_board_and_card(board_page):
    page = board_page
    page.evaluate("""() => {
        window.nextTask.status_id = 2;
        window.nextTask.status = {name: 'second'};
        emitKanbanEvent({type: 'task_changed', project_id: 1, task_id: 1});
    }""")
    page.wait_for_function("window.originalCard.parentElement.dataset.columnName === 'second'")
    assert page.evaluate("""() => {
        const board = document.getElementById('kanban-board');
        return board.querySelector('.kanban-card') === window.originalCard &&
            board.querySelector('.kanban-card-title') === window.originalTitle &&
            board.querySelector('.kanban-column') === window.originalColumn &&
            !window.originalCard.classList.contains('kanban-card-new') &&
            window.originalCard.classList.contains('kanban-card-highlighted') &&
            Array.from(board.querySelectorAll('.kanban-column-count')).map(el => el.textContent).join() === '0,1';
    }""")
    page.evaluate("""() => {
        window.mutations = [];
        window.observer = new MutationObserver(records => window.mutations.push(...records));
        window.observer.observe(document.getElementById('kanban-board'), {subtree: true, childList: true, attributes: true});
        window.nextTask.work_seconds = 60;
        emitKanbanEvent({type: 'task_time_changed', project_id: 1, task_id: 1});
    }""")
    page.wait_for_function("kanbanData.tasks[0].work_seconds === 60")
    assert page.evaluate("window.fullReloads === 0 && window.mutations.length === 0")
    page.evaluate("""() => {
        window.nextTask.work_seconds = 120;
        emitKanbanEvent({type: 'task_time_changed', project_id: 1, task_id: 1});
    }""")
    page.wait_for_function("kanbanData.tasks[0].work_seconds === 120")
    assert page.evaluate("window.fullReloads === 0 && window.mutations.length === 0")


def test_external_edit_keeps_card_and_local_drag_ignores_echo(board_page):
    page = board_page
    page.evaluate("""() => {
        window.nextTask.title = '<updated-title>';
        window.nextTask.is_closed = true;
        emitKanbanEvent({type: 'task_changed', project_id: 1, task_id: 1});
    }""")
    page.wait_for_function("document.querySelector('.kanban-card-title').textContent.includes('<updated-title>')")
    assert page.evaluate("""() => {
        const card = document.querySelector('.kanban-card');
        return card === window.originalCard && card.classList.contains('kanban-card-closed') &&
            !card.classList.contains('kanban-card-new') && window.fullReloads === 0;
    }""")
    api_calls = page.evaluate("window.apiCalls")
    page.evaluate("""() => {
        markKanbanReloadIgnored();
        emitKanbanEvent({type: 'task_changed', project_id: 1, task_id: 1});
    }""")
    assert page.evaluate("window.apiCalls") == api_calls


def test_new_task_still_appears_and_structure_events_reload_board(board_page):
    page = board_page
    page.evaluate("""() => {
        window.nextTask = {...window.nextTask, id: 2};
        emitKanbanEvent({type: 'task_changed', project_id: 1, task_id: 2});
    }""")
    page.wait_for_function('document.querySelector(\'.kanban-card[data-id="2"]\')?.classList.contains("kanban-card-new")')
    assert page.locator('.kanban-card').count() == 2
    page.wait_for_function('!document.querySelector(\'.kanban-card[data-id="2"]\').classList.contains("kanban-card-new")')
    page.evaluate("emitKanbanEvent({type: 'board_changed', project_id: 1})")
    assert page.evaluate("window.fullReloads") == 1


@pytest.mark.parametrize("is_global", [False, True])
def test_time_status_column_updates_via_shared_events_and_keeps_totals_aligned(browser, is_global):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <table><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content=f"const IS_GLOBAL = {str(is_global).lower()}; const PROJECT_ID = IS_GLOBAL ? null : 1;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            window.timeReloads = 0;
            loadTaskTimeData = () => {
                window.timeReloads++;
                renderTaskTimeTable([window.nextTimeTask]);
            };
            taskTimeDataLoaded = true;
            window.nextTimeTask = {
                id: 1, project_id: 1, title: '<task-title>', status: {name: 'Тестирование'},
                estimated_minutes: 30, testing_seconds: 120, actual_seconds: 120,
                time_tracking_status: 'running',
            };
            renderTaskTimeTable([window.nextTimeTask]);
        }''')
        expected_columns = 11 if is_global else 10
        status_index = 5 if is_global else 4
        assert page.locator('#task-time-table-body td').count() == expected_columns
        tracking_status = page.locator('#task-time-table-body td').nth(status_index).locator('.task-time-tracking-status')
        assert tracking_status.input_value() == 'running'
        for status, label in [('paused', 'Остановлено'), ('completed', 'Завершено'), ('running', 'В работе')]:
            page.evaluate('''status => {
                window.nextTimeTask.time_tracking_status = status;
                window.dispatchEvent(new CustomEvent('armory:kanban', {
                    detail: {type: 'task_time_changed', project_id: 1, task_id: 1},
                }));
            }''', status)
            assert page.locator('#task-time-table-body td').nth(status_index).locator('.task-time-tracking-status').input_value() == status
            assert page.locator('#task-time-table-body td').nth(status_index).locator('option:checked').inner_text() == label
            assert page.locator('#task-time-table-body td').nth(status_index - 1).inner_text() == 'Тестирование'
        assert page.locator('#task-time-table-foot td').first.get_attribute('colspan') == str(status_index + 1)
        assert page.locator('#task-time-table-foot td').nth(1).inner_text() == '30 мин'
        page.evaluate("window.dispatchEvent(new Event('armory:events-connected'))")
        assert page.evaluate('window.timeReloads') == 3
        page.evaluate("window.dispatchEvent(new Event('armory:events-connected'))")
        assert page.evaluate('window.timeReloads') == 4
        page.evaluate("window.dispatchEvent(new CustomEvent('armory:kanban', {detail: {type: 'task_time_changed', project_id: 2}}))")
        assert page.evaluate('window.timeReloads') == (5 if is_global else 4)
        page.evaluate('renderTaskTimeTable([])')
        assert page.locator('#task-time-table-body td').get_attribute('colspan') == str(expected_columns)
    finally:
        page.close()


def test_zero_time_deviation_is_displayed_as_dash(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <table><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = false; const PROJECT_ID = 1;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => renderTaskTimeTable([{
            id: 1, project_id: 1, title: '<task-title>', status_id: 2,
            status: {name: 'Тестирование'}, estimated_minutes: 30,
            actual_seconds: 30 * 60, work_seconds: 30 * 60,
            testing_seconds: 0, time_tracking_status: 'completed',
        }])''')
        assert page.locator('#task-time-table-body td').last.inner_text() == '—'
        assert page.locator('#task-time-table-foot td').last.inner_text() == '—'
    finally:
        page.close()


def test_task_time_uses_common_pagination_with_thirty_tasks_per_page(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <table><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
            <nav id="task-time-pagination"></nav>
        ''')
        page.add_script_tag(content='''
            const IS_GLOBAL = false;
            const PROJECT_ID = 1;
            window.paginationCalls = [];
            function renderPagination(containerId, currentPage, totalPages, onPageChange) {
                window.paginationCalls.push({containerId, currentPage, totalPages});
                window.changeTaskTimePage = onPageChange;
            }
        ''')
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            const tasks = Array.from({length: 61}, (_, index) => ({
                id: index + 1,
                project_id: 1,
                title: `Задача ${index + 1}`,
                status_id: 2,
                status: {name: 'Тестирование'},
                estimated_minutes: 30,
            }));
            timeTasks = tasks;
            displayedTimeTasks = tasks;
            renderTaskTimeTable(tasks);
        }''')
        assert page.locator('#task-time-table-body tr[data-task-id]').count() == 30
        assert page.evaluate('window.paginationCalls[0]') == {
            'containerId': 'task-time-pagination',
            'currentPage': 1,
            'totalPages': 3,
        }
        page.evaluate('window.changeTaskTimePage(2)')
        assert page.locator('#task-time-table-body tr[data-task-id="31"]').count() == 1
        assert page.locator('#task-time-table-body tr[data-task-id]').count() == 30
    finally:
        page.close()


def test_time_page_redirects_to_login_instead_of_rendering_auth_html(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <input id="time-filter-period-from" value="">
            <input id="time-filter-period-to" value="">
            <table><tbody id="task-time-table-body">
                <tr><td>Загрузка...</td></tr>
            </tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''async () => {
            window.loginRedirects = [];
            navigateToTaskTimeLogin = url => window.loginRedirects.push(url);
            window.fetch = async () => new Response(
                '<!doctype html><html><head><title>Sign In</title></head></html>',
                {status: 200, headers: {'content-type': 'text/html; charset=utf-8'}},
            );
            await loadTaskTimeData();
        }''')
        assert page.evaluate("window.loginRedirects.length") == 1
        expected_redirect = page.evaluate("""() => {
            const target = `${window.location.pathname}${window.location.search}${window.location.hash}`;
            return `/oauth2/start?rd=${encodeURIComponent(target)}`;
        }""")
        assert page.evaluate("window.loginRedirects[0]") == expected_redirect
        assert 'Sign In' not in page.locator('#task-time-table-body').inner_text()
        assert page.locator('#task-time-table-body').inner_text() == 'Загрузка...'
    finally:
        page.close()


def test_time_page_does_not_redirect_for_arbitrary_html_response(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <table><tbody id="task-time-table-body">
                <tr><td>Загрузка...</td></tr>
            </tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''async () => {
            window.loginRedirects = [];
            navigateToTaskTimeLogin = url => window.loginRedirects.push(url);
            window.fetch = async () => new Response(
                '<!doctype html><html><head><title>Temporary error</title></head></html>',
                {status: 200, headers: {'content-type': 'text/html; charset=utf-8'}},
            );
            await loadTaskTimeData();
        }''')
        assert page.evaluate("window.loginRedirects.length") == 0
        assert page.locator('#task-time-table-body').inner_text() != 'Загрузка...'
    finally:
        page.close()


def test_time_page_reloads_protected_url_for_api_unauthorized_response(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <table><tbody id="task-time-table-body">
                <tr><td>Загрузка...</td></tr>
            </tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''async () => {
            window.loginRedirects = [];
            window.fetchCalls = 0;
            navigateToTaskTimeLogin = url => window.loginRedirects.push(url);
            window.fetch = async () => {
                window.fetchCalls++;
                return new Response(
                    JSON.stringify({detail: 'Authentication required'}),
                    {status: 401, headers: {'content-type': 'application/json', 'www-authenticate': 'Bearer'}},
                );
            };
            await loadTaskTimeData();
        }''')
        assert page.evaluate("window.fetchCalls") == 3
        assert page.evaluate("window.loginRedirects.length") == 1
        expected_redirect = page.evaluate("""() => {
            const target = `${window.location.pathname}${window.location.search}${window.location.hash}`;
            return `/oauth2/start?rd=${encodeURIComponent(target)}`;
        }""")
        assert page.evaluate("window.loginRedirects[0]") == expected_redirect
    finally:
        page.close()


def test_time_page_uses_local_login_for_application_unauthorized_response(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <table><tbody id="task-time-table-body">
                <tr><td>Загрузка...</td></tr>
            </tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''async () => {
            window.loginRedirects = [];
            navigateToTaskTimeLogin = url => window.loginRedirects.push(url);
            window.fetch = async () => new Response(
                JSON.stringify({detail: 'Authentication required'}),
                {status: 401, headers: {
                    'content-type': 'application/json',
                    'X-Armory-Auth-Source': 'application',
                }},
            );
            await loadTaskTimeData();
        }''')
        expected_redirect = page.evaluate("""() => {
            const target = `${window.location.pathname}${window.location.search}${window.location.hash}`;
            return `/auth/login?next=${encodeURIComponent(target)}`;
        }""")
        assert page.evaluate("window.loginRedirects[0]") == expected_redirect
    finally:
        page.close()


def test_time_page_does_not_repeat_auth_redirect_after_page_reload(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <table><tbody id="task-time-table-body">
                <tr><td>Загрузка...</td></tr>
            </tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(content='''
            const taskTimeSessionStorage = new Map();
            Object.defineProperty(window, 'sessionStorage', {value: {
                getItem: key => taskTimeSessionStorage.get(key) || null,
                setItem: (key, value) => taskTimeSessionStorage.set(key, String(value)),
                removeItem: key => taskTimeSessionStorage.delete(key),
            }});
        ''')
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''async () => {
            window.loginRedirects = [];
            navigateToTaskTimeLogin = url => window.loginRedirects.push(url);
            window.sessionStorage.setItem('armory.task-time.auth-redirected', '1');
            window.fetch = async () => new Response(
                JSON.stringify({detail: 'Authentication required'}),
                {status: 401, headers: {'content-type': 'application/json'}},
            );
            await loadTaskTimeData();
        }''')
        assert page.evaluate("window.loginRedirects.length") == 0
    finally:
        page.close()


def test_time_page_redirects_when_loaded_tasks_lose_authentication(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <input id="time-filter-period-from" value="">
            <input id="time-filter-period-to" value="">
            <table><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            const task = {
                id: 1, project_id: 1, title: '<task-title>', status_id: 1,
                status: {name: 'Тестирование'}, actual_seconds: 60,
                time_tracking_status: 'running',
            };
            timeTasks = [task];
            displayedTimeTasks = [task];
            taskTimeDataLoaded = true;
            renderTaskTimeTable([task]);
            window.loginRedirects = [];
            navigateToTaskTimeLogin = url => window.loginRedirects.push(url);
            window.fetch = async () => new Response(
                JSON.stringify({detail: 'Authentication required'}),
                {status: 401, headers: {'content-type': 'application/json', 'www-authenticate': 'Bearer'}},
            );
        }''')
        page.evaluate('loadTaskTimeData(true)')
        assert page.evaluate("window.loginRedirects.length") == 1
        assert page.locator('#task-time-table-body tr[data-task-id="1"]').count() == 1
        assert 'task-title' in page.locator('#task-time-table-body').inner_text()
    finally:
        page.close()


def test_time_page_coalesces_parallel_data_loads(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <input id="time-filter-period-from" value="">
            <input id="time-filter-period-to" value="">
            <table><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            populateTimeFilters = () => {};
            applyTimeFilters = () => {};
            window.fetchCalls = 0;
            window.pendingFetches = [];
            window.fetch = url => {
                window.fetchCalls++;
                return new Promise(resolve => window.pendingFetches.push({url, resolve}));
            };
            window.finishFetches = () => {
                for (const request of window.pendingFetches.splice(0)) {
                    request.resolve(new Response('[]', {
                        status: 200,
                        headers: {'content-type': 'application/json'},
                    }));
                }
            };
            window.firstLoad = loadTaskTimeData();
            window.secondLoad = loadTaskTimeData();
        }''')
        page.wait_for_function('window.fetchCalls === 1')
        page.evaluate('window.finishFetches()')
        page.wait_for_function('window.fetchCalls === 2')
        page.evaluate('window.finishFetches()')
        page.evaluate('Promise.all([window.firstLoad, window.secondLoad])')
        assert page.evaluate('window.fetchCalls') == 2
    finally:
        page.close()


def test_time_page_refreshes_metadata_only_after_task_changes_or_sse_reconnect(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <input id="time-filter-period-from" value="">
            <input id="time-filter-period-to" value="">
            <table><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            populateTimeFilters = () => {};
            applyTimeFilters = () => {};
            window.timeRequests = [];
            window.fetch = async url => {
                window.timeRequests.push(url);
                let body = [];
                if (url === '/api/tasks') {
                    body = [{id: 1, project_id: 1, title: 'task', status: {name: 'Work'}}];
                } else if (url === '/api/kanban/filters') {
                    body = {projects: [{id: 1, name: 'project'}], assignees: []};
                }
                return new Response(JSON.stringify(body), {
                    status: 200,
                    headers: {'content-type': 'application/json'},
                });
            };
        }''')

        page.evaluate('loadTaskTimeData()')
        page.wait_for_function("window.timeRequests.length === 3")
        assert page.evaluate('window.timeRequests') == [
            '/api/tasks', '/api/kanban/filters', '/api/projects/1/task-statuses',
        ]

        page.evaluate("window.dispatchEvent(new Event('armory:events-connected'))")
        assert page.evaluate('window.timeRequests.length') == 3

        page.evaluate('loadTaskTimeData()')
        page.wait_for_function("window.timeRequests.length === 4")
        assert page.evaluate('window.timeRequests.slice(3)') == ['/api/tasks']

        page.evaluate("window.dispatchEvent(new CustomEvent('armory:kanban', {detail: {type: 'task_time_changed', project_id: 1}}))")
        page.wait_for_function("window.timeRequests.length === 5")
        assert page.evaluate('window.timeRequests.slice(4)') == ['/api/tasks']

        page.evaluate("window.dispatchEvent(new CustomEvent('armory:kanban', {detail: {type: 'task_changed', project_id: 1}}))")
        page.wait_for_function("window.timeRequests.length === 8")
        assert page.evaluate('window.timeRequests.slice(5)') == [
            '/api/tasks', '/api/kanban/filters', '/api/projects/1/task-statuses',
        ]

        page.evaluate("window.dispatchEvent(new Event('armory:events-connected'))")
        page.wait_for_function("window.timeRequests.length === 11")
        assert page.evaluate('window.timeRequests.slice(8)') == [
            '/api/tasks', '/api/kanban/filters', '/api/projects/1/task-statuses',
        ]
    finally:
        page.close()


def test_time_page_keeps_loaded_tasks_when_refresh_fetch_fails(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <input id="time-filter-period-from" value="">
            <input id="time-filter-period-to" value="">
            <table><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            const task = {
                id: 1, project_id: 1, title: '<task-title>', status_id: 1,
                status: {name: 'Тестирование'}, estimated_minutes: 30,
                actual_seconds: 60, time_tracking_status: 'completed',
            };
            timeTasks = [task];
            displayedTimeTasks = [task];
            taskTimeDataLoaded = true;
            renderTaskTimeTable([task]);
            window.fetchCalls = 0;
            window.fetch = async () => {
                window.fetchCalls++;
                throw new TypeError('Failed to fetch');
            };
        }''')
        page.evaluate('loadTaskTimeData(true)')
        assert page.evaluate('window.fetchCalls') == 3
        assert page.locator('#task-time-table-body tr[data-task-id="1"]').count() == 1
        assert 'Failed to fetch' not in page.locator('#task-time-table-body').inner_text()
    finally:
        page.close()


def test_time_page_keeps_tasks_when_metadata_request_fails(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <input id="time-filter-period-from" value="">
            <input id="time-filter-period-to" value="">
            <table><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            populateTimeFilters = () => {};
            applyTimeFilters = () => renderTaskTimeTable(timeTasks);
            window.timeFetchCalls = 0;
            window.fetch = async url => {
                window.timeFetchCalls++;
                if (url === '/api/tasks') {
                    return new Response(JSON.stringify([{
                        id: 1, project_id: 1, title: '<task-title>', status_id: 1,
                        status: {name: 'Тестирование'}, estimated_minutes: 30,
                        actual_seconds: 60, time_tracking_status: 'completed',
                    }]), {status: 200, headers: {'content-type': 'application/json'}});
                }
                return new Response(JSON.stringify({detail: 'Temporary failure'}), {
                    status: 404,
                    headers: {'content-type': 'application/json'},
                });
            };
        }''')
        page.evaluate('loadTaskTimeData()')
        assert page.evaluate('window.timeFetchCalls') == 3
        assert page.locator('#task-time-table-body tr[data-task-id="1"]').count() == 1
        assert 'Failed to fetch' not in page.locator('#task-time-table-body').inner_text()

        page.evaluate('loadTaskTimeData()')
        assert page.evaluate('window.timeFetchCalls') == 6
    finally:
        page.close()


def test_time_task_selection_filter_hides_unselected_rows(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <input id="time-filter-search" value="">
            <select id="time-filter-project"><option value="">Все</option></select>
            <select id="time-filter-status"><option value="">Все</option></select>
            <select id="time-filter-priority"><option value="">Все</option></select>
            <select id="time-filter-assignee"><option value="">Все</option></select>
            <select id="time-filter-list"><option value="">Все</option></select>
            <select id="time-filter-tags"><option value="">Все</option></select>
            <input id="time-filter-due-before" value="">
            <input id="time-filter-created-after" value="">
            <input id="time-filter-created-before" value="">
            <input id="time-filter-work-started-after" value="">
            <input id="time-filter-work-started-before" value="">
            <input id="time-filter-selected-only" type="checkbox" onchange="applyTimeFilters()">
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <table>
                <thead><tr><th><input id="time-task-select-all" type="checkbox" checked onchange="toggleAllTimeTaskSelection(this.checked)"></th></tr></thead>
                <tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot>
            </table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = false; const PROJECT_ID = 1;")
        page.add_script_tag(path=str(STATIC_ROOT / "multi_filter.js"))
        page.add_script_tag(path=str(STATIC_ROOT / "tag_filter.js"))
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            timeProjects = {1: 'Проект'};
            timeTasks = [
                {id: 1, project_id: 1, title: 'Первая', status_id: 1, status: {name: 'В работе'}, estimated_minutes: 30},
                {id: 2, project_id: 1, title: 'Вторая', status_id: 1, status: {name: 'В работе'}, estimated_minutes: 45},
            ];
            timeStatuses = {1: [{id: 1, name: 'В работе'}]};
            applyTimeFilters();
        }''')
        assert page.locator('.task-time-row-selector').count() == 2
        assert page.locator('.task-time-row-selector:checked').count() == 2
        assert page.locator('#time-task-select-all').is_checked()
        page.locator('#time-task-select-all').uncheck()
        assert page.locator('.task-time-row-selector:checked').count() == 0
        assert not page.locator('#time-task-select-all').is_checked()
        page.locator('#time-task-select-all').check()
        assert page.locator('.task-time-row-selector:checked').count() == 2
        page.locator('.task-time-row-selector[data-task-id="1"]').uncheck()
        page.locator('#time-filter-selected-only').check()
        assert page.locator('#task-time-table-body tr[data-task-id]').count() == 1
        assert page.locator('#task-time-table-body tr[data-task-id="2"]').count() == 1
        page.locator('#time-filter-selected-only').uncheck()
        assert page.locator('#task-time-table-body tr[data-task-id]').count() == 2
    finally:
        page.close()


def test_time_tag_filter_matches_selected_tag_from_options(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <input id="time-filter-search" value="">
            <select id="time-filter-project" data-multi-filter><option value="">Все</option></select>
            <select id="time-filter-status" data-multi-filter><option value="">Все</option></select>
            <select id="time-filter-priority" data-multi-filter><option value="">Все</option></select>
            <select id="time-filter-assignee" data-multi-filter><option value="">Все</option></select>
            <select id="time-filter-list" data-multi-filter><option value="">Все</option></select>
            <select id="time-filter-tags" data-multi-filter onchange="applyTimeFilters()"><option value="Все теги">Все теги</option></select>
            <input id="time-filter-due-before" value="">
            <input id="time-filter-work-started-after" value="">
            <input id="time-filter-work-started-before" value="">
            <input id="time-filter-selected-only" type="checkbox">
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <table>
                <thead><tr><th><input id="time-task-select-all" type="checkbox" checked></th></tr></thead>
                <tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot>
            </table>
        ''')
        page.add_script_tag(content="const IS_GLOBAL = false; const PROJECT_ID = 1;")
        page.add_script_tag(path=str(STATIC_ROOT / "multi_filter.js"))
        page.add_script_tag(path=str(STATIC_ROOT / "tag_filter.js"))
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            timeProjects = {1: 'Проект'};
            timeFilterOptions = {tags: ['бот', 'работа', 'ботаник']};
            timeTasks = [
                {id: 1, project_id: 1, title: 'Тег бот', tags: 'бот', status: {name: 'В работе'}, estimated_minutes: 30},
                {id: 2, project_id: 1, title: 'Тег работа', tags: 'работа', status: {name: 'В работе'}, estimated_minutes: 30},
                {id: 3, project_id: 1, title: 'Тег ботаник', tags: 'ботаник', status: {name: 'В работе'}, estimated_minutes: 30},
                {id: 4, project_id: 1, title: 'Два тега', tags: 'бот, работа', status: {name: 'В работе'}, estimated_minutes: 30},
            ];
            populateTimeFilters();
        }''')

        page.locator('#time-filter-tags-button').click()
        page.locator('.multi-filter-option input[value="бот"]').check()

        task_ids = page.locator('#task-time-table-body tr[data-task-id]').evaluate_all(
            '(rows) => rows.map(row => Number(row.dataset.taskId))'
        )
        assert sorted(task_ids) == [1, 4]
    finally:
        page.close()


def test_task_time_project_and_period_filters_are_applied_to_totals(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <input id="time-filter-search" value="">
            <select id="time-filter-project"><option value="">Все</option><option value="1">Первый</option><option value="2">Второй</option></select>
            <select id="time-filter-status"><option value="">Все</option></select>
            <select id="time-filter-priority"><option value="">Все</option></select>
            <select id="time-filter-assignee"><option value="">Все</option></select>
            <select id="time-filter-list"><option value="">Все</option></select>
            <select id="time-filter-tags"><option value="">Все</option></select>
            <input id="time-filter-due-before" value="">
            <input id="time-filter-period-from" value="2026-12-01">
            <input id="time-filter-period-to" value="2026-12-28">
            <input id="time-filter-work-started-after" value="">
            <input id="time-filter-work-started-before" value="">
            <input id="time-filter-selected-only" type="checkbox">
            <button id="task-time-export-xlsx"></button>
            <div id="task-time-context-menu"></div>
            <table><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        page.add_script_tag(path=str(STATIC_ROOT / "multi_filter.js"))
        page.add_script_tag(path=str(STATIC_ROOT / "tag_filter.js"))
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''async () => {
            timeProjects = {1: 'Первый', 2: 'Второй'};
            timeStatuses = {
                1: [{id: 1, name: 'Тестирование'}],
                2: [{id: 1, name: 'Тестирование'}],
            };
            timeTasks = [
                {id: 1, project_id: 1, title: 'Первая', status_id: 1, status: {name: 'Тестирование'}, estimated_minutes: 30, work_seconds: 1800, testing_seconds: 1200, actual_seconds: 3000},
                {id: 2, project_id: 2, title: 'Вторая', status_id: 1, status: {name: 'Тестирование'}, estimated_minutes: 60, work_seconds: 3600, testing_seconds: 1800, actual_seconds: 5400},
            ];
            window.fetch = async url => {
                window.periodReportUrl = url;
                return new Response(JSON.stringify([
                    {id: 1, period_work_seconds: 300, period_testing_seconds: 300, period_actual_seconds: 600, period_has_time: true},
                    {id: 2, period_work_seconds: 600, period_testing_seconds: 2400, period_actual_seconds: 3000, period_has_time: true},
                ]), {status: 200, headers: {'content-type': 'application/json'}});
            };
            document.getElementById('time-filter-project').value = '1';
            await loadTaskTimeReport();
        }''')
        assert page.evaluate('window.periodReportUrl') == '/api/tasks/time/report?date_from=2026-12-01&date_to=2026-12-28'
        assert page.locator('#task-time-table-body tr[data-task-id]').count() == 1
        assert page.locator('#task-time-table-body tr[data-task-id="1"] td').nth(7).inner_text() == '5 мин'
        assert page.locator('#task-time-table-body tr[data-task-id="1"] td').nth(8).inner_text() == '5 мин'
        assert page.locator('#task-time-table-body tr[data-task-id="1"] td').nth(9).inner_text() == '10 мин'
        assert page.locator('#task-time-table-body tr[data-task-id="1"] td').nth(10).inner_text() == '−20 мин'
        footer = page.locator('#task-time-table-foot tr td')
        assert footer.nth(2).inner_text() == '5 мин'
        assert footer.nth(3).inner_text() == '5 мин'
        assert footer.nth(4).inner_text() == '10 мин'
        assert footer.nth(5).inner_text() == '−20 мин'
    finally:
        page.close()


@pytest.mark.parametrize("phase", ["work", "testing"])
def test_time_controls_start_stop_and_lock_on_agent_events(browser, phase):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button><div id="task-time-context-menu"></div>
            <table id="task-time-table"><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        template = (STATIC_ROOT.parents[1] / "templates" / "tasks_time.html").read_text()
        page.add_style_tag(content=template.split('<style>', 1)[1].split('</style>', 1)[0])
        page.add_style_tag(content='#task-time-table td { min-width: 180px; }')
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            timeStatuses = {1: [{id: 1, name: 'В работе'}, {id: 2, name: 'Тестирование'}, {id: 3, name: '<status-name>'}]};
            timeTasks = [{id: 1, project_id: 1, title: '<task-title>', status_id: 1, status: {name: 'В работе'}, time_tracking_status: 'completed'}];
            displayedTimeTasks = timeTasks;
            window.controlRequests = [];
            window.fetch = async (url, options) => {
                const body = options.body ? JSON.parse(options.body) : null;
                controlRequests.push({url, method: options.method, body});
                const task = timeTasks[0];
                if (url.endsWith('/start')) {
                    task.time_tracking_status = 'running'; task.manual_time_phase = body.phase;
                } else if (url.endsWith('/pause')) {
                    task.time_tracking_status = 'paused'; task.manual_time_phase = null;
                } else {
                    task.status_id = body.status_id;
                }
                return {ok: true};
            };
            loadTaskTimeData = async () => renderTaskTimeTable(timeTasks);
            renderTaskTimeTable(timeTasks);
        }''')
        status = page.locator('.task-time-status')
        timers = page.locator('.task-time-timer')
        timer = timers.nth(0 if phase == 'work' else 1)
        other = timers.nth(1 if phase == 'work' else 0)
        assert status.locator('option').count() == 3
        assert status.is_enabled()
        assert status.evaluate("element => getComputedStyle(element).color") == 'rgb(33, 37, 41)'
        assert status.evaluate("element => getComputedStyle(element).backgroundColor") in {
            'rgb(248, 249, 250)',
            'color(srgb 0.972549 0.976471 0.980392)',
        }
        for cell in page.locator('.task-time-effort').all():
            geometry = cell.evaluate('''element => {
                const cell = element.getBoundingClientRect();
                const value = element.firstElementChild.getBoundingClientRect();
                const button = element.lastElementChild.getBoundingClientRect();
                return {left: value.left - cell.left, right: cell.right - button.right,
                    center: (value.top + value.bottom - button.top - button.bottom) / 2};
            }''')
            assert abs(geometry['left']) < 1
            assert abs(geometry['right']) < 1
            assert abs(geometry['center']) < 1
        assert timer.get_attribute('aria-label') == 'запустить таймер'
        timer.click()
        assert timer.get_attribute('aria-label') == 'остановить таймер'
        assert 'task-time-timer-danger' in timer.get_attribute('class')
        assert status.is_disabled()
        assert status.evaluate("element => getComputedStyle(element).color") == 'rgb(33, 37, 41)'
        assert other.is_disabled()
        assert other.locator('..').get_attribute('title') == 'ручной таймер не доступен'
        timer.click()
        assert timer.get_attribute('aria-label') == 'запустить таймер'
        assert status.is_enabled()
        status.select_option('3')
        assert page.evaluate('controlRequests') == [
            {'url': '/api/tasks/1/time/manual/start', 'method': 'POST', 'body': {'phase': phase}},
            {'url': '/api/tasks/1/time/manual/pause', 'method': 'POST', 'body': None},
            {'url': '/api/tasks/1/time/status', 'method': 'PATCH', 'body': {'status_id': 3}},
        ]
        page.evaluate('''() => {
            timeTasks[0].time_tracking_status = 'running';
            window.dispatchEvent(new CustomEvent('armory:kanban', {detail: {type: 'task_time_changed', project_id: 1}}));
        }''')
        assert status.is_disabled()
        for index in range(2):
            assert timers.nth(index).is_disabled()
            assert 'task-time-timer-secondary' in timers.nth(index).get_attribute('class')
        page.evaluate('''() => {
            timeTasks[0].time_tracking_status = 'completed';
            window.dispatchEvent(new CustomEvent('armory:kanban', {detail: {type: 'task_time_changed', project_id: 1}}));
        }''')
        assert status.is_enabled()
        assert timers.nth(0).is_enabled()
        assert timers.nth(1).is_enabled()
    finally:
        page.close()


def test_time_tracking_status_control_switches_manually(browser):
    page = browser.new_page()
    try:
        page.set_content('''
            <button id="task-time-export-xlsx"></button><div id="task-time-context-menu"></div>
            <table id="task-time-table"><tbody id="task-time-table-body"></tbody><tfoot id="task-time-table-foot"></tfoot></table>
        ''')
        template = (STATIC_ROOT.parents[1] / "templates" / "tasks_time.html").read_text()
        page.add_style_tag(content=template.split('<style>', 1)[1].split('</style>', 1)[0])
        page.add_script_tag(content="const IS_GLOBAL = true; const PROJECT_ID = null;")
        page.add_script_tag(path=str(STATIC_ROOT / "tasks_time.js"))
        page.evaluate('''() => {
            timeStatuses = {1: [{id: 1, name: 'В работе'}]};
            timeTasks = [{
                id: 1, project_id: 1, title: '<task-title>', status_id: 1,
                status: {name: 'В работе'}, time_tracking_status: 'paused', work_seconds: 60,
            }];
            displayedTimeTasks = timeTasks;
            window.controlRequests = [];
            window.fetch = async (url, options) => {
                const body = options.body ? JSON.parse(options.body) : null;
                controlRequests.push({url, method: options.method, body});
                if (url.endsWith('/tracking-status')) {
                    timeTasks[0].time_tracking_status = body.time_tracking_status;
                    timeTasks[0].manual_time_phase = body.time_tracking_status === 'running' ? 'work' : null;
                }
                return {ok: true};
            };
            loadTaskTimeData = async () => renderTaskTimeTable(timeTasks);
            renderTaskTimeTable(timeTasks);
        }''')
        control = page.locator('.task-time-tracking-status')
        assert control.locator('option').count() == 3
        assert control.locator('option').all_text_contents() == ['В работе', 'Остановлено', 'Завершено']
        assert control.input_value() == 'paused'
        control.select_option('running')
        page.wait_for_function("timeTasks[0].time_tracking_status === 'running'")
        assert page.locator('.task-time-tracking-status').input_value() == 'running'
        page.locator('.task-time-tracking-status').select_option('completed')
        page.wait_for_function("timeTasks[0].time_tracking_status === 'completed'")
        assert page.evaluate('controlRequests') == [
            {'url': '/api/tasks/1/time/tracking-status', 'method': 'PATCH', 'body': {'time_tracking_status': 'running'}},
            {'url': '/api/tasks/1/time/tracking-status', 'method': 'PATCH', 'body': {'time_tracking_status': 'completed'}},
        ]
    finally:
        page.close()


@pytest.mark.parametrize("container_id", ["projects-list", "task-time-table"])
def test_shared_sse_forwards_time_events_without_opening_another_stream(browser, container_id):
    page = browser.new_page()
    try:
        page.set_content(f'<div id="{container_id}"></div>')
        page.add_script_tag(content='''
            const API_BASE = '/api';
            window.streamCount = 0;
            window.URL = class {
                constructor() { this.searchParams = new URLSearchParams(); }
            };
            window.EventSource = class extends EventTarget {
                constructor() { super(); window.streamCount++; window.sharedStream = this; }
                close() {}
            };
            window.addEventListener('armory:kanban', event => {window.lastTimeEvent = event.detail;});
            window.addEventListener('armory:events-connected', () => {window.connected = true;});
        ''')
        source = (STATIC_ROOT / 'app.js').read_text()
        start = source.index('let unreadEventSource = null;')
        end = source.index('async function loadUnreadCountsAndUpdateBells()', start)
        page.add_script_tag(content='let dailyNewsDate = null;\n' + source[start:end])
        page.evaluate('''() => {
            startUnreadStream();
            startUnreadStream();
            window.sharedStream.dispatchEvent(new Event('open'));
            const event = new Event('kanban');
            event.data = JSON.stringify({type: 'task_time_changed', project_id: 1, task_id: 2});
            window.sharedStream.dispatchEvent(event);
        }''')
        assert page.evaluate('window.streamCount') == 1
        assert page.evaluate('window.connected') is True
        assert page.evaluate('window.lastTimeEvent') == {'type': 'task_time_changed', 'project_id': 1, 'task_id': 2}
    finally:
        page.close()


def test_task_attachment_actions_match_attachment_type(browser):
    page = browser.new_page()
    try:
        page.set_content('<div></div>')
        page.add_script_tag(path=str(STATIC_ROOT / "app.js"))
        actions = page.evaluate('''() => ({
            link: renderTaskAttachmentActions({id: 1, attachment_type: 'link', url: 'https://<your-domain>/document'}),
            git: renderTaskAttachmentActions({id: 2, attachment_type: 'git', url: 'https://<your-domain>/repository'}),
            file: renderTaskAttachmentActions({id: 3, attachment_type: 'file', file_path: 'tasks/document.md'}),
        })''')

        for attachment_type in ("link", "git"):
            assert 'Копировать ссылку' in actions[attachment_type]
            assert 'Предпросмотр' not in actions[attachment_type]
            assert 'Скачать' not in actions[attachment_type]
        assert 'Предпросмотр' in actions["file"]
        assert 'Скачать' in actions["file"]
        assert 'download' in actions["file"]
    finally:
        page.close()
