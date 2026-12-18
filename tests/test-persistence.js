'use strict';
// Execute production frontend handlers with an isolated in-memory window.api.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
function harness() {
  const nodes = new Map();
  const element = selector => {
    if (!nodes.has(selector)) nodes.set(selector, {
      value: '', classList: { add() {}, remove() {}, toggle() {} },
      addEventListener() {}, querySelectorAll() { return []; }
    });
    return nodes.get(selector);
  };
  const c = vm.createContext({ console, Date, Math, structuredClone, setTimeout() {}, clearTimeout() {},
    document: { querySelector: element, querySelectorAll: () => [], addEventListener() {} }, window: { api: {} } });
  c.defaultDB = require('../backend/src/defaultdb').defaultDB;
  // Load the real frontend modules in the same order index.html does.
  const html = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
  const files = [...html.matchAll(/<script src="(js\/[^"]+)"><\/script>/g)].map(m => m[1]);
  const source = files.map(f => fs.readFileSync(path.join(root, 'frontend', f), 'utf8')).join('\n');
  vm.runInContext(source.replace(/boot\(\);\s*$/, ''), c);
  return c;
}
async function run() {
  const c = harness();
  c.assert = assert;
  await vm.runInContext(`(async () => {
    let committed, messages = [], flashes = 0, writes = 0;
    toast = (text, kind) => messages.push({text, kind});
    render = () => {}; flashSaved = () => flashes++; closeModal = () => {};
    const setup = () => {
      DB = defaultDB(); PERSIST_BUSY = false;
      DB.customers.push({id:'c', name:'Customer', balance:100});
      DB.bankAccounts.push({id:'b', name:'Bank', opening:1000});
      const t = tank('T2'); addLot(t,10,200); addLot(t,20,250); t.sellPrice=300;
      committed = structuredClone(DB); messages = []; flashes=0;
    };
    window.api.getDB = async () => structuredClone(committed);
    window.api.saveDB = async db => { committed = structuredClone(db); return {ok:true}; };
    for (const method of ['cash','bank:b','credit']) {
      setup(); const {nozzle:n,dispenser:d}=findNozzle('p1');
      await recordFuelSale(n,d,tank('T2'),15,method,'c');
      assert.equal(tank('T2').stock,15); assert.equal(DB.fuelSales[0].cost,3250);
      assert.equal(cashInHand(),method==='cash'?4500:0);
      assert.equal(bankBalance('b'),method==='bank:b'?5500:1000);
      assert.equal(customer('c').balance,method==='credit'?4600:100);
      await undoLastNozzleSale('p1');
      assert.equal(tank('T2').stock,30); assert.equal(n.reading,0);
      assert.equal(cashInHand(),0); assert.equal(bankBalance('b'),1000); assert.equal(customer('c').balance,100);
    }
    setup(); TEST_MODE=true;
    const {nozzle:n,dispenser:d}=findNozzle('p1');
    await recordFuelSale(n,d,tank('T2'),5,'credit','c');
    assert.equal(tank('T2').stock,30);assert.equal(customer('c').balance,100);
    assert.equal(computeReport('','').fuelAmt,0);await undoLastNozzleSale('p1'); TEST_MODE=false;
    for (const response of [{ok:false,error:'disk full'}, {blocked:true}, null, 'throw']) {
      setup();
      window.api.saveDB=async()=>{if(response==='throw')throw Error('IPC disconnected');return response;};
      const {nozzle:n,dispenser:d}=findNozzle('p1');
      assert.equal(await recordFuelSale(n,d,tank('T2'),1,'cash',''),false);
      assert.equal(JSON.stringify(DB),JSON.stringify(committed));assert.equal(flashes,0);
      assert.equal(messages.some(m=>m.kind==='ok'),false);assert.equal(messages.at(-1).kind,'bad');
      assert.equal(PERSIST_BUSY,false);
    }
    setup();window.api.saveDB=async()=>({ok:false,error:'disk full'});
    window.api.getDB=async()=>{throw Error('disk unavailable');};
    await recordFuelSale(findNozzle('p1').nozzle,findNozzle('p1').dispenser,tank('T2'),1,'cash','');
    assert.equal(PERSIST_BUSY,true);assert.equal(messages.some(m=>m.kind==='ok'),false);
    // A pending commit cannot report success early.
    setup();let finish;
    window.api.saveDB=()=>new Promise(resolve=>finish=resolve);
    const pending=recordFuelSale(findNozzle('p1').nozzle,findNozzle('p1').dispenser,tank('T2'),1,'cash','');
    assert.equal(PERSIST_BUSY,true);assert.equal(messages.length,0);
    finish({ok:true});await pending;assert.equal(messages.at(-1).kind,'ok');assert.equal(PERSIST_BUSY,false);

    const archives={};let failArchive=false, failBook=false;
    window.api.loadArchive=async year=>archives[year]?structuredClone(archives[year]):null;
    window.api.writeArchive=async(year,data)=>{writes++;if(failArchive)return {ok:false,error:'archive disk full'};archives[year]=structuredClone(data);return {ok:true};};
    window.api.listArchives=async()=>Object.keys(archives).map(Number);
    window.api.saveDB=async data=>{if(failBook)return {ok:false,error:'book disk full'};committed=structuredClone(data);return {ok:true};};
    setup();DB.expenses.push({id:'old',date:'2020-01-01',amount:100});
    DB.suppliers.push({id:'s',name:'Supplier',opening:50,balance:2050});
    DB.purchases.push({id:'p',date:'2020-01-01',supplierId:'s',paidFrom:'credit',total:2000});
    postLedger({account:'cash',dir:'in',amount:500,category:'Opening'});
    committed=structuredClone(DB);const original=structuredClone(DB), cash=cashInHand();
    failArchive=true;await assert.rejects(runArchive({silent:true}),/archive disk full/);
    assert.equal(JSON.stringify(DB),JSON.stringify(original));assert.equal(PERSIST_BUSY,false);
    failArchive=false;failBook=true;await assert.rejects(runArchive({silent:true}),/book disk full/);
    assert.equal(JSON.stringify(DB),JSON.stringify(original));assert.equal(JSON.stringify(committed),JSON.stringify(original));
    ARCHIVE_INDEX=[2020];ARCHIVE_CACHE={2020:structuredClone(archives[2020])};
    assert.equal(buildMergedDB('').expenses.length,1,'partial archive must not double count history');
    failBook=false;await runArchive({silent:true});
    assert.equal(DB.expenses.length,0);assert.equal(cashInHand(),cash);
    assert.equal(supplier('s').opening,2050);assert.equal(supplier('s').balance,2050);
    assert.equal(archives[2020].families.expenses.length,1,'retry must not duplicate archived rows');
    const archived=JSON.stringify(archives);await runArchive({silent:true});assert.equal(JSON.stringify(archives),archived);
    assert.equal(PERSIST_BUSY,false);
    console.log('Renderer regression checks passed: payment modes, FIFO/undo, test mode, failed/blocked/rejected saves, pending saves, archive failures, retry deduplication and balances.');
  })()`, c);
}
module.exports = { harness };
if (require.main === module) run().catch(err => { console.error(err); process.exitCode = 1; });
