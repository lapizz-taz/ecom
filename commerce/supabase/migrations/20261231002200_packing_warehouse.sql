-- SQL 34 (16 Dec 2026, the owner's ask): packing mode and the warehouse map.
--
--   1. Packing mode. The orders waiting to be packed (approved, not packed yet), each with its products as big
--      pictures, name, size or colour, quantity and where the product sits in the warehouse. A packer takes an order
--      (packing_claim: the others see who has it for 15 minutes), ticks each item, and Done marks it Ready to ship
--      (packing_done, the same checks as Scan parcels → RTS), logged as a packing-desk scan.
--   2. The warehouse map. Racks drawn on a grid (where they stand, how big, how many shelves), shown in 3D in the
--      app as real open shelving with their numbers; one place per product or size/colour (rack, shelf counted from
--      the bottom). "Find the product" goes to its rack and lights the shelf. The team sets the places by hand: no AI,
--      no photos, nothing that costs per use (the owner, 16 Dec 2026: "remove the costly one").
--
-- Safe to run again; run after SQL 33.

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
  updated_by uuid,
  updated_by_name text,
  updated_at timestamptz not null default now()
);
create unique index if not exists product_locations_one on public.product_locations
  (merchant_id, product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists product_locations_rack_idx on public.product_locations (rack_id);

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
  foreach t in array array['warehouse_racks', 'product_locations', 'order_packing'] loop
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
           'variant_id', l.variant_id)
  from public.product_locations l join public.warehouse_racks r on r.id = l.rack_id
  where l.product_id = p_product and (l.variant_id = p_variant or l.variant_id is null)
  order by (l.variant_id is not null) desc
  limit 1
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
        'products', (select count(*) from public.product_locations l where l.rack_id = r.id))
      order by r.name), '[]'::jsonb) from public.warehouse_racks r),
    'placed', (select count(distinct product_id) from public.product_locations),
    'products', (select count(*) from public.products where status <> 'ARCHIVED'),
    'can_edit', public.has_permission('inventory.adjust'));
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

-- A rack and everything placed on it.
create or replace function public.warehouse_rack_detail(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rack public.warehouse_racks;
begin
  perform public.require_permission('inventory.view');
  select * into v_rack from public.warehouse_racks where id = p_id;
  if not found then
    raise exception 'NOT_FOUND: rack not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('rack', to_jsonb(v_rack),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'product_id', l.product_id, 'variant_id', l.variant_id, 'name', p.name, 'variant', v.title, 'sku', coalesce(v.sku, p.sku),
        'image', public._line_picture(null, l.product_id, l.variant_id), 'shelf', l.shelf, 'note', l.note,
        'updated_by_name', l.updated_by_name, 'updated_at', l.updated_at)
      order by l.shelf desc nulls last, p.name), '[]'::jsonb)
      from public.product_locations l join public.products p on p.id = l.product_id
      left join public.product_variants v on v.id = l.variant_id
      where l.rack_id = p_id));
end;
$$;

-- Places to save: [{product_id, variant_id?, rack_id, shelf?, note?}]. A product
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
    insert into public.product_locations as l (product_id, variant_id, rack_id, shelf, note, updated_by, updated_by_name, updated_at)
    values ((v ->> 'product_id')::uuid, nullif(v ->> 'variant_id', '')::uuid, (v ->> 'rack_id')::uuid,
            case when (v ->> 'shelf')::int between 1 and v_shelves then (v ->> 'shelf')::int end,
            nullif(trim(v ->> 'note'), ''),
            auth.uid(), public.actor_display_name(), now())
    on conflict (merchant_id, product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set
      rack_id = excluded.rack_id, shelf = excluded.shelf, note = excluded.note, updated_by = excluded.updated_by,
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

-- ---------------------------------------------------------------- who may call what
revoke all on function public._line_picture(text, uuid, uuid), public._product_location_json(uuid, uuid) from public, anon, authenticated;
revoke all on function public.packing_queue(int), public.packing_claim(uuid, boolean), public.packing_release(uuid), public.packing_done(uuid),
  public.warehouse_view(), public.warehouse_rack_save(jsonb), public.warehouse_rack_delete(uuid), public.warehouse_rack_detail(uuid),
  public.warehouse_locations_save(jsonb), public.warehouse_location_delete(uuid), public.warehouse_search(text, int) from public, anon;
grant execute on function public.packing_queue(int), public.packing_claim(uuid, boolean), public.packing_release(uuid), public.packing_done(uuid),
  public.warehouse_view(), public.warehouse_rack_save(jsonb), public.warehouse_rack_delete(uuid), public.warehouse_rack_detail(uuid),
  public.warehouse_locations_save(jsonb), public.warehouse_location_delete(uuid), public.warehouse_search(text, int) to authenticated, service_role;

select public._tenancy_own_functions();
