-- SQL 16. AI Messaging → Business Settings: a store sells products, services, or both. For services: the list of
-- services, opening hours, and bookings the AI agent takes in the chat (and changes or cancels by the store's rules).
-- Safe to run again. Run after SQL 15.
--
-- Times are Bangladesh time. A booking is checked on the server as it is made: inside opening hours, not in the past,
-- and never more bookings at one time than the service allows, also when two customers ask at the same moment.

alter table public.ai_settings add column if not exists business jsonb;

create table if not exists public.ai_services (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  name text not null check (length(btrim(name)) between 1 and 120),
  description text check (length(description) <= 1000),
  duration_minutes integer not null default 60 check (duration_minutes between 5 and 1440),
  price numeric(12, 2) check (price is null or price >= 0),
  capacity integer not null default 1 check (capacity between 1 and 500),
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_services_merchant_idx on public.ai_services (merchant_id, sort, created_at);

create table if not exists public.ai_bookings (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  number integer not null,
  service_id uuid references public.ai_services(id) on delete set null,
  service_name text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  customer_name text not null check (length(customer_name) between 1 and 120),
  customer_phone text check (length(customer_phone) <= 30),
  note text check (length(note) <= 500),
  status text not null default 'PENDING' check (status in ('PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW')),
  source text not null default 'STAFF' check (source in ('AI', 'STAFF')),
  conversation_id uuid references public.inbox_conversations(id) on delete set null,
  idempotency_key text,
  cancel_reason text check (length(cancel_reason) <= 300),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (merchant_id, number),
  check (ends_at > starts_at)
);
create unique index if not exists ai_bookings_key_idx on public.ai_bookings (merchant_id, idempotency_key) where idempotency_key is not null;
create index if not exists ai_bookings_when_idx on public.ai_bookings (merchant_id, starts_at);
create index if not exists ai_bookings_conversation_idx on public.ai_bookings (conversation_id) where conversation_id is not null;

create table if not exists public.ai_booking_events (
  id bigint generated always as identity primary key,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  booking_id uuid not null references public.ai_bookings(id) on delete cascade,
  action text not null check (action in ('CREATED', 'CONFIRMED', 'RESCHEDULED', 'CANCELLED', 'COMPLETED', 'NO_SHOW', 'EDITED')),
  detail text check (length(detail) <= 500),
  actor uuid references public.profiles(id) on delete set null,
  by_ai boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists ai_booking_events_booking_idx on public.ai_booking_events (booking_id, id);

do $$
declare t text;
begin
  foreach t in array array['ai_services', 'ai_bookings', 'ai_booking_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format($p$create policy tenant_isolation on public.%I as restrictive for all to public
      using (merchant_id = (select public.current_merchant_id()))
      with check (merchant_id = (select public.current_merchant_id()) and not (select public._support_read_only()))$p$, t);
    execute format('drop policy if exists app_owner_all on public.%I', t);
    execute format('create policy app_owner_all on public.%I for all to app_owner using (true) with check (true)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- the business's own settings
create or replace function public._ai_business()
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('type', 'PRODUCT', 'hours', '{}'::jsonb, 'slot_minutes', 30, 'notice_minutes', 60, 'days_ahead', 30,
           'auto_confirm', false, 'allow_cancel', true, 'allow_reschedule', true, 'change_notice_hours', 2, 'note', null, 'contact', '{}'::jsonb)
      || coalesce((select s.business from public.ai_settings s where s.merchant_id = public.current_merchant_id() limit 1), '{}'::jsonb)
$$;

-- "10:00" → minutes of the day; null when it is not a time.
create or replace function public._ai_hhmm(p text)
returns integer
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when p ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then split_part(p, ':', 1)::int * 60 + split_part(p, ':', 2)::int
              when p = '24:00' then 1440 end
$$;

-- The day of the week as the opening hours name it ("sat" … "fri").
create or replace function public._ai_dow(p timestamp)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case extract(dow from p)::int when 0 then 'sun' when 1 then 'mon' when 2 then 'tue' when 3 then 'wed' when 4 then 'thu' when 5 then 'fri' else 'sat' end
$$;

-- Why a service cannot be booked at a time (null: it can). p_except: the booking being moved.
create or replace function public._ai_slot_problem(p_service uuid, p_start timestamptz, p_except uuid default null, p_staff boolean default false)
returns text
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  b jsonb := public._ai_business();
  s public.ai_services;
  v_local timestamp := p_start at time zone 'Asia/Dhaka';
  v_day text := public._ai_dow(v_local);
  v_open integer;
  v_close integer;
  v_min integer := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;
  v_taken integer;
begin
  select * into s from public.ai_services where id = p_service;
  if not found or not s.active then
    return 'NO_SERVICE';
  end if;
  if p_start is null then
    return 'NO_TIME';
  end if;
  if p_start < now() then
    return 'PAST';
  end if;
  -- The team may book at short notice and far ahead; the AI keeps to the store's rules.
  if not p_staff then
    if p_start < now() + make_interval(mins => coalesce((b ->> 'notice_minutes')::int, 60)) then
      return 'TOO_SOON';
    end if;
    if p_start > now() + make_interval(days => coalesce((b ->> 'days_ahead')::int, 30)) then
      return 'TOO_FAR';
    end if;
  end if;
  v_open := public._ai_hhmm(b -> 'hours' -> v_day ->> 0);
  v_close := public._ai_hhmm(b -> 'hours' -> v_day ->> 1);
  if v_open is null or v_close is null or v_min < v_open or v_min + s.duration_minutes > v_close then
    return 'CLOSED';
  end if;
  select count(*) into v_taken from public.ai_bookings k
  where k.service_id = s.id and k.status in ('PENDING', 'CONFIRMED') and k.id is distinct from p_except
    and k.starts_at < p_start + make_interval(mins => s.duration_minutes) and k.ends_at > p_start;
  if v_taken >= s.capacity then
    return 'FULL';
  end if;
  return null;
end;
$$;

-- The free start times of a service on a day (Bangladesh time, "HH:MM").
create or replace function public._ai_slots(p_service uuid, p_day date, p_staff boolean default false)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  b jsonb := public._ai_business();
  v_day text := public._ai_dow(p_day::timestamp);
  v_open integer := public._ai_hhmm(b -> 'hours' -> v_day ->> 0);
  v_close integer := public._ai_hhmm(b -> 'hours' -> v_day ->> 1);
  v_step integer := least(greatest(coalesce((b ->> 'slot_minutes')::int, 30), 5), 240);
  s public.ai_services;
  v_free jsonb := '[]'::jsonb;
  m integer;
  t timestamptz;
begin
  select * into s from public.ai_services where id = p_service and active;
  if not found then
    return jsonb_build_object('day', p_day, 'free', '[]'::jsonb, 'reason', 'NO_SERVICE');
  end if;
  if v_open is null or v_close is null then
    return jsonb_build_object('day', p_day, 'free', '[]'::jsonb, 'reason', 'CLOSED', 'service', s.name);
  end if;
  m := v_open;
  while m + s.duration_minutes <= v_close loop
    t := (p_day::timestamp + make_interval(mins => m)) at time zone 'Asia/Dhaka';
    if public._ai_slot_problem(s.id, t, null, p_staff) is null then
      v_free := v_free || to_jsonb(lpad((m / 60)::text, 2, '0') || ':' || lpad((m % 60)::text, 2, '0'));
    end if;
    m := m + v_step;
  end loop;
  return jsonb_build_object('day', p_day, 'service', s.name, 'minutes', s.duration_minutes, 'open', b -> 'hours' -> v_day, 'free', v_free,
    'reason', case when jsonb_array_length(v_free) = 0 then 'FULL' end);
end;
$$;

create or replace function public._ai_booking_json(k public.ai_bookings)
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id', k.id, 'number', k.number, 'service_id', k.service_id, 'service', k.service_name,
    'starts_at', k.starts_at, 'ends_at', k.ends_at,
    'day', to_char(k.starts_at at time zone 'Asia/Dhaka', 'YYYY-MM-DD'), 'time', to_char(k.starts_at at time zone 'Asia/Dhaka', 'HH24:MI'),
    'customer_name', k.customer_name, 'customer_phone', k.customer_phone, 'note', k.note, 'status', k.status, 'source', k.source,
    'conversation_id', k.conversation_id, 'cancel_reason', k.cancel_reason, 'created_at', k.created_at)
$$;

-- Makes a booking. One at a time per service, so two people cannot take the last place together.
create or replace function public._ai_booking_make(p_service uuid, p_start timestamptz, p_name text, p_phone text, p_note text, p_source text,
  p_conversation uuid, p_key text, p_status text)
returns public.ai_bookings
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  s public.ai_services;
  k public.ai_bookings;
  v_problem text;
begin
  if p_key is not null then
    select * into k from public.ai_bookings where idempotency_key = p_key;
    if found then
      return k;
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai-booking:' || public.current_merchant_id()::text, 0));
  if p_key is not null then
    select * into k from public.ai_bookings where idempotency_key = p_key;
    if found then
      return k;
    end if;
  end if;
  v_problem := public._ai_slot_problem(p_service, p_start, null, p_source = 'STAFF');
  if v_problem is not null then
    raise exception 'SLOT: %', v_problem using errcode = 'P0001';
  end if;
  select * into s from public.ai_services where id = p_service;
  insert into public.ai_bookings (number, service_id, service_name, starts_at, ends_at, customer_name, customer_phone, note, status, source,
    conversation_id, idempotency_key, created_by)
  values (coalesce((select max(number) from public.ai_bookings), 1000) + 1, s.id, s.name, p_start, p_start + make_interval(mins => s.duration_minutes),
    left(btrim(p_name), 120), nullif(left(btrim(coalesce(p_phone, '')), 30), ''), nullif(left(btrim(coalesce(p_note, '')), 500), ''), p_status, p_source,
    p_conversation, p_key, case when p_source = 'STAFF' then (select id from public.profiles where id = auth.uid()) end)
  returning * into k;
  insert into public.ai_booking_events (booking_id, action, detail, actor, by_ai)
  values (k.id, 'CREATED', format('%s on %s', s.name, to_char(p_start at time zone 'Asia/Dhaka', 'DD Mon YYYY HH24:MI')), k.created_by, p_source = 'AI');
  return k;
end;
$$;

-- ---------------------------------------------------------------- the team's screens
create or replace function public.ai_business_view()
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return jsonb_build_object(
    'can_manage', public.has_permission('inbox.manage'),
    'can_book', public.has_permission('inbox.reply'),
    'business', public._ai_business(),
    'shop_name', (select name from public.merchants where id = public.current_merchant_id()),
    'services', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'description', s.description, 'duration_minutes', s.duration_minutes,
        'price', s.price, 'capacity', s.capacity, 'active', s.active,
        'upcoming', (select count(*) from public.ai_bookings k where k.service_id = s.id and k.status in ('PENDING', 'CONFIRMED') and k.starts_at >= now()))
        order by s.sort, s.created_at) from public.ai_services s), '[]'::jsonb),
    'counts', (select jsonb_build_object(
        'pending', count(*) filter (where status = 'PENDING' and starts_at >= now()),
        'today', count(*) filter (where status in ('PENDING', 'CONFIRMED') and (starts_at at time zone 'Asia/Dhaka')::date = (now() at time zone 'Asia/Dhaka')::date),
        'upcoming', count(*) filter (where status in ('PENDING', 'CONFIRMED') and starts_at >= now()))
      from public.ai_bookings));
