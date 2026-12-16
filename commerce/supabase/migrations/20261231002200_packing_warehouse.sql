-- SQL 34 (16 Dec 2026, the owner's ask): packing mode, the warehouse map and AI rack photos.
--
--   1. Packing mode. The orders waiting to be packed (approved, not packed yet), each with its products as big
--      pictures, name, size or colour, quantity and where the product sits in the warehouse. A packer takes an order
--      (packing_claim: the others see who has it for 15 minutes), ticks each item, and Done marks it Ready to ship
--      (packing_done, the same checks as Scan parcels → RTS), logged as a packing-desk scan.
--   2. The warehouse map. Racks drawn on a grid (where they stand, how big, how many shelves), shown in 3D in the
--      app; one place per product or size/colour (rack, shelf counted from the bottom, a mark on the rack's photo).
--      "Where is it" lights the rack and the shelf. Free for every store.
--   3. AI rack photos. A photo of a rack: the AI model finds which of the store's products are on it, on which shelf
--      and where in the photo; the team checks and saves. Costs AI calls, so it is off until a manager turns it on
--      (setting "warehouse" {ai}) and Super Admin can switch it off per plan or store (feature warehouse_ai). At most
--      200 AI scans per store per month.
--
-- Rack photos are kept in the database (a smaller JPEG, up to about 650 KB each, 300 per store), visible only to
-- the store's own staff. Safe to run again; run after SQL 33.

-- ---------------------------------------------------------------- the feature and the permission it uses
insert into public.features (code, name, description, category, is_core, globally_enabled, release_stage, sort_order)
values ('warehouse_ai', 'Warehouse AI', 'Photograph a rack and the AI finds which products are on it and on which shelf',
        'module', false, true, 'GA', 62)
on conflict (code) do nothing;

update public.plans set features = features || jsonb_build_object('warehouse_ai', true)
where not features ? 'warehouse_ai';

-- ---------------------------------------------------------------- tables
create table if not exists public.warehouse_racks (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  name text not null check (length(trim(name)) between 1 and 30),
  -- Where it stands on the floor grid (cells), and its footprint.
  x int not null default 0 check (x between 0 and 59),
  y int not null default 0 check (y between 0 and 59),
  w int not null default 3 check (w between 1 and 20),
  d int not null default 1 check (d between 1 and 20),
  shelves int not null default 4 check (shelves between 1 and 12),
  note text check (length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists warehouse_racks_merchant_idx on public.warehouse_racks (merchant_id, name);

create table if not exists public.warehouse_rack_photos (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  rack_id uuid not null references public.warehouse_racks(id) on delete cascade,
  -- A JPEG made smaller in the browser, as a data URL.
  image text not null check (image like 'data:image/jpeg;base64,%' and length(image) <= 900000),
  width int not null check (width between 50 and 4000),
  height int not null check (height between 50 and 4000),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists warehouse_rack_photos_rack_idx on public.warehouse_rack_photos (rack_id, created_at desc);

create table if not exists public.product_locations (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  product_id uuid not null references public.products(id) on delete cascade,
  -- One size or colour; null: the whole product.
  variant_id uuid references public.product_variants(id) on delete cascade,
  rack_id uuid not null references public.warehouse_racks(id) on delete cascade,
  -- 1 = the bottom shelf; null: anywhere on the rack.
  shelf int check (shelf between 1 and 12),
  note text check (length(note) <= 120),
  -- Where it is on the rack's photo: {x, y, w, h} as parts of the photo (0 to 1).
  photo_id uuid references public.warehouse_rack_photos(id) on delete set null,
  box jsonb,
  source text not null default 'STAFF' check (source in ('STAFF', 'AI')),
  confidence numeric(4, 3),
  updated_by uuid,
  updated_by_name text,
  updated_at timestamptz not null default now()
);
create unique index if not exists product_locations_one on public.product_locations
  (merchant_id, product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists product_locations_rack_idx on public.product_locations (rack_id);

create table if not exists public.warehouse_ai_scans (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  rack_id uuid references public.warehouse_racks(id) on delete set null,
  found int,
  error text check (length(error) <= 300),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists warehouse_ai_scans_merchant_idx on public.warehouse_ai_scans (merchant_id, created_at desc);

-- Who is packing an order right now (one row per order; a claim older than 15 minutes is free again).
create table if not exists public.order_packing (
  order_id uuid primary key references public.orders(id) on delete cascade,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  user_id uuid,
  user_name text,
  started_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['warehouse_racks', 'warehouse_rack_photos', 'product_locations', 'warehouse_ai_scans', 'order_packing'] loop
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

drop trigger if exists warehouse_racks_updated_at on public.warehouse_racks;
create trigger warehouse_racks_updated_at before update on public.warehouse_racks for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- helpers
-- A product line's picture: the line's own, else the size or colour's photo, else the product's main photo.
create or replace function public._line_picture(p_image text, p_product uuid, p_variant uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(nullif(p_image, ''),
    (select pi.url from public.product_images pi where p_variant is not null and pi.variant_id = p_variant order by pi.is_primary desc, pi.position limit 1),
    (select pi.url from public.product_images pi where pi.product_id = p_product order by pi.is_primary desc, pi.position, pi.created_at limit 1))
$$;

-- Where a product (or one size or colour) is: its own place, else the whole product's.
create or replace function public._product_location_json(p_product uuid, p_variant uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id', l.id, 'rack_id', r.id, 'rack', r.name, 'shelf', l.shelf, 'shelves', r.shelves, 'note', l.note,
           'photo_id', l.photo_id, 'box', l.box, 'source', l.source, 'variant_id', l.variant_id)
  from public.product_locations l join public.warehouse_racks r on r.id = l.rack_id
  where l.product_id = p_product and (l.variant_id = p_variant or l.variant_id is null)
  order by (l.variant_id is not null) desc
  limit 1
$$;

create or replace function public._warehouse_settings()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select s.value from public.settings s where s.key = 'warehouse' and s.merchant_id = public.current_merchant_id()), '{}'::jsonb)
$$;

-- The AI scans this month.
create or replace function public._warehouse_ai_used()
returns int
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select count(*)::int from public.warehouse_ai_scans
  where merchant_id = public.current_merchant_id() and error is null
    and created_at >= date_trunc('month', now() at time zone 'Asia/Dhaka') at time zone 'Asia/Dhaka'
$$;

-- ---------------------------------------------------------------- packing mode
-- The orders waiting to be packed: approved and not packed yet (Confirmed, Processing, Packing), oldest approval
-- first, with every product, its picture and its place in the warehouse.
create or replace function public.packing_queue(p_limit int default 60)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_out jsonb;
begin
  perform public.require_permission('orders.fulfill');
  select coalesce(jsonb_agg(x.j order by x.at, x.num), '[]'::jsonb) into v_out from (
    select coalesce(o.confirmed_at, o.created_at) as at, o.order_number as num, jsonb_build_object(
      'id', o.id, 'order_number', o.order_number, 'status', o.status, 'customer_name', o.customer_name,
      'district', o.shipping_district, 'total', o.total_amount, 'cod', o.cod_amount, 'note', o.customer_note,
      'confirmed_at', o.confirmed_at, 'label_printed', o.label_printed_at is not null,
      'courier', (select c.name from public.shipments s join public.couriers c on c.id = s.courier_id where s.order_id = o.id and s.is_active limit 1),
      'packing', (select jsonb_build_object('user_id', p.user_id, 'name', p.user_name, 'mine', p.user_id = auth.uid(), 'since', p.started_at)
                  from public.order_packing p where p.order_id = o.id and p.started_at > now() - interval '15 minutes'),
      'items', (select coalesce(jsonb_agg(jsonb_build_object(
                   'id', oi.id, 'name', oi.product_name, 'variant', oi.variant_title, 'sku', oi.sku, 'quantity', oi.quantity,
                   'image', public._line_picture(oi.image_url, oi.product_id, oi.variant_id),
                   'location', case when oi.product_id is not null then public._product_location_json(oi.product_id, oi.variant_id) end)
                 order by oi.created_at, oi.id), '[]'::jsonb)
               from public.order_items oi where oi.order_id = o.id)) as j
    from public.orders o
    where o.status in ('CONFIRMED', 'PROCESSING', 'PACKING')
    order by coalesce(o.confirmed_at, o.created_at), o.order_number
    limit greatest(1, least(coalesce(p_limit, 60), 150))
  ) x;
  return jsonb_build_object('orders', v_out,
    'waiting', (select count(*) from public.orders where status in ('CONFIRMED', 'PROCESSING', 'PACKING')),
    'label_first', public.setting_bool('fulfillment', array['require_label_before_rts'], false));
end;
$$;

-- A packer takes an order; someone else's claim younger than 15 minutes is refused unless p_force.
create or replace function public.packing_claim(p_order uuid, p_force boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.order_packing;
begin
  perform public.require_permission('orders.fulfill');
  if not exists (select 1 from public.orders where id = p_order and status in ('CONFIRMED', 'PROCESSING', 'PACKING')) then
    raise exception 'NOT_FOUND: this order is not waiting to be packed' using errcode = 'P0002';
  end if;
  select * into v_row from public.order_packing where order_id = p_order for update;
  if found and v_row.user_id is distinct from auth.uid() and v_row.started_at > now() - interval '15 minutes' and not coalesce(p_force, false) then
    return jsonb_build_object('ok', false, 'name', v_row.user_name, 'since', v_row.started_at);
  end if;
  insert into public.order_packing (order_id, user_id, user_name, started_at)
  values (p_order, auth.uid(), public.actor_display_name(), now())
  on conflict (order_id) do update set user_id = excluded.user_id, user_name = excluded.user_name, started_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.packing_release(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('orders.fulfill');
  delete from public.order_packing where order_id = p_order and user_id = auth.uid();
end;
$$;

-- Every item ticked: the order is Ready to ship (the same rules as Scan parcels → RTS), logged as a packing-desk scan.
create or replace function public.packing_done(p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders;
  v_from public.order_status;
  v_result text := 'OK';
  v_message text;
begin
  perform public.require_permission('orders.fulfill');
  select * into v_order from public.orders where id = p_order for update;
  if not found then
    raise exception 'NOT_FOUND: order not found' using errcode = 'P0002';
  end if;
  v_from := v_order.status;
  if v_order.status = 'READY_TO_SHIP' or v_order.shipped_at is not null then
    v_result := 'ALREADY';
    v_message := 'Already ' || replace(lower(v_order.status::text), '_', ' ');
  elsif v_order.status in ('CANCELLED', 'REJECTED_FRAUD') then
    raise exception 'VALIDATION: this order is cancelled: do not ship it' using errcode = '22023';
  else
    v_order := public._scan_to_ready(v_order, 'Packed in packing mode');
    v_message := 'Ready to ship';
  end if;
  delete from public.order_packing where order_id = p_order;
  insert into public.parcel_scans(code, action, order_id, order_number, result, message, from_status, to_status, scanned_by, scanned_by_name)
  values (v_order.order_number, 'READY_TO_SHIP', v_order.id, v_order.order_number, v_result, 'Packed in packing mode: ' || v_message,
          v_from, case when v_order.status <> v_from then v_order.status end, auth.uid(), public.actor_display_name());
  if v_result = 'OK' then
    perform public._order_log(v_order.id, 'PACKED', 'Packed in packing mode', v_from, v_order.status, jsonb_build_object('by', 'PACKING_MODE'));
  end if;
  return jsonb_build_object('result', v_result, 'message', v_message, 'order_number', v_order.order_number, 'status', v_order.status);
end;
$$;

-- ---------------------------------------------------------------- the warehouse map
create or replace function public.warehouse_view()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inventory.view');
  return jsonb_build_object(
    'racks', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'name', r.name, 'x', r.x, 'y', r.y, 'w', r.w, 'd', r.d, 'shelves', r.shelves, 'note', r.note,
        'products', (select count(*) from public.product_locations l where l.rack_id = r.id),
        'photo_id', (select p.id from public.warehouse_rack_photos p where p.rack_id = r.id order by p.created_at desc limit 1))
      order by r.name), '[]'::jsonb) from public.warehouse_racks r),
    'placed', (select count(distinct product_id) from public.product_locations),
    'products', (select count(*) from public.products where status <> 'ARCHIVED'),
    'ai', jsonb_build_object(
      'feature', public.feature_enabled('warehouse_ai'),
      'on', coalesce((public._warehouse_settings() ->> 'ai')::boolean, false),
      'used', public._warehouse_ai_used(), 'limit', 200),
    'can_edit', public.has_permission('inventory.adjust'),
    'can_switch', public.has_permission('settings.manage'));
end;
$$;

create or replace function public.warehouse_rack_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_row public.warehouse_racks;
begin
  perform public.require_permission('inventory.adjust');
  if v_id is null then
    if (select count(*) from public.warehouse_racks) >= 200 then
      raise exception 'VALIDATION: a store can have up to 200 racks' using errcode = '22023';
    end if;
    insert into public.warehouse_racks (name, x, y, w, d, shelves, note)
    values (trim(p ->> 'name'), coalesce((p ->> 'x')::int, 0), coalesce((p ->> 'y')::int, 0), coalesce((p ->> 'w')::int, 3),
            coalesce((p ->> 'd')::int, 1), coalesce((p ->> 'shelves')::int, 4), nullif(trim(p ->> 'note'), ''))
    returning * into v_row;
  else
    update public.warehouse_racks set
      name = coalesce(trim(p ->> 'name'), name), x = coalesce((p ->> 'x')::int, x), y = coalesce((p ->> 'y')::int, y),
      w = coalesce((p ->> 'w')::int, w), d = coalesce((p ->> 'd')::int, d), shelves = coalesce((p ->> 'shelves')::int, shelves),
      note = case when p ? 'note' then nullif(trim(p ->> 'note'), '') else note end
    where id = v_id returning * into v_row;
    if not found then
      raise exception 'NOT_FOUND: rack not found' using errcode = 'P0002';
    end if;
    -- Fewer shelves: places on shelves that are gone keep the rack, any shelf.
    update public.product_locations set shelf = null where rack_id = v_row.id and shelf > v_row.shelves;
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.warehouse_rack_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inventory.adjust');
  delete from public.warehouse_racks where id = p_id;
end;
$$;

-- A rack with its newest photo and everything placed on it.
create or replace function public.warehouse_rack_detail(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rack public.warehouse_racks;
  v_photo public.warehouse_rack_photos;
begin
  perform public.require_permission('inventory.view');
  select * into v_rack from public.warehouse_racks where id = p_id;
  if not found then
    raise exception 'NOT_FOUND: rack not found' using errcode = 'P0002';
  end if;
  select * into v_photo from public.warehouse_rack_photos where rack_id = p_id order by created_at desc limit 1;
  return jsonb_build_object('rack', to_jsonb(v_rack),
    'photo', case when v_photo.id is not null then jsonb_build_object('id', v_photo.id, 'image', v_photo.image, 'width', v_photo.width,
             'height', v_photo.height, 'created_at', v_photo.created_at) end,
    'photos', (select count(*) from public.warehouse_rack_photos where rack_id = p_id),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'product_id', l.product_id, 'variant_id', l.variant_id, 'name', p.name, 'variant', v.title, 'sku', coalesce(v.sku, p.sku),
        'image', public._line_picture(null, l.product_id, l.variant_id), 'shelf', l.shelf, 'note', l.note,
        'photo_id', l.photo_id, 'box', l.box, 'source', l.source, 'updated_by_name', l.updated_by_name, 'updated_at', l.updated_at)
      order by l.shelf desc nulls last, p.name), '[]'::jsonb)
      from public.product_locations l join public.products p on p.id = l.product_id
      left join public.product_variants v on v.id = l.variant_id
      where l.rack_id = p_id));
end;
$$;

create or replace function public.warehouse_photo_add(p_rack uuid, p_image text, p_width int, p_height int)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  perform public.require_permission('inventory.adjust');
  if not exists (select 1 from public.warehouse_racks where id = p_rack) then
    raise exception 'NOT_FOUND: rack not found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.warehouse_rack_photos) >= 300 then
    -- The oldest photo nothing points at makes room.
    delete from public.warehouse_rack_photos where id = (
      select p.id from public.warehouse_rack_photos p
      where not exists (select 1 from public.product_locations l where l.photo_id = p.id)
      order by p.created_at limit 1);
    if (select count(*) from public.warehouse_rack_photos) >= 300 then
      raise exception 'VALIDATION: a store can keep up to 300 rack photos' using errcode = '22023';
    end if;
  end if;
  insert into public.warehouse_rack_photos (rack_id, image, width, height, created_by)
  values (p_rack, p_image, p_width, p_height, auth.uid()) returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

-- The photo for the AI (the server, as the staff member who asked).
create or replace function public.warehouse_photo(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inventory.view');
  return (select jsonb_build_object('id', p.id, 'rack_id', p.rack_id, 'image', p.image, 'width', p.width, 'height', p.height,
            'rack', r.name, 'shelves', r.shelves)
          from public.warehouse_rack_photos p join public.warehouse_racks r on r.id = p.rack_id where p.id = p_id);
end;
$$;

-- Places to save: [{product_id, variant_id?, rack_id, shelf?, note?, photo_id?, box?, source?, confidence?}]. A product
-- (or size or colour) has one place; saving it again moves it.
create or replace function public.warehouse_locations_save(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
  v_n int := 0;
  v_box jsonb;
  v_shelves int;
begin
  perform public.require_permission('inventory.adjust');
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then
    raise exception 'VALIDATION: up to 200 places at a time' using errcode = '22023';
  end if;
  for v in select * from jsonb_array_elements(p_items) loop
    select shelves into v_shelves from public.warehouse_racks where id = (v ->> 'rack_id')::uuid;
    if not found then
      raise exception 'NOT_FOUND: rack not found' using errcode = 'P0002';
    end if;
    if not exists (select 1 from public.products where id = (v ->> 'product_id')::uuid) then
      raise exception 'NOT_FOUND: product not found' using errcode = 'P0002';
    end if;
    if nullif(v ->> 'variant_id', '') is not null and not exists (
      select 1 from public.product_variants where id = (v ->> 'variant_id')::uuid and product_id = (v ->> 'product_id')::uuid) then
      raise exception 'VALIDATION: that size or colour is not of this product' using errcode = '22023';
    end if;
    -- A mark on the photo: four numbers between 0 and 1, or none.
    v_box := case when jsonb_typeof(v -> 'box') = 'object'
                    and (v -> 'box' ->> 'x')::numeric between 0 and 1 and (v -> 'box' ->> 'y')::numeric between 0 and 1
                    and (v -> 'box' ->> 'w')::numeric between 0 and 1 and (v -> 'box' ->> 'h')::numeric between 0 and 1
                  then jsonb_build_object('x', round((v -> 'box' ->> 'x')::numeric, 4), 'y', round((v -> 'box' ->> 'y')::numeric, 4),
                                          'w', round((v -> 'box' ->> 'w')::numeric, 4), 'h', round((v -> 'box' ->> 'h')::numeric, 4)) end;
    insert into public.product_locations as l (product_id, variant_id, rack_id, shelf, note, photo_id, box, source, confidence,
                                               updated_by, updated_by_name, updated_at)
    values ((v ->> 'product_id')::uuid, nullif(v ->> 'variant_id', '')::uuid, (v ->> 'rack_id')::uuid,
            case when (v ->> 'shelf')::int between 1 and v_shelves then (v ->> 'shelf')::int end,
            nullif(trim(v ->> 'note'), ''),
            (select p.id from public.warehouse_rack_photos p where p.id = nullif(v ->> 'photo_id', '')::uuid and p.rack_id = (v ->> 'rack_id')::uuid),
            v_box, case when v ->> 'source' = 'AI' then 'AI' else 'STAFF' end,
            case when (v ->> 'confidence') is not null then least(greatest((v ->> 'confidence')::numeric, 0), 1) end,
            auth.uid(), public.actor_display_name(), now())
    on conflict (merchant_id, product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set
      rack_id = excluded.rack_id, shelf = excluded.shelf, note = excluded.note, photo_id = excluded.photo_id, box = excluded.box,
      source = excluded.source, confidence = excluded.confidence, updated_by = excluded.updated_by,
      updated_by_name = excluded.updated_by_name, updated_at = now();
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('saved', v_n);
end;
$$;

create or replace function public.warehouse_location_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inventory.adjust');
  delete from public.product_locations where id = p_id;
end;
$$;

-- "Where is it": products by name or SKU (with their sizes and colours), each with its place.
create or replace function public.warehouse_search(p_query text, p_limit int default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q text := nullif(trim(coalesce(p_query, '')), '');
begin
  perform public.require_permission('inventory.view');
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'product_id', p.id, 'name', p.name, 'sku', p.sku, 'image', public._line_picture(null, p.id, null),
      'location', public._product_location_json(p.id, null),
      'variants', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title, 'sku', v.sku,
                     'location', (select jsonb_build_object('id', l.id, 'rack_id', r.id, 'rack', r.name, 'shelf', l.shelf)
                                  from public.product_locations l join public.warehouse_racks r on r.id = l.rack_id
                                  where l.product_id = p.id and l.variant_id = v.id))
                   order by v.position, v.created_at), '[]'::jsonb)
                   from public.product_variants v where v.product_id = p.id and v.is_active)
    ) order by p.name), '[]'::jsonb)
    from (select * from public.products p
          where p.status <> 'ARCHIVED'
            and (v_q is null or p.name ilike '%' || v_q || '%' or p.sku ilike v_q || '%'
                 or exists (select 1 from public.product_variants v where v.product_id = p.id and v.sku ilike v_q || '%'))
          order by (v_q is not null and p.name ilike v_q || '%') desc, p.name
          limit greatest(1, least(coalesce(p_limit, 20), 50))) p);
