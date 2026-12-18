/* =========================================================================
   Year-end archive correctness test.

   Proves the two money-critical guarantees of the archiving feature:
     1. Cash-in-hand and every bank balance are IDENTICAL before and after a
        year is archived out of the live book.
     2. A report that reaches into history (all archives + live − the synthetic
        "opening" rows) reconstructs the ORIGINAL database exactly, so old
        reports read the same as they always did.

   The archive algorithm here is a faithful mirror of runArchive()/buildMergedDB()
   in frontend/app.js (which runs in the browser and can't be required directly).

   Run:  node tools/test-archive.js
   ========================================================================= */
'use strict';
const assert = require('assert');

let passed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { console.error('  ✗ ' + name); throw new Error('FAILED: ' + name); }
}

/* ---- money definitions copied verbatim from frontend/app.js ---- */
const isCashDrawer = (l) => l.account === 'cash' && l.refType !== 'purchase';
const ledgerSum = (db, fn) => db.ledger.filter(fn).reduce((a, l) => a + (l.dir === 'in' ? l.amount : -l.amount), 0);
const cashInHand = (db) => +ledgerSum(db, isCashDrawer).toFixed(2);
const bankOf = (db, id) => db.bankAccounts.find(b => b.id === id);
const bankBalance = (db, id) => +(((bankOf(db, id)?.opening) || 0) + ledgerSum(db, l => l.account === id)).toFixed(2);

/* ---- archive engine mirror ---- */
const ARCHIVE_FAMILIES = [
  ['fuelSales','date'], ['expenses','date'], ['purchases','date'], ['receipts','date'],
  ['creditSales','date'], ['ledger','date'], ['transfers','date'], ['drawings','date'],
  ['svcIncome','date'], ['shifts','day']
];
let _uid = 0;
const uid = (p) => p + '_' + (++_uid);
function yearOf(row, key) {
  const v = row && row[key];
  if (!v) return null;
  const y = Number(String(v).slice(0, 4));
  return Number.isFinite(y) && y > 1900 ? y : null;
}
function runArchive(db, cutoff) {
  const targetCash = cashInHand(db);
  const targetBank = {}; db.bankAccounts.forEach(b => targetBank[b.id] = bankBalance(db, b.id));
  db.ledger = db.ledger.filter(l => l.refType !== 'archopen');

  const byYear = {}; let moved = 0;
  for (const [fam, key] of ARCHIVE_FAMILIES) {
    if (!Array.isArray(db[fam])) continue;
    const keep = [];
    for (const row of db[fam]) {
      const y = yearOf(row, key);
      if (y != null && y <= cutoff) { (byYear[y] || (byYear[y] = {})); (byYear[y][fam] || (byYear[y][fam] = [])); byYear[y][fam].push(row); moved++; }
      else keep.push(row);
    }
    db[fam] = keep;
  }
  const years = Object.keys(byYear).map(Number).sort((a, b) => a - b);
  const anchorDate = `${cutoff}-12-31`;
  const addAnchor = (account, net) => {
    net = +Number(net || 0).toFixed(2); if (!net) return;
    db.ledger.push({ id: uid('lg'), date: anchorDate, ts: Date.now(), time: '00:00', account,
      dir: net >= 0 ? 'in' : 'out', amount: Math.abs(net), category: 'Opening balance (archived years)', refType: 'archopen' });
  };
  addAnchor('cash', targetCash - cashInHand(db));
  db.bankAccounts.forEach(b => addAnchor(b.id, targetBank[b.id] - bankBalance(db, b.id)));
  return { moved, years, byYear, targetCash, targetBank };
}
/* mirror of buildMergedDB: all archived rows + live rows, minus synthetic openings */
function buildMerged(db, archives) {
  const merged = Object.assign({}, db);
  for (const [fam] of ARCHIVE_FAMILIES) {
    let live = Array.isArray(db[fam]) ? db[fam] : [];
    if (fam === 'ledger') live = live.filter(l => l.refType !== 'archopen');
    let arch = [];
    Object.keys(archives).map(Number).sort((a, b) => a - b).forEach(y => {
      if (archives[y].families[fam]) arch = arch.concat(archives[y].families[fam]);
    });
    merged[fam] = arch.concat(live);
  }
  return merged;
}
const sortRows = (a) => [...a].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));

