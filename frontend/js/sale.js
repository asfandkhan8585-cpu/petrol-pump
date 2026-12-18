'use strict';

/* ---------------- RECORD SALE (fast grid) ---------------- */
SUB.sale = () => 'Quickly record meter readings for every nozzle';
VIEWS.sale = () => {
  const rows = DB.dispensers.flatMap(d => d.nozzles.map(n => {
    const t = tank(n.tank);
    return { d, n, t };
  }));
  return `<div class="card">
    <h3>All nozzles</h3>
    ${table(
      [
        { h:'Disp', render:r=>r.d.id },
        { h:'Nozzle', render:r=>`<b>${esc(r.n.id.toUpperCase())}</b>` },
        { h:'Fuel', render:r=>`<span class="tag ${r.n.fuel}">${fuelLabel(r.n.fuel)}</span>` },
        { h:'Tank', render:r=>r.n.tank },
        { h:'Rate/L', num:true, render:r=>nf(r.t.sellPrice) },
        { h:'Current meter', num:true, render:r=>nf(r.n.reading) },
        { h:'', render:r=>`<button class="btn sm" data-noz="${r.n.id}">Record</button>` }
      ], rows)}
  </div>`;
};
const bindSale = bindDashboard;
