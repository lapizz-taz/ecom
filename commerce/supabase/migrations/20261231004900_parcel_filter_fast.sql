-- =============================================================================
-- SQL 61: Filters → Parcel answers at once (23 Dec 2026).
--
-- The owner: the filter took long. Timed on a copy with 8,000 orders: every filter answered in 10 to 80 ms
-- except Parcel (In transit, Pending, Delivered …), which took 2.8 s, and the filter panel asks again on
-- every tap. The parcel stage came from _parcel_stage(shipment), a function with its own settings that the
-- database runs once per parcel and cannot fold into the search. The same rules now live in
-- _parcel_stage_for(order status, parcel status, parcel, order), plain enough for the database to fold
-- into the search; _parcel_stage(shipment) gives exactly what it gave before, through it.
-- Nothing is stored or changed on any order or parcel. Safe to run again; run after SQL 60.
-- =============================================================================

-- The parcel's stage from what the search already has in hand (same rules as SQL 59's _parcel_stage).
-- No settings of its own and no security definer, so the database can fold it into the query that calls it.
create or replace function public._parcel_stage_for(
  p_order_status public.order_status,
  p_ship_status public.shipment_status,
  p_shipment uuid,
  p_order uuid
)
returns text
language sql
stable
as $$
  select case
    when p_order_status = 'LOST' then 'LOST'
    -- The order is further on than the parcel record.
    when p_order_status = 'RETURNED' and p_ship_status not in ('RETURNED', 'CANCELLED') then 'RETURNED'
    when p_order_status = 'RETURNING'
         and p_ship_status in ('PENDING', 'BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD', 'FAILED') then 'RETURNING'
    when p_order_status in ('DELIVERED', 'PARTIALLY_DELIVERED')
         and p_ship_status in ('PENDING', 'BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD', 'FAILED') then
      case when exists (select 1 from public.courier_invoice_lines l where l.order_id = p_order and l.settled_at is not null) then 'PAID'
           when p_order_status = 'PARTIALLY_DELIVERED' then 'PARTIAL'
           else 'DELIVERED' end
    when p_ship_status in ('DELIVERED', 'PARTIALLY_DELIVERED') and exists (
      select 1 from public.courier_invoice_lines l where l.order_id = p_order and l.settled_at is not null) then 'PAID'
    when p_ship_status in ('PENDING', 'BOOKED') and exists (
      select 1 from public.shipment_events e where e.shipment_id = p_shipment and e.description ~* 'pick ?up[ _-]*fail') then 'PICKUP_FAILED'
    when p_ship_status in ('PENDING', 'BOOKED') then 'PENDING'
    when p_ship_status = 'ON_HOLD' and not exists (
      select 1 from public.shipment_events e where e.shipment_id = p_shipment
        and e.status in ('PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'FAILED', 'RETURNING')) then 'PICKUP_FAILED'
    when p_ship_status = 'ON_HOLD' then 'ON_HOLD'
    when p_ship_status = 'PICKED_UP' then 'PICKED'
    when p_ship_status = 'PARTIALLY_DELIVERED' then 'PARTIAL'
    when p_ship_status = 'FAILED' then 'DELIVERY_FAILED'
    else p_ship_status::text
  end
$$;
revoke all on function public._parcel_stage_for(public.order_status, public.shipment_status, uuid, uuid) from public, anon;
grant execute on function public._parcel_stage_for(public.order_status, public.shipment_status, uuid, uuid) to authenticated, service_role;

-- The old entry point, for everything else that asks by parcel: the same answer, from the rules above.
create or replace function public._parcel_stage(p_shipment uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public._parcel_stage_for(o.status, s.status, s.id, s.order_id)
  from public.shipments s
  join public.orders o on o.id = s.order_id
  where s.id = p_shipment
$$;
revoke all on function public._parcel_stage(uuid) from public, anon;
grant execute on function public._parcel_stage(uuid) to authenticated, service_role;

-- The order search: the Parcel filter and each row's parcel stage use the folded rules.
-- Patched in place, as SQL 39 did; a text already patched is left as it is, so this runs again safely.
do $$
declare
  v_fn regprocedure := 'public.admin_search_orders(jsonb,text,text,integer,integer)'::regprocedure;
  v_def text := pg_get_functiondef(v_fn);
  v_new text := v_def;
begin
  v_new := replace(v_new,
    $a$public._parcel_stage(ps.id) in (select jsonb_array_elements_text(p_filters -> 'parcel'))$a$,
    $b$public._parcel_stage_for(o.status, ps.status, ps.id, ps.order_id) in (select jsonb_array_elements_text(p_filters -> 'parcel'))$b$);
  v_new := replace(v_new,
    $a$'stage', public._parcel_stage(s.id),$a$,
    $b$'stage', public._parcel_stage_for(p.status, s.status, s.id, s.order_id),$b$);
  if v_new = v_def then
    if position('_parcel_stage_for(o.status, ps.status' in v_def) > 0 then
      raise notice 'admin_search_orders already uses the fast parcel filter';
    else
      raise exception 'admin_search_orders has changed: the parcel filter text was not found';
    end if;
  else
    execute v_new;
  end if;
end $$;

select public._tenancy_own_functions();
