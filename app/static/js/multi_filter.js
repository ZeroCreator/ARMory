const multiFilterStates = new WeakMap();
const filterClearButtons = new WeakMap();

function getFilterElement(target) {
    return typeof target === 'string' ? document.getElementById(target) : target;
}

function getFilterValues(target) {
    const select = getFilterElement(target);
    if (!select) return [];

    const state = multiFilterStates.get(select);
    if (state) {
        return Array.from(state.menu.querySelectorAll('input:checked')).map(input => input.value);
    }

    if (select.tagName !== 'SELECT') return select.value ? [select.value] : [];
    return Array.from(select.selectedOptions || [])
        .map(option => option.value)
        .filter(Boolean);
}

function setFilterValues(target, values) {
    const select = getFilterElement(target);
    if (!select) return;

    const selected = new Set((Array.isArray(values) ? values : [values])
        .filter(value => value !== null && value !== undefined && String(value) !== '')
        .map(String));
    if (select.tagName !== 'SELECT') {
        select.value = selected.values().next().value || '';
        updateFilterClearButton(select);
        return;
    }

    Array.from(select.options).forEach(option => {
        option.selected = selected.has(option.value);
    });

    const state = multiFilterStates.get(select);
    if (state) {
        state.menu.querySelectorAll('input[type="checkbox"]').forEach(input => {
            input.checked = selected.has(input.value);
        });
        updateMultiFilterButton(state);
    }
    updateFilterClearButton(select);
}

function clearFilterValues(target) {
    const element = getFilterElement(target);
    if (element?.hasAttribute('data-date-filter-value')) {
        clearDateFilterControl(element, false);
        return;
    }
    setFilterValues(target, []);
    if (element && element.tagName !== 'SELECT') {
        element.value = '';
        updateFilterClearButton(element);
    }
}

function appendFilterValues(params, key, target) {
    getFilterValues(target).forEach(value => params.append(key, value));
}

function setFilterOptions(target, items, defaultLabel = 'Все') {
    const select = getFilterElement(target);
    if (!select) return;

    const previousValues = getFilterValues(select);
    const normalizedItems = (items || []).map(item => ({
        value: String(item.value ?? ''),
        label: String(item.label ?? item.value ?? ''),
    }));
    const defaultOption = document.createElement('option');
    defaultOption.value = '';
    defaultOption.textContent = defaultLabel;
    select.replaceChildren(defaultOption);
    normalizedItems.forEach(item => {
        const option = document.createElement('option');
        option.value = item.value;
        option.textContent = item.label;
        select.appendChild(option);
    });

    const availableValues = new Set(normalizedItems.map(item => item.value));
    setFilterValues(select, previousValues.filter(value => availableValues.has(String(value))));
    if (select.hasAttribute('data-multi-filter')) {
        initMultiFilter(select);
        const state = multiFilterStates.get(select);
        state.defaultLabel = defaultLabel;
        renderMultiFilterOptions(state);
    } else {
        select.value = previousValues.find(value => availableValues.has(String(value))) || '';
    }
}

