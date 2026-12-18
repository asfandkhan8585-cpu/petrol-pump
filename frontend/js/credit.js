'use strict';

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
