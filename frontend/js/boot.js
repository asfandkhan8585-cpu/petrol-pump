'use strict';

/* Load the book and open the dashboard. Safe to call again after a failure. */
async function loadApp() {
  DB = await window.api.getDB();
  // Car wash is tracked under the Service Station — drop it as an Other Income
  // account so it no longer appears as an option (existing records are kept).
  if (Array.isArray(DB.incomeCategories)) {
    const before = DB.incomeCategories.length;
    DB.incomeCategories = DB.incomeCategories.filter(c => String(c).toLowerCase() !== 'car wash');
    if (DB.incomeCategories.length !== before) await window.api.saveDB(DB);
  }
  // Seed FIFO cost layers for tanks created before FIFO existed: one opening
  // layer per tank from its current stock & cost. Save once if anything seeded.
  if (Array.isArray(DB.tanks)) {
    let seeded = false;
    DB.tanks.forEach(t => { if (!Array.isArray(t.lots)) { ensureLots(t); seeded = true; } });
    if (seeded) await window.api.saveDB(DB);
  }
  applyRole();              // start every session in Employee mode
  updateBackdateBanner();
  await refreshArchiveIndex();   // know which closed years already have archives
  await maybeAutoArchive();      // move any newly-closed years out of the live book
  go('dashboard');
}

async function boot() {
  const splash   = $('#splash');
  const statusEl = $('#splashStatus');
  const setStatus = (msg) => { if (statusEl) statusEl.textContent = msg; };
  const hideSplash = () => {
    if (!splash) return;
    splash.classList.add('hide');
    setTimeout(() => splash.remove(), 600);   // remove after the fade-out
  };

  $$('.nav-item').forEach(b => b.onclick = () => go(b.dataset.view));
  $('#backdateExit').onclick = () => setActiveDate(null);
  $('#testModeBtn').onclick = toggleTestMode;
  $('#roleSwitch').onclick = toggleRole;
  $('#signOut').onclick = () => confirmModal('Sign out?', 'You will need the username and password to sign in again.', () => window.api.logout(), 'Sign out', false);
  startClock();

  if (window.api.hasSession()) {
    setStatus('Loading your data…');
    // A cold server or database can take a moment: say so instead of looking frozen.
    const slow = setTimeout(() => setStatus('Still loading. The server is starting up…'), 3000);
    try { await loadApp(); clearTimeout(slow); hideSplash(); return; }
    catch { clearTimeout(slow); /* fall through: the sign-in screen shows errors and retries */ }
  } else {
    window.api.wake(); // warm the server and database while the password is typed
  }
  showLogin(loadApp);
  hideSplash();
}
boot();
