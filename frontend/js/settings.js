'use strict';

/* ---------------- SETTINGS ---------------- */
SUB.settings = () => 'Station, owner password, backup, restore, reset';
/* One-line summary of what is in the currently-loaded book — shown on Settings. */
function dataCountsLine() {
  const n = k => Array.isArray(DB[k]) ? DB[k].length : 0;
  const ws = n('svcIncome') + n('svcExpense') + n('oilIncome') + n('oilExpense') + n('tyreIncome') + n('tyreExpense');
  return `${nf(n('fuelSales'),0)} fuel sales · ${nf(n('purchases'),0)} purchases · ${nf(n('expenses'),0)} expenses · `
       + `${nf(n('customers'),0)} customers · ${nf(n('ledger'),0)} cash/bank movements · ${nf(n('bankAccounts'),0)} banks · ${nf(ws,0)} workshop entries`;
}
/* Which settings module is currently open. Each module has its own button on the
   Settings screen so the screen shows one thing at a time instead of one long
   cluttered scroll. Session-only — Settings always opens on "Station". */
let SETTINGS_TAB = 'station';

/* The button strip across the top of Settings — one button per module. Owner-only
   modules carry the owner-only class so employees never see them. */
const SETTINGS_MODULES = [
  { id:'station',  label:'🏪 Station' },
  { id:'owner',    label:'🔑 Owner password', ownerOnly:true },
  { id:'backup',   label:'💾 Backup & restore' },
  { id:'reset',    label:'⚠ Reset', danger:true }
];

/* The card(s) for a single settings module. Only the open module is rendered, so
   binders must guard for elements that may not be on screen. */
function settingsPane(tab) {
  const s = DB.settings;
  switch (tab) {
    case 'station':
      return `
        <div class="card"><h3>Station</h3>
          <div class="field"><label>Station name</label><input id="setName" value="${esc(s.stationName)}"></div>
          <div class="field"><label>Brand</label><input id="setBrand" value="${esc(s.brand)}"></div>
          <div class="field"><label>Currency</label><input id="setCur" value="${esc(s.currency)}"></div>
          <button class="btn" id="saveSettings">Save station settings</button>
        </div>`;
    case 'owner':
      return `
        <div class="card"><h3>Owner mode &amp; password</h3>
          <p class="muted" style="font-size:12.5px">The app starts in <b>Employee mode</b> each launch. Employees cannot see profit figures or the Reports tab. Unlock <b>Owner mode</b> from the sidebar with this password.</p>
          <div class="field"><label>New owner password</label><input id="setOwnPw" type="password" autocomplete="off" placeholder="Leave blank to keep current"></div>
          <div class="field"><label>Confirm new password</label><input id="setOwnPw2" type="password" autocomplete="off" placeholder="Re-type new password"></div>
          <button class="btn" id="saveOwnPw">Save owner password</button>
        </div>`;
    case 'backup':
      return `
        <div class="card"><h3>Backup &amp; restore</h3>
          <p class="muted" style="font-size:12.5px">Download a backup file to keep your own copy of all your data. Restore reads a backup file and replaces all current data; the data it replaces is kept as a recovery copy. A backup is only adopted if the file is valid.</p>
          <div class="muted" style="font-size:12px;margin:-4px 0 10px">Loaded now: ${dataCountsLine()}</div>
          <div class="flex"><button class="btn" id="backupNow">Download backup</button>
            <button class="btn ghost" id="restoreNow">Restore from backup…</button>
            <input type="file" id="restoreFile" accept=".json,application/json" hidden></div>
        </div>`;
    case 'reset':
      return `
        <div class="card" style="border-color:var(--shell-red-dim)"><h3 style="color:#ff8585">Danger zone</h3>
          <p class="muted" style="font-size:12.5px">Reset deletes <b>everything</b> — sales, customers, expenses, prices and stock — and cannot be undone. Hardware (tanks &amp; nozzles) is kept but emptied.</p>
          <button class="btn danger" id="resetAll">Reset all data</button>
        </div>`;
    default:
      return '';
  }
}

