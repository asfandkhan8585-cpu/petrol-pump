# FuelFlow — Project Guide

## Purpose of this document

This file is the authoritative technical and product guide for this repository. Read it before changing the application. It explains what FuelFlow is, how the station operates through it, where data lives, how the accounting and stock rules work, and which design decisions must be preserved.

In December 2026 the owner moved FuelFlow from an offline Electron desktop app to a web application: a static frontend plus a Node.js API on Vercel (the API runs as a serverless function) with PostgreSQL on Neon, all on free tiers. The accounting, stock and workflow rules below did not change.

## What this project is actually about

FuelFlow is a petrol-pump management and bookkeeping application built specifically for **Kamar Mashani Fuel Station**, a Shell-branded filling station in Pakistan. Its package/repository name is `kamar-mashani-fs`; the user-facing product name is **FuelFlow**.

It replaces paper registers and disconnected calculations with one shared operational book. It records cumulative dispenser readings, calculates fuel sales, reduces tank stock, values fuel using FIFO costs, tracks customer credit and supplier payables, manages cash and bank movements, records workshop-counter activity, closes shifts, and produces operational and financial reports.

This is not a generic accounting package. Its tank, dispenser, nozzle, fuel, shift, and workshop concepts reflect the actual station. Changes must preserve that real-world workflow and must prioritize correctness, simplicity, recoverability and cheap hosting over architectural fashion.

Every PC or phone opens the same site and works on the same book. The old Google Drive Parent/Child sync, data-folder selection and installer were removed because a shared server database replaces them.

## Owner decisions and non-goals

The following are deliberate current decisions:

- Keep it deployable on free hosting: no build step for the frontend, one small Node service, one PostgreSQL database.
- Keep the built-in security key `6310` for protected operational actions. The owner selected this value. Do not change, remove, hash, or redesign it unless explicitly requested.
- Sign-in is checked by the server against `APP_USER` (default `admin`) and `APP_PASSWORD` environment variables. Keep owner/employee mode behavior unless explicitly requested.
- Do not add analytics, telemetry, online licensing or third-party services beyond the hosting itself.
- Keep the book as one JSON document (the shape of the old `db.json`); do not split it into relational tables merely because that is more conventional.
- Do not alter the physical tank/nozzle mapping without confirmation from the owner.
- Do not introduce dummy business records into the default database.

## Technology and execution model

- Frontend: plain JavaScript, HTML and CSS in `frontend/`, no framework and no build step.
- Backend: Node.js 20+ API code in `backend/`, one dependency (`pg`). On Vercel it runs as the function `api/[...path].js`; `backend/server.js` runs the same code as a normal server (Render etc.).
- Database: PostgreSQL. The live book is one `jsonb` row; closed years are one row each.
- Auth: server-checked username/password, then an HMAC-signed bearer token (12 h) kept in `sessionStorage`.

## Repository map

- `frontend/index.html` — page shell: splash, login gate, sidebar, top bar, content mount, modal, toast.
- `frontend/js/*.js` — the application, split by feature into 25 classic scripts that share one global scope and load in the order listed in `index.html`:
  - foundation: `core` (state, helpers, money engine, saving, toast, modal, table builder), `fifo` (stock cost layers, pure functions), `pdf` (report PDF builder)
  - screens: `dashboard`, `access` (security key, owner/employee mode, test mode), `sale`, `shift`, `tanks`, `prices`, `purchases`, `workshop`, `credit`, `suppliers`, `expenses`, `income`, `banks`
  - history: `archive` (year-end archiving and report-time reconstruction), `reports`, `report-universal`, `report-sale`, `report-sheets`
  - shell: `settings`, `router`, `login`, `boot` (must load last)
  - A screen file defines its `VIEWS.x`/`SUB.x`, its `bindX` handlers and its own filters; shared rules (ledger, FIFO, stamping) live in `core`/`fifo`. To add a screen, create `js/<name>.js`, add one `<script>` line to `index.html`, and register it in `BINDERS`/`TITLES` in `router.js`. `npm test` fails if a file is not loaded, or two files define the same name.
