// ═══════════════════════════════════════════════════
// alexandrite — файловое хранилище заметок
// ═══════════════════════════════════════════════════

function isLocalhost() {
    const host = window.location.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
}

let alexandriteRoot = '';
let alexandriteSource = 'local';      // 'local' или 'yandex'
let alexandriteSearchScopePath = '';
let alexandriteSearchRequestId = 0;
let alexandriteYandexPath = '';       // текущий путь на Яндекс.Диске
let alexandriteHoverTimeout = null;
let alexandriteBrowseCurrent = '';
let alexandriteCurrentFile = null;   // относительный путь текущего файла
let alexandriteCurrentContent = '';  // текущее содержимое файла
let alexandriteEditMode = false;     // true — редактирование, false — просмотр
let alexandriteCreateFileFolder = ''; // папка, в которой создаётся файл через контекстное меню
let alexandriteCreateFolderParent = ''; // родительская папка для создания подпапки
let alexandriteContextFolder = null;  // целевая папка контекстного меню
let alexandriteContextFile = null;    // целевой файл контекстного меню
let alexandriteOpenOnLoad = null;     // путь файла для автоматического открытия из query string
let alexandriteDayMode = false;       // светлый режим дня

function invalidateAlexandriteSearch() {
    alexandriteSearchRequestId += 1;
    const results = document.getElementById('alexandrite-search-results');
    const wasVisible = results && results.style.display !== 'none';
    if (results) results.style.display = 'none';
    document.querySelector('.alexandrite-preview-pane')?.classList.remove('alexandrite-search-preview-active');
    if (wasVisible) {
        document.getElementById('alexandrite-preview').style.display = alexandriteCurrentFile ? 'block' : 'none';
        document.getElementById('alexandrite-empty').style.display = alexandriteCurrentFile ? 'none' : 'flex';
    }
    document.querySelectorAll('.alexandrite-search-form button[type="submit"]').forEach(button => {
        button.disabled = false;
    });
}

async function loadAlexandriteRoots() {
    try {
        const roots = await api(`${API_BASE}/alexandrite/roots`);
        // По умолчанию открываем uploads, если он есть
        const defaultRoot = roots.find(r => r.name === 'uploads') || roots[0];
        if (defaultRoot && defaultRoot.exists && !alexandriteRoot) {
            await setAlexandriteRoot(defaultRoot.path);
        }
    } catch (e) {
        console.error('Failed to load roots:', e);
    }
}

async function setAlexandriteRoot(forcedRoot) {
    const root = forcedRoot;
    if (!root) return;

    alexandriteRoot = root;
    alexandriteSearchScopePath = '';
    invalidateAlexandriteSearch();
    localStorage.setItem('alexandrite_root', root);
    document.getElementById('alexandrite-current-root').textContent = root;

    const modalEl = document.getElementById('alexandriteRootModal');
    const modal = bootstrap.Modal.getInstance(modalEl);
    if (modal) modal.hide();

    await loadAlexandriteTree();
}

function setAlexandriteSource(source) {
    if (source !== 'local' && source !== 'yandex') return;
    alexandriteSource = source;
    alexandriteSearchScopePath = '';
    invalidateAlexandriteSearch();
    localStorage.setItem('alexandrite_source', source);

    document.querySelectorAll('#alexandrite-source-selector button').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.source === source);
    });

    const localOnlyButtons = [
        document.getElementById('alexandrite-create-file-btn'),
        document.getElementById('alexandrite-create-folder-btn'),
        document.getElementById('alexandrite-choose-root-btn'),
        document.getElementById('alexandrite-search-name-form'),
        document.getElementById('alexandrite-search-content-form'),
    ];
    localOnlyButtons.forEach(btn => {
        if (!btn) return;
        btn.style.display = source === 'local'
            ? (btn.classList.contains('alexandrite-search-form') ? 'flex' : '')
            : 'none';
    });

    document.getElementById('alexandrite-preview').style.display = 'none';
    document.getElementById('alexandrite-empty').style.display = 'flex';
    document.getElementById('alexandrite-search-results').style.display = 'none';
    alexandriteCurrentFile = null;
    alexandriteCurrentContent = '';

    loadAlexandriteTree();
}

async function loadAlexandriteTree() {
    const container = document.getElementById('alexandrite-tree');

    if (alexandriteSource === 'yandex') {
        document.getElementById('alexandrite-current-root').textContent = alexandriteYandexPath || '/';
        container.innerHTML = `<div class="text-muted small text-center py-3">Загрузка...</div>`;
        try {
            const pathParam = alexandriteYandexPath ? `?path=${encodeURIComponent(alexandriteYandexPath)}` : '';
            const data = await api(`${API_BASE}/alexandrite/yandex/tree${pathParam}`);
            alexandriteYandexPath = data.root;
            document.getElementById('alexandrite-current-root').textContent = alexandriteYandexPath || '/';
            renderAlexandriteTree(data.tree, container, 0, true);
        } catch (e) {
            container.innerHTML = `<div class="alert alert-danger m-2">Ошибка загрузки: ${e.message}</div>`;
        }
        return;
    }

    if (!alexandriteRoot) {
        container.innerHTML = `<div class="text-muted small text-center py-3">Выберите папку</div>`;
        return;
    }
    alexandriteSearchScopePath = '';
    invalidateAlexandriteSearch();
    container.innerHTML = `<div class="text-muted small text-center py-3">Загрузка...</div>`;
    try {
        const data = await api(`${API_BASE}/alexandrite/tree?root=${encodeURIComponent(alexandriteRoot)}`);
        alexandriteRoot = data.root; // нормализованный путь
        localStorage.setItem('alexandrite_root', data.root);
        document.getElementById('alexandrite-current-root').textContent = data.root;
        renderAlexandriteTree(data.tree, container, 0, false);
    } catch (e) {
        container.innerHTML = `<div class="alert alert-danger m-2">Ошибка загрузки: ${e.message}</div>`;
    }
}

