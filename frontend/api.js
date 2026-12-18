/* Browser data layer: the same window.api surface app.js always used, now backed
   by the FuelFlow server (see config.js for its address) instead of local files. */
'use strict';
(() => {
  const BASE = String(window.FUELFLOW_API || '').replace(/\/+$/, '');
  const TOKEN = 'fuelflow.token';
  let rev = null; // revision of the book last loaded/saved; the server rejects stale saves
  let snap = {};  // per top-level collection: its JSON as the server has it, to send only changes
  const snapshot = (db) => Object.fromEntries(Object.keys(db).map(k => [k, JSON.stringify(db[k])]));

  async function call(method, path, body) {
    const headers = {};
    const token = sessionStorage.getItem(TOKEN);
    if (token) headers.authorization = 'Bearer ' + token;
    let payload;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
      // Every save sends the whole book; gzip cuts the upload to a fraction on slow links.
      if (payload.length > 8192 && window.CompressionStream) {
        payload = await new Response(new Blob([payload]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
        headers['content-encoding'] = 'gzip';
      }
    }
    let res;
    try { res = await fetch(BASE + path, { method, headers, body: payload }); }
    catch { throw new Error('Could not reach the server. Check the internet connection and try again.'); }
    if (res.status === 401 && path !== '/api/login') {
      sessionStorage.removeItem(TOKEN);
      location.reload(); // session expired: back to the sign-in screen
      return new Promise(() => {});
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error((data && data.error) || `Server error (${res.status}).`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const download = (name, text) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  window.api = {
    hasSession: () => !!sessionStorage.getItem(TOKEN),
    async login(user, pass) {
      const r = await call('POST', '/api/login', { user, pass });
      sessionStorage.setItem(TOKEN, r.token);
    },
    logout() { sessionStorage.removeItem(TOKEN); location.reload(); },
    // Free hosts sleep when idle; ping early so the server is awake by sign-in.
    wake: () => fetch(BASE + '/api/health').then(r => r.ok, () => false),

    async getDB() {
      const r = await call('GET', '/api/db');
      rev = r.rev;
      snap = snapshot(r.db);
      return r.db;
    },
    async saveDB(db) {
      try {
        // Only the collections that changed since the last load/save go over the wire.
        const now = snapshot(db), patch = {};
        for (const k of Object.keys(now)) if (now[k] !== snap[k]) patch[k] = db[k];
        if (!Object.keys(patch).length) return { ok: true };
        const r = await call('PUT', '/api/db', { rev, patch });
        rev = r.rev;
        snap = now;
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err.status === 409
          ? 'Another device saved changes first, so the latest data has been loaded.'
          : err.message };
      }
    },

    listArchives: () => call('GET', '/api/archives'),
    loadArchive: (year) => call('GET', '/api/archives/' + year),
    async writeArchive(year, data) {
      try { await call('PUT', '/api/archives/' + year, data); return { ok: true }; }
      catch (err) { return { ok: false, error: err.message }; }
    },

    async backupDownload() {
      const db = await call('GET', '/api/backup');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      download(`kamar-mashani-backup-${stamp}.json`, JSON.stringify(db, null, 2));
    },
    async restore(file) {
      let data;
      try { data = JSON.parse(await file.text()); }
      catch { throw new Error('This file is not a valid FuelFlow backup.'); }
      await call('POST', '/api/restore', data);
    },
    resetData: () => call('POST', '/api/reset'),

    // Reports print through a hidden frame; the browser's print window offers "Save as PDF".
    printHTML(html, title) {
      const f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true');
      f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
      f.srcdoc = html;
      f.onload = () => {
        const w = f.contentWindow;
        w.document.title = title;
        w.onafterprint = () => f.remove();
        w.focus();
        w.print();
      };
      document.body.appendChild(f);
    }
  };
})();
