/* Popup: current-page journal card + quick toggles. */
(function () {
  'use strict';

  const SS = window.SS;

  const $ = (sel) => document.querySelector(sel);

  init();

  async function init() {
    $('#version').textContent = 'v' + chrome.runtime.getManifest().version;

    const [settings, meta] = await Promise.all([
      SS.getSettings(),
      SS.send({ type: 'ss:meta' }),
    ]);

    if (meta && meta.ok && meta.meta) {
      const parts = [meta.meta.ifYear, meta.meta.casYear].filter(Boolean);
      const sourceLabel =
        meta.source === 'custom' ? '自定义数据' : meta.meta.sample ? '示例数据' : '内置数据';
      $('#dataSource').textContent = sourceLabel + (parts.length ? ' · ' + parts.join(' · ') : '');
    }

    document.querySelectorAll('#toggles input').forEach((input) => {
      input.checked = !!settings[input.dataset.key];
      input.addEventListener('change', () => {
        SS.saveSettings({ [input.dataset.key]: input.checked });
      });
    });

    $('#openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());
    $('#openNotes').addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/notes/notes.html') });
    });

    renderCurrent(meta);
  }

  function pill(cls, text) {
    const span = document.createElement('span');
    span.className = 'pill ' + cls;
    span.textContent = text;
    return span;
  }

  async function renderCurrent(meta) {
    const host = $('#current');
    const tab = await new Promise((resolve) =>
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs[0]))
    );
    if (!tab || !/^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//.test(tab.url || '')) {
      host.innerHTML =
        '<div class="page-tip">当前页面不是 PubMed。<br>' +
        '<span class="dim">打开 PubMed 搜索结果或文献详情页即可看到期刊信息。</span></div>';
      return;
    }

    chrome.tabs.sendMessage(tab.id, { type: 'ss:pageinfo' }, (info) => {
      if (chrome.runtime.lastError || !info) {
        host.innerHTML =
          '<div class="page-tip">页面脚本未响应。<br>' +
          '<span class="dim">请刷新 PubMed 页面后重试。</span></div>';
        return;
      }
      if (info.page === 'article') {
        renderArticle(host, info);
      } else {
        host.innerHTML =
          '<div class="page-tip">搜索结果页<br>' +
          '<span class="dim">已扫描 ' +
          (info.total || 0) +
          ' 条记录，期刊徽章显示在每条文献下方。</span></div>';
      }
    });
  }

  function renderArticle(host, info) {
    const rec = info.record || null;
    host.innerHTML = '';

    const name = document.createElement('div');
    name.className = 'journal-name';
    name.textContent = (rec && rec.title) || info.journal || '未知期刊';
    host.appendChild(name);

    const metrics = document.createElement('div');
    metrics.className = 'metrics';
    if (rec && rec.if != null) metrics.appendChild(pill('if', 'IF ' + SS.fmtIf(rec.if)));
    if (rec && rec.jcrQ) metrics.appendChild(pill(SS.quartileClass(rec.jcrQ), 'JCR ' + rec.jcrQ));
    if (rec && rec.cas) metrics.appendChild(pill('cas' + rec.cas, '中科院 ' + rec.cas + '区'));
    if (rec && rec.casTop) metrics.appendChild(pill('top', 'Top'));
    if (rec && rec.review) metrics.appendChild(pill('review', '综述'));
    if (rec && rec.warn) metrics.appendChild(pill('warn', '预警'));
    if (!metrics.children.length) {
      const span = document.createElement('span');
      span.className = 'hint';
      span.textContent = '本地库未收录该刊的指标';
      metrics.appendChild(span);
    }
    host.appendChild(metrics);

    const rows = [];
    if (rec && rec.jcrCat) rows.push('<b>JCR 学科</b> ' + SS.esc(rec.jcrCat) + (rec.jcrRank ? '（' + SS.esc(rec.jcrRank) + '）' : ''));
    if (rec && rec.casCat) rows.push('<b>中科院大类</b> ' + SS.esc(rec.casCat));
    if (rec && rec.wos) rows.push('<b>收录</b> ' + SS.esc(rec.wos));
    if (rec && rec.warn) rows.push('<b>预警原因</b> ' + SS.esc(rec.warn));
    if (rows.length) {
      const metaRow = document.createElement('div');
      metaRow.className = 'meta-row';
      metaRow.innerHTML = rows.join('<br>');
      host.appendChild(metaRow);
    }
  }
})();