function renderAlexandriteTree(items, container, level = 0, isYandex = false) {
    if (!items || items.length === 0) {
        if (level === 0) {
            container.innerHTML = `<div class="text-muted small text-center py-3">Папка пуста</div>`;
        }
        return;
    }

    const ul = document.createElement('ul');
    ul.className = level === 0 ? 'alexandrite-tree-list' : 'alexandrite-tree-children';

    items.forEach(item => {
        const li = document.createElement('li');
        li.className = 'alexandrite-tree-item';
        li.dataset.path = item.path;
        li.dataset.type = item.type;

        const isDir = item.type === 'directory';
        const hasChildren = isDir && item.children && item.children.length > 0;
        const lazyYandexDir = isYandex && isDir;
        const lazyLocalDir = !isYandex && isDir;
        const icon = isDir
            ? ((hasChildren || lazyYandexDir || lazyLocalDir) ? 'bi-folder-fill' : 'bi-folder')
            : getFileIcon(item.name);

        li.innerHTML = `
            <div class="alexandrite-tree-row" style="padding-left: ${level * 16}px">
                ${isDir ? `<i class="bi bi-chevron-right alexandrite-tree-toggle ${(hasChildren || lazyYandexDir || lazyLocalDir) ? '' : 'invisible'}"></i>` : '<span class="alexandrite-tree-spacer"></span>'}
                <i class="bi ${icon} alexandrite-tree-icon"></i>
                <span class="alexandrite-tree-title">${escapeHtml(item.name)}</span>
            </div>
        `;

        const row = li.querySelector('.alexandrite-tree-row');
        if (isDir && Number.isInteger(item.file_count) && item.file_count > 0) {
            setAlexandriteFolderFileCount(li, item.file_count, true);
        }

        if (isDir) {
            if (lazyYandexDir || lazyLocalDir) {
                li.dataset.loaded = 'false';
            }
            row.addEventListener('click', (e) => {
                if (e.target.closest('.alexandrite-tree-toggle')) {
                    e.stopPropagation();
                }
                if (lazyYandexDir && li.dataset.loaded === 'false' && !li.classList.contains('expanded')) {
                    loadAlexandriteYandexFolder(item.path, li, level + 1);
                } else if (lazyLocalDir && li.dataset.loaded === 'false' && !li.classList.contains('expanded')) {
                    setAlexandriteSearchScope(item.path);
                    loadAlexandriteLocalFolder(item.path, li, level + 1);
                } else {
                    li.classList.toggle('expanded');
                    if (lazyLocalDir && li.classList.contains('expanded')) {
                        setAlexandriteSearchScope(item.path);
                    } else if (
                        lazyLocalDir &&
                        (alexandriteSearchScopePath === item.path || alexandriteSearchScopePath.startsWith(item.path + '/'))
                    ) {
                        setAlexandriteSearchScope(getAlexandriteExpandedParentPath(li));
                    }
                }
            });
            if (!isYandex) {
                row.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    showAlexandriteFolderContextMenu(e, item.path);
                });
            }
            if (hasChildren) {
                const childrenContainer = document.createElement('div');
                childrenContainer.className = 'alexandrite-tree-children-wrap';
                renderAlexandriteTree(item.children, childrenContainer, level + 1, isYandex);
                li.appendChild(childrenContainer);
            }
        } else {
            row.addEventListener('mouseenter', () => {
                clearTimeout(alexandriteHoverTimeout);
                alexandriteHoverTimeout = setTimeout(() => previewAlexandriteFile(item.path), 150);
            });
            row.addEventListener('mouseleave', () => {
                clearTimeout(alexandriteHoverTimeout);
            });
            row.addEventListener('click', () => {
                if (alexandriteSource === 'local' && isOfficeFile(item.name) && !isLocalhost()) {
                    openAlexandriteCollabora(item.path);
                } else if (isPreviewableFile(item.name)) {
                    previewAlexandriteFile(item.path);
                } else {
                    openAlexandriteFile(item.path);
                }
            });
            if (!isYandex) {
                row.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    showAlexandriteFileContextMenu(e, item.path);
                });
            }
        }

        ul.appendChild(li);
    });

    container.innerHTML = '';
    container.appendChild(ul);
    updateAlexandriteSearchScopeHighlight();

    if (alexandriteOpenOnLoad && level === 0 && !isYandex) {
        revealAndOpenAlexandriteFile(alexandriteOpenOnLoad);
    }
}

function getAlexandriteExpandedParentPath(item) {
    let parent = item.parentElement?.closest('.alexandrite-tree-item');
    while (parent) {
        if (parent.dataset.type === 'directory' && parent.classList.contains('expanded')) {
            return parent.dataset.path;
        }
        parent = parent.parentElement?.closest('.alexandrite-tree-item');
    }
    return '';
}

function setAlexandriteSearchScope(path) {
    const nextPath = path || '';
    updateAlexandriteSearchScopeHighlight(nextPath);
    if (alexandriteSearchScopePath === nextPath) return;
    alexandriteSearchScopePath = nextPath;
    invalidateAlexandriteSearch();
}

function updateAlexandriteSearchScopeHighlight(path = alexandriteSearchScopePath) {
    document.querySelectorAll('#alexandrite-tree .alexandrite-tree-item[data-type="directory"]').forEach(item => {
        item.querySelector(':scope > .alexandrite-tree-row')?.classList.toggle('active', Boolean(path) && item.dataset.path === path);
    });
}

function setAlexandriteFolderFileCount(folderItem, fileCount, isTerminal) {
    const row = folderItem.querySelector(':scope > .alexandrite-tree-row');
    let count = row.querySelector('.alexandrite-tree-file-count');
    if (!isTerminal || fileCount < 1) {
        count?.remove();
        return;
    }

    if (!count) {
        count = document.createElement('span');
        count.className = 'alexandrite-tree-file-count';
        row.appendChild(count);
    }
    count.textContent = String(fileCount);
}

function updateAlexandriteFolderFileCount(folderItem) {
    const children = folderItem.querySelector(':scope > .alexandrite-tree-children-wrap > ul');
    if (!children) return;
    const items = Array.from(children.children);
    const fileCount = items.filter(item => item.dataset.type === 'file').length;
    const isTerminal = !items.some(item => item.dataset.type === 'directory');
    setAlexandriteFolderFileCount(folderItem, fileCount, isTerminal);
}

