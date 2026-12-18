'use strict';

/* ---------------- SHIFT CLOSE ---------------- */
/* Records the employee, the day, and the variance (book vs physical stock) for
   each fuel. The variance is stored and reported ONLY — it does not touch the
   stock or the profit. Petrol / V-Power / Diesel are shown on separate rows;
   the totals are summed and shown in rupees. */
SUB.shift = () => 'Record employee, book vs physical stock and variance';
let SHIFT_HIST_FROM = '', SHIFT_HIST_TO = '';

/* Per-fuel buying price (set-once price, falling back to a tank of that fuel). */
function fuelBuyPrice(f) {
  const fp = DB.settings.fuelPrices && DB.settings.fuelPrices[f];
  if (fp && fp.buy) return fp.buy;
  const t = DB.tanks.find(x => x.fuel === f);
  return t ? t.buyPrice : 0;
}
/* Per-fuel selling price (the live pump rate), same set-once / fallback logic. */
function fuelSellPrice(f) {
  const fp = DB.settings.fuelPrices && DB.settings.fuelPrices[f];
  if (fp && fp.sell) return fp.sell;
  const t = DB.tanks.find(x => x.fuel === f);
  return t ? t.sellPrice : 0;
}
/* Book stock now = sum of the live stock of every tank holding that fuel. */
function fuelBookStock(f) {
  return +DB.tanks.filter(t => t.fuel === f).reduce((a, t) => a + t.stock, 0).toFixed(2);
}

VIEWS.shift = () => {
  const day = businessDate(); // follows the back-dated day chosen on the dashboard (else today)
  return `
    <div class="shift-screen">
      <div class="card shift-top">
        <div class="row" style="align-items:flex-end">
          <div class="field" style="max-width:190px;margin-bottom:0">
            <label>Shift day</label>
            <input type="date" id="shiftDay" value="${day}">
          </div>
          <div class="field" style="max-width:360px;margin-bottom:0">
            <label>Employees (tick everyone on this shift)</label>
            <div id="sEmployee" class="emp-picker">${DB.employees.length
              ? DB.employees.map(e => `<label class="emp-chk"><input type="checkbox" class="emp-check" value="${esc(e.name)}"> ${esc(e.name)}</label>`).join('')
              : '<span class="muted" style="font-size:12px">— no employees added —</span>'}</div>
          </div>
          <div style="flex:0"><button class="btn ghost" id="addEmp">+ Add employee</button></div>
          <div style="flex:0"><button class="btn ghost" id="manageEmp">Manage employees</button></div>
          <div style="flex:0"><button class="btn ghost" id="loadShift">Load</button></div>
        </div>
      </div>
      <div id="shiftBody"></div>
      <div class="card shift-variance" style="margin-top:18px">
        <h3>Variance history</h3>
        <div class="row no-print" style="align-items:flex-end;margin-bottom:6px">
          <div class="field" style="margin-bottom:0"><label>📅 From</label><input type="date" id="varFrom" value="${esc(SHIFT_HIST_FROM)}"></div>
          <div class="field" style="margin-bottom:0"><label>📅 To</label><input type="date" id="varTo" value="${esc(SHIFT_HIST_TO)}"></div>
          <div style="flex:0"><button class="btn" id="varGen">Generate</button></div>
          <div style="flex:0"><button class="btn ghost" id="varAll">All time</button></div>
        </div>
        <div id="varHistList"></div>
      </div>
    </div>`;
};
function bindShift() {
  $('#loadShift').onclick = renderShiftBody;
  $('#addEmp').onclick = openAddEmployee;
  $('#manageEmp').onclick = openManageEmployees;
  $('#varFrom').onchange = (e) => { SHIFT_HIST_FROM = e.target.value; };
  $('#varTo').onchange   = (e) => { SHIFT_HIST_TO   = e.target.value; };
  $('#varGen').onclick   = renderVarianceHistory;
  $('#varAll').onclick    = () => { SHIFT_HIST_FROM=''; SHIFT_HIST_TO=''; $('#varFrom').value=''; $('#varTo').value=''; renderVarianceHistory(); };
  renderShiftBody();
  renderVarianceHistory();
}
/* Per-fuel variance in LITRES for a closed shift (from its per-fuel rollup). */
function shiftFuelVarL(s, f) {
  return s.fuels ? ((s.fuels.find(x => x.fuel === f) || {}).varianceL || 0) : 0;
}
/* The employees who were present for a closed shift (newer records keep an array;
   older ones a single name string). */
function shiftEmployees(s) {
  if (Array.isArray(s.employees) && s.employees.length) return s.employees.join(', ');
  return s.employee || s.operator || '—';
}
/* Variance history table — every closed shift in the chosen date range, with the
   per-fuel variance (litres), total variance, the value at SELLING price, and who
   was on shift. A grand-total row closes it off. */
