-- =============================================================================
-- AI assistant, part 2: AI Management in the Unified Inbox, customer tickets, the handoff message, approved
-- answers taught from real conversations, and the store's catalog as the assistant sees it.
--
--   * Every conversation the assistant takes part in sits in one queue:
--       ACTIVE         it is answering a product question or collecting order details;
--       ORDER_REQUEST  the customer confirmed and the order was made (linked), waiting for the team's review;
--       UNREPLIED      it could not answer (or a person has the chat): the store's handoff message went once,
--                      it stays quiet, and the conversation waits until a team member replies;
--       TICKET         the customer reported a problem (missing, damaged, wrong item, delivery, return): a ticket
--                      is open and linked;
--       RESOLVED       answered, or the team finished. An Active chat nobody wrote in for a day counts as resolved.
--     The engine says where a turn ends (ai_finish); a team reply, an approved or cancelled order, a resolved
--     ticket and the Resolve button move it on.
--   * The handoff message is recorded as auto_kind AI_HANDOFF: the customer still counts as waiting.
--   * inbox_tickets are customers' problems, numbered per store from 1001 (not the bug reports to Fullfilio,
--     which are support_tickets).
--   * Approved answers (ai_examples) taught from a conversation keep its question and reply; a team member without
--     inbox.manage suggests one, a manager approves it.
--   * The catalog: when the connected Shopify (or WooCommerce) store keeps the stock (Fullfilio does not send its
--     own), a variant's availability is the store's count, and its options (size, colour) are the store's.
--
-- Safe to re-run. Needs 20261222000100_ai_assistant.sql.
-- =============================================================================

-- ---------------------------------------------------------------- columns and tables
alter table public.ai_settings add column if not exists handoff_message text not null
  default 'Someone from our team will get back to you as soon as possible.';
alter table public.ai_settings drop constraint if exists ai_settings_handoff_message_check;
alter table public.ai_settings add constraint ai_settings_handoff_message_check check (length(btrim(handoff_message)) between 1 and 500);

alter table public.ai_examples add column if not exists status text not null default 'APPROVED';
alter table public.ai_examples drop constraint if exists ai_examples_status_check;
alter table public.ai_examples add constraint ai_examples_status_check check (status in ('APPROVED', 'SUGGESTED'));
alter table public.ai_examples add column if not exists conversation_id uuid references public.inbox_conversations(id) on delete set null;
alter table public.ai_examples add column if not exists question_message_id uuid references public.inbox_messages(id) on delete set null;
alter table public.ai_examples add column if not exists answer_message_id uuid references public.inbox_messages(id) on delete set null;
alter table public.ai_examples add column if not exists approved_by uuid references public.profiles(id) on delete set null;
alter table public.ai_examples add column if not exists approved_at timestamptz;
create index if not exists ai_examples_question_idx on public.ai_examples (question_message_id) where question_message_id is not null;

-- The handoff message: sent by the assistant, while the customer still waits for a person.
alter table public.inbox_messages drop constraint if exists inbox_messages_auto_kind_check;
alter table public.inbox_messages add constraint inbox_messages_auto_kind_check check (auto_kind in ('AUTO_REPLY', 'FOLLOW_UP', 'AI', 'AI_HANDOFF'));

create table if not exists public.inbox_tickets (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  number int not null check (number > 0),
  conversation_id uuid references public.inbox_conversations(id) on delete set null,
  order_id uuid references public.orders(id) on delete set null,
  kind text not null default 'OTHER' check (kind in ('DAMAGED', 'MISSING_ITEM', 'WRONG_ITEM', 'DELIVERY', 'RETURN_REFUND', 'OTHER')),
  summary text not null check (length(btrim(summary)) between 1 and 1000),
  customer_name text check (length(customer_name) <= 200),
  customer_phone text check (length(customer_phone) <= 30),
  status text not null default 'OPEN' check (status in ('OPEN', 'IN_PROGRESS', 'RESOLVED')),
  source text not null default 'AI' check (source in ('AI', 'STAFF')),
  note text check (length(note) <= 2000),
  created_by uuid references public.profiles(id) on delete set null,
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (merchant_id, number)
);
create index if not exists inbox_tickets_open_idx on public.inbox_tickets (merchant_id, status, created_at desc);
create index if not exists inbox_tickets_conversation_idx on public.inbox_tickets (conversation_id) where conversation_id is not null;
create index if not exists inbox_tickets_order_idx on public.inbox_tickets (order_id) where order_id is not null;

