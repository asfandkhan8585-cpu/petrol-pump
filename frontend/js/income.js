'use strict';

/* ---------------- OTHER INCOME ---------------- */
SUB.income = () => 'Scrap, miscellaneous and other income accounts';
let INC_FROM = '', INC_TO = '';   // income-log date filter
VIEWS.income = () => {
  return `
    <div class="flex between" style="margin-bottom:16px">
      <div></div>
      <div class="flex"><button class="btn" id="addInc">Add income</button><button class="btn ghost" id="addIncCat">Add account</button></div>
    </div>
    <div class="flex between" style="align-items:baseline;margin-bottom:8px">
      <h3 style="margin:0">Income by account</h3>
      <span class="tag muted" id="incCardsPeriod"></span>
    </div>
    <div class="stat-grid" id="incCatCards"></div>
    <div class="card"><h3>Income log
        <div class="row no-print" style="align-items:flex-end;margin:0 0 0 auto;gap:8px">
          <div class="field" style="margin-bottom:0"><label>📅 From</label><input type="date" id="incFrom" value="${esc(INC_FROM)}"></div>
          <div class="field" style="margin-bottom:0"><label>📅 To</label><input type="date" id="incTo" value="${esc(INC_TO)}"></div>
          <div style="flex:0"><button class="btn sm" id="incGen">Generate</button></div>
          <div style="flex:0"><button class="btn ghost sm" id="incAll">All time</button></div>
        </div></h3>
      <div id="incLogList"></div>
    </div>`;
};
/* Render the income log, filtered to the chosen date range. */
function renderIncomeLog() {
  const rows = [...DB.otherIncome].filter(e => inRange(e.date, INC_FROM, INC_TO)).reverse();
  const total = rows.reduce((a, e) => a + e.amount, 0);
  const period = (INC_FROM || INC_TO) ? `${INC_FROM || 'start'} → ${INC_TO || 'today'}` : 'all time';
  const html = table([
    { h:'Date', k:'date' },
    { h:'Account', render:r=>`<span class="pill">${esc(r.category)}</span>` },
    { h:'Note', k:'note' },
    { h:'Received as', render:r=>methodLabel(r.into) },
    { h:'Amount', num:true, render:r=>money(r.amount) }
  ], rows, 'No income in this date range.', {limit:LOG_LIMIT})
    + `<div class="flex between" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
         <b>${esc(period)} · ${rows.length} entr${rows.length===1?'y':'ies'}</b>
         <b>Total <span class="pos">${money(total)}</span></b></div>`;
  const box = $('#incLogList'); if (box) box.innerHTML = html;
}
/* Render the per-account income cards for the chosen date range, so each account
   shows the income earned in that range instead of its all-time total. */
function renderIncomeCards() {
  const byCat = {};
  DB.otherIncome.filter(e => inRange(e.date, INC_FROM, INC_TO))
    .forEach(e => byCat[e.category] = (byCat[e.category] || 0) + e.amount);
  const cards = DB.incomeCategories.map(c =>
    `<div class="stat good"><div class="k">${esc(c)}</div><div class="v small">${money(byCat[c]||0)}</div><button class="btn ghost sm" data-del-inccat="${esc(c)}" style="margin-top:6px">Delete account</button></div>`).join('');
  const box = $('#incCatCards'); if (box) box.innerHTML = cards || '<div class="muted">No accounts.</div>';
  const period = (INC_FROM || INC_TO) ? `${INC_FROM || 'start'} → ${INC_TO || 'today'}` : 'all time';
  const lbl = $('#incCardsPeriod'); if (lbl) lbl.textContent = period;
  bindIncCatDelete();
}
/* Wire the per-account "Delete account" buttons. Rebound every time the cards
   are re-rendered (e.g. after a date-range change). */
function bindIncCatDelete() {
  $$('[data-del-inccat]').forEach(b => b.onclick = () => {
    const cat = b.dataset.delInccat;
    const used = DB.otherIncome.filter(e => e.category === cat).length;
    const sub = used
      ? `“${cat}” has ${used} income entr${used>1?'ies':'y'} logged. Deleting only removes the account from the list — those logged entries are kept for your reports.`
      : `Remove the income account “${cat}”?`;
    confirmModal('Delete income account?', sub, async () => {
      DB.incomeCategories = DB.incomeCategories.filter(c => c !== cat);
      if (!(await save())) return false; toast('Account deleted','ok'); render();
    }, 'Delete');
  });
}
function bindIncome() {
  $('#addInc').onclick = () => formModal('Add other income','', [
    { name:'category', label:'Account', type:'select', options:DB.incomeCategories },
    { name:'amount', label:'Amount', type:'number', step:'0.01', required:true },
    { name:'into', label:'Received as', type:'select', options:payInOptions(false) },
    { name:'note', label:'Note', type:'text' }
  ], async v => { DB.otherIncome.push({ id:uid('in'), ...stamp(), category:v.category, amount:v.amount, note:v.note||'', into:v.into });
    applyIncome(v.into, v.amount, 'Other income · '+v.category, v.note||'', 'income'); if (!(await save())) return false; toast('Income added','ok'); render(); });
  $('#addIncCat').onclick = () => formModal('Add income account','', [
    { name:'name', label:'Account name', type:'text', required:true }
  ], async v => { if(!DB.incomeCategories.includes(v.name)) DB.incomeCategories.push(v.name); if (!(await save())) return false; toast('Account added','ok'); render(); });
  $('#incFrom').onchange = (e) => { INC_FROM = e.target.value; };
  $('#incTo').onchange   = (e) => { INC_TO   = e.target.value; };
  const genIncome = () => { renderIncomeCards(); renderIncomeLog(); };
  $('#incGen').onclick   = genIncome;
  $('#incAll').onclick    = () => { INC_FROM=''; INC_TO=''; $('#incFrom').value=''; $('#incTo').value=''; genIncome(); };
  renderIncomeCards();
  renderIncomeLog();
}