function renderVarianceHistory() {
  const shifts = DB.shifts
    .filter(s => inRange(s.day, SHIFT_HIST_FROM, SHIFT_HIST_TO))
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : b.ts - a.ts));   // newest day first
  const totL  = shifts.reduce((a, s) => a + ((s.totals && s.totals.varL) || 0), 0);
  const totVal = shifts.reduce((a, s) => a + ((s.totals && s.totals.varVal) || 0), 0);
  const period = (SHIFT_HIST_FROM || SHIFT_HIST_TO) ? `${SHIFT_HIST_FROM || 'start'} → ${SHIFT_HIST_TO || 'today'}` : 'all time';
  const vL = (n) => `<span class="${n<0?'neg':n>0?'pos':''}">${nf(n)}</span>`;
  const html = table([
    { h:'Date', render:s=>`<b>${esc(s.day)}</b>` },
    { h:'Employees', render:s=>esc(shiftEmployees(s)) },
    { h:'Petrol (L)', num:true, render:s=>vL(shiftFuelVarL(s,'petrol')) },
    { h:'V-Power (L)', num:true, render:s=>vL(shiftFuelVarL(s,'v_power')) },
    { h:'Diesel (L)', num:true, render:s=>vL(shiftFuelVarL(s,'diesel')) },
    { h:'Total (L)', num:true, render:s=>`<b>${vL((s.totals&&s.totals.varL)||0)}</b>` },
    { h:'Amount (sale price)', num:true, render:s=>{ const v=(s.totals&&s.totals.varVal)||0; return `<b class="${v<0?'neg':'pos'}">${money(v)}</b>`; } },
    { h:'', render:s=>`<button class="btn ghost sm danger no-print" data-del-shift="${esc(s.id)}">Delete</button>` }
  ], shifts, 'No shift closings in this date range.', {limit:LOG_LIMIT})
    + `<div class="flex between" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
         <b>${esc(period)} · ${shifts.length} shift${shifts.length===1?'':'s'}</b>
         <b>Total variance <span class="${totL<0?'neg':'pos'}">${nf(totL)} L</span> · <span class="${totVal<0?'neg':'pos'}">${money(totVal)}</span></b></div>`;
  const box = $('#varHistList'); if (!box) return;
  box.innerHTML = html;
  // Delete a variance entry. It's a report-only record (it never touched stock or
  // profit), so removing it just drops the row from the history.
  $$('[data-del-shift]', box).forEach(b => b.onclick = () => {
    const sh = DB.shifts.find(s => s.id === b.dataset.delShift);
    if (!sh) return;
    const emps = shiftEmployees(sh);
    const vLtot = (sh.totals && sh.totals.varL) || 0;
    confirmModal('Delete variance entry?',
      `Remove the shift closing for ${esc(sh.day)}${emps && emps !== '—' ? ` (${esc(emps)})` : ''} — variance ${nf(vLtot)} L? This only removes the record from the variance history; your stock, cash and profit are not affected.`,
      async () => { DB.shifts = DB.shifts.filter(s => s.id !== sh.id); if (!(await save())) return false; toast('Variance entry deleted','ok'); render(); },
      'Delete');
  });
}
function openAddEmployee() {
  formModal('Add employee', 'Employees appear in the Shift Close list', [
    { name:'name', label:'Employee name', type:'text', required:true },
    { name:'phone', label:'Phone', type:'text' },
    { name:'note', label:'Note', type:'text' }
  ], async v => {
    if (DB.employees.some(e => e.name.toLowerCase() === v.name.toLowerCase())) { toast('That employee already exists', 'bad'); return false; }
    DB.employees.push({ id:uid('emp'), name:v.name, phone:v.phone||'', note:v.note||'' });
    if (!(await save())) return false; toast('Employee added', 'ok'); render();
  });
}
/* List every employee with a Remove button. Deleting only drops them from the
   picker for future shifts — past closed shifts keep the names they recorded, so
   variance history is untouched. */
