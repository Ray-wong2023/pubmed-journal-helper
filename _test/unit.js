/* Pure-logic checks: citation parsing + DB resolution (no browser).
   Files are loaded with static relative paths so no dynamic resolution is involved. */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.dirname(__dirname);

/** Resolve a path and refuse anything that escapes the repository root. */
function insideRepo(...parts) {
  const full = path.resolve(ROOT, ...parts);
  const rel = path.relative(ROOT, full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('path escapes repository: ' + full);
  }
  return full;
}

// Share one namespace between util.js (uses `window`) and db.js (uses `self`).
global.window = global;
global.self = global;
require('../extension/src/common/util.js');
const SS = global.SS;

require('../extension/src/background/db.js');
require('../extension/src/common/merge.js');

let pass = 0;
let fail = 0;
function eq(name, actual, expected) {
  try {
    assert.deepStrictEqual(actual, expected);
    pass += 1;
    console.log('PASS ', name);
  } catch (err) {
    fail += 1;
    console.log('FAIL ', name, '=> got', JSON.stringify(actual), 'want', JSON.stringify(expected));
  }
}

/* ---- citation parsing ---- */
eq('parse Nat Commun', SS.parseJournalAbbr('Nat Commun. 2024 Jan 5;15(1):123.'), 'Nat Commun');
eq('parse Lancet', SS.parseJournalAbbr('Lancet. 2024 Feb 3;403(10427):545-556.'), 'Lancet');
eq('parse N Engl J Med', SS.parseJournalAbbr('N Engl J Med. 2024 Jan 4;390(1):1-11.'), 'N Engl J Med');
eq('parse Cell', SS.parseJournalAbbr('Cell. 2024;187(1):1-20.'), 'Cell');
eq('parse J Biol Chem', SS.parseJournalAbbr('J Biol Chem. 2023;299(5):104632.'), 'J Biol Chem');
eq('parse Acta Biochim Pol', SS.parseJournalAbbr('Acta Biochim Pol. 2024'), 'Acta Biochim Pol');
eq('reject bare year', SS.parseJournalAbbr('2024 Jan 5;15(1):123.'), '');
eq('empty input', SS.parseJournalAbbr(''), '');

/* ---- normalisation ---- */
eq('normIssn', SS.normIssn('2041-1723'), '20411723');
eq('normIssn X', SS.normIssn('1474-547X'), '1474547X');
eq('normAbbr strips dots', SS.normAbbr('Nat. Commun.'), 'nat commun');
eq('normTitle folds &', SS.normTitle('Cell Death & Disease'), 'cell death and disease');

/* ---- DB resolution ---- */
const fullPath = insideRepo('extension/data/journals.json');
const samplePath = insideRepo('extension/data/sample-journals.json');
const dataPath =
  process.env.SS_DATA === 'sample'
    ? samplePath
    : fs.existsSync(fullPath) ? fullPath : samplePath;
console.log('dataset:', path.basename(dataPath));
const payload = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const db = SS.buildDB(payload, 'bundled');
console.log('\nDB stats:', db.stats());

const nat = db.resolve({ abbr: 'Nat Commun' });
eq('resolve by abbr', nat && nat.title, 'Nature Communications');
eq('resolve IF', nat && nat.if, 18.1);
eq('resolve JCR', nat && nat.jcrQ, 'Q1');
eq('resolve CAS', nat && nat.cas, 1);
eq('resolve Top', nat && nat.casTop, 1);

const natPunct = db.resolve({ abbr: 'nat. commun.' });
eq('resolve by punctuated abbr', natPunct && natPunct.title, 'Nature Communications');

const natIssn = db.resolve({ issn: '2041-1723' });
eq('resolve by ISSN', natIssn && natIssn.title, 'Nature Communications');

const natTitle = db.resolve({ title: 'Nature communications' });
eq('resolve by title', natTitle && natTitle.title, 'Nature Communications');

const lancet = db.resolve({ abbr: 'Lancet' });
eq('Lancet IF', lancet && lancet.if, 109);

const warned = db.resolve({ abbr: 'Wirel Pers Commun' });
eq('warning flag', warned && warned.warn, '论文工厂');

