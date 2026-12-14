/* ============================================================
   PubMed 期刊助手 — content script
   - search results: journal badges, sort & filter toolbar
   - article page: journal panel, full-text links, notes, highlights
   ============================================================ */
(function () {
  'use strict';

  const SS = window.SS;
  if (!SS) return;

  const ITEM_SELECTOR = 'article.full-docsum, .docsum-wrap, article[data-article-id]';
  const CITE_SELECTOR = '.docsum-journal-citation, .short-journal-citation, .full-journal-citation';

  let settings = null;
  let meta = null;
  let toolbarEl = null;
  let lookupTimer = null;
  const pending = new Map(); // element -> {cand, citEl}
  const state = {
    sortKey: '',
    minIF: '',
    onlyTop: false,
    excludeWarn: false,
    total: 0,
  };

  /* ------------------------------------------------------------
     boot
     ------------------------------------------------------------ */
  init();

  async function init() {
    settings = await SS.getSettings();
    applyBodyClasses();
    const info = await SS.send({ type: 'ss:meta' });
    if (info && info.ok) meta = info.meta;

    if (isArticlePage()) {
      initArticle();
    } else {
      initSearch();
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      settings = Object.assign({}, settings, changes.settings.newValue || {});
      applyBodyClasses();
      refreshAllBadges();
    });

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message && message.type === 'ss:pageinfo') {
        sendResponse(pageInfo());
        return false;
      }
      return undefined;
    });
  }

  function applyBodyClasses() {
    const body = document.body;
    if (!body) return;
    body.classList.remove('ss-scheme-classic', 'ss-scheme-soft', 'ss-scheme-mono');
    body.classList.remove('ss-density-normal', 'ss-density-compact');
    body.classList.add('ss-scheme-' + (settings.colorScheme || 'classic'));
    body.classList.add('ss-density-' + (settings.density || 'normal'));
    body.style.setProperty('--ss-hl-color', settings.highlightColor || '#ffe58f');
  }

  function isArticlePage() {
    return /^\/\d{6,9}\/?$/.test(location.pathname);
  }

  function pageInfo() {
    const out = { page: isArticlePage() ? 'article' : 'search', url: location.href };
    if (isArticlePage()) {
      const article = articleCtx || readArticleMeta();
      out.pmid = article.pmid;
      out.title = article.title;
      out.journal = article.journalTitle;
      out.record = article.record || null;
    } else {
      out.total = state.total;
      out.withIf = [...pending.values()].filter((x) => x.rec && x.rec.if != null).length;
    }
    return out;
  }

  /* ------------------------------------------------------------
     lookup
     ------------------------------------------------------------ */
  async function lookup(items) {
    if (!items.length) return [];
    const response = await SS.send({
      type: 'ss:lookup',
      items: items.map((item) => item.cand),
    });
    if (!response || !response.ok) return items.map(() => null);
    return response.results || items.map(() => null);
  }

  function queueLookup(element, cand, citEl) {
    if (!element || element.dataset.ssQueued === '1') return;
    element.dataset.ssQueued = '1';
    pending.set(element, { cand, citEl });
    clearTimeout(lookupTimer);
    lookupTimer = setTimeout(flushLookup, 40);
  }

  async function flushLookup() {
    const entries = [...pending.entries()];
    pending.clear();
    if (!entries.length) return;
    const results = await lookup(entries.map(([, v]) => v));
    entries.forEach(([element, info], i) => {
      info.rec = results[i] || null;
      element.__ss = Object.assign(element.__ss || {}, { rec: info.rec });
      renderBadges(element, info.citEl, info.rec);
    });
    if (settings.showCitations) attachCitationCounts(entries.map(([el]) => el));
    applySortFilter();
  }

  /* ------------------------------------------------------------
     badge rendering
     ------------------------------------------------------------ */
  function badgeData(rec) {
    const out = [];
    if (settings.showIF && rec && rec.if != null) {
      out.push({
        cls: 'ss-b-if',
        text: 'IF ' + SS.fmtIf(rec.if),
        tip: `影响因子 ${rec.if}（${(meta && meta.ifYear) || 'JCR'}）`,
      });
    }
    if (settings.showJCR && rec && rec.jcrQ) {
      const sub = [rec.jcrCat, rec.jcrRank].filter(Boolean).join(' · ');
      out.push({
        cls: 'ss-b-' + SS.quartileClass(rec.jcrQ),
        text: 'JCR ' + rec.jcrQ,
        tip: `JCR 分区 ${rec.jcrQ}${sub ? '（' + sub + '）' : ''}（${(meta && meta.ifYear) || 'JCR'}）`,
      });
    }
    if (settings.showCAS && rec && rec.cas) {
      const sub = [rec.casCat, rec.casTop ? 'Top' : ''].filter(Boolean).join(' · ');
      out.push({
        cls: 'ss-b-cas' + rec.cas,
        text: '中科院 ' + rec.cas + '区',
        tip: `中科院分区 ${rec.cas}区${sub ? '（' + sub + '）' : ''}（${(meta && meta.casYear) || '分区表'}）`,
      });
    }
    if (settings.showTop && rec && rec.casTop) {
      out.push({ cls: 'ss-b-top', text: 'Top', tip: '中科院 Top 期刊' });
    }
    if (settings.showReview && rec && rec.review) {
      out.push({ cls: 'ss-b-review', text: '综述', tip: '该刊为综述型期刊' });
    }
    if (settings.showWarn && rec && rec.warn) {
      out.push({ cls: 'ss-b-warn', text: '预警', tip: '国际期刊预警名单：' + rec.warn });
    }
    if (settings.showWos && rec && rec.wos) {
      out.push({ cls: 'ss-b-wos', text: rec.wos, tip: 'Web of Science 收录索引' });
    }
    return out;
  }

  function buildBadges(rec) {
    const wrap = SS.el('span', { className: 'ss-badges' });
    const data = badgeData(rec);
    if (!data.length) {
      if (settings.showMissing && !rec) {
        wrap.appendChild(SS.el('span', { className: 'ss-b ss-b-missing', title: '本地库未收录该刊' }, '未收录'));
      }
      return wrap.childNodes.length ? wrap : null;
    }
    for (const item of data) {
      const node = SS.el('span', { className: 'ss-b ' + item.cls, title: item.tip }, SS.esc(item.text));
      wrap.appendChild(node);
    }
    return wrap;
  }

  function renderBadges(element, citEl, rec) {
    const old = element.querySelector(':scope > .ss-badges, .docsum-content > .ss-badges');
    if (old) old.remove();
    const node = buildBadges(rec);
    if (!node) return;
    if (citEl && citEl.parentElement) {
      citEl.insertAdjacentElement('afterend', node);
      return;
    }
    const host = element.querySelector('.docsum-citation, .docsum-content');
    if (host) host.appendChild(node);
  }

  function refreshAllBadges() {
    if (isArticlePage()) {
      document.querySelectorAll('.ss-panel, .ss-badges').forEach((n) => n.remove());
      initArticle(true);
      return;
    }
    document.querySelectorAll(ITEM_SELECTOR).forEach((item) => {
      item.dataset.ssQueued = '';
      item.__ss = null;
      const citEl = item.querySelector(CITE_SELECTOR);
      const cand = readDocsumCand(item);
      if (cand) queueLookup(item, cand, citEl);
    });
  }

  /* ------------------------------------------------------------
     search page
     ------------------------------------------------------------ */
  function initSearch() {
    const run = SS.debounce(processSearch, 250);
    processSearch();
    const observer = new MutationObserver(run);
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function readDocsumCand(item) {
    const citEl = item.querySelector(CITE_SELECTOR);
    const citText = citEl ? citEl.textContent : '';
    const abbr = SS.parseJournalAbbr(citText);
    const titleLink = item.querySelector('a.docsum-title, .docsum-title a, a.docsum-title');
    const pmidText = (item.querySelector('.docsum-pmid, .citation-pmid') || {}).textContent || '';
    let pmid = (pmidText.match(/(\d{6,9})/) || [])[1];
    if (!pmid && titleLink && titleLink.getAttribute('href')) {
      pmid = (titleLink.getAttribute('href').match(/\/(\d{6,9})\/?/) || [])[1];
    }
    if (!pmid && item.dataset.articleId) pmid = item.dataset.articleId;
    const yearMatch = citText.match(/\b(19|20)\d{2}\b/);
    if (!abbr && !pmid) return null;
    return {
      cand: { abbr, title: '', issn: '' },
      pmid,
      year: yearMatch ? Number(yearMatch[0]) : null,
      title: titleLink ? titleLink.textContent.trim() : '',
    };
  }

  function processSearch() {
    const results = document.querySelector('#search-results');
    if (!results) return;
    if (settings.sortToolbar || settings.filterToolbar) ensureToolbar(results);

    const items = [...results.querySelectorAll(ITEM_SELECTOR)].filter(
      (el) => !el.closest('.ss-panel')
    );
    state.total = items.length;

    for (const item of items) {
      if (item.dataset.ssQueued === '1') continue;
      const citEl = item.querySelector(CITE_SELECTOR);
      const info = readDocsumCand(item);
      if (!info) continue;
      item.__ss = Object.assign(item.__ss || {}, { pmid: info.pmid, year: info.year });
      queueLookup(item, info.cand, citEl);
    }
  }

  function ensureToolbar(results) {
    if (toolbarEl && toolbarEl.isConnected) return;
    const bar = SS.el('div', { className: 'ss-toolbar' });
    bar.innerHTML =
      '<span class="ss-tb-title">期刊助手</span>' +
      '<label>排序 <select class="ss-sort">' +
      '<option value="">默认顺序</option>' +
      '<option value="if-desc">影响因子 ↓</option>' +
      '<option value="if-asc">影响因子 ↑</option>' +
      '<option value="jcr">JCR 分区</option>' +
      '<option value="cas">中科院分区</option>' +
      '<option value="year">最新发表</option>' +
      '</select></label>' +
      '<label>IF ≥ <input type="number" class="ss-minif" min="0" step="0.1" placeholder="0"></label>' +
      '<label><input type="checkbox" class="ss-top"> 仅 Top</label>' +
      '<label><input type="checkbox" class="ss-nowarn"> 排除预警</label>' +
      '<button type="button" class="ss-btn ss-reset">重置</button>' +
      '<span class="ss-count"></span>';

    bar.querySelector('.ss-sort').addEventListener('change', (e) => {
      state.sortKey = e.target.value;
      applySortFilter();
    });
    bar.querySelector('.ss-minif').addEventListener('input', (e) => {
      state.minIF = e.target.value;
      applySortFilter();
    });
    bar.querySelector('.ss-top').addEventListener('change', (e) => {
      state.onlyTop = e.target.checked;
      applySortFilter();
    });
    bar.querySelector('.ss-nowarn').addEventListener('change', (e) => {
      state.excludeWarn = e.target.checked;
      applySortFilter();
    });
    bar.querySelector('.ss-reset').addEventListener('click', () => {
      state.sortKey = '';
      state.minIF = '';
      state.onlyTop = false;
      state.excludeWarn = false;
      bar.querySelector('.ss-sort').value = '';
      bar.querySelector('.ss-minif').value = '';
      bar.querySelector('.ss-top').checked = false;
      bar.querySelector('.ss-nowarn').checked = false;
      applySortFilter();
    });

    results.insertBefore(bar, results.firstChild);
    toolbarEl = bar;
  }

  function rankOf(value) {
    const n = Number(value);
    return isFinite(n) && n > 0 ? n : 99;
  }

  function sortItems(items) {
    const key = state.sortKey;
    if (!key) return items;
    const decorated = items.map((el, i) => ({ el, i, rec: (el.__ss && el.__ss.rec) || null }));
    const val = (rec, field) => {
      if (!rec) return null;
      if (field === 'if') return rec.if;
      if (field === 'jcr') return rec.jcrQ ? Number(String(rec.jcrQ).slice(1)) : null;
      if (field === 'cas') return rec.cas;
      return null;
    };
    decorated.sort((a, b) => {
      if (key === 'year') {
        const ay = (a.el.__ss && a.el.__ss.year) || 0;
        const by = (b.el.__ss && b.el.__ss.year) || 0;
        if (by !== ay) return by - ay;
        return a.i - b.i;
      }
      if (key === 'if-desc') {
        const av = val(a.rec, 'if');
        const bv = val(b.rec, 'if');
        if (av == null && bv == null) return a.i - b.i;
        if (av == null) return 1;
        if (bv == null) return -1;
        if (bv !== av) return bv - av;
        return a.i - b.i;
      }
      if (key === 'if-asc') {
        const av = val(a.rec, 'if');
        const bv = val(b.rec, 'if');
        if (av == null && bv == null) return a.i - b.i;
        if (av == null) return 1;
        if (bv == null) return -1;
        if (av !== bv) return av - bv;
        return a.i - b.i;
      }
      if (key === 'jcr' || key === 'cas') {
        const av = rankOf(val(a.rec, key));
        const bv = rankOf(val(b.rec, key));
        if (av !== bv) return av - bv;
        const aif = val(a.rec, 'if');
        const bif = val(b.rec, 'if');
        if (aif != null && bif != null && bif !== aif) return bif - aif;
        return a.i - b.i;
      }
      return a.i - b.i;
    });
    return decorated.map((d) => d.el);
  }

  function applySortFilter() {
    const results = document.querySelector('#search-results');
    if (!results) return;
    const items = [...results.querySelectorAll(ITEM_SELECTOR)].filter((el) => !el.closest('.ss-panel'));
    state.total = items.length;

    const minIF = state.minIF === '' ? null : Number(state.minIF);
    let visible = 0;
    for (const item of items) {
      const rec = (item.__ss && item.__ss.rec) || null;
      let show = true;
      if (minIF != null && isFinite(minIF)) {
        show = !!(rec && rec.if != null && rec.if >= minIF);
      }
      if (show && state.onlyTop) show = !!(rec && rec.casTop);
      if (show && state.excludeWarn) show = !(rec && rec.warn);
      item.classList.toggle('ss-hidden', !show);
      if (show) visible += 1;
    }

    // reorder within each chunk so PubMed's own wrappers survive
    if (state.sortKey) {
      const parents = new Map();
      for (const item of items) {
        const parent = item.parentElement;
        if (!parent) continue;
        if (!parents.has(parent)) parents.set(parent, []);
        parents.get(parent).push(item);
      }
      for (const [parent, group] of parents) {
        const ordered = sortItems(group);
        for (const item of ordered) parent.appendChild(item);
      }
    }

    const counter = toolbarEl && toolbarEl.querySelector('.ss-count');
    if (counter) {
      const filtered = visible !== state.total;
      counter.textContent = filtered ? `显示 ${visible} / ${state.total} 条` : `共 ${state.total} 条`;
    }
  }

  /* ------------------------------------------------------------
     citation counts (iCite, optional)
     ------------------------------------------------------------ */
  const citedCache = new Map();

  async function attachCitationCounts(elements) {
    const targets = [];
    for (const el of elements) {
      const pmid = el.__ss && el.__ss.pmid;
      if (!pmid || el.querySelector('.ss-b-cite')) continue;
      targets.push({ el, pmid: String(pmid) });
    }
    if (!targets.length) return;

    const missing = [...new Set(targets.map((t) => t.pmid))].filter((p) => !citedCache.has(p));
    for (let i = 0; i < missing.length; i += 80) {
      const chunk = missing.slice(i, i + 80);
      try {
        const res = await fetch('https://icite.od.nih.gov/api/pubs?pmids=' + chunk.join(','), {
          credentials: 'omit',
        });
        if (!res.ok) continue;
        const json = await res.json();
        for (const row of json.data || []) {
          citedCache.set(String(row.pmid), row.citation_count);
        }
      } catch (err) {
        /* offline / blocked — silently skip */
      }
    }

    for (const { el, pmid } of targets) {
      if (!citedCache.has(pmid)) continue;
      const count = citedCache.get(pmid);
      const wrap = el.querySelector('.ss-badges');
      if (!wrap || wrap.querySelector('.ss-b-cite')) continue;
      wrap.appendChild(
        SS.el('span', { className: 'ss-b ss-b-cite', title: 'PubMed 引用数（iCite）' }, '引用 ' + count)
      );
    }
  }

  /* ------------------------------------------------------------
     article page
     ------------------------------------------------------------ */
  function readArticleMeta() {
    const metaContent = (name) => {
      const node = document.querySelector(`meta[name="${name}"]`);
      return node ? node.getAttribute('content') || '' : '';
    };
    const authors = [...document.querySelectorAll('meta[name="citation_author"]')].map(
      (n) => n.getAttribute('content') || ''
    );
    const pmid =
      metaContent('citation_pmid') || (location.pathname.match(/\/(\d{6,9})\/?$/) || [])[1] || '';
    const journalLink = document.querySelector(
      '.article-citation a[data-ga-action="journal_link"], #full-view-journal-trigger, .cit'
    );
    return {
      title: metaContent('citation_title') || (document.querySelector('h1.heading-title') || {}).textContent || '',
      journalTitle: metaContent('citation_journal_title'),
      issn: metaContent('citation_issn'),
      doi: metaContent('citation_doi'),
      date: metaContent('citation_publication_date'),
      authors,
      pmid,
      abbrText: journalLink ? journalLink.textContent.trim() : '',
      record: null,
    };
  }

  let articleCtx = null;
  let highlightsBound = false;

  async function initArticle(isRefresh) {
    const info = readArticleMeta();
    if (!info.pmid && !info.journalTitle) return;
    const results = await lookup([
      { cand: { issn: info.issn, title: info.journalTitle, abbr: SS.parseJournalAbbr(info.abbrText) } },
    ]);
    info.record = results[0] || null;
    articleCtx = info;

    if (!settings.articlePanel) return;
    if (!isRefresh) {
      const panel = buildPanel(info);
      insertPanel(panel);
    }
    if (settings.notesEnabled && !highlightsBound) {
      highlightsBound = true;
      initHighlights(info);
    }
  }

  function insertPanel(panel) {
    const anchor =
      document.querySelector('.article-citation') ||
      document.querySelector('#full-view-journal') ||
      document.querySelector('h1.heading-title');
    if (!anchor) return;
    if (anchor.id === 'full-view-journal') anchor.parentElement.insertBefore(panel, anchor);
    else anchor.insertAdjacentElement('afterend', panel);
  }

  function cell(label, value, sub, cls) {
    return (
      '<div class="ss-cell"><span class="ss-k">' +
      SS.esc(label) +
      '</span><span class="ss-v ' +
      (cls || '') +
      '">' +
      value +
      (sub ? '<span class="ss-sub">' + SS.esc(sub) + '</span>' : '') +
      '</span></div>'
    );
  }

  function buildPanel(info) {
    const rec = info.record;
    const panel = SS.el('div', { className: 'ss-panel' + (settings.articlePanelOpen ? '' : ' is-collapsed') });
    const journalName = (rec && rec.title) || info.journalTitle || info.abbrText || '未知期刊';
    const journalUrl =
      'https://pubmed.ncbi.nlm.nih.gov/?term=' +
      encodeURIComponent('"' + (info.abbrText || journalName) + '"[jour]');

    let cells = '';
    if (rec && rec.if != null) {
      cells += cell('影响因子', '<span class="ss-v-if">' + SS.fmtIf(rec.if) + '</span>', '');
    } else {
      cells += cell('影响因子', '<span class="ss-v-muted">未收录</span>', '');
    }
    if (rec && rec.jcrQ) {
      const sub = [rec.jcrCat, rec.jcrRank].filter(Boolean).join(' · ');
      cells += cell('JCR 分区', rec.jcrQ, sub);
    } else {
      cells += cell('JCR 分区', '<span class="ss-v-muted">—</span>', '');
    }
    if (rec && rec.cas) {
      cells += cell(
        '中科院分区',
        rec.cas + ' 区' + (rec.casTop ? ' · Top' : ''),
        [rec.casCat, (meta && meta.casYear) || ''].filter(Boolean).join(' · ')
      );
    } else {
      cells += cell('中科院分区', '<span class="ss-v-muted">—</span>', '');
    }
    if (rec && (rec.warn || rec.review || rec.wos)) {
      const bits = [];
      if (rec.wos) bits.push('收录 ' + rec.wos);
      if (rec.review) bits.push('综述期刊');
      if (rec.warn) bits.push('预警：' + rec.warn);
      cells += cell(
        '其他',
        rec.warn ? '<span class="ss-v-warn">' + SS.esc(rec.warn) + '</span>' : SS.esc(bits.join(' · ')),
        rec.warn ? bits.filter((b) => !b.startsWith('预警')).join(' · ') : ''
      );
    }

    panel.innerHTML =
      '<div class="ss-panel-head">期刊信息' +
      '<span class="ss-src">' +
      SS.esc([(meta && meta.ifYear) || '', (meta && meta.casYear) || ''].filter(Boolean).join(' · ')) +
      '</span>' +
      '<button type="button" class="ss-toggle" title="展开/收起">' +
      (settings.articlePanelOpen ? '收起' : '展开') +
      '</button></div>' +
      '<div class="ss-panel-body">' +
      '<div class="ss-journal-title"><a href="' +
      journalUrl +
      '" target="_blank" rel="noopener">' +
      SS.esc(journalName) +
      '</a></div>' +
      '<div class="ss-grid">' +
      cells +
      '</div>' +
      '<div class="ss-actions"></div>' +
      '</div>';

    panel.querySelector('.ss-toggle').addEventListener('click', (e) => {
      panel.classList.toggle('is-collapsed');
      e.target.textContent = panel.classList.contains('is-collapsed') ? '展开' : '收起';
      SS.saveSettings({ articlePanelOpen: !panel.classList.contains('is-collapsed') });
    });

    renderActions(panel.querySelector('.ss-actions'), info);
    return panel;
  }

  function renderActions(host, info) {
    if (!host) return;
    host.innerHTML = '';

    if (settings.notesEnabled) {
      const collect = SS.el('button', { className: 'ss-action ss-primary', type: 'button' }, '☆ 收藏 / 笔记');
      collect.addEventListener('click', () => openNoteCard(info));
      host.appendChild(collect);
    }

    for (const link of settings.fulltextLinks || []) {
      if (!link || !link.url) continue;
      const url = link.url
        .replace(/\{doi\}/g, encodeURIComponent(info.doi || ''))
        .replace(/\{pmid\}/g, encodeURIComponent(info.pmid || ''))
        .replace(/\{title\}/g, encodeURIComponent(info.title || ''));
      if (!/^https?:\/\//i.test(url)) continue;
      const a = SS.el(
        'a',
        { className: 'ss-action', href: url, target: '_blank', rel: 'noopener noreferrer' },
        SS.esc(link.name || '全文')
      );
      host.appendChild(a);
    }

    if (info.doi) {
      const a = SS.el(
        'a',
        {
          className: 'ss-action',
          href: 'https://doi.org/' + encodeURIComponent(info.doi),
          target: '_blank',
          rel: 'noopener noreferrer',
        },
        'DOI'
      );
      host.appendChild(a);
    }
  }

  /* ------------------------------------------------------------
     notes
     ------------------------------------------------------------ */
  async function getNotes() {
    const stored = await SS.storageGet('notes');
    return stored.notes || {};
  }

  async function saveNote(pmid, patch) {
    const notes = await getNotes();
    const prev = notes[pmid] || { pmid, added: Date.now(), tags: [], note: '', highlights: [] };
    const next = Object.assign({}, prev, patch, { pmid, updated: Date.now() });
    notes[pmid] = next;
    await SS.storageSet({ notes });
    return next;
  }

  function openNoteCard(info) {
    document.querySelectorAll('.ss-card').forEach((n) => n.remove());
    const card = SS.el('div', { className: 'ss-card' });
    card.innerHTML =
      '<div class="ss-card-head">文献笔记<button type="button" class="ss-close" title="关闭">×</button></div>' +
      '<div class="ss-card-body">' +
      '<div class="ss-field"><label>标签（逗号分隔）</label><input type="text" class="ss-tags" placeholder="如：肝癌, 机制"></div>' +
      '<div class="ss-field"><label>备注</label><textarea class="ss-note" placeholder="记录你的想法…"></textarea></div>' +
      '<div class="ss-taglist"></div>' +
      '<div class="ss-card-foot">' +
      '<button type="button" class="ss-action ss-delete">删除</button>' +
      '<button type="button" class="ss-action ss-primary ss-save">保存</button>' +
      '</div></div>';

    const tagsInput = card.querySelector('.ss-tags');
    const noteInput = card.querySelector('.ss-note');

    getNotes().then((notes) => {
      const rec = notes[info.pmid];
      if (rec) {
        tagsInput.value = (rec.tags || []).join(', ');
        noteInput.value = rec.note || '';
      }
    });

    card.querySelector('.ss-close').addEventListener('click', () => card.remove());
    card.querySelector('.ss-save').addEventListener('click', async () => {
      const tags = tagsInput.value
        .split(/[,，;；]/)
        .map((t) => t.trim())
        .filter(Boolean);
      await saveNote(info.pmid, {
        title: info.title,
        journal: (info.record && info.record.title) || info.journalTitle,
        year: (info.date || '').slice(0, 4),
        doi: info.doi,
        authors: (info.authors || []).slice(0, 6),
        tags,
        note: noteInput.value,
      });
      card.remove();
      flash('已保存');
    });
    card.querySelector('.ss-delete').addEventListener('click', async () => {
      const notes = await getNotes();
      delete notes[info.pmid];
      await SS.storageSet({ notes });
      card.remove();
      flash('已删除');
    });

    document.body.appendChild(card);
  }

  function flash(text) {
    const tip = SS.el('div', { className: 'ss-toast' }, SS.esc(text));
    document.body.appendChild(tip);
    setTimeout(() => tip.remove(), 1600);
  }

  /* ------------------------------------------------------------
     highlights
     ------------------------------------------------------------ */
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'MARK']);

  function articleRoot() {
    return (
      document.querySelector('.abstract-content') ||
      document.querySelector('#abstract') ||
      document.querySelector('.article-details') ||
      document.body
    );
  }

  function collectText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (parent.closest('.ss-panel, .ss-card, .ss-badges, .ss-toolbar, .ss-hl-pop')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    let text = '';
    while (walker.nextNode()) {
      nodes.push({ node: walker.currentNode, start: text.length });
      text += walker.currentNode.nodeValue;
    }
    return { nodes, text };
  }

  function locate(nodes, offset) {
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      if (offset >= nodes[i].start) {
        return { node: nodes[i].node, offset: offset - nodes[i].start };
      }
    }
    return nodes.length ? { node: nodes[0].node, offset: 0 } : null;
  }

  function wrapRange(startNode, startOff, endNode, endOff) {
    const range = document.createRange();
    range.setStart(startNode, startOff);
    range.setEnd(endNode, endOff);
    const mark = document.createElement('mark');
    mark.className = 'ss-hl';
    try {
      range.surroundContents(mark);
    } catch (err) {
      mark.appendChild(range.extractContents());
      range.insertNode(mark);
    }
    return mark;
  }

  function applyOneHighlight(quote) {
    const root = articleRoot();
    if (!root || !quote) return false;
    const { nodes, text } = collectText(root);
    if (!text) return false;
    let idx = text.indexOf(quote);
    if (idx < 0) {
      const squash = (s) => s.replace(/\s+/g, ' ');
      const flatQuote = squash(quote);
      const flatText = squash(text);
      const j = flatText.indexOf(flatQuote);
      if (j < 0) return false;
      // map back approximately by walking words
      idx = text.indexOf(quote.split(/\s+/)[0]);
      if (idx < 0) return false;
    }
    const start = locate(nodes, idx);
    const end = locate(nodes, idx + quote.length);
    if (!start || !end) return false;
    const mark = wrapRange(start.node, start.offset, end.node, end.offset);
    mark.title = '点击移除高亮';
    mark.addEventListener('click', async () => {
      const plain = mark.textContent;
      mark.replaceWith(document.createTextNode(plain));
      const notes = await getNotes();
      const rec = notes[articleCtx.pmid];
      if (rec) {
        rec.highlights = (rec.highlights || []).filter((h) => h.quote !== quote);
        await SS.storageSet({ notes });
      }
    });
    return true;
  }

  async function initHighlights(info) {
    const notes = await getNotes();
    const rec = notes[info.pmid];
    for (const h of (rec && rec.highlights) || []) {
      applyOneHighlight(h.quote);
    }

    let pop = null;
    const removePop = () => {
      if (pop) {
        pop.remove();
        pop = null;
      }
    };

    document.addEventListener('mouseup', (event) => {
      if (event.target && event.target.closest && event.target.closest('.ss-hl-pop')) return;
      removePop();
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const text = sel.toString().trim();
      if (!text || text.length > 600) return;
      const root = articleRoot();
      if (!root || !root.contains(sel.anchorNode)) return;
      if (sel.anchorNode.parentElement && sel.anchorNode.parentElement.closest('.ss-panel, .ss-card')) return;

      const rect = sel.getRangeAt(0).getBoundingClientRect();
      pop = SS.el('button', { className: 'ss-hl-pop', type: 'button' }, '高亮');
      pop.style.left = window.scrollX + rect.left + 'px';
      pop.style.top = window.scrollY + rect.bottom + 6 + 'px';
      pop.addEventListener('click', async () => {
        const range = sel.getRangeAt(0);
        const mark = document.createElement('mark');
        mark.className = 'ss-hl';
        try {
          range.surroundContents(mark);
        } catch (err) {
          mark.appendChild(range.extractContents());
          range.insertNode(mark);
        }
        mark.title = '点击移除高亮';
        const quote = mark.textContent;
        await saveNote(info.pmid, {});
        const notes2 = await getNotes();
        const rec2 = notes2[info.pmid];
        rec2.highlights = rec2.highlights || [];
        if (!rec2.highlights.some((h) => h.quote === quote)) {
          rec2.highlights.push({ quote, created: Date.now() });
          await SS.storageSet({ notes: notes2 });
        }
        removePop();
        sel.removeAllRanges();
      });
      document.body.appendChild(pop);
    });

    document.addEventListener('mousedown', (event) => {
      if (pop && event.target !== pop) removePop();
    });
  }
})();
