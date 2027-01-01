/* Syren Harbour Rewards. Customer data is accessed only through verified server requests. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var cfg = window.syrenHarbourAuth;
  var URL_BASE = cfg ? cfg.url : 'https://oiousqgzqcjanikglkxl.supabase.co';
  var KEY = cfg ? cfg.key : 'sb_publishable_IJHa5taHcttV2DSZq45fWQ_bVbRDbA2';
  var sb = cfg && cfg.client;
  var PENDING = 'syrenHarbour.rewards.pending';
  var CUSTOM = 'syrenHarbour.rewards.session';
  var form = $('rw-profile-form');
  var pending = read(localStorage, PENDING);
  var custom = read(sessionStorage, CUSTOM);
  var user = null, account = null, rewardList = [], busy = false, loading = null;
  var initialUrl = window.location.href;
  var months = ['January','February','March','April','May','June','July','August','September','October','November','December'];

  function read(storage, key) {
    try { return JSON.parse(storage.getItem(key) || 'null'); } catch (e) { return null; }
  }
  function write(storage, key, value) {
    try { if (value == null) storage.removeItem(key); else storage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function show(id, yes) { $(id).hidden = !yes; }
  function message(text, error) {
    var el = $('rw-message');
    el.textContent = text || '';
    el.hidden = !text;
    el.classList.toggle('error', !!error);
  }
  function redirect() { return window.location.origin + window.location.pathname; }
  function normalizePhone(value) {
    var raw = String(value || '').trim();
    if (!/^[+\d\s().-]+$/.test(raw)) return null;
    var d = raw.replace(/\D/g, '');
    if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
    else if (raw.charAt(0) === '+') return null;
    return d.length === 10 ? d : null;
  }
  function formatPhone(value) {
    var d = normalizePhone(value);
    return d ? '(' + d.slice(0,3) + ') ' + d.slice(3,6) + '-' + d.slice(6) : (value || '');
  }
  function email(value) { return String(value || '').trim().toLowerCase(); }
  function setPending(p) {
    pending = p;
    if (p) p.created = p.created || Date.now();
    write(localStorage, PENDING, p);
  }
  function setCustom(c) {
    custom = c;
    write(sessionStorage, CUSTOM, c);
  }
  if (pending && (!pending.created || Date.now() - pending.created > 3600000)) setPending(null);
  if (custom && (!custom.expires || Date.now() > custom.expires)) setCustom(null);

  async function request(url, body, headers) {
    var r = await fetch(url, {
      method: 'POST',
      headers: Object.assign({ apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, headers || {}),
      body: JSON.stringify(body)
    });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.error) {
      var err = new Error(typeof data.error === 'string' ? data.error : (data.message || 'Something went wrong. Please try again.'));
      err.status = r.status;
      throw err;
    }
    return data;
  }
  async function api(action, data) {
    var headers = {};
    if (custom) headers['x-loyalty-session'] = custom.token;
    else if (sb) {
      var s = await sb.auth.getSession();
      if (s.data && s.data.session) headers.Authorization = 'Bearer ' + s.data.session.access_token;
    }
    var hint = read(localStorage, 'syrenHarbour.rewards.provider') || (pending && pending.provider);
    return request(URL_BASE + '/functions/v1/syren-loyalty', Object.assign({ action: action, provider_hint: hint || undefined }, data || {}), headers);
  }

  async function run(fn) {
    if (busy) return;
    busy = true;
    var controls = Array.from(document.querySelectorAll('.rw-panel button, .rw-panel input, .rw-panel select'));
    var previous = controls.map(function (c) { return c.disabled; });
    controls.forEach(function (c) { c.disabled = true; });
    document.querySelector('.rw-panel').setAttribute('aria-busy','true');
    try { await fn(); }
    catch (e) { message(friendly(e), true); }
    finally {
      controls.forEach(function (c, i) { c.disabled = previous[i]; });
      document.querySelector('.rw-panel').removeAttribute('aria-busy');
      busy = false;
    }
  }
  function friendly(e) {
    var m = e && e.message ? e.message : '';
    if (/failed to fetch|networkerror|load failed/i.test(m)) return 'We couldn’t connect. Please check your connection and try again.';
    if (/rate limit|too many|only request this after/i.test(m)) return 'Too many requests. Please wait a few minutes and try again.';
    return m || 'Something went wrong. Please try again.';
  }
  function node(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function displayName(r) {
    if (r.id === 'free-coffee' && r.name === 'Free coffee') return 'Free Coffee';
    if (r.id === 'ten-off' && r.name === '$10 off') return '$10 Off';
    return r.name;
  }
  function rewardDescription(r) {
    if (r.kind === 'fixed') return 'Save $' + Number(r.amount).toFixed(2).replace(/\.00$/, '') + ' on your order.';
    if (r.id === 'free-coffee') return 'Enjoy a coffee on us, up to $' + Number(r.amount).toFixed(2).replace(/\.00$/, '') + '.';
    return 'Redeem ' + Number(r.points).toLocaleString() + ' points for this reward.';
  }
  async function loadRewards() {
    try {
      var data = await request(URL_BASE + '/rest/v1/rpc/pos_rewards_get_config', {});
      rewardList = (data.rewards || []).filter(function (r) { return r.active !== false; });
      var box = $('rw-rewards');
      box.replaceChildren();
      rewardList.forEach(function (r) {
        var card = node('article','rw-reward');
        card.appendChild(node('p','rw-cost',Number(r.points).toLocaleString() + ' points'));
        card.appendChild(node('h3',null,displayName(r)));
        card.appendChild(node('p',null,rewardDescription(r)));
        box.appendChild(card);
      });
      if (!rewardList.length) box.appendChild(node('p','center','New rewards are coming soon. Keep earning points with every visit.'));
      var rate = Number(data.earn_per_dollar);
      if (Number.isFinite(rate)) {
        var label = rate + (rate === 1 ? ' point' : ' points') + ' per $1 spent';
        $('rw-earn-hero').textContent = 'Earn ' + label;
        $('rw-earn-title').textContent = label;
        $('rw-earn-text').textContent = 'Earn ' + label + '. Give your phone number or email to our team when you order so your visit is added to your rewards account.';
      }
      show('rw-retry',false);
      if (account && account.member) renderAccountRewards();
    } catch (e) {
      $('rw-rewards').replaceChildren(node('p','center','We couldn’t load the rewards right now. Please try again.'));
      show('rw-retry',true);
    }
  }

  function tab(which, focus) {
    var join = which !== 'check';
    $('rw-tab-join').setAttribute('aria-selected', String(join));
    $('rw-tab-check').setAttribute('aria-selected', String(!join));
    $('rw-tab-join').tabIndex = join ? 0 : -1;
    $('rw-tab-check').tabIndex = join ? -1 : 0;
    show('rw-join-panel',join);
    show('rw-check-panel',!join);
    if (focus) $(join ? 'rw-tab-join' : 'rw-tab-check').focus();
  }
  function fill(p) {
    p = p || {};
    $('rw-first').value = p.first_name || '';
    $('rw-last').value = p.last_name || '';
    $('rw-email').value = p.email || '';
    $('rw-phone').value = formatPhone(p.phone || '');
    $('rw-month').value = p.birthday_month || '';
    updateDays();
    $('rw-day').value = p.birthday_day || '';
    $('rw-referral').value = p.referral_source || '';
    $('rw-email-opt').checked = !!p.email_opt_in;
    $('rw-sms-opt').checked = !!p.sms_opt_in;
    form.querySelectorAll('input[name="interests"]').forEach(function (c) { c.checked = (p.interests || []).indexOf(c.value) !== -1; });
  }
  function collect() {
    var first = $('rw-first').value.trim();
    var ph = normalizePhone($('rw-phone').value);
    if (!first) throw new Error('Please enter your first name.');
    if (!ph) { $('rw-phone').focus(); throw new Error('Enter a 10-digit US phone number.'); }
    var month = $('rw-month').value, day = $('rw-day').value;
    if (!!month !== !!day) throw new Error('Choose both your birthday month and day, or leave both blank.');
    return {
      first_name: first,
      last_name: $('rw-last').value.trim(),
      phone: '+1' + ph,
      email: email($('rw-email').value),
      birthday_month: month ? Number(month) : null,
      birthday_day: day ? Number(day) : null,
      interests: Array.from(form.querySelectorAll('input[name="interests"]:checked')).map(function (c) { return c.value; }),
      referral_source: $('rw-referral').value || null,
      sms_opt_in: $('rw-sms-opt').checked,
      email_opt_in: $('rw-email-opt').checked
    };
  }
  function identity() {
    if (custom) return { email: custom.email, first_name:'', last_name:'' };
    if (!user) return { email:'', first_name:'', last_name:'' };
    var m = user.user_metadata || {};
    var names = String(m.full_name || m.name || '').trim().split(/\s+/).filter(Boolean);
    return {
      email: email(user.email),
      first_name: String(m.given_name || m.first_name || names[0] || '').slice(0,80),
      last_name: String(m.family_name || m.last_name || names.slice(1).join(' ') || '').slice(0,80)
    };
  }
  function view(which) {
    show('rw-guest',which === 'guest');
    show('rw-verify',which === 'verify');
    show('rw-account',which === 'account');
    if (which === 'guest') {
      $('rw-join-panel').appendChild(form);
      form.hidden = false;
      $('rw-email').readOnly = false;
      $('rw-phone').readOnly = false;
      show('rw-phone-note',false);
      $('rw-profile-submit').textContent = 'Join Rewards';
    }
  }
  function renderAccountRewards() {
    var box = $('rw-my-rewards');
    box.replaceChildren();
    var points = Number(account.customer.points || 0);
    var list = rewardList.length ? rewardList : (account.rewards || []);
    list.forEach(function (r) {
      var unlocked = points >= Number(r.points);
      var item = node('div','rw-progress' + (unlocked ? ' unlocked' : ''));
      var top = node('div','rw-progress-top');
      top.appendChild(node('strong',null,displayName(r)));
      top.appendChild(node('span',null,unlocked ? 'Unlocked' : (Number(r.points)-points).toLocaleString() + ' points to go'));
      item.appendChild(top);
      var bar = node('progress');
      bar.max = Number(r.points); bar.value = Math.min(points,Number(r.points));
      bar.setAttribute('aria-label',displayName(r) + ': ' + points + ' of ' + r.points + ' points');
      item.appendChild(bar);
      box.appendChild(item);
    });
  }
  function profileForm(editing) {
    var id = identity();
    $('rw-profile-slot').appendChild(form);
    form.hidden = false;
    if (editing) {
      fill(Object.assign({},account.profile,{
        first_name: account.customer.first_name || account.profile.first_name,
        email: account.customer.email || id.email,
        phone: account.customer.phone
      }));
    } else {
      var p = pending && pending.profile && pending.email === id.email ? pending.profile : {};
      fill(Object.assign({},id,p,{email:id.email}));
      if (!p.first_name) $('rw-first').value = id.first_name;
      if (!p.last_name) $('rw-last').value = id.last_name;
    }
    $('rw-email').readOnly = true;
    $('rw-phone').readOnly = !!editing;
    show('rw-phone-note',!!editing);
    $('rw-profile-title').textContent = editing ? 'Edit your profile' : 'Finish joining';
    $('rw-profile-intro').textContent = editing ? 'Update your details and communication preferences.' : 'Your email is verified. Add your phone number and any preferences to finish setting up your rewards account.';
    $('rw-profile-submit').textContent = editing ? 'Save Profile' : 'Create My Rewards Account';
    show('rw-dashboard',false);
    show('rw-profile-section',true);
    show('rw-cancel-edit',!!editing);
  }
  function renderAccount() {
    view('account');
    show('rw-account-error',false);
    $('rw-identity').textContent = 'Signed in as ' + identity().email;
    if (account.member) {
      $('rw-welcome').textContent = 'Welcome' + (account.customer.first_name ? ', ' + account.customer.first_name : '');
      $('rw-points').textContent = Number(account.customer.points || 0).toLocaleString();
      $('rw-lifetime').textContent = Number(account.customer.lifetime_points || 0).toLocaleString();
      renderAccountRewards();
      show('rw-dashboard',true);
      show('rw-profile-section',false);
    } else profileForm(false);
  }

  async function loadAccount() {
    if (loading) return loading;
    loading = (async function () {
      try {
        var result;
        var id = identity();
        var mismatch = false;
        if (pending && pending.kind === 'signup' && pending.email === id.email && pending.profile) {
          result = await api('complete',{profile:pending.profile});
        } else {
          if (pending && pending.kind === 'signup' && pending.email && pending.email !== id.email) mismatch = true;
          result = await api('account');
        }
        account = result;
        var joined = pending && pending.kind === 'signup';
        setPending(null);
        renderAccount();
        if (mismatch) message('You signed in with a different email address from the one on your join form. Your current verified email is shown below; re-enter any details you want to save.',true);
        else if (joined) message(account.member ? 'You’re all set. Your Syren Harbour Rewards account is ready.' : 'Your email is verified. Complete your profile below.');
        else message('');
      } catch (e) {
        if (e.status === 401) {
          setCustom(null);
          view('guest');
          message(friendly(e),true);
        } else {
          view('account');
          $('rw-identity').textContent = 'Signed in as ' + identity().email;
          show('rw-dashboard',false);
          show('rw-profile-section',false);
          // If signup conflicts with an existing phone, retain the form so the guest can correct it.
          if (e.status === 409 || e.status === 400) {
            try {
              account = await api('account');
              renderAccount();
              if (!account.member && pending && pending.profile) {
                fill(Object.assign({},pending.profile,{email:identity().email}));
              }
              show('rw-account-error',false);
              setPending(null);
            } catch (_) { show('rw-account-error',true); }
          } else show('rw-account-error',true);
          message(friendly(e),true);
        }
      } finally { loading = null; }
    })();
    return loading;
  }

  function renderVerification() {
    view('verify');
    var isCode = pending.method === 'code';
    if (isCode) {
      $('rw-verify-text').textContent = pending.kind === 'lookup'
        ? 'If this email or phone number belongs to a rewards member, you’ll receive a 6-digit code at the email on file. The code expires in 10 minutes.'
        : 'We sent a 6-digit code to ' + pending.email + '. It expires in 10 minutes.';
    } else if (pending.method === 'supabase_phone') {
      $('rw-verify-text').textContent = 'If that phone number belongs to a rewards member, we’ve sent a sign-in link to the email on file. Open the link in this browser to see your points.';
    } else {
      $('rw-verify-text').textContent = 'We sent a verification email to ' + pending.email + '. Open the link in this browser to continue. If the email contains a code, you can enter it below.';
    }
    $('rw-code').value = '';
    show('rw-code-form',isCode);
    show('rw-show-code',pending.method === 'supabase');
    $('rw-verify-title').focus();
  }

  async function pkce() {
    var bytes = crypto.getRandomValues(new Uint8Array(48));
    var verifier = b64(bytes);
    var digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
    // Matches the pinned Supabase client's PKCE storage format.
    localStorage.setItem('syrenHarbour.auth-code-verifier',JSON.stringify(verifier));
    return b64(new Uint8Array(digest));
  }
  function b64(bytes) {
    var s = '';
    bytes.forEach(function (b) { s += String.fromCharCode(b); });
    return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }

  async function start(p) {
    if (!sb) throw new Error('Sign-in couldn’t load. Please refresh the page and try again.');
    p.created = Date.now();
    var isPhone = !p.identifier.includes('@');
    var payload = {purpose:p.kind === 'signup' ? 'signup' : 'lookup',identifier:p.identifier,website:$('rw-website').value};
    if (isPhone) {
      payload.code_challenge = await pkce();
      payload.redirect_to = redirect();
    }
    var result = await api('start',payload);
    p.method = result.method;
    p.challenge_id = result.challenge_id;
    setPending(p);
    write(localStorage,'syrenHarbour.rewards.provider',p.provider || 'magic_link');
    if (result.method === 'supabase') {
      var sent = await sb.auth.signInWithOtp({
        email:p.identifier,
        options:{emailRedirectTo:redirect(),shouldCreateUser:true}
      });
      if (sent.error) {
        if (/error sending|not authorized|email.*not.*allowed/i.test(sent.error.message || '')) {
          setPending(null); view('guest');
          throw new Error('We couldn’t send the email right now. Please try again later or contact the restaurant for help.');
        }
        setPending(null); view('guest');
        throw sent.error;
      }
    }
    message('');
    renderVerification();
  }

  months.forEach(function (m,i) { $('rw-month').add(new Option(m,String(i+1))); });
  function updateDays() {
    var old = $('rw-day').value;
    var m = Number($('rw-month').value);
    var count = m ? new Date(2024,m,0).getDate() : 31;
    $('rw-day').replaceChildren(new Option('Day',''));
    for (var i=1;i<=count;i++) $('rw-day').add(new Option(String(i),String(i)));
    if (Number(old) && Number(old)<=count) $('rw-day').value=old;
  }
  updateDays();
  $('rw-month').addEventListener('change',updateDays);
  $('rw-phone').addEventListener('blur',function () { $('rw-phone').value=formatPhone($('rw-phone').value); });

  $('rw-tab-join').addEventListener('click',function () { tab('join'); message(''); });
  $('rw-tab-check').addEventListener('click',function () { tab('check'); message(''); });
  document.querySelector('.rw-tabs').addEventListener('keydown',function (e) {
    if (['ArrowLeft','ArrowRight','Home','End'].indexOf(e.key) !== -1) {
      e.preventDefault();
      var current = $('rw-tab-join').getAttribute('aria-selected') === 'true';
      tab(e.key === 'Home' ? 'join' : e.key === 'End' ? 'check' : current ? 'check' : 'join',true);
    }
  });
  document.querySelectorAll('[data-go]').forEach(function (a) {
    a.addEventListener('click',function () { tab(a.getAttribute('data-go')); });
  });

  form.addEventListener('submit',function (e) {
    e.preventDefault();
    run(async function () {
      var p = collect();
      message('');
      if (!$('rw-account').hidden) {
        var editing = !!(account && account.member);
        account = await api('save',{profile:p});
        setPending(null);
        renderAccount();
        message(editing ? 'Your profile has been saved.' : 'Welcome to Syren Harbour Rewards!');
      } else {
        await start({kind:'signup',identifier:p.email,email:p.email,profile:p,provider:'email_phone'});
      }
    });
  });
  $('rw-check-form').addEventListener('submit',function (e) {
    e.preventDefault();
    run(async function () {
      var value = email($('rw-identifier').value);
      if (value.includes('@')) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error('Enter a valid email address.');
      } else {
        var ph = normalizePhone(value);
        if (!ph) throw new Error('Enter a valid email address or 10-digit US phone number.');
        value = '+1' + ph;
      }
      await start({kind:'lookup',identifier:value,email:value.includes('@') ? value : null,provider:'email_phone'});
    });
  });
  $('rw-magic-form').addEventListener('submit',function (e) {
    e.preventDefault();
    run(async function () {
      var value = email($('rw-magic-email').value);
      await start({kind:'lookup',identifier:value,email:value,provider:'magic_link'});
    });
  });

  async function oauth(provider) {
    var name = provider === 'google' ? 'Google' : 'Facebook';
    var unavailable = name + ' sign-in is being activated and isn’t available yet. You can use Email + Phone or an email magic link to join or check your points right now.';
    if (!sb) throw new Error('Sign-in couldn’t load. Please refresh the page and try again.');
    try {
      var settingsResponse = await fetch(URL_BASE + '/auth/v1/settings',{headers:{apikey:KEY}});
      if (!settingsResponse.ok) throw new Error('settings');
      var settings = await settingsResponse.json();
      if (!settings.external || settings.external[provider] !== true) {
        message(unavailable); tab('join'); return;
      }
      setPending(null);
      write(localStorage,'syrenHarbour.rewards.provider',provider);
      var result = await sb.auth.signInWithOAuth({
        provider:provider,
        options:{redirectTo:window.location.origin + window.location.pathname}
      });
      if (result.error) throw result.error;
    } catch (e) {
      message(unavailable); tab('join');
    }
  }
  $('rw-google').addEventListener('click',function () { run(function () { return oauth('google'); }); });
  $('rw-facebook').addEventListener('click',function () { run(function () { return oauth('facebook'); }); });

  $('rw-show-code').addEventListener('click',function () { show('rw-code-form',true); show('rw-show-code',false); $('rw-code').focus(); });
  $('rw-code-form').addEventListener('submit',function (e) {
    e.preventDefault();
    run(async function () {
      if (!pending) throw new Error('Please request a new verification email.');
      var code = $('rw-code').value.replace(/\s/g,'');
      if (pending.method === 'code') {
        if (!/^\d{6}$/.test(code)) throw new Error('Enter the 6-digit code from your email.');
        var result = await api('verify',{challenge_id:pending.challenge_id,code:code});
        // Use the verified rewards session independently of any other browser session.
        if (sb && user) { await sb.auth.signOut({scope:'local'}); user=null; }
        setCustom({token:result.session,email:result.email,expires:Date.now()+7200000});
      } else {
        var verified = await sb.auth.verifyOtp({email:pending.email,token:code,type:'email'});
        if (verified.error) throw verified.error;
        user = verified.data.user;
      }
      if (loading) await loading;
      await loadAccount();
    });
  });
  $('rw-resend').addEventListener('click',function () {
    run(async function () {
      if (!pending) throw new Error('Please start over.');
      if (Date.now() - pending.created < 60000) throw new Error('Please wait one minute before requesting another email.');
      await start(Object.assign({},pending));
      message('Another verification email has been requested.');
    });
  });
  $('rw-back').addEventListener('click',function () {
    var p=pending;
    setPending(null); view('guest'); message('');
    if (p && p.kind === 'signup') { fill(p.profile); tab('join'); }
    else tab('check');
  });
  $('rw-edit').addEventListener('click',function () { profileForm(true); $('rw-profile-title').focus(); });
  $('rw-cancel-edit').addEventListener('click',function () { renderAccount(); message(''); });
  $('rw-refresh').addEventListener('click',function () { run(loadAccount); });
  $('rw-account-retry').addEventListener('click',function () { run(loadAccount); });
  $('rw-retry').addEventListener('click',loadRewards);

  function resetGuest() {
    user=null; account=null;
    setCustom(null); setPending(null);
    write(localStorage,'syrenHarbour.rewards.provider',null);
    form.reset(); fill({}); view('guest'); tab('join');
  }
  $('rw-signout').addEventListener('click',function () {
    run(async function () {
      if (custom) { try { await api('logout'); } catch (e) {} }
      var error = null;
      if (sb) {
        var out = await sb.auth.signOut({scope:'local'});
        error = out && out.error;
      }
      resetGuest();
      message(error ? 'Sign-out could not be completed. Please refresh and try again.' : 'You’ve signed out.',!!error);
    });
  });

  async function init() {
    view('guest');
    loadRewards();
    var u = new URL(initialUrl);
    var hash = new URLSearchParams(u.hash.replace(/^#/,''));
    var callbackError = u.searchParams.get('error_description') || u.searchParams.get('error') || hash.get('error_description') || hash.get('error');
    var callback = u.searchParams.has('code') || callbackError;
    if (!sb) {
      message('Sign-in couldn’t load. Please refresh the page and try again.',true);
      return;
    }
    var sessionResult = await sb.auth.getSession();
    user = sessionResult.data && sessionResult.data.session ? sessionResult.data.session.user : null;
    if (callback) {
      ['code','error','error_code','error_description'].forEach(function (k) { u.searchParams.delete(k); });
      window.history.replaceState(null,'',u.pathname + u.search + u.hash);
    }
    if (callbackError) {
      if (/provider.*not.*enabled|unsupported provider/i.test(callbackError)) {
        message('This sign-in option is being activated. Please use Email + Phone or an email magic link for now.');
      } else message('Sign-in was cancelled or the link expired. Please try again, or use Email + Phone.',true);
    }

    if (callback && user) setCustom(null);

    if (custom || user) {
      await loadAccount();
    } else {
      if (sessionResult.error && !callbackError) message('That sign-in link expired or was opened in another browser. Please request a new link here.',true);
      else if (callback && !callbackError) message('That sign-in link expired or was opened in another browser. Please request a new link here.',true);
      if (pending && !callback) renderVerification();
    }
    if (callback) document.getElementById('join').scrollIntoView({behavior:'auto',block:'start'});

    var readyUser = user && user.id;
    sb.auth.onAuthStateChange(function (event,session) {
      setTimeout(async function () {
        if (event === 'SIGNED_OUT') {
          if (!custom) {
            user=null;
            if (account || !$('rw-account').hidden) resetGuest();
          }
          return;
        }
        if (event === 'SIGNED_IN' && session && session.user) {
          var changed = readyUser !== session.user.id;
          readyUser = session.user.id;
          user = session.user;
          if (changed && !custom && !account) await loadAccount();
        }
      },0);
    });
    // Allow signing in again with the same user after signing out.
    sb.auth.onAuthStateChange(function (event) { if (event === 'SIGNED_OUT') readyUser=null; });
  }
  init().catch(function (e) { message(friendly(e),true); });
})();
