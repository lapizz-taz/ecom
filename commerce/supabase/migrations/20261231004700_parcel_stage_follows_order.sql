-- =============================================================================
-- SQL 59: the parcel's stage follows the order when the order is further on (21 Dec 2026).
--
-- A parcel received back at the shop (Scan parcels → Returned, Receive return) makes the order Returned,
-- but the parcel keeps the last status its courier sent: "Pending" when the courier sent nothing after
-- booking. Approved Orders' parcel button and Filters → Parcel then said Pending for a returned order
-- (order 1030, the owner's screenshot). Now, when the order is Returned, Returning, Delivered or Partly
-- delivered and the parcel record is still before delivery, the stage is the order's (Returned, Returning,
-- Delivered or Paid, Partial). The parcel's own status is not changed, so no customer message is sent.
-- Lost still wins over everything. Replaces _parcel_stage(uuid). Safe to run again; run after SQL 58.
-- =============================================================================

create or replace function public._parcel_stage(p_shipment uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when o.status = 'LOST' then 'LOST'
    -- The order is further on than the parcel record.
    when o.status = 'RETURNED' and s.status not in ('RETURNED', 'CANCELLED') then 'RETURNED'
    when o.status = 'RETURNING'
         and s.status in ('PENDING', 'BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD', 'FAILED') then 'RETURNING'
    when o.status in ('DELIVERED', 'PARTIALLY_DELIVERED')
         and s.status in ('PENDING', 'BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD', 'FAILED') then
      case when exists (select 1 from public.courier_invoice_lines l where l.order_id = s.order_id and l.settled_at is not null) then 'PAID'
           when o.status = 'PARTIALLY_DELIVERED' then 'PARTIAL'
           else 'DELIVERED' end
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
  from public.shipments s
  join public.orders o on o.id = s.order_id
  where s.id = p_shipment
$$;
revoke all on function public._parcel_stage(uuid) from public, anon;
grant execute on function public._parcel_stage(uuid) to authenticated, service_role;

select public._tenancy_own_functions();
