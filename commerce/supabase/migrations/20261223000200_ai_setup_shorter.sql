-- =============================================================================
-- AI assistant: a shorter setup, and pre-orders (7 Dec 2026, the owner's call, after 20261223000100_ai_setup.sql)
--
-- The setup keeps what only the store can say: its name and what it sells, delivery charges and times, payment and
-- advance, returns, the reply style, who handles handovers, three common questions, opening the parcel, pickup, and
-- pre-orders. It no longer asks how customers order (always in the chat), which product details to share, order
-- updates, "price koto?", sold out, when an order counts as confirmed, the order summary, several items, "last price
-- koto?", checking an advance, damaged or wrong items, late deliveries, or per-product care, sizes, lengths, photos
-- and gifts: the assistant handles those with common sense (the product's own description, its built-in rules).
--
--   * Pre-orders: the setup lists the products out of stock now; the store opens all of them (and any that run out
--     later: "preorder": "ALL") or the ones it picks (ai_settings.preorder_products), with the advance and how long a
--     pre-order takes. ai_product says pre_order for those. The assistant collects the customer's details and the
--     chat goes to a new AI Management queue, PREORDER (Pre-orders, after Unreplied), with the request written down
--     (ai_conversations.preorder_note); the assistant waits there, like Unreplied, until a team member replies.
--   * Answers saved to a removed question stay in ai_settings.knowledge but nothing reads them (none were saved when
--     this was written). Nothing about ordering is required; can_take_orders and order_after stay as set in Settings.
--   * Instagram needs no approval switch: an Instagram account is turned on like a Page or a WhatsApp number.
--   * The per-product answers of SQL 3 go: ai_product as before plus pre_order, and, while ai_product_facts is still
--     empty (it was), platform_store_reset without its line and the table dropped. With answers in it, both stay.
--
-- Safe to re-run. Needs 20261223000100_ai_setup.sql.
-- =============================================================================

-- ---------------------------------------------------------------- columns
alter table public.ai_settings add column if not exists preorder_products uuid[] not null default '{}';
alter table public.ai_conversations add column if not exists preorder_note text;
alter table public.ai_conversations drop constraint if exists ai_conversations_preorder_note_check;
alter table public.ai_conversations add constraint ai_conversations_preorder_note_check check (length(preorder_note) <= 1000);
alter table public.ai_conversations drop constraint if exists ai_conversations_queue_check;
alter table public.ai_conversations add constraint ai_conversations_queue_check
  check (queue in ('ACTIVE', 'ORDER_REQUEST', 'UNREPLIED', 'PREORDER', 'TICKET', 'RESOLVED'));

-- ---------------------------------------------------------------- answers the setup still asks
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
    "return_days": "int", "return_conditions": 800, "return_pays_damaged": 20, "return_pays_wrong": 20, "return_pays_mind": 20,
    "style_example": 600,
    "support_hours": 200,
    "open_parcel": 20, "open_parcel_check": 300,
    "pickup": "bool", "pickup_address": 300, "pickup_hours": 200, "pickup_note": 300,
    "preorder": 10, "preorder_advance": 200, "preorder_days": 100, "preorder_note": 300
  }'::jsonb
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
  if k -> 'return_days' is null then
    v := array_append(v, 'Returns and exchanges');
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------- the setup's view and save
-- Everything the setup shows: the answers so far, the settings they touch, the store's delivery areas and
-- free-delivery offer, the team (who receives handovers), the products out of stock now (pre-orders) and what is missing.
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
      'platform', v_store ->> 'platform'),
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
    -- Products with nothing left to sell (every variant out of stock, as the assistant sees it): the ones a store can
    -- open to pre-orders; and those it opened.
    'out_of_stock', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'category', x.category, 'image', x.image) order by x.name)
      from (select p.id, p.name, (select name from public.categories where id = p.category_id) as category,
                   (select pi.url from public.product_images pi where pi.product_id = p.id order by pi.is_primary desc, pi.position limit 1) as image
            from public.products p
            where p.status = 'ACTIVE'
              and not exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active
                                and coalesce(public._ai_variant_available(v.id, p.track_inventory, v_store), 1) > 0)
            order by p.updated_at desc limit 300) x), '[]'::jsonb),
    'preorder_products', to_jsonb(coalesce(s.preorder_products, '{}'::uuid[])),
    -- Empty: the setup screens published before this SQL read these two, so they keep working until the new screens
    -- are live (whichever goes first, this SQL or the site).
    'products', '[]'::jsonb,
    'facts', '[]'::jsonb,
    'can_manage', public.has_permission('inbox.manage'));
