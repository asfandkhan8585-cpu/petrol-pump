'use strict';

/* ---------------- WORKSHOP COUNTERS ----------------
   Service Station, Oil Change and Tyre Shop are three separate screens, each its
   own stand-alone day-book. You add INCOME and EXPENSE per day; the screen shows
   a calendar-wise sheet (date · income · expense · total) you can view, download
   as PDF or download as Excel (CSV).

   IMPORTANT: these records are deliberately kept apart from the cashbook. They
   never post to the ledger, so they have NO effect on cash in hand or any bank
   balance — they are a private profit/loss book for each counter only. */
const COUNTERS = {
  svcstation: { title:'Service Station', icon:'🚗', incKey:'svcIncome',  expKey:'svcExpense'  },
  oilchange:  { title:'Oil Change',      icon:'🛢', incKey:'oilIncome',  expKey:'oilExpense'  },
  tyreshop:   { title:'Tyre Shop',       icon:'🛞', incKey:'tyreIncome', expKey:'tyreExpense' }
};
/* Per-screen date range for the calendar report (defaults to this month). */
const COUNTER_RANGE = {};
function counterRange(id) {
  if (!COUNTER_RANGE[id]) {
    const now = new Date();
    COUNTER_RANGE[id] = { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: businessDate() };
  }
  return COUNTER_RANGE[id];
}
/* Build the day-by-day rows (one per calendar date that has any income or
   expense in range), newest first, plus the totals. */
function counterRows(id, from, to) {
  const c = COUNTERS[id];
  const inc = DB[c.incKey].filter(e => inRange(e.date, from, to));
  const exp = DB[c.expKey].filter(e => inRange(e.date, from, to));
  const days = [...new Set([...inc, ...exp].map(e => e.date))].sort().reverse();
  const rows = days.map(d => {
    const income  = inc.filter(e => e.date === d).reduce((a, e) => a + e.amount, 0);
    const expense = exp.filter(e => e.date === d).reduce((a, e) => a + e.amount, 0);
    return { d, income, expense, total: +(income - expense).toFixed(2) };
  });
  const totalInc = inc.reduce((a, e) => a + e.amount, 0);
  const totalExp = exp.reduce((a, e) => a + e.amount, 0);
  return { rows, totalInc, totalExp, totalNet: +(totalInc - totalExp).toFixed(2) };
}

/* ---------------- Workshop cash → cashbook bridge ----------------
   A counter's book is a private profit/loss ledger (kept out of the cashbook).
   The CASH it has actually generated is its income minus its expenses. That
   physical cash sits outside the books until the owner moves it into the cash
   drawer or a bank ("settles" it). To avoid ever counting it twice we record
   each settlement as a tagged cash/bank "in" on the ledger, and a counter's
   still-undeposited cash is simply its net minus everything already settled. */
function counterIncomeTotal(id) { return +DB[COUNTERS[id].incKey].reduce((a, e) => a + e.amount, 0).toFixed(2); }
function counterExpenseTotal(id) { return +DB[COUNTERS[id].expKey].reduce((a, e) => a + e.amount, 0).toFixed(2); }
/* Income after expenses — the cash this counter has produced, all-time. */
function counterNet(id) { return +(counterIncomeTotal(id) - counterExpenseTotal(id)).toFixed(2); }
/* How much of that cash has already been moved into the cashbook (cash or bank). */
function counterSettled(id) {
  return +DB.ledger.filter(l => l.refType === 'countercash' && l.counter === id)
                   .reduce((a, l) => a + l.amount, 0).toFixed(2);
}
/* Cash from this counter still waiting to be put into the drawer or a bank. */
function counterAvailable(id) { return +(counterNet(id) - counterSettled(id)).toFixed(2); }
/* One row per workshop counter for the Banks & Cash breakdown. */
function counterCashRows() {
  return Object.keys(COUNTERS).map(id => ({
    id, title: COUNTERS[id].title, icon: COUNTERS[id].icon,
    inc: counterIncomeTotal(id), exp: counterExpenseTotal(id),
    settled: counterSettled(id), avail: counterAvailable(id)
  }));
}
const workshopCashTotal = () =>
  +Object.keys(COUNTERS).reduce((a, id) => a + counterAvailable(id), 0).toFixed(2);

