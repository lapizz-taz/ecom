-- =============================================================================
-- Own Delivery: rider areas, print first, Shipped hands the parcel to the rider,
-- and a cancelled order takes its parcel away (13 Dec 2026, the owner's flow):
--
--   1. A rider gets areas (Mirpur, Kazipara, Shewrapara, Senpara…) and/or whole
--      delivery zones (Inside Dhaka). An order whose area or address names one of
--      the rider's areas, or that falls in one of the rider's zones, is that
--      rider's (riders.areas, _od_rider_for_order). An area match wins over a
--      zone match; between riders, the one with fewer parcels open.
--   2. Approved orders not booked yet that a rider can take are listed
--      (own_delivery_bookable) for "Book N orders with Fullfilio Delivery".
--   3. Booking picks the rider at once, with no setting to turn on.
--   4. A parcel goes to a rider only once its label is printed (Give to, the
--      office's Out scan, the rider's "I have it", and Shipped).
--   5. Marking the order Shipped sends the parcel out with its rider.
--   6. Cancelling the order cancels its parcel while it is still at the shop
--      (booked or picked up); it leaves Dispatch. A parcel already out with a
--      rider comes back as a return. Parcels of orders cancelled before this
--      are cancelled the same way, once.
-- Safe to run again.
-- =============================================================================

alter table public.riders add column if not exists areas text[] not null default '{}';

-- Words only, lower case, with a space at each end, so ' mirpur ' finds Mirpur as a whole word.
create or replace function public._od_words(p text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select ' ' || btrim(regexp_replace(lower(coalesce(p, '')), '[^[:alnum:]]+', ' ', 'g')) || ' '
$$;

-- Does the order's area or address name one of these areas?
create or replace function public._od_area_hit(p_area text, p_address text, p_areas text[])
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from unnest(coalesce(p_areas, '{}')) a
    where btrim(public._od_words(a)) <> ''
      and position(public._od_words(a) in public._od_words(coalesce(p_area, '') || ' ' || coalesce(p_address, ''))) > 0)
$$;

-- The rider whose areas (first) or zones the order falls in; the one with fewer open parcels when several.
create or replace function public._od_rider_for_order(p_order uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with o as (
    select o.merchant_id, o.shipping_area, o.shipping_address, public._od_zone_for_order(o.id) as zone_id
    from public.orders o where o.id = p_order
  )
  select r.id
  from public.riders r, o
  where r.merchant_id = o.merchant_id and r.is_active
    and (public._od_area_hit(o.shipping_area, o.shipping_address, r.areas) or (o.zone_id is not null and o.zone_id = any (r.zone_ids)))
  order by public._od_area_hit(o.shipping_area, o.shipping_address, r.areas) desc,
           (select count(*) from public.own_parcels p join public.shipments s on s.id = p.shipment_id
            where p.rider_id = r.id and s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY')),
           r.created_at
  limit 1
$$;
revoke all on function public._od_rider_for_order(uuid) from public, anon, authenticated;

create or replace function public._od_printed(p_order uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select o.label_printed_at is not null from public.orders o where o.id = p_order), false)
$$;
revoke all on function public._od_printed(uuid) from public, anon, authenticated;

create or replace function pg_temp.patch_fn(p_fn text, p_from text, p_to text)
returns void
language plpgsql as $$
declare
  v_old text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  v_hits int;
begin
  -- A copy and paste can turn line ends into \r\n; the function's own text has \n.
  p_from := replace(p_from, E'\r', '');
  p_to := replace(p_to, E'\r', '');
  if position(p_to in v_old) > 0 then
    return; -- already patched
  end if;
  v_hits := (length(v_old) - length(replace(v_old, p_from, ''))) / length(p_from);
  if v_hits <> 1 then
    raise exception 'rider areas: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- 3. Booking picks the rider (areas, then zones), with no setting to turn on.
select pg_temp.patch_fn('public._od_shipment_after_insert()',
  $a$  if coalesce((v_s ->> 'auto_assign_by_zone')::boolean, false) and v_zone is not null then
    select r.id into v_rider from public.riders r
    where r.is_active and v_zone = any (r.zone_ids)
    order by (select count(*) from public.own_parcels p where p.rider_id = r.id
              and exists (select 1 from public.shipments s where s.id = p.shipment_id and s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY'))), r.created_at
    limit 1;
  end if;$a$,
  $b$  v_rider := public._od_rider_for_order(new.order_id);$b$);

-- 1. Areas on the rider list and in the rider form.
select pg_temp.patch_fn('public.riders_list()',
  $a$'zone_ids', to_jsonb(r.zone_ids),$a$,
  $b$'zone_ids', to_jsonb(r.zone_ids), 'areas', to_jsonb(r.areas),$b$);
select pg_temp.patch_fn('public.rider_save(jsonb)',
  $a$  return to_jsonb(v_row);
exception when unique_violation then$a$,
  $b$  if p ? 'areas' then
    if jsonb_typeof(p -> 'areas') <> 'array' or jsonb_array_length(p -> 'areas') > 100 then
      raise exception 'VALIDATION: give up to 100 areas' using errcode = '22023';
    end if;
    update public.riders set areas = coalesce((select array_agg(distinct btrim(a) order by btrim(a)) from jsonb_array_elements_text(p -> 'areas') a
                                               where btrim(a) <> '' and length(btrim(a)) <= 60), '{}')
    where id = v_row.id returning * into v_row;
  end if;
  return to_jsonb(v_row);
exception when unique_violation then$b$);

-- Whether the label is printed, on the office's and the rider's parcel (Dispatch shows "Print first").
select pg_temp.patch_fn('public._od_parcel_json(uuid)',
  $a$    'delivered_at', s.delivered_at)$a$,
  $b$    'delivered_at', s.delivered_at, 'label_printed', o.label_printed_at is not null)$b$);
select pg_temp.patch_fn('public._od_rider_parcel_json(uuid)',
  $a$    'next_attempt_on', p.next_attempt_on, 'calls', p.calls,$a$,
  $b$    'next_attempt_on', p.next_attempt_on, 'calls', p.calls, 'label_printed', o.label_printed_at is not null,$b$);

-- 4. Print first: Give to skips parcels whose label is not printed, and says how many.
select pg_temp.patch_fn('public.dispatch_assign(uuid[],uuid,text)',
  $a$    and s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'FAILED', 'ON_HOLD');
  get diagnostics v_n = row_count;
  return jsonb_build_object('assigned', v_n, 'skipped', cardinality(p_shipments) - v_n);$a$,
  $b$    and s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'FAILED', 'ON_HOLD')
    and public._od_printed(s.order_id);
  get diagnostics v_n = row_count;
  return jsonb_build_object('assigned', v_n, 'skipped', cardinality(p_shipments) - v_n,
    'not_printed', (select count(*) from public.shipments s where s.id = any (p_shipments) and not public._od_printed(s.order_id)));$b$);
