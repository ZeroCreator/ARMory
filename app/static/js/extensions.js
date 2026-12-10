document.addEventListener('DOMContentLoaded', () => {
    const connectForm = document.getElementById('connect-extension-form');
    connectForm?.addEventListener('submit', async event => {
        event.preventDefault();
        const button = document.getElementById('connect-extension-button');
        const log = document.getElementById('connection-log');
        const body = Object.fromEntries(new FormData(connectForm).entries());
        button.disabled = true;
        log.textContent = 'Проверка параметров подключения…\n';
        try {
            const response = await fetch('/api/extensions/connect', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(body),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.detail || `HTTP ${response.status}`);
            log.textContent = `${result.logs.join('\n')}\nГотово: всё прошло нормально.`;
            setTimeout(() => window.location.reload(), 1200);
        } catch (error) {
            log.textContent += `Ошибка: ${error.message}\n`;
            button.disabled = false;
        }
    });

    document.querySelectorAll('.extension-toggle').forEach(toggle => {
        toggle.addEventListener('change', async () => {
            const card = toggle.closest('[data-extension-id]');
            toggle.disabled = true;
            try {
                const response = await fetch(`/api/extensions/${card.dataset.extensionId}`, {
                    method: 'PATCH',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({enabled: toggle.checked}),
                });
                if (!response.ok) throw new Error((await response.json()).detail || `HTTP ${response.status}`);
                window.location.reload();
            } catch (error) {
                toggle.checked = !toggle.checked;
                toggle.disabled = false;
                showToast(`Не удалось изменить подключение: ${error.message}`, 'danger');
            }
        });
    });

    const editModal = document.getElementById('edit-extension-modal');
    const editForm = document.getElementById('edit-extension-form');
    const editSaveButton = document.getElementById('edit-extension-save');
    let editingExtensionId = null;

    document.querySelectorAll('.extension-edit').forEach(button => {
        button.addEventListener('click', () => {
            const card = button.closest('[data-extension-id]');
            editingExtensionId = card.dataset.extensionId;
            editForm.elements.name.value = card.dataset.extensionName;
            editForm.elements.url.value = card.dataset.extensionUrl;
            editForm.elements.health_url.value = card.dataset.extensionHealthUrl;
            editForm.elements.icon.value = card.dataset.extensionIcon;
            editForm.elements.description.value = card.dataset.extensionDescription;
            bootstrap.Modal.getOrCreateInstance(editModal).show();
        });
    });

    document.querySelectorAll('.extension-delete').forEach(button => {
        button.addEventListener('click', async () => {
            const card = button.closest('[data-extension-id]');
            if (!await showConfirm(`Удалить приложение «${card.dataset.extensionName}»?`, 'Удаление')) return;
            button.disabled = true;
            try {
                const response = await fetch(`/api/extensions/${card.dataset.extensionId}`, {method: 'DELETE'});
                if (!response.ok) throw new Error((await response.json()).detail || `HTTP ${response.status}`);
                window.location.reload();
            } catch (error) {
                showToast(error.message, 'danger');
                button.disabled = false;
            }
        });
    });

    editForm?.addEventListener('submit', async event => {
        event.preventDefault();
        if (!editingExtensionId) return;
        editSaveButton.disabled = true;
        try {
            const body = Object.fromEntries(new FormData(editForm).entries());
            const response = await fetch(`/api/extensions/${editingExtensionId}`, {
                method: 'PATCH',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(body),
            });
            if (!response.ok) throw new Error((await response.json()).detail || `HTTP ${response.status}`);
            bootstrap.Modal.getInstance(editModal)?.hide();
            window.location.reload();
        } catch (error) {
            showToast(`Не удалось изменить подключение: ${error.message}`, 'danger');
            editSaveButton.disabled = false;
        }
    });

    const form = document.getElementById('deploy-extension-form');
    form?.addEventListener('submit', async event => {
        event.preventDefault();
        const button = document.getElementById('deploy-extension-button');
        const log = document.getElementById('deployment-log');
        const body = Object.fromEntries(new FormData(form).entries());
        button.disabled = true;
        log.textContent = 'Создание операции подключения…\n';
        try {
            const response = await fetch('/api/extensions/deploy', {
                method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
            });
            if (!response.ok) throw new Error((await response.json()).detail || `HTTP ${response.status}`);
            const {job_id: jobId} = await response.json();
            const events = new EventSource(`/api/extensions/jobs/${jobId}/events`);
            events.onmessage = message => {
                log.textContent += `${JSON.parse(message.data).message}\n`;
                log.scrollTop = log.scrollHeight;
            };
            events.addEventListener('done', message => {
                const {status} = JSON.parse(message.data);
                events.close();
                button.disabled = false;
                if (status === 'complete') setTimeout(() => window.location.reload(), 1200);
            });
            events.onerror = () => { events.close(); button.disabled = false; };
        } catch (error) {
            log.textContent += `Ошибка: ${error.message}\n`;
            button.disabled = false;
        }
    });
});
