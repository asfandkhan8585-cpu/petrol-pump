'use strict';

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
