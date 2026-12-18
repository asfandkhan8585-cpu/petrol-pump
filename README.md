# Kamar Mashani F/S — Petrol Pump Management Software

Offline Windows desktop application for **Kamar Mashani Fuel Station** (Shell brand).
Built with **Electron**. No internet required after install. All your business data
lives in a single folder on your **D: drive** so it is easy to back up and restore.

---

## 1. What this app does

- **Dashboard** with 4 Tatsuno dispenser screens (amber/green LCD look), one panel per
  dispenser showing every nozzle. Type a new meter reading and the sale is recorded.
  Fuel sold today is broken down **by category** (Petrol / V-Power / Diesel) in litres and
  rupees at the **sale price**, and tank stock is valued at **both cost and sale price**.
- **Automatic tank deduction** — a sale on any nozzle subtracts litres from the correct
  tank (e.g. nozzle `p1` → Tank T2 petrol; `vp1` → Tank T1 V-Power; `d1` → Tank T4 diesel).
- **Shift close / variance reporting** — record the employee(s), business date, book stock,
  and **measured physical stock**. Variance is physical stock minus book stock, recorded
  in litres and valued at the selling price, with separate Petrol / V-Power / Diesel
  figures and totals. **As required by the customer, variance is stored for reporting
  only: it does not adjust tank stock, FIFO cost layers, profit, cash, or bank balances.**
- **Tanks & Prices** — set capacity, current stock, **buying** and **selling** price per
  tank; see live total fuel value.
- **Purchases** — buy fuel from the franchise and add it to a tank. A fuel purchase can be
  paid immediately from cash, a configured bank, or Other, or recorded as a **credit
  purchase against a registered supplier**. Includes search, From/To filtering, and PDF
  export for the selected period.
- **Service Station** — enter car number + price, saved as profit (cash or credit).
- **Oil Change** — add items + **service/labour charge** + current mileage + next-change
  mileage; deducts oil from inventory, saves the bill and profit.
- **Tyre Shop POS** — sell tyres, valves, tubes, etc. from your own inventory, with an
  optional **service/labour charge** on each sale. Air filling is charged here too (the air
  shop and tyre shop are the same counter), so there is no separate Air Shop screen.
