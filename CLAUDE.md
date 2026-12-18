# FuelFlow — Project Guide

## Purpose of this document

This file is the authoritative technical and product guide for this repository. Read it before changing the application. It explains what FuelFlow is, how the station operates through it, where data lives, how the accounting and stock rules work, and which design decisions must be preserved.

The software is intentionally an offline Windows desktop application. Do not turn it into a web application, cloud service, subscription product, or internet-dependent system unless the owner explicitly requests that change.

## What this project is actually about

FuelFlow is a petrol-pump management and bookkeeping application built specifically for **Kamar Mashani Fuel Station**, a Shell-branded filling station in Pakistan. Its package/repository name is `kamar-mashani-fs`; the user-facing product name is **FuelFlow**.

It replaces paper registers and disconnected calculations with one local operational book. It records cumulative dispenser readings, calculates fuel sales, reduces tank stock, values fuel using FIFO costs, tracks customer credit and supplier payables, manages cash and bank movements, records workshop-counter activity, closes shifts, and produces operational and financial reports.

This is not a generic accounting package. Its tank, dispenser, nozzle, fuel, shift, and workshop concepts reflect the actual station. Changes must preserve that real-world workflow and must prioritize correctness, simplicity, recoverability, and offline use over architectural fashion.

The program is intended to run on Windows for the long term without internet access. Normal sales, purchases, reports, backups, archives, printing, PDF generation, and all data entry are local. Optional two-PC synchronization uses a Google Drive for Desktop mounted folder, but the core application does not require Google Drive or an internet connection.

## Owner decisions and non-goals

The following are deliberate current decisions:

- Keep the application offline-first and capable of operating offline indefinitely.
- Keep the built-in security key `6310` for protected operational actions. The owner selected this value. Do not change, remove, hash, or redesign it unless explicitly requested.
- Keep the current startup credentials and owner/employee mode behavior unless explicitly requested.
- Do not perform unsolicited security redesigns. Security limitations may be documented, but they are accepted for the current trusted, local, offline deployment.
- Do not add cloud APIs, analytics, telemetry, remote authentication, online licensing, or background network services.
- Do not replace the local JSON database merely because another database would be more conventional.
- Do not alter the physical tank/nozzle mapping without confirmation from the owner.
- Do not introduce dummy business records into the default database.

## Technology and execution model

FuelFlow is a plain Electron application with no frontend framework and no backend server.

- Runtime: Electron
- Language: JavaScript, HTML, and CSS
- UI model: renderer-generated HTML with direct DOM event binding
- Storage: local JSON files through Node's `fs` module
- Packaging: `electron-builder`, producing a Windows x64 NSIS installer
- Network dependency: none during normal operation
- Optional sync transport: a shared local folder mounted by Google Drive for Desktop
- Package entry point: `main.js`
- Renderer entry point: `src/index.html` loading `src/app.js`

There is no HTTP API, web server, SQL database, build-time frontend bundler, or runtime package manager requirement after installation.

## Repository map

### Runtime files

- `main.js` — Electron main process. Owns application windows, configuration, local database I/O, backup/restore/reset operations, archive files, PDF generation, printing, and parent/child synchronization scheduling.
- `preload.js` — narrow IPC bridge exposed to the renderer as `window.api`.
- `src/index.html` — permanent page shell: splash screen, login gate, sidebar, top bar, content mount, modal, and toast containers.
- `src/app.js` — renderer application and most business logic. Contains global state, views, forms, inventory and accounting rules, reports, archives, sync UI, roles, login, routing, and boot logic.
- `src/styles.css` — complete visual system and layout.
- `src/syncengine.js` — Electron-independent synchronization payload engine.
- `src/logo.webp` and other `.webp` files — packaged image assets.

### Tooling and generated files

- `tools/test-sync.js` — standalone end-to-end tests for sync payload integrity and revision behavior.
- `tools/test-archive.js` — standalone tests proving archive balance preservation and reconstruction.
- `tools/demo-base.json` and `tools/demo-archive.js` — demo/screenshot support; not production data.
- `tools/shot.js` — screenshot automation.
- `tools/make-icon.js` and `tools/installer.nsi` — packaging support.
- `build/` — installer assets such as `icon.ico`.
- `release/` — generated installer and unpacked application output. Treat as build output, not source.
- `_data-backups/` — local development backup artifacts. Do not treat them as defaults or silently load them.
- Root `_shot*` and `_v_dash*` images — screenshots/reference artifacts.

