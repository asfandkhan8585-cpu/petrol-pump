/* =========================================================================
   End-to-end test for the Database Sync engine.

   It proves that a Parent's whole database arrives, byte-for-byte, at a Child
   through nothing but a shared folder — exactly how Google Drive for Desktop
   presents the cloud folder to both PCs as an ordinary local folder.

   We DON'T need real Google Drive to test the logic: Drive's only job is to
   copy sync.json between the two mounted folders. We stand in for that by
   pointing the "parent" and "child" at one local temp folder (single-folder
   case) and also at two separate folders with a manual copy in between (the
   true two-PC case). The sync code that matters runs identically.

   Run:  node tools/test-sync.js
   ========================================================================= */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const sync = require('../src/syncengine');

let passed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { console.error('  ✗ ' + name); throw new Error('FAILED: ' + name); }
}

/* A representative database touching every record family the app stores, so the
   test really exercises "all the data is transferred", not just a token field. */
function sampleDB(seed = 1) {
  const arr = (n, make) => Array.from({ length: n }, (_, i) => make(i));
  return {
    meta: { version: 1, createdAt: '2026-06-20T00:00:00.000Z', savedAt: '2026-06-21T00:00:00.000Z' },
    settings: {
      stationName: 'Kamar Mashani F/S', brand: 'Shell', currency: 'PKR',
      ownerPassword: 'secret' + seed,
      fuelPrices: { petrol: { buy: 250, sell: 272 }, v_power: { buy: 280, sell: 305 }, diesel: { buy: 260, sell: 283 } },
      franchiseBank: 'bank_1'
    },
    tanks: [
      { id: 'T1', fuel: 'v_power', label: 'V-Power', capacity: 15000, stock: 9000 + seed, buyPrice: 280, sellPrice: 305 },
      { id: 'T2', fuel: 'petrol', label: 'Petrol', capacity: 22000, stock: 12345, buyPrice: 250, sellPrice: 272 }
    ],
    dispensers: [
      { id: 'D1', model: 'Tatsuno', nozzles: [{ id: 'p1', kind: 'p', fuel: 'petrol', tank: 'T2', reading: 100000 + seed }] }
    ],
    fuelSales: arr(40 + seed, i => ({ id: 'fs' + i, date: '2026-06-2' + (i % 9), nozzle: 'p1', litres: 10 + i, amount: (10 + i) * 272 })),
    shifts: arr(5, i => ({ id: 'sh' + i, date: '2026-06-2' + i, variance: i - 2 })),
    purchases: arr(8, i => ({ id: 'pu' + i, fuel: 'petrol', litres: 5000, amount: 1250000 })),
    expenses: arr(12, i => ({ id: 'ex' + i, date: '2026-06-20', category: 'Misc', amount: 100 * i, note: 'n' + i })),
    expenseCategories: ['Water', 'Employee', 'Electricity', 'Maintenance', 'Misc'],
    otherIncome: arr(3, i => ({ id: 'oi' + i, amount: 50 * i })),
    incomeCategories: ['Scrap', 'Misc'],
    serviceSales: [], oilSales: [], airSales: [], posItems: [], posSales: [],
    svcIncome: arr(6, i => ({ id: 'svi' + i, amount: 500 })), svcExpense: arr(2, i => ({ id: 'sve' + i, amount: 100 })),
    oilIncome: arr(4, i => ({ id: 'oii' + i, amount: 800 })), oilExpense: [],
    tyreIncome: arr(3, i => ({ id: 'tyi' + i, amount: 200 })), tyreExpense: arr(1, i => ({ id: 'tye' + i, amount: 50 })),
    employees: arr(4, i => ({ id: 'emp' + i, name: 'Staff ' + i })),
    customers: arr(15, i => ({ id: 'cust' + i, name: 'Customer ' + i, phone: '0300' + i })),
    creditSales: arr(20, i => ({ id: 'cr' + i, customer: 'cust' + (i % 15), amount: 1000 + i })),
    receipts: arr(10, i => ({ id: 'rc' + i, customer: 'cust' + i, amount: 500 })),
    bankAccounts: [{ id: 'bank_1', name: 'Meezan', opening: 100000, note: '' }],
    ledger: arr(60 + seed * 2, i => ({ id: 'lg' + i, date: '2026-06-20', account: i % 2 ? 'cash' : 'bank_1', dir: i % 3 ? 'in' : 'out', amount: 100 * i, category: 'Sale' })),
    transfers: arr(3, i => ({ id: 'tr' + i, amount: 10000 })),
    drawings: arr(2, i => ({ id: 'dr' + i, amount: 5000 }))
  };
}

/* The exact operation main.js performs on the child: read, decide, and if newer
   write into the local db.json. Returns the applied rev (or null). */
function childPull(syncFolder, childDbPath, lastRev) {
  const r = sync.readSync(syncFolder);
  if (!r.ok) return { ok: false, reason: r.reason, transient: r.transient };
  if (!sync.shouldApply(r.payload, lastRev)) return { ok: true, applied: false, rev: lastRev };
  fs.writeFileSync(childDbPath, JSON.stringify(r.payload.db, null, 2));
  return { ok: true, applied: true, rev: r.payload.syncMeta.rev };
}

