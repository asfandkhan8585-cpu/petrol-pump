const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const dns = require('dns');
const crypto = require('crypto');
const sync = require('./src/syncengine');
const storage = require('./src/storage');

// ---------------------------------------------------------------------------
// Paths
//  - config.json lives in the OS userData folder (C: drive / AppData).
//    It only remembers WHERE the real data folder is.
//  - db.json lives in the data folder on the D: drive (changeable in Settings).
// ---------------------------------------------------------------------------
const CONFIG_PATH = path.join(app.getPath('userData'), 'config.json');
const DEFAULT_DATA_DIR =
  process.platform === 'win32'
    ? 'D:\\KamarMashaniFS_Data'
    : path.join(app.getPath('documents'), 'KamarMashaniFS_Data');

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return { dataPath: DEFAULT_DATA_DIR };
  }
}
function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  storage.atomicWrite(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

function dataDir() {
  return readConfig().dataPath || DEFAULT_DATA_DIR;
}
function dbFile() {
  return path.join(dataDir(), 'db.json');
}
// Closed-year archives live in a subfolder of the data folder, so they travel
// with it and are covered by the "copy the whole data folder" backup habit.
function archiveDir() {
  return path.join(dataDir(), 'archives');
}
function archiveFile(year) {
  return path.join(archiveDir(), `archive-${year}.json`);
}
function listArchiveYears() {
  try {
    if (!fs.existsSync(archiveDir())) return [];
    return fs.readdirSync(archiveDir())
      .map(n => { const m = n.match(/^archive-(\d{4})\.json$/); return m ? Number(m[1]) : null; })
      .filter(y => y !== null)
      .sort((a, b) => a - b);
  } catch { return []; }
}

// ---------------------------------------------------------------------------
// Database Sync settings.
//  These are MACHINE-specific (each PC is either the Parent or a Child and
//  points at its own local Google-Drive-mounted folder), so they live in the
//  per-machine config.json — NOT in db.json, which is the data being synced.
// ---------------------------------------------------------------------------
function defaultSync() {
  return {
    enabled: false,
    role: 'parent',      // 'parent' uploads every 5 min · 'child' downloads every 1 min
    folder: '',          // the local Google-Drive-mounted shared folder
    lastRev: null,       // newest revision this PC has applied (child) / pushed (parent)
    lastHash: null,      // fingerprint of the book the parent last pushed (skip re-uploading identical data)
    lastPushAt: null,    // ISO time the parent last wrote sync.json
    lastPullAt: null,    // ISO time the child last checked sync.json
    lastError: null
  };
}
function readSyncCfg() {
  const cfg = readConfig();
  return Object.assign(defaultSync(), cfg.sync || {});
}
function writeSyncCfg(patch) {
  const cfg = readConfig();
  cfg.sync = Object.assign(defaultSync(), cfg.sync || {}, patch);
  writeConfig(cfg);
  return cfg.sync;
}

// ---------------------------------------------------------------------------
// Default database — ONLY the real hardware topology is pre-wired.
// No stock, prices, sales, customers or any dummy business data.
// ---------------------------------------------------------------------------
function defaultDB() {
  return {
    meta: { version: 1, createdAt: new Date().toISOString() },
    settings: {
      stationName: 'Kamar Mashani F/S',
      brand: 'Shell',
      currency: 'PKR',
      // "Set once" fuel prices per fuel type. Editing these updates every tank
      // of that fuel so the operator never has to re-enter prices tank-by-tank.
      fuelPrices: {
        petrol:  { buy: 0, sell: 0 },
        v_power: { buy: 0, sell: 0 },
        diesel:  { buy: 0, sell: 0 }
      }
    },
    // Tanks: stock & prices start at 0 — operator enters opening figures.
    tanks: [
      { id: 'T1', fuel: 'v_power', label: 'V-Power', capacity: 15000, stock: 0, buyPrice: 0, sellPrice: 0 },
      { id: 'T2', fuel: 'petrol',  label: 'Petrol',  capacity: 22000, stock: 0, buyPrice: 0, sellPrice: 0 },
      { id: 'T3', fuel: 'petrol',  label: 'Petrol',  capacity: 22000, stock: 0, buyPrice: 0, sellPrice: 0 },
      { id: 'T4', fuel: 'diesel',  label: 'Diesel',  capacity: 25000, stock: 0, buyPrice: 0, sellPrice: 0 }
    ],
    // Dispensers and nozzles exactly as described. reading = cumulative totalizer (litres).
    dispensers: [
      { id: 'D1', model: 'Tatsuno', nozzles: [
        { id: 'p1', kind: 'p', fuel: 'petrol',  tank: 'T2', reading: 0 },
        { id: 'p2', kind: 'p', fuel: 'petrol',  tank: 'T2', reading: 0 }
      ]},
      { id: 'D2', model: 'Tatsuno', nozzles: [
        { id: 'vp1', kind: 'v', fuel: 'v_power', tank: 'T1', reading: 0 },
        { id: 'vp2', kind: 'v', fuel: 'v_power', tank: 'T1', reading: 0 },
        { id: 'p3',  kind: 'p', fuel: 'petrol',  tank: 'T2', reading: 0 },
        { id: 'p4',  kind: 'p', fuel: 'petrol',  tank: 'T2', reading: 0 }
      ]},
      { id: 'D3', model: 'Tatsuno', nozzles: [
        { id: 'p5', kind: 'p', fuel: 'petrol',  tank: 'T3', reading: 0 },
        { id: 'p6', kind: 'p', fuel: 'petrol',  tank: 'T3', reading: 0 }
      ]},
      { id: 'D4', model: 'Tatsuno', nozzles: [
        { id: 'd1', kind: 'd', fuel: 'diesel',  tank: 'T4', reading: 0 },
        { id: 'd2', kind: 'd', fuel: 'diesel',  tank: 'T4', reading: 0 }
      ]}
    ],
    fuelSales: [],        // per-nozzle sale records
    shifts: [],           // shift reconciliation (dip vs computed)
    purchases: [],        // fuel & lube bought from franchise
    expenses: [],         // {date, category, amount, note}
    expenseCategories: ['Water', 'Employee', 'Electricity', 'Maintenance', 'Misc'],
    otherIncome: [],      // {date, category, amount, note}  e.g. Scrap
    incomeCategories: ['Scrap', 'Misc'],
    serviceSales: [],     // service station: car no + price
    oilSales: [],         // oil change bills
    airSales: [],         // air shop
    posItems: [],         // tyres / valves / tubes inventory
    posSales: [],         // POS sales

    // ----- Workshop counters: stand-alone day-book -----
    // Service Station, Oil Change and Tyre Shop each keep their OWN income and
    // expense records. These are deliberately kept separate from the cashbook:
    // they never touch cash in hand or any bank balance. Each entry is
    // {id, date, ts, time, amount, note}.
    svcIncome: [],   svcExpense: [],   // Service Station
    oilIncome: [],   oilExpense: [],   // Oil Change
    tyreIncome: [],  tyreExpense: [],  // Tyre Shop
    employees: [],        // staff who run shifts {id, name, phone, note}
    customers: [],        // credit customer profiles
    creditSales: [],      // credit (udhaar) sales
    receipts: [],         // money received against credit
    suppliers: [],        // fuel supplier profiles and current payable balances
    supplierPayments: [], // payments made against supplier credit purchases

    // ----- Money (cash + bank) -----
    // Bank accounts. Balance is DERIVED from the ledger (opening + movements),
    // never stored, so it can never drift out of sync.
    bankAccounts: [],     // {id, name, opening, note}
    // Single cashbook: every movement of real money (cash OR a bank account).
    // {id, date, ts, time, account:'cash'|<bankId>, dir:'in'|'out', amount,
    //  category, note, ref, refType}
    ledger: [],
    // Cash -> bank transfers (also post two ledger rows).
    transfers: [],        // {id, date, ts, time, amount, toBank, note}
    // Cash physically taken out of the business (owner withdrawal / drawings).
    drawings: []          // {id, date, ts, time, amount, note}
  };
}

function ensureData() {
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  const f = dbFile();
  if (!fs.existsSync(f)) storage.write(f, defaultDB(), defaultDB());
  return f;
}

function loadDB() {
  ensureData();
  try { return storage.read(dbFile(), defaultDB()); }
  catch (err) {
    throw new Error('Cannot open the station database. Your file has been left unchanged. Restore a valid backup or check the data folder. ' + err.message);
  }
}

function saveDB(db, reason) {
  ensureData();
  // Refuse to overwrite an unreadable existing book during a normal save.
  if (!reason) storage.read(dbFile(), defaultDB());
  return storage.write(dbFile(), db, defaultDB(), reason);
}

// A stable content fingerprint of the book, used by the parent to tell whether
// anything actually changed since the last push. The volatile `savedAt` stamp is
// ignored so an untouched database always hashes to the same value.
function dbFingerprint(db) {
  return crypto.createHash('sha1')
    .update(JSON.stringify(db, (k, v) => (k === 'savedAt' ? undefined : v)))
    .digest('hex');
}

// Count the main records in a db object, for confirming a transfer at a glance.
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

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
function assertWritable() {
  const sc = readSyncCfg();
  if (sc.enabled && sc.role === 'child') throw new Error('This is a Child (view-only) PC. Make changes on the Parent PC.');
}

ipcMain.handle('config:get', () => readConfig());

ipcMain.handle('config:setPath', (e, newPath) => {
  const cfg = readConfig();
  if (typeof newPath !== 'string' || !newPath.trim()) throw new Error('Choose a data folder.');
  const candidate = path.join(newPath, 'db.json');
  if (fs.existsSync(candidate)) storage.read(candidate, defaultDB());
  else storage.write(candidate, defaultDB(), defaultDB());
  cfg.dataPath = newPath;
  writeConfig(cfg);
  ensureData();
  return cfg;
});

ipcMain.handle('db:get', () => {
  try { return loadDB(); }
  catch (err) { dialog.showErrorBox('Database could not be opened', err.message); throw err; }
});
ipcMain.handle('db:save', (e, db) => {
  // A Child PC is a viewer: its book is owned by the Parent and replaced on every
  // pull. Persisting a local edit here would be silently overwritten a minute
  // later, so we refuse the write and let the window discard the change and say so.
  const sc = readSyncCfg();
  if (sc.enabled && sc.role === 'child') return { blocked: true };
  try { saveDB(db); return { ok: true }; }
  catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});

// Look inside a candidate folder WITHOUT switching to it, so the UI can show the
// owner exactly what is (or isn't) there before adopting it as the data folder.
ipcMain.handle('data:inspect', (e, folder) => {
  try {
    const f = path.join(folder, 'db.json');
    if (!fs.existsSync(f)) return { hasDb: false };
    const raw = fs.readFileSync(f, 'utf8');
    let db;
    try { db = JSON.parse(raw); }
    catch (err) { return { hasDb: true, ok: false, error: String(err.message || err) }; }
    return {
      hasDb: true, ok: true, counts: dbCounts(db),
      version: db && db.meta ? db.meta.version : null,
      savedAt: db && db.meta ? (db.meta.savedAt || db.meta.createdAt || null) : null,
      sizeKB: Math.round(raw.length / 1024)
    };
  } catch (err) {
    return { hasDb: false, error: String(err.message || err) };
  }
});

ipcMain.handle('dialog:pickFolder', async () => {
  const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths.length) return null;
  return r.filePaths[0];
});