## Development commands

Install dependencies once:

```powershell
npm install
```

Run the desktop application:

```powershell
npm start
```

Build the Windows x64 NSIS installer:

```powershell
npm run dist
```

Run existing correctness tests:

```powershell
node tools/test-sync.js
node tools/test-archive.js
```

Check JavaScript syntax after changes:

```powershell
node --check main.js
node --check preload.js
node --check src/app.js
node --check src/syncengine.js
```

There is currently no `npm test` script and no framework-driven test suite.

## Electron architecture

### Main process

`main.js` is the trusted filesystem boundary. It creates the BrowserWindow and performs operations that renderer JavaScript cannot perform directly:

- Read and write `config.json`.
- Determine and create the active data directory.
- Create, load, migrate at a basic level, and save `db.json`.
- Inspect candidate data folders before switching.
- Create and restore JSON backups.
- Reset the book to the empty hardware-aware default.
- Read and write yearly archive files.
- Open local folders.
- Print the current window.
- Generate PDFs through a hidden sandboxed BrowserWindow.
- Schedule parent uploads and child downloads.
- Notify the renderer of sync state and database replacement.

The primary BrowserWindow uses context isolation and has Node integration disabled. The renderer must use `window.api` rather than `require` or direct filesystem calls.

### Preload bridge

`preload.js` exposes these operation groups:

- Configuration: `getConfig`, `setDataPath`
- Database: `getDB`, `saveDB`, `inspectFolder`, `resetData`
- Dialogs/files: `pickFolder`, `openPath`
- Backup: `backupCreate`, `backupPickFile`, `backupRestore`
- Output: `print`, `savePDF`
- Archive: `listArchives`, `loadArchive`, `writeArchive`
- Sync configuration/actions: `getSync`, `setSync`, `syncNow`, `inspectSync`
- Sync events: `onSyncState`, `onSyncDbUpdated`

When adding a privileged capability, implement it in `main.js` and expose only the smallest needed preload method.

### Renderer

`src/app.js` keeps the active book in the global `DB` object and the machine configuration in `CFG`. `SYNC` contains machine-specific synchronization settings. Views are HTML-producing functions in `VIEWS`; event wiring lives in corresponding bind functions.

The renderer uses a simple router:

- `CURRENT` stores the current view.
- `go(view)` changes the view.
- `render()` injects the selected view and binds its handlers.
- `BINDERS` maps view names to binding functions.
- `TITLES` maps view names to visible titles.

Most operations mutate `DB`, call `save()`, show a toast, and redraw the current view.

## Local data locations

Machine configuration lives in Electron's Windows user-data directory as `config.json`. This contains the selected data path and sync settings. It is machine-specific and is not the business book.

Business data lives in:

```text
<data folder>/db.json
```

The intended Windows default is:

```text
D:\KamarMashaniFS_Data
```

On systems where that location is unsuitable, the user can select another folder in Settings. Do not hard-code unrelated absolute paths into business logic.

Additional data-folder contents include:

```text
archives/archive-YYYY.json
_sync-backups/db.before-sync-<timestamp>.json
kamar-mashani-backup-<timestamp>.json
db.corrupt-<timestamp>.json
```

The entire chosen data folder should be copied for a complete manual backup, especially because yearly archives live beside the live database.

## Database model

The initial schema is created by `defaultDB()` in `main.js`. `db.json` is one object with the following important fields.

### Metadata and settings

- `meta.version` — current database format marker.
- `meta.createdAt` — initial creation timestamp.
- `meta.savedAt` — last successful normal save timestamp.
- `meta.archivedUpto` — most recent year moved out of the live book.
- `settings.stationName` — station display name.
- `settings.brand` — Shell.
- `settings.currency` — PKR.
- `settings.fuelPrices` — default buying and active selling rates by fuel.
- `settings.franchiseBank` — preferred bank account for fuel purchases.
- `settings.ownerPassword` — configurable owner-mode password, falling back to security key `6310`.

### Physical station topology

The physical setup is not dummy data. It is the real, preconfigured station layout.