async function loadAlexandriteYandexFolder(path, li, level) {
    const childrenContainer = document.createElement('div');
    childrenContainer.className = 'alexandrite-tree-children-wrap';
    childrenContainer.innerHTML = `<div class="text-muted small py-1" style="padding-left: ${level * 16}px">Загрузка...</div>`;
    li.appendChild(childrenContainer);
    li.classList.add('expanded');

    try {
        const data = await api(`${API_BASE}/alexandrite/yandex/tree?path=${encodeURIComponent(path)}`);
        li.dataset.loaded = 'true';
        renderAlexandriteTree(data.tree, childrenContainer, level, true);
    } catch (e) {
        childrenContainer.innerHTML = `<div class="alert alert-danger small m-1" style="padding-left: ${level * 16}px">Ошибка: ${escapeHtml(e.message)}</div>`;
    }
}

async function loadAlexandriteLocalFolder(path, li, level) {
    let childrenContainer = li.querySelector(':scope > .alexandrite-tree-children-wrap');
    if (!childrenContainer) {
        childrenContainer = document.createElement('div');
        childrenContainer.className = 'alexandrite-tree-children-wrap';
        li.appendChild(childrenContainer);
    }

    const loading = document.createElement('div');
    loading.className = 'text-muted small py-1';
    loading.style.paddingLeft = (level * 16) + 'px';
    loading.textContent = 'Загрузка...';
    childrenContainer.replaceChildren(loading);
    li.dataset.loaded = 'loading';
    li.classList.add('expanded');

    try {
        const query = new URLSearchParams({ root: alexandriteRoot, path });
        const data = await api(API_BASE + '/alexandrite/tree?' + query.toString());
        li.dataset.loaded = 'true';
        renderAlexandriteTree(data.tree, childrenContainer, level, false);
        updateAlexandriteFolderFileCount(li);
        if (!data.tree.length) {
            li.querySelector('.alexandrite-tree-toggle')?.classList.add('invisible');
        }
    } catch (e) {
        li.dataset.loaded = 'false';
        const error = document.createElement('div');
        error.className = 'alert alert-danger small m-1';
        error.style.paddingLeft = (level * 16) + 'px';
        error.textContent = 'Ошибка: ' + e.message;
        childrenContainer.replaceChildren(error);
    }
}

function renderAlexandriteSearchResults(results) {
    const count = document.getElementById('alexandrite-search-count');
    const list = document.getElementById('alexandrite-search-list');
    count.textContent = String(results.length);
    list.replaceChildren();

    const groups = new Map();
    results.forEach(result => {
        const separator = result.path.lastIndexOf('/');
        const folder = separator === -1 ? '/' : (result.path.slice(0, separator) || '/');
        if (!groups.has(folder)) groups.set(folder, []);
        groups.get(folder).push(result);
    });

    groups.forEach((folderResults, folder) => {
        const group = document.createElement('section');
        group.className = 'alexandrite-search-group';

        const heading = document.createElement('div');
        heading.className = 'alexandrite-search-folder';
        heading.textContent = folder;
        group.appendChild(heading);

        folderResults.forEach(result => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'alexandrite-search-result';

            const name = document.createElement('span');
            name.className = 'alexandrite-search-result-name';
            name.textContent = result.name;

            button.appendChild(name);
            button.addEventListener('click', () => {
                document.getElementById('alexandrite-search-results').style.display = 'block';
                document.getElementById('alexandrite-empty').style.display = 'none';
                document.querySelector('.alexandrite-preview-pane')?.classList.add('alexandrite-search-preview-active');
                previewAlexandriteFile(result.path);
            });
            group.appendChild(button);
        });
        list.appendChild(group);
    });
}

async function searchAlexandriteFiles(mode, input) {
    const query = input.value.trim();
    const resultsContainer = document.getElementById('alexandrite-search-results');
    const list = document.getElementById('alexandrite-search-list');

    if (!query || !alexandriteRoot || alexandriteSource !== 'local') {
        invalidateAlexandriteSearch();
        return;
    }

    const requestId = ++alexandriteSearchRequestId;
    const params = new URLSearchParams({
        root: alexandriteRoot,
        query,
        mode,
    });
    if (alexandriteSearchScopePath) {
        params.set('path', alexandriteSearchScopePath);
    }

    document.querySelectorAll('.alexandrite-search-form button[type="submit"]').forEach(button => {
        button.disabled = true;
    });
    document.querySelector('.alexandrite-preview-pane')?.classList.remove('alexandrite-search-preview-active');
    document.getElementById('alexandrite-empty').style.display = 'none';
    document.getElementById('alexandrite-preview').style.display = 'none';
    resultsContainer.style.display = 'block';
    document.getElementById('alexandrite-search-count').textContent = '';
    list.innerHTML = '<div class="text-muted small py-2">Загрузка...</div>';

    try {
        const data = await api(API_BASE + '/alexandrite/search?' + params.toString());
        if (requestId !== alexandriteSearchRequestId) return;
        renderAlexandriteSearchResults(data.results);
    } catch (e) {
        if (requestId !== alexandriteSearchRequestId) return;
        const error = document.createElement('div');
        error.className = 'alert alert-danger small m-1';
        error.textContent = 'Ошибка загрузки: ' + e.message;
        list.replaceChildren(error);
    } finally {
        if (requestId === alexandriteSearchRequestId) {
            document.querySelectorAll('.alexandrite-search-form button[type="submit"]').forEach(button => {
                button.disabled = false;
            });
        }
    }
}