alter table public.ai_conversations add column if not exists queue text;
alter table public.ai_conversations drop constraint if exists ai_conversations_queue_check;
alter table public.ai_conversations add constraint ai_conversations_queue_check check (queue in ('ACTIVE', 'ORDER_REQUEST', 'UNREPLIED', 'TICKET', 'RESOLVED'));
alter table public.ai_conversations add column if not exists queue_at timestamptz;
alter table public.ai_conversations add column if not exists intent text;
alter table public.ai_conversations drop constraint if exists ai_conversations_intent_check;
alter table public.ai_conversations add constraint ai_conversations_intent_check check (intent in ('PRODUCT', 'ORDER', 'TRACKING', 'CHANGE', 'PROBLEM', 'OTHER'));
alter table public.ai_conversations add column if not exists handoff_sent_at timestamptz;
alter table public.ai_conversations add column if not exists unreplied_reason text;
alter table public.ai_conversations drop constraint if exists ai_conversations_unreplied_reason_check;
alter table public.ai_conversations add constraint ai_conversations_unreplied_reason_check check (length(unreplied_reason) <= 300);
alter table public.ai_conversations add column if not exists order_request_id uuid references public.orders(id) on delete set null;
alter table public.ai_conversations add column if not exists ticket_id uuid references public.inbox_tickets(id) on delete set null;
alter table public.ai_conversations add column if not exists resolved_by uuid references public.profiles(id) on delete set null;
create index if not exists ai_conversations_queue_idx on public.ai_conversations (merchant_id, queue, queue_at desc) where queue is not null;
create index if not exists ai_conversations_order_request_idx on public.ai_conversations (order_request_id) where order_request_id is not null;

do $$
declare t text;
begin
  foreach t in array array['inbox_tickets'] loop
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

-- ---------------------------------------------------------------- helpers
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
    s.handoff_message := 'Someone from our team will get back to you as soon as possible.';
  end if;
  return s;
end;
$$;

-- Where a conversation shows in AI Management now: an Active one nobody wrote in for a day is done.
create or replace function public._ai_queue_now(p_queue text, p_pending jsonb, p_last_customer timestamptz, p_queue_at timestamptz)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select case when p_queue = 'ACTIVE' and p_pending is null and coalesce(p_last_customer, p_queue_at, now()) < now() - interval '24 hours'
    then 'RESOLVED' else p_queue end
$$;

-- Adds one label to a conversation and removes up to two (the "Needs a person" and "Ticket" labels).
create or replace function public._ai_label(p_conversation uuid, p_add text, p_remove1 text default null, p_remove2 text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.inbox_conversations set
    labels = case when p_add is null or p_add = any(array_remove(array_remove(labels, p_remove1), p_remove2)) or cardinality(labels) >= 20
                  then array_remove(array_remove(labels, p_remove1), p_remove2)
                  else array_append(array_remove(array_remove(labels, p_remove1), p_remove2), p_add) end,
    status = case when p_add is not null and status = 'DONE' then 'OPEN' else status end,
    updated_at = now()
  where id = p_conversation;
end;
$$;

-- Whether the order the assistant made still waits for the team (not approved, cancelled, merged or on its way).
create or replace function public._ai_order_request_waiting(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select o.confirmed_at is null and o.merged_into is null
                     and o.status not in ('CANCELLED', 'REJECTED_FRAUD', 'READY_TO_SHIP', 'SHIPPED', 'DELIVERED')
                   from public.orders o where o.id = p_order_id), false)
$$;

-- The connected store whose catalog the assistant follows (Shopify first) and whether that store keeps the stock.
create or replace function public._ai_store()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id', c.id, 'platform', c.platform, 'name', c.name, 'status', c.status,
    'stock_from_store', not coalesce((c.settings ->> 'inventory_sync')::boolean, false))
  from public.sales_channels c
  where c.status <> 'DISCONNECTED' and c.platform in ('SHOPIFY', 'WOOCOMMERCE')
  order by (c.platform = 'SHOPIFY') desc, c.created_at
  limit 1
$$;

-- How many of a variant can be sold now (null: not counted, always available): the store's own count when the
-- store keeps the stock, else Fullfilio's.
create or replace function public._ai_variant_available(p_variant_id uuid, p_track boolean, p_store jsonb)
returns int
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when coalesce((p_store ->> 'stock_from_store')::boolean, false) and m.variant_id is not null then
      case when coalesce(ci.tracked, true) then greatest(coalesce(m.shopify_available, 0), 0) end
    when p_track then greatest(coalesce((select i.available from public.inventory i where i.variant_id = p_variant_id), 0), 0)
  end
  from (select p_variant_id as id) v
  left join public.sales_channel_variants m on m.variant_id = v.id and m.channel_id = nullif(p_store ->> 'id', '')::uuid
  left join public.channel_catalog_items ci on ci.channel_id = m.channel_id and ci.external_variant_id = m.external_variant_id
  limit 1
