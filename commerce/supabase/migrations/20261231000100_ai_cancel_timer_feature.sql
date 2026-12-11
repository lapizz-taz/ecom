-- SQL 18 (11 Dec 2026). Run after SQL 17. Safe to run again.
--
-- From the owner's live Messenger chat with one store (9 and 10 Dec 2026) and the list that came with it:
--   1. The assistant cancels an order at the customer's word, while it is still pending and never printed.
--   2. "Banglish + English" as a reply language (the customer's language, never Bangla script).
--   3. A chat the assistant passed to the team and nobody answered goes back to the assistant after a time each
--      store chooses (off by default): it answers again.
--   4. A run that stopped midway holds the chat for 75 seconds, not 2 minutes.
--   5. AI Messaging is a feature like the others: Super Admin switches it on or off per plan or per store.
--   6. Super Admin sees the AI answers that failed, across stores.
-- Nothing is deleted. Every store keeps what it has: the timer is off until a store turns it on, and every plan
-- gets the AI Messaging feature, so no store loses it.

-- ---------------------------------------------------------------- 1. columns
alter table public.ai_settings add column if not exists resume_after_minutes int;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_settings_resume_after_check') then
    alter table public.ai_settings add constraint ai_settings_resume_after_check
      check (resume_after_minutes is null or resume_after_minutes between 30 and 1410);
  end if;
end $$;
comment on column public.ai_settings.resume_after_minutes is
  'Minutes after the assistant passed a chat to the team with no reply from the team, after which the assistant answers again. Null: never.';
alter table public.ai_conversations add column if not exists resumed_at timestamptz;

-- ---------------------------------------------------------------- 2. reply language: Banglish + English
do $$
declare
  c record;
  v_def text;
  v_new text;
begin
  -- The column's check, whatever it was named.
  for c in select conname from pg_constraint where conrelid = 'public.ai_settings'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%reply_language%' and pg_get_constraintdef(oid) not like '%BANGLISH_EN%' loop
    execute format('alter table public.ai_settings drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.ai_settings'::regclass and conname = 'ai_settings_reply_language_check') then
    alter table public.ai_settings add constraint ai_settings_reply_language_check
      check (reply_language in ('AUTO', 'BN', 'EN', 'BANGLISH', 'BANGLISH_EN'));
  end if;
  -- The save function's own check, patched in place (its other rules stay as they are).
  v_def := replace(pg_get_functiondef('public.ai_settings_save(jsonb)'::regprocedure), E'\r', '');
  v_new := replace(v_def, $t$not in ('AUTO', 'BN', 'EN', 'BANGLISH') then$t$, $t$not in ('AUTO', 'BN', 'EN', 'BANGLISH', 'BANGLISH_EN') then$t$);
  if v_new <> v_def then
    execute v_new;
  elsif position('BANGLISH_EN' in v_def) = 0 then
    raise notice 'ai_settings_save: the language check was not found; "Banglish + English" cannot be saved until it is added by hand';
  end if;
end $$;

-- ---------------------------------------------------------------- 3. cancel an order at the customer's word
-- Only an order the customer proved is theirs in this chat (made or linked here, or its number with the mobile on
-- it), only while it is pending and its label was never printed, and only where the store lets the assistant change
-- orders. The order row is locked while it is checked, so a label printed meanwhile wins.
create or replace function public.ai_cancel_order(p_conversation uuid, p_order uuid, p_words text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  s public.ai_settings := public._ai_settings();
  o public.orders;
  v_lock text;
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  if a.conversation_id is null then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  if not coalesce(s.can_change_orders, false) then
    raise exception 'NOT_ALLOWED: the store does not let the assistant change orders' using errcode = 'P0001';
  end if;
  if p_order is null or not (p_order = any(coalesce(a.verified_order_ids, '{}'::uuid[]))) then
    raise exception 'NOT_VERIFIED: the customer has not shown this order is theirs' using errcode = 'P0001';
  end if;
  select * into o from public.orders where id = p_order and merchant_id = a.merchant_id for update;
  if o.id is null then
    raise exception 'NOT_FOUND: order not found' using errcode = 'P0002';
  end if;
  v_lock := public._ai_order_lock(o.id);
  if v_lock = 'CANCELLED' then
    return public._ai_order_json(o.id);
  end if;
  if v_lock is null and o.status not in ('PENDING', 'FRAUD_CHECK', 'FRAUD_REVIEW', 'ADVANCE_REQUIRED', 'CONFIRMATION_REQUIRED', 'CONFIRMED', 'PROCESSING') then
    v_lock := 'NOT_PENDING';
  end if;
  if v_lock is not null then
    raise exception 'ORDER_LOCKED: %', v_lock using errcode = 'P0001';
  end if;
  perform public._transition_order(o.id, 'CANCELLED',
    left('Cancelled by the AI assistant at the customer''s request in the chat' || coalesce(': "' || nullif(btrim(p_words), '') || '"', ''), 300));
  update public.ai_conversations set pending = null, updated_at = now() where conversation_id = p_conversation;
  return public._ai_order_json(o.id);
end;
$$;

-- ---------------------------------------------------------------- 4. the claim: a shorter hold, and chats that came back
-- A run that stopped without finishing held the chat for 2 minutes (the owner's live chat, 10 Dec 2026: "Yes" was
-- answered three minutes later). 75 seconds: a server call lasts 30 at most. A chat the timer gave back to the
-- assistant is answered though its customer message is older than 30 minutes.
do $$
declare
  v_def text := replace(pg_get_functiondef('public.ai_claim(uuid, integer)'::regprocedure), E'\r', '');
  v_new text;
begin
  v_new := replace(v_def, $t$lease_until = now() + interval '2 minutes'$t$, $t$lease_until = now() + interval '75 seconds'$t$);
  v_new := replace(v_new, $t$if v_last_in < now() - interval '30 minutes' then$t$,
    $t$if v_last_in < now() - interval '30 minutes' and not (coalesce(a.memory, '{}'::jsonb) ? 'resumed') then$t$);
  if v_new <> v_def then
    execute v_new;
  end if;
  v_def := replace(pg_get_functiondef('public.ai_claim(uuid, integer)'::regprocedure), E'\r', '');
  if position($t$interval '75 seconds'$t$ in v_def) = 0 or position($t$? 'resumed'$t$ in v_def) = 0 then
    raise notice 'ai_claim: one of its lines was not found (run SQL 9 and SQL 11 first); it keeps what it had';
  end if;
end $$;

-- ---------------------------------------------------------------- 5. the hand-over timer
-- Chats the assistant itself passed to the team (not ones a person took over), still in Unreplied, with no reply
-- from the team since, once the store's time has passed: the assistant has them again and answers the customer's
-- waiting message. Once per hand-over. On Messenger, Instagram and WhatsApp only while Meta still lets the Page
-- write (24 hours after the customer's last message). Each store's own time, from its own settings row.
-- Like the every-minute list that calls it, it runs once per store, as that store: it sees only that store's chats
-- and that store's settings (row-level security), and joins each chat to its own store's row besides.
create or replace function public.ai_resume_due()
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_from timestamptz;
  n int := 0;
begin
  perform public._ai_require_service();
  for r in
    select a.conversation_id, a.handover_at
    from public.ai_conversations a
    join public.ai_settings s on s.merchant_id = a.merchant_id
    join public.inbox_conversations c on c.id = a.conversation_id and c.merchant_id = a.merchant_id
    join public.inbox_channels ch on ch.id = c.channel_id
    where s.enabled and s.resume_after_minutes is not null
      and a.mode = 'HUMAN' and a.handover_by is null and a.handover_at is not null
      and a.queue = 'UNREPLIED'
      and a.handover_at <= now() - make_interval(mins => s.resume_after_minutes)
      and a.handover_at > now() - interval '3 days'
      and (a.resumed_at is null or a.resumed_at < a.handover_at)
      and (a.lease_id is null or a.lease_until < now())
      and ch.id = any(coalesce(s.channel_ids, '{}'::uuid[]))
      -- Nobody on the team answered since (a "still checking" note is not an answer).
      and not exists (select 1 from public.inbox_messages m where m.conversation_id = a.conversation_id and m.direction = 'OUT'
                        and m.sent_by is not null and m.auto_kind is null and not coalesce(m.holding, false) and m.status <> 'FAILED'
                        and m.created_at > a.handover_at)
      -- Meta's 24 hours (the website chat has none).
      and (ch.platform = 'WEB' or exists (select 1 from public.inbox_messages m where m.conversation_id = a.conversation_id and m.direction = 'IN'
                                            and m.created_at > now() - interval '24 hours'))
    order by a.handover_at
    limit 50
    for update of a skip locked
  loop
    -- The customer message that was handed over is answered again (and whatever they wrote after it).
    select max(m.created_at) into v_from from public.inbox_messages m
    where m.conversation_id = r.conversation_id and m.direction = 'IN' and m.created_at <= r.handover_at;
    update public.ai_conversations set
      mode = 'AI', paused_until = null, resumed_at = now(), attempts = 0, due_at = now(),
      memory = coalesce(memory, '{}'::jsonb) || jsonb_build_object('resumed', to_jsonb(now())),
      answered_until = case when v_from is null then answered_until
                            else least(coalesce(answered_until, v_from), v_from - interval '1 millisecond') end,
      updated_at = now()
    where conversation_id = r.conversation_id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- The every-minute list calls it first (patched in place, so its other steps stay as they are).
do $$
declare
  v_def text := replace(pg_get_functiondef('public.ai_due_list(integer)'::regprocedure), E'\r', '');
  v_at int;
begin
  if position('ai_resume_due' in v_def) > 0 then
    return;
  end if;
  v_at := position('perform public._ai_require_service();' in v_def);
  if v_at = 0 then
    raise notice 'ai_due_list: its first line was not found; the hand-over timer will not run until it is added by hand';
    return;
  end if;
  execute overlay(v_def placing E'perform public._ai_require_service();\n  perform public.ai_resume_due();' from v_at for length('perform public._ai_require_service();'));
end $$;

-- A chat that leaves Unreplied because the assistant answered it no longer says "Needs a person".
create or replace function public._ai_answered_label()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.queue = 'UNREPLIED' and new.queue in ('ACTIVE', 'ORDER_REQUEST', 'RESOLVED') and new.mode = 'AI' then
    perform public._ai_label(new.conversation_id, null, 'Needs a person');
  end if;
  return new;
end;
$$;
drop trigger if exists ai_conversations_answered_label on public.ai_conversations;
create trigger ai_conversations_answered_label after update of queue on public.ai_conversations
  for each row when (old.queue is distinct from new.queue) execute function public._ai_answered_label();

-- The store's choice (AI assistant settings; changing it needs inbox.manage). Null or 0: never.
create or replace function public.ai_resume_save(p_minutes int)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v int := nullif(p_minutes, 0);
begin
  perform public.require_permission('inbox.manage');
  if v is not null and (v < 30 or v > 1410) then
    raise exception 'VALIDATION: choose between 30 minutes and 23 hours 30 minutes, or never' using errcode = '22023';
  end if;
  insert into public.ai_settings as a (merchant_id, resume_after_minutes, updated_by, updated_at)
  values (public.current_merchant_id(), v, auth.uid(), now())
  on conflict (merchant_id) do update set resume_after_minutes = excluded.resume_after_minutes, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform public.log_audit('ai.resume_saved', 'ai_settings', null, null, jsonb_build_object('resume_after_minutes', v));
  return public.ai_settings_view();
end;
$$;

-- The settings view carries it (patched in place). Read from the store's own row: it is a working setting like the
-- on/off switch, so it takes effect at once and is not part of the training versions.
do $$
declare
  v_def text := replace(pg_get_functiondef('public.ai_settings_view()'::regprocedure), E'\r', '');
  v_anchor text := $a$'greeting', s.greeting,$a$;
begin
  if position('resume_after_minutes' in v_def) > 0 then
    return;
  end if;
  if position(v_anchor in v_def) = 0 then
    raise notice 'ai_settings_view: the greeting was not found (run SQL 8 first); the hand-over timer stays hidden';
    return;
  end if;
  execute replace(v_def, v_anchor, $b$'greeting', s.greeting, 'resume_after_minutes', (select x.resume_after_minutes from public.ai_settings x where x.merchant_id = public.current_merchant_id()),$b$);
end $$;

-- ---------------------------------------------------------------- 6. AI Messaging as a feature
-- In the catalogue with the others, so Super Admin → Features and a store's own page switch it per plan or per store.
insert into public.features (code, name, description, category, is_core, depends_on, sort_order)
values ('ai_messaging', 'AI Messaging', 'The AI assistant that answers customers in Messenger, Instagram, WhatsApp and the website chat', 'service', false, null, 33)
on conflict (code) do nothing;
-- Every plan has it to start with: no store loses the assistant when this is run.
update public.plans set features = coalesce(features, '{}'::jsonb) || jsonb_build_object('ai_messaging', true)
where not (coalesce(features, '{}'::jsonb) ? 'ai_messaging');

-- These two read across stores on purpose and check the caller or filter by the store themselves, so they keep the
-- migration owner (named here before they are created).
insert into public.tenancy_exempt_functions (name, reason) values
  ('platform_ai_health', 'Super Admin: failed AI answers and the AI Messaging feature across stores; checks the platform permission and the stores the employee may see'),
  ('_platform_ai_feature', 'Reads one store''s AI Messaging feature (the catalogue, that store''s exception, that store''s plan); always by the store it is given')
on conflict (name) do nothing;

-- Whether one store may use it: the catalogue's switch, then the store's own exception, then its plan. A store with
-- no plan on record keeps the assistant (as before this feature existed).
create or replace function public._platform_ai_feature(p_merchant uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p_merchant is null then true
    when not exists (select 1 from public.features f where f.code = 'ai_messaging') then true
    when not (select f.globally_enabled from public.features f where f.code = 'ai_messaging') then false
    when (select o.enabled from public.merchant_features o where o.merchant_id = p_merchant and o.feature_code = 'ai_messaging'
            and (o.expires_at is null or o.expires_at > now())) is not null
      then (select o.enabled from public.merchant_features o where o.merchant_id = p_merchant and o.feature_code = 'ai_messaging'
              and (o.expires_at is null or o.expires_at > now()))
    when not exists (select 1 from public.subscriptions s where s.merchant_id = p_merchant and s.ended_at is null) then true
    else coalesce((select (p.features ->> 'ai_messaging')::boolean from public.subscriptions s join public.plans p on p.id = s.plan_id
                   where s.merchant_id = p_merchant and s.ended_at is null limit 1), true)
  end
$$;

-- The assistant answers on a channel only when the store may use the feature (first), then as before.
create or replace function public._ai_channel_block(p_channel public.inbox_channels, p_settings public.ai_settings, p_platform jsonb)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select case
    when not public._platform_ai_feature(coalesce(p_settings.merchant_id, p_channel.merchant_id)) then 'FEATURE_OFF'
    when not coalesce((p_platform ->> 'enabled')::boolean, false) or not coalesce((p_platform ->> 'has_key')::boolean, false) then 'PLATFORM_OFF'
    when not coalesce(p_settings.enabled, false) then 'OFF'
    when p_channel.id is null or p_channel.status = 'DISCONNECTED' then 'DISCONNECTED'
    when not (p_channel.id = any(coalesce(p_settings.channel_ids, '{}'::uuid[]))) then 'CHANNEL_OFF'
  end
$$;

-- For the store's own screens: may this business use AI Messaging?
create or replace function public.ai_access()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('allowed', public._platform_ai_feature(public.current_merchant_id()))
$$;

-- ---------------------------------------------------------------- 7. Super Admin: AI answers that failed, and the feature per store
create or replace function public.platform_ai_health(p_days int default 7)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30));
begin
  perform public._platform_require('credits', 'view');
  return jsonb_build_object(
    'days', least(greatest(coalesce(p_days, 7), 1), 30),
    -- May each store use AI Messaging (the feature switch)?
    'features', coalesce((select jsonb_object_agg(m.id, public._platform_ai_feature(m.id)) from public.merchants m
                          where m.deleted_at is null and m.id in (select public._platform_merchant_ids())), '{}'::jsonb),
    -- The same failure counted across stores, most frequent first (no customer text: the error only).
    'kinds', coalesce((select jsonb_agg(k order by (k ->> 'count')::int desc) from (
        select jsonb_build_object('error', left(coalesce(nullif(btrim(r.error), ''), 'No error text'), 160), 'count', count(*), 'stores', count(distinct r.merchant_id),
          'last_at', max(r.created_at)) as k
        from public.ai_runs r
        where r.status = 'FAILED' and not r.preview and r.created_at > v_since and r.merchant_id in (select public._platform_merchant_ids())
        group by left(coalesce(nullif(btrim(r.error), ''), 'No error text'), 160)
        order by count(*) desc limit 20) x), '[]'::jsonb),
    -- The latest failed answers, with the store and the error (no customer message, no reply text).
    'recent', coalesce((select jsonb_agg(e order by e ->> 'at' desc) from (
        select jsonb_build_object('id', r.id, 'at', r.created_at, 'store', m.name, 'store_id', m.id, 'error', left(coalesce(r.error, ''), 300), 'model', r.model, 'ms', r.ms) as e
        from public.ai_runs r join public.merchants m on m.id = r.merchant_id
        where r.status = 'FAILED' and not r.preview and r.created_at > v_since and r.merchant_id in (select public._platform_merchant_ids())
        order by r.created_at desc limit 100) y), '[]'::jsonb),
    -- Chats waiting for a person now, per store (failed answers, hand-overs).
    'waiting', coalesce((select jsonb_agg(w order by (w ->> 'unreplied')::int desc) from (
        select jsonb_build_object('store', m.name, 'store_id', m.id, 'unreplied', count(*)) as w
        from public.ai_conversations a join public.merchants m on m.id = a.merchant_id
        where a.queue = 'UNREPLIED' and a.merchant_id in (select public._platform_merchant_ids())
        group by m.id, m.name) z), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public.ai_cancel_order(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.ai_resume_due() from public, anon, authenticated;
revoke all on function public._platform_ai_feature(uuid) from public, anon, authenticated;
revoke all on function public._ai_answered_label() from public, anon, authenticated;
grant execute on function public.ai_cancel_order(uuid, uuid, text), public.ai_resume_due() to service_role;
grant execute on function public._platform_ai_feature(uuid) to service_role, app_owner;
revoke all on function public.ai_resume_save(int) from public, anon;
revoke all on function public.ai_access() from public, anon;
revoke all on function public.platform_ai_health(int) from public, anon;
grant execute on function public.ai_resume_save(int), public.ai_access(), public.platform_ai_health(int) to authenticated, service_role;

-- Functions that act for one store are owned by the store-scoped role (the two named above keep the migration owner).
select public._tenancy_own_functions();