async function revealAndOpenAlexandriteFile(path) {
    if (!path) return;

    const rootPath = alexandriteRoot.endsWith('/') ? alexandriteRoot.slice(0, -1) : alexandriteRoot;
    const rootPrefix = rootPath ? rootPath + '/' : '';
    const relativeFilePath = rootPrefix && path.startsWith(rootPrefix)
        ? path.slice(rootPrefix.length)
        : path;
    const segments = relativeFilePath.split('/').filter(segment => segment && segment !== '.');
    let container = document.getElementById('alexandrite-tree');
    let relativePath = '';
    let fileItem = null;

    for (let index = 0; index < segments.length; index += 1) {
        relativePath = relativePath ? relativePath + '/' + segments[index] : segments[index];
        const type = index === segments.length - 1 ? 'file' : 'directory';
        const selector = '.alexandrite-tree-item[data-type="' + type + '"]';
        const item = Array.from(container.querySelectorAll(selector))
            .find(candidate => candidate.dataset.path === relativePath);

        if (!item) break;
        if (type === 'file') {
            fileItem = item;
            break;
        }

        item.classList.add('expanded');
        setAlexandriteSearchScope(item.dataset.path);
        if (item.dataset.loaded === 'false') {
            await loadAlexandriteLocalFolder(item.dataset.path, item, index + 1);
        }
        container = item.querySelector(':scope > .alexandrite-tree-children-wrap');
        if (!container) break;
    }

    if (!fileItem) {
        const basename = segments[segments.length - 1];
        fileItem = Array.from(document.querySelectorAll('.alexandrite-tree-item[data-type="file"]'))
            .find(item => item.dataset.path.split('/').pop() === basename);
    }

    if (fileItem) {
        revealAlexandriteTreeItem(fileItem);
        previewAlexandriteFile(fileItem.dataset.path);
    } else {
        console.warn('Alexandrite: файл не найден в дереве', path);
    }

    alexandriteOpenOnLoad = null;
}

