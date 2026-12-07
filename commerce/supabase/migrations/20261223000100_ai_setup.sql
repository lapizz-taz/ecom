-- =============================================================================
-- AI assistant: the setup (7 Dec 2026)
--
-- Before it answers customers, the assistant asks the store what it needs to know, in steps:
--   1  the store and what it sells
--   2  delivery charges by area, and a free-delivery offer: the store's own delivery zones and its "free delivery
--      over" setting, which New Order, the website and the assistant's own price check already use (one source)
--   3  delivery times per area, and places the store does not deliver to
--   4  payment methods, and when an advance is needed
--   5  orders: in the chat, or a link to the website; what to collect
--   6  product details to share from the catalog (price, stock, sizes, colours), and extra ones (fit, care)
--   7  returns and exchanges: days, conditions, who pays the delivery charge
--   8  order updates: tracking, changes, cancelling, and what to ask for to find an order
--   9  reply style: the language, and one example reply in the brand's voice
--   10 human support: when to hand a chat over, who receives it, support hours
-- then the questions every store gets (common questions with their usual reply, "price koto?", opening the parcel
-- before paying, pickup, a sold-out item, when an order counts as confirmed), and, when they apply, questions for
-- stores that take orders in chat and about the products (size chart, jewellery care, adjustable lengths, photo
-- matches, gifts, pre-orders).
--
--   * The answers live in ai_settings.knowledge (whitelisted keys, trimmed); per-product facts in ai_product_facts.
--     Some answers set the settings they mean: orders in the chat or by a link (can_take_orders), when an order
--     counts as confirmed (order_after), tracking and changes, the reply language, when to hand over.
--   * Common questions become approved answers (ai_example_save, as before).
--   * The assistant can be turned on only once the setup is finished (ai_settings_save says SETUP_NEEDED).
--   * A chat handed to the team (Unreplied or a ticket) is assigned to the person chosen in step 10.
--   * _ai_context gives the engine the answers and the delivery areas; ai_product gives a product's facts.
--
-- Safe to re-run. Needs 20261222000100_ai_assistant.sql and 20261222000200_ai_inbox_queues.sql.
-- =============================================================================

-- ---------------------------------------------------------------- columns and tables
alter table public.ai_settings add column if not exists knowledge jsonb not null default '{}'::jsonb;
alter table public.ai_settings drop constraint if exists ai_settings_knowledge_check;
alter table public.ai_settings add constraint ai_settings_knowledge_check
  check (jsonb_typeof(knowledge) = 'object' and length(knowledge::text) <= 40000);
alter table public.ai_settings add column if not exists setup_step int not null default 0;
alter table public.ai_settings drop constraint if exists ai_settings_setup_step_check;
alter table public.ai_settings add constraint ai_settings_setup_step_check check (setup_step between 0 and 50);
alter table public.ai_settings add column if not exists setup_done_at timestamptz;
alter table public.ai_settings add column if not exists handoff_assignee uuid references public.profiles(id) on delete set null;

-- What the store knows about one product that the catalog does not say (jewellery care, adjustable lengths, pre-order).
create table if not exists public.ai_product_facts (
  product_id uuid primary key references public.products(id) on delete cascade,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  water_resistant boolean,
  tarnish_resistant boolean,
  sensitive_skin boolean,
  adjustable boolean,
  length_min text check (length(length_min) <= 40),
  length_max text check (length(length_max) <= 40),
  preorder boolean not null default false,
  note text check (length(note) <= 500),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists ai_product_facts_merchant_idx on public.ai_product_facts (merchant_id);

do $$
declare t text;
begin
  foreach t in array array['ai_product_facts'] loop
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

-- ---------------------------------------------------------------- answers
-- The answers the setup keeps, each with its kind: a number is the longest text allowed; "int" a whole number of
-- days; "bool" yes or no; "list" a few short choices. Anything else is dropped; an empty answer is removed.
create or replace function public._ai_setup_spec()
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select '{
    "store_name": 120, "sells": 600,
    "no_delivery": 400,
    "payment_methods": "list", "advance_rule": 40, "advance_note": 400,
    "order_mode": 10, "website_url": 300, "collect": "list",
    "lookup": "list", "product_extra": 1500,
    "return_days": "int", "return_conditions": 800, "return_pays_damaged": 20, "return_pays_wrong": 20, "return_pays_mind": 20,
    "find_by": "list", "cancel_how": 20, "updates_note": 400,
    "style_example": 600,
    "support_hours": 200,
    "price_ask": "list",
    "open_parcel": 20, "open_parcel_check": 300,
    "pickup": "bool", "pickup_address": 300, "pickup_hours": 200, "pickup_note": 300,
    "sold_out": "list",
    "confirmed_when": 20,
    "repeat_back": "list",
    "combine": 20, "combine_delivery": 20, "combine_note": 300,
    "last_price": 400, "advance_verify": 400, "damaged_send": 400, "late_delivery": 400,
    "size_chart": 1500, "size_ask": 200,
    "photo_matches": 20,
    "gift_wrap": "bool", "gift_note": "bool", "gift_hide_price": "bool", "gift_charge": 100,
    "preorder_advance": 200, "preorder_days": 100, "preorder_note": 300
  }'::jsonb
