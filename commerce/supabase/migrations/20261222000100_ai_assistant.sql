-- =============================================================================
-- AI assistant in the Messaging inbox (6 Dec 2026)
--
-- Gemini answers customers in their own Messenger, Instagram or WhatsApp thread: questions, product photos and
-- Bangla voice notes; prices, variants and stock from the catalog; a new order only after the customer says yes;
-- tracking for the customer's own orders; changes only while an order is pending and its label was never
-- printed. The team previews it, trains it with examples, and takes over any conversation.
--
--   ai_settings          one row per store: on/off, channels, reply language, what it may do, shop notes
--   ai_examples          the team's examples ("the customer says … → reply like this")
--   ai_conversations     per conversation: the assistant or a person, the pause after a staff reply, memory,
--                        the order summary waiting for the customer's yes, the lease of the run answering it
--   ai_runs              every answer (and every preview): steps, tokens, time, errors
--   ai_product_profiles  a written description of each product's main photo, for matching customers' photos
--
-- The Gemini key is a platform secret (Super Admin → Integrations → Gemini; "ai.gemini" in Vault), never in a
-- table. Instagram replies stay off until Super Admin marks Instagram messaging as approved by Meta
-- (platform_settings "ai_assistant".instagram_approved): settings refuse it and the engine checks it again.
--
-- What decides an order's state (read from the schema, 6 Dec 2026):
--   web order (not approved)  orders.confirmed_at is null
--   pending                   confirmed_at set and status CONFIRMED / PROCESSING / PRODUCTION / QUALITY_CHECK / PACKING
--                             (order_stage() = 'PENDING'; the dashboard's "Pending")
--   printed                   orders.label_printed_at is not null (mark_labels_printed, the sticker / label print;
--                             invoices are not recorded). The status does not change when a label is printed.
--   shipped                   status SHIPPED or later, or orders.shipped_at set; a booked parcel is an active
--                             shipments row with a tracking or consignment number
--   cancelled                 status CANCELLED or REJECTED_FRAUD (PENDING_CANCEL: waiting on the courier)
-- order_is_editable(status) still allows staff edits up to READY_TO_SHIP and ignores printing; the assistant uses
-- the stricter rule in _ai_order_lock() and checks it again, row locked, right before it changes anything.
--
-- Safe to re-run.
-- =============================================================================

-- ---------------------------------------------------------------- tables
create table if not exists public.ai_settings (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id) unique,
  enabled boolean not null default false,
  -- Channels the assistant answers on (Instagram only once Meta approved it).
  channel_ids uuid[] not null default '{}' check (cardinality(channel_ids) <= 50),
  reply_language text not null default 'AUTO' check (reply_language in ('AUTO', 'BN', 'EN', 'BANGLISH')),
  can_take_orders boolean not null default true,
  can_track_orders boolean not null default true,
  can_change_orders boolean not null default true,
  -- What happens to an order it takes, as New Order's "After creating": Web Orders (the team calls) or approved.
  order_after text not null default 'PENDING' check (order_after in ('PENDING', 'CONFIRM')),
  -- After a team member replies the assistant waits this long (0: until someone lets it reply again).
  pause_minutes int not null default 60 check (pause_minutes between 0 and 10080),
  shop_notes text check (length(shop_notes) <= 4000),
  handover_notes text check (length(handover_notes) <= 1000),
  -- Set when product photos should be described (turned on, or "Describe product photos").
  photos_requested_at timestamptz,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_examples (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  customer_text text not null check (length(btrim(customer_text)) between 1 and 1000),
  reply_text text not null check (length(btrim(reply_text)) between 1 and 2000),
  note text check (length(note) <= 300),
  enabled boolean not null default true,
  source text not null default 'MANUAL' check (source in ('MANUAL', 'PREVIEW', 'CHAT')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_examples_recent_idx on public.ai_examples (merchant_id, created_at desc);

create table if not exists public.ai_conversations (
  conversation_id uuid primary key references public.inbox_conversations(id) on delete cascade,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  mode text not null default 'AI' check (mode in ('AI', 'HUMAN')),
  handover_reason text check (length(handover_reason) <= 300),
  -- Who took it over (null: the assistant handed it over itself).
  handover_by uuid references public.profiles(id) on delete set null,
  handover_at timestamptz,
  paused_until timestamptz,
  paused_by uuid references public.profiles(id) on delete set null,
  language text check (language in ('BN', 'EN', 'BANGLISH')),
  memory jsonb not null default '{}' check (jsonb_typeof(memory) = 'object'),
  -- The summary shown to the customer and waiting for their yes: {id, kind: NEW_ORDER | CHANGE_ORDER, …}.
  pending jsonb check (pending is null or jsonb_typeof(pending) = 'object'),
  -- Orders this customer proved are theirs in this conversation (or that were made here).
  verified_order_ids uuid[] not null default '{}',
  due_at timestamptz,
  lease_id uuid,
  lease_until timestamptz,
  -- Customer messages up to here have been answered.
  answered_until timestamptz,
  attempts int not null default 0 check (attempts >= 0),
  replies int not null default 0 check (replies >= 0),
  last_error text check (length(last_error) <= 500),
  last_run_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists ai_conversations_due_idx on public.ai_conversations (due_at) where due_at is not null;
create index if not exists ai_conversations_lease_idx on public.ai_conversations (lease_until) where lease_id is not null;

create table if not exists public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  conversation_id uuid references public.inbox_conversations(id) on delete cascade,
  preview boolean not null default false,
  status text not null check (status in ('REPLIED', 'HANDED_OVER', 'SKIPPED', 'FAILED')),
  customer_messages int not null default 0 check (customer_messages >= 0),
  reply text check (length(reply) <= 4000),
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  model text check (length(model) <= 80),
  input_tokens int,
  output_tokens int,
  ms int,
  error text check (length(error) <= 500),
  order_id uuid references public.orders(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ai_runs_recent_idx on public.ai_runs (merchant_id, created_at desc);
create index if not exists ai_runs_conversation_idx on public.ai_runs (conversation_id, created_at desc) where conversation_id is not null;

create table if not exists public.ai_product_profiles (
  product_id uuid primary key references public.products(id) on delete cascade,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  image_url text check (length(image_url) <= 1000),
  caption text check (length(caption) <= 1000),
  status text not null check (status in ('DONE', 'FAILED', 'NO_IMAGE')),
  error text check (length(error) <= 300),
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['ai_settings', 'ai_examples', 'ai_conversations', 'ai_runs', 'ai_product_profiles'] loop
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

-- The assistant's messages in the thread, and what a voice note said.
alter table public.inbox_messages drop constraint if exists inbox_messages_auto_kind_check;
alter table public.inbox_messages add constraint inbox_messages_auto_kind_check check (auto_kind in ('AUTO_REPLY', 'FOLLOW_UP', 'AI', 'AI_HANDOFF'));
alter table public.inbox_messages add column if not exists transcript text check (length(transcript) <= 4000);

-- ---------------------------------------------------------------- helpers
-- Reads Super Admin's AI switches (platform_settings, and whether platform_credentials holds a key; never the
-- key itself), so it keeps the migration owner instead of the store-scoped app_owner.
insert into public.tenancy_exempt_functions (name, reason)
values ('_platform_ai_settings', 'Reads the platform AI assistant setting and whether a Gemini key is saved (platform tables, never the key, no merchant data)')
on conflict (name) do nothing;

-- Super Admin's switches: on, the Gemini model, Instagram messaging approved by Meta, and whether a key is saved.
create or replace function public._platform_ai_settings()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'model', coalesce(nullif(btrim(v ->> 'model'), ''), 'gemini-2.5-flash'),
    'instagram_approved', coalesce((v ->> 'instagram_approved')::boolean, false),
    'has_key', exists (select 1 from public.platform_credentials where key = 'ai.gemini' and hint is not null))
  from (select coalesce((select value from public.platform_settings where key = 'ai_assistant'), '{}'::jsonb) as v) s
$$;

-- The store's settings (defaults until saved once).
create or replace function public._ai_settings()
returns public.ai_settings
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  s public.ai_settings;
begin
  select * into s from public.ai_settings limit 1;
  if s.id is null then
    s.enabled := false;
    s.channel_ids := '{}';
    s.reply_language := 'AUTO';
    s.can_take_orders := true;
    s.can_track_orders := true;
    s.can_change_orders := true;
    s.order_after := 'PENDING';
    s.pause_minutes := 60;
  end if;
  return s;
end;
$$;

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
    when p_channel.platform = 'INSTAGRAM' and not coalesce((p_platform ->> 'instagram_approved')::boolean, false) then 'INSTAGRAM_PENDING'
  end
$$;

-- Whether a person can still change this order (null), or why not. Stricter than order_is_editable(): a printed
-- label locks the order even while it shows as Pending, and so does a parcel booked with the courier.
create or replace function public._ai_order_lock(p_order_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  -- By id, not a whole orders row: the Cloudflare database turns a row argument into one JSON call per column.
  select case when not exists (select 1 from public.orders where id = p_order_id) then 'NOT_FOUND' else (
    select case
      when o.merged_into is not null then 'MERGED'
      when o.status in ('CANCELLED', 'REJECTED_FRAUD', 'PENDING_CANCEL') then 'CANCELLED'
      when o.status in ('SHIPPED', 'DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED', 'RETURNING', 'RETURNED', 'FAILED_DELIVERY', 'LOST')
        or o.shipped_at is not null then 'SHIPPED'
      when o.label_printed_at is not null or coalesce(o.label_print_count, 0) > 0 then 'PRINTED'
      when exists (select 1 from public.shipments s where s.order_id = o.id and s.is_active
                     and (nullif(btrim(s.tracking_number), '') is not null or nullif(btrim(s.consignment_id), '') is not null)) then 'BOOKED'
      when o.status in ('READY_TO_SHIP') then 'PACKED'
      when o.status = 'PRE_ORDER' then 'NOT_PENDING'
      when o.status in ('PENDING', 'FRAUD_CHECK', 'ADVANCE_REQUIRED', 'FRAUD_REVIEW', 'CONFIRMATION_REQUIRED',
                        'CONFIRMED', 'PROCESSING', 'PRODUCTION', 'QUALITY_CHECK', 'PACKING') then null
      else 'NOT_PENDING'
    end
    from public.orders o where o.id = p_order_id) end
$$;

-- What the customer may know about one of their orders.
create or replace function public._ai_order_json(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  o public.orders;
  v_stage text;
  v_ship jsonb;
  v_last jsonb;
begin
  select * into o from public.orders where id = p_order_id;
  if o.id is null then
    return null;
  end if;
  v_stage := public.order_stage(o.status, o.confirmed_at);
  select jsonb_build_object('courier', c.name, 'tracking_number', coalesce(nullif(s.tracking_number, ''), s.consignment_id),
           'tracking_url', public._tracking_url(c.provider, c.tracking_url_template, coalesce(nullif(s.tracking_number, ''), s.consignment_id)),
           'status', s.status, 'updated_at', s.updated_at)
    into v_ship
  from public.shipments s left join public.couriers c on c.id = s.courier_id
  where s.order_id = o.id and s.is_active order by s.created_at desc limit 1;
  select jsonb_build_object('message', coalesce(nullif(h.message, ''), h.to_status::text), 'status', h.to_status, 'at', h.created_at)
    into v_last
  from public.order_status_history h where h.order_id = o.id and h.is_customer_visible order by h.created_at desc limit 1;
  return jsonb_build_object(
    'id', o.id,
    'number', o.order_number,
    'web_number', o.web_number,
    'store_number', o.external_order_number,
    'placed_at', o.created_at,
    'stage', coalesce(v_stage, 'WEB'),
    'status', o.status,
    'customer_name', o.customer_name,
    'phone_last_digits', right(o.customer_phone, 3),
    'address', o.shipping_address,
    'district', o.shipping_district,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('variant_id', oi.variant_id, 'name', oi.product_name, 'variant', oi.variant_title,
                'quantity', oi.quantity, 'unit_price', oi.unit_price, 'line_total', oi.line_total) order by oi.created_at), '[]'::jsonb)
              from public.order_items oi where oi.order_id = o.id),
    'subtotal', o.subtotal,
    'discount', o.discount_total,
    'delivery_charge', o.delivery_charge - o.delivery_discount,
    'total', o.total_amount,
    'paid', o.amount_paid,
    'cod_amount', o.cod_amount,
    'shipment', v_ship,
    'last_update', v_last,
    'delivered_at', o.delivered_at,
    'cancelled_at', o.cancelled_at,
    'lock', public._ai_order_lock(o.id));
end;
$$;

-- The order number as people type it: "#1046", "w 10501", "ath-1046" → "1046", "W10501", "ATH-1046".
create or replace function public._ai_order_number(p text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select nullif(upper(regexp_replace(translate(coalesce(p, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[\s#]', '', 'g')), '')
$$;

-- Whether the number a customer typed is this order's: its number, web reference or store number, or "1046" for
-- "ATH-1046" when the store uses a prefix.
create or replace function public._ai_number_is(p_order_number text, p_web_number text, p_store_number text, p_num text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select p_num is not null and (p_order_number = p_num or p_web_number = p_num or upper(p_store_number) = p_num
    or (p_num ~ '^[0-9]{1,12}$' and p_order_number ~ ('^[A-Z0-9]{1,10}-' || p_num || '$')))
$$;

create or replace function public._ai_require_service()
returns void
language plpgsql
stable
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------- staff: settings and examples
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
begin
  perform public.require_permission('inbox.view');
  return jsonb_build_object(
    'settings', jsonb_build_object(
      'enabled', s.enabled, 'channel_ids', to_jsonb(coalesce(s.channel_ids, '{}'::uuid[])), 'reply_language', s.reply_language,
      'can_take_orders', s.can_take_orders, 'can_track_orders', s.can_track_orders, 'can_change_orders', s.can_change_orders,
      'order_after', s.order_after, 'pause_minutes', s.pause_minutes,
      'shop_notes', coalesce(s.shop_notes, ''), 'handover_notes', coalesce(s.handover_notes, ''), 'updated_at', s.updated_at),
    'platform', jsonb_build_object(
      'ready', (v_platform ->> 'enabled')::boolean and (v_platform ->> 'has_key')::boolean,
      'enabled', (v_platform ->> 'enabled')::boolean, 'has_key', (v_platform ->> 'has_key')::boolean,
      'model', v_platform ->> 'model', 'instagram_approved', (v_platform ->> 'instagram_approved')::boolean),
    'channels', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'platform', c.platform, 'name', c.name, 'username', c.username, 'status', c.status,
        'on', c.id = any(coalesce(s.channel_ids, '{}'::uuid[])),
        'waiting_approval', c.platform = 'INSTAGRAM' and not (v_platform ->> 'instagram_approved')::boolean,
        'live', public._ai_channel_block(c, s, v_platform) is null,
        'block', public._ai_channel_block(c, s, v_platform))
        order by case c.platform when 'FACEBOOK' then 1 when 'WHATSAPP' then 2 else 3 end, c.name)
      from public.inbox_channels c where c.status <> 'DISCONNECTED'), '[]'::jsonb),
    'examples', (select count(*) from public.ai_examples where enabled),
    'photos', jsonb_build_object(
      'products', (select count(*) from public.products p where p.status = 'ACTIVE'),
      'described', (select count(*) from public.ai_product_profiles a join public.products p on p.id = a.product_id
                    where p.status = 'ACTIVE' and a.status = 'DONE'),
      -- Asked for, and a product still waits to be looked at (the flag itself clears on the next scheduled run).
      'working', s.photos_requested_at is not null and exists (select 1 from public.products p
                   left join public.ai_product_profiles a on a.product_id = p.id where p.status = 'ACTIVE' and a.product_id is null)),
    'activity', jsonb_build_object(
      'replies', (select count(*) from public.ai_runs where not preview and status = 'REPLIED' and created_at > now() - interval '7 days'),
      'orders', (select count(*) from public.ai_runs where not preview and order_id is not null and created_at > now() - interval '7 days'),
      'handovers', (select count(*) from public.ai_runs where not preview and status = 'HANDED_OVER' and created_at > now() - interval '7 days'),
      'failed', (select count(*) from public.ai_runs where not preview and status = 'FAILED' and created_at > now() - interval '7 days'),
      'with_person', (select count(*) from public.ai_conversations where mode = 'HUMAN' and handover_by is null)),
    'shop_name', (select name from public.merchants where id = public.current_merchant_id()),
    'can_manage', public.has_permission('inbox.manage'));
end;
$$;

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
  v_bad text;
begin
  perform public.require_permission('inbox.manage');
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

  insert into public.ai_settings as a (merchant_id, enabled, channel_ids, reply_language, can_take_orders, can_track_orders, can_change_orders,
    order_after, pause_minutes, shop_notes, handover_notes, photos_requested_at, updated_by, updated_at)
  values (public.current_merchant_id(), v_enabled, v_channels, coalesce(p ->> 'reply_language', v_old.reply_language),
    coalesce((p ->> 'can_take_orders')::boolean, v_old.can_take_orders), coalesce((p ->> 'can_track_orders')::boolean, v_old.can_track_orders),
    coalesce((p ->> 'can_change_orders')::boolean, v_old.can_change_orders), coalesce(p ->> 'order_after', v_old.order_after),
    least(greatest(coalesce((p ->> 'pause_minutes')::int, v_old.pause_minutes), 0), 10080),
    nullif(btrim(left(coalesce(p ->> 'shop_notes', v_old.shop_notes, ''), 4000)), ''),
    nullif(btrim(left(coalesce(p ->> 'handover_notes', v_old.handover_notes, ''), 1000)), ''),
    case when v_enabled and not coalesce(v_old.enabled, false) then now() else v_old.photos_requested_at end,
    auth.uid(), now())
  on conflict (merchant_id) do update set
    enabled = excluded.enabled, channel_ids = excluded.channel_ids, reply_language = excluded.reply_language,
    can_take_orders = excluded.can_take_orders, can_track_orders = excluded.can_track_orders, can_change_orders = excluded.can_change_orders,
    order_after = excluded.order_after, pause_minutes = excluded.pause_minutes, shop_notes = excluded.shop_notes,
    handover_notes = excluded.handover_notes, photos_requested_at = excluded.photos_requested_at,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at;

  -- Turned off: nothing waits to be answered.
  if not v_enabled then
    update public.ai_conversations set due_at = null where due_at is not null;
  end if;
  perform public.log_audit('ai.settings_saved', 'ai_settings', null,
    jsonb_build_object('enabled', v_old.enabled, 'channels', cardinality(coalesce(v_old.channel_ids, '{}'::uuid[])), 'reply_language', v_old.reply_language),
    jsonb_build_object('enabled', v_enabled, 'channels', cardinality(v_channels), 'reply_language', coalesce(p ->> 'reply_language', v_old.reply_language)));
  return public.ai_settings_view();
end;
$$;

-- "Describe product photos": the next scheduled runs describe what is missing.
create or replace function public.ai_photos_request()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.manage');
  insert into public.ai_settings as a (merchant_id, photos_requested_at, updated_by)
  values (public.current_merchant_id(), now(), auth.uid())
  on conflict (merchant_id) do update set photos_requested_at = now();
  -- Failed ones are tried again.
  delete from public.ai_product_profiles where status = 'FAILED';
  return public.ai_settings_view();
end;
$$;

create or replace function public.ai_examples_list()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when public.has_permission('inbox.view') then coalesce((
    select jsonb_agg(jsonb_build_object('id', e.id, 'customer_text', e.customer_text, 'reply_text', e.reply_text, 'note', e.note,
      'enabled', e.enabled, 'source', e.source, 'created_at', e.created_at, 'updated_at', e.updated_at,
      'created_by_name', (select full_name from public.profiles where id = e.created_by)) order by e.created_at desc)
    from public.ai_examples e), '[]'::jsonb) end
$$;

create or replace function public.ai_example_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_customer text := btrim(coalesce(p ->> 'customer_text', ''));
  v_reply text := btrim(coalesce(p ->> 'reply_text', ''));
  v_row public.ai_examples;
begin
  perform public.require_permission('inbox.manage');
  if length(v_customer) = 0 or length(v_reply) = 0 then
    raise exception 'VALIDATION: write what the customer says and how to reply' using errcode = '22023';
  end if;
  if length(v_customer) > 1000 or length(v_reply) > 2000 then
    raise exception 'VALIDATION: keep the customer message under 1,000 and the reply under 2,000 characters' using errcode = '22023';
  end if;
  if v_id is null then
    if (select count(*) from public.ai_examples) >= 500 then
      raise exception 'VALIDATION: at most 500 examples; delete some first' using errcode = '22023';
    end if;
    insert into public.ai_examples (customer_text, reply_text, note, enabled, source, created_by)
    values (v_customer, v_reply, nullif(btrim(left(coalesce(p ->> 'note', ''), 300)), ''), coalesce((p ->> 'enabled')::boolean, true),
      case when p ->> 'source' in ('PREVIEW', 'CHAT') then p ->> 'source' else 'MANUAL' end, auth.uid())
    returning * into v_row;
  else
    update public.ai_examples set customer_text = v_customer, reply_text = v_reply,
      note = nullif(btrim(left(coalesce(p ->> 'note', ''), 300)), ''), enabled = coalesce((p ->> 'enabled')::boolean, enabled), updated_at = now()
    where id = v_id returning * into v_row;
    if v_row.id is null then
      raise exception 'NOT_FOUND: example not found' using errcode = 'P0002';
    end if;
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.ai_example_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.manage');
  delete from public.ai_examples where id = p_id;
end;
$$;

-- ---------------------------------------------------------------- staff: one conversation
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
begin
  perform public.require_permission('inbox.view');
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null then
    return null;
  end if;
  select * into ch from public.inbox_channels where id = c.channel_id;
  select * into a from public.ai_conversations where conversation_id = c.id;
  v_block := case when c.kind <> 'MESSAGE' then 'COMMENT' else public._ai_channel_block(ch, s, public._platform_ai_settings()) end;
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
    'last_error', a.last_error);
end;
$$;

-- Take over: the assistant stops answering this customer until someone lets it reply again.
create or replace function public.ai_take_over(p_conversation uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.reply');
  if not exists (select 1 from public.inbox_conversations where id = p_conversation) then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  insert into public.ai_conversations as a (conversation_id, mode, handover_by, handover_at, handover_reason, due_at, pending)
  values (p_conversation, 'HUMAN', auth.uid(), now(), 'Taken over by ' || coalesce(public.actor_display_name(), 'a team member'), null, null)
  on conflict (conversation_id) do update set mode = 'HUMAN', handover_by = auth.uid(), handover_at = now(),
    handover_reason = excluded.handover_reason, due_at = null, pending = null, paused_until = null, updated_at = now();
  return public.ai_conversation_view(p_conversation);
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
begin
  perform public.require_permission('inbox.reply');
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  insert into public.ai_conversations as a (conversation_id, mode, answered_until)
  values (c.id, 'AI', c.last_message_at)
  on conflict (conversation_id) do update set mode = 'AI', handover_by = null, handover_at = null, handover_reason = null,
    paused_until = null, paused_by = null, updated_at = now(),
    due_at = case when c.last_message_direction = 'IN' and c.last_customer_message_at > now() - interval '30 minutes'
                    and (a.answered_until is null or c.last_customer_message_at > a.answered_until) then now() end;
  -- The "needs a person" label goes once the assistant is back.
  update public.inbox_conversations set labels = array_remove(labels, 'Needs a person') where id = c.id and 'Needs a person' = any(labels);
  return public.ai_conversation_view(p_conversation);
end;
$$;

-- A team member's own reply pauses the assistant in that conversation (0 minutes: until someone lets it reply).
create or replace function public._ai_after_staff_reply()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_minutes int;
begin
  if new.direction <> 'OUT' or new.sent_by is null or new.auto_kind is not null or new.status = 'FAILED' then
    return new;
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

drop trigger if exists inbox_messages_ai_staff_reply on public.inbox_messages;
create trigger inbox_messages_ai_staff_reply after insert on public.inbox_messages
  for each row execute function public._ai_after_staff_reply();

create or replace function public.ai_runs_recent(p_limit int default 30)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when public.has_permission('inbox.manage') then coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'conversation_id', r.conversation_id, 'preview', r.preview, 'status', r.status,
      'reply', left(r.reply, 300), 'steps', r.steps, 'model', r.model, 'input_tokens', r.input_tokens, 'output_tokens', r.output_tokens,
      'ms', r.ms, 'error', r.error, 'order_id', r.order_id, 'created_at', r.created_at,
      'customer_name', (select customer_name from public.inbox_conversations where id = r.conversation_id)) order by r.created_at desc)
    from (select * from public.ai_runs order by created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) r), '[]'::jsonb) end
$$;

-- ---------------------------------------------------------------- engine (service role only)
-- A new customer message: should the assistant answer it? Then it is due shortly (messages sent together are
-- answered together).
create or replace function public.ai_on_message(p_conversation uuid, p_message uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  ch public.inbox_channels;
  a public.ai_conversations;
  s public.ai_settings := public._ai_settings();
  v_block text;
  v_due timestamptz := now() + interval '2500 milliseconds';
begin
  perform public._ai_require_service();
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null or c.kind <> 'MESSAGE' then
    return jsonb_build_object('handle', false, 'reason', 'COMMENT');
  end if;
  select * into ch from public.inbox_channels where id = c.channel_id;
  v_block := public._ai_channel_block(ch, s, public._platform_ai_settings());
  if v_block is not null then
    return jsonb_build_object('handle', false, 'reason', v_block);
  end if;
  select * into a from public.ai_conversations where conversation_id = c.id for update;
  if a.mode = 'HUMAN' then
    return jsonb_build_object('handle', false, 'reason', 'HUMAN');
  end if;
  if a.paused_until > now() then
    return jsonb_build_object('handle', false, 'reason', 'PAUSED', 'until', a.paused_until);
  end if;
  insert into public.ai_conversations as x (conversation_id, merchant_id, due_at)
  values (c.id, c.merchant_id, v_due)
  on conflict (conversation_id) do update set due_at = v_due, paused_until = null, updated_at = now();
  return jsonb_build_object('handle', true, 'due_at', v_due);
end;
$$;

-- Everything one answer needs, in one read.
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
      'shop_notes', coalesce(s.shop_notes, ''), 'handover_notes', coalesce(s.handover_notes, '')),
    'platform', public._platform_ai_settings() - 'has_key',
    'state', jsonb_build_object('memory', coalesce(a.memory, '{}'::jsonb), 'pending', a.pending, 'language', a.language,
      'verified_order_ids', to_jsonb(coalesce(a.verified_order_ids, '{}'::uuid[])), 'answered_until', a.answered_until),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'body', m.body, 'attachments', m.attachments,
        'transcript', m.transcript, 'created_at', m.created_at, 'auto_kind', m.auto_kind, 'staff', m.sent_by is not null,
        'external_id', m.external_id, 'status', m.status) order by m.created_at)
      from (select * from public.inbox_messages where conversation_id = c.id and status <> 'FAILED'
            order by created_at desc limit 40) m), '[]'::jsonb),
    'examples', coalesce((
      select jsonb_agg(jsonb_build_object('customer', e.customer_text, 'reply', e.reply_text, 'note', e.note) order by e.created_at desc)
      from (select * from public.ai_examples where enabled order by created_at desc limit 80) e), '[]'::jsonb));
