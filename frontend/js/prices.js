'use strict';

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
