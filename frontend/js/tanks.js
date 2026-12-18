'use strict';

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
