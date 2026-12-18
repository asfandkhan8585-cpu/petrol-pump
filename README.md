# Kamar Mashani F/S — Petrol Pump Management Software

Web application for **Kamar Mashani Fuel Station** (Shell brand). Open it in any modern
browser on any PC. The data lives in a **PostgreSQL** database behind a small Node.js API,
so every PC and phone sees the same up-to-date book.

```text
frontend/   static site (HTML, CSS, JS — no build step)        → served by Vercel
api/        one Vercel serverless function = the whole API     → runs on Vercel
backend/    API code (shared) + optional standalone server     → PostgreSQL on Neon
tests/      accounting regression tests for the frontend modules
```

Everything lives on one Vercel site (the page and `/api/…` share an address), with a free
Neon PostgreSQL database behind it. No server sleeps, and no card is needed.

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
- **Settings** — station info, owner password, **download a backup**,
  restore from a backup file (old desktop `db.json` files work too), and a **reset** button
  (security key) that wipes all data back to empty. Restore and reset keep a recovery copy
  of the replaced data in the database.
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

## 3. Run it on your PC (development)

You need **Node.js 20+** and a PostgreSQL database (a free cloud one from step 4 works).

```powershell
cd backend
npm install
$env:DATABASE_URL="postgres://…"; $env:APP_PASSWORD="choose-one"; $env:SESSION_SECRET="any-long-random-text"
npm start                     # API on http://localhost:3000
```

In a second terminal, from the project folder:

```powershell
npm run dev:frontend          # site on http://localhost:5173 (talks to localhost:3000)
```

Run every test (no database needed — the API tests use an in-process PostgreSQL):

```powershell
npm --prefix backend install
npm test
```

---

## 4. Deploy for free (Vercel + Neon)

### 4.1 Database — Neon

Create a free project on **[Neon](https://neon.com)** (pick the region nearest to your
station; Singapore suits Pakistan) and copy its **pooled** connection string — the host
contains `-pooler`. Tables are created automatically on the first request.

### 4.2 Vercel

1. Vercel → **Add New → Project** → import this repository. Leave **Root Directory** empty
   (the repository root). `vercel.json` already sets the output folder and API region.
2. Add these **Environment Variables** (Production):

| Variable | Value |
|---|---|
| `DATABASE_URL` | the pooled Neon connection string from 4.1 |
| `APP_PASSWORD` | sign-in password — **make it long; the site is on the internet** |
| `SESSION_SECRET` | long random text |
| `APP_USER` | sign-in username (optional, default `admin`) |

3. Deploy. Changing `APP_PASSWORD` or `SESSION_SECRET` later (then redeploy) signs everyone out.

From a terminal instead: `npx vercel link`, `npx vercel env add …`, `npx vercel deploy --prod`.

### 4.3 Bring over your existing data

Sign in, open **Settings → Backup & restore → Restore from backup…** and pick the `db.json`
file (or any backup file) from the earlier desktop version of FuelFlow. Old years are moved out
of the live book automatically afterwards.

### Limits to know

- Vercel's free plan allows a request or response body of about 4.5 MB. Saves are
  compressed (typically 10× smaller), only changed parts are sent, and old years are moved out of the live book automatically, so
  this lasts for years of normal station data.
- Neon's free database pauses when idle and wakes in under a second on the next request.

### Hosting the API somewhere else

`backend/server.js` is a normal Node server (`DATABASE_URL`, `APP_PASSWORD`, `SESSION_SECRET`).
Copy `backend/render.yaml.example` to the repository root as `render.yaml` for Render (Render
now asks for a card even on its free plan), then set `window.FUELFLOW_API` in
`frontend/config.js` to that server's URL and optionally `ALLOWED_ORIGINS` on the server.
A `render.yaml` in the root stops Vercel from deploying, so keep it out while on Vercel.

---

## 5. Your data & backups

- The whole book is one row in the `book` table; closed years are in `archives`.
- Every save is checked against the version you loaded. If another PC saved first, your
  screen reloads the latest data and asks you to enter the change again, so one PC can
  never silently overwrite another's work.
- Restore, reset and archive replacement copy the old data into the `recovery` table first.
- **Backup:** Settings → *Download backup* saves a `.json` file. Keep weekly copies on a
  USB stick or a cloud drive, as well as your database provider's own backups.
- **Restore:** Settings → *Restore from backup…* → pick a backup file.
- Reports are saved as PDF through the browser's print window (**Save as PDF**).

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
5. Weekly: download a backup and copy it to a USB stick.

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
- This is version 2: the same accounting as the desktop app, now served from the web. If you want extra touches later
  (multi-user logins, tax/receipts printing layout, charts, etc.) they can be added.

---

## Entering a past date and time

On the Dashboard, choose a past day using **Go to day**. A **Time** selector then
appears next to the date. Select the time to use for new entries on that day;
leave it blank to use the current clock time. The warning banner shows the active
date and time across modules. **Back to today** or **Return to today** clears both.
Sales, purchases, linked money/credit entries and workshop entries use the
selected business time. Actual entry timestamps remain unchanged for safe undo
ordering. This does not recalculate historical stock, prices or transaction costs.