// Backup: copy db.json into chosen folder with a timestamped name
ipcMain.handle('backup:create', (e, folder) => {
  ensureData();
  fs.mkdirSync(folder, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(folder, `kamar-mashani-backup-${stamp}.json`);
  // Write through protectDb so the backup file never holds the owner password in
  // clear text (backups often land on a USB stick or a shared drive).
  storage.atomicWrite(dest, JSON.stringify(sync.protectDb(loadDB()), null, 2));
  return dest;
});

// Restore: pick a backup file and copy it over db.json
ipcMain.handle('backup:pickFile', async () => {
  const r = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Backup', extensions: ['json'] }]
  });
  if (r.canceled || !r.filePaths.length) return null;
  return r.filePaths[0];
});

ipcMain.handle('backup:restore', (e, file) => {
  assertWritable();
  // validate it parses before overwriting
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  sync.unprotectDb(data);   // decrypt the owner password (older plain-text backups pass through)
  ensureData();
  saveDB(data, 'restore');
  return true;
});

// Reset: wipe everything back to empty defaults
ipcMain.handle('data:reset', () => {
  assertWritable();
  ensureData();
  saveDB(defaultDB(), 'reset');
  return true;
});

// ---------------------------------------------------------------------------
// Year-end archives
//  The renderer computes the archive payload (records for a closed year) and the
//  new, smaller live book. Here we just persist the archive file atomically and,
//  if this PC is a sync Parent, drop a copy into the shared Drive folder as its
//  OWN file (never inside sync.json) so children pick it up cheaply.
// ---------------------------------------------------------------------------
ipcMain.handle('archive:list', () => listArchiveYears());