$$;

-- A variant's options as the store names them ({"Size": "7", "Color": "Silver"}), when it is linked.
create or replace function public._ai_variant_options(p_variant_id uuid, p_store jsonb)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select ci.options
  from public.sales_channel_variants m
  join public.channel_catalog_items ci on ci.channel_id = m.channel_id and ci.external_variant_id = m.external_variant_id
  where m.variant_id = p_variant_id and m.channel_id = nullif(p_store ->> 'id', '')::uuid and ci.options <> '{}'::jsonb
  limit 1
$$;

-- ---------------------------------------------------------------- catalog with the store's data
create or replace function public.ai_catalog_search(p_query text, p_limit int default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  -- Words of the question (string_to_array after folding spaces: the Cloudflare database has no regexp_split_to_array).
  v_terms text[] := array(select t from unnest(string_to_array(btrim(regexp_replace(lower(regexp_replace(coalesce(p_query, ''), '[%_,()\\]', ' ', 'g')), '\s+', ' ', 'g')), ' ')) t
                          where length(t) >= 2 limit 6);
  v_store jsonb := public._ai_store();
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
          'in_stock', exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active
                                and coalesce(public._ai_variant_available(v.id, p.track_inventory, v_store), 1) > 0),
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

-- One product with every variant: price, the store's options, and whether it can be sold now (and how many).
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
      order by pi.is_primary desc, pi.position limit 4) x), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- settings and training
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
      'with_person', (select count(*) from public.ai_conversations where queue in ('UNREPLIED', 'TICKET'))),
    'shop_name', (select name from public.merchants where id = public.current_merchant_id()),
    'can_manage', public.has_permission('inbox.manage'),
    'can_sync', public.has_permission('inventory.manage') or public.has_permission('settings.manage'));
end;
$$;

-- Settings, now with the handoff message (sent once when the assistant cannot answer).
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

create or replace function public.ai_examples_list()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when public.has_permission('inbox.view') then coalesce((
    select jsonb_agg(jsonb_build_object('id', e.id, 'customer_text', e.customer_text, 'reply_text', e.reply_text, 'note', e.note,
      'enabled', e.enabled, 'status', e.status, 'source', e.source, 'conversation_id', e.conversation_id,
      'question_message_id', e.question_message_id, 'answer_message_id', e.answer_message_id,
      'created_at', e.created_at, 'updated_at', e.updated_at, 'approved_at', e.approved_at,
      'created_by_name', (select full_name from public.profiles where id = e.created_by),
      'approved_by_name', (select full_name from public.profiles where id = e.approved_by))
      order by case e.status when 'SUGGESTED' then 0 else 1 end, e.created_at desc)
    from public.ai_examples e), '[]'::jsonb) end
$$;

-- An approved answer. From a conversation (source CHAT) any team member who replies to customers can teach one:
-- a manager's is approved at once, anyone else's waits as a suggestion for a manager.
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
  v_source text := case when p ->> 'source' in ('PREVIEW', 'CHAT') then p ->> 'source' else 'MANUAL' end;
  v_manager boolean := public.has_permission('inbox.manage');
  v_conv uuid := nullif(p ->> 'conversation_id', '')::uuid;
  v_question uuid := nullif(p ->> 'question_message_id', '')::uuid;
  v_answer uuid := nullif(p ->> 'answer_message_id', '')::uuid;
  v_row public.ai_examples;
begin
  if not v_manager and not (v_source = 'CHAT' and v_id is null and public.has_permission('inbox.reply')) then
    perform public.require_permission('inbox.manage');
  end if;
  if length(v_customer) = 0 or length(v_reply) = 0 then
    raise exception 'VALIDATION: write what the customer says and how to reply' using errcode = '22023';
  end if;
  if length(v_customer) > 1000 or length(v_reply) > 2000 then
    raise exception 'VALIDATION: keep the customer message under 1,000 and the reply under 2,000 characters' using errcode = '22023';
  end if;
  if v_conv is not null and not exists (select 1 from public.inbox_conversations where id = v_conv) then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  if (v_question is not null and not exists (select 1 from public.inbox_messages where id = v_question and conversation_id = v_conv and direction = 'IN'))
     or (v_answer is not null and not exists (select 1 from public.inbox_messages where id = v_answer and conversation_id = v_conv and direction = 'OUT')) then
    raise exception 'VALIDATION: pick a customer message and a reply from this conversation' using errcode = '22023';
  end if;
  if v_id is null then
    if v_manager and (select count(*) from public.ai_examples where status = 'APPROVED') >= 500 then
      raise exception 'VALIDATION: at most 500 approved answers; delete some first' using errcode = '22023';
    end if;
    if not v_manager and (select count(*) from public.ai_examples where status = 'SUGGESTED') >= 200 then
      raise exception 'VALIDATION: 200 suggestions are waiting for a manager; ask them to look first' using errcode = '22023';
    end if;
    insert into public.ai_examples (customer_text, reply_text, note, enabled, status, source, conversation_id, question_message_id, answer_message_id,
      created_by, approved_by, approved_at)
    values (v_customer, v_reply, nullif(btrim(left(coalesce(p ->> 'note', ''), 300)), ''),
      v_manager and coalesce((p ->> 'enabled')::boolean, true), case when v_manager then 'APPROVED' else 'SUGGESTED' end, v_source,
      v_conv, v_question, v_answer, auth.uid(), case when v_manager then auth.uid() end, case when v_manager then now() end)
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