-- … and the office's Out scan says to print it first.
select pg_temp.patch_fn('public.dispatch_scan(text,uuid,text,text)',
  $a$  if v_action = 'OUT' then
    v_block := public._od_cash_check(v_rider, p_override);$a$,
  $b$  if v_action = 'OUT' and not public._od_printed(v_ship.order_id) then
    return jsonb_build_object('result', 'ERROR', 'message', 'Print the label first, then give the parcel to the rider',
      'parcel', public._od_parcel_json(v_par.shipment_id));
  end if;
  if v_action = 'OUT' then
    v_block := public._od_cash_check(v_rider, p_override);$b$);

-- The rider takes a parcel given to them ("I have it"): out for delivery, once the label is printed.
create or replace function public.rider_receive(p_shipment uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_par public.own_parcels := public._od_my_parcel(p_shipment::text);
  v_ship public.shipments;
  v_me public.riders := public._od_me();
begin
  select * into v_ship from public.shipments where id = v_par.shipment_id for update;
  if v_ship.status = 'OUT_FOR_DELIVERY' then
    return public._od_rider_parcel_json(v_par.shipment_id) || jsonb_build_object('result', 'ALREADY');
  end if;
  if v_ship.status not in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'FAILED', 'ON_HOLD') then
    raise exception 'VALIDATION: this parcel is % and cannot go out', lower(replace(v_ship.status::text, '_', ' ')) using errcode = '22023';
  end if;
  if not public._od_printed(v_ship.order_id) then
    raise exception 'VALIDATION: the label is not printed yet. Ask the office to print it first.' using errcode = '22023';
  end if;
  update public.own_parcels set run_id = public._od_open_run(v_me.id, 'DELIVERY') where shipment_id = v_par.shipment_id;
  perform public._apply_shipment_status(v_par.shipment_id, 'OUT_FOR_DELIVERY', 'Out for delivery with ' || v_me.name, null, null, 'MANUAL',
    jsonb_build_object('own_delivery', jsonb_build_object('by', 'RIDER', 'scan', 'RECEIVE')),
    format('receive:%s:%s', v_par.shipment_id, coalesce(v_par.attempt_count, 0)));
  return public._od_rider_parcel_json(v_par.shipment_id) || jsonb_build_object('result', 'OK');
