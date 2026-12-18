'use strict';
const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');
const { defaultDB } = require('./defaultdb');
const { migrate, validatePatch } = require('./storage');
const { protectDb, unprotectDb } = require('./ownersecret');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const MAX_BODY = 25 * 1024 * 1024;
const TOKEN_MS = 12 * 3600 * 1000;
const LOCK_MS = 15 * 60 * 1000;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// `ready` resolves when the database is usable (tables exist); serverless hosts call it per request.
function createApi({ repo, user, password, secret, origins = ['*'], ready = async () => {} }) {
  // Changing APP_PASSWORD or SESSION_SECRET signs everyone out.
  const key = crypto.createHash('sha256').update(secret + '\0' + password).digest();
  const sign = (p) => crypto.createHmac('sha256', key).update(p).digest('base64url');
  const same = (a, b) => crypto.timingSafeEqual(
    crypto.createHash('sha256').update(String(a)).digest(),
    crypto.createHash('sha256').update(String(b)).digest());

  const issue = () => { const p = String(Date.now() + TOKEN_MS); return p + '.' + sign(p); };
  const authed = (req) => {
    const m = /^Bearer (\d+)\.([\w-]+)$/.exec(req.headers.authorization || '');
    return !!m && same(sign(m[1]), m[2]) && Number(m[1]) > Date.now();
  };

  // Login lockout lives in the database so every serverless instance shares it.
  // Per IP: 5 wrong tries. Globally: 50, against attackers rotating forwarded IPs.
  const throttled = async (k, max) => (await repo.failCount(k)) >= max;

  function cors(req, res) {
    const o = req.headers.origin;
    const allow = origins.includes('*') ? '*' : (origins.includes(o) ? o : '');
    if (allow) res.setHeader('Access-Control-Allow-Origin', allow);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type, content-encoding');
    res.setHeader('Access-Control-Max-Age', '86400'); // browsers skip the preflight for a day
  }

  async function send(req, res, status, body, extra = {}) {
    let buf = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra };
    if (buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      buf = await gzip(buf, { level: 6 });
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = buf.length;
    res.writeHead(status, headers);
    res.end(buf);
  }

  async function readJson(req) {
    const chunks = []; let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) throw new HttpError(413, 'Request is too large.');
      chunks.push(c);
    }
    let buf = Buffer.concat(chunks);
    if (req.headers['content-encoding'] === 'gzip') {
      try { buf = await gunzip(buf, { maxOutputLength: MAX_BODY }); }
      catch { throw new HttpError(400, 'Could not read the compressed request.'); }
    }
    try { return JSON.parse(buf.toString('utf8')); }
    catch { throw new HttpError(400, 'Request is not valid JSON.'); }
  }

  // Validation errors are safe to show; they never contain business values.
  const checkedBook = (db) => {
    try {
      const next = migrate(structuredClone(db), defaultDB());
      next.meta.savedAt = new Date().toISOString();
      return JSON.stringify(next);
    } catch (err) { throw new HttpError(400, err.message); }
  };
  const checkedPatch = (patch) => {
    try { return JSON.stringify(validatePatch(patch, defaultDB())); }
    catch (err) { throw new HttpError(400, err.message); }
  };
  const revision = (rev) => {
    if (!/^\d+$/.test(String(rev))) throw new HttpError(400, 'Bad revision.');
    return String(rev);
  };
  const year = (s) => {
    const y = Number(s);
    if (!Number.isInteger(y) || y < 1901 || y > 9999) throw new HttpError(400, 'Bad archive year.');
    return y;
  };

  async function route(req, res) {
    const path = new URL(req.url, 'http://x').pathname.replace(/\/+$/, '');
    const m = req.method;

    if (m === 'GET' && (path === '/api/health' || path === '')) {
      await repo.ping(); // also wakes a sleeping database, without reading the book
      return send(req, res, 200, { ok: true });
    }

    if (m === 'POST' && path === '/api/login') {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      if (await throttled(ip, 5) || await throttled('*', 50)) throw new HttpError(429, 'Too many wrong attempts. Try again in 15 minutes.');
      const { user: u, pass } = await readJson(req);
      // Both compared every time, so the reply time does not reveal which one was wrong.
      const ok = same(String(u || '').trim().toLowerCase(), user.toLowerCase()) & same(String(pass || ''), password);
      if (!ok) {
        await repo.addFail(ip, LOCK_MS); await repo.addFail('*', LOCK_MS);
        throw new HttpError(401, 'Wrong username or password');
      }
      await repo.clearFails(ip);
      return send(req, res, 200, { token: issue() });
    }

    if (!authed(req)) throw new HttpError(401, 'Please sign in again.');

    if (m === 'GET' && path === '/api/db') {
      // The revision is the ETag: an unchanged book costs one tiny query and no download.
      const cache = { 'Cache-Control': 'private, no-cache' };
      const since = req.headers['if-none-match'];
      if (since) {
        const rev = await repo.getRev();
        if (since === `"${rev}"`) { res.writeHead(304, { ETag: since, ...cache }); return res.end(); }
      }
      const b = await repo.getBook();
      return send(req, res, 200, `{"rev":"${b.rev}","db":${b.data}}`, { ETag: `"${b.rev}"`, ...cache });
    }
    if (m === 'PUT' && path === '/api/db') {
      // { rev, patch } carries only the changed collections; { rev, db } replaces the whole book.
      const { rev, db, patch } = await readJson(req);
      const base = revision(rev);
      const next = patch !== undefined
        ? await repo.patchBook(checkedPatch(patch), base, new Date().toISOString())
        : await repo.saveBook(checkedBook(db), base);
      if (next === null) throw new HttpError(409, 'Another device saved changes first.');
      return send(req, res, 200, { ok: true, rev: next });
    }
    if (m === 'GET' && path === '/api/backup') {
      const b = await repo.getBook();
      return send(req, res, 200, protectDb(JSON.parse(b.data)));
    }
    if (m === 'POST' && path === '/api/restore') {
      const db = unprotectDb(await readJson(req)); // old desktop backups and db.json both work
      return send(req, res, 200, { ok: true, rev: await repo.replaceBook(checkedBook(db), 'restore') });
    }
    if (m === 'POST' && path === '/api/reset') {
      return send(req, res, 200, { ok: true, rev: await repo.replaceBook(checkedBook(defaultDB()), 'reset') });
    }
    if (m === 'GET' && path === '/api/archives') {
      return send(req, res, 200, await repo.listArchives());
    }
    const a = /^\/api\/archives\/([^/]+)$/.exec(path);
    if (a && m === 'GET') {
      return send(req, res, 200, (await repo.getArchive(year(a[1]))) || 'null');
    }
    if (a && m === 'PUT') {
      const y = year(a[1]);
      const data = await readJson(req);
      if (!data || typeof data !== 'object' || !data.families || typeof data.families !== 'object') {
        throw new HttpError(400, 'Bad archive payload.');
      }
      await repo.putArchive(y, JSON.stringify(data));
      return send(req, res, 200, { ok: true });
    }
    throw new HttpError(404, 'Not found.');
  }

  return async function handle(req, res) {
    cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    try {
      try { await ready(); }
      catch (err) {
        console.error(err);
        throw new HttpError(503, 'The database is not reachable. Please try again in a moment.');
      }
      await route(req, res);
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) await send(req, res, status, { error: status === 500 ? 'Server error. Please try again.' : err.message });
      else res.end();
    }
  };
}

module.exports = { createApi };