| Tank | Fuel | Capacity | Connected nozzles |
|---|---|---:|---|
| T1 | V-Power | 15,000 L | D2: `vp1`, `vp2` |
| T2 | Petrol | 22,000 L | D1: `p1`, `p2`; D2: `p3`, `p4` |
| T3 | Petrol | 22,000 L | D3: `p5`, `p6` |
| T4 | Diesel | 25,000 L | D4: `d1`, `d2` |

Each nozzle has a cumulative `reading`. A normal fuel sale is calculated as:

```text
litres sold = new cumulative reading - previous cumulative reading
sale amount = litres sold × selling price at the time of sale
gross profit = sale amount - FIFO cost of litres consumed
```

Do not remap nozzle IDs, fuels, or tanks without explicit confirmation.

### Operational collections

- `fuelSales` — nozzle sales, including litres, rates, payment method, meter readings, tank, fuel, cost, and undo references.
- `shifts` — shift/day reconciliation snapshots and employee assignments.
- `purchases` — fuel and lubricant/stock purchases.
- `expenses` — general operating expenses.
- `expenseCategories` — configurable expense accounts.
- `otherIncome` — miscellaneous non-core income.
- `incomeCategories` — configurable other-income accounts.
- `serviceSales`, `oilSales`, `airSales`, `posSales` — legacy or specialized sales collections retained for compatibility and reporting.
- `posItems` — tyre-shop/oil inventory items where applicable.
- `employees` — shift employees.
- `customers` — credit-customer profiles and current balances.
- `creditSales` — customer credit charges.
- `receipts` — money received from or paid to customers.
- `suppliers` — registered fuel suppliers with contact details, opening payable, and current payable balance.
- `supplierPayments` — repayments against supplier credit purchases, including payment source and the linked money-ledger ID when tracked.

### Workshop day books

The three workshop counters maintain separate operational day books:

- `svcIncome`, `svcExpense` — Service Station
- `oilIncome`, `oilExpense` — Oil Change
- `tyreIncome`, `tyreExpense` — Tyre Shop

These counter records are intentionally separate from the primary cash/bank ledger until counter cash is explicitly settled. Do not automatically post every workshop entry into cash in hand.

Air-related activity is treated as part of the Tyre Shop rather than a separate visible module. Car wash is treated through the Service Station rather than as a default Other Income category.

### Money collections

- `bankAccounts` — accounts with an opening balance; current balances are derived.
- `ledger` — source of truth for cash and bank movements.
- `transfers` — cash-to-bank records linked to ledger entries.
- `drawings` — cash removed from the business by the owner.

Ledger rows contain identifiers, business date, real timestamp/time, account, direction, amount, category, notes, reference information, and optional grouping/counter metadata.

## Business date and back-dating

The current implementation treats a business day as the local calendar date. It does not roll over at the historical 8:00 AM shift boundary.

The dashboard allows selecting a past date. While a past date is active:

- Newly entered records use the selected business date.
- An optional time selector sets the business clock time (`time`) for entries on the selected past date, including workshop entries. Leaving it blank uses the current clock time.
- The real timestamp (`ts`) still represents when the entry was physically entered, preserving undo order.
- Returning to today clears both the selected date and time.
- Dashboard totals follow the selected day.
- Future dates are rejected.
- A global warning banner remains visible until returning to today.

Preserve the distinction between business `date`/`time` and real `ts`. Date and time describe the selected business entry; timestamp preserves physical entry order and identifies the latest action.

## Fuel sales and inventory rules

### Normal fuel sale

A sale must:

1. Identify the exact nozzle and connected tank.
2. Validate a positive increase in the cumulative meter, or positive direct litres.
3. Capture the active selling price.
4. Consume fuel from that tank's FIFO cost layers.
5. Save the consumed layer detail on the sale for exact reversal.
6. Reduce tank stock through the FIFO cache calculation.
7. Advance the nozzle's cumulative reading.
8. Record cash, bank, or customer credit as selected.
9. Persist the complete book.

### Test mode

Test mode is an intentional operational feature protected by security key `6310`.

In test mode:

- The nozzle meter advances and is saved.
- A traceable test-sale record is kept.
- Tank stock is not reduced.
- Cash and banks are not changed.
- Customer credit is not created.
- Test sales are excluded from real sales totals.
- The mode is session-only and starts off at every launch.

