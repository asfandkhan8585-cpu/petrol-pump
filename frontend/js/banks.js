'use strict';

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