$$;

-- p trimmed to the known answers; an answer sent as null or empty comes back as null (the caller removes it).
create or replace function public._ai_clean_knowledge(p jsonb)
returns jsonb
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_spec jsonb := public._ai_setup_spec();
  v_out jsonb := '{}'::jsonb;
  r record;
  v_kind jsonb;
  v_text text;
  v_list jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return v_out;
  end if;
  for r in select key, value from jsonb_each(p) loop
    v_kind := v_spec -> r.key;
    continue when v_kind is null;
    if r.value is null or jsonb_typeof(r.value) = 'null' then
      v_out := v_out || jsonb_build_object(r.key, null);
    elsif jsonb_typeof(v_kind) = 'number' then
      v_text := case when jsonb_typeof(r.value) in ('string', 'number') then btrim(r.value #>> '{}') end;
      v_out := v_out || jsonb_build_object(r.key, nullif(left(coalesce(v_text, ''), (v_kind #>> '{}')::int), ''));
    elsif v_kind #>> '{}' = 'int' then
      v_out := v_out || jsonb_build_object(r.key,
        case when jsonb_typeof(r.value) = 'number' or (jsonb_typeof(r.value) = 'string' and r.value #>> '{}' ~ '^\s*\d{1,3}\s*$')
             then least(greatest(round((r.value #>> '{}')::numeric)::int, 0), 365) end);
    elsif v_kind #>> '{}' = 'bool' then
      v_out := v_out || jsonb_build_object(r.key, case when jsonb_typeof(r.value) = 'boolean' then r.value end);
    elsif v_kind #>> '{}' = 'list' then
      select coalesce(jsonb_agg(x.v), '[]'::jsonb) into v_list
      from (select left(btrim(e), 40) as v from jsonb_array_elements_text(case when jsonb_typeof(r.value) = 'array' then r.value else '[]'::jsonb end) e
            where length(btrim(e)) > 0 limit 12) x;
      v_out := v_out || jsonb_build_object(r.key, case when jsonb_array_length(v_list) > 0 then v_list end);
    end if;
  end loop;
  return v_out;
end;
$$;

-- What the setup still needs before the assistant can be turned on.
create or replace function public._ai_setup_missing(p_knowledge jsonb)
returns text[]
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  k jsonb := coalesce(p_knowledge, '{}'::jsonb);
  v text[] := '{}';
begin
  if nullif(btrim(coalesce(k ->> 'sells', '')), '') is null then
    v := array_append(v, 'What you sell');
  end if;
  if not exists (select 1 from public.delivery_zones z where z.is_active) then
    v := array_append(v, 'Delivery charges');
  end if;
  if coalesce(jsonb_array_length(case when jsonb_typeof(k -> 'payment_methods') = 'array' then k -> 'payment_methods' end), 0) = 0 then
    v := array_append(v, 'Payment methods');
  end if;
  if coalesce(k ->> 'order_mode', '') not in ('CHAT', 'LINK', 'BOTH') then
    v := array_append(v, 'How customers order');
  elsif k ->> 'order_mode' in ('LINK', 'BOTH') and nullif(btrim(coalesce(k ->> 'website_url', '')), '') is null then
    v := array_append(v, 'Your website link');
  end if;
  if k -> 'return_days' is null then
    v := array_append(v, 'Returns and exchanges');
  end if;
  return v;
end;
$$;

-- Everything the setup shows: the answers so far, the settings they touch, the store's delivery areas and
-- free-delivery offer, the team (who receives handovers), the products (per-product facts) and what is missing.
create or replace function public.ai_setup_view()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  s public.ai_settings := public._ai_settings();
  v_store jsonb := public._ai_store();
begin
  perform public.require_permission('inbox.view');
  return jsonb_build_object(
    'knowledge', coalesce(s.knowledge, '{}'::jsonb),
    'step', coalesce(s.setup_step, 0),
    'done_at', s.setup_done_at,
    'missing', to_jsonb(public._ai_setup_missing(s.knowledge)),
    'settings', jsonb_build_object(
      'enabled', s.enabled, 'reply_language', s.reply_language, 'can_take_orders', s.can_take_orders,
      'can_track_orders', s.can_track_orders, 'can_change_orders', s.can_change_orders, 'order_after', s.order_after,
      'handover_notes', coalesce(s.handover_notes, ''), 'handoff_message', s.handoff_message, 'handoff_assignee', s.handoff_assignee),
    'store', jsonb_build_object(
      'name', (select name from public.merchants where id = public.current_merchant_id()),
      'platform', v_store ->> 'platform',
      'website', (select 'https://' || c.shop_domain from public.sales_channels c where c.id = nullif(v_store ->> 'id', '')::uuid)),
    'delivery', jsonb_build_object(
      'zones', coalesce((
        select jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'districts', to_jsonb(z.districts), 'areas', to_jsonb(z.areas),
          'charge', z.charge, 'return_charge', z.return_charge, 'estimated_days', z.estimated_days, 'is_default', z.is_default,
          'sort_order', z.sort_order) order by z.is_default, z.sort_order, z.name)
        from public.delivery_zones z where z.is_active), '[]'::jsonb),
      'free_over', public.setting_numeric('delivery', array['free_delivery_threshold'], 0),
      'can_edit', public.has_permission('settings.manage')),
    'team', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.full_name), ''), 'Team member'), 'role', r.name)
        order by p.full_name)
      from public.profiles p left join public.roles r on r.id = p.role_id
      where p.is_active and p.removed_at is null), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'category', x.category, 'image', x.image) order by x.name)
      from (select p.id, p.name, (select name from public.categories where id = p.category_id) as category,
                   (select pi.url from public.product_images pi where pi.product_id = p.id order by pi.is_primary desc, pi.position limit 1) as image
            from public.products p where p.status = 'ACTIVE' order by p.updated_at desc limit 400) x), '[]'::jsonb),
    'facts', coalesce((
      select jsonb_agg(jsonb_build_object('product_id', f.product_id, 'water_resistant', f.water_resistant, 'tarnish_resistant', f.tarnish_resistant,
        'sensitive_skin', f.sensitive_skin, 'adjustable', f.adjustable, 'length_min', f.length_min, 'length_max', f.length_max,
        'preorder', f.preorder, 'note', f.note))
      from public.ai_product_facts f), '[]'::jsonb),
    'can_manage', public.has_permission('inbox.manage'));
