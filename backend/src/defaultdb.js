'use strict';

// Default database: ONLY the real hardware topology is pre-wired.
// No stock, prices, sales, customers or any dummy business data.
function defaultDB() {
  return {
    meta: { version: 1, createdAt: new Date().toISOString() },
    settings: {
      stationName: 'Kamar Mashani F/S',
      brand: 'Shell',
      currency: 'PKR',
      // "Set once" fuel prices per fuel type. Editing these updates every tank
      // of that fuel so the operator never has to re-enter prices tank-by-tank.
      fuelPrices: {
        petrol:  { buy: 0, sell: 0 },
        v_power: { buy: 0, sell: 0 },
        diesel:  { buy: 0, sell: 0 }
      }
    },
    // Tanks: stock & prices start at 0 — operator enters opening figures.
    tanks: [
      { id: 'T1', fuel: 'v_power', label: 'V-Power', capacity: 15000, stock: 0, buyPrice: 0, sellPrice: 0 },
      { id: 'T2', fuel: 'petrol',  label: 'Petrol',  capacity: 22000, stock: 0, buyPrice: 0, sellPrice: 0 },
      { id: 'T3', fuel: 'petrol',  label: 'Petrol',  capacity: 22000, stock: 0, buyPrice: 0, sellPrice: 0 },
      { id: 'T4', fuel: 'diesel',  label: 'Diesel',  capacity: 25000, stock: 0, buyPrice: 0, sellPrice: 0 }
    ],
    // Dispensers and nozzles exactly as described. reading = cumulative totalizer (litres).
    dispensers: [
      { id: 'D1', model: 'Tatsuno', nozzles: [
        { id: 'p1', kind: 'p', fuel: 'petrol',  tank: 'T2', reading: 0 },
        { id: 'p2', kind: 'p', fuel: 'petrol',  tank: 'T2', reading: 0 }
      ]},
      { id: 'D2', model: 'Tatsuno', nozzles: [
        { id: 'vp1', kind: 'v', fuel: 'v_power', tank: 'T1', reading: 0 },
        { id: 'vp2', kind: 'v', fuel: 'v_power', tank: 'T1', reading: 0 },
        { id: 'p3',  kind: 'p', fuel: 'petrol',  tank: 'T2', reading: 0 },
        { id: 'p4',  kind: 'p', fuel: 'petrol',  tank: 'T2', reading: 0 }
      ]},
      { id: 'D3', model: 'Tatsuno', nozzles: [
        { id: 'p5', kind: 'p', fuel: 'petrol',  tank: 'T3', reading: 0 },
        { id: 'p6', kind: 'p', fuel: 'petrol',  tank: 'T3', reading: 0 }
      ]},
      { id: 'D4', model: 'Tatsuno', nozzles: [
        { id: 'd1', kind: 'd', fuel: 'diesel',  tank: 'T4', reading: 0 },
        { id: 'd2', kind: 'd', fuel: 'diesel',  tank: 'T4', reading: 0 }
      ]}
    ],
    fuelSales: [],        // per-nozzle sale records
    shifts: [],           // shift reconciliation (dip vs computed)
    purchases: [],        // fuel & lube bought from franchise
    expenses: [],         // {date, category, amount, note}
    expenseCategories: ['Water', 'Employee', 'Electricity', 'Maintenance', 'Misc'],
    otherIncome: [],      // {date, category, amount, note}  e.g. Scrap
    incomeCategories: ['Scrap', 'Misc'],
    serviceSales: [],     // service station: car no + price
    oilSales: [],         // oil change bills
    airSales: [],         // air shop
    posItems: [],         // tyres / valves / tubes inventory
    posSales: [],         // POS sales

    // ----- Workshop counters: stand-alone day-book -----
    // Service Station, Oil Change and Tyre Shop each keep their OWN income and
    // expense records. These are deliberately kept separate from the cashbook:
    // they never touch cash in hand or any bank balance. Each entry is
    // {id, date, ts, time, amount, note}.
    svcIncome: [],   svcExpense: [],   // Service Station
    oilIncome: [],   oilExpense: [],   // Oil Change
    tyreIncome: [],  tyreExpense: [],  // Tyre Shop
    employees: [],        // staff who run shifts {id, name, phone, note}
    customers: [],        // credit customer profiles
    creditSales: [],      // credit (udhaar) sales
    receipts: [],         // money received against credit
    suppliers: [],        // fuel supplier profiles and current payable balances
    supplierPayments: [], // payments made against supplier credit purchases

    // ----- Money (cash + bank) -----
    // Bank accounts. Balance is DERIVED from the ledger (opening + movements),
    // never stored, so it can never drift out of sync.
    bankAccounts: [],     // {id, name, opening, note}
    // Single cashbook: every movement of real money (cash OR a bank account).
    // {id, date, ts, time, account:'cash'|<bankId>, dir:'in'|'out', amount,
    //  category, note, ref, refType}
    ledger: [],
    // Cash -> bank transfers (also post two ledger rows).
    transfers: [],        // {id, date, ts, time, amount, toBank, note}
    // Cash physically taken out of the business (owner withdrawal / drawings).
    drawings: []          // {id, date, ts, time, amount, note}
  };
}

module.exports = { defaultDB };
