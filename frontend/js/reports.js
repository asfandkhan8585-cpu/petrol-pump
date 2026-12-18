'use strict';

/* ---------------- REPORTS ---------------- */
let REPORT_TYPE = 'pl';
const REPORT_TYPES = [
  { id:'universal', label:'📊 Universal report' },
  { id:'salerep', label:'🧾 Sale report' },
  { id:'pl',    label:'Profit & Loss' },
  { id:'daily', label:'Day-to-day sales' },
  { id:'cash',  label:'Daily cash book' },
  { id:'sales', label:'Sales by category' },
  { id:'fuel',  label:'Fuel by tank' },
  { id:'avg',   label:'Average sales' },
  { id:'variance', label:'Shift variance' },
  { id:'exp',   label:'Expenses' },
  { id:'bank',  label:'Bank ledger' },
  { id:'recv',  label:'Receivables' },
  { id:'pur',   label:'Purchases' }
];
SUB.reports = () => 'Pick a report and a date range — view, print, download PDF or CSV';
VIEWS.reports = () => {
  const now = new Date();
  const first = ymd(new Date(now.getFullYear(), now.getMonth(), 1));
  return `
    <div class="card no-print" style="margin-bottom:18px">
      <div class="chiprow">${REPORT_TYPES.map(t=>`<div class="chip ${t.id===REPORT_TYPE?'active':''}" data-rtype="${t.id}">${t.label}</div>`).join('')}</div>
      <div class="row" style="align-items:flex-end">
        <div class="field"><label>From</label><input type="date" id="rFrom" value="${first}"></div>
        <div class="field"><label>To</label><input type="date" id="rTo" value="${businessDate()}"></div>
        <div style="flex:0"><button class="btn" id="runReport">Generate</button></div>
        <div style="flex:0"><button class="btn ghost" id="pdfReport">⬇ Download PDF</button></div>
        <div style="flex:0"><button class="btn ghost" id="csvReport">Download CSV</button></div>
      </div>
      <div class="chiprow" style="margin-top:12px">
        <div class="chip" data-range="today">Today's shift</div>
        <div class="chip" data-range="week">Last 7 days</div>
        <div class="chip" data-range="month">This month</div>
        <div class="chip" data-range="all">All time</div>
        ${(() => {
          const yr = new Date().getFullYear();
          const years = [...new Set([...ARCHIVE_INDEX, yr - 1, yr])].sort((a, b) => b - a);
          return years.map(y => `<div class="chip" data-year="${y}">${y}</div>`).join('');
        })()}
      </div>
    </div>
    <div id="reportBody"></div>`;
};
function bindReports() {
  const from = () => $('#rFrom').value, to = () => $('#rTo').value;
  // The Universal report is heavy/full-page, so it never auto-renders: it waits
  // for an explicit "View report" click. Every other report renders live as
  // before (changing type / range refreshes it immediately).
  const run = () => {
    if (REPORT_TYPE === 'universal') { renderUniversalPrompt(); return; }
    renderReport(from(), to());
  };
  const view = () => {
    if (REPORT_TYPE === 'universal') renderUniversal(from(), to());
    else renderReport(from(), to());
  };
  $('#runReport').onclick = view;
  $('#pdfReport').onclick = () => reportPdf(from(), to());
  $('#csvReport').onclick = () => exportCSV(from(), to());
  $$('[data-rtype]').forEach(c => c.onclick = () => {
    REPORT_TYPE = c.dataset.rtype;
    $$('[data-rtype]').forEach(x => x.classList.toggle('active', x === c));
    run();
  });
  $$('[data-range]').forEach(c => c.onclick = () => {
    const now = new Date(); let from, to = businessDate();
    if (c.dataset.range==='today') from = to;
    else if (c.dataset.range==='week'){ const d=new Date(); d.setDate(d.getDate()-6); from=businessDate(d); }
    else if (c.dataset.range==='month'){ from=ymd(new Date(now.getFullYear(),now.getMonth(),1)); }
    else { from=''; to=''; }
    $('#rFrom').value=from; $('#rTo').value=to; run();
  });
  // Quick per-year chips (including archived years) — one click for a whole year.
  $$('[data-year]').forEach(c => c.onclick = () => {
    const y = c.dataset.year;
    $('#rFrom').value = `${y}-01-01`;
    $('#rTo').value   = `${y}-12-31`;
    run();
  });
  run();
}
function computeReport(from, to) {
  // Test-mode sales only moved the meter — exclude them from sales reporting.
  const fs   = DB.fuelSales.filter(s=>inRange(s.date,from,to) && !s.test);
  const svc  = DB.serviceSales.filter(s=>inRange(s.date,from,to));
  const oil  = DB.oilSales.filter(s=>inRange(s.date,from,to));
  const air  = DB.airSales.filter(s=>inRange(s.date,from,to));
  const pos  = DB.posSales.filter(s=>inRange(s.date,from,to));
  const inc  = DB.otherIncome.filter(s=>inRange(s.date,from,to));
  const exp  = DB.expenses.filter(s=>inRange(s.date,from,to));
  const shifts = DB.shifts.filter(s=>inRange(s.day,from,to));
  const pur  = DB.purchases.filter(s=>inRange(s.date,from,to));
  const rec  = DB.receipts.filter(s=>inRange(s.date,from,to));
  const crd  = DB.creditSales.filter(s=>inRange(s.date,from,to));
  const led  = DB.ledger.filter(s=>inRange(s.date,from,to));

  const fuelAmt = fs.reduce((a,s)=>a+s.amount,0);
  const fuelMargin = fs.reduce((a,s)=>a+s.margin,0);
  const variance = shifts.reduce((a,s)=>a+((s.totals&&s.totals.varVal)||0),0);
  const svcAmt = svc.reduce((a,s)=>a+s.amount,0);
  const svcProfit = svc.reduce((a,s)=>a+(s.amount-s.cost),0);
  const oilAmt = oil.reduce((a,s)=>a+s.total,0);
  const oilProfit = oil.reduce((a,s)=>a+s.profit,0);
  const airAmt = air.reduce((a,s)=>a+s.amount,0);
  const airProfit = airAmt;
  const posAmt = pos.reduce((a,s)=>a+s.total,0);
  const posProfit = pos.reduce((a,s)=>a+s.profit,0);

  const incByCat = {}; inc.forEach(i=>incByCat[i.category]=(incByCat[i.category]||0)+i.amount);
  const otherIncTotal = inc.reduce((a,i)=>a+i.amount,0);
  const expByCat = {}; exp.forEach(e=>expByCat[e.category]=(expByCat[e.category]||0)+e.amount);
  const expTotal = exp.reduce((a,e)=>a+e.amount,0);
  const purTotal = pur.reduce((a,p)=>a+p.total,0);
  const recTotal = rec.reduce((a,p)=>a+p.amount,0);

  const cashIn  = led.filter(l=>isCashDrawer(l)&&l.dir==='in').reduce((a,l)=>a+l.amount,0);
  const cashOut = led.filter(l=>isCashDrawer(l)&&l.dir==='out').reduce((a,l)=>a+l.amount,0);

  const turnover = fuelAmt + svcAmt + oilAmt + airAmt + posAmt;
  // Variance is recorded & reported only — it does NOT affect profit.
  const netProfit = fuelMargin + svcProfit + oilProfit + airProfit + posProfit + otherIncTotal - expTotal;

  return { from,to,fs,svc,oil,air,pos,inc,exp,shifts,pur,rec,crd,led,
    fuelAmt,fuelMargin,variance,svcAmt,svcProfit,oilAmt,oilProfit,airAmt,airProfit,posAmt,posProfit,
    incByCat,otherIncTotal,expByCat,expTotal,purTotal,recTotal,cashIn,cashOut,turnover,netProfit };
}
function renderReport(from, to) { withMergedDB(from, to, () => renderReportInner(from, to)); }
function renderReportInner(from, to) {
  const r = computeReport(from, to);
  const label = (from||'start') + ' → ' + (to||'today');
  const builders = { pl:reportPL, daily:reportDaily, cash:reportCash, sales:reportSales, fuel:reportFuel,
    avg:reportAverage, salerep:reportSale, variance:reportVariance, exp:reportExpenses, bank:reportBank, recv:reportRecv, pur:reportPurchases };
  const typeName = (REPORT_TYPES.find(t => t.id === REPORT_TYPE) || {}).label || 'Report';
  const header = `
    <div class="report-head">
      <div class="report-head-row">
        <div>
          <div class="rh-station">${esc(DB.settings.stationName || 'Kamar Mashani F/S')}</div>
          <div class="rh-sub">${esc(DB.settings.brand || '')} fuel station</div>
        </div>
        <div class="rh-right">
          <div class="rh-title">${esc(typeName)}</div>
          <div class="rh-sub">Period: ${esc(from || 'start')} to ${esc(to || 'today')}</div>
          <div class="rh-sub">Generated: ${esc(ymd(new Date()))} ${esc(hm(new Date()))}</div>
        </div>
      </div>
    </div>`;
  $('#reportBody').innerHTML = header + (builders[REPORT_TYPE] || reportPL)(r, label);
}
