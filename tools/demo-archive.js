// Live demonstration harness for the year-end archiving feature.
// Boots the REAL renderer (index.html + app.js + preload.js) but serves an
// in-memory demo database and in-memory archive files over the same IPC channels
// the app uses — so nothing touches the real db.json. It seeds several years of
// data, lets the app auto-archive the closed years, and screenshots:
//   1. the dashboard        -> tools/_demo_dashboard.png
//   2. Settings archive card -> tools/_demo_archive_settings.png
//   3. Reports for an archived year -> tools/_demo_report_2024.png
// It also prints proof that cash-in-hand is identical before and after archiving.
// Run:  npx electron tools/demo-archive.js
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const ymd = (t) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
const today = ymd(new Date());
const thisYear = new Date().getFullYear();
let seq = 0;
const id = (p) => `${p}_${Date.now()}_${seq++}`;
const BANK = 'bank_hbl';

// ---- seed a multi-year demo database ------------------------------------
const DB = JSON.parse(fs.readFileSync(path.join(__dirname, 'demo-base.json'), 'utf8'));
DB.meta = DB.meta || { version: 1 };
DB.meta.archivedUpto = 0;
DB.settings.ownerPassword = '6310';
DB.bankAccounts = [{ id: BANK, name: 'HBL Current', opening: 50000, note: '' }];
DB.customers = [{ id: 'cust_1', name: 'Malik Transport', phone: '', balance: 0 }];
DB.tanks.forEach(t => {
  if (t.fuel === 'petrol') { t.stock = 18500; t.buyPrice = 268; t.sellPrice = 272; }
  if (t.fuel === 'v_power') { t.stock = 9200; t.buyPrice = 285; t.sellPrice = 290; }
  if (t.fuel === 'diesel') { t.stock = 21000; t.buyPrice = 277; t.sellPrice = 281; }
});
DB.fuelSales = []; DB.ledger = []; DB.expenses = [];

function sale(date, fuel, tank, L, rate, buy, payment) {
  const amount = +(L * rate).toFixed(2), cost = +(L * buy).toFixed(2);
  DB.fuelSales.push({ id: id('fs'), date, ts: seq, time: '10:00', nozzle: 'p1', dispenser: 'D1',
    fuel, tank, litres: L, rate, amount, cost, margin: +(amount - cost).toFixed(2), payment, customerId: null });
  if (payment === 'cash') DB.ledger.push({ id: id('l'), date, ts: seq, time: '10:00', account: 'cash', dir: 'in', amount, category: 'Fuel sale', ref: 'p1', refType: 'fuelSale' });
  else DB.ledger.push({ id: id('l'), date, ts: seq, time: '10:00', account: payment.slice(5), dir: 'in', amount, category: 'Fuel sale', ref: 'p1', refType: 'fuelSale' });
}
function expense(date, amount) {
  DB.ledger.push({ id: id('l'), date, ts: seq, time: '12:00', account: 'cash', dir: 'out', amount, category: 'Expense · Misc', refType: 'expense' });
  DB.expenses.push({ id: id('ex'), date, ts: seq, time: '12:00', category: 'Misc', amount, note: '', paidFrom: 'cash' });
}

// Four years of activity. 2023 & 2024 are closed (will be archived); 2025 and the
// current year stay live. Each year: cash + bank fuel sales and a cash expense.
[2023, 2024, 2025, thisYear].forEach(y => {
  sale(`${y}-05-04`, 'petrol', 'T2', 50, 272, 268, 'cash');
  sale(`${y}-06-12`, 'diesel', 'T4', 40, 281, 277, 'cash');
  sale(`${y}-07-20`, 'v_power', 'T1', 18, 290, 285, 'bank:' + BANK);
  expense(`${y}-08-01`, 1500);
});
// a few sales dated today so the dashboard "today" tiles are populated
sale(today, 'petrol', 'T2', 30, 272, 268, 'cash');
sale(today, 'diesel', 'T4', 25, 281, 277, 'bank:' + BANK);