function initMultiFilter(target) {
    const select = getFilterElement(target);
    if (!select || select.tagName !== 'SELECT' || !select.hasAttribute('data-multi-filter')) return;

    let state = multiFilterStates.get(select);
    if (state) {
        renderMultiFilterOptions(state);
        return state;
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'multi-filter-control';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `form-select multi-filter-button${select.classList.contains('form-select-sm') ? ' form-select-sm' : ''}`;
    button.id = `${select.id}-button`;
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    const menu = document.createElement('div');
    menu.className = 'multi-filter-menu';
    menu.hidden = true;
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-multiselectable', 'true');

    select.classList.add('multi-filter-source');
    select.multiple = true;
    select.setAttribute('aria-hidden', 'true');
    select.tabIndex = -1;
    select.parentNode.insertBefore(wrapper, select);
    wrapper.append(select, button, menu);

    const label = document.querySelector(`label[for="${CSS.escape(select.id)}"]`);
    if (label) label.htmlFor = button.id;

    state = {
        select,
        wrapper,
        button,
        menu,
        defaultLabel: select.options[0]?.textContent || select.dataset.multiFilterDefault || 'Все',
    };
    multiFilterStates.set(select, state);

    button.addEventListener('click', event => {
        event.stopPropagation();
        const isHidden = menu.hidden;
        document.querySelectorAll('.multi-filter-menu:not([hidden])').forEach(openMenu => {
            openMenu.hidden = true;
            openMenu.previousElementSibling?.setAttribute('aria-expanded', 'false');
        });
        menu.hidden = !isHidden;
        button.setAttribute('aria-expanded', String(isHidden));
    });
    menu.addEventListener('click', event => event.stopPropagation());
    renderMultiFilterOptions(state);
    updateMultiFilterButton(state);
    return state;
}

function renderMultiFilterOptions(state) {
    const selected = new Set(getFilterValues(state.select));
    state.menu.replaceChildren();
    Array.from(state.select.options)
        .filter(option => option.value !== '')
        .forEach((option, index) => {
            const id = `${state.select.id}-option-${index}`;
            const label = document.createElement('label');
            label.className = 'form-check multi-filter-option';
            label.htmlFor = id;
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.className = 'form-check-input';
            input.id = id;
            input.value = option.value;
            input.checked = selected.has(option.value);
            input.addEventListener('change', () => {
                option.selected = input.checked;
                updateMultiFilterButton(state);
                state.select.dispatchEvent(new Event('change', { bubbles: true }));
            });
            const text = document.createElement('span');
            text.className = 'multi-filter-option-label';
            text.textContent = option.textContent;
            label.append(input, text);
            state.menu.appendChild(label);
        });
    updateMultiFilterButton(state);
}

function updateMultiFilterButton(state) {
    const labels = Array.from(state.select.selectedOptions || [])
        .filter(option => option.value !== '')
        .map(option => option.textContent);
    state.button.textContent = labels.length ? labels.join(', ') : state.defaultLabel;
    state.button.title = state.button.textContent;
}

document.addEventListener('click', () => {
    document.querySelectorAll('.multi-filter-menu:not([hidden])').forEach(menu => {
        menu.hidden = true;
        menu.previousElementSibling?.setAttribute('aria-expanded', 'false');
    });
});

document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    document.querySelectorAll('.multi-filter-menu:not([hidden])').forEach(menu => {
        menu.hidden = true;
        menu.previousElementSibling?.setAttribute('aria-expanded', 'false');
    });
});

document.querySelectorAll('[data-multi-filter]').forEach(initMultiFilter);

