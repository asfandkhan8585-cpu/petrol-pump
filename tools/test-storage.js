const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const storage = require('../src/storage');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuelflow-storage-'));
const file = path.join(dir, 'db.json');
const defaults = { meta: { version: 1 }, settings: { currency: 'PKR' }, tanks: [], dispensers: [], ledger: [], suppliers: [] };
const book = { ...structuredClone(defaults), tanks: [{ id: 'T1', stock: 123.456, lots: [{ qty: 123.456, cost: 271.25 }] }],
  ledger: [{ id: 'a', amount: 100, dir: 'in' }, { id: 'b', amount: 30, dir: 'out' }],
  extraFutureField: { retained: true } };
try {
  storage.write(file, book, defaults);
  const loaded = storage.read(file, defaults);
  const expected = structuredClone(book); expected.meta.savedAt = loaded.meta.savedAt;
  assert.deepEqual(loaded, expected, 'all business values round-trip unchanged');
  assert.equal(book.meta.savedAt, undefined, 'saving does not mutate caller');
  const legacy = structuredClone(book); delete legacy.suppliers; delete legacy.settings.currency;
  assert.deepEqual(storage.migrate(storage.migrate(legacy, defaults), defaults), storage.migrate(structuredClone(legacy), defaults));
  assert.equal(legacy.settings.currency, 'PKR');
  const before = fs.readFileSync(file, 'utf8');
  for (const bad of [{}, { ...book, ledger: {} }, { ...book, meta: { version: 99 } }, { ...book, ledger: [null] }, { ...book, ledger: [{ amount: Infinity }] }]) {
    assert.throws(() => storage.write(file, bad, defaults, 'restore'));
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  }
  storage.write(file, defaults, defaults, 'reset');
  const copies = fs.readdirSync(path.join(dir, '_recovery'));
  assert.equal(copies.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, '_recovery', copies[0]), 'utf8'), before);
  fs.writeFileSync(file, '{broken');
  assert.throws(() => storage.read(file, defaults));
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
  // Simulate a Windows target lock: the original must survive, with no copy fallback.
  fs.writeFileSync(file, before);
  const rename = fs.renameSync;
  try {
    fs.renameSync = () => { const e = new Error('locked'); e.code = 'EPERM'; throw e; };
    assert.throws(() => storage.write(file, defaults, defaults), /locked/);
  } finally { fs.renameSync = rename; }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(fs.readdirSync(dir).some(n => n.endsWith('.tmp')), false);
  console.log('Storage checks passed: exact values, legacy migration, invalid input, recovery, corruption and locked target.');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