function counterView(id) {
  const c = COUNTERS[id];
  const today = businessDate();
  const rng = counterRange(id);
  const incToday = DB[c.incKey].filter(e => e.date === today).reduce((a, e) => a + e.amount, 0);
  const expToday = DB[c.expKey].filter(e => e.date === today).reduce((a, e) => a + e.amount, 0);
  const { rows, totalInc, totalExp, totalNet } = counterRows(id, rng.from, rng.to);

  const sheet = `
    <div class="excel-wrap">
      <table class="excel">
        <thead><tr><th>Date</th><th class="num">Income</th><th class="num">Expense</th><th class="num">Total</th></tr></thead>
        <tbody>
          ${rows.length ? rows.map(x => `
            <tr><td>${esc(prettyDay(x.d))}</td>
              <td class="num pos">${money(x.income)}</td>
              <td class="num neg">${money(x.expense)}</td>
              <td class="num"><b class="${x.total<0?'neg':'pos'}">${money(x.total)}</b></td></tr>`).join('')
            : `<tr><td colspan="4" class="muted" style="text-align:center;padding:18px">No entries in this date range.</td></tr>`}
        </tbody>
        <tfoot><tr>
          <td><b>Total</b></td>
          <td class="num"><b class="pos">${money(totalInc)}</b></td>
          <td class="num"><b class="neg">${money(totalExp)}</b></td>
          <td class="num"><b class="${totalNet<0?'neg':'pos'}">${money(totalNet)}</b></td>
        </tr></tfoot>
      </table>
    </div>`;

  const recent = [
    ...DB[c.incKey].map(e => ({ ...e, kind:'income' })),
    ...DB[c.expKey].map(e => ({ ...e, kind:'expense' }))
  ].sort((a, b) => b.ts - a.ts);

  return `
    <div class="counter-screen">
    <div class="flex between" style="margin-bottom:16px;flex-wrap:wrap;gap:10px">
      <div class="stat-grid" style="flex:1;min-width:300px">
        <div class="stat accent"><div class="k">Income today</div><div class="v small">${money(incToday)}</div></div>
        <div class="stat bad"><div class="k">Expense today</div><div class="v small">${money(expToday)}</div></div>
        <div class="stat ${incToday-expToday<0?'bad':'good'}"><div class="k">Net today</div><div class="v small">${money(incToday-expToday)}</div></div>
      </div>
      <div class="flex" style="gap:8px;align-self:flex-start">
        <button class="btn" data-cadd="income">+ Add income</button>
        <button class="btn ghost" data-cadd="expense">+ Add expense</button>
      </div>
    </div>

    <div class="card counter-report">
      <div class="flex between" style="flex-wrap:wrap;gap:10px;align-items:flex-end">
        <h3 style="margin:0">📊 Day-by-day report</h3>
        <div class="row" style="align-items:flex-end;gap:8px;margin:0">
          <div class="field" style="margin:0"><label>From</label><input type="date" id="cFrom" value="${esc(rng.from)}"></div>
          <div class="field" style="margin:0"><label>To</label><input type="date" id="cTo" value="${esc(rng.to)}" max="${esc(liveBusinessDate())}"></div>
          <button class="btn ghost sm" id="cRange">Show</button>
          <button class="btn ghost sm" id="cAll">All time</button>
          <button class="btn ghost sm" id="cPdf">⬇ PDF</button>
          <button class="btn ghost sm" id="cXls">⬇ Excel</button>
        </div>
      </div>
      <div style="margin-top:14px">${sheet}</div>
      <div class="table-note">These figures are kept separate from the cashbook — they do not affect cash in hand or any bank.</div>
    </div>

    <div class="spacer"></div>
    <div class="card counter-recent"><h3>Recent entries</h3>
      ${table([
        { h:'Date', k:'date' },
        { h:'Time', k:'time' },
        { h:'Type', render:e=>e.kind==='income'?'<span class="pos">Income</span>':'<span class="neg">Expense</span>' },
        { h:'Note', render:e=>esc(e.note||'') },
        { h:'Amount', num:true, render:e=>`<span class="${e.kind==='income'?'pos':'neg'}">${money(e.amount)}</span>` },
        { h:'', render:e=>`<button class="btn ghost sm" data-cdel="${e.kind}:${e.id}">Delete</button>` }
      ], recent, 'No income or expense added yet.', {limit:LOG_LIMIT})}
    </div>
    </div>`;
}