function openManageEmployees() {
  if (!DB.employees.length) { toast('No employees to manage — add one first', 'bad'); return; }
  const rows = DB.employees.map(e => `
    <div class="flex between" style="padding:8px 0;border-bottom:1px solid var(--line)">
      <div><b>${esc(e.name)}</b>${e.phone ? ` <span class="muted">· ${esc(e.phone)}</span>` : ''}${e.note ? ` <span class="muted">· ${esc(e.note)}</span>` : ''}</div>
      <button class="btn ghost sm danger" data-del-emp="${esc(e.id)}">Remove</button>
    </div>`).join('');
  $('#modal').innerHTML = `
    <h2>Manage employees</h2>
    <div class="modal-sub">Remove an employee from the shift list. Past shift records are not affected.</div>
    <div>${rows}</div>
    <div class="modal-actions"><button class="btn" id="mClose">Done</button></div>`;
  $('#modalWrap').classList.remove('hidden');
  $('#mClose').onclick = closeModal;
  $$('[data-del-emp]', $('#modal')).forEach(b => b.onclick = () => {
    const emp = DB.employees.find(e => e.id === b.dataset.delEmp);
    if (!emp) return;
    confirmModal('Remove employee', `Remove ${emp.name} from the employee list? This will not change any past shift records.`, async () => {
      DB.employees = DB.employees.filter(e => e.id !== emp.id);
      if (!(await save())) return false; toast('Employee removed', 'ok'); render();
      if (DB.employees.length) openManageEmployees(); // reopen to manage the rest
    }, 'Remove');
  });
}
function renderShiftBody() {
  const day = $('#shiftDay').value;
  // Reconcile per TANK so the variance report can show which tank ran short/over.
  // Variance is valued at the SALE price (the rate the missing/extra litres would
  // have sold for), so `rate` below is the selling price for each tank's fuel.
  const tanks = DB.tanks.map(t => ({ id: t.id, fuel: t.fuel, book: +t.stock.toFixed(2),
    rate: t.sellPrice || fuelSellPrice(t.fuel), buy: t.buyPrice || fuelBuyPrice(t.fuel) }));

  $('#shiftBody').innerHTML = `
    <div class="card shift-recon">
      <h3>Reconciliation · ${esc(day)}</h3>
      <div class="table-wrap" style="max-height:none">
        <table>
          <thead><tr>
            <th>Tank</th>
            <th>Fuel</th>
            <th class="num">Book stock (L)</th>
            <th class="num">Physical stock (L)</th>
            <th class="num">Variance (L)</th>
            <th class="num">Variance (Rs)</th>
          </tr></thead>
          <tbody>
            ${tanks.map(p => `
              <tr data-tank="${p.id}" data-fuel="${p.fuel}" data-book="${p.book}" data-rate="${p.rate}" data-buy="${p.buy}">
                <td><b>${esc(p.id)}</b></td>
                <td><span class="tag ${p.fuel}">${fuelLabel(p.fuel)}</span></td>
                <td class="num book">${nf(p.book)}</td>
                <td class="num"><input class="phys" type="number" step="0.01" value="${p.book.toFixed(2)}" style="text-align:right;max-width:150px"></td>
                <td class="num var">0.00</td>
                <td class="num varv">Rs 0.00</td>
              </tr>`).join('')}
          </tbody>
          <tfoot><tr>
            <td colspan="2"><b>Total</b></td>
            <td class="num"></td>
            <td class="num"></td>
            <td class="num"><b id="totVarL">0.00</b></td>
            <td class="num"><b id="totVarV">Rs 0.00</b></td>
          </tr></tfoot>
        </table>
      </div>
      <div class="flex" style="margin-top:16px">
        <button class="btn" id="closeShift">Close shift</button>
        <span class="muted">Variance is recorded for the report only — it does not change your stock or profit.</span>
      </div>
    </div>`;

  const recalc = () => {
    let vL = 0, vV = 0;
    $$('#shiftBody tbody tr').forEach(tr => {
      const book = Number(tr.dataset.book || 0);
      const rate = Number(tr.dataset.rate || 0);
      const phys = Number($('.phys', tr).value || 0);
      const v  = +(phys - book).toFixed(2);
      const vv = +(v * rate).toFixed(2);
      $('.var', tr).innerHTML  = `<span class="${v<0?'neg':v>0?'pos':''}">${nf(v)}</span>`;
      $('.varv', tr).innerHTML = `<span class="${vv<0?'neg':vv>0?'pos':''}">${money(vv)}</span>`;
      vL += v; vV += vv;
    });
    $('#totVarL').textContent = nf(vL);
    $('#totVarV').textContent = money(vV);
  };
  $$('#shiftBody .phys').forEach(i => i.oninput = recalc);
  recalc();

  $('#closeShift').onclick = async () => {
    const names = $$('.emp-check').filter(c => c.checked).map(c => c.value.trim()).filter(Boolean);
    if (!names.length) { toast('Tick at least one employee first', 'bad'); return; }
    const employee = names.join(', ');
    const tanksOut = [];
    let varL = 0, varVal = 0;
    $$('#shiftBody tbody tr').forEach(tr => {
      const tankId = tr.dataset.tank;
      const f    = tr.dataset.fuel;
      const book = +Number(tr.dataset.book || 0).toFixed(2);
      const rate = Number(tr.dataset.rate || 0);
      const buy  = Number(tr.dataset.buy || 0);
      const phys = +Number($('.phys', tr).value || 0).toFixed(2);
      const variance = +(phys - book).toFixed(2);
      const vval = +(variance * rate).toFixed(2);   // variance valued at sale price
      varL += variance; varVal += vval;
      tanksOut.push({ tank:tankId, fuel:f, bookStock:book, sellPrice:rate, buyPrice:buy, varianceL:variance, varianceValue:vval, physicalStock:phys });
    });
    DB.shifts.push({
      id: uid('sh'), day, employee, employees: names, ...stamp(),
      tanks: tanksOut,
      fuels: aggregateFuels(tanksOut),
      totals: { varL: +varL.toFixed(2), varVal: +varVal.toFixed(2) }
    });
    if (!(await save())) return false;
    toast(`Shift ${day} closed for ${employee}`, 'ok');
    render();
  };
}
