/* =========================================================================
   Kamar Mashani F/S — renderer application
   ========================================================================= */
'use strict';

let DB = null;
let CFG = null;
let SYNC = null;            // Database Sync settings (role, folder, last times)
let CURRENT = 'dashboard';
/* When the owner uses the dashboard calendar to "go back" to a previous day to
   enter forgotten records, this holds that day's business date (yyyy-mm-dd).
   While set, every new entry is stamped with this date and the dashboard's
   "today" figures show that day instead of the live one. null = live / today. */
let ACTIVE_DATE = null;
let ACTIVE_TIME = null; // optional business clock time while entering a past day
/* Test mode: a dispenser-test switch. While ON, recording a sale advances that
   nozzle's meter and saves a sale record (so the meter movement is accounted
   for), but the fuel is treated as poured back into the tank and no money is
   collected — tank stock and cash in hand / the banks are NOT changed. The
   advanced meter is real, so it is persisted and never restored. Session-only
   flag, so the next launch starts back in live mode. */
let TEST_MODE = false;

/* Dashboard privacy: when ON, every figure on the dashboard (tile values, stock,
   sales and the dispenser meters) is blurred so the screen can be shown to
   someone without revealing the numbers. Toggled by the eye button next to the
   Dashboard title. Session-only — each launch starts with figures visible. */
let DASH_PRIVATE = false;

/* Role / access mode (session-only — every launch starts as employee).
   'owner'    — full access, including profit figures and the Reports tab.
   'employee' — runs day-to-day work but cannot see profit or Reports.
   Switching employee → owner needs the owner password; owner → employee is a
   one-click downgrade with no password. */
let ROLE = 'employee';
const isOwner = () => ROLE === 'owner';
/* The owner password lives in the data file so it survives restarts and can be
   changed in Settings. Falls back to the built-in security key if never set. */
const ownerPassword = () => (DB && DB.settings && DB.settings.ownerPassword) || SECURITY_KEY;

/* ---------- tiny helpers ---------- */
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = (p = 'id') => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const nf = (n, d = 2) => Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (n) => 'Rs ' + nf(n, 2);
const litres = (n) => nf(n, 2) + ' L';
const ymd = (t) => `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`;
const hm  = (t) => `${String(t.getHours()).padStart(2,'0')}:${String(t.getMinutes()).padStart(2,'0')}`;

/* The business day for a given moment. A shift is treated as a calendar day:
   it rolls over to the next day at midnight, so the business day always equals
   the local calendar date (no shift-start cutoff). */
function liveBusinessDate(d = new Date()) {
  return ymd(new Date(d));
}
/* The business day the app is currently working on. With no argument it returns
   the back-dated day chosen on the dashboard calendar (ACTIVE_DATE) when one is
   set, so every "today" view and report default follows it. Pass an explicit
   timestamp to always get the real day for that moment. */
function businessDate(d) {
  if (d === undefined && ACTIVE_DATE) return ACTIVE_DATE;
  return liveBusinessDate(d);
}
function stamp(date = businessDate()) {
  const now = new Date();
  // Keep ts as the actual entry timestamp: undo must reverse the last operation
  // performed, even when its business date/time is earlier than another sale.
  const time = ACTIVE_DATE && date === ACTIVE_DATE && ACTIVE_TIME ? ACTIVE_TIME : hm(now);
  return { date, ts: now.getTime(), time };
}

/* Switch the whole app onto a previous day so forgotten records land there, or
   back onto the live day. Rejects blanks and any future date. */
function setActiveDate(dateStr) {
  const live = liveBusinessDate();
  if (!dateStr || dateStr === live) { ACTIVE_DATE = null; ACTIVE_TIME = null; }
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || Number.isNaN(new Date(dateStr + 'T12:00:00').getTime()) || ymd(new Date(dateStr + 'T12:00:00')) !== dateStr) {
    toast('Select a valid date', 'bad'); return;
  }
  else if (dateStr > live) { toast('You cannot pick a future date', 'bad'); return; }
  else { ACTIVE_DATE = dateStr; }
  updateBackdateBanner();
  render();
}

function setActiveTime(time) {
  if (!ACTIVE_DATE) return;
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    toast('Select a valid time', 'bad'); return;
  }
  ACTIVE_TIME = time || null;
  updateBackdateBanner();
  render();
}

const tank = (id) => DB.tanks.find(t => t.id === id);
const customer = (id) => DB.customers.find(c => c.id === id);
const supplier = (id) => DB.suppliers.find(s => s.id === id);
function findNozzle(nid) {
  for (const d of DB.dispensers) {
    const n = d.nozzles.find(x => x.id === nid);
    if (n) return { nozzle: n, dispenser: d };
  }
  return null;
}
const fuelLabel = (f) => ({ petrol:'Petrol', diesel:'Diesel', v_power:'V-Power' }[f] || f);
const bank = (id) => DB.bankAccounts.find(b => b.id === id);

/* =========================================================================
   MONEY ENGINE — single cashbook (DB.ledger) is the source of truth.
   Cash-in-hand and every bank balance are DERIVED, never stored, so they
   can never drift. Daily carry-over is automatic: yesterday's closing cash
   is simply the running total up to (but not including) today.
   ========================================================================= */
function postLedger({ account, dir, amount, category, note = '', ref = '', refType = '', counter = '', grp = '' }) {
  amount = +Number(amount || 0).toFixed(2);
  if (!amount) return null;
  const entry = { id: uid('lg'), ...stamp(), account, dir, amount, category, note, ref, refType };
  if (counter) entry.counter = counter;   // tags a workshop-counter cash settlement
  if (grp) entry.grp = grp;               // links a transfer's two legs so they delete together
  DB.ledger.push(entry);
  return entry.id;            // return the id so callers can undo this exact movement
}
function ledgerSum(filterFn) {
  return DB.ledger.filter(filterFn).reduce((a, l) => a + (l.dir === 'in' ? l.amount : -l.amount), 0);
}
/* Cash in hand = sales (received as cash) − expenses, the figure the owner
   counts in the drawer. Only money ACTUALLY received as cash adds to it: a cash
   sale adds, a credit (udhaar) sale does NOT (nothing was received), and a sale
   paid into a bank does not either (it sits in that bank). When a customer later
   pays their credit in cash, that receipt lands here. Cash spent on EXPENSES,
   drawings, or transfers to a bank lowers it. Buying fuel/stock (a purchase) is
   NOT an expense — it is inventory bought from the franchise — so it does not
   lower cash in hand; that is why purchase rows are excluded below. Because
   every counted movement is a ledger row, this figure can never drift. */
const isCashDrawer = (l) => l.account === 'cash' && l.refType !== 'purchase';
const cashInHand   = () => +ledgerSum(isCashDrawer).toFixed(2);
/* Ledger-based opening figure for the Daily cash book report (kept on the ledger
   basis so that report's opening + ins − outs still reconciles to its closing). */
const cashAsOf     = (d) => +ledgerSum(l => isCashDrawer(l) && l.date < d).toFixed(2);
const bankBalance  = (id) => +(((bank(id)?.opening) || 0) + ledgerSum(l => l.account === id)).toFixed(2);
const banksTotal   = () => DB.bankAccounts.reduce((a, b) => a + bankBalance(b.id), 0);
/* The bank pinned as the "franchise account" — the one fuel is normally bought
   from, used as the default "Paid from" on the Buy fuel modal. Falls back to the
   first bank if the pinned one is unset or was deleted. */
const franchiseBankId = () => {
  const pinned = DB.settings.franchiseBank;
  return (pinned && bank(pinned)) ? pinned : (DB.bankAccounts[0]?.id || null);
};

/* Dashboard cash figure is the same as the Banks & Cash page, so the two can
   never disagree — both read the cash drawer straight from the cashbook. */
const dashCashInHand      = () => +cashInHand().toFixed(2);

/* Payment method helpers ------------------------------------------------- */
/* A method is 'cash' | 'bank:<id>' | 'credit' | 'other'. */
function payInOptions(includeCredit) {
  const o = [{ value: 'cash', label: 'Cash (in hand)' }];
  DB.bankAccounts.forEach(b => o.push({ value: 'bank:' + b.id, label: 'Bank · ' + b.name }));
  if (includeCredit) o.push({ value: 'credit', label: 'Credit (customer udhaar)' });
  return o;
}
function customerReceiveOptions() {
  const o = [{ value: 'cash', label: 'Cash (in hand)' }];
  DB.bankAccounts.forEach(b => o.push({ value: 'bank:' + b.id, label: 'Bank account · ' + b.name }));
  return o;
}
function paySpendOptions() {
  const o = [{ value: 'cash', label: 'Cash (in hand)' }];
  DB.bankAccounts.forEach(b => o.push({ value: 'bank:' + b.id, label: 'Bank · ' + b.name }));
  o.push({ value: 'other', label: 'Other / not tracked' });
  return o;
}
function purchasePayOptions() {
  return [...paySpendOptions(), { value:'credit', label:'Credit purchase (supplier)' }];
}
const methodLabel = (m) => m === 'cash' ? 'Cash' : m === 'credit' ? 'Credit'
  : m === 'other' ? 'Other' : (m && m.startsWith('bank:')) ? ('Bank · ' + (bank(m.slice(5))?.name || '?')) : (m || '—');

/* Post incoming money (sale / income / receipt). Credit is handled by caller. */
function applyIncome(method, amount, category, ref = '', refType = '') {
  if (method === 'cash') return postLedger({ account: 'cash', dir: 'in', amount, category, ref, refType });
  if (method && method.startsWith('bank:')) return postLedger({ account: method.slice(5), dir: 'in', amount, category, ref, refType });
  return null;
}
/* Post outgoing money (purchase / expense / transfer). 'other' is not tracked.
   Returns the ledger id so callers can later remove that exact movement. */
function applySpend(method, amount, category, ref = '', refType = '') {
  if (method === 'cash') return postLedger({ account: 'cash', dir: 'out', amount, category, ref, refType });
  if (method && method.startsWith('bank:')) return postLedger({ account: method.slice(5), dir: 'out', amount, category, ref, refType });
  return null;
}

/* ---------- persistence ---------- */
let PERSIST_BUSY = false;
// Prevent a second UI action from mutating the book while a save is awaiting IPC.
for (const event of ['click', 'keydown', 'submit']) {
  document.addEventListener(event, e => {
    if (PERSIST_BUSY) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
}
async function save() {
  if (PERSIST_BUSY) return false;
  PERSIST_BUSY = true;
  let reloadFailed = false;
  try {
    const res = await window.api.saveDB(DB);
    if (!res || res.ok !== true) {
      throw new Error(res && res.blocked
        ? 'This is a Child (view-only) PC � make changes on the Parent PC.'
        : 'Could not save.' + (res && res.error ? ' ' + res.error : ' No confirmation received.'));
    }
    flashSaved();
    return true;
  } catch (err) {
    try {
      DB = await window.api.getDB();
      closeModal(); // discard form callbacks holding references to the unsaved book
      render();
    } catch {
      reloadFailed = true;
      // Keep editing locked when the last committed book cannot be recovered.
      toast('Could not reload saved data. Restart the app before entering more records. ' + err.message, 'bad');
      return false;
    }
    toast(err.message + ' The unsaved change was discarded; please try again.', 'bad');
    return false;
  } finally {
    // DB is valid after a successful save or reload. A failed reload stays locked.
    if (!reloadFailed) PERSIST_BUSY = false;
  }
}
let savedTimer;
function flashSaved() {
  const b = $('#saveBtn'); if (!b) return;
  b.textContent = 'Saving…';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { b.textContent = 'Saved'; }, 350);
}

/* ---------- toast ---------- */
let toastTimer;
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast ' + kind; }, 2600);
}

/* ---------- modal + generic form ---------- */
function closeModal() { $('#modalWrap').classList.add('hidden'); $('#modal').innerHTML = ''; }
$('#modalWrap')?.addEventListener('click', e => { if (e.target.id === 'modalWrap') closeModal(); });

/**
 * fields: [{name,label,type:'text|number|date|select|textarea',options,required,step,value,placeholder,col}]
 * onSubmit(values) — numbers auto-parsed. Return false to keep modal open.
 */
function formModal(title, sub, fields, onSubmit, submitLabel = 'Save') {
  const body = fields.map(f => {
    const v = f.value ?? '';
    let ctrl;
    if (f.type === 'select') {
      ctrl = `<select data-f="${f.name}">${f.options.map(o => {
        const val = typeof o === 'object' ? o.value : o;
        const lab = typeof o === 'object' ? o.label : o;
        return `<option value="${esc(val)}" ${String(val)===String(v)?'selected':''}>${esc(lab)}</option>`;
      }).join('')}</select>`;
    } else if (f.type === 'textarea') {
      ctrl = `<textarea data-f="${f.name}" rows="2" placeholder="${esc(f.placeholder||'')}">${esc(v)}</textarea>`;
    } else {
      ctrl = `<input data-f="${f.name}" type="${f.type||'text'}" ${f.step?`step="${f.step}"`:''} value="${esc(v)}" placeholder="${esc(f.placeholder||'')}">`;
    }
    return `<div class="field" style="${f.col?`grid-column:${f.col}`:''}">
              <label>${esc(f.label)}${f.required?' *':''}</label>${ctrl}</div>`;
  }).join('');

  $('#modal').innerHTML = `
    <h2>${esc(title)}</h2>
    ${sub?`<div class="modal-sub">${esc(sub)}</div>`:''}
    <div class="grid" style="grid-template-columns:1fr 1fr">${body}</div>
    <div class="modal-actions">
      <button class="btn ghost" id="mCancel">Cancel</button>
      <button class="btn" id="mOk">${esc(submitLabel)}</button>
    </div>`;
  $('#modalWrap').classList.remove('hidden');
  $('#mCancel').onclick = closeModal;
  const submit = async () => {
    const vals = {};
    let ok = true;
    fields.forEach(f => {
      const node = $(`[data-f="${f.name}"]`, $('#modal'));
      let val = node.value.trim();
      if (f.required && val === '') { node.style.borderColor = 'var(--bad)'; ok = false; }
      if (f.type === 'number') val = val === '' ? 0 : Number(val);
      vals[f.name] = val;
    });
    if (!ok) { toast('Fill the required fields', 'bad'); return; }
    if (await onSubmit(vals) !== false) closeModal();
  };
  $('#mOk').onclick = submit;
  setTimeout(() => $('input,select,textarea', $('#modal'))?.focus(), 30);
}

function confirmModal(title, sub, onYes, yesLabel = 'Confirm', danger = true) {
  $('#modal').innerHTML = `
    <h2>${esc(title)}</h2>
    <div class="modal-sub">${esc(sub)}</div>
    <div class="modal-actions">
      <button class="btn ghost" id="cNo">Cancel</button>
      <button class="btn ${danger?'danger':''}" id="cYes">${esc(yesLabel)}</button>
    </div>`;
  $('#modalWrap').classList.remove('hidden');
  $('#cNo').onclick = closeModal;
  $('#cYes').onclick = async () => { if (await onYes() !== false) closeModal(); };
}

/* ---------- table builder ---------- */
/* Render a gridded table. Pass opts.limit to cap how many rows hit the DOM
   (keeps the UI fast with thousands of records); a note shows the cap. */
