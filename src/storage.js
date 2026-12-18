'use strict';

// Filesystem boundary only: never recalculate quantities, prices or balances.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function validate(db, defaults) {
  if (!object(db) || !object(db.meta) || !object(db.settings)) {
    throw new Error('Invalid FuelFlow database: expected meta and settings objects.');
  }
  if (db.meta.version !== 1) throw new Error('Unsupported database version: ' + db.meta.version);
  for (const [key, value] of Object.entries(defaults)) {
    if (db[key] === undefined) continue; // supported legacy files are filled below
    if (Array.isArray(value) && !Array.isArray(db[key])) {
      throw new Error('Invalid database collection: ' + key);
    }
    if (Array.isArray(value) && value.length === 0 && Array.isArray(db[key])) {
      if (db[key].some(row => !object(row))) throw new Error('Invalid record in ' + key);
    }
  }
  if (!Array.isArray(db.tanks) || !Array.isArray(db.dispensers)) {
    throw new Error('Invalid FuelFlow database: missing station hardware.');
  }
  // JSON.stringify otherwise silently converts these into null, losing amounts.
  function finite(value) {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Database contains a non-finite number.');
    if (value && typeof value === 'object') Object.values(value).forEach(finite);
  }
  finite(db);
  return db;
}

function migrate(db, defaults) {
  validate(db, defaults);
  for (const [key, value] of Object.entries(defaults)) {
    if (db[key] === undefined) db[key] = structuredClone(value);
  }
  for (const [key, value] of Object.entries(defaults.settings)) {
    if (db.settings[key] === undefined) db.settings[key] = structuredClone(value);
  }
  return db;
}

function atomicWrite(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx');
    fs.writeFileSync(fd, contents, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    for (let attempt = 0; ; attempt++) {
      try { fs.renameSync(tmp, file); break; }
      catch (err) {
        if (attempt >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60 * (attempt + 1));
      }
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

function read(file, defaults) {
  // Fail closed: an unreadable book must never become an empty writable book.
  return migrate(JSON.parse(fs.readFileSync(file, 'utf8')), defaults);
}

function snapshot(file, reason) {
  if (!fs.existsSync(file)) return null;
  const dir = path.join(path.dirname(file), '_recovery');
  const name = 'db.before-' + reason + '-' + Date.now() + '-' + crypto.randomUUID() + '.json';
  const dest = path.join(dir, name);
  atomicWrite(dest, fs.readFileSync(file));
  return dest;
}

function write(file, db, defaults, reason) {
  const next = migrate(structuredClone(db), defaults);
  next.meta.savedAt = new Date().toISOString();
  const contents = JSON.stringify(next, null, 2);
  if (reason) snapshot(file, reason); // backup failure prevents replacement
  atomicWrite(file, contents);
  return true;
}

module.exports = { validate, migrate, atomicWrite, read, snapshot, write };