This reflects fuel being used for dispenser testing and returned to the tank. Do not convert test mode into a fake-data sandbox.

### Undo sale

Undo must reverse the complete transaction, not merely delete a row. For a normal sale it restores:

- The nozzle reading.
- The exact FIFO quantities/cost layers.
- Tank stock and average cached buying price.
- Linked cash or bank ledger entry.
- Linked customer credit and balance impact.

A test sale only restores the meter/history relationship because it never changed stock or money.

## FIFO fuel costing

Each tank may contain `lots`. A lot represents a quantity acquired at a particular unit cost. Fuel purchases append lots and sales consume the oldest available quantity first.

Important invariants:

- `tank.stock` equals the sum of positive lot quantities.
- `tank.buyPrice` is the weighted average cost of remaining lots.
- Changing the default buying price does not revalue fuel already held.
- Changing selling price affects future sales but not historical sale records.
- A manual stock correction rebuilds the tank into a single layer at the current/selected cost.
- Undo restores the actual layers consumed by the original sale.
- Legacy tanks without `lots` are seeded once at boot from their existing stock and buying price.

Profit reports must use the cost captured when the sale occurred, not today's buying price.

## Purchases

Fuel purchases:

- Target one tank.
- Require positive quantity and cost per litre.
- Add a FIFO lot.
- Increase tank stock.
- May update the selling rate for every tank of the same fuel.
- Record supplier and payment source.
- Post an outgoing ledger row when paid through cash or a tracked bank.
- Offer `credit` as **Credit purchase (supplier)** in addition to the existing outgoing methods.
- Require a registered `supplierId` when `paidFrom === 'credit'`.
- Copy the selected supplier's current name onto the purchase for readable historical reports.
- Increase the selected supplier's payable balance by the full purchase total.
- Do not post cash or bank movement for the credit purchase because no real money has moved yet.

The Buy fuel modal keeps its existing free-text supplier input for immediately paid purchases. Selecting Credit purchase hides that input and shows the registered-supplier selector. Supplier validation must happen before adding the FIFO lot or changing any tank/price state, so a missing supplier can never partially mutate inventory.

The credit purchase is stored in the primary `purchases` collection with both `supplier` and `supplierId`. It appears in normal purchase history and reports with `paidFrom: 'credit'`. The supplier ledger reconstructs its charge directly from this purchase record rather than duplicating the purchase into a second collection.

Lubricant or workshop stock purchases use the relevant inventory flow.

The code intentionally excludes ledger rows with `refType: 'purchase'` from the dashboard's operational cash-drawer calculation. This is an established business rule in the current software. Do not change it casually; it affects the meaning of cash-in-hand reports.

## Ledger and accounting rules

The ledger is the source of truth for cash and bank balances.

```text
ledger net = sum(incoming amounts) - sum(outgoing amounts)
cash in hand = cash ledger net excluding purchase rows
bank balance = opening balance + bank-specific ledger net
```

Incoming methods:

- `cash` posts into the cash account.
- `bank:<id>` posts into that bank account.
- `credit` is handled through customer credit rather than immediate cash.

Outgoing methods:

- `cash` posts out of cash.
- `bank:<id>` posts out of the selected bank.
- `other` creates no tracked money movement.
- `credit` is valid for fuel purchases only in this context; it increases a supplier payable and creates no immediate money-ledger row.

Transfers should create linked debit and credit ledger legs using a shared group/reference so deletion can reverse both sides. Never store a second independent current bank balance that can drift from the ledger.

## Credit customers

Customer balances are affected by:

- Opening balance on profile creation.
- Credit sales from fuel or supported modules.
- Receipts paid by the customer, decreasing what they owe.
- Payouts to the customer where supported, increasing the relevant balance direction.
- Deletion/reversal of linked records.

Customer ledgers and downloadable PDFs reconstruct the history from credit sales and receipts. A fuel credit transaction must be reversed through the fuel-sale undo workflow so that meter and stock remain consistent.

## Credit suppliers

The **Credit & Suppliers** view mirrors the operational shape of Credit & Customers while using payable accounting in the opposite business direction.

Supplier profiles contain:

- `id`, `name`, `phone`, and `note`.
- `opening`, `openingDate`, and `openingTs` for a pre-existing payable.
- `balance`, the current amount the station owes the supplier.