function revealAlexandriteTreeItem(item) {
    // Развернуть все родительские папки
    let parent = item.closest('.alexandrite-tree-children-wrap')?.closest('.alexandrite-tree-item');
    while (parent) {
        parent.classList.add('expanded');
        parent = parent.closest('.alexandrite-tree-children-wrap')?.closest('.alexandrite-tree-item');
    }

    document.querySelectorAll('.alexandrite-tree-row.active').forEach(el => el.classList.remove('active'));
    const row = item.querySelector(':scope > .alexandrite-tree-row');
    if (row) {
        row.classList.add('active');
        row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
}

function getFileIcon(name) {
    const ext = name.split('.').pop().toLowerCase();
    const map = {
        md: 'bi-file-earmark-text',
        txt: 'bi-file-earmark-text',
        py: 'bi-file-earmark-code',
        js: 'bi-file-earmark-code',
        ts: 'bi-file-earmark-code',
        html: 'bi-file-earmark-code',
        css: 'bi-file-earmark-code',
        json: 'bi-file-earmark-code',
        yaml: 'bi-file-earmark-code',
        yml: 'bi-file-earmark-code',
        jpg: 'bi-file-earmark-image',
        jpeg: 'bi-file-earmark-image',
        png: 'bi-file-earmark-image',
        gif: 'bi-file-earmark-image',
        svg: 'bi-file-earmark-image',
        webp: 'bi-file-earmark-image',
        pdf: 'bi-file-earmark-pdf',
    };
    return map[ext] || 'bi-file-earmark';
}

function isPreviewableFile(name) {
    const ext = name.split('.').pop().toLowerCase();
    const textExts = new Set([
        'md', 'txt', 'py', 'js', 'ts', 'html', 'css', 'json', 'yaml', 'yml',
        'sql', 'java', 'go', 'rs', 'cpp', 'c', 'h', 'ini', 'cfg', 'log',
        'sh', 'bash', 'zsh', 'ps1', 'xml', 'toml', 'env', 'example',
    ]);
    const imageExts = new Set(['jpg', 'jpeg', 'png', 'gif', 'svg', 'webp', 'bmp', 'ico']);
    return textExts.has(ext) || imageExts.has(ext);
}

async function openAlexandriteFile(path) {
    if (alexandriteSource === 'yandex') {
        const url = `${API_BASE}/alexandrite/yandex/download?path=${encodeURIComponent(path)}`;
        window.open(url, '_blank');
        return;
    }
    if (!alexandriteRoot) return;

    const openUrl = `${API_BASE}/alexandrite/file/open?root=${encodeURIComponent(alexandriteRoot)}&path=${encodeURIComponent(path)}`;
    try {
        await api(openUrl, { method: 'POST' });
        showToast('Файл открыт');
    } catch (e) {
        const downloadUrl = `${API_BASE}/alexandrite/file/download?root=${encodeURIComponent(alexandriteRoot)}&path=${encodeURIComponent(path)}`;
        window.open(downloadUrl, '_blank');
    }
}

function isOfficeFile(name) {
    const ext = name.split('.').pop().toLowerCase();
    return ['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'odt', 'ods', 'odp'].includes(ext);
}

function showAlexandriteCollabora(iframeUrl, path) {
    const empty = document.getElementById('alexandrite-empty');
    const preview = document.getElementById('alexandrite-preview');
    const title = document.getElementById('alexandrite-preview-title');
    const meta = document.getElementById('alexandrite-preview-meta');
    const body = document.getElementById('alexandrite-preview-body');

    empty.style.display = 'none';
    preview.style.display = 'block';
    title.textContent = path.split('/').pop();
    meta.textContent = 'Collabora Online';
    body.innerHTML = '';
    body.classList.remove('editing');

    const iframe = document.createElement('iframe');
    iframe.src = iframeUrl;
    iframe.className = 'alexandrite-collabora-frame';
    iframe.sandbox = 'allow-scripts allow-same-origin allow-popups allow-forms';
    iframe.title = path.split('/').pop();
    body.appendChild(iframe);

    hideAlexandriteEditControls();
    const deleteBtn = document.getElementById('alexandrite-delete-btn');
    if (deleteBtn) deleteBtn.style.display = '';
}

async function openAlexandriteCollabora(path) {
    if (!alexandriteRoot) return;
    const url = `${API_BASE}/alexandrite/collabora?root=${encodeURIComponent(alexandriteRoot)}&path=${encodeURIComponent(path)}`;
    try {
        const data = await api(url);
        showAlexandriteCollabora(data.url, path);
    } catch (e) {
        showToast(`Collabora недоступна: ${e.message}`, 'warning');
        openAlexandriteFile(path);
    }
}

async function previewAlexandriteFile(path) {
    if (alexandriteSource === 'local' && !alexandriteRoot) return;
    alexandriteCurrentFile = path;
    alexandriteEditMode = false;

    const empty = document.getElementById('alexandrite-empty');
    const preview = document.getElementById('alexandrite-preview');
    const title = document.getElementById('alexandrite-preview-title');
    const meta = document.getElementById('alexandrite-preview-meta');
    const body = document.getElementById('alexandrite-preview-body');

    empty.style.display = 'none';
    preview.style.display = 'block';
    title.textContent = path.split('/').pop();
    meta.textContent = 'Загрузка...';
    body.innerHTML = '';
    updateAlexandriteModeButtons();

    try {
        const url = alexandriteSource === 'yandex'
            ? `${API_BASE}/alexandrite/yandex/file?path=${encodeURIComponent(path)}`
            : `${API_BASE}/alexandrite/file?root=${encodeURIComponent(alexandriteRoot)}&path=${encodeURIComponent(path)}`;
        const data = await api(url);
        meta.textContent = data.mime_type || '';

        if (data.type === 'text') {
            alexandriteCurrentContent = data.content;
            renderAlexandritePreview();
        } else if (data.type === 'image') {
            alexandriteCurrentContent = '';
            const img = document.createElement('img');
            img.src = data.content;
            img.alt = data.name;
            img.className = 'alexandrite-image-preview';
            body.appendChild(img);
            hideAlexandriteEditControls();
        } else {
            alexandriteCurrentContent = '';
            const container = document.createElement('div');
            container.className = 'alexandrite-binary-preview';
            container.innerHTML = `<i class="bi bi-file-earmark-lock"></i><p>${escapeHtml(data.message || 'Невозможно отобразить файл')}</p>`;
            const actionBtn = document.createElement('button');
            actionBtn.type = 'button';
            actionBtn.className = 'btn btn-primary mt-3';
            if (alexandriteSource === 'local' && isOfficeFile(path)) {
                if (isLocalhost()) {
                    actionBtn.innerHTML = '<i class="bi bi-box-arrow-up-right me-2"></i>Открыть в приложении';
                    actionBtn.addEventListener('click', () => openAlexandriteFile(path));
                } else {
                    actionBtn.innerHTML = '<i class="bi bi-file-earmark-text me-2"></i>Открыть в Collabora';
                    actionBtn.addEventListener('click', () => openAlexandriteCollabora(path));
                }
            } else {
                actionBtn.innerHTML = `<i class="bi bi-box-arrow-up-right me-2"></i>${alexandriteSource === 'local' ? 'Открыть в приложении' : 'Скачать'}`;
                actionBtn.addEventListener('click', () => openAlexandriteFile(path));
            }
            container.appendChild(actionBtn);
            body.appendChild(container);
            hideAlexandriteEditControls();
        }
    } catch (e) {
        body.innerHTML = `<div class="alert alert-danger">Ошибка загрузки: ${e.message}</div>`;
    }
}

function hideAlexandriteEditControls() {
    document.getElementById('alexandrite-mode-view').style.display = 'none';
    document.getElementById('alexandrite-mode-edit').style.display = 'none';
    document.getElementById('alexandrite-save-btn').style.display = 'none';
}

function updateAlexandriteModeButtons() {
    const viewBtn = document.getElementById('alexandrite-mode-view');
    const editBtn = document.getElementById('alexandrite-mode-edit');
    const saveBtn = document.getElementById('alexandrite-save-btn');
    const deleteBtn = document.getElementById('alexandrite-delete-btn');

    if (!alexandriteCurrentFile) {
        hideAlexandriteEditControls();
        return;
    }

    const ext = alexandriteCurrentFile.split('.').pop().toLowerCase();
    const editable = alexandriteSource === 'local' && (ext === 'md' || ext === 'txt');

    if (deleteBtn) deleteBtn.style.display = alexandriteSource === 'local' ? '' : 'none';

    viewBtn.style.display = editable ? 'inline-block' : 'none';
    editBtn.style.display = editable ? 'inline-block' : 'none';
    saveBtn.style.display = alexandriteEditMode && editable ? 'inline-block' : 'none';

    viewBtn.classList.toggle('active', !alexandriteEditMode);
    editBtn.classList.toggle('active', alexandriteEditMode);
}

function renderAlexandritePreview() {
    const body = document.getElementById('alexandrite-preview-body');
    body.innerHTML = '';

    if (!alexandriteCurrentFile) return;
    const ext = alexandriteCurrentFile.split('.').pop().toLowerCase();

    if (alexandriteEditMode) {
        body.classList.add('editing');
        const textarea = document.createElement('textarea');
        textarea.className = 'form-control alexandrite-editor';
        textarea.id = 'alexandrite-editor';
        textarea.value = alexandriteCurrentContent;
        body.appendChild(textarea);
        textarea.focus();
    } else {
        body.classList.remove('editing');
    }

    if (ext === 'md' && !alexandriteEditMode) {
        const article = document.createElement('article');
        article.className = 'alexandrite-markdown';
        article.innerHTML = marked.parse(alexandriteCurrentContent);
        body.appendChild(article);
    } else {
        const pre = document.createElement('pre');
        pre.className = 'alexandrite-text-preview';
        const code = document.createElement('code');
        code.textContent = alexandriteCurrentContent;
        pre.appendChild(code);
        body.appendChild(pre);
    }
}

function setAlexandriteViewMode() {
    if (!alexandriteEditMode) return;
    alexandriteEditMode = false;
    updateAlexandriteModeButtons();
    renderAlexandritePreview();
}

function setAlexandriteEditMode() {
    if (alexandriteEditMode) return;
    alexandriteEditMode = true;
    updateAlexandriteModeButtons();
    renderAlexandritePreview();
}

async function saveAlexandriteFile() {
    if (!alexandriteCurrentFile || !alexandriteRoot) return;
    const textarea = document.getElementById('alexandrite-editor');
    if (!textarea) return;

    const content = textarea.value;
    try {
        await api(`${API_BASE}/alexandrite/file?root=${encodeURIComponent(alexandriteRoot)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: alexandriteCurrentFile, content }),
        });
        alexandriteCurrentContent = content;
        setAlexandriteViewMode();
        showToast('Файл сохранён');
    } catch (e) {
        showToast(`Ошибка сохранения: ${e.message}`, 'danger');
    }
}

async function deleteAlexandriteFile() {
    if (!alexandriteCurrentFile || !alexandriteRoot) return;
    const filePath = alexandriteCurrentFile;
    if (!(await showConfirm(`Удалить файл «${filePath.split('/').pop()}»?`))) return;

    try {
        await api(`${API_BASE}/alexandrite/file?root=${encodeURIComponent(alexandriteRoot)}&path=${encodeURIComponent(filePath)}`, {
            method: 'DELETE',
        });
        alexandriteCurrentFile = null;
        alexandriteCurrentContent = '';
        document.getElementById('alexandrite-preview').style.display = 'none';
        document.getElementById('alexandrite-empty').style.display = 'flex';
        removeAlexandriteTreeItem(filePath, 'file');
        showToast('Файл удалён');
    } catch (e) {
        showToast(`Ошибка удаления: ${e.message}`, 'danger');
    }
}

// ═══════════════════════════════════════════════════
// Контекстное меню папки
// ═══════════════════════════════════════════════════
function showAlexandriteFolderContextMenu(event, folderPath) {
    hideAlexandriteFolderContextMenu();
    hideAlexandriteFileContextMenu();
    alexandriteContextFolder = folderPath;
    const menu = document.getElementById('alexandrite-folder-context-menu');
    menu.style.display = 'block';
    menu.style.left = `${event.clientX}px`;
    menu.style.top = `${event.clientY}px`;
}

function hideAlexandriteFolderContextMenu() {
    const menu = document.getElementById('alexandrite-folder-context-menu');
    if (menu) menu.style.display = 'none';
    alexandriteContextFolder = null;
}

function showAlexandriteFileContextMenu(event, filePath) {
    hideAlexandriteFileContextMenu();
    hideAlexandriteFolderContextMenu();
    alexandriteContextFile = filePath;
    const menu = document.getElementById('alexandrite-file-context-menu');
    menu.style.display = 'block';
    menu.style.left = `${event.clientX}px`;
    menu.style.top = `${event.clientY}px`;
}

function hideAlexandriteFileContextMenu() {
    const menu = document.getElementById('alexandrite-file-context-menu');
    if (menu) menu.style.display = 'none';
    alexandriteContextFile = null;
}

// ═══════════════════════════════════════════════════
// Создание файла
// ═══════════════════════════════════════════════════
function showCreateFileModal(folderPath = '') {
    alexandriteCreateFileFolder = folderPath;
    const modal = new bootstrap.Modal(document.getElementById('alexandriteCreateFileModal'));
    document.getElementById('alexandrite-create-file-name').value = '';
    document.getElementById('alexandrite-create-file-type').value = '.md';
    modal.show();
}

async function createAlexandriteFile() {
    if (!alexandriteRoot) {
        showToast('Сначала выберите папку', 'warning');
        return;
    }
    const nameInput = document.getElementById('alexandrite-create-file-name');
    const typeSelect = document.getElementById('alexandrite-create-file-type');
    const name = nameInput.value.trim();
    if (!name) {
        showToast('Введите имя файла', 'warning');
        return;
    }

    let filename = name.endsWith('.md') || name.endsWith('.txt') ? name : name + typeSelect.value;
    if (!filename.endsWith('.md') && !filename.endsWith('.txt')) {
        showToast('Разрешены только .md и .txt файлы', 'warning');
        return;
    }

    const fullPath = alexandriteCreateFileFolder ? `${alexandriteCreateFileFolder}/${filename}` : filename;

    try {
        await api(`${API_BASE}/alexandrite/file?root=${encodeURIComponent(alexandriteRoot)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: fullPath, content: '' }),
        });
        const modalEl = document.getElementById('alexandriteCreateFileModal');
        bootstrap.Modal.getInstance(modalEl).hide();
        alexandriteCreateFileFolder = '';
        await loadAlexandriteTree();
        await previewAlexandriteFile(fullPath);
        setAlexandriteEditMode();
        showToast('Файл создан');
    } catch (e) {
        alexandriteCreateFileFolder = '';
        showToast(`Ошибка создания: ${e.message}`, 'danger');
    }
}