VIEWS.settings = () => {
  // An employee should never land on (or see) an owner-only module.
  const mod = SETTINGS_MODULES.find(m => m.id === SETTINGS_TAB);
  if (!mod || (mod.ownerOnly && !isOwner())) SETTINGS_TAB = 'station';
  const tabs = SETTINGS_MODULES.map(m =>
    `<button class="settings-tab${m.id === SETTINGS_TAB ? ' active' : ''}${m.ownerOnly ? ' owner-only' : ''}${m.danger ? ' danger' : ''}" data-stab="${m.id}">${m.label}</button>`
  ).join('');
  return `
    <div class="settings-tabs">${tabs}</div>
    <div class="settings-pane" id="settingsPane">${settingsPane(SETTINGS_TAB)}</div>`;
};
function bindSettings() {
  // Switch modules: change the open tab, redraw the pane, and re-wire its handlers.
  $$('[data-stab]').forEach(b => b.onclick = () => {
    SETTINGS_TAB = b.dataset.stab;
    $$('[data-stab]').forEach(x => x.classList.toggle('active', x.dataset.stab === SETTINGS_TAB));
    const pane = $('#settingsPane');
    if (pane) pane.innerHTML = settingsPane(SETTINGS_TAB);
    bindSettingsPane();
  });
  bindSettingsPane();
}
/* Wire the handlers for whichever settings module is currently on screen. Every
   lookup is guarded because only one module is rendered at a time. */
function bindSettingsPane() {
  const saveSet = $('#saveSettings');
  if (saveSet) saveSet.onclick = async () => {
    Object.assign(DB.settings, { stationName:$('#setName').value.trim(), brand:$('#setBrand').value.trim(),
      currency:$('#setCur').value.trim()||'PKR' });
    if (!(await save())) return false; toast('Settings saved','ok');
  };
  const saveOwn = $('#saveOwnPw');
  if (saveOwn) saveOwn.onclick = async () => {
    const a = $('#setOwnPw').value, b = $('#setOwnPw2').value;
    if (!a) { toast('Enter a new password (or leave it to keep the current one)', 'bad'); return; }
    if (a !== b) { toast('The two passwords do not match', 'bad'); return; }
    DB.settings.ownerPassword = a;
    if (!(await save())) return false; toast('Owner password updated', 'ok');
    $('#setOwnPw').value = ''; $('#setOwnPw2').value = '';
  };
  const backupNow = $('#backupNow');
  if (backupNow) backupNow.onclick = async () => {
    try { await window.api.backupDownload(); toast('Backup downloaded', 'ok'); }
    catch (err) { toast('Backup failed. ' + err.message, 'bad'); }
  };
  const restoreFile = $('#restoreFile');
  const restoreNow = $('#restoreNow');
  if (restoreNow) restoreNow.onclick = () => restoreFile.click();
  if (restoreFile) restoreFile.onchange = () => {
    const file = restoreFile.files[0];
    restoreFile.value = ''; // picking the same file again still fires
    if (!file) return;
    confirmModal('Restore this backup?', `This replaces ALL current data with:\n${file.name}`, async () => {
      try {
        await window.api.restore(file);
        DB = await window.api.getDB();
        ARCHIVE_CACHE = {};
        toast('Data restored', 'ok'); render();
      } catch (err) { toast('Restore failed. ' + err.message, 'bad'); }
    }, 'Restore');
  };
  const resetAll = $('#resetAll');
  if (resetAll) resetAll.onclick = () => {
    $('#modal').innerHTML = `
      <h2>Reset all data?</h2>
      <div class="modal-sub">This permanently deletes all sales, customers, expenses, prices and stock. There is no undo — consider taking a backup first.</div>
      <div class="field"><label>Enter security key to confirm *</label>
        <input id="resetKey" type="password" inputmode="numeric" autocomplete="off" placeholder="Security key"></div>
      <div class="modal-actions">
        <button class="btn ghost" id="cNo">Cancel</button>
        <button class="btn danger" id="cYes">Yes, delete everything</button>
      </div>`;
    $('#modalWrap').classList.remove('hidden');
    const key = $('#resetKey');
    $('#cNo').onclick = closeModal;
    const doReset = async () => {
      if (key.value.trim() !== '6310') {
        key.style.borderColor = 'var(--bad)';
        toast('Incorrect security key', 'bad');
        return;
      }
      try {
        await window.api.resetData();
        DB = await window.api.getDB();
      } catch (err) { toast('Reset failed. ' + err.message, 'bad'); return; }
      closeModal();
      toast('All data has been reset', 'ok');
      render();
    };
    $('#cYes').onclick = doReset;
    key.onkeydown = (e) => { if (e.key === 'Enter') doReset(); };
    setTimeout(() => key.focus(), 30);
  };
}
