/* Data import wizard: read local exports, merge in-browser, store as customDB. */
(function () {
  'use strict';

  const SS = window.SS;
  const $ = (sel) => document.querySelector(sel);

  const files = { jcr: null, cas: null, nlm: null };
  let pending = null;

  init();

  function init() {
    document.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => $('#' + btn.dataset.pick).click());
    });
    bindSlot('jcr', 'fileJcr', 'slotJcr', 'nameJcr');
    bindSlot('cas', 'fileCas', 'slotCas', 'nameCas');
    bindSlot('nlm', 'fileNlm', 'slotNlm', 'nameNlm');

    $('#build').addEventListener('click', build);
    $('#useSample').addEventListener('click', useSample);
    $('#clearCustom').addEventListener('click', clearCustom);

    refreshCurrent();
  }

  function bindSlot(key, inputId, slotId, nameId) {
    const input = $('#' + inputId);
    const slot = $('#' + slotId);
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (file) loadFile(key, file, slot, nameId);
    });

    ['dragenter', 'dragover'].forEach((evt) =>
      slot.addEventListener(evt, (e) => {
        e.preventDefault();
        slot.classList.add('drag');
      })
    );
    ['dragleave', 'drop'].forEach((evt) =>
      slot.addEventListener(evt, (e) => {
        e.preventDefault();
        slot.classList.remove('drag');
      })
    );
    slot.addEventListener('drop', (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) loadFile(key, file, slot, nameId);
    });
  }

  async function loadFile(key, file, slot, nameId) {
    try {
      const text = await file.text();
      files[key] = { name: file.name, text, size: file.size };
      slot.classList.add('filled');
      $('#' + nameId).textContent =
        file.name + ' · ' + (file.size / 1024 / 1024).toFixed(2) + ' MB · ' + text.split(/\r?\n/).length + ' 行';
      pending = null;
      $('#summary').hidden = true;
    } catch (err) {
      tip('读取文件失败：' + err.message, 'err');
    }
  }

  async function build() {
    if (!files.jcr && !files.cas) {
      tip('至少选择一个 JCR 或分区表文件', 'err');
      return;
    }
    tip('解析中，23k 行数据通常需要几秒…');
    $('#build').disabled = true;
    await new Promise((r) => setTimeout(r, 30));

    try {
      const out = SS.buildDataset({
        jcrText: files.jcr ? files.jcr.text : '',
        casText: files.cas ? files.cas.text : '',
        nlmText: files.nlm ? files.nlm.text : '',
        ifYear: $('#ifYear').value.trim() || '导入数据',
        casYear: $('#casYear').value.trim() || '',
      });
      pending = out;
      renderSummary(out);
      if (!out.rows.length) {
        tip('没有解析到有效记录，请检查表头是否包含期刊名 / ISSN / 影响因子 等列', 'err');
      } else {
        tip('解析完成，确认无误后点击「保存并启用」', 'ok');
        $('#saveBar').hidden = false;
      }
    } catch (err) {
      tip('解析失败：' + err.message, 'err');
    } finally {
      $('#build').disabled = false;
    }
  }

  function renderSummary(out) {
    const s = out.stats;
    const rows = [
      ['期刊总数', '<b>' + s.total + '</b>'],
      ['有影响因子', '<b>' + s.withIf + '</b>'],
      ['有分区', '<b>' + s.withCas + '</b>'],
      ['有期刊缩写（列表页识别）', '<b>' + s.withAbbr + '</b>'],
      ['读取的 JCR 行数', s.jcrRows],
      ['读取的分区表行数', s.casRows],
      ['读取的 NLM 期刊数', s.nlmRows],
    ];
    const warn =
      s.withAbbr === 0
        ? '<p class="tip err">没有期刊缩写映射：PubMed 列表页只显示缩写，将无法识别期刊。建议补上 J_Entrez.txt。</p>'
        : s.withAbbr < s.withIf * 0.5
        ? '<p class="tip err">缩写覆盖率偏低（' + Math.round((s.withAbbr / Math.max(1, s.withIf)) * 100) + '%），列表页部分期刊会识别不到。</p>'
        : '';

    const summary = $('#summary');
    summary.innerHTML =
      '<table>' +
      rows.map(([k, v]) => '<tr><th>' + k + '</th><td>' + v + '</td></tr>').join('') +
      '</table>' +
      warn;
    summary.hidden = false;

    // add the save bar once
    if (!$('#saveBar')) {
      const bar = document.createElement('div');
      bar.id = 'saveBar';
      bar.className = 'row';
      bar.hidden = true;
      bar.innerHTML =
        '<button type="button" class="btn primary" id="save">保存并启用</button>' +
        '<span class="dim">保存后打开 PubMed 即可生效</span>';
      summary.insertAdjacentElement('afterend', bar);
      $('#save').addEventListener('click', save);
    }
    const bar = $('#saveBar');
    bar.hidden = !out.rows.length;
  }

  async function save() {
    if (!pending) return;
    try {
      await SS.storageSet({ customDB: { meta: pending.meta, rows: pending.rows } });
      await SS.send({ type: 'ss:reload' });
      tip('已保存，共 ' + pending.rows.length + ' 本期刊。打开 PubMed 即可看到效果。', 'ok');
      const saved = $('#savedTip');
      saved.classList.add('show');
      setTimeout(() => saved.classList.remove('show'), 1600);
      pending = null;
      refreshCurrent();
    } catch (err) {
      tip('保存失败：' + err.message, 'err');
    }
  }

  async function useSample() {
    await chrome.storage.local.remove('customDB');
    await SS.send({ type: 'ss:reload' });
    tip('已恢复示例数据', 'ok');
    refreshCurrent();
  }

  async function clearCustom() {
    if (!confirm('清除已导入的数据，回到示例数据？')) return;
    await chrome.storage.local.remove('customDB');
    await SS.send({ type: 'ss:reload' });
    tip('已清除自定义数据', 'ok');
    refreshCurrent();
  }

  async function refreshCurrent() {
    const info = await SS.send({ type: 'ss:meta' });
    if (!info || !info.ok) return;
    const s = info.stats || {};
    const source = info.source === 'custom' ? '自定义数据' : '示例数据';
    tip(
      `当前：${source} · ${s.total || 0} 本期刊 · 有 IF ${s.withIf || 0} · 有分区 ${s.withCas || 0} · 缩写 ${s.abbr || 0}`,
      info.source === 'custom' ? 'ok' : ''
    );
  }

  function tip(message, cls) {
    const node = $('#tip');
    node.textContent = message;
    node.className = 'tip' + (cls ? ' ' + cls : '');
  }
})();