function dateFilterIsoValue(date) {
    const pad = value => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dateFilterDisplayValue(date) {
    const pad = value => String(value).padStart(2, '0');
    return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}

function parseDateFilterDisplay(value) {
    const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec((value || '').trim());
    if (!match) return null;
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
}

function parseDateFilterIso(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (date.getFullYear() !== Number(match[1])
        || date.getMonth() !== Number(match[2]) - 1
        || date.getDate() !== Number(match[3])) return null;
    return date;
}

function clearDateFilterControl(valueInput, dispatchChange = true) {
    const wrapper = valueInput.closest('[data-date-filter-control]');
    const display = wrapper?.querySelector('[data-date-filter-display]');
    valueInput.value = '';
    if (display) {
        display.dateFilterPicker?.setDate({ clear: true });
        display.value = '';
        updateFilterClearButton(display);
    }
    if (dispatchChange) valueInput.dispatchEvent(new Event('change', { bubbles: true }));
}

function initDateFilterControls() {
    if (typeof Datepicker === 'undefined') return;
    document.querySelectorAll('[data-date-filter-control]').forEach(wrapper => {
        const display = wrapper.querySelector('[data-date-filter-display]');
        const value = wrapper.querySelector('[data-date-filter-value]');
        const toggle = wrapper.querySelector('[data-date-filter-toggle]');
        if (!display || !value || display.dataset.dateFilterInitialized === 'true') return;

        const picker = new Datepicker(display, {
            language: 'ru',
            format: 'dd.mm.yyyy',
            todayHighlight: true,
            autohide: true,
            updateOnBlur: false,
            weekStart: 1,
            clearButton: false,
        });
        display.dateFilterPicker = picker;
        let settingDateFromInput = false;
        const initialDate = parseDateFilterIso(value.value);
        if (initialDate) picker.setDate(initialDate);

        display.addEventListener('changeDate', event => {
            const date = event.detail?.date;
            if (settingDateFromInput || !(date instanceof Date) || Number.isNaN(date.getTime())) return;
            value.value = dateFilterIsoValue(date);
            updateFilterClearButton(display);
            value.dispatchEvent(new Event('change', { bubbles: true }));
        });
        display.addEventListener('change', () => {
            const enteredValue = display.value.trim();
            if (!enteredValue) {
                clearDateFilterControl(value);
                return;
            }
            const date = parseDateFilterDisplay(enteredValue);
            if (!date) {
                display.value = parseDateFilterIso(value.value)
                    ? dateFilterDisplayValue(parseDateFilterIso(value.value))
                    : '';
                updateFilterClearButton(display);
                return;
            }
            const isoValue = dateFilterIsoValue(date);
            if (value.value === isoValue) {
                display.value = dateFilterDisplayValue(date);
                updateFilterClearButton(display);
                return;
            }
            settingDateFromInput = true;
            picker.setDate(date);
            settingDateFromInput = false;
            display.value = dateFilterDisplayValue(date);
            value.value = isoValue;
            updateFilterClearButton(display);
            value.dispatchEvent(new Event('change', { bubbles: true }));
        });
        display.addEventListener('click', () => picker.show());
        toggle?.addEventListener('click', () => picker.show());
        display.dataset.dateFilterInitialized = 'true';
    });
}

function getFilterClearControls() {
    const selector = [
        '.kanban-filter-sidebar input:not([type="hidden"]):not([type="file"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]),',
        '.kanban-filters input:not([type="hidden"]):not([type="file"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]),',
        '.kanban-filter-sidebar select[data-multi-filter],',
        '.kanban-filters select[data-multi-filter]'
    ].join(' ');
    return document.querySelectorAll(selector);
}

function updateFilterClearButton(control) {
    const button = filterClearButtons.get(control);
    if (!button) return;
    const hasValue = control.tagName === 'SELECT'
        ? getFilterValues(control).length > 0
        : control.type === 'checkbox'
            ? control.checked
            : Boolean(control.value);
    button.hidden = !hasValue;
}

function updateFilterClearButtons() {
    getFilterClearControls().forEach(updateFilterClearButton);
}

function createFilterClearButton(control) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'filter-clear-button';
    button.setAttribute('aria-label', 'Очистить значение фильтра');
    button.title = 'Очистить значение фильтра';
    button.innerHTML = '<i class="bi bi-x-lg" aria-hidden="true"></i>';
    button.addEventListener('click', () => {
        if (control.hasAttribute('data-date-filter-display')) {
            const valueInput = control.closest('[data-date-filter-control]')?.querySelector('[data-date-filter-value]');
            if (valueInput) clearDateFilterControl(valueInput);
            return;
        }
        if (control.tagName === 'SELECT') {
            clearFilterValues(control);
            control.dispatchEvent(new Event('change', { bubbles: true }));
            return;
        }

        if (control.type === 'checkbox') {
            control.checked = false;
            control.dispatchEvent(new Event('change', { bubbles: true }));
            return;
        }

        control.value = '';
        const eventName = ['search', 'text', 'email', 'url', 'tel'].includes(control.type)
            ? 'input'
            : 'change';
        control.dispatchEvent(new Event(eventName, { bubbles: true }));
    });
    return button;
}

function initFilterClearButtons() {
    getFilterClearControls().forEach(control => {
        if (control.dataset.filterClearInitialized === 'true') return;

        const button = createFilterClearButton(control);
        if (control.tagName === 'SELECT') {
            const state = multiFilterStates.get(control);
            if (!state) return;
            state.wrapper.classList.add('filter-clear-enabled');
            state.wrapper.append(button);
        } else if (control.hasAttribute('data-date-filter-display')) {
            const wrapper = control.closest('[data-date-filter-control]');
            if (!wrapper) return;
            wrapper.classList.add('filter-clear-control', 'filter-clear-date-control');
            wrapper.append(button);
        } else if (control.type === 'checkbox') {
            const wrapper = control.closest('.form-check');
            if (!wrapper) return;
            wrapper.classList.add('filter-clear-checkbox-control');
            wrapper.append(button);
        } else {
            const wrapper = document.createElement('div');
            wrapper.className = `filter-clear-control${control.type === 'date' ? ' filter-clear-date-control' : ''}`;
            control.parentNode.insertBefore(wrapper, control);
            wrapper.append(control, button);
        }

        filterClearButtons.set(control, button);
        control.addEventListener('input', () => updateFilterClearButton(control));
        control.addEventListener('change', () => updateFilterClearButton(control));
        updateFilterClearButton(control);
        control.dataset.filterClearInitialized = 'true';
    });
}

initDateFilterControls();
initFilterClearButtons();