function table(cols, rows, emptyMsg = 'No records yet.', opts = {}) {
  if (!rows.length) return `<div class="empty"><b>Nothing here yet</b>${esc(emptyMsg)}</div>`;
  const total = rows.length;
  const limit = opts.limit || 0;
  const shown = limit && total > limit ? rows.slice(0, limit) : rows;
  const note = limit && total > limit
    ? `<div class="table-note">Showing the latest ${nf(limit,0)} of ${nf(total,0)} entries. Use <b>Reports</b> for full totals over any date range.</div>` : '';
  return `<div class="table-wrap"><table>
    <thead><tr>${cols.map(c => `<th class="${c.num?'num':''}">${esc(c.h)}</th>`).join('')}</tr></thead>
    <tbody>${shown.map(r => `<tr>${cols.map(c => `<td class="${c.num?'num':''}">${c.render ? c.render(r) : esc(r[c.k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>${note}`;
}
const LOG_LIMIT = 300; // max rows rendered for any running log view

/* date filter helper for reports */
const inRange = (d, from, to) => (!from || d >= from) && (!to || d <= to);

/* =========================================================================
   PDF EXPORT — build a clean, standalone, well-structured PDF document and
   hand the HTML to the main process (Electron printToPDF). Every downloadable
   report in the app funnels through here so the layout is always consistent.

   A "section" is: { heading, headers:[...], rows:[[cell,...],...], align:[...],
   foot:[cell,...]|null, note }. A cell is either a plain string/number (already
   formatted with money()/nf()), or { t, cls } for coloured text (pos/neg).
   ========================================================================= */
const PDF_CSS = `
  *{box-sizing:border-box}
  html,body{margin:0;padding:0}
  body{font-family:'Segoe UI',Arial,sans-serif;color:#1f2733;font-size:12px;line-height:1.45}
  .head{display:flex;justify-content:space-between;align-items:flex-start;
    border-bottom:3px solid #FBCE07;padding-bottom:12px;margin-bottom:18px}
  .head .station{font-size:21px;font-weight:800;letter-spacing:.2px}
  .head .brand{color:#8a93a6;font-size:11.5px;margin-top:2px}
  .head .right{text-align:right}
  .head .title{font-size:16px;font-weight:700}
  .head .meta{color:#55617a;font-size:11px;margin-top:3px}
  h2.section{font-size:13px;font-weight:700;margin:20px 0 8px;
    border-left:4px solid #FBCE07;padding-left:9px}
  .section-note{font-size:10.5px;color:#8a93a6;margin:-4px 0 8px}
  table{width:100%;border-collapse:collapse;margin-bottom:6px}
  th,td{border:1px solid #c9d0da;padding:6px 9px;text-align:left;font-size:11px;vertical-align:top}
  th{background:#eef1f5;text-transform:uppercase;font-size:9.5px;letter-spacing:.4px;color:#55617a}
  td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;
    font-family:'Consolas',monospace}
  tbody tr:nth-child(even){background:#f7f8fa}
  tfoot td{font-weight:800;background:#fbf7df;border-top:2px solid #c9d0da}
  .neg{color:#c8312f}.pos{color:#15935b}
  .empty-row td{text-align:center;color:#8a93a6;font-style:italic}
  .foot-note{margin-top:26px;color:#8a93a6;font-size:10px;
    border-top:1px solid #e7ebf0;padding-top:8px}
  thead{display:table-header-group}        /* repeat header on each page */
  tr{break-inside:avoid;page-break-inside:avoid}
`;
function pdfCell(c) {
  if (c && typeof c === 'object') return `<span class="${esc(c.cls || '')}">${esc(c.t)}</span>`;
  return esc(c == null ? '' : c);
}
function buildPdfHTML({ title, period, sections }) {
  const station = esc(DB.settings.stationName || 'Kamar Mashani F/S');
  const brand   = esc(DB.settings.brand || '');
  const gen = `${ymd(new Date())} ${hm(new Date())}`;
  const secHtml = sections.map(s => {
    const align = s.align || [];
    const head = `<tr>${s.headers.map((h, i) => `<th class="${align[i] === 'num' ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr>`;
    const body = (s.rows && s.rows.length)
      ? s.rows.map(row => `<tr>${row.map((c, i) => `<td class="${align[i] === 'num' ? 'num' : ''}">${pdfCell(c)}</td>`).join('')}</tr>`).join('')
      : `<tr class="empty-row"><td colspan="${s.headers.length}">No records in this period.</td></tr>`;
    const foot = s.foot
      ? `<tfoot><tr>${s.foot.map((c, i) => `<td class="${align[i] === 'num' ? 'num' : ''}">${pdfCell(c)}</td>`).join('')}</tr></tfoot>`
      : '';
    return `<h2 class="section">${esc(s.heading)}</h2>${s.note ? `<div class="section-note">${esc(s.note)}</div>` : ''}<table><thead>${head}</thead><tbody>${body}</tbody>${foot}</table>`;
  }).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><style>${PDF_CSS}</style></head>
  <body><div>
    <div class="head">
      <div><div class="station">${station}</div><div class="brand">${brand ? brand + ' · ' : ''}Fuel Station</div></div>
      <div class="right">
        <div class="title">${esc(title)}</div>
        ${period ? `<div class="meta">Period: ${esc(period)}</div>` : ''}
        <div class="meta">Generated: ${esc(gen)}</div>
      </div>
    </div>
    ${secHtml}
    <div class="foot-note">Kamar Mashani F/S management software · all amounts in PKR (Rs).</div>
  </div></body></html>`;
}
async function savePdf(filename, title, period, sections) {
  if (!window.api.savePDF) { toast('PDF export not available', 'bad'); return; }
  const html = buildPdfHTML({ title, period, sections });
  try {
    const saved = await window.api.savePDF({ html, suggestedName: filename });
    if (saved) toast('PDF saved', 'ok'); else toast('PDF export cancelled');
  } catch (err) {
    toast('Could not create PDF', 'bad');
  }
}
const periodLabel = (from, to) => `${from || 'start'} to ${to || 'today'}`;

/* =========================================================================
   VIEWS
   ========================================================================= */
const VIEWS = {};
const SUB = {};

/* ---------------- DASHBOARD ---------------- */
SUB.dashboard = () => ACTIVE_DATE
  ? `Viewing a past day · ${prettyDay(ACTIVE_DATE)}`
  : `Shift day ${ymd(new Date())} · everything on one screen`;
VIEWS.dashboard = () => {
  const today = businessDate();
  // Test-mode sales only advance the nozzle meter — they are never real sales,
  // so they are excluded from every "sold" figure (litres & amount) below.
  const todaySales = DB.fuelSales.filter(s => s.date === today && !s.test);
  const litreSum = todaySales.reduce((a, s) => a + s.litres, 0);
  const amtSum   = todaySales.reduce((a, s) => a + s.amount, 0);
  const recv = DB.customers.reduce((a, c) => a + (c.balance || 0), 0);

  // That day's expenses (used both on its own tile and inside the profit total).
  const dayExp = DB.expenses.filter(s => s.date === today).reduce((a, s) => a + s.amount, 0);

  // Net profit for the selected day — FUEL STATION ONLY. The workshop counters
  // (Service Station, Oil Change, Tyre Shop) keep their own separate profit/loss
  // books and are deliberately NOT mixed into this figure, nor are their expenses
  // (those live in the counters' own ledgers, not DB.expenses used by dayExp).
  // Profit is sensitive, so the tile is owner-only (like the bank balances).
  const dayProfit =
      todaySales.reduce((a, s) => a + s.margin, 0)
    + DB.otherIncome.filter(s => s.date === today).reduce((a, s) => a + s.amount, 0)
    - dayExp;

  // Today's fuel sales split by how they were paid — all valued at sale price.
  // Payment is 'cash', 'bank:<acctId>' or 'credit' (see applyIncome / recordFuelSale).
  const payCash   = todaySales.filter(s => s.payment === 'cash').reduce((a, s) => a + s.amount, 0);
  const payBank   = todaySales.filter(s => typeof s.payment === 'string' && s.payment.startsWith('bank:')).reduce((a, s) => a + s.amount, 0);
  const payCredit = todaySales.filter(s => s.payment === 'credit').reduce((a, s) => a + s.amount, 0);

  // per-fuel stock (litres + rupee value at BOTH cost and sale price)
  const fuelAgg = ['petrol', 'v_power', 'diesel'].map(f => {
    const ts = DB.tanks.filter(t => t.fuel === f);
    return {
      f,
      L: ts.reduce((a, t) => a + t.stock, 0),
      cost: ts.reduce((a, t) => a + t.stock * t.buyPrice, 0),
      retail: ts.reduce((a, t) => a + t.stock * t.sellPrice, 0)
    };
  });

  // per-fuel SALES today (litres sold + amount at sale price)
  const fuelSold = ['petrol', 'v_power', 'diesel'].map(f => {
    const ss = todaySales.filter(s => s.fuel === f);
    return { f, L: ss.reduce((a, s) => a + s.litres, 0), amt: ss.reduce((a, s) => a + s.amount, 0) };
  });

  // Bank balances are owner-only — employees never see how much is in the banks.
  const bankTiles = DB.bankAccounts.length
    ? DB.bankAccounts.map(b => `<div class="mini owner-only"><div class="k">🏦 ${esc(b.name)}</div><div class="v sm">${money(bankBalance(b.id))}</div></div>`).join('')
    : `<div class="mini owner-only"><div class="k">🏦 Banks</div><div class="v sm">—</div><div class="sub">Add one in Banks &amp; Cash</div></div>`;

  const strip1 = `
    <div class="dash-strip" style="grid-template-columns:repeat(auto-fill,minmax(155px,1fr))">
      <div class="mini cash${dashCashInHand() < 0 ? ' neg' : ''}"><div class="k">💵 Cash in hand</div><div class="v">${money(dashCashInHand())}</div></div>
      ${bankTiles}
      <div class="mini accent"><div class="k">⛽ Total fuel sold ${ACTIVE_DATE ? 'on selected day' : 'today'}</div><div class="v sm">${nf(litreSum)} L</div></div>
      <div class="mini"><div class="k">🧾 Receivables</div><div class="v sm">${money(recv)}</div></div>
      <div class="mini owner-only${dayProfit < 0 ? ' neg' : ''}"><div class="k">📈 Profit ${ACTIVE_DATE ? 'on selected day' : 'today'}</div><div class="v sm">${money(dayProfit)}</div></div>
      <div class="mini"><div class="k">💸 Expenses ${ACTIVE_DATE ? 'on selected day' : 'today'}</div><div class="v sm">${money(dayExp)}</div></div>
    </div>`;

  // Today's fuel sale amount broken down by payment type — all at sale price.
  const stripPay = `
    <div class="dash-strip" style="grid-template-columns:repeat(4,minmax(0,1fr))">
      <div class="mini"><div class="k">💵 Cash fuel sales ${ACTIVE_DATE ? '(selected day)' : 'today'}</div><div class="v sm">${money(payCash)}</div><div class="sub">paid in cash · at sale price</div></div>
      <div class="mini"><div class="k">🏦 Bank fuel sales ${ACTIVE_DATE ? '(selected day)' : 'today'}</div><div class="v sm">${money(payBank)}</div><div class="sub">paid to bank · at sale price</div></div>
      <div class="mini"><div class="k">🧾 Credit fuel sales ${ACTIVE_DATE ? '(selected day)' : 'today'}</div><div class="v sm">${money(payCredit)}</div><div class="sub">on udhaar · at sale price</div></div>
      <div class="mini accent"><div class="k">⛽ Total fuel sales</div><div class="v sm">${money(amtSum)}</div><div class="sub">cash + bank + credit · at sale price</div></div>
    </div>`;

  // Fuel sale today, BROKEN DOWN by category (Petrol / V-Power / Diesel)
  const stripSold = `
    <div class="dash-strip" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      ${fuelSold.map(a => `
        <div class="mini sold-tile">
          <div class="ft-name"><span class="tag ${a.f}">${fuelLabel(a.f)}</span> sold today</div>
          <div class="ft-l">${nf(a.L)} L</div>
          <div class="ft-v"><b>${money(a.amt)}</b> <span class="muted">at sale price</span></div>
        </div>`).join('')}
    </div>`;

  // Stock in tanks valued at BOTH cost price and sale (retail) price
  const strip2 = `
    <div class="dash-strip" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      ${fuelAgg.map(a => `
        <div class="mini fuel-tile">
          <div class="ft-name"><span class="tag ${a.f}">${fuelLabel(a.f)}</span> in tanks</div>
          <div class="ft-l">${nf(a.L)} L</div>
          <div class="ft-v owner-only">${money(a.cost)} <span class="muted">cost</span></div>
          <div class="ft-v">${money(a.retail)} <span class="muted">sale price</span></div>
        </div>`).join('')}
    </div>`;

  const dispensers = DB.dispensers.map(d => {
    const noz = d.nozzles.map(n => {
      const t = tank(n.tank);
      const nToday = todaySales.filter(s => s.nozzle === n.id);
      const nL = nToday.reduce((a, s) => a + s.litres, 0);
      const nA = nToday.reduce((a, s) => a + s.amount, 0);
      return `
        <div class="nrow">
          <div class="nrow-top">
            <span class="nrow-id">${esc(n.id.toUpperCase())}</span>
            <span class="tag ${n.fuel}">${fuelLabel(n.fuel)}</span>
          </div>
          <div class="nrow-meta">
            <span>Meter <b>${nf(n.reading)}</b></span>
            <span>Rate <b>${nf(t.sellPrice)}</b></span>
            <span>Sold <b>${nf(nL)} L</b></span>
            <span>Amt <b>${nf(nA)}</b></span>
          </div>
          <button class="btn sm" data-noz="${n.id}">Record sale</button>
        </div>`;
    }).join('');
    return `
      <div class="ddisp">
        <div class="ddisp-head">
          <div class="dno">${d.id.replace('D','')}</div>
          <div class="ddisp-title"><div class="t">Dispenser ${esc(d.id)}</div><div class="s">${esc(d.model)} · ${d.nozzles.length} nozzles</div></div>
          <button class="btn ghost sm undo-disp" data-undo-disp="${esc(d.id)}" title="Undo the last sale recorded on this dispenser">↶ Undo last sale</button>
        </div>
        <div class="ddisp-body">${noz}</div>
      </div>`;
  }).join('');

  const testBar = TEST_MODE ? `
    <div class="testmode-bar">
      <span class="tm-dot"></span>
      <span><b>Test mode is ON.</b> A sale advances and saves the nozzle meter, but tank stock and cash in hand are not changed. Press <b>Test</b> again to exit.</span>
    </div>` : '';

  return `<div class="dash">
    ${testBar}
    ${strip1}
    ${stripPay}
    ${stripSold}
    ${strip2}
    <div class="dash-dispensers">${dispensers}</div>
  </div>`;
};

function bindDashboard() {
  $$('[data-noz]').forEach(b => b.onclick = () => openNozzleModal(b.dataset.noz));
  $$('[data-undo-disp]').forEach(b => b.onclick = () => openUndoSaleModal(b.dataset.undoDisp));
  const dd = $('#dashDate');
  if (dd) dd.onchange = () => setActiveDate(dd.value);
  const clock = $('#dashTime');
  if (clock) clock.onchange = () => setActiveTime(clock.value);
  const dt = $('#dashToday');
  if (dt) dt.onclick = () => setActiveDate(null);
  const eb = $('#dashEyeBtn');
  if (eb) eb.onclick = () => { DASH_PRIVATE = !DASH_PRIVATE; applyDashPrivacy(); };
}

/* Blur (or reveal) every figure on the dashboard and keep the eye button's
   label/state in step. The blur is purely visual — the numbers are untouched. */
function applyDashPrivacy() {
  const dash = $('.dash');
  if (dash) dash.classList.toggle('is-private', DASH_PRIVATE);
  const eb = $('#dashEyeBtn');
  if (eb) {
    eb.classList.toggle('on', DASH_PRIVATE);
    eb.textContent = DASH_PRIVATE ? '🙈 Show figures' : '👁 Hide figures';
  }
}

/* Ask which nozzle on this dispenser to undo, then confirm with the security key.
   Undo always works on the most recent sale of the chosen nozzle. */
function openUndoSaleModal(dispId) {
  const d = DB.dispensers.find(x => x.id === dispId);
  if (!d) return;
  const choices = d.nozzles.map(n => {
    const sales = DB.fuelSales.filter(s => s.nozzle === n.id);
    const last = sales.length ? sales.reduce((a, b) => (b.ts > a.ts ? b : a)) : null;
    return { n, last };
  }).filter(o => o.last);
  if (!choices.length) { toast('No sales to undo on this dispenser', 'bad'); return; }
  formModal(
    `Undo last sale · Dispenser ${dispId}`,
    'Choose which nozzle to undo. The most recent sale on that nozzle is reversed — restoring tank stock and the pump meter, and pulling back the cash, bank money or credit it added.',
    [{ name:'nozzle', label:'Nozzle to undo from', type:'select',
       options: choices.map(o => ({ value:o.n.id,
         label:`${o.n.id.toUpperCase()} · last sale ${nf(o.last.litres)} L · ${money(o.last.amount)} · ${methodLabel(o.last.payment)}` })) }],
    v => {
      requirePassword(
        () => undoLastNozzleSale(v.nozzle),
        `Undo last sale · ${v.nozzle.toUpperCase()}`,
        'Enter the security key to reverse this sale. Stock, the pump meter, and cash in hand (or the bank / customer credit) will all be adjusted back.'
      );
      return false; // keep flow open; requirePassword has taken over the modal
    },
    'Continue'
  );
}

/* nozzle sale entry */
function openNozzleModal(nid) {
  const { nozzle: n, dispenser: d } = findNozzle(nid);
  const t = tank(n.tank);
  if (!t.sellPrice) { toast('Set a selling price for ' + fuelLabel(t.fuel) + ' in Prices first', 'bad'); return; }

  $('#modal').innerHTML = `
    <h2>Record sale · ${esc(n.id.toUpperCase())}</h2>
    <div class="modal-sub">Dispenser ${esc(d.id)} · ${fuelLabel(n.fuel)} from ${esc(t.id)} · Rate ${money(t.sellPrice)}/L</div>
    <div class="hint">📟 <b>Read the big number now showing on the pump's meter</b> and type it below.
      The meter only ever counts up, so we work out the litres sold for you (new meter − previous meter).</div>
    <div class="grid" style="grid-template-columns:1fr 1fr">
      <div class="field"><label>Previous meter (last reading)</label><input value="${nf(n.reading)}" readonly></div>
      <div class="field" id="wrapReading"><label>New meter on pump now *</label><input id="fReading" type="number" step="0.01" placeholder="e.g. ${nf(n.reading)}"></div>
      <div class="field hidden" id="wrapLitres" style="grid-column:1/3"><label>Litres sold *</label><input id="fLitres" type="number" step="0.01" placeholder="litres"></div>
      <div class="field"><label>→ Litres sold</label><input id="oLitres" readonly value="0.00"></div>
      <div class="field"><label>→ Amount</label><input id="oAmount" readonly value="Rs 0.00"></div>
      <div class="field"><label>Payment received as</label>
        <select id="fPay">${payInOptions(true).map(o=>`<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select></div>
      <div class="field hidden" id="wrapCust"><label>Customer *</label>
        <select id="fCust"><option value="">— select —</option>${DB.customers.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
    </div>
    <div style="margin-top:6px"><a href="#" id="advToggle" style="font-size:12px;color:var(--ink-3)">Advanced: I only know the litres, not the meter →</a></div>
    <div class="modal-actions">
      <button class="btn ghost" id="mCancel">Cancel</button>
      <button class="btn" id="mOk">Record sale</button>
    </div>`;
  $('#modalWrap').classList.remove('hidden');
  let mode = 'reading';
  const recompute = () => {
    let L = mode === 'reading' ? (Number($('#fReading').value || 0) - n.reading) : Number($('#fLitres').value || 0);
    $('#oLitres').value = nf(L);
    $('#oAmount').value = money(L * t.sellPrice);
  };
  $('#advToggle').onclick = (e) => {
    e.preventDefault();
    if (mode === 'reading') {
      mode = 'litres';
      $('#wrapLitres').classList.remove('hidden'); $('#wrapReading').classList.add('hidden');
      $('#advToggle').textContent = '← Back to entering the pump meter reading';
    } else {
      mode = 'reading';
      $('#wrapReading').classList.remove('hidden'); $('#wrapLitres').classList.add('hidden');
      $('#advToggle').textContent = 'Advanced: I only know the litres, not the meter →';
    }
    recompute();
  };
  $('#fReading').oninput = recompute;
  $('#fLitres').oninput = recompute;
  $('#fPay').onchange = (e) => $('#wrapCust').classList.toggle('hidden', e.target.value !== 'credit');
  $('#mCancel').onclick = closeModal;
  $('#mOk').onclick = async () => {
    let L;
    if (mode === 'reading') {
      const nr = Number($('#fReading').value || 0);
      if (nr <= n.reading) { toast('New meter must be greater than the previous meter', 'bad'); return; }
      L = nr - n.reading;
    } else {
      L = Number($('#fLitres').value || 0);
      if (L <= 0) { toast('Enter litres sold', 'bad'); return; }
    }
    const method = $('#fPay').value;
    let custId = '';
    if (method === 'credit') {
      custId = $('#fCust').value;
      if (!custId) { toast('Select a customer for credit', 'bad'); return; }
    }
    if (await recordFuelSale(n, d, t, L, method, custId) === false) return;
    closeModal();
  };
  recompute();
}

async function recordFuelSale(n, d, t, L, method, custId) {
  // Test mode: a dispenser test. Advance the nozzle meter and save the sale so
  // the meter movement is on record, but the fuel is poured back into the tank
  // and no money changes hands — so tank stock and cash in hand stay exactly the
  // same. The record is flagged `test` so undo / reports can tell it apart.
  if (TEST_MODE) {
    const rate = t.sellPrice, cost = L * t.buyPrice, amount = L * rate;
    n.reading = +(n.reading + L).toFixed(2);
    const rec = { id: uid('fs'), ...stamp(), dispenser: d.id, nozzle: n.id, fuel: n.fuel, tank: t.id,
      litres: +L.toFixed(2), rate, amount: +amount.toFixed(2), cost: +cost.toFixed(2),
      margin: +(amount - cost).toFixed(2), payment: method, customerId: custId || null, test: true };
    DB.fuelSales.push(rec);
    if (!(await save())) return false;
    toast(`Test sale · ${nf(L)} L · meter advanced (stock & cash unchanged)`, 'ok');
    render();
    return;
  }
  const rate = t.sellPrice, amount = L * rate;
  // Draw the litres from the tank's cost layers, oldest first (FIFO). The cost of
  // goods sold is the exact cost of those litres; `consumed` lets an undo put them
  // back at their original costs. This also updates t.stock via syncTankFromLots.
  const { cost, consumed } = consumeLots(t, L);
  n.reading = +(n.reading + L).toFixed(2);
  const rec = { id: uid('fs'), ...stamp(), dispenser: d.id, nozzle: n.id, fuel: n.fuel, tank: t.id,
    litres: +L.toFixed(2), rate, amount: +amount.toFixed(2), cost: +cost.toFixed(2),
    margin: +(amount - cost).toFixed(2), payment: method, customerId: custId || null, consumed };
  DB.fuelSales.push(rec);
  if (method === 'credit' && custId) {
    const c = customer(custId);
    c.balance = +((c.balance || 0) + amount).toFixed(2);
    const cr = { id: uid('cr'), ...stamp(), customerId: custId, source: 'Fuel', ref: n.id, amount: +amount.toFixed(2) };
    DB.creditSales.push(cr);
    rec.creditId = cr.id;                 // link so an undo can remove this credit
  } else {
    rec.ledgerId = applyIncome(method, amount, 'Fuel sale', n.id, 'fuelSale'); // link cash/bank movement for undo
  }
  if (!(await save())) return false;
  toast(`Recorded ${nf(L)} L · ${money(amount)} · ${methodLabel(method)}`, 'ok');
  render();
}

/* Security key prompt — reused for undo (and other protected actions). Calls
   onOk() only when the correct key is entered. */
const SECURITY_KEY = '6310';
function requirePassword(onOk, title = 'Confirm with security key', sub = 'Enter the security key to continue.') {
  $('#modal').innerHTML = `
    <h2>${esc(title)}</h2>
    <div class="modal-sub">${esc(sub)}</div>
    <div class="field"><label>Security key *</label>
      <input id="pwKey" type="password" inputmode="numeric" autocomplete="off" placeholder="Security key"></div>
    <div class="modal-actions">
      <button class="btn ghost" id="pwNo">Cancel</button>
      <button class="btn danger" id="pwYes">Confirm</button>
    </div>`;
  $('#modalWrap').classList.remove('hidden');
  const key = $('#pwKey');
  $('#pwNo').onclick = closeModal;
  const go = async () => {
    if (key.value.trim() !== SECURITY_KEY) { key.style.borderColor = 'var(--bad)'; toast('Incorrect security key', 'bad'); return; }
    closeModal();
    try { await onOk(); }
    catch (err) { toast('Action did not complete. ' + err.message, 'bad'); }
  };
  $('#pwYes').onclick = go;
  key.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  setTimeout(() => key.focus(), 30);
}

/* ---------- ROLE / ACCESS MODE ----------
   Reflect the current role onto the page (a body class drives all CSS hiding of
   profit figures and the Reports tab) and refresh the sidebar switch label. */
function applyRole() {
  document.body.classList.toggle('role-employee', !isOwner());
  const lbl = $('#roleLabel'), act = $('#roleAction'), sw = $('#roleSwitch');
  if (lbl) lbl.textContent = isOwner() ? 'Owner mode' : 'Employee mode';
  if (act) act.textContent = isOwner() ? 'go employee ▸' : 'unlock owner ▸';
  if (sw) {
    sw.classList.toggle('owner', isOwner());
    sw.title = isOwner()
      ? 'You are the Owner. Click to switch back to Employee mode.'
      : 'You are an Employee. Click to unlock Owner mode with the password.';
  }
}
/* Owner → Employee is an instant, password-free downgrade. */
function switchToEmployee() {
  ROLE = 'employee';
  // An employee must never be left looking at a profit/Reports screen.
  if (CURRENT === 'reports') CURRENT = 'dashboard';
  applyRole();
  go(CURRENT);
  toast('Switched to Employee mode', 'ok');
}
/* Employee → Owner needs the owner password. */
function requestOwner() {
  $('#modal').innerHTML = `
    <h2>Unlock Owner mode</h2>
    <div class="modal-sub">Enter the owner password to view profit and the Reports tab.</div>
    <div class="field"><label>Owner password *</label>
      <input id="ownPw" type="password" autocomplete="off" placeholder="Owner password"></div>
    <div class="modal-actions">
      <button class="btn ghost" id="ownNo">Cancel</button>
      <button class="btn" id="ownYes">Unlock</button>
    </div>`;
  $('#modalWrap').classList.remove('hidden');
  const key = $('#ownPw');
  $('#ownNo').onclick = closeModal;
  const unlock = () => {
    if (key.value !== ownerPassword()) {
      key.style.borderColor = 'var(--bad)';
      toast('Incorrect owner password', 'bad');
      return;
    }
    ROLE = 'owner';
    closeModal();
    applyRole();
    render();
    toast('Owner mode unlocked', 'ok');
  };
  $('#ownYes').onclick = unlock;
  key.onkeydown = (e) => { if (e.key === 'Enter') unlock(); };
  setTimeout(() => key.focus(), 30);
}
/* Sidebar switch handler: downgrade instantly, or ask for the password. */
function toggleRole() {
  if (isOwner()) switchToEmployee();
  else requestOwner();
}

/* ---------- TEST MODE ----------
   Toggle the dispenser-test switch. Turning it ON is protected by the security
   key. A test sale advances and saves the nozzle meter (a real change that is
   kept) but leaves tank stock and cash in hand untouched — so there is nothing
   to restore on exit. */
function toggleTestMode() {
  if (TEST_MODE) { exitTestMode(); return; }
  requirePassword(() => {
    TEST_MODE = true;
    toast('Test mode ON — sales only advance the meter; stock & cash stay the same', 'ok');
    render();
  }, 'Turn on Test mode', 'Enter the security key. In Test mode a dispenser sale advances and saves the nozzle meter, but tank stock and cash in hand are never changed.');
}
function exitTestMode() {
  TEST_MODE = false;
  toast('Test mode OFF', 'ok');
  render();
}

/* Undo the most recent fuel sale recorded on a specific nozzle. Reverses
   everything the sale changed: the tank stock and nozzle meter are restored, and
   the money is pulled back — a cash/bank sale removes its ledger row (so cash in
   hand / the bank drops), a credit sale removes the udhaar (so the customer
   balance drops). */
async function undoLastNozzleSale(nozzleId) {
  const sales = DB.fuelSales.filter(s => s.nozzle === nozzleId);
  if (!sales.length) { toast('No sales to undo on this nozzle', 'bad'); return; }
  const last = sales.reduce((a, b) => (b.ts > a.ts ? b : a));

  // Restore the meter (always). A test sale only ever moved the meter, so for
  // those we stop here — stock was never reduced and no money was collected.
  const info = findNozzle(last.nozzle);
  if (info) info.nozzle.reading = +(info.nozzle.reading - last.litres).toFixed(2);
  if (last.test) {
    DB.fuelSales = DB.fuelSales.filter(s => s.id !== last.id);
    if (!(await save())) return false;
    toast(`Undid test sale on ${nozzleId.toUpperCase()} · ${nf(last.litres)} L`, 'ok');
    render();
    return;
  }

  // Restore stock for a real sale by putting the exact litres it drew back into
  // the tank's cost layers, at the costs they were sold from (FIFO reversal).
  // Legacy sales (recorded before FIFO) have no `consumed` detail — fall back to a
  // single layer at the sale's recorded unit cost.
  const t = tank(last.tank);
  if (t) {
    const consumed = (Array.isArray(last.consumed) && last.consumed.length)
      ? last.consumed
      : [{ qty: +last.litres.toFixed(4), cost: last.litres > 0 ? +(((last.cost || 0) / last.litres)).toFixed(4) : (t.buyPrice || 0) }];
    restoreLots(t, consumed);
  }

  // Reverse the money.
  if (last.payment === 'credit' && last.customerId) {
    const c = customer(last.customerId);
    if (c) c.balance = +((c.balance || 0) - last.amount).toFixed(2);
    if (last.creditId) DB.creditSales = DB.creditSales.filter(x => x.id !== last.creditId);
    else {
      // Legacy sale (no linked id): drop the matching Fuel credit row.
      const idx = DB.creditSales.map((x, i) => ({ x, i }))
        .filter(o => o.x.customerId === last.customerId && o.x.source === 'Fuel'
                  && o.x.ref === last.nozzle && +o.x.amount.toFixed(2) === +last.amount.toFixed(2))
        .map(o => o.i).pop();
      if (idx != null) DB.creditSales.splice(idx, 1);
    }
  } else if (last.ledgerId) {
    DB.ledger = DB.ledger.filter(l => l.id !== last.ledgerId);
  } else if (last.payment && last.payment !== 'credit') {
    // Legacy cash/bank sale: drop the matching fuelSale ledger row.
    const acct = last.payment === 'cash' ? 'cash' : last.payment.slice(5);
    const idx = DB.ledger.map((l, i) => ({ l, i }))
      .filter(o => o.l.account === acct && o.l.dir === 'in' && o.l.refType === 'fuelSale'
                && o.l.ref === last.nozzle && +o.l.amount.toFixed(2) === +last.amount.toFixed(2))
      .map(o => o.i).pop();
    if (idx != null) DB.ledger.splice(idx, 1);
  }

  // Remove the sale itself.
  DB.fuelSales = DB.fuelSales.filter(s => s.id !== last.id);
  if (!(await save())) return false;
  toast(`Undid last sale on ${nozzleId.toUpperCase()} · ${nf(last.litres)} L · ${money(last.amount)}`, 'ok');
  render();
}

/* ---------------- RECORD SALE (fast grid) ---------------- */
SUB.sale = () => 'Quickly record meter readings for every nozzle';
VIEWS.sale = () => {
  const rows = DB.dispensers.flatMap(d => d.nozzles.map(n => {
    const t = tank(n.tank);
    return { d, n, t };
  }));
  return `<div class="card">
    <h3>All nozzles</h3>
    ${table(
      [
        { h:'Disp', render:r=>r.d.id },
        { h:'Nozzle', render:r=>`<b>${esc(r.n.id.toUpperCase())}</b>` },
        { h:'Fuel', render:r=>`<span class="tag ${r.n.fuel}">${fuelLabel(r.n.fuel)}</span>` },
        { h:'Tank', render:r=>r.n.tank },
        { h:'Rate/L', num:true, render:r=>nf(r.t.sellPrice) },
        { h:'Current meter', num:true, render:r=>nf(r.n.reading) },
        { h:'', render:r=>`<button class="btn sm" data-noz="${r.n.id}">Record</button>` }
      ], rows)}
  </div>`;
};
const bindSale = bindDashboard;

/* ---------------- SHIFT CLOSE ---------------- */
/* Records the employee, the day, and the variance (book vs physical stock) for
   each fuel. The variance is stored and reported ONLY — it does not touch the
   stock or the profit. Petrol / V-Power / Diesel are shown on separate rows;
   the totals are summed and shown in rupees. */
SUB.shift = () => 'Record employee, book vs physical stock and variance';
let SHIFT_HIST_FROM = '', SHIFT_HIST_TO = '';

/* Per-fuel buying price (set-once price, falling back to a tank of that fuel). */
function fuelBuyPrice(f) {
  const fp = DB.settings.fuelPrices && DB.settings.fuelPrices[f];
  if (fp && fp.buy) return fp.buy;
  const t = DB.tanks.find(x => x.fuel === f);
  return t ? t.buyPrice : 0;
}
/* Per-fuel selling price (the live pump rate), same set-once / fallback logic. */
function fuelSellPrice(f) {
  const fp = DB.settings.fuelPrices && DB.settings.fuelPrices[f];
  if (fp && fp.sell) return fp.sell;
  const t = DB.tanks.find(x => x.fuel === f);
  return t ? t.sellPrice : 0;
}
/* Book stock now = sum of the live stock of every tank holding that fuel. */
function fuelBookStock(f) {
  return +DB.tanks.filter(t => t.fuel === f).reduce((a, t) => a + t.stock, 0).toFixed(2);
}

/* =========================================================================
   FIFO COST LAYERS — each tank keeps an ordered list of cost "lots" (batches),
   oldest first: { id, qty, cost, ts, date }. Fuel is sold oldest-first, so every
   sale's cost of goods is the exact cost of the litres it drew from. A price
   change only affects the litres you buy afterwards (a new lot) — the stock
   already in the tank keeps the cost it was bought at, and fuel already sold
   keeps the cost it sold at. `t.stock` and `t.buyPrice` are kept in sync as
   derived caches (t.stock = total litres in the lots; t.buyPrice = weighted
   average cost of what's left) so every existing valuation keeps working.
   ========================================================================= */
/* Ensure a tank has a lots array, seeding one lot from its current stock/cost for
   tanks created before FIFO existed. */
function ensureLots(t) {
  if (!Array.isArray(t.lots)) {
    t.lots = (t.stock > 0)
      ? [{ id: uid('lot'), qty: +t.stock.toFixed(2), cost: t.buyPrice || 0, ts: Date.now(), date: ymd(new Date()) }]
      : [];
  }
  return t.lots;
}
/* Recompute the cached stock & average cost from the lots. */
function syncTankFromLots(t) {
  ensureLots(t);
  const qty = t.lots.reduce((a, l) => a + l.qty, 0);
  const val = t.lots.reduce((a, l) => a + l.qty * l.cost, 0);
  t.stock = +qty.toFixed(2);
  t.buyPrice = qty > 0 ? +(val / qty).toFixed(4) : (t.buyPrice || 0);
}
/* Add a purchased batch to the END of the queue (newest last). */
function addLot(t, qty, cost) {
  ensureLots(t);
  t.lots.push({ id: uid('lot'), qty: +(+qty).toFixed(2), cost: +cost, ts: Date.now(), date: ymd(new Date()) });
  syncTankFromLots(t);
}
/* Consume `qty` litres oldest-first. Returns { cost, consumed } — cost is the
   total cost of goods sold, consumed is the per-lot detail so an undo can put the
   exact litres (at their exact costs) back. If the lots somehow can't cover the
   quantity (legacy or hand-edited stock), the shortfall is costed at the tank's
   last known average cost so money never silently vanishes. */
function consumeLots(t, qty) {
  ensureLots(t);
  let need = +(+qty).toFixed(2), cost = 0; const consumed = [];
  while (need > 0.0001 && t.lots.length) {
    const lot = t.lots[0];
    const take = Math.min(lot.qty, need);
    cost += take * lot.cost;
    consumed.push({ cost: lot.cost, qty: +take.toFixed(4) });
    lot.qty = +(lot.qty - take).toFixed(4);
    need = +(need - take).toFixed(4);
    if (lot.qty <= 0.0001) t.lots.shift();
  }
  if (need > 0.0001) {                       // no lots left to cover the rest
    const c = t.buyPrice || 0;
    cost += need * c;
    consumed.push({ cost: c, qty: +need.toFixed(4) });
  }
  syncTankFromLots(t);
  return { cost: +cost.toFixed(2), consumed };
}
/* Undo: put previously-consumed litres back at the FRONT of the queue (they were
   the oldest), keeping their original costs, so FIFO order and cost basis are
   restored. Accepts the `consumed` detail stored on the sale. */
function restoreLots(t, consumed) {
  ensureLots(t);
  if (Array.isArray(consumed) && consumed.length) {
    for (let i = consumed.length - 1; i >= 0; i--) {   // reverse so oldest ends up first
      const c = consumed[i];
      t.lots.unshift({ id: uid('lot'), qty: +(+c.qty).toFixed(4), cost: +c.cost, ts: Date.now(), date: ymd(new Date()) });
    }
  }
  syncTankFromLots(t);
}
/* Roll a list of per-tank reconciliation rows up into per-fuel totals, so the
   existing fuel-level variance report/columns keep working unchanged. */
function aggregateFuels(tanksOut) {
  return ['petrol', 'v_power', 'diesel'].map(f => {
    const rows = tanksOut.filter(t => t.fuel === f);
    if (!rows.length) return null;
    return {
      fuel: f,
      bookStock:     +rows.reduce((a, t) => a + (t.bookStock || 0), 0).toFixed(2),
      physicalStock: +rows.reduce((a, t) => a + (t.physicalStock || 0), 0).toFixed(2),
      buyPrice:      fuelBuyPrice(f),
      varianceL:     +rows.reduce((a, t) => a + (t.varianceL || 0), 0).toFixed(2),
      varianceValue: +rows.reduce((a, t) => a + (t.varianceValue || 0), 0).toFixed(2)
    };
  }).filter(Boolean);
}

VIEWS.shift = () => {
  const day = businessDate(); // follows the back-dated day chosen on the dashboard (else today)
  return `
    <div class="shift-screen">
      <div class="card shift-top">
        <div class="row" style="align-items:flex-end">
          <div class="field" style="max-width:190px;margin-bottom:0">
            <label>Shift day</label>
            <input type="date" id="shiftDay" value="${day}">
          </div>
          <div class="field" style="max-width:360px;margin-bottom:0">
            <label>Employees (tick everyone on this shift)</label>
            <div id="sEmployee" class="emp-picker">${DB.employees.length
              ? DB.employees.map(e => `<label class="emp-chk"><input type="checkbox" class="emp-check" value="${esc(e.name)}"> ${esc(e.name)}</label>`).join('')
              : '<span class="muted" style="font-size:12px">— no employees added —</span>'}</div>
          </div>
          <div style="flex:0"><button class="btn ghost" id="addEmp">+ Add employee</button></div>
          <div style="flex:0"><button class="btn ghost" id="manageEmp">Manage employees</button></div>
          <div style="flex:0"><button class="btn ghost" id="loadShift">Load</button></div>
        </div>
      </div>
      <div id="shiftBody"></div>
      <div class="card shift-variance" style="margin-top:18px">
        <h3>Variance history</h3>
        <div class="row no-print" style="align-items:flex-end;margin-bottom:6px">
          <div class="field" style="margin-bottom:0"><label>📅 From</label><input type="date" id="varFrom" value="${esc(SHIFT_HIST_FROM)}"></div>
          <div class="field" style="margin-bottom:0"><label>📅 To</label><input type="date" id="varTo" value="${esc(SHIFT_HIST_TO)}"></div>
          <div style="flex:0"><button class="btn" id="varGen">Generate</button></div>
          <div style="flex:0"><button class="btn ghost" id="varAll">All time</button></div>
        </div>
        <div id="varHistList"></div>
      </div>
    </div>`;
};
function bindShift() {
  $('#loadShift').onclick = renderShiftBody;
  $('#addEmp').onclick = openAddEmployee;
  $('#manageEmp').onclick = openManageEmployees;
  $('#varFrom').onchange = (e) => { SHIFT_HIST_FROM = e.target.value; };
  $('#varTo').onchange   = (e) => { SHIFT_HIST_TO   = e.target.value; };
  $('#varGen').onclick   = renderVarianceHistory;
  $('#varAll').onclick    = () => { SHIFT_HIST_FROM=''; SHIFT_HIST_TO=''; $('#varFrom').value=''; $('#varTo').value=''; renderVarianceHistory(); };
  renderShiftBody();
  renderVarianceHistory();
}
/* Per-fuel variance in LITRES for a closed shift (from its per-fuel rollup). */
function shiftFuelVarL(s, f) {
  return s.fuels ? ((s.fuels.find(x => x.fuel === f) || {}).varianceL || 0) : 0;
}
/* The employees who were present for a closed shift (newer records keep an array;
   older ones a single name string). */
function shiftEmployees(s) {
  if (Array.isArray(s.employees) && s.employees.length) return s.employees.join(', ');
  return s.employee || s.operator || '—';
}
/* Variance history table — every closed shift in the chosen date range, with the
   per-fuel variance (litres), total variance, the value at SELLING price, and who
   was on shift. A grand-total row closes it off. */
function renderVarianceHistory() {
  const shifts = DB.shifts
    .filter(s => inRange(s.day, SHIFT_HIST_FROM, SHIFT_HIST_TO))
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : b.ts - a.ts));   // newest day first
  const totL  = shifts.reduce((a, s) => a + ((s.totals && s.totals.varL) || 0), 0);
  const totVal = shifts.reduce((a, s) => a + ((s.totals && s.totals.varVal) || 0), 0);
  const period = (SHIFT_HIST_FROM || SHIFT_HIST_TO) ? `${SHIFT_HIST_FROM || 'start'} → ${SHIFT_HIST_TO || 'today'}` : 'all time';
  const vL = (n) => `<span class="${n<0?'neg':n>0?'pos':''}">${nf(n)}</span>`;
  const html = table([
    { h:'Date', render:s=>`<b>${esc(s.day)}</b>` },
    { h:'Employees', render:s=>esc(shiftEmployees(s)) },
    { h:'Petrol (L)', num:true, render:s=>vL(shiftFuelVarL(s,'petrol')) },
    { h:'V-Power (L)', num:true, render:s=>vL(shiftFuelVarL(s,'v_power')) },
    { h:'Diesel (L)', num:true, render:s=>vL(shiftFuelVarL(s,'diesel')) },
    { h:'Total (L)', num:true, render:s=>`<b>${vL((s.totals&&s.totals.varL)||0)}</b>` },
    { h:'Amount (sale price)', num:true, render:s=>{ const v=(s.totals&&s.totals.varVal)||0; return `<b class="${v<0?'neg':'pos'}">${money(v)}</b>`; } },
    { h:'', render:s=>`<button class="btn ghost sm danger no-print" data-del-shift="${esc(s.id)}">Delete</button>` }
  ], shifts, 'No shift closings in this date range.', {limit:LOG_LIMIT})
    + `<div class="flex between" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
         <b>${esc(period)} · ${shifts.length} shift${shifts.length===1?'':'s'}</b>
         <b>Total variance <span class="${totL<0?'neg':'pos'}">${nf(totL)} L</span> · <span class="${totVal<0?'neg':'pos'}">${money(totVal)}</span></b></div>`;
  const box = $('#varHistList'); if (!box) return;
  box.innerHTML = html;
  // Delete a variance entry. It's a report-only record (it never touched stock or
  // profit), so removing it just drops the row from the history.
  $$('[data-del-shift]', box).forEach(b => b.onclick = () => {
    const sh = DB.shifts.find(s => s.id === b.dataset.delShift);
    if (!sh) return;
    const emps = shiftEmployees(sh);
    const vLtot = (sh.totals && sh.totals.varL) || 0;
    confirmModal('Delete variance entry?',
      `Remove the shift closing for ${esc(sh.day)}${emps && emps !== '—' ? ` (${esc(emps)})` : ''} — variance ${nf(vLtot)} L? This only removes the record from the variance history; your stock, cash and profit are not affected.`,
      async () => { DB.shifts = DB.shifts.filter(s => s.id !== sh.id); if (!(await save())) return false; toast('Variance entry deleted','ok'); render(); },
      'Delete');
  });
}
function openAddEmployee() {
  formModal('Add employee', 'Employees appear in the Shift Close list', [
    { name:'name', label:'Employee name', type:'text', required:true },
    { name:'phone', label:'Phone', type:'text' },
    { name:'note', label:'Note', type:'text' }
  ], async v => {
    if (DB.employees.some(e => e.name.toLowerCase() === v.name.toLowerCase())) { toast('That employee already exists', 'bad'); return false; }
    DB.employees.push({ id:uid('emp'), name:v.name, phone:v.phone||'', note:v.note||'' });
    if (!(await save())) return false; toast('Employee added', 'ok'); render();
  });
}
/* List every employee with a Remove button. Deleting only drops them from the
   picker for future shifts — past closed shifts keep the names they recorded, so
   variance history is untouched. */
function openManageEmployees() {
  if (!DB.employees.length) { toast('No employees to manage — add one first', 'bad'); return; }
  const rows = DB.employees.map(e => `
    <div class="flex between" style="padding:8px 0;border-bottom:1px solid var(--line)">
      <div><b>${esc(e.name)}</b>${e.phone ? ` <span class="muted">· ${esc(e.phone)}</span>` : ''}${e.note ? ` <span class="muted">· ${esc(e.note)}</span>` : ''}</div>
      <button class="btn ghost sm danger" data-del-emp="${esc(e.id)}">Remove</button>
    </div>`).join('');
  $('#modal').innerHTML = `
    <h2>Manage employees</h2>
    <div class="modal-sub">Remove an employee from the shift list. Past shift records are not affected.</div>
    <div>${rows}</div>
    <div class="modal-actions"><button class="btn" id="mClose">Done</button></div>`;
  $('#modalWrap').classList.remove('hidden');
  $('#mClose').onclick = closeModal;
  $$('[data-del-emp]', $('#modal')).forEach(b => b.onclick = () => {
    const emp = DB.employees.find(e => e.id === b.dataset.delEmp);
    if (!emp) return;
    confirmModal('Remove employee', `Remove ${emp.name} from the employee list? This will not change any past shift records.`, async () => {
      DB.employees = DB.employees.filter(e => e.id !== emp.id);
      if (!(await save())) return false; toast('Employee removed', 'ok'); render();
      if (DB.employees.length) openManageEmployees(); // reopen to manage the rest
    }, 'Remove');
  });
}
function renderShiftBody() {
  const day = $('#shiftDay').value;
  // Reconcile per TANK so the variance report can show which tank ran short/over.
  // Variance is valued at the SALE price (the rate the missing/extra litres would
  // have sold for), so `rate` below is the selling price for each tank's fuel.
  const tanks = DB.tanks.map(t => ({ id: t.id, fuel: t.fuel, book: +t.stock.toFixed(2),
    rate: t.sellPrice || fuelSellPrice(t.fuel), buy: t.buyPrice || fuelBuyPrice(t.fuel) }));

  $('#shiftBody').innerHTML = `
    <div class="card shift-recon">
      <h3>Reconciliation · ${esc(day)}</h3>
      <div class="table-wrap" style="max-height:none">
        <table>
          <thead><tr>
            <th>Tank</th>
            <th>Fuel</th>
            <th class="num">Book stock (L)</th>
            <th class="num">Physical stock (L)</th>
            <th class="num">Variance (L)</th>
            <th class="num">Variance (Rs)</th>
          </tr></thead>
          <tbody>
            ${tanks.map(p => `
              <tr data-tank="${p.id}" data-fuel="${p.fuel}" data-book="${p.book}" data-rate="${p.rate}" data-buy="${p.buy}">
                <td><b>${esc(p.id)}</b></td>
                <td><span class="tag ${p.fuel}">${fuelLabel(p.fuel)}</span></td>
                <td class="num book">${nf(p.book)}</td>
                <td class="num"><input class="phys" type="number" step="0.01" value="${p.book.toFixed(2)}" style="text-align:right;max-width:150px"></td>
                <td class="num var">0.00</td>
                <td class="num varv">Rs 0.00</td>
              </tr>`).join('')}
          </tbody>
          <tfoot><tr>
            <td colspan="2"><b>Total</b></td>
            <td class="num"></td>
            <td class="num"></td>
            <td class="num"><b id="totVarL">0.00</b></td>
            <td class="num"><b id="totVarV">Rs 0.00</b></td>
          </tr></tfoot>
        </table>
      </div>
      <div class="flex" style="margin-top:16px">
        <button class="btn" id="closeShift">Close shift</button>
        <span class="muted">Variance is recorded for the report only — it does not change your stock or profit.</span>
      </div>
    </div>`;

  const recalc = () => {
    let vL = 0, vV = 0;
    $$('#shiftBody tbody tr').forEach(tr => {
      const book = Number(tr.dataset.book || 0);
      const rate = Number(tr.dataset.rate || 0);
      const phys = Number($('.phys', tr).value || 0);
      const v  = +(phys - book).toFixed(2);
      const vv = +(v * rate).toFixed(2);
      $('.var', tr).innerHTML  = `<span class="${v<0?'neg':v>0?'pos':''}">${nf(v)}</span>`;
      $('.varv', tr).innerHTML = `<span class="${vv<0?'neg':vv>0?'pos':''}">${money(vv)}</span>`;
      vL += v; vV += vv;
    });
    $('#totVarL').textContent = nf(vL);
    $('#totVarV').textContent = money(vV);
  };
  $$('#shiftBody .phys').forEach(i => i.oninput = recalc);
  recalc();

  $('#closeShift').onclick = async () => {
    const names = $$('.emp-check').filter(c => c.checked).map(c => c.value.trim()).filter(Boolean);
    if (!names.length) { toast('Tick at least one employee first', 'bad'); return; }
    const employee = names.join(', ');
    const tanksOut = [];
    let varL = 0, varVal = 0;
    $$('#shiftBody tbody tr').forEach(tr => {
      const tankId = tr.dataset.tank;
      const f    = tr.dataset.fuel;
      const book = +Number(tr.dataset.book || 0).toFixed(2);
      const rate = Number(tr.dataset.rate || 0);
      const buy  = Number(tr.dataset.buy || 0);
      const phys = +Number($('.phys', tr).value || 0).toFixed(2);
      const variance = +(phys - book).toFixed(2);
      const vval = +(variance * rate).toFixed(2);   // variance valued at sale price
      varL += variance; varVal += vval;
      tanksOut.push({ tank:tankId, fuel:f, bookStock:book, sellPrice:rate, buyPrice:buy, varianceL:variance, varianceValue:vval, physicalStock:phys });
    });
    DB.shifts.push({
      id: uid('sh'), day, employee, employees: names, ...stamp(),
      tanks: tanksOut,
      fuels: aggregateFuels(tanksOut),
      totals: { varL: +varL.toFixed(2), varVal: +varVal.toFixed(2) }
    });
    if (!(await save())) return false;
    toast(`Shift ${day} closed for ${employee}`, 'ok');
    render();
  };
}

/* ---------------- TANKS ---------------- */
SUB.tanks = () => 'Stock, capacity & fuel value of every tank';
VIEWS.tanks = () => {
  const totalBuy  = DB.tanks.reduce((a,t)=>a+t.stock*t.buyPrice,0);
  const totalSell = DB.tanks.reduce((a,t)=>a+t.stock*t.sellPrice,0);
  const totalL    = DB.tanks.reduce((a,t)=>a+t.stock,0);
  const gauges = DB.tanks.map(t => {
    const pct = t.capacity ? Math.min(100, (t.stock/t.capacity)*100) : 0;
    const cls = pct < 12 ? 'low' : pct < 30 ? 'warn' : 'ok';
    return `<div class="tank">
      <div class="tank-ic" title="${pct.toFixed(0)}% full">
        <div class="tank-ic-fill ${cls}" style="height:${pct}%"></div>
        <span class="tank-ic-id">${esc(t.id)}</span>
      </div>
      <div style="width:74px"><b>${t.id}</b><div class="muted" style="font-size:11px">${fuelLabel(t.fuel)}</div></div>
      <div class="gauge">
        <div class="gauge-bar"><div class="gauge-fill ${cls}" style="width:${pct}%"></div></div>
        <div class="gauge-meta"><span class="gauge-litres">${nf(t.stock)} L</span><span>${pct.toFixed(0)}% of ${nf(t.capacity,0)} L</span></div>
      </div>
      <button class="btn ghost sm" data-edit-tank="${t.id}">Edit</button>
    </div>`;
  }).join('');

  return `
   <div class="tanks-screen">
    <div class="stat-grid">
      <div class="stat accent"><div class="k">Total fuel in tanks</div><div class="v small">${nf(totalL)} L</div></div>
      <div class="stat"><div class="k">Stock value (cost)</div><div class="v small">${money(totalBuy)}</div></div>
      <div class="stat"><div class="k">Stock value (retail)</div><div class="v small">${money(totalSell)}</div></div>
      <div class="stat good"><div class="k">Unrealised margin</div><div class="v small">${money(totalSell-totalBuy)}</div></div>
    </div>
    <div class="two-col tanks-main">
      <div class="card tank-levels"><h3>Tank levels</h3><div class="tank-levels-body">${gauges}</div></div>
      <div class="card"><h3>Stock valuation</h3>
        <div class="muted" style="margin-bottom:12px;font-size:12.5px">Buying &amp; selling prices are set in <b>Prices</b>. Use <b>Edit</b> to adjust a tank's stock or capacity.</div>
        ${table([
          { h:'Tank', render:t=>`<b>${t.id}</b>` },
          { h:'Fuel', render:t=>`<span class="tag ${t.fuel}">${fuelLabel(t.fuel)}</span>` },
          { h:'Stock L', num:true, render:t=>nf(t.stock) },
          { h:'Capacity L', num:true, render:t=>nf(t.capacity,0) },
          { h:'Value (cost)', num:true, render:t=>nf(t.stock*t.buyPrice) }
        ], DB.tanks)}
      </div>
    </div>
   </div>`;
};
function bindTanks() {
  $$('[data-edit-tank]').forEach(b => b.onclick = () => {
    const t = tank(b.dataset.editTank);
    formModal(`Edit tank ${t.id}`, `${fuelLabel(t.fuel)} · prices are set in Prices`, [
      { name:'stock', label:'Current stock (L)', type:'number', step:'0.01', value:t.stock },
      { name:'capacity', label:'Capacity (L)', type:'number', step:'1', value:t.capacity }
    ], async v => {
      t.capacity = v.capacity;
      // A manual stock correction rebuilds the cost layers as a single layer at
      // the tank's current average cost, so FIFO stays consistent afterwards.
      ensureLots(t);
      const unit = t.buyPrice || fuelBuyPrice(t.fuel) || 0;
      t.lots = v.stock > 0
        ? [{ id: uid('lot'), qty: +(+v.stock).toFixed(2), cost: unit, ts: Date.now(), date: ymd(new Date()) }]
        : [];
      syncTankFromLots(t);
      if (!(await save())) return false; toast('Tank updated', 'ok'); render();
    });
  });
}

/* ---------------- PRICES ---------------- */
SUB.prices = () => 'Selling price (pump rate) per fuel + default buying cost';
VIEWS.prices = () => {
  return `
   <div class="tanks-screen">
    <div class="card"><h3>Fuel prices — set once per fuel</h3>
      <div class="muted" style="margin-bottom:12px;font-size:12.5px">The <b>selling price</b> is the pump rate — saving applies it to every tank of that fuel and to future stock (fuel already sold keeps its old rate). The <b>buying price</b> is saved as the default cost shown next time you buy fuel; it does <b>not</b> revalue stock already in the tanks — existing stock keeps the cost it was bought at, and only new litres you buy use the new cost.</div>
      <div class="three-col">
        ${['petrol','v_power','diesel'].map(f => {
          const fp = (DB.settings.fuelPrices && DB.settings.fuelPrices[f]) || {};
          const sample = DB.tanks.find(t => t.fuel === f);
          const buyVal = fp.buy || sample?.buyPrice || 0;
          const sellVal = fp.sell || sample?.sellPrice || 0;
          return `<div style="border:1px solid var(--line);border-radius:10px;padding:13px">
            <div style="font-weight:700;margin-bottom:10px"><span class="tag ${f}">${fuelLabel(f)}</span></div>
            <div class="field"><label>Buying price /L</label><input class="fp-buy" data-fuel="${f}" type="number" step="0.01" value="${buyVal}"></div>
            <div class="field" style="margin-bottom:0"><label>Selling price /L</label><input class="fp-sell" data-fuel="${f}" type="number" step="0.01" value="${sellVal}"></div>
          </div>`;
        }).join('')}
      </div>
      <button class="btn" id="saveFuelPrices" style="margin-top:14px">Save &amp; apply to all tanks</button>
    </div>
    <div class="card"><h3>Current prices &amp; valuation</h3>
      ${table([
        { h:'Tank', render:t=>`<b>${t.id}</b>` },
        { h:'Fuel', render:t=>`<span class="tag ${t.fuel}">${fuelLabel(t.fuel)}</span>` },
        { h:'Buy/L', num:true, render:t=>nf(t.buyPrice) },
        { h:'Sell/L', num:true, render:t=>nf(t.sellPrice) },
        { h:'Stock L', num:true, render:t=>nf(t.stock) },
        { h:'Value (cost)', num:true, render:t=>nf(t.stock*t.buyPrice) }
      ], DB.tanks)}
    </div>
   </div>`;
};
function bindPrices() {
  $('#saveFuelPrices').onclick = async () => {
    if (!DB.settings.fuelPrices) DB.settings.fuelPrices = {};
    ['petrol', 'v_power', 'diesel'].forEach(f => {
      const buy  = Number($(`.fp-buy[data-fuel="${f}"]`).value || 0);
      const sell = Number($(`.fp-sell[data-fuel="${f}"]`).value || 0);
      DB.settings.fuelPrices[f] = { buy, sell };
      // Selling price (pump rate) is uniform per fuel — apply it to every tank now
      // and to future stock. The buying price is saved only as the default cost
      // shown next time you buy: it does NOT revalue the stock already in the
      // tanks (that keeps the cost it was bought at — see Buy fuel / FIFO layers).
      DB.tanks.filter(t => t.fuel === f).forEach(t => { t.sellPrice = sell; });
    });
    if (!(await save())) return false; toast('Selling prices applied to all tanks · buying price saved as the default for next purchase', 'ok'); render();
  };
}

/* ---------------- PURCHASES (from franchise) ---------------- */
let PUR_FROM = '', PUR_TO = '', PUR_Q = '';
SUB.purchases = () => 'Buy fuel · search and export any date range';
function filteredPurchases() {
  const q = PUR_Q.trim().toLowerCase();
  return DB.purchases.filter(p => {
    if (!inRange(p.date, PUR_FROM, PUR_TO)) return false;
    if (!q) return true;
    const hay = [p.type, p.item || '', p.tank || '', fuelLabel(p.fuel || ''), p.supplier || '', methodLabel(p.paidFrom)].join(' ').toLowerCase();
    return hay.includes(q);
  });
}
VIEWS.purchases = () => {
  return `
    <div class="flex between" style="margin-bottom:16px">
      <div></div>
      <div class="flex">
        <button class="btn" id="buyFuel">Buy fuel</button>
      </div>
    </div>
    <div class="card" style="margin-bottom:16px">
      <div class="row" style="align-items:flex-end">
        <div class="field" style="flex:2;margin-bottom:0"><label>Search (item · supplier · tank · fuel)</label><input id="purSearch" placeholder="Type to filter…" value="${esc(PUR_Q)}"></div>
        <div class="field" style="margin-bottom:0"><label>📅 From</label><input type="date" id="purFrom" value="${esc(PUR_FROM)}"></div>
        <div class="field" style="margin-bottom:0"><label>📅 To</label><input type="date" id="purTo" value="${esc(PUR_TO)}"></div>
        <div style="flex:0"><button class="btn" id="purGen">Generate</button></div>
        <div style="flex:0"><button class="btn ghost" id="purPdf">⬇ Download PDF</button></div>
      </div>
      <div class="chiprow" style="margin:12px 0 0">
        <div class="chip" data-purrange="today">Today</div>
        <div class="chip" data-purrange="week">Last 7 days</div>
        <div class="chip" data-purrange="month">This month</div>
        <div class="chip" data-purrange="all">All time</div>
      </div>
    </div>
    <div class="card"><h3>Purchase history <span class="tag muted" id="purCount"></span></h3>
      <div id="purList"></div>
    </div>`;
};
function renderPurList() {
  const rows = [...filteredPurchases()].reverse();
  const total = rows.reduce((a, p) => a + p.total, 0);
  const html = table([
    { h:'Date', k:'date' },
    { h:'Time', k:'time' },
    { h:'Type', render:r=>`<span class="tag ${r.type==='fuel'?'petrol':'muted'}">${r.type}</span>` },
    { h:'Item', render:r=> r.type==='fuel' ? `${r.tank} · ${fuelLabel(r.fuel)}` : esc(r.item) },
    { h:'Qty', num:true, render:r=>nf(r.qty) },
    { h:'Unit cost', num:true, render:r=>nf(r.unitCost) },
    { h:'Total', num:true, render:r=>money(r.total) },
    { h:'Paid from', render:r=>methodLabel(r.paidFrom) },
    { h:'Supplier', k:'supplier' }
  ], rows, 'No purchases match your search / date range.', {limit:LOG_LIMIT})
    + `<div class="flex between" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)"><b>Total in view</b><b>${money(total)}</b></div>`;
  const list = $('#purList'); if (list) list.innerHTML = html;
  const count = $('#purCount'); if (count) count.textContent = `${rows.length} entries · ${money(total)}`;
}
function purchasesPdf() {
  const rows = [...filteredPurchases()].sort((a, b) => a.ts - b.ts);
  const total = rows.reduce((a, p) => a + p.total, 0);
  const sections = [{
    heading: 'Purchases',
    headers: ['Date', 'Time', 'Type', 'Item / Tank', 'Qty', 'Unit cost', 'Total', 'Paid from', 'Supplier'],
    align:   ['', '', '', '', 'num', 'num', 'num', '', ''],
    rows: rows.map(p => [p.date, p.time || '', p.type,
      p.type === 'fuel' ? `${p.tank} · ${fuelLabel(p.fuel)}` : (p.item || ''),
      nf(p.qty), nf(p.unitCost), money(p.total), methodLabel(p.paidFrom), p.supplier || '']),
    foot: ['Total', '', '', '', '', '', money(total), '', '']
  }];
  savePdf(`purchases_${PUR_FROM || 'start'}_${PUR_TO || 'today'}.pdf`, 'Purchases Report', periodLabel(PUR_FROM, PUR_TO), sections);
}
/* Buy fuel — custom modal that shows the set cost & selling price for whichever
   fuel the chosen tank holds, live, and pre-fills them. Saving applies the
   (possibly new) rate to the live tanks and the set-once fuel prices, so every
   screen stays in sync instantly. It NEVER touches fuelSales records, so fuel
   already sold keeps the rate it was sold at — only fuel still in the tanks
   moves to the new rate. */
function openBuyFuelModal() {
  if (!DB.tanks.length) { toast('No tanks configured', 'bad'); return; }
  const payOpts = purchasePayOptions();
  // Fuel is bought from the franchise, normally paid from a bank — default the
  // "Paid from" to the pinned franchise bank so it never silently drains cash.
  const fbId = franchiseBankId();
  const defPay = fbId ? 'bank:' + fbId : 'cash';
  $('#modal').innerHTML = `
    <h2>Buy fuel from franchise</h2>
    <div class="modal-sub">Adds litres to the selected tank · cost &amp; selling price are pre-filled from the set fuel prices</div>
    <div class="grid" style="grid-template-columns:1fr 1fr">
      <div class="field"><label>Tank</label>
        <select id="bfTank">${DB.tanks.map(t=>`<option value="${esc(t.id)}">${esc(t.id)} · ${fuelLabel(t.fuel)}</option>`).join('')}</select></div>
      <div class="field"><label>Litres *</label>
        <input id="bfQty" type="number" step="0.01" placeholder="litres"></div>
      <div class="field"><label>Cost /L *</label>
        <input id="bfCost" type="number" step="0.01"></div>
      <div class="field"><label>Selling price /L (pump rate)</label>
        <input id="bfSell" type="number" step="0.01"></div>
      <div class="field"><label>Paid from</label>
        <select id="bfPaid">${payOpts.map(o=>`<option value="${esc(o.value)}"${o.value===defPay?' selected':''}>${esc(o.label)}</option>`).join('')}</select></div>
      <div class="field" id="bfSupplierText"><label>Supplier</label>
        <input id="bfSupplier" type="text" value="Shell Franchise"></div>
      <div class="field hidden" id="bfSupplierCredit"><label>Credit supplier *</label>
        <select id="bfSupplierId">${DB.suppliers.length
          ? DB.suppliers.map(s=>`<option value="${esc(s.id)}">${esc(s.name)} · payable ${money(s.balance||0)}</option>`).join('')
          : '<option value="">Add a supplier first in Credit &amp; Suppliers</option>'}</select></div>
    </div>
    <div class="hint" id="bfInfo" style="grid-column:1/3"></div>
    <div class="modal-actions">
      <button class="btn ghost" id="mCancel">Cancel</button>
      <button class="btn" id="mOk">Add to tank</button>
    </div>`;
  $('#modalWrap').classList.remove('hidden');

  const recompute = () => {
    const t = tank($('#bfTank').value);
    const qty  = Number($('#bfQty').value  || 0);
    const cost = Number($('#bfCost').value || 0);
    const sell = Number($('#bfSell').value || 0);
    const setBuy  = fuelBuyPrice(t.fuel);
    const setSell = fuelSellPrice(t.fuel);
    const total = +(qty * cost).toFixed(2);
    const sellChanged = sell > 0 && sell !== setSell;
    const tankCost = t.buyPrice || setBuy;                       // avg cost of this tank's current layers
    const layers = Array.isArray(t.lots) ? t.lots.length : (t.stock > 0 ? 1 : 0);
    $('#bfInfo').innerHTML =
      `<b>${fuelLabel(t.fuel)}</b> — ${esc(t.id)} holds <b>${nf(t.stock)} L</b> at <b>${money(tankCost)}/L</b> avg${layers > 1 ? ` (${layers} cost layers)` : ''}. Selling rate <b>${money(setSell)}/L</b>.`
      + (total ? ` &nbsp;This purchase: ${nf(qty)} L × ${money(cost)} = <b>${money(total)}</b>.` : '')
      + (qty > 0 && cost > 0
          ? `<br>Adds a new cost layer of <b>${nf(qty)} L @ ${money(cost)}/L</b>. The stock already in the tank keeps its cost and sells first (FIFO); only these new litres use ${money(cost)}/L.`
          : '')
      + (sellChanged
          ? `<br>⚠ New selling rate <b>${money(sell)}/L</b> applies to <b>${fuelLabel(t.fuel)} in every tank</b> and future stock. Fuel already sold keeps its old rate.`
          : '');
  };
  // When the tank (and therefore the fuel) changes, refill cost & sell with that
  // fuel's set prices so the operator always sees the current prices.
  const syncFuel = () => {
    const t = tank($('#bfTank').value);
    $('#bfCost').value = fuelBuyPrice(t.fuel)  || '';
    $('#bfSell').value = fuelSellPrice(t.fuel) || '';
    recompute();
  };
  $('#bfTank').onchange = syncFuel;
  const syncPayment = () => {
    const onCredit = $('#bfPaid').value === 'credit';
    $('#bfSupplierText').classList.toggle('hidden', onCredit);
    $('#bfSupplierCredit').classList.toggle('hidden', !onCredit);
  };
  $('#bfPaid').onchange = syncPayment;
  ['#bfQty', '#bfCost', '#bfSell'].forEach(s => $(s).oninput = recompute);
  $('#mCancel').onclick = closeModal;
  $('#mOk').onclick = async () => {
    const t = tank($('#bfTank').value);
    const qty  = Number($('#bfQty').value  || 0);
    const cost = Number($('#bfCost').value || 0);
    const sell = Number($('#bfSell').value || 0);
    if (qty  <= 0) { toast('Enter the litres bought', 'bad'); return; }
    if (cost <= 0) { toast('Enter the cost per litre', 'bad'); return; }
    const total = +(qty * cost).toFixed(2);
    const paidFrom = $('#bfPaid').value;
    let supplierName = ($('#bfSupplier').value || 'Franchise');
    let supplierId = '';
    if (paidFrom === 'credit') {
      supplierId = $('#bfSupplierId').value;
      const selectedSupplier = supplier(supplierId);
      if (!selectedSupplier) { toast('Add and select a supplier for the credit purchase', 'bad'); return; }
      supplierName = selectedSupplier.name;
    }

    // FIFO cost layer: add the litres just bought as a NEW batch at this cost.
    // The stock already in the tank keeps the cost it was bought at and sells
    // first (oldest-first); only these new litres carry the new cost. Fuel already
    // sold is untouched, and other tanks of this fuel keep their own layers.
    addLot(t, qty, cost);

    // The selling price (pump rate) is uniform per fuel: a change applies to the
    // stock now in every tank of this fuel AND to future stock — only fuel already
    // sold keeps its old rate. The cost is remembered per fuel only as the default
    // shown next time you buy; it does NOT revalue stock already in the tanks.
    if (!DB.settings.fuelPrices) DB.settings.fuelPrices = {};
    if (!DB.settings.fuelPrices[t.fuel]) DB.settings.fuelPrices[t.fuel] = { buy: 0, sell: 0 };
    DB.settings.fuelPrices[t.fuel].buy = cost;
    if (sell > 0) {
      DB.settings.fuelPrices[t.fuel].sell = sell;
      DB.tanks.filter(x => x.fuel === t.fuel).forEach(x => { x.sellPrice = sell; });
    }

    if (paidFrom === 'credit') {
      const selectedSupplier = supplier(supplierId);
      selectedSupplier.balance = +((selectedSupplier.balance || 0) + total).toFixed(2);
    }
    const purchase = { id:uid('pu'), ...stamp(), type:'fuel', tank:t.id, fuel:t.fuel,
      qty, unitCost:cost, total, supplier:supplierName, paidFrom };
    if (supplierId) purchase.supplierId = supplierId;
    DB.purchases.push(purchase);
    if (paidFrom !== 'credit') applySpend(paidFrom, total, 'Fuel purchase', t.id, 'purchase');
    if (!(await save())) return false;
    toast(paidFrom === 'credit'
      ? `Added ${nf(qty)} L to ${t.id} · ${money(total)} owed to ${supplierName}`
      : `Added ${nf(qty)} L to ${t.id} · ${money(total)} · paid ${methodLabel(paidFrom)}`, 'ok');
    closeModal(); render();
  };
  syncFuel();
  syncPayment();
  setTimeout(() => $('#bfQty')?.focus(), 30);
}

function bindPurchases() {
  renderPurList();
  $('#purSearch').oninput = (e) => { PUR_Q = e.target.value; renderPurList(); };
  // Dates are applied when the operator presses Generate, so they can set both
  // ends before the list rebuilds.
  $('#purFrom').onchange = (e) => { PUR_FROM = e.target.value; };
  $('#purTo').onchange   = (e) => { PUR_TO   = e.target.value; };
  $('#purGen').onclick   = renderPurList;
  $('#purPdf').onclick = purchasesPdf;
  $$('[data-purrange]').forEach(c => c.onclick = () => {
    const now = new Date(); let from, to = businessDate();
    if (c.dataset.purrange === 'today') from = to;
    else if (c.dataset.purrange === 'week') { const d = new Date(); d.setDate(d.getDate()-6); from = businessDate(d); }
    else if (c.dataset.purrange === 'month') { from = ymd(new Date(now.getFullYear(), now.getMonth(), 1)); }
    else { from = ''; to = ''; }
    PUR_FROM = from; PUR_TO = to; $('#purFrom').value = from; $('#purTo').value = to; renderPurList();
  });
  $('#buyFuel').onclick = openBuyFuelModal;
}

/* ---------------- WORKSHOP COUNTERS ----------------
   Service Station, Oil Change and Tyre Shop are three separate screens, each its
   own stand-alone day-book. You add INCOME and EXPENSE per day; the screen shows
   a calendar-wise sheet (date · income · expense · total) you can view, download
   as PDF or download as Excel (CSV).

   IMPORTANT: these records are deliberately kept apart from the cashbook. They
   never post to the ledger, so they have NO effect on cash in hand or any bank
   balance — they are a private profit/loss book for each counter only. */
const COUNTERS = {
  svcstation: { title:'Service Station', icon:'🚗', incKey:'svcIncome',  expKey:'svcExpense'  },
  oilchange:  { title:'Oil Change',      icon:'🛢', incKey:'oilIncome',  expKey:'oilExpense'  },
  tyreshop:   { title:'Tyre Shop',       icon:'🛞', incKey:'tyreIncome', expKey:'tyreExpense' }
};
/* Per-screen date range for the calendar report (defaults to this month). */
const COUNTER_RANGE = {};
function counterRange(id) {
  if (!COUNTER_RANGE[id]) {
    const now = new Date();
    COUNTER_RANGE[id] = { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: businessDate() };
  }
  return COUNTER_RANGE[id];
}
/* Build the day-by-day rows (one per calendar date that has any income or
   expense in range), newest first, plus the totals. */
function counterRows(id, from, to) {
  const c = COUNTERS[id];
  const inc = DB[c.incKey].filter(e => inRange(e.date, from, to));
  const exp = DB[c.expKey].filter(e => inRange(e.date, from, to));
  const days = [...new Set([...inc, ...exp].map(e => e.date))].sort().reverse();
  const rows = days.map(d => {
    const income  = inc.filter(e => e.date === d).reduce((a, e) => a + e.amount, 0);
    const expense = exp.filter(e => e.date === d).reduce((a, e) => a + e.amount, 0);
    return { d, income, expense, total: +(income - expense).toFixed(2) };
  });
  const totalInc = inc.reduce((a, e) => a + e.amount, 0);
  const totalExp = exp.reduce((a, e) => a + e.amount, 0);
  return { rows, totalInc, totalExp, totalNet: +(totalInc - totalExp).toFixed(2) };
}

/* ---------------- Workshop cash → cashbook bridge ----------------
   A counter's book is a private profit/loss ledger (kept out of the cashbook).
   The CASH it has actually generated is its income minus its expenses. That
   physical cash sits outside the books until the owner moves it into the cash
   drawer or a bank ("settles" it). To avoid ever counting it twice we record
   each settlement as a tagged cash/bank "in" on the ledger, and a counter's
   still-undeposited cash is simply its net minus everything already settled. */
function counterIncomeTotal(id) { return +DB[COUNTERS[id].incKey].reduce((a, e) => a + e.amount, 0).toFixed(2); }
function counterExpenseTotal(id) { return +DB[COUNTERS[id].expKey].reduce((a, e) => a + e.amount, 0).toFixed(2); }
/* Income after expenses — the cash this counter has produced, all-time. */
function counterNet(id) { return +(counterIncomeTotal(id) - counterExpenseTotal(id)).toFixed(2); }
/* How much of that cash has already been moved into the cashbook (cash or bank). */
function counterSettled(id) {
  return +DB.ledger.filter(l => l.refType === 'countercash' && l.counter === id)
                   .reduce((a, l) => a + l.amount, 0).toFixed(2);
}
/* Cash from this counter still waiting to be put into the drawer or a bank. */
function counterAvailable(id) { return +(counterNet(id) - counterSettled(id)).toFixed(2); }
/* One row per workshop counter for the Banks & Cash breakdown. */
function counterCashRows() {
  return Object.keys(COUNTERS).map(id => ({
    id, title: COUNTERS[id].title, icon: COUNTERS[id].icon,
    inc: counterIncomeTotal(id), exp: counterExpenseTotal(id),
    settled: counterSettled(id), avail: counterAvailable(id)
  }));
}
const workshopCashTotal = () =>
  +Object.keys(COUNTERS).reduce((a, id) => a + counterAvailable(id), 0).toFixed(2);

function counterView(id) {
  const c = COUNTERS[id];
  const today = businessDate();
  const rng = counterRange(id);
  const incToday = DB[c.incKey].filter(e => e.date === today).reduce((a, e) => a + e.amount, 0);
  const expToday = DB[c.expKey].filter(e => e.date === today).reduce((a, e) => a + e.amount, 0);
  const { rows, totalInc, totalExp, totalNet } = counterRows(id, rng.from, rng.to);

  const sheet = `
    <div class="excel-wrap">
      <table class="excel">
        <thead><tr><th>Date</th><th class="num">Income</th><th class="num">Expense</th><th class="num">Total</th></tr></thead>
        <tbody>
          ${rows.length ? rows.map(x => `
            <tr><td>${esc(prettyDay(x.d))}</td>
              <td class="num pos">${money(x.income)}</td>
              <td class="num neg">${money(x.expense)}</td>
              <td class="num"><b class="${x.total<0?'neg':'pos'}">${money(x.total)}</b></td></tr>`).join('')
            : `<tr><td colspan="4" class="muted" style="text-align:center;padding:18px">No entries in this date range.</td></tr>`}
        </tbody>
        <tfoot><tr>
          <td><b>Total</b></td>
          <td class="num"><b class="pos">${money(totalInc)}</b></td>
          <td class="num"><b class="neg">${money(totalExp)}</b></td>
          <td class="num"><b class="${totalNet<0?'neg':'pos'}">${money(totalNet)}</b></td>
        </tr></tfoot>
      </table>
    </div>`;

  const recent = [
    ...DB[c.incKey].map(e => ({ ...e, kind:'income' })),
    ...DB[c.expKey].map(e => ({ ...e, kind:'expense' }))
  ].sort((a, b) => b.ts - a.ts);

  return `
    <div class="counter-screen">
    <div class="flex between" style="margin-bottom:16px;flex-wrap:wrap;gap:10px">
      <div class="stat-grid" style="flex:1;min-width:300px">
        <div class="stat accent"><div class="k">Income today</div><div class="v small">${money(incToday)}</div></div>
        <div class="stat bad"><div class="k">Expense today</div><div class="v small">${money(expToday)}</div></div>
        <div class="stat ${incToday-expToday<0?'bad':'good'}"><div class="k">Net today</div><div class="v small">${money(incToday-expToday)}</div></div>
      </div>
      <div class="flex" style="gap:8px;align-self:flex-start">
        <button class="btn" data-cadd="income">+ Add income</button>
        <button class="btn ghost" data-cadd="expense">+ Add expense</button>
      </div>
    </div>

    <div class="card counter-report">
      <div class="flex between" style="flex-wrap:wrap;gap:10px;align-items:flex-end">
        <h3 style="margin:0">📊 Day-by-day report</h3>
        <div class="row" style="align-items:flex-end;gap:8px;margin:0">
          <div class="field" style="margin:0"><label>From</label><input type="date" id="cFrom" value="${esc(rng.from)}"></div>
          <div class="field" style="margin:0"><label>To</label><input type="date" id="cTo" value="${esc(rng.to)}" max="${esc(liveBusinessDate())}"></div>
          <button class="btn ghost sm" id="cRange">Show</button>
          <button class="btn ghost sm" id="cAll">All time</button>
          <button class="btn ghost sm" id="cPdf">⬇ PDF</button>
          <button class="btn ghost sm" id="cXls">⬇ Excel</button>
        </div>
      </div>
      <div style="margin-top:14px">${sheet}</div>
      <div class="table-note">These figures are kept separate from the cashbook — they do not affect cash in hand or any bank.</div>
    </div>

    <div class="spacer"></div>
    <div class="card counter-recent"><h3>Recent entries</h3>
      ${table([
        { h:'Date', k:'date' },
        { h:'Time', k:'time' },
        { h:'Type', render:e=>e.kind==='income'?'<span class="pos">Income</span>':'<span class="neg">Expense</span>' },
        { h:'Note', render:e=>esc(e.note||'') },
        { h:'Amount', num:true, render:e=>`<span class="${e.kind==='income'?'pos':'neg'}">${money(e.amount)}</span>` },
        { h:'', render:e=>`<button class="btn ghost sm" data-cdel="${e.kind}:${e.id}">Delete</button>` }
      ], recent, 'No income or expense added yet.', {limit:LOG_LIMIT})}
    </div>
    </div>`;
}

/* Add an income or expense entry to one counter's stand-alone book. */
function addCounterEntry(id, kind) {
  const c = COUNTERS[id];
  const isInc = kind === 'income';
  formModal(`Add ${c.title} ${kind}`, 'Recorded in this counter’s own book only — it does not change cash in hand or any bank.', [
    { name:'date',   label:'Date', type:'date', value: businessDate(), required:true },
    { name:'amount', label:`${isInc?'Income':'Expense'} amount`, type:'number', step:'0.01', required:true },
    { name:'note',   label:'Note (optional)', type:'text' }
  ], async v => {
    if (v.amount <= 0) { toast('Enter an amount', 'bad'); return false; }
    if (v.date > liveBusinessDate()) { toast('You cannot pick a future date', 'bad'); return false; }
    DB[isInc ? c.incKey : c.expKey].push({
      id: uid(isInc ? 'in' : 'ex'), ...stamp(v.date),
      amount: +Number(v.amount).toFixed(2), note: v.note || ''
    });
    if (!(await save())) return false;
    toast(`${c.title} ${kind} added`, 'ok');
    render();
  });
}

/* Download the calendar report for the current range as a PDF. */
function counterPdf(id) {
  const c = COUNTERS[id];
  const rng = counterRange(id);
  const { rows, totalInc, totalExp, totalNet } = counterRows(id, rng.from, rng.to);
  const M = money;
  savePdf(
    `kamar-mashani-${id}_${rng.from||'start'}_${rng.to||'today'}.pdf`,
    `${c.title} — Income & Expense`,
    periodLabel(rng.from, rng.to),
    [{
      heading: `${c.title} — day-by-day income & expense`,
      headers: ['Date', 'Income', 'Expense', 'Total'],
      align:   ['', 'num', 'num', 'num'],
      rows: rows.map(x => [x.d, M(x.income), M(x.expense), { t: M(x.total), cls: x.total < 0 ? 'neg' : 'pos' }]),
      foot: ['Total', M(totalInc), M(totalExp), { t: M(totalNet), cls: totalNet < 0 ? 'neg' : 'pos' }]
    }]
  );
}

/* Download the calendar report for the current range as an Excel (CSV) sheet. */
function counterCsv(id) {
  const c = COUNTERS[id];
  const rng = counterRange(id);
  const { rows, totalInc, totalExp, totalNet } = counterRows(id, rng.from, rng.to);
  const lines = [['Date', 'Income', 'Expense', 'Total']];
  [...rows].reverse().forEach(x => lines.push([x.d, x.income, x.expense, x.total]));
  lines.push(['TOTAL', totalInc, totalExp, totalNet]);
  const csv = toCsv(lines);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `kamar-mashani-${id}_${rng.from||'start'}_${rng.to||'today'}.csv`;
  a.click();
  toast('Excel (CSV) downloaded', 'ok');
}

function bindCounter(id) {
  const c = COUNTERS[id];
  const rng = counterRange(id);
  $$('[data-cadd]').forEach(b => b.onclick = () => addCounterEntry(id, b.dataset.cadd));
  $('#cRange').onclick = () => { rng.from = $('#cFrom').value; rng.to = $('#cTo').value; render(); };
  $('#cAll').onclick   = () => { rng.from = ''; rng.to = ''; render(); };
  $('#cPdf').onclick   = () => counterPdf(id);
  $('#cXls').onclick   = () => counterCsv(id);
  $$('[data-cdel]').forEach(b => b.onclick = () => {
    const [kind, eid] = b.dataset.cdel.split(':');
    const key = kind === 'income' ? c.incKey : c.expKey;
    const e = DB[key].find(x => x.id === eid);
    if (!e) return;
    requirePassword(async () => {
      DB[key] = DB[key].filter(x => x.id !== eid);
      if (!(await save())) return false; toast('Entry deleted', 'ok'); render();
    }, 'Delete this entry?', `${c.title} ${kind} of ${money(e.amount)} on ${e.date}${e.note ? ' · '+e.note : ''}. Enter the security key to delete it — this cannot be undone.`);
  });
}

/* Register the three counter screens (view + subtitle). */
Object.keys(COUNTERS).forEach(id => {
  const c = COUNTERS[id];
  VIEWS[id] = () => counterView(id);
  SUB[id]   = () => `${c.title} income & expense — separate book, no effect on cash in hand`;
});

/* ---------------- AIR SHOP — merged into Tyre Shop ----------------
   Air filling is now handled as a "Service / labour charge" inside the Tyre
   Shop POS (air shop and tyre shop are the same counter). The Air Shop screen
   has been removed. Any air entries recorded before this change are kept in
   the data file and still appear in Reports for historical totals. */

/* ---------------- CREDIT & CUSTOMERS ---------------- */
SUB.credit = () => 'Credit (udhaar) customers and receivables';
VIEWS.credit = () => {
  const totalRecv = DB.customers.reduce((a,c)=>a+(c.balance||0),0);
  return `
    <div class="flex between" style="margin-bottom:16px">
      <div class="stat bad" style="min-width:240px"><div class="k">Total receivables</div><div class="v small">${money(totalRecv)}</div></div>
      <button class="btn" id="addCust" style="align-self:center">New customer</button>
    </div>
    <div class="card"><h3>Customers</h3>
      ${table([
        { h:'Name', render:c=>`<b>${esc(c.name)}</b>` },
        { h:'Phone', k:'phone' },
        { h:'Balance', num:true, render:c=>`<span class="${(c.balance||0)>0?'neg':'pos'}">${money(c.balance||0)}</span>` },
        { h:'', render:c=>`<button class="btn ghost sm" data-ledger="${c.id}">Ledger</button>
                          <button class="btn sm" data-receive="${c.id}">Receive</button>
                          ${(c.balance||0)<0?`<button class="btn sm" data-pay="${c.id}">Pay</button>`:''}
                          <button class="btn ghost sm danger" data-del-cust="${c.id}">Delete</button>` }
      ], DB.customers, 'Create a customer profile to allow credit sales.')}
    </div>`;
};
function bindCredit() {
  $('#addCust').onclick = () => formModal('New credit customer','', [
    { name:'name', label:'Name', type:'text', required:true },
    { name:'phone', label:'Phone', type:'text' },
    { name:'note', label:'Note / vehicle', type:'text' },
    { name:'opening', label:'Opening balance', type:'number', step:'0.01' }
  ], async v => { DB.customers.push({ id:uid('cu'), name:v.name, phone:v.phone||'', note:v.note||'', balance:v.opening||0 }); if (!(await save())) return false; toast('Customer added','ok'); render(); });

  $$('[data-receive]').forEach(b => b.onclick = () => {
    const c = customer(b.dataset.receive);
    formModal(`Receive from ${c.name}`, `Outstanding ${money(c.balance||0)}`, [
      { name:'amount', label:'Amount received', type:'number', step:'0.01', required:true },
      { name:'into', label:'Receive into', type:'select', options:customerReceiveOptions() },
      { name:'note', label:'Note', type:'text' }
    ], async v => {
      c.balance = +((c.balance||0) - v.amount).toFixed(2);
      const lgId = applyIncome(v.into, v.amount, 'Credit recovery', c.name, 'receipt');
      DB.receipts.push({ id:uid('rc'), ...stamp(), customerId:c.id, amount:v.amount, note:v.note||'', into:v.into, ledgerId:lgId });
      if (!(await save())) return false; toast('Payment received','ok'); render();
    });
  });

  /* Pay money BACK to a customer — only offered when their balance is negative
     (an advance / overpayment, i.e. the station owes them). Paying reduces what
     we owe (raises the balance back toward zero) and lowers cash in hand or the
     chosen bank account. */
  $$('[data-pay]').forEach(b => b.onclick = () => {
    const c = customer(b.dataset.pay);
    const owed = +(-(c.balance || 0)).toFixed(2); // positive amount we owe them
    formModal(`Pay ${c.name}`, `We owe ${money(owed)} (advance / overpayment). Paying lowers cash in hand or the chosen bank.`, [
      { name:'amount', label:'Amount to pay', type:'number', step:'0.01', value:owed, required:true },
      { name:'from', label:'Pay from', type:'select', options:paySpendOptions() },
      { name:'note', label:'Note', type:'text' }
    ], async v => {
      if (v.amount <= 0) { toast('Enter an amount', 'bad'); return false; }
      c.balance = +((c.balance || 0) + v.amount).toFixed(2);
      const lgId = applySpend(v.from, v.amount, 'Customer payment', c.name, 'custpay');
      DB.receipts.push({ id:uid('rc'), ...stamp(), customerId:c.id, amount:+Number(v.amount).toFixed(2), note:v.note||'', into:v.from, kind:'payout', ledgerId:lgId });
      if (!(await save())) return false; toast('Paid to customer', 'ok'); render();
    });
  });

  $$('[data-ledger]').forEach(b => b.onclick = () => openLedger(b.dataset.ledger));

  /* Remove a customer added by mistake — protected by the security key. Their
     credit profile and history go with them; cash already received from them
     stays in your books (those are real cashbook movements). */
  $$('[data-del-cust]').forEach(b => b.onclick = () => {
    const c = customer(b.dataset.delCust);
    if (!c) return;
    const hist = DB.creditSales.filter(s => s.customerId === c.id).length
               + DB.receipts.filter(s => s.customerId === c.id).length;
    const bal = c.balance || 0;
    const sub = (hist || Math.abs(bal) > 0.0001)
      ? `“${c.name}” has an outstanding balance of ${money(bal)} and ${hist} transaction${hist!==1?'s':''} on record. Deleting removes the customer and their whole credit history — cash you already received from them stays in your books. Enter the security key — this cannot be undone.`
      : `Remove the customer “${c.name}”? Enter the security key — this cannot be undone.`;
    requirePassword(async () => {
      DB.creditSales = DB.creditSales.filter(s => s.customerId !== c.id);
      DB.receipts    = DB.receipts.filter(s => s.customerId !== c.id);
      DB.customers   = DB.customers.filter(x => x.id !== c.id);
      if (!(await save())) return false; toast('Customer deleted', 'ok'); render();
    }, `Delete customer · ${c.name}`, sub);
  });
}
function customerLedgerRows(cid) {
  const sales = DB.creditSales.filter(s => s.customerId === cid).map(s => ({ ...s, dir:'+', rowType:'sale', label:`${s.source} ${s.ref || ''}`.trim() }));
  const recs  = DB.receipts.filter(s => s.customerId === cid).map(s => s.kind === 'payout'
    ? { ...s, dir:'+', rowType:'receipt', label:`Paid to customer ${s.note || ''}`.trim() }   // money out to the customer, raises their balance
    : { ...s, dir:'-', rowType:'receipt', label:`Payment ${s.note || ''}`.trim() });          // money in from the customer, lowers their balance
  return [...sales, ...recs].sort((a, b) => a.ts - b.ts);
}
function customerLedgerPdf(cid, from = '', to = '') {
  const c = customer(cid);
  const all = customerLedgerRows(cid);
  // Running balance across the full history, then keep only the chosen range.
  let run = 0;
  const withBal = all.map(r => { run += (r.dir === '+' ? r.amount : -r.amount); return { ...r, bal:+run.toFixed(2) }; });
  const rows = withBal.filter(r => inRange(r.date, from, to));
  const body = rows.map(r => [r.date, r.time || '', r.label, r.dir === '+' ? money(r.amount) : '', r.dir === '-' ? money(r.amount) : '', money(r.bal)]);
  const totCredit = rows.filter(r => r.dir === '+').reduce((a, r) => a + r.amount, 0);
  const totRecv   = rows.filter(r => r.dir === '-').reduce((a, r) => a + r.amount, 0);
  const period = (from || to) ? `${from || 'start'} to ${to || 'today'}` : 'All time';
  const sections = [
    { heading: `Customer: ${c.name}`, headers: ['Field', 'Value'], align: ['', ''],
      rows: [['Phone', c.phone || '—'], ['Note / vehicle', c.note || '—'], ['Period', period], ['Current outstanding balance', money(c.balance || 0)]] },
    { heading: 'Credit history (ledger)', headers: ['Date', 'Time', 'Detail', 'Credit (udhaar)', 'Received', 'Running'],
      align: ['', '', '', 'num', 'num', 'num'], rows: body,
      foot: ['Totals', '', '', money(totCredit), money(totRecv), money(c.balance || 0)] }
  ];
  savePdf(`credit-history_${(c.name || 'customer').replace(/\s+/g,'-')}.pdf`, 'Customer Credit History', period, sections);
}
/* Delete a hand-entered customer transaction (a payment received, or money paid
   back to the customer) added by mistake. Reverses the customer's balance and
   removes the cash/bank movement it created. Guarded by the security key. */
function deleteCustomerReceipt(cid, rid, after) {
  const r = DB.receipts.find(x => x.id === rid);
  const c = customer(cid);
  if (!r || !c) return;
  const isPayout = r.kind === 'payout';
  const sub = isPayout
    ? `This deletes the ${money(r.amount)} paid to ${esc(c.name)} on ${r.date}. Their balance and your cash / bank are put back. Enter the security key — this cannot be undone.`
    : `This deletes the ${money(r.amount)} payment received from ${esc(c.name)} on ${r.date}. Their outstanding balance goes back up and your cash / bank are put back. Enter the security key — this cannot be undone.`;
  requirePassword(async () => {
    // Reverse the effect this transaction had on the customer's balance.
    c.balance = +((c.balance || 0) + (isPayout ? -r.amount : r.amount)).toFixed(2);
    // Remove the exact cash/bank movement it posted (fall back to a match for
    // older receipts saved before the link was stored).
    const before = DB.ledger.length;
    if (r.ledgerId) DB.ledger = DB.ledger.filter(l => l.id !== r.ledgerId);
    if (DB.ledger.length === before) {
      const rt = isPayout ? 'custpay' : 'receipt';
      const i = DB.ledger.findIndex(l => l.refType === rt && l.ref === c.name
        && l.amount === r.amount && l.date === r.date);
      if (i >= 0) DB.ledger.splice(i, 1);
    }
    DB.receipts = DB.receipts.filter(x => x.id !== rid);
    if (!(await save())) return false; toast('Transaction deleted', 'ok');
    after && after();
  }, 'Delete this transaction?', sub);
}
function openLedger(cid) {
  const c = customer(cid);
  const rows = customerLedgerRows(cid);
  let run = 0;
  // Running balance is computed across the WHOLE history first, so filtering by
  // date still shows the correct balance after each transaction.
  const withBal = rows.map(r => { run += (r.dir === '+' ? r.amount : -r.amount); return { ...r, bal:+run.toFixed(2) }; });
  let LF = '', LT = '';
  const renderList = () => {
    const view = withBal.filter(r => inRange(r.date, LF, LT));
    const credit = view.filter(r => r.dir === '+').reduce((a, r) => a + r.amount, 0);
    const recv   = view.filter(r => r.dir === '-').reduce((a, r) => a + r.amount, 0);
    const period = (LF || LT) ? `${LF || 'start'} → ${LT || 'today'}` : 'all time';
    const html = table([
      { h:'Date', k:'date' },
      { h:'Detail', render:r=>esc(r.label) },
      { h:'Credit', num:true, render:r=>r.dir==='+'?money(r.amount):'' },
      { h:'Received', num:true, render:r=>r.dir==='-'?money(r.amount):'' },
      { h:'Balance', num:true, render:r=>money(r.bal) },
      // Only hand-entered receipts/payouts can be removed here; a fuel credit sale
      // must be reversed from Record Sale so its meter & stock stay correct.
      { h:'', render:r=> r.rowType==='receipt'
          ? `<button class="btn ghost sm danger" data-custdel="${r.id}">Delete</button>`
          : '<span class="muted" title="From a fuel sale on credit — undo it from Record Sale">—</span>' }
    ], view, 'No transactions in this date range.')
      + `<div class="flex between" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line)">
           <b>${esc(period)} · ${view.length} entries</b>
           <b>Credit ${money(credit)} · Received ${money(recv)}</b></div>`;
    const box = $('#custLedgerList');
    if (box) {
      box.innerHTML = html;
      $$('[data-custdel]', box).forEach(b => b.onclick = () =>
        deleteCustomerReceipt(cid, b.dataset.custdel, () => { render(); openLedger(cid); }));
    }
  };
  $('#modal').innerHTML = `
    <h2>${esc(c.name)} · credit history</h2>
    <div class="modal-sub">Phone ${esc(c.phone||'—')} · Outstanding balance ${money(c.balance||0)}</div>
    <div class="row" style="align-items:flex-end;margin-bottom:10px">
      <div class="field" style="margin-bottom:0"><label>📅 From</label><input type="date" id="custFrom"></div>
      <div class="field" style="margin-bottom:0"><label>📅 To</label><input type="date" id="custTo"></div>
      <div style="flex:0"><button class="btn" id="custGen">Generate</button></div>
      <div style="flex:0"><button class="btn ghost" id="custAll">All time</button></div>
    </div>
    <div id="custLedgerList"></div>
    <div class="modal-actions">
      <button class="btn ghost" id="mCancel">Close</button>
      <button class="btn" id="ledgerPdf">⬇ Download PDF</button>
    </div>`;
  $('#modalWrap').classList.remove('hidden');
  $('#custFrom').onchange = (e) => { LF = e.target.value; };
  $('#custTo').onchange   = (e) => { LT = e.target.value; };
  $('#custGen').onclick   = renderList;
  $('#custAll').onclick   = () => { LF = LT = ''; $('#custFrom').value=''; $('#custTo').value=''; renderList(); };
  $('#mCancel').onclick = closeModal;
  $('#ledgerPdf').onclick = () => customerLedgerPdf(cid, LF, LT);
  renderList();
}

/* ---------------- CREDIT & SUPPLIERS ---------------- */
SUB.suppliers = () => 'Fuel suppliers, credit purchases and payables';
VIEWS.suppliers = () => {
  const totalPayable = DB.suppliers.reduce((a, s) => a + (s.balance || 0), 0);
  return `
    <div class="flex between" style="margin-bottom:16px">
      <div class="stat bad" style="min-width:240px"><div class="k">Total supplier payables</div><div class="v small">${money(totalPayable)}</div></div>
      <button class="btn" id="addSupplier" style="align-self:center">New supplier</button>
    </div>
    <div class="card"><h3>Suppliers</h3>
      ${table([
        { h:'Name', render:s=>`<b>${esc(s.name)}</b>` },
        { h:'Phone', k:'phone' },
        { h:'Balance', num:true, render:s=>`<span class="${(s.balance||0)>0?'neg':'pos'}">${money(s.balance||0)}</span>` },
        { h:'', render:s=>`<button class="btn ghost sm" data-supplier-ledger="${s.id}">Ledger</button>
                          <button class="btn sm" data-supplier-pay="${s.id}">Pay</button>
                          <button class="btn ghost sm danger" data-del-supplier="${s.id}">Delete</button>` }
      ], DB.suppliers, 'Create a supplier profile to buy fuel on credit.')}
    </div>`;
};

function bindSuppliers() {
  $('#addSupplier').onclick = () => formModal('New fuel supplier', '', [
    { name:'name', label:'Name', type:'text', required:true },
    { name:'phone', label:'Phone', type:'text' },
    { name:'note', label:'Note', type:'text' },
    { name:'opening', label:'Opening payable balance', type:'number', step:'0.01' }
  ], async v => {
    const st = stamp();
    const opening = +Number(v.opening || 0).toFixed(2);
    DB.suppliers.push({ id:uid('su'), name:v.name, phone:v.phone||'', note:v.note||'',
      opening, openingDate:st.date, openingTs:st.ts - 1, balance:opening });
    if (!(await save())) return false; toast('Supplier added', 'ok'); render();
  });

  $$('[data-supplier-pay]').forEach(b => b.onclick = () => {
    const s = supplier(b.dataset.supplierPay);
    const outstanding = +(s.balance || 0).toFixed(2);
    formModal(`Pay ${s.name}`, `Outstanding payable ${money(outstanding)}. The payment lowers the supplier balance and the selected cash or bank balance.`, [
      { name:'amount', label:'Amount to pay', type:'number', step:'0.01', value:outstanding > 0 ? outstanding : '', required:true },
      { name:'from', label:'Pay from', type:'select', options:paySpendOptions() },
      { name:'note', label:'Note', type:'text' }
    ], async v => {
      if (v.amount <= 0) { toast('Enter an amount', 'bad'); return false; }
      const amount = +Number(v.amount).toFixed(2);
      s.balance = +((s.balance || 0) - amount).toFixed(2);
      const lgId = applySpend(v.from, amount, 'Supplier payment', s.name, 'supplierpay');
      DB.supplierPayments.push({ id:uid('sp'), ...stamp(), supplierId:s.id, amount,
        note:v.note||'', from:v.from, ledgerId:lgId });
      if (!(await save())) return false; toast('Supplier payment recorded', 'ok'); render();
    });
  });

  $$('[data-supplier-ledger]').forEach(b => b.onclick = () => openSupplierLedger(b.dataset.supplierLedger));

  $$('[data-del-supplier]').forEach(b => b.onclick = () => {
    const s = supplier(b.dataset.delSupplier);
    if (!s) return;
    const purchases = DB.purchases.filter(p => p.supplierId === s.id && p.paidFrom === 'credit').length;
    const payments = DB.supplierPayments.filter(p => p.supplierId === s.id).length;
    const hist = purchases + payments;
    const sub = (hist || Math.abs(s.balance || 0) > 0.0001)
      ? `“${s.name}” has a payable balance of ${money(s.balance || 0)} and ${hist} transaction${hist!==1?'s':''}. Deleting removes the supplier ledger, but keeps the fuel purchases and real cash / bank movements in the books. Enter the security key — this cannot be undone.`
      : `Remove the supplier “${s.name}”? Enter the security key — this cannot be undone.`;
    requirePassword(async () => {
      DB.purchases.forEach(p => { if (p.supplierId === s.id) delete p.supplierId; });
      DB.supplierPayments = DB.supplierPayments.filter(p => p.supplierId !== s.id);
      DB.suppliers = DB.suppliers.filter(x => x.id !== s.id);
      if (!(await save())) return false; toast('Supplier deleted', 'ok'); render();
    }, `Delete supplier · ${s.name}`, sub);
  });
}

function supplierLedgerRows(sid) {
  const s = supplier(sid);
  const opening = +(s?.opening || 0);
  const openingRows = opening ? [{
    id:'supplier-opening-' + sid,
    date:s.openingDate || '', time:'', ts:s.openingTs || 0,
    amount:Math.abs(opening), dir:opening >= 0 ? '+' : '-', rowType:'opening', label:'Opening payable balance'
  }] : [];
  const purchases = DB.purchases
    .filter(p => p.supplierId === sid && p.paidFrom === 'credit')
    .map(p => ({ ...p, amount:p.total, dir:'+', rowType:'purchase',
      label:`Fuel purchase · ${p.tank} · ${fuelLabel(p.fuel)} · ${nf(p.qty)} L` }));
  const payments = DB.supplierPayments.filter(p => p.supplierId === sid)
    .map(p => ({ ...p, dir:'-', rowType:'payment',
      label:`Payment from ${methodLabel(p.from)}${p.note ? ' · ' + p.note : ''}` }));
  return [...openingRows, ...purchases, ...payments].sort((a, b) => (a.ts || 0) - (b.ts || 0));
}

function supplierLedgerPdf(sid, from = '', to = '') {
  const s = supplier(sid);
  const all = supplierLedgerRows(sid);
  let run = 0;
  const withBal = all.map(r => { run += (r.dir === '+' ? r.amount : -r.amount); return { ...r, bal:+run.toFixed(2) }; });
  const rows = withBal.filter(r => inRange(r.date, from, to));
  const body = rows.map(r => [r.date, r.time || '', r.label,
    r.dir === '+' ? money(r.amount) : '', r.dir === '-' ? money(r.amount) : '', money(r.bal)]);
  const totalCredit = rows.filter(r => r.dir === '+').reduce((a, r) => a + r.amount, 0);
  const totalPaid = rows.filter(r => r.dir === '-').reduce((a, r) => a + r.amount, 0);
  const period = (from || to) ? `${from || 'start'} to ${to || 'today'}` : 'All time';
  const sections = [
    { heading:`Supplier: ${s.name}`, headers:['Field', 'Value'], align:['', ''],
      rows:[['Phone', s.phone || '—'], ['Note', s.note || '—'], ['Period', period], ['Current payable balance', money(s.balance || 0)]] },
    { heading:'Supplier credit ledger', headers:['Date', 'Time', 'Detail', 'Credit purchase', 'Paid', 'Running'],
      align:['', '', '', 'num', 'num', 'num'], rows:body,
      foot:['Totals', '', '', money(totalCredit), money(totalPaid), money(s.balance || 0)] }
  ];
  savePdf(`supplier-ledger_${(s.name || 'supplier').replace(/\s+/g, '-')}.pdf`, 'Supplier Credit Ledger', period, sections);
}

function deleteSupplierPayment(sid, pid, after) {
  const p = DB.supplierPayments.find(x => x.id === pid);
  const s = supplier(sid);
  if (!p || !s) return;
  const sub = `This deletes the ${money(p.amount)} payment to ${s.name} on ${p.date}. The supplier payable and your cash / bank balance are put back. Enter the security key — this cannot be undone.`;
  requirePassword(async () => {
    s.balance = +((s.balance || 0) + p.amount).toFixed(2);
    const before = DB.ledger.length;
    if (p.ledgerId) DB.ledger = DB.ledger.filter(l => l.id !== p.ledgerId);
    const tracked = p.from === 'cash' || (p.from && p.from.startsWith('bank:'));
    if (tracked && DB.ledger.length === before) {
      const account = p.from === 'cash' ? 'cash' : p.from.slice(5);
      const i = DB.ledger.findIndex(l => l.refType === 'supplierpay' && l.ref === s.name
        && l.account === account && l.amount === p.amount && l.date === p.date);
      if (i >= 0) DB.ledger.splice(i, 1);
    }
    DB.supplierPayments = DB.supplierPayments.filter(x => x.id !== pid);
    if (!(await save())) return false; toast('Supplier payment deleted', 'ok');
    after && after();
  }, 'Delete this supplier payment?', sub);
}

function openSupplierLedger(sid) {
  const s = supplier(sid);
  const rows = supplierLedgerRows(sid);
  let run = 0;
  const withBal = rows.map(r => { run += (r.dir === '+' ? r.amount : -r.amount); return { ...r, bal:+run.toFixed(2) }; });
  let LF = '', LT = '';
  const renderList = () => {
    const view = withBal.filter(r => inRange(r.date, LF, LT));
    const credit = view.filter(r => r.dir === '+').reduce((a, r) => a + r.amount, 0);
    const paid = view.filter(r => r.dir === '-').reduce((a, r) => a + r.amount, 0);
    const period = (LF || LT) ? `${LF || 'start'} → ${LT || 'today'}` : 'all time';
    const html = table([
      { h:'Date', k:'date' },
      { h:'Detail', render:r=>esc(r.label) },
      { h:'Credit purchase', num:true, render:r=>r.dir==='+'?money(r.amount):'' },
      { h:'Paid', num:true, render:r=>r.dir==='-'?money(r.amount):'' },
      { h:'Balance', num:true, render:r=>money(r.bal) },
      { h:'', render:r=>r.rowType === 'payment'
          ? `<button class="btn ghost sm danger" data-supplier-payment-del="${r.id}">Delete</button>`
          : '<span class="muted" title="Fuel purchases and opening balances cannot be deleted from the supplier ledger">—</span>' }
    ], view, 'No transactions in this date range.')
      + `<div class="flex between" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line)">
           <b>${esc(period)} · ${view.length} entries</b>
           <b>Credit purchases ${money(credit)} · Paid ${money(paid)}</b></div>`;
    const box = $('#supplierLedgerList');
    if (box) {
      box.innerHTML = html;
      $$('[data-supplier-payment-del]', box).forEach(b => b.onclick = () =>
        deleteSupplierPayment(sid, b.dataset.supplierPaymentDel, () => { render(); openSupplierLedger(sid); }));
    }
  };
  $('#modal').innerHTML = `
    <h2>${esc(s.name)} · supplier credit history</h2>
    <div class="modal-sub">Phone ${esc(s.phone||'—')} · Outstanding payable ${money(s.balance||0)}</div>
    <div class="row" style="align-items:flex-end;margin-bottom:10px">
      <div class="field" style="margin-bottom:0"><label>📅 From</label><input type="date" id="supplierFrom"></div>
      <div class="field" style="margin-bottom:0"><label>📅 To</label><input type="date" id="supplierTo"></div>
      <div style="flex:0"><button class="btn" id="supplierGen">Generate</button></div>
      <div style="flex:0"><button class="btn ghost" id="supplierAll">All time</button></div>
    </div>
    <div id="supplierLedgerList"></div>
    <div class="modal-actions">
      <button class="btn ghost" id="mCancel">Close</button>
      <button class="btn" id="supplierLedgerPdf">⬇ Download PDF</button>
    </div>`;
  $('#modalWrap').classList.remove('hidden');
  $('#supplierFrom').onchange = e => { LF = e.target.value; };
  $('#supplierTo').onchange = e => { LT = e.target.value; };
  $('#supplierGen').onclick = renderList;
  $('#supplierAll').onclick = () => { LF = LT = ''; $('#supplierFrom').value=''; $('#supplierTo').value=''; renderList(); };
  $('#mCancel').onclick = closeModal;
  $('#supplierLedgerPdf').onclick = () => supplierLedgerPdf(sid, LF, LT);
  renderList();
}

/* ---------------- EXPENSES ---------------- */
SUB.expenses = () => 'Track every expense by separate account';
let EXP_FROM = '', EXP_TO = '';   // expense-log date filter
VIEWS.expenses = () => {
  const today = businessDate();
  const now = new Date();
  const monthStart = ymd(new Date(now.getFullYear(), now.getMonth(), 1));
  const todayTotal = DB.expenses.filter(e=>e.date===today).reduce((a,e)=>a+e.amount,0);
  const monthExp = DB.expenses.filter(e=>e.date>=monthStart);
  const monthTotal = monthExp.reduce((a,e)=>a+e.amount,0);
  const allTotal = DB.expenses.reduce((a,e)=>a+e.amount,0);
  const byMonth = {}, byAll = {};
  DB.expenses.forEach(e => byAll[e.category] = (byAll[e.category]||0)+e.amount);
  monthExp.forEach(e => byMonth[e.category] = (byMonth[e.category]||0)+e.amount);
  const accounts = DB.expenseCategories
    .map(c => ({ c, month: byMonth[c]||0, all: byAll[c]||0 }))
    .sort((a,b) => b.all - a.all);
  return `
    <div class="stat-grid">
      <div class="stat accent"><div class="k">Spent today</div><div class="v small">${money(todayTotal)}</div></div>
      <div class="stat"><div class="k">This month</div><div class="v small">${money(monthTotal)}</div></div>
    </div>
    <div class="two-col">
      <div class="card"><h3>Expense accounts <button class="btn ghost sm" id="addCat" style="margin-left:auto">+ Account</button></h3>
        ${table([
          { h:'Account', render:a=>`<b>${esc(a.c)}</b>` },
          { h:'This month', num:true, render:a=>money(a.month) },
          { h:'All time', num:true, render:a=>money(a.all) },
          { h:'Share', num:true, render:a=>(allTotal? (a.all/allTotal*100).toFixed(0):'0')+'%' },
          { h:'', render:a=>`<button class="btn ghost sm" data-del-cat="${esc(a.c)}">Delete</button>` }
        ], accounts, 'No accounts yet.')}
      </div>
      <div class="card"><h3>Expense log
          <div class="row no-print" style="align-items:flex-end;margin:0 0 0 auto;gap:8px">
            <div class="field" style="margin-bottom:0"><label>📅 From</label><input type="date" id="expFrom" value="${esc(EXP_FROM)}"></div>
            <div class="field" style="margin-bottom:0"><label>📅 To</label><input type="date" id="expTo" value="${esc(EXP_TO)}"></div>
            <div style="flex:0"><button class="btn sm" id="expGen">Generate</button></div>
            <div style="flex:0"><button class="btn ghost sm" id="expAll">All time</button></div>
            <div style="flex:0"><button class="btn sm" id="addExp">+ Add expense</button></div>
          </div></h3>
        <div id="expLogList"></div>
      </div>
    </div>`;
};
/* Render the expense log, filtered to the chosen date range. Re-run whenever the
   range changes or an expense is added / deleted. */
function renderExpenseLog() {
  const rows = [...DB.expenses].filter(e => inRange(e.date, EXP_FROM, EXP_TO)).reverse();
  const total = rows.reduce((a, e) => a + e.amount, 0);
  const period = (EXP_FROM || EXP_TO) ? `${EXP_FROM || 'start'} → ${EXP_TO || 'today'}` : 'all time';
  const html = table([
    { h:'Date', k:'date' },
    { h:'Account', render:r=>`<span class="pill">${esc(r.category)}</span>` },
    { h:'Note', k:'note' },
    { h:'Paid from', render:r=>methodLabel(r.paidFrom) },
    { h:'Amount', num:true, render:r=>money(r.amount) },
    { h:'', render:r=>`<button class="btn ghost sm" data-del-exp="${esc(r.id)}">Delete</button>` }
  ], rows, 'No expenses in this date range.', {limit:LOG_LIMIT})
    + `<div class="flex between" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
         <b>${esc(period)} · ${rows.length} expense${rows.length===1?'':'s'}</b>
         <b>Total <span class="neg">${money(total)}</span></b></div>`;
  const box = $('#expLogList'); if (box) { box.innerHTML = html; bindExpenseDelete(); }
}
function bindExpenses() {
  $('#addExp').onclick = () => formModal('Add expense','', [
    { name:'category', label:'Account', type:'select', options:DB.expenseCategories },
    { name:'amount', label:'Amount', type:'number', step:'0.01', required:true },
    { name:'paidFrom', label:'Paid from', type:'select', options:paySpendOptions() },
    { name:'note', label:'Note', type:'text' }
  ], async v => { const lgId = applySpend(v.paidFrom, v.amount, 'Expense · '+v.category, v.note||'', 'expense');
    DB.expenses.push({ id:uid('ex'), ...stamp(), category:v.category, amount:v.amount, note:v.note||'', paidFrom:v.paidFrom, ledgerId:lgId });
    if (!(await save())) return false; toast('Expense added','ok'); render(); });
  $('#addCat').onclick = () => formModal('Add expense account','e.g. Water, Employee, Generator', [
    { name:'name', label:'Account name', type:'text', required:true }
  ], async v => { if(!DB.expenseCategories.includes(v.name)) DB.expenseCategories.push(v.name); if (!(await save())) return false; toast('Account added','ok'); render(); });
  $('#expFrom').onchange = (e) => { EXP_FROM = e.target.value; };
  $('#expTo').onchange   = (e) => { EXP_TO   = e.target.value; };
  $('#expGen').onclick   = renderExpenseLog;
  $('#expAll').onclick    = () => { EXP_FROM=''; EXP_TO=''; $('#expFrom').value=''; $('#expTo').value=''; renderExpenseLog(); };
  $$('[data-del-cat]').forEach(b => b.onclick = () => {
    const cat = b.dataset.delCat;
    const used = DB.expenses.filter(e => e.category === cat).length;
    const sub = used
      ? `“${cat}” has ${used} expense${used>1?'s':''} logged. Deleting only removes the account from the list — those logged expenses are kept for your reports.`
      : `Remove the expense account “${cat}”?`;
    confirmModal('Delete expense account?', sub, async () => {
      DB.expenseCategories = DB.expenseCategories.filter(c => c !== cat);
      if (!(await save())) return false; toast('Account deleted','ok'); render();
    }, 'Delete');
  });
  renderExpenseLog();
}
/* Wire the Delete buttons on the (re-renderable) expense log. */
function bindExpenseDelete() {
  $$('[data-del-exp]').forEach(b => b.onclick = () => {
    const exp = DB.expenses.find(e => e.id === b.dataset.delExp);
    if (!exp) return;
    const restores = exp.paidFrom === 'cash' || (exp.paidFrom||'').startsWith('bank:');
    const back = exp.paidFrom === 'cash' ? 'cash in hand'
      : (exp.paidFrom||'').startsWith('bank:') ? methodLabel(exp.paidFrom) : null;
    const sub = restores
      ? `This removes the “${exp.category}” expense of ${money(exp.amount)} and adds ${money(exp.amount)} back to ${back}. Enter the password to confirm.`
      : `This removes the “${exp.category}” expense of ${money(exp.amount)} (paid from “Other”, so no tracked balance changes). Enter the password to confirm.`;
    formModal('Remove expense?', sub, [
      { name:'pw', label:'Password', type:'password', required:true, col:'1 / span 2' }
    ], async v => {
      if (v.pw !== '6310') { toast('Wrong password','bad'); return false; }
      // Undo the exact cash/bank movement this expense posted, so the derived
      // cash in hand / bank balance goes back up by the same amount.
      const before = DB.ledger.length;
      if (exp.ledgerId) DB.ledger = DB.ledger.filter(l => l.id !== exp.ledgerId);
      if (DB.ledger.length === before && restores) {
        // Legacy expense with no stored ledger link: match the original row.
        const acct = exp.paidFrom === 'cash' ? 'cash' : exp.paidFrom.slice(5);
        const i = DB.ledger.findIndex(l => l.refType === 'expense' && l.dir === 'out'
          && l.account === acct && l.amount === exp.amount && l.category === 'Expense · ' + exp.category);
        if (i >= 0) DB.ledger.splice(i, 1);
        else applyIncome(exp.paidFrom, exp.amount, 'Expense reversal · ' + exp.category, exp.note || '', 'expense-reversal');
      }
      DB.expenses = DB.expenses.filter(e => e.id !== exp.id);
      if (!(await save())) return false; toast('Expense removed','ok'); render();
    }, 'Remove expense');
  });
}

/* ---------------- OTHER INCOME ---------------- */
SUB.income = () => 'Scrap, miscellaneous and other income accounts';
let INC_FROM = '', INC_TO = '';   // income-log date filter
VIEWS.income = () => {
  return `
    <div class="flex between" style="margin-bottom:16px">
      <div></div>
      <div class="flex"><button class="btn" id="addInc">Add income</button><button class="btn ghost" id="addIncCat">Add account</button></div>
    </div>
    <div class="flex between" style="align-items:baseline;margin-bottom:8px">
      <h3 style="margin:0">Income by account</h3>
      <span class="tag muted" id="incCardsPeriod"></span>
    </div>
    <div class="stat-grid" id="incCatCards"></div>
    <div class="card"><h3>Income log
        <div class="row no-print" style="align-items:flex-end;margin:0 0 0 auto;gap:8px">
          <div class="field" style="margin-bottom:0"><label>📅 From</label><input type="date" id="incFrom" value="${esc(INC_FROM)}"></div>
          <div class="field" style="margin-bottom:0"><label>📅 To</label><input type="date" id="incTo" value="${esc(INC_TO)}"></div>
          <div style="flex:0"><button class="btn sm" id="incGen">Generate</button></div>
          <div style="flex:0"><button class="btn ghost sm" id="incAll">All time</button></div>
        </div></h3>
      <div id="incLogList"></div>
    </div>`;
};
/* Render the income log, filtered to the chosen date range. */
function renderIncomeLog() {
  const rows = [...DB.otherIncome].filter(e => inRange(e.date, INC_FROM, INC_TO)).reverse();
  const total = rows.reduce((a, e) => a + e.amount, 0);
  const period = (INC_FROM || INC_TO) ? `${INC_FROM || 'start'} → ${INC_TO || 'today'}` : 'all time';
  const html = table([
    { h:'Date', k:'date' },
    { h:'Account', render:r=>`<span class="pill">${esc(r.category)}</span>` },
    { h:'Note', k:'note' },
    { h:'Received as', render:r=>methodLabel(r.into) },
    { h:'Amount', num:true, render:r=>money(r.amount) }
  ], rows, 'No income in this date range.', {limit:LOG_LIMIT})
    + `<div class="flex between" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
         <b>${esc(period)} · ${rows.length} entr${rows.length===1?'y':'ies'}</b>
         <b>Total <span class="pos">${money(total)}</span></b></div>`;
  const box = $('#incLogList'); if (box) box.innerHTML = html;
}
/* Render the per-account income cards for the chosen date range, so each account
   shows the income earned in that range instead of its all-time total. */
function renderIncomeCards() {
  const byCat = {};
  DB.otherIncome.filter(e => inRange(e.date, INC_FROM, INC_TO))
    .forEach(e => byCat[e.category] = (byCat[e.category] || 0) + e.amount);
  const cards = DB.incomeCategories.map(c =>
    `<div class="stat good"><div class="k">${esc(c)}</div><div class="v small">${money(byCat[c]||0)}</div><button class="btn ghost sm" data-del-inccat="${esc(c)}" style="margin-top:6px">Delete account</button></div>`).join('');
  const box = $('#incCatCards'); if (box) box.innerHTML = cards || '<div class="muted">No accounts.</div>';
  const period = (INC_FROM || INC_TO) ? `${INC_FROM || 'start'} → ${INC_TO || 'today'}` : 'all time';
  const lbl = $('#incCardsPeriod'); if (lbl) lbl.textContent = period;
  bindIncCatDelete();
}
/* Wire the per-account "Delete account" buttons. Rebound every time the cards
   are re-rendered (e.g. after a date-range change). */
function bindIncCatDelete() {
  $$('[data-del-inccat]').forEach(b => b.onclick = () => {
    const cat = b.dataset.delInccat;
    const used = DB.otherIncome.filter(e => e.category === cat).length;
    const sub = used
      ? `“${cat}” has ${used} income entr${used>1?'ies':'y'} logged. Deleting only removes the account from the list — those logged entries are kept for your reports.`
      : `Remove the income account “${cat}”?`;
    confirmModal('Delete income account?', sub, async () => {
      DB.incomeCategories = DB.incomeCategories.filter(c => c !== cat);
      if (!(await save())) return false; toast('Account deleted','ok'); render();
    }, 'Delete');
  });
}
function bindIncome() {
  $('#addInc').onclick = () => formModal('Add other income','', [
    { name:'category', label:'Account', type:'select', options:DB.incomeCategories },
    { name:'amount', label:'Amount', type:'number', step:'0.01', required:true },
    { name:'into', label:'Received as', type:'select', options:payInOptions(false) },
    { name:'note', label:'Note', type:'text' }
  ], async v => { DB.otherIncome.push({ id:uid('in'), ...stamp(), category:v.category, amount:v.amount, note:v.note||'', into:v.into });
    applyIncome(v.into, v.amount, 'Other income · '+v.category, v.note||'', 'income'); if (!(await save())) return false; toast('Income added','ok'); render(); });
  $('#addIncCat').onclick = () => formModal('Add income account','', [
    { name:'name', label:'Account name', type:'text', required:true }
  ], async v => { if(!DB.incomeCategories.includes(v.name)) DB.incomeCategories.push(v.name); if (!(await save())) return false; toast('Account added','ok'); render(); });
  $('#incFrom').onchange = (e) => { INC_FROM = e.target.value; };
  $('#incTo').onchange   = (e) => { INC_TO   = e.target.value; };
  const genIncome = () => { renderIncomeCards(); renderIncomeLog(); };
  $('#incGen').onclick   = genIncome;
  $('#incAll').onclick    = () => { INC_FROM=''; INC_TO=''; $('#incFrom').value=''; $('#incTo').value=''; genIncome(); };
  renderIncomeCards();
  renderIncomeLog();
}

/* ---------------- BANKS & CASH ---------------- */
let BANK_FROM = '', BANK_TO = '';
const bankAccountName = (acc) => acc === 'cash' ? 'Cash in hand' : (bank(acc)?.name || acc);
/* A money movement's detail line — category, optional reference, and the note
   typed when it was made (so transfer / deposit notes are visible here). */
const ledgerDetail = (r) => esc((r.category||'') + (r.ref?(' · '+r.ref):'') + (r.note?(' · '+r.note):''));
SUB.banks = () => 'Cash in hand, bank balances, and money movements';
VIEWS.banks = () => {
  return `
    <div class="stat-grid">
      <div class="stat ${cashInHand() < 0 ? 'bad' : 'good'}"><div class="k">Cash in hand</div><div class="v small">${money(cashInHand())}</div></div>
      <div class="stat accent owner-only"><div class="k">Total in banks</div><div class="v small">${money(banksTotal())}</div></div>
      <div class="stat ${workshopCashTotal() < 0 ? 'bad' : 'accent'}"><div class="k">Workshop cash to deposit</div><div class="v small">${money(workshopCashTotal())}</div></div>
    </div>
    <div class="flex between" style="margin-bottom:14px">
      <div></div>
      <div class="flex" style="flex-wrap:wrap;gap:8px">
        <button class="btn" id="addCashBtn">+ Add cash to hand</button>
        <button class="btn" id="addToBankBtn">+ Add cash to a bank</button>
        <button class="btn ghost" id="transferBtn">Transfer cash → bank</button>
        <button class="btn ghost owner-only" id="bankTransferBtn">Transfer bank → bank</button>
        <button class="btn ghost" id="cashOutBtn">Take cash out of business</button>
        <button class="btn ghost owner-only" id="addBank">Add bank account</button>
      </div>
    </div>
    <div class="card" style="margin-bottom:18px">
      <h3>🔧 Workshop cash in hand</h3>
      ${table([
        { h:'Counter', render:r=>`${r.icon} <b>${esc(r.title)}</b>` },
        { h:'Income', num:true, render:r=>`<span class="pos">${money(r.inc)}</span>` },
        { h:'Expense', num:true, render:r=>`<span class="neg">${money(r.exp)}</span>` },
        { h:'Already moved', num:true, render:r=>money(r.settled) },
        { h:'Cash available', num:true, render:r=>`<b class="${r.avail<0?'neg':'pos'}">${money(r.avail)}</b>` },
        { h:'', render:r=>r.avail>0.0001?`<button class="btn sm" data-counter-settle="${r.id}">Move to cash / bank</button>`:'<span class="muted">—</span>' }
      ], counterCashRows(), 'No workshop counters.')}
      <div class="flex between" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
        <b>Total workshop cash available</b>
        <b class="${workshopCashTotal()<0?'neg':'pos'}">${money(workshopCashTotal())}</b>
      </div>
    </div>
    <div class="card" style="margin-bottom:18px"><h3>Bank accounts</h3>
      ${table([
        { h:'Account', render:b=>`<b>${esc(b.name)}</b>${b.id===franchiseBankId()?' <span class="tag" title="Fuel purchases default to this bank">⛽ Franchise</span>':''}` },
        { h:'Note', k:'note' },
        // Balances and account admin are owner-only — an employee never sees how
        // much is in the banks, nor can they edit/delete an account or open a
        // statement (which would reveal the running balance).
        ...(isOwner() ? [
          { h:'Opening', num:true, render:b=>money(b.opening||0) },
          { h:'Current balance', num:true, render:b=>`<b>${money(bankBalance(b.id))}</b>` },
          { h:'', render:b=>`${b.id===franchiseBankId()?'':`<button class="btn ghost sm" data-franchise="${b.id}">Set as franchise</button>`}
                            <button class="btn ghost sm" data-stmt="${b.id}">Statement</button>
                            <button class="btn ghost sm" data-edit-bank="${b.id}">Edit</button>
                            <button class="btn ghost sm danger" data-del-bank="${b.id}">Delete</button>` }
        ] : [])
      ], DB.bankAccounts, 'Add a bank account to track money kept in the bank.')}
    </div>
    <div class="card">
      <h3>Money movements <span class="tag muted">cash &amp; all banks</span></h3>
      <div class="row no-print" style="align-items:flex-end;margin-bottom:6px">
        <div class="field" style="margin-bottom:0"><label>📅 From</label><input type="date" id="bankFrom" value="${esc(BANK_FROM)}"></div>
        <div class="field" style="margin-bottom:0"><label>📅 To</label><input type="date" id="bankTo" value="${esc(BANK_TO)}"></div>
        <div style="flex:0"><button class="btn" id="bankGen">Generate</button></div>
        <div style="flex:0"><button class="btn ghost" id="bankAll">All time</button></div>
      </div>
      <div id="bankMoveList"></div>
    </div>`;
};
/* The money movements that were added by hand on this screen (add cash, add to a
   bank, transfer, take cash out). Only these can be deleted here — sales,
   expenses and purchases must be removed from their own screens so their records
   stay in step. */
const MANUAL_LEDGER = new Set(['cashadd', 'drawing', 'transfer']);
/* Render the money-movements list, filtered to the chosen date range. */
function renderBankMovements() {
  const rows = [...DB.ledger].filter(l => inRange(l.date, BANK_FROM, BANK_TO)).reverse();
  const ins  = rows.filter(r => r.dir === 'in').reduce((a, r) => a + r.amount, 0);
  const outs = rows.filter(r => r.dir === 'out').reduce((a, r) => a + r.amount, 0);
  const period = (BANK_FROM || BANK_TO) ? `${BANK_FROM || 'start'} → ${BANK_TO || 'today'}` : 'all time';
  const html = table([
    { h:'Date', k:'date' }, { h:'Time', k:'time' },
    { h:'Account', render:r=>bankAccountName(r.account) },
    { h:'Detail', render:r=>ledgerDetail(r) },
    { h:'In', num:true, render:r=>r.dir==='in'?`<span class="pos">${money(r.amount)}</span>`:'' },
    { h:'Out', num:true, render:r=>r.dir==='out'?`<span class="neg">${money(r.amount)}</span>`:'' },
    { h:'', render:r=> MANUAL_LEDGER.has(r.refType)
        ? `<button class="btn ghost sm danger" data-bankdel="${r.id}">Delete</button>`
        : '<span class="muted" title="Added from a sale, expense or purchase — delete it from that screen">—</span>' }
  ], rows, 'No money movements in this date range.', {limit:LOG_LIMIT})
    + `<div class="flex between" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
         <b>${esc(period)} · ${rows.length} movements</b>
         <b>In <span class="pos">${money(ins)}</span> · Out <span class="neg">${money(outs)}</span></b></div>`;
  const list = $('#bankMoveList'); if (list) { list.innerHTML = html; bindBankMoveDelete(); }
}
/* Remove a hand-added money movement. A transfer has two legs (an "out" and an
   "in"); both are removed so balances stay correct. */
async function deleteBankMovement(id) {
  const e = DB.ledger.find(l => l.id === id);
  if (!e) return;
  const remove = new Set([id]);
  if (e.refType === 'transfer') {
    if (e.grp) {
      DB.ledger.filter(l => l.grp === e.grp).forEach(l => remove.add(l.id));
    } else {
      // Legacy transfer with no group tag: pair it with its opposite leg.
      const sib = DB.ledger
        .filter(l => l.id !== id && l.refType === 'transfer' && l.dir !== e.dir
                  && l.amount === e.amount && (l.note || '') === (e.note || ''))
        .sort((a, b) => Math.abs(a.ts - e.ts) - Math.abs(b.ts - e.ts))[0];
      if (sib) remove.add(sib.id);
    }
  }
  DB.ledger = DB.ledger.filter(l => !remove.has(l.id));
  if (!(await save())) return false;
}
/* Wire the Delete buttons on the money-movements list (each asks for the key). */
function bindBankMoveDelete() {
  $$('[data-bankdel]').forEach(b => b.onclick = () => {
    const e = DB.ledger.find(l => l.id === b.dataset.bankdel);
    if (!e) return;
    const sub = e.refType === 'transfer'
      ? `This deletes the transfer of ${money(e.amount)} on ${e.date} (both sides), putting the money back where it was. Enter the security key — this cannot be undone.`
      : `This deletes “${esc(e.category || 'this movement')}” of ${money(e.amount)} on ${e.date} and reverses its effect on your cash / bank balance. Enter the security key — this cannot be undone.`;
    requirePassword(async () => {
      if (await deleteBankMovement(e.id) === false) return false;
      toast('Movement deleted', 'ok');
      render();
    }, 'Delete this movement?', sub);
  });
}
function bindBanks() {
  $('#addBank').onclick = () => formModal('Add bank account','', [
    { name:'name', label:'Account name (e.g. Meezan Bank)', type:'text', required:true },
    { name:'opening', label:'Opening balance', type:'number', step:'0.01' },
    { name:'note', label:'Note (branch / account no.)', type:'text' }
  ], async v => { DB.bankAccounts.push({ id:uid('bk'), name:v.name, opening:v.opening||0, note:v.note||'' }); if (!(await save())) return false; toast('Bank account added','ok'); render(); });

  $$('[data-edit-bank]').forEach(b => b.onclick = () => {
    const acc = bank(b.dataset.editBank);
    formModal(`Edit ${acc.name}`, 'Opening balance is the starting figure; movements are added on top.', [
      { name:'name', label:'Account name', type:'text', value:acc.name, required:true },
      { name:'opening', label:'Opening balance', type:'number', step:'0.01', value:acc.opening||0 },
      { name:'note', label:'Note', type:'text', value:acc.note||'' }
    ], async v => { Object.assign(acc, { name:v.name, opening:v.opening||0, note:v.note||'' }); if (!(await save())) return false; toast('Updated','ok'); render(); });
  });

  $$('[data-franchise]').forEach(b => b.onclick = async () => {
    DB.settings.franchiseBank = b.dataset.franchise;
    if (!(await save())) return false; toast(`${bank(b.dataset.franchise)?.name} set as franchise account`, 'ok'); render();
  });

  /* Delete a bank account — protected by the security key. Its money movements
     are removed with it, so the bank's balance no longer counts anywhere. */
  $$('[data-del-bank]').forEach(b => b.onclick = () => {
    const acc = bank(b.dataset.delBank);
    if (!acc) return;
    const moves = DB.ledger.filter(l => l.account === acc.id).length;
    const bal = bankBalance(acc.id);
    requirePassword(() => {
      const warn = moves
        ? `“${acc.name}” has ${moves} money movement${moves>1?'s':''} and a current balance of ${money(bal)}. Deleting removes the account and all of those movements from the books — this cannot be undone.`
        : `Remove the bank account “${acc.name}”? This cannot be undone.`;
      confirmModal('Delete bank account?', warn, async () => {
        DB.ledger = DB.ledger.filter(l => l.account !== acc.id);
        DB.bankAccounts = DB.bankAccounts.filter(x => x.id !== acc.id);
        if (DB.settings.franchiseBank === acc.id) DB.settings.franchiseBank = DB.bankAccounts[0]?.id || null;
        if (!(await save())) return false; toast('Bank account deleted', 'ok'); render();
      }, 'Delete');
    }, `Delete bank · ${acc.name}`, 'Enter the security key to delete this bank account.');
  });

  $$('[data-stmt]').forEach(b => b.onclick = () => openStatement(b.dataset.stmt));
  $$('[data-counter-settle]').forEach(b => b.onclick = () => openCounterSettle(b.dataset.counterSettle));
  $('#addCashBtn').onclick = openAddCash;
  $('#addToBankBtn').onclick = openAddToBank;
  $('#transferBtn').onclick = openTransfer;
  $('#bankTransferBtn').onclick = openBankTransfer;
  $('#cashOutBtn').onclick = openCashOut;

  // Money-movements date filter.
  $('#bankFrom').onchange = (e) => { BANK_FROM = e.target.value; };
  $('#bankTo').onchange   = (e) => { BANK_TO   = e.target.value; };
  $('#bankGen').onclick   = renderBankMovements;
  $('#bankAll').onclick    = () => { BANK_FROM = ''; BANK_TO = ''; $('#bankFrom').value=''; $('#bankTo').value=''; renderBankMovements(); };
  renderBankMovements();
}
function openStatement(accId) {
  // A bank statement reveals the running balance — owner only.
  if (accId !== 'cash' && !isOwner()) { toast('Switch to Owner mode to view a bank statement', 'bad'); return; }
  const isCash = accId === 'cash';
  const acc = isCash ? { name:'Cash in hand', opening:0 } : bank(accId);
  const rows = DB.ledger.filter(l => isCash ? isCashDrawer(l) : l.account === accId).sort((a,b)=>a.ts-b.ts);
  let run = isCash ? 0 : (acc.opening||0);
  const withBal = rows.map(r => { run += (r.dir==='in'?r.amount:-r.amount); return { ...r, bal:+run.toFixed(2) }; });
  $('#modal').innerHTML = `
    <h2>${esc(acc.name)} · statement</h2>
    <div class="modal-sub">Opening ${money(acc.opening||0)} · Current ${money(isCash?cashInHand():bankBalance(accId))}</div>
    ${table([
      { h:'Date', k:'date' },
      { h:'Detail', render:r=>ledgerDetail(r) },
      { h:'In', num:true, render:r=>r.dir==='in'?money(r.amount):'' },
      { h:'Out', num:true, render:r=>r.dir==='out'?money(r.amount):'' },
      { h:'Balance', num:true, render:r=>money(r.bal) }
    ], withBal, 'No movements on this account.')}
    <div class="modal-actions"><button class="btn" id="mCancel">Close</button></div>`;
  $('#modalWrap').classList.remove('hidden');
  $('#mCancel').onclick = closeModal;
}
function openTransfer() {
  if (!DB.bankAccounts.length) { toast('Add a bank account first', 'bad'); return; }
  formModal('Transfer cash → bank', `Cash in hand: ${money(cashInHand())}. The amount you keep stays as cash for the next day.`, [
    { name:'amount', label:'Amount to move to bank', type:'number', step:'0.01', required:true },
    { name:'toBank', label:'Into bank account', type:'select', options:DB.bankAccounts.map(b=>({value:b.id,label:b.name})) },
    { name:'note', label:'Note', type:'text' }
  ], async v => {
    if (v.amount <= 0) { toast('Enter an amount', 'bad'); return false; }
    if (v.amount > cashInHand()) { toast('Amount is more than the cash in hand', 'bad'); return false; }
    const grp = uid('grp');
    postLedger({ account:'cash', dir:'out', amount:v.amount, category:'Transfer to '+(bank(v.toBank)?.name||'bank'), note:v.note, refType:'transfer', grp });
    postLedger({ account:v.toBank, dir:'in', amount:v.amount, category:'Transfer from cash', note:v.note, refType:'transfer', grp });
    DB.transfers.push({ id:uid('tr'), ...stamp(), amount:v.amount, toBank:v.toBank, note:v.note||'' });
    if (!(await save())) return false; toast(`Moved ${money(v.amount)} to ${bank(v.toBank)?.name}`, 'ok'); render();
  });
}
/* Move a workshop counter's earned cash (income − expenses, still outside the
   books) into the cash drawer or a bank. Posts one tagged cash/bank "in"; the
   counter's "available" then drops by the same amount, so it can never be moved
   twice. Raises cash in hand (or the chosen bank) by the amount moved. */
function openCounterSettle(id) {
  const c = COUNTERS[id];
  const avail = counterAvailable(id);
  if (avail <= 0) { toast(`No ${c.title} cash available to move`, 'bad'); return; }
  const dest = [{ value:'cash', label:'Cash in hand' },
                ...DB.bankAccounts.map(b => ({ value:'bank:'+b.id, label:'Bank · '+b.name }))];
  formModal(`Move ${c.title} cash`,
    `${c.title} has ${money(avail)} of cash (income after its own expenses) not yet in your books. Put it into the cash drawer or send it to a bank.`, [
    { name:'amount', label:'Amount to move', type:'number', step:'0.01', value:avail, required:true },
    { name:'dest',   label:'Move into', type:'select', options:dest },
    { name:'note',   label:'Note (optional)', type:'text' }
  ], async v => {
    if (v.amount <= 0) { toast('Enter an amount', 'bad'); return false; }
    if (v.amount > counterAvailable(id) + 0.0001) { toast(`Amount is more than the available ${c.title} cash`, 'bad'); return false; }
    const acct = v.dest === 'cash' ? 'cash' : v.dest.slice(5);
    const where = v.dest === 'cash' ? 'cash in hand' : (bank(acct)?.name || 'bank');
    postLedger({ account:acct, dir:'in', amount:v.amount, category:`${c.title} cash`,
                 note:v.note||'', refType:'countercash', counter:id });
    if (!(await save())) return false; toast(`Moved ${money(v.amount)} from ${c.title} to ${where}`, 'ok'); render();
  });
}
/* Add cash straight into the drawer (e.g. owner puts money in, or an untracked
   cash receipt). Raises cash in hand. */
function openAddCash() {
  formModal('Add cash to hand', `Cash in hand: ${money(cashInHand())}. This adds money to the cash drawer, raising your cash in hand.`, [
    { name:'amount', label:'Amount to add', type:'number', step:'0.01', required:true },
    { name:'note', label:'Reason / note', type:'text' }
  ], async v => {
    if (v.amount <= 0) { toast('Enter an amount', 'bad'); return false; }
    postLedger({ account:'cash', dir:'in', amount:v.amount, category:'Cash added to hand', note:v.note||'', refType:'cashadd' });
    if (!(await save())) return false; toast(`Added ${money(v.amount)} to cash in hand`, 'ok'); render();
  });
}
/* Add money straight into a bank account (e.g. an external deposit not coming
   from the cash drawer). Raises that bank's balance. */
function openAddToBank() {
  if (!DB.bankAccounts.length) { toast('Add a bank account first', 'bad'); return; }
  formModal('Add cash to a bank', 'This adds money directly into the chosen bank account (e.g. a deposit from outside the drawer). Cash in hand is not affected.', [
    { name:'amount', label:'Amount to add', type:'number', step:'0.01', required:true },
    { name:'toBank', label:'Into bank account', type:'select', options:DB.bankAccounts.map(b=>({value:b.id,label:b.name})) },
    { name:'note', label:'Note', type:'text' }
  ], async v => {
    if (v.amount <= 0) { toast('Enter an amount', 'bad'); return false; }
    postLedger({ account:v.toBank, dir:'in', amount:v.amount, category:'Cash added to account', note:v.note||'', refType:'cashadd' });
    if (!(await save())) return false; toast(`Added ${money(v.amount)} to ${bank(v.toBank)?.name}`, 'ok'); render();
  });
}
/* Move money from one bank account to another. Posts an "out" on the source and
   an "in" on the destination, so overall money is unchanged. */
function openBankTransfer() {
  // Moving money between banks needs to see balances — owner only.
  if (!isOwner()) { toast('Switch to Owner mode to move money between banks', 'bad'); return; }
  if (DB.bankAccounts.length < 2) { toast('Add at least two bank accounts first', 'bad'); return; }
  const opts = DB.bankAccounts.map(b=>({value:b.id,label:`${b.name} · ${money(bankBalance(b.id))}`}));
  formModal('Transfer bank → bank', 'Move money between two bank accounts.', [
    { name:'fromBank', label:'From account', type:'select', options:opts },
    { name:'toBank', label:'Into account', type:'select', options:opts },
    { name:'amount', label:'Amount', type:'number', step:'0.01', required:true },
    { name:'note', label:'Note', type:'text' }
  ], async v => {
    if (v.amount <= 0) { toast('Enter an amount', 'bad'); return false; }
    if (v.fromBank === v.toBank) { toast('Pick two different accounts', 'bad'); return false; }
    if (v.amount > bankBalance(v.fromBank)) { toast('Amount is more than that account holds', 'bad'); return false; }
    const grp = uid('grp');
    postLedger({ account:v.fromBank, dir:'out', amount:v.amount, category:'Transfer to '+(bank(v.toBank)?.name||'bank'), note:v.note||'', refType:'transfer', grp });
    postLedger({ account:v.toBank, dir:'in', amount:v.amount, category:'Transfer from '+(bank(v.fromBank)?.name||'bank'), note:v.note||'', refType:'transfer', grp });
    if (!(await save())) return false; toast(`Moved ${money(v.amount)} · ${bank(v.fromBank)?.name} → ${bank(v.toBank)?.name}`, 'ok'); render();
  });
}
/* Take cash physically out of the business (owner withdrawal / drawing). This is
   not an expense — it just removes cash from the drawer. */
function openCashOut() {
  formModal('Take cash out of business', `Cash in hand: ${money(cashInHand())}. This removes cash from the business (e.g. owner withdrawal) — it is not an expense. Whatever you leave stays as cash for the next day.`, [
    { name:'amount', label:'Amount to take out', type:'number', step:'0.01', required:true },
    { name:'note', label:'Reason / note', type:'text' }
  ], async v => {
    if (v.amount <= 0) { toast('Enter an amount', 'bad'); return false; }
    if (v.amount > cashInHand()) { toast('Amount is more than the cash in hand', 'bad'); return false; }
    postLedger({ account:'cash', dir:'out', amount:v.amount, category:'Cash taken out of business', note:v.note||'', refType:'drawing' });
    DB.drawings.push({ id:uid('dw'), ...stamp(), amount:+Number(v.amount).toFixed(2), note:v.note||'' });
    if (!(await save())) return false; toast(`Took ${money(v.amount)} out of the business`, 'ok'); render();
  });
}

/* =========================================================================
   YEAR-END ARCHIVES
   To stop db.json growing forever (which slowly makes every save heavier), fully
   CLOSED years are moved out of the live book into archives\archive-YYYY.json.
   The live book keeps the current year AND the previous year, so back-dating and
   reconciliation are never blocked. Reports transparently pull archives back in
   when you pick an old date range.

   Correctness guarantee: tank stock and customer balances are stored as current
   values, so removing old rows never changes them. Cash-in-hand and bank balances
   are the only figures derived from full ledger history, so when we remove old
   ledger rows we inject ONE synthetic "opening balance" row per account that makes
   every balance identical to before. And a report that reaches into history is run
   over (all archives + live − synthetic openings), which reconstructs the ORIGINAL
   database exactly — so old reports read the same as they always did.
   ========================================================================= */
const ARCHIVE_FAMILIES = [
  ['fuelSales','date'], ['serviceSales','date'], ['oilSales','date'], ['airSales','date'],
  ['posSales','date'], ['otherIncome','date'], ['expenses','date'], ['purchases','date'],
  ['receipts','date'], ['creditSales','date'], ['supplierPayments','date'], ['ledger','date'], ['transfers','date'],
  ['drawings','date'], ['svcIncome','date'], ['svcExpense','date'], ['oilIncome','date'],
  ['oilExpense','date'], ['tyreIncome','date'], ['tyreExpense','date'], ['shifts','day']
];
let ARCHIVE_INDEX = [];   // years that have an archive file (from main)
let ARCHIVE_CACHE = {};   // year -> loaded archive payload (report reads)

/* Keep the current year AND the previous year live; archive anything older. */
function archiveCutoffYear() { return new Date().getFullYear() - 2; }
function liveStartDate() { return `${(DB.meta.archivedUpto || 0) + 1}-01-01`; }

function yearOf(row, key) {
  const v = row && row[key];
  if (!v) return null;
  const y = Number(String(v).slice(0, 4));
  return Number.isFinite(y) && y > 1900 ? y : null;
}
async function refreshArchiveIndex() {
  try { ARCHIVE_INDEX = (await window.api.listArchives()) || []; }
  catch { ARCHIVE_INDEX = []; }
}
/* Distinct closed years still sitting in the live book that are ready to archive. */
function pendingArchiveYears() {
  const cutoff = archiveCutoffYear();
  const years = new Set();
  for (const [fam, key] of ARCHIVE_FAMILIES) {
    const arr = DB[fam];
    if (!Array.isArray(arr)) continue;
    for (const row of arr) {
      if (fam === 'ledger' && row.refType === 'archopen') continue;  // skip synthetic openings
      const y = yearOf(row, key);
      if (y != null && y <= cutoff) years.add(y);
    }
  }
  return [...years].sort((a, b) => a - b);
}

/* Move every closed year (<= cutoff) out of the live book into archive files,
   preserving every balance exactly. Returns {moved, years}. */
function mergeArchiveRows(archived, live) {
  // A failed multi-file archive may already have written some years. Replaying it
  // or reporting across those files must count each transaction only once.
  const rows = new Map();
  for (const row of [...archived, ...live]) {
    const key = row.id != null ? 'id:' + row.id : 'row:' + JSON.stringify(row);
    rows.set(key, row);
  }
  return [...rows.values()];
}

async function runArchive({ silent = false } = {}) {
  if (PERSIST_BUSY) throw new Error('Please wait for the current save to finish.');
  PERSIST_BUSY = true;
  const original = DB;
  DB = structuredClone(original);
  try {
    const cutoff = archiveCutoffYear();
    // Balances we must reproduce exactly after the move.
    const targetCash = cashInHand();
    const targetBank = {};
    DB.bankAccounts.forEach(b => targetBank[b.id] = bankBalance(b.id));
    // A fresh single opening row will supersede any earlier synthetic ones.
    DB.ledger = DB.ledger.filter(l => l.refType !== 'archopen');

    // Supplier balances are stored as current figures, while their ledgers are
    // reconstructed from an opening payable + purchases - payments. Roll the net
    // effect of rows being archived into that opening so the live supplier ledger
    // keeps exactly the same balance after old years move out of db.json.
    DB.suppliers.forEach(s => {
      const oldCredit = DB.purchases
        .filter(p => p.supplierId === s.id && p.paidFrom === 'credit' && (yearOf(p, 'date') || 9999) <= cutoff)
        .reduce((a, p) => a + (p.total || 0), 0);
      const oldPaid = DB.supplierPayments
        .filter(p => p.supplierId === s.id && (yearOf(p, 'date') || 9999) <= cutoff)
        .reduce((a, p) => a + (p.amount || 0), 0);
      const net = +(oldCredit - oldPaid).toFixed(2);
      if (net) {
        s.opening = +((s.opening || 0) + net).toFixed(2);
        s.openingDate = `${cutoff}-12-31`;
        s.openingTs = new Date(`${cutoff}-12-31T23:59:59`).getTime();
      }
    });

    // Split each record family into "archive this year" vs "keep live".
    const byYear = {};
    let moved = 0;
    for (const [fam, key] of ARCHIVE_FAMILIES) {
      if (!Array.isArray(DB[fam])) continue;
      const keep = [];
      for (const row of DB[fam]) {
        const y = yearOf(row, key);
        if (y != null && y <= cutoff) {
          (byYear[y] || (byYear[y] = {}));
          (byYear[y][fam] || (byYear[y][fam] = []));
          byYear[y][fam].push(row);
          moved++;
        } else keep.push(row);
      }
      DB[fam] = keep;
    }
    const years = Object.keys(byYear).map(Number).sort((a, b) => a - b);

    // Re-inject one opening row per account so cash + every bank balance are unchanged.
    // Done ALWAYS (even on a no-op pass) so stripping the old anchors above can never
    // leave a balance short.
    const anchorDate = `${cutoff}-12-31`;
    const addAnchor = (account, net) => {
      net = +Number(net || 0).toFixed(2);
      if (!net) return;
      DB.ledger.push({ id: uid('lg'), date: anchorDate, ts: Date.now(), time: '00:00',
        account, dir: net >= 0 ? 'in' : 'out', amount: Math.abs(net),
        category: 'Opening balance (archived years)', note: '', ref: '', refType: 'archopen' });
    };
    addAnchor('cash', targetCash - cashInHand());
    DB.bankAccounts.forEach(b => addAnchor(b.id, targetBank[b.id] - bankBalance(b.id)));

    if (!moved) { DB = original; return { moved: 0, years: [] }; }   // balances intact; nothing to persist

    const staged = DB;
    DB = original; // live screens keep the committed book until all writes succeed

    // Write each archived year (merging into any existing file for that year).
    for (const y of years) {
      const existing = await window.api.loadArchive(y);
      const payload = (existing && existing.families) ? existing : { meta: { year: y }, families: {} };
      for (const [fam] of ARCHIVE_FAMILIES) {
        const add = byYear[y][fam];
        if (add && add.length) payload.families[fam] = mergeArchiveRows(payload.families[fam] || [], add);
      }
      payload.meta = Object.assign({}, payload.meta, { year: y, archivedAt: new Date().toISOString() });
      const result = await window.api.writeArchive(y, payload);
      if (!result || result.ok !== true) throw new Error(result?.error || 'Archive write was not confirmed.');
    }

    staged.meta.archivedUpto = Math.max(cutoff, staged.meta.archivedUpto || 0);
    const committed = await window.api.saveDB(staged);
    if (!committed || committed.ok !== true) throw new Error(committed?.error || 'Archived live book was not saved.');
    DB = staged;
    ARCHIVE_CACHE = {};
    // Index refresh is informational; a failure cannot undo an already saved book.
    try { await refreshArchiveIndex(); } catch { /* retry on next refresh */ }
    if (!silent) toast(`Archived ${years.join(', ')} · ${nf(moved, 0)} records moved. Live data stays fast.`, 'ok');
    return { moved, years };
  } catch (err) {
    DB = original;
    ARCHIVE_CACHE = {};
    toast('Archive did not complete. Live records were kept. ' + err.message, 'bad');
    throw err;
  } finally {
    PERSIST_BUSY = false;
  }
}

/* Auto-archive on launch (Parent / standalone only — never on a Child, whose book
   is owned by the Parent). Silent, with a follow-up notification if it did work. */
async function maybeAutoArchive() {
  if (SYNC && SYNC.enabled && SYNC.role === 'child') return;
  if (!pendingArchiveYears().length) return;
  try {
    const res = await runArchive({ silent: true });
    if (res.moved) {
      setTimeout(() => toast(`Archived ${res.years.join(', ')} automatically — old years moved to the Reports archive; the app stays fast.`, 'ok'), 1400);
    }
  } catch (e) { /* archiving must never stop the app from starting */ }
}

/* ---- report-time reconstruction ---- */
function rangeReachesArchive(from, to) {
  if (!ARCHIVE_INDEX.length) return false;
  if (!from) return true;                 // "All time" / open start reaches history
  return from < liveStartDate();
}
async function loadArchivesUpTo(to) {
  const endYear = to ? Number(String(to).slice(0, 4)) : new Date().getFullYear();
  for (const y of ARCHIVE_INDEX) {
    if (y <= endYear && !ARCHIVE_CACHE[y]) {
      const a = await window.api.loadArchive(y);
      if (a && a.families) ARCHIVE_CACHE[y] = a;
    }
  }
}
/* Rebuild the ORIGINAL (un-archived) database for every family up to endYear:
   all archived rows + live rows, minus the synthetic opening rows. */
function buildMergedDB(to) {
  const endYear = to ? Number(String(to).slice(0, 4)) : Infinity;
  const merged = Object.assign({}, DB);
  for (const [fam] of ARCHIVE_FAMILIES) {
    let live = Array.isArray(DB[fam]) ? DB[fam] : [];
    if (fam === 'ledger') live = live.filter(l => l.refType !== 'archopen');
    let arch = [];
    for (const y of ARCHIVE_INDEX) {
      if (y <= endYear && ARCHIVE_CACHE[y] && ARCHIVE_CACHE[y].families[fam]) {
        arch = arch.concat(ARCHIVE_CACHE[y].families[fam]);
      }
    }
    merged[fam] = mergeArchiveRows(arch, live);
  }
  return merged;
}
/* Run fn with DB temporarily reconstructed to include the archives a range needs.
   When a range is fully inside the live period this is a no-op (fast path). */
async function withMergedDB(from, to, fn) {
  if (!rangeReachesArchive(from, to)) return fn();
  await loadArchivesUpTo(to);
  const live = DB;
  try { DB = buildMergedDB(to); return fn(); }
  finally { DB = live; }
}

/* ---------------- REPORTS ---------------- */
let REPORT_TYPE = 'pl';
const REPORT_TYPES = [
  { id:'universal', label:'📊 Universal report' },
  { id:'salerep', label:'🧾 Sale report' },
  { id:'pl',    label:'Profit & Loss' },
  { id:'daily', label:'Day-to-day sales' },
  { id:'cash',  label:'Daily cash book' },
  { id:'sales', label:'Sales by category' },
  { id:'fuel',  label:'Fuel by tank' },
  { id:'avg',   label:'Average sales' },
  { id:'variance', label:'Shift variance' },
  { id:'exp',   label:'Expenses' },
  { id:'bank',  label:'Bank ledger' },
  { id:'recv',  label:'Receivables' },
  { id:'pur',   label:'Purchases' }
];
SUB.reports = () => 'Pick a report and a date range — view, print, download PDF or CSV';
VIEWS.reports = () => {
  const now = new Date();
  const first = ymd(new Date(now.getFullYear(), now.getMonth(), 1));
  return `
    <div class="card no-print" style="margin-bottom:18px">
      <div class="chiprow">${REPORT_TYPES.map(t=>`<div class="chip ${t.id===REPORT_TYPE?'active':''}" data-rtype="${t.id}">${t.label}</div>`).join('')}</div>
      <div class="row" style="align-items:flex-end">
        <div class="field"><label>From</label><input type="date" id="rFrom" value="${first}"></div>
        <div class="field"><label>To</label><input type="date" id="rTo" value="${businessDate()}"></div>
        <div style="flex:0"><button class="btn" id="runReport">Generate</button></div>
        <div style="flex:0"><button class="btn ghost" id="pdfReport">⬇ Download PDF</button></div>
        <div style="flex:0"><button class="btn ghost" id="csvReport">Download CSV</button></div>
      </div>
      <div class="chiprow" style="margin-top:12px">
        <div class="chip" data-range="today">Today's shift</div>
        <div class="chip" data-range="week">Last 7 days</div>
        <div class="chip" data-range="month">This month</div>
        <div class="chip" data-range="all">All time</div>
        ${(() => {
          const yr = new Date().getFullYear();
          const years = [...new Set([...ARCHIVE_INDEX, yr - 1, yr])].sort((a, b) => b - a);
          return years.map(y => `<div class="chip" data-year="${y}">${y}</div>`).join('');
        })()}
      </div>
    </div>
    <div id="reportBody"></div>`;
};
function bindReports() {
  const from = () => $('#rFrom').value, to = () => $('#rTo').value;
  // The Universal report is heavy/full-page, so it never auto-renders: it waits
  // for an explicit "View report" click. Every other report renders live as
  // before (changing type / range refreshes it immediately).
  const run = () => {
    if (REPORT_TYPE === 'universal') { renderUniversalPrompt(); return; }
    renderReport(from(), to());
  };
  const view = () => {
    if (REPORT_TYPE === 'universal') renderUniversal(from(), to());
    else renderReport(from(), to());
  };
  $('#runReport').onclick = view;
  $('#pdfReport').onclick = () => reportPdf(from(), to());
  $('#csvReport').onclick = () => exportCSV(from(), to());
  $$('[data-rtype]').forEach(c => c.onclick = () => {
    REPORT_TYPE = c.dataset.rtype;
    $$('[data-rtype]').forEach(x => x.classList.toggle('active', x === c));
    run();
  });
  $$('[data-range]').forEach(c => c.onclick = () => {
    const now = new Date(); let from, to = businessDate();
    if (c.dataset.range==='today') from = to;
    else if (c.dataset.range==='week'){ const d=new Date(); d.setDate(d.getDate()-6); from=businessDate(d); }
    else if (c.dataset.range==='month'){ from=ymd(new Date(now.getFullYear(),now.getMonth(),1)); }
    else { from=''; to=''; }
    $('#rFrom').value=from; $('#rTo').value=to; run();
  });
  // Quick per-year chips (including archived years) — one click for a whole year.
  $$('[data-year]').forEach(c => c.onclick = () => {
    const y = c.dataset.year;
    $('#rFrom').value = `${y}-01-01`;
    $('#rTo').value   = `${y}-12-31`;
    run();
  });
  run();
}
function computeReport(from, to) {
  // Test-mode sales only moved the meter — exclude them from sales reporting.
  const fs   = DB.fuelSales.filter(s=>inRange(s.date,from,to) && !s.test);
  const svc  = DB.serviceSales.filter(s=>inRange(s.date,from,to));
  const oil  = DB.oilSales.filter(s=>inRange(s.date,from,to));
  const air  = DB.airSales.filter(s=>inRange(s.date,from,to));
  const pos  = DB.posSales.filter(s=>inRange(s.date,from,to));
  const inc  = DB.otherIncome.filter(s=>inRange(s.date,from,to));
  const exp  = DB.expenses.filter(s=>inRange(s.date,from,to));
  const shifts = DB.shifts.filter(s=>inRange(s.day,from,to));
  const pur  = DB.purchases.filter(s=>inRange(s.date,from,to));
  const rec  = DB.receipts.filter(s=>inRange(s.date,from,to));
  const crd  = DB.creditSales.filter(s=>inRange(s.date,from,to));
  const led  = DB.ledger.filter(s=>inRange(s.date,from,to));

  const fuelAmt = fs.reduce((a,s)=>a+s.amount,0);
  const fuelMargin = fs.reduce((a,s)=>a+s.margin,0);
  const variance = shifts.reduce((a,s)=>a+((s.totals&&s.totals.varVal)||0),0);
  const svcAmt = svc.reduce((a,s)=>a+s.amount,0);
  const svcProfit = svc.reduce((a,s)=>a+(s.amount-s.cost),0);
  const oilAmt = oil.reduce((a,s)=>a+s.total,0);
  const oilProfit = oil.reduce((a,s)=>a+s.profit,0);
  const airAmt = air.reduce((a,s)=>a+s.amount,0);
  const airProfit = airAmt;
  const posAmt = pos.reduce((a,s)=>a+s.total,0);
  const posProfit = pos.reduce((a,s)=>a+s.profit,0);

  const incByCat = {}; inc.forEach(i=>incByCat[i.category]=(incByCat[i.category]||0)+i.amount);
  const otherIncTotal = inc.reduce((a,i)=>a+i.amount,0);
  const expByCat = {}; exp.forEach(e=>expByCat[e.category]=(expByCat[e.category]||0)+e.amount);
  const expTotal = exp.reduce((a,e)=>a+e.amount,0);
  const purTotal = pur.reduce((a,p)=>a+p.total,0);
  const recTotal = rec.reduce((a,p)=>a+p.amount,0);

  const cashIn  = led.filter(l=>isCashDrawer(l)&&l.dir==='in').reduce((a,l)=>a+l.amount,0);
  const cashOut = led.filter(l=>isCashDrawer(l)&&l.dir==='out').reduce((a,l)=>a+l.amount,0);

  const turnover = fuelAmt + svcAmt + oilAmt + airAmt + posAmt;
  // Variance is recorded & reported only — it does NOT affect profit.
  const netProfit = fuelMargin + svcProfit + oilProfit + airProfit + posProfit + otherIncTotal - expTotal;

  return { from,to,fs,svc,oil,air,pos,inc,exp,shifts,pur,rec,crd,led,
    fuelAmt,fuelMargin,variance,svcAmt,svcProfit,oilAmt,oilProfit,airAmt,airProfit,posAmt,posProfit,
    incByCat,otherIncTotal,expByCat,expTotal,purTotal,recTotal,cashIn,cashOut,turnover,netProfit };
}
function renderReport(from, to) { withMergedDB(from, to, () => renderReportInner(from, to)); }
function renderReportInner(from, to) {
  const r = computeReport(from, to);
  const label = (from||'start') + ' → ' + (to||'today');
  const builders = { pl:reportPL, daily:reportDaily, cash:reportCash, sales:reportSales, fuel:reportFuel,
    avg:reportAverage, salerep:reportSale, variance:reportVariance, exp:reportExpenses, bank:reportBank, recv:reportRecv, pur:reportPurchases };
  const typeName = (REPORT_TYPES.find(t => t.id === REPORT_TYPE) || {}).label || 'Report';
  const header = `
    <div class="report-head">
      <div class="report-head-row">
        <div>
          <div class="rh-station">${esc(DB.settings.stationName || 'Kamar Mashani F/S')}</div>
          <div class="rh-sub">${esc(DB.settings.brand || '')} fuel station</div>
        </div>
        <div class="rh-right">
          <div class="rh-title">${esc(typeName)}</div>
          <div class="rh-sub">Period: ${esc(from || 'start')} to ${esc(to || 'today')}</div>
          <div class="rh-sub">Generated: ${esc(ymd(new Date()))} ${esc(hm(new Date()))}</div>
        </div>
      </div>
    </div>`;
  $('#reportBody').innerHTML = header + (builders[REPORT_TYPE] || reportPL)(r, label);
}

/* =========================================================================
   UNIVERSAL REPORT — a full, Excel-style day-by-day sheet. Every calendar day
   in the chosen range gets a row (newest at the top, going down to the From
   date). Each day shows fuel sold split into Petrol / V-Power / Diesel in both
   litres and rupees, the day's total sale, and the day's profit broken into
   fuel, service station, oil change and tyre shop — both gross and net (after
   that day's expenses). The footer adds everything up. It only renders when the
   user clicks "View report".
   ========================================================================= */

/* Decide the actual start/end dates. If the user left From/To empty we fall
   back to the earliest / latest dated record so "All time" still works. */
function universalRange(r, from, to) {
  let start = from, end = to;
  if (!start || !end) {
    const all = [];
    [r.fs, r.svc, r.oil, r.pos, r.air, r.inc, r.exp].forEach(a => a.forEach(x => x.date && all.push(x.date)));
    all.sort();
    if (!start) start = all[0] || businessDate();
    if (!end)   end   = all[all.length - 1] || businessDate();
  }
  if (start > end) { const t = start; start = end; end = t; }
  return [start, end];
}
/* List every calendar day from `end` down to `start` (descending). */
function eachDateDesc(start, end) {
  const out = [];
  const s = new Date(start + 'T00:00:00');
  let d = new Date(end + 'T00:00:00');
  let guard = 0;
  while (d >= s && guard++ < 4000) { out.push(ymd(d)); d.setDate(d.getDate() - 1); }
  return out;
}
function universalRows(r, from, to) {
  const [start, end] = universalRange(r, from, to);
  // Bucket every record by its date ONCE (O(n)) so each day is a fast lookup
  // instead of re-scanning the whole arrays for every day (which was
  // O(days × records) and got slow over multi-year ranges).
  const bucket = (arr, key = 'date') => {
    const m = new Map();
    for (const x of arr) { const k = x[key]; let g = m.get(k); if (!g) m.set(k, g = []); g.push(x); }
    return m;
  };
  const fsB = bucket(r.fs), svcB = bucket(r.svc), oilB = bucket(r.oil), posB = bucket(r.pos),
        airB = bucket(r.air), incB = bucket(r.inc), expB = bucket(r.exp), shB = bucket(r.shifts, 'day');
  const get = (m, d) => m.get(d) || [];
  const L = arr => arr.reduce((a, s) => a + s.litres, 0);
  const A = arr => arr.reduce((a, s) => a + s.amount, 0);
  return eachDateDesc(start, end).map(d => {
    const fsd = get(fsB, d);
    const pet = fsd.filter(s => s.fuel === 'petrol');
    const vp  = fsd.filter(s => s.fuel === 'v_power');
    const di  = fsd.filter(s => s.fuel === 'diesel');
    const petL = L(pet), petA = A(pet), vpL = L(vp), vpA = A(vp), diL = L(di), diA = A(di);
    const fuelMargin = fsd.reduce((a, s) => a + s.margin, 0);
    const svc  = get(svcB, d).reduce((a, s) => a + (s.amount - s.cost), 0);
    const oil  = get(oilB, d).reduce((a, s) => a + s.profit, 0);
    const tyre = get(posB, d).reduce((a, s) => a + s.profit, 0);
    const other = get(airB, d).reduce((a, s) => a + s.amount, 0)
                + get(incB, d).reduce((a, s) => a + s.amount, 0);
    const exp  = get(expB, d).reduce((a, s) => a + s.amount, 0);
    const gross = fuelMargin + svc + oil + tyre + other;
    // Stock & variance for the day — taken from the shift(s) closed that day.
    const sh = get(shB, d);
    const hasShift = sh.length > 0;
    const sumT = (key, fuel) => sh.reduce((a, s) => a + (s.tanks || [])
      .filter(t => !fuel || t.fuel === fuel)
      .reduce((b, t) => b + (t[key] || 0), 0), 0);
    const bookStock = hasShift ? +sumT('bookStock').toFixed(2) : null;
    const physStock = hasShift ? +sumT('physicalStock').toFixed(2) : null;
    const varStock  = hasShift ? +sumT('varianceL').toFixed(2) : null;
    // Book stock broken down by fuel.
    const bookPet = hasShift ? +sumT('bookStock', 'petrol').toFixed(2) : null;
    const bookVp  = hasShift ? +sumT('bookStock', 'v_power').toFixed(2) : null;
    const bookDi  = hasShift ? +sumT('bookStock', 'diesel').toFixed(2) : null;
    // Physical stock broken down by fuel.
    const physPet = hasShift ? +sumT('physicalStock', 'petrol').toFixed(2) : null;
    const physVp  = hasShift ? +sumT('physicalStock', 'v_power').toFixed(2) : null;
    const physDi  = hasShift ? +sumT('physicalStock', 'diesel').toFixed(2) : null;
    return {
      d, petL, petA, vpL, vpA, diL, diA,
      totL: petL + vpL + diL, totA: petA + vpA + diA,
      fuelMargin, svc, oil, tyre, other, exp, gross, net: gross - exp,
      bookStock, physStock, varStock, bookPet, bookVp, bookDi, physPet, physVp, physDi
    };
  });
}
/* Placeholder shown until the user explicitly asks to build the sheet. */
function renderUniversalPrompt() {
  $('#reportBody').innerHTML = `
    <div class="card no-print" style="text-align:center;padding:46px 20px">
      <div style="font-size:34px;line-height:1">📊</div>
      <h3 style="margin:10px 0 4px">Universal Report</h3>
      <p class="muted" style="max-width:520px;margin:0 auto 18px">
        A complete Excel-style sheet of every day in your selected date range — total sale
        and profit per day (Petrol, V-Power, Diesel, and profit by counter), with grand
        totals at the bottom. Set the <b>From</b> / <b>To</b> dates above, then build it.</p>
      <button class="btn" id="viewUniversal" style="font-size:15px;padding:12px 30px">📊 View Report</button>
    </div>`;
  $('#viewUniversal').onclick = () => renderUniversal($('#rFrom').value, $('#rTo').value);
}
function renderUniversal(from, to) { withMergedDB(from, to, () => renderUniversalInner(from, to)); }
function renderUniversalInner(from, to) {
  const r = computeReport(from, to);
  const [start, end] = universalRange(r, from, to);
  const rows = universalRows(r, from, to);
  const S = k => rows.reduce((a, x) => a + x[k], 0);
  const period = `${start} → ${end}`;
  const header = `
    <div class="report-head">
      <div class="report-head-row">
        <div>
          <div class="rh-station">${esc(DB.settings.stationName || 'Kamar Mashani F/S')}</div>
          <div class="rh-sub">${esc(DB.settings.brand || '')} fuel station</div>
        </div>
        <div class="rh-right">
          <div class="rh-title">Universal report</div>
          <div class="rh-sub">Period: ${esc(start)} to ${esc(end)}</div>
          <div class="rh-sub">Generated: ${esc(ymd(new Date()))} ${esc(hm(new Date()))}</div>
        </div>
      </div>
    </div>`;
  const num = (n) => nf(n);
  const moneyCell = (n) => nf(n, 0);
  const profitCell = (n) => `<span class="${n < 0 ? 'neg' : (n > 0 ? 'pos' : '')}">${nf(n, 0)}</span>`;
  // Stock/variance cells show a dash on days with no shift closing.
  const stockCell = (n) => n == null ? '—' : nf(n);
  const varCell   = (n) => n == null ? '—' : `<span class="${n < 0 ? 'neg' : (n > 0 ? 'pos' : '')}">${nf(n)}</span>`;
  const body = rows.map(x => `
    <tr>
      <td class="xl-date">${esc(x.d)}</td>
      <td class="num">${num(x.petL)}</td><td class="num">${moneyCell(x.petA)}</td>
      <td class="num">${num(x.vpL)}</td><td class="num">${moneyCell(x.vpA)}</td>
      <td class="num">${num(x.diL)}</td><td class="num">${moneyCell(x.diA)}</td>
      <td class="num xl-strong">${num(x.totL)}</td><td class="num xl-strong">${moneyCell(x.totA)}</td>
      <td class="num">${stockCell(x.bookPet)}</td>
      <td class="num">${stockCell(x.bookVp)}</td>
      <td class="num">${stockCell(x.bookDi)}</td>
      <td class="num xl-strong">${stockCell(x.bookStock)}</td>
      <td class="num">${stockCell(x.physPet)}</td>
      <td class="num">${stockCell(x.physVp)}</td>
      <td class="num">${stockCell(x.physDi)}</td>
      <td class="num xl-strong">${stockCell(x.physStock)}</td>
      <td class="num">${varCell(x.varStock)}</td>
      <td class="num">${moneyCell(x.fuelMargin)}</td>
      <td class="num">${moneyCell(x.other)}</td>
      <td class="num xl-strong">${profitCell(x.gross)}</td>
      <td class="num">${moneyCell(x.exp)}</td>
      <td class="num xl-strong">${profitCell(x.net)}</td>
    </tr>`).join('');
  const sheet = `
    <div class="card">
      <h3 style="margin-top:0">Day-by-day sheet <span class="tag muted">${esc(period)} · ${nf(rows.length, 0)} days</span></h3>
      <div class="excel-wrap">
        <table class="excel">
          <thead>
            <tr class="xl-group">
              <th rowspan="2" class="xl-date">Date</th>
              <th colspan="2">Petrol</th>
              <th colspan="2">V-Power</th>
              <th colspan="2">Diesel</th>
              <th colspan="2" class="xl-total">Total sale</th>
              <th colspan="4">Book stock (L)</th>
              <th colspan="4">Physical stock (L)</th>
              <th rowspan="2" class="num">Variance (L)</th>
              <th colspan="3" class="xl-profit">Profit (Rs)</th>
              <th rowspan="2">Expenses</th>
              <th rowspan="2" class="xl-profit">Day profit</th>
            </tr>
            <tr class="xl-sub">
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num xl-total">Litres</th><th class="num xl-total">Rs</th>
              <th class="num">Petrol</th><th class="num">V-Power</th><th class="num">Diesel</th><th class="num xl-total">Total</th>
              <th class="num">Petrol</th><th class="num">V-Power</th><th class="num">Diesel</th><th class="num xl-total">Total</th>
              <th class="num">Fuel</th><th class="num">Other</th><th class="num xl-profit">Gross</th>
            </tr>
          </thead>
          <tbody>${body || `<tr><td colspan="23" class="xl-empty">No days in this range.</td></tr>`}</tbody>
          <tfoot>
            <tr>
              <td class="xl-date">TOTAL</td>
              <td class="num">${num(S('petL'))}</td><td class="num">${moneyCell(S('petA'))}</td>
              <td class="num">${num(S('vpL'))}</td><td class="num">${moneyCell(S('vpA'))}</td>
              <td class="num">${num(S('diL'))}</td><td class="num">${moneyCell(S('diA'))}</td>
              <td class="num">${num(S('totL'))}</td><td class="num">${moneyCell(S('totA'))}</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">${varCell(rows.reduce((a, x) => a + (x.varStock || 0), 0))}</td>
              <td class="num">${moneyCell(S('fuelMargin'))}</td>
              <td class="num">${moneyCell(S('other'))}</td>
              <td class="num">${profitCell(S('gross'))}</td>
              <td class="num">${moneyCell(S('exp'))}</td>
              <td class="num">${profitCell(S('net'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="muted" style="margin-top:10px;font-size:11.5px">
        Litres &amp; Rs columns are fuel sold at sale price. <b>Book stock</b> and <b>Physical stock</b> (each split into Petrol / V-Power / Diesel and a total)
        and <b>Variance</b> (litres) come from that day's shift closing (a dash means no shift was closed that day). <b>Gross</b> is the day's total profit;
        <b>Day profit</b> = gross − that day's expenses.
      </div>
    </div>`;
  $('#reportBody').innerHTML = header + sheet;
}

/* =========================================================================
   SALE REPORT — fuel sales split by how they were paid (Cash / Credit / Bank),
   one row per day, in both litres and rupees at sale price, with a TOTAL footer
   that adds everything up. Laid out like the Universal report's day-by-day sheet.
   Test-mode sales are already excluded (computeReport filters !s.test).
   ========================================================================= */
function saleReportRows(r) {
  const byDate = {};
  const row = d => byDate[d] || (byDate[d] = { d, cashL:0, cashA:0, crL:0, crA:0, bankL:0, bankA:0,
    petL:0, petA:0, vpL:0, vpA:0, diL:0, diA:0 });
  r.fs.forEach(s => {
    const L = s.litres || 0, amt = s.amount || 0;
    const x = row(s.date);
    // Split by how it was paid…
    if (s.payment === 'credit') { x.crL += L; x.crA += amt; }
    else if (typeof s.payment === 'string' && s.payment.startsWith('bank:')) { x.bankL += L; x.bankA += amt; }
    else { x.cashL += L; x.cashA += amt; }   // 'cash' (and any legacy plain cash sale)
    // …and by which fuel it was (same litres/rupees, a different cut of the day).
    if (s.fuel === 'petrol')       { x.petL += L; x.petA += amt; }
    else if (s.fuel === 'v_power') { x.vpL  += L; x.vpA  += amt; }
    else if (s.fuel === 'diesel')  { x.diL  += L; x.diA  += amt; }
  });
  return Object.values(byDate)
    .map(x => ({ ...x, totL: x.cashL + x.crL + x.bankL, totA: x.cashA + x.crA + x.bankA }))
    .sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));   // newest day first, like Universal
}
function reportSale(r) {
  const rows = saleReportRows(r);
  const S = k => rows.reduce((a, x) => a + x[k], 0);
  const L = n => nf(n);
  const Rs = n => nf(n, 0);
  const period = `${esc(r.from || 'start')} → ${esc(r.to || 'today')} · ${nf(rows.length, 0)} days`;
  const body = rows.map(x => `
    <tr>
      <td class="xl-date">${esc(x.d)}</td>
      <td class="num">${L(x.cashL)}</td><td class="num">${Rs(x.cashA)}</td>
      <td class="num">${L(x.crL)}</td><td class="num">${Rs(x.crA)}</td>
      <td class="num">${L(x.bankL)}</td><td class="num">${Rs(x.bankA)}</td>
      <td class="num xl-strong">${L(x.totL)}</td><td class="num xl-strong">${Rs(x.totA)}</td>
    </tr>`).join('');
  const fuelBody = rows.map(x => `
    <tr>
      <td class="xl-date">${esc(x.d)}</td>
      <td class="num">${L(x.petL)}</td><td class="num">${Rs(x.petA)}</td>
      <td class="num">${L(x.vpL)}</td><td class="num">${Rs(x.vpA)}</td>
      <td class="num">${L(x.diL)}</td><td class="num">${Rs(x.diA)}</td>
      <td class="num xl-strong">${L(x.totL)}</td><td class="num xl-strong">${Rs(x.totA)}</td>
    </tr>`).join('');
  return `
    <div class="card">
      <h3 style="margin-top:0">Sale report — by payment <span class="tag muted">${period}</span></h3>
      <div class="excel-wrap">
        <table class="excel">
          <thead>
            <tr class="xl-group">
              <th rowspan="2" class="xl-date">Date</th>
              <th colspan="2">Cash sales</th>
              <th colspan="2">Credit sales</th>
              <th colspan="2">Bank sales</th>
              <th colspan="2" class="xl-total">Total sales</th>
            </tr>
            <tr class="xl-sub">
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num xl-total">Litres</th><th class="num xl-total">Rs</th>
            </tr>
          </thead>
          <tbody>${body || `<tr><td colspan="9" class="xl-empty">No fuel sales in this range.</td></tr>`}</tbody>
          <tfoot>
            <tr>
              <td class="xl-date">TOTAL</td>
              <td class="num">${L(S('cashL'))}</td><td class="num">${Rs(S('cashA'))}</td>
              <td class="num">${L(S('crL'))}</td><td class="num">${Rs(S('crA'))}</td>
              <td class="num">${L(S('bankL'))}</td><td class="num">${Rs(S('bankA'))}</td>
              <td class="num xl-total">${L(S('totL'))}</td><td class="num xl-total">${Rs(S('totA'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="muted" style="margin-top:10px;font-size:11.5px">
        Fuel sales split by how they were paid — <b>Cash</b>, <b>Credit</b> (udhaar) and <b>Bank</b> — in litres and rupees at sale price.
        The <b>Total sales</b> columns and the <b>TOTAL</b> row add them all up. Test-mode sales are excluded.
      </div>
    </div>
    <div class="card">
      <h3 style="margin-top:0">Sale report — by fuel <span class="tag muted">${period}</span></h3>
      <div class="excel-wrap">
        <table class="excel">
          <thead>
            <tr class="xl-group">
              <th rowspan="2" class="xl-date">Date</th>
              <th colspan="2">Petrol</th>
              <th colspan="2">V-Power</th>
              <th colspan="2">Diesel</th>
              <th colspan="2" class="xl-total">Total sales</th>
            </tr>
            <tr class="xl-sub">
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num xl-total">Litres</th><th class="num xl-total">Rs</th>
            </tr>
          </thead>
          <tbody>${fuelBody || `<tr><td colspan="9" class="xl-empty">No fuel sales in this range.</td></tr>`}</tbody>
          <tfoot>
            <tr>
              <td class="xl-date">TOTAL</td>
              <td class="num">${L(S('petL'))}</td><td class="num">${Rs(S('petA'))}</td>
              <td class="num">${L(S('vpL'))}</td><td class="num">${Rs(S('vpA'))}</td>
              <td class="num">${L(S('diL'))}</td><td class="num">${Rs(S('diA'))}</td>
              <td class="num xl-total">${L(S('totL'))}</td><td class="num xl-total">${Rs(S('totA'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="muted" style="margin-top:10px;font-size:11.5px">
        The same fuel sales split by product — <b>Petrol</b>, <b>V-Power</b> and <b>Diesel</b> — in litres and rupees at sale price.
        The <b>Total sales</b> columns match the by-payment table above (every sale counted once).
      </div>
    </div>`;
}

