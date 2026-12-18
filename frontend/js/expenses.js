'use strict';

/* ---------------- EXPENSES ---------------- */
SUB.expenses = () => 'Track every expense by separate account';
let EXP_FROM = '', EXP_TO = '';   // expense-log date filter
VIEWS.expenses = () => {
  const today = businessDate();
  const now = new Date();
  const monthStart = ymd(new Date(now.getFullYear(), now.getMonth(), 1));
  const todayTotal = DB.expenses.filter(e=>e.date===today).reduce((a,e)=>a+e.amount,0);
  const monthExp = DB.expenses.filter(e=>e.date>=monthStart);
  const monthTotal = monthExp.reduce((a,e)=>a+e.amount,0);
  const allTotal = DB.expenses.reduce((a,e)=>a+e.amount,0);
  const byMonth = {}, byAll = {};
  DB.expenses.forEach(e => byAll[e.category] = (byAll[e.category]||0)+e.amount);
  monthExp.forEach(e => byMonth[e.category] = (byMonth[e.category]||0)+e.amount);
  const accounts = DB.expenseCategories
    .map(c => ({ c, month: byMonth[c]||0, all: byAll[c]||0 }))
    .sort((a,b) => b.all - a.all);
  return `
    <div class="stat-grid">
      <div class="stat accent"><div class="k">Spent today</div><div class="v small">${money(todayTotal)}</div></div>
      <div class="stat"><div class="k">This month</div><div class="v small">${money(monthTotal)}</div></div>
    </div>
    <div class="two-col">
      <div class="card"><h3>Expense accounts <button class="btn ghost sm" id="addCat" style="margin-left:auto">+ Account</button></h3>
        ${table([
          { h:'Account', render:a=>`<b>${esc(a.c)}</b>` },
          { h:'This month', num:true, render:a=>money(a.month) },
          { h:'All time', num:true, render:a=>money(a.all) },
          { h:'Share', num:true, render:a=>(allTotal? (a.all/allTotal*100).toFixed(0):'0')+'%' },
          { h:'', render:a=>`<button class="btn ghost sm" data-del-cat="${esc(a.c)}">Delete</button>` }
        ], accounts, 'No accounts yet.')}
      </div>
      <div class="card"><h3>Expense log
          <div class="row no-print" style="align-items:flex-end;margin:0 0 0 auto;gap:8px">
            <div class="field" style="margin-bottom:0"><label>📅 From</label><input type="date" id="expFrom" value="${esc(EXP_FROM)}"></div>
            <div class="field" style="margin-bottom:0"><label>📅 To</label><input type="date" id="expTo" value="${esc(EXP_TO)}"></div>
            <div style="flex:0"><button class="btn sm" id="expGen">Generate</button></div>
            <div style="flex:0"><button class="btn ghost sm" id="expAll">All time</button></div>
            <div style="flex:0"><button class="btn sm" id="addExp">+ Add expense</button></div>
          </div></h3>
        <div id="expLogList"></div>
      </div>
    </div>`;
};
/* Render the expense log, filtered to the chosen date range. Re-run whenever the
   range changes or an expense is added / deleted. */
