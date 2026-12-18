'use strict';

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
