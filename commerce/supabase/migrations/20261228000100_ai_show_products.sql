-- =============================================================================
-- SQL 10: how each shop shows its products, and answers too long for one server call
-- (8 Dec 2026, the owner's words: "if ask for product it will show all pic or show some of them … which don't want
-- to show link it can turned off … this feature on the every shop"; after 20261227000100_ai_unreplied_tracking.sql)
--
--  1. Showing products (AI assistant → Settings → Showing products), per shop: all of them or 3, 5 or 10 at a time,
--     and whether each product carries its page link, its main feature, and whether those out of stock are shown.
--  2. Several products' details in one request (one server call may make only so many).
--  3. The rest of an answer: products that did not fit in one server call wait here and go in the next ones, a few
--     per call, which the database asks for at once (pg_net), with the every-minute run as the fallback. When the
--     customer writes again, the ones not sent yet are not sent any more: the new answer knows they were not shown.
--
-- Safe to run again.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Showing products
-- -----------------------------------------------------------------------------
-- {show: 0 (all, up to 20) | 3 | 5 | 10, link, feature, out_of_stock}; null: all of them, with link and feature.
alter table public.ai_settings add column if not exists products jsonb;
alter table public.ai_settings drop constraint if exists ai_settings_products_check;
alter table public.ai_settings add constraint ai_settings_products_check check (products is null or jsonb_typeof(products) = 'object');

create or replace function public.ai_products_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
begin
  perform public.require_permission('inbox.manage');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION: choose how products are shown' using errcode = '22023';
  end if;
  if coalesce(p ->> 'show', '0') !~ '^(0|3|5|10)$' then
    raise exception 'VALIDATION: show all of them, or 3, 5 or 10 at a time' using errcode = '22023';
  end if;
  v := jsonb_build_object(
    'show', coalesce(p ->> 'show', '0')::int,
    'link', coalesce(p ->> 'link', 'true') <> 'false',
    'feature', coalesce(p ->> 'feature', 'true') <> 'false',
    'out_of_stock', coalesce(p ->> 'out_of_stock', 'true') <> 'false');
  insert into public.ai_settings as a (merchant_id, products, updated_by, updated_at)
  values (public.current_merchant_id(), v, auth.uid(), now())
  on conflict (merchant_id) do update set products = excluded.products, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform public.log_audit('ai.products_saved', 'ai_settings', null, null, v);
  return public.ai_settings_view();
end;
$$;

-- The settings view and the assistant's context carry it (patched in place, so earlier changes to them stay).
do $$
declare
  v_def text := replace(pg_get_functiondef('public.ai_settings_view()'::regprocedure), E'\r', '');
  v_anchor text := $a$'greeting', s.greeting, 'updated_at'$a$;
begin
  if position($a$'products', s.products$a$ in v_def) > 0 then
    return; -- already applied
  end if;
  if position(v_anchor in v_def) = 0 then
    raise notice 'ai_settings_view: the greeting was not found (run SQL 8 first); Showing products stays hidden';
    return;
  end if;
  execute replace(v_def, v_anchor, $b$'greeting', s.greeting, 'products', s.products, 'updated_at'$b$);
end $$;

do $$
declare
  v_def text := replace(pg_get_functiondef('public._ai_context(uuid)'::regprocedure), E'\r', '');
  v_anchor text := $a$'greeting', s.greeting,$a$;
begin
  if position($a$'products', s.products$a$ in v_def) > 0 then
    return; -- already applied
  end if;
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
    raise notice '_ai_context: the greeting line was not found once (run SQL 8 first); products are shown the default way';
    return;
  end if;
  execute replace(v_def, v_anchor, v_anchor || $b$ 'products', s.products,$b$);
end $$;

-- -----------------------------------------------------------------------------
-- 2. Several products in one request
-- -----------------------------------------------------------------------------
-- Each as ai_product gives it, in the order asked (null for one that is not for sale).
create or replace function public.ai_products(p_product_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb := '[]'::jsonb;
  i int;
begin
  perform public._ai_can_read();
  for i in 1 .. least(coalesce(array_length(p_product_ids, 1), 0), 30) loop
    v := v || jsonb_build_array(public.ai_product(p_product_ids[i]));
  end loop;
  return v;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. The rest of an answer
-- -----------------------------------------------------------------------------
-- {cards: [{product_id, title, subtitle, feature, image_url, url}], taking: [...], after: [text], lang, at, tries}:
-- what is still to send. `cards` wait, `taking` are the few one server call is sending now, `after` goes once every
-- product has gone (the question which one to order), `at` names the answer it belongs to, `tries` counts the server
-- calls in a row that could send nothing (-1 right after a product went).
-- unsent_at: when a call last saved, took or ticked off (a rest nobody touched for 45 seconds is picked up by the
-- every-minute run). unsent_saved_at: when the answer left it (after 15 minutes it is dropped, never sent late).
alter table public.ai_conversations add column if not exists unsent jsonb;
alter table public.ai_conversations add column if not exists unsent_at timestamptz;
alter table public.ai_conversations add column if not exists unsent_saved_at timestamptz;
alter table public.ai_conversations drop constraint if exists ai_conversations_unsent_check;
alter table public.ai_conversations add constraint ai_conversations_unsent_check check (unsent is null or jsonb_typeof(unsent) = 'object');
create index if not exists ai_conversations_unsent_idx on public.ai_conversations (unsent_at) where unsent is not null;

-- A new answer's rest (an earlier answer's rest gives way to it).
create or replace function public.ai_unsent_save(p_conversation uuid, p_unsent jsonb)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_require_service();
  if p_unsent is null or jsonb_typeof(p_unsent) <> 'object' or jsonb_typeof(p_unsent -> 'cards') <> 'array'
     or jsonb_array_length(p_unsent -> 'cards') not between 1 and 20 or coalesce(p_unsent ->> 'at', '') = '' or length(p_unsent::text) > 60000 then
    raise exception 'VALIDATION: nothing to keep for later' using errcode = '22023';
  end if;
  update public.ai_conversations set unsent = jsonb_build_object('cards', p_unsent -> 'cards', 'taking', '[]'::jsonb,
      'after', case when jsonb_typeof(p_unsent -> 'after') = 'array' then p_unsent -> 'after' else '[]'::jsonb end,
      'lang', coalesce(p_unsent ->> 'lang', 'EN'), 'at', p_unsent ->> 'at', 'tries', 0),
    unsent_at = now(), unsent_saved_at = now(), updated_at = now()
  where conversation_id = p_conversation;
  if not found then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0001';
  end if;
  return true;
end;
$$;

-- The next products for one server call, at most p_max: only what that call sends now. The ones after them stay
-- here, so a call that dies loses nothing: what it took and did not send (ai_unsent_next was not called for it) goes
-- first again in the next call. Nothing is handed over while the customer waits for a new answer (that answer stops
-- the rest: ai_unsent_stop). Dropped when a person has the chat, or 15 minutes after the answer.
-- A product that cannot be sent does not hold the others up for ever: `tries` in the answer counts the calls in a
-- row that sent nothing (the server sends the first product without its photo on the 2nd and the 4th); after two the
-- first product is left out, after four the rest is dropped (the customer cannot be reached).
drop function if exists public.ai_unsent_take(uuid);
create or replace function public.ai_unsent_take(p_conversation uuid, p_max int default 5)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_conversations;
  v_all jsonb;
  v_kept jsonb := '[]'::jsonb;
  v_taking jsonb := '[]'::jsonb;
  v_rest jsonb := '[]'::jsonb;
  v_tries int;
  n int;
  k int;
  i int;
begin
  perform public._ai_require_service();
  select * into v from public.ai_conversations where conversation_id = p_conversation for update;
  if v.conversation_id is null or v.unsent is null then
    return null;
  end if;
  if v.mode = 'HUMAN' or coalesce(v.paused_until, now() - interval '1 second') > now()
     or coalesce(v.unsent_saved_at, v.unsent_at) < now() - interval '15 minutes' then
    update public.ai_conversations set unsent = null, unsent_at = null, unsent_saved_at = null where conversation_id = p_conversation;
    return null;
  end if;
  -- A customer message waits for an answer, or one is being written: nothing more of this one goes.
  if v.due_at is not null or (v.lease_id is not null and v.lease_until > now()) then
    return null;
  end if;
  v_all := coalesce(v.unsent -> 'taking', '[]'::jsonb) || coalesce(v.unsent -> 'cards', '[]'::jsonb);
  -- Products taken by the call before and still here: that call sent nothing, unless a product went since (-1).
  v_tries := coalesce((v.unsent ->> 'tries')::int, 0);
  if jsonb_array_length(coalesce(v.unsent -> 'taking', '[]'::jsonb)) > 0 and v_tries >= 0 then
    v_tries := v_tries + 1;
  else
    v_tries := 0;
  end if;
  if v_tries >= 4 then
    update public.ai_conversations set unsent = null, unsent_at = null, unsent_saved_at = null where conversation_id = p_conversation;
    return null;
  end if;
  if v_tries = 2 then
    -- The first product could not be sent twice (the second time without its photo): the others go without it.
    for i in 1 .. jsonb_array_length(v_all) - 1 loop
      v_kept := v_kept || jsonb_build_array(v_all -> i);
    end loop;
    v_all := v_kept;
  end if;
  n := jsonb_array_length(v_all);
  k := least(least(greatest(coalesce(p_max, 5), 0), 10), n);
  for i in 0 .. k - 1 loop
    v_taking := v_taking || jsonb_build_array(v_all -> i);
  end loop;
  for i in k .. n - 1 loop
    v_rest := v_rest || jsonb_build_array(v_all -> i);
  end loop;
  update public.ai_conversations
  set unsent = jsonb_set(jsonb_set(jsonb_set(v.unsent, '{taking}', v_taking), '{cards}', v_rest), '{tries}', to_jsonb(v_tries)), unsent_at = now()
  where conversation_id = p_conversation;
  return jsonb_build_object('cards', v_taking, 'left', n - k, 'lang', v.unsent ->> 'lang', 'at', v.unsent ->> 'at', 'tries', v_tries);
end;
$$;

-- One product of those taken has gone (the first of them). True while the next one may go: false once the customer
-- wrote again, a person took the chat, or the rest is no longer this answer's (p_at).
create or replace function public.ai_unsent_next(p_conversation uuid, p_at text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_conversations;
  v_taking jsonb := '[]'::jsonb;
  i int;
begin
  perform public._ai_require_service();
  select * into v from public.ai_conversations where conversation_id = p_conversation for update;
  if v.conversation_id is null or v.unsent is null or (v.unsent ->> 'at') is distinct from p_at then
    return false;
  end if;
  for i in 1 .. jsonb_array_length(coalesce(v.unsent -> 'taking', '[]'::jsonb)) - 1 loop
    v_taking := v_taking || jsonb_build_array(v.unsent -> 'taking' -> i);
  end loop;
  update public.ai_conversations set unsent = jsonb_set(jsonb_set(v.unsent, '{taking}', v_taking), '{tries}', '-1'::jsonb), unsent_at = now()
  where conversation_id = p_conversation;
  return not (v.mode = 'HUMAN' or coalesce(v.paused_until, now() - interval '1 second') > now()
     or v.due_at is not null or (v.lease_id is not null and v.lease_until > now()));
end;
$$;

-- Every product has gone: the words after them (the question which one to order), once, and the rest is over.
-- Null while products still wait, after a newer answer, or when nothing more should go (the customer wrote again,
-- a person has the chat).
create or replace function public.ai_unsent_finish(p_conversation uuid, p_at text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_conversations;
begin
  perform public._ai_require_service();
  select * into v from public.ai_conversations where conversation_id = p_conversation for update;
  if v.conversation_id is null or v.unsent is null or (v.unsent ->> 'at') is distinct from p_at
     or jsonb_array_length(coalesce(v.unsent -> 'cards', '[]'::jsonb)) > 0 or jsonb_array_length(coalesce(v.unsent -> 'taking', '[]'::jsonb)) > 0 then
    return null;
  end if;
  update public.ai_conversations set unsent = null, unsent_at = null, unsent_saved_at = null where conversation_id = p_conversation;
  if v.mode = 'HUMAN' or coalesce(v.paused_until, now() - interval '1 second') > now()
     or v.due_at is not null or (v.lease_id is not null and v.lease_until > now()) then
    return null;
  end if;
  return coalesce(v.unsent -> 'after', '[]'::jsonb);
end;
$$;

-- The customer wrote again (a new answer starts): what was still to send is not sent any more (no call takes from it
-- while a message waits for an answer). The new answer reads which products did not go (ai_unsent_peek), so it knows
-- they were not shown and can show them when the customer still wants them, and drops them once it has answered
-- (ai_unsent_stop). Read first and dropped after, so an answer that fails and is tried again still knows.
create or replace function public.ai_unsent_peek(p_conversation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_conversations;
begin
  perform public._ai_require_service();
  select * into v from public.ai_conversations where conversation_id = p_conversation;
  if v.conversation_id is null or v.unsent is null then
    return null;
  end if;
  return jsonb_build_object('cards', coalesce(v.unsent -> 'taking', '[]'::jsonb) || coalesce(v.unsent -> 'cards', '[]'::jsonb),
    'lang', v.unsent ->> 'lang', 'at', v.unsent ->> 'at');
end;
$$;

-- Drops what an earlier answer still had to send (p_at: only that answer's, so a newer answer's own rest stays).
drop function if exists public.ai_unsent_stop(uuid);
create or replace function public.ai_unsent_stop(p_conversation uuid, p_at text default null)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_conversations;
begin
  perform public._ai_require_service();
  select * into v from public.ai_conversations where conversation_id = p_conversation for update;
  if v.conversation_id is null or v.unsent is null or (p_at is not null and (v.unsent ->> 'at') is distinct from p_at) then
    return false;
  end if;
  update public.ai_conversations set unsent = null, unsent_at = null, unsent_saved_at = null where conversation_id = p_conversation;
  return true;
end;
$$;

-- This store's answers whose rest no call is sending (the call asked for did not come, or died): the every-minute
-- run sends them. 45 seconds without a call taking from it: longer than one call lasts.
create or replace function public.ai_unsent_due(p_limit int default 10)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_require_service();
  update public.ai_conversations set unsent = null, unsent_at = null, unsent_saved_at = null
  where unsent is not null and coalesce(unsent_saved_at, unsent_at) < now() - interval '15 minutes';
  return coalesce((select jsonb_agg(conversation_id) from (
    select conversation_id from public.ai_conversations where unsent is not null and unsent_at < now() - interval '45 seconds'
    order by unsent_at limit least(greatest(coalesce(p_limit, 10), 1), 50)) d), '[]'::jsonb);
end;
$$;

-- The every-minute run also wakes for them.
create or replace function public.ai_due()
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.ai_conversations where due_at <= now() + interval '5 seconds')
      or exists (select 1 from public.ai_conversations where lease_id is not null and lease_until < now())
      or exists (select 1 from public.ai_conversations where unsent is not null and unsent_at < now() - interval '45 seconds')
      or exists (select 1 from public.ai_settings where photos_requested_at is not null and enabled)
$$;

-- Asks the server for the next call now (as the every-minute run does, without waiting for it). False where it
-- cannot (no pg_net, no cron secret): the caller then carries on by itself.
insert into public.tenancy_exempt_functions (name, reason)
values ('ai_kick', 'Reads the cron secret (Vault) and calls the server (pg_net); checks the conversation is the calling store''s')
on conflict (name) do nothing;

create or replace function public.ai_kick(p_conversation uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid;
  v_secret text;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select c.merchant_id into v_merchant from public.ai_conversations c
  where c.conversation_id = p_conversation and c.merchant_id = public.current_merchant_id() and c.unsent is not null;
  if v_merchant is null then
    return false;
  end if;
  begin
    if not exists (select 1 from pg_extension where extname = 'pg_net') then
      return false;
    end if;
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
    if v_secret is null then
      return false;
    end if;
    perform net.http_post(
      url := 'https://fullfilio.com/functions/v1/inbox',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
      body := jsonb_build_object('action', 'ai_continue', 'conversation_id', p_conversation, 'merchant_id', v_merchant),
      timeout_milliseconds := 60000);
    return true;
  exception when others then
    return false;
  end;
end;
$$;

revoke all on function public.ai_products_save(jsonb), public.ai_products(uuid[]), public.ai_unsent_save(uuid, jsonb), public.ai_unsent_take(uuid, int),
  public.ai_unsent_next(uuid, text), public.ai_unsent_finish(uuid, text), public.ai_unsent_peek(uuid), public.ai_unsent_stop(uuid, text), public.ai_unsent_due(int),
  public.ai_kick(uuid) from public, anon, authenticated;
grant execute on function public.ai_products_save(jsonb), public.ai_products(uuid[]) to authenticated, service_role;
grant execute on function public.ai_unsent_save(uuid, jsonb), public.ai_unsent_take(uuid, int), public.ai_unsent_next(uuid, text), public.ai_unsent_finish(uuid, text),
  public.ai_unsent_peek(uuid), public.ai_unsent_stop(uuid, text), public.ai_unsent_due(int), public.ai_kick(uuid) to service_role;

select public._tenancy_own_functions();