// ═══════════════════════════════════════════════════
// Создание папки
// ═══════════════════════════════════════════════════
function showCreateFolderModal(parentPath = '') {
    alexandriteCreateFolderParent = parentPath;
    const modal = new bootstrap.Modal(document.getElementById('alexandriteCreateFolderModal'));
    document.getElementById('alexandrite-create-folder-name').value = '';
    modal.show();
}

async function createAlexandriteFolder() {
    if (!alexandriteRoot) {
        showToast('Сначала выберите папку', 'warning');
        return;
    }
    const nameInput = document.getElementById('alexandrite-create-folder-name');
    const name = nameInput.value.trim();
    if (!name) {
        showToast('Введите имя папки', 'warning');
        return;
    }

    const fullPath = alexandriteCreateFolderParent ? `${alexandriteCreateFolderParent}/${name}` : name;

    try {
        await api(`${API_BASE}/alexandrite/directory?root=${encodeURIComponent(alexandriteRoot)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: fullPath }),
        });
        const modalEl = document.getElementById('alexandriteCreateFolderModal');
        bootstrap.Modal.getInstance(modalEl).hide();
        alexandriteCreateFolderParent = '';
        await loadAlexandriteTree();
        showToast('Папка создана');
    } catch (e) {
        alexandriteCreateFolderParent = '';
        showToast(`Ошибка создания папки: ${e.message}`, 'danger');
    }
}

async function renameAlexandriteFolder(folderPath) {
    if (!alexandriteRoot || !folderPath) return;
    const currentName = folderPath.split('/').pop();
    const newName = await showPrompt('Новое имя папки:', currentName);
    if (!newName || newName.trim() === currentName) return;

    try {
        await api(`${API_BASE}/alexandrite/directory?root=${encodeURIComponent(alexandriteRoot)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: folderPath, new_name: newName.trim() }),
        });
        await loadAlexandriteTree();
        showToast('Папка переименована');
    } catch (e) {
        showToast(`Ошибка переименования: ${e.message}`, 'danger');
    }
}