end;
$$;

-- Starts answering a conversation: refuses while another run answers it, while the customer is still typing
-- (the last message is newer than p_settle_ms), and when nothing new waits. Returns a lease and the context.
create or replace function public.ai_claim(p_conversation uuid, p_settle_ms int default 2500)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  c public.inbox_conversations;
  ch public.inbox_channels;
  v_last_in timestamptz;
  v_block text;
  v_lease uuid := gen_random_uuid();
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  if a.conversation_id is null then
    return jsonb_build_object('skip', 'NONE');
  end if;
  if a.mode = 'HUMAN' or a.paused_until > now() then
    update public.ai_conversations set due_at = null where conversation_id = a.conversation_id;
    return jsonb_build_object('skip', case when a.mode = 'HUMAN' then 'HUMAN' else 'PAUSED' end);
  end if;
  if a.lease_id is not null and a.lease_until > now() then
    return jsonb_build_object('skip', 'BUSY', 'retry_in_ms', greatest(extract(epoch from (a.lease_until - now())) * 1000, 500)::int);
  end if;
  select * into c from public.inbox_conversations where id = a.conversation_id;
  select * into ch from public.inbox_channels where id = c.channel_id;
  v_block := case when c.kind <> 'MESSAGE' then 'COMMENT' else public._ai_channel_block(ch, public._ai_settings(), public._platform_ai_settings()) end;
  if v_block is not null then
    update public.ai_conversations set due_at = null, lease_id = null, lease_until = null where conversation_id = a.conversation_id;
    return jsonb_build_object('skip', v_block);
  end if;
  select max(created_at) into v_last_in from public.inbox_messages where conversation_id = a.conversation_id and direction = 'IN';
  if v_last_in is null or (a.answered_until is not null and v_last_in <= a.answered_until) then
    update public.ai_conversations set due_at = null, lease_id = null, lease_until = null where conversation_id = a.conversation_id;
    return jsonb_build_object('skip', 'ANSWERED');
  end if;
  -- Old messages (synced history, a retry long after) are left to the team.
  if v_last_in < now() - interval '30 minutes' then
    update public.ai_conversations set due_at = null, lease_id = null, lease_until = null, answered_until = v_last_in where conversation_id = a.conversation_id;
    return jsonb_build_object('skip', 'TOO_OLD');
  end if;
  if v_last_in > now() - make_interval(secs => greatest(coalesce(p_settle_ms, 0), 0) / 1000.0) then
    return jsonb_build_object('skip', 'SETTLING',
      'retry_in_ms', greatest(ceil(extract(epoch from (v_last_in + make_interval(secs => greatest(coalesce(p_settle_ms, 0), 0) / 1000.0) - now())) * 1000), 200)::int);
  end if;
  update public.ai_conversations set lease_id = v_lease, lease_until = now() + interval '2 minutes', due_at = null,
    attempts = attempts + 1, updated_at = now()
  where conversation_id = a.conversation_id;
  return jsonb_build_object('lease', v_lease, 'last_customer_at', v_last_in, 'context', public._ai_context(a.conversation_id));
