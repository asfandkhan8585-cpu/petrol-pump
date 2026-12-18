'use strict';

/* ---------- LOGIN GATE ----------
   The server checks the username and password (APP_USER / APP_PASSWORD on the
   backend). A session lasts until the browser tab closes, or 12 hours. */
function showLogin(onSignedIn) {
  const login = $('#login');
  if (!login) return;
  const userEl = $('#loginUser'), passEl = $('#loginPass'),
        errEl  = $('#loginErr'),  form   = $('#loginForm'), btn = $('#loginBtn');
  login.classList.remove('hidden');
  setTimeout(() => userEl && userEl.focus(), 80);
  const fail = (msg) => {
    if (errEl) errEl.textContent = msg;
    login.classList.add('shake');
    setTimeout(() => login.classList.remove('shake'), 420);
    if (passEl) { passEl.value = ''; passEl.focus(); }
  };
  form.onsubmit = async (e) => {
    if (e) e.preventDefault();
    const u = userEl.value.trim(), p = passEl.value;
    if (!u || !p) { fail('Enter your username and password'); return; }
    if (errEl) errEl.textContent = '';
    btn.disabled = true; btn.textContent = 'Signing in…';
    try {
      await window.api.login(u, p);
      btn.textContent = 'Loading your data…';
      await onSignedIn();
      login.classList.add('hide');                         // fade out
      setTimeout(() => { login.classList.add('hidden'); login.classList.remove('hide'); }, 460);
    } catch (err) {
      fail(err.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Sign in';
    }
  };
}
