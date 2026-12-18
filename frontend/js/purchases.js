'use strict';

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