end;
$$;

-- Ends a run: saves memory, the waiting summary and the language, logs the run, hands over when asked, and
-- makes the conversation due again when the customer wrote more meanwhile.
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
  v_more boolean;
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  insert into public.ai_runs (merchant_id, conversation_id, status, customer_messages, reply, steps, model, input_tokens, output_tokens, ms, error, order_id)
  values (coalesce(a.merchant_id, public.current_merchant_id()), p_conversation, case when v_handover is not null and v_status = 'REPLIED' then 'HANDED_OVER' else v_status end,
    coalesce((p ->> 'customer_messages')::int, 0), left(p ->> 'reply', 4000),
    case when jsonb_typeof(p -> 'steps') = 'array' then p -> 'steps' else '[]'::jsonb end, left(p ->> 'model', 80),
    (p ->> 'input_tokens')::int, (p ->> 'output_tokens')::int, (p ->> 'ms')::int, left(p ->> 'error', 500), nullif(p ->> 'order_id', '')::uuid);
  if a.conversation_id is null or a.lease_id is distinct from p_lease then
    return jsonb_build_object('stale', true);
  end if;
  update public.ai_conversations set
    lease_id = null, lease_until = null, last_run_at = now(),
    answered_until = case when v_status = 'FAILED' and coalesce(a.attempts, 0) < 3 then a.answered_until
                          else greatest(coalesce(a.answered_until, v_answered), v_answered) end,
    attempts = case when v_status = 'FAILED' then attempts else 0 end,
    replies = replies + case when v_status = 'REPLIED' then 1 else 0 end,
    memory = case when jsonb_typeof(p -> 'memory') = 'object' then p -> 'memory' else memory end,
    pending = case when p ? 'pending' then case when jsonb_typeof(p -> 'pending') = 'object' then p -> 'pending' end else pending end,
    language = coalesce(case when p ->> 'language' in ('BN', 'EN', 'BANGLISH') then p ->> 'language' end, language),
    last_error = case when v_status = 'FAILED' then left(p ->> 'error', 500) else null end,
    mode = case when v_handover is not null then 'HUMAN' else mode end,
    handover_reason = coalesce(v_handover, handover_reason),
    handover_at = case when v_handover is not null then now() else handover_at end,
    handover_by = case when v_handover is not null then null else handover_by end,
    -- A failed run is tried again in a minute (three times at most).
    due_at = case when v_status = 'FAILED' and coalesce(a.attempts, 0) < 3 then now() + interval '1 minute' end,
    updated_at = now()
  where conversation_id = p_conversation
  returning * into a;
  if v_handover is not null then
    update public.inbox_conversations set labels = case when 'Needs a person' = any(labels) then labels else array_append(labels, 'Needs a person') end,
      status = case when status = 'DONE' then 'OPEN' else status end, updated_at = now()
    where id = p_conversation and cardinality(labels) < 20;
  end if;
  v_more := a.mode = 'AI' and v_status <> 'FAILED' and exists (
    select 1 from public.inbox_messages m where m.conversation_id = p_conversation and m.direction = 'IN'
      and m.created_at > coalesce(a.answered_until, '-infinity'::timestamptz));
  if v_more then
    update public.ai_conversations set due_at = now() + interval '1 second' where conversation_id = p_conversation;
  end if;
  return jsonb_build_object('again', v_more);