end;
$$;

-- Saves a step: answers (merged; null removes one), the settings they mean, who receives handovers, per-product
-- facts and the step reached. finish: true checks nothing required is missing and marks the setup finished.
create or replace function public.ai_setup_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old public.ai_settings := public._ai_settings();
  v_new jsonb;
  v_mode text;
  v_confirmed text;
  v_lang text := nullif(p #>> '{settings,reply_language}', '');
  v_assignee uuid;
  v_missing text[];
  r record;
  f jsonb;
  v_product uuid;
begin
  perform public.require_permission('inbox.manage');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION: nothing to save' using errcode = '22023';
  end if;
  v_new := jsonb_strip_nulls(coalesce(v_old.knowledge, '{}'::jsonb) || public._ai_clean_knowledge(p -> 'knowledge'));
  if length(v_new::text) > 40000 then
    raise exception 'VALIDATION: the answers are too long; shorten the longest ones' using errcode = '22023';
  end if;
  v_mode := v_new ->> 'order_mode';
  v_confirmed := v_new ->> 'confirmed_when';
  if v_lang is not null and v_lang not in ('AUTO', 'BN', 'EN', 'BANGLISH') then
    raise exception 'VALIDATION: choose Auto, Bangla, English or Banglish' using errcode = '22023';
  end if;
  if p ? 'handoff_assignee' then
    v_assignee := nullif(p ->> 'handoff_assignee', '')::uuid;
    if v_assignee is not null and not exists (select 1 from public.profiles where id = v_assignee and is_active and removed_at is null) then
      raise exception 'VALIDATION: choose an active member of your team' using errcode = '22023';
    end if;
  else
    v_assignee := v_old.handoff_assignee;
  end if;

  insert into public.ai_settings (merchant_id) values (public.current_merchant_id()) on conflict (merchant_id) do nothing;
  update public.ai_settings set
    knowledge = v_new,
    setup_step = case when p ? 'step' and p ->> 'step' ~ '^\d{1,2}$' then least((p ->> 'step')::int, 50) else setup_step end,
    can_take_orders = case when v_mode in ('CHAT', 'BOTH') then true when v_mode = 'LINK' then false else can_take_orders end,
    order_after = case v_confirmed when 'DETAILS' then 'CONFIRM' when 'ADVANCE' then 'PENDING' when 'TEAM' then 'PENDING' else order_after end,
    reply_language = coalesce(v_lang, reply_language),
    can_track_orders = coalesce((p #>> '{settings,can_track_orders}')::boolean, can_track_orders),
    can_change_orders = coalesce((p #>> '{settings,can_change_orders}')::boolean, can_change_orders),
    handover_notes = case when p #> '{settings,handover_notes}' is not null
                          then nullif(btrim(left(coalesce(p #>> '{settings,handover_notes}', ''), 1000)), '') else handover_notes end,
    handoff_assignee = v_assignee,
    updated_by = auth.uid(), updated_at = now()
  where merchant_id = public.current_merchant_id();

  -- Facts about single products (only products of this store; a row with nothing known is removed).
  for r in select value from jsonb_array_elements(case when jsonb_typeof(p -> 'facts') = 'array' then p -> 'facts' else '[]'::jsonb end) limit 500 loop
    f := r.value;
    v_product := case when f ->> 'product_id' ~ '^[0-9a-fA-F-]{36}$' then (f ->> 'product_id')::uuid end;
    continue when v_product is null or not exists (select 1 from public.products where id = v_product);
    if (f ->> 'water_resistant') is null and (f ->> 'tarnish_resistant') is null and (f ->> 'sensitive_skin') is null
       and (f ->> 'adjustable') is null and nullif(btrim(coalesce(f ->> 'length_min', '')), '') is null
       and nullif(btrim(coalesce(f ->> 'length_max', '')), '') is null and not coalesce((f ->> 'preorder')::boolean, false)
       and nullif(btrim(coalesce(f ->> 'note', '')), '') is null then
      delete from public.ai_product_facts where product_id = v_product;
    else
      insert into public.ai_product_facts as x (product_id, merchant_id, water_resistant, tarnish_resistant, sensitive_skin, adjustable,
        length_min, length_max, preorder, note, updated_by, updated_at)
      values (v_product, public.current_merchant_id(), (f ->> 'water_resistant')::boolean, (f ->> 'tarnish_resistant')::boolean,
        (f ->> 'sensitive_skin')::boolean, (f ->> 'adjustable')::boolean,
        nullif(btrim(left(coalesce(f ->> 'length_min', ''), 40)), ''), nullif(btrim(left(coalesce(f ->> 'length_max', ''), 40)), ''),
        coalesce((f ->> 'preorder')::boolean, false), nullif(btrim(left(coalesce(f ->> 'note', ''), 500)), ''), auth.uid(), now())
      on conflict (product_id) do update set
        water_resistant = excluded.water_resistant, tarnish_resistant = excluded.tarnish_resistant, sensitive_skin = excluded.sensitive_skin,
        adjustable = excluded.adjustable, length_min = excluded.length_min, length_max = excluded.length_max, preorder = excluded.preorder,
        note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    end if;
  end loop;

  if coalesce((p ->> 'finish')::boolean, false) then
    v_missing := public._ai_setup_missing(v_new);
    if cardinality(v_missing) > 0 then
      raise exception 'SETUP_INCOMPLETE: still to answer: %', array_to_string(v_missing, ', ') using errcode = 'P0001';
    end if;
    update public.ai_settings set setup_done_at = coalesce(setup_done_at, now()) where merchant_id = public.current_merchant_id();
    perform public.log_audit('ai.setup_finished', 'ai_settings', null, null, jsonb_build_object('answers', (select count(*) from jsonb_object_keys(v_new))));
  end if;
  return public.ai_setup_view();
end;
$$;

-- ---------------------------------------------------------------- settings: turning it on needs the setup
create or replace function public.ai_settings_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_platform jsonb := public._platform_ai_settings();
  v_old public.ai_settings := public._ai_settings();
  v_channels uuid[] := coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'channel_ids', to_jsonb(v_old.channel_ids)))::uuid), '{}'::uuid[]);
  v_enabled boolean := coalesce((p ->> 'enabled')::boolean, v_old.enabled);
  v_handoff text := btrim(coalesce(p ->> 'handoff_message', v_old.handoff_message, ''));
  v_bad text;
begin
  perform public.require_permission('inbox.manage');
  if v_enabled and not coalesce(v_old.enabled, false) and v_old.setup_done_at is null then
    raise exception 'SETUP_NEEDED: finish the setup first (AI assistant → Setup), so the assistant knows your delivery, payment and return rules'
      using errcode = 'P0001';
  end if;
  if cardinality(v_channels) > 50 then
    raise exception 'VALIDATION: choose at most 50 channels' using errcode = '22023';
  end if;
  select string_agg(x::text, ', ') into v_bad from unnest(v_channels) x
  where not exists (select 1 from public.inbox_channels c where c.id = x and c.status <> 'DISCONNECTED');
  if v_bad is not null then
    raise exception 'VALIDATION: a chosen channel is not connected to this store' using errcode = '22023';
  end if;
  if not coalesce((v_platform ->> 'instagram_approved')::boolean, false)
     and exists (select 1 from public.inbox_channels c where c.id = any(v_channels) and c.platform = 'INSTAGRAM'
                 and not (c.id = any(coalesce(v_old.channel_ids, '{}'::uuid[])))) then
    raise exception 'VALIDATION: Instagram replies stay off until Meta approves Fullfilio for Instagram messages' using errcode = '22023';
  end if;
  if coalesce(p ->> 'reply_language', v_old.reply_language) not in ('AUTO', 'BN', 'EN', 'BANGLISH') then
    raise exception 'VALIDATION: choose Auto, Bangla, English or Banglish' using errcode = '22023';
  end if;
  if coalesce(p ->> 'order_after', v_old.order_after) not in ('PENDING', 'CONFIRM') then
    raise exception 'VALIDATION: choose what happens to an order the assistant takes' using errcode = '22023';
  end if;
  if length(v_handoff) = 0 or length(v_handoff) > 500 then
    raise exception 'VALIDATION: write a handoff message of up to 500 characters' using errcode = '22023';
  end if;

  insert into public.ai_settings as a (merchant_id, enabled, channel_ids, reply_language, can_take_orders, can_track_orders, can_change_orders,
    order_after, pause_minutes, shop_notes, handover_notes, handoff_message, photos_requested_at, updated_by, updated_at)
  values (public.current_merchant_id(), v_enabled, v_channels, coalesce(p ->> 'reply_language', v_old.reply_language),
    coalesce((p ->> 'can_take_orders')::boolean, v_old.can_take_orders), coalesce((p ->> 'can_track_orders')::boolean, v_old.can_track_orders),
    coalesce((p ->> 'can_change_orders')::boolean, v_old.can_change_orders), coalesce(p ->> 'order_after', v_old.order_after),
    least(greatest(coalesce((p ->> 'pause_minutes')::int, v_old.pause_minutes), 0), 10080),
    nullif(btrim(left(coalesce(p ->> 'shop_notes', v_old.shop_notes, ''), 4000)), ''),
    nullif(btrim(left(coalesce(p ->> 'handover_notes', v_old.handover_notes, ''), 1000)), ''),
    v_handoff,
    case when v_enabled and not coalesce(v_old.enabled, false) then now() else v_old.photos_requested_at end,
    auth.uid(), now())
  on conflict (merchant_id) do update set
    enabled = excluded.enabled, channel_ids = excluded.channel_ids, reply_language = excluded.reply_language,
    can_take_orders = excluded.can_take_orders, can_track_orders = excluded.can_track_orders, can_change_orders = excluded.can_change_orders,
    order_after = excluded.order_after, pause_minutes = excluded.pause_minutes, shop_notes = excluded.shop_notes,
    handover_notes = excluded.handover_notes, handoff_message = excluded.handoff_message, photos_requested_at = excluded.photos_requested_at,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at;

  if not v_enabled then
    update public.ai_conversations set due_at = null where due_at is not null;
  end if;
  perform public.log_audit('ai.settings_saved', 'ai_settings', null,
    jsonb_build_object('enabled', v_old.enabled, 'channels', cardinality(coalesce(v_old.channel_ids, '{}'::uuid[])), 'reply_language', v_old.reply_language),
    jsonb_build_object('enabled', v_enabled, 'channels', cardinality(v_channels), 'reply_language', coalesce(p ->> 'reply_language', v_old.reply_language)));
  return public.ai_settings_view();
end;
$$;

-- ---------------------------------------------------------------- the engine: answers, delivery areas, product facts
create or replace function public._ai_context(p_conversation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  ch public.inbox_channels;
  a public.ai_conversations;
  s public.ai_settings := public._ai_settings();
begin
  select * into c from public.inbox_conversations where id = p_conversation;
  select * into ch from public.inbox_channels where id = c.channel_id;
  select * into a from public.ai_conversations where conversation_id = c.id;
  return jsonb_build_object(
    'conversation', jsonb_build_object('id', c.id, 'thread_key', c.thread_key, 'customer_name', c.customer_name,
      'customer_phone', c.customer_phone, 'customer_address', c.customer_address, 'linked_order_id', c.linked_order_id,
      'last_customer_message_at', c.last_customer_message_at),
    'channel', jsonb_build_object('id', ch.id, 'platform', ch.platform, 'name', ch.name, 'external_id', ch.external_id, 'page_id', ch.page_id,
      'status', ch.status),
    'shop', jsonb_build_object('name', (select name from public.merchants where id = c.merchant_id)),
    'settings', jsonb_build_object('reply_language', s.reply_language, 'can_take_orders', s.can_take_orders,
      'can_track_orders', s.can_track_orders, 'can_change_orders', s.can_change_orders, 'order_after', s.order_after,
      'shop_notes', coalesce(s.shop_notes, ''), 'handover_notes', coalesce(s.handover_notes, ''), 'handoff_message', s.handoff_message,
      'setup', coalesce(s.knowledge, '{}'::jsonb)),
    'delivery', public._ai_delivery(),
    'preorders', coalesce((
      select jsonb_agg(x.name) from (select p.name from public.ai_product_facts f join public.products p on p.id = f.product_id
                                      where f.preorder and p.status = 'ACTIVE' order by p.name limit 30) x), '[]'::jsonb),
    'platform', public._platform_ai_settings() - 'has_key',
    'state', jsonb_build_object('memory', coalesce(a.memory, '{}'::jsonb), 'pending', a.pending, 'language', a.language,
      'verified_order_ids', to_jsonb(coalesce(a.verified_order_ids, '{}'::uuid[])), 'answered_until', a.answered_until, 'queue', a.queue),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'body', m.body, 'attachments', m.attachments,
        'transcript', m.transcript, 'created_at', m.created_at, 'auto_kind', m.auto_kind, 'staff', m.sent_by is not null,
        'external_id', m.external_id, 'status', m.status) order by m.created_at)
      from (select * from public.inbox_messages where conversation_id = c.id and status <> 'FAILED'
            order by created_at desc limit 40) m), '[]'::jsonb),
    'examples', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'customer', e.customer_text, 'reply', e.reply_text, 'note', e.note) order by e.created_at desc)
      from (select * from public.ai_examples where enabled and status = 'APPROVED' order by created_at desc limit 500) e), '[]'::jsonb));
