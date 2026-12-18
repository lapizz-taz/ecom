-- =============================================================================
-- SQL 51 · Security audit run 7, group F: limits on public forms, chat and tracking
-- =============================================================================
-- Safe to run again. Run after SQL 50. Deletes no business data.
--
-- One counter table (rate_limits) and one atomic helper (_rate_hit) give limits per visitor address, per phone and
-- per store: website chat (#10, #26), order tracking (#13), the store's contact form (#79), visits (#82), carts (#91),
-- checkout leads (#111), the platform contact form and sign-up requests (#108, #115, #116, #172), the test chat's
-- daily allowance (#152), ticket replies (#96), the error log (#122) and Cloud Calling telemetry (#92). Count limits
-- run under a lock so parallel requests cannot pass them (#95, #114, #118, #124, #129). Date ranges on the orders
-- dashboard and reports are capped (#48, #81). Training versions are capped and an unchanged save adds no copy
-- (#127). One commenter cannot claim a whole live code (#135), one chat cannot fill a service's bookings (#177),
-- one order gets one payment-failed message a day (#162), a data erasure request once a day (#105). The old
-- storefront event function is closed to visitors (#78).
-- =============================================================================

create or replace function pg_temp.patch_fn(p_fn text, p_from text, p_to text)
returns void
language plpgsql as $$
declare
  v_old text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  v_hits int;
begin
  p_from := replace(p_from, E'\r', '');
  p_to := replace(p_to, E'\r', '');
  if position(p_to in v_old) > 0 then
    return; -- already patched
  end if;
  v_hits := (length(v_old) - length(replace(v_old, p_from, ''))) / length(p_from);
  if v_hits <> 1 then
    raise exception 'SQL 51: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- ---------------------------------------------------------------- the counter
create table if not exists public.rate_limits (
  key text primary key check (length(key) between 1 and 200),
  window_start timestamptz not null default now(),
  hits integer not null default 0
);
-- Counters, not businesses: no merchant_id (the key names the store where it matters).
create or replace function public._tenancy_global_tables()
returns text[]
language sql
immutable
as $$
  select array['permissions', 'order_status_transitions', 'pbx_packages', 'pbx_gateway_status',
               'merchants', 'platform_staff', 'support_sessions', 'tenancy_exempt_functions',
               'platform_settings', 'platform_audit_logs', 'platform_credentials',
               'platform_modules', 'platform_roles', 'platform_role_permissions', 'platform_staff_merchants',
               'merchant_notes', 'platform_approvals', 'config_versions', 'features', 'plans', 'plan_addons',
               'credit_types', 'credit_packages', 'platform_notifications', 'support_ticket_events', 'platform_cost_entries',
               'platform_incidents', 'platform_incident_merchants', 'platform_incident_updates', 'platform_announcements',
               'platform_announcement_deliveries', 'platform_announcement_reads', 'platform_automation_rules', 'platform_automation_runs',
               'platform_data_exports', 'merchant_deletion_requests', 'platform_restore_tests',
               'platform_contact_messages', 'account_removals', 'signup_requests',
               'platform_finance_categories', 'platform_finance_entries', 'platform_ad_accounts',
               'platform_meta_campaigns', 'platform_meta_adsets', 'platform_meta_ads', 'platform_meta_insights', 'platform_lead_touches',
               'notification_defaults', 'clerk_session_exchanges', 'rate_limits']
$$;
create index if not exists rate_limits_window_idx on public.rate_limits (window_start);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- One more hit on p_key: true while it is within p_limit hits in the window. The upsert takes the row's lock,
-- so parallel callers count one after the other.
create or replace function public._rate_hit(p_key text, p_limit integer, p_window interval)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare v_hits integer;
begin
  if coalesce(p_key, '') = '' then return true; end if;
  insert into public.rate_limits as r (key, window_start, hits) values (left(p_key, 200), now(), 1)
  on conflict (key) do update set
    hits = case when r.window_start <= now() - p_window then 1 else r.hits + 1 end,
    window_start = case when r.window_start <= now() - p_window then now() else r.window_start end
  returning hits into v_hits;
  if random() < 0.002 then
    delete from public.rate_limits where window_start < now() - interval '2 days';
  end if;
  return v_hits <= p_limit;
end $$;

-- The visitor's network: the full address for IPv4, its /64 for IPv6 (one IPv6 client holds a whole /64) (#172).
create or replace function public._request_net()
returns text
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_ip inet;
begin
  begin
    v_ip := public._request_ip()::inet;
  exception when others then
    return null;
  end;
  if v_ip is null then return null; end if;
  if family(v_ip) = 6 then
    return network(set_masklen(v_ip, 64))::text;
  end if;
  return host(v_ip);
end $$;

revoke all on function public._rate_hit(text, integer, interval) from public, anon, authenticated;
grant execute on function public._rate_hit(text, integer, interval) to app_owner, service_role;
revoke all on function public._request_net() from public, anon, authenticated;
grant execute on function public._request_net() to app_owner, service_role;

-- ---------------------------------------------------------------- #152 the test chat's daily allowance
create or replace function public.ai_preview_quota()
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then raise exception 'PERMISSION_DENIED' using errcode = '42501'; end if;
  if public.current_merchant_id() is null then return; end if;
  if not public._rate_hit('ai-preview:' || public.current_merchant_id()::text, 300, interval '1 day') then
    raise exception 'RATE_LIMITED: the test chat has been used a lot today; try again tomorrow' using errcode = 'P0001';
  end if;
end $$;
revoke all on function public.ai_preview_quota() from public, anon, authenticated;
grant execute on function public.ai_preview_quota() to service_role;

-- ---------------------------------------------------------------- #10 #26 website chat
select pg_temp.patch_fn('public.webchat_ingest(jsonb)',
  $f$  if v_recent >= 20 then$f$,
  $t$  -- Per visitor address, and new chats per store: one visitor cannot fill the inbox or the assistant (#10, #26).
  if nullif(p ->> 'ip', '') is not null and p ->> 'ip' <> 'unknown'
     and not public._rate_hit('webchat:' || v_channel.id::text || ':' || left(p ->> 'ip', 64), 40, interval '10 minutes') then
    raise exception 'RATE_LIMITED: that is a lot of messages; please wait a few minutes' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.inbox_conversations c where c.channel_id = v_channel.id and c.kind = 'MESSAGE' and c.thread_key = v_thread) then
    if nullif(p ->> 'ip', '') is not null and p ->> 'ip' <> 'unknown'
       and not public._rate_hit('webchat-new:' || v_channel.id::text || ':' || left(p ->> 'ip', 64), 3, interval '1 hour') then
      raise exception 'RATE_LIMITED: please continue the chat you already started' using errcode = 'P0001';
    end if;
    if (select count(*) from public.inbox_conversations c where c.channel_id = v_channel.id and c.kind = 'MESSAGE'
          and c.created_at > now() - interval '10 minutes') >= 60 then
      raise exception 'RATE_LIMITED: the chat is busy right now; please try again in a few minutes' using errcode = 'P0001';
    end if;
  end if;
  if v_recent >= 20 then$t$);

-- ---------------------------------------------------------------- #13 order tracking
create or replace function public.track_order(p_order_number text, p_phone text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders;
  v_phone text := public.clean_phone(p_phone);
  v_net text;
begin
  if coalesce(trim(p_order_number), '') = '' or coalesce(v_phone, '') = '' then
    return null;
  end if;
  -- Tries per visitor address and per phone number: no walking through order numbers (#13).
  if not public.is_system_context() then
    v_net := public._request_net();
    if v_net is not null and not public._rate_hit('track-ip:' || v_net, 30, interval '10 minutes') then
      raise exception 'RATE_LIMITED: too many tries; please wait a few minutes' using errcode = 'P0001';
    end if;
  end if;
  if not public._rate_hit('track-phone:' || coalesce(public.current_merchant_id()::text, '') || ':' || v_phone, 30, interval '1 hour') then
    raise exception 'RATE_LIMITED: too many tries for this number; please wait a while' using errcode = 'P0001';
  end if;
  select * into v_order from public.orders
  where upper(trim(coalesce(p_order_number, ''))) in (order_number, web_number)
    and customer_phone = v_phone;
  if not found then
    return null;
  end if;
  return public._order_public_json(v_order);
end $$;

-- ---------------------------------------------------------------- #48 #81 date ranges
select pg_temp.patch_fn('public.orders_dashboard(date, date)',
  $f$  perform public.require_permission('orders.view');
  return jsonb_build_object($f$,
  $t$  perform public.require_permission('orders.view');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 370 then
    raise exception 'VALIDATION: choose dates at most 370 days apart' using errcode = '22023';
  end if;
  return jsonb_build_object($t$);

select pg_temp.patch_fn('public.report_timeseries(date, date, text, jsonb)',
  $f$  with buckets as (
    select generate_series(date_trunc(v_unit$f$,
  $t$  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 1100 then
    raise exception 'VALIDATION: choose dates at most three years apart' using errcode = '22023';
  end if;
  with buckets as (
    select generate_series(date_trunc(v_unit$t$);

-- ---------------------------------------------------------------- #78 the old storefront event function
revoke execute on function public.track_storefront_event(text, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.track_storefront_event(text, text, uuid, text, text) to service_role;

-- ---------------------------------------------------------------- #79 the store's contact form
create or replace function public.submit_contact_message(p_name text, p_phone text, p_email text, p_subject text, p_message text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_net text := public._request_net();
  v_phone text := left(nullif(public.clean_phone(p_phone), ''), 30);
  v_email text := left(nullif(lower(trim(coalesce(p_email, ''))), ''), 254);
begin
  if length(trim(coalesce(p_name, ''))) < 2 or length(trim(coalesce(p_message, ''))) < 5 then
    raise exception 'VALIDATION: please enter your name and a message' using errcode = '22023';
  end if;
  if coalesce(p_phone, '') = '' and coalesce(p_email, '') = '' then
    raise exception 'VALIDATION: please enter a phone number or email so we can reply' using errcode = '22023';
  end if;
  -- Per visitor address, per reply address, and per store (#79).
  if (v_net is not null and not public._rate_hit('contact:' || coalesce(public.current_merchant_id()::text, '') || ':' || v_net, 5, interval '1 hour'))
     or (select count(*) from public.contact_messages
         where created_at > now() - interval '1 hour'
           and ((v_email is not null and email = v_email) or (v_phone is not null and phone = v_phone))) >= 3
     or (select count(*) from public.contact_messages where created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'RATE_LIMITED: we already have your message; we will reply soon' using errcode = 'P0001';
  end if;
  insert into public.contact_messages(name, phone, email, subject, message)
  values (left(trim(p_name), 100), v_phone, v_email, left(nullif(trim(coalesce(p_subject, '')), ''), 200), left(trim(p_message), 4000));
end $$;

-- ---------------------------------------------------------------- #82 visits
create or replace function public.track_visit_event(p_visitor_id text, p_session_id text, p_event_type text, p_product_id uuid DEFAULT NULL::uuid, p_page text DEFAULT NULL::text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_session_id is null or length(p_session_id) not between 8 and 64
     or p_visitor_id is null or length(p_visitor_id) not between 8 and 64
     or p_event_type not in ('PAGE_VIEW', 'VIEW_PRODUCT', 'ADD_TO_CART', 'BEGIN_CHECKOUT', 'PURCHASE') then
    return;
  end if;
  -- Only this store's own products count (#82).
  if p_product_id is not null and not exists (select 1 from public.products where id = p_product_id) then
    p_product_id := null;
  end if;
  -- One page view per visit per page per minute keeps the table small.
  if p_event_type = 'PAGE_VIEW' and exists (
    select 1 from public.storefront_events
    where session_id = p_session_id and event_type = 'PAGE_VIEW' and page_path is not distinct from left(p_page, 300)
      and created_at > now() - interval '1 minute') then
    return;
  end if;
  -- At most 300 events per visit and 600 per visitor address an hour (#82).
  if not public._rate_hit('visit:' || coalesce(public.current_merchant_id()::text, '') || ':' || p_session_id, 300, interval '1 hour')
     or not public._rate_hit('visit-net:' || coalesce(public.current_merchant_id()::text, '') || ':' || coalesce(public._request_net(), 'none'), 600, interval '1 hour') then
    return;
  end if;
  insert into public.storefront_events(session_id, visitor_id, event_type, product_id, page_path)
  values (p_session_id, p_visitor_id, p_event_type, p_product_id, left(p_page, 300));
end $$;

-- ---------------------------------------------------------------- #91 new carts
select pg_temp.patch_fn('public.storefront_cart_sync(text, text, jsonb, jsonb)',
  $f$  v_source := case when jsonb_typeof(v_attr -> 'last_touch') = 'object'$f$,
  $t$  -- A new cart: at most 20 an hour from one visitor address, 2,000 an hour per store (#91).
  if v_cart.id is null and (
       not public._rate_hit('cart:' || coalesce(public.current_merchant_id()::text, '') || ':' || coalesce(public._request_net(), 'none'), 20, interval '1 hour')
       or (select count(*) from public.store_carts where created_at > now() - interval '1 hour') >= 2000) then
    return null;
  end if;
  v_source := case when jsonb_typeof(v_attr -> 'last_touch') = 'object'$t$);

-- ---------------------------------------------------------------- #111 checkout leads
-- Anchored on the line every version of the function has (some databases never got the store's cap of 1,000 new
-- leads an hour from 20261109003000; it is added here when it is missing).
do $do$
declare
  v_old text := replace(pg_get_functiondef('public.capture_checkout_lead(jsonb)'::regprocedure), E'\r', '');
  v_anchor text := $a$  v_source := case when jsonb_typeof(p_input -> 'attribution' -> 'last_touch') = 'object'$a$;
  v_new text;
  v_hits int;
begin
  if position('(#111)' in v_old) > 0 then
    return; -- already patched
  end if;
  v_hits := (length(v_old) - length(replace(v_old, v_anchor, ''))) / length(v_anchor);
  if v_hits <> 1 then
    raise exception 'SQL 51: public.capture_checkout_lead(jsonb) has changed (% matches for "%")', v_hits, left(v_anchor, 60);
  end if;
  v_new := $b$  -- A new lead: at most 20 an hour from one visitor address and 5 per phone number, before the store's cap (#111).
  if not exists (select 1 from public.checkout_leads
                 where merchant_id = public.current_merchant_id() and visitor_id = v_visitor and status in ('OPEN', 'CONTACTED'))
     and ((nullif(p_input ->> 'ip', '') is not null and p_input ->> 'ip' <> 'unknown'
           and not public._rate_hit('lead:' || coalesce(public.current_merchant_id()::text, '') || ':' || left(p_input ->> 'ip', 64), 20, interval '1 hour'))
          or not public._rate_hit('lead-phone:' || coalesce(public.current_merchant_id()::text, '') || ':' || v_phone, 5, interval '1 hour')) then
    return null;
  end if;
$b$;
  if position('Abuse cap' in v_old) = 0 then
    v_new := v_new || $b$  -- Abuse cap: only a brand-new row counts against the limit; an existing open lead always updates.
  if not exists (
       select 1 from public.checkout_leads
       where merchant_id = public.current_merchant_id()
         and visitor_id = v_visitor and status in ('OPEN', 'CONTACTED'))
     and (select count(*) from public.checkout_leads
          where merchant_id = public.current_merchant_id()
            and status in ('OPEN', 'CONTACTED')
            and updated_at > now() - interval '1 hour') >= 1000 then
    return null;
  end if;
$b$;
  end if;
  execute replace(v_old, v_anchor, v_new || v_anchor);
end $do$;

-- ---------------------------------------------------------------- #92 Cloud Calling telemetry
create or replace function public._vd_telemetry(p_kind text, p_call_id uuid, p_event text, p_detail jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.pbx_agents;
begin
  perform public.require_permission('pbx.call');
  a := public._vd_my_agent();
  if a.id is null then return; end if;
  if p_call_id is not null and not exists (select 1 from public.pbx_call_records where id = p_call_id and business_id = a.business_id) then
    p_call_id := null;
  end if;
  -- 30 a minute and 3,000 a day per agent, counted atomically (#92).
  if not public._rate_hit('vd-tele:' || a.id::text, 30, interval '1 minute')
     or not public._rate_hit('vd-tele-day:' || a.id::text, 3000, interval '1 day') then
    return;
  end if;
  insert into public.pbx_call_telemetry(business_id, agent_id, call_id, kind, event, detail)
  values (a.business_id, a.id, p_call_id, p_kind, left(coalesce(nullif(p_event, ''), 'event'), 60),
    case when length(coalesce(p_detail, '{}'::jsonb)::text) > 2000 then jsonb_build_object('truncated', true) else coalesce(p_detail, '{}'::jsonb) end);
end $$;

-- ---------------------------------------------------------------- #95 plan limits under a lock
create or replace function public.require_limit(p_key text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit numeric;
  v_used numeric;
begin
  -- Creates for the same store and limit run one after the other, so parallel requests cannot pass it (#95).
  perform pg_advisory_xact_lock(hashtextextended('require_limit:' || coalesce(public.current_merchant_id()::text, '') || ':' || coalesce(p_key, ''), 0));
  v_limit := nullif(public.merchant_limits() ->> p_key, '')::numeric;
  v_used := (public.merchant_usage() ->> p_key)::numeric;
  if v_limit is not null and v_used >= v_limit then
    raise exception 'LIMIT_REACHED: your plan allows % %; upgrade the plan or ask for an add-on', v_limit,
      replace(p_key, '_', ' ') using errcode = 'P0001';
  end if;
end $$;

-- ---------------------------------------------------------------- #96 ticket replies
select pg_temp.patch_fn('public.support_ticket_reply(uuid, text)',
  $f$  insert into public.support_ticket_messages(ticket_id, author_id, body, is_support)$f$,
  $t$  if not public._rate_hit('ticket-reply:' || coalesce(auth.uid()::text, ''), 30, interval '1 hour') then
    raise exception 'VALIDATION: that is a lot of replies in an hour; please wait a little' using errcode = '22023';
  end if;
  insert into public.support_ticket_messages(ticket_id, author_id, body, is_support)$t$);

-- ---------------------------------------------------------------- #105 data erasure requests
select pg_temp.patch_fn('public.merchant_data_deletion_request(text)',
  $f$  insert into public.merchant_deletion_requests (merchant_id, source, reason, requested_by, requested_by_email)$f$,
  $t$  if exists (select 1 from public.merchant_deletion_requests where merchant_id = v_merchant and created_at > now() - interval '24 hours') then
    raise exception 'VALIDATION: a request was made in the last 24 hours; try again tomorrow' using errcode = '22023';
  end if;
  insert into public.merchant_deletion_requests (merchant_id, source, reason, requested_by, requested_by_email)$t$);

-- ---------------------------------------------------------------- #108 #115 the platform contact form
select pg_temp.patch_fn('public.platform_contact_submit(jsonb)',
  $f$  -- Flood protection: per reply address, and overall.$f$,
  $t$  -- Per visitor network first, so one sender cannot close the form for everyone (#108, #115).
  if public._request_net() is not null and not public._rate_hit('platform-contact:' || public._request_net(), 5, interval '1 hour') then
    raise exception 'RATE_LIMITED: we already have your message; we will reply soon' using errcode = 'P0001';
  end if;
  -- Flood protection: per reply address, and overall.$t$);
select pg_temp.patch_fn('public.platform_contact_submit(jsonb)',
  $f$where created_at > now() - interval '10 minutes') >= 60 then$f$,
  $t$where created_at > now() - interval '10 minutes') >= 300 then$t$);

-- ---------------------------------------------------------------- #116 #172 sign-up requests
select pg_temp.patch_fn('public.public_signup_request(jsonb)',
  $f$  if (select count(*) from public.signup_requests where phone = v_phone and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'RATE_LIMITED: too many sign-up requests for this number; please try again later' using errcode = 'P0001';
  end if;
  v_ip_hash := (select encode(sha256(convert_to(ip, 'UTF8')), 'hex') from (select public._request_ip() as ip) x where ip is not null);$f$,
  $t$  -- The network is the IPv4 address or the IPv6 /64 (#172); a number counts per network, so nobody blocks another's number (#116).
  v_ip_hash := (select encode(sha256(convert_to(ip, 'UTF8')), 'hex') from (select public._request_net() as ip) x where ip is not null);
  if (select count(*) from public.signup_requests where phone = v_phone and ip_hash is not distinct from v_ip_hash
        and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'RATE_LIMITED: too many sign-up requests for this number; please try again later' using errcode = 'P0001';
  end if;$t$);

-- ---------------------------------------------------------------- #114 credit purchases under a lock
select pg_temp.patch_fn('public.credits_buy(text, integer)',
  $f$  if v_inv.id is null then
    if (select count(*) from public.billing_invoices$f$,
  $t$  if v_inv.id is null then
    perform pg_advisory_xact_lock(hashtextextended('credits_buy:' || v_merchant::text, 0));
    if (select count(*) from public.billing_invoices$t$);
select pg_temp.patch_fn('public.credits_start_recharge(uuid)',
  $f$  if v_inv.id is null then
    if (select count(*) from public.billing_invoices$f$,
  $t$  if v_inv.id is null then
    perform pg_advisory_xact_lock(hashtextextended('credits_buy:' || v_merchant::text, 0));
    if (select count(*) from public.billing_invoices$t$);

-- ---------------------------------------------------------------- #118 test messages
create or replace function public._notification_log_test(p_channel text, p_recipient text, p_subject text, p_body text, p_provider text, p_actor uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_channel not in ('EMAIL', 'WHATSAPP') then
    raise exception 'VALIDATION: unknown channel' using errcode = '22023';
  end if;
  -- Counted under the store's e-mail lock; tests through Fullfilio's sender count against its daily limit (#118).
  perform pg_advisory_xact_lock(hashtextextended('email-service-limit:' || coalesce(public.current_merchant_id()::text, ''), 0));
  if (select count(*) from public.notification_logs where purpose = 'TEST' and channel = p_channel::public.notification_channel
      and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'VALIDATION: 20 test messages were sent in the last hour: try again later' using errcode = '22023';
  end if;
  if p_channel = 'EMAIL' and p_provider = 'fullfilio' and public._email_service_limit() is not null
     and public._email_service_sent_today() >= public._email_service_limit() then
    raise exception 'VALIDATION: today''s e-mails through Fullfilio are used up: try again tomorrow' using errcode = '22023';
  end if;
  insert into public.notification_logs(channel, recipient, subject, body, status, purpose, provider, created_by, attempts)
  values (p_channel::public.notification_channel, left(p_recipient, 200), left(p_subject, 300), left(coalesce(p_body, ''), 600000),
          'SENDING', 'TEST', p_provider, p_actor, 1)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- #122 the error log
create or replace function public.log_client_error(p_message text, p_context jsonb DEFAULT '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_context jsonb := jsonb_strip_nulls(case when jsonb_typeof(p_context) = 'object' and length(p_context::text) <= 20000 then p_context else '{}'::jsonb end);
begin
  if not (public.is_staff() or public.is_platform_staff()) then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  -- 30 a minute and 500 a day per person; past that they are dropped quietly (#122).
  if not public._rate_hit('client-error:' || coalesce(auth.uid()::text, ''), 30, interval '1 minute')
     or not public._rate_hit('client-error-day:' || coalesce(auth.uid()::text, ''), 500, interval '1 day') then
    return;
  end if;
  perform public._log_system_event('ERROR', 'FRONTEND', case when v_context ->> 'app' = 'super-admin' then 'super-admin' else 'admin-app' end,
    left(coalesce(nullif(p_message, ''), 'Unknown error'), 2000), v_context || jsonb_build_object('user_id', auth.uid()));
end $$;

-- ---------------------------------------------------------------- #124 #129 AI quotas under a lock
select pg_temp.patch_fn('public.ai_knowledge_save(jsonb)',
  $f$  perform public.require_permission('inbox.manage');
$f$,
  $t$  perform public.require_permission('inbox.manage');
  perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:' || public.current_merchant_id()::text, 0));
$t$);
select pg_temp.patch_fn('public.inbox_flow_save(jsonb)',
  $f$  perform public.require_permission('inbox.manage');
$f$,
  $t$  perform public.require_permission('inbox.manage');
  perform pg_advisory_xact_lock(hashtextextended('inbox_flows:' || public.current_merchant_id()::text, 0));
$t$);
select pg_temp.patch_fn('public.ai_photo_link_save(jsonb)',
  $f$  perform public.require_permission('inbox.manage');
$f$,
  $t$  perform public.require_permission('inbox.manage');
  perform pg_advisory_xact_lock(hashtextextended('ai_photo_links:' || public.current_merchant_id()::text, 0));
$t$);
select pg_temp.patch_fn('public.ai_photo_link_update(uuid, jsonb)',
  $f$  perform public.require_permission('inbox.manage');
$f$,
  $t$  perform public.require_permission('inbox.manage');
  perform pg_advisory_xact_lock(hashtextextended('ai_photo_links:' || public.current_merchant_id()::text, 0));
$t$);
select pg_temp.patch_fn('public.ai_train_message(jsonb)',
  $f$begin
  if not v_manager then$f$,
  $t$begin
  perform pg_advisory_xact_lock(hashtextextended('ai_examples:' || public.current_merchant_id()::text, 0));
  if not v_manager then$t$);

-- ---------------------------------------------------------------- #127 training versions
select pg_temp.patch_fn('public._ai_training_insert(uuid, jsonb, text, text, text, uuid, uuid)',
  $f$  select snapshot into v_prev from public.ai_training_versions where merchant_id = p_merchant order by number desc limit 1;$f$,
  $t$  if (select count(*) from public.ai_training_versions where merchant_id = p_merchant and trashed_at is null) >= 300 then
    raise exception 'VALIDATION: up to 300 saved versions; move old ones to the trash first' using errcode = '22023';
  end if;
  select snapshot into v_prev from public.ai_training_versions where merchant_id = p_merchant order by number desc limit 1;$t$);

create or replace function public.ai_training_save(p_name text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_training_versions;
  v_latest public.ai_training_versions;
begin
  perform public.require_permission('inbox.manage');
  -- Nothing changed since the latest version: no second copy of it (#127).
  select * into v_latest from public.ai_training_versions where merchant_id = public.current_merchant_id() order by number desc limit 1;
  if v_latest.id is not null and (public._ai_training_diff(v_latest.snapshot, public._ai_training_working()) ->> 'total')::int = 0 then
    return public.ai_training_view() || jsonb_build_object('saved', v_latest.id, 'unchanged', true);
  end if;
  v := public._ai_training_insert(public.current_merchant_id(), public._ai_training_working(), p_name, p_note, 'DRAFT');
  perform public._ai_training_audit(v, 'SAVED', v.name);
  return public.ai_training_view() || jsonb_build_object('saved', v.id);
end $$;

-- ---------------------------------------------------------------- #135 live claims per commenter
select pg_temp.patch_fn('public.live_claim_save(jsonb)',
  $f$    v_qty := greatest(1, least(99, coalesce((v_item ->> 'quantity')::int, 1)));$f$,
  $t$    v_qty := greatest(1, least(99, coalesce((v_item ->> 'quantity')::int, 1)));
    -- One commenter holds at most 10 of a code and 30 open claims in a live (#135).
    if nullif(p ->> 'customer_external_id', '') is not null and (
         (select coalesce(sum(c.quantity), 0) from public.live_claims c
          where c.code_id = lc.id and c.customer_external_id = p ->> 'customer_external_id' and c.status in ('NEW', 'NEEDS_SIZE')) + v_qty > 10
         or (select count(*) from public.live_claims c
             where c.session_id = v_session and c.customer_external_id = p ->> 'customer_external_id' and c.status in ('NEW', 'NEEDS_SIZE')) >= 30) then
      continue;
    end if;$t$);

-- ---------------------------------------------------------------- #162 payment-failed messages
create or replace function public._payment_failed_notifications()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'FAILED' and new.channel = 'GATEWAY'
     and not exists (select 1 from public.payments p
                     where p.order_id = new.order_id and p.purpose = new.purpose and p.status = 'SUCCEEDED')
     -- One payment-failed message per order a day, however many tries fail (#162).
     and not exists (select 1 from public.payments p
                     where p.order_id = new.order_id and p.id <> new.id and p.channel = 'GATEWAY' and p.status = 'FAILED'
                       and p.updated_at > now() - interval '24 hours') then
    perform public._enqueue_order_notification(new.order_id, 'PAYMENT_FAILED', 'payment:' || new.id,
      jsonb_build_object('payment_amount', new.amount));
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------- #177 bookings per chat and phone
select pg_temp.patch_fn('public.ai_book(uuid, uuid, text, text, text, text)',
  $f$  v_problem := public._ai_slot_problem(p_service, v_start);$f$,
  $t$  -- At most 3 open bookings per chat and per phone number (#177).
  if (select count(*) from public.ai_bookings bk
      where bk.status in ('PENDING', 'CONFIRMED') and bk.starts_at >= now()
        and (bk.conversation_id = p_conversation
             or (nullif(public.clean_phone(p_phone), '') is not null and bk.customer_phone = public.clean_phone(p_phone)))) >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'LIMIT', 'why', 'This chat already has 3 upcoming bookings. The team can help with more.');
  end if;
  v_problem := public._ai_slot_problem(p_service, v_start);$t$);

insert into public.tenancy_exempt_functions (name, reason)
select f, 'Counters for public limits: one key at a time, no business data'
from unnest(array['_rate_hit', '_request_net']) f
on conflict (name) do nothing;

select public._tenancy_own_functions();