function renderExpenseLog() {
  const rows = [...DB.expenses].filter(e => inRange(e.date, EXP_FROM, EXP_TO)).reverse();
  const total = rows.reduce((a, e) => a + e.amount, 0);
  const period = (EXP_FROM || EXP_TO) ? `${EXP_FROM || 'start'} → ${EXP_TO || 'today'}` : 'all time';
  const html = table([
    { h:'Date', k:'date' },
    { h:'Account', render:r=>`<span class="pill">${esc(r.category)}</span>` },
    { h:'Note', k:'note' },
    { h:'Paid from', render:r=>methodLabel(r.paidFrom) },
    { h:'Amount', num:true, render:r=>money(r.amount) },
    { h:'', render:r=>`<button class="btn ghost sm" data-del-exp="${esc(r.id)}">Delete</button>` }
  ], rows, 'No expenses in this date range.', {limit:LOG_LIMIT})
    + `<div class="flex between" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
         <b>${esc(period)} · ${rows.length} expense${rows.length===1?'':'s'}</b>
         <b>Total <span class="neg">${money(total)}</span></b></div>`;
  const box = $('#expLogList'); if (box) { box.innerHTML = html; bindExpenseDelete(); }
}
function bindExpenses() {
  $('#addExp').onclick = () => formModal('Add expense','', [
    { name:'category', label:'Account', type:'select', options:DB.expenseCategories },
    { name:'amount', label:'Amount', type:'number', step:'0.01', required:true },
    { name:'paidFrom', label:'Paid from', type:'select', options:paySpendOptions() },
    { name:'note', label:'Note', type:'text' }
  ], async v => { const lgId = applySpend(v.paidFrom, v.amount, 'Expense · '+v.category, v.note||'', 'expense');
    DB.expenses.push({ id:uid('ex'), ...stamp(), category:v.category, amount:v.amount, note:v.note||'', paidFrom:v.paidFrom, ledgerId:lgId });
    if (!(await save())) return false; toast('Expense added','ok'); render(); });
  $('#addCat').onclick = () => formModal('Add expense account','e.g. Water, Employee, Generator', [
    { name:'name', label:'Account name', type:'text', required:true }
  ], async v => { if(!DB.expenseCategories.includes(v.name)) DB.expenseCategories.push(v.name); if (!(await save())) return false; toast('Account added','ok'); render(); });
  $('#expFrom').onchange = (e) => { EXP_FROM = e.target.value; };
  $('#expTo').onchange   = (e) => { EXP_TO   = e.target.value; };
  $('#expGen').onclick   = renderExpenseLog;
  $('#expAll').onclick    = () => { EXP_FROM=''; EXP_TO=''; $('#expFrom').value=''; $('#expTo').value=''; renderExpenseLog(); };
  $$('[data-del-cat]').forEach(b => b.onclick = () => {
    const cat = b.dataset.delCat;
    const used = DB.expenses.filter(e => e.category === cat).length;
    const sub = used
      ? `“${cat}” has ${used} expense${used>1?'s':''} logged. Deleting only removes the account from the list — those logged expenses are kept for your reports.`
      : `Remove the expense account “${cat}”?`;
    confirmModal('Delete expense account?', sub, async () => {
      DB.expenseCategories = DB.expenseCategories.filter(c => c !== cat);
      if (!(await save())) return false; toast('Account deleted','ok'); render();
    }, 'Delete');
  });
  renderExpenseLog();
}
/* Wire the Delete buttons on the (re-renderable) expense log. */
function bindExpenseDelete() {
  $$('[data-del-exp]').forEach(b => b.onclick = () => {
    const exp = DB.expenses.find(e => e.id === b.dataset.delExp);
    if (!exp) return;
    const restores = exp.paidFrom === 'cash' || (exp.paidFrom||'').startsWith('bank:');
    const back = exp.paidFrom === 'cash' ? 'cash in hand'
      : (exp.paidFrom||'').startsWith('bank:') ? methodLabel(exp.paidFrom) : null;
    const sub = restores
      ? `This removes the “${exp.category}” expense of ${money(exp.amount)} and adds ${money(exp.amount)} back to ${back}. Enter the password to confirm.`
      : `This removes the “${exp.category}” expense of ${money(exp.amount)} (paid from “Other”, so no tracked balance changes). Enter the password to confirm.`;
    formModal('Remove expense?', sub, [
      { name:'pw', label:'Password', type:'password', required:true, col:'1 / span 2' }
    ], async v => {
      if (v.pw !== '6310') { toast('Wrong password','bad'); return false; }
      // Undo the exact cash/bank movement this expense posted, so the derived
      // cash in hand / bank balance goes back up by the same amount.
      const before = DB.ledger.length;
      if (exp.ledgerId) DB.ledger = DB.ledger.filter(l => l.id !== exp.ledgerId);
      if (DB.ledger.length === before && restores) {
        // Legacy expense with no stored ledger link: match the original row.
        const acct = exp.paidFrom === 'cash' ? 'cash' : exp.paidFrom.slice(5);
        const i = DB.ledger.findIndex(l => l.refType === 'expense' && l.dir === 'out'
          && l.account === acct && l.amount === exp.amount && l.category === 'Expense · ' + exp.category);
        if (i >= 0) DB.ledger.splice(i, 1);
        else applyIncome(exp.paidFrom, exp.amount, 'Expense reversal · ' + exp.category, exp.note || '', 'expense-reversal');
      }
      DB.expenses = DB.expenses.filter(e => e.id !== exp.id);
      if (!(await save())) return false; toast('Expense removed','ok'); render();
    }, 'Remove expense');
  });
}