- `frontend/api.js` — `window.api`: the same interface the desktop preload exposed (`getDB`, `saveDB`, `listArchives`, `loadArchive`, `writeArchive`, …) implemented with `fetch`. Holds the book revision and gzip-compresses large saves.
- `frontend/config.js` — API address (`window.FUELFLOW_API`); empty = same site (`/api/...`), the Vercel setup.
- `api/[...path].js` — Vercel serverless entry; `vercel.json` sets output folder, region `sin1`, headers; `.vercelignore` keeps data and tests out of uploads. Do not put a `render.yaml` in the repo root: Vercel then sees two services and refuses to deploy.
- `frontend/styles.css` — complete visual system and layout.
- `backend/src/app.js` — builds repo + handler from env vars; lazy, retried table creation per process.
- `backend/server.js` — standalone Node entry (not used on Vercel).
- `backend/src/api.js` — routes, auth, login throttle, CORS, gzip.
- `backend/src/repo.js` — all SQL: schema, book load/save with revision check, archives, recovery copies.
- `backend/src/defaultdb.js` — `defaultDB()`: the real hardware topology, no business data.
- `backend/src/storage.js` — book validation and idempotent default filling.
- `backend/src/ownersecret.js` — owner-password encryption for backup files.
- `backend/test/api.test.js` — API tests over HTTP against PGlite (in-process PostgreSQL).
- `tests/` — accounting regression tests that run the real `frontend/js/` modules (in `index.html` order) in a Node `vm`, plus `test-structure.js` guarding the module layout.
- `backend/render.yaml.example` — optional Render Blueprint (copy to the root to use it).
- `KamarMashaniFS_Data/`, `_data-backups/`, `release/` — local leftovers of the desktop app, git-ignored. Never commit them.

## Development commands

```powershell
npm --prefix backend install
npm test                 # all accounting + API tests
npm run dev:backend      # needs DATABASE_URL, APP_PASSWORD, SESSION_SECRET
npm run dev:frontend     # http://localhost:5173, talks to http://localhost:3000
for f in frontend/js/*.js; do node --check $f; done
```

## How the pieces talk

The frontend keeps the active book in the global `DB` object. Most operations mutate `DB`, call `save()`, show a toast and redraw. `save()` sends only the top-level collections that changed (`{rev, patch}`) with the revision it was loaded at; the server refuses a stale revision (409), and `save()` then reloads the saved book and discards the unsaved change. While a save is in flight, all clicks and keys are blocked.

Routes (all except health and login need the bearer token):

| Route | Purpose |
|---|---|
| `GET /api/health` | wake check; runs `SELECT 1` (does not read the book) |
| `POST /api/login` | `{user, pass}` → `{token}`; 5 wrong tries per IP (50 overall) lock for 15 min, counted in the `login_fails` table so all serverless instances share it |
| `GET /api/db`, `PUT /api/db` | load `{rev, db}` (ETag = revision; `If-None-Match` gives a 304) / save `{rev, patch}` (changed collections) or `{rev, db}` (whole book) |
| `GET /api/backup`, `POST /api/restore`, `POST /api/reset` | backup download, restore, reset (with recovery copy) |
| `GET /api/archives`, `GET/PUT /api/archives/:year` | archive index, read, write |

The router: `CURRENT` stores the view, `go(view)` changes it, `render()` injects and binds it, `BINDERS` and `TITLES` map view names.

## Database model

The initial book is created by `defaultDB()` in `backend/src/defaultdb.js`. The book is one object with the following important fields.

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

PDF generation does not print the live UI blindly. `pdf.js` builds a standalone HTML document and `window.api.printHTML` prints it from a hidden iframe; the browser's print window offers **Save as PDF**.

