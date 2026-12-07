-- =============================================================================
-- SQL 8: the AI assistant's shop flow (7 Dec 2026, the owner's list; after 20261225000100_comments_map_trainer.sql)
--
--  1. Greeting: each store writes its own (AI assistant → Settings); the assistant sends it at the start of a chat.
--  2. Product links only from the website customers buy on (Sales channels → Where do customers buy?): the store's
--     own Fullfilio website on its main domain, else the Shopify or WooCommerce product page, else none.
--  3. Prices: the catalog rows carry the old price (compare-at) when a product is on sale, and its link; the search
--     keeps to its limit (it returned every match).
--  4. Customer photos linked to a product (Train AI): a small copy kept here, used when matching photos.
--  5. Orders the assistant places: a staff note to review and reconfirm them (with the customer's own note), and
--     the order is refused when its total is not the total the customer was shown.
--  6. AI Management: Advance payment (a customer's bKash proof for the team) and Spam, after Resolved and Pre-orders.
--  7. Several AI providers at once (Super Admin): connected when any of them, in Super Admin's order, has its key.
--
-- Safe to run again.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Greeting
-- -----------------------------------------------------------------------------
alter table public.ai_settings add column if not exists greeting text;
alter table public.ai_settings drop constraint if exists ai_settings_greeting_check;
alter table public.ai_settings add constraint ai_settings_greeting_check check (greeting is null or length(btrim(greeting)) between 1 and 500);

-- The store's greeting (empty: none; the assistant then greets in its own words).
create or replace function public.ai_greeting_save(p_text text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v text := nullif(btrim(coalesce(p_text, '')), '');
begin
  perform public.require_permission('inbox.manage');
  if v is not null and length(v) > 500 then
    raise exception 'VALIDATION: write a greeting of up to 500 characters' using errcode = '22023';
  end if;
  insert into public.ai_settings as a (merchant_id, greeting, updated_by, updated_at)
  values (public.current_merchant_id(), v, auth.uid(), now())
  on conflict (merchant_id) do update set greeting = excluded.greeting, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform public.log_audit('ai.greeting_saved', 'ai_settings', null, null, jsonb_build_object('greeting', v is not null));
  return public.ai_settings_view();
end;
$$;

-- The settings view and the assistant's context carry it (patched in place, so earlier changes to them stay); the
-- settings view counts Advance payment with the chats waiting for a person.
do $$
declare
  v_def text := replace(pg_get_functiondef('public.ai_settings_view()'::regprocedure), E'\r', '');
begin
  if position($a$'greeting', s.greeting$a$ in v_def) = 0 and position($a$'handoff_message', s.handoff_message, 'updated_at'$a$ in v_def) > 0 then
    v_def := replace(v_def, $a$'handoff_message', s.handoff_message, 'updated_at'$a$, $a$'handoff_message', s.handoff_message, 'greeting', s.greeting, 'updated_at'$a$);
  end if;
  v_def := replace(v_def, $a$queue in ('UNREPLIED', 'PREORDER', 'TICKET')$a$, $a$queue in ('UNREPLIED', 'PREORDER', 'PAYMENT', 'TICKET')$a$);
  execute v_def;
end $$;

do $$
declare
  v_def text := replace(pg_get_functiondef('public._ai_context(uuid)'::regprocedure), E'\r', '');
  v_anchor text := $a$'handoff_message', s.handoff_message,$a$;
begin
  if position($a$'greeting', s.greeting$a$ in v_def) > 0 then
    return; -- already applied
  end if;
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
    raise notice '_ai_context: the handoff line was not found once; the greeting is not in the assistant''s context';
    return;
  end if;
  execute replace(v_def, v_anchor, v_anchor || $b$ 'greeting', s.greeting,$b$);
end $$;

-- -----------------------------------------------------------------------------
-- 2. Product links from the website customers buy on
-- -----------------------------------------------------------------------------
-- The product's page on the Shopify or WooCommerce store (Shopify's onlineStoreUrl, WooCommerce's permalink),
-- written by the catalog import.
alter table public.channel_catalog_items add column if not exists product_url text;
alter table public.channel_catalog_items drop constraint if exists channel_catalog_items_product_url_check;
alter table public.channel_catalog_items add constraint channel_catalog_items_product_url_check
  check (product_url is null or (product_url ~* '^https://' and length(product_url) <= 600)) not valid;

-- The catalog import (service) gives each store product's address: {external_product_id: url}.
create or replace function public.channel_catalog_set_urls(p_channel_id uuid, p_urls jsonb)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n int;
begin
  perform public._require_system();
  if jsonb_typeof(p_urls) <> 'object' then
    return 0;
  end if;
  update public.channel_catalog_items ci set product_url = u.url
  from (select key as product_id, left(value #>> '{}', 600) as url from jsonb_each(p_urls)) u
  where ci.channel_id = p_channel_id and ci.external_product_id = u.product_id
    and u.url ~* '^https://[^[:space:]]{4,}$' and ci.product_url is distinct from u.url;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- A product's page where customers buy: the store's own website on its main domain, the Shopify or WooCommerce
-- product page when customers buy there, none with no website.
create or replace function public._ai_product_link(p_product_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case public.storefront_mode()
    when 'OWN' then (
      select 'https://' || d.domain || '/product/' || p.slug
      from public.products p
      join public.store_domains d on d.merchant_id = p.merchant_id and d.is_primary and d.status in ('ACTIVE', 'MANUAL')
      where p.id = p_product_id and coalesce(p.slug, '') <> ''
      limit 1)
    when 'SHOPIFY' then (
      select ci.product_url
      from public.product_variants v
      join public.sales_channel_variants m on m.variant_id = v.id
      join public.sales_channels c on c.id = m.channel_id and c.platform = 'SHOPIFY' and c.status <> 'DISCONNECTED'
      join public.channel_catalog_items ci on ci.channel_id = m.channel_id and ci.external_variant_id = m.external_variant_id
      where v.product_id = p_product_id and ci.product_url is not null and ci.removed_at is null
      limit 1)
    when 'WOOCOMMERCE' then (
      select ci.product_url
      from public.product_variants v
      join public.sales_channel_variants m on m.variant_id = v.id
      join public.sales_channels c on c.id = m.channel_id and c.platform = 'WOOCOMMERCE' and c.status <> 'DISCONNECTED'
      join public.channel_catalog_items ci on ci.channel_id = m.channel_id and ci.external_variant_id = m.external_variant_id
      where v.product_id = p_product_id and ci.product_url is not null and ci.removed_at is null
      limit 1)
  end
$$;

-- -----------------------------------------------------------------------------
-- 3. Catalog rows: the old price when on sale, the link; the search keeps to its limit
-- -----------------------------------------------------------------------------
-- The highest old (compare-at) price above a variant's price, when the product is on sale.
create or replace function public._ai_compare_at(p_product_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select max(coalesce(v.compare_at_price, p.compare_at_price))
  from public.product_variants v join public.products p on p.id = v.product_id
  where v.product_id = p_product_id and v.is_active and coalesce(v.compare_at_price, p.compare_at_price) > coalesce(v.price, p.price)
$$;

create or replace function public._ai_catalog_rows(p_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_store jsonb := public._ai_store();
begin
  if coalesce(cardinality(p_ids), 0) = 0 then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('product_id', p.id, 'name', p.name, 'category', cat.name,
      'price_min', (select min(coalesce(v.price, p.price)) from public.product_variants v where v.product_id = p.id and v.is_active),
      'price_max', (select max(coalesce(v.price, p.price)) from public.product_variants v where v.product_id = p.id and v.is_active),
      'compare_at', public._ai_compare_at(p.id),
      'in_stock', exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active
                            and coalesce(public._ai_variant_available(v.id, p.track_inventory, v_store), 1) > 0),
      'variants', (select count(*) from public.product_variants v where v.product_id = p.id and v.is_active),
      'image_url', (select pi.url from public.product_images pi where pi.product_id = p.id order by pi.is_primary desc, pi.position limit 1),
      'link', public._ai_product_link(p.id))
      order by array_position(p_ids, p.id))
    from public.products p
    left join public.categories cat on cat.id = p.category_id
    where p.id = any (p_ids) and p.status = 'ACTIVE'), '[]'::jsonb);
end;
$$;

-- The search, best match first and in stock first, at most p_limit (before, the limit was on the one row of the
-- result and every match came back). The rows as _ai_catalog_rows gives them.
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
  v_ids uuid[];
begin
  perform public._ai_can_read();
  select array_agg(r.id order by r.score desc, r.in_stock desc, r.name) into v_ids
  from (
    select x.id, x.name, x.score, x.in_stock
    from (
      select p.id, p.name, (
        select count(*) from unnest(v_terms) t where
          lower(p.name) like '%' || t || '%' or lower(coalesce(p.sku, '')) like '%' || t || '%'
          or lower(coalesce(p.brand, '')) like '%' || t || '%' or lower(coalesce(array_to_string(p.tags, ' '), '')) like '%' || t || '%'
          or lower(coalesce(cat.name, '')) like '%' || t || '%' or lower(coalesce(pp.caption, '')) like '%' || t || '%'
          or exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active
                       and (lower(coalesce(v.title, '')) like '%' || t || '%' or lower(v.sku) like '%' || t || '%'))) as score,
        exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active
                  and coalesce(public._ai_variant_available(v.id, p.track_inventory, v_store), 1) > 0) as in_stock
      from public.products p
      left join public.categories cat on cat.id = p.category_id
      left join public.ai_product_profiles pp on pp.product_id = p.id and pp.status = 'DONE'
      where p.status = 'ACTIVE'
    ) x
    where cardinality(v_terms) = 0 or x.score > 0
    order by x.score desc, x.in_stock desc, x.name
    limit least(greatest(coalesce(p_limit, 8), 1), 20)
  ) r;
  return public._ai_catalog_rows(coalesce(v_ids, '{}'::uuid[]));
end;
$$;

-- A product as before, with its page where customers buy.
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
    'link', public._ai_product_link(p.id),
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

-- -----------------------------------------------------------------------------
-- 4. Customer photos linked to a product (Train AI)
-- -----------------------------------------------------------------------------
-- A customer's photo the assistant could not match, linked by the team to the product it shows: a small copy
-- (base64) and a written description, used as one more photo of that product when matching.
create table if not exists public.ai_photo_links (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  product_id uuid not null references public.products(id) on delete cascade,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  data text not null check (length(data) between 100 and 600000),
  description text check (description is null or length(description) <= 400),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ai_photo_links_product_idx on public.ai_photo_links (merchant_id, product_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['ai_photo_links'] loop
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

-- Links a photo to a product (managers, inbox.manage). A product keeps its 3 newest; a store at most 300.
create or replace function public.ai_photo_link_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product uuid := nullif(p ->> 'product_id', '')::uuid;
  v_mime text := lower(coalesce(p ->> 'mime', ''));
  v_data text := regexp_replace(coalesce(p ->> 'data', ''), '\s+', '', 'g');
  v_id uuid;
begin
  perform public.require_permission('inbox.manage');
  if v_product is null or not exists (select 1 from public.products where id = v_product) then
    raise exception 'VALIDATION: choose a product of this store' using errcode = '22023';
  end if;
  if v_mime not in ('image/jpeg', 'image/png', 'image/webp') then
    raise exception 'VALIDATION: a JPEG, PNG or WebP photo' using errcode = '22023';
  end if;
  if length(v_data) < 100 or length(v_data) > 600000 or v_data !~ '^[A-Za-z0-9+/]+=*$' then
    raise exception 'VALIDATION: the photo is too large or not readable (up to about 400 KB)' using errcode = '22023';
  end if;
  if (select count(*) from public.ai_photo_links) >= 300 then
    delete from public.ai_photo_links where id = (select id from public.ai_photo_links order by created_at limit 1);
  end if;
  insert into public.ai_photo_links (product_id, mime, data, description, created_by, created_at)
  values (v_product, v_mime, v_data, nullif(btrim(left(coalesce(p ->> 'description', ''), 400)), ''), auth.uid(), clock_timestamp())
  returning id into v_id;
  delete from public.ai_photo_links where product_id = v_product and id not in (
    select id from public.ai_photo_links where product_id = v_product order by created_at desc limit 3);
  perform public.log_audit('ai.photo_linked', 'product', v_product::text, null, jsonb_build_object('photo', v_id));
  return jsonb_build_object('id', v_id, 'product_id', v_product,
    'product_name', (select name from public.products where id = v_product),
    'photos', (select count(*) from public.ai_photo_links where product_id = v_product));
end;
$$;

-- The linked photos of these products (the matcher, as the service or a staff member who may read the inbox).
create or replace function public.ai_photo_links_for(p_product_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_can_read();
  return coalesce((
    select jsonb_agg(jsonb_build_object('product_id', l.product_id, 'mime', l.mime, 'data', l.data, 'description', l.description)
      order by l.product_id, l.created_at desc)
    from (select l.*, row_number() over (partition by l.product_id order by l.created_at desc) as n
          from public.ai_photo_links l where l.product_id = any (coalesce(p_product_ids, '{}'::uuid[]))) l
    where l.n <= 2), '[]'::jsonb);
end;
$$;

-- The catalog for matching photos, as before, with the descriptions of the customers' photos linked to each.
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
      'linked', (select jsonb_agg(l.description) from (select description from public.ai_photo_links l
                   where l.product_id = p.id and l.description is not null order by l.created_at desc limit 2) l),
      'image_url', (select pi.url from public.product_images pi where pi.product_id = p.id order by pi.is_primary desc, pi.position limit 1)) order by p.name)
    from (select * from public.products where status = 'ACTIVE' order by updated_at desc limit least(greatest(coalesce(p_limit, 1500), 1), 3000)) p
    left join public.categories cat on cat.id = p.category_id
    left join public.ai_product_profiles pp on pp.product_id = p.id and pp.status = 'DONE'), '[]'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Orders the assistant places: the staff note, and the total the customer saw
-- -----------------------------------------------------------------------------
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
  v_note text;
  v_shown numeric;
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
    v_note := nullif(btrim(coalesce(v_pending ->> 'note', '')), '');
    v_payload := jsonb_build_object(
      'customer', jsonb_build_object('full_name', v_pending #>> '{customer,name}', 'phone', v_pending #>> '{customer,phone}'),
      'shipping', jsonb_build_object('address', v_pending #>> '{customer,address}', 'district', coalesce(v_pending #>> '{customer,district}', ''),
                                     'area', v_pending #>> '{customer,area}'),
      'items', (select jsonb_agg(jsonb_build_object('variant_id', i ->> 'variant_id', 'quantity', (i ->> 'quantity')::int)) from jsonb_array_elements(v_pending -> 'items') i),
      'payment_method', 'COD',
      'customer_note', v_note,
      -- The coupon the customer gave and the summary showed: checked again and counted once, as at checkout.
      'coupon_code', nullif(btrim(coalesce(v_pending ->> 'coupon', '')), ''),
      'idempotency_key', v_key);
    v_order := public.admin_create_order(v_payload, s.order_after = 'CONFIRM');
    -- The order costs what the summary said (products, delivery and discount), or it is not placed: a price or a
    -- delivery charge that changed since goes back to the customer as a new summary.
    v_shown := nullif(v_pending ->> 'total', '')::numeric;
    if v_shown is not null and abs(v_order.total_amount - v_shown) >= 0.01 then
      raise exception 'TOTAL_CHANGED: the total is now % instead of % (a price or the delivery charge changed); send a new summary',
        v_order.total_amount, v_shown using errcode = 'P0001';
    end if;
    v_new := true;
    -- For the team, on the order page (an internal note: never on a label or an invoice): who placed it, to check it
    -- before it goes, and the customer's own note.
    insert into public.order_notes (order_id, kind, visibility, body, created_by, created_by_name)
    values (v_order.id, 'NOTE', 'INTERNAL',
      format('This order was placed by the Fullfilio AI assistant in the %s chat. Please review and reconfirm the order details before processing.%s',
             case ch.platform when 'FACEBOOK' then 'Messenger' when 'INSTAGRAM' then 'Instagram' when 'WHATSAPP' then 'WhatsApp' else 'website' end,
             case when v_note is not null then ' Customer''s note: ' || v_note else '' end),
      null, 'AI assistant');
    begin
      if ch.platform = 'WEB' then
        -- The store's own website chat has no entry in the order sources: the order is written as coming from it.
        insert into public.order_attributions (order_id, channel, source, medium, is_paid, recorded_by, note, first_channel, first_source)
        values (v_order.id, 'messaging', 'Website chat', 'Chat', false, 'SYSTEM', 'Taken by the AI assistant', 'messaging', 'Website chat')
        on conflict (order_id) do update set channel = excluded.channel, source = excluded.source, medium = excluded.medium, is_paid = false,
          recorded_by = 'SYSTEM', note = excluded.note, attributed_at = now()
        where order_attributions.recorded_by is distinct from 'STOREFRONT';
      else
        perform public.admin_set_order_source(v_order.id, case ch.platform when 'WHATSAPP' then 'WHATSAPP' when 'INSTAGRAM' then 'INSTAGRAM_DM' else 'MESSENGER' end,
                                              'Taken by the AI assistant');
      end if;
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
    'subtotal', v_order.subtotal, 'delivery_charge', v_order.delivery_charge - v_order.delivery_discount, 'status', v_order.status, 'new', v_new);
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. AI Management: Advance payment and Spam
-- -----------------------------------------------------------------------------
alter table public.ai_conversations add column if not exists payment_note text;
alter table public.ai_conversations add column if not exists spam_reason text;
alter table public.ai_conversations drop constraint if exists ai_conversations_queue_check;
alter table public.ai_conversations add constraint ai_conversations_queue_check
  check (queue in ('ACTIVE', 'ORDER_REQUEST', 'UNREPLIED', 'PREORDER', 'PAYMENT', 'TICKET', 'RESOLVED', 'SPAM'));

-- Ends a run (as before) and puts the conversation where the turn ended: SPAM (abuse or a useless chat; the
-- assistant stops there), TICKET, UNREPLIED (the handoff message went), PREORDER, PAYMENT (a customer's payment
-- proof for the team to check), ORDER_REQUEST (an order was made) or ACTIVE.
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
  v_queue := case
    when v_status = 'FAILED' then a.queue
    when p ->> 'queue' = 'SPAM' then 'SPAM'
    when p ->> 'queue' = 'TICKET' or a.queue = 'TICKET' then 'TICKET'
    when p ->> 'queue' = 'UNREPLIED' then 'UNREPLIED'
    when p ->> 'queue' = 'PREORDER' then 'PREORDER'
    when p ->> 'queue' = 'PAYMENT' then 'PAYMENT'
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
    -- The assistant stops answering a chat marked as spam (Not spam lets it answer again).
    mode = case when v_handover is not null or v_queue = 'SPAM' then 'HUMAN' else mode end,
    handover_reason = case when v_queue = 'SPAM' and v_handover is null then coalesce(handover_reason, 'Marked as spam') else coalesce(v_handover, handover_reason) end,
    handover_at = case when v_handover is not null or (v_queue = 'SPAM' and a.queue is distinct from 'SPAM') then now() else handover_at end,
    handover_by = case when v_handover is not null or v_queue = 'SPAM' then null else handover_by end,
    queue = v_queue,
    queue_at = case when v_queue is distinct from a.queue then now() else queue_at end,
    intent = coalesce(case when p ->> 'intent' in ('PRODUCT', 'ORDER', 'TRACKING', 'CHANGE', 'PROBLEM', 'OTHER') then p ->> 'intent' end, intent),
    handoff_sent_at = case when coalesce((p ->> 'handoff')::boolean, false) then now() else handoff_sent_at end,
    unreplied_reason = case when v_queue = 'UNREPLIED' and v_handover is not null then v_handover else unreplied_reason end,
    preorder_note = case when v_queue = 'PREORDER' and nullif(btrim(coalesce(p ->> 'preorder_note', '')), '') is not null
                         then left(btrim(p ->> 'preorder_note'), 1000) else preorder_note end,
    payment_note = case when v_queue = 'PAYMENT' and nullif(btrim(coalesce(p ->> 'payment_note', '')), '') is not null
                        then left(btrim(p ->> 'payment_note'), 1000) else payment_note end,
    spam_reason = case when v_queue = 'SPAM' then coalesce(nullif(btrim(left(coalesce(p ->> 'spam_reason', ''), 300)), ''), spam_reason, 'Not a real customer chat')
                       else spam_reason end,
    order_request_id = coalesce(v_order, order_request_id),
    due_at = case when v_status = 'FAILED' and coalesce(a.attempts, 0) < 3 then now() + interval '1 minute' end,
    updated_at = now()
  where conversation_id = p_conversation
  returning * into a;
  if v_queue = 'SPAM' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Spam', 'Needs a person');
  elsif v_queue = 'TICKET' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Ticket', 'Needs a person');
  elsif v_queue = 'PREORDER' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Pre-order', 'Needs a person');
  elsif v_queue = 'PAYMENT' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Advance payment', 'Needs a person');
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

-- A team member's own reply pauses the assistant (as before) and takes the conversation out of Unreplied,
-- Pre-orders, Advance payment or Spam (somebody answered it).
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
  where conversation_id = new.conversation_id and queue in ('UNREPLIED', 'PREORDER', 'PAYMENT', 'SPAM');
  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    perform public._ai_label(new.conversation_id, null, 'Needs a person', 'Pre-order');
    perform public._ai_label(new.conversation_id, null, 'Advance payment', 'Spam');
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

-- Let the assistant reply again (as before); a chat marked as spam goes back to Active.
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
  v_answer := c.last_message_direction = 'IN' and c.last_customer_message_at > now() - interval '30 minutes'
              and (x.answered_until is null or c.last_customer_message_at > x.answered_until);
  v_queue := case when x.queue = 'SPAM' then 'ACTIVE'
                  when not v_answer or x.queue = 'TICKET' then x.queue
                  when public._ai_order_request_waiting(x.order_request_id) then 'ORDER_REQUEST'
                  else 'ACTIVE' end;
  insert into public.ai_conversations as a (conversation_id, mode, answered_until)
  values (c.id, 'AI', c.last_message_at)
  on conflict (conversation_id) do update set mode = 'AI', handover_by = null, handover_at = null, handover_reason = null,
    paused_until = null, paused_by = null, updated_at = now(),
    due_at = case when v_answer then now() end,
    spam_reason = case when a.queue = 'SPAM' then null else a.spam_reason end,
    queue = v_queue,
    queue_at = case when v_queue is distinct from a.queue then now() else a.queue_at end;
  perform public._ai_label(c.id, null, 'Needs a person', 'Pre-order');
  perform public._ai_label(c.id, null, 'Spam');
  return public.ai_conversation_view(p_conversation);
end;
$$;

-- Resolve (as before): the question is answered, the payment checked or the follow-up done.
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
    pending = null, due_at = null, answered_until = now(), spam_reason = null, updated_at = now();
  if coalesce(p_ticket, true) then
    update public.inbox_tickets set status = 'RESOLVED', resolved_by = auth.uid(), resolved_at = now(), updated_at = now()
    where conversation_id = p_conversation and status <> 'RESOLVED';
  end if;
  perform public._ai_label(p_conversation, null, 'Needs a person', 'Ticket');
  perform public._ai_label(p_conversation, null, 'Pre-order', 'Advance payment');
  perform public._ai_label(p_conversation, null, 'Spam');
  return public.ai_conversation_view(p_conversation);
end;
$$;

-- The team marks a chat as spam (the assistant stops there), or Not spam (Let AI reply).
create or replace function public.ai_mark_spam(p_conversation uuid, p_spam boolean default true)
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
  if not coalesce(p_spam, true) then
    return public.ai_hand_back(p_conversation);
  end if;
  insert into public.ai_conversations as x (conversation_id, queue, queue_at, mode, handover_by, handover_at, handover_reason, spam_reason)
  values (p_conversation, 'SPAM', now(), 'HUMAN', auth.uid(), now(), 'Marked as spam by the team', 'Marked as spam by the team')
  on conflict (conversation_id) do update set queue = 'SPAM', queue_at = now(), mode = 'HUMAN', handover_by = auth.uid(), handover_at = now(),
    handover_reason = 'Marked as spam by the team', spam_reason = 'Marked as spam by the team', pending = null, due_at = null, updated_at = now();
  perform public._ai_label(p_conversation, 'Spam', 'Needs a person');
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
      'PAYMENT', coalesce(sum(case when q = 'PAYMENT' then 1 else 0 end), 0),
      'TICKET', coalesce(sum(case when q = 'TICKET' then 1 else 0 end), 0),
      'RESOLVED', coalesce(sum(case when q = 'RESOLVED' then 1 else 0 end), 0),
      'SPAM', coalesce(sum(case when q = 'SPAM' then 1 else 0 end), 0))
    from (select public._ai_queue_now(a.queue, a.pending, c.last_customer_message_at, a.queue_at) as q
          from public.ai_conversations a join public.inbox_conversations c on c.id = a.conversation_id
          where a.queue is not null and c.kind = 'MESSAGE') x) end
$$;

-- One tab of AI Management (as before), with the payment proof and the spam reason.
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
  if v_queue not in ('ACTIVE', 'ORDER_REQUEST', 'UNREPLIED', 'PREORDER', 'PAYMENT', 'TICKET', 'RESOLVED', 'SPAM') then
    raise exception 'VALIDATION: unknown queue' using errcode = '22023';
  end if;
  return (
    with base as (
      select c.id, c.channel_id, ch.platform, ch.name as channel_name, c.kind, c.customer_name, c.customer_avatar, c.customer_phone, c.customer_id,
        c.status, c.starred, c.labels, c.assigned_to, c.unread_count, c.last_message_at, c.last_message_preview, c.last_message_direction,
        c.linked_order_id, c.awaiting_since, c.last_customer_message_at, c.auto_follow_up_at, c.remind_at, c.no_reply_needed,
        a.mode, a.intent, a.queue_at, a.handoff_sent_at, a.unreplied_reason, a.preorder_note, a.payment_note, a.spam_reason, a.paused_until,
        a.pending, a.order_request_id, a.ticket_id, a.resolved_by, a.replies, a.last_run_at,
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
            'handoff_sent_at', r.handoff_sent_at, 'reason', r.unreplied_reason, 'preorder', r.preorder_note,
            'payment', r.payment_note, 'spam', r.spam_reason, 'replies', coalesce(r.replies, 0), 'last_run_at', r.last_run_at,
            'order', (select jsonb_build_object('id', o.id, 'number', o.order_number, 'status', o.status, 'total', o.total_amount,
                        'approved', o.confirmed_at is not null) from public.orders o where o.id = r.order_request_id),
            'ticket', case when r.ticket_id is not null then public._inbox_ticket_json(r.ticket_id) end,
            'resolved_by_name', (select full_name from public.profiles where id = r.resolved_by))) order by r.ord)
        from (select *, row_number() over (order by last_message_at desc nulls last, id) as ord from picked
              order by ord limit v_limit offset v_offset) r), '[]'::jsonb))
  );
