/* Syren Harbour employee portal. Authentication and data access happen on the server. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var data = null, timer = null, supabaseClient = null;
  var IDLE_MS = 30 * 60 * 1000;

  function node(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function sorted(rows) {
    return (Array.isArray(rows) ? rows.slice() : []).sort(function (a, b) {
      return (Number(a.sort_order) - Number(b.sort_order)) || (Number(a.id) - Number(b.id));
    });
  }
  function visible(row, filter) { return filter === 'all' || !!row.active; }
  function status(active) { return node('span', 'staff-badge ' + (active ? 'is-active' : 'is-inactive'), active ? 'Active' : 'Inactive'); }
  function price(value) {
    if (value === null || value === undefined || value === '') return 'Price not listed';
    return Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  }
  function empty(container, text) {
    if (!container.children.length) container.appendChild(node('p', 'staff-count', text));
  }
  function addTextSection(parent, title, text) {
    parent.appendChild(node('h4', '', title));
    var value = text || 'Not yet provided.';
    var lines = value.split(/\n/);
    if (lines.length && lines.every(function (line) { return /^\d+\.\s/.test(line); })) {
      var ol = node('ol');
      lines.forEach(function (line) { ol.appendChild(node('li', '', line.replace(/^\d+\.\s*/, ''))); });
      parent.appendChild(ol);
    } else {
      parent.appendChild(node('p', 'staff-pre', value));
    }
  }
  function sectionActive(slug) {
    var s = data.sections.find(function (x) { return x.slug === slug; });
    return !s || !!s.active;
  }

  function renderOverview() {
    var box = $('overview-list'); box.replaceChildren();
    sorted(data.sections).forEach(function (s) {
      if (!visible(s, $('overview-filter').value)) return;
      var card = node('article', 'staff-panel');
      card.appendChild(status(s.active));
      card.appendChild(node('h3', '', s.title));
      card.appendChild(node('p', '', s.summary || ''));
      var target = { 'kitchen-menu': 'kitchen', procedures: 'procedures', staff: 'staff' }[s.slug];
      if (target) {
        var b = node('button', 'staff-text-btn', 'View ' + (target === 'kitchen' ? 'kitchen menu' : target === 'staff' ? 'staff roster' : 'procedures') + ' →');
        b.type = 'button';
        b.addEventListener('click', function () { selectTab(target, true); });
        card.appendChild(b);
      }
      box.appendChild(card);
    });
    empty(box, 'No sections to display.');
  }

  function renderRecipes() {
    var box = $('recipe-list'); box.replaceChildren();
    var query = $('recipe-search').value.trim().toLowerCase();
    var category = $('recipe-category').value;
    var rows = sorted(data.recipes).filter(function (r) {
      if (!visible(r, $('recipe-filter').value)) return false;
      if (category && r.category !== category) return false;
      var hay = [r.menu_item_name, r.category, r.station, r.ingredients_md, r.prep_steps_md, r.notes].join(' ').toLowerCase();
      return !query || hay.indexOf(query) !== -1;
    });
    $('recipe-count').textContent = rows.length + (rows.length === 1 ? ' dish' : ' dishes');
    rows.forEach(function (r) {
      var d = node('details', 'staff-panel staff-details');
      var sum = node('summary');
      var info = node('span', 'staff-item');
      info.appendChild(node('span', 'staff-item-title', r.menu_item_name));
      info.appendChild(node('span', 'staff-meta', [r.category, r.station].filter(Boolean).join(' · ')));
      sum.appendChild(info);
      sum.appendChild(node('span', 'staff-price', price(r.price)));
      sum.appendChild(status(r.active));
      d.appendChild(sum);
      var content = node('div', 'staff-detail-body');
      addTextSection(content, 'Ingredients', r.ingredients_md);
      addTextSection(content, 'Preparation steps', r.prep_steps_md);
      if (r.notes) addTextSection(content, 'Notes', r.notes);
      d.appendChild(content);
      box.appendChild(d);
    });
    empty(box, 'No dishes match your search.');
  }

  function renderProcedures() {
    var box = $('procedure-list'); box.replaceChildren();
    sorted(data.procedures).forEach(function (p) {
      var active = !!p.active && sectionActive(p.section_slug);
      if ($('procedure-filter').value !== 'all' && !active) return;
      var d = node('details', 'staff-panel staff-details');
      var sum = node('summary');
      var info = node('span', 'staff-item');
      info.appendChild(node('span', 'staff-item-title', p.title));
      var section = data.sections.find(function (s) { return s.slug === p.section_slug; });
      var meta = [p.category, section ? section.title : p.section_slug].filter(Boolean);
      info.appendChild(node('span', 'staff-meta', meta.filter(function (v, i) { return meta.indexOf(v) === i; }).join(' · ')));
      sum.appendChild(info);
      sum.appendChild(status(active));
      d.appendChild(sum);
      var content = node('div', 'staff-detail-body');
      addTextSection(content, 'Steps', p.steps_md);
      d.appendChild(content);
      box.appendChild(d);
    });
    empty(box, 'No procedures to display.');
  }

  function renderStaff() {
    var box = $('staff-list'); box.replaceChildren();
    sorted(data.staff).forEach(function (s) {
      if (!visible(s, $('staff-filter').value)) return;
      var tr = node('tr');
      var name = node('th', '', s.full_name); name.scope = 'row'; tr.appendChild(name);
      [s.role, s.dashboard_role, s.department].forEach(function (v) { tr.appendChild(node('td', '', v || '—')); });
      var st = node('td'); st.appendChild(status(s.active)); tr.appendChild(st);
      box.appendChild(tr);
    });
    $('staff-empty').hidden = !!box.children.length;
  }

  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
  function selectTab(name, focus) {
    tabs.forEach(function (t) {
      var selected = t.dataset.tab === name;
      t.setAttribute('aria-selected', String(selected));
      t.tabIndex = selected ? 0 : -1;
      $('panel-' + t.dataset.tab).hidden = !selected;
      if (selected && focus) t.focus();
    });
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { selectTab(t.dataset.tab, false); });
    t.addEventListener('keydown', function (e) {
      var next = null;
      if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
      if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
      if (e.key === 'Home') next = 0;
      if (e.key === 'End') next = tabs.length - 1;
      if (next !== null) { e.preventDefault(); selectTab(tabs[next].dataset.tab, true); }
    });
  });

  function lock(message) {
    data = null;
    clearTimeout(timer);
    ['overview-list','recipe-list','procedure-list','staff-list','recipe-category','recipe-count','discount-title','discount-status','discount-location','discount-pos'].forEach(function (id) { $(id).replaceChildren(); });
    var all = node('option', '', 'All categories'); all.value = '';
    $('recipe-category').appendChild(all);
    $('recipe-search').value = '';
    ['overview-filter','recipe-filter','procedure-filter','staff-filter'].forEach(function (id) { $(id).value = 'active'; });
    $('employee-password').value = '';
    $('staff-portal').hidden = true;
    $('staff-login').hidden = false;
    $('staff-login-error').textContent = message || '';
    selectTab('overview', false);
  }
  function resetTimer() {
    if (!data) return;
    clearTimeout(timer);
    timer = setTimeout(function () { lock('You were logged out after 30 minutes of inactivity.'); }, IDLE_MS);
  }
  var lastActivity = 0;
  ['click','keydown','input'].forEach(function (event) {
    document.addEventListener(event, function () {
      var now = Date.now();
      if (data && now - lastActivity > 1000) { lastActivity = now; resetTimer(); }
    });
  });

  function unlock(result) {
    data = {
      sections: result.sections || [],
      procedures: result.procedures || [],
      recipes: result.recipes || [],
      staff: result.staff || []
    };
    var card = result.discount_card || {};
    $('discount-title').textContent = card.title || '';
    $('discount-status').textContent = card.status || '';
    $('discount-location').textContent = card.location || '';
    $('discount-pos').textContent = card.pos_discount || '';
    var categories = [];
    sorted(data.recipes).forEach(function (r) { if (categories.indexOf(r.category) === -1) categories.push(r.category); });
    categories.forEach(function (c) {
      var o = node('option', '', c); o.value = c; $('recipe-category').appendChild(o);
    });
    renderOverview(); renderRecipes(); renderProcedures(); renderStaff();
    selectTab('overview', false);
    $('staff-login-error').textContent = '';
    $('staff-login').hidden = true;
    $('staff-portal').hidden = false;
    resetTimer();
    $('tab-overview').focus();
  }

  $('staff-login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var button = $('staff-login-submit');
    if (button.disabled) return;
    var password = $('employee-password').value;
    if (!password) return;
    $('staff-login-error').textContent = '';
    button.disabled = true;
    button.textContent = 'Logging in…';
    try {
      if (!supabaseClient) {
        if (!window.supabase || !window.supabase.createClient) throw new Error('Login service unavailable');
        supabaseClient = window.supabase.createClient(
          'https://oiousqgzqcjanikglkxl.supabase.co',
          'sb_publishable_IJHa5taHcttV2DSZq45fWQ_bVbRDbA2',
          { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'syrenHarbour.employee' } }
        );
      }
      var response = await supabaseClient.rpc('syren_employee_portal_login', { p_password: password });
      if (response.error) throw response.error;
      var result = response.data;
      if (!result || result.ok !== true) {
        $('staff-login-error').textContent = (result && result.error) || 'Invalid employee password';
        $('employee-password').focus();
      } else {
        unlock(result);
      }
    } catch (err) {
      $('staff-login-error').textContent = 'Unable to log in right now. Please check your connection and try again.';
    } finally {
      password = '';
      $('employee-password').value = '';
      button.disabled = false;
      button.textContent = 'Log In';
    }
  });
  $('staff-logout').addEventListener('click', function () { lock(''); $('employee-password').focus(); });
  window.addEventListener('pagehide', function () { lock(''); });
  $('overview-filter').addEventListener('change', function () { if (data) renderOverview(); });
  $('recipe-search').addEventListener('input', function () { if (data) renderRecipes(); });
  $('recipe-category').addEventListener('change', function () { if (data) renderRecipes(); });
  $('recipe-filter').addEventListener('change', function () { if (data) renderRecipes(); });
  $('procedure-filter').addEventListener('change', function () { if (data) renderProcedures(); });
  $('staff-filter').addEventListener('change', function () { if (data) renderStaff(); });
})();
