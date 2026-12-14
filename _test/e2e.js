/* End-to-end check of the extension against local PubMed DOM fixtures. */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const EXT = process.env.SS_EXT
  ? path.resolve(process.env.SS_EXT)
  : path.join(ROOT, 'extension');
const FIX = path.join(__dirname, 'fixtures');
const CHROME = path.join(
  process.env.LOCALAPPDATA || '',
  'ms-playwright/chromium-1255/chrome-win64/chrome.exe'
);

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

async function shot(page, file, opts) {
  try {
    await page.screenshot(Object.assign({ path: file, timeout: 15000 }, opts || {}));
  } catch (err) {
    console.log('warn: screenshot failed —', path.basename(file), String(err.message).split('\n')[0]);
  }
}

async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-profile-'));
  const base = {
    headless: false,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-dev-shm-usage',
    ],
    viewport: { width: 1280, height: 900 },
  };
  const attempts = [];
  if (fs.existsSync(CHROME)) attempts.push({ ...base, executablePath: CHROME });
  attempts.push({ ...base, channel: 'chromium' });
  attempts.push({ ...base });

  let lastErr = null;
  for (const opts of attempts) {
    try {
      const ctx = await chromium.launchPersistentContext(profile, opts);
      console.log('launched with', opts.executablePath || opts.channel || 'bundled');
      return ctx;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

(async () => {
  const ctx = await launch();

  await ctx.route(/^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//, async (route) => {
    const url = new URL(route.request().url());
    const file = /^\/\d{6,9}\/?$/.test(url.pathname) ? 'article.html' : 'search.html';
    const body = fs.readFileSync(path.join(FIX, file), 'utf8');
    await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
  });
  await ctx.route(/^https:\/\/icite\.od\.nih\.gov\//, (route) => route.abort());

  const page = await ctx.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log('[console.error]', msg.text());
  });
  page.on('pageerror', (err) => console.log('[pageerror]', err.message));

  /* ---------------- search page ---------------- */
  await page.goto('https://pubmed.ncbi.nlm.nih.gov/?term=surgery', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('article.full-docsum .ss-badges', { timeout: 30000 });
  await page.waitForTimeout(800);

  const rows = await page.$$eval('article.full-docsum', (articles) =>
    articles.map((a) => ({
      title: (a.querySelector('.docsum-title') || {}).textContent || '',
      badges: [...a.querySelectorAll('.ss-badges .ss-b')].map((b) => b.textContent.trim()),
    }))
  );

  console.log('\nRendered badges:');
  rows.forEach((r) => console.log('  ', r.title.slice(0, 40), '=>', r.badges.join(' | ')));

  const nat = rows.find((r) => r.title.includes('Single-cell'));
  const lancet = rows.find((r) => r.title.includes('Global burden'));
  const surg = rows.find((r) => r.title.includes('Perioperative'));
  const warn = rows.find((r) => r.title.includes('wireless'));
  const review = rows.find((r) => r.title.includes('Mitochondrial'));
  const unknown = rows.find((r) => r.title.includes('unindexed'));

  check('Nat Commun IF badge', !!nat && nat.badges.includes('IF 18.1'), nat && nat.badges.join(','));
  check('Nat Commun JCR Q1', !!nat && nat.badges.includes('JCR Q1'));
  check('Nat Commun CAS 1区', !!nat && nat.badges.includes('中科院 1区'));
  check('Nat Commun Top', !!nat && nat.badges.includes('Top'));
  const badgeAnchor = await page.$eval('article.full-docsum', (a) => {
    const cit = a.querySelector('.docsum-journal-citation');
    const next = cit && cit.nextElementSibling;
    return next ? next.className : '';
  });
  check('Badges sit right after the citation span', /ss-badges/.test(badgeAnchor), badgeAnchor);
  check('Lancet IF 109', !!lancet && lancet.badges.includes('IF 109'), lancet && lancet.badges.join(','));
  check('J Surg Res Q3 / 3区', !!surg && surg.badges.includes('JCR Q3') && surg.badges.includes('中科院 3区'));
  check('Warned journal badge', !!warn && warn.badges.includes('预警'));
  check('Review journal badge', !!review && review.badges.includes('综述'));
  check('Unknown journal has no badges', !!unknown && unknown.badges.length === 0, unknown && unknown.badges.join(','));

  /* ---------------- sorting ---------------- */
  await page.selectOption('.ss-sort', 'if-desc');
  await page.waitForTimeout(300);
  const sorted = await page.$$eval('article.full-docsum', (a) =>
    a.map((x) => (x.querySelector('.docsum-title') || {}).textContent || '')
  );
  check('Sort by IF desc puts highest IF first', sorted[0].includes('Mitochondrial'), sorted[0].slice(0, 30));
  check('Sort by IF desc puts unknown last', sorted[sorted.length - 1].includes('unindexed'));

  /* ---------------- filtering ---------------- */
  await page.selectOption('.ss-sort', '');
  await page.fill('.ss-minif', '10');
  await page.waitForTimeout(300);
  const visible = await page.$$eval('article.full-docsum', (a) =>
    a.filter((x) => !x.classList.contains('ss-hidden')).map((x) => (x.querySelector('.docsum-title') || {}).textContent)
  );
  check('IF >= 10 filter keeps 3 items', visible.length === 3, `${visible.length}: ${visible.map((v) => v.slice(0, 20)).join(' / ')}`);
  const counter = await page.textContent('.ss-count');
  check('Counter reports filtered count', /显示 3 \/ 6/.test(counter || ''), counter);

  await page.fill('.ss-minif', '');
  await page.check('.ss-top');
  await page.waitForTimeout(300);
  const topOnly = await page.$$eval('article.full-docsum', (a) =>
    a.filter((x) => !x.classList.contains('ss-hidden')).length
  );
  check('Only-Top filter keeps 3 items', topOnly === 3, String(topOnly));

  await page.check('.ss-nowarn');
  await page.waitForTimeout(300);
  const topAndNoWarn = await page.$$eval('article.full-docsum', (a) =>
    a.filter((x) => !x.classList.contains('ss-hidden')).length
  );
  check('Top + no-warning stays at 3 (warned journal is not Top)', topAndNoWarn === 3, String(topAndNoWarn));

  await page.uncheck('.ss-top');
  await page.waitForTimeout(300);
  const noWarn = await page.$$eval('article.full-docsum', (a) =>
    a.filter((x) => !x.classList.contains('ss-hidden')).length
  );
  check('Exclude-warning filter drops the warned journal', noWarn === 5, String(noWarn));

  await page.click('.ss-reset');
  await page.waitForTimeout(300);
  const resetCount = await page.$$eval('article.full-docsum', (a) =>
    a.filter((x) => !x.classList.contains('ss-hidden')).length
  );
  check('Reset restores all rows', resetCount === 6, String(resetCount));

  await shot(page, path.join(__dirname, 'shot-search.png'), { fullPage: true });

  /* ---------------- article page ---------------- */
  await page.goto('https://pubmed.ncbi.nlm.nih.gov/38177123/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.ss-panel', { timeout: 30000 });
  await page.waitForTimeout(500);

  const panelText = (await page.textContent('.ss-panel')) || '';
  check('Panel shows IF 18.1', /18\.1/.test(panelText), panelText.replace(/\s+/g, ' ').slice(0, 160));
  check('Panel shows JCR Q1', /Q1/.test(panelText));
  check('Panel shows 中科院 1 区', /1 区/.test(panelText));
  check('Panel shows Top', /Top/.test(panelText));
  check('Panel shows full journal name', /Nature communications|NATURE COMMUNICATIONS/i.test(panelText));

  /* notes */
  await page.click('.ss-panel .ss-action.ss-primary');
  await page.waitForSelector('.ss-card .ss-tags');
  await page.fill('.ss-card .ss-tags', '肝纤维化, 单细胞');
  await page.fill('.ss-card .ss-note', '瘢痕相关巨噬细胞，可作靶点。');
  await page.click('.ss-card .ss-save');
  await page.waitForTimeout(400);
  check('Note card closed after save', (await page.$('.ss-card .ss-tags')) === null);

  /* highlight via synthetic selection */
  const hlOk = await page.evaluate(() => {
    const p = document.querySelector('.abstract-content p');
    if (!p) return false;
    const node = p.firstChild;
    const text = node.nodeValue;
    const start = text.indexOf('scar-associated macrophages');
    if (start < 0) return false;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + 'scar-associated macrophages'.length);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    return true;
  });
  await page.waitForTimeout(300);
  const popVisible = await page.isVisible('.ss-hl-pop');
  check('Selection popup appears', hlOk && popVisible);

  if (popVisible) {
    await page.click('.ss-hl-pop');
    await page.waitForTimeout(400);
    const marks = await page.$$eval('.abstract-content mark.ss-hl', (m) => m.map((x) => x.textContent));
    check('Highlight applied', marks.some((m) => m.includes('scar-associated')), marks.join('|'));
  }

  await shot(page, path.join(__dirname, 'shot-article.png'), { fullPage: true });

  /* ---------------- notes page ---------------- */
  const workers = ctx.serviceWorkers();
  const swUrl = workers.length ? workers[0].url() : '';
  const extId = (swUrl.match(/^chrome-extension:\/\/([a-z]+)\//) || [])[1];
  check('Service worker registered', !!extId, extId || swUrl);

  if (extId) {
    const notesPage = await ctx.newPage();
    await notesPage.goto(`chrome-extension://${extId}/src/notes/notes.html`, { waitUntil: 'domcontentloaded' });
    await notesPage.waitForTimeout(600);
    const noteText = (await notesPage.textContent('body')) || '';
    check('Notes page lists saved article', noteText.includes('Single-cell atlas'), noteText.slice(0, 120).replace(/\s+/g, ' '));
    check('Notes page shows tag', noteText.includes('肝纤维化'));
    await shot(notesPage, path.join(__dirname, 'shot-notes.png'), { fullPage: true });
    await notesPage.close();
  }

  /* ---------------- options page ---------------- */
  if (extId) {
    const opt = await ctx.newPage();
    await opt.goto(`chrome-extension://${extId}/src/options/options.html`, { waitUntil: 'domcontentloaded' });
    await opt.waitForTimeout(1200);
    const dataText = (await opt.textContent('#dataInfo')) || '';
    check('Options page reports DB stats', /期刊数/.test(dataText) && /有 IF/.test(dataText), dataText.replace(/\s+/g, ' ').slice(0, 140));
    await shot(opt, path.join(__dirname, 'shot-options.png'), { fullPage: true });
    await opt.close();
  }

  /* ---------------- CSV import ---------------- */
  if (extId) {
    const opt2 = await ctx.newPage();
    await opt2.goto(`chrome-extension://${extId}/src/options/options.html`, { waitUntil: 'domcontentloaded' });
    await opt2.waitForTimeout(800);
    const csv = 'journal,issn,if,jcr,cas,top,review,warn,wos\nNATURE COMMUNICATIONS,2041-1723,99.9,Q1,1,1,0,,SCIE\n';
    await opt2.setInputFiles('#fileInput', {
      name: 'patch.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv, 'utf8'),
    });
    await opt2.waitForTimeout(1500);
    const importTip = (await opt2.textContent('#importTip')) || '';
    check('CSV import succeeds', /已导入 1 条/.test(importTip), importTip);

    const page2 = await ctx.newPage();
    await page2.goto('https://pubmed.ncbi.nlm.nih.gov/?term=surgery', { waitUntil: 'domcontentloaded' });
    await page2.waitForSelector('article.full-docsum .ss-badges', { timeout: 30000 });
    await page2.waitForTimeout(800);
    const natBadges = await page2.$$eval('article.full-docsum', (arts) => {
      const hit = arts.find((a) => (a.textContent || '').includes('Single-cell atlas'));
      return hit ? [...hit.querySelectorAll('.ss-b')].map((b) => b.textContent.trim()) : [];
    });
    check('Imported IF overrides bundled value', natBadges.includes('IF 99.9'), natBadges.join(','));
    await page2.close();
    await opt2.close();
  }

  /* ---------------- setup wizard ---------------- */
  if (extId) {
    const setup = await ctx.newPage();
    await setup.goto(`chrome-extension://${extId}/src/setup/setup.html`, { waitUntil: 'domcontentloaded' });
    await setup.waitForTimeout(500);

    const jcr =
      'Journal,ISSN,EISSN,Web of Science,IF(2025),Category_1,IF Quartile(2025)_1,IF Rank(2025)_1\n' +
      'SETUP JOURNAL,1234-5678,,SCIE,7.7,GENETICS & HEREDITY,Q1,5/200\n';
    const cas =
      'Journal,年份,ISSN/EISSN,Review,大类,大类分区,Top\n' +
      'SETUP JOURNAL,2026,1234-5678/1234-5678,否,医学,1 [10/500],是\n';

    await setup.setInputFiles('#fileJcr', { name: 'jcr.csv', mimeType: 'text/csv', buffer: Buffer.from(jcr, 'utf8') });
    await setup.setInputFiles('#fileCas', { name: 'cas.csv', mimeType: 'text/csv', buffer: Buffer.from(cas, 'utf8') });
    await setup.waitForTimeout(300);
    await setup.click('#build');
    await setup.waitForTimeout(1200);

    const summary = (await setup.textContent('#summary')) || '';
    check('Setup wizard parses both files', /有影响因子/.test(summary) && /有分区/.test(summary), summary.replace(/\s+/g, ' ').slice(0, 120));

    await setup.click('#save');
    await setup.waitForTimeout(900);
    const saved = await setup.evaluate(
      () =>
        new Promise((resolve) =>
          chrome.runtime.sendMessage({ type: 'ss:lookup', items: [{ issn: '1234-5678' }] }, resolve)
        )
    );
    const rec = saved && saved.ok && saved.results && saved.results[0];
    check('Setup wizard saves dataset', !!(rec && rec.if === 7.7 && rec.cas === 1 && rec.casTop === 1), JSON.stringify(rec).slice(0, 160));
    await shot(setup, path.join(__dirname, 'shot-setup.png'), { fullPage: true });
  }

  /* ---------------- popup (stubbed tab context) ---------------- */
  if (extId) {
    const pop = await ctx.newPage();
    await pop.addInitScript(() => {
      const rec = {
        title: 'NATURE COMMUNICATIONS', if: 18.1, jcrQ: 'Q1',
        jcrCat: 'MULTIDISCIPLINARY SCIENCES', jcrRank: '8/140',
        cas: 1, casTop: 1, casCat: '综合性期刊', review: 0, warn: null, wos: 'SCIE',
      };
      chrome.tabs.query = (q, cb) => cb([{ id: 1, url: 'https://pubmed.ncbi.nlm.nih.gov/38177123/' }]);
      chrome.tabs.sendMessage = (id, msg, cb) =>
        cb({ page: 'article', journal: 'Nature communications', record: rec });
    });
    await pop.goto(`chrome-extension://${extId}/src/popup/popup.html`, { waitUntil: 'domcontentloaded' });
    await pop.waitForTimeout(600);
    const popText = (await pop.textContent('body')) || '';
    check('Popup renders journal card', /NATURE COMMUNICATIONS/.test(popText) && /18\.1/.test(popText), popText.replace(/\s+/g, ' ').slice(0, 120));
    check('Popup shows CAS partition', /中科院 1区/.test(popText));
    await shot(pop, path.join(__dirname, 'shot-popup.png'));
  }

  await ctx.close();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name).join(' | '));
    process.exitCode = 1;
  }
})().catch((err) => {
  console.error('HARNESS ERROR', err);
  process.exitCode = 2;
});