end;
$$;
revoke all on function public.rider_receive(uuid) from public, anon;
grant execute on function public.rider_receive(uuid) to authenticated;

-- 5 and 6. The order's status moves its Own Delivery parcel.
create or replace function public._od_order_status_changed()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_par public.own_parcels;
  v_status public.shipment_status;
  v_rider public.riders;
begin
  select p.* into v_par
  from public.own_parcels p join public.shipments s on s.id = p.shipment_id
  where s.order_id = new.id and s.is_active
  order by s.created_at desc limit 1;
  if v_par.shipment_id is null then
    return null;
  end if;
  select s.status into v_status from public.shipments s where s.id = v_par.shipment_id;
  if new.status in ('CANCELLED', 'REJECTED_FRAUD', 'PENDING_CANCEL') and v_status in ('PENDING', 'BOOKED', 'PICKED_UP') then
    update public.own_parcels set rider_id = null, run_id = null where shipment_id = v_par.shipment_id;
    perform public._apply_shipment_status(v_par.shipment_id, 'CANCELLED', 'Order cancelled', null, null, 'MANUAL',
      jsonb_build_object('own_delivery', jsonb_build_object('by', 'ORDER_CANCELLED')), format('order-cancel:%s', v_par.shipment_id));
  elsif new.status = 'SHIPPED' and v_status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT') and public._od_printed(new.id) then
    select * into v_rider from public.riders
    where id = coalesce(v_par.rider_id, public._od_rider_for_order(new.id)) and is_active;
    -- No rider for the area, or one over the cash limit: the parcel waits on Dispatch for the office.
    if v_rider.id is null or public._od_cash_check(v_rider, null) is not null then
      return null;
    end if;
    update public.own_parcels set rider_id = v_rider.id, run_id = public._od_open_run(v_rider.id, 'DELIVERY') where shipment_id = v_par.shipment_id;
    perform public._apply_shipment_status(v_par.shipment_id, 'OUT_FOR_DELIVERY', 'Out for delivery with ' || v_rider.name, null, null, 'MANUAL',
      jsonb_build_object('own_delivery', jsonb_build_object('by', 'SHIPPED')), format('shipped:%s:%s', v_par.shipment_id, coalesce(v_par.attempt_count, 0)));
  end if;
  return null;
end;
$$;
drop trigger if exists orders_od_status on public.orders;
create trigger orders_od_status after update of status on public.orders
  for each row when (new.status is distinct from old.status) execute function public._od_order_status_changed();

-- 2. Approved orders not booked yet that a rider can take, for "Book N orders with Fullfilio Delivery".
create or replace function public.own_delivery_bookable()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_s jsonb;
  v_o record;
  v_rider uuid;
  v_name text;
  v_rows jsonb := '[]'::jsonb;
  v_counts jsonb := '{}'::jsonb;
  v_riders jsonb := '[]'::jsonb;
  v_k text;