end;
$$;

-- The assistant's state for one chat (as before), with the payment proof and the spam reason.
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
    'payment_note', a.payment_note,
    'spam_reason', a.spam_reason,
    'resolved_by_name', (select full_name from public.profiles where id = a.resolved_by),
    'order_request', (select jsonb_build_object('id', o.id, 'number', o.order_number, 'status', o.status, 'total', o.total_amount,
                        'approved', o.confirmed_at is not null) from public.orders o where o.id = a.order_request_id),
    'ticket', case when v_ticket is not null then public._inbox_ticket_json(v_ticket) end,
    'ai_on', s.enabled);
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Several AI providers at once (Super Admin → Integrations → AI model)
-- -----------------------------------------------------------------------------
-- platform_settings "ai_assistant": {enabled, providers: [{id, model, base_url, on}], …} in Super Admin's order (the
-- first one with its key answers; the next ones step in when it fails); before the list, {provider, model}. Each
-- provider's key is in Vault as "ai.<provider>" (ai.gemini, ai.openai, ai.anthropic, ai.groq, ai.openrouter, ai.custom).
create or replace function public._platform_ai_settings()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with s as (
    select coalesce((select value from public.platform_settings where key = 'ai_assistant'), '{}'::jsonb) as v
  ), chain as (
    select x.ord, upper(x.p ->> 'id') as id, nullif(btrim(coalesce(x.p ->> 'model', '')), '') as model,
      exists (select 1 from public.platform_credentials pc where pc.key = 'ai.' || lower(x.p ->> 'id') and pc.hint is not null) as has_key
    from s, jsonb_array_elements(case when jsonb_typeof(s.v -> 'providers') = 'array' and jsonb_array_length(s.v -> 'providers') > 0 then s.v -> 'providers'
                                      else jsonb_build_array(jsonb_build_object('id', case when upper(coalesce(s.v ->> 'provider', '')) = 'OPENAI' then 'OPENAI' else 'GEMINI' end,
                                                                                'model', s.v ->> 'model', 'on', true)) end) with ordinality x(p, ord)
    where coalesce((x.p ->> 'on')::boolean, true) and upper(coalesce(x.p ->> 'id', '')) in ('GEMINI', 'OPENAI', 'ANTHROPIC', 'GROQ', 'OPENROUTER', 'CUSTOM')
  ), head as (
    -- The provider's own default model when none was typed (the same defaults as the Worker's runner.ts).
    select id, coalesce(model, case id when 'OPENAI' then 'gpt-4.1-mini' when 'ANTHROPIC' then 'claude-opus-5-5'
                                       when 'GROQ' then 'llama-3.3-70b-versatile' when 'OPENROUTER' then 'openrouter/auto'
                                       when 'GEMINI' then 'gemini-3.5-flash-lite' end) as model
    from chain where has_key order by ord limit 1
  )
  select jsonb_build_object(
    'enabled', coalesce((s.v ->> 'enabled')::boolean, false),
    'provider', coalesce((select id from head), case when upper(coalesce(s.v ->> 'provider', '')) = 'OPENAI' then 'OPENAI' else 'GEMINI' end),
    'model', case when exists (select 1 from head) then (select model from head)
                  else coalesce(nullif(btrim(coalesce(s.v ->> 'model', '')), ''), 'gemini-3.5-flash-lite') end,
    'has_key', exists (select 1 from head),
    'providers', (select count(*) from chain where has_key))
  from s
$$;

revoke all on function public.ai_greeting_save(text), public.channel_catalog_set_urls(uuid, jsonb), public._ai_product_link(uuid),
  public._ai_compare_at(uuid), public.ai_photo_link_save(jsonb), public.ai_photo_links_for(uuid[]), public.ai_mark_spam(uuid, boolean) from public, anon;
grant execute on function public.ai_greeting_save(text), public.ai_photo_link_save(jsonb), public.ai_photo_links_for(uuid[]),
  public.ai_mark_spam(uuid, boolean) to authenticated, service_role;
grant execute on function public.channel_catalog_set_urls(uuid, jsonb), public._ai_product_link(uuid), public._ai_compare_at(uuid) to service_role;

select public._tenancy_own_functions();
