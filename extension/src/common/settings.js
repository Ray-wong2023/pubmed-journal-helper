/* Settings shared by every surface. */
(function (global) {
  'use strict';

  const SS = (global.SS = global.SS || {});

  SS.DEFAULT_SETTINGS = {
    enabled: true,

    // 显示项
    showIF: true,
    showJCR: true,
    showCAS: true,
    showTop: true,
    showReview: true,
    showWarn: true,
    showWos: false,
    showCitations: false,
    showMissing: false,

    // 外观
    colorScheme: 'classic', // classic | soft | mono
    density: 'normal',      // normal | compact

    // 列表页
    sortToolbar: true,
    filterToolbar: true,

    // 详情页
    articlePanel: true,
    articlePanelOpen: true,

    // 全文链接（用户自定义，支持 {doi} {pmid} {title}）
    fulltextLinks: [],

    // 笔记
    notesEnabled: true,
    highlightColor: '#ffe58f',
  };

  SS.getSettings = async function () {
    const stored = await SS.storageGet('settings');
    return Object.assign({}, SS.DEFAULT_SETTINGS, stored.settings || {});
  };

  SS.saveSettings = async function (patch) {
    const current = await SS.getSettings();
    const next = Object.assign({}, current, patch);
    await SS.storageSet({ settings: next });
    return next;
  };
})(typeof window !== 'undefined' ? window : self);
