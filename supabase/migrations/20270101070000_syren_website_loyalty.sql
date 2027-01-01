-- Website loyalty profiles and verified access. Existing POS tables remain compatible.
create schema if not exists syren_loyalty_private;
revoke all on schema syren_loyalty_private from public, anon, authenticated;
grant usage on schema syren_loyalty_private to service_role;

create table public.syren_loyalty_profiles (
  customer_id uuid primary key references public.pos_customers(id) on delete cascade,
  first_name text check (first_name is null or length(first_name) <= 80),
  last_name text check (last_name is null or length(last_name) <= 80),
  email text,
  phone text,
  birthday_month smallint,
  birthday_day smallint,
  interests text[] not null default '{}',
  referral_source text,
  sms_opt_in boolean not null default false,
  email_opt_in boolean not null default false,
  consent_updated_at timestamptz,
  auth_user_id uuid unique references auth.users(id) on delete set null,
  signup_provider text not null default 'email_phone'
    check (signup_provider in ('email_phone','google','facebook','magic_link')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint syren_loyalty_birthday check (
    (birthday_month is null and birthday_day is null)
    or (
      birthday_month is not null and birthday_day is not null
      and birthday_month between 1 and 12
      and birthday_day >= 1
      and birthday_day <= case
        when birthday_month = 2 then 29
        when birthday_month in (4,6,9,11) then 30
        else 31 end
    )
  ),
  constraint syren_loyalty_interests check (
    interests <@ array['Pizza','Seafood & Dinner','Cocktails & Bar','Catering','Merch & Tees','Live Events']::text[]
  ),
  constraint syren_loyalty_referral check (
    referral_source is null or referral_source in
    ('Walk-in / Woods Hole','Ferry / Steamship Authority','Google','Facebook / Instagram','Friend / Local','Other')
  )
);

create table syren_loyalty_private.challenges (
  id uuid primary key,
  email text not null,
  code_hash text not null,
  attempts integer not null default 0,
  expires_at timestamptz not null default now() + interval '10 minutes',
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on syren_loyalty_private.challenges(email);

create table syren_loyalty_private.sessions (
  token_hash text primary key,
  email text not null,
  expires_at timestamptz not null default now() + interval '2 hours',
  created_at timestamptz not null default now()
);

create table syren_loyalty_private.requests (
  id bigint generated always as identity primary key,
  request_key text not null,
  created_at timestamptz not null default now()
);
create index on syren_loyalty_private.requests(request_key, created_at);

alter table public.syren_loyalty_profiles enable row level security;
alter table syren_loyalty_private.challenges enable row level security;
alter table syren_loyalty_private.sessions enable row level security;
alter table syren_loyalty_private.requests enable row level security;
revoke all on public.syren_loyalty_profiles from public, anon, authenticated;
grant all on public.syren_loyalty_profiles to service_role;
revoke all on all tables in schema syren_loyalty_private from public, anon, authenticated;
grant all on all tables in schema syren_loyalty_private to service_role;
revoke all on all sequences in schema syren_loyalty_private from public, anon, authenticated;

-- Called only by the syren-loyalty Edge Function after it verifies the caller.
-- Main writes are serialized to prevent conflicting phone/email/account links.
create or replace function public.syren_loyalty_service(p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  ident jsonb := coalesce(p_data->'identity','{}'::jsonb);
  d jsonb := coalesce(p_data->'profile','{}'::jsonb);
  em text;
  ph text;
  uid uuid;
  provider text;
  identifier text;
  c public.pos_customers;
  pr public.syren_loyalty_profiles;
  ch syren_loyalty_private.challenges;
  ses syren_loyalty_private.sessions;
  n integer;
  fn text;
  ln text;
  bm integer;
  bd integer;
  ints text[];
  ref text;
  sms boolean;
  mail boolean;
  k text;
begin
  perform pg_advisory_xact_lock(73419021);

  delete from syren_loyalty_private.requests where created_at < now() - interval '1 day';
  delete from syren_loyalty_private.challenges where expires_at < now() - interval '1 day';
  delete from syren_loyalty_private.sessions where expires_at < now();

  if p_action = 'start' then
    identifier := lower(btrim(coalesce(p_data->>'identifier','')));
    if p_data->>'purpose' = 'signup' or position('@' in identifier) > 0 then
      em := public.pos_otp_valid_email(identifier);
      if em is null or length(em) > 254 then
        return jsonb_build_object('error','Enter a valid email address.','status',400);
      end if;
    else
      ph := public.pos_norm_phone(identifier);
      if ph is null then
        return jsonb_build_object('error','Enter a valid email address or 10-digit US phone number.','status',400);
      end if;
      select * into c from public.pos_customers
        where phone in (ph, right(ph,10), substr(ph,2))
        order by (phone = ph) desc limit 1;
      em := public.pos_otp_valid_email(c.email);
    end if;

    select count(*) into n from syren_loyalty_private.requests
      where request_key = 'global' and created_at > now() - interval '1 hour';
    if n >= 300 then
      return jsonb_build_object('error','Too many requests. Please try again later.','status',429);
    end if;

    foreach k in array array_remove(array[
      'id:' || coalesce(ph,identifier),
      case when em is not null then 'id:' || em end,
      case when p_data->>'ip_hash' is not null then 'ip:' || (p_data->>'ip_hash') end
    ], null) loop
      select count(*) into n from syren_loyalty_private.requests
        where request_key = k and created_at > now() - interval '15 minutes';
      if n >= (case when k like 'ip:%' then 30 else 5 end) then
        return jsonb_build_object('error','Too many verification requests. Please wait 15 minutes and try again.','status',429);
      end if;
    end loop;

    insert into syren_loyalty_private.requests(request_key)
      select distinct x from unnest(array_remove(array[
        'global', 'id:' || coalesce(ph,identifier),
        case when em is not null then 'id:' || em end,
        case when p_data->>'ip_hash' is not null then 'ip:' || (p_data->>'ip_hash') end
      ],null)) x;

    if em is null then
      return jsonb_build_object('ok',true,'email',null);
    end if;

    if p_data->>'method' = 'code' then
      update syren_loyalty_private.challenges set consumed_at = now()
        where email = em and consumed_at is null;
      insert into syren_loyalty_private.challenges(id,email,code_hash)
        values ((p_data->>'challenge_id')::uuid, em, p_data->>'code_hash');
    end if;
    return jsonb_build_object('ok',true,'email',em);
  end if;

  if p_action = 'verify' then
    select * into ch from syren_loyalty_private.challenges
      where id = (p_data->>'challenge_id')::uuid for update;
    if not found or ch.consumed_at is not null or ch.expires_at <= now() or ch.attempts >= 5 then
      return jsonb_build_object('error','This code has expired or is no longer valid. Please request a new one.','status',400);
    end if;
    if ch.code_hash is distinct from p_data->>'code_hash' then
      update syren_loyalty_private.challenges set attempts = attempts + 1 where id = ch.id;
      return jsonb_build_object('error','That code is incorrect. Please try again.','status',400);
    end if;
    update syren_loyalty_private.challenges set consumed_at = now() where id = ch.id;
    insert into syren_loyalty_private.sessions(token_hash,email)
      values (p_data->>'token_hash',ch.email);
    return jsonb_build_object('ok',true,'email',ch.email);
  end if;

  if p_action = 'logout' then
    delete from syren_loyalty_private.sessions where token_hash = p_data->>'token_hash';
    return jsonb_build_object('ok',true);
  end if;

  if p_action not in ('account','save','complete') then
    return jsonb_build_object('error','Unknown action.','status',400);
  end if;

  if nullif(p_data->>'token_hash','') is not null then
    select * into ses from syren_loyalty_private.sessions
      where token_hash = p_data->>'token_hash' and expires_at > now();
    if not found then
      return jsonb_build_object('error','Your session expired. Please verify your email again.','status',401);
    end if;
    em := ses.email;
    provider := 'email_phone';
  else
    uid := nullif(ident->>'user_id','')::uuid;
    if uid is not null then
      select lower(u.email) into em from auth.users u
        where u.id = uid and u.email_confirmed_at is not null
          and coalesce(u.is_anonymous,false) = false;
      if ident ? 'session_id' and nullif(ident->>'session_id','') is not null then
        if not exists (
          select 1 from auth.sessions s where s.id = (ident->>'session_id')::uuid
          and s.user_id = uid and (s.not_after is null or s.not_after > now())
        ) then em := null; end if;
      else em := null;
      end if;
    end if;
    provider := coalesce(ident->>'provider','magic_link');
  end if;

  if em is null then
    return jsonb_build_object('error','Please sign in with a verified email address.','status',401);
  end if;
  if provider not in ('email_phone','google','facebook','magic_link') then
    provider := 'magic_link';
  end if;

  if uid is not null then
    select * into pr from public.syren_loyalty_profiles where auth_user_id = uid;
    if found then
      select * into c from public.pos_customers where id = pr.customer_id for update;
    end if;
  end if;
  if c.id is null then
    select * into c from public.pos_customers where lower(email) = em for update;
  end if;

  if c.id is not null then
    select * into pr from public.syren_loyalty_profiles where customer_id = c.id for update;
    if uid is not null and pr.auth_user_id is not null and pr.auth_user_id <> uid then
      return jsonb_build_object('error','This rewards account is linked to another sign-in. Please use your original sign-in method.','status',409);
    end if;
    if pr.customer_id is null then
      insert into public.syren_loyalty_profiles(customer_id,first_name,email,phone,auth_user_id,signup_provider)
      values(c.id,left(c.first_name,80),c.email,c.phone,uid,provider)
      on conflict (customer_id) do nothing;
    elsif uid is not null and pr.auth_user_id is null then
      update public.syren_loyalty_profiles set auth_user_id = uid, updated_at = now()
        where customer_id = c.id;
    end if;
  end if;

  -- A repeated signup must not overwrite an existing member's preferences.
  if p_action = 'save' or (p_action = 'complete' and c.id is null) or
     (p_action = 'complete' and c.id is not null and pr.customer_id is null) then
    fn := btrim(coalesce(d->>'first_name',''));
    ln := nullif(btrim(coalesce(d->>'last_name','')),'');
    ph := public.pos_norm_phone(d->>'phone');
    if length(fn) < 1 or length(fn) > 80 or length(coalesce(ln,'')) > 80 then
      return jsonb_build_object('error','Enter your first name (up to 80 characters).','status',400);
    end if;
    if ph is null then
      return jsonb_build_object('error','Enter a 10-digit US phone number.','status',400);
    end if;
    if c.id is not null and public.pos_norm_phone(c.phone) is distinct from ph then
      return jsonb_build_object('error','Your rewards account uses a different phone number. Please use the phone number on file or contact the restaurant to change it.','status',409);
    end if;
    if exists (
      select 1 from public.pos_customers x
      where x.phone in (ph,right(ph,10),substr(ph,2))
        and (c.id is null or x.id <> c.id)
    ) then
      return jsonb_build_object('error','This phone number is already associated with a rewards account. Use Check My Points with the email on that account, or contact the restaurant.','status',409);
    end if;

    bm := nullif(d->>'birthday_month','')::integer;
    bd := nullif(d->>'birthday_day','')::integer;
    if (bm is null) <> (bd is null) or
       (bm is not null and (bm < 1 or bm > 12)) then
      return jsonb_build_object('error','Choose both a valid birthday month and day, or leave both blank.','status',400);
    end if;
    if bm is not null then
      if bd < 1 or bd > (case when bm = 2 then 29 when bm in (4,6,9,11) then 30 else 31 end) then
        return jsonb_build_object('error','Choose a valid birthday.','status',400);
      end if;
    end if;

    if d ? 'interests' and jsonb_typeof(d->'interests') <> 'array' then
      return jsonb_build_object('error','Choose valid interests.','status',400);
    end if;
    select coalesce(array_agg(distinct value), '{}'::text[]) into ints
      from jsonb_array_elements_text(coalesce(d->'interests','[]'::jsonb));
    if not (ints <@ array['Pizza','Seafood & Dinner','Cocktails & Bar','Catering','Merch & Tees','Live Events']::text[]) then
      return jsonb_build_object('error','Choose valid interests.','status',400);
    end if;
    ref := nullif(d->>'referral_source','');
    if ref is not null and ref not in
      ('Walk-in / Woods Hole','Ferry / Steamship Authority','Google','Facebook / Instagram','Friend / Local','Other') then
      return jsonb_build_object('error','Choose a valid referral source.','status',400);
    end if;
    sms := coalesce((d->>'sms_opt_in')::boolean,false);
    mail := coalesce((d->>'email_opt_in')::boolean,false);

    if c.id is null then
      insert into public.pos_customers(phone,first_name,email,email_verified_at)
        values(ph,fn,em,now()) returning * into c;
    else
      if c.first_name is distinct from fn then
        update public.pos_customers set first_name = fn where id = c.id returning * into c;
      end if;
    end if;

    -- Conflict on a different linked auth user was checked above.
    insert into public.syren_loyalty_profiles as target
      (customer_id,first_name,last_name,email,phone,birthday_month,birthday_day,
       interests,referral_source,sms_opt_in,email_opt_in,consent_updated_at,auth_user_id,signup_provider)
    values
      (c.id,fn,ln,c.email,c.phone,bm,bd,ints,ref,sms,mail,now(),uid,provider)
    on conflict (customer_id) do update set
      first_name = excluded.first_name,
      last_name = excluded.last_name,
      email = excluded.email,
      phone = excluded.phone,
      birthday_month = excluded.birthday_month,
      birthday_day = excluded.birthday_day,
      interests = excluded.interests,
      referral_source = excluded.referral_source,
      consent_updated_at = case
        when target.consent_updated_at is null
          or target.sms_opt_in is distinct from excluded.sms_opt_in
          or target.email_opt_in is distinct from excluded.email_opt_in
        then now() else target.consent_updated_at end,
      sms_opt_in = excluded.sms_opt_in,
      email_opt_in = excluded.email_opt_in,
      auth_user_id = coalesce(target.auth_user_id,excluded.auth_user_id),
      updated_at = now();
  end if;

  if c.id is null then
    return jsonb_build_object('ok',true,'member',false,'email',em);
  end if;
  select * into pr from public.syren_loyalty_profiles where customer_id = c.id;
  return jsonb_build_object(
    'ok',true,'member',true,
    'customer',jsonb_build_object(
      'first_name',c.first_name,'email',c.email,'phone',c.phone,
      'points',c.points,'lifetime_points',c.lifetime_points
    ),
    'profile',to_jsonb(pr) - 'customer_id' - 'auth_user_id',
    'rewards',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',r.id,'name',r.name,'points',r.points,'kind',r.kind,'amount',r.amount,
        'unlocked',c.points >= r.points
      ) order by r.sort,r.name)
      from public.pos_rewards r where r.active = true
    ),'[]'::jsonb)
  );
end;
$function$;

revoke all on function public.syren_loyalty_service(text,jsonb) from public, anon, authenticated;
grant execute on function public.syren_loyalty_service(text,jsonb) to service_role;

insert into public.syren_loyalty_profiles
 (customer_id,first_name,email,phone,sms_opt_in,email_opt_in,signup_provider)
select id,first_name,email,phone,false,false,'email_phone'
from public.pos_customers
where phone in ('6032196574','+16032196574')
  and lower(email) = 'jimlumpkin@hotmail.com'
on conflict (customer_id) do nothing;