ipcMain.handle('archive:load', (e, year) => {
  try { return JSON.parse(fs.readFileSync(archiveFile(year), 'utf8')); }
  catch { return null; }
});

ipcMain.handle('archive:write', (e, payload) => {
  assertWritable();
  const year = payload && payload.year;
  const data = payload && payload.data;
  if (!Number.isInteger(year) || year < 1901 || year > 9999 || !data) return { ok: false, error: 'bad archive payload' };
  fs.mkdirSync(archiveDir(), { recursive: true });
  const dest = archiveFile(year);
  storage.snapshot(dest, 'archive');
  storage.atomicWrite(dest, JSON.stringify(data, null, 2));
  // Share to the Parent's Drive folder so children receive the archive too.
  try {
    const sc = readSyncCfg();
    if (sc.enabled && sc.role === 'parent' && sc.folder) {
      fs.mkdirSync(sc.folder, { recursive: true });
      const sdest = path.join(sc.folder, `archive-${year}.json`);
      storage.atomicWrite(sdest, JSON.stringify(data, null, 2));
    }
  } catch { /* sharing must never block the local archive write */ }
  return { ok: true };
});

// CHILD side: copy any archive-YYYY.json the Parent shared into the local
// archives folder, so a child can open old years too. Cheap: only copies files
// that are missing or changed.
function pullArchives(folder) {
  try {
    if (!folder || !fs.existsSync(folder)) return;
    fs.mkdirSync(archiveDir(), { recursive: true });
    for (const n of fs.readdirSync(folder)) {
      if (!/^archive-\d{4}\.json$/.test(n)) continue;
      const src = path.join(folder, n), dst = path.join(archiveDir(), n);
      let need = true;
      try {
        if (fs.existsSync(dst)) {
          const a = fs.statSync(src), b = fs.statSync(dst);
          need = a.size !== b.size || a.mtimeMs > b.mtimeMs;
        }
      } catch { /* stat failed — err on copying */ }
      if (need) { try { fs.copyFileSync(src, dst); } catch { /* ignore one bad file */ } }
    }
  } catch { /* archive pull is best-effort, never fatal to a sync */ }
}

