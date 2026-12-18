'use strict';

/* =========================================================================
   SALE REPORT — fuel sales split by how they were paid (Cash / Credit / Bank),
   one row per day, in both litres and rupees at sale price, with a TOTAL footer
   that adds everything up. Laid out like the Universal report's day-by-day sheet.
   Test-mode sales are already excluded (computeReport filters !s.test).
   ========================================================================= */
function saleReportRows(r) {
  const byDate = {};
  const row = d => byDate[d] || (byDate[d] = { d, cashL:0, cashA:0, crL:0, crA:0, bankL:0, bankA:0,
    petL:0, petA:0, vpL:0, vpA:0, diL:0, diA:0 });
  r.fs.forEach(s => {
    const L = s.litres || 0, amt = s.amount || 0;
    const x = row(s.date);
    // Split by how it was paid…
    if (s.payment === 'credit') { x.crL += L; x.crA += amt; }
    else if (typeof s.payment === 'string' && s.payment.startsWith('bank:')) { x.bankL += L; x.bankA += amt; }
    else { x.cashL += L; x.cashA += amt; }   // 'cash' (and any legacy plain cash sale)
    // …and by which fuel it was (same litres/rupees, a different cut of the day).
    if (s.fuel === 'petrol')       { x.petL += L; x.petA += amt; }
    else if (s.fuel === 'v_power') { x.vpL  += L; x.vpA  += amt; }
    else if (s.fuel === 'diesel')  { x.diL  += L; x.diA  += amt; }
  });
  return Object.values(byDate)
    .map(x => ({ ...x, totL: x.cashL + x.crL + x.bankL, totA: x.cashA + x.crA + x.bankA }))
    .sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));   // newest day first, like Universal
}
function reportSale(r) {
  const rows = saleReportRows(r);
  const S = k => rows.reduce((a, x) => a + x[k], 0);
  const L = n => nf(n);
  const Rs = n => nf(n, 0);
  const period = `${esc(r.from || 'start')} → ${esc(r.to || 'today')} · ${nf(rows.length, 0)} days`;
  const body = rows.map(x => `
    <tr>
      <td class="xl-date">${esc(x.d)}</td>
      <td class="num">${L(x.cashL)}</td><td class="num">${Rs(x.cashA)}</td>
      <td class="num">${L(x.crL)}</td><td class="num">${Rs(x.crA)}</td>
      <td class="num">${L(x.bankL)}</td><td class="num">${Rs(x.bankA)}</td>
      <td class="num xl-strong">${L(x.totL)}</td><td class="num xl-strong">${Rs(x.totA)}</td>
    </tr>`).join('');
  const fuelBody = rows.map(x => `
    <tr>
      <td class="xl-date">${esc(x.d)}</td>
      <td class="num">${L(x.petL)}</td><td class="num">${Rs(x.petA)}</td>
      <td class="num">${L(x.vpL)}</td><td class="num">${Rs(x.vpA)}</td>
      <td class="num">${L(x.diL)}</td><td class="num">${Rs(x.diA)}</td>
      <td class="num xl-strong">${L(x.totL)}</td><td class="num xl-strong">${Rs(x.totA)}</td>
    </tr>`).join('');
  return `
    <div class="card">
      <h3 style="margin-top:0">Sale report — by payment <span class="tag muted">${period}</span></h3>
      <div class="excel-wrap">
        <table class="excel">
          <thead>
            <tr class="xl-group">
              <th rowspan="2" class="xl-date">Date</th>
              <th colspan="2">Cash sales</th>
              <th colspan="2">Credit sales</th>
              <th colspan="2">Bank sales</th>
              <th colspan="2" class="xl-total">Total sales</th>
            </tr>
            <tr class="xl-sub">
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num xl-total">Litres</th><th class="num xl-total">Rs</th>
            </tr>
          </thead>
          <tbody>${body || `<tr><td colspan="9" class="xl-empty">No fuel sales in this range.</td></tr>`}</tbody>
          <tfoot>
            <tr>
              <td class="xl-date">TOTAL</td>
              <td class="num">${L(S('cashL'))}</td><td class="num">${Rs(S('cashA'))}</td>
              <td class="num">${L(S('crL'))}</td><td class="num">${Rs(S('crA'))}</td>
              <td class="num">${L(S('bankL'))}</td><td class="num">${Rs(S('bankA'))}</td>
              <td class="num xl-total">${L(S('totL'))}</td><td class="num xl-total">${Rs(S('totA'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="muted" style="margin-top:10px;font-size:11.5px">
        Fuel sales split by how they were paid — <b>Cash</b>, <b>Credit</b> (udhaar) and <b>Bank</b> — in litres and rupees at sale price.
        The <b>Total sales</b> columns and the <b>TOTAL</b> row add them all up. Test-mode sales are excluded.
      </div>
    </div>
    <div class="card">
      <h3 style="margin-top:0">Sale report — by fuel <span class="tag muted">${period}</span></h3>
      <div class="excel-wrap">
        <table class="excel">
          <thead>
            <tr class="xl-group">
              <th rowspan="2" class="xl-date">Date</th>
              <th colspan="2">Petrol</th>
              <th colspan="2">V-Power</th>
              <th colspan="2">Diesel</th>
              <th colspan="2" class="xl-total">Total sales</th>
            </tr>
            <tr class="xl-sub">
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num xl-total">Litres</th><th class="num xl-total">Rs</th>
            </tr>
          </thead>
          <tbody>${fuelBody || `<tr><td colspan="9" class="xl-empty">No fuel sales in this range.</td></tr>`}</tbody>
          <tfoot>
            <tr>
              <td class="xl-date">TOTAL</td>
              <td class="num">${L(S('petL'))}</td><td class="num">${Rs(S('petA'))}</td>
              <td class="num">${L(S('vpL'))}</td><td class="num">${Rs(S('vpA'))}</td>
              <td class="num">${L(S('diL'))}</td><td class="num">${Rs(S('diA'))}</td>
              <td class="num xl-total">${L(S('totL'))}</td><td class="num xl-total">${Rs(S('totA'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="muted" style="margin-top:10px;font-size:11.5px">
        The same fuel sales split by product — <b>Petrol</b>, <b>V-Power</b> and <b>Diesel</b> — in litres and rupees at sale price.
        The <b>Total sales</b> columns match the by-payment table above (every sale counted once).
      </div>
    </div>`;
}
