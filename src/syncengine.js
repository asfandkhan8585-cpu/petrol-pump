/* =========================================================================
   Database Sync engine  —  pure, no Electron / no UI dependencies.

   How the two PCs talk to each other:
   ----------------------------------------------------------------------
   Both PCs install Google Drive for Desktop, which mounts the same shared
   Drive folder as an ordinary local folder (e.g. G:\My Drive\FuelFlowSync).
   - The PARENT writes the whole database into <folder>/sync.json.
   - Google Drive uploads that file to the cloud automatically.
   - Google Drive on the other PC downloads it into its own mounted folder.
   - The CHILD reads <folder>/sync.json and copies it into its local db.json.

   So from this engine's point of view the transport is just "a folder both
   sides can see". That makes it fully testable: point a parent and a child
   at one ordinary local folder and the exact same code runs.

   This module only knows how to:
     • build a sync payload from a db object,
     • write it to / read it from a sync folder (atomically + safely),
     • decide whether a freshly-read payload is new and worth applying.
   It deliberately does NOT read app config, talk to the network, or import
   electron — main.js owns all of that and calls into here.
   ========================================================================= */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SYNC_FILE = 'sync.json';
const FORMAT = 1;

/* Name of the single payload file inside the shared Drive folder. */
function syncFilePath(folder) {
  return path.join(folder, SYNC_FILE);
}

/* -------------------------------------------------------------------------
   Owner-password protection.

   The whole book — including settings.ownerPassword — is written into the
   shared Drive folder (sync.json) and into backup files. Those files can end
   up on a USB stick or a shared Google Drive, so we must not leave the owner
   password sitting there in clear text. We encrypt ONLY that one field at the
   file boundary and decrypt it again on read, so the in-memory database the
   app works with is never changed and every existing comparison keeps working.

   This is an offline desktop app, so the key necessarily lives in the code —
   this is obfuscation-at-rest that stops the password being readable by anyone
   who opens the JSON, not a defence against someone with the source. AES-256-GCM
   also authenticates the field, so a tampered value fails closed to plain text.
   ------------------------------------------------------------------------- */
const ENC_PREFIX = 'enc:v1:';
const ENC_KEY = crypto.createHash('sha256').update('FuelFlow::owner-secret::v1').digest(); // 32 bytes

function encField(plain) {
  if (plain == null || plain === '') return plain;
  const s = String(plain);
  if (s.startsWith(ENC_PREFIX)) return s;            // already protected
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const enc = Buffer.concat([c.update(s, 'utf8'), c.final()]);
  const tag = c.getAuthTag();
  return ENC_PREFIX + iv.toString('hex') + ':' + tag.toString('hex') + ':' + enc.toString('hex');
}
function decField(v) {
  if (typeof v !== 'string' || !v.startsWith(ENC_PREFIX)) return v;  // legacy plain text passes through
  try {
    const [, , ivh, tagh, dh] = v.split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, Buffer.from(ivh, 'hex'));
    d.setAuthTag(Buffer.from(tagh, 'hex'));
    return Buffer.concat([d.update(Buffer.from(dh, 'hex')), d.final()]).toString('utf8');
  } catch {
    return v;   // never throw on a bad field — fall back to the stored value
  }
}

/* Return a shallow copy of the db with the owner password encrypted, WITHOUT
   touching the caller's in-memory object (the parent keeps its plain-text copy). */
function protectDb(db) {
  if (!db || !db.settings || db.settings.ownerPassword == null) return db;
  return { ...db, settings: { ...db.settings, ownerPassword: encField(db.settings.ownerPassword) } };
}
/* Decrypt the owner password in place after reading a file back. */
function unprotectDb(db) {
  if (db && db.settings && typeof db.settings.ownerPassword === 'string') {
    db.settings.ownerPassword = decField(db.settings.ownerPassword);
  }
  return db;
}

/* A light fingerprint of a database, shown in the UI so the owner can confirm
   at a glance that the same number of records exists on both PCs. */
