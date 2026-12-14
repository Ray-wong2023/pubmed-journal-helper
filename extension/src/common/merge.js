/* Build a journal dataset from user-supplied source files, entirely in the browser.
 *
 * Inputs are the raw exports users already have access to:
 *   - JCR export (Clarivate)             -> impact factor + quartile + category rank
 *   - 中科院分区表 export                  -> CAS block + Top + review
 *   - NLM J_Entrez.txt (optional)        -> PubMed abbreviation <-> ISSN bridge
 *
 * Nothing here talks to the network.
 */
(function (global) {
  'use strict';

  const SS = (global.SS = global.SS || {});

  const COLS = [
    'medabbr', 'isoabbr', 'issn', 'eissn', 'title',
    'if', 'jcrQ', 'jcrCat', 'jcrRank',
    'cas', 'casTop', 'casCat', 'casCatEn',
    'review', 'warn', 'wos', 'oa',
  ];
  const IDX = {};
  COLS.forEach((c, i) => { IDX[c] = i; });

  function hkey(h) {
    return String(h || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function findCol(headers, tests) {
    for (let i = 0; i < headers.length; i += 1) {
      const h = hkey(headers[i]);
      for (const t of tests) {
        if (t instanceof RegExp ? t.test(h) : h === t) return i;
      }
    }
    return -1;
  }

  function num(value) {
    if (value == null) return null;
    let v = String(value).trim();
    if (!v || /^(n\/?a|na|-|—)$/i.test(v)) return null;
    let sign = 1;
    if (v[0] === '<') { sign = 0.5; v = v.slice(1); }
    const n = Number(v.replace(/[^\d.\-]/g, ''));
    if (!isFinite(n)) return null;
    return Math.round(n * sign * 1000) / 1000;
  }

  function bool(value) {
    return /^(1|true|yes|y|是|top|t)$/i.test(String(value == null ? '' : value).trim()) ? 1 : 0;
  }

  function quart(value) {
    const v = String(value == null ? '' : value).toUpperCase().trim();
    const m = v.match(/Q?([1-4])/);
    return m ? 'Q' + m[1] : null;
  }

  function splitIssnCell(value) {
    const parts = String(value || '').split(/[/;,\s]+/).filter(Boolean);
    return [SS.normIssn(parts[0] || ''), SS.normIssn(parts[1] || '')];
  }

  /* ------------------------------------------------------------------ */
  function buildDataset(input) {
    const records = new Map();
    const issnIndex = new Map();
    const titleIndex = new Map();
    const stats = { jcrRows: 0, casRows: 0, nlmRows: 0 };

    function upsert(issn, eissn, title) {
      const keys = [issn, eissn].filter(Boolean);
      for (const key of keys) {
        const pk = issnIndex.get(key);
        if (pk) {
          const rec = records.get(pk);
          if (title && !rec.title) rec.title = title;
          for (const k of keys) if (!issnIndex.has(k)) issnIndex.set(k, pk);
          return rec;
        }
      }
      const tk = SS.normTitle(title);
      if (tk && titleIndex.has(tk)) {
        const pk = titleIndex.get(tk);
        for (const k of keys) if (!issnIndex.has(k)) issnIndex.set(k, pk);
        return records.get(pk);
      }
      const pk = keys[0] || (tk ? 't:' + tk : '');
      if (!pk) return null;
      const rec = {
        medabbr: null, isoabbr: null, issn: issn || null, eissn: eissn || null,
        title: title || null, if: null, jcrQ: null, jcrCat: null, jcrRank: null,
        cas: null, casTop: 0, casCat: null, casCatEn: null,
        review: 0, warn: null, wos: null, oa: 0,
      };
      records.set(pk, rec);
      for (const k of keys) issnIndex.set(k, pk);
      if (tk) titleIndex.set(tk, pk);
      return rec;
    }

    /* ---- NLM bridge -------------------------------------------------- */
    const nlmByIssn = new Map();
    const nlmByTitle = new Map();
    if (input.nlmText) {
      let block = {};
      const flush = () => {
        if (!block.JournalTitle) { block = {}; return; }
        const rec = {
          medabbr: (block.MedAbbr || '').trim(),
          isoabbr: (block.IsoAbbr || '').trim(),
          title: block.JournalTitle.trim(),
          issn: SS.normIssn(block['ISSN (Print)'] || ''),
          eissn: SS.normIssn(block['ISSN (Online)'] || ''),
        };
        for (const key of [rec.issn, rec.eissn]) {
          if (key && !nlmByIssn.has(key)) nlmByIssn.set(key, rec);
        }
        const tk = SS.normTitle(rec.title);
        if (tk && !nlmByTitle.has(tk)) nlmByTitle.set(tk, rec);
        stats.nlmRows += 1;
        block = {};
      };
      for (const line of String(input.nlmText).split(/\r?\n/)) {
        if (line.startsWith('----')) { flush(); continue; }
        const pos = line.indexOf(': ');
        if (pos > 0) block[line.slice(0, pos).trim()] = line.slice(pos + 2).trim();
      }
      flush();
    }

    /* ---- JCR ---------------------------------------------------------- */
    if (input.jcrText) {
      const table = SS.parseCsv(input.jcrText);
      if (table.length > 1) {
        const headers = table[0];
        const iTitle = findCol(headers, [/^(full )?journal( name)?$/, /^journal title$/, /^刊名$/, /^期刊名称$/]);
        const iIssn = findCol(headers, [/^issn$/, /^issn \(print\)$/, /^print issn$/]);
        const iEissn = findCol(headers, [/^e-?issn$/, /^issn \(online\)$/, /^online issn$/]);
        const iIf = findCol(headers, [/impact factor/, /\bjif\b/, /^if\b/, /^if /, /影响因子/]);
        const iWos = findCol(headers, [/web of science/, /^index$/, /^收录$/]);

        // group (category, quartile, rank) columns; supports "Category_1 ... Q_1" exports
        const groups = [];
        const qCols = [];
        headers.forEach((h, i) => { if (/quartile/i.test(h)) qCols.push(i); });
        for (const qi of qCols) {
          const suffix = (headers[qi].match(/_(\d+)\s*$/) || [])[1];
          let cat = -1;
          let rank = -1;
          if (suffix) {
            cat = findCol(headers, [new RegExp('^category[_ ]?' + suffix + '$')]);
            rank = findCol(headers, [new RegExp('^if rank[^_]*_' + suffix + '$'), new RegExp('^rank_' + suffix + '$')]);
          }
          if (cat < 0) cat = findCol(headers, [/^category/, /^学科$/, /^jcr category$/]);
          if (rank < 0) rank = findCol(headers, [/^if rank/, /^rank$/, /^排名$/]);
          groups.push({ q: qi, cat, rank });
        }
        if (!groups.length) {
          const cat = findCol(headers, [/^category/, /^学科$/]);
          const rank = findCol(headers, [/^rank$/, /^排名$/]);
          if (cat >= 0) groups.push({ q: -1, cat, rank });
        }

        if (iTitle >= 0) {
          for (let r = 1; r < table.length; r += 1) {
            const row = table[r];
            const title = (row[iTitle] || '').trim();
            if (!title) continue;
            const issn = iIssn >= 0 ? SS.normIssn(row[iIssn]) : '';
            const eissn = iEissn >= 0 ? SS.normIssn(row[iEissn]) : '';
            const rec = upsert(issn, eissn, title);
            if (!rec) continue;
            stats.jcrRows += 1;
            if (iIf >= 0) rec.if = num(row[iIf]);
            if (iWos >= 0 && (row[iWos] || '').trim()) rec.wos = row[iWos].trim();
            let best = null;
            for (const g of groups) {
              if (g.q < 0) continue;
              const q = quart(row[g.q]);
              if (!q) continue;
              if (!best || q < best.q) {
                best = {
                  q,
                  cat: g.cat >= 0 ? (row[g.cat] || '').trim() : '',
                  rank: g.rank >= 0 ? (row[g.rank] || '').trim() : '',
                };
              }
            }
            if (best) {
              rec.jcrQ = best.q;
              if (best.cat) rec.jcrCat = best.cat;
              if (best.rank) rec.jcrRank = best.rank;
            }
          }
        }
      }
    }

    /* ---- CAS partition table ------------------------------------------ */
    if (input.casText) {
      const table = SS.parseCsv(input.casText);
      if (table.length > 1) {
        const headers = table[0];
        const iTitle = findCol(headers, [/^journal$/, /^journal name$/, /^刊名$/, /^期刊名称$/, /^期刊$/]);
        const iIssn = findCol(headers, [/^issn$/, /^issn \(print\)$/]);
        const iEissn = findCol(headers, [/^eissn$/, /^e-issn$/, /^issn \(online\)$/]);
        const iBoth = findCol(headers, [/^issn\s*\/\s*eissn$/, /^issn\/eissn$/]);
        const iYear = findCol(headers, [/^年份$/, /^year$/, /^年度$/]);
        const iCas = findCol(headers, [/大类分区/, /^分区$/, /^block$/, /^cas$/, /中科院分区/]);
        const iCat = findCol(headers, [/^大类$/, /^大类中文名$/, /^学科大类$/, /^category$/]);
        const iCatEn = findCol(headers, [/^大类英文名$/]);
        const iTop = findCol(headers, [/^top/, /^top期刊$/, /是否top/, /是否\s*top/]);
        const iReview = findCol(headers, [/^review$/, /^综述$/, /综述期刊/]);
        const iWos = findCol(headers, [/web of science/, /^收录$/]);

        if (iTitle >= 0) {
          // keep only the newest year when the export stacks several years
          let rows = table.slice(1);
          if (iYear >= 0) {
            const years = rows.map((r) => Number(((r[iYear] || '').match(/\d{4}/) || [0])[0]));
            const maxYear = Math.max(...years.filter(Boolean), 0);
            if (maxYear) rows = rows.filter((r, i) => !years[i] || years[i] === maxYear);
          }
          for (const row of rows) {
            const title = (row[iTitle] || '').trim();
            if (!title) continue;
            let issn = iIssn >= 0 ? SS.normIssn(row[iIssn]) : '';
            let eissn = iEissn >= 0 ? SS.normIssn(row[iEissn]) : '';
            if (iBoth >= 0 && !issn && !eissn) {
              const pair = splitIssnCell(row[iBoth]);
              issn = pair[0];
              eissn = pair[1];
            }
            const rec = upsert(issn, eissn, title);
            if (!rec) continue;
            stats.casRows += 1;

            const casCell = iCas >= 0 ? String(row[iCas] || '') : '';
            const catCell = iCat >= 0 ? String(row[iCat] || '') : '';
            const hit = casCell.match(/[1-4]/) || catCell.match(/([1-4])\s*区/);
            if (hit) rec.cas = Number(hit[1] || hit[0]);
            if (catCell) rec.casCat = catCell.replace(/[1-4]\s*区/g, '').trim() || rec.casCat;
            if (iCatEn >= 0 && row[iCatEn]) rec.casCatEn = row[iCatEn].trim();
            if (iTop >= 0) rec.casTop = bool(row[iTop]);
            if (iReview >= 0) rec.review = bool(row[iReview]);
            if (iWos >= 0 && row[iWos]) rec.wos = rec.wos || row[iWos].trim();
          }
        }
      }
    }

    /* ---- attach NLM abbreviations ------------------------------------- */
    for (const rec of records.values()) {
      const hit =
        (rec.issn && nlmByIssn.get(rec.issn)) ||
        (rec.eissn && nlmByIssn.get(rec.eissn)) ||
        nlmByTitle.get(SS.normTitle(rec.title));
      if (!hit) continue;
      rec.medabbr = hit.medabbr || null;
      rec.isoabbr = hit.isoabbr || null;
      if (!rec.issn && hit.issn) rec.issn = hit.issn;
      if (!rec.eissn && hit.eissn) rec.eissn = hit.eissn;
    }

    /* ---- emit --------------------------------------------------------- */
    const rows = [];
    let withIf = 0;
    let withCas = 0;
    let withAbbr = 0;
    for (const rec of records.values()) {
      if (rec.if == null && rec.cas == null && !rec.warn) continue;
      if (rec.if != null) withIf += 1;
      if (rec.cas != null) withCas += 1;
      if (rec.medabbr) withAbbr += 1;
      rows.push(COLS.map((c) => rec[c]));
    }
    rows.sort((a, b) => (b[IDX.if] == null ? -1 : b[IDX.if]) - (a[IDX.if] == null ? -1 : a[IDX.if]));

    return {
      meta: {
        cols: COLS,
        count: rows.length,
        ifYear: input.ifYear || '导入数据',
        casYear: input.casYear || '',
        built: new Date().toISOString().slice(0, 10),
        custom: true,
        sources: ['JCR 导入', '分区表导入', input.nlmText ? 'NLM J_Entrez' : '无 NLM 映射'].filter(Boolean),
      },
      rows,
      stats: Object.assign({ total: rows.length, withIf, withCas, withAbbr }, stats),
    };
  }

  SS.buildDataset = buildDataset;
  SS.DATASET_COLS = COLS;
})(typeof window !== 'undefined' ? window : self);
