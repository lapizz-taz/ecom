-- =============================================================================
-- SQL 47 · Cancel delivery for any courier, one order or many (18 Dec 2026, the owner: a bulk action to cancel
-- Fullfilio Delivery or any delivery, Pathao and the rest).
--
-- order_cancel_delivery(order, reason, cancelled_with_courier) takes the order's courier booking off so the order
-- can be booked again:
--   · Fullfilio Delivery, still at the shop (Pending, Booked, Picked up): cancelled in full, as SQL 46 does.
--   · Pathao, Steadfast, RedX, Carrybee or a courier added by hand, before it is picked up (Pending or Booked and the
--     order not shipped): their connections have no cancel, so the parcel is cancelled in the courier's own panel and
--     this removes the booking here. With a tracking code it is refused unless cancelled_with_courier is true (the
--     person ticked "I cancelled these with the courier").
--   · Picked up, out for delivery, delivered or returned: refused (Ask courier to cancel / returns handle those).
-- The order keeps its status. Needs orders.update (Fullfilio Delivery: or own_delivery.dispatch), a reason; written
-- to the order's history and the audit log. Safe to run again. Run after SQL 46. Nothing is deleted.
-- =============================================================================

create or replace function public.order_cancel_delivery(p_order uuid, p_reason text, p_cancelled_with_courier boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ship public.shipments;
  v_courier text;
  v_order public.orders;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if length(v_reason) < 3 then
    raise exception 'VALIDATION: say why the delivery is cancelled' using errcode = '22023';
  end if;
  select s.* into v_ship from public.shipments s where s.order_id = p_order and s.is_active order by s.created_at desc limit 1 for update;
  if not found then
    raise exception 'NOT_FOUND: no courier has this order' using errcode = 'P0002';
  end if;

  if public._od_is_own_courier(v_ship.courier_id) then
    return public.order_cancel_own_delivery(p_order, v_reason) || jsonb_build_object('kind', 'OWN');
  end if;

  if not public.has_permission('orders.update') then
    raise exception 'PERMISSION_DENIED: you cannot change this order''s delivery' using errcode = '42501';
  end if;
  select c.name into v_courier from public.couriers c where c.id = v_ship.courier_id;
  select o.* into v_order from public.orders o where o.id = p_order;
  if v_ship.status not in ('PENDING', 'BOOKED') or v_order.shipped_at is not null then
    raise exception 'VALIDATION: % already picked it up (%); use Ask courier to cancel', coalesce(v_courier, 'The courier'),
      lower(replace(v_ship.status::text, '_', ' ')) using errcode = '22023';
  end if;
  if (v_ship.tracking_number is not null or v_ship.consignment_id is not null) and not coalesce(p_cancelled_with_courier, false) then
    raise exception 'CONFIRM_REQUIRED: cancel it in %''s panel first, then confirm here', coalesce(v_courier, 'the courier') using errcode = '22023';
  end if;

  perform public._apply_shipment_status(v_ship.id, 'CANCELLED', 'Delivery cancelled: ' || v_reason, null, null, 'MANUAL',
    jsonb_build_object('cancelled_with_courier', coalesce(p_cancelled_with_courier, false)), 'cancel:' || v_ship.id);
  update public.shipments set is_active = false where id = v_ship.id and is_active;

  perform public._order_log(p_order, 'COURIER_CANCELLED', coalesce(v_courier, 'Courier') || ' booking cancelled: ' || v_reason,
    null, null, jsonb_build_object('shipment', v_ship.id, 'tracking', v_ship.tracking_number));
  perform public.log_audit('order.delivery_cancel', 'order', p_order::text,
    jsonb_build_object('shipment', v_ship.id, 'courier', v_courier, 'status', v_ship.status, 'tracking', v_ship.tracking_number),
    jsonb_build_object('reason', v_reason, 'cancelled_with_courier', coalesce(p_cancelled_with_courier, false)));
  return jsonb_build_object('order_id', p_order, 'shipment_id', v_ship.id, 'cancelled', true, 'kind', 'COURIER', 'courier', v_courier);
end;
$$;

revoke all on function public.order_cancel_delivery(uuid, text, boolean) from public, anon;
grant execute on function public.order_cancel_delivery(uuid, text, boolean) to authenticated, service_role;

select public._tenancy_own_functions();
