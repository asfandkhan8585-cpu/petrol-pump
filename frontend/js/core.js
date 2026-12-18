/* =========================================================================
   Kamar Mashani F/S — renderer application
   ========================================================================= */
'use strict';

let DB = null;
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
      throw new Error('Could not save.' + (res && res.error ? ' ' + res.error : ' No confirmation received.'));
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
