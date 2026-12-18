'use strict';
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { harness } = require('./test-persistence');
const c = harness();
c.assert = assert;
vm.runInContext(`(async () => {
  DB=defaultDB(); toast=()=>{};render=()=>{};closeModal=()=>{};flashSaved=()=>{};
  window.api.saveDB=async()=>({ok:true});
  setActiveDate('2026-01-10');setActiveTime('09:45');
  const before=Date.now(), entry=stamp(), after=Date.now();
  assert.equal(entry.date,'2026-01-10');assert.equal(entry.time,'09:45');
  assert.ok(entry.ts>=before&&entry.ts<=after,'audit timestamp stays real');
  assert.ok(dashDatePickHTML().includes('id="dashTime"'));
  assert.ok(dashDatePickHTML().includes('value="09:45"'));
  assert.ok($('#backdateDay').textContent.includes('09:45'));
  setActiveTime('24:00');assert.equal(ACTIVE_TIME,'09:45');
  setActiveTime('09:99');assert.equal(ACTIVE_TIME,'09:45');
  setActiveDate('2026-02-30');assert.equal(ACTIVE_DATE,'2026-01-10');
  setActiveDate('2999-01-01');assert.equal(ACTIVE_DATE,'2026-01-10');
  setActiveDate('2026-01-11');assert.equal(ACTIVE_TIME,'09:45');
  const t=tank('T2');addLot(t,100,200);t.sellPrice=300;
  DB.customers.push({id:'c',name:'Customer',balance:0});
  const {nozzle:n,dispenser:d}=findNozzle('p1');
  await recordFuelSale(n,d,t,10,'cash','');
  assert.equal(DB.fuelSales[0].time,'09:45');assert.equal(DB.ledger[0].time,'09:45');
  assert.equal(DB.fuelSales[0].date,'2026-01-11');assert.equal(DB.ledger[0].date,'2026-01-11');
  DB.fuelSales[0].ts-=1000;
  setActiveTime('08:00');
  await recordFuelSale(n,d,t,5,'credit','c');
  assert.equal(DB.creditSales[0].time,'08:00');assert.equal(customer('c').balance,1500);
  await undoLastNozzleSale('p1');
  assert.equal(DB.creditSales.length,0);assert.equal(customer('c').balance,0);
  assert.equal(n.reading,10);assert.equal(t.stock,90);assert.equal(cashInHand(),3000);
  // Purchases and their linked ledger use the same selected business clock time.
  $('#bfTank').value='T2';openBuyFuelModal();
  $('#bfQty').value='10';$('#bfCost').value='250';$('#bfSell').value='300';$('#bfPaid').value='cash';
  await $('#mOk').onclick();
  assert.equal(DB.purchases[0].time,'08:00');assert.equal(DB.ledger.at(-1).time,'08:00');
  assert.equal(t.stock,100);assert.equal(cashInHand(),3000,'established purchase cash rule retained');
  // Workshop forms previously bypassed stamp(); exercise every counter and direction.
  let submit;
  formModal=(title,sub,fields,onSubmit)=>{submit=onSubmit;};
  for(const id of Object.keys(COUNTERS)) {
    const counter=COUNTERS[id];
    for(const kind of ['income','expense']) {
      addCounterEntry(id,kind);await submit({date:'2026-01-11',amount:100,note:'test'});
      const row=DB[kind==='income'?counter.incKey:counter.expKey].at(-1);
      assert.equal(row.date,'2026-01-11');assert.equal(row.time,'08:00');
    }
    assert.equal(counterAvailable(id),0);
  }
  const differentDay=stamp('2026-01-09');assert.equal(differentDay.time,hm(new Date()),'another explicit day uses current clock');
  setActiveTime('');assert.equal(ACTIVE_TIME,null);assert.equal(stamp().time,hm(new Date()));
  setActiveTime('00:00');assert.equal(stamp().time,'00:00');
  setActiveDate(null);assert.equal(ACTIVE_DATE,null);assert.equal(ACTIVE_TIME,null);
  assert.equal(stamp().date,liveBusinessDate());assert.equal(stamp().time,hm(new Date()));
  assert.equal(dashDatePickHTML().includes('id="dashTime"'),false);
  setActiveTime('10:00');assert.equal(ACTIVE_TIME,null);
  console.log('Backdate checks passed: date/time selection, invalid input, sales/credit/ledger, purchases, workshop counters, real undo order and return to live time.');
})()`,c).catch(err=>{console.error(err);process.exitCode=1;});