function getExpandedAlexandritePaths() {
    const paths = [];
    document.querySelectorAll('.alexandrite-tree-item.expanded').forEach(item => {
        if (item.dataset.path) paths.push(item.dataset.path);
    });
    return paths;
}

function expandAlexandritePaths(paths) {
    document.querySelectorAll('.alexandrite-tree-item').forEach(item => {
        if (item.dataset.path && paths.includes(item.dataset.path)) {
            item.classList.add('expanded');
        }
    });
}

function removeAlexandriteTreeItem(itemPath, itemType) {
    const expanded = getExpandedAlexandritePaths();
    let item = null;
    document.querySelectorAll(`.alexandrite-tree-item[data-type="${itemType}"]`).forEach(el => {
        if (el.dataset.path === itemPath) item = el;
    });
    if (item) {
        const parentFolder = itemType === 'file'
            ? item.closest('.alexandrite-tree-children-wrap')?.closest('.alexandrite-tree-item')
            : null;
        item.remove();
        if (parentFolder) updateAlexandriteFolderFileCount(parentFolder);
        expandAlexandritePaths(expanded);
    } else {
        loadAlexandriteTree().then(() => expandAlexandritePaths(expanded));
    }
}

async function deleteAlexandriteFolder(folderPath) {
    if (!alexandriteRoot || !folderPath) return;
    const name = folderPath.split('/').pop();
    if (!(await showConfirm(`Удалить папку «${name}» и всё её содержимое?`))) return;

    try {
        await api(`${API_BASE}/alexandrite/directory?root=${encodeURIComponent(alexandriteRoot)}&path=${encodeURIComponent(folderPath)}`, {
            method: 'DELETE',
        });
        removeAlexandriteTreeItem(folderPath, 'directory');
        showToast('Папка удалена');
    } catch (e) {
        showToast(`Ошибка удаления: ${e.message}`, 'danger');
    }
}

