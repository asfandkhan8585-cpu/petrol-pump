'use strict';

// Book validation only: never recalculate quantities, prices or balances.

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// JSON.stringify otherwise silently converts these into null, losing amounts.
function finite(value) {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Database contains a non-finite number.');
  if (value && typeof value === 'object') Object.values(value).forEach(finite);
}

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
  finite(db);
  return db;
}

// A save may carry only the top-level collections that changed. Same rules as validate(),
// applied to just those keys; the server merges them into the stored book.
function validatePatch(patch, defaults) {
  if (!object(patch) || !Object.keys(patch).length) throw new Error('Nothing to save.');
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'meta') {
      if (!object(value) || value.version !== 1) throw new Error('Unsupported database version.');
    } else if (key === 'settings') {
      if (!object(value)) throw new Error('Invalid settings.');
    } else if (Array.isArray(defaults[key])) {
      if (!Array.isArray(value)) throw new Error('Invalid database collection: ' + key);
      if (defaults[key].length === 0 && value.some(row => !object(row))) throw new Error('Invalid record in ' + key);
    }
  }
  finite(patch);
  return patch;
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

module.exports = { validate, validatePatch, migrate };