-- A manager approves a suggested answer (edited or as it is).
create or replace function public.ai_example_approve(p_id uuid, p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.ai_examples;
begin
  perform public.require_permission('inbox.manage');
  if (select count(*) from public.ai_examples where status = 'APPROVED') >= 500 then
    raise exception 'VALIDATION: at most 500 approved answers; delete some first' using errcode = '22023';
  end if;
  update public.ai_examples set status = 'APPROVED', enabled = true, approved_by = auth.uid(), approved_at = now(), updated_at = now(),
    customer_text = coalesce(nullif(btrim(left(p ->> 'customer_text', 1000)), ''), customer_text),
    reply_text = coalesce(nullif(btrim(left(p ->> 'reply_text', 2000)), ''), reply_text)
  where id = p_id returning * into v_row;
  if v_row.id is null then
    raise exception 'NOT_FOUND: example not found' using errcode = 'P0002';
  end if;
  return to_jsonb(v_row);
end;
$$;

-- Questions the assistant could not answer (it sent the handoff message) in the last days, with the team's reply
-- after it when there is one: the place to teach it from.
create or replace function public.ai_unanswered_list(p_days int default 14)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when public.has_permission('inbox.view') then coalesce((
    select jsonb_agg(x.j order by x.at desc)
    from (
      select a.handoff_sent_at as at, jsonb_build_object(
        'conversation_id', a.conversation_id, 'customer_name', c.customer_name, 'platform', ch.platform, 'handoff_at', a.handoff_sent_at,
        'reason', a.unreplied_reason, 'queue', a.queue,
        'question', (select jsonb_build_object('id', m.id, 'text', coalesce(nullif(btrim(m.body), ''), m.transcript, '(photo or voice note)'), 'at', m.created_at)
                     from public.inbox_messages m where m.conversation_id = a.conversation_id and m.direction = 'IN' and m.created_at <= a.handoff_sent_at
                     order by m.created_at desc limit 1),
        'reply', (select jsonb_build_object('id', m.id, 'text', m.body, 'by', m.sender_name, 'at', m.created_at)
                  from public.inbox_messages m where m.conversation_id = a.conversation_id and m.direction = 'OUT' and m.sent_by is not null
                    and m.auto_kind is null and m.created_at >= a.handoff_sent_at and coalesce(btrim(m.body), '') <> ''
                  order by m.created_at limit 1),
        'taught', exists (select 1 from public.ai_examples e where e.conversation_id = a.conversation_id and e.created_at >= a.handoff_sent_at)) as j
      from public.ai_conversations a
      join public.inbox_conversations c on c.id = a.conversation_id
      join public.inbox_channels ch on ch.id = c.channel_id
      where a.handoff_sent_at > now() - make_interval(days => least(greatest(coalesce(p_days, 14), 1), 90))
      order by a.handoff_sent_at desc
      limit 100) x), '[]'::jsonb) end
$$;

-- ---------------------------------------------------------------- tickets
create or replace function public._inbox_ticket_number()
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v int;
begin
  perform pg_advisory_xact_lock(hashtextextended('inbox-ticket:' || public.current_merchant_id()::text, 0));
  select coalesce(max(number), 1000) + 1 into v from public.inbox_tickets;
  return v;
end;
$$;

create or replace function public._inbox_ticket_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id', t.id, 'number', t.number, 'kind', t.kind, 'summary', t.summary, 'status', t.status, 'source', t.source,
    'conversation_id', t.conversation_id, 'order_id', t.order_id,
    'order_number', (select o.order_number from public.orders o where o.id = t.order_id),
    'customer_name', t.customer_name, 'customer_phone', t.customer_phone, 'note', t.note,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'resolved_at', t.resolved_at,
    'created_by_name', (select full_name from public.profiles where id = t.created_by),
    'resolved_by_name', (select full_name from public.profiles where id = t.resolved_by))
  from public.inbox_tickets t where t.id = p_id