end;
$$;

-- Hands the conversation to a person right away (also used when a reply could not be sent).
create or replace function public.ai_handover(p_conversation uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_require_service();
  insert into public.ai_conversations as a (conversation_id, mode, handover_reason, handover_at)
  values (p_conversation, 'HUMAN', left(coalesce(nullif(btrim(p_reason), ''), 'The assistant handed over'), 300), now())
  on conflict (conversation_id) do update set mode = 'HUMAN', handover_reason = excluded.handover_reason, handover_at = now(),
    handover_by = null, due_at = null, lease_id = null, lease_until = null, updated_at = now();
  update public.inbox_conversations set labels = case when 'Needs a person' = any(labels) then labels else array_append(labels, 'Needs a person') end,
    status = case when status = 'DONE' then 'OPEN' else status end, updated_at = now()
  where id = p_conversation and cardinality(labels) < 20;
end;
$$;

-- Voice notes: what the customer said, kept on the message for the team.
create or replace function public.ai_save_transcript(p_message uuid, p_text text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_require_service();
  update public.inbox_messages set transcript = nullif(btrim(left(coalesce(p_text, ''), 4000)), '') where id = p_message and direction = 'IN';
end;
$$;

-- Something to do for the scheduled run (any store): a conversation due, a run that died, photos to describe.
create or replace function public.ai_due()
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.ai_conversations where due_at <= now() + interval '5 seconds')
      or exists (select 1 from public.ai_conversations where lease_id is not null and lease_until < now())
      or exists (select 1 from public.ai_settings where photos_requested_at is not null and enabled)
$$;

-- This store's conversations to answer now; a run that died (lease expired) is picked up again.
create or replace function public.ai_due_list(p_limit int default 20)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_require_service();
  update public.ai_conversations set lease_id = null, lease_until = null,
    due_at = case when attempts < 3 then now() end,
    last_error = case when attempts >= 3 then 'The assistant stopped while answering, three times' else last_error end
  where lease_id is not null and lease_until < now();
  return coalesce((select jsonb_agg(conversation_id) from (
    select conversation_id from public.ai_conversations where due_at <= now() + interval '5 seconds'
    order by due_at limit least(greatest(coalesce(p_limit, 20), 1), 100)) d), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- catalog (no costs, ever)
create or replace function public._ai_can_read()
returns void
language plpgsql
stable
set search_path = public, pg_temp
as $$
begin
  if not (public.is_system_context() or public.has_permission('inbox.view')) then
    raise exception 'PERMISSION_DENIED: inbox.view is required' using errcode = '42501';
  end if;
end;
$$;

-- Products whose name, SKU, tags, category, brand or variant match the words (each word somewhere); best first.
create or replace function public.ai_catalog_search(p_query text, p_limit int default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_terms text[] := array(select t from unnest(regexp_split_to_array(lower(btrim(regexp_replace(coalesce(p_query, ''), '[%_,()\\]', ' ', 'g'))), '\s+')) t
                          where length(t) >= 2 limit 6);
begin
  perform public._ai_can_read();
  return coalesce((
    select jsonb_agg(r.j order by r.score desc, r.name)
    from (
      select p.name, (
        select count(*) from unnest(v_terms) t where
          lower(p.name) like '%' || t || '%' or lower(coalesce(p.sku, '')) like '%' || t || '%'
          or lower(coalesce(p.brand, '')) like '%' || t || '%' or lower(coalesce(array_to_string(p.tags, ' '), '')) like '%' || t || '%'
          or lower(coalesce(cat.name, '')) like '%' || t || '%' or lower(coalesce(pp.caption, '')) like '%' || t || '%'
          or exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active
                       and (lower(coalesce(v.title, '')) like '%' || t || '%' or lower(v.sku) like '%' || t || '%'))) as score,
        jsonb_build_object('product_id', p.id, 'name', p.name, 'category', cat.name,
          'price_min', (select min(coalesce(v.price, p.price)) from public.product_variants v where v.product_id = p.id and v.is_active),
          'price_max', (select max(coalesce(v.price, p.price)) from public.product_variants v where v.product_id = p.id and v.is_active),
          'in_stock', (not p.track_inventory) or exists (select 1 from public.product_variants v join public.inventory i on i.variant_id = v.id
                         where v.product_id = p.id and v.is_active and i.available > 0),
          'variants', (select count(*) from public.product_variants v where v.product_id = p.id and v.is_active),
          'image_url', (select pi.url from public.product_images pi where pi.product_id = p.id order by pi.is_primary desc, pi.position limit 1)) as j
      from public.products p
      left join public.categories cat on cat.id = p.category_id
      left join public.ai_product_profiles pp on pp.product_id = p.id and pp.status = 'DONE'
      where p.status = 'ACTIVE'
    ) r
    where cardinality(v_terms) = 0 or r.score > 0
    limit least(greatest(coalesce(p_limit, 8), 1), 20)
  ), '[]'::jsonb);
end;
$$;

-- One product with every variant, its price and whether it is in stock (and how many, for "only 2 left").
create or replace function public.ai_product(p_product_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  p public.products;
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
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object('variant_id', v.id, 'title', coalesce(nullif(v.title, ''), 'Default'), 'size', v.size, 'color', v.color,
        'options', v.option_values, 'price', coalesce(v.price, p.price), 'compare_at_price', coalesce(v.compare_at_price, p.compare_at_price),
        'in_stock', (not p.track_inventory) or coalesce(i.available, 0) > 0,
        'available', case when p.track_inventory then greatest(coalesce(i.available, 0), 0) end) order by v.position, v.title)
      from public.product_variants v left join public.inventory i on i.variant_id = v.id
      where v.product_id = p.id and v.is_active), '[]'::jsonb),
    'images', coalesce((select jsonb_agg(x.url) from (select pi.url from public.product_images pi where pi.product_id = p.id
      order by pi.is_primary desc, pi.position limit 4) x), '[]'::jsonb));