end;
$$;

-- The store's delivery areas (charge, days, return charge) and its free-delivery offer, as the assistant tells them.
create or replace function public._ai_delivery()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'zones', coalesce((
      select jsonb_agg(jsonb_build_object('name', z.name, 'charge', z.charge, 'return_charge', z.return_charge, 'estimated_days', z.estimated_days,
        'is_default', z.is_default, 'districts', to_jsonb(z.districts), 'areas', to_jsonb(z.areas)) order by z.is_default, z.sort_order, z.name)
      from public.delivery_zones z where z.is_active), '[]'::jsonb),
    'free_over', public.setting_numeric('delivery', array['free_delivery_threshold'], 0))
$$;

-- A product as before, with what the store said about it in the setup.
create or replace function public.ai_product(p_product_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  p public.products;
  v_store jsonb := public._ai_store();
begin
  perform public._ai_can_read();
  select * into p from public.products where id = p_product_id and status = 'ACTIVE';
  if p.id is null then
    return null;
  end if;
  return jsonb_build_object(
    'product_id', p.id, 'name', p.name,
    'category', (select name from public.categories where id = p.category_id),
    'description', left(btrim(regexp_replace(regexp_replace(coalesce(nullif(p.short_description, ''), p.description, ''), '<[^>]*>', ' ', 'g'), '\s+', ' ', 'g')), 700),
    'option_names', to_jsonb(p.option_names),
    'shipping_note', p.shipping_note,
    'source', coalesce(lower(v_store ->> 'platform'), 'fullfilio'),
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object('variant_id', x.id, 'title', x.title, 'size', x.size, 'color', x.color, 'options', x.options,
        'price', x.price, 'compare_at_price', x.compare_at_price, 'in_stock', x.available is null or x.available > 0, 'available', x.available)
        order by x.position, x.title)
      from (select v.id, coalesce(nullif(v.title, ''), 'Default') as title, v.size, v.color, v.position,
              coalesce(public._ai_variant_options(v.id, v_store), v.option_values) as options,
              coalesce(v.price, p.price) as price, coalesce(v.compare_at_price, p.compare_at_price) as compare_at_price,
              public._ai_variant_available(v.id, p.track_inventory, v_store) as available
            from public.product_variants v where v.product_id = p.id and v.is_active) x), '[]'::jsonb),
    'images', coalesce((select jsonb_agg(x.url) from (select pi.url from public.product_images pi where pi.product_id = p.id
      order by pi.is_primary desc, pi.position limit 4) x), '[]'::jsonb),
    'facts', (select jsonb_strip_nulls(jsonb_build_object('water_resistant', f.water_resistant, 'tarnish_resistant', f.tarnish_resistant,
                'sensitive_skin', f.sensitive_skin, 'adjustable', f.adjustable, 'length_min', f.length_min, 'length_max', f.length_max,
                'preorder', case when f.preorder then true end, 'note', f.note))
              from public.ai_product_facts f where f.product_id = p.id));