$$;

-- Opens a ticket for a conversation, or adds to its open one (one open ticket per conversation), and puts the
-- conversation in Tickets.
create or replace function public._inbox_ticket_open(p_conversation uuid, p_kind text, p_summary text, p_order_id uuid, p_source text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  t public.inbox_tickets;
  v_new boolean := false;
  v_kind text := case when p_kind in ('DAMAGED', 'MISSING_ITEM', 'WRONG_ITEM', 'DELIVERY', 'RETURN_REFUND', 'OTHER') then p_kind else 'OTHER' end;
  v_summary text := nullif(btrim(left(coalesce(p_summary, ''), 1000)), '');
  v_order uuid := p_order_id;
begin
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  if v_order is not null and not exists (select 1 from public.orders where id = v_order) then
    raise exception 'NOT_FOUND: order not found' using errcode = 'P0002';
  end if;
  select * into t from public.inbox_tickets where conversation_id = c.id and status <> 'RESOLVED' order by created_at desc limit 1 for update;
  if t.id is null then
    insert into public.inbox_tickets (merchant_id, number, conversation_id, order_id, kind, summary, customer_name, customer_phone, source, created_by)
    values (c.merchant_id, public._inbox_ticket_number(), c.id, coalesce(v_order, c.linked_order_id), v_kind,
      coalesce(v_summary, 'The customer reported a problem'), left(c.customer_name, 200), left(c.customer_phone, 30), p_source, p_actor)
    returning * into t;
    v_new := true;
  elsif v_summary is not null and position(v_summary in t.summary) = 0 then
    update public.inbox_tickets set summary = left(t.summary || E'\n' || v_summary, 1000), order_id = coalesce(t.order_id, v_order), updated_at = now()
    where id = t.id returning * into t;
  end if;
  insert into public.ai_conversations as x (conversation_id, merchant_id, queue, queue_at, intent, ticket_id)
  values (c.id, c.merchant_id, 'TICKET', now(), 'PROBLEM', t.id)
  on conflict (conversation_id) do update set queue = 'TICKET', queue_at = case when x.queue = 'TICKET' then x.queue_at else now() end,
    intent = 'PROBLEM', ticket_id = t.id, updated_at = now();
  perform public._ai_label(c.id, 'Ticket');
  return public._inbox_ticket_json(t.id) || jsonb_build_object('new', v_new);
end;
$$;

-- The assistant opens a ticket when a customer reports a problem; an order is linked only when this customer
-- proved it is theirs (or it was made in this chat).
create or replace function public.ai_create_ticket(p_conversation uuid, p_kind text, p_summary text, p_order_number text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  v_num text := public._ai_order_number(p_order_number);
  v_order uuid;
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation;
  if v_num is not null then
    select o.id into v_order from public.orders o
    where o.id = any(coalesce(a.verified_order_ids, '{}'::uuid[])) and public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num)
    limit 1;
  end if;
  return public._inbox_ticket_open(p_conversation, p_kind, p_summary, v_order, 'AI', null);
end;
$$;

-- A team member opens a ticket from a conversation: the assistant stays quiet there while it is open.
create or replace function public.inbox_ticket_create(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_conv uuid := nullif(p ->> 'conversation_id', '')::uuid;
  v jsonb;
begin
  perform public.require_permission('inbox.reply');
  if v_conv is null then
    raise exception 'VALIDATION: choose the conversation' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p ->> 'summary', ''))) = 0 then
    raise exception 'VALIDATION: say what the problem is' using errcode = '22023';
  end if;
  v := public._inbox_ticket_open(v_conv, p ->> 'kind', p ->> 'summary', nullif(p ->> 'order_id', '')::uuid, 'STAFF', auth.uid());
  update public.ai_conversations set mode = 'HUMAN', handover_by = auth.uid(), handover_at = now(), due_at = null, pending = null,
    handover_reason = left('Ticket ' || (v ->> 'number') || ' opened by ' || coalesce(public.actor_display_name(), 'a team member'), 300), updated_at = now()
  where conversation_id = v_conv and mode = 'AI';
  return v;
end;
$$;

