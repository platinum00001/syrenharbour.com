-- Syren Harbour in-house reservations. Guest data is accessible only through controlled RPCs.
create table public.syren_reservations (
  id uuid primary key default gen_random_uuid(),
  confirmation_code text unique not null check (confirmation_code ~ '^SH-[A-Z0-9]{6}$'),
  guest_name text not null check (length(btrim(guest_name)) between 1 and 120),
  guest_email text,
  guest_phone text not null,
  party_size integer not null check (party_size between 1 and 20),
  reservation_date date not null,
  reservation_time text not null,
  seating_preference text default 'No Preference' check (seating_preference in ('No Preference','Indoor Dining','Harbor Patio','Bar')),
  occasion text check (occasion in ('None','Birthday','Anniversary','Date Night','Business','Group Celebration')),
  special_requests text,
  loyalty_opt_in boolean not null default false,
  marketing_opt_in boolean not null default false,
  status text not null default 'pending' check (status in ('pending','confirmed','seated','completed','canceled','no_show')),
  source text not null default 'website',
  staff_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.syren_reservations enable row level security;
revoke all on table public.syren_reservations from public, anon, authenticated;
grant all on table public.syren_reservations to service_role;

create index syren_reservations_date_time_status_idx on public.syren_reservations (reservation_date, reservation_time, status);
create index syren_reservations_confirmation_code_idx on public.syren_reservations (confirmation_code);

create trigger touch_updated_at before update on public.syren_reservations
for each row execute function syren_mop_private.touch_updated_at();

create schema if not exists syren_reservations_private;
revoke all on schema syren_reservations_private from public, anon, authenticated;

create table syren_reservations_private.requests (
  id bigint generated always as identity primary key,
  action text not null,
  request_key text not null,
  created_at timestamptz not null default now()
);
create index on syren_reservations_private.requests (action, request_key, created_at);
alter table syren_reservations_private.requests enable row level security;
revoke all on table syren_reservations_private.requests from public, anon, authenticated;

create function syren_reservations_private.normalize_phone(p_phone text)
returns text language sql immutable set search_path = public, extensions as $$
  select case
    when length(d) = 11 and left(d, 1) = '1' then right(d, 10)
    else d
  end
  from (select regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') as d) s;
$$;

create function syren_reservations_private.allow_request(p_action text, p_subject text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare
  h jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  c text;
  s text;
  client_limit integer;
  subject_limit integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('syren_reservations_limit:' || p_action, 0));
  delete from syren_reservations_private.requests where created_at < now() - interval '1 hour';
  c := coalesce(
    nullif(h ->> 'cf-connecting-ip', ''),
    nullif(trim(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1)), ''),
    'direct');
  c := 'client:' || encode(extensions.digest(c, 'sha256'), 'hex');
  s := 'subject:' || encode(extensions.digest(coalesce(p_subject, ''), 'sha256'), 'hex');
  client_limit := case when p_action = 'create' then 20 else 40 end;
  subject_limit := case when p_action = 'create' then 10 else 40 end;

  if (select count(*) from syren_reservations_private.requests
        where action = p_action and request_key = c and created_at > now() - interval '15 minutes') >= client_limit
     or (select count(*) from syren_reservations_private.requests
        where action = p_action and request_key = s and created_at > now() - interval '15 minutes') >= subject_limit
     or (select count(*) from syren_reservations_private.requests where action = p_action) >= 1500
  then
    return false;
  end if;

  insert into syren_reservations_private.requests(action, request_key)
  values (p_action, c), (p_action, s);
  return true;
end;
$$;

create function public.syren_create_reservation(
  p_guest_name text,
  p_guest_phone text,
  p_guest_email text,
  p_party_size int,
  p_reservation_date date,
  p_reservation_time text,
  p_seating_preference text default 'No Preference',
  p_occasion text default null,
  p_special_requests text default null,
  p_loyalty_opt_in boolean default false,
  p_marketing_opt_in boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_name text := btrim(coalesce(p_guest_name, ''));
  v_phone text;
  v_email text := nullif(lower(btrim(coalesce(p_guest_email, ''))), '');
  v_customer_email text;
  v_time text;
  v_parts text[];
  v_hour integer;
  v_minute integer;
  v_seating text := coalesce(nullif(btrim(p_seating_preference), ''), 'No Preference');
  v_occasion text := nullif(btrim(p_occasion), '');
  v_requests text := nullif(btrim(p_special_requests), '');
  v_now timestamp := now() at time zone 'America/New_York';
  v_code text;
  v_alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  v_byte integer;
  v_constraint text;
  r public.syren_reservations;
  c public.pos_customers;
  v_new_customer boolean := false;
  v_first text;
  v_last text;
begin
  if not syren_reservations_private.allow_request('create', syren_reservations_private.normalize_phone(p_guest_phone)) then
    return jsonb_build_object('ok', false, 'error', 'Too many requests. Please try again in 15 minutes or call 508-801-5444.');
  end if;
  if length(v_name) < 1 or length(v_name) > 120 then
    return jsonb_build_object('ok', false, 'error', 'Enter your name (up to 120 characters).');
  end if;
  v_phone := syren_reservations_private.normalize_phone(p_guest_phone);
  if p_guest_phone is null or length(p_guest_phone) > 40
     or p_guest_phone !~ '^[+0-9().[:space:]-]+$'
     or length(regexp_replace(coalesce(p_guest_phone, ''), '[^0-9]', '', 'g')) < 10
     or length(v_phone) > 15 then
    return jsonb_build_object('ok', false, 'error', 'Enter a valid phone number with at least 10 digits.');
  end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    return jsonb_build_object('ok', false, 'error', 'Enter a valid email address or leave it blank.');
  end if;
  if p_party_size is null or p_party_size < 1 or p_party_size > 20 then
    return jsonb_build_object('ok', false, 'error', 'Party size must be between 1 and 20. For larger parties, call 508-801-5444.');
  end if;
  if p_reservation_date is null or not isfinite(p_reservation_date) or p_reservation_date < v_now::date then
    return jsonb_build_object('ok', false, 'error', 'Choose today or a future date.');
  end if;

  v_parts := regexp_match(upper(btrim(coalesce(p_reservation_time, ''))), '^([0-9]{1,2}):([0-9]{2})[[:space:]]*(AM|PM)?$');
  if v_parts is null then
    return jsonb_build_object('ok', false, 'error', 'Choose a valid reservation time.');
  end if;
  v_hour := v_parts[1]::integer;
  v_minute := v_parts[2]::integer;
  if v_minute > 59 or
     (v_parts[3] is null and v_hour > 23) or
     (v_parts[3] is not null and (v_hour < 1 or v_hour > 12)) then
    return jsonb_build_object('ok', false, 'error', 'Choose a valid reservation time.');
  end if;
  if v_parts[3] = 'AM' and v_hour = 12 then v_hour := 0;
  elsif v_parts[3] = 'PM' and v_hour <> 12 then v_hour := v_hour + 12;
  end if;
  v_time := lpad(v_hour::text, 2, '0') || ':' || lpad(v_minute::text, 2, '0');

  if p_reservation_date + v_time::time <= v_now then
    return jsonb_build_object('ok', false, 'error', 'That time has already passed. Choose a later time.');
  end if;
  if v_seating not in ('No Preference','Indoor Dining','Harbor Patio','Bar') then
    return jsonb_build_object('ok', false, 'error', 'Choose a valid seating preference.');
  end if;
  if v_occasion is not null and v_occasion not in ('None','Birthday','Anniversary','Date Night','Business','Group Celebration') then
    return jsonb_build_object('ok', false, 'error', 'Choose a valid occasion.');
  end if;
  if length(coalesce(v_requests, '')) > 1000 then
    return jsonb_build_object('ok', false, 'error', 'Special requests must be 1,000 characters or fewer.');
  end if;

  loop
    v_code := '';
    while length(v_code) < 6 loop
      v_byte := get_byte(extensions.gen_random_bytes(1), 0);
      -- 252 = 7 * 36; discard the remainder to avoid modulo bias.
      if v_byte < 252 then
        v_code := v_code || substr(v_alphabet, (v_byte % 36) + 1, 1);
      end if;
    end loop;
    v_code := 'SH-' || v_code;
    begin
      insert into public.syren_reservations (
        confirmation_code, guest_name, guest_email, guest_phone, party_size,
        reservation_date, reservation_time, seating_preference, occasion,
        special_requests, loyalty_opt_in, marketing_opt_in
      ) values (
        v_code, v_name, v_email, v_phone, p_party_size,
        p_reservation_date, v_time, v_seating, v_occasion,
        v_requests, coalesce(p_loyalty_opt_in, false), coalesce(p_marketing_opt_in, false)
      ) returning * into r;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint is distinct from 'syren_reservations_confirmation_code_key'
         and v_constraint is distinct from 'syren_reservations_pkey' then
        raise;
      end if;
    end;
  end loop;

  -- The existing POS and loyalty system use 10-digit US phone numbers.
  if coalesce(p_loyalty_opt_in, false) and length(v_phone) = 10 then
    begin
      perform pg_advisory_xact_lock(73419021);
      v_first := left(split_part(v_name, ' ', 1), 80);
      if v_first = '' then v_first := left(v_name, 80); end if;
      v_last := case when position(' ' in v_name) > 0
        then left(nullif(btrim(substr(v_name, position(' ' in v_name) + 1)), ''), 80)
        else null end;

      -- Reuse legacy phone formats without modifying those records.
      select * into c from public.pos_customers x
      where syren_reservations_private.normalize_phone(x.phone) = v_phone
      order by (x.phone = v_phone) desc, x.created_at
      limit 1;

      if c.id is null then
        v_customer_email := v_email;
        if v_customer_email is not null and exists (
          select 1 from public.pos_customers x where lower(x.email) = v_customer_email
        ) then
          -- Keep a different customer's unique email untouched and don't link accounts by unverified email.
          v_customer_email := null;
        end if;
        begin
          insert into public.pos_customers(phone, first_name, email)
          values (v_phone, v_first, v_customer_email)
          on conflict (phone) do nothing
          returning * into c;
        exception when unique_violation then
          insert into public.pos_customers(phone, first_name, email)
          values (v_phone, v_first, null)
          on conflict (phone) do nothing
          returning * into c;
        end;
        v_new_customer := c.id is not null;
        if c.id is null then
          select * into c from public.pos_customers x where x.phone = v_phone;
        end if;
      end if;

      if c.id is not null then
        if v_new_customer then
          insert into public.syren_loyalty_profiles (
            customer_id, first_name, last_name, email, phone,
            sms_opt_in, email_opt_in, consent_updated_at, signup_provider
          ) values (
            c.id, v_first, v_last, c.email, c.phone,
            coalesce(p_marketing_opt_in, false),
            coalesce(p_marketing_opt_in, false) and c.email is not null,
            now(), 'email_phone'
          ) on conflict (customer_id) do nothing;
        else
          -- A reservation does not verify identity. Add a missing profile using
          -- the existing customer's own details, without changing consent.
          insert into public.syren_loyalty_profiles (customer_id, first_name, email, phone, signup_provider)
          values (c.id, left(c.first_name, 80), c.email, c.phone, 'email_phone')
          on conflict (customer_id) do nothing;
        end if;
      end if;
    exception when others then
      -- Preserve the reservation even if loyalty enrollment fails.
      raise warning 'Syren reservation loyalty enrollment failed (SQLSTATE %)', sqlstate;
    end;
  end if;

  return jsonb_build_object(
    'ok', true,
    'confirmation_code', r.confirmation_code,
    'reservation_date', r.reservation_date,
    'reservation_time', r.reservation_time,
    'party_size', r.party_size,
    'status', r.status
  );
end;
$$;

create function public.syren_lookup_reservation(p_confirmation_code text, p_guest_phone text)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r public.syren_reservations;
  v_phone text := syren_reservations_private.normalize_phone(p_guest_phone);
  v_code text := upper(btrim(coalesce(p_confirmation_code, '')));
begin
  if not syren_reservations_private.allow_request('lookup', syren_reservations_private.normalize_phone(p_guest_phone)) then
    return jsonb_build_object('ok', false, 'error', 'Too many requests. Please try again in 15 minutes or call 508-801-5444.');
  end if;

  if length(v_phone) >= 10 and length(v_phone) <= 15 and v_code ~ '^SH-[A-Z0-9]{6}$' then
    select * into r from public.syren_reservations x
    where x.confirmation_code = v_code
      and syren_reservations_private.normalize_phone(x.guest_phone) = v_phone;
  end if;

  if r.id is null then
    return jsonb_build_object('ok', false, 'error', 'No reservation matches that confirmation code and phone number.');
  end if;

  return jsonb_build_object('ok', true, 'reservation', jsonb_build_object(
    'confirmation_code', r.confirmation_code,
    'guest_name', r.guest_name,
    'party_size', r.party_size,
    'reservation_date', r.reservation_date,
    'reservation_time', r.reservation_time,
    'seating_preference', r.seating_preference,
    'occasion', r.occasion,
    'special_requests', r.special_requests,
    'status', r.status
  ));
end;
$$;

create function public.syren_staff_reservations(
  p_password text,
  p_action text default 'list',
  p_reservation_id uuid default null,
  p_new_status text default null,
  p_staff_notes text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_hash text;
  v_headers jsonb;
  v_client text;
  v_failed integer;
  v_start timestamptz;
  v_today date := (now() at time zone 'America/New_York')::date;
  r public.syren_reservations;
begin
  -- Same credentials and shared rate-limit counters as syren_employee_portal_login.
  v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  v_client := coalesce(
    nullif(v_headers ->> 'cf-connecting-ip', ''),
    nullif(trim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), ''),
    'direct'
  );
  v_client := encode(extensions.digest(v_client, 'sha256'), 'hex');

  perform pg_advisory_xact_lock(hashtextextended('syren_employee_login:' || v_client, 0));
  delete from syren_mop_private.login_attempts where window_started_at < now() - interval '15 minutes';

  select a.failed_count, a.window_started_at into v_failed, v_start
  from syren_mop_private.login_attempts a where a.client_key = v_client;

  if coalesce(v_failed, 0) >= 10 then
    return jsonb_build_object('ok', false, 'auth_error', true, 'error', 'Too many login attempts. Please try again in 15 minutes.');
  end if;

  select c.value_hash into v_hash from public.syren_employee_config c where c.key = 'employee_password';

  if p_password is null or v_hash is null or octet_length(p_password) > 72 then
    insert into syren_mop_private.login_attempts(client_key, failed_count) values (v_client, 1)
    on conflict (client_key) do update set failed_count = syren_mop_private.login_attempts.failed_count + 1;
    return jsonb_build_object('ok', false, 'auth_error', true, 'error', 'Invalid employee password');
  end if;

  if extensions.crypt(p_password, v_hash) is distinct from v_hash then
    insert into syren_mop_private.login_attempts(client_key, failed_count) values (v_client, 1)
    on conflict (client_key) do update set failed_count = syren_mop_private.login_attempts.failed_count + 1;
    return jsonb_build_object('ok', false, 'auth_error', true, 'error', 'Invalid employee password');
  end if;

  delete from syren_mop_private.login_attempts where client_key = v_client;

  if p_action = 'list' then
    return jsonb_build_object('ok', true, 'today', v_today, 'reservations', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.reservation_date, x.reservation_time, x.created_at)
      from public.syren_reservations x
      where x.reservation_date >= v_today - 30
    ), '[]'::jsonb));
  elsif p_action = 'update_status' then
    if p_reservation_id is null then
      return jsonb_build_object('ok', false, 'error', 'Choose a reservation to update.');
    end if;
    if p_new_status is null or p_new_status not in ('pending','confirmed','seated','completed','canceled','no_show') then
      return jsonb_build_object('ok', false, 'error', 'Choose a valid reservation status.');
    end if;
    if length(coalesce(p_staff_notes, '')) > 2000 then
      return jsonb_build_object('ok', false, 'error', 'Staff notes must be 2,000 characters or fewer.');
    end if;
    update public.syren_reservations x
    set status = p_new_status,
        staff_notes = case when p_staff_notes is null then x.staff_notes else nullif(btrim(p_staff_notes), '') end,
        updated_at = now()
    where x.id = p_reservation_id
    returning * into r;
    if r.id is null then
      return jsonb_build_object('ok', false, 'error', 'Reservation not found.');
    end if;
    return jsonb_build_object('ok', true, 'reservation', to_jsonb(r));
  end if;

  return jsonb_build_object('ok', false, 'error', 'Unknown action.');
end;
$$;

revoke all on all functions in schema syren_reservations_private from public, anon, authenticated;
revoke all on all sequences in schema syren_reservations_private from public, anon, authenticated;

revoke all on function public.syren_create_reservation(text,text,text,int,date,text,text,text,text,boolean,boolean) from public, anon, authenticated;
revoke all on function public.syren_lookup_reservation(text,text) from public, anon, authenticated;
revoke all on function public.syren_staff_reservations(text,text,uuid,text,text) from public, anon, authenticated;
grant execute on function public.syren_create_reservation(text,text,text,int,date,text,text,text,text,boolean,boolean) to anon, authenticated;
grant execute on function public.syren_lookup_reservation(text,text) to anon, authenticated;
grant execute on function public.syren_staff_reservations(text,text,uuid,text,text) to anon, authenticated;

notify pgrst, 'reload schema';
