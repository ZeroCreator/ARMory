const companyLogoLink = document.getElementById('company-logo-link');
const companyLogoInput = document.getElementById('company-logo-input');
const companyLogoMenu = document.getElementById('company-logo-context-menu');
const companyLogoMenuItem = document.getElementById('company-logo-menu-item');
const companyLogoRestoreItem = document.getElementById('company-logo-restore-item');

if (companyLogoLink && companyLogoInput && companyLogoMenu && companyLogoMenuItem && companyLogoRestoreItem) {
    const closeCompanyLogoMenu = () => {
        companyLogoMenu.hidden = true;
    };

    companyLogoLink.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        companyLogoMenu.hidden = false;
        const logoBounds = companyLogoLink.getBoundingClientRect();
        const menuBounds = companyLogoMenu.getBoundingClientRect();
        const requestedX = event.clientX || logoBounds.left;
        const requestedY = event.clientY || logoBounds.bottom;
        companyLogoMenu.style.left = `${Math.max(8, Math.min(requestedX, window.innerWidth - menuBounds.width - 8))}px`;
        companyLogoMenu.style.top = `${Math.max(8, Math.min(requestedY, window.innerHeight - menuBounds.height - 8))}px`;
        companyLogoMenuItem.focus();
    });

    companyLogoMenuItem.addEventListener('click', () => {
        closeCompanyLogoMenu();
        companyLogoInput.click();
    });

    companyLogoRestoreItem.addEventListener('click', async () => {
        closeCompanyLogoMenu();
        companyLogoRestoreItem.disabled = true;

        try {
            const response = await fetch('/api/branding/company-logo', { method: 'DELETE' });
            if (!response.ok) {
                const result = await response.json().catch(() => ({}));
                throw new Error(result.detail || `HTTP ${response.status}`);
            }
            window.location.reload();
        } catch (error) {
            showToast(`Не удалось восстановить логотип ARMory: ${error.message}`, 'danger');
        } finally {
            companyLogoRestoreItem.disabled = false;
        }
    });

    document.addEventListener('pointerdown', (event) => {
        if (!companyLogoMenu.hidden && !companyLogoMenu.contains(event.target) && !companyLogoLink.contains(event.target)) {
            closeCompanyLogoMenu();
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !companyLogoMenu.hidden) {
            closeCompanyLogoMenu();
            companyLogoLink.focus();
        }
    });

    companyLogoInput.addEventListener('change', async () => {
        const [file] = companyLogoInput.files;
        if (!file) return;

        const formData = new FormData();
        formData.append('file', file);
        companyLogoMenuItem.disabled = true;

        try {
            const response = await fetch('/api/branding/company-logo', {
                method: 'POST',
                body: formData,
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(result.detail || `HTTP ${response.status}`);
            }

            let image = companyLogoLink.querySelector('img');
            if (!image) {
                image = document.createElement('img');
                image.className = 'company-logo-image';
                companyLogoLink.replaceChildren(image);
            }
            image.src = result.url;
            image.alt = 'Логотип компании';
            showToast('Логотип компании сохранён');
        } catch (error) {
            showToast(`Не удалось загрузить логотип компании: ${error.message}`, 'danger');
        } finally {
            companyLogoMenuItem.disabled = false;
            companyLogoInput.value = '';
        }
    });
}