/* Add an income or expense entry to one counter's stand-alone book. */
function addCounterEntry(id, kind) {
  const c = COUNTERS[id];
  const isInc = kind === 'income';
  formModal(`Add ${c.title} ${kind}`, 'Recorded in this counter’s own book only — it does not change cash in hand or any bank.', [
    { name:'date',   label:'Date', type:'date', value: businessDate(), required:true },
    { name:'amount', label:`${isInc?'Income':'Expense'} amount`, type:'number', step:'0.01', required:true },
    { name:'note',   label:'Note (optional)', type:'text' }
  ], async v => {
    if (v.amount <= 0) { toast('Enter an amount', 'bad'); return false; }
    if (v.date > liveBusinessDate()) { toast('You cannot pick a future date', 'bad'); return false; }
    DB[isInc ? c.incKey : c.expKey].push({
      id: uid(isInc ? 'in' : 'ex'), ...stamp(v.date),
      amount: +Number(v.amount).toFixed(2), note: v.note || ''
    });
    if (!(await save())) return false;
    toast(`${c.title} ${kind} added`, 'ok');
    render();
  });
}

/* Download the calendar report for the current range as a PDF. */
function counterPdf(id) {
  const c = COUNTERS[id];
  const rng = counterRange(id);
  const { rows, totalInc, totalExp, totalNet } = counterRows(id, rng.from, rng.to);
  const M = money;
  savePdf(
    `kamar-mashani-${id}_${rng.from||'start'}_${rng.to||'today'}.pdf`,
    `${c.title} — Income & Expense`,
    periodLabel(rng.from, rng.to),
    [{
      heading: `${c.title} — day-by-day income & expense`,
      headers: ['Date', 'Income', 'Expense', 'Total'],
      align:   ['', 'num', 'num', 'num'],
      rows: rows.map(x => [x.d, M(x.income), M(x.expense), { t: M(x.total), cls: x.total < 0 ? 'neg' : 'pos' }]),
      foot: ['Total', M(totalInc), M(totalExp), { t: M(totalNet), cls: totalNet < 0 ? 'neg' : 'pos' }]
    }]
  );
}

/* Download the calendar report for the current range as an Excel (CSV) sheet. */
function counterCsv(id) {
  const c = COUNTERS[id];
  const rng = counterRange(id);
  const { rows, totalInc, totalExp, totalNet } = counterRows(id, rng.from, rng.to);
  const lines = [['Date', 'Income', 'Expense', 'Total']];
  [...rows].reverse().forEach(x => lines.push([x.d, x.income, x.expense, x.total]));
  lines.push(['TOTAL', totalInc, totalExp, totalNet]);
  const csv = toCsv(lines);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `kamar-mashani-${id}_${rng.from||'start'}_${rng.to||'today'}.csv`;
  a.click();
  toast('Excel (CSV) downloaded', 'ok');
}

function bindCounter(id) {
  const c = COUNTERS[id];
  const rng = counterRange(id);
  $$('[data-cadd]').forEach(b => b.onclick = () => addCounterEntry(id, b.dataset.cadd));
  $('#cRange').onclick = () => { rng.from = $('#cFrom').value; rng.to = $('#cTo').value; render(); };
  $('#cAll').onclick   = () => { rng.from = ''; rng.to = ''; render(); };
  $('#cPdf').onclick   = () => counterPdf(id);
  $('#cXls').onclick   = () => counterCsv(id);
  $$('[data-cdel]').forEach(b => b.onclick = () => {
    const [kind, eid] = b.dataset.cdel.split(':');
    const key = kind === 'income' ? c.incKey : c.expKey;
    const e = DB[key].find(x => x.id === eid);
    if (!e) return;
    requirePassword(async () => {
      DB[key] = DB[key].filter(x => x.id !== eid);
      if (!(await save())) return false; toast('Entry deleted', 'ok'); render();
    }, 'Delete this entry?', `${c.title} ${kind} of ${money(e.amount)} on ${e.date}${e.note ? ' · '+e.note : ''}. Enter the security key to delete it — this cannot be undone.`);
  });
}

/* Register the three counter screens (view + subtitle). */
Object.keys(COUNTERS).forEach(id => {
  const c = COUNTERS[id];
  VIEWS[id] = () => counterView(id);
  SUB[id]   = () => `${c.title} income & expense — separate book, no effect on cash in hand`;
});

/* ---------------- AIR SHOP — merged into Tyre Shop ----------------
   Air filling is now handled as a "Service / labour charge" inside the Tyre
   Shop POS (air shop and tyre shop are the same counter). The Air Shop screen
   has been removed. Any air entries recorded before this change are kept in
   the data file and still appear in Reports for historical totals. */