- **Credit & Customers** — make a customer profile, assign credit sales from any module,
  track balance/**credit history ledger** (viewable and **downloadable as PDF**), and
  **receive payments** which subtract from the customer's outstanding balance.
- **Credit & Suppliers** — create fuel-supplier profiles, record fuel bought on credit,
  track each supplier's payable balance and ledger, and pay suppliers from **cash**, a
  selected **bank account**, or **Other / not tracked**. Supplier ledgers support date
  filters, PDF export, and safe reversal of an incorrectly entered repayment.
- **Expenses** — separate accounts (Water, Employee, Electricity, Maintenance, Misc…).
- **Other Income** — scrap sales, car wash, misc.
- **Reports** — pick a date range or quick chips (Today / This week / This month / All).
  Includes a **Day-to-day sales** report (each day's takings by counter), Profit & Loss,
  cash book, sales by category, fuel by tank, expenses, bank/cash ledger, receivables and
  purchases. Every report can be **downloaded as a properly structured PDF**, printed, or
  exported to **CSV**.
- **Settings** — station info, change the data folder, open the data folder, create a
  backup, restore from a backup folder/file, and a **reset** button (double-confirm) that
  wipes all data back to empty.
- **Database Sync (Google Drive)** — keep a second PC in step automatically. Install
  **Google Drive for Desktop** on both PCs and point both at the **same** Drive folder.
  Mark one PC as **Parent** (uploads its whole book every **5 minutes**) and the other as
  **Child** (downloads the latest book every **1 minute** and stores it locally). A status
  chip in the top bar shows a spinner while syncing and a green **✓** when done. Works
  offline — the app keeps running and Google Drive moves the file when the internet returns.
  See **Section&nbsp;9** below for the full setup.

> No dummy data. Only your real hardware layout is pre-wired. All prices, stock, and sales
> start empty — you enter everything yourself.

---

## 2. Your hardware layout (already configured)

| Tank | Fuel    | Capacity   | Fed dispensers / nozzles |
|------|---------|------------|--------------------------|
| T1   | V-Power | 15,000 L   | D2 → vp1, vp2            |
| T2   | Petrol  | 22,000 L   | D1 → p1, p2 · D2 → p3, p4|
| T3   | Petrol  | 22,000 L   | D3 → p5, p6              |
| T4   | Diesel  | 25,000 L   | D4 → d1, d2              |

Dispensers are Tatsuno-style cumulative totalizers: each nozzle stores its running meter
reading, and a sale = new reading − previous reading.

---

## 3. Run it (development / first try)

You need **Node.js 18+** installed on Windows.

```bat
cd kamar-mashani-fs
npm install
npm start
```

The app window opens. On first launch it creates the data folder
`D:\KamarMashaniFS_Data` (if D: is missing it falls back to your Documents folder — you can
change the location anytime in **Settings → Data folder**).

---

## 4. Build the installer (.exe)

To produce a proper Windows installer you can put on the shop PC:

```bat
npm run dist
```

This creates an NSIS setup file in the **`release\`** folder, e.g.
`release\Kamar Mashani FS Setup 1.0.0.exe`. Run that installer on the shop computer. During
setup you can **choose the install folder** (e.g. your C: drive). It adds Desktop and Start
Menu shortcuts.

> `npm install` and `npm run dist` need internet **once** to download Electron. After the
> installer is built, the installed app itself is fully offline.

---

## 5. Where your data lives & backups

- All business data is one file: **`db.json`** inside your data folder
  (default `D:\KamarMashaniFS_Data`).
- A tiny `config.json` (in Windows AppData) only remembers which data folder to use.
- **Backup:** Settings → *Create backup* writes a timestamped copy
  (`backup-YYYYMMDD-HHMMSS.json`) into the data folder. Copy these to a USB or another drive
  for safety.
- **Restore:** Settings → *Restore* → pick a backup file. This replaces current data.
- **Move to another PC:** install the app there, then in Settings point the data folder to
  your copied `D:\KamarMashaniFS_Data`, or restore from a backup file.

---

## 6. Daily workflow (suggested)

1. Morning: confirm tank stock & prices are correct (Tanks & Prices).
2. During the day: record each nozzle's reading on the Dashboard as sales happen; log
   service/oil/air/POS sales; record expenses and purchases as they occur. For fuel bought
   on credit, select the registered supplier so the payable is recorded correctly.
3. End of shift: open **Shift Close**, select the business date and employee(s), enter
   the measured physical stock, and save the variance record. Review the difference
   against book stock in the variance reports; saving it leaves stock and accounts unchanged.
4. Anytime: open **Reports**, pick a date range, review/print/export.
5. Weekly: create a backup and copy it to a USB.

---

## 7. Supplier credit purchase workflow

1. Open **Credit & Suppliers** and create the supplier profile. An existing amount already
   owed can be entered as the opening payable balance.
2. Open **Purchases → Buy fuel** and enter the tank, litres, cost, and selling price as
   usual.
3. Under **Paid from**, choose **Credit purchase (supplier)**. The normal free-text supplier
   field is replaced by a required registered-supplier list.
4. Saving the purchase adds the fuel to the selected tank and appends its FIFO cost layer.
   The full purchase total is added to the selected supplier's payable balance. Because no
   money has yet been paid, cash in hand and bank accounts are not changed at this point.
5. When paying the supplier, open **Credit & Suppliers** and press **Pay**. Enter the amount
   and select Cash in hand, a configured bank account, or Other / not tracked.

Payment effects:

- **Cash in hand** — decreases the supplier payable and posts money out of cash.
- **Bank account** — decreases the supplier payable and posts money out of that exact bank.
- **Other / not tracked** — decreases the supplier payable without changing tracked cash or
  bank balances.

Use **Ledger** beside a supplier to view credit purchases, payments, and the running payable
balance for any date range or download it as a PDF. Deleting a manually entered supplier
payment restores the supplier payable and removes its exact cash/bank movement. The original
fuel purchase cannot be deleted from the supplier ledger because it created real tank stock.

Immediate paid purchases continue to work as before. Existing purchases and customer-credit
records are not converted or changed by this feature.

---

## 8. Notes

- **Colour scheme:** built around the **Shell** identity (yellow `#FBCE07`, red `#DD1D21`)
  on a dark "cockpit" dashboard. If by *wafi* you meant a specific other palette, tell me the
  exact colours and I'll restyle it.
- This is a complete, working **version 1** foundation. If you want extra touches later
  (multi-user logins, tax/receipts printing layout, charts, etc.) they can be added.

---

## 9. Database Sync (two PCs via Google Drive)

Keep a **second computer** automatically up to date with the main one. The main PC (the
**Parent**) uploads its whole book; the other PC (the **Child**) downloads it and shows the
same records. The Child is a **viewer** — enter and edit data on the Parent.

**How it works.** Google Drive's free *Drive for Desktop* app mounts your Google Drive as a
normal folder (e.g. `G:\My Drive`). FuelFlow simply writes/reads one file — `sync.json` — in
a shared Drive folder, and Google handles the actual cloud upload/download, including
queueing while you are offline.

**One-time setup**

1. Install **Google Drive for Desktop** on **both** PCs and sign in with the **same** Google
   account (or share one folder with the other account). Note the mounted drive letter
   (often `G:`).
2. In Google Drive, make a folder for this, e.g. `My Drive\FuelFlowSync`. It will appear on
   both PCs as `G:\My Drive\FuelFlowSync` once Drive finishes syncing.
3. On the **main PC**: open **Settings → Database Sync**, tick **Turn Database Sync on**,
   choose **Parent**, click **Choose folder…** and pick that `FuelFlowSync` folder. Press
   **Sync now** — the top-bar chip should flash a green ✓.
4. On the **second PC**: same steps, but choose **Child** and pick the same folder. Press
   **Sync now**; within a moment it downloads the Parent's data. Use **Check folder** to
   confirm it can see the Parent's upload before relying on it.

**What you'll see**

- A **status chip** in the top bar: a spinning **⟳** while syncing, a green **✓** when a
  sync just completed (it shows the last-synced time afterwards), an amber **…** while a
  Child waits for the Parent's first upload, and a red **!** if something is wrong.
- The Parent re-uploads **every 5 minutes**; each Child re-downloads **every 1 minute**.
- On the Child, each newer download **replaces** the local book. A safety copy of the book
  it had before is kept in a **`_sync-backups`** sub-folder (the most recent 20 are kept), so
  a bad sync can always be undone by hand.

**Tested.** `node tools/test-sync.js` runs an end-to-end check that proves a Parent's entire
database (every sale, ledger row, customer, price, workshop entry and the owner password)
arrives byte-for-byte on a Child through the shared folder, that an unchanged file is a cheap
no-op, that a newer upload is picked up, and that half-downloaded or unrelated files are
refused rather than adopted.


## Entering a past date and time

On the Dashboard, choose a past day using **Go to day**. A **Time** selector then
appears next to the date. Select the time to use for new entries on that day;
leave it blank to use the current clock time. The warning banner shows the active
date and time across modules. **Back to today** or **Return to today** clears both.
Sales, purchases, linked money/credit entries and workshop entries use the
selected business time. Actual entry timestamps remain unchanged for safe undo
ordering. This does not recalculate historical stock, prices or transaction costs.
