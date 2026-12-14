/* Notes manager: browse, search, edit and export saved articles. */
(function () {
  'use strict';

  const SS = window.SS;
  const $ = (sel) => document.querySelector(sel);

  let notes = {};
  let query = '';
  let activeTag = '';
  let editingPmid = null;

  init();

  async function init() {
    await reload();
    $('#search').addEventListener('input', (e) => {
      query = e.target.value.trim().toLowerCase();
      render();
    });
    $('#exportJson').addEventListener('click', exportJson);
    $('#exportMd').addEventListener('click', exportMarkdown);
    $('#modalClose').addEventListener('click', closeModal);
    $('#editSave').addEventListener('click', saveModal);
    $('#editDelete').addEventListener('click', deleteModal);
    $('#modal').addEventListener('click', (e) => {
      if (e.target.id === 'modal') closeModal();
    });
  }

  async function reload() {
    const stored = await SS.storageGet('notes');
    notes = stored.notes || {};
    render();
  }

  function items() {
    return Object.values(notes)
      .filter((n) => n && n.pmid)
      .sort((a, b) => (b.updated || b.added || 0) - (a.updated || a.added || 0));
  }

  function allTags() {
    const counter = new Map();
    for (const n of items()) {
      for (const t of n.tags || []) counter.set(t, (counter.get(t) || 0) + 1);
    }
    return [...counter.entries()].sort((a, b) => b[1] - a[1]);
  }

  function matches(n) {
    if (activeTag && !(n.tags || []).includes(activeTag)) return false;
    if (!query) return true;
    const hay = [n.title, n.journal, n.note, (n.tags || []).join(' '), n.pmid, n.doi]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(query);
  }

  function render() {
    const list = $('#list');
    const empty = $('#empty');
    list.innerHTML = '';

    const tagbar = $('#tagbar');
    tagbar.innerHTML = '';
    for (const [tag, count] of allTags()) {
      const chip = document.createElement('span');
      chip.className = 'tag-chip' + (activeTag === tag ? ' active' : '');
      chip.textContent = tag + ' ' + count;
      chip.addEventListener('click', () => {
        activeTag = activeTag === tag ? '' : tag;
        render();
      });
      tagbar.appendChild(chip);
    }

    const visible = items().filter(matches);
    $('#count').textContent = visible.length + ' / ' + items().length + ' 条';

    if (!items().length) {
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    for (const n of visible) {
      list.appendChild(card(n));
    }
    if (!visible.length) {
      const none = document.createElement('div');
      none.className = 'empty';
      none.innerHTML = '<p>没有匹配的条目</p>';
      list.appendChild(none);
    }
  }

  function card(n) {
    const el = document.createElement('article');
    el.className = 'item';

    const head = document.createElement('div');
    head.className = 'item-head';

    const main = document.createElement('div');
    main.style.minWidth = '0';
    main.style.flex = '1';

    const title = document.createElement('h3');
    title.className = 'item-title';
    const link = document.createElement('a');
    link.href = 'https://pubmed.ncbi.nlm.nih.gov/' + encodeURIComponent(n.pmid) + '/';
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = n.title || '(无标题) PMID ' + n.pmid;
    title.appendChild(link);
    main.appendChild(title);

    const meta = document.createElement('p');
    meta.className = 'item-meta';
    const bits = [];
    if (n.journal) bits.push(SS.esc(n.journal));
    if (n.year) bits.push(SS.esc(n.year));
    bits.push('PMID ' + SS.esc(n.pmid));
    if (n.doi) bits.push('DOI ' + SS.esc(n.doi));
    meta.innerHTML = bits.join('<span class="dot">·</span>');
    main.appendChild(meta);

    if (n.note) {
      const note = document.createElement('div');
      note.className = 'item-note';
      note.textContent = n.note;
      main.appendChild(note);
    }

    if ((n.tags || []).length) {
      const tags = document.createElement('div');
      tags.className = 'item-tags';
      for (const t of n.tags) {
        const span = document.createElement('span');
        span.className = 'tag';
        span.textContent = t;
        tags.appendChild(span);
      }
      main.appendChild(tags);
    }

    if ((n.highlights || []).length) {
      const hl = document.createElement('div');
      hl.className = 'item-meta';
      hl.textContent = '高亮 ' + n.highlights.length + ' 处';
      main.appendChild(hl);
    }

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'btn';
    edit.textContent = '编辑';
    edit.addEventListener('click', () => openModal(n));

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn danger';
    del.textContent = '删除';
    del.addEventListener('click', async () => {
      if (!confirm('删除这条记录？')) return;
      delete notes[n.pmid];
      await SS.storageSet({ notes });
      render();
    });

    actions.append(edit, del);
    head.append(main, actions);
    el.appendChild(head);
    return el;
  }

  /* ---------------- modal ---------------- */
  function openModal(n) {
    editingPmid = n.pmid;
    $('#modalTitle').textContent = n.title ? n.title.slice(0, 40) : '编辑';
    $('#editTags').value = (n.tags || []).join(', ');
    $('#editNote').value = n.note || '';
    $('#modal').hidden = false;
    $('#editNote').focus();
  }

  function closeModal() {
    $('#modal').hidden = true;
    editingPmid = null;
  }

  async function saveModal() {
    if (!editingPmid || !notes[editingPmid]) return closeModal();
    const tags = $('#editTags')
      .value.split(/[,，;；]/)
      .map((t) => t.trim())
      .filter(Boolean);
    notes[editingPmid].tags = tags;
    notes[editingPmid].note = $('#editNote').value;
    notes[editingPmid].updated = Date.now();
    await SS.storageSet({ notes });
    closeModal();
    render();
  }

  async function deleteModal() {
    if (!editingPmid) return closeModal();
    if (!confirm('删除这条记录？')) return;
    delete notes[editingPmid];
    await SS.storageSet({ notes });
    closeModal();
    render();
  }

  /* ---------------- export ---------------- */
  function download(name, text, type) {
    const blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function exportJson() {
    download(
      'pubmed-notes-' + new Date().toISOString().slice(0, 10) + '.json',
      JSON.stringify({ exported: new Date().toISOString(), notes }, null, 2),
      'application/json'
    );
  }

  function exportMarkdown() {
    const lines = ['# 文献库', '', '导出时间：' + new Date().toLocaleString(), ''];
    for (const n of items()) {
      lines.push('## ' + (n.title || 'PMID ' + n.pmid));
      lines.push('');
      const meta = [n.journal, n.year, 'PMID: ' + n.pmid, n.doi ? 'DOI: ' + n.doi : '']
        .filter(Boolean)
        .join(' · ');
      lines.push(meta);
      lines.push('');
      if ((n.tags || []).length) lines.push('标签：' + n.tags.join('、'));
      if (n.note) {
        lines.push('');
        lines.push('> ' + n.note.replace(/\n/g, '\n> '));
      }
      for (const h of n.highlights || []) {
        lines.push('');
        lines.push('- 高亮：' + h.quote);
      }
      lines.push('');
      lines.push('---');
      lines.push('');
    }
    download('pubmed-notes-' + new Date().toISOString().slice(0, 10) + '.md', lines.join('\n'), 'text/markdown;charset=utf-8');
  }
})();
