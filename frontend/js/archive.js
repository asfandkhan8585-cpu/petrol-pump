'use strict';

/* =========================================================================
   YEAR-END ARCHIVES
   To stop the live book growing forever (which slowly makes every save heavier),
   fully CLOSED years are moved out of it into one archive record per year. This
   runs automatically after sign-in; nothing needs to be done by hand.
   The live book keeps the current year AND the previous year, so back-dating and
   reconciliation are never blocked. Reports transparently pull archives back in
   when you pick an old date range.

   Correctness guarantee: tank stock and customer balances are stored as current
   values, so removing old rows never changes them. Cash-in-hand and bank balances
   are the only figures derived from full ledger history, so when we remove old
   ledger rows we inject ONE synthetic "opening balance" row per account that makes
   every balance identical to before. And a report that reaches into history is run
   over (all archives + live − synthetic openings), which reconstructs the ORIGINAL
   database exactly — so old reports read the same as they always did.
   ========================================================================= */
const ARCHIVE_FAMILIES = [
  ['fuelSales','date'], ['serviceSales','date'], ['oilSales','date'], ['airSales','date'],
  ['posSales','date'], ['otherIncome','date'], ['expenses','date'], ['purchases','date'],
  ['receipts','date'], ['creditSales','date'], ['supplierPayments','date'], ['ledger','date'], ['transfers','date'],
  ['drawings','date'], ['svcIncome','date'], ['svcExpense','date'], ['oilIncome','date'],
  ['oilExpense','date'], ['tyreIncome','date'], ['tyreExpense','date'], ['shifts','day']
];
let ARCHIVE_INDEX = [];   // years that have an archive (from the server)
let ARCHIVE_CACHE = {};   // year -> loaded archive payload (report reads)

/* Keep the current year AND the previous year live; archive anything older. */
function archiveCutoffYear() { return new Date().getFullYear() - 2; }
function liveStartDate() { return `${(DB.meta.archivedUpto || 0) + 1}-01-01`; }

function yearOf(row, key) {
  const v = row && row[key];
  if (!v) return null;
  const y = Number(String(v).slice(0, 4));
  return Number.isFinite(y) && y > 1900 ? y : null;
}
async function refreshArchiveIndex() {
  try { ARCHIVE_INDEX = (await window.api.listArchives()) || []; }
  catch { ARCHIVE_INDEX = []; }
}
/* Distinct closed years still sitting in the live book that are ready to archive. */
function pendingArchiveYears() {
  const cutoff = archiveCutoffYear();
  const years = new Set();
  for (const [fam, key] of ARCHIVE_FAMILIES) {
    const arr = DB[fam];
    if (!Array.isArray(arr)) continue;
    for (const row of arr) {
      if (fam === 'ledger' && row.refType === 'archopen') continue;  // skip synthetic openings
      const y = yearOf(row, key);
      if (y != null && y <= cutoff) years.add(y);
    }
  }
  return [...years].sort((a, b) => a - b);
}

/* Move every closed year (<= cutoff) out of the live book into archive files,
   preserving every balance exactly. Returns {moved, years}. */
function mergeArchiveRows(archived, live) {
  // A failed multi-file archive may already have written some years. Replaying it
  // or reporting across those files must count each transaction only once.
  const rows = new Map();
  for (const row of [...archived, ...live]) {
    const key = row.id != null ? 'id:' + row.id : 'row:' + JSON.stringify(row);
    rows.set(key, row);
  }
  return [...rows.values()];
}

