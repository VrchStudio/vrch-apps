// Shared CSS filter utilities for image viewers (v1/v2).
// Applies filters to #imageWrapper by default and persists per-page storage key.

(function(global){
    const defaultFilterValues = {
        blur: 0,
        brightness: 1,
        contrast: 1,
        hueRotate: 0,
        invert: 0,
        saturate: 1,
        sepia: 0,
        opacity: 1
    };
    let currentFilterValues = { ...defaultFilterValues };
    let filterStorageKey = 'image-websocket-viewer';

    function setFilterStorageKey(key){
        filterStorageKey = key || 'image-websocket-viewer';
    }

    function buildCssFilterString(values) {
        const parts = [];
        if (values.blur > 0) parts.push(`blur(${values.blur}px)`);
        if (values.brightness !== 1) parts.push(`brightness(${Math.round(values.brightness * 100)}%)`);
        if (values.contrast !== 1) parts.push(`contrast(${Math.round(values.contrast * 100)}%)`);
        if (values.hueRotate !== 0) parts.push(`hue-rotate(${Math.round(values.hueRotate)}deg)`);
        if (values.invert > 0) parts.push(`invert(${Math.round(values.invert * 100)}%)`);
        if (values.saturate !== 1) parts.push(`saturate(${Math.round(values.saturate * 100)}%)`);
        if (values.sepia > 0) parts.push(`sepia(${Math.round(values.sepia * 100)}%)`);
        if (values.opacity !== 1) parts.push(`opacity(${Math.round(values.opacity * 100)}%)`);
        return parts.length ? parts.join(' ') : 'none';
    }

    function applyCssFilters(values = currentFilterValues) {
        const css = buildCssFilterString(values);
        const wrapper = document.getElementById('imageWrapper');
        if (wrapper) {
            // Filters are general image presentation controls. They apply after
            // either the legacy effect or Scene visual has rendered.
            wrapper.style.filter = css;
        }
    }

    function syncFiltersUI(values = currentFilterValues) {
        const map = [
            ['filterOpacity',       Math.round(((values.opacity ?? 1) * 100)),    v => `${v}%`],
            ['filterBrightness',    Math.round(values.brightness * 100),          v => `${v}%`],
            ['filterContrast',      Math.round(values.contrast * 100),            v => `${v}%`],
            ['filterSaturate',      Math.round(values.saturate * 100),            v => `${v}%`],
            ['filterHueRotate',     values.hueRotate,                              v => `${v}°`],
            ['filterInvert',        Math.round(values.invert * 100),               v => `${v}%`],
            ['filterSepia',         Math.round(values.sepia * 100),                v => `${v}%`],
            ['filterBlur',          values.blur,                                   v => `${v}px`],
        ];
        map.forEach(([id, val, fmt]) => {
            const input = document.getElementById(id);
            const span = document.getElementById(id + 'Value');
            if (input) {
                input.value = val;
                if (global.VrchPagesVisualFoundation && typeof global.VrchPagesVisualFoundation.syncRangeProgress === 'function') {
                    global.VrchPagesVisualFoundation.syncRangeProgress(input);
                }
            }
            if (span) span.textContent = fmt(val);
        });
    }

    function persistFilters(key = filterStorageKey, values = currentFilterValues) {
        try { localStorage.setItem(`${key}-CssFilters`, JSON.stringify(values)); } catch(e) { /* ignore */ }
    }

    function readFiltersFromUI(pageMode) {
        const key = pageMode || filterStorageKey;
        const get = id => document.getElementById(id);
        if (!get('filterBlur')) return;
        const opacity = (parseInt(get('filterOpacity').value) || 100) / 100;
        const brightness = (parseInt(get('filterBrightness').value) || 100) / 100;
        const contrast = (parseInt(get('filterContrast').value) || 100) / 100;
        const saturate = (parseInt(get('filterSaturate').value) || 100) / 100;
        const hueRotate = parseInt(get('filterHueRotate').value) || 0;
        const invert = (parseInt(get('filterInvert').value) || 0) / 100;
        const sepia = (parseInt(get('filterSepia').value) || 0) / 100;
        const blur = parseInt(get('filterBlur').value) || 0;
        const newValues = { opacity, brightness, contrast, saturate, hueRotate, invert, sepia, blur };
        currentFilterValues = newValues;
        applyCssFilters(newValues);
        persistFilters(key, newValues);
        syncFiltersUI(newValues);
        return newValues;
    }

    function resetFilters(pageMode) {
        const key = pageMode || filterStorageKey;
        currentFilterValues = { ...defaultFilterValues };
        applyCssFilters(currentFilterValues);
        persistFilters(key, currentFilterValues);
        syncFiltersUI(currentFilterValues);
        return currentFilterValues;
    }

    function loadPersistedFilters(pageMode) {
        const key = pageMode || filterStorageKey;
        try {
            const raw = localStorage.getItem(`${key}-CssFilters`);
            if (!raw) return;
            const obj = JSON.parse(raw);
            return applyRemoteFilters(obj, currentFilterValues, key);
        } catch(e) { /* ignore */ }
    }

    function applyRemoteFilters(partial, base = currentFilterValues, pageMode) {
        const key = pageMode || filterStorageKey;
        function clamp(val, min, max) { return Math.min(max, Math.max(min, val)); }
        const ranges = { opacity:[0,1], brightness:[0,3], contrast:[0,3], saturate:[0,3], hueRotate:[0,360], invert:[0,1], sepia:[0,1], blur:[0,50] };
        const merged = { ...base };
        Object.keys(ranges).forEach(k => {
            if (Object.prototype.hasOwnProperty.call(partial, k)) {
                const v = partial[k];
                if (typeof v === 'number' && !Number.isNaN(v)) {
                    const [mn,mx] = ranges[k];
                    merged[k] = clamp(v, mn, mx);
                }
            }
        });
        currentFilterValues = merged;
        applyCssFilters(merged);
        syncFiltersUI(merged);
        persistFilters(key, merged);
        return merged;
    }

    function initFilterControls(pageMode) {
        const key = pageMode || filterStorageKey;
        const ids = ['filterOpacity','filterBrightness','filterContrast','filterSaturate',
            'filterHueRotate','filterInvert','filterSepia','filterBlur'];
        ids.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('input', () => readFiltersFromUI(key));
        });
        const resetBtn = document.getElementById('resetFiltersBtn');
        if (resetBtn) resetBtn.addEventListener('click', () => resetFilters(key));
        syncFiltersUI(currentFilterValues);
        applyCssFilters(currentFilterValues);
    }

    function renderFilterControls(opts = {}) {
        const mountId = opts.mountId || 'advancedFiltersMount';
        const mount = document.getElementById(mountId);
        if (!mount) return;
        function renderRangeRow(id, label, min, max, value, displayValue) {
            return `
                <div class="ui-settings-row ui-settings-row--split">
                    <label class="ui-settings-label" for="${id}">${label}</label>
                    <div class="ui-settings-control ui-settings-control--range">
                        <span id="${id}Value" class="ui-settings-value filter-value">${displayValue}</span>
                        <input class="ui-range ui-range--compact" type="range" id="${id}" min="${min}" max="${max}" value="${value}">
                    </div>
                </div>
            `;
        }
        mount.innerHTML = `
            <details class="ui-settings-disclosure filters-section" id="advancedFiltersSection">
                <summary>Advanced CSS Filters</summary>
                <div class="ui-settings-group">
                    ${renderRangeRow('filterOpacity', 'Opacity', 0, 100, 100, '100%')}
                    ${renderRangeRow('filterBrightness', 'Brightness', 0, 200, 100, '100%')}
                    ${renderRangeRow('filterContrast', 'Contrast', 0, 200, 100, '100%')}
                    ${renderRangeRow('filterSaturate', 'Saturate', 0, 200, 100, '100%')}
                    ${renderRangeRow('filterHueRotate', 'Hue', 0, 360, 0, '0°')}
                    ${renderRangeRow('filterInvert', 'Invert', 0, 100, 0, '0%')}
                    ${renderRangeRow('filterSepia', 'Sepia', 0, 100, 0, '0%')}
                    ${renderRangeRow('filterBlur', 'Blur', 0, 50, 0, '0px')}
                    <div class="ui-settings-actions">
                        <button type="button" id="resetFiltersBtn" class="ui-btn--md ui-btn--ghost">Reset Filters</button>
                    </div>
                </div>
            </details>
        `;
    }

    function getCurrentFilters() {
        return { ...currentFilterValues };
    }

    // expose
    global.VrchImageCssFilters = {
        setFilterStorageKey,
        buildCssFilterString,
        applyCssFilters,
        syncFiltersUI,
        readFiltersFromUI,
        resetFilters,
        persistFilters,
        loadPersistedFilters,
        applyRemoteFilters,
        getCurrentFilters,
        initFilterControls,
        defaultFilterValues,
        renderFilterControls
    };
})(window);