ipcMain.handle('shell:openPath', (e, p) => shell.openPath(p));

ipcMain.handle('app:print', (e) => {
  const win = BrowserWindow.getFocusedWindow();
  if (win) win.webContents.print({ printBackground: true });
  return true;
});

// ---------------------------------------------------------------------------
// PDF export — render a standalone HTML document to a real PDF file.
// We load the HTML into a hidden off-screen window and use printToPDF, which
// produces a clean, well-structured PDF regardless of what is on screen.
// ---------------------------------------------------------------------------
ipcMain.handle('pdf:save', async (e, payload) => {
  const html = (payload && payload.html) || '';
  const suggestedName = (payload && payload.suggestedName) || 'report.pdf';
  // Ask where to save FIRST so we never generate a PDF the user doesn't want.
  const r = await dialog.showSaveDialog({
    title: 'Save PDF',
    defaultPath: suggestedName,
    filters: [{ name: 'PDF document', extensions: ['pdf'] }]
  });
  if (r.canceled || !r.filePath) return null;

  const tmpHtml = path.join(os.tmpdir(), `km_pdf_${Date.now()}.html`);
  fs.writeFileSync(tmpHtml, html, 'utf8');

  const win = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  try {
    await win.loadFile(tmpHtml);
    // give the layout engine a moment to settle fonts / tables
    await new Promise((res) => setTimeout(res, 150));
    const data = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.5, bottom: 0.6, left: 0.5, right: 0.5 } // inches
    });
    fs.writeFileSync(r.filePath, data);
  } finally {
    win.destroy();
    try { fs.unlinkSync(tmpHtml); } catch { /* ignore */ }
  }
  return r.filePath;
});