Supplier balance equation:

```text
current supplier payable = opening payable + credit fuel purchases - supplier payments
```

The workflow is:

1. Create a supplier in Credit & Suppliers.
2. Buy fuel and choose **Credit purchase (supplier)**.
3. Select the registered supplier.
4. Saving adds the purchase total to `supplier.balance`, links the purchase by `supplierId`, and does not move cash/bank money.
5. Later, press **Pay** on the supplier and choose cash, a specific bank account, or Other.
6. Saving subtracts the repayment from `supplier.balance` and appends a `supplierPayments` record.

Repayment source effects:

- `cash` — posts an outgoing main-ledger row on the cash account with `refType: 'supplierpay'`; this repayment reduces cash in hand.
- `bank:<id>` — posts an outgoing row against exactly that bank account and reduces its derived balance.
- `other` — records the supplier repayment and reduces the payable but creates no cash/bank movement.

Every tracked repayment stores the returned `ledgerId`. Deleting a supplier repayment is security-key protected: it adds the amount back to the supplier payable, removes that exact cash/bank row, and deletes the `supplierPayments` record. The legacy fallback match is restricted to tracked payment methods and the exact account, supplier, amount, and date. An `other` repayment must never remove a cash/bank row.

Supplier ledgers combine the opening payable, linked credit purchases, and repayments into a chronological running balance. They support From/To filtering and PDF export. Only manually entered repayments are deletable from this ledger. Credit purchase rows are deliberately non-deletable there because a purchase also added a FIFO layer and real tank stock.

Deleting an entire supplier keeps the primary fuel-purchase rows and real cash/bank movements. It removes the supplier profile and auxiliary repayment history and clears `supplierId` from its retained purchases; the copied supplier name remains available in purchase history.

## Shift close and variance

Shift Close records a reconciliation snapshot rather than changing stock.

The operator selects employees and enters physically measured tank quantities. The application compares physical quantities with the book stock and stores variance in litres and value. In the current implementation:

- Variance is a reporting record.
- Closing a shift does not reset tank stock to the physical quantity.
- Variance does not directly change profit, stock, cash, or bank balances.
- Deleting a shift removes only the reconciliation record.

This behavior differs from older README wording that suggested stock would be reset. Follow the actual current implementation unless the owner explicitly asks for reconciliation to adjust inventory.

## Workshop modules

The visible workshop modules are:

- Service Station
- Oil Change
- Tyre Shop, including air work

Each module has income and expense entries and a net available counter balance. Workshop money is treated as counter cash until the operator settles it into cash in hand or a bank. Settlement posts to the main ledger with counter metadata and contributes to the settled total.

Preserve this separation: a workshop entry and a workshop settlement are distinct events.

## Reports and exports

Reports support custom From/To ranges and quick ranges. Report logic can combine live records with yearly archive files.

Current report families include:

- Universal/day-by-day operational report
- Sale report
- Profit and Loss
- Daily sales
- Cash book
- Sales by category
- Fuel by tank/type
- Average sales
- Shift variance
- Expenses
- Bank ledger
- Receivables/customer credit
- Purchases

Reports can be rendered on screen, exported to CSV, printed, or saved as PDF.

PDF generation does not print the live UI blindly. The renderer builds a standalone HTML document and sends it to `main.js`, which loads it into a hidden sandboxed BrowserWindow and uses `printToPDF` with A4 settings.

CSV generation escapes quotes and produces report-specific rows. When changing report calculations, keep on-screen, CSV, and PDF totals consistent.

## Year-end archives

To keep `db.json` small, the program keeps the current and previous year live and archives older closed years. With the current date in year `Y`, records from years `<= Y - 2` are eligible.

Archive-aware families are listed in `ARCHIVE_FAMILIES` in `src/app.js`. They include sales, purchases, expenses, income, receipts, customer credit, supplier payments, ledger movements, transfers, drawings, workshop entries, and shifts.

Archive process:

1. Capture current cash and bank balances.
2. Remove previous synthetic archive-opening ledger rows.
3. Roll the net effect of eligible supplier credit purchases and supplier payments into each supplier's opening payable.
4. Split eligible rows from every archive-aware family by year.
5. Retain newer records in the live database.
6. Add synthetic `archopen` ledger rows so current cash and bank balances remain unchanged.
7. Merge eligible rows into `archives/archive-YYYY.json`.
8. Update `meta.archivedUpto`.
9. Save the reduced live book.

