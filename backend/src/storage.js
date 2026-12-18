'use strict';

// Book validation only: never recalculate quantities, prices or balances.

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

module.exports = { validate, migrate };