/* ---- a representative multi-year database ---- */
function sampleDB() {
  const banks = [{ id: 'b1', name: 'Meezan', opening: 100000 }, { id: 'b2', name: 'HBL', opening: 0 }];
  const led = [];
  const push = (date, account, dir, amount, refType = 'fuelSale') =>
    led.push({ id: uid('lg'), date, account, dir, amount, refType });
  // spread cash + bank movements across four years, including a cash purchase
  // (excluded from cash-in-hand) and a bank purchase (affects bank balance)
  ['2023', '2024', '2025', '2026'].forEach((yr, i) => {
    push(`${yr}-03-15`, 'cash', 'in', 5000 + i * 100);
    push(`${yr}-06-20`, 'cash', 'out', 1200 + i * 10, 'expense');
    push(`${yr}-06-20`, 'cash', 'out', 30000, 'purchase');   // cash purchase — NOT in cash drawer
    push(`${yr}-07-01`, 'b1', 'in', 8000 + i * 50);
    push(`${yr}-08-11`, 'b1', 'out', 25000, 'purchase');      // bank purchase — affects b1 balance
    push(`${yr}-09-09`, 'b2', 'in', 4000);
  });
  return {
    meta: { version: 1, archivedUpto: 0 },
    bankAccounts: banks,
    fuelSales: ['2023', '2024', '2025', '2026'].flatMap((yr, i) =>
      Array.from({ length: 5 }, (_, k) => ({ id: uid('fs'), date: `${yr}-05-0${k + 1}`, fuel: 'petrol', litres: 10 + k, amount: (10 + k) * 272, margin: (10 + k) * 20 }))),
    expenses: ['2023', '2024', '2025'].map(yr => ({ id: uid('ex'), date: `${yr}-04-04`, category: 'Misc', amount: 500 })),
    purchases: [{ id: uid('pu'), date: '2023-08-11', total: 25000 }],
    receipts: [], creditSales: [], transfers: [], drawings: [],
    svcIncome: [{ id: uid('svi'), date: '2024-02-02', amount: 900 }],
    shifts: [{ id: uid('sh'), day: '2024-12-31', totals: { varVal: 5 } }],
    ledger: led
  };
}

function main() {
  console.log('Year-end archive correctness\n');
  const cutoff = 2024;   // keep 2025 + 2026 live, archive 2023 & 2024

  const original = sampleDB();
  const originalSnapshot = JSON.parse(JSON.stringify(original));

  const beforeCash = cashInHand(original);
  const beforeB1 = bankBalance(original, 'b1');
  const beforeB2 = bankBalance(original, 'b2');
  console.log(`  (before) cash=${beforeCash}  b1=${beforeB1}  b2=${beforeB2}`);

  // --- archive ---
  const res = runArchive(original, cutoff);
  check('moved some records', res.moved > 0);
  check('archived exactly years 2023 and 2024', res.years.join(',') === '2023,2024');

  // --- guarantee 1: balances unchanged ---
  check('cash-in-hand identical after archive', cashInHand(original) === beforeCash);
  check('bank b1 balance identical after archive', bankBalance(original, 'b1') === beforeB1);
  check('bank b2 balance identical after archive', bankBalance(original, 'b2') === beforeB2);

  // live book really shrank (2023/2024 fuel sales gone from live)
  check('live fuelSales no longer contain archived years',
    original.fuelSales.every(s => yearOf(s, 'date') >= 2025));

  // --- build the archive files that would have been written ---
  const archives = {};
  res.years.forEach(y => { archives[y] = { meta: { year: y }, families: res.byYear[y] }; });

  // --- guarantee 2: merged reconstruction === original, family by family ---
  const merged = buildMerged(original, archives);
  let allEqual = true;
  for (const [fam] of ARCHIVE_FAMILIES) {
    const a = sortRows(merged[fam] || []);
    const b = sortRows(originalSnapshot[fam] || []);
    try { assert.deepStrictEqual(a, b); } catch { allEqual = false; console.error('    mismatch in ' + fam); }
  }
  check('merged (archives + live − openings) reconstructs the ORIGINAL exactly', allEqual);

  // a concrete report figure: 2023 fuel sales total from the archive matches original
  const orig2023 = originalSnapshot.fuelSales.filter(s => s.date.startsWith('2023')).reduce((a, s) => a + s.amount, 0);
  const arch2023 = archives[2023].families.fuelSales.reduce((a, s) => a + s.amount, 0);
  check('archived 2023 fuel-sales total matches the original', orig2023 === arch2023 && orig2023 > 0);

  // --- idempotency: archiving again moves nothing and keeps balances ---
  const res2 = runArchive(original, cutoff);
  check('re-running archive moves nothing (idempotent)', res2.moved === 0);
  check('balances still identical after a second archive pass',
    cashInHand(original) === beforeCash && bankBalance(original, 'b1') === beforeB1);

  console.log(`\nAll ${passed} checks passed. Balances preserved, history reconstructs exactly. ✓`);
}
main();
