-- =============================================================================
-- SQL 46 · Cancel a Fullfilio Delivery booking (18 Dec 2026, the owner: an order on Soñar was booked with Fullfilio
-- Delivery by mistake and could not be moved to Pathao).
--
-- The order's ⋯ menu gets "Cancel Fullfilio Delivery". It cancels the store's own-delivery parcel while it is still
-- at the shop (Pending, Booked or Picked up: not yet out with a rider, not delivered or returned), takes it off its
-- rider and run, and leaves the order with no courier, so it can be booked with Pathao or any other courier as
-- usual. The order itself keeps its status. Only Fullfilio Delivery parcels: a Pathao, Steadfast or RedX booking is
-- cancelled in that courier's own panel. Needs orders.update or own_delivery.dispatch, a reason, and is written to the
-- order's history and the audit log. Safe to run again. Run after SQL 45. Nothing is deleted.
-- =============================================================================

create or replace function public.order_cancel_own_delivery(p_order uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ship public.shipments;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not (public.has_permission('orders.update') or public.has_permission('own_delivery.dispatch')) then
    raise exception 'PERMISSION_DENIED: you cannot change this order''s delivery' using errcode = '42501';
  end if;
  if length(v_reason) < 3 then
    raise exception 'VALIDATION: say why the delivery is cancelled' using errcode = '22023';
  end if;
  select s.* into v_ship from public.shipments s
  where s.order_id = p_order and s.is_active and public._od_is_own_courier(s.courier_id)
  for update;
  if not found then
    raise exception 'NOT_FOUND: this order has no Fullfilio Delivery booking' using errcode = 'P0002';
  end if;
  if v_ship.status not in ('PENDING', 'BOOKED', 'PICKED_UP') then
    raise exception 'VALIDATION: the parcel is % and can no longer be cancelled here', lower(replace(v_ship.status::text, '_', ' ')) using errcode = '22023';
  end if;

  perform public._apply_shipment_status(v_ship.id, 'CANCELLED', 'Delivery cancelled: ' || v_reason, null, null, 'MANUAL',
    jsonb_build_object('own_delivery', jsonb_build_object('by', 'OFFICE', 'cancelled', true)), 'od:cancel:' || v_ship.id);
  -- The shipment trigger makes a cancelled own parcel inactive; make sure, and free its rider and run.
  update public.shipments set is_active = false where id = v_ship.id and is_active;
  update public.own_parcels set rider_id = null, run_id = null, pending_approval_id = null where shipment_id = v_ship.id;
  update public.own_delivery_approvals set status = 'CANCELLED', decided_at = now(), decision_note = 'Cancelled: the delivery was cancelled'
  where shipment_id = v_ship.id and status = 'PENDING';

  perform public._order_log(p_order, 'COURIER_CANCELLED', 'Fullfilio Delivery cancelled: ' || v_reason, null, null, jsonb_build_object('shipment', v_ship.id));
  perform public.log_audit('order.own_delivery_cancel', 'order', p_order::text, jsonb_build_object('shipment', v_ship.id, 'status', v_ship.status),
    jsonb_build_object('reason', v_reason));
  return jsonb_build_object('order_id', p_order, 'shipment_id', v_ship.id, 'cancelled', true);
end;
$$;

revoke all on function public.order_cancel_own_delivery(uuid, text) from public, anon;
grant execute on function public.order_cancel_own_delivery(uuid, text) to authenticated, service_role;

select public._tenancy_own_functions();