// ---------------------------------------------------------------------------
// Database Sync runtime
//  - Parent: every 5 minutes, write the current db.json into the shared folder.
//  - Child:  every 1 minute, read the shared folder and, if it is newer, copy
//    it into the local db.json and tell the window to reload.
//  Timers live in the main process so syncing keeps running no matter which
//  screen is open, and only the main process touches the files.
// ---------------------------------------------------------------------------
const PARENT_EVERY = 5 * 60 * 1000;   // 5 minutes
const CHILD_EVERY  = 1 * 60 * 1000;   // 1 minute

let syncTimer = null;
let syncBusy  = false;

function broadcast(channel, data) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, data);
  }
}

// Is the internet reachable? Parent always writes to the (local) Drive folder so
// Google can queue the upload offline, but we surface online/offline in the UI
// so the owner knows whether the cloud copy is actually moving.
function checkOnline() {
  return new Promise((resolve) => {
    const done = (ok) => resolve(ok);
    try {
      dns.lookup('drive.google.com', (err) => done(!err));
    } catch {
      done(false);
    }
  });
}

// Keep a safety copy of the child's current book before the parent's copy
// overwrites it, so a bad sync can always be rolled back by hand.
function backupBeforeOverwrite() {
  try {
    const f = dbFile();
    if (!fs.existsSync(f)) return;
    const dir = path.join(dataDir(), '_sync-backups');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(f, path.join(dir, `db.before-sync-${stamp}.json`));
    // keep only the most recent 20 safety copies
    const files = fs.readdirSync(dir).filter(n => n.startsWith('db.before-sync-')).sort();
    while (files.length > 20) {
      try { fs.unlinkSync(path.join(dir, files.shift())); } catch { /* ignore */ }
    }
  } catch { /* a failed safety backup must never block a sync */ }
}

