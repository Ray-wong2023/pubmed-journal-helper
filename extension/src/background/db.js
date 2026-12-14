/* Journal database: load, index, resolve. Runs inside the service worker. */
(function (global) {
  'use strict';

  const SS = (global.SS = global.SS || {});

  function normIssn(value) {
    const v = String(value || '').toUpperCase().replace(/[^0-9X]/g, '');
    return v.length === 8 ? v : '';
  }

  function normAbbr(value) {
    return String(value || '')
      .toLowerCase()
      .trim()
      .replace(/\.+$/, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normTitle(value) {
    return String(value || '')
      .toLowerCase()
      .trim()
      .replace(/&/g, ' and ')
      .replace(/[\u2010-\u2015]/g, '-')
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function toRecord(cols, row) {
    const rec = {};
    for (let i = 0; i < cols.length; i += 1) {
      const v = row[i];
      rec[cols[i]] = v === undefined || v === '' ? null : v;
    }
    rec.cas = rec.cas == null ? null : Number(rec.cas);
    rec.if = rec.if == null ? null : Number(rec.if);
    rec.casTop = rec.casTop ? 1 : 0;
    rec.review = rec.review ? 1 : 0;
    rec.oa = rec.oa ? 1 : 0;
    return rec;
  }

  function build(payload, source) {
    const cols = (payload.meta && payload.meta.cols) || SS.META_COLS || [
      'medabbr', 'isoabbr', 'issn', 'eissn', 'title',
      'if', 'jcrQ', 'jcrCat', 'jcrRank',
      'cas', 'casTop', 'casCat', 'casCatEn',
      'review', 'warn', 'wos', 'oa',
    ];
    const rows = payload.rows || [];
    const byIssn = new Map();
    const byTitle = new Map();
    const byAbbr = new Map();

    const iIssn = cols.indexOf('issn');
    const iEissn = cols.indexOf('eissn');
    const iTitle = cols.indexOf('title');
    const iMed = cols.indexOf('medabbr');
    const iIso = cols.indexOf('isoabbr');

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (iIssn >= 0 && row[iIssn]) {
        const k = normIssn(row[iIssn]);
        if (k && !byIssn.has(k)) byIssn.set(k, i);
      }
      if (iEissn >= 0 && row[iEissn]) {
        const k = normIssn(row[iEissn]);
        if (k && !byIssn.has(k)) byIssn.set(k, i);
      }
      if (iTitle >= 0 && row[iTitle]) {
        const k = normTitle(row[iTitle]);
        if (k && !byTitle.has(k)) byTitle.set(k, i);
      }
      for (const idx of [iMed, iIso]) {
        if (idx >= 0 && row[idx]) {
          const k = normAbbr(row[idx]);
          if (k && !byAbbr.has(k)) byAbbr.set(k, i);
        }
      }
    }

    return {
      meta: payload.meta || {},
      source: source || 'bundled',
      cols,
      rows,
      byIssn,
      byTitle,
      byAbbr,
      record(i) {
        return i == null ? null : toRecord(cols, rows[i]);
      },
      resolve(cand) {
        if (!cand) return null;
        const issns = [cand.issn, cand.eissn].map(normIssn).filter(Boolean);
        for (const k of issns) {
          if (byIssn.has(k)) return this.record(byIssn.get(k));
        }
        if (cand.title) {
          const k = normTitle(cand.title);
          if (k && byTitle.has(k)) return this.record(byTitle.get(k));
        }
        if (cand.abbr) {
          const k = normAbbr(cand.abbr);
          if (k && byAbbr.has(k)) return this.record(byAbbr.get(k));
          // 允许 "Nat Commun" 与 "Nature Communications" 之间的首词兜底
          if (k && k.length >= 6) {
            const first = k.split(' ')[0];
            if (first.length >= 5) {
              for (const [abbrKey, i] of byAbbr) {
                if (abbrKey.startsWith(first + ' ') && abbrKey.length <= k.length + 6) {
                  return this.record(i);
                }
              }
            }
          }
        }
        return null;
      },
      stats() {
        let withIf = 0;
        let withCas = 0;
        const iIf = cols.indexOf('if');
        const iCas = cols.indexOf('cas');
        for (const row of rows) {
          if (iIf >= 0 && row[iIf] != null) withIf += 1;
          if (iCas >= 0 && row[iCas] != null) withCas += 1;
        }
        return { total: rows.length, withIf, withCas, abbr: byAbbr.size };
      },
    };
  }

  SS.buildDB = build;

  async function fetchBundled() {
    // data/journals.json is the maintainer's full local DB (not shipped publicly);
    // data/sample-journals.json ships with the public build.
    for (const path of ['data/journals.json', 'data/sample-journals.json']) {
      try {
        const response = await fetch(chrome.runtime.getURL(path));
        if (response.ok) return await response.json();
      } catch (err) {
        /* file absent — try the next one */
      }
    }
    return { meta: { cols: [], count: 0 }, rows: [] };
  }

  SS.loadDB = async function loadDB() {
    let custom = null;
    try {
      const stored = await chrome.storage.local.get('customDB');
      custom = stored.customDB;
    } catch (err) {
      custom = null;
    }
    if (custom && Array.isArray(custom.rows) && custom.rows.length) {
      return build(custom, 'custom');
    }
    const payload = await fetchBundled();
    return build(payload, 'bundled');
  };
})(self);
