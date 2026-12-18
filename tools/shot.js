// Standalone screenshot harness — boots the real renderer (index.html + app.js
// + preload.js) but serves a DEMO database from memory via the IPC channels the
// app uses. It never reads or writes the real db.json, so the owner's data is
// untouched. Run with:  npx electron tools/shot.js
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, '_dashboard.png');

// ---- build a demo DB (today's date so the dashboard "today" tiles fill) ----
const ymd = (t) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
const today = ymd(new Date());
const now = Date.now();
let seq = 0;
const id = (p) => `${p}_${now}_${seq++}`;
const BANK = 'bank_hbl';

// fuel sale + its matching money movement (ledger row or customer credit)
const sales = [];
const ledger = [];
let custBal = 0;
function sale(fuel, tank, L, rate, buy, payment) {
  const amount = +(L * rate).toFixed(2), cost = +(L * buy).toFixed(2);
  const rec = { id: id('fs'), date: today, ts: now + seq, time: '10:00', nozzle: 'n', dispenser: 'D1',
    fuel, tank, litres: L, rate, amount, cost, margin: +(amount - cost).toFixed(2), payment, customerId: payment === 'credit' ? 'cust_1' : null };
  sales.push(rec);
  if (payment === 'cash') ledger.push({ id: id('l'), date: today, ts: rec.ts, time: '10:00', account: 'cash', dir: 'in', amount, category: 'Fuel sale', ref: 'n', refType: 'fuelSale' });
  else if (payment.startsWith('bank:')) ledger.push({ id: id('l'), date: today, ts: rec.ts, time: '10:00', account: payment.slice(5), dir: 'in', amount, category: 'Fuel sale', ref: 'n', refType: 'fuelSale' });
  else if (payment === 'credit') custBal += amount;
}
// petrol (sell 272 / buy 268), v-power (290 / 285), diesel (281 / 277)
sale('petrol', 'T2', 50, 272, 268, 'cash');
sale('petrol', 'T2', 30, 272, 268, 'bank:' + BANK);
sale('petrol', 'T2', 20, 272, 268, 'credit');
sale('v_power', 'T1', 18, 290, 285, 'cash');
sale('v_power', 'T1', 12, 290, 285, 'bank:' + BANK);
sale('diesel', 'T4', 40, 281, 277, 'cash');
sale('diesel', 'T4', 25, 281, 277, 'bank:' + BANK);
// a TEST sale — must NOT appear in any sold/amount figure (only meter moved)
sales.push({ id: id('fs'), date: today, ts: now + seq++, time: '10:05', nozzle: 'n', dispenser: 'D1',
  fuel: 'petrol', tank: 'T2', litres: 10, rate: 272, buy: 268, amount: 2720, cost: 2680, margin: 40, payment: 'cash', customerId: null, test: true });

const DB = JSON.parse(fs.readFileSync(path.join(__dirname, 'demo-base.json'), 'utf8'));
DB.settings.ownerPassword = '6310';
DB.bankAccounts = [{ id: BANK, name: 'HBL Current', opening: 0, note: '' }];
DB.customers = [{ id: 'cust_1', name: 'Malik Transport', phone: '', balance: +custBal.toFixed(2) }];
DB.tanks.forEach(t => {
  if (t.fuel === 'petrol') { t.stock = 18500; t.buyPrice = 268; t.sellPrice = 272; }
  if (t.fuel === 'v_power') { t.stock = 9200; t.buyPrice = 285; t.sellPrice = 290; }
  if (t.fuel === 'diesel') { t.stock = 21000; t.buyPrice = 277; t.sellPrice = 281; }
});
DB.fuelSales = sales;
DB.ledger = ledger;

// ---- IPC: serve the demo DB; swallow everything else harmlessly ----
ipcMain.handle('config:get', () => ({ dataPath: 'MEMORY-DEMO' }));
ipcMain.handle('db:get', () => DB);
ipcMain.handle('db:save', () => true);
ipcMain.handle('data:inspect', () => ({ hasDb: false }));
['config:setPath', 'dialog:pickFolder', 'backup:create', 'backup:pickFile',
 'backup:restore', 'data:reset', 'shell:openPath', 'app:print', 'pdf:save']
  .forEach(ch => ipcMain.handle(ch, () => null));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1380, height: 1500, show: false,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  await win.loadFile(path.join(ROOT, 'src', 'index.html'));

  // Wait until boot() has finished wiring the app (DB loaded + go() available),
  // then dismiss the splash/login chrome and force the dashboard in Owner mode.
  const js = (code) => win.webContents.executeJavaScript(code);
  await poll(async () => js(`(typeof go==='function' && typeof DB==='object' && DB && Array.isArray(DB.fuelSales))`), 20000);
  await js(`(function(){
    try {
      var sp=document.getElementById('splash'); if(sp) sp.remove();
      var lg=document.getElementById('login'); if(lg){ lg.classList.add('hidden'); }
      ROLE='owner'; applyRole(); refreshChrome();
      go('dashboard');
      return 'ok';
    } catch(e){ return String(e && e.stack || e); }
  })();`);
  await poll(async () => js(`!!document.querySelector('.dash')`), 8000);
  await wait(500);

  const img = await win.webContents.capturePage();
  fs.writeFileSync(OUT, img.toPNG());
  // Also a readable crop of just the top summary strips (the new breakdown row).
  const top = await win.webContents.capturePage({ x: 250, y: 95, width: 1130, height: 250 });
  fs.writeFileSync(path.join(__dirname, '_dashboard_top.png'), top.toPNG());
  console.log('SAVED ' + OUT);
  app.quit();
});

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
async function poll(fn, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) { try { if (await fn()) return true; } catch {} await wait(150); }
  return false;
}