async function renameAlexandriteFile(filePath) {
    if (!alexandriteRoot || !filePath) return;
    const currentName = filePath.split('/').pop();
    const newName = await showPrompt('Новое имя файла:', currentName);
    if (!newName || newName.trim() === currentName) return;

    try {
        await api(`${API_BASE}/alexandrite/file?root=${encodeURIComponent(alexandriteRoot)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: filePath, new_name: newName.trim() }),
        });
        if (alexandriteCurrentFile === filePath) {
            alexandriteCurrentFile = null;
            alexandriteCurrentContent = '';
            document.getElementById('alexandrite-preview').style.display = 'none';
            document.getElementById('alexandrite-empty').style.display = 'flex';
        }
        await loadAlexandriteTree();
        showToast('Файл переименован');
    } catch (e) {
        showToast(`Ошибка переименования: ${e.message}`, 'danger');
    }
}

async function deleteAlexandriteFileFromContext(filePath) {
    if (!filePath) return;
    const name = filePath.split('/').pop();
    if (!(await showConfirm(`Удалить файл «${name}»?`))) return;

    try {
        await api(`${API_BASE}/alexandrite/file?root=${encodeURIComponent(alexandriteRoot)}&path=${encodeURIComponent(filePath)}`, {
            method: 'DELETE',
        });
        if (alexandriteCurrentFile === filePath) {
            alexandriteCurrentFile = null;
            alexandriteCurrentContent = '';
            document.getElementById('alexandrite-preview').style.display = 'none';
            document.getElementById('alexandrite-empty').style.display = 'flex';
        }
        removeAlexandriteTreeItem(filePath, 'file');
        showToast('Файл удалён');
    } catch (e) {
        showToast(`Ошибка удаления: ${e.message}`, 'danger');
    }
}

// ═══════════════════════════════════════════════════
// Файловый браузер для выбора корневой папки
// ═══════════════════════════════════════════════════
async function showAlexandriteRootModal() {
    const modal = new bootstrap.Modal(document.getElementById('alexandriteRootModal'));
    // Начинаем с корня файловой системы, чтобы можно было выбрать любую папку
    alexandriteBrowseCurrent = '/';
    await loadAlexandriteBrowse(alexandriteBrowseCurrent);
    modal.show();
}

async function loadAlexandriteBrowse(path) {
    const list = document.getElementById('alexandrite-browser-list');
    const currentInput = document.getElementById('alexandrite-browser-current');
    const upBtn = document.getElementById('alexandrite-browser-up');
    list.innerHTML = '<div class="text-muted small text-center py-3">Загрузка...</div>';

    try {
        const url = `${API_BASE}/alexandrite/browse${path ? '?path=' + encodeURIComponent(path) : ''}`;
        const data = await api(url);
        alexandriteBrowseCurrent = data.current;
        currentInput.value = data.current;
        upBtn.disabled = !data.parent;
        upBtn.dataset.parent = data.parent || '';

        if (!data.items.length) {
            list.innerHTML = '<div class="text-muted small text-center py-3">Нет доступных папок</div>';
            return;
        }

        const ul = document.createElement('ul');
        ul.className = 'list-group list-group-flush alexandrite-browser-items';

        data.items.forEach(item => {
            const li = document.createElement('li');
            li.className = 'list-group-item alexandrite-browser-item d-flex justify-content-between align-items-center';

            const nameSpan = document.createElement('span');
            nameSpan.className = 'alexandrite-browser-name';
            nameSpan.innerHTML = `<i class="bi bi-folder-fill me-2"></i><span>${escapeHtml(item.name)}</span>`;
            nameSpan.addEventListener('click', () => enterAlexandriteBrowseDir(item.path));

            const selectBtn = document.createElement('button');
            selectBtn.type = 'button';
            selectBtn.className = 'btn btn-sm btn-outline-primary';
            selectBtn.textContent = 'Подпапки';
            selectBtn.addEventListener('click', () => enterAlexandriteBrowseDir(item.path));

            li.appendChild(nameSpan);
            li.appendChild(selectBtn);
            ul.appendChild(li);
        });

        list.innerHTML = '';
        list.appendChild(ul);
    } catch (e) {
        list.innerHTML = `<div class="alert alert-danger m-2">Ошибка загрузки: ${escapeHtml(e.message)}</div>`;
    }
}

function enterAlexandriteBrowseDir(path) {
    loadAlexandriteBrowse(path);
}

function selectAlexandriteBrowseCurrent() {
    setAlexandriteRoot(alexandriteBrowseCurrent);
}

function goAlexandriteBrowseUp() {
    const upBtn = document.getElementById('alexandrite-browser-up');
    const parent = upBtn.dataset.parent;
    if (parent) {
        loadAlexandriteBrowse(parent);
    }
}

// ═══════════════════════════════════════════════════
// Toast-уведомления
// ═══════════════════════════════════════════════════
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

function applyAlexandriteTheme() {
    const layout = document.querySelector('.alexandrite-layout');
    if (!layout) return;
    layout.classList.toggle('alexandrite-day', alexandriteDayMode);
    const icon = document.getElementById('alexandrite-theme-icon');
    if (icon) {
        icon.className = alexandriteDayMode ? 'bi bi-moon' : 'bi bi-sun';
    }
    const btn = document.getElementById('alexandrite-theme-btn');
    if (btn) {
        btn.title = alexandriteDayMode ? 'Тёмная тема' : 'Светлая тема';
    }
}

function toggleAlexandriteTheme() {
    alexandriteDayMode = !alexandriteDayMode;
    localStorage.setItem('alexandrite_day_mode', alexandriteDayMode ? '1' : '0');
    applyAlexandriteTheme();
}

document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('alexandrite-tree')) {
        [
            ['alexandrite-search-name-form', 'name', 'alexandrite-search-name-input'],
            ['alexandrite-search-content-form', 'content', 'alexandrite-search-content-input'],
        ].forEach(([formId, mode, inputId]) => {
            const form = document.getElementById(formId);
            const input = document.getElementById(inputId);
            if (!form || !input) return;
            const clearButton = form.querySelector('.alexandrite-search-clear');
            const updateClearButton = () => {
                if (clearButton) clearButton.hidden = !input.value;
            };
            input.addEventListener('input', () => {
                updateClearButton();
                if (!input.value.trim()) invalidateAlexandriteSearch();
            });
            clearButton?.addEventListener('click', () => {
                input.value = '';
                updateClearButton();
                invalidateAlexandriteSearch();
                input.focus();
            });
            updateClearButton();
            form.addEventListener('submit', event => {
                event.preventDefault();
                searchAlexandriteFiles(mode, input);
            });
        });

        const savedDayMode = localStorage.getItem('alexandrite_day_mode');
        if (savedDayMode === '1') {
            alexandriteDayMode = true;
            applyAlexandriteTheme();
        }

        const savedSource = localStorage.getItem('alexandrite_source');
        if (savedSource === 'yandex') {
            setAlexandriteSource('yandex');
        } else {
            setAlexandriteSource('local');
        }

        const params = new URLSearchParams(window.location.search);
        const rootParam = params.get('root');
        const openPath = params.get('open');
        if (openPath) {
            alexandriteOpenOnLoad = openPath;
        }

        if (alexandriteSource === 'local') {
            if (rootParam) {
                // Внешняя ссылка на конкретную папку (например, из хранилища проекта)
                alexandriteRoot = rootParam;
                localStorage.setItem('alexandrite_root', rootParam);
                document.getElementById('alexandrite-current-root').textContent = rootParam;
                loadAlexandriteTree();
            } else {
                const saved = localStorage.getItem('alexandrite_root');
                if (saved) {
                    alexandriteRoot = saved;
                    document.getElementById('alexandrite-current-root').textContent = saved;
                    loadAlexandriteTree();
                } else {
                    loadAlexandriteRoots();
                }
            }
        }

        // Обработчики контекстного меню папки
        const folderMenu = document.getElementById('alexandrite-folder-context-menu');
        if (folderMenu) {
            folderMenu.addEventListener('click', (e) => {
                const item = e.target.closest('.sidebar-context-item');
                if (!item) return;
                const action = item.dataset.action;
                const folder = alexandriteContextFolder;
                hideAlexandriteFolderContextMenu();
                if (action === 'add-file' && folder) {
                    showCreateFileModal(folder);
                } else if (action === 'add-folder' && folder) {
                    showCreateFolderModal(folder);
                } else if (action === 'rename' && folder) {
                    renameAlexandriteFolder(folder);
                } else if (action === 'delete' && folder) {
                    deleteAlexandriteFolder(folder);
                }
            });
        }

        const fileMenu = document.getElementById('alexandrite-file-context-menu');
        if (fileMenu) {
            fileMenu.addEventListener('click', (e) => {
                const item = e.target.closest('.sidebar-context-item');
                if (!item) return;
                const action = item.dataset.action;
                const file = alexandriteContextFile;
                hideAlexandriteFileContextMenu();
                if (action === 'rename' && file) {
                    renameAlexandriteFile(file);
                } else if (action === 'delete' && file) {
                    deleteAlexandriteFileFromContext(file);
                }
            });
        }

        document.addEventListener('click', (e) => {
            if (!e.target.closest('#alexandrite-folder-context-menu')) {
                hideAlexandriteFolderContextMenu();
            }
            if (!e.target.closest('#alexandrite-file-context-menu')) {
                hideAlexandriteFileContextMenu();
            }
        });
        document.addEventListener('scroll', () => {
            hideAlexandriteFolderContextMenu();
            hideAlexandriteFileContextMenu();
        }, true);
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                hideAlexandriteFolderContextMenu();
                hideAlexandriteFileContextMenu();
            }
        });
    }
});