async function runArchive({ silent = false } = {}) {
  if (PERSIST_BUSY) throw new Error('Please wait for the current save to finish.');
  PERSIST_BUSY = true;
  const original = DB;
  DB = structuredClone(original);
  try {
    const cutoff = archiveCutoffYear();
    // Balances we must reproduce exactly after the move.
    const targetCash = cashInHand();
    const targetBank = {};
    DB.bankAccounts.forEach(b => targetBank[b.id] = bankBalance(b.id));
    // A fresh single opening row will supersede any earlier synthetic ones.
    DB.ledger = DB.ledger.filter(l => l.refType !== 'archopen');

    // Supplier balances are stored as current figures, while their ledgers are
    // reconstructed from an opening payable + purchases - payments. Roll the net
    // effect of rows being archived into that opening so the live supplier ledger
    // keeps exactly the same balance after old years move out of the live book.
    DB.suppliers.forEach(s => {
      const oldCredit = DB.purchases
        .filter(p => p.supplierId === s.id && p.paidFrom === 'credit' && (yearOf(p, 'date') || 9999) <= cutoff)
        .reduce((a, p) => a + (p.total || 0), 0);
      const oldPaid = DB.supplierPayments
        .filter(p => p.supplierId === s.id && (yearOf(p, 'date') || 9999) <= cutoff)
        .reduce((a, p) => a + (p.amount || 0), 0);
      const net = +(oldCredit - oldPaid).toFixed(2);
      if (net) {
        s.opening = +((s.opening || 0) + net).toFixed(2);
        s.openingDate = `${cutoff}-12-31`;
        s.openingTs = new Date(`${cutoff}-12-31T23:59:59`).getTime();
      }
    });

    // Split each record family into "archive this year" vs "keep live".
    const byYear = {};
    let moved = 0;
    for (const [fam, key] of ARCHIVE_FAMILIES) {
      if (!Array.isArray(DB[fam])) continue;
      const keep = [];
      for (const row of DB[fam]) {
        const y = yearOf(row, key);
        if (y != null && y <= cutoff) {
          (byYear[y] || (byYear[y] = {}));
          (byYear[y][fam] || (byYear[y][fam] = []));
          byYear[y][fam].push(row);
          moved++;
        } else keep.push(row);
      }
      DB[fam] = keep;
    }
    const years = Object.keys(byYear).map(Number).sort((a, b) => a - b);

    // Re-inject one opening row per account so cash + every bank balance are unchanged.
    // Done ALWAYS (even on a no-op pass) so stripping the old anchors above can never
    // leave a balance short.
    const anchorDate = `${cutoff}-12-31`;
    const addAnchor = (account, net) => {
      net = +Number(net || 0).toFixed(2);
      if (!net) return;
      DB.ledger.push({ id: uid('lg'), date: anchorDate, ts: Date.now(), time: '00:00',
        account, dir: net >= 0 ? 'in' : 'out', amount: Math.abs(net),
        category: 'Opening balance (archived years)', note: '', ref: '', refType: 'archopen' });
    };
    addAnchor('cash', targetCash - cashInHand());
    DB.bankAccounts.forEach(b => addAnchor(b.id, targetBank[b.id] - bankBalance(b.id)));

    if (!moved) { DB = original; return { moved: 0, years: [] }; }   // balances intact; nothing to persist

    const staged = DB;
    DB = original; // live screens keep the committed book until all writes succeed

    // Write each archived year (merging into any existing file for that year).
    for (const y of years) {
      const existing = await window.api.loadArchive(y);
      const payload = (existing && existing.families) ? existing : { meta: { year: y }, families: {} };
      for (const [fam] of ARCHIVE_FAMILIES) {
        const add = byYear[y][fam];
        if (add && add.length) payload.families[fam] = mergeArchiveRows(payload.families[fam] || [], add);
      }
      payload.meta = Object.assign({}, payload.meta, { year: y, archivedAt: new Date().toISOString() });
      const result = await window.api.writeArchive(y, payload);
      if (!result || result.ok !== true) throw new Error(result?.error || 'Archive write was not confirmed.');
    }

    staged.meta.archivedUpto = Math.max(cutoff, staged.meta.archivedUpto || 0);
    const committed = await window.api.saveDB(staged);
    if (!committed || committed.ok !== true) throw new Error(committed?.error || 'Archived live book was not saved.');
    DB = staged;
    ARCHIVE_CACHE = {};
    // Index refresh is informational; a failure cannot undo an already saved book.
    try { await refreshArchiveIndex(); } catch { /* retry on next refresh */ }
    if (!silent) toast(`Archived ${years.join(', ')} · ${nf(moved, 0)} records moved. Live data stays fast.`, 'ok');
    return { moved, years };
  } catch (err) {
    DB = original;
    ARCHIVE_CACHE = {};
    if (!silent) toast('Archive did not complete. Live records were kept. ' + err.message, 'bad');
    throw err;
  } finally {
    PERSIST_BUSY = false;
  }
}

/* Auto-archive after sign-in: silent, and a failure must never stop the app. */
async function maybeAutoArchive() {
  if (!pendingArchiveYears().length) return;
  try { await runArchive({ silent: true }); }
  catch (e) { /* the live book is untouched; it tries again next time */ }
}

/* ---- report-time reconstruction ---- */
function rangeReachesArchive(from, to) {
  if (!ARCHIVE_INDEX.length) return false;
  if (!from) return true;                 // "All time" / open start reaches history
  return from < liveStartDate();
}
async function loadArchivesUpTo(to) {
  const endYear = to ? Number(String(to).slice(0, 4)) : new Date().getFullYear();
  for (const y of ARCHIVE_INDEX) {
    if (y <= endYear && !ARCHIVE_CACHE[y]) {
      const a = await window.api.loadArchive(y);
      if (a && a.families) ARCHIVE_CACHE[y] = a;
    }
  }
}
/* Rebuild the ORIGINAL (un-archived) database for every family up to endYear:
   all archived rows + live rows, minus the synthetic opening rows. */
function buildMergedDB(to) {
  const endYear = to ? Number(String(to).slice(0, 4)) : Infinity;
  const merged = Object.assign({}, DB);
  for (const [fam] of ARCHIVE_FAMILIES) {
    let live = Array.isArray(DB[fam]) ? DB[fam] : [];
    if (fam === 'ledger') live = live.filter(l => l.refType !== 'archopen');
    let arch = [];
    for (const y of ARCHIVE_INDEX) {
      if (y <= endYear && ARCHIVE_CACHE[y] && ARCHIVE_CACHE[y].families[fam]) {
        arch = arch.concat(ARCHIVE_CACHE[y].families[fam]);
      }
    }
    merged[fam] = mergeArchiveRows(arch, live);
  }
  return merged;
}
/* Run fn with DB temporarily reconstructed to include the archives a range needs.
   When a range is fully inside the live period this is a no-op (fast path). */
async function withMergedDB(from, to, fn) {
  if (!rangeReachesArchive(from, to)) return fn();
  await loadArchivesUpTo(to);
  const live = DB;
  try { DB = buildMergedDB(to); return fn(); }
  finally { DB = live; }
}
