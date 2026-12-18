'use strict';

/* =========================================================================
   UNIVERSAL REPORT — a full, Excel-style day-by-day sheet. Every calendar day
   in the chosen range gets a row (newest at the top, going down to the From
   date). Each day shows fuel sold split into Petrol / V-Power / Diesel in both
   litres and rupees, the day's total sale, and the day's profit broken into
   fuel, service station, oil change and tyre shop — both gross and net (after
   that day's expenses). The footer adds everything up. It only renders when the
   user clicks "View report".
   ========================================================================= */

/* Decide the actual start/end dates. If the user left From/To empty we fall
   back to the earliest / latest dated record so "All time" still works. */
function universalRange(r, from, to) {
  let start = from, end = to;
  if (!start || !end) {
    const all = [];
    [r.fs, r.svc, r.oil, r.pos, r.air, r.inc, r.exp].forEach(a => a.forEach(x => x.date && all.push(x.date)));
    all.sort();
    if (!start) start = all[0] || businessDate();
    if (!end)   end   = all[all.length - 1] || businessDate();
  }
  if (start > end) { const t = start; start = end; end = t; }
  return [start, end];
}
/* List every calendar day from `end` down to `start` (descending). */
function eachDateDesc(start, end) {
  const out = [];
  const s = new Date(start + 'T00:00:00');
  let d = new Date(end + 'T00:00:00');
  let guard = 0;
  while (d >= s && guard++ < 4000) { out.push(ymd(d)); d.setDate(d.getDate() - 1); }
  return out;
}
function universalRows(r, from, to) {
  const [start, end] = universalRange(r, from, to);
  // Bucket every record by its date ONCE (O(n)) so each day is a fast lookup
  // instead of re-scanning the whole arrays for every day (which was
  // O(days × records) and got slow over multi-year ranges).
  const bucket = (arr, key = 'date') => {
    const m = new Map();
    for (const x of arr) { const k = x[key]; let g = m.get(k); if (!g) m.set(k, g = []); g.push(x); }
    return m;
  };
  const fsB = bucket(r.fs), svcB = bucket(r.svc), oilB = bucket(r.oil), posB = bucket(r.pos),
        airB = bucket(r.air), incB = bucket(r.inc), expB = bucket(r.exp), shB = bucket(r.shifts, 'day');
  const get = (m, d) => m.get(d) || [];
  const L = arr => arr.reduce((a, s) => a + s.litres, 0);
  const A = arr => arr.reduce((a, s) => a + s.amount, 0);
  return eachDateDesc(start, end).map(d => {
    const fsd = get(fsB, d);
    const pet = fsd.filter(s => s.fuel === 'petrol');
    const vp  = fsd.filter(s => s.fuel === 'v_power');
    const di  = fsd.filter(s => s.fuel === 'diesel');
    const petL = L(pet), petA = A(pet), vpL = L(vp), vpA = A(vp), diL = L(di), diA = A(di);
    const fuelMargin = fsd.reduce((a, s) => a + s.margin, 0);
    const svc  = get(svcB, d).reduce((a, s) => a + (s.amount - s.cost), 0);
    const oil  = get(oilB, d).reduce((a, s) => a + s.profit, 0);
    const tyre = get(posB, d).reduce((a, s) => a + s.profit, 0);
    const other = get(airB, d).reduce((a, s) => a + s.amount, 0)
                + get(incB, d).reduce((a, s) => a + s.amount, 0);
    const exp  = get(expB, d).reduce((a, s) => a + s.amount, 0);
    const gross = fuelMargin + svc + oil + tyre + other;
    // Stock & variance for the day — taken from the shift(s) closed that day.
    const sh = get(shB, d);
    const hasShift = sh.length > 0;
    const sumT = (key, fuel) => sh.reduce((a, s) => a + (s.tanks || [])
      .filter(t => !fuel || t.fuel === fuel)
      .reduce((b, t) => b + (t[key] || 0), 0), 0);
    const bookStock = hasShift ? +sumT('bookStock').toFixed(2) : null;
    const physStock = hasShift ? +sumT('physicalStock').toFixed(2) : null;
    const varStock  = hasShift ? +sumT('varianceL').toFixed(2) : null;
    // Book stock broken down by fuel.
    const bookPet = hasShift ? +sumT('bookStock', 'petrol').toFixed(2) : null;
    const bookVp  = hasShift ? +sumT('bookStock', 'v_power').toFixed(2) : null;
    const bookDi  = hasShift ? +sumT('bookStock', 'diesel').toFixed(2) : null;
    // Physical stock broken down by fuel.
    const physPet = hasShift ? +sumT('physicalStock', 'petrol').toFixed(2) : null;
    const physVp  = hasShift ? +sumT('physicalStock', 'v_power').toFixed(2) : null;
    const physDi  = hasShift ? +sumT('physicalStock', 'diesel').toFixed(2) : null;
    return {
      d, petL, petA, vpL, vpA, diL, diA,
      totL: petL + vpL + diL, totA: petA + vpA + diA,
      fuelMargin, svc, oil, tyre, other, exp, gross, net: gross - exp,
      bookStock, physStock, varStock, bookPet, bookVp, bookDi, physPet, physVp, physDi
    };
  });
}
/* Placeholder shown until the user explicitly asks to build the sheet. */
function renderUniversalPrompt() {
  $('#reportBody').innerHTML = `
    <div class="card no-print" style="text-align:center;padding:46px 20px">
      <div style="font-size:34px;line-height:1">📊</div>
      <h3 style="margin:10px 0 4px">Universal Report</h3>
      <p class="muted" style="max-width:520px;margin:0 auto 18px">
        A complete Excel-style sheet of every day in your selected date range — total sale
        and profit per day (Petrol, V-Power, Diesel, and profit by counter), with grand
        totals at the bottom. Set the <b>From</b> / <b>To</b> dates above, then build it.</p>
      <button class="btn" id="viewUniversal" style="font-size:15px;padding:12px 30px">📊 View Report</button>
    </div>`;
  $('#viewUniversal').onclick = () => renderUniversal($('#rFrom').value, $('#rTo').value);
}
function renderUniversal(from, to) { withMergedDB(from, to, () => renderUniversalInner(from, to)); }
function renderUniversalInner(from, to) {
  const r = computeReport(from, to);
  const [start, end] = universalRange(r, from, to);
  const rows = universalRows(r, from, to);
  const S = k => rows.reduce((a, x) => a + x[k], 0);
  const period = `${start} → ${end}`;
  const header = `
    <div class="report-head">
      <div class="report-head-row">
        <div>
          <div class="rh-station">${esc(DB.settings.stationName || 'Kamar Mashani F/S')}</div>
          <div class="rh-sub">${esc(DB.settings.brand || '')} fuel station</div>
        </div>
        <div class="rh-right">
          <div class="rh-title">Universal report</div>
          <div class="rh-sub">Period: ${esc(start)} to ${esc(end)}</div>
          <div class="rh-sub">Generated: ${esc(ymd(new Date()))} ${esc(hm(new Date()))}</div>
        </div>
      </div>
    </div>`;
  const num = (n) => nf(n);
  const moneyCell = (n) => nf(n, 0);
  const profitCell = (n) => `<span class="${n < 0 ? 'neg' : (n > 0 ? 'pos' : '')}">${nf(n, 0)}</span>`;
  // Stock/variance cells show a dash on days with no shift closing.
  const stockCell = (n) => n == null ? '—' : nf(n);
  const varCell   = (n) => n == null ? '—' : `<span class="${n < 0 ? 'neg' : (n > 0 ? 'pos' : '')}">${nf(n)}</span>`;
  const body = rows.map(x => `
    <tr>
      <td class="xl-date">${esc(x.d)}</td>
      <td class="num">${num(x.petL)}</td><td class="num">${moneyCell(x.petA)}</td>
      <td class="num">${num(x.vpL)}</td><td class="num">${moneyCell(x.vpA)}</td>
      <td class="num">${num(x.diL)}</td><td class="num">${moneyCell(x.diA)}</td>
      <td class="num xl-strong">${num(x.totL)}</td><td class="num xl-strong">${moneyCell(x.totA)}</td>
      <td class="num">${stockCell(x.bookPet)}</td>
      <td class="num">${stockCell(x.bookVp)}</td>
      <td class="num">${stockCell(x.bookDi)}</td>
      <td class="num xl-strong">${stockCell(x.bookStock)}</td>
      <td class="num">${stockCell(x.physPet)}</td>
      <td class="num">${stockCell(x.physVp)}</td>
      <td class="num">${stockCell(x.physDi)}</td>
      <td class="num xl-strong">${stockCell(x.physStock)}</td>
      <td class="num">${varCell(x.varStock)}</td>
      <td class="num">${moneyCell(x.fuelMargin)}</td>
      <td class="num">${moneyCell(x.other)}</td>
      <td class="num xl-strong">${profitCell(x.gross)}</td>
      <td class="num">${moneyCell(x.exp)}</td>
      <td class="num xl-strong">${profitCell(x.net)}</td>
    </tr>`).join('');
  const sheet = `
    <div class="card">
      <h3 style="margin-top:0">Day-by-day sheet <span class="tag muted">${esc(period)} · ${nf(rows.length, 0)} days</span></h3>
      <div class="excel-wrap">
        <table class="excel">
          <thead>
            <tr class="xl-group">
              <th rowspan="2" class="xl-date">Date</th>
              <th colspan="2">Petrol</th>
              <th colspan="2">V-Power</th>
              <th colspan="2">Diesel</th>
              <th colspan="2" class="xl-total">Total sale</th>
              <th colspan="4">Book stock (L)</th>
              <th colspan="4">Physical stock (L)</th>
              <th rowspan="2" class="num">Variance (L)</th>
              <th colspan="3" class="xl-profit">Profit (Rs)</th>
              <th rowspan="2">Expenses</th>
              <th rowspan="2" class="xl-profit">Day profit</th>
            </tr>
            <tr class="xl-sub">
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num">Litres</th><th class="num">Rs</th>
              <th class="num xl-total">Litres</th><th class="num xl-total">Rs</th>
              <th class="num">Petrol</th><th class="num">V-Power</th><th class="num">Diesel</th><th class="num xl-total">Total</th>
              <th class="num">Petrol</th><th class="num">V-Power</th><th class="num">Diesel</th><th class="num xl-total">Total</th>
              <th class="num">Fuel</th><th class="num">Other</th><th class="num xl-profit">Gross</th>
            </tr>
          </thead>
          <tbody>${body || `<tr><td colspan="23" class="xl-empty">No days in this range.</td></tr>`}</tbody>
          <tfoot>
            <tr>
              <td class="xl-date">TOTAL</td>
              <td class="num">${num(S('petL'))}</td><td class="num">${moneyCell(S('petA'))}</td>
              <td class="num">${num(S('vpL'))}</td><td class="num">${moneyCell(S('vpA'))}</td>
              <td class="num">${num(S('diL'))}</td><td class="num">${moneyCell(S('diA'))}</td>
              <td class="num">${num(S('totL'))}</td><td class="num">${moneyCell(S('totA'))}</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">—</td>
              <td class="num">${varCell(rows.reduce((a, x) => a + (x.varStock || 0), 0))}</td>
              <td class="num">${moneyCell(S('fuelMargin'))}</td>
              <td class="num">${moneyCell(S('other'))}</td>
              <td class="num">${profitCell(S('gross'))}</td>
              <td class="num">${moneyCell(S('exp'))}</td>
              <td class="num">${profitCell(S('net'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div class="muted" style="margin-top:10px;font-size:11.5px">
        Litres &amp; Rs columns are fuel sold at sale price. <b>Book stock</b> and <b>Physical stock</b> (each split into Petrol / V-Power / Diesel and a total)
        and <b>Variance</b> (litres) come from that day's shift closing (a dash means no shift was closed that day). <b>Gross</b> is the day's total profit;
        <b>Day profit</b> = gross − that day's expenses.
      </div>
    </div>`;
  $('#reportBody').innerHTML = header + sheet;
}
