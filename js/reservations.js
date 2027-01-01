/* Syren Harbour reservations. Uses only the public publishable key and controlled database RPCs. */
(function () {
  'use strict';
  var URL_BASE = 'https://oiousqgzqcjanikglkxl.supabase.co/rest/v1/rpc/';
  var PUBLIC_KEY = 'sb_publishable_IJHa5taHcttV2DSZq45fWQ_bVbRDbA2';
  var $ = function (id) { return document.getElementById(id); };
  var staffPassword = null;
  var staffSession = 0;
  var staffRows = [];
  var staffToday = '';
  var labels = {pending:'Pending confirmation', confirmed:'Confirmed', seated:'Seated', completed:'Completed', canceled:'Canceled', no_show:'No Show'};

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function message(id, text, kind) {
    var n = $(id);
    n.textContent = text || '';
    n.className = 'res-message' + (kind ? ' ' + kind : '');
    n.hidden = !text;
  }
  function clock() {
    var parts = new Intl.DateTimeFormat('en-CA', {
      timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit',
      hour:'2-digit', minute:'2-digit', hourCycle:'h23'
    }).formatToParts(new Date());
    var p = {};
    parts.forEach(function (x) { p[x.type] = x.value; });
    return {date:p.year + '-' + p.month + '-' + p.day, time:p.hour + ':' + p.minute};
  }
  function timeLabel(t) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(t || '');
    if (!m) return t || '';
    var h = Number(m[1]);
    return ((h % 12) || 12) + ':' + m[2] + ' ' + (h >= 12 ? 'PM' : 'AM');
  }
  function dateLabel(d) {
    if (!d) return '';
    return new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', {
      timeZone:'UTC', weekday:'long', year:'numeric', month:'long', day:'numeric'
    });
  }
  function weekday(d) { return new Date(d + 'T12:00:00Z').getUTCDay(); }
  function digits(phone) { return String(phone || '').replace(/\D/g, ''); }

  async function rpc(name, body) {
    var response;
    try {
      response = await fetch(URL_BASE + name, {
        method:'POST',
        headers:{'Content-Type':'application/json', 'apikey':PUBLIC_KEY},
        body:JSON.stringify(body),
        cache:'no-store'
      });
    } catch (e) {
      throw new Error('We could not connect. Please check your connection and try again, or call 508-801-5444.');
    }
    var data = null;
    try { data = await response.json(); } catch (e) { /* handled below */ }
    if (!response.ok || !data) throw new Error('Something went wrong. Please try again, or call 508-801-5444.');
    if (!data.ok) {
      var err = new Error(data.error || 'Please check your details and try again.');
      err.authError = !!data.auth_error;
      throw err;
    }
    return data;
  }

  async function busy(button, task) {
    if (button.disabled) return;
    var original = button.textContent;
    button.disabled = true;
    button.setAttribute('aria-busy','true');
    try { return await task(); }
    finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = original;
    }
  }

  function showTab(name, focus) {
    if (['book','lookup','staff'].indexOf(name) < 0) name = 'book';
    document.querySelectorAll('[data-tab]').forEach(function (b) {
      var active = b.dataset.tab === name;
      b.setAttribute('aria-selected', active ? 'true' : 'false');
      b.tabIndex = active ? 0 : -1;
      if (active && focus) b.focus();
    });
    document.querySelectorAll('[data-panel]').forEach(function (p) {
      p.hidden = p.dataset.panel !== name;
    });
    $('reservation-content').classList.toggle('res-wide', name === 'staff');
  }
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-tab]'));
  tabs.forEach(function (b, i) {
    b.addEventListener('click', function () {
      showTab(b.dataset.tab, false);
      history.replaceState(null, '', b.dataset.tab === 'book' ? location.pathname + location.search : '#' + b.dataset.tab);
    });
    b.addEventListener('keydown', function (e) {
      var next = null;
      if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
      if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
      if (e.key === 'Home') next = 0;
      if (e.key === 'End') next = tabs.length - 1;
      if (next !== null) {
        e.preventDefault();
        showTab(tabs[next].dataset.tab, true);
      }
    });
  });
  function fromHash() {
    var h = location.hash.slice(1);
    showTab(['book','lookup','staff'].indexOf(h) >= 0 ? h : 'book', false);
  }
  window.addEventListener('hashchange', fromHash);

  var form = $('booking-form');
  function updateTimes() {
    var now = clock();
    var date = $('res-date');
    var time = $('res-time');
    var previous = time.value;
    date.min = now.date;
    time.replaceChildren();
    var placeholder = el('option','','Select a time');
    placeholder.value = '';
    time.appendChild(placeholder);
    var day = date.value;
    var note = '';
    if (day && (weekday(day) === 1 || weekday(day) === 2)) {
      note = 'We are closed on Monday and Tuesday. Please choose Wednesday through Sunday.';
    } else {
      var count = 0;
      [
        {label:'Lunch', start:11 * 60, end:15 * 60},
        {label:'Dinner', start:15 * 60, end:20 * 60}
      ].forEach(function (period) {
        var group = document.createElement('optgroup');
        group.label = period.label;
        for (var m = period.start; m < period.end; m += 30) {
          var value = String(Math.floor(m / 60)).padStart(2,'0') + ':' + String(m % 60).padStart(2,'0');
          if (day && (day < now.date || (day === now.date && value <= now.time))) continue;
          var o = el('option','',timeLabel(value));
          o.value = value;
          group.appendChild(o);
          count++;
        }
        if (group.children.length) time.appendChild(group);
      });
      if (day && !count) note = 'There are no remaining times on this date. Please choose another day.';
    }
    if (previous && Array.prototype.some.call(time.options, function (o) { return o.value === previous; })) {
      time.value = previous;
    }
    $('date-note').textContent = note || 'Wednesday–Sunday, 11am–8pm. All times are Eastern Time.';
  }
  $('res-date').addEventListener('change', updateTimes);
  $('res-date').addEventListener('focus', function () { $('res-date').min = clock().date; });

  function badge(status) {
    return el('span','res-status res-status-' + (labels[status] ? status : 'pending'), labels[status] || status);
  }
  function renderSummary(container, r) {
    container.replaceChildren();
    container.appendChild(el('p','eyebrow','Confirmation code'));
    container.appendChild(el('p','res-code',r.confirmation_code));
    container.appendChild(badge(r.status));
    var dl = el('dl','res-details');
    var rows = [
      ['Name',r.guest_name],
      ['Date',dateLabel(r.reservation_date)],
      ['Time',timeLabel(r.reservation_time)],
      ['Party size',r.party_size + (Number(r.party_size) === 1 ? ' guest' : ' guests')],
      ['Seating',r.seating_preference || 'No Preference']
    ];
    if (r.occasion && r.occasion !== 'None') rows.push(['Occasion',r.occasion]);
    if (r.special_requests) rows.push(['Special requests',r.special_requests]);
    rows.forEach(function (row) {
      if (row[1] == null || row[1] === '') return;
      dl.appendChild(el('dt','',row[0]));
      dl.appendChild(el('dd','',row[1]));
    });
    container.appendChild(dl);
  }

  var bookingBusy = false;
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (bookingBusy) return;
    message('booking-message','');
    var name = $('res-name').value.trim();
    var phone = $('res-phone').value.trim();
    var email = $('res-email').value.trim();
    var party = Number($('res-party').value);
    var day = $('res-date').value;
    var time = $('res-time').value;
    var now = clock();
    var error = '';
    if (!name) error = 'Enter your name.';
    else if (digits(phone).length < 10 || digits(phone).length > 15) error = 'Enter a valid phone number with at least 10 digits.';
    else if (!Number.isInteger(party) || party < 1 || party > 20) error = 'Choose a party size from 1 to 20.';
    else if (!day || day < now.date) error = 'Choose today or a future date.';
    else if (weekday(day) === 1 || weekday(day) === 2) error = 'We are closed on Monday and Tuesday. Please choose another day.';
    else if (!time || (day === now.date && time <= now.time)) error = 'Choose an available time.';
    if (error) {
      message('booking-message',error,'error');
      return;
    }
    var body = {
      p_guest_name:name,
      p_guest_phone:phone,
      p_guest_email:email || null,
      p_party_size:party,
      p_reservation_date:day,
      p_reservation_time:time,
      p_seating_preference:$('res-seating').value,
      p_occasion:$('res-occasion').value,
      p_special_requests:$('res-requests').value.trim() || null,
      p_loyalty_opt_in:$('res-loyalty').checked,
      p_marketing_opt_in:$('res-marketing').checked
    };
    bookingBusy = true;
    await busy($('booking-submit'), async function () {
      try {
        var data = await rpc('syren_create_reservation',body);
        renderSummary($('confirmation-summary'), {
          confirmation_code:data.confirmation_code,
          guest_name:name,
          reservation_date:data.reservation_date,
          reservation_time:data.reservation_time,
          party_size:data.party_size,
          seating_preference:body.p_seating_preference,
          occasion:body.p_occasion,
          special_requests:body.p_special_requests,
          status:data.status
        });
        $('lookup-code').value = data.confirmation_code;
        $('lookup-phone').value = phone;
        form.hidden = true;
        $('confirmation').hidden = false;
        $('confirmation-title').focus();
      } catch (err) {
        message('booking-message',err.message,'error');
      }
    });
    bookingBusy = false;
  });
  $('new-booking').addEventListener('click', function () {
    form.reset();
    $('lookup-code').value = '';
    $('lookup-phone').value = '';
    $('lookup-result').replaceChildren();
    updateTimes();
    $('confirmation').hidden = true;
    form.hidden = false;
    $('res-name').focus();
  });
  $('confirmation-check').addEventListener('click', function () {
    showTab('lookup',false);
    $('lookup-form').requestSubmit();
  });

  $('lookup-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    message('lookup-message','');
    $('lookup-result').replaceChildren();
    await busy($('lookup-submit'), async function () {
      try {
        var data = await rpc('syren_lookup_reservation', {
          p_confirmation_code:$('lookup-code').value.trim().toUpperCase(),
          p_guest_phone:$('lookup-phone').value.trim()
        });
        renderSummary($('lookup-result'),data.reservation);
      } catch (err) {
        message('lookup-message',err.message,'error');
      }
    });
  });

  function lockStaff() {
    staffSession++;
    staffPassword = null;
    staffRows = [];
    $('staff-list').replaceChildren();
    $('staff-password').value = '';
    $('staff-dashboard').hidden = true;
    $('staff-login-form').hidden = false;
    message('staff-message','');
  }
  window.addEventListener('pagehide',lockStaff);
  $('staff-lock').addEventListener('click',lockStaff);

  function handleStaffError(err) {
    if (err.authError) {
      lockStaff();
      message('staff-login-message',err.message,'error');
    } else {
      message(staffPassword ? 'staff-message' : 'staff-login-message',err.message,'error');
    }
  }

  async function loadStaff(password) {
    var session = ++staffSession;
    var data = await rpc('syren_staff_reservations',{p_password:password,p_action:'list'});
    if (session !== staffSession) return;
    staffPassword = password;
    staffRows = data.reservations || [];
    staffToday = data.today || clock().date;
    $('staff-password').value = '';
    message('staff-login-message','');
    message('staff-message','');
    $('staff-login-form').hidden = true;
    $('staff-dashboard').hidden = false;
    renderStaff();
  }

  $('staff-login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    message('staff-login-message','');
    var password = $('staff-password').value;
    await busy($('staff-login-submit'), async function () {
      try { await loadStaff(password); }
      catch (err) { handleStaffError(err); }
    });
  });
  $('staff-refresh').addEventListener('click', async function () {
    if (!staffPassword) return;
    await busy($('staff-refresh'), async function () {
      try { await loadStaff(staffPassword); }
      catch (err) { handleStaffError(err); }
    });
  });

  async function updateStaff(r, status, notes, card) {
    if (!staffPassword) return;
    var session = staffSession;
    var buttons = card.querySelectorAll('button');
    buttons.forEach(function (b) { b.disabled = true; });
    message('staff-message','');
    try {
      var data = await rpc('syren_staff_reservations', {
        p_password:staffPassword,
        p_action:'update_status',
        p_reservation_id:r.id,
        p_new_status:status,
        p_staff_notes:notes.value
      });
      if (session !== staffSession || !staffPassword) return;
      staffRows = staffRows.map(function (row) { return row.id === r.id ? data.reservation : row; });
      renderStaff();
      message('staff-message',r.confirmation_code + ' updated: ' + labels[data.reservation.status] + '.','success');
    } catch (err) {
      if (session === staffSession) handleStaffError(err);
    } finally {
      buttons.forEach(function (b) { b.disabled = false; });
    }
  }

  function renderStaff() {
    var list = $('staff-list');
    list.replaceChildren();
    var range = $('staff-range').value;
    var status = $('staff-filter-status').value;
    var search = $('staff-search').value.trim().toLowerCase();
    var rows = staffRows.filter(function (r) {
      if (range === 'upcoming' && r.reservation_date < staffToday) return false;
      if (range === 'today' && r.reservation_date !== staffToday) return false;
      if (range === 'recent' && r.reservation_date >= staffToday) return false;
      if (status && r.status !== status) return false;
      if (search && [r.guest_name,r.guest_phone,r.guest_email,r.confirmation_code].join(' ').toLowerCase().indexOf(search) < 0) return false;
      return true;
    });
    $('staff-count').textContent = rows.length + (rows.length === 1 ? ' reservation' : ' reservations');
    if (!rows.length) {
      list.appendChild(el('p','res-empty','No reservations match these filters.'));
      return;
    }
    rows.forEach(function (r) {
      var card = el('article','res-staff-card');
      var head = el('div','res-staff-head');
      var title = el('div');
      title.appendChild(el('p','res-when',dateLabel(r.reservation_date) + ' · ' + timeLabel(r.reservation_time)));
      title.appendChild(el('h3','',r.guest_name));
      head.appendChild(title);
      head.appendChild(badge(r.status));
      card.appendChild(head);
      card.appendChild(el('p','',r.party_size + (r.party_size === 1 ? ' guest' : ' guests') + ' · ' + (r.seating_preference || 'No Preference') + (r.occasion && r.occasion !== 'None' ? ' · ' + r.occasion : '') + ' · ' + r.confirmation_code));
      var contact = el('p');
      var tel = el('a','',r.guest_phone);
      tel.href = 'tel:' + (digits(r.guest_phone).length === 10 ? '+1' : '+') + digits(r.guest_phone);
      contact.appendChild(tel);
      if (r.guest_email) {
        contact.appendChild(document.createTextNode(' · '));
        var mail = el('a','',r.guest_email);
        mail.href = 'mailto:' + r.guest_email;
        contact.appendChild(mail);
      }
      card.appendChild(contact);
      if (r.special_requests) card.appendChild(el('p','res-request','Special requests: ' + r.special_requests));
      card.appendChild(el('p','res-hint','Rewards: ' + (r.loyalty_opt_in ? 'Yes' : 'No') + ' · Marketing: ' + (r.marketing_opt_in ? 'Yes' : 'No')));
      var label = el('label','res-notes-label','Staff notes');
      var notes = el('textarea');
      notes.id = 'notes-' + r.id;
      notes.rows = 2;
      notes.maxLength = 2000;
      notes.value = r.staff_notes || '';
      label.htmlFor = notes.id;
      card.appendChild(label);
      card.appendChild(notes);
      var actions = el('div','res-actions');
      [['confirmed','Confirm'],['seated','Seated'],['completed','Completed'],['canceled','Cancel'],['no_show','No Show']].forEach(function (a) {
        var b = el('button','res-small' + (a[0] === r.status ? ' active' : ''),a[1]);
        b.type = 'button';
        b.setAttribute('aria-label','Mark ' + r.confirmation_code + ' as ' + (a[0] === 'canceled' ? 'Canceled' : labels[a[0]]));
        b.setAttribute('aria-pressed',a[0] === r.status ? 'true' : 'false');
        b.addEventListener('click',function () { updateStaff(r,a[0],notes,card); });
        actions.appendChild(b);
      });
      var save = el('button','res-small','Save notes');
      save.type = 'button';
      save.addEventListener('click',function () { updateStaff(r,r.status,notes,card); });
      actions.appendChild(save);
      card.appendChild(actions);
      list.appendChild(card);
    });
  }
  ['staff-range','staff-filter-status'].forEach(function (id) { $(id).addEventListener('change',renderStaff); });
  $('staff-search').addEventListener('input',renderStaff);

  for (var n = 1; n <= 20; n++) {
    var option = el('option','',n + (n === 1 ? ' guest' : ' guests'));
    option.value = String(n);
    if (n === 2) option.selected = true;
    $('res-party').appendChild(option);
  }
  $('res-party').querySelector('option[value="2"]').defaultSelected = true;
  updateTimes();
  fromHash();
})();
