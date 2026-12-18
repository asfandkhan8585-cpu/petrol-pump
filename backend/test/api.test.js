'use strict';
// End-to-end API checks against real PostgreSQL (PGlite, in-process) over HTTP.
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const { PGlite } = require('@electric-sql/pglite');
const { createRepo } = require('../src/repo');
const { createApi } = require('../src/api');
const { defaultDB } = require('../src/defaultdb');

(async () => {
  const pg = new PGlite();
  const repo = createRepo((text, params) => pg.query(text, params));
  await repo.init();
  await repo.init(); // idempotent: a restart must not wipe the book
  const server = http.createServer(createApi({ repo, user: 'admin', password: 'pw', secret: 's' })).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  let token = '';
  const call = async (method, path, body, headers = {}) => {
    const h = { ...headers };
    if (token) h.authorization = 'Bearer ' + token;
    let payload;
    if (body !== undefined) { payload = Buffer.isBuffer(body) ? body : JSON.stringify(body); h['content-type'] = 'application/json'; }
    const r = await fetch(base + path, { method, headers: h, body: payload });
    return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
  };

  try {
    assert.equal((await call('GET', '/api/health')).status, 200);
    const pre = await fetch(base + '/api/db', { method: 'OPTIONS' });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get('access-control-allow-headers'), /content-encoding/);

    // Auth
    assert.equal((await call('GET', '/api/db')).status, 401);
    assert.equal((await call('POST', '/api/login', { user: 'admin', pass: 'nope' })).status, 401);
    const login = await call('POST', '/api/login', { user: ' ADMIN ', pass: 'pw' });
    assert.equal(login.status, 200);
    token = login.body.token;
    const forged = token.replace(/^\d+/, String(Date.now() + 9e9));
    assert.equal((await fetch(base + '/api/db', { headers: { authorization: 'Bearer ' + forged } })).status, 401);

    // Load + save with revision check
    let r = await call('GET', '/api/db');
    assert.equal(r.status, 200);
    assert.equal(r.body.rev, '1');
    assert.deepEqual(r.body.db.tanks, defaultDB().tanks);
    const db = r.body.db;
    db.ledger.push({ id: 'a', amount: 123.45, dir: 'in', account: 'cash' });
    db.futureField = { kept: true };
    r = await call('PUT', '/api/db', { rev: '1', db });
    assert.deepEqual([r.status, r.body.rev], [200, '2']);
    r = await call('PUT', '/api/db', { rev: '1', db });
    assert.equal(r.status, 409, 'stale revision must not overwrite');
    r = await call('GET', '/api/db', undefined, { 'accept-encoding': 'gzip' });
    assert.equal(r.body.db.ledger[0].amount, 123.45);
    assert.deepEqual(r.body.db.futureField, { kept: true });
    assert.ok(r.body.db.meta.savedAt);

    // Invalid books are refused and change nothing
    for (const bad of [{}, { ...db, ledger: {} }, { ...db, meta: { version: 9 } }, { ...db, ledger: [null] }]) {
      assert.equal((await call('PUT', '/api/db', { rev: '2', db: bad })).status, 400);
    }
    assert.equal((await call('GET', '/api/db')).body.rev, '2');

    // Gzip request bodies (the browser compresses large saves)
    const gz = zlib.gzipSync(JSON.stringify({ rev: '2', db }));
    r = await call('PUT', '/api/db', gz, { 'content-encoding': 'gzip' });
    assert.deepEqual([r.status, r.body.rev], [200, '3']);
    assert.equal((await call('PUT', '/api/db', Buffer.from('nope'), { 'content-encoding': 'gzip' })).status, 400);

    // Backup hides the owner password; restore brings it back and keeps a recovery copy
    db.settings.ownerPassword = 'secret';
    await call('PUT', '/api/db', { rev: '3', db });
    const backup = (await call('GET', '/api/backup')).body;
    assert.match(backup.settings.ownerPassword, /^enc:v1:/);
    assert.equal((await call('POST', '/api/reset')).status, 200);
    assert.equal((await call('GET', '/api/db')).body.db.ledger.length, 0);
    r = await call('POST', '/api/restore', backup);
    assert.equal(r.status, 200);
    const restored = (await call('GET', '/api/db')).body.db;
    assert.equal(restored.settings.ownerPassword, 'secret');
    assert.equal(restored.ledger.length, 1);
    const rec = await pg.query('SELECT reason FROM recovery ORDER BY id');
    assert.deepEqual(rec.rows.map(x => x.reason), ['reset', 'restore']);
    assert.equal((await call('POST', '/api/restore', { nope: 1 })).status, 400);

    // Archives
    assert.deepEqual((await call('GET', '/api/archives')).body, []);
    assert.equal((await call('GET', '/api/archives/2020')).body, null);
    const arch = { meta: { year: 2020 }, families: { expenses: [{ id: 'x', amount: 5 }] } };
    assert.equal((await call('PUT', '/api/archives/2020', arch)).status, 200);
    arch.families.expenses.push({ id: 'y', amount: 6 });
    assert.equal((await call('PUT', '/api/archives/2020', arch)).status, 200);
    assert.deepEqual((await call('GET', '/api/archives/2020')).body, arch);
    assert.deepEqual((await call('GET', '/api/archives')).body, [2020]);
    assert.equal((await call('PUT', '/api/archives/abc', arch)).status, 400);
    assert.equal((await call('PUT', '/api/archives/2021', { meta: {} })).status, 400);
    assert.equal((await pg.query("SELECT count(*)::int AS n FROM recovery WHERE reason = 'archive-2020'")).rows[0].n, 1);

    // Patch saves: only changed collections are sent; everything else is kept
    r = await call('GET', '/api/db');
    const before = r.body;
    r = await call('PUT', '/api/db', { rev: before.rev, patch: { expenses: [{ id: 'e1', amount: 7, date: '2026-01-01' }], brandNew: { ok: 1 } } });
    assert.equal(r.status, 200);
    let after = (await call('GET', '/api/db')).body;
    assert.equal(after.rev, String(Number(before.rev) + 1));
    assert.equal(after.db.expenses[0].amount, 7);
    assert.deepEqual(after.db.ledger, before.db.ledger, 'untouched collections are kept');
    assert.deepEqual(after.db.tanks, before.db.tanks);
    assert.deepEqual(after.db.brandNew, { ok: 1 });
    assert.notEqual(after.db.meta.savedAt, before.db.meta.savedAt, 'savedAt is stamped by the server');
    assert.equal((await call('PUT', '/api/db', { rev: before.rev, patch: { expenses: [] } })).status, 409, 'stale patch refused');
    for (const bad of [{}, { ledger: {} }, { ledger: [null] }, { meta: { version: 9 } }, { settings: [] }, { tanks: 'x' }]) {
      assert.equal((await call('PUT', '/api/db', { rev: after.rev, patch: bad })).status, 400, JSON.stringify(bad));
    }
    assert.equal((await call('PUT', '/api/db', { rev: 'abc', patch: { expenses: [] } })).status, 400, 'bad revision');
    // restore the earlier state for the checks below
    await call('PUT', '/api/db', { rev: after.rev, patch: { expenses: [], brandNew: null } });

    // Reload with an unchanged book is a 304 (ETag = revision); a change gives a full reply
    const cur = await fetch(base + '/api/db', { headers: { authorization: 'Bearer ' + token } });
    const etag = cur.headers.get('etag');
    assert.match(etag, /^"\d+"$/);
    const same = await fetch(base + '/api/db', { headers: { authorization: 'Bearer ' + token, 'if-none-match': etag } });
    assert.equal(same.status, 304);
    await call('PUT', '/api/db', { rev: etag.slice(1, -1), patch: { expenses: [] } });
    const changed = await fetch(base + '/api/db', { headers: { authorization: 'Bearer ' + token, 'if-none-match': etag } });
    assert.equal(changed.status, 200);

    // A book saved before newer defaults existed is filled in on server start
    await pg.query("UPDATE book SET data = data - 'suppliers'");
    await repo.init();
    assert.deepEqual((await call('GET', '/api/db')).body.db.suppliers, []);

    // Login throttle: stored in the database, so a second serverless instance sees it too
    token = '';
    for (let i = 0; i < 5; i++) await call('POST', '/api/login', { user: 'admin', pass: 'x' });
    assert.equal((await call('POST', '/api/login', { user: 'admin', pass: 'pw' })).status, 429);
    const other = http.createServer(createApi({ repo, user: 'admin', password: 'pw', secret: 's' })).listen(0);
    try {
      const r2 = await fetch(`http://127.0.0.1:${other.address().port}/api/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'pw' }) });
      assert.equal(r2.status, 429, 'lockout is shared between instances');
    } finally { other.close(); }
    await pg.query('DELETE FROM login_fails');
    assert.equal((await call('POST', '/api/login', { user: 'admin', pass: 'pw' })).status, 200, 'lockout clears');

    // Database unreachable at startup: clear 503, never a crash or a hang
    const down = http.createServer(createApi({ repo, user: 'admin', password: 'pw', secret: 's',
      ready: async () => { throw new Error('connect ECONNREFUSED'); } })).listen(0);
    try {
      const r3 = await fetch(`http://127.0.0.1:${down.address().port}/api/db`);
      assert.equal(r3.status, 503);
      assert.match((await r3.json()).error, /not reachable/);
    } finally { down.close(); }

    console.log('API checks passed: auth, patch saves, ETag reloads, revision conflicts, validation, gzip, backup/restore/reset with recovery, archives, throttle shared across instances, 503 when the database is down.');
  } finally {
    server.close();
    await pg.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