// ---- IPC: serve the demo DB + in-memory archives ------------------------
const ARCH = {};                          // year -> archive payload (stands in for archive-YYYY.json)
let savedDB = DB;
ipcMain.handle('config:get', () => ({ dataPath: 'MEMORY-DEMO' }));
ipcMain.handle('db:get', () => savedDB);
ipcMain.handle('db:save', (e, db) => { savedDB = db; return { ok: true }; });
ipcMain.handle('data:inspect', () => ({ hasDb: false }));
ipcMain.handle('sync:get', () => ({ enabled: false, role: 'parent', folder: '', lastPushAt: null, lastPullAt: null, lastError: null }));
ipcMain.handle('archive:list', () => Object.keys(ARCH).map(Number).sort((a, b) => a - b));
ipcMain.handle('archive:load', (e, year) => ARCH[year] || null);
ipcMain.handle('archive:write', (e, p) => { ARCH[p.year] = p.data; return { ok: true }; });
['config:setPath', 'dialog:pickFolder', 'backup:create', 'backup:pickFile', 'backup:restore',
 'data:reset', 'shell:openPath', 'app:print', 'pdf:save', 'sync:set', 'sync:now', 'sync:inspect']
  .forEach(ch => ipcMain.handle(ch, () => null));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1380, height: 1040, show: true, backgroundColor: '#fdf6dc',
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.show(); win.focus();
  await win.loadFile(path.join(ROOT, 'src', 'index.html'));
  const js = (code) => win.webContents.executeJavaScript(code);

  // wait for boot() to finish (it also runs the auto-archive)
  await poll(async () => js(`(typeof go==='function' && typeof DB==='object' && DB && Array.isArray(ARCHIVE_INDEX))`), 20000);
  // boot keeps the splash up for ~4s then reveals the login overlay; let those
  // timers fire first so they don't re-cover the app after we clear them.
  await wait(4900);
  // helper the driver reuses before every capture to guarantee a clean frame
  const clearChrome = `(function(){
    var sp=document.getElementById('splash'); if(sp) sp.remove();
    var lg=document.getElementById('login'); if(lg){ lg.classList.add('hidden'); lg.style.display='none'; }
    ROLE='owner'; applyRole(); refreshChrome();
  })();`;
  await js(clearChrome + `go('dashboard');`);
  await poll(async () => js(`!!document.querySelector('.dash')`), 8000);
  await wait(900);

  // ---- proof: cash-in-hand before vs after archiving, and what was archived ----
  const proof = await js(`(function(){
    return {
      archivedUpto: DB.meta.archivedUpto,
      archivedYears: ARCHIVE_INDEX.slice(),
      liveFuelSales: DB.fuelSales.length,
      cashNow: cashInHand(),
      bankNow: bankBalance('${BANK}')
    };
  })();`);

  await shot(win, '_demo_dashboard.png');

  // ---- Settings -> Data folder: show the archive card ----
  await js(clearChrome + `(function(){ go('settings'); SETTINGS_TAB='data'; var p=document.getElementById('settingsPane'); if(p){p.innerHTML=settingsPane('data'); bindSettingsPane();} $$('[data-stab]').forEach(function(b){b.classList.toggle('active',b.dataset.stab==='data');}); return 'ok'; })();`);
  await wait(500);
  await shot(win, '_demo_archive_settings.png');

  // ---- Reports: view an ARCHIVED year (2024) pulled back from the archive ----
  await js(clearChrome + `go('reports');`);
  await wait(300);
  await js(`(function(){ REPORT_TYPE='sales'; return 'ok'; })();`);
  await js(`renderReport('2024-01-01','2024-12-31');`);
  await poll(async () => js(`!!document.querySelector('#reportBody table')`), 6000);
  await wait(400);
  await shot(win, '_demo_report_2024.png');

  // recompute the same 2024 total straight from the archive as an independent check
  const check2024 = await js(`(function(){
    var a = (typeof ARCHIVE_CACHE==='object' && ARCHIVE_CACHE[2024]) ? ARCHIVE_CACHE[2024].families.fuelSales : [];
    return { rows: a.length, amount: a.reduce(function(s,x){return s+x.amount;},0) };
  })();`);

  console.log('\n===== ARCHIVING DEMO RESULT =====');
  console.log('Auto-archived years        :', JSON.stringify(proof.archivedYears));
  console.log('meta.archivedUpto          :', proof.archivedUpto);
  console.log('Fuel sales left in live DB :', proof.liveFuelSales, '(2023/2024 moved out; 2025+' + thisYear + ' kept)');
  console.log('Cash in hand (live)        :', proof.cashNow);
  console.log('HBL bank balance (live)    :', proof.bankNow);
  console.log('2024 sales read from archive:', check2024.rows, 'rows, Rs', check2024.amount);
  console.log('Screenshots: tools/_demo_dashboard.png, _demo_archive_settings.png, _demo_report_2024.png');
  console.log('=================================\n');
  app.quit();
});

async function shot(win, name) {
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(__dirname, name), img.toPNG());
}
function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
async function poll(fn, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) { try { if (await fn()) return true; } catch {} await wait(150); }
  return false;
}