async function runSyncOnce(manual = false) {
  const sc = readSyncCfg();
  if (!sc.enabled || !sc.folder) return { skipped: true };
  if (syncBusy) return { busy: true };
  syncBusy = true;
  broadcast('sync:state', { state: 'syncing', role: sc.role, manual });

  const online = await checkOnline();
  let result;
  try {
    if (sc.role === 'parent') {
      // PARENT — push the local book up to the shared folder, but ONLY when it
      // actually changed. Re-writing sync.json with a fresh revision every cycle
      // would make the child re-download and re-apply the very same data over and
      // over, so we fingerprint the book and skip identical, already-uploaded data.
      const db = loadDB();
      const fp = dbFingerprint(db);
      const alreadyUploaded = sc.lastHash === fp && fs.existsSync(sync.syncFilePath(sc.folder));
      if (alreadyUploaded) {
        writeSyncCfg({ lastPushAt: new Date().toISOString(), lastError: null });
        result = { ok: true, action: 'unchanged', rev: sc.lastRev, counts: dbCounts(db) };
      } else {
        const meta = sync.writeSync(sc.folder, db, 'parent');
        writeSyncCfg({ lastPushAt: new Date().toISOString(), lastRev: meta.rev, lastHash: fp, lastError: null });
        result = { ok: true, action: 'pushed', rev: meta.rev, counts: meta.counts };
      }
    } else {
      // CHILD — pull the shared book down if it is newer than ours.
      pullArchives(sc.folder);   // also mirror any closed-year archives the Parent shared
      const r = sync.readSync(sc.folder);
      if (!r.ok) {
        // "waiting" / "not downloaded yet" are normal, not hard errors.
        const soft = r.transient || /waiting|not fully/i.test(r.reason || '');
        writeSyncCfg({ lastPullAt: new Date().toISOString(), lastError: soft ? null : r.reason });
        result = { ok: false, action: 'waiting', reason: r.reason, soft };
      } else if (sync.shouldApply(r.payload, sc.lastRev)) {
        backupBeforeOverwrite();
        saveDB(r.payload.db, 'sync');                       // overwrite local db.json (atomic)
        const counts = sync.dbCounts(r.payload.db);
        writeSyncCfg({ lastPullAt: new Date().toISOString(), lastRev: r.payload.syncMeta.rev, lastError: null });
        broadcast('sync:db-updated', { counts });   // tell the window to reload + redraw
        result = { ok: true, action: 'applied', rev: r.payload.syncMeta.rev, counts };
      } else {
        writeSyncCfg({ lastPullAt: new Date().toISOString(), lastError: null });
        result = { ok: true, action: 'unchanged', rev: sc.lastRev };
      }
    }
  } catch (e) {
    writeSyncCfg({ lastError: String((e && e.message) || e) });
    result = { ok: false, action: 'error', reason: String((e && e.message) || e) };
  } finally {
    syncBusy = false;
  }

  broadcast('sync:state', {
    state: result.ok ? 'synced' : (result.soft ? 'waiting' : 'error'),
    role: sc.role, online, at: Date.now(), result
  });
  return result;
}

function restartSyncTimer() {
  if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  const sc = readSyncCfg();
  if (!sc.enabled || !sc.folder) {
    broadcast('sync:state', { state: 'off' });
    return;
  }
  const every = sc.role === 'parent' ? PARENT_EVERY : CHILD_EVERY;
  // fire once shortly after (re)configuring, then on the role's interval
  setTimeout(() => runSyncOnce(false), 1500);
  syncTimer = setInterval(() => runSyncOnce(false), every);
}

ipcMain.handle('sync:get', () => readSyncCfg());
ipcMain.handle('sync:set', (e, patch) => {
  const next = writeSyncCfg(patch || {});
  // changing role/folder resets the applied-revision marker so the new pairing
  // re-syncs cleanly from scratch.
  if (patch && (patch.role !== undefined || patch.folder !== undefined)) {
    writeSyncCfg({ lastRev: null, lastHash: null, lastError: null });
  }
  restartSyncTimer();
  return readSyncCfg();
});
ipcMain.handle('sync:now', () => runSyncOnce(true));
// Inspect the shared folder without changing anything — used in Settings so the
// owner can confirm the folder really holds a sync.json before relying on it.
ipcMain.handle('sync:inspect', async (e, folder) => {
  const online = await checkOnline();
  const r = sync.readSync(folder || readSyncCfg().folder);
  if (!r.ok) return { online, found: false, reason: r.reason };
  return {
    online, found: true,
    counts: r.payload.syncMeta.counts,
    savedAt: r.payload.syncMeta.savedAt,
    origin: r.payload.syncMeta.origin,
    rev: r.payload.syncMeta.rev
  };
});

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
function createWindow() {
  const win = new BrowserWindow({
    width: 1380,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#fdf6dc',
    title: 'FuelFlow',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
}

const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
app.on('second-instance', () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.whenReady().then(() => {
  if (!primaryInstance) return;
  createWindow();
  restartSyncTimer();        // begin Database Sync if it was configured before
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