const review = db.resolve({ abbr: 'Nat Rev Mol Cell Biol' });
eq('review flag', review && review.review, 1);

const top = db.resolve({ abbr: 'Hepatology' });
eq('Hepatology CAS', top && top.cas, 1);

eq('unknown journal', db.resolve({ abbr: 'J Imaginary Stud' }), null);
eq('empty candidate', db.resolve({}), null);

/* ---- import wizard: dataset builder ---- */
const jcrCsv = [
  'Journal,ISSN,EISSN,Web of Science,IF(2025),Category_1,IF Quartile(2025)_1,IF Rank(2025)_1,Category_2,IF Quartile(2025)_2,IF Rank(2025)_2',
  'TEST JOURNAL,1234-5678,8765-4321,SCIE,5.5,GENETICS & HEREDITY,Q2,50/200,ONCOLOGY,Q1,10/300',
  'TINY JOURNAL,1111-2222,,SCIE,<0.1,MEDICINE, GENERAL & INTERNAL,Q4,300/300,,,',
].join('\n');

const casCsv = [
  'Journal,年份,ISSN/EISSN,Review,Open Access,Web of Science,大类,大类分区,Top',
  'TEST JOURNAL,2026,1234-5678/8765-4321,是,否,SCIE,医学,1 [10/500],是',
  'TINY JOURNAL,2026,1111-2222/1111-2222,否,否,SCIE,医学,4 [600/700],否',
  'TEST JOURNAL,2024,1234-5678/8765-4321,否,否,SCIE,医学,3 [99/500],否',
].join('\n');

const nlmTxt = [
  '--------------------------------------------------------',
  'JrId: 1',
  'JournalTitle: Test Journal',
  'MedAbbr: Test J',
  'ISSN (Print): 1234-5678',
  'ISSN (Online): 8765-4321',
  'IsoAbbr: Test J',
  'NlmId: 1',
  '--------------------------------------------------------',
].join('\n');

const ds = SS.buildDataset({ jcrText: jcrCsv, casText: casCsv, nlmText: nlmTxt, ifYear: 'T', casYear: 'T' });
eq('merge row count', ds.rows.length, 2);
const mcols = ds.meta.cols;
const toObj = (row) => Object.fromEntries(mcols.map((c, i) => [c, row[i]]));
const testRec = toObj(ds.rows.find((r) => r[mcols.indexOf('title')] === 'TEST JOURNAL'));
const tinyRec = toObj(ds.rows.find((r) => r[mcols.indexOf('title')] === 'TINY JOURNAL'));

eq('merge IF', testRec.if, 5.5);
eq('merge best quartile', testRec.jcrQ, 'Q1');
eq('merge best category', testRec.jcrCat, 'ONCOLOGY');
eq('merge best rank', testRec.jcrRank, '10/300');
eq('merge CAS block', testRec.cas, 1);
eq('merge CAS top', testRec.casTop, 1);
eq('merge review flag', testRec.review, 1);
eq('merge CAS category', testRec.casCat, '医学');
eq('merge NLM abbreviation', testRec.medabbr, 'Test J');
eq('merge <0.1 IF', tinyRec.if, 0.05);
eq('merge stats', [ds.stats.withIf, ds.stats.withCas, ds.stats.withAbbr], [2, 2, 1]);

const tsv = 'Journal\tISSN\tIF\nTAB JOURNAL\t9999-8888\t3.2';
const ds2 = SS.buildDataset({ jcrText: tsv });
eq('tab-delimited input', ds2.rows.length, 1);
eq('tab IF parsed', ds2.stats.withIf, 1);

/* ---- abbreviation coverage sanity ---- */
let noAbbrWithIssn = 0;
const iAbbr = db.cols.indexOf('medabbr');
const iIssn = db.cols.indexOf('issn');
for (const row of db.rows) {
  if (!row[iAbbr] && row[iIssn]) noAbbrWithIssn += 1;
}
console.log(`\nrows with ISSN but no abbreviation: ${noAbbrWithIssn} (non-PubMed journals expected)`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