Rolling archived supplier transactions into `supplier.opening` preserves the equation `opening + live credit purchases - live payments = current balance`. Do not archive supplier transactions without preserving that equality.

For historical reports, archives are loaded into a cache and temporarily merged with live collections. Synthetic opening rows are excluded so original history is reconstructed instead of double counted.

Auto-archive runs at startup on standalone or Parent machines, not on Child machines.

## Optional two-PC synchronization

Synchronization is folder-based, not API-based. Google Drive for Desktop is expected to mount a shared folder on each PC, but FuelFlow only performs local filesystem reads and writes.

### Roles

- **Parent** — only authoritative writer. Saves local activity and publishes the complete database every five minutes when content has changed.
- **Child** — viewer. Checks every minute and replaces its local database when a newer Parent revision appears.

There must be only one Parent for a shared book. Data entry belongs on the Parent.

### Sync payload

The Parent writes `<shared folder>/sync.json` containing:

- Format marker
- Origin
- Save timestamp
- Strictly increasing revision
- Record-count summary
- Complete database object

The owner password field is obfuscated/encrypted at this file boundary and restored after reading. The fixed key is an accepted current offline design; do not redesign it unless asked.

### Reliability behavior

- Sync writes use a temporary file in the same folder followed by rename.
- A content fingerprint excludes volatile `savedAt`, avoiding repeat uploads of identical data.
- Child ignores an unchanged or older revision.
- Partial JSON is treated as a transient cloud-download state.
- Unrelated JSON without the expected envelope/database metadata is rejected.
- Before applying Parent data, Child copies its current `db.json` into `_sync-backups`.
- Only the 20 newest pre-sync copies are retained.
- Child database saves are blocked by `main.js`; the renderer reloads the authoritative local copy and warns the operator.
- Archive files shared by Parent are mirrored separately by Child.
- A DNS lookup only informs the UI whether Google Drive is likely online. Local folder synchronization attempts still work while offline so Drive can queue changes.

## Backup, restore, reset, and corruption handling

### Normal save

Normal database saves:

- Update `meta.savedAt`.
- Serialize the entire in-memory book.
- Write to `db.json.tmp`.
- Rename the temporary file over `db.json`.
- Retry Windows `EPERM`, `EBUSY`, or `EACCES` lock races.
- Fall back to copying the complete temporary file if rename remains blocked.

This atomic strategy should be preserved.

### Backup

Manual backup writes a timestamped JSON copy into a selected folder. The owner password field is protected at the file boundary. Yearly archives are separate files, so copying the entire data folder remains the most complete backup method.

### Restore

Restore lets the user select a JSON backup, parses it, restores the protected owner-password field, and replaces the live database. The UI reloads after restoration.

### Reset

Reset restores the empty default database while retaining the real hardware topology. It removes all entered stock, prices, sales, customers, suppliers, balances, expenses, workshop records, and other business data. The UI uses double confirmation and security key `6310`.

### Corrupt database

If `db.json` cannot be parsed, `main.js` copies the exact bytes to a timestamped `db.corrupt-*.json` before returning an empty default book for the session. Never remove this preservation behavior.

## Roles, login, and protected actions

Every launch begins in Employee mode. Owner mode reveals owner-only financial information and Reports. Switching to Owner requires the configured owner password, falling back to `6310`. Switching back to Employee is immediate.

The startup login currently uses:

```text
username: admin
password: admin
```

This is a local convenience gate, not an online identity system. It and the `6310` security key are intentional current choices for this offline installation. Leave them unchanged unless explicitly instructed by the owner.

Some sensitive actions such as test mode, destructive resets, and other operational confirmations use `6310` directly. Do not silently replace those checks with owner-mode password checks because they serve different existing workflows.

## UI and visual behavior

The interface uses a Shell-inspired palette and a dark operational dashboard. The application includes:

- Four Tatsuno-style dispenser panels.
- Dashboard summary cards and tank values.
- Optional dashboard privacy blur.
- Session-only test-mode status.
- Employee/Owner role switch.
- Back-date warning ribbon.
- Archive reminder ribbon.
- Sync status chip.
- Modal-driven data entry and confirmation.
- Toast feedback.
- A Credit & Suppliers view with supplier profiles, Pay and Ledger actions, date filtering, and PDF export.
- Fixed-layout workshop/dashboard views and scrollable record/report views.