end;
$$;

-- Every active product in a line, for matching a customer's photo: name, category, tags, the photo's description.
create or replace function public.ai_catalog_brief(p_limit int default 1500)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_can_read();
  return coalesce((
    select jsonb_agg(jsonb_build_object('product_id', p.id, 'name', p.name, 'category', cat.name, 'brand', p.brand,
      'tags', to_jsonb(p.tags), 'caption', pp.caption,
      'image_url', (select pi.url from public.product_images pi where pi.product_id = p.id order by pi.is_primary desc, pi.position limit 1)) order by p.name)
    from (select * from public.products where status = 'ACTIVE' order by updated_at desc limit least(greatest(coalesce(p_limit, 1500), 1), 3000)) p
    left join public.categories cat on cat.id = p.category_id
    left join public.ai_product_profiles pp on pp.product_id = p.id and pp.status = 'DONE'), '[]'::jsonb);
end;
$$;

-- Products whose main photo still needs describing (new, or changed since).
create or replace function public.ai_profiles_todo(p_limit int default 20)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
begin
  perform public._ai_require_service();
  select coalesce(jsonb_agg(jsonb_build_object('product_id', x.id, 'name', x.name, 'image_url', x.image_url)), '[]'::jsonb) into v
  from (
    select p.id, p.name, (select pi.url from public.product_images pi where pi.product_id = p.id order by pi.is_primary desc, pi.position limit 1) as image_url
    from public.products p
    left join public.ai_product_profiles a on a.product_id = p.id
    where p.status = 'ACTIVE' and (a.product_id is null or (a.status = 'DONE' and a.image_url is distinct from
      (select pi.url from public.product_images pi where pi.product_id = p.id order by pi.is_primary desc, pi.position limit 1)))
    order by p.updated_at desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ) x;
  if jsonb_array_length(v) = 0 then
    update public.ai_settings set photos_requested_at = null where photos_requested_at is not null;
  end if;
  return v;