/* =========================================================================
   Render any report as an Excel-style sheet in the exact look of the Universal
   report: a card with a heading + period tag, a bordered `.excel` table, and an
   optional bold TOTAL footer row. Every other report builder below is built on
   this so they all share one consistent style.

   cols: [{ h, num?, strong?, total?, render(x) }]  — column spec
   rows: data array        foot: array of precomputed footer cell strings (or null)
   A `num` value to the right of a cell can carry a +/- colour via `signed()`.
   ========================================================================= */
function xlSheet(title, period, cols, rows, foot, emptyMsg, note) {
  const thCls = c => [c.num ? 'num' : '', c.total ? 'xl-total' : ''].filter(Boolean).join(' ');
  const tdCls = c => [c.num ? 'num' : '', c.strong ? 'xl-strong' : '', c.total ? 'xl-total' : ''].filter(Boolean).join(' ');
  const head = `<tr>${cols.map(c => `<th class="${thCls(c)}">${c.h}</th>`).join('')}</tr>`;
  const body = rows.length
    ? rows.map(x => `<tr>${cols.map(c => `<td class="${tdCls(c)}">${c.render(x)}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${cols.length}" class="xl-empty">${esc(emptyMsg || 'No data in this range.')}</td></tr>`;
  const footRow = foot ? `<tfoot><tr>${foot.map((cell, i) => {
    const c = cols[i] || {};
    return `<td class="${[c.num ? 'num' : '', c.total ? 'xl-total' : ''].filter(Boolean).join(' ')}">${cell}</td>`;
  }).join('')}</tr></tfoot>` : '';
  return `
    <div class="card">
      <h3 style="margin-top:0">${esc(title)} ${period ? `<span class="tag muted">${esc(period)}</span>` : ''}</h3>
      <div class="excel-wrap">
        <table class="excel">
          <thead>${head}</thead>
          <tbody>${body}</tbody>
          ${footRow}
        </table>
      </div>
      ${note ? `<div class="muted" style="margin-top:10px;font-size:11.5px">${note}</div>` : ''}
    </div>`;
}
/* Money/number with a +/- colour class, for inside Excel sheets. */
function signed(n, dp) { return `<span class="${n < 0 ? 'neg' : n > 0 ? 'pos' : ''}">${money(n)}</span>`; }

function reportPL(r, label) {
  const profitRows = [
    ['Fuel gross margin', r.fuelMargin],
    ['Service station', r.svcProfit],
    ['Oil change', r.oilProfit],
    ['Air shop', r.airProfit],
    ['Tyre Shop', r.posProfit],
    ...Object.entries(r.incByCat),
  ].filter(x => x[1] !== 0);
  const grossProfit = r.fuelMargin + r.svcProfit + r.oilProfit + r.airProfit + r.posProfit;
  const summary = [
    ['Total turnover', money(r.turnover)],
    ['Fuel sales', money(r.fuelAmt)],
    ['Gross profit', money(grossProfit)],
    ['Total expenses', money(r.expTotal)],
    ['Net profit', `<b class="${r.netProfit>=0?'pos':'neg'}">${money(r.netProfit)}</b>`]
  ];
  return `
    ${xlSheet('Summary', label,
      [{ h:'Metric', render:x=>x[0] }, { h:'Value', num:true, render:x=>x[1] }],
      summary, null, '')}
    ${xlSheet('Profit by source', '',
      [{ h:'Source', render:x=>esc(x[0]) }, { h:'Profit', num:true, render:x=>signed(x[1]) }],
      profitRows,
      ['Net profit after expenses', `<b class="${r.netProfit>=0?'pos':'neg'}">${money(r.netProfit)}</b>`],
      'No profit recorded in this period.')}
    ${xlSheet('Expenses by account', '',
      [{ h:'Account', render:x=>esc(x[0]) }, { h:'Amount', num:true, render:x=>money(x[1]) }],
      Object.entries(r.expByCat),
      ['Total expenses', money(r.expTotal)],
      'No expenses in range.')}`;
}

/* Day-to-day sales: one row per business day with each counter's takings. */
function dailyRows(r) {
  const dates = new Set();
  [r.fs, r.svc, r.oil, r.pos, r.air, r.inc].forEach(arr => arr.forEach(s => dates.add(s.date)));
  return [...dates].sort().map(d => {
    const fuelL = r.fs.filter(s => s.date === d).reduce((a, s) => a + s.litres, 0);
    const fuel  = r.fs.filter(s => s.date === d).reduce((a, s) => a + s.amount, 0);
    const svc   = r.svc.filter(s => s.date === d).reduce((a, s) => a + s.amount, 0);
    const oil   = r.oil.filter(s => s.date === d).reduce((a, s) => a + s.total, 0);
    const pos   = r.pos.filter(s => s.date === d).reduce((a, s) => a + s.total, 0);
    const other = r.inc.filter(s => s.date === d).reduce((a, s) => a + s.amount, 0)
                + r.air.filter(s => s.date === d).reduce((a, s) => a + s.amount, 0);
    return { d, fuelL, fuel, svc, oil, pos, other, total: fuel + svc + oil + pos + other };
  });
}
function reportDaily(r, label) {
  const rows = dailyRows(r).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
  const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
  return xlSheet('Day-to-day sales', label,
    [
      { h:'Date', render:x=>`<b>${esc(x.d)}</b>` },
      { h:'Fuel (L)', num:true, render:x=>nf(x.fuelL) },
      { h:'Fuel', num:true, render:x=>money(x.fuel) },
      { h:'Service', num:true, render:x=>money(x.svc) },
      { h:'Oil', num:true, render:x=>money(x.oil) },
      { h:'Tyre Shop', num:true, render:x=>money(x.pos) },
      { h:'Other', num:true, render:x=>money(x.other) },
      { h:'Total sale', num:true, total:true, strong:true, render:x=>`<b>${money(x.total)}</b>` }
    ], rows,
    ['TOTAL', nf(sum('fuelL')), money(sum('fuel')), money(sum('svc')), money(sum('oil')), money(sum('pos')), money(sum('other')), money(sum('total'))],
    'No sales recorded in this period.');
}

function reportCash(r, label) {
  const opening = r.from ? cashAsOf(r.from) : 0;
  const cashLed = r.led.filter(isCashDrawer);
  const days = [...new Set(cashLed.map(l => l.date))].sort();
  let run = opening;
  const rows = days.map(d => {
    const ins  = cashLed.filter(l => l.dir==='in'  && l.date===d).reduce((a,l)=>a+l.amount,0);
    const outs = cashLed.filter(l => l.dir==='out' && l.date===d).reduce((a,l)=>a+l.amount,0);
    const open = run; run = +(run + ins - outs).toFixed(2);
    return { d, open, ins, outs, close: run };
  });
  return xlSheet('Daily cash book', label,
    [
      { h:'Date', render:x=>`<b>${esc(x.d)}</b>` },
      { h:'Opening', num:true, render:x=>money(x.open) },
      { h:'Cash in', num:true, render:x=>`<span class="pos">${money(x.ins)}</span>` },
      { h:'Cash out', num:true, render:x=>`<span class="neg">${money(x.outs)}</span>` },
      { h:'Closing', num:true, total:true, strong:true, render:x=>`<b>${money(x.close)}</b>` }
    ], rows,
    ['TOTAL', money(opening), money(r.cashIn), money(r.cashOut), money(opening + r.cashIn - r.cashOut)],
    'No cash movements in range.');
}

function reportSales(r, label) {
  const rows = [
    { k:'Fuel',       n:r.fs.length,  amt:r.fuelAmt, profit:r.fuelMargin },
    { k:'Service',    n:r.svc.length, amt:r.svcAmt,  profit:r.svcProfit },
    { k:'Oil change', n:r.oil.length, amt:r.oilAmt,  profit:r.oilProfit },
    // Air shop and Tyre Shop are the same counter, so any (legacy) air sales are
    // folded into the Tyre Shop line — there is no separate Air shop row.
    { k:'Tyre Shop',  n:r.pos.length + r.air.length, amt:r.posAmt + r.airAmt, profit:r.posProfit + r.airProfit }
  ];
  return xlSheet('Sales by category', label,
    [
      { h:'Category', render:x=>`<b>${esc(x.k)}</b>` },
      { h:'Bills', num:true, render:x=>nf(x.n,0) },
      { h:'Sales amount', num:true, render:x=>money(x.amt) },
      { h:'Profit', num:true, total:true, strong:true, render:x=>signed(x.profit) }
    ], rows,
    ['TOTAL', nf(rows.reduce((a,x)=>a+x.n,0),0), money(r.turnover), money(r.fuelMargin+r.svcProfit+r.oilProfit+r.airProfit+r.posProfit)],
    'No sales in this period.');
}

function reportFuel(r, label) {
  const fuels = ['petrol','v_power','diesel'].map(f => {
    const sl = r.fs.filter(s=>s.fuel===f);
    return { f, L:sl.reduce((a,s)=>a+s.litres,0), amt:sl.reduce((a,s)=>a+s.amount,0), margin:sl.reduce((a,s)=>a+s.margin,0) };
  });
  const tankRows = DB.tanks.map(t => {
    const sl = r.fs.filter(s => s.tank === t.id);
    return { t, L:sl.reduce((a,s)=>a+s.litres,0), amt:sl.reduce((a,s)=>a+s.amount,0), margin:sl.reduce((a,s)=>a+s.margin,0) };
  });
  const sumF = k => fuels.reduce((a,x)=>a+x[k],0);
  const sumT = k => tankRows.reduce((a,x)=>a+x[k],0);
  return `
    ${xlSheet('Fuel sold by type', label,
      [
        { h:'Fuel', render:x=>`<span class="tag ${x.f}">${fuelLabel(x.f)}</span>` },
        { h:'Litres', num:true, render:x=>nf(x.L) },
        { h:'Amount', num:true, render:x=>money(x.amt) },
        { h:'Margin', num:true, total:true, strong:true, render:x=>money(x.margin) }
      ], fuels,
      ['TOTAL', nf(sumF('L')), money(sumF('amt')), money(sumF('margin'))],
      'No fuel sold in this period.')}
    ${xlSheet('Fuel sales by tank', '',
      [
        { h:'Tank', render:x=>`<b>${esc(x.t.id)}</b>` },
        { h:'Fuel', render:x=>fuelLabel(x.t.fuel) },
        { h:'Litres', num:true, render:x=>nf(x.L) },
        { h:'Amount', num:true, render:x=>money(x.amt) },
        { h:'Margin', num:true, total:true, strong:true, render:x=>money(x.margin) }
      ], tankRows,
      ['TOTAL', '', nf(sumT('L')), money(sumT('amt')), money(sumT('margin'))],
      'No tanks configured.')}`;
}

/* Number of calendar days in the selected report range (inclusive). When an
   endpoint is left open, it falls back to the span of the actual fuel sales so
   an average is still meaningful. Never returns less than 1. */
function rangeDays(r) {
  let from = r.from, to = r.to;
  if (!from || !to) {
    const dates = r.fs.map(s => s.date).filter(Boolean).sort();
    if (dates.length) { from = from || dates[0]; to = to || dates[dates.length - 1]; }
  }
  if (!from || !to) return 1;
  const d = Math.floor((new Date(to) - new Date(from)) / 86400000) + 1;
  return d > 0 ? d : 1;
}

/* AVERAGE SALES — per-fuel and total litres & rupees for the selected range,
   alongside the average per day (period total ÷ number of days in the range). */
function reportAverage(r, label) {
  const days = rangeDays(r);
  const fuels = ['petrol', 'v_power', 'diesel'].map(f => {
    const sl = r.fs.filter(s => s.fuel === f);
    return { f, L: sl.reduce((a, s) => a + s.litres, 0), amt: sl.reduce((a, s) => a + s.amount, 0) };
  });
  const totL = fuels.reduce((a, x) => a + x.L, 0);
  const totAmt = fuels.reduce((a, x) => a + x.amt, 0);
  const per = n => days ? n / days : 0;
  return xlSheet(`Average sales — over ${days} day${days === 1 ? '' : 's'}`, label,
    [
      { h:'Fuel', render:x=>`<span class="tag ${x.f}">${fuelLabel(x.f)}</span>` },
      { h:'Litres sold', num:true, render:x=>nf(x.L) },
      { h:'Total sale (Rs)', num:true, render:x=>money(x.amt) },
      { h:'Avg litres / day', num:true, render:x=>nf(per(x.L)) },
      { h:'Avg sale / day (Rs)', num:true, total:true, strong:true, render:x=>money(per(x.amt)) }
    ], fuels,
    ['TOTAL', nf(totL), money(totAmt), nf(per(totL)), money(per(totAmt))],
    'No fuel sold in this period.',
    `Averages divide the period total by the number of days in the selected range (${esc(r.from || 'start')} → ${esc(r.to || 'today')} = ${days} day${days === 1 ? '' : 's'}).`);
}

function shiftFuelVar(s, f) {
  return s.fuels ? ((s.fuels.find(x => x.fuel === f) || {}).varianceValue || 0) : 0;
}
function reportVariance(r, label) {
  const shifts = [...r.shifts].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const rows = shifts.map(s => ({
    s,
    p:  shiftFuelVar(s, 'petrol'),
    vp: shiftFuelVar(s, 'v_power'),
    d:  shiftFuelVar(s, 'diesel'),
    pL:  shiftFuelVarL(s, 'petrol'),
    vpL: shiftFuelVarL(s, 'v_power'),
    dL:  shiftFuelVarL(s, 'diesel'),
    varL: (s.totals && s.totals.varL) || 0,
    tot:  (s.totals && s.totals.varVal) || 0
  }));
  const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
  const totVal = sum('tot');
  // Each fuel cell shows the variance value in rupees (at selling price) with the
  // quantity in litres beneath it.
  const vcell = (rs, l) => `${signed(rs)}<div class="muted" style="font-size:11px">${nf(l)} L</div>`;
  return `
    <div class="variance-report">
    ${xlSheet('Shift variance', label,
      [
        { h:'Shift day', render:x=>`<b>${esc(x.s.day)}</b>` },
        { h:'Employee', render:x=>esc(x.s.employee || x.s.operator || '—') },
        { h:'Petrol (Rs / L)', num:true, render:x=>vcell(x.p, x.pL) },
        { h:'V-Power (Rs / L)', num:true, render:x=>vcell(x.vp, x.vpL) },
        { h:'Diesel (Rs / L)', num:true, render:x=>vcell(x.d, x.dL) },
        { h:'Total (Rs / L)', num:true, total:true, strong:true, render:x=>`<b class="${x.tot<0?'neg':'pos'}">${money(x.tot)}</b><div class="muted" style="font-size:11px">${nf(x.varL)} L</div>` }
      ], rows,
      ['TOTAL', '', vcell(sum('p'), sum('pL')), vcell(sum('vp'), sum('vpL')), vcell(sum('d'), sum('dL')), `<b class="${totVal<0?'neg':'pos'}">${money(totVal)}</b><div class="muted" style="font-size:11px">${nf(sum('varL'))} L</div>`],
      'No shift closings in this period.',
      'Each fuel column shows the shift variance in rupees (at selling price) with the quantity in litres beneath.')}
    </div>`;
}

function reportExpenses(r, label) {
  return `
    ${xlSheet('Expenses by account', label,
      [
        { h:'Account', render:x=>esc(x[0]) },
        { h:'Amount', num:true, total:true, strong:true, render:x=>money(x[1]) }
      ], Object.entries(r.expByCat),
      ['TOTAL', money(r.expTotal)],
      'No expenses in range.')}
    <div class="scroll5">${xlSheet('Expense detail', '',
      [
        { h:'Date', render:e=>esc(e.date) },
        { h:'Account', render:e=>`<span class="pill">${esc(e.category)}</span>` },
        { h:'Note', render:e=>esc(e.note || '') },
        { h:'Paid from', render:e=>methodLabel(e.paidFrom) },
        { h:'Amount', num:true, total:true, render:e=>money(e.amount) }
      ], [...r.exp].reverse(),
      ['TOTAL', '', '', '', money(r.expTotal)],
      'No expenses in range.')}</div>`;
}

function reportBank(r, label) {
  const accName = (a) => bank(a)?.name || a;
  const bankIds = DB.bankAccounts.map(b => b.id);
  const bankLed = r.led.filter(l => bankIds.includes(l.account));
  const accs = bankIds.map(id => {
    const e = r.led.filter(l=>l.account===id);
    return { id, name:accName(id),
      ins:e.filter(l=>l.dir==='in').reduce((a,l)=>a+l.amount,0),
      outs:e.filter(l=>l.dir==='out').reduce((a,l)=>a+l.amount,0),
      balance: bankBalance(id) };
  });
  const totIns  = accs.reduce((a,x)=>a+x.ins,0);
  const totOuts = accs.reduce((a,x)=>a+x.outs,0);
  const totBal  = accs.reduce((a,x)=>a+x.balance,0);
  return `
    ${xlSheet('Account summary', label,
      [
        { h:'Account', render:x=>`<b>${esc(x.name)}</b>` },
        { h:'Money in', num:true, render:x=>`<span class="pos">${money(x.ins)}</span>` },
        { h:'Money out', num:true, render:x=>`<span class="neg">${money(x.outs)}</span>` },
        { h:'Current balance', num:true, total:true, strong:true, render:x=>`<b>${money(x.balance)}</b>` }
      ], accs,
      ['TOTAL', money(totIns), money(totOuts), money(totBal)],
      'No bank accounts yet.')}
    <div class="scroll5">${xlSheet('All money movements', '',
      [
        { h:'Date', render:l=>esc(l.date) }, { h:'Time', render:l=>esc(l.time || '') },
        { h:'Account', render:l=>accName(l.account) },
        { h:'Detail', render:l=>ledgerDetail(l) },
        { h:'In', num:true, render:l=>l.dir==='in'?`<span class="pos">${money(l.amount)}</span>`:'' },
        { h:'Out', num:true, render:l=>l.dir==='out'?`<span class="neg">${money(l.amount)}</span>`:'' }
      ], [...bankLed].reverse(),
      ['TOTAL', '', '', '', money(totIns), money(totOuts)],
      'No bank movements in range.')}</div>`;
}

function reportRecv(r, label) {
  const totalRecv = DB.customers.reduce((a,c)=>a+(c.balance||0),0);
  return `
    ${xlSheet('Customer balances', 'now',
      [
        { h:'Customer', render:c=>`<b>${esc(c.name)}</b>` },
        { h:'Phone', render:c=>esc(c.phone || '') },
        { h:'Balance', num:true, total:true, strong:true, render:c=>`<span class="${(c.balance||0)>0?'neg':'pos'}">${money(c.balance||0)}</span>` }
      ], DB.customers,
      ['TOTAL', '', `<b class="${totalRecv>0?'neg':'pos'}">${money(totalRecv)}</b>`],
      'No customers yet.')}
    ${xlSheet('Payments received', label,
      [
        { h:'Date', render:x=>esc(x.date) },
        { h:'Customer', render:x=>esc(customer(x.customerId)?.name || '—') },
        { h:'Into', render:x=>methodLabel(x.into) },
        { h:'Amount', num:true, total:true, render:x=>money(x.amount) }
      ], [...r.rec].reverse(),
      ['TOTAL', '', '', money(r.recTotal)],
      'No payments received in range.')}`;
}

function reportPurchases(r, label) {
  return `<div class="scroll5">${xlSheet('Purchases', label,
    [
      { h:'Date', render:p=>esc(p.date) },
      { h:'Type', render:p=>`<span class="tag ${p.type==='fuel'?'petrol':'muted'}">${p.type}</span>` },
      { h:'Item', render:p=> p.type==='fuel' ? `${esc(p.tank)} · ${fuelLabel(p.fuel)}` : esc(p.item) },
      { h:'Qty', num:true, render:p=>nf(p.qty) },
      { h:'Unit cost', num:true, render:p=>nf(p.unitCost) },
      { h:'Total', num:true, total:true, strong:true, render:p=>money(p.total) },
      { h:'Paid from', render:p=>methodLabel(p.paidFrom) },
      { h:'Supplier', render:p=>esc(p.supplier || '') }
    ], [...r.pur].reverse(),
    ['TOTAL', '', '', '', '', money(r.purTotal), '', ''],
    'No purchases in range.')}</div>`;
}

/* Serialise rows to a clean CSV for Excel: a UTF-8 BOM so the Rs sign and any
   other symbols / non-ASCII text render correctly, CRLF line breaks, every cell
   quoted (so commas never split a value across cells), and numbers trimmed to at
   most 2 decimals so long division results never overflow their box. */
function toCsv(lines) {
  const cell = (c) => {
    if (typeof c === 'number') return isFinite(c) ? (Number.isInteger(c) ? String(c) : c.toFixed(2)) : '';
    return String(c ?? '');
  };
  const rows = lines.map(row => row.map(c => `"${cell(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  return String.fromCharCode(0xFEFF) + rows;   // BOM so Excel reads UTF-8 correctly
}

function exportCSV(from, to) { withMergedDB(from, to, () => exportCSVInner(from, to)); }
function exportCSVInner(from, to) {
  const r = computeReport(from, to);
  let lines;
  if (REPORT_TYPE === 'universal') {
    const rows = universalRows(r, from, to);
    const S = k => rows.reduce((a, x) => a + (x[k] || 0), 0);
    lines = [['Date','Petrol L','Petrol Rs','V-Power L','V-Power Rs','Diesel L','Diesel Rs','Total L','Total Rs','Book Petrol L','Book V-Power L','Book Diesel L','Book total L','Physical Petrol L','Physical V-Power L','Physical Diesel L','Physical total L','Variance L','Fuel profit','Other','Gross profit','Expenses','Day profit']];
    rows.forEach(x => lines.push([x.d, x.petL, x.petA, x.vpL, x.vpA, x.diL, x.diA, x.totL, x.totA,
      x.bookPet==null?'':x.bookPet, x.bookVp==null?'':x.bookVp, x.bookDi==null?'':x.bookDi, x.bookStock==null?'':x.bookStock,
      x.physPet==null?'':x.physPet, x.physVp==null?'':x.physVp, x.physDi==null?'':x.physDi, x.physStock==null?'':x.physStock, x.varStock==null?'':x.varStock,
      x.fuelMargin, x.other, x.gross, x.exp, x.net]));
    lines.push(['TOTAL', S('petL'), S('petA'), S('vpL'), S('vpA'), S('diL'), S('diA'), S('totL'), S('totA'), '', '', '', '', '', '', '', '', S('varStock'), S('fuelMargin'), S('other'), S('gross'), S('exp'), S('net')]);
  } else if (REPORT_TYPE === 'salerep') {
    const rows = saleReportRows(r);
    const S = k => rows.reduce((a, x) => a + (x[k] || 0), 0);
    lines = [['Date','Cash L','Cash Rs','Credit L','Credit Rs','Bank L','Bank Rs','Petrol L','Petrol Rs','V-Power L','V-Power Rs','Diesel L','Diesel Rs','Total L','Total Rs']];
    rows.forEach(x => lines.push([x.d, x.cashL, x.cashA, x.crL, x.crA, x.bankL, x.bankA, x.petL, x.petA, x.vpL, x.vpA, x.diL, x.diA, x.totL, x.totA]));
    lines.push(['TOTAL', S('cashL'), S('cashA'), S('crL'), S('crA'), S('bankL'), S('bankA'), S('petL'), S('petA'), S('vpL'), S('vpA'), S('diL'), S('diA'), S('totL'), S('totA')]);
  } else if (REPORT_TYPE === 'cash') {
    lines = [['Date','Account','Detail','In','Out']];
    r.led.filter(isCashDrawer).forEach(l=>lines.push([l.date,'Cash',(l.category||'')+(l.ref?(' '+l.ref):''), l.dir==='in'?l.amount:'', l.dir==='out'?l.amount:'']));
  } else if (REPORT_TYPE === 'bank') {
    const bankIds = DB.bankAccounts.map(b=>b.id);
    const accName = (a) => bank(a)?.name||a;
    lines = [['Date','Account','Detail','In','Out']];
    r.led.filter(l=>bankIds.includes(l.account)).forEach(l=>lines.push([l.date, accName(l.account), (l.category||'')+(l.ref?(' '+l.ref):''), l.dir==='in'?l.amount:'', l.dir==='out'?l.amount:'']));
  } else if (REPORT_TYPE === 'pur') {
    lines = [['Date','Type','Item','Qty','Unit cost','Total','Paid from','Supplier']];
    r.pur.forEach(p=>lines.push([p.date, p.type, p.type==='fuel'?`${p.tank} ${fuelLabel(p.fuel)}`:p.item, p.qty, p.unitCost, p.total, methodLabel(p.paidFrom), p.supplier||'']));
  } else if (REPORT_TYPE === 'recv') {
    lines = [['Customer','Phone','Balance']];
    DB.customers.forEach(c=>lines.push([c.name, c.phone||'', c.balance||0]));
  } else if (REPORT_TYPE === 'variance') {
    lines = [['Shift day','Employee','Petrol (Rs)','V-Power (Rs)','Diesel (Rs)','Total (Rs)']];
    [...r.shifts].sort((a,b)=>(a.day<b.day?-1:a.day>b.day?1:0)).forEach(s=>lines.push([
      s.day, s.employee||s.operator||'', shiftFuelVar(s,'petrol'), shiftFuelVar(s,'v_power'), shiftFuelVar(s,'diesel'), (s.totals&&s.totals.varVal)||0]));
  } else if (REPORT_TYPE === 'exp') {
    lines = [['Date','Account','Note','Paid from','Amount']];
    r.exp.forEach(e=>lines.push([e.date, e.category, e.note||'', methodLabel(e.paidFrom), e.amount]));
  } else if (REPORT_TYPE === 'avg') {
    const days = rangeDays(r);
    const per = n => days ? n/days : 0;
    lines = [['Fuel','Litres sold','Total sale (Rs)','Avg litres/day','Avg sale/day (Rs)']];
    let tL=0, tA=0;
    ['petrol','v_power','diesel'].forEach(f=>{
      const sl = r.fs.filter(s=>s.fuel===f);
      const L = sl.reduce((a,s)=>a+s.litres,0), A = sl.reduce((a,s)=>a+s.amount,0);
      tL+=L; tA+=A;
      lines.push([fuelLabel(f), L, A, per(L), per(A)]);
    });
    lines.push([`TOTAL (avg over ${days} day${days===1?'':'s'})`, tL, tA, per(tL), per(tA)]);
  } else {
    // P&L / sales / fuel — full transaction dump with totals
    lines = [['Section','Detail','Litres','Amount','Profit']];
    r.fs.forEach(s=>lines.push(['Fuel', `${s.date} ${s.nozzle} ${s.tank}`, s.litres, s.amount, s.margin]));
    r.svc.forEach(s=>lines.push(['Service', `${s.date} ${s.carNo}`, '', s.amount, s.amount-s.cost]));
    r.oil.forEach(s=>lines.push(['Oil', `${s.date} ${s.carNo}`, '', s.total, s.profit]));
    r.air.forEach(s=>lines.push(['Air', s.date, '', s.amount, s.amount]));
    r.pos.forEach(s=>lines.push(['Tyre Shop', s.date, '', s.total, s.profit]));
    r.inc.forEach(s=>lines.push(['Income', `${s.date} ${s.category}`, '', s.amount, s.amount]));
    r.exp.forEach(s=>lines.push(['Expense', `${s.date} ${s.category}`, '', -s.amount, -s.amount]));
    lines.push([]);
    lines.push(['TOTALS','Turnover','', r.turnover,'']);
    lines.push(['TOTALS','Net profit','','', r.netProfit]);
  }
  const csv = toCsv(lines);
  const blob = new Blob([csv], { type:'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `kamar-mashani-${REPORT_TYPE}_${from||'start'}_${to||'today'}.csv`;
  a.click();
  toast('CSV downloaded','ok');
}

/* Build clean PDF sections for the currently selected report type. */
function reportPdfSections(r) {
  const M = money;
  switch (REPORT_TYPE) {
    case 'daily': {
      const rows = dailyRows(r);
      const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
      return [{
        heading: 'Day-to-day sales',
        headers: ['Day', 'Fuel (L)', 'Fuel', 'Service', 'Oil', 'Tyre Shop', 'Other', 'Total'],
        align:   ['', 'num', 'num', 'num', 'num', 'num', 'num', 'num'],
        rows: rows.map(x => [x.d, nf(x.fuelL), M(x.fuel), M(x.svc), M(x.oil), M(x.pos), M(x.other), M(x.total)]),
        foot: ['Total', nf(sum('fuelL')), M(sum('fuel')), M(sum('svc')), M(sum('oil')), M(sum('pos')), M(sum('other')), M(sum('total'))]
      }];
    }
    case 'cash': {
      const opening = r.from ? cashAsOf(r.from) : 0;
      const cashLed = r.led.filter(isCashDrawer);
      const days = [...new Set(cashLed.map(l => l.date))].sort();
      let run = opening;
      const rows = days.map(d => {
        const ins  = cashLed.filter(l => l.dir === 'in'  && l.date === d).reduce((a, l) => a + l.amount, 0);
        const outs = cashLed.filter(l => l.dir === 'out' && l.date === d).reduce((a, l) => a + l.amount, 0);
        const open = run; run = +(run + ins - outs).toFixed(2);
        return [d, M(open), M(ins), M(outs), M(run)];
      });
      return [{
        heading: 'Daily cash book',
        headers: ['Day', 'Opening', 'Cash in', 'Cash out', 'Closing'],
        align:   ['', 'num', 'num', 'num', 'num'],
        rows,
        foot: ['Totals', '', M(r.cashIn), M(r.cashOut), M(opening + r.cashIn - r.cashOut)]
      }];
    }
    case 'salerep': {
      const rows = saleReportRows(r);
      const S = k => rows.reduce((a, x) => a + (x[k] || 0), 0);
      return [
        { heading: 'Sale report — fuel sales by payment (litres & rupees at sale price)',
          headers: ['Date', 'Cash L', 'Cash Rs', 'Credit L', 'Credit Rs', 'Bank L', 'Bank Rs', 'Total L', 'Total Rs'],
          align:   ['', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num'],
          rows: rows.map(x => [x.d, nf(x.cashL), nf(x.cashA, 0), nf(x.crL), nf(x.crA, 0), nf(x.bankL), nf(x.bankA, 0), nf(x.totL), nf(x.totA, 0)]),
          foot: ['TOTAL', nf(S('cashL')), nf(S('cashA'), 0), nf(S('crL')), nf(S('crA'), 0), nf(S('bankL')), nf(S('bankA'), 0), nf(S('totL')), nf(S('totA'), 0)] },
        { heading: 'Sale report — fuel sales by product (litres & rupees at sale price)',
          headers: ['Date', 'Petrol L', 'Petrol Rs', 'V-Power L', 'V-Power Rs', 'Diesel L', 'Diesel Rs', 'Total L', 'Total Rs'],
          align:   ['', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num'],
          rows: rows.map(x => [x.d, nf(x.petL), nf(x.petA, 0), nf(x.vpL), nf(x.vpA, 0), nf(x.diL), nf(x.diA, 0), nf(x.totL), nf(x.totA, 0)]),
          foot: ['TOTAL', nf(S('petL')), nf(S('petA'), 0), nf(S('vpL')), nf(S('vpA'), 0), nf(S('diL')), nf(S('diA'), 0), nf(S('totL')), nf(S('totA'), 0)] }
      ];
    }
    case 'sales': {
      const cat = [
        ['Fuel', r.fs.length, r.fuelAmt, r.fuelMargin],
        ['Service', r.svc.length, r.svcAmt, r.svcProfit],
        ['Oil change', r.oil.length, r.oilAmt, r.oilProfit],
        // Air shop is the same counter as the Tyre Shop, so any (legacy) air
        // sales are folded into the Tyre Shop line rather than shown separately.
        ['Tyre Shop', r.pos.length + r.air.length, r.posAmt + r.airAmt, r.posProfit + r.airProfit]
      ];
      return [{
        heading: 'Sales by category',
        headers: ['Category', 'Bills', 'Sales amount', 'Profit'],
        align:   ['', 'num', 'num', 'num'],
        rows: cat.map(x => [x[0], nf(x[1], 0), M(x[2]), M(x[3])]),
        foot: ['Total', '', M(r.turnover), M(r.fuelMargin + r.svcProfit + r.oilProfit + r.airProfit + r.posProfit)]
      }];
    }
    case 'fuel': {
      const fuels = ['petrol', 'v_power', 'diesel'].map(f => {
        const sl = r.fs.filter(s => s.fuel === f);
        return [fuelLabel(f), sl.reduce((a, s) => a + s.litres, 0), sl.reduce((a, s) => a + s.amount, 0), sl.reduce((a, s) => a + s.margin, 0)];
      });
      const byTank = DB.tanks.map(t => {
        const sl = r.fs.filter(s => s.tank === t.id);
        return [`${t.id} · ${fuelLabel(t.fuel)}`, sl.reduce((a, s) => a + s.litres, 0), sl.reduce((a, s) => a + s.amount, 0), sl.reduce((a, s) => a + s.margin, 0)];
      });
      return [
        { heading: 'Fuel sold by type', headers: ['Fuel', 'Litres', 'Amount', 'Margin'], align: ['', 'num', 'num', 'num'],
          rows: fuels.map(x => [x[0], nf(x[1]), M(x[2]), M(x[3])]),
          foot: ['Total', nf(fuels.reduce((a, x) => a + x[1], 0)), M(fuels.reduce((a, x) => a + x[2], 0)), M(fuels.reduce((a, x) => a + x[3], 0))] },
        { heading: 'Fuel sales by tank', headers: ['Tank', 'Litres', 'Amount', 'Margin'], align: ['', 'num', 'num', 'num'],
          rows: byTank.map(x => [x[0], nf(x[1]), M(x[2]), M(x[3])]) }
      ];
    }
    case 'avg': {
      const days = rangeDays(r);
      const fuels = ['petrol', 'v_power', 'diesel'].map(f => {
        const sl = r.fs.filter(s => s.fuel === f);
        return { f, L: sl.reduce((a, s) => a + s.litres, 0), amt: sl.reduce((a, s) => a + s.amount, 0) };
      });
      const totL = fuels.reduce((a, x) => a + x.L, 0), totAmt = fuels.reduce((a, x) => a + x.amt, 0);
      const per = n => days ? n / days : 0;
      return [{
        heading: `Average sales — over ${days} day${days === 1 ? '' : 's'}`,
        headers: ['Fuel', 'Litres sold', 'Total sale (Rs)', 'Avg litres/day', 'Avg sale/day (Rs)'],
        align:   ['', 'num', 'num', 'num', 'num'],
        rows: fuels.map(x => [fuelLabel(x.f), nf(x.L), M(x.amt), nf(per(x.L)), M(per(x.amt))]),
        foot: ['Total', nf(totL), M(totAmt), nf(per(totL)), M(per(totAmt))]
      }];
    }
    case 'variance': {
      const shifts = [...r.shifts].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
      const tot = shifts.reduce((a, s) => a + ((s.totals && s.totals.varVal) || 0), 0);
      const totL = shifts.reduce((a, s) => a + ((s.totals && s.totals.varL) || 0), 0);
      const sumV  = f => shifts.reduce((a, s) => a + shiftFuelVar(s, f), 0);
      const sumVL = f => shifts.reduce((a, s) => a + shiftFuelVarL(s, f), 0);
      // Show the variance value in rupees together with the quantity in litres.
      const vc = (rs, l) => `${M(rs)} · ${nf(l)} L`;
      const sections = [{
        heading: 'Shift variance',
        headers: ['Shift day', 'Employee', 'Petrol (Rs · L)', 'V-Power (Rs · L)', 'Diesel (Rs · L)', 'Total (Rs · L)'],
        align:   ['', '', 'num', 'num', 'num', 'num'],
        rows: shifts.map(s => [s.day, s.employee || s.operator || '—',
          vc(shiftFuelVar(s, 'petrol'), shiftFuelVarL(s, 'petrol')),
          vc(shiftFuelVar(s, 'v_power'), shiftFuelVarL(s, 'v_power')),
          vc(shiftFuelVar(s, 'diesel'), shiftFuelVarL(s, 'diesel')),
          vc((s.totals && s.totals.varVal) || 0, (s.totals && s.totals.varL) || 0)]),
        foot: ['Total', '', vc(sumV('petrol'), sumVL('petrol')), vc(sumV('v_power'), sumVL('v_power')), vc(sumV('diesel'), sumVL('diesel')), vc(tot, totL)]
      }];
      return sections;
    }
    case 'exp': {
      return [
        { heading: 'Expenses by account', headers: ['Account', 'Amount'], align: ['', 'num'],
          rows: Object.entries(r.expByCat).map(x => [x[0], M(x[1])]), foot: ['Total', M(r.expTotal)] },
        { heading: 'Expense detail', headers: ['Date', 'Account', 'Note', 'Paid from', 'Amount'], align: ['', '', '', '', 'num'],
          rows: [...r.exp].sort((a, b) => a.ts - b.ts).map(e => [e.date, e.category, e.note || '', methodLabel(e.paidFrom), M(e.amount)]) }
      ];
    }
    case 'bank': {
      const bankIds = DB.bankAccounts.map(b => b.id);
      const accName = (a) => bank(a)?.name || a;
      const bankLed = r.led.filter(l => bankIds.includes(l.account));
      const accs = bankIds.map(id => {
        const e = r.led.filter(l => l.account === id);
        return [accName(id), e.filter(l => l.dir === 'in').reduce((a, l) => a + l.amount, 0), e.filter(l => l.dir === 'out').reduce((a, l) => a + l.amount, 0), bankBalance(id)];
      });
      return [
        { heading: 'Account summary', headers: ['Account', 'Money in', 'Money out', 'Current balance'], align: ['', 'num', 'num', 'num'],
          rows: accs.map(x => [x[0], M(x[1]), M(x[2]), M(x[3])]) },
        { heading: 'All money movements', headers: ['Date', 'Time', 'Account', 'Detail', 'In', 'Out'], align: ['', '', '', '', 'num', 'num'],
          rows: [...bankLed].sort((a, b) => a.ts - b.ts).map(l => [l.date, l.time || '', accName(l.account), (l.category || '') + (l.ref ? ' · ' + l.ref : ''), l.dir === 'in' ? M(l.amount) : '', l.dir === 'out' ? M(l.amount) : '']) }
      ];
    }
    case 'recv': {
      return [
        { heading: 'Customer balances (now)', headers: ['Customer', 'Phone', 'Balance'], align: ['', '', 'num'],
          rows: DB.customers.map(c => [c.name, c.phone || '', { t: M(c.balance || 0), cls: (c.balance || 0) > 0 ? 'neg' : 'pos' }]),
          foot: ['Total receivables', '', M(DB.customers.reduce((a, c) => a + (c.balance || 0), 0))] },
        { heading: 'Payments received', headers: ['Date', 'Customer', 'Into', 'Amount'], align: ['', '', '', 'num'],
          rows: [...r.rec].sort((a, b) => a.ts - b.ts).map(x => [x.date, customer(x.customerId)?.name || '—', methodLabel(x.into), M(x.amount)]),
          foot: ['Total', '', '', M(r.recTotal)] }
      ];
    }
    case 'pur': {
      const rows = [...r.pur].sort((a, b) => a.ts - b.ts);
      return [{
        heading: 'Purchases', headers: ['Date', 'Type', 'Item / Tank', 'Qty', 'Unit cost', 'Total', 'Paid from', 'Supplier'],
        align:   ['', '', '', 'num', 'num', 'num', '', ''],
        rows: rows.map(p => [p.date, p.type, p.type === 'fuel' ? `${p.tank} · ${fuelLabel(p.fuel)}` : (p.item || ''), nf(p.qty), nf(p.unitCost), M(p.total), methodLabel(p.paidFrom), p.supplier || '']),
        foot: ['Total', '', '', '', '', M(r.purTotal), '', '']
      }];
    }
    case 'universal': {
      const rows = universalRows(r, r.from, r.to);
      const S = k => rows.reduce((a, x) => a + (x[k] || 0), 0);
      const P = n => ({ t: nf(n, 0), cls: n < 0 ? 'neg' : (n > 0 ? 'pos' : '') });
      const stk = n => n == null ? '—' : nf(n);
      const V = n => n == null ? '—' : ({ t: nf(n), cls: n < 0 ? 'neg' : (n > 0 ? 'pos' : '') });
      return [
        { heading: 'Daily sale — litres & rupees',
          headers: ['Date', 'Petrol L', 'Petrol Rs', 'V-Power L', 'V-Power Rs', 'Diesel L', 'Diesel Rs', 'Total L', 'Total Rs'],
          align:   ['', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num'],
          rows: rows.map(x => [x.d, nf(x.petL), nf(x.petA, 0), nf(x.vpL), nf(x.vpA, 0), nf(x.diL), nf(x.diA, 0), nf(x.totL), nf(x.totA, 0)]),
          foot: ['TOTAL', nf(S('petL')), nf(S('petA'), 0), nf(S('vpL')), nf(S('vpA'), 0), nf(S('diL')), nf(S('diA'), 0), nf(S('totL')), nf(S('totA'), 0)] },
        { heading: 'Daily stock, variance & profit',
          headers: ['Date', 'Book Petrol', 'Book V-Power', 'Book Diesel', 'Book total', 'Phys Petrol', 'Phys V-Power', 'Phys Diesel', 'Phys total', 'Variance L', 'Fuel', 'Other', 'Gross', 'Expenses', 'Day profit'],
          align:   ['', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num'],
          rows: rows.map(x => [x.d, stk(x.bookPet), stk(x.bookVp), stk(x.bookDi), stk(x.bookStock), stk(x.physPet), stk(x.physVp), stk(x.physDi), stk(x.physStock), V(x.varStock), nf(x.fuelMargin, 0), nf(x.other, 0), P(x.gross), nf(x.exp, 0), P(x.net)]),
          foot: ['TOTAL', '—', '—', '—', '—', '—', '—', '—', '—', V(S('varStock')), nf(S('fuelMargin'), 0), nf(S('other'), 0), P(S('gross')), nf(S('exp'), 0), P(S('net'))] }
      ];
    }
    case 'pl':
    default: {
      const profitRows = [
        ['Fuel gross margin', r.fuelMargin],
        ['Service station', r.svcProfit],
        ['Oil change', r.oilProfit],
        ['Air shop (legacy)', r.airProfit],
        ['Tyre Shop', r.posProfit],
        ...Object.entries(r.incByCat)
      ].filter(x => x[1] !== 0);
      return [
        { heading: 'Summary', headers: ['Metric', 'Value'], align: ['', 'num'],
          rows: [['Total turnover', M(r.turnover)], ['Fuel sales', M(r.fuelAmt)], ['Total expenses', M(r.expTotal)], ['Net profit', { t: M(r.netProfit), cls: r.netProfit >= 0 ? 'pos' : 'neg' }]] },
        { heading: 'Profit by source', headers: ['Source', 'Profit'], align: ['', 'num'],
          rows: profitRows.map(x => [x[0], { t: M(x[1]), cls: x[1] < 0 ? 'neg' : 'pos' }]),
          foot: ['Net profit after expenses', { t: M(r.netProfit), cls: r.netProfit >= 0 ? 'pos' : 'neg' }] },
        { heading: 'Expenses by account', headers: ['Account', 'Amount'], align: ['', 'num'],
          rows: Object.entries(r.expByCat).map(x => [x[0], M(x[1])]), foot: ['Total expenses', M(r.expTotal)] }
      ];
    }
  }
}
function reportPdf(from, to) { withMergedDB(from, to, () => reportPdfInner(from, to)); }
function reportPdfInner(from, to) {
  const r = computeReport(from, to);
  const typeName = (REPORT_TYPES.find(t => t.id === REPORT_TYPE) || {}).label || 'Report';
  savePdf(`kamar-mashani-${REPORT_TYPE}_${from || 'start'}_${to || 'today'}.pdf`, typeName, periodLabel(from, to), reportPdfSections(r));
}

/* =========================================================================
   DATABASE SYNC (renderer side)
   The main process owns the timers and the files; here we just show status in
   the topbar chip, react to "new data arrived" events, and let the owner set
   the role + folder from Settings.
   ========================================================================= */
let syncOkTimer = null;

/* Repaint the little topbar chip from a state event sent by main. */
function renderSyncChip(st) {
  const chip = $('#syncChip'), ic = $('#syncIc'), tx = $('#syncTx');
  if (!chip) return;
  const enabled = SYNC && SYNC.enabled && SYNC.folder;
  if (!enabled || (st && st.state === 'off')) { chip.classList.add('hidden'); return; }
  chip.classList.remove('hidden');
  const roleWord = (SYNC.role === 'child') ? 'Child' : 'Parent';
  const cls = ['idle', 'syncing', 'ok', 'wait', 'err'];
  const set = (c, icon, text, title) => {
    chip.classList.remove(...cls);
    if (c) chip.classList.add(c);
    ic.textContent = icon;
    tx.textContent = text;
    chip.title = title;
  };
  const state = st ? st.state : 'idle';
  if (state === 'syncing') {
    set('syncing', '⟳', SYNC.role === 'child' ? 'Checking…' : 'Uploading…', 'Database sync in progress');
  } else if (state === 'synced') {
    // A successful sync flashes a green tick, then settles to the idle "last
    // synced" label after a moment.
    const when = new Date(st.at || Date.now());
    const offline = st.online === false;
    set('ok', '✓', offline ? 'Synced (offline)' : 'Synced', `${roleWord} · last synced ${when.toLocaleTimeString()}`);
    clearTimeout(syncOkTimer);
    syncOkTimer = setTimeout(() => renderSyncChip({ state: 'idle', at: when.getTime(), online: st.online }), 4000);
  } else if (state === 'wait' || state === 'waiting') {
    set('wait', '…', 'Waiting', `${roleWord} · waiting for the Parent's first upload`);
  } else if (state === 'error') {
    set('err', '!', 'Sync error', (st.result && st.result.reason) || 'Sync error — open Settings');
  } else {
    // idle
    const last = SYNC.role === 'child' ? SYNC.lastPullAt : SYNC.lastPushAt;
    const lbl = last ? new Date(last).toLocaleTimeString() : '—';
    set('idle', SYNC.role === 'child' ? '⬇' : '⬆', `${roleWord}`,
        `${roleWord} sync · last ${SYNC.role === 'child' ? 'download' : 'upload'} ${lbl}`);
  }
}

/* Wire up the live sync events once, at boot. */
function wireSync() {
  // clicking the chip runs a sync immediately
  const chip = $('#syncChip');
  if (chip) chip.onclick = async () => {
    if (!SYNC || !SYNC.enabled) { go('settings'); return; }
    await window.api.syncNow();
  };
  window.api.onSyncState((st) => renderSyncChip(st));
  // Child received a newer book from the Parent — reload it and redraw.
  window.api.onSyncDbUpdated(async (info) => {
    DB = await window.api.getDB();
    closeModal();
    render();
    refreshChrome();
    const c = info && info.counts;
    toast(c ? `Synced from Parent · ${nf(c.fuelSales,0)} sales, ${nf(c.ledger,0)} cash moves` : 'Synced new data from Parent', 'ok');
  });
}

/* ---------------- SETTINGS ---------------- */
SUB.settings = () => 'Data location, sync, backup, restore, reset';
/* One-line summary of what is in the currently-loaded book — shown on Settings
   and reused to confirm a folder transfer worked. */
function dataCountsLine() {
  const n = k => Array.isArray(DB[k]) ? DB[k].length : 0;
  const ws = n('svcIncome') + n('svcExpense') + n('oilIncome') + n('oilExpense') + n('tyreIncome') + n('tyreExpense');
  return `${nf(n('fuelSales'),0)} fuel sales · ${nf(n('purchases'),0)} purchases · ${nf(n('expenses'),0)} expenses · `
       + `${nf(n('customers'),0)} customers · ${nf(n('ledger'),0)} cash/bank movements · ${nf(n('bankAccounts'),0)} banks · ${nf(ws,0)} workshop entries`;
}
/* The Database Sync card on the Settings screen. */
function syncSettingsCard() {
  const sc = SYNC || { enabled: false, role: 'parent', folder: '' };
  const parentOn = sc.role !== 'child';
  const lastPush = sc.lastPushAt ? new Date(sc.lastPushAt).toLocaleString() : '—';
  const lastPull = sc.lastPullAt ? new Date(sc.lastPullAt).toLocaleString() : '—';
  return `
    <div class="card">
      <h3>🔄 Database Sync (Google Drive)</h3>
      <p class="muted" style="font-size:12.5px">Keep two PCs in step through a shared Google&nbsp;Drive folder. Install <b>Google Drive for Desktop</b> on both PCs and point both at the <b>same</b> Drive folder below. The <b>Parent</b> uploads everything every 5 minutes; each <b>Child</b> downloads it every 1 minute and stores it locally. Internet is only needed for Drive to move the file — the app keeps working offline and catches up when the connection returns.</p>

      <label class="login-field" style="flex-direction:row;align-items:center;gap:10px;margin:2px 0 10px">
        <input type="checkbox" id="syncEnabled" ${sc.enabled ? 'checked' : ''} style="width:16px;height:16px">
        <span style="font-size:13px;font-weight:600">Turn Database Sync on</span>
      </label>

      <div class="sync-roles">
        <label class="sync-role ${parentOn ? 'on' : ''}" id="syncRoleParent">
          <input type="radio" name="syncRole" value="parent" ${parentOn ? 'checked' : ''} hidden>
          <b>⬆ Parent (uploads)</b>
          <small>This PC is the master. Sends its data up every 5 minutes.</small>
        </label>
        <label class="sync-role ${!parentOn ? 'on' : ''}" id="syncRoleChild">
          <input type="radio" name="syncRole" value="child" ${!parentOn ? 'checked' : ''} hidden>
          <b>⬇ Child (downloads)</b>
          <small>This PC follows the Parent. Pulls fresh data every 1 minute.</small>
        </label>
      </div>

      <div class="field"><label>Shared Google Drive folder</label>
        <input id="syncFolder" value="${esc(sc.folder || '')}" placeholder="e.g. G:\\My Drive\\FuelFlowSync" readonly></div>
      <div class="flex">
        <button class="btn ghost" id="syncPick">Choose folder…</button>
        <button class="btn ghost" id="syncCheck">Check folder</button>
        <button class="btn" id="syncNow">Sync now</button>
      </div>

      <div class="sync-state-line" id="syncStateLine"><span class="dot"></span><span id="syncStateText">Not syncing yet.</span></div>
      <div class="muted" style="font-size:12px;margin-top:6px">
        Last upload (Parent): <b>${esc(lastPush)}</b> &nbsp;·&nbsp; Last download (Child): <b>${esc(lastPull)}</b>
        ${sc.lastError ? `<br><span style="color:var(--bad)">Last problem: ${esc(sc.lastError)}</span>` : ''}
      </div>
      <p class="muted" style="font-size:11.5px;margin-top:8px">⚠ On a <b>Child</b> PC the downloaded data <b>replaces</b> the local book each time the Parent sends a newer copy (a safety copy is kept in <b>_sync-backups</b> first). Enter and edit records on the Parent PC; use Children to view.</p>
    </div>`;
}

/* Which settings module is currently open. Each module has its own button on the
   Settings screen so the screen shows one thing at a time instead of one long
   cluttered scroll. Session-only — Settings always opens on "Station". */
let SETTINGS_TAB = 'station';

/* The button strip across the top of Settings — one button per module. Owner-only
   modules carry the owner-only class so employees never see them. */
const SETTINGS_MODULES = [
  { id:'station',  label:'🏪 Station' },
  { id:'data',     label:'📁 Data folder' },
  { id:'database', label:'🔄 Database' },
  { id:'transfer', label:'📦 Move to another PC' },
  { id:'owner',    label:'🔑 Owner password', ownerOnly:true },
  { id:'backup',   label:'💾 Backup & restore' },
  { id:'reset',    label:'⚠ Reset', danger:true }
];

/* The "Year-end archives" card shown under Settings → Data folder. */
function archiveSettingsHTML() {
  const cutoff = archiveCutoffYear();
  const archived = ARCHIVE_INDEX.slice();
  const pending = pendingArchiveYears();
  const isChild = SYNC && SYNC.enabled && SYNC.role === 'child';
  return `
    <div class="card">
      <h3>🗄 Year-end archives</h3>
      <p class="muted" style="font-size:12.5px">Closed years are moved out of the live book (the current and previous year always stay live) so the app stays fast no matter how many years pass. Archived years still appear in <b>Reports</b> when you pick their dates — this happens automatically, but you can run it now. Files are kept in an <b>archives</b> folder beside your data and are included when you copy the data folder.</p>
      <div class="muted" style="font-size:12.5px;margin:2px 0 10px">
        Archived so far: <b>${archived.length ? esc(archived.join(', ')) : 'none yet'}</b><br>
        Ready to archive now (${cutoff} and older): <b>${pending.length ? esc(pending.join(', ')) : 'nothing yet'}</b>
      </div>
      ${isChild
        ? `<p class="muted" style="font-size:12px">This PC is a sync <b>Child</b> (viewer). Archiving runs on the <b>Parent</b> PC; the archive files then arrive here automatically.</p>`
        : `<button class="btn" id="archiveNow" ${pending.length ? '' : 'disabled'}>Archive closed years now</button>`}
    </div>`;
}

/* The card(s) for a single settings module. Only the open module is rendered, so
   binders must guard for elements that may not be on screen. */
function settingsPane(tab) {
  const s = DB.settings;
  switch (tab) {
    case 'station':
      return `
        <div class="card"><h3>Station</h3>
          <div class="field"><label>Station name</label><input id="setName" value="${esc(s.stationName)}"></div>
          <div class="field"><label>Brand</label><input id="setBrand" value="${esc(s.brand)}"></div>
          <div class="field"><label>Currency</label><input id="setCur" value="${esc(s.currency)}"></div>
          <button class="btn" id="saveSettings">Save station settings</button>
        </div>`;
    case 'data':
      return `
        <div class="card"><h3>Data folder (D drive)</h3>
          <p class="muted" style="font-size:12.5px">All your records are stored in a single <b>db.json</b> inside this folder. Keep it on the D drive.</p>
          <div class="field"><label>Current data folder</label><input id="dataPath" value="${esc(CFG.dataPath)}" readonly></div>
          <div class="muted" style="font-size:12px;margin:-4px 0 10px">Loaded now: ${dataCountsLine()}</div>
          <div class="flex"><button class="btn ghost" id="changePath">Change folder…</button>
            <button class="btn ghost" id="openPath">Open folder</button></div>
        </div>${archiveSettingsHTML()}`;
    case 'database':
      return syncSettingsCard();
    case 'transfer':
      return `
        <div class="card">
          <h3>📦 Move this software to another PC</h3>
          <p class="muted" style="font-size:12.5px">Everything — sales, purchases, customers, banks &amp; cash, prices, stock, the workshop books and the owner password — lives in the single <b>db.json</b> in your data folder. To copy it all to another computer:</p>
          <ol class="help-steps">
            <li>Install this same software on the other PC.</li>
            <li><b>Close the app on both PCs</b> first (so nothing is mid-save while you copy).</li>
            <li>Copy the whole data folder — <b>${esc(CFG.dataPath)}</b>, the one containing <b>db.json</b> — onto the other PC (e.g. its <b>D:\\</b> drive or a USB stick).</li>
            <li>On the other PC open <b>Settings → Data folder → Change folder…</b> and pick the folder you just copied. The app shows what it found and asks you to confirm before switching.</li>
          </ol>
          <p class="muted" style="font-size:12px">If you copy it to the same default location (<b>D:\\KamarMashaniFS_Data</b>) on the other PC, the app picks it up automatically on first launch — no need to change the folder. To bring later changes across, copy the newer <b>db.json</b> again, or use <b>Backup → Restore</b> below.</p>
        </div>`;
    case 'owner':
      return `
        <div class="card"><h3>Owner mode &amp; password</h3>
          <p class="muted" style="font-size:12.5px">The app starts in <b>Employee mode</b> each launch. Employees cannot see profit figures or the Reports tab. Unlock <b>Owner mode</b> from the sidebar with this password.</p>
          <div class="field"><label>New owner password</label><input id="setOwnPw" type="password" autocomplete="off" placeholder="Leave blank to keep current"></div>
          <div class="field"><label>Confirm new password</label><input id="setOwnPw2" type="password" autocomplete="off" placeholder="Re-type new password"></div>
          <button class="btn" id="saveOwnPw">Save owner password</button>
        </div>`;
    case 'backup':
      return `
        <div class="card"><h3>Backup &amp; restore</h3>
          <p class="muted" style="font-size:12.5px">Back up to any folder, the D drive or a USB stick. Restore reads a backup file and replaces all current data — another safe way to move everything to a second PC. A backup is only adopted if the file is valid.</p>
          <div class="flex"><button class="btn" id="backupNow">Backup now…</button>
            <button class="btn ghost" id="restoreNow">Restore from backup…</button></div>
        </div>`;
    case 'reset':
      return `
        <div class="card" style="border-color:var(--shell-red-dim)"><h3 style="color:#ff8585">Danger zone</h3>
          <p class="muted" style="font-size:12.5px">Reset deletes <b>everything</b> — sales, customers, expenses, prices and stock — and cannot be undone. Hardware (tanks &amp; nozzles) is kept but emptied.</p>
          <button class="btn danger" id="resetAll">Reset all data</button>
        </div>`;
    default:
      return '';
  }
}

VIEWS.settings = () => {
  // An employee should never land on (or see) an owner-only module.
  const mod = SETTINGS_MODULES.find(m => m.id === SETTINGS_TAB);
  if (!mod || (mod.ownerOnly && !isOwner())) SETTINGS_TAB = 'station';
  const tabs = SETTINGS_MODULES.map(m =>
    `<button class="settings-tab${m.id === SETTINGS_TAB ? ' active' : ''}${m.ownerOnly ? ' owner-only' : ''}${m.danger ? ' danger' : ''}" data-stab="${m.id}">${m.label}</button>`
  ).join('');
  return `
    <div class="settings-tabs">${tabs}</div>
    <div class="settings-pane" id="settingsPane">${settingsPane(SETTINGS_TAB)}</div>`;
};
function bindSettings() {
  // Switch modules: change the open tab, redraw the pane, and re-wire its handlers.
  $$('[data-stab]').forEach(b => b.onclick = () => {
    SETTINGS_TAB = b.dataset.stab;
    $$('[data-stab]').forEach(x => x.classList.toggle('active', x.dataset.stab === SETTINGS_TAB));
    const pane = $('#settingsPane');
    if (pane) pane.innerHTML = settingsPane(SETTINGS_TAB);
    bindSettingsPane();
  });
  bindSettingsPane();
}
/* Wire the handlers for whichever settings module is currently on screen. Every
   lookup is guarded because only one module is rendered at a time. */
function bindSettingsPane() {
  bindSyncSettings();
  const saveSet = $('#saveSettings');
  if (saveSet) saveSet.onclick = async () => {
    Object.assign(DB.settings, { stationName:$('#setName').value.trim(), brand:$('#setBrand').value.trim(),
      currency:$('#setCur').value.trim()||'PKR' });
    if (!(await save())) return false; toast('Settings saved','ok'); $('#dataPathLabel').textContent = CFG.dataPath;
  };
  const archNow = $('#archiveNow');
  if (archNow) archNow.onclick = () => {
    if (!isOwner()) { toast('Switch to Owner mode to archive', 'bad'); return; }
    const pend = pendingArchiveYears();
    if (!pend.length) { toast('Nothing old enough to archive yet', 'bad'); return; }
    requirePassword(async () => {
      const res = await runArchive({ silent: true });
      toast(res.moved ? `Archived ${res.years.join(', ')} · ${nf(res.moved, 0)} records moved` : 'Nothing to archive', res.moved ? 'ok' : 'bad');
      updateArchiveBanner();
      const pane = $('#settingsPane');
      if (pane) { pane.innerHTML = settingsPane(SETTINGS_TAB); bindSettingsPane(); }
    }, `Archive ${pend.join(', ')}`,
       'This moves those closed years into archive files and keeps the live book small. Your balances stay exactly the same and the years remain viewable in Reports. Enter the security key to continue.');
  };

  const changePath = $('#changePath');
  if (changePath) changePath.onclick = async () => {
    const folder = await window.api.pickFolder();
    if (!folder) return;
    const info = await window.api.inspectFolder(folder);
    const doSwitch = async () => {
      CFG = await window.api.setDataPath(folder);
      DB  = await window.api.getDB();
      closeModal();
      toast('Data folder changed', 'ok');
      render(); refreshChrome();
    };
    if (info && info.hasDb && info.ok) {
      // A real book is here — show what it holds and confirm before adopting it.
      const c = info.counts;
      const when = info.savedAt ? new Date(info.savedAt).toLocaleString() : 'unknown';
      $('#modal').innerHTML = `
        <h2>Load data from this folder?</h2>
        <div class="modal-sub">${esc(folder)}</div>
        <div class="hint">This folder already contains a <b>db.json</b> (last saved ${esc(when)}, ${esc(String(info.sizeKB))} KB). Switching makes the app use it from now on.</div>
        <ul class="kv-list">
          <li><span>Fuel sales</span><b>${nf(c.fuelSales,0)}</b></li>
          <li><span>Purchases</span><b>${nf(c.purchases,0)}</b></li>
          <li><span>Expenses</span><b>${nf(c.expenses,0)}</b></li>
          <li><span>Customers</span><b>${nf(c.customers,0)}</b></li>
          <li><span>Cash / bank movements</span><b>${nf(c.ledger,0)}</b></li>
          <li><span>Bank accounts</span><b>${nf(c.banks,0)}</b></li>
          <li><span>Workshop entries</span><b>${nf(c.workshop,0)}</b></li>
        </ul>
        <div class="modal-actions">
          <button class="btn ghost" id="mCancel">Cancel</button>
          <button class="btn" id="mOk">Use this folder</button>
        </div>`;
      $('#modalWrap').classList.remove('hidden');
      $('#mCancel').onclick = closeModal;
      $('#mOk').onclick = doSwitch;
    } else if (info && info.hasDb && !info.ok) {
      // db.json is present but unreadable — refuse to switch, nothing is touched.
      $('#modal').innerHTML = `
        <h2>Damaged data file</h2>
        <div class="modal-sub">${esc(folder)}</div>
        <div class="hint danger-hint">The <b>db.json</b> in this folder could not be read, so it was <b>not</b> loaded and your current data is untouched. Copy the file again from the other PC — make sure that app was <b>closed</b> while copying — then try once more.</div>
        <div class="modal-actions"><button class="btn" id="mCancel">OK</button></div>`;
      $('#modalWrap').classList.remove('hidden');
      $('#mCancel').onclick = closeModal;
    } else {
      // No db.json here — warn that continuing starts a brand-new empty book.
      $('#modal').innerHTML = `
        <h2>This folder has no data yet</h2>
        <div class="modal-sub">${esc(folder)}</div>
        <div class="hint danger-hint">There is no <b>db.json</b> here. If you meant to load records copied from another PC, press Cancel and pick the folder that actually contains <b>db.json</b>. If you continue, a brand-new <b>empty</b> book is created in this folder.</div>
        <div class="modal-actions">
          <button class="btn ghost" id="mCancel">Cancel</button>
          <button class="btn danger" id="mOk">Create new empty book here</button>
        </div>`;
      $('#modalWrap').classList.remove('hidden');
      $('#mCancel').onclick = closeModal;
      $('#mOk').onclick = doSwitch;
    }
  };
  const openPath = $('#openPath');
  if (openPath) openPath.onclick = () => window.api.openPath(CFG.dataPath);
  const saveOwn = $('#saveOwnPw');
  if (saveOwn) saveOwn.onclick = async () => {
    const a = $('#setOwnPw').value, b = $('#setOwnPw2').value;
    if (!a) { toast('Enter a new password (or leave it to keep the current one)', 'bad'); return; }
    if (a !== b) { toast('The two passwords do not match', 'bad'); return; }
    DB.settings.ownerPassword = a;
    if (!(await save())) return false; toast('Owner password updated', 'ok');
    $('#setOwnPw').value = ''; $('#setOwnPw2').value = '';
  };
  const backupNow = $('#backupNow');
  if (backupNow) backupNow.onclick = async () => {
    const folder = await window.api.pickFolder();
    if (!folder) return;
    const dest = await window.api.backupCreate(folder);
    toast('Backup saved', 'ok');
    confirmModal('Backup created', dest, () => window.api.openPath(folder), 'Open folder', false);
  };
  const restoreNow = $('#restoreNow');
  if (restoreNow) restoreNow.onclick = async () => {
    const file = await window.api.backupPickFile();
    if (!file) return;
    confirmModal('Restore this backup?', `This replaces ALL current data with:\n${file}`, async () => {
      await window.api.backupRestore(file);
      DB = await window.api.getDB();
      toast('Data restored','ok'); render();
    }, 'Restore');
  };
  const resetAll = $('#resetAll');
  if (resetAll) resetAll.onclick = () => {
    $('#modal').innerHTML = `
      <h2>Reset all data?</h2>
      <div class="modal-sub">This permanently deletes all sales, customers, expenses, prices and stock. There is no undo — consider taking a backup first.</div>
      <div class="field"><label>Enter security key to confirm *</label>
        <input id="resetKey" type="password" inputmode="numeric" autocomplete="off" placeholder="Security key"></div>
      <div class="modal-actions">
        <button class="btn ghost" id="cNo">Cancel</button>
        <button class="btn danger" id="cYes">Yes, delete everything</button>
      </div>`;
    $('#modalWrap').classList.remove('hidden');
    const key = $('#resetKey');
    $('#cNo').onclick = closeModal;
    const doReset = async () => {
      if (key.value.trim() !== '6310') {
        key.style.borderColor = 'var(--bad)';
        toast('Incorrect security key', 'bad');
        return;
      }
      await window.api.resetData();
      DB = await window.api.getDB();
      closeModal();
      toast('All data has been reset', 'ok');
      render();
    };
    $('#cYes').onclick = doReset;
    key.onkeydown = (e) => { if (e.key === 'Enter') doReset(); };
    setTimeout(() => key.focus(), 30);
  };
}

/* Wire the Database Sync card. Mutating settings goes through the main process
   (window.api.setSync) which persists them and (re)starts the timers. */
function bindSyncSettings() {
  if (!$('#syncEnabled')) return;   // card not on screen

  const persist = async (patch) => {
    SYNC = await window.api.setSync(patch);
    renderSyncChip(SYNC.enabled ? { state: 'idle' } : { state: 'off' });
    setSyncStateText();
  };

  $('#syncEnabled').onchange = async (e) => {
    await persist({ enabled: e.target.checked });
    render();   // redraw so the card reflects the on/off state cleanly
  };

  const pickRole = async (role) => {
    if (!SYNC || SYNC.role === role) return;
    $('#syncRoleParent').classList.toggle('on', role === 'parent');
    $('#syncRoleChild').classList.toggle('on', role === 'child');
    await persist({ role });
    setSyncStateText(`Role set to ${role === 'child' ? 'Child (downloads)' : 'Parent (uploads)'}.`);
  };
  $('#syncRoleParent').onclick = () => pickRole('parent');
  $('#syncRoleChild').onclick  = () => pickRole('child');

  $('#syncPick').onclick = async () => {
    const folder = await window.api.pickFolder();
    if (!folder) return;
    $('#syncFolder').value = folder;
    await persist({ folder });
    setSyncStateText('Folder set. Use "Check folder" to confirm Drive can see it.');
  };

  $('#syncCheck').onclick = async () => {
    const folder = $('#syncFolder').value.trim();
    if (!folder) { setSyncStateText('Choose the shared Drive folder first.', 'err'); return; }
    setSyncStateText('Checking folder…');
    const info = await window.api.inspectSync(folder);
    if (!info.found) {
      setSyncStateText(`${info.online ? '' : 'Offline · '}${info.reason || 'No sync file yet'}`, info.online ? 'wait' : 'wait');
    } else {
      const c = info.counts || {};
      const when = info.savedAt ? new Date(info.savedAt).toLocaleString() : 'unknown';
      setSyncStateText(`Found upload from ${info.origin || 'Parent'} (${when}) · ${nf(c.fuelSales||0,0)} sales, ${nf(c.ledger||0,0)} cash moves, ${nf(c.customers||0,0)} customers.`, 'ok');
    }
  };

  $('#syncNow').onclick = async () => {
    if (!SYNC || !SYNC.enabled) { setSyncStateText('Turn Database Sync on first.', 'err'); return; }
    if (!SYNC.folder) { setSyncStateText('Choose the shared Drive folder first.', 'err'); return; }
    setSyncStateText('Syncing now…');
    const r = await window.api.syncNow();
    if (r && r.ok) {
      if (r.action === 'pushed') setSyncStateText('Uploaded the current book to Drive.', 'ok');
      else if (r.action === 'applied') setSyncStateText('Downloaded a newer book from the Parent.', 'ok');
      else setSyncStateText('Already up to date.', 'ok');
    } else if (r && r.action === 'waiting') {
      setSyncStateText(r.reason || 'Waiting for the Parent to upload.', 'wait');
    } else {
      setSyncStateText((r && r.reason) || 'Sync did not run.', 'err');
    }
  };

  setSyncStateText();
}

/* Update the one-line status under the sync card (kind: '', 'ok', 'wait', 'err'). */
function setSyncStateText(msg, kind = '') {
  const line = $('#syncStateLine'), txt = $('#syncStateText');
  if (!line || !txt) return;
  line.classList.remove('ok', 'wait', 'err');
  if (kind) line.classList.add(kind);
  if (msg) { txt.textContent = msg; return; }
  // default summary when no explicit message
  if (!SYNC || !SYNC.enabled) { txt.textContent = 'Database Sync is off.'; return; }
  if (!SYNC.folder) { txt.textContent = 'On — now choose the shared Drive folder.'; line.classList.add('wait'); return; }
  const roleWord = SYNC.role === 'child' ? 'Child — downloads every 1 minute' : 'Parent — uploads every 5 minutes';
  txt.textContent = `On · ${roleWord}.`;
  line.classList.add('ok');
}

/* =========================================================================
   ROUTER / SHELL
   ========================================================================= */
const BINDERS = {
  dashboard: bindDashboard, sale: bindSale, shift: bindShift, tanks: bindTanks,
  prices: bindPrices, purchases: bindPurchases,
  svcstation: () => bindCounter('svcstation'),
  oilchange:  () => bindCounter('oilchange'),
  tyreshop:   () => bindCounter('tyreshop'),
  banks: bindBanks, credit: bindCredit, suppliers: bindSuppliers, expenses: bindExpenses, income: bindIncome,
  reports: bindReports, settings: bindSettings
};
const TITLES = {
  dashboard:'Dashboard', sale:'Record Sale', shift:'Shift Close', tanks:'Tanks',
  prices:'Prices', purchases:'Purchases',
  svcstation:'Service Station', oilchange:'Oil Change', tyreshop:'Tyre Shop',
  banks:'Banks & Cash', credit:'Credit & Customers', suppliers:'Credit & Suppliers', expenses:'Expenses', income:'Other Income',
  reports:'Reports', settings:'Settings'
};

/* Views that fill the screen as one fixed (immovable) page with no scrollbar.
   Shift Close is intentionally NOT here: once a shift is loaded its body can be
   tall, so the tab must scroll as a page — otherwise the variance history below
   gets crushed to zero height and clipped off-screen. */
const NO_SCROLL = new Set(['dashboard', 'svcstation', 'oilchange', 'tyreshop']);

/* Calendar control: pick a previous day to enter forgotten records into, or
   jump back to today. It lives on the topbar ribbon (extreme right) and is only
   shown on the dashboard. */
function dashDatePickHTML() {
  const today = businessDate();
  const liveDay = liveBusinessDate();
  return `
    <div class="dd-pick${ACTIVE_DATE ? ' back' : ''}">
      <label for="dashDate">📅 Go to day</label>
      <input type="date" id="dashDate" value="${esc(today)}" max="${esc(liveDay)}">
      ${ACTIVE_DATE ? `<label for="dashTime">Time</label>
      <input type="time" id="dashTime" step="60" value="${esc(ACTIVE_TIME || '')}" title="Time for new entries on the selected date. Leave blank to use the current time.">
      <button class="btn sm" id="dashToday">Back to today</button>` : ''}
    </div>`;
}

function render() {
  $('#content').innerHTML = VIEWS[CURRENT]();
  $('#content').classList.toggle('no-scroll', NO_SCROLL.has(CURRENT));
  $('#content').classList.toggle('hide-scroll', CURRENT === 'sale');
  $('#viewTitle').textContent = TITLES[CURRENT];
  $('#viewSub').textContent = SUB[CURRENT] ? SUB[CURRENT]() : '';
  $('#topbarDatePick').innerHTML = CURRENT === 'dashboard' ? dashDatePickHTML() : '';
  // Test button lives next to the title; only meaningful on the dashboard.
  const tb = $('#testModeBtn');
  if (tb) {
    tb.hidden = CURRENT !== 'dashboard';
    tb.classList.toggle('on', TEST_MODE);
    tb.textContent = TEST_MODE ? '🧪 Test mode ON' : '🧪 Test';
  }
  // Eye button blurs/reveals the dashboard figures; only shown on the dashboard.
  const eb = $('#dashEyeBtn');
  if (eb) {
    eb.hidden = CURRENT !== 'dashboard';
    applyDashPrivacy();
  }
  BINDERS[CURRENT] && BINDERS[CURRENT]();
}
/* Views only the owner may open. */
const OWNER_VIEWS = new Set(['reports']);
function go(view) {
  // An employee cannot open owner-only screens, even via a stale button.
  if (OWNER_VIEWS.has(view) && !isOwner()) {
    toast('Switch to Owner mode to open Reports', 'bad');
    return;
  }
  CURRENT = view;
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  render();
}
function refreshChrome() {
  $('#dataPathLabel').textContent = CFG.dataPath;
}

/* Show/hide the app-wide "you are on a past day" warning bar. */
function updateBackdateBanner() {
  const bar = $('#backdateBar'); if (!bar) return;
  if (ACTIVE_DATE) {
    $('#backdateDay').textContent = prettyDay(ACTIVE_DATE) + (ACTIVE_TIME ? ' at ' + ACTIVE_TIME : ' (current clock time)');
    bar.classList.remove('hidden');
  } else {
    bar.classList.add('hidden');
  }
}
/* Year-end reminder / "old years ready to archive" notice. Dismissible per session. */
let ARCHIVE_NOTICE_OFF = false;
function updateArchiveBanner() {
  const bar = $('#archiveBar'); if (!bar) return;
  if (ARCHIVE_NOTICE_OFF) { bar.classList.add('hidden'); return; }
  const now = new Date();
  const pending = pendingArchiveYears();
  const isChild = SYNC && SYNC.enabled && SYNC.role === 'child';
  let msg = '';
  if (pending.length) {
    msg = isChild
      ? `Old years (${pending.join(', ')}) can be archived on the Parent PC to keep things fast.`
      : `Old years (${pending.join(', ')}) are ready to archive. Open Settings → Data folder → “Archive closed years”.`;
  } else if (now.getMonth() === 11) {   // December — gentle year-end nudge
    msg = `Year end is near. Once ${now.getFullYear() - 1} is fully closed, old years are archived automatically to keep the app fast — you can also do it now in Settings.`;
  }
  const tx = $('#archiveText');
  if (msg && tx) { tx.textContent = msg; bar.classList.remove('hidden'); }
  else bar.classList.add('hidden');
}

/* Friendly day label, e.g. "Mon, 15 Jun 2026", from a yyyy-mm-dd string. */
function prettyDay(d) {
  const [y, m, da] = String(d).split('-').map(Number);
  if (!y) return d;
  return new Date(y, m - 1, da).toLocaleDateString('en-PK',
    { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
}

function startClock() {
  const tick = () => {
    const now = new Date();
    $('#clock').textContent = now.toLocaleDateString('en-PK',{weekday:'short',day:'2-digit',month:'short'}) + '  ' + hm(now);
  };
  tick(); setInterval(tick, 1000 * 20);
}

/* ---------- LOGIN GATE ----------
   A simple username + password sign-in shown after the splash, before the app
   can be used. Both credentials are "admin". */
const APP_CREDENTIALS = { user: 'admin', pass: 'admin' };
function showLogin() {
  const login = $('#login');
  if (!login) return;
  const userEl = $('#loginUser'), passEl = $('#loginPass'),
        errEl  = $('#loginErr'),  form   = $('#loginForm');
  login.classList.remove('hidden');
  setTimeout(() => userEl && userEl.focus(), 80);
  const fail = (msg) => {
    if (errEl) errEl.textContent = msg;
    login.classList.add('shake');
    setTimeout(() => login.classList.remove('shake'), 420);
    if (passEl) { passEl.value = ''; passEl.focus(); }
  };
  form.onsubmit = (e) => {
    if (e) e.preventDefault();
    const u = (userEl ? userEl.value : '').trim().toLowerCase();
    const p = passEl ? passEl.value : '';
    if (u === APP_CREDENTIALS.user && p === APP_CREDENTIALS.pass) {
      if (errEl) errEl.textContent = '';
      login.classList.add('hide');                         // fade out
      setTimeout(() => { login.classList.add('hidden'); login.classList.remove('hide'); }, 460);
    } else {
      fail('Wrong username or password');
    }
  };
}

async function boot() {
  const splash   = $('#splash');
  const statusEl = $('#splashStatus');
  const started  = Date.now();
  const MIN_SPLASH = 4000;   // keep the loading screen up for at least ~4s
  const setStatus = (msg) => { if (statusEl && splash && !splash.classList.contains('hide')) statusEl.textContent = msg; };

  // Friendly status messages cycle while the (very fast) setup runs underneath.
  [[600,'Loading your data…'], [1500,'Checking records…'],
   [2400,'Refreshing balances…'], [3300,'Almost ready…']]
    .forEach(([t, msg]) => setTimeout(() => setStatus(msg), t));

  try {
    setStatus('Loading settings…');
    CFG = await window.api.getConfig();
    DB  = await window.api.getDB();
    SYNC = await window.api.getSync();
    // Car wash is tracked under the Service Station — drop it as an Other Income
    // account so it no longer appears as an option (existing records are kept).
    if (Array.isArray(DB.incomeCategories)) {
      const before = DB.incomeCategories.length;
      DB.incomeCategories = DB.incomeCategories.filter(c => String(c).toLowerCase() !== 'car wash');
      if (DB.incomeCategories.length !== before) await window.api.saveDB(DB);
    }
    // Seed FIFO cost layers for tanks created before FIFO existed: one opening
    // layer per tank from its current stock & cost. Save once if anything seeded.
    if (Array.isArray(DB.tanks)) {
      let seeded = false;
      DB.tanks.forEach(t => { if (!Array.isArray(t.lots)) { ensureLots(t); seeded = true; } });
      if (seeded) await window.api.saveDB(DB);
    }
    $$('.nav-item').forEach(b => b.onclick = () => go(b.dataset.view));
    $('#backdateExit').onclick = () => setActiveDate(null);
    $('#testModeBtn').onclick = toggleTestMode;
    $('#roleSwitch').onclick = toggleRole;
    const archDismiss = $('#archiveBarDismiss');
    if (archDismiss) archDismiss.onclick = () => { ARCHIVE_NOTICE_OFF = true; updateArchiveBanner(); };
    applyRole();              // start every session in Employee mode
    wireSync();               // listen for sync events + paint the topbar chip
    renderSyncChip(SYNC && SYNC.enabled && SYNC.folder ? { state: 'idle' } : { state: 'off' });
    refreshChrome();
    updateBackdateBanner();
    startClock();
    await refreshArchiveIndex();   // know which closed years already have archive files
    await maybeAutoArchive();      // move any newly-closed years out of the live book
    updateArchiveBanner();
    go('dashboard');          // app is fully built behind the splash
  } catch (e) {
    setStatus('Could not load data — starting anyway…');
  }

  // Hide the splash only once setup is done AND the minimum time has passed.
  const wait = Math.max(0, MIN_SPLASH - (Date.now() - started));
  setTimeout(() => {
    setStatus('Ready');
    showLogin();                                // reveal the login gate beneath the splash
    if (splash) {
      splash.classList.add('hide');
      setTimeout(() => splash.remove(), 600);   // remove after the fade-out
    }
  }, wait);
}
boot();