end;
$$;

-- Saves a step: answers (merged; null removes one), the settings they mean, who receives handovers, the products
-- open to pre-orders and the step reached. finish: true checks nothing required is missing and marks the setup finished.
create or replace function public.ai_setup_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old public.ai_settings := public._ai_settings();
  v_new jsonb;
  v_lang text := nullif(p #>> '{settings,reply_language}', '');
  v_assignee uuid;
  v_missing text[];
  v_preorder uuid[];
begin
  perform public.require_permission('inbox.manage');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION: nothing to save' using errcode = '22023';
  end if;
  v_new := jsonb_strip_nulls(coalesce(v_old.knowledge, '{}'::jsonb) || public._ai_clean_knowledge(p -> 'knowledge'));
  if length(v_new::text) > 40000 then
    raise exception 'VALIDATION: the answers are too long; shorten the longest ones' using errcode = '22023';
  end if;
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
  -- The products open to pre-orders (only this store's; "every product that runs out" is the answer "preorder": "ALL").
  if p ? 'preorder_products' then
    select coalesce(array_agg(x.id), '{}'::uuid[]) into v_preorder
    from (select pr.id from public.products pr
          where pr.id::text in (select jsonb_array_elements_text(case when jsonb_typeof(p -> 'preorder_products') = 'array' then p -> 'preorder_products' else '[]'::jsonb end))
          limit 1000) x;
  else
    v_preorder := coalesce(v_old.preorder_products, '{}'::uuid[]);
  end if;

  insert into public.ai_settings (merchant_id) values (public.current_merchant_id()) on conflict (merchant_id) do nothing;
  update public.ai_settings set
    knowledge = v_new,
    setup_step = case when p ? 'step' and p ->> 'step' ~ '^\d{1,2}$' then least((p ->> 'step')::int, 50) else setup_step end,
    reply_language = coalesce(v_lang, reply_language),
    can_track_orders = coalesce((p #>> '{settings,can_track_orders}')::boolean, can_track_orders),
    can_change_orders = coalesce((p #>> '{settings,can_change_orders}')::boolean, can_change_orders),
    handover_notes = case when p #> '{settings,handover_notes}' is not null
                          then nullif(btrim(left(coalesce(p #>> '{settings,handover_notes}', ''), 1000)), '') else handover_notes end,
    handoff_assignee = v_assignee,
    preorder_products = v_preorder,
    updated_by = auth.uid(), updated_at = now()
  where merchant_id = public.current_merchant_id();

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

-- ---------------------------------------------------------------- the engine: answers, delivery areas, pre-orders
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

-- A product as before the setup, and whether the store takes pre-orders for it.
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
  s public.ai_settings := public._ai_settings();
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
    -- The store takes pre-orders for it when it runs out (every product, or the ones it picked in the setup).
    'pre_order', coalesce(s.knowledge ->> 'preorder', '') = 'ALL'
                 or (coalesce(s.knowledge ->> 'preorder', '') = 'SOME' and p.id = any(coalesce(s.preorder_products, '{}'::uuid[]))));
end;
$$;

-- ---------------------------------------------------------------- AI Management: Pre-orders
-- Ends a run (as before) and puts the conversation where the turn ended: TICKET, UNREPLIED (the handoff message
-- went), PREORDER (a pre-order request for the team), ORDER_REQUEST (an order was made) or ACTIVE; an order request
-- or ticket stays until it is dealt with.
create or replace function public.ai_finish(p_conversation uuid, p_lease uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  v_answered timestamptz := nullif(p ->> 'answered_until', '')::timestamptz;
  v_status text := coalesce(nullif(p ->> 'status', ''), 'REPLIED');
  v_handover text := nullif(btrim(left(coalesce(p ->> 'handover_reason', ''), 300)), '');
  v_order uuid := nullif(p ->> 'order_id', '')::uuid;
  v_queue text;
  v_more boolean;
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  insert into public.ai_runs (merchant_id, conversation_id, status, customer_messages, reply, steps, model, input_tokens, output_tokens, ms, error, order_id)
  values (coalesce(a.merchant_id, public.current_merchant_id()), p_conversation, case when v_handover is not null and v_status = 'REPLIED' then 'HANDED_OVER' else v_status end,
    coalesce((p ->> 'customer_messages')::int, 0), left(p ->> 'reply', 4000),
    case when jsonb_typeof(p -> 'steps') = 'array' then p -> 'steps' else '[]'::jsonb end, left(p ->> 'model', 80),
    (p ->> 'input_tokens')::int, (p ->> 'output_tokens')::int, (p ->> 'ms')::int, left(p ->> 'error', 500), v_order);
  if a.conversation_id is null or a.lease_id is distinct from p_lease then
    return jsonb_build_object('stale', true);
  end if;
  -- Tickets first, then a customer waiting for a person, then an order request (ai_place_order chose the queue for
  -- an order made this turn), else Active.
  v_queue := case
    when v_status = 'FAILED' then a.queue
    when p ->> 'queue' = 'TICKET' or a.queue = 'TICKET' then 'TICKET'
    when p ->> 'queue' = 'UNREPLIED' then 'UNREPLIED'
    when p ->> 'queue' = 'PREORDER' then 'PREORDER'
    when a.queue = 'ORDER_REQUEST' then 'ORDER_REQUEST'
    when v_order is not null and v_order = a.order_request_id then coalesce(a.queue, 'ACTIVE')
    else 'ACTIVE' end;
  update public.ai_conversations set
    lease_id = null, lease_until = null, last_run_at = now(),
    answered_until = case when v_status = 'FAILED' and coalesce(a.attempts, 0) < 3 then a.answered_until
                          else greatest(coalesce(a.answered_until, v_answered), v_answered) end,
    attempts = case when v_status = 'FAILED' then attempts else 0 end,
    replies = replies + case when v_status = 'REPLIED' and v_handover is null then 1 else 0 end,
    memory = case when jsonb_typeof(p -> 'memory') = 'object' then p -> 'memory' else memory end,
    pending = case when p ? 'pending' then case when jsonb_typeof(p -> 'pending') = 'object' then p -> 'pending' end else pending end,
    language = coalesce(case when p ->> 'language' in ('BN', 'EN', 'BANGLISH') then p ->> 'language' end, language),
    last_error = case when v_status = 'FAILED' then left(p ->> 'error', 500) else null end,
    mode = case when v_handover is not null then 'HUMAN' else mode end,
    handover_reason = coalesce(v_handover, handover_reason),
    handover_at = case when v_handover is not null then now() else handover_at end,
    handover_by = case when v_handover is not null then null else handover_by end,
    queue = v_queue,
    queue_at = case when v_queue is distinct from a.queue then now() else queue_at end,
    intent = coalesce(case when p ->> 'intent' in ('PRODUCT', 'ORDER', 'TRACKING', 'CHANGE', 'PROBLEM', 'OTHER') then p ->> 'intent' end, intent),
    handoff_sent_at = case when coalesce((p ->> 'handoff')::boolean, false) then now() else handoff_sent_at end,
    unreplied_reason = case when v_queue = 'UNREPLIED' and v_handover is not null then v_handover else unreplied_reason end,
    preorder_note = case when v_queue = 'PREORDER' and nullif(btrim(coalesce(p ->> 'preorder_note', '')), '') is not null
                         then left(btrim(p ->> 'preorder_note'), 1000) else preorder_note end,
    order_request_id = coalesce(v_order, order_request_id),
    due_at = case when v_status = 'FAILED' and coalesce(a.attempts, 0) < 3 then now() + interval '1 minute' end,
    updated_at = now()
  where conversation_id = p_conversation
  returning * into a;
  if v_queue = 'TICKET' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Ticket', 'Needs a person');
  elsif v_queue = 'PREORDER' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Pre-order', 'Needs a person');
  elsif v_handover is not null then
    perform public._ai_label(p_conversation, 'Needs a person');
  end if;
  v_more := a.mode = 'AI' and v_status <> 'FAILED' and exists (
    select 1 from public.inbox_messages m where m.conversation_id = p_conversation and m.direction = 'IN'
      and m.created_at > coalesce(a.answered_until, '-infinity'::timestamptz));
  if v_more then
    update public.ai_conversations set due_at = now() + interval '1 second' where conversation_id = p_conversation;
  end if;
  return jsonb_build_object('again', v_more, 'queue', v_queue);
end;
$$;

-- A team member's own reply pauses the assistant (as before) and takes the conversation out of Unreplied or
-- Pre-orders.
create or replace function public._ai_after_staff_reply()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_minutes int;
  v_rows int;
begin
  if new.direction <> 'OUT' or new.sent_by is null or new.auto_kind is not null or new.status = 'FAILED' then
    return new;
  end if;
  update public.ai_conversations set
    queue = case when public._ai_order_request_waiting(order_request_id) then 'ORDER_REQUEST' else 'RESOLVED' end,
    queue_at = now(), resolved_by = new.sent_by, updated_at = now()
  where conversation_id = new.conversation_id and queue in ('UNREPLIED', 'PREORDER');
  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    perform public._ai_label(new.conversation_id, null, 'Needs a person', 'Pre-order');
  end if;
  select pause_minutes into v_minutes from public.ai_settings where merchant_id = new.merchant_id and enabled;
  if v_minutes is null then
    return new;
  end if;
  insert into public.ai_conversations as a (conversation_id, merchant_id, mode, paused_until, paused_by, handover_by, handover_at, handover_reason, due_at, pending)
  values (new.conversation_id, new.merchant_id, case when v_minutes = 0 then 'HUMAN' else 'AI' end,
    case when v_minutes > 0 then now() + make_interval(mins => v_minutes) end, new.sent_by,
    case when v_minutes = 0 then new.sent_by end, case when v_minutes = 0 then now() end,
    case when v_minutes = 0 then 'A team member replied' end, null, null)
  on conflict (conversation_id) do update set
    paused_until = excluded.paused_until, paused_by = excluded.paused_by, due_at = null, pending = null,
    mode = case when v_minutes = 0 then 'HUMAN' else a.mode end,
    handover_by = case when v_minutes = 0 and a.mode = 'AI' then excluded.handover_by else a.handover_by end,
    handover_at = case when v_minutes = 0 and a.mode = 'AI' then now() else a.handover_at end,
    handover_reason = case when v_minutes = 0 and a.mode = 'AI' then excluded.handover_reason else a.handover_reason end,
    updated_at = now();
  return new;
end;
$$;

-- Let the assistant reply again; a customer message still waiting (from the last 30 minutes) is answered.
create or replace function public.ai_hand_back(p_conversation uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  x public.ai_conversations;
  v_answer boolean;
  v_queue text;
begin
  perform public.require_permission('inbox.reply');
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  select * into x from public.ai_conversations where conversation_id = c.id for update;
  -- The customer's latest message is answered when it is recent and was not answered yet; the conversation then
  -- shows as Active again (or back in Order Requests while the order still waits; a ticket stays in Tickets).
  v_answer := c.last_message_direction = 'IN' and c.last_customer_message_at > now() - interval '30 minutes'
              and (x.answered_until is null or c.last_customer_message_at > x.answered_until);
  v_queue := case when not v_answer or x.queue = 'TICKET' then x.queue
                  when public._ai_order_request_waiting(x.order_request_id) then 'ORDER_REQUEST'
                  else 'ACTIVE' end;
  insert into public.ai_conversations as a (conversation_id, mode, answered_until)
  values (c.id, 'AI', c.last_message_at)
  on conflict (conversation_id) do update set mode = 'AI', handover_by = null, handover_at = null, handover_reason = null,
    paused_until = null, paused_by = null, updated_at = now(),
    due_at = case when v_answer then now() end,
    queue = v_queue,
    queue_at = case when v_queue is distinct from a.queue then now() else a.queue_at end;
  perform public._ai_label(c.id, null, 'Needs a person', 'Pre-order');
  return public.ai_conversation_view(p_conversation);
end;
$$;

-- Resolve: the question is answered or the follow-up done. Its open ticket is resolved too, and the assistant
-- answers this customer's next question again.
create or replace function public.ai_resolve(p_conversation uuid, p_ticket boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.reply');
  if not exists (select 1 from public.inbox_conversations where id = p_conversation and kind = 'MESSAGE') then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  insert into public.ai_conversations as x (conversation_id, queue, queue_at, resolved_by, answered_until)
  values (p_conversation, 'RESOLVED', now(), auth.uid(), now())
  on conflict (conversation_id) do update set queue = 'RESOLVED', queue_at = now(), resolved_by = auth.uid(),
    mode = 'AI', handover_by = null, handover_at = null, handover_reason = null, paused_until = null, paused_by = null,
    pending = null, due_at = null, answered_until = now(), updated_at = now();
  if coalesce(p_ticket, true) then
    update public.inbox_tickets set status = 'RESOLVED', resolved_by = auth.uid(), resolved_at = now(), updated_at = now()
    where conversation_id = p_conversation and status <> 'RESOLVED';
  end if;
  perform public._ai_label(p_conversation, null, 'Needs a person', 'Ticket');
  perform public._ai_label(p_conversation, null, 'Pre-order');
  return public.ai_conversation_view(p_conversation);
end;
$$;

create or replace function public.ai_inbox_counts()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when public.has_permission('inbox.view') then (
    select jsonb_build_object(
      'enabled', coalesce((select enabled from public.ai_settings limit 1), false),
      'ACTIVE', coalesce(sum(case when q = 'ACTIVE' then 1 else 0 end), 0),
      'ORDER_REQUEST', coalesce(sum(case when q = 'ORDER_REQUEST' then 1 else 0 end), 0),
      'UNREPLIED', coalesce(sum(case when q = 'UNREPLIED' then 1 else 0 end), 0),
      'PREORDER', coalesce(sum(case when q = 'PREORDER' then 1 else 0 end), 0),
      'TICKET', coalesce(sum(case when q = 'TICKET' then 1 else 0 end), 0),
      'RESOLVED', coalesce(sum(case when q = 'RESOLVED' then 1 else 0 end), 0))
    from (select public._ai_queue_now(a.queue, a.pending, c.last_customer_message_at, a.queue_at) as q
          from public.ai_conversations a join public.inbox_conversations c on c.id = a.conversation_id
          where a.queue is not null and c.kind = 'MESSAGE') x) end
$$;

-- One tab of AI Management: the conversations in that queue, newest first, with what the assistant is doing, the
-- order request and the ticket.
create or replace function public.ai_inbox_list(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_queue text := coalesce(nullif(p ->> 'queue', ''), 'ACTIVE');
  v_q text := nullif(btrim(coalesce(p ->> 'q', '')), '');
  v_platform text := nullif(p ->> 'platform', '');
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
  v_offset int := greatest(coalesce((p ->> 'offset')::int, 0), 0);
begin
  perform public.require_permission('inbox.view');
  if v_queue not in ('ACTIVE', 'ORDER_REQUEST', 'UNREPLIED', 'PREORDER', 'TICKET', 'RESOLVED') then
    raise exception 'VALIDATION: unknown queue' using errcode = '22023';
  end if;
  return (
    with base as (
      select c.id, c.channel_id, ch.platform, ch.name as channel_name, c.kind, c.customer_name, c.customer_avatar, c.customer_phone, c.customer_id,
        c.status, c.starred, c.labels, c.assigned_to, c.unread_count, c.last_message_at, c.last_message_preview, c.last_message_direction,
        c.linked_order_id, c.awaiting_since, c.last_customer_message_at, c.auto_follow_up_at, c.remind_at, c.no_reply_needed,
        a.mode, a.intent, a.queue_at, a.handoff_sent_at, a.unreplied_reason, a.preorder_note, a.paused_until, a.pending, a.order_request_id, a.ticket_id,
        a.resolved_by, a.replies, a.last_run_at,
        public._ai_queue_now(a.queue, a.pending, c.last_customer_message_at, a.queue_at) as q_now
      from public.ai_conversations a
      join public.inbox_conversations c on c.id = a.conversation_id
      join public.inbox_channels ch on ch.id = c.channel_id
      where a.queue is not null and c.kind = 'MESSAGE'
        and (v_platform is null or ch.platform = v_platform)
        and (v_q is null or c.customer_name ilike '%' || v_q || '%' or c.customer_phone ilike '%' || v_q || '%'
             or c.last_message_preview ilike '%' || v_q || '%')
    ), picked as (
      select * from base where q_now = v_queue
    )
    select jsonb_build_object(
      'total', (select count(*) from picked),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'id', r.id, 'channel_id', r.channel_id, 'platform', r.platform, 'channel_name', r.channel_name, 'kind', r.kind,
          'customer_name', r.customer_name, 'customer_avatar', r.customer_avatar, 'customer_phone', r.customer_phone, 'customer_id', r.customer_id,
          'status', r.status, 'starred', r.starred, 'labels', to_jsonb(r.labels), 'assigned_to', r.assigned_to,
          'assigned_name', (select full_name from public.profiles where id = r.assigned_to),
          'unread_count', r.unread_count, 'last_message_at', r.last_message_at, 'last_message_preview', r.last_message_preview,
          'last_message_direction', r.last_message_direction, 'linked_order_id', r.linked_order_id, 'has_order', r.linked_order_id is not null,
          'awaiting_since', r.awaiting_since, 'last_customer_message_at', r.last_customer_message_at,
          'auto_follow_up_at', r.auto_follow_up_at, 'remind_at', r.remind_at, 'no_reply_needed', r.no_reply_needed, 'post_title', null,
          'ai', jsonb_build_object('queue', r.q_now, 'queue_at', r.queue_at, 'mode', r.mode, 'intent', r.intent,
            'paused', coalesce(r.paused_until > now(), false), 'collecting', r.pending is not null, 'pending_kind', r.pending ->> 'kind',
            'handoff_sent_at', r.handoff_sent_at, 'reason', r.unreplied_reason, 'preorder', r.preorder_note, 'replies', coalesce(r.replies, 0), 'last_run_at', r.last_run_at,
            'order', (select jsonb_build_object('id', o.id, 'number', o.order_number, 'status', o.status, 'total', o.total_amount,
                        'approved', o.confirmed_at is not null) from public.orders o where o.id = r.order_request_id),
            'ticket', case when r.ticket_id is not null then public._inbox_ticket_json(r.ticket_id) end,
            'resolved_by_name', (select full_name from public.profiles where id = r.resolved_by))) order by r.ord)
        from (select *, row_number() over (order by last_message_at desc nulls last, id) as ord from picked
              order by ord limit v_limit offset v_offset) r), '[]'::jsonb))
  );
end;
$$;

create or replace function public.ai_conversation_view(p_conversation uuid)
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
  v_block text;
  v_ticket uuid;
begin
  perform public.require_permission('inbox.view');
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null then
    return null;
  end if;
  select * into ch from public.inbox_channels where id = c.channel_id;
  select * into a from public.ai_conversations where conversation_id = c.id;
  v_block := case when c.kind <> 'MESSAGE' then 'COMMENT' else public._ai_channel_block(ch, s, public._platform_ai_settings()) end;
  select id into v_ticket from public.inbox_tickets where conversation_id = c.id order by (status <> 'RESOLVED') desc, created_at desc limit 1;
  return jsonb_build_object(
    'available', v_block is null,
    'block', v_block,
    'mode', coalesce(a.mode, 'AI'),
    'paused_until', case when a.paused_until > now() then a.paused_until end,
    'paused_by_name', (select full_name from public.profiles where id = a.paused_by and a.paused_until > now()),
    'handover_reason', case when a.mode = 'HUMAN' then a.handover_reason end,
    'handover_at', case when a.mode = 'HUMAN' then a.handover_at end,
    'handover_by_name', case when a.mode = 'HUMAN' then (select full_name from public.profiles where id = a.handover_by) end,
    'language', a.language,
    'pending', case when a.pending is not null then jsonb_build_object('kind', a.pending ->> 'kind', 'summary', a.pending ->> 'summary',
      'order_number', a.pending ->> 'order_number', 'created_at', a.pending ->> 'created_at') end,
    'replies', coalesce(a.replies, 0),
    'last_run_at', a.last_run_at,
    'last_error', a.last_error,
    'queue', public._ai_queue_now(a.queue, a.pending, c.last_customer_message_at, a.queue_at),
    'queue_at', a.queue_at,
    'intent', a.intent,
    'handoff_sent_at', a.handoff_sent_at,
    'unreplied_reason', a.unreplied_reason,
    'preorder_note', a.preorder_note,
    'resolved_by_name', (select full_name from public.profiles where id = a.resolved_by),
    'order_request', (select jsonb_build_object('id', o.id, 'number', o.order_number, 'status', o.status, 'total', o.total_amount,
                        'approved', o.confirmed_at is not null) from public.orders o where o.id = a.order_request_id),
    'ticket', case when v_ticket is not null then public._inbox_ticket_json(v_ticket) end,
    'ai_on', s.enabled);
end;
$$;

create or replace function public.ai_settings_view()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  s public.ai_settings := public._ai_settings();
  v_platform jsonb := public._platform_ai_settings();
  v_store jsonb := public._ai_store();
  v_store_id uuid := nullif(v_store ->> 'id', '')::uuid;
begin
  perform public.require_permission('inbox.view');
  return jsonb_build_object(
    'settings', jsonb_build_object(
      'enabled', s.enabled, 'channel_ids', to_jsonb(coalesce(s.channel_ids, '{}'::uuid[])), 'reply_language', s.reply_language,
      'can_take_orders', s.can_take_orders, 'can_track_orders', s.can_track_orders, 'can_change_orders', s.can_change_orders,
      'order_after', s.order_after, 'pause_minutes', s.pause_minutes,
      'shop_notes', coalesce(s.shop_notes, ''), 'handover_notes', coalesce(s.handover_notes, ''),
      'handoff_message', s.handoff_message, 'updated_at', s.updated_at),
    'platform', jsonb_build_object(
      'ready', (v_platform ->> 'enabled')::boolean and (v_platform ->> 'has_key')::boolean,
      'enabled', (v_platform ->> 'enabled')::boolean, 'has_key', (v_platform ->> 'has_key')::boolean,
      'model', v_platform ->> 'model'),
    'channels', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'platform', c.platform, 'name', c.name, 'username', c.username, 'status', c.status,
        'on', c.id = any(coalesce(s.channel_ids, '{}'::uuid[])),
        'live', public._ai_channel_block(c, s, v_platform) is null,
        'block', public._ai_channel_block(c, s, v_platform))
        order by case c.platform when 'FACEBOOK' then 1 when 'WHATSAPP' then 2 else 3 end, c.name)
      from public.inbox_channels c where c.status <> 'DISCONNECTED'), '[]'::jsonb),
    'examples', (select count(*) from public.ai_examples where enabled and status = 'APPROVED'),
    'suggested', (select count(*) from public.ai_examples where status = 'SUGGESTED'),
    'unanswered', (select count(*) from public.ai_conversations where handoff_sent_at > now() - interval '14 days'),
    'knowledge', jsonb_build_object(
      'store', case when v_store_id is not null then v_store || jsonb_build_object(
        'store_products', (select count(distinct external_product_id) from public.channel_catalog_items where channel_id = v_store_id and removed_at is null),
        'linked_products', (select count(distinct v.product_id) from public.sales_channel_variants m join public.product_variants v on v.id = m.variant_id
                            where m.channel_id = v_store_id),
        'not_linked', (select count(distinct ci.external_product_id) from public.channel_catalog_items ci
                       where ci.channel_id = v_store_id and ci.removed_at is null
                         and not exists (select 1 from public.sales_channel_variants m where m.channel_id = v_store_id and m.external_variant_id = ci.external_variant_id)),
        'last_change_at', (select max(imported_at) from public.channel_catalog_items where channel_id = v_store_id),
        'last_sync_at', (select coalesce(last_sync_at, catalog_imported_at) from public.sales_channels where id = v_store_id)) end,
      'products', (select count(*) from public.products where status = 'ACTIVE'),
      'with_description', (select count(*) from public.products where status = 'ACTIVE'
                             and coalesce(nullif(btrim(coalesce(short_description, '')), ''), nullif(btrim(coalesce(description, '')), '')) is not null)),
    'photos', jsonb_build_object(
      'products', (select count(*) from public.products p where p.status = 'ACTIVE'),
      'described', (select count(*) from public.ai_product_profiles a join public.products p on p.id = a.product_id
                    where p.status = 'ACTIVE' and a.status = 'DONE'),
      'working', s.photos_requested_at is not null and exists (select 1 from public.products p
                   left join public.ai_product_profiles a on a.product_id = p.id where p.status = 'ACTIVE' and a.product_id is null)),
    'activity', jsonb_build_object(
      'replies', (select count(*) from public.ai_runs where not preview and status = 'REPLIED' and created_at > now() - interval '7 days'),
      'orders', (select count(*) from public.ai_runs where not preview and order_id is not null and created_at > now() - interval '7 days'),
      'handovers', (select count(*) from public.ai_runs where not preview and status = 'HANDED_OVER' and created_at > now() - interval '7 days'),
      'failed', (select count(*) from public.ai_runs where not preview and status = 'FAILED' and created_at > now() - interval '7 days'),
      'with_person', (select count(*) from public.ai_conversations where queue in ('UNREPLIED', 'PREORDER', 'TICKET'))),
    'shop_name', (select name from public.merchants where id = public.current_merchant_id()),
    'can_manage', public.has_permission('inbox.manage'),
    'can_sync', public.has_permission('inventory.manage') or public.has_permission('settings.manage'));
end;
$$;

-- ---------------------------------------------------------------- Instagram: no approval switch
-- Instagram is turned on per account like a Page or a WhatsApp number (the owner's call, 7 Dec 2026): the run check and
-- the settings no longer wait for Super Admin's "Meta approved Instagram messages" (platform_settings ai_assistant
-- .instagram_approved, now unread). Both as before otherwise.
-- Why the assistant does not answer on this channel now (null: it does).
create or replace function public._ai_channel_block(p_channel public.inbox_channels, p_settings public.ai_settings, p_platform jsonb)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select case
    when not coalesce((p_platform ->> 'enabled')::boolean, false) or not coalesce((p_platform ->> 'has_key')::boolean, false) then 'PLATFORM_OFF'
    when not coalesce(p_settings.enabled, false) then 'OFF'
    when p_channel.id is null or p_channel.status = 'DISCONNECTED' then 'DISCONNECTED'
    when not (p_channel.id = any(coalesce(p_settings.channel_ids, '{}'::uuid[]))) then 'CHANNEL_OFF'
  end
$$;

-- Settings, as in 20261223000100_ai_setup.sql without the Instagram refusal.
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

-- ---------------------------------------------------------------- the per-product answers go, only while there are none
-- The table was empty when this was written. If a store saved answers there since (the long setup's screens), the
-- table and its line in the store reset stay, unread, and a notice says so: nothing is deleted.
do $$
declare
  v_def text;
begin
  if to_regclass('public.ai_product_facts') is null then
    return;
  end if;
  if exists (select 1 from public.ai_product_facts) then
    raise notice 'ai_product_facts has answers in it: kept (nothing reads it any more)';
    return;
  end if;
  v_def := replace(pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure), E'\r', '');
  if position('ai_product_facts' in v_def) > 0 then
    execute regexp_replace(v_def, 'delete from public\.ai_product_facts where merchant_id = p_merchant;\s*', '');
  end if;
  drop table public.ai_product_facts;
end $$;

select public._tenancy_own_functions();