function readJSON(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fuelflow-synctest-'));
  console.log('Temp workspace:', root);

  // ---- Case 1: single shared folder (both PCs see the same Drive folder) ----
  console.log('\nCase 1 — shared folder round trip (full DB equality)');
  const driveA = path.join(root, 'driveShared');
  const childDbA = path.join(root, 'childA', 'db.json');
  fs.mkdirSync(path.dirname(childDbA), { recursive: true });

  const parentDB = sampleDB(1);
  const meta = sync.writeSync(driveA, parentDB, 'parent');
  check('parent wrote sync.json', fs.existsSync(path.join(driveA, 'sync.json')));
  check('no leftover .tmp file (atomic rename)', !fs.existsSync(path.join(driveA, 'sync.json.tmp')));

  let childRev = null;
  const pull1 = childPull(driveA, childDbA, childRev);
  check('child applied the first upload', pull1.ok && pull1.applied);
  childRev = pull1.rev;

  const got = readJSON(childDbA);
  check('child DB deep-equals parent DB (every record transferred)',
    deepEqual(got, parentDB));
  check('record counts match the meta fingerprint',
    JSON.stringify(sync.dbCounts(got)) === JSON.stringify(meta.counts));
  check('fuelSales count exact', got.fuelSales.length === parentDB.fuelSales.length);
  check('ledger count exact', got.ledger.length === parentDB.ledger.length);
  check('owner password carried across', got.settings.ownerPassword === 'secret1');

  // ---- Case 2: re-reading an unchanged file does nothing ----
  console.log('\nCase 2 — unchanged file is a cheap no-op');
  const pull2 = childPull(driveA, childDbA, childRev);
  check('child does NOT re-apply same revision', pull2.ok && pull2.applied === false);

  // ---- Case 3: parent edits, child catches the newer copy ----
  console.log('\nCase 3 — parent makes changes, child catches up');
  const parentDB2 = sampleDB(2);                  // more sales + ledger rows, new password
  parentDB2.customers.push({ id: 'cust_new', name: 'Walk-in Added Later', phone: '03331112233' });
  const meta2 = sync.writeSync(driveA, parentDB2, 'parent');
  check('second upload has a strictly newer revision', meta2.rev > meta.rev);

  const pull3 = childPull(driveA, childDbA, childRev);
  check('child applied the newer upload', pull3.ok && pull3.applied);
  childRev = pull3.rev;
  const got2 = readJSON(childDbA);
  check('child DB now deep-equals the updated parent DB', deepEqual(got2, parentDB2));
  check('newly added customer is present on the child',
    got2.customers.some(c => c.id === 'cust_new'));
  check('child sale count grew to match parent', got2.fuelSales.length === parentDB2.fuelSales.length);

  // ---- Case 4: two SEPARATE folders + a copy in between (true two-PC path) ----
  console.log('\nCase 4 — two separate mounted folders (real two-PC scenario)');
  const parentDrive = path.join(root, 'pcParent', 'GDrive', 'FuelFlowSync');
  const childDrive  = path.join(root, 'pcChild',  'GDrive', 'FuelFlowSync');
  fs.mkdirSync(parentDrive, { recursive: true });
  fs.mkdirSync(childDrive, { recursive: true });
  const childDbB = path.join(root, 'pcChild', 'D_KamarMashaniFS_Data', 'db.json');
  fs.mkdirSync(path.dirname(childDbB), { recursive: true });

  const pDB = sampleDB(7);
  sync.writeSync(parentDrive, pDB, 'parent');
  // Google Drive's role: copy the file from one mounted folder to the other.
  fs.copyFileSync(path.join(parentDrive, 'sync.json'), path.join(childDrive, 'sync.json'));
  const pullB = childPull(childDrive, childDbB, null);
  check('child on the other PC applied the data', pullB.ok && pullB.applied);
  check('two-PC child DB deep-equals parent DB', deepEqual(readJSON(childDbB), pDB));

  // ---- Case 5: graceful handling before the parent has ever uploaded ----
  console.log('\nCase 5 — child started before any upload exists');
  const emptyDrive = path.join(root, 'emptyDrive');
  fs.mkdirSync(emptyDrive, { recursive: true });
  const waitR = sync.readSync(emptyDrive);
  check('reports "waiting", does not throw', !waitR.ok && /waiting|upload/i.test(waitR.reason));

  // ---- Case 6: a half-downloaded (corrupt) file is refused, not adopted ----
  console.log('\nCase 6 — partially-downloaded file is never adopted');
  const badDrive = path.join(root, 'badDrive');
  fs.mkdirSync(badDrive, { recursive: true });
  fs.writeFileSync(path.join(badDrive, 'sync.json'), '{ "syncMeta": { "rev": 5 ');  // truncated
  const badR = sync.readSync(badDrive);
  check('truncated JSON is rejected as transient', !badR.ok && badR.transient === true);

  // ---- Case 7: a valid-JSON but non-FuelFlow file is rejected ----
  console.log('\nCase 7 — unrelated file is rejected');
  const wrongDrive = path.join(root, 'wrongDrive');
  fs.mkdirSync(wrongDrive, { recursive: true });
  fs.writeFileSync(path.join(wrongDrive, 'sync.json'), JSON.stringify({ hello: 'world' }));
  const wrongR = sync.readSync(wrongDrive);
  check('non-FuelFlow JSON is rejected', !wrongR.ok);

  // ---- Case 8: revision stamps are strictly increasing even in a tight loop --
  console.log('\nCase 8 — revisions are strictly monotonic');
  let prev = 0, mono = true;
  for (let i = 0; i < 1000; i++) { const r = sync.nextRev(); if (r <= prev) mono = false; prev = r; }
  check('1000 back-to-back revisions strictly increase', mono);

  // cleanup
  fs.rmSync(root, { recursive: true, force: true });

  console.log(`\nAll ${passed} checks passed. Data transfers correctly. ✓`);
}

/* Order-insensitive deep equality (the JSON round-trip preserves order anyway,
   but this makes the intent — "same data" — explicit). */
function deepEqual(a, b) {
  try { assert.deepStrictEqual(a, b); return true; }
  catch { return false; }
}

main();