Dashboard privacy only obscures displayed figures; it does not remove data from memory. It resets when the application restarts.

When adding user-controlled text to HTML templates, use the existing `esc()` helper. Values assigned through `textContent` do not need HTML escaping.

## Startup sequence

`boot()` performs the following:

1. Shows a minimum-duration splash screen.
2. Loads machine configuration.
3. Loads the local database.
4. Loads sync configuration.
5. Removes Car Wash from default other-income categories if still present.
6. Seeds missing FIFO layers on legacy tanks.
7. Wires navigation, role, date, test, archive, and sync handlers.
8. Starts in Employee mode.
9. Loads the archive index.
10. Auto-archives eligible old years on standalone/Parent machines.
11. Renders the dashboard.
12. Shows the local startup login gate.

Boot-time migrations must remain safe to run more than once.

## Existing tests and verified behavior

At the time this guide was created:

- Core JavaScript files passed `node --check`.
- All 20 sync checks in `tools/test-sync.js` passed.
- All 10 archive checks in `tools/test-archive.js` passed.
- The supplier-credit workflow passed an isolated in-memory Electron UI test covering purchase creation and bank, cash, and Other repayments.

The sync tests verify:

- Full Parent-to-Child database equality.
- Atomic file replacement.
- Record-count metadata.
- Owner-password round trip.
- Unchanged-revision no-op.
- Newer-revision application.
- Separate mounted-folder simulation.
- Child-before-Parent waiting behavior.
- Truncated JSON rejection.
- Unrelated JSON rejection.
- Strictly increasing revisions.

The archive tests verify:

- Eligible-year selection.
- Cash preservation.
- Multiple bank-balance preservation.
- Removal of archived records from the live book.
- Exact historical reconstruction after merging archives.
- Archived totals.
- Successful-run idempotency.

The supplier-credit test verified:

- A Rs 25,000 credit fuel purchase added one FIFO/stock purchase and raised the selected supplier payable by Rs 25,000.
- The credit purchase created no cash or bank movement.
- A Rs 6,000 bank repayment reduced the same supplier payable and exactly the selected bank account.
- A Rs 1,000 cash repayment reduced the payable and cash in hand.
- A Rs 500 Other repayment reduced the payable without creating a tracked money movement.
- The final payable was Rs 17,500, with all four supplier-ledger rows rendered correctly.

These tests should remain green after related changes.

## Known constraints and accepted technical debt

These are useful facts for future work, not authorization to change behavior:

- `src/app.js` is a large monolithic renderer file containing most UI and domain behavior.
- The database uses one in-memory object and whole-file JSON saves.
- Top-level default keys and nested settings are forward-filled, while there is no formal general migration framework.
- Authentication and role enforcement primarily exist in the local renderer workflow.
- The security key and initial login credentials are embedded in renderer code by owner choice.
- Owner-password protection in backup/sync files uses a key embedded in the application and is intended as local obfuscation, not protection against someone reverse-engineering the executable.
- Sync supports one authoritative Parent and read-only Children, not concurrent multi-writer conflict resolution.
- Sync is last-authoritative-Parent replacement rather than transaction merging.
- Archives and the live database are separate files.
- Workshop day books are operationally separate from cash/bank accounting until settlement.
- Shift variance is currently report-only and does not adjust inventory.
- The README may contain older descriptions that differ from current implementation; source behavior and this guide should be checked before relying on prose.

Because the owner wants an offline trusted-local system, do not prioritize internet-style threat modeling over correctness of stock, cash, backups, and daily operations.

## Rules for modifying the code

