'use strict';
const { defaultDB } = require('./defaultdb');
const { migrate } = require('./storage');

// The app works on one whole book (the old db.json), so it is stored as a single
// jsonb row with a revision number. `$n::text::jsonb` keeps every driver sending
// the JSON text as-is instead of re-encoding it.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS book (
     id smallint PRIMARY KEY CHECK (id = 1),
     data jsonb NOT NULL,
     rev bigint NOT NULL DEFAULT 1,
     saved_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS archives (
     year int PRIMARY KEY,
     data jsonb NOT NULL,
     saved_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS login_fails (
     key text PRIMARY KEY,
     n int NOT NULL,
     until timestamptz NOT NULL)`,
  // Copy of what restore, reset and archive replacement overwrote. Never pruned automatically.
  `CREATE TABLE IF NOT EXISTS recovery (
     id bigserial PRIMARY KEY,
     reason text NOT NULL,
     data jsonb NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now())`
];

function createRepo(query) {
  return {
    async init() {
      for (const sql of SCHEMA) await query(sql);
      await query('INSERT INTO book (id, data) VALUES (1, $1::text::jsonb) ON CONFLICT (id) DO NOTHING',
        [JSON.stringify(defaultDB())]);
      // Fill collections/settings added since the book was saved (new defaults only
      // arrive with a deploy, which restarts the server). An invalid book stops startup.
      const { rows } = await query('SELECT data FROM book WHERE id = 1');
      const stored = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
      const before = JSON.stringify(stored);
      const after = JSON.stringify(migrate(stored, defaultDB()));
      if (after !== before) await query('UPDATE book SET data = $1::text::jsonb WHERE id = 1', [after]);
    },

    async ping() { await query('SELECT 1'); },
    async getRev() {
      const { rows } = await query('SELECT rev::text AS rev FROM book WHERE id = 1');
      return rows[0].rev;
    },

    // Data stays text on the way out: no parse/stringify round trip on the hot path.
    async getBook() {
      const { rows } = await query('SELECT data::text AS data, rev::text AS rev FROM book WHERE id = 1');
      return rows[0];
    },

    // New rev, or null when baseRev is stale (another device saved first).
    async saveBook(json, baseRev) {
      const { rows } = await query(
        `UPDATE book SET data = $1::text::jsonb, rev = rev + 1, saved_at = now()
         WHERE id = 1 AND rev = $2::text::bigint RETURNING rev::text AS rev`, [json, String(baseRev)]);
      return rows[0] ? rows[0].rev : null;
    },

    // Same, but merges only the changed top-level collections into the stored book.
    async patchBook(patchJson, baseRev, savedAt) {
      const { rows } = await query(
        `UPDATE book SET data = jsonb_set(data || $1::text::jsonb, '{meta,savedAt}', to_jsonb($3::text)),
                         rev = rev + 1, saved_at = now()
         WHERE id = 1 AND rev = $2::text::bigint RETURNING rev::text AS rev`, [patchJson, String(baseRev), savedAt]);
      return rows[0] ? rows[0].rev : null;
    },

    // One statement, so the recovery copy and the replacement commit together.
    async replaceBook(json, reason) {
      const { rows } = await query(
        `WITH old AS (INSERT INTO recovery (reason, data) SELECT $2::text, data FROM book WHERE id = 1)
         UPDATE book SET data = $1::text::jsonb, rev = rev + 1, saved_at = now()
         WHERE id = 1 RETURNING rev::text AS rev`, [json, reason]);
      return rows[0].rev;
    },

    // Wrong-password counters (per IP and global). A count only applies until `until`.
    async failCount(key) {
      const { rows } = await query('SELECT n FROM login_fails WHERE key = $1 AND until > now()', [key]);
      return rows[0] ? rows[0].n : 0;
    },
    async addFail(key, lockMs) {
      await query(
        `INSERT INTO login_fails (key, n, until) VALUES ($1, 1, now() + $2::int * interval '1 millisecond')
         ON CONFLICT (key) DO UPDATE SET
           n = CASE WHEN login_fails.until > now() THEN login_fails.n + 1 ELSE 1 END,
           until = now() + $2::int * interval '1 millisecond'`, [key, lockMs]);
    },
    async clearFails(key) { await query('DELETE FROM login_fails WHERE key = $1', [key]); },

    async listArchives() {
      const { rows } = await query('SELECT year FROM archives ORDER BY year');
      return rows.map(r => Number(r.year));
    },

    async getArchive(year) {
      const { rows } = await query('SELECT data::text AS data FROM archives WHERE year = $1::int', [year]);
      return rows[0] ? rows[0].data : null;
    },

    async putArchive(year, json) {
      await query(
        `WITH old AS (INSERT INTO recovery (reason, data)
                      SELECT $3::text, data FROM archives WHERE year = $1::int)
         INSERT INTO archives (year, data) VALUES ($1::int, $2::text::jsonb)
         ON CONFLICT (year) DO UPDATE SET data = EXCLUDED.data, saved_at = now()`,
        [year, json, 'archive-' + year]);
    }
  };
}

module.exports = { createRepo };