-- Open → in progress → resolved (or reopened). Resolving the ticket resolves its conversation in AI Management.
create or replace function public.inbox_ticket_update(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.inbox_tickets;
  v_status text;
  v_kind text;
begin
  perform public.require_permission('inbox.reply');
  select * into t from public.inbox_tickets where id = p_id for update;
  if t.id is null then
    raise exception 'NOT_FOUND: ticket not found' using errcode = 'P0002';
  end if;
  v_status := coalesce(nullif(p ->> 'status', ''), t.status);
  v_kind := coalesce(nullif(p ->> 'kind', ''), t.kind);
  if v_status not in ('OPEN', 'IN_PROGRESS', 'RESOLVED') or v_kind not in ('DAMAGED', 'MISSING_ITEM', 'WRONG_ITEM', 'DELIVERY', 'RETURN_REFUND', 'OTHER') then
    raise exception 'VALIDATION: unknown ticket status or problem' using errcode = '22023';
  end if;
  update public.inbox_tickets set status = v_status, kind = v_kind,
    note = case when p ? 'note' then nullif(btrim(left(coalesce(p ->> 'note', ''), 2000)), '') else note end,
    resolved_by = case when v_status = 'RESOLVED' and t.status <> 'RESOLVED' then auth.uid() when v_status <> 'RESOLVED' then null else resolved_by end,
    resolved_at = case when v_status = 'RESOLVED' and t.status <> 'RESOLVED' then now() when v_status <> 'RESOLVED' then null else resolved_at end,
    updated_at = now()
  where id = t.id;
  if t.conversation_id is not null and v_status = 'RESOLVED' and t.status <> 'RESOLVED' then
    update public.ai_conversations set
      queue = case when public._ai_order_request_waiting(order_request_id) then 'ORDER_REQUEST' else 'RESOLVED' end,
      queue_at = now(), resolved_by = auth.uid(), updated_at = now()
    where conversation_id = t.conversation_id and queue = 'TICKET';
    perform public._ai_label(t.conversation_id, null, 'Ticket');
  elsif t.conversation_id is not null and v_status <> 'RESOLVED' and t.status = 'RESOLVED' then
    update public.ai_conversations set queue = 'TICKET', queue_at = now(), ticket_id = t.id, updated_at = now()
    where conversation_id = t.conversation_id;
    perform public._ai_label(t.conversation_id, 'Ticket');
  end if;
  return public._inbox_ticket_json(t.id);
end;
$$;

-- ---------------------------------------------------------------- the engine, with queues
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
  if a.mode = 'HUMAN' or a.paused_until > now() then
    -- A person has this conversation: the customer now waits for them (an open ticket stays in Tickets; an order
    -- request comes back to Order Requests once the team has replied).
    update public.ai_conversations set queue = 'UNREPLIED', queue_at = now(), updated_at = now()
    where conversation_id = c.id and coalesce(queue, 'ACTIVE') in ('ACTIVE', 'RESOLVED', 'ORDER_REQUEST');
    return jsonb_build_object('handle', false, 'reason', case when a.mode = 'HUMAN' then 'HUMAN' else 'PAUSED' end,
      'until', case when a.mode <> 'HUMAN' then a.paused_until end);
  end if;
  insert into public.ai_conversations as x (conversation_id, merchant_id, due_at, queue, queue_at)
  values (c.id, c.merchant_id, v_due, 'ACTIVE', now())
  on conflict (conversation_id) do update set due_at = v_due, paused_until = null, updated_at = now(),
    queue = case when x.queue in ('ORDER_REQUEST', 'TICKET') then x.queue else 'ACTIVE' end,
    queue_at = case when x.queue in ('ORDER_REQUEST', 'TICKET', 'ACTIVE') then x.queue_at else now() end;
  return jsonb_build_object('handle', true, 'due_at', v_due);
end;
$$;

-- Everything one answer needs: now with the handoff message and the approved answers (the engine picks the ones
-- closest to the customer's question).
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
      'shop_notes', coalesce(s.shop_notes, ''), 'handover_notes', coalesce(s.handover_notes, ''), 'handoff_message', s.handoff_message),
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

-- Ends a run (as before) and puts the conversation where the turn ended: TICKET, UNREPLIED (the handoff message
-- went), ORDER_REQUEST (an order was made) or ACTIVE; an order request or ticket stays until it is dealt with.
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
    order_request_id = coalesce(v_order, order_request_id),
    due_at = case when v_status = 'FAILED' and coalesce(a.attempts, 0) < 3 then now() + interval '1 minute' end,
    updated_at = now()
  where conversation_id = p_conversation
  returning * into a;
  if v_queue = 'TICKET' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Ticket', 'Needs a person');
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

-- Hands the conversation to a person right away (a reply that could not be sent, three failures): it waits in Unreplied.
create or replace function public.ai_handover(p_conversation uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_require_service();
  insert into public.ai_conversations as a (conversation_id, mode, handover_reason, handover_at, queue, queue_at, unreplied_reason)
  values (p_conversation, 'HUMAN', left(coalesce(nullif(btrim(p_reason), ''), 'The assistant handed over'), 300), now(), 'UNREPLIED', now(),
    left(coalesce(nullif(btrim(p_reason), ''), 'The assistant handed over'), 300))
  on conflict (conversation_id) do update set mode = 'HUMAN', handover_reason = excluded.handover_reason, handover_at = now(),
    handover_by = null, due_at = null, lease_id = null, lease_until = null, updated_at = now(),
    queue = case when a.queue = 'TICKET' then a.queue else 'UNREPLIED' end,
    queue_at = case when a.queue in ('TICKET', 'UNREPLIED') then a.queue_at else now() end,
    unreplied_reason = excluded.unreplied_reason;
  perform public._ai_label(p_conversation, 'Needs a person');
end;
$$;

-- The order the assistant made is the conversation's order request (as before, plus the link and the queue).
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
  v_queue text;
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
  -- A new order waits in Order Requests for the team (one the store approves at once needs nobody: Resolved; an
  -- open ticket keeps the conversation in Tickets). A repeated yes or retried webhook leaves it where it is.
  v_queue := case when not v_new or a.queue = 'TICKET' then null
                  when public._ai_order_request_waiting(v_order.id) then 'ORDER_REQUEST'
                  else 'RESOLVED' end;
  update public.ai_conversations set pending = null,
    verified_order_ids = array(select distinct y from unnest(verified_order_ids || array[v_order.id]) y),
    memory = memory || jsonb_build_object('last_order', jsonb_build_object('id', v_order.id, 'number', v_order.order_number, 'total', v_order.total_amount)),
    order_request_id = case when v_new then v_order.id else coalesce(order_request_id, v_order.id) end,
    queue = coalesce(v_queue, queue), queue_at = case when v_queue is null or v_queue is not distinct from queue then queue_at else now() end,
    intent = 'ORDER', updated_at = now()
  where conversation_id = p_conversation;
  return jsonb_build_object('order_id', v_order.id, 'order_number', v_order.order_number, 'total', v_order.total_amount,
    'delivery_charge', v_order.delivery_charge - v_order.delivery_discount, 'status', v_order.status, 'new', v_new);
end;
$$;

-- An order request is done once the order is approved, cancelled, merged or on its way.
create or replace function public._ai_order_request_progress()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if (old.confirmed_at is null and new.confirmed_at is not null)
     or (new.status is distinct from old.status and new.status in ('CANCELLED', 'REJECTED_FRAUD', 'READY_TO_SHIP', 'SHIPPED', 'DELIVERED'))
     or (old.merged_into is null and new.merged_into is not null) then
    update public.ai_conversations set queue = 'RESOLVED', queue_at = now(), updated_at = now()
    where order_request_id = new.id and queue = 'ORDER_REQUEST';
  end if;
  return new;
end;
$$;
drop trigger if exists orders_ai_order_request on public.orders;
create trigger orders_ai_order_request after update on public.orders
  for each row execute function public._ai_order_request_progress();

-- A team member's own reply pauses the assistant (as before) and takes the conversation out of Unreplied.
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
  where conversation_id = new.conversation_id and queue = 'UNREPLIED';
  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    perform public._ai_label(new.conversation_id, null, 'Needs a person');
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
    'resolved_by_name', (select full_name from public.profiles where id = a.resolved_by),
    'order_request', (select jsonb_build_object('id', o.id, 'number', o.order_number, 'status', o.status, 'total', o.total_amount,
                        'approved', o.confirmed_at is not null) from public.orders o where o.id = a.order_request_id),
    'ticket', case when v_ticket is not null then public._inbox_ticket_json(v_ticket) end,
    'ai_on', s.enabled);
end;
$$;

-- Take over: the assistant stops answering this customer; if they are waiting, the chat now waits in Unreplied
-- until the team member replies.
create or replace function public.ai_take_over(p_conversation uuid)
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
  insert into public.ai_conversations as a (conversation_id, mode, handover_by, handover_at, handover_reason, due_at, pending, queue, queue_at)
  values (p_conversation, 'HUMAN', auth.uid(), now(), 'Taken over by ' || coalesce(public.actor_display_name(), 'a team member'), null, null,
    case when c.awaiting_since is not null then 'UNREPLIED' end, case when c.awaiting_since is not null then now() end)
  on conflict (conversation_id) do update set mode = 'HUMAN', handover_by = auth.uid(), handover_at = now(),
    handover_reason = excluded.handover_reason, due_at = null, pending = null, paused_until = null, updated_at = now(),
    queue = case when c.awaiting_since is not null and coalesce(a.queue, 'ACTIVE') in ('ACTIVE', 'RESOLVED', 'ORDER_REQUEST') then 'UNREPLIED' else a.queue end,
    queue_at = case when c.awaiting_since is not null and coalesce(a.queue, 'ACTIVE') in ('ACTIVE', 'RESOLVED', 'ORDER_REQUEST') then now() else a.queue_at end;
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
  perform public._ai_label(c.id, null, 'Needs a person');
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
  return public.ai_conversation_view(p_conversation);
end;
$$;

-- ---------------------------------------------------------------- AI Management lists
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
  if v_queue not in ('ACTIVE', 'ORDER_REQUEST', 'UNREPLIED', 'TICKET', 'RESOLVED') then
    raise exception 'VALIDATION: unknown queue' using errcode = '22023';
  end if;
  return (
    with base as (
      select c.id, c.channel_id, ch.platform, ch.name as channel_name, c.kind, c.customer_name, c.customer_avatar, c.customer_phone, c.customer_id,
        c.status, c.starred, c.labels, c.assigned_to, c.unread_count, c.last_message_at, c.last_message_preview, c.last_message_direction,
        c.linked_order_id, c.awaiting_since, c.last_customer_message_at, c.auto_follow_up_at, c.remind_at, c.no_reply_needed,
        a.mode, a.intent, a.queue_at, a.handoff_sent_at, a.unreplied_reason, a.paused_until, a.pending, a.order_request_id, a.ticket_id,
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
            'handoff_sent_at', r.handoff_sent_at, 'reason', r.unreplied_reason, 'replies', coalesce(r.replies, 0), 'last_run_at', r.last_run_at,
            'order', (select jsonb_build_object('id', o.id, 'number', o.order_number, 'status', o.status, 'total', o.total_amount,
                        'approved', o.confirmed_at is not null) from public.orders o where o.id = r.order_request_id),
            'ticket', case when r.ticket_id is not null then public._inbox_ticket_json(r.ticket_id) end,
            'resolved_by_name', (select full_name from public.profiles where id = r.resolved_by))) order by r.ord)
        from (select *, row_number() over (order by last_message_at desc nulls last, id) as ord from picked
              order by ord limit v_limit offset v_offset) r), '[]'::jsonb))
  );