CSV generation escapes quotes and produces report-specific rows. When changing report calculations, keep on-screen, CSV, and PDF totals consistent.

## Year-end archives

There is no archive screen: archiving runs silently after sign-in (`maybeAutoArchive`) and its only purpose is to keep the live book, and therefore every save and load, small. Reports pull archived years back in transparently. Do not re-add archive notices or buttons; failures are silent and retried at the next sign-in.

Archive-aware families are listed in `ARCHIVE_FAMILIES` in `frontend/js/archive.js`. They include sales, purchases, expenses, income, receipts, customer credit, supplier payments, ledger movements, transfers, drawings, workshop entries, and shifts.

Archive process:

1. Capture current cash and bank balances.
2. Remove previous synthetic archive-opening ledger rows.
3. Roll the net effect of eligible supplier credit purchases and supplier payments into each supplier's opening payable.
4. Split eligible rows from every archive-aware family by year.
5. Retain newer records in the live database.
6. Add synthetic `archopen` ledger rows so current cash and bank balances remain unchanged.
7. Merge eligible rows into that year's row in the `archives` table.
8. Update `meta.archivedUpto`.
9. Save the reduced live book.

Rolling archived supplier transactions into `supplier.opening` preserves the equation `opening + live credit purchases - live payments = current balance`. Do not archive supplier transactions without preserving that equality.

For historical reports, archives are loaded into a cache and temporarily merged with live collections. Synthetic opening rows are excluded so original history is reconstructed instead of double counted.

Auto-archive runs after sign-in when eligible years are found.

## Backup, restore, reset, and recovery

- **Save** validates the book on the server and applies only if the revision is current. See `DATABASE.md`.
- **Backup** downloads the live book as JSON with the owner password encrypted (same format as the desktop app). Archives stay in the database.
- **Restore** accepts a backup or an old desktop `db.json`, decrypts the owner password, validates, and replaces the book.
- **Reset** restores the empty default book (hardware kept) after security key `6310`.
- Restore, reset and archive replacement first copy the old data into the `recovery` table, in the same SQL statement. Never remove that.
- An invalid stored book stops the server at startup rather than being replaced.

## Roles, login, and protected actions

Every launch begins in Employee mode. Owner mode reveals owner-only financial information and Reports. Switching to Owner requires the configured owner password, falling back to `6310`. Switching back to Employee is immediate.

The sign-in is checked by the server against `APP_USER` / `APP_PASSWORD`. The site is on the internet, so the password must be strong; there is no default password. Owner mode and the `6310` key remain checks inside the browser by owner choice; leave them unchanged unless explicitly instructed.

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
- Modal-driven data entry and confirmation.
- Toast feedback.
- A Credit & Suppliers view with supplier profiles, Pay and Ledger actions, date filtering, and PDF export.
- Fixed-layout workshop/dashboard views and scrollable record/report views.

Dashboard privacy only obscures displayed figures; it does not remove data from memory. It resets when the application restarts.

When adding user-controlled text to HTML templates, use the existing `esc()` helper. Values assigned through `textContent` do not need HTML escaping.

## Startup sequence

`boot()` wires navigation, role, date, test, archive and sign-out handlers, starts the clock, then pings `/api/health` (a sleeping free server can take up to a minute; the splash says so). With a saved session it calls `loadApp()` directly; otherwise it shows the sign-in, which calls `loadApp()` after a successful login.

`loadApp()` loads the book, removes Car Wash from other-income categories, seeds missing FIFO layers on legacy tanks, starts in Employee mode, loads the archive index, auto-archives eligible years and renders the dashboard. These boot-time migrations must remain safe to run more than once.

## Existing tests and verified behavior

`npm test` runs:

- `tests/test-archive.js` — eligible-year selection, cash and multi-bank preservation, exact reconstruction, idempotency.
- `tests/test-structure.js` — every `js/` file is loaded once, none orphaned, no duplicate top-level names across modules.
- `tests/test-persistence.js` — payment modes, FIFO/undo, test mode, failed/rejected/pending saves, archive failures and retry deduplication, using the real `frontend/app.js`.
- `tests/test-backdate.js` — back-dated date/time entry across modules and real undo order.
- `backend/test/api.test.js` — auth, token forgery, revision conflicts, validation, gzip, backup/restore/reset with recovery copies, archives, startup default filling, login throttle.

These must stay green after related changes.

## Known constraints and accepted technical debt

These are useful facts for future work, not authorization to change behavior:

- The frontend modules share one global scope (no bundler, no imports), so a name defined in one file is visible to all; `test-structure.js` catches duplicate names, not misuse. Splitting into ES modules would need a build step.
- The database uses one in-memory object and whole-file JSON saves.
- Top-level default keys and nested settings are forward-filled, while there is no formal general migration framework.
- Sign-in is enforced by the server; owner/employee roles and the security key are enforced only in the browser by owner choice, so any signed-in user can technically call every API route.
- The security key is embedded in frontend code by owner choice.
- Owner-password protection in backup files uses a key embedded in the code; it is obfuscation, not protection against someone with the source.
- Concurrent edits from two PCs are not merged: the later save is refused and re-entered.
- Archives and the live book are written in separate requests.
- Vercel free plan: request/response bodies up to about 4.5 MB; the free Neon database pauses when idle and wakes in under a second.
- Workshop day books are operationally separate from cash/bank accounting until settlement.
- Shift variance is currently report-only and does not adjust inventory.
- The README may contain older descriptions that differ from current implementation; source behavior and this guide should be checked before relying on prose.

The app is now on the internet: keep server-side sign-in, input validation and the recovery copies intact, while correctness of stock, cash and backups stays the top priority.

## Rules for modifying the code

1. Keep the frontend build-free and the backend small enough for free hosting.
2. Preserve the physical tank/nozzle mapping unless the owner confirms a hardware change.
3. Preserve historical transaction prices and costs.
4. Never calculate old profit using today's price.
5. Treat the ledger as the balance source of truth.
6. Keep workshop entry and workshop cash settlement separate.
7. Never delete a fuel sale without reversing meter, stock, money, and credit effects together.
8. Never post real money for a supplier credit purchase until a repayment is actually made.
9. Never delete a fuel credit purchase through the supplier ledger because inventory/FIFO must remain consistent.
10. Keep the revision check on every book save.
11. Keep validation on the server for every book written.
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

- Run `node tests/test-archive.js`.
- Compare pre/post cash and every bank balance.
- Reconstruct archived plus live history.
- Run archive a second time.
- Check reports spanning archived and live dates.

### Backend changes

- Run `npm test`.
- Check a stale revision is refused and the browser reloads the saved book.
- After deploying, sign in on the live site, save, reload (the saved-session path), and send one gzip-compressed save: the serverless request path differs from a plain Node server.
- Check restore/reset still write a recovery copy.
- Run the full stack locally and sign in, record a sale, reload, and confirm the sale is there.

## Product vocabulary

Use these terms consistently in UI and code comments:

- **FuelFlow** — product name.
- **Kamar Mashani F/S** — station name.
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

FuelFlow should remain a dependable station book that staff can understand and the owner can recover from a backup file. The most important qualities are:

- Correct dispenser and tank accounting
- Traceable cash, bank, customer-credit, and supplier-payable movements
- Reliable saving, recovery copies and downloadable backups
- Clear daily workflows for station employees
- Owner visibility through reports
- Long-term access to historical records
- Fast, cheap hosting on free tiers

When requirements are ambiguous, prefer the behavior that protects the station's existing records and makes the operational consequence visible to the user. Ask before changing accounting meaning, physical hardware mapping, security codes, or long-standing offline workflows.
