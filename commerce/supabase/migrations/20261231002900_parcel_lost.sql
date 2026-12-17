-- SQL 41 (17 Dec 2026, the owner's ask: "what about lost?"): an order your team marked Lost shows Lost on the status button
-- and is found by the Parcel filter's Lost. Its parcel keeps the courier's last status (often In transit), so the stage
-- now asks the order first: _parcel_stage gives LOST for a Lost order. The order list (admin_search_orders) reads the stage
-- through this function, so nothing else changes. Safe to run again; run after SQL 40.

create or replace function public._parcel_stage(p_shipment uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when exists (select 1 from public.orders o where o.id = s.order_id and o.status = 'LOST') then 'LOST'
    when s.status in ('DELIVERED', 'PARTIALLY_DELIVERED') and exists (
      select 1 from public.courier_invoice_lines l where l.order_id = s.order_id and l.settled_at is not null) then 'PAID'
    when s.status in ('PENDING', 'BOOKED') and exists (
      select 1 from public.shipment_events e where e.shipment_id = s.id and e.description ~* 'pick ?up[ _-]*fail') then 'PICKUP_FAILED'
    when s.status in ('PENDING', 'BOOKED') then 'PENDING'
    when s.status = 'ON_HOLD' and not exists (
      select 1 from public.shipment_events e where e.shipment_id = s.id
        and e.status in ('PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'FAILED', 'RETURNING')) then 'PICKUP_FAILED'
    when s.status = 'ON_HOLD' then 'ON_HOLD'
    when s.status = 'PICKED_UP' then 'PICKED'
    when s.status = 'PARTIALLY_DELIVERED' then 'PARTIAL'
    when s.status = 'FAILED' then 'DELIVERY_FAILED'
    else s.status::text
  end
  from public.shipments s where s.id = p_shipment
$$;

revoke all on function public._parcel_stage(uuid) from public, anon;
grant execute on function public._parcel_stage(uuid) to authenticated, service_role;

select public._tenancy_own_functions();
