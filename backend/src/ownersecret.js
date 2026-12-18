'use strict';
const crypto = require('crypto');

/* -------------------------------------------------------------------------
   Owner-password protection.

   Backup downloads contain the whole book, including settings.ownerPassword,
   and often end up on a USB stick or a shared drive. Only that one field is
   encrypted at the file boundary and decrypted again on restore.

   The key lives in the code (it must, so backups made by the old desktop app
   still restore): this is obfuscation-at-rest, not a defence against someone
   with the source. AES-256-GCM fails closed to the stored value if tampered.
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

module.exports = { protectDb, unprotectDb };
