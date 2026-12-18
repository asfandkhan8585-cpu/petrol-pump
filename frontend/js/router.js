'use strict';

/* =========================================================================
   ROUTER / SHELL
   ========================================================================= */
const BINDERS = {
  dashboard: bindDashboard, sale: bindSale, shift: bindShift, tanks: bindTanks,
  prices: bindPrices, purchases: bindPurchases,
  svcstation: () => bindCounter('svcstation'),
  oilchange:  () => bindCounter('oilchange'),
  tyreshop:   () => bindCounter('tyreshop'),
  banks: bindBanks, credit: bindCredit, suppliers: bindSuppliers, expenses: bindExpenses, income: bindIncome,
  reports: bindReports, settings: bindSettings
};
const TITLES = {
  dashboard:'Dashboard', sale:'Record Sale', shift:'Shift Close', tanks:'Tanks',
  prices:'Prices', purchases:'Purchases',
  svcstation:'Service Station', oilchange:'Oil Change', tyreshop:'Tyre Shop',
  banks:'Banks & Cash', credit:'Credit & Customers', suppliers:'Credit & Suppliers', expenses:'Expenses', income:'Other Income',
  reports:'Reports', settings:'Settings'
};

/* Views that fill the screen as one fixed (immovable) page with no scrollbar.
   Shift Close is intentionally NOT here: once a shift is loaded its body can be
   tall, so the tab must scroll as a page — otherwise the variance history below
   gets crushed to zero height and clipped off-screen. */
const NO_SCROLL = new Set(['dashboard', 'svcstation', 'oilchange', 'tyreshop']);

/* Calendar control: pick a previous day to enter forgotten records into, or
   jump back to today. It lives on the topbar ribbon (extreme right) and is only
   shown on the dashboard. */
function dashDatePickHTML() {
  const today = businessDate();
  const liveDay = liveBusinessDate();
  return `
    <div class="dd-pick${ACTIVE_DATE ? ' back' : ''}">
      <label for="dashDate">📅 Go to day</label>
      <input type="date" id="dashDate" value="${esc(today)}" max="${esc(liveDay)}">
      ${ACTIVE_DATE ? `<label for="dashTime">Time</label>
      <input type="time" id="dashTime" step="60" value="${esc(ACTIVE_TIME || '')}" title="Time for new entries on the selected date. Leave blank to use the current time.">
      <button class="btn sm" id="dashToday">Back to today</button>` : ''}
    </div>`;
}

function render() {
  $('#content').innerHTML = VIEWS[CURRENT]();
  $('#content').classList.toggle('no-scroll', NO_SCROLL.has(CURRENT));
  $('#content').classList.toggle('hide-scroll', CURRENT === 'sale');
  $('#viewTitle').textContent = TITLES[CURRENT];
  $('#viewSub').textContent = SUB[CURRENT] ? SUB[CURRENT]() : '';
  $('#topbarDatePick').innerHTML = CURRENT === 'dashboard' ? dashDatePickHTML() : '';
  // Test button lives next to the title; only meaningful on the dashboard.
  const tb = $('#testModeBtn');
  if (tb) {
    tb.hidden = CURRENT !== 'dashboard';
    tb.classList.toggle('on', TEST_MODE);
    tb.textContent = TEST_MODE ? '🧪 Test mode ON' : '🧪 Test';
  }
  // Eye button blurs/reveals the dashboard figures; only shown on the dashboard.
  const eb = $('#dashEyeBtn');
  if (eb) {
    eb.hidden = CURRENT !== 'dashboard';
    applyDashPrivacy();
  }
  BINDERS[CURRENT] && BINDERS[CURRENT]();
}
/* Views only the owner may open. */
const OWNER_VIEWS = new Set(['reports']);
function go(view) {
  // An employee cannot open owner-only screens, even via a stale button.
  if (OWNER_VIEWS.has(view) && !isOwner()) {
    toast('Switch to Owner mode to open Reports', 'bad');
    return;
  }
  CURRENT = view;
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  render();
}

/* Show/hide the app-wide "you are on a past day" warning bar. */
function updateBackdateBanner() {
  const bar = $('#backdateBar'); if (!bar) return;
  if (ACTIVE_DATE) {
    $('#backdateDay').textContent = prettyDay(ACTIVE_DATE) + (ACTIVE_TIME ? ' at ' + ACTIVE_TIME : ' (current clock time)');
    bar.classList.remove('hidden');
  } else {
    bar.classList.add('hidden');
  }
}
/* Friendly day label, e.g. "Mon, 15 Jun 2026", from a yyyy-mm-dd string. */
function prettyDay(d) {
  const [y, m, da] = String(d).split('-').map(Number);
  if (!y) return d;
  return new Date(y, m - 1, da).toLocaleDateString('en-PK',
    { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
}

function startClock() {
  const tick = () => {
    const now = new Date();
    $('#clock').textContent = now.toLocaleDateString('en-PK',{weekday:'short',day:'2-digit',month:'short'}) + '  ' + hm(now);
  };
  tick(); setInterval(tick, 1000 * 20);
}
