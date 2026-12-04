// Compose a work's authored overrides on the host's image settings without writing host preferences.
(function (global) {
  const filters = global.VrchImageCssFilters;
  function filterString(values = {}) {
    return filters.buildCssFilterString({ ...filters.defaultFilterValues, ...values });
  }
  function apply(container, treatment, base = {}) {
    const layer = container.querySelector('canvas') || container.firstElementChild;
    if (!layer) return;
    const css = filterString({ ...base.filters, ...treatment?.filters });
    layer.style.filter = css === 'none' ? '' : css;
    layer.style.mixBlendMode = treatment?.blend ?? base.blend ?? '';
    container.style.backgroundColor = treatment?.background ?? base.background ?? '';
  }
  global.VrchVisualTreatment = { apply, filterString };
})(window);