end;
$$;

-- ---------------------------------------------------------------- inbox and store reset
-- The handoff message is the assistant's too ("AI assistant"); it leaves the customer waiting, as automatic
-- messages other than an answer do.
do $$
declare
  v_def text := replace(pg_get_functiondef('public.inbox_record_outgoing(jsonb, uuid)'::regprocedure), E'\r', '');
begin
  if position('AI_HANDOFF' in v_def) > 0 then
    return;
  end if;
  if position($a$when 'AI' then 'AI assistant' else$a$ in v_def) = 0 then
    raise exception 'inbox_record_outgoing has changed: apply the AI handoff patch by hand';
  end if;
  v_def := replace(v_def, $a$when 'AI' then 'AI assistant' else$a$, $b$when 'AI' then 'AI assistant' when 'AI_HANDOFF' then 'AI assistant' else$b$);
  execute v_def;
end $$;

do $$
declare
  v_def text := replace(pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure), E'\r', '');
  v_anchor text := $a$delete from public.ai_runs where merchant_id = p_merchant;$a$;
begin
  if position('inbox_tickets' in v_def) > 0 then
    return;
  end if;
  if position(v_anchor in v_def) = 0 then
    raise exception 'platform_store_reset: expected the AI assistant step';
  end if;
  v_def := replace(v_def, v_anchor, $b$delete from public.inbox_tickets where merchant_id = p_merchant;
    $b$ || v_anchor);
  execute v_def;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public._ai_queue_now(text, jsonb, timestamptz, timestamptz), public._ai_label(uuid, text, text, text), public._ai_store(),
  public._ai_order_request_waiting(uuid),
  public._ai_variant_available(uuid, boolean, jsonb), public._ai_variant_options(uuid, jsonb), public._inbox_ticket_number(),
  public._inbox_ticket_json(uuid), public._inbox_ticket_open(uuid, text, text, uuid, text, uuid), public._ai_order_request_progress()
  from public, anon, authenticated;

revoke all on function public.ai_example_approve(uuid, jsonb), public.ai_unanswered_list(int), public.inbox_ticket_create(jsonb),
  public.inbox_ticket_update(uuid, jsonb), public.ai_resolve(uuid, boolean), public.ai_inbox_counts(), public.ai_inbox_list(jsonb) from public, anon;
grant execute on function public.ai_example_approve(uuid, jsonb), public.ai_unanswered_list(int), public.inbox_ticket_create(jsonb),
  public.inbox_ticket_update(uuid, jsonb), public.ai_resolve(uuid, boolean), public.ai_inbox_counts(), public.ai_inbox_list(jsonb) to authenticated;

revoke all on function public.ai_create_ticket(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.ai_create_ticket(uuid, text, text, text) to service_role;

select public._tenancy_own_functions();
