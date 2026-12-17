-- SQL 37 (16 Dec 2026, the owner's ask): exactly where on the shelf a product sits, set in "Shelf from above".
--
--   product_locations.pos_x (0 = the shelf's left end, 1 = its right end, as the rack is seen on the map) and pos_y
--   (0 = the back, 1 = the front). Dragging a product on the shelf seen from above saves both and sets its side
--   (Left, Middle or Right) from pos_x, so the two never disagree. Moving a product to another rack or shelf clears
--   its spot (it starts from its side again); saving it on the same shelf keeps it. Shown wherever a place is shown.
--
-- Safe to run again; run after SQL 36.

alter table public.product_locations add column if not exists pos_x numeric;
alter table public.product_locations add column if not exists pos_y numeric;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'product_locations_pos_check') then
    alter table public.product_locations add constraint product_locations_pos_check
      check ((pos_x is null or pos_x between 0 and 1) and (pos_y is null or pos_y between 0 and 1));
  end if;
end $$;

-- Where a product (or one size or colour) is: its own place, else the whole product's.
create or replace function public._product_location_json(p_product uuid, p_variant uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id', l.id, 'rack_id', r.id, 'rack', r.name, 'shelf', l.shelf, 'side', l.side,
           'pos_x', l.pos_x, 'pos_y', l.pos_y, 'shelves', r.shelves, 'note', l.note, 'variant_id', l.variant_id)
  from public.product_locations l join public.warehouse_racks r on r.id = l.rack_id
  where l.product_id = p_product and (l.variant_id = p_variant or l.variant_id is null)
  order by (l.variant_id is not null) desc
  limit 1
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
        'image', public._line_picture(null, l.product_id, l.variant_id), 'shelf', l.shelf, 'side', l.side,
        'pos_x', l.pos_x, 'pos_y', l.pos_y, 'note', l.note, 'updated_by_name', l.updated_by_name, 'updated_at', l.updated_at)
      order by l.shelf desc nulls last, array_position(array['LEFT', 'MIDDLE', 'RIGHT'], l.side) nulls last, l.pos_x nulls last, p.name), '[]'::jsonb)
      from public.product_locations l join public.products p on p.id = l.product_id
      left join public.product_variants v on v.id = l.variant_id
      where l.rack_id = p_id));
end;
$$;

-- Places to save: [{product_id, variant_id?, rack_id, shelf?, side?, note?}]. A product
-- (or size or colour) has one place; saving it again moves it. Its spot stays while it stays on the same shelf.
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
  v_shelf int;
  v_side text;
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
    v_shelf := case when (v ->> 'shelf')::int between 1 and v_shelves then (v ->> 'shelf')::int end;
    -- A side only on a shelf.
    v_side := case when v_shelf is not null and upper(v ->> 'side') in ('LEFT', 'MIDDLE', 'RIGHT') then upper(v ->> 'side') end;
    insert into public.product_locations as l (product_id, variant_id, rack_id, shelf, side, note, updated_by, updated_by_name, updated_at)
    values ((v ->> 'product_id')::uuid, nullif(v ->> 'variant_id', '')::uuid, (v ->> 'rack_id')::uuid, v_shelf, v_side,
            nullif(trim(v ->> 'note'), ''), auth.uid(), public.actor_display_name(), now())
    on conflict (merchant_id, product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set
      -- The spot stays while the product stays on the same rack, shelf and side.
      pos_x = case when l.rack_id = excluded.rack_id and l.shelf is not distinct from excluded.shelf
                     and l.side is not distinct from excluded.side then l.pos_x end,
      pos_y = case when l.rack_id = excluded.rack_id and l.shelf is not distinct from excluded.shelf
                     and l.side is not distinct from excluded.side then l.pos_y end,
      rack_id = excluded.rack_id, shelf = excluded.shelf, side = excluded.side, note = excluded.note, updated_by = excluded.updated_by,
      updated_by_name = excluded.updated_by_name, updated_at = now();
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('saved', v_n);
end;
$$;

-- "Shelf from above": a product dragged to a spot on its shelf. The side follows the spot (left, middle or right third).
create or replace function public.warehouse_location_place(p_id uuid, p_x numeric, p_y numeric)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.product_locations;
  v_x numeric := least(1, greatest(0, coalesce(p_x, 0.5)));
  v_y numeric := least(1, greatest(0, coalesce(p_y, 0.5)));
begin
  perform public.require_permission('inventory.adjust');
  update public.product_locations set
    pos_x = round(v_x, 4), pos_y = round(v_y, 4),
    side = case when shelf is null then null when v_x < 1.0 / 3 then 'LEFT' when v_x < 2.0 / 3 then 'MIDDLE' else 'RIGHT' end,
    updated_by = auth.uid(), updated_by_name = public.actor_display_name(), updated_at = now()
  where id = p_id returning * into v_row;
  if not found then
    raise exception 'NOT_FOUND: place not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', v_row.id, 'shelf', v_row.shelf, 'side', v_row.side, 'pos_x', v_row.pos_x, 'pos_y', v_row.pos_y);
end;
$$;

-- Where is it: the variants' own places carry the spot too.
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
                     'location', (select jsonb_build_object('id', l.id, 'rack_id', r.id, 'rack', r.name, 'shelf', l.shelf, 'side', l.side,
                                                            'pos_x', l.pos_x, 'pos_y', l.pos_y)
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

-- Fewer shelves: a place on a shelf that is gone keeps the rack, any shelf, and loses its side and spot.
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
    update public.product_locations set shelf = null, side = null, pos_x = null, pos_y = null
    where rack_id = v_row.id and shelf > v_row.shelves;
  end if;
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.warehouse_location_place(uuid, numeric, numeric) from public, anon;
grant execute on function public.warehouse_location_place(uuid, numeric, numeric) to authenticated, service_role;

select public._tenancy_own_functions();
