/* Syren Harbour: "Login with Google" header button, backed by Supabase Auth (project james-sites).
   Uses only the public publishable key. No database queries, no authorization logic:
   the signed-in state is used purely to display name, avatar, email and a Sign out button. */
(function () {
  'use strict';
  var SUPABASE_URL = 'https://oiousqgzqcjanikglkxl.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_IJHa5taHcttV2DSZq45fWQ_bVbRDbA2';
  var header = document.querySelector('header.nav');
  if (!header || typeof window.supabase === 'undefined' || !window.supabase.createClient) return;

  var sb;
  try {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'syrenHarbour.auth' }
    });
  } catch (e) { return; }
  // Share one client so OAuth and email callbacks are exchanged only once.
  window.syrenHarbourAuth = { client: sb, url: SUPABASE_URL, key: SUPABASE_KEY };

  var SVG_NS = 'http://www.w3.org/2000/svg';
  function googleIcon() {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 48 48'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'g-ico');
    var paths = [
      ['#EA4335', 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z'],
      ['#4285F4', 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z'],
      ['#FBBC05', 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z'],
      ['#34A853', 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z']
    ];
    paths.forEach(function (p) { var el = document.createElementNS(SVG_NS, 'path'); el.setAttribute('fill', p[0]); el.setAttribute('d', p[1]); svg.appendChild(el); });
    return svg;
  }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }

  // ---- header UI ----
  var wrap = el('div', 'auth');
  var btn = el('button', 'auth-btn'); btn.type = 'button';
  btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'authPop');
  var label = el('span', 'auth-label');
  var longT = el('span', 'auth-long', 'Login with Google');
  var shortT = el('span', 'auth-short', 'Login'); shortT.setAttribute('aria-hidden', 'true');
  label.appendChild(longT); label.appendChild(shortT);
  var soon = el('span', 'auth-soon', 'Soon'); soon.hidden = true;
  btn.appendChild(googleIcon()); btn.appendChild(label); btn.appendChild(soon);

  var pop = el('div', 'auth-pop'); pop.id = 'authPop'; pop.hidden = true;
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Google sign-in');
  wrap.appendChild(btn); wrap.appendChild(pop);
  header.appendChild(wrap);

  var session = null;
  var settingsP = null;
  function settings() {
    if (!settingsP) {
      settingsP = fetch(SUPABASE_URL + '/auth/v1/settings', { headers: { apikey: SUPABASE_KEY } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    }
    return settingsP;
  }
  settings().then(function (st) { if (st && st.external && st.external.google === false && !session) soon.hidden = false; });

  function meta() { return (session && session.user && session.user.user_metadata) || {}; }
  function fullName() { var m = meta(); return String(m.full_name || m.name || '').trim(); }
  function firstName() { var n = fullName(); if (n) return n.split(/\s+/)[0]; var e = session && session.user && session.user.email; return e ? e.split('@')[0] : 'Account'; }
  function avatarUrl() { var m = meta(); var u = m.avatar_url || m.picture || ''; return /^https:\/\//i.test(u) ? u : ''; }

  function avatarNode(cls) {
    var url = avatarUrl();
    if (url) {
      var img = el('img', cls + ' auth-avatar'); img.src = url; img.alt = ''; img.referrerPolicy = 'no-referrer'; img.width = 28; img.height = 28;
      img.addEventListener('error', function () { var c = initialNode(cls); img.replaceWith(c); });
      return img;
    }
    return initialNode(cls);
  }
  function initialNode(cls) { var c = el('span', cls + ' auth-initial', (firstName().charAt(0) || '?').toUpperCase()); c.setAttribute('aria-hidden', 'true'); return c; }

  function renderButton() {
    while (btn.firstChild) btn.removeChild(btn.firstChild);
    if (session) {
      btn.classList.add('signed-in');
      btn.appendChild(avatarNode('auth-av'));
      var n = el('span', 'auth-name', firstName());
      btn.appendChild(n);
      btn.setAttribute('aria-label', 'Account: ' + firstName());
    } else {
      btn.classList.remove('signed-in');
      btn.removeAttribute('aria-label');
      btn.appendChild(googleIcon()); btn.appendChild(label);
      label.textContent = ''; label.appendChild(longT); label.appendChild(shortT);
      btn.appendChild(soon);
    }
  }

  // ---- popover ----
  var lastFocus = null;
  function closePop(refocus) {
    if (pop.hidden) return;
    pop.hidden = true; btn.setAttribute('aria-expanded', 'false');
    if (refocus) btn.focus();
  }
  function openPop() {
    while (pop.firstChild) pop.removeChild(pop.firstChild);
    var close = el('button', 'auth-close', '\u00d7'); close.type = 'button'; close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', function () { closePop(true); });
    pop.appendChild(close);
    if (session) {
      var head = el('div', 'auth-pop-user');
      head.appendChild(avatarNode('auth-av-lg'));
      var info = el('div', 'auth-pop-info');
      var nm = fullName(); if (nm) info.appendChild(el('b', null, nm));
      if (session.user && session.user.email) info.appendChild(el('span', null, session.user.email));
      head.appendChild(info); pop.appendChild(head);
      var out = el('button', 'auth-signout', 'Sign out'); out.type = 'button';
      out.addEventListener('click', function () {
        out.disabled = true;
        sb.auth.signOut().catch(function () {}).then(function () { session = null; renderButton(); closePop(true); });
      });
      pop.appendChild(out);
    } else {
      var msg = el('p', 'auth-msg'); msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite');
      pop.appendChild(msg);
      settings().then(function (st) {
        if (st && st.external && st.external.google === true) { msg.textContent = 'Taking you to Google sign-in\u2026'; return; }
        msg.textContent = 'Google sign-in is coming soon \u2014 we\u2019re finishing setup. You can browse the menu and visit us without signing in.';
      });
    }
    pop.hidden = false; btn.setAttribute('aria-expanded', 'true');
    lastFocus = document.activeElement;
    setTimeout(function () { close.focus(); }, 30);
  }

  var busy = false;
  btn.addEventListener('click', function () {
    if (!pop.hidden) { closePop(false); return; }
    if (session) { openPop(); return; }
    if (busy) return;
    busy = true;
    settings().then(function (st) {
      busy = false;
      if (st && st.external && st.external.google === true) {
        sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin + window.location.pathname } })
          .then(function (res) { if (res && res.error) openPop(); })
          .catch(function () { openPop(); });
      } else {
        openPop(); // Google not enabled (or settings unreachable): honest "coming soon" note, never a fake sign-in
      }
    });
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !pop.hidden) closePop(true); });
  document.addEventListener('click', function (e) { if (!pop.hidden && !wrap.contains(e.target)) closePop(false); });

  function setSession(s) { session = s && s.user ? s : null; renderButton(); if (!pop.hidden) closePop(false); if (session) soon.hidden = true; }
  sb.auth.getSession().then(function (r) { setSession(r && r.data && r.data.session); }).catch(function () {});
  sb.auth.onAuthStateChange(function (_evt, s) { setSession(s); });
})();