end;
$$;

create or replace function public.ai_profile_save(p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_require_service();
  insert into public.ai_product_profiles (product_id, image_url, caption, status, error, updated_at)
  values ((p ->> 'product_id')::uuid, left(p ->> 'image_url', 1000), nullif(btrim(left(coalesce(p ->> 'caption', ''), 1000)), ''),
    case when p ->> 'status' in ('DONE', 'FAILED', 'NO_IMAGE') then p ->> 'status' else 'FAILED' end, left(p ->> 'error', 300), now())
  on conflict (product_id) do update set image_url = excluded.image_url, caption = excluded.caption, status = excluded.status,
    error = excluded.error, updated_at = now();
end;
$$;

-- The delivery charge and total for these items, priced exactly as an order made by staff is (New Order's
-- admin_quote_order and admin_create_order: catalog prices, the delivery zone of the district, free delivery over
-- the store's threshold), so the summary the customer sees is the order that gets made. Never costs.
create or replace function public.ai_quote(p_items jsonb, p_district text default null, p_area text default null, p_phone text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
  v_bad text;
begin
  perform public._ai_can_read();
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'VALIDATION: choose at least one product' using errcode = '22023';
  end if;
  -- Only what is for sale (staff orders may use hidden variants; the assistant never does).
  select string_agg(coalesce(p.name, 'a product'), ', ') into v_bad
  from jsonb_array_elements(p_items) i
  left join public.product_variants pv on pv.id = (i ->> 'variant_id')::uuid
  left join public.products p on p.id = pv.product_id
  where pv.id is null or not pv.is_active or p.status <> 'ACTIVE';
  if v_bad is not null then
    raise exception 'VALIDATION: % is not for sale', v_bad using errcode = '22023';
  end if;
  v := public.calculate_order_quote(
    (select jsonb_agg(jsonb_build_object('variant_id', i ->> 'variant_id', 'quantity', coalesce((i ->> 'quantity')::int, 1))) from jsonb_array_elements(p_items) i),
    coalesce(p_district, ''), p_area, 'standard', null, p_phone, true, true);
  return jsonb_build_object(
    'lines', coalesce((select jsonb_agg(jsonb_build_object('variant_id', l ->> 'variant_id', 'product_id', l ->> 'product_id',
      'name', l ->> 'product_name', 'variant', nullif(l ->> 'variant_title', 'Default'), 'quantity', (l ->> 'quantity')::int,
      'unit_price', (l ->> 'unit_price')::numeric, 'line_total', (l ->> 'line_subtotal')::numeric,
      'available', l -> 'available')) from jsonb_array_elements(v -> 'lines') l), '[]'::jsonb),
    'subtotal', (v ->> 'subtotal')::numeric,
    'discount', coalesce((v ->> 'discount_total')::numeric, 0),
    'delivery_charge', coalesce((v ->> 'delivery_charge')::numeric, 0) - coalesce((v ->> 'delivery_discount')::numeric, 0),
    'total', (v ->> 'total')::numeric,
    'delivery_zone', v #>> '{delivery_zone,name}',
    'estimated_days', v #>> '{delivery_zone,estimated_days}',
    'stock_errors', coalesce(v -> 'stock_errors', '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- orders
-- The customer's own orders, using the store's tracking rule (order number + the phone on the order), plus what
-- the thread itself proves: an order made or linked in this conversation, or, on WhatsApp, the sender's number.
-- Only a phone (Messenger, Instagram) is not enough: it would show anyone's orders.
create or replace function public._ai_find_orders_core(p_platform text, p_sender_phone text, p_known uuid[], p_order_number text, p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_num text := public._ai_order_number(p_order_number);
  v_phone text := public.clean_phone(nullif(btrim(coalesce(p_phone, '')), ''));
  v_wa_phone text := case when p_platform = 'WHATSAPP' then public.clean_phone(nullif(btrim(coalesce(p_sender_phone, '')), '')) end;
  v_ids uuid[] := array(select distinct x from unnest(coalesce(p_known, '{}'::uuid[])) x where x is not null);
  v_by text;
  v_found uuid[];
begin
  -- 1. Already proven in this thread.
  if cardinality(v_ids) > 0 then v_by := 'THREAD'; end if;

  -- 2. WhatsApp: the sender's own number.
  if v_wa_phone is not null then
    v_found := array(select o.id from public.orders o where o.customer_phone = v_wa_phone and o.merged_into is null
                      and (v_num is null or public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num))
                     order by o.created_at desc limit 10);
    if cardinality(v_found) > 0 then
      v_ids := array(select distinct x from unnest(v_ids || v_found) x);
      v_by := coalesce(v_by, 'WHATSAPP');
    end if;
  end if;

  -- 3. Order number and the phone on the order (the storefront's "Track your order").
  if v_num is not null and v_phone is not null then
    v_found := array(select o.id from public.orders o where o.customer_phone = v_phone and o.merged_into is null
                      and public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num) limit 3);
    if cardinality(v_found) > 0 then
      v_ids := array(select distinct x from unnest(v_ids || v_found) x);
      v_by := coalesce(v_by, 'NUMBER_AND_PHONE');
    end if;
  end if;

  return jsonb_build_object(
    'verified_by', v_by,
    'ids', to_jsonb(v_ids),
    'orders', coalesce((select jsonb_agg(public._ai_order_json(o.id) order by o.created_at desc)
      from (select o.id, o.created_at from public.orders o where o.id = any(v_ids)
              and (v_num is null or public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num))
            order by o.created_at desc limit 5) o), '[]'::jsonb),
    'needs', case
      when v_num is not null and not exists (select 1 from public.orders o where o.id = any(v_ids) and public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num))
        then case when v_phone is null and v_wa_phone is null then jsonb_build_array('phone')
                  else jsonb_build_array('check_number_and_phone') end
      when v_num is null and cardinality(v_ids) = 0 then
        case when v_phone is not null then jsonb_build_array('order_number') else jsonb_build_array('order_number', 'phone') end
      else '[]'::jsonb end);
end;
$$;

create or replace function public.ai_find_orders(p_conversation uuid, p_order_number text default null, p_phone text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  ch public.inbox_channels;
  a public.ai_conversations;
  v jsonb;
  v_ids uuid[];
begin
  perform public._ai_require_service();
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  select * into ch from public.inbox_channels where id = c.channel_id;
  select * into a from public.ai_conversations where conversation_id = c.id;
  v := public._ai_find_orders_core(ch.platform, c.thread_key,
    coalesce(a.verified_order_ids, '{}'::uuid[]) || case when c.linked_order_id is not null then array[c.linked_order_id] else '{}'::uuid[] end,
    p_order_number, p_phone);
  v_ids := array(select jsonb_array_elements_text(v -> 'ids')::uuid);
  if cardinality(v_ids) > 0 then
    insert into public.ai_conversations as x (conversation_id, merchant_id, verified_order_ids) values (c.id, c.merchant_id, v_ids)
    on conflict (conversation_id) do update set verified_order_ids = array(select distinct y from unnest(x.verified_order_ids || excluded.verified_order_ids) y);
  end if;
  return v - 'ids';
end;
$$;

-- The same lookup for the team's preview ("Try it"): nothing is remembered, and it needs orders.view.
create or replace function public.ai_preview_find_orders(p_platform text, p_sender_phone text, p_known uuid[], p_order_number text, p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.manage');
  perform public.require_permission('orders.view');
  return public._ai_find_orders_core(p_platform, p_sender_phone, p_known, p_order_number, p_phone);
end;
$$;

-- Places the order the customer said yes to: exactly the summary they saw (saved as pending), once. The pending
-- id is the order's idempotency key, so a repeated message, a retried webhook or a second "yes" returns the same
-- order. The order is linked to the chat, gets the channel as its source, and waits in Web Orders unless the
-- store chose otherwise.
create or replace function public.ai_place_order(p_conversation uuid, p_pending_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  c public.inbox_conversations;
  ch public.inbox_channels;
  s public.ai_settings := public._ai_settings();
  v_key text := 'ai:' || p_pending_id::text;
  v_order public.orders;
  v_pending jsonb;
  v_payload jsonb;
  v_new boolean := false;
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  select * into c from public.inbox_conversations where id = p_conversation;
  select * into ch from public.inbox_channels where id = c.channel_id;
  select * into v_order from public.orders where idempotency_key = v_key;
  if v_order.id is null then
    v_pending := a.pending;
    if v_pending is null or v_pending ->> 'kind' <> 'NEW_ORDER' or (v_pending ->> 'id')::uuid is distinct from p_pending_id then
      raise exception 'NO_PENDING: there is no order summary waiting for this customer''s yes' using errcode = 'P0001';
    end if;
    if not s.can_take_orders then
      raise exception 'NOT_ALLOWED: the store does not let the assistant take orders' using errcode = 'P0001';
    end if;
    v_payload := jsonb_build_object(
      'customer', jsonb_build_object('full_name', v_pending #>> '{customer,name}', 'phone', v_pending #>> '{customer,phone}'),
      'shipping', jsonb_build_object('address', v_pending #>> '{customer,address}', 'district', coalesce(v_pending #>> '{customer,district}', ''),
                                     'area', v_pending #>> '{customer,area}'),
      'items', (select jsonb_agg(jsonb_build_object('variant_id', i ->> 'variant_id', 'quantity', (i ->> 'quantity')::int)) from jsonb_array_elements(v_pending -> 'items') i),
      'payment_method', 'COD',
      'customer_note', nullif(v_pending ->> 'note', ''),
      'internal_note', format('Taken by the AI assistant in the %s chat%s.', initcap(lower(ch.platform)),
                              case when nullif(c.customer_name, '') is not null then ' with ' || c.customer_name else '' end),
      'idempotency_key', v_key);
    v_order := public.admin_create_order(v_payload, s.order_after = 'CONFIRM');
    v_new := true;
    begin
      perform public.admin_set_order_source(v_order.id, case ch.platform when 'WHATSAPP' then 'WHATSAPP' when 'INSTAGRAM' then 'INSTAGRAM_DM' else 'MESSENGER' end,
                                            'Taken by the AI assistant');
    exception when others then
      null; -- the source is a nicety; the order stands
    end;
  end if;
  update public.inbox_conversations set linked_order_id = v_order.id, customer_phone = coalesce(customer_phone, v_order.customer_phone),
    customer_address = coalesce(customer_address, left(v_order.shipping_address, 300)), updated_at = now()
  where id = p_conversation;
  update public.ai_conversations set pending = null,
    verified_order_ids = array(select distinct y from unnest(verified_order_ids || array[v_order.id]) y),
    memory = memory || jsonb_build_object('last_order', jsonb_build_object('id', v_order.id, 'number', v_order.order_number, 'total', v_order.total_amount)),
    updated_at = now()
  where conversation_id = p_conversation;
  return jsonb_build_object('order_id', v_order.id, 'order_number', v_order.order_number, 'total', v_order.total_amount,
    'delivery_charge', v_order.delivery_charge - v_order.delivery_discount, 'status', v_order.status, 'new', v_new);
end;
$$;

-- Applies the change the customer said yes to. The order must be theirs (proven in this thread) and still open
-- to changes: checked again here with the row locked, so a label printed a second ago still wins.
create or replace function public.ai_apply_order_change(p_conversation uuid, p_pending_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  s public.ai_settings := public._ai_settings();
  o public.orders;
  v_pending jsonb;
  v_lock text;
  v_changes jsonb;
  v_items jsonb;
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  v_pending := a.pending;
  if v_pending is null or v_pending ->> 'kind' <> 'CHANGE_ORDER' or (v_pending ->> 'id')::uuid is distinct from p_pending_id then
    raise exception 'NO_PENDING: there is no change waiting for this customer''s yes' using errcode = 'P0001';
  end if;
  if not s.can_change_orders then
    raise exception 'NOT_ALLOWED: the store does not let the assistant change orders' using errcode = 'P0001';
  end if;
  if not ((v_pending ->> 'order_id')::uuid = any(coalesce(a.verified_order_ids, '{}'::uuid[]))) then
    raise exception 'NOT_VERIFIED: the customer has not shown this order is theirs' using errcode = 'P0001';
  end if;
  select * into o from public.orders where id = (v_pending ->> 'order_id')::uuid for update;
  v_lock := public._ai_order_lock(o.id);
  if v_lock is not null then
    update public.ai_conversations set pending = null where conversation_id = p_conversation;
    raise exception 'ORDER_LOCKED: %', v_lock using errcode = 'P0001';
  end if;
  v_items := case when jsonb_typeof(v_pending -> 'items') = 'array' and jsonb_array_length(v_pending -> 'items') > 0 then (
    -- Lines already on the order keep their price; new ones get today's catalog price.
    select jsonb_agg(case when oi.unit_price is not null
        then jsonb_build_object('variant_id', i ->> 'variant_id', 'quantity', (i ->> 'quantity')::int, 'unit_price', oi.unit_price)
        else jsonb_build_object('variant_id', i ->> 'variant_id', 'quantity', (i ->> 'quantity')::int) end)
    from jsonb_array_elements(v_pending -> 'items') i
    left join lateral (select unit_price from public.order_items where order_id = o.id and variant_id = (i ->> 'variant_id')::uuid limit 1) oi on true) end;
  v_changes := coalesce(v_pending -> 'changes', '{}'::jsonb);
  if v_items is not null then
    perform public._raw_admin_set_order_items(o.id, v_items);
  end if;
  v_changes := (select coalesce(jsonb_object_agg(k, v_changes -> k), '{}'::jsonb) from jsonb_object_keys(v_changes) k
                where k in ('customer_name', 'customer_phone', 'shipping_address', 'shipping_district', 'shipping_area', 'customer_note', 'delivery_charge')
                  and nullif(btrim(v_changes ->> k), '') is not null);
  if v_changes <> '{}'::jsonb or v_items is not null then
    perform public._raw_admin_update_order(o.id, v_changes || jsonb_build_object('reason', 'Changed by the AI assistant at the customer''s request in the chat'));
  end if;
  update public.ai_conversations set pending = null, updated_at = now() where conversation_id = p_conversation;
  return public._ai_order_json(o.id);
end;
$$;

-- ---------------------------------------------------------------- inbox: the assistant's own messages
-- Recorded as "AI assistant"; an answer means the customer is no longer waiting (the unread count stays, so the
-- team still sees new messages).
do $$
declare
  v_def text := replace(pg_get_functiondef('public.inbox_record_outgoing(jsonb, uuid)'::regprocedure), E'\r', '');
begin
  if position('''AI'' then ''AI assistant''' in v_def) > 0 then
    return;
  end if;
  if position($a$case v_auto when 'AUTO_REPLY' then 'Auto reply' when 'FOLLOW_UP' then 'Auto follow-up' else$a$ in v_def) = 0
     or position($a$awaiting_since = case when v_auto is null or kind = 'COMMENT' then null else awaiting_since end$a$ in v_def) = 0 then
    raise exception 'inbox_record_outgoing has changed: apply the AI assistant patch by hand';
  end if;
  v_def := replace(v_def, $a$case v_auto when 'AUTO_REPLY' then 'Auto reply' when 'FOLLOW_UP' then 'Auto follow-up' else$a$,
                          $b$case v_auto when 'AUTO_REPLY' then 'Auto reply' when 'FOLLOW_UP' then 'Auto follow-up' when 'AI' then 'AI assistant' else$b$);
  v_def := replace(v_def, $a$awaiting_since = case when v_auto is null or kind = 'COMMENT' then null else awaiting_since end$a$,
                          $b$awaiting_since = case when v_auto is null or v_auto = 'AI' or kind = 'COMMENT' then null else awaiting_since end$b$);
  execute v_def;
end $$;

-- A full store reset also removes the assistant's settings, examples, memory, runs and photo descriptions.
do $$
declare
  v_def text := replace(pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure), E'\r', '');
  v_anchor text := $a$delete from public.inbox_settings where merchant_id = p_merchant;$a$;
begin
  if position('ai_conversations' in v_def) > 0 then
    return;
  end if;
  if position(v_anchor in v_def) = 0 then
    raise exception 'platform_store_reset: expected the inbox settings step';
  end if;
  v_def := replace(v_def, v_anchor, v_anchor || $b$
    delete from public.ai_runs where merchant_id = p_merchant;
    delete from public.ai_conversations where merchant_id = p_merchant;
    delete from public.ai_examples where merchant_id = p_merchant;
    delete from public.ai_product_profiles where merchant_id = p_merchant;
    delete from public.ai_settings where merchant_id = p_merchant;$b$);
  execute v_def;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public._platform_ai_settings(), public._ai_settings(), public._ai_channel_block(public.inbox_channels, public.ai_settings, jsonb),
  public._ai_order_lock(uuid), public._ai_order_json(uuid), public._ai_order_number(text), public._ai_number_is(text, text, text, text), public._ai_require_service(),
  public._ai_context(uuid), public._ai_after_staff_reply(), public._ai_can_read(),
  public._ai_find_orders_core(text, text, uuid[], text, text) from public, anon, authenticated;

revoke all on function public.ai_settings_view(), public.ai_settings_save(jsonb), public.ai_photos_request(), public.ai_examples_list(),
  public.ai_example_save(jsonb), public.ai_example_delete(uuid), public.ai_conversation_view(uuid), public.ai_take_over(uuid),
  public.ai_hand_back(uuid), public.ai_runs_recent(int), public.ai_catalog_search(text, int), public.ai_product(uuid),
  public.ai_catalog_brief(int), public.ai_quote(jsonb, text, text, text), public.ai_preview_find_orders(text, text, uuid[], text, text) from public, anon;
grant execute on function public.ai_settings_view(), public.ai_settings_save(jsonb), public.ai_photos_request(), public.ai_examples_list(),
  public.ai_example_save(jsonb), public.ai_example_delete(uuid), public.ai_conversation_view(uuid), public.ai_take_over(uuid),
  public.ai_hand_back(uuid), public.ai_runs_recent(int), public.ai_catalog_search(text, int), public.ai_product(uuid),
  public.ai_catalog_brief(int), public.ai_quote(jsonb, text, text, text), public.ai_preview_find_orders(text, text, uuid[], text, text) to authenticated;

revoke all on function public.ai_on_message(uuid, uuid), public.ai_claim(uuid, int), public.ai_finish(uuid, uuid, jsonb),
  public.ai_handover(uuid, text), public.ai_save_transcript(uuid, text), public.ai_due(), public.ai_due_list(int),
  public.ai_profiles_todo(int), public.ai_profile_save(jsonb), public.ai_find_orders(uuid, text, text),
  public.ai_place_order(uuid, uuid), public.ai_apply_order_change(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ai_on_message(uuid, uuid), public.ai_claim(uuid, int), public.ai_finish(uuid, uuid, jsonb),
  public.ai_handover(uuid, text), public.ai_save_transcript(uuid, text), public.ai_due(), public.ai_due_list(int),
  public.ai_profiles_todo(int), public.ai_profile_save(jsonb), public.ai_find_orders(uuid, text, text),
  public.ai_place_order(uuid, uuid), public.ai_apply_order_change(uuid, uuid) to service_role;

-- ---------------------------------------------------------------- schedule
-- The fallback for answers that did not finish right after the message arrived (and photo descriptions):
-- every minute, only while something is due. Same address as inbox-automation.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') or not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice 'pg_cron or pg_net missing: inbox-ai not scheduled';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'inbox-ai';
  perform cron.schedule('inbox-ai', '* * * * *', $job$
  select net.http_post(
    url := 'https://fullfilio.com/functions/v1/inbox',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{"action": "ai_cron"}'::jsonb,
    timeout_milliseconds := 60000)
  where public.ai_due()
$job$);
end $$;

select public._tenancy_own_functions();
