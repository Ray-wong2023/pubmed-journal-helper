/* Options page: settings, full-text links, data import/export. */
(function () {
  'use strict';

  const SS = window.SS;
  const $ = (sel) => document.querySelector(sel);

  const META_COLS = [
    'medabbr', 'isoabbr', 'issn', 'eissn', 'title',
    'if', 'jcrQ', 'jcrCat', 'jcrRank',
    'cas', 'casTop', 'casCat', 'casCatEn',
    'review', 'warn', 'wos', 'oa',
  ];

  let settings = null;
  let savedTimer = null;

  init();

  async function init() {
    settings = await SS.getSettings();
    bindKeys();
    renderLinks();
    bindButtons();
    renderDataInfo();
    $('#aboutVersion').textContent = '版本 ' + chrome.runtime.getManifest().version;
  }

  /* ---------------- settings ---------------- */
  function bindKeys() {
    document.querySelectorAll('[data-key]').forEach((el) => {
      const key = el.dataset.key;
      if (el.type === 'checkbox') {
        el.checked = !!settings[key];
        el.addEventListener('change', () => update({ [key]: el.checked }));
      } else {
        el.value = settings[key] == null ? '' : settings[key];
        el.addEventListener('change', () => update({ [key]: el.value }));
      }
    });
  }

  async function update(patch) {
    settings = await SS.saveSettings(patch);
    const tip = $('#savedTip');
    tip.classList.add('show');
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => tip.classList.remove('show'), 1200);
  }

  /* ---------------- full-text links ---------------- */
  function renderLinks() {
    const list = $('#linkList');
    list.innerHTML = '';
    const links = settings.fulltextLinks || [];
    links.forEach((link, index) => list.appendChild(linkRow(link, index)));
    if (!links.length) {
      const empty = document.createElement('p');
      empty.className = 'desc';
      empty.textContent = '尚未配置。点击下方按钮添加，例如「图书馆」→ https://your-lib.example.com/find?doi={doi}';
      list.appendChild(empty);
    }
  }

  function linkRow(link, index) {
    const row = document.createElement('div');
    row.className = 'link-row';

    const name = document.createElement('input');
    name.className = 'name';
    name.type = 'text';
    name.placeholder = '名称';
    name.value = link.name || '';

    const url = document.createElement('input');
    url.className = 'url';
    url.type = 'text';
    url.placeholder = 'https://…/search?doi={doi}';
    url.value = link.url || '';

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.title = '删除';
    remove.textContent = '×';

    const commit = () => {
      const links = [...document.querySelectorAll('.link-row')].map((r) => ({
        name: r.querySelector('.name').value.trim(),
        url: r.querySelector('.url').value.trim(),
      }));
      update({ fulltextLinks: links.filter((l) => l.name || l.url) });
    };
    name.addEventListener('change', commit);
    url.addEventListener('change', commit);
    remove.addEventListener('click', () => {
      row.remove();
      const links = [...document.querySelectorAll('.link-row')].map((r) => ({
        name: r.querySelector('.name').value.trim(),
        url: r.querySelector('.url').value.trim(),
      }));
      update({ fulltextLinks: links.filter((l) => l.name || l.url) });
      if (!document.querySelector('.link-row')) renderLinks();
    });

    row.append(name, url, remove);
    return row;
  }

  /* ---------------- buttons ---------------- */
  function bindButtons() {
    $('#openNotes').addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/notes/notes.html') });
    });
    $('#addLink').addEventListener('click', () => {
      const list = $('#linkList');
      const empty = list.querySelector('p');
      if (empty) empty.remove();
      list.appendChild(linkRow({}, list.children.length));
    });
    $('#importJson').addEventListener('click', () => pickFile('json'));
    $('#importCsv').addEventListener('click', () => pickFile('csv'));
    $('#openSetup').addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/setup/setup.html') });
    });
    $('#exportJson').addEventListener('click', exportJson);
    $('#resetData').addEventListener('click', resetData);
    $('#fileInput').addEventListener('change', onFilePicked);
  }

  function pickFile(kind) {
    const input = $('#fileInput');
    input.dataset.kind = kind;
    input.accept = kind === 'csv' ? '.csv,text/csv' : '.json,application/json';
    input.value = '';
    input.click();
  }

  async function onFilePicked(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const kind =
      event.target.dataset.kind ||
      (/\.csv$/i.test(file.name) || /csv/.test(file.type) ? 'csv' : 'json');
    const text = await file.text();
    try {
      const rows = kind === 'csv' ? parseCsvToRows(text) : parseJsonToRows(text);
      if (!rows.length) throw new Error('没有解析到任何记录');
      const merged = await mergeIntoBundled(rows);
      await SS.storageSet({ customDB: merged });
      await SS.send({ type: 'ss:reload' });
      tip(`已导入 ${rows.length} 条，合并后共 ${merged.rows.length} 条`, 'ok');
      renderDataInfo();
    } catch (err) {
      tip('导入失败：' + (err && err.message ? err.message : err), 'err');
    }
  }

  function tip(message, cls) {
    const node = $('#importTip');
    node.textContent = message;
    node.className = cls || '';
  }

  /* ---------------- data ---------------- */
  async function renderDataInfo() {
    const info = await SS.send({ type: 'ss:meta' });
    const host = $('#dataInfo');
    if (!info || !info.ok) {
      host.textContent = '数据加载失败';
      return;
    }
    const meta = info.meta || {};
    const stats = info.stats || {};
    const sourceLabel =
      info.source === 'custom' ? '自定义（已合并）' : meta.sample ? '示例数据' : '内置';
    host.innerHTML =
      `<span>来源：<b>${sourceLabel}</b></span>` +
      `<span>期刊数：<b>${stats.total || 0}</b></span>` +
      `<span>有 IF：<b>${stats.withIf || 0}</b></span>` +
      `<span>有分区：<b>${stats.withCas || 0}</b></span>` +
      `<span>缩写索引：<b>${stats.abbr || 0}</b></span>` +
      `<span>数据版本：<b>${SS.esc([meta.ifYear, meta.casYear].filter(Boolean).join(' · '))}</b></span>`;
  }

  async function loadBundled() {
    for (const path of ['data/journals.json', 'data/sample-journals.json']) {
      try {
        const res = await fetch(chrome.runtime.getURL(path));
        if (res.ok) return await res.json();
      } catch (err) {
        /* try the next one */
      }
    }
    return { meta: { cols: META_COLS, count: 0 }, rows: [] };
  }

  async function exportJson() {
    const stored = await SS.storageGet('customDB');
    let payload = stored.customDB;
    if (!payload) payload = await loadBundled();
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'journals-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function resetData() {
    await chrome.storage.local.remove('customDB');
    await SS.send({ type: 'ss:reload' });
    tip('已恢复内置数据', 'ok');
    renderDataInfo();
  }

  /* ---------------- parsers ---------------- */
  function emptyRow() {
    const row = new Array(META_COLS.length).fill(null);
    return row;
  }

  function toRow(obj) {
    const row = emptyRow();
    const has = (key) =>
      Object.prototype.hasOwnProperty.call(obj, key) && obj[key] != null && obj[key] !== '';
    const set = (name, value) => {
      const i = META_COLS.indexOf(name);
      if (i >= 0) row[i] = value === '' || value == null ? null : value;
    };
    set('medabbr', has('medabbr') ? obj.medabbr : null);
    set('isoabbr', has('isoabbr') ? obj.isoabbr : null);
    set('issn', has('issn') ? SS.normIssn(obj.issn) || null : null);
    set('eissn', has('eissn') ? SS.normIssn(obj.eissn) || null : null);
    set('title', has('title') ? obj.title : null);
    const num = (v) => {
      if (v == null || v === '') return null;
      const n = Number(String(v).replace(/[^\d.\-]/g, ''));
      return isFinite(n) ? n : null;
    };
    const bool = (v) => (/^(1|true|yes|y|是|top|t)$/i.test(String(v).trim()) ? 1 : 0);
    set('if', has('if') ? num(obj.if) : null);
    let q = has('jcrQ') ? String(obj.jcrQ).toUpperCase().trim() : '';
    if (/^[1-4]$/.test(q)) q = 'Q' + q;
    if (/^[1-4]\s*区?$/.test(q)) q = 'Q' + q[0];
    set('jcrQ', /^Q[1-4]$/.test(q) ? q : null);
    set('jcrCat', has('jcrCat') ? obj.jcrCat : null);
    set('jcrRank', has('jcrRank') ? obj.jcrRank : null);
    const cas = has('cas') ? String(obj.cas).match(/[1-4]/) : null;
    set('cas', cas ? Number(cas[0]) : null);
    // booleans: absent means "leave as is", present means explicit 0/1
    set('casTop', has('casTop') ? bool(obj.casTop) : null);
    set('casCat', has('casCat') ? obj.casCat : null);
    set('casCatEn', has('casCatEn') ? obj.casCatEn : null);
    set('review', has('review') ? bool(obj.review) : null);
    set('warn', has('warn') ? obj.warn : null);
    set('wos', has('wos') ? obj.wos : null);
    set('oa', has('oa') ? bool(obj.oa) : null);
    if (!row[4] && !row[2] && !row[3]) return null;
    return row;
  }

  const HEADER_MAP = {
    journal: 'title', title: 'title', '刊名': 'title', '期刊': 'title',
    issn: 'issn', eissn: 'eissn',
    if: 'if', impact: 'if', 'impact factor': 'if', '影响因子': 'if',
    jcr: 'jcrQ', quartile: 'jcrQ', jcrq: 'jcrQ', 'jcr quartile': 'jcrQ', 'jcr分区': 'jcrQ',
    cas: 'cas', '中科院分区': 'cas', '分区': 'cas', block: 'cas',
    top: 'casTop', 'top期刊': 'casTop',
    review: 'review', '综述': 'review',
    warn: 'warn', warning: 'warn', '预警': 'warn',
    wos: 'wos', index: 'wos', '收录': 'wos',
    medabbr: 'medabbr', abbr: 'medabbr', isoabbr: 'isoabbr',
    category: 'jcrCat', 'jcr category': 'jcrCat', 'jcr学科': 'jcrCat',
    rank: 'jcrRank', 'jcr rank': 'jcrRank',
    'cas category': 'casCat', '大类': 'casCat',
  };

  function parseJsonToRows(text) {
    const data = JSON.parse(text);
    const out = [];
    if (data && Array.isArray(data.rows) && data.meta && Array.isArray(data.meta.cols)) {
      const cols = data.meta.cols;
      for (const row of data.rows) {
        const obj = {};
        cols.forEach((c, i) => { obj[c] = row[i]; });
        const mapped = toRow(obj);
        if (mapped) out.push(mapped);
      }
      return out;
    }
    const arr = Array.isArray(data) ? data : data && Array.isArray(data.journals) ? data.journals : [];
    for (const obj of arr) {
      const mapped = toRow(obj);
      if (mapped) out.push(mapped);
    }
    return out;
  }

  function parseCsvToRows(text) {
    const table = SS.parseCsv(text);
    if (table.length < 2) return [];
    const header = table[0].map((h) => h.trim().toLowerCase());
    const keys = header.map((h) => HEADER_MAP[h] || null);
    const out = [];
    for (let r = 1; r < table.length; r += 1) {
      const obj = {};
      for (let c = 0; c < keys.length; c += 1) {
        if (!keys[c]) continue;
        obj[keys[c]] = (table[r][c] || '').trim();
      }
      const mapped = toRow(obj);
      if (mapped) out.push(mapped);
    }
    return out;
  }

  /* ---------------- merge ---------------- */
  function keyOf(row) {
    const issn = SS.normIssn(row[2]) || SS.normIssn(row[3]);
    if (issn) return 'i:' + issn;
    const title = SS.normTitle(row[4]);
    return title ? 't:' + title : '';
  }

  async function mergeIntoBundled(incoming) {
    const base = await loadBundled();
    const index = new Map();
    base.rows.forEach((row, i) => {
      const key = keyOf(row);
      if (key) index.set(key, i);
    });
    let added = 0;
    let updated = 0;
    for (const row of incoming) {
      const key = keyOf(row);
      const idx = key && index.has(key) ? index.get(key) : -1;
      if (idx >= 0) {
        // field-level patch: only non-null incoming fields overwrite the base row
        const baseRow = base.rows[idx];
        base.rows[idx] = baseRow.map((value, i) => (row[i] == null ? value : row[i]));
        updated += 1;
      } else {
        base.rows.push(row);
        if (key) index.set(key, base.rows.length - 1);
        added += 1;
      }
    }
    base.meta = Object.assign({}, base.meta, {
      count: base.rows.length,
      custom: true,
      updatedAt: new Date().toISOString().slice(0, 10),
      customNote: `合并 ${updated} 条更新、新增 ${added} 条`,
    });
    return base;
  }
})();
