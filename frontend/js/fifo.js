'use strict';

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