end;
$$;

create or replace function public.ai_business_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_type text := upper(coalesce(p ->> 'type', 'PRODUCT'));
  v_hours jsonb := '{}'::jsonb;
  d text;
  v_new jsonb;
  v_int integer;
begin
  perform public.require_permission('inbox.manage');
  if v_type not in ('PRODUCT', 'SERVICE', 'BOTH') then
    raise exception 'VALIDATION: choose what the business sells' using errcode = '22023';
  end if;
  foreach d in array array['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] loop
    if jsonb_typeof(p -> 'hours' -> d) = 'array' then
      if public._ai_hhmm(p -> 'hours' -> d ->> 0) is null or public._ai_hhmm(p -> 'hours' -> d ->> 1) is null
         or public._ai_hhmm(p -> 'hours' -> d ->> 0) >= public._ai_hhmm(p -> 'hours' -> d ->> 1) then
        raise exception 'VALIDATION: the opening hours for % need an opening time before the closing time', initcap(d) using errcode = '22023';
      end if;
      v_hours := v_hours || jsonb_build_object(d, jsonb_build_array(p -> 'hours' -> d ->> 0, p -> 'hours' -> d ->> 1));
    end if;
  end loop;
  if v_type <> 'PRODUCT' and v_hours = '{}'::jsonb then
    raise exception 'VALIDATION: set the opening hours for at least one day, so bookings have a time to go in' using errcode = '22023';
  end if;
  v_new := jsonb_build_object('type', v_type, 'hours', v_hours,
    'auto_confirm', coalesce((p ->> 'auto_confirm')::boolean, false),
    'allow_cancel', coalesce((p ->> 'allow_cancel')::boolean, true),
    'allow_reschedule', coalesce((p ->> 'allow_reschedule')::boolean, true),
    'note', nullif(left(btrim(coalesce(p ->> 'note', '')), 500), ''),
    -- How customers reach the business: told to a customer who asks.
    'contact', jsonb_strip_nulls(jsonb_build_object(
      'website', nullif(left(btrim(coalesce(p -> 'contact' ->> 'website', '')), 200), ''),
      'phone', nullif(left(btrim(coalesce(p -> 'contact' ->> 'phone', '')), 40), ''),
      'email', nullif(left(btrim(coalesce(p -> 'contact' ->> 'email', '')), 120), ''),
      'address', nullif(left(btrim(coalesce(p -> 'contact' ->> 'address', '')), 300), ''))));
  if (v_new -> 'contact' ->> 'website') is not null and (v_new -> 'contact' ->> 'website') !~* '^https?://[^\s]+\.[^\s]+$' then
    raise exception 'VALIDATION: write the website with https:// in front' using errcode = '22023';
  end if;
  if (v_new -> 'contact' ->> 'email') is not null and (v_new -> 'contact' ->> 'email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'VALIDATION: that e-mail address does not look right' using errcode = '22023';
  end if;
  v_int := case when (p ->> 'slot_minutes') ~ '^[0-9]{1,3}$' then (p ->> 'slot_minutes')::int else 30 end;
  v_new := v_new || jsonb_build_object('slot_minutes', least(greatest(v_int, 5), 240));
  v_int := case when (p ->> 'notice_minutes') ~ '^[0-9]{1,5}$' then (p ->> 'notice_minutes')::int else 60 end;
  v_new := v_new || jsonb_build_object('notice_minutes', least(greatest(v_int, 0), 10080));
  v_int := case when (p ->> 'days_ahead') ~ '^[0-9]{1,3}$' then (p ->> 'days_ahead')::int else 30 end;
  v_new := v_new || jsonb_build_object('days_ahead', least(greatest(v_int, 1), 365));
  v_int := case when (p ->> 'change_notice_hours') ~ '^[0-9]{1,3}$' then (p ->> 'change_notice_hours')::int else 2 end;
  v_new := v_new || jsonb_build_object('change_notice_hours', least(greatest(v_int, 0), 720));
  insert into public.ai_settings (business) values (v_new)
  on conflict (merchant_id) do update set business = excluded.business, updated_at = now();
  return public._ai_business();
end;
$$;

create or replace function public.ai_service_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_minutes integer := case when (p ->> 'duration_minutes') ~ '^[0-9]{1,4}$' then (p ->> 'duration_minutes')::int end;
  v_price numeric := case when (p ->> 'price') ~ '^[0-9]+(\.[0-9]{1,2})?$' then (p ->> 'price')::numeric end;
  v_capacity integer := case when (p ->> 'capacity') ~ '^[0-9]{1,3}$' then (p ->> 'capacity')::int else 1 end;
begin
  perform public.require_permission('inbox.manage');
  if length(v_name) not between 1 and 120 then
    raise exception 'VALIDATION: give the service a name' using errcode = '22023';
  end if;
  if v_minutes is null or v_minutes not between 5 and 1440 then
    raise exception 'VALIDATION: how long it takes is between 5 minutes and 24 hours' using errcode = '22023';
  end if;
  if v_capacity not between 1 and 500 then
    raise exception 'VALIDATION: how many at the same time is between 1 and 500' using errcode = '22023';
  end if;
  if exists (select 1 from public.ai_services where lower(name) = lower(v_name) and id is distinct from v_id) then
    raise exception 'VALIDATION: another service already has this name' using errcode = '22023';
  end if;
  if v_id is null then
    if (select count(*) from public.ai_services) >= 100 then
      raise exception 'VALIDATION: a store can keep up to 100 services' using errcode = '22023';
    end if;
    insert into public.ai_services (name, description, duration_minutes, price, capacity, active, sort)
    values (v_name, nullif(left(btrim(coalesce(p ->> 'description', '')), 1000), ''), v_minutes, v_price, v_capacity, coalesce((p ->> 'active')::boolean, true),
      coalesce((select max(sort) from public.ai_services), 0) + 1) returning id into v_id;
  else
    update public.ai_services set name = v_name, description = nullif(left(btrim(coalesce(p ->> 'description', '')), 1000), ''), duration_minutes = v_minutes,
      price = v_price, capacity = v_capacity, active = coalesce((p ->> 'active')::boolean, active), updated_at = now() where id = v_id;
    if not found then
      raise exception 'NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;
  return jsonb_build_object('id', v_id);
end;
$$;

-- A service with bookings is switched off, not deleted, so its bookings keep their record.
create or replace function public.ai_service_delete(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.manage');
  if exists (select 1 from public.ai_bookings where service_id = p_id) then
    update public.ai_services set active = false, updated_at = now() where id = p_id;
    return jsonb_build_object('deleted', false, 'switched_off', true);
  end if;
  delete from public.ai_services where id = p_id;
  return jsonb_build_object('deleted', true);
end;
$$;

create or replace function public.ai_slots(p_service uuid, p_day date)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return public._ai_slots(p_service, p_day, true);
end;
$$;

create or replace function public.ai_bookings_list(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_status text := nullif(upper(p ->> 'status'), '');
  v_when text := coalesce(nullif(upper(p ->> 'when'), ''), 'UPCOMING');
  v_q text := nullif(btrim(p ->> 'q'), '');
  v_service uuid := nullif(p ->> 'service_id', '')::uuid;
  v_limit integer := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
  v_offset integer := greatest(coalesce((p ->> 'offset')::int, 0), 0);
  v_today date := (now() at time zone 'Asia/Dhaka')::date;
begin
  perform public.require_permission('inbox.view');
  return (
    with base as (
      select k.* from public.ai_bookings k
      where (v_service is null or k.service_id = v_service)
        and (v_q is null or k.customer_name ilike '%' || v_q || '%' or k.customer_phone ilike '%' || v_q || '%' or k.number::text = v_q)
        and (v_when = 'ALL' or (v_when = 'TODAY' and (k.starts_at at time zone 'Asia/Dhaka')::date = v_today)
             or (v_when = 'UPCOMING' and k.starts_at >= now() - interval '2 hours') or (v_when = 'PAST' and k.starts_at < now()))),
    picked as (select * from base b where (v_status is null or b.status = v_status)
               order by case when v_when = 'PAST' then null else b.starts_at end, b.starts_at desc limit v_limit offset v_offset)
    select jsonb_build_object(
      'counts', (select coalesce(jsonb_object_agg(s, n), '{}'::jsonb) from (select status as s, count(*) as n from base group by 1) x),
      'total', (select count(*) from base b where v_status is null or b.status = v_status),
      'can_book', public.has_permission('inbox.reply'),
      'rows', coalesce((select jsonb_agg(public._ai_booking_json(k) order by case when v_when = 'PAST' then null else k.starts_at end, k.starts_at desc) from picked k), '[]'::jsonb)));
end;
$$;

-- The team makes a booking, or changes one (its time, service, name, number or note).
create or replace function public.ai_booking_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_service uuid := nullif(p ->> 'service_id', '')::uuid;
  v_start timestamptz := nullif(p ->> 'starts_at', '')::timestamptz;
  v_name text := btrim(coalesce(p ->> 'customer_name', ''));
  k public.ai_bookings;
  s public.ai_services;
  v_problem text;
  v_moved boolean;
begin
  perform public.require_permission('inbox.reply');
  if length(v_name) < 1 then
    raise exception 'VALIDATION: write the customer''s name' using errcode = '22023';
  end if;
  if v_service is null or v_start is null then
    raise exception 'VALIDATION: choose the service and the time' using errcode = '22023';
  end if;
  if v_id is null then
    begin
      k := public._ai_booking_make(v_service, v_start, v_name, p ->> 'customer_phone', p ->> 'note', 'STAFF', nullif(p ->> 'conversation_id', '')::uuid, null,
        case when coalesce((p ->> 'confirmed')::boolean, true) then 'CONFIRMED' else 'PENDING' end);
    exception when sqlstate 'P0001' then
      raise exception 'VALIDATION: %', public._ai_slot_words(replace(sqlerrm, 'SLOT: ', '')) using errcode = '22023';
    end;
    return public._ai_booking_json(k);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai-booking:' || public.current_merchant_id()::text, 0));
  select * into k from public.ai_bookings where id = v_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if k.status not in ('PENDING', 'CONFIRMED') then
    raise exception 'VALIDATION: a finished or cancelled booking cannot be changed' using errcode = '22023';
  end if;
  v_moved := v_start is distinct from k.starts_at or v_service is distinct from k.service_id;
  if v_moved then
    v_problem := public._ai_slot_problem(v_service, v_start, k.id, true);
    if v_problem is not null then
      raise exception 'VALIDATION: %', public._ai_slot_words(v_problem) using errcode = '22023';
    end if;
  end if;
  select * into s from public.ai_services where id = v_service;
  update public.ai_bookings set service_id = s.id, service_name = s.name, starts_at = v_start, ends_at = v_start + make_interval(mins => s.duration_minutes),
    customer_name = left(v_name, 120), customer_phone = nullif(left(btrim(coalesce(p ->> 'customer_phone', '')), 30), ''),
    note = nullif(left(btrim(coalesce(p ->> 'note', '')), 500), ''), updated_at = now()
  where id = k.id returning * into k;
  insert into public.ai_booking_events (booking_id, action, detail, actor)
  values (k.id, case when v_moved then 'RESCHEDULED' else 'EDITED' end,
    case when v_moved then format('%s on %s', s.name, to_char(v_start at time zone 'Asia/Dhaka', 'DD Mon YYYY HH24:MI')) end,
    (select id from public.profiles where id = auth.uid()));
  return public._ai_booking_json(k);
end;
$$;

-- Why a time cannot be booked, in words.
create or replace function public._ai_slot_words(p text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case btrim(p)
    when 'NO_SERVICE' then 'that service is not offered (or is switched off)'
    when 'NO_TIME' then 'choose a time'
    when 'PAST' then 'that time has passed'
    when 'TOO_SOON' then 'that is too soon: the store needs more notice'
    when 'TOO_FAR' then 'that is further ahead than the store takes bookings'
    when 'CLOSED' then 'the store is closed then (see the opening hours)'
    when 'FULL' then 'that time is already taken'
    else p end
$$;

create or replace function public.ai_booking_set(p_id uuid, p_status text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  k public.ai_bookings;
  v_status text := upper(coalesce(p_status, ''));
begin
  perform public.require_permission('inbox.reply');
  if v_status not in ('CONFIRMED', 'CANCELLED', 'COMPLETED', 'NO_SHOW') then
    raise exception 'VALIDATION: unknown status' using errcode = '22023';
  end if;
  select * into k from public.ai_bookings where id = p_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if k.status = v_status then
    return public._ai_booking_json(k);
  end if;
  if k.status in ('CANCELLED', 'COMPLETED', 'NO_SHOW') and v_status <> 'CONFIRMED' then
    raise exception 'VALIDATION: this booking is already closed' using errcode = '22023';
  end if;
  -- Bringing a cancelled booking back needs its place to be free still.
  if k.status = 'CANCELLED' and v_status = 'CONFIRMED' then
    perform pg_advisory_xact_lock(hashtextextended('ai-booking:' || public.current_merchant_id()::text, 0));
    if public._ai_slot_problem(k.service_id, k.starts_at, k.id, true) is not null then
      raise exception 'VALIDATION: %', public._ai_slot_words(public._ai_slot_problem(k.service_id, k.starts_at, k.id, true)) using errcode = '22023';
    end if;
  end if;
  update public.ai_bookings set status = v_status, cancel_reason = case when v_status = 'CANCELLED' then nullif(left(btrim(coalesce(p_reason, '')), 300), '') end,
    updated_at = now() where id = k.id returning * into k;
  insert into public.ai_booking_events (booking_id, action, detail, actor)
  values (k.id, v_status, nullif(left(btrim(coalesce(p_reason, '')), 300), ''), (select id from public.profiles where id = auth.uid()));
  return public._ai_booking_json(k);
end;
$$;

create or replace function public.ai_booking_history(p_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'action', e.action, 'detail', e.detail, 'by_ai', e.by_ai,
      'by', (select coalesce(nullif(full_name, ''), email) from public.profiles where id = e.actor)) order by e.id)
    from public.ai_booking_events e where e.booking_id = p_id), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- the AI agent (the server only)
-- What the agent is told about the business: nothing for a store that only sells products.
create or replace function public._ai_business_brief()
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select case when b ->> 'type' in ('SERVICE', 'BOTH') then
    b || jsonb_build_object(
      'today', to_char(now() at time zone 'Asia/Dhaka', 'YYYY-MM-DD'), 'weekday', public._ai_dow(now() at time zone 'Asia/Dhaka'),
      'now', to_char(now() at time zone 'Asia/Dhaka', 'HH24:MI'),
      'services', coalesce((select jsonb_agg(jsonb_build_object('service_id', s.id, 'name', s.name, 'description', s.description,
          'minutes', s.duration_minutes, 'price', s.price) order by s.sort, s.created_at) from public.ai_services s where s.active), '[]'::jsonb)) end
  from (select public._ai_business() as b) x
$$;

-- The same, for the team's test chat.
create or replace function public.ai_business_brief()
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return jsonb_build_object('business', public._ai_business_brief(), 'contact', nullif(public._ai_business() -> 'contact', '{}'::jsonb));
end;
$$;

create or replace function public._ai_business_overlay(p jsonb)
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select p || jsonb_build_object('business', public._ai_business_brief(), 'contact', nullif(public._ai_business() -> 'contact', '{}'::jsonb))
$$;

do $$
declare
  d text;
begin
  select pg_get_functiondef('public._ai_context(uuid)'::regprocedure) into d;
  if d !~ '_ai_business_overlay' then
    if d !~ 'return public\._ai_training_overlay\(jsonb_build_object\(' then
      raise exception 'SQL 16: _ai_context is not the shape this file expects (run SQL 12 first); nothing was changed';
    end if;
    d := replace(d, 'return public._ai_training_overlay(jsonb_build_object(', 'return public._ai_business_overlay(public._ai_training_overlay(jsonb_build_object(');
    d := regexp_replace(d, '\)\s*;\s*end;\s*\$function\$\s*$', '));' || chr(10) || 'end;' || chr(10) || '$function$');
    execute d;
  end if;
end $$;

create or replace function public.ai_service_slots(p_service uuid, p_day date)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  return public._ai_slots(p_service, p_day, false);
end;
$$;

-- The agent books for the customer of one chat. p_local: "YYYY-MM-DD HH:MM", Bangladesh time.
create or replace function public.ai_book(p_conversation uuid, p_service uuid, p_local text, p_name text, p_phone text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  b jsonb := public._ai_business();
  v_start timestamptz;
  k public.ai_bookings;
  v_problem text;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if b ->> 'type' not in ('SERVICE', 'BOTH') then
    return jsonb_build_object('ok', false, 'reason', 'NO_SERVICE');
  end if;
  if not exists (select 1 from public.inbox_conversations where id = p_conversation) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if coalesce(p_local, '') !~ '^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$' then
    return jsonb_build_object('ok', false, 'reason', 'NO_TIME');
  end if;
  begin
    v_start := replace(p_local, 'T', ' ')::timestamp at time zone 'Asia/Dhaka';
  exception when others then
    return jsonb_build_object('ok', false, 'reason', 'NO_TIME');
  end;
  v_problem := public._ai_slot_problem(p_service, v_start);
  if v_problem is not null then
    return jsonb_build_object('ok', false, 'reason', v_problem, 'why', public._ai_slot_words(v_problem),
      'free', public._ai_slots(p_service, (v_start at time zone 'Asia/Dhaka')::date, false) -> 'free');
  end if;
  begin
    k := public._ai_booking_make(p_service, v_start, p_name, p_phone, p_note, 'AI', p_conversation,
      'chat:' || p_conversation::text || ':' || p_service::text || ':' || to_char(v_start at time zone 'Asia/Dhaka', 'YYYYMMDDHH24MI'),
      case when coalesce((b ->> 'auto_confirm')::boolean, false) then 'CONFIRMED' else 'PENDING' end);
  exception when sqlstate 'P0001' then
    return jsonb_build_object('ok', false, 'reason', replace(sqlerrm, 'SLOT: ', ''), 'why', public._ai_slot_words(replace(sqlerrm, 'SLOT: ', '')));
  end;
  update public.inbox_conversations set labels = case when 'Booking' = any (labels) or cardinality(labels) >= 20 then labels else labels || array['Booking'] end,
    customer_phone = coalesce(customer_phone, k.customer_phone), updated_at = now() where id = p_conversation;
  return jsonb_build_object('ok', true, 'booking', public._ai_booking_json(k));
end;
$$;

-- The bookings made in one chat (the only ones its customer may ask about or change).
create or replace function public.ai_bookings_for(p_conversation uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(public._ai_booking_json(k) order by k.starts_at)
    from (select * from public.ai_bookings where conversation_id = p_conversation and starts_at >= now() - interval '1 day' order by starts_at limit 10) k), '[]'::jsonb);
end;
$$;

-- The agent cancels or moves a booking of this chat, when the store lets it and there is notice enough.
create or replace function public.ai_booking_change(p_conversation uuid, p_booking uuid, p_action text, p_local text default null, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  b jsonb := public._ai_business();
  k public.ai_bookings;
  s public.ai_services;
  v_action text := upper(coalesce(p_action, ''));
  v_start timestamptz;
  v_problem text;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai-booking:' || public.current_merchant_id()::text, 0));
  select * into k from public.ai_bookings where id = p_booking and conversation_id = p_conversation for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'NOT_THEIRS');
  end if;
  if k.status not in ('PENDING', 'CONFIRMED') then
    return jsonb_build_object('ok', false, 'reason', 'CLOSED_BOOKING', 'booking', public._ai_booking_json(k));
  end if;
  if (v_action = 'CANCEL' and not coalesce((b ->> 'allow_cancel')::boolean, true))
     or (v_action = 'RESCHEDULE' and not coalesce((b ->> 'allow_reschedule')::boolean, true)) then
    return jsonb_build_object('ok', false, 'reason', 'TEAM_ONLY');
  end if;
  if k.starts_at < now() + make_interval(hours => coalesce((b ->> 'change_notice_hours')::int, 2)) then
    return jsonb_build_object('ok', false, 'reason', 'TOO_LATE', 'notice_hours', coalesce((b ->> 'change_notice_hours')::int, 2));
  end if;
  if v_action = 'CANCEL' then
    update public.ai_bookings set status = 'CANCELLED', cancel_reason = nullif(left(btrim(coalesce(p_reason, 'The customer asked in the chat')), 300), ''), updated_at = now()
     where id = k.id returning * into k;
    insert into public.ai_booking_events (booking_id, action, detail, by_ai) values (k.id, 'CANCELLED', k.cancel_reason, true);
    return jsonb_build_object('ok', true, 'booking', public._ai_booking_json(k));
  elsif v_action = 'RESCHEDULE' then
    if coalesce(p_local, '') !~ '^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$' then
      return jsonb_build_object('ok', false, 'reason', 'NO_TIME');
    end if;
    v_start := replace(p_local, 'T', ' ')::timestamp at time zone 'Asia/Dhaka';
    v_problem := public._ai_slot_problem(k.service_id, v_start, k.id);
    if v_problem is not null then
      return jsonb_build_object('ok', false, 'reason', v_problem, 'why', public._ai_slot_words(v_problem),
        'free', public._ai_slots(k.service_id, (v_start at time zone 'Asia/Dhaka')::date, false) -> 'free');
    end if;
    select * into s from public.ai_services where id = k.service_id;
    update public.ai_bookings set starts_at = v_start, ends_at = v_start + make_interval(mins => s.duration_minutes),
      status = case when coalesce((b ->> 'auto_confirm')::boolean, false) then 'CONFIRMED' else 'PENDING' end, updated_at = now()
     where id = k.id returning * into k;
    insert into public.ai_booking_events (booking_id, action, detail, by_ai)
    values (k.id, 'RESCHEDULED', format('%s on %s', k.service_name, to_char(v_start at time zone 'Asia/Dhaka', 'DD Mon YYYY HH24:MI')), true);
    return jsonb_build_object('ok', true, 'booking', public._ai_booking_json(k));
  end if;
  return jsonb_build_object('ok', false, 'reason', 'UNKNOWN_ACTION');
end;
$$;

-- A store that is emptied (Super Admin) loses these too.
do $$
declare
  d text := replace(pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure), E'\r', '');
  v_at text := '    delete from public.ai_examples where merchant_id = p_merchant;';
begin
  if d !~ 'ai_bookings' then
    if position(v_at in d) = 0 then
      raise notice 'platform_store_reset: the assistant step was not found; services and bookings are not part of a reset';
    else
      d := replace(d, v_at,
        '    delete from public.ai_bookings where merchant_id = p_merchant;' || chr(10) ||
        '    delete from public.ai_services where merchant_id = p_merchant;' || chr(10) || v_at);
      execute d;
    end if;
  end if;
end $$;

revoke all on function public._ai_business(), public._ai_hhmm(text), public._ai_dow(timestamp), public._ai_slot_problem(uuid, timestamptz, uuid, boolean), public._ai_slots(uuid, date, boolean),
  public._ai_booking_json(public.ai_bookings), public._ai_booking_make(uuid, timestamptz, text, text, text, text, uuid, text, text), public._ai_slot_words(text),
  public._ai_business_brief(), public._ai_business_overlay(jsonb) from public, anon, authenticated;
revoke all on function public.ai_business_view(), public.ai_business_save(jsonb), public.ai_service_save(jsonb), public.ai_service_delete(uuid),
  public.ai_slots(uuid, date), public.ai_bookings_list(jsonb), public.ai_booking_save(jsonb), public.ai_booking_set(uuid, text, text),
  public.ai_booking_history(uuid), public.ai_business_brief() from public, anon;
grant execute on function public.ai_business_view(), public.ai_business_save(jsonb), public.ai_service_save(jsonb), public.ai_service_delete(uuid),
  public.ai_slots(uuid, date), public.ai_bookings_list(jsonb), public.ai_booking_save(jsonb), public.ai_booking_set(uuid, text, text),
  public.ai_booking_history(uuid), public.ai_business_brief() to authenticated, service_role;
revoke all on function public.ai_service_slots(uuid, date), public.ai_book(uuid, uuid, text, text, text, text), public.ai_bookings_for(uuid),
  public.ai_booking_change(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.ai_service_slots(uuid, date), public.ai_book(uuid, uuid, text, text, text, text), public.ai_bookings_for(uuid),
  public.ai_booking_change(uuid, uuid, text, text, text) to service_role;

select public._tenancy_own_functions();