1. Preserve offline operation. A feature must not prevent sales or record access when internet is unavailable.
2. Preserve the physical tank/nozzle mapping unless the owner confirms a hardware change.
3. Preserve historical transaction prices and costs.
4. Never calculate old profit using today's price.
5. Treat the ledger as the balance source of truth.
6. Keep workshop entry and workshop cash settlement separate.
7. Never delete a fuel sale without reversing meter, stock, money, and credit effects together.
8. Never post real money for a supplier credit purchase until a repayment is actually made.
9. Never delete a fuel credit purchase through the supplier ledger because inventory/FIFO must remain consistent.
10. Keep Child mode read-only at the main-process persistence boundary.
11. Use atomic writes for important persistent files.
12. Preserve recoverable copies before destructive or replacement operations.
13. Keep migrations idempotent.
14. Escape user-controlled strings before inserting them into `innerHTML`.
15. Keep screen, CSV, print, and PDF report calculations aligned.
16. Do not edit generated `release/` artifacts as a substitute for changing source.
17. Do not introduce dummy production data.
18. Do not change `6310`, startup credentials, or the accepted local security model unless explicitly requested.
19. Run syntax checks and the relevant standalone tests after changes.

## Recommended validation by change type

### Fuel sale or inventory changes

- Record a sale across a single FIFO layer.
- Record a sale spanning multiple layers.
- Verify meter, litres, stock, revenue, cost, and profit.
- Undo both sales and verify exact restoration.
- Exercise cash, bank, credit, and test modes.

### Ledger or banking changes

- Verify cash-in-hand before and after the operation.
- Verify every affected bank balance.
- Verify paired transfer legs.
- Verify deletion reverses the same entries.
- Check relevant reports and PDFs.

### Credit changes

- Create customer and opening balance.
- Make credit sale.
- Receive partial and full payment.
- Delete/reverse records.
- Confirm profile balance and customer ledger agree.

### Supplier credit changes

- Create a supplier with zero and non-zero opening payable balances.
- Make a credit fuel purchase and verify tank stock/FIFO and supplier payable increase together.
- Confirm the credit purchase creates no cash/bank movement.
- Make partial and full repayments from cash, each bank account, and Other.
- Verify the supplier payable and selected money source after every repayment.
- Delete each repayment type and confirm only its exact effects reverse.
- Confirm an Other repayment deletion cannot remove a tracked ledger row.
- Check supplier ledger running balances, date filters, and PDF output.
- Verify archived supplier rows roll into the supplier opening without changing the current payable.

### Archive changes

- Run `node tools/test-archive.js`.
- Compare pre/post cash and every bank balance.
- Reconstruct archived plus live history.
- Run archive a second time.
- Check reports spanning archived and live dates.

### Sync changes

- Run `node tools/test-sync.js`.
- Verify unchanged upload no-op.
- Verify malformed/partial file rejection.
- Verify Child creates a safety backup before replacement.
- Verify Child cannot persist edits.
- Verify archives appear on Child.

### Packaging changes

- Run the application from source.
- Build with `npm run dist`.
- Install on a clean Windows environment when possible.
- Confirm local assets, icon, default data setup, PDF generation, printing, and data-folder selection.

## Product vocabulary

Use these terms consistently in UI and code comments:

- **FuelFlow** — product name.
- **Kamar Mashani F/S** — station name.
- **Parent** — authoritative data-entry PC that publishes the book.
- **Child** — read-only PC that adopts the Parent book.
- **Book stock** — software-calculated tank stock.
- **Physical stock** — manually measured tank quantity.
- **Variance** — physical stock minus book stock.
- **Reading** — cumulative dispenser/nozzle totalizer.
- **FIFO layer/lot** — quantity of fuel held at one acquisition cost.
- **Cash in hand** — current application-defined cash drawer ledger figure.
- **Workshop cash** — counter money not yet settled into main cash/bank accounts.
- **Credit/udhaar** — customer amount not yet paid.
- **Supplier payable** — amount the station currently owes a registered fuel supplier.
- **Credit purchase** — fuel received and added to stock now, with supplier payment deferred until later.
- **Business date** — reporting date assigned to an entry, which may be back-dated.

## Final project intent

FuelFlow should remain a dependable local station book that staff can understand and the owner can recover without a vendor, server, subscription, or internet connection. The most important qualities are:

- Correct dispenser and tank accounting
- Traceable cash, bank, customer-credit, and supplier-payable movements
- Reliable local saving and backups
- Clear daily workflows for station employees
- Owner visibility through reports
- Long-term access to historical records
- Optional simple Parent-to-Child mirroring
- Continued operation during internet outages

When requirements are ambiguous, prefer the behavior that protects the station's existing records and makes the operational consequence visible to the user. Ask before changing accounting meaning, physical hardware mapping, security codes, or long-standing offline workflows.
