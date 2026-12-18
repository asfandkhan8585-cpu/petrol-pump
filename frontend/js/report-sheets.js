'use strict';

/* =========================================================================
   Render any report as an Excel-style sheet in the exact look of the Universal
   report: a card with a heading + period tag, a bordered `.excel` table, and an
   optional bold TOTAL footer row. Every other report builder below is built on
   this so they all share one consistent style.

   cols: [{ h, num?, strong?, total?, render(x) }]  — column spec
   rows: data array        foot: array of precomputed footer cell strings (or null)
   A `num` value to the right of a cell can carry a +/- colour via `signed()`.
   ========================================================================= */
function xlSheet(title, period, cols, rows, foot, emptyMsg, note) {
  const thCls = c => [c.num ? 'num' : '', c.total ? 'xl-total' : ''].filter(Boolean).join(' ');
  const tdCls = c => [c.num ? 'num' : '', c.strong ? 'xl-strong' : '', c.total ? 'xl-total' : ''].filter(Boolean).join(' ');
  const head = `<tr>${cols.map(c => `<th class="${thCls(c)}">${c.h}</th>`).join('')}</tr>`;
  const body = rows.length
    ? rows.map(x => `<tr>${cols.map(c => `<td class="${tdCls(c)}">${c.render(x)}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${cols.length}" class="xl-empty">${esc(emptyMsg || 'No data in this range.')}</td></tr>`;
  const footRow = foot ? `<tfoot><tr>${foot.map((cell, i) => {
    const c = cols[i] || {};
    return `<td class="${[c.num ? 'num' : '', c.total ? 'xl-total' : ''].filter(Boolean).join(' ')}">${cell}</td>`;
  }).join('')}</tr></tfoot>` : '';
  return `
    <div class="card">
      <h3 style="margin-top:0">${esc(title)} ${period ? `<span class="tag muted">${esc(period)}</span>` : ''}</h3>
      <div class="excel-wrap">
        <table class="excel">
          <thead>${head}</thead>
          <tbody>${body}</tbody>
          ${footRow}
        </table>
      </div>
      ${note ? `<div class="muted" style="margin-top:10px;font-size:11.5px">${note}</div>` : ''}
    </div>`;
}
/* Money/number with a +/- colour class, for inside Excel sheets. */
function signed(n, dp) { return `<span class="${n < 0 ? 'neg' : n > 0 ? 'pos' : ''}">${money(n)}</span>`; }

function reportPL(r, label) {
  const profitRows = [
    ['Fuel gross margin', r.fuelMargin],
    ['Service station', r.svcProfit],
    ['Oil change', r.oilProfit],
    ['Air shop', r.airProfit],
    ['Tyre Shop', r.posProfit],
    ...Object.entries(r.incByCat),
  ].filter(x => x[1] !== 0);
  const grossProfit = r.fuelMargin + r.svcProfit + r.oilProfit + r.airProfit + r.posProfit;
  const summary = [
    ['Total turnover', money(r.turnover)],
    ['Fuel sales', money(r.fuelAmt)],
    ['Gross profit', money(grossProfit)],
    ['Total expenses', money(r.expTotal)],
    ['Net profit', `<b class="${r.netProfit>=0?'pos':'neg'}">${money(r.netProfit)}</b>`]
  ];
  return `
    ${xlSheet('Summary', label,
      [{ h:'Metric', render:x=>x[0] }, { h:'Value', num:true, render:x=>x[1] }],
      summary, null, '')}
    ${xlSheet('Profit by source', '',
      [{ h:'Source', render:x=>esc(x[0]) }, { h:'Profit', num:true, render:x=>signed(x[1]) }],
      profitRows,
      ['Net profit after expenses', `<b class="${r.netProfit>=0?'pos':'neg'}">${money(r.netProfit)}</b>`],
      'No profit recorded in this period.')}
    ${xlSheet('Expenses by account', '',
      [{ h:'Account', render:x=>esc(x[0]) }, { h:'Amount', num:true, render:x=>money(x[1]) }],
      Object.entries(r.expByCat),
      ['Total expenses', money(r.expTotal)],
      'No expenses in range.')}`;
}

/* Day-to-day sales: one row per business day with each counter's takings. */
function dailyRows(r) {
  const dates = new Set();
  [r.fs, r.svc, r.oil, r.pos, r.air, r.inc].forEach(arr => arr.forEach(s => dates.add(s.date)));
  return [...dates].sort().map(d => {
    const fuelL = r.fs.filter(s => s.date === d).reduce((a, s) => a + s.litres, 0);
    const fuel  = r.fs.filter(s => s.date === d).reduce((a, s) => a + s.amount, 0);
    const svc   = r.svc.filter(s => s.date === d).reduce((a, s) => a + s.amount, 0);
    const oil   = r.oil.filter(s => s.date === d).reduce((a, s) => a + s.total, 0);
    const pos   = r.pos.filter(s => s.date === d).reduce((a, s) => a + s.total, 0);
    const other = r.inc.filter(s => s.date === d).reduce((a, s) => a + s.amount, 0)
                + r.air.filter(s => s.date === d).reduce((a, s) => a + s.amount, 0);
    return { d, fuelL, fuel, svc, oil, pos, other, total: fuel + svc + oil + pos + other };
  });
}
function reportDaily(r, label) {
  const rows = dailyRows(r).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
  const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
  return xlSheet('Day-to-day sales', label,
    [
      { h:'Date', render:x=>`<b>${esc(x.d)}</b>` },
      { h:'Fuel (L)', num:true, render:x=>nf(x.fuelL) },
      { h:'Fuel', num:true, render:x=>money(x.fuel) },
      { h:'Service', num:true, render:x=>money(x.svc) },
      { h:'Oil', num:true, render:x=>money(x.oil) },
      { h:'Tyre Shop', num:true, render:x=>money(x.pos) },
      { h:'Other', num:true, render:x=>money(x.other) },
      { h:'Total sale', num:true, total:true, strong:true, render:x=>`<b>${money(x.total)}</b>` }
    ], rows,
    ['TOTAL', nf(sum('fuelL')), money(sum('fuel')), money(sum('svc')), money(sum('oil')), money(sum('pos')), money(sum('other')), money(sum('total'))],
    'No sales recorded in this period.');
}

function reportCash(r, label) {
  const opening = r.from ? cashAsOf(r.from) : 0;
  const cashLed = r.led.filter(isCashDrawer);
  const days = [...new Set(cashLed.map(l => l.date))].sort();
  let run = opening;
  const rows = days.map(d => {
    const ins  = cashLed.filter(l => l.dir==='in'  && l.date===d).reduce((a,l)=>a+l.amount,0);
    const outs = cashLed.filter(l => l.dir==='out' && l.date===d).reduce((a,l)=>a+l.amount,0);
    const open = run; run = +(run + ins - outs).toFixed(2);
    return { d, open, ins, outs, close: run };
  });
  return xlSheet('Daily cash book', label,
    [
      { h:'Date', render:x=>`<b>${esc(x.d)}</b>` },
      { h:'Opening', num:true, render:x=>money(x.open) },
      { h:'Cash in', num:true, render:x=>`<span class="pos">${money(x.ins)}</span>` },
      { h:'Cash out', num:true, render:x=>`<span class="neg">${money(x.outs)}</span>` },
      { h:'Closing', num:true, total:true, strong:true, render:x=>`<b>${money(x.close)}</b>` }
    ], rows,
    ['TOTAL', money(opening), money(r.cashIn), money(r.cashOut), money(opening + r.cashIn - r.cashOut)],
    'No cash movements in range.');
}

function reportSales(r, label) {
  const rows = [
    { k:'Fuel',       n:r.fs.length,  amt:r.fuelAmt, profit:r.fuelMargin },
    { k:'Service',    n:r.svc.length, amt:r.svcAmt,  profit:r.svcProfit },
    { k:'Oil change', n:r.oil.length, amt:r.oilAmt,  profit:r.oilProfit },
    // Air shop and Tyre Shop are the same counter, so any (legacy) air sales are
    // folded into the Tyre Shop line — there is no separate Air shop row.
    { k:'Tyre Shop',  n:r.pos.length + r.air.length, amt:r.posAmt + r.airAmt, profit:r.posProfit + r.airProfit }
  ];
  return xlSheet('Sales by category', label,
    [
      { h:'Category', render:x=>`<b>${esc(x.k)}</b>` },
      { h:'Bills', num:true, render:x=>nf(x.n,0) },
      { h:'Sales amount', num:true, render:x=>money(x.amt) },
      { h:'Profit', num:true, total:true, strong:true, render:x=>signed(x.profit) }
    ], rows,
    ['TOTAL', nf(rows.reduce((a,x)=>a+x.n,0),0), money(r.turnover), money(r.fuelMargin+r.svcProfit+r.oilProfit+r.airProfit+r.posProfit)],
    'No sales in this period.');
}

function reportFuel(r, label) {
  const fuels = ['petrol','v_power','diesel'].map(f => {
    const sl = r.fs.filter(s=>s.fuel===f);
    return { f, L:sl.reduce((a,s)=>a+s.litres,0), amt:sl.reduce((a,s)=>a+s.amount,0), margin:sl.reduce((a,s)=>a+s.margin,0) };
  });
  const tankRows = DB.tanks.map(t => {
    const sl = r.fs.filter(s => s.tank === t.id);
    return { t, L:sl.reduce((a,s)=>a+s.litres,0), amt:sl.reduce((a,s)=>a+s.amount,0), margin:sl.reduce((a,s)=>a+s.margin,0) };
  });
  const sumF = k => fuels.reduce((a,x)=>a+x[k],0);
  const sumT = k => tankRows.reduce((a,x)=>a+x[k],0);
  return `
    ${xlSheet('Fuel sold by type', label,
      [
        { h:'Fuel', render:x=>`<span class="tag ${x.f}">${fuelLabel(x.f)}</span>` },
        { h:'Litres', num:true, render:x=>nf(x.L) },
        { h:'Amount', num:true, render:x=>money(x.amt) },
        { h:'Margin', num:true, total:true, strong:true, render:x=>money(x.margin) }
      ], fuels,
      ['TOTAL', nf(sumF('L')), money(sumF('amt')), money(sumF('margin'))],
      'No fuel sold in this period.')}
    ${xlSheet('Fuel sales by tank', '',
      [
        { h:'Tank', render:x=>`<b>${esc(x.t.id)}</b>` },
        { h:'Fuel', render:x=>fuelLabel(x.t.fuel) },
        { h:'Litres', num:true, render:x=>nf(x.L) },
        { h:'Amount', num:true, render:x=>money(x.amt) },
        { h:'Margin', num:true, total:true, strong:true, render:x=>money(x.margin) }
      ], tankRows,
      ['TOTAL', '', nf(sumT('L')), money(sumT('amt')), money(sumT('margin'))],
      'No tanks configured.')}`;
}

/* Number of calendar days in the selected report range (inclusive). When an
   endpoint is left open, it falls back to the span of the actual fuel sales so
   an average is still meaningful. Never returns less than 1. */
function rangeDays(r) {
  let from = r.from, to = r.to;
  if (!from || !to) {
    const dates = r.fs.map(s => s.date).filter(Boolean).sort();
    if (dates.length) { from = from || dates[0]; to = to || dates[dates.length - 1]; }
  }
  if (!from || !to) return 1;
  const d = Math.floor((new Date(to) - new Date(from)) / 86400000) + 1;
  return d > 0 ? d : 1;
}

/* AVERAGE SALES — per-fuel and total litres & rupees for the selected range,
   alongside the average per day (period total ÷ number of days in the range). */
function reportAverage(r, label) {
  const days = rangeDays(r);
  const fuels = ['petrol', 'v_power', 'diesel'].map(f => {
    const sl = r.fs.filter(s => s.fuel === f);
    return { f, L: sl.reduce((a, s) => a + s.litres, 0), amt: sl.reduce((a, s) => a + s.amount, 0) };
  });
  const totL = fuels.reduce((a, x) => a + x.L, 0);
  const totAmt = fuels.reduce((a, x) => a + x.amt, 0);
  const per = n => days ? n / days : 0;
  return xlSheet(`Average sales — over ${days} day${days === 1 ? '' : 's'}`, label,
    [
      { h:'Fuel', render:x=>`<span class="tag ${x.f}">${fuelLabel(x.f)}</span>` },
      { h:'Litres sold', num:true, render:x=>nf(x.L) },
      { h:'Total sale (Rs)', num:true, render:x=>money(x.amt) },
      { h:'Avg litres / day', num:true, render:x=>nf(per(x.L)) },
      { h:'Avg sale / day (Rs)', num:true, total:true, strong:true, render:x=>money(per(x.amt)) }
    ], fuels,
    ['TOTAL', nf(totL), money(totAmt), nf(per(totL)), money(per(totAmt))],
    'No fuel sold in this period.',
    `Averages divide the period total by the number of days in the selected range (${esc(r.from || 'start')} → ${esc(r.to || 'today')} = ${days} day${days === 1 ? '' : 's'}).`);
}

function shiftFuelVar(s, f) {
  return s.fuels ? ((s.fuels.find(x => x.fuel === f) || {}).varianceValue || 0) : 0;
}
function reportVariance(r, label) {
  const shifts = [...r.shifts].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const rows = shifts.map(s => ({
    s,
    p:  shiftFuelVar(s, 'petrol'),
    vp: shiftFuelVar(s, 'v_power'),
    d:  shiftFuelVar(s, 'diesel'),
    pL:  shiftFuelVarL(s, 'petrol'),
    vpL: shiftFuelVarL(s, 'v_power'),
    dL:  shiftFuelVarL(s, 'diesel'),
    varL: (s.totals && s.totals.varL) || 0,
    tot:  (s.totals && s.totals.varVal) || 0
  }));
  const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
  const totVal = sum('tot');
  // Each fuel cell shows the variance value in rupees (at selling price) with the
  // quantity in litres beneath it.
  const vcell = (rs, l) => `${signed(rs)}<div class="muted" style="font-size:11px">${nf(l)} L</div>`;
  return `
    <div class="variance-report">
    ${xlSheet('Shift variance', label,
      [
        { h:'Shift day', render:x=>`<b>${esc(x.s.day)}</b>` },
        { h:'Employee', render:x=>esc(x.s.employee || x.s.operator || '—') },
        { h:'Petrol (Rs / L)', num:true, render:x=>vcell(x.p, x.pL) },
        { h:'V-Power (Rs / L)', num:true, render:x=>vcell(x.vp, x.vpL) },
        { h:'Diesel (Rs / L)', num:true, render:x=>vcell(x.d, x.dL) },
        { h:'Total (Rs / L)', num:true, total:true, strong:true, render:x=>`<b class="${x.tot<0?'neg':'pos'}">${money(x.tot)}</b><div class="muted" style="font-size:11px">${nf(x.varL)} L</div>` }
      ], rows,
      ['TOTAL', '', vcell(sum('p'), sum('pL')), vcell(sum('vp'), sum('vpL')), vcell(sum('d'), sum('dL')), `<b class="${totVal<0?'neg':'pos'}">${money(totVal)}</b><div class="muted" style="font-size:11px">${nf(sum('varL'))} L</div>`],
      'No shift closings in this period.',
      'Each fuel column shows the shift variance in rupees (at selling price) with the quantity in litres beneath.')}
    </div>`;
}

function reportExpenses(r, label) {
  return `
    ${xlSheet('Expenses by account', label,
      [
        { h:'Account', render:x=>esc(x[0]) },
        { h:'Amount', num:true, total:true, strong:true, render:x=>money(x[1]) }
      ], Object.entries(r.expByCat),
      ['TOTAL', money(r.expTotal)],
      'No expenses in range.')}
    <div class="scroll5">${xlSheet('Expense detail', '',
      [
        { h:'Date', render:e=>esc(e.date) },
        { h:'Account', render:e=>`<span class="pill">${esc(e.category)}</span>` },
        { h:'Note', render:e=>esc(e.note || '') },
        { h:'Paid from', render:e=>methodLabel(e.paidFrom) },
        { h:'Amount', num:true, total:true, render:e=>money(e.amount) }
      ], [...r.exp].reverse(),
      ['TOTAL', '', '', '', money(r.expTotal)],
      'No expenses in range.')}</div>`;
}

function reportBank(r, label) {
  const accName = (a) => bank(a)?.name || a;
  const bankIds = DB.bankAccounts.map(b => b.id);
  const bankLed = r.led.filter(l => bankIds.includes(l.account));
  const accs = bankIds.map(id => {
    const e = r.led.filter(l=>l.account===id);
    return { id, name:accName(id),
      ins:e.filter(l=>l.dir==='in').reduce((a,l)=>a+l.amount,0),
      outs:e.filter(l=>l.dir==='out').reduce((a,l)=>a+l.amount,0),
      balance: bankBalance(id) };
  });
  const totIns  = accs.reduce((a,x)=>a+x.ins,0);
  const totOuts = accs.reduce((a,x)=>a+x.outs,0);
  const totBal  = accs.reduce((a,x)=>a+x.balance,0);
  return `
    ${xlSheet('Account summary', label,
      [
        { h:'Account', render:x=>`<b>${esc(x.name)}</b>` },
        { h:'Money in', num:true, render:x=>`<span class="pos">${money(x.ins)}</span>` },
        { h:'Money out', num:true, render:x=>`<span class="neg">${money(x.outs)}</span>` },
        { h:'Current balance', num:true, total:true, strong:true, render:x=>`<b>${money(x.balance)}</b>` }
      ], accs,
      ['TOTAL', money(totIns), money(totOuts), money(totBal)],
      'No bank accounts yet.')}
    <div class="scroll5">${xlSheet('All money movements', '',
      [
        { h:'Date', render:l=>esc(l.date) }, { h:'Time', render:l=>esc(l.time || '') },
        { h:'Account', render:l=>accName(l.account) },
        { h:'Detail', render:l=>ledgerDetail(l) },
        { h:'In', num:true, render:l=>l.dir==='in'?`<span class="pos">${money(l.amount)}</span>`:'' },
        { h:'Out', num:true, render:l=>l.dir==='out'?`<span class="neg">${money(l.amount)}</span>`:'' }
      ], [...bankLed].reverse(),
      ['TOTAL', '', '', '', money(totIns), money(totOuts)],
      'No bank movements in range.')}</div>`;
}

function reportRecv(r, label) {
  const totalRecv = DB.customers.reduce((a,c)=>a+(c.balance||0),0);
  return `
    ${xlSheet('Customer balances', 'now',
      [
        { h:'Customer', render:c=>`<b>${esc(c.name)}</b>` },
        { h:'Phone', render:c=>esc(c.phone || '') },
        { h:'Balance', num:true, total:true, strong:true, render:c=>`<span class="${(c.balance||0)>0?'neg':'pos'}">${money(c.balance||0)}</span>` }
      ], DB.customers,
      ['TOTAL', '', `<b class="${totalRecv>0?'neg':'pos'}">${money(totalRecv)}</b>`],
      'No customers yet.')}
    ${xlSheet('Payments received', label,
      [
        { h:'Date', render:x=>esc(x.date) },
        { h:'Customer', render:x=>esc(customer(x.customerId)?.name || '—') },
        { h:'Into', render:x=>methodLabel(x.into) },
        { h:'Amount', num:true, total:true, render:x=>money(x.amount) }
      ], [...r.rec].reverse(),
      ['TOTAL', '', '', money(r.recTotal)],
      'No payments received in range.')}`;
}

function reportPurchases(r, label) {
  return `<div class="scroll5">${xlSheet('Purchases', label,
    [
      { h:'Date', render:p=>esc(p.date) },
      { h:'Type', render:p=>`<span class="tag ${p.type==='fuel'?'petrol':'muted'}">${p.type}</span>` },
      { h:'Item', render:p=> p.type==='fuel' ? `${esc(p.tank)} · ${fuelLabel(p.fuel)}` : esc(p.item) },
      { h:'Qty', num:true, render:p=>nf(p.qty) },
      { h:'Unit cost', num:true, render:p=>nf(p.unitCost) },
      { h:'Total', num:true, total:true, strong:true, render:p=>money(p.total) },
      { h:'Paid from', render:p=>methodLabel(p.paidFrom) },
      { h:'Supplier', render:p=>esc(p.supplier || '') }
    ], [...r.pur].reverse(),
    ['TOTAL', '', '', '', '', money(r.purTotal), '', ''],
    'No purchases in range.')}</div>`;
}

/* Serialise rows to a clean CSV for Excel: a UTF-8 BOM so the Rs sign and any
   other symbols / non-ASCII text render correctly, CRLF line breaks, every cell
   quoted (so commas never split a value across cells), and numbers trimmed to at
   most 2 decimals so long division results never overflow their box. */
function toCsv(lines) {
  const cell = (c) => {
    if (typeof c === 'number') return isFinite(c) ? (Number.isInteger(c) ? String(c) : c.toFixed(2)) : '';
    return String(c ?? '');
  };
  const rows = lines.map(row => row.map(c => `"${cell(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  return String.fromCharCode(0xFEFF) + rows;   // BOM so Excel reads UTF-8 correctly
}

function exportCSV(from, to) { withMergedDB(from, to, () => exportCSVInner(from, to)); }
function exportCSVInner(from, to) {
  const r = computeReport(from, to);
  let lines;
  if (REPORT_TYPE === 'universal') {
    const rows = universalRows(r, from, to);
    const S = k => rows.reduce((a, x) => a + (x[k] || 0), 0);
    lines = [['Date','Petrol L','Petrol Rs','V-Power L','V-Power Rs','Diesel L','Diesel Rs','Total L','Total Rs','Book Petrol L','Book V-Power L','Book Diesel L','Book total L','Physical Petrol L','Physical V-Power L','Physical Diesel L','Physical total L','Variance L','Fuel profit','Other','Gross profit','Expenses','Day profit']];
    rows.forEach(x => lines.push([x.d, x.petL, x.petA, x.vpL, x.vpA, x.diL, x.diA, x.totL, x.totA,
      x.bookPet==null?'':x.bookPet, x.bookVp==null?'':x.bookVp, x.bookDi==null?'':x.bookDi, x.bookStock==null?'':x.bookStock,
      x.physPet==null?'':x.physPet, x.physVp==null?'':x.physVp, x.physDi==null?'':x.physDi, x.physStock==null?'':x.physStock, x.varStock==null?'':x.varStock,
      x.fuelMargin, x.other, x.gross, x.exp, x.net]));
    lines.push(['TOTAL', S('petL'), S('petA'), S('vpL'), S('vpA'), S('diL'), S('diA'), S('totL'), S('totA'), '', '', '', '', '', '', '', '', S('varStock'), S('fuelMargin'), S('other'), S('gross'), S('exp'), S('net')]);
  } else if (REPORT_TYPE === 'salerep') {
    const rows = saleReportRows(r);
    const S = k => rows.reduce((a, x) => a + (x[k] || 0), 0);
    lines = [['Date','Cash L','Cash Rs','Credit L','Credit Rs','Bank L','Bank Rs','Petrol L','Petrol Rs','V-Power L','V-Power Rs','Diesel L','Diesel Rs','Total L','Total Rs']];
    rows.forEach(x => lines.push([x.d, x.cashL, x.cashA, x.crL, x.crA, x.bankL, x.bankA, x.petL, x.petA, x.vpL, x.vpA, x.diL, x.diA, x.totL, x.totA]));
    lines.push(['TOTAL', S('cashL'), S('cashA'), S('crL'), S('crA'), S('bankL'), S('bankA'), S('petL'), S('petA'), S('vpL'), S('vpA'), S('diL'), S('diA'), S('totL'), S('totA')]);
  } else if (REPORT_TYPE === 'cash') {
    lines = [['Date','Account','Detail','In','Out']];
    r.led.filter(isCashDrawer).forEach(l=>lines.push([l.date,'Cash',(l.category||'')+(l.ref?(' '+l.ref):''), l.dir==='in'?l.amount:'', l.dir==='out'?l.amount:'']));
  } else if (REPORT_TYPE === 'bank') {
    const bankIds = DB.bankAccounts.map(b=>b.id);
    const accName = (a) => bank(a)?.name||a;
    lines = [['Date','Account','Detail','In','Out']];
    r.led.filter(l=>bankIds.includes(l.account)).forEach(l=>lines.push([l.date, accName(l.account), (l.category||'')+(l.ref?(' '+l.ref):''), l.dir==='in'?l.amount:'', l.dir==='out'?l.amount:'']));
  } else if (REPORT_TYPE === 'pur') {
    lines = [['Date','Type','Item','Qty','Unit cost','Total','Paid from','Supplier']];
    r.pur.forEach(p=>lines.push([p.date, p.type, p.type==='fuel'?`${p.tank} ${fuelLabel(p.fuel)}`:p.item, p.qty, p.unitCost, p.total, methodLabel(p.paidFrom), p.supplier||'']));
  } else if (REPORT_TYPE === 'recv') {
    lines = [['Customer','Phone','Balance']];
    DB.customers.forEach(c=>lines.push([c.name, c.phone||'', c.balance||0]));
  } else if (REPORT_TYPE === 'variance') {
    lines = [['Shift day','Employee','Petrol (Rs)','V-Power (Rs)','Diesel (Rs)','Total (Rs)']];
    [...r.shifts].sort((a,b)=>(a.day<b.day?-1:a.day>b.day?1:0)).forEach(s=>lines.push([
      s.day, s.employee||s.operator||'', shiftFuelVar(s,'petrol'), shiftFuelVar(s,'v_power'), shiftFuelVar(s,'diesel'), (s.totals&&s.totals.varVal)||0]));
  } else if (REPORT_TYPE === 'exp') {
    lines = [['Date','Account','Note','Paid from','Amount']];
    r.exp.forEach(e=>lines.push([e.date, e.category, e.note||'', methodLabel(e.paidFrom), e.amount]));
  } else if (REPORT_TYPE === 'avg') {
    const days = rangeDays(r);
    const per = n => days ? n/days : 0;
    lines = [['Fuel','Litres sold','Total sale (Rs)','Avg litres/day','Avg sale/day (Rs)']];
    let tL=0, tA=0;
    ['petrol','v_power','diesel'].forEach(f=>{
      const sl = r.fs.filter(s=>s.fuel===f);
      const L = sl.reduce((a,s)=>a+s.litres,0), A = sl.reduce((a,s)=>a+s.amount,0);
      tL+=L; tA+=A;
      lines.push([fuelLabel(f), L, A, per(L), per(A)]);
    });
    lines.push([`TOTAL (avg over ${days} day${days===1?'':'s'})`, tL, tA, per(tL), per(tA)]);
  } else {
    // P&L / sales / fuel — full transaction dump with totals
    lines = [['Section','Detail','Litres','Amount','Profit']];
    r.fs.forEach(s=>lines.push(['Fuel', `${s.date} ${s.nozzle} ${s.tank}`, s.litres, s.amount, s.margin]));
    r.svc.forEach(s=>lines.push(['Service', `${s.date} ${s.carNo}`, '', s.amount, s.amount-s.cost]));
    r.oil.forEach(s=>lines.push(['Oil', `${s.date} ${s.carNo}`, '', s.total, s.profit]));
    r.air.forEach(s=>lines.push(['Air', s.date, '', s.amount, s.amount]));
    r.pos.forEach(s=>lines.push(['Tyre Shop', s.date, '', s.total, s.profit]));
    r.inc.forEach(s=>lines.push(['Income', `${s.date} ${s.category}`, '', s.amount, s.amount]));
    r.exp.forEach(s=>lines.push(['Expense', `${s.date} ${s.category}`, '', -s.amount, -s.amount]));
    lines.push([]);
    lines.push(['TOTALS','Turnover','', r.turnover,'']);
    lines.push(['TOTALS','Net profit','','', r.netProfit]);
  }
  const csv = toCsv(lines);
  const blob = new Blob([csv], { type:'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `kamar-mashani-${REPORT_TYPE}_${from||'start'}_${to||'today'}.csv`;
  a.click();
  toast('CSV downloaded','ok');
}

/* Build clean PDF sections for the currently selected report type. */
function reportPdfSections(r) {
  const M = money;
  switch (REPORT_TYPE) {
    case 'daily': {
      const rows = dailyRows(r);
      const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
      return [{
        heading: 'Day-to-day sales',
        headers: ['Day', 'Fuel (L)', 'Fuel', 'Service', 'Oil', 'Tyre Shop', 'Other', 'Total'],
        align:   ['', 'num', 'num', 'num', 'num', 'num', 'num', 'num'],
        rows: rows.map(x => [x.d, nf(x.fuelL), M(x.fuel), M(x.svc), M(x.oil), M(x.pos), M(x.other), M(x.total)]),
        foot: ['Total', nf(sum('fuelL')), M(sum('fuel')), M(sum('svc')), M(sum('oil')), M(sum('pos')), M(sum('other')), M(sum('total'))]
      }];
    }
    case 'cash': {
      const opening = r.from ? cashAsOf(r.from) : 0;
      const cashLed = r.led.filter(isCashDrawer);
      const days = [...new Set(cashLed.map(l => l.date))].sort();
      let run = opening;
      const rows = days.map(d => {
        const ins  = cashLed.filter(l => l.dir === 'in'  && l.date === d).reduce((a, l) => a + l.amount, 0);
        const outs = cashLed.filter(l => l.dir === 'out' && l.date === d).reduce((a, l) => a + l.amount, 0);
        const open = run; run = +(run + ins - outs).toFixed(2);
        return [d, M(open), M(ins), M(outs), M(run)];
      });
      return [{
        heading: 'Daily cash book',
        headers: ['Day', 'Opening', 'Cash in', 'Cash out', 'Closing'],
        align:   ['', 'num', 'num', 'num', 'num'],
        rows,
        foot: ['Totals', '', M(r.cashIn), M(r.cashOut), M(opening + r.cashIn - r.cashOut)]
      }];
    }
    case 'salerep': {
      const rows = saleReportRows(r);
      const S = k => rows.reduce((a, x) => a + (x[k] || 0), 0);
      return [
        { heading: 'Sale report — fuel sales by payment (litres & rupees at sale price)',
          headers: ['Date', 'Cash L', 'Cash Rs', 'Credit L', 'Credit Rs', 'Bank L', 'Bank Rs', 'Total L', 'Total Rs'],
          align:   ['', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num'],
          rows: rows.map(x => [x.d, nf(x.cashL), nf(x.cashA, 0), nf(x.crL), nf(x.crA, 0), nf(x.bankL), nf(x.bankA, 0), nf(x.totL), nf(x.totA, 0)]),
          foot: ['TOTAL', nf(S('cashL')), nf(S('cashA'), 0), nf(S('crL')), nf(S('crA'), 0), nf(S('bankL')), nf(S('bankA'), 0), nf(S('totL')), nf(S('totA'), 0)] },
        { heading: 'Sale report — fuel sales by product (litres & rupees at sale price)',
          headers: ['Date', 'Petrol L', 'Petrol Rs', 'V-Power L', 'V-Power Rs', 'Diesel L', 'Diesel Rs', 'Total L', 'Total Rs'],
          align:   ['', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num'],
          rows: rows.map(x => [x.d, nf(x.petL), nf(x.petA, 0), nf(x.vpL), nf(x.vpA, 0), nf(x.diL), nf(x.diA, 0), nf(x.totL), nf(x.totA, 0)]),
          foot: ['TOTAL', nf(S('petL')), nf(S('petA'), 0), nf(S('vpL')), nf(S('vpA'), 0), nf(S('diL')), nf(S('diA'), 0), nf(S('totL')), nf(S('totA'), 0)] }
      ];
    }
    case 'sales': {
      const cat = [
        ['Fuel', r.fs.length, r.fuelAmt, r.fuelMargin],
        ['Service', r.svc.length, r.svcAmt, r.svcProfit],
        ['Oil change', r.oil.length, r.oilAmt, r.oilProfit],
        // Air shop is the same counter as the Tyre Shop, so any (legacy) air
        // sales are folded into the Tyre Shop line rather than shown separately.
        ['Tyre Shop', r.pos.length + r.air.length, r.posAmt + r.airAmt, r.posProfit + r.airProfit]
      ];
      return [{
        heading: 'Sales by category',
        headers: ['Category', 'Bills', 'Sales amount', 'Profit'],
        align:   ['', 'num', 'num', 'num'],
        rows: cat.map(x => [x[0], nf(x[1], 0), M(x[2]), M(x[3])]),
        foot: ['Total', '', M(r.turnover), M(r.fuelMargin + r.svcProfit + r.oilProfit + r.airProfit + r.posProfit)]
      }];
    }
    case 'fuel': {
      const fuels = ['petrol', 'v_power', 'diesel'].map(f => {
        const sl = r.fs.filter(s => s.fuel === f);
        return [fuelLabel(f), sl.reduce((a, s) => a + s.litres, 0), sl.reduce((a, s) => a + s.amount, 0), sl.reduce((a, s) => a + s.margin, 0)];
      });
      const byTank = DB.tanks.map(t => {
        const sl = r.fs.filter(s => s.tank === t.id);
        return [`${t.id} · ${fuelLabel(t.fuel)}`, sl.reduce((a, s) => a + s.litres, 0), sl.reduce((a, s) => a + s.amount, 0), sl.reduce((a, s) => a + s.margin, 0)];
      });
      return [
        { heading: 'Fuel sold by type', headers: ['Fuel', 'Litres', 'Amount', 'Margin'], align: ['', 'num', 'num', 'num'],
          rows: fuels.map(x => [x[0], nf(x[1]), M(x[2]), M(x[3])]),
          foot: ['Total', nf(fuels.reduce((a, x) => a + x[1], 0)), M(fuels.reduce((a, x) => a + x[2], 0)), M(fuels.reduce((a, x) => a + x[3], 0))] },
        { heading: 'Fuel sales by tank', headers: ['Tank', 'Litres', 'Amount', 'Margin'], align: ['', 'num', 'num', 'num'],
          rows: byTank.map(x => [x[0], nf(x[1]), M(x[2]), M(x[3])]) }
      ];
    }
    case 'avg': {
      const days = rangeDays(r);
      const fuels = ['petrol', 'v_power', 'diesel'].map(f => {
        const sl = r.fs.filter(s => s.fuel === f);
        return { f, L: sl.reduce((a, s) => a + s.litres, 0), amt: sl.reduce((a, s) => a + s.amount, 0) };
      });
      const totL = fuels.reduce((a, x) => a + x.L, 0), totAmt = fuels.reduce((a, x) => a + x.amt, 0);
      const per = n => days ? n / days : 0;
      return [{
        heading: `Average sales — over ${days} day${days === 1 ? '' : 's'}`,
        headers: ['Fuel', 'Litres sold', 'Total sale (Rs)', 'Avg litres/day', 'Avg sale/day (Rs)'],
        align:   ['', 'num', 'num', 'num', 'num'],
        rows: fuels.map(x => [fuelLabel(x.f), nf(x.L), M(x.amt), nf(per(x.L)), M(per(x.amt))]),
        foot: ['Total', nf(totL), M(totAmt), nf(per(totL)), M(per(totAmt))]
      }];
    }
    case 'variance': {
      const shifts = [...r.shifts].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
      const tot = shifts.reduce((a, s) => a + ((s.totals && s.totals.varVal) || 0), 0);
      const totL = shifts.reduce((a, s) => a + ((s.totals && s.totals.varL) || 0), 0);
      const sumV  = f => shifts.reduce((a, s) => a + shiftFuelVar(s, f), 0);
      const sumVL = f => shifts.reduce((a, s) => a + shiftFuelVarL(s, f), 0);
      // Show the variance value in rupees together with the quantity in litres.
      const vc = (rs, l) => `${M(rs)} · ${nf(l)} L`;
      const sections = [{
        heading: 'Shift variance',
        headers: ['Shift day', 'Employee', 'Petrol (Rs · L)', 'V-Power (Rs · L)', 'Diesel (Rs · L)', 'Total (Rs · L)'],
        align:   ['', '', 'num', 'num', 'num', 'num'],
        rows: shifts.map(s => [s.day, s.employee || s.operator || '—',
          vc(shiftFuelVar(s, 'petrol'), shiftFuelVarL(s, 'petrol')),
          vc(shiftFuelVar(s, 'v_power'), shiftFuelVarL(s, 'v_power')),
          vc(shiftFuelVar(s, 'diesel'), shiftFuelVarL(s, 'diesel')),
          vc((s.totals && s.totals.varVal) || 0, (s.totals && s.totals.varL) || 0)]),
        foot: ['Total', '', vc(sumV('petrol'), sumVL('petrol')), vc(sumV('v_power'), sumVL('v_power')), vc(sumV('diesel'), sumVL('diesel')), vc(tot, totL)]
      }];
      return sections;
    }
    case 'exp': {
      return [
        { heading: 'Expenses by account', headers: ['Account', 'Amount'], align: ['', 'num'],
          rows: Object.entries(r.expByCat).map(x => [x[0], M(x[1])]), foot: ['Total', M(r.expTotal)] },
        { heading: 'Expense detail', headers: ['Date', 'Account', 'Note', 'Paid from', 'Amount'], align: ['', '', '', '', 'num'],
          rows: [...r.exp].sort((a, b) => a.ts - b.ts).map(e => [e.date, e.category, e.note || '', methodLabel(e.paidFrom), M(e.amount)]) }
      ];
    }
    case 'bank': {
      const bankIds = DB.bankAccounts.map(b => b.id);
      const accName = (a) => bank(a)?.name || a;
      const bankLed = r.led.filter(l => bankIds.includes(l.account));
      const accs = bankIds.map(id => {
        const e = r.led.filter(l => l.account === id);
        return [accName(id), e.filter(l => l.dir === 'in').reduce((a, l) => a + l.amount, 0), e.filter(l => l.dir === 'out').reduce((a, l) => a + l.amount, 0), bankBalance(id)];
      });
      return [
        { heading: 'Account summary', headers: ['Account', 'Money in', 'Money out', 'Current balance'], align: ['', 'num', 'num', 'num'],
          rows: accs.map(x => [x[0], M(x[1]), M(x[2]), M(x[3])]) },
        { heading: 'All money movements', headers: ['Date', 'Time', 'Account', 'Detail', 'In', 'Out'], align: ['', '', '', '', 'num', 'num'],
          rows: [...bankLed].sort((a, b) => a.ts - b.ts).map(l => [l.date, l.time || '', accName(l.account), (l.category || '') + (l.ref ? ' · ' + l.ref : ''), l.dir === 'in' ? M(l.amount) : '', l.dir === 'out' ? M(l.amount) : '']) }
      ];
    }
    case 'recv': {
      return [
        { heading: 'Customer balances (now)', headers: ['Customer', 'Phone', 'Balance'], align: ['', '', 'num'],
          rows: DB.customers.map(c => [c.name, c.phone || '', { t: M(c.balance || 0), cls: (c.balance || 0) > 0 ? 'neg' : 'pos' }]),
          foot: ['Total receivables', '', M(DB.customers.reduce((a, c) => a + (c.balance || 0), 0))] },
        { heading: 'Payments received', headers: ['Date', 'Customer', 'Into', 'Amount'], align: ['', '', '', 'num'],
          rows: [...r.rec].sort((a, b) => a.ts - b.ts).map(x => [x.date, customer(x.customerId)?.name || '—', methodLabel(x.into), M(x.amount)]),
          foot: ['Total', '', '', M(r.recTotal)] }
      ];
    }
    case 'pur': {
      const rows = [...r.pur].sort((a, b) => a.ts - b.ts);
      return [{
        heading: 'Purchases', headers: ['Date', 'Type', 'Item / Tank', 'Qty', 'Unit cost', 'Total', 'Paid from', 'Supplier'],
        align:   ['', '', '', 'num', 'num', 'num', '', ''],
        rows: rows.map(p => [p.date, p.type, p.type === 'fuel' ? `${p.tank} · ${fuelLabel(p.fuel)}` : (p.item || ''), nf(p.qty), nf(p.unitCost), M(p.total), methodLabel(p.paidFrom), p.supplier || '']),
        foot: ['Total', '', '', '', '', M(r.purTotal), '', '']
      }];
    }
    case 'universal': {
      const rows = universalRows(r, r.from, r.to);
      const S = k => rows.reduce((a, x) => a + (x[k] || 0), 0);
      const P = n => ({ t: nf(n, 0), cls: n < 0 ? 'neg' : (n > 0 ? 'pos' : '') });
      const stk = n => n == null ? '—' : nf(n);
      const V = n => n == null ? '—' : ({ t: nf(n), cls: n < 0 ? 'neg' : (n > 0 ? 'pos' : '') });
      return [
        { heading: 'Daily sale — litres & rupees',
          headers: ['Date', 'Petrol L', 'Petrol Rs', 'V-Power L', 'V-Power Rs', 'Diesel L', 'Diesel Rs', 'Total L', 'Total Rs'],
          align:   ['', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num'],
          rows: rows.map(x => [x.d, nf(x.petL), nf(x.petA, 0), nf(x.vpL), nf(x.vpA, 0), nf(x.diL), nf(x.diA, 0), nf(x.totL), nf(x.totA, 0)]),
          foot: ['TOTAL', nf(S('petL')), nf(S('petA'), 0), nf(S('vpL')), nf(S('vpA'), 0), nf(S('diL')), nf(S('diA'), 0), nf(S('totL')), nf(S('totA'), 0)] },
        { heading: 'Daily stock, variance & profit',
          headers: ['Date', 'Book Petrol', 'Book V-Power', 'Book Diesel', 'Book total', 'Phys Petrol', 'Phys V-Power', 'Phys Diesel', 'Phys total', 'Variance L', 'Fuel', 'Other', 'Gross', 'Expenses', 'Day profit'],
          align:   ['', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num', 'num'],
          rows: rows.map(x => [x.d, stk(x.bookPet), stk(x.bookVp), stk(x.bookDi), stk(x.bookStock), stk(x.physPet), stk(x.physVp), stk(x.physDi), stk(x.physStock), V(x.varStock), nf(x.fuelMargin, 0), nf(x.other, 0), P(x.gross), nf(x.exp, 0), P(x.net)]),
          foot: ['TOTAL', '—', '—', '—', '—', '—', '—', '—', '—', V(S('varStock')), nf(S('fuelMargin'), 0), nf(S('other'), 0), P(S('gross')), nf(S('exp'), 0), P(S('net'))] }
      ];
    }
    case 'pl':
    default: {
      const profitRows = [
        ['Fuel gross margin', r.fuelMargin],
        ['Service station', r.svcProfit],
        ['Oil change', r.oilProfit],
        ['Air shop (legacy)', r.airProfit],
        ['Tyre Shop', r.posProfit],
        ...Object.entries(r.incByCat)
      ].filter(x => x[1] !== 0);
      return [
        { heading: 'Summary', headers: ['Metric', 'Value'], align: ['', 'num'],
          rows: [['Total turnover', M(r.turnover)], ['Fuel sales', M(r.fuelAmt)], ['Total expenses', M(r.expTotal)], ['Net profit', { t: M(r.netProfit), cls: r.netProfit >= 0 ? 'pos' : 'neg' }]] },
        { heading: 'Profit by source', headers: ['Source', 'Profit'], align: ['', 'num'],
          rows: profitRows.map(x => [x[0], { t: M(x[1]), cls: x[1] < 0 ? 'neg' : 'pos' }]),
          foot: ['Net profit after expenses', { t: M(r.netProfit), cls: r.netProfit >= 0 ? 'pos' : 'neg' }] },
        { heading: 'Expenses by account', headers: ['Account', 'Amount'], align: ['', 'num'],
          rows: Object.entries(r.expByCat).map(x => [x[0], M(x[1])]), foot: ['Total expenses', M(r.expTotal)] }
      ];
    }
  }
}
function reportPdf(from, to) { withMergedDB(from, to, () => reportPdfInner(from, to)); }
function reportPdfInner(from, to) {
  const r = computeReport(from, to);
  const typeName = (REPORT_TYPES.find(t => t.id === REPORT_TYPE) || {}).label || 'Report';
  savePdf(`kamar-mashani-${REPORT_TYPE}_${from || 'start'}_${to || 'today'}.pdf`, typeName, periodLabel(from, to), reportPdfSections(r));
}