function dbCounts(db) {
  const n = (k) => (Array.isArray(db && db[k]) ? db[k].length : 0);
  return {
    fuelSales: n('fuelSales'), shifts: n('shifts'), purchases: n('purchases'),
    expenses: n('expenses'), customers: n('customers'), creditSales: n('creditSales'),
    ledger: n('ledger'), banks: n('bankAccounts'),
    workshop: n('svcIncome') + n('svcExpense') + n('oilIncome') + n('oilExpense')
            + n('tyreIncome') + n('tyreExpense')
  };
}

/* Wrap a database in a sync envelope. `rev` is a strictly-increasing stamp the
   child uses to tell "I already have this" from "this is newer". We use the
   millisecond clock; if two pushes land in the same millisecond we bump it so
   the value is always unique and monotonic within a session. */
let _lastRev = 0;
function nextRev() {
  let r = Date.now();
  if (r <= _lastRev) r = _lastRev + 1;
  _lastRev = r;
  return r;
}
function buildPayload(db, origin = 'parent') {
  return {
    format: FORMAT,
    syncMeta: {
      origin,
      savedAt: new Date().toISOString(),
      rev: nextRev(),
      counts: dbCounts(db)          // counts are taken from the real (plain) db
    },
    db: protectDb(db)               // …but the owner password is encrypted in the file
  };
}

/* Is this object a sync payload we can trust enough to copy over local data?
   We insist on the envelope AND a real db with its meta block, so a half-written
   or unrelated file is never adopted. */
function validatePayload(p) {
  return !!(
    p && typeof p === 'object' &&
    p.syncMeta && typeof p.syncMeta.rev === 'number' &&
    p.db && typeof p.db === 'object' && p.db.meta
  );
}

/* PARENT side: write the database to the shared folder.
   Atomic: write to a temp file in the SAME folder, then rename over the target,
   so Google Drive (and the child) can never read a half-written file. */
function writeSync(folder, db, origin = 'parent') {
  if (!folder) throw new Error('No sync folder set');
  fs.mkdirSync(folder, { recursive: true });
  const payload = buildPayload(db, origin);
  const dest = syncFilePath(folder);
  const tmp = dest + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
  fs.renameSync(tmp, dest);
  return payload.syncMeta;
}

/* CHILD side: read and parse the shared payload.
   Returns { ok, payload } on success, or { ok:false, reason } describing why
   nothing could be read — never throws on the everyday "not there yet" cases,
   because the parent may simply not have pushed yet. */
function readSync(folder) {
  if (!folder) return { ok: false, reason: 'No sync folder set' };
  const src = syncFilePath(folder);
  if (!fs.existsSync(src)) return { ok: false, reason: 'Waiting for first upload from Parent' };
  let raw;
  try {
    raw = fs.readFileSync(src, 'utf8');
  } catch (e) {
    return { ok: false, reason: 'Could not read sync.json: ' + (e.message || e) };
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (e) {
    // A partial cloud download can momentarily look like broken JSON; this is
    // transient, so we just report it and try again next tick.
    return { ok: false, reason: 'sync.json not fully downloaded yet', transient: true };
  }
  if (!validatePayload(payload)) return { ok: false, reason: 'sync.json is not a valid FuelFlow backup' };
  unprotectDb(payload.db);   // bring the owner password back to plain text for the app
  return { ok: true, payload };
}

/* Should the child copy this payload over its local db? Only when it carries a
   revision newer than the last one we applied — so re-reading an unchanged file
   every minute is a cheap no-op and never churns the local database. */
function shouldApply(payload, lastRev) {
  if (!validatePayload(payload)) return false;
  if (lastRev == null) return true;
  return payload.syncMeta.rev > lastRev;
}

module.exports = {
  SYNC_FILE, FORMAT,
  syncFilePath, dbCounts,
  buildPayload, validatePayload,
  writeSync, readSync, shouldApply,
  nextRev,
  protectDb, unprotectDb, encField, decField
};