end;
$$;

-- ---------------------------------------------------------------- handovers go to the person chosen in the setup
-- A chat that starts waiting for a person (Unreplied or a ticket) is assigned to them, unless someone already has it.
create or replace function public._ai_assign_handover()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_to uuid;
begin
  if new.queue in ('UNREPLIED', 'TICKET') and (tg_op = 'INSERT' or old.queue is distinct from new.queue) then
    select s.handoff_assignee into v_to from public.ai_settings s where s.merchant_id = new.merchant_id;
    if v_to is not null and exists (select 1 from public.profiles where id = v_to and is_active and removed_at is null) then
      update public.inbox_conversations set assigned_to = v_to where id = new.conversation_id and assigned_to is null;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists ai_conversations_assign_handover on public.ai_conversations;
create trigger ai_conversations_assign_handover after insert or update on public.ai_conversations
  for each row execute function public._ai_assign_handover();

-- ---------------------------------------------------------------- store reset
-- A full store reset also removes what the store said about its products.
do $$
declare
  v_def text := replace(pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure), E'\r', '');
  v_anchor text := $a$delete from public.ai_runs where merchant_id = p_merchant;$a$;
begin
  if position('ai_product_facts' in v_def) > 0 then
    return;
  end if;
  if position(v_anchor in v_def) = 0 then
    raise exception 'platform_store_reset: expected the AI assistant step';
  end if;
  v_def := replace(v_def, v_anchor, $b$delete from public.ai_product_facts where merchant_id = p_merchant;
    $b$ || v_anchor);
  execute v_def;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public._ai_setup_spec(), public._ai_clean_knowledge(jsonb), public._ai_setup_missing(jsonb), public._ai_delivery(),
  public._ai_assign_handover() from public, anon, authenticated;
revoke all on function public.ai_setup_view(), public.ai_setup_save(jsonb) from public, anon;
grant execute on function public.ai_setup_view(), public.ai_setup_save(jsonb) to authenticated;

select public._tenancy_own_functions();
