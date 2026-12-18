'use strict';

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