end;
$$;

-- ---------------------------------------------------------------- AI rack photos
create or replace function public.warehouse_ai_save(p_on boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old jsonb := public._warehouse_settings();
begin
  perform public.require_permission('settings.manage');
  if p_on then
    perform public.require_feature('warehouse_ai');
  end if;
  insert into public.settings (key, value, is_public, description)
  values ('warehouse', v_old || jsonb_build_object('ai', coalesce(p_on, false)), false, 'Warehouse map and AI rack photos')
  on conflict (merchant_id, key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  perform public.log_audit('warehouse.ai', 'settings', 'warehouse', v_old, v_old || jsonb_build_object('ai', coalesce(p_on, false)));
  return jsonb_build_object('on', coalesce(p_on, false));
end;
$$;

-- Before an AI scan (the server, as the staff member): the feature, the store's switch and this month's limit.
-- Returns the scan's id, which warehouse_ai_finish closes with what was found (or the error).
create or replace function public.warehouse_ai_begin(p_rack uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  perform public.require_permission('inventory.adjust');
  if not public.feature_enabled('warehouse_ai') then
    raise exception 'FEATURE_OFF: Warehouse AI is not in your plan. Please contact Fullfilio support.' using errcode = '42501';
  end if;
  if not coalesce((public._warehouse_settings() ->> 'ai')::boolean, false) then
    raise exception 'VALIDATION: AI rack photos are off. A manager turns them on in Warehouse map → AI rack photos.' using errcode = '22023';
  end if;
  if public._warehouse_ai_used() >= 200 then
    raise exception 'VALIDATION: this month''s 200 AI scans are used. Place products by hand until next month.' using errcode = '22023';
  end if;
  insert into public.warehouse_ai_scans (rack_id, created_by) values (p_rack, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.warehouse_ai_finish(p_scan uuid, p_found int, p_error text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inventory.adjust');
  update public.warehouse_ai_scans set found = p_found, error = left(p_error, 300) where id = p_scan and created_by = auth.uid();
end;
$$;

-- The catalog the AI looks for on the rack: each product with its category and its main photo, up to 400.
create or replace function public.warehouse_catalog()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inventory.view');
  return (select coalesce(jsonb_agg(jsonb_build_object('product_id', p.id, 'name', p.name, 'sku', p.sku, 'category', c.name,
            'image', public._line_picture(null, p.id, null),
            'variants', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title) order by v.position), '[]'::jsonb)
                         from public.product_variants v where v.product_id = p.id and v.is_active)) order by p.name), '[]'::jsonb)
          from (select * from public.products where status <> 'ARCHIVED' order by updated_at desc limit 400) p
          left join public.categories c on c.id = p.category_id);
end;
$$;

-- ---------------------------------------------------------------- who may call what
revoke all on function public._line_picture(text, uuid, uuid), public._product_location_json(uuid, uuid), public._warehouse_settings(),
  public._warehouse_ai_used() from public, anon, authenticated;
revoke all on function public.packing_queue(int), public.packing_claim(uuid, boolean), public.packing_release(uuid), public.packing_done(uuid),
  public.warehouse_view(), public.warehouse_rack_save(jsonb), public.warehouse_rack_delete(uuid), public.warehouse_rack_detail(uuid),
  public.warehouse_photo_add(uuid, text, int, int), public.warehouse_photo(uuid), public.warehouse_locations_save(jsonb),
  public.warehouse_location_delete(uuid), public.warehouse_search(text, int), public.warehouse_ai_save(boolean),
  public.warehouse_ai_begin(uuid), public.warehouse_ai_finish(uuid, int, text), public.warehouse_catalog() from public, anon;
grant execute on function public.packing_queue(int), public.packing_claim(uuid, boolean), public.packing_release(uuid), public.packing_done(uuid),
  public.warehouse_view(), public.warehouse_rack_save(jsonb), public.warehouse_rack_delete(uuid), public.warehouse_rack_detail(uuid),
  public.warehouse_photo_add(uuid, text, int, int), public.warehouse_photo(uuid), public.warehouse_locations_save(jsonb),
  public.warehouse_location_delete(uuid), public.warehouse_search(text, int), public.warehouse_ai_save(boolean),
  public.warehouse_ai_begin(uuid), public.warehouse_ai_finish(uuid, int, text), public.warehouse_catalog() to authenticated, service_role;

select public._tenancy_own_functions();
