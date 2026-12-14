/* Shared helpers for content scripts, popup and options. */
(function (global) {
  'use strict';

  const SS = (global.SS = global.SS || {});

  SS.META_COLS = [
    'medabbr', 'isoabbr', 'issn', 'eissn', 'title',
    'if', 'jcrQ', 'jcrCat', 'jcrRank',
    'cas', 'casTop', 'casCat', 'casCatEn',
    'review', 'warn', 'wos', 'oa',
  ];

  /** 0007-9235 -> 00079235 */
  SS.normIssn = function (value) {
    const v = String(value || '').toUpperCase().replace(/[^0-9X]/g, '');
    return v.length === 8 ? v : '';
  };

  /** "Nat. Commun." / "nat commun" -> "nat commun" */
  SS.normAbbr = function (value) {
    return String(value || '')
      .toLowerCase()
      .trim()
      .replace(/\.+$/, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  /** Loose title key: punctuation / case / dashes folded away. */
  SS.normTitle = function (value) {
    return String(value || '')
      .toLowerCase()
      .trim()
      .replace(/&/g, ' and ')
      .replace(/[\u2010-\u2015]/g, '-')
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  /**
   * Pull the journal abbreviation out of a PubMed citation line:
   *   "Nat Commun. 2024 Jan 5;15(1):123."      -> "Nat Commun"
   *   "N Engl J Med. 2024;390(1):1-11. doi:…"  -> "N Engl J Med"
   */
  SS.parseJournalAbbr = function (text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t || /^\d/.test(t)) return '';
    let m = t.match(/^(.+?)\.\s*(?=\d{4}\b|\d{1,2}\s+[A-Z][a-z]{2}\b|[A-Z][a-z]{2}[-–]\d)/);
    if (m) return m[1].trim();
    m = t.match(/^(.+?)\.\s/);
    if (m) return m[1].trim();
    m = t.match(/^([^.]+)\./);
    return m ? m[1].trim() : '';
  };

  SS.esc = function (value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  /** Trim a float for display: 56.1, 5.25, 0.9 */
  SS.fmtIf = function (value) {
    const n = Number(value);
    if (!isFinite(n)) return '';
    if (n >= 100) return n.toFixed(0);
    if (n >= 10) return n.toFixed(1).replace(/\.0$/, '');
    return String(Math.round(n * 100) / 100);
  };

  SS.quartileClass = function (q) {
    return String(q || '').toLowerCase();
  };

  /** Minimal element builder. */
  SS.el = function (tag, attrs, html) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const key of Object.keys(attrs)) {
        if (key === 'className') node.className = attrs[key];
        else if (key === 'dataset') Object.assign(node.dataset, attrs[key]);
        else if (attrs[key] != null) node.setAttribute(key, attrs[key]);
      }
    }
    if (html != null) node.innerHTML = html;
    return node;
  };

  SS.debounce = function (fn, wait) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  };

  SS.storageGet = function (keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
  };

  /**
   * RFC-4180-ish CSV/TSV parser with delimiter sniffing.
   * Returns string[][] (empty rows dropped).
   */
  SS.parseCsv = function (text) {
    const src = String(text || '').replace(/^\uFEFF/, '');
    const firstLine = src.slice(0, src.indexOf('\n') === -1 ? src.length : src.indexOf('\n'));
    const counts = { ',': 0, '\t': 0, ';': 0 };
    let quoted = false;
    for (let i = 0; i < firstLine.length; i += 1) {
      const c = firstLine[i];
      if (c === '"') quoted = !quoted;
      else if (!quoted && counts[c] !== undefined) counts[c] += 1;
    }
    const delim = counts['\t'] > counts[','] && counts['\t'] >= counts[';']
      ? '\t'
      : counts[';'] > counts[','] ? ';' : ',';

    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i += 1; }
          else inQuotes = false;
        } else field += ch;
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        row.push(field);
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch !== '\r') {
        field += ch;
      }
    }
    if (field || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter((r) => r.some((c) => c.trim() !== ''));
  };

  SS.storageSet = function (items) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(items, () => {
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message || 'storage write failed'));
        else resolve();
      });
    });
  };

  /** Send a message to the service worker; resolves to null on failure. */
  SS.send = function (message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) resolve(null);
          else resolve(response || null);
        });
      } catch (err) {
        resolve(null);
      }
    });
  };
})(typeof window !== 'undefined' ? window : self);