begin
  perform public.require_permission('orders.view');
  if not public._od_on() then
    return jsonb_build_object('enabled', false, 'total', 0, 'orders', '[]'::jsonb, 'riders', '[]'::jsonb);
  end if;
  v_s := public._od_settings();
  for v_o in
    select o.id, o.order_number from public.orders o
    where o.merchant_id = public.current_merchant_id()
      and o.status in ('CONFIRMED', 'PROCESSING', 'PACKING', 'READY_TO_SHIP')
      and not exists (select 1 from public.shipments s where s.order_id = o.id and s.is_active)
    order by o.created_at
    limit 1000
  loop
    v_rider := public._od_rider_for_order(v_o.id);
    continue when v_rider is null;
    select r.name into v_name from public.riders r where r.id = v_rider;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object('id', v_o.id, 'order_number', v_o.order_number, 'rider_id', v_rider, 'rider', v_name));
    v_counts := jsonb_set(v_counts, array[v_name], to_jsonb(coalesce((v_counts ->> v_name)::int, 0) + 1));
  end loop;
  for v_k in select jsonb_object_keys(v_counts) loop
    v_riders := v_riders || jsonb_build_array(jsonb_build_object('name', v_k, 'count', (v_counts ->> v_k)::int));
  end loop;
  return jsonb_build_object(
    'enabled', true,
    'courier_id', v_s ->> 'courier_id',
    'brand', coalesce(nullif(v_s ->> 'brand_name', ''), 'Fullfilio Delivery'),
    'total', jsonb_array_length(v_rows),
    'orders', v_rows,
    'riders', v_riders);
end;
$$;
revoke all on function public.own_delivery_bookable() from public, anon;
grant execute on function public.own_delivery_bookable() to authenticated;

-- A cancelled parcel is no longer the order's active shipment (as with the other couriers): it leaves Dispatch and
-- the lists, the order shows no booking, and it can be booked again. Live on 13 Dec 2026 one cancelled parcel had
-- stayed active and kept showing.
create or replace function public._od_shipment_cancelled_inactive()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'CANCELLED' and new.is_active and public._od_is_own_courier(new.courier_id) then
    new.is_active := false;
  end if;
  return new;
end;
$$;
drop trigger if exists shipments_od_cancelled_inactive on public.shipments;
create trigger shipments_od_cancelled_inactive before update of status on public.shipments
  for each row execute function public._od_shipment_cancelled_inactive();

do $$
declare
  v record;
begin
  for v in
    select s.id, s.merchant_id from public.shipments s join public.own_parcels p on p.shipment_id = s.id
    where s.is_active and s.status = 'CANCELLED'
  loop
    perform set_config('app.merchant_id', v.merchant_id::text, true);
    update public.shipments set is_active = false where id = v.id;
    update public.own_parcels set rider_id = null, run_id = null where shipment_id = v.id;
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

-- 6, once: parcels still at the shop whose order was cancelled before this.
do $$
declare
  v record;
begin
  for v in
    select p.shipment_id, s.merchant_id
    from public.own_parcels p
    join public.shipments s on s.id = p.shipment_id
    join public.orders o on o.id = s.order_id
    where s.is_active and s.status in ('PENDING', 'BOOKED', 'PICKED_UP') and o.status in ('CANCELLED', 'REJECTED_FRAUD')
  loop
    perform set_config('app.merchant_id', v.merchant_id::text, true);
    update public.own_parcels set rider_id = null, run_id = null where shipment_id = v.shipment_id;
    perform public._apply_shipment_status(v.shipment_id, 'CANCELLED', 'Order cancelled', null, null, 'MANUAL',
      jsonb_build_object('own_delivery', jsonb_build_object('by', 'ORDER_CANCELLED')), format('order-cancel:%s', v.shipment_id));
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

select public._tenancy_own_functions();
