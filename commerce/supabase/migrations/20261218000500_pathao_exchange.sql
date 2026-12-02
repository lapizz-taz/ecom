-- =============================================================================
-- Pathao's own exchange on the original consignment (2 Dec 2026).
--
-- Pathao's merchant panel has an "Exchange" button on a delivered parcel: an exchange delivery made against the
-- same consignment, with the amount to collect and the rider's instructions. Its merchant API has no such call;
-- the courier function now signs in to the panel and sends what that button sends (exchange_on_courier), and
-- the exchange order's parcel remembers the consignment it was made on (provider_payload.exchange_of).
--   * Pathao's messages about the exchange reach the exchange order: a message matched to the delivered original
--     (by its order number, or "Exchange" on its consignment) goes to its open Pathao exchange instead, which
--     takes the exchange's own consignment id the first time one is seen. The original stays as it was.
--   * The Exchanges list counts such an exchange as booked and shows the consignment it was made on.
-- Replaced: list_order_exchanges(). Changed in place: _process_courier_webhook(). Safe to re-run.
-- =============================================================================

create or replace function pg_temp.patch_many(p_fn text, p_pairs text[])
returns void
language plpgsql as $$
declare
  v_def text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  v_hits int;
begin
  if position(p_pairs[2] in v_def) > 0 then
    return; -- already patched
  end if;
  for i in 1 .. array_length(p_pairs, 1) / 2 loop
    v_hits := (length(v_def) - length(replace(v_def, p_pairs[2 * i - 1], ''))) / length(p_pairs[2 * i - 1]);
    if v_hits <> 1 then
      raise exception 'pathao exchange: % has changed (% matches for "%")', p_fn, v_hits, left(p_pairs[2 * i - 1], 60);
    end if;
    v_def := replace(v_def, p_pairs[2 * i - 1], p_pairs[2 * i]);
  end loop;
  execute v_def;
end $$;

-- 1. The Exchanges list ---------------------------------------------------------------------------------------

create or replace function public.list_order_exchanges(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q text := nullif(trim(coalesce(p ->> 'q', '')), '');
  v_like text;
  v_digits text;
  v_state text := upper(coalesce(nullif(p ->> 'state', ''), 'OPEN'));
  v_limit int := least(greatest(coalesce(nullif(p ->> 'limit', '')::int, 50), 0), 200);
  v_offset int := greatest(coalesce(nullif(p ->> 'offset', '')::int, 0), 0);
  v_out jsonb;
begin
  perform public.require_permission('orders.view');
  if v_state not in ('OPEN', 'TO_BOOK', 'ON_THE_WAY', 'TO_RECEIVE', 'RECEIVED', 'CANCELLED', 'ALL') then
    raise exception 'VALIDATION: unknown exchange state %', v_state using errcode = '22023';
  end if;
  v_like := '%' || replace(replace(replace(coalesce(v_q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '');

  with x as (
    select e.id, e.created_at, e.order_id, e.exchange_order_id, e.items_back, e.refund_due, e.courier_note, e.received_at,
      e.received_items, o.order_number, xo.order_number as exchange_number, xo.status as exchange_status, xo.cod_amount,
      xo.customer_name, xo.customer_phone, xo.shipping_district,
      s.tracking_number, s.consignment_id, s.status as shipment_status, s.provider_payload ->> 'exchange_of' as exchange_of,
      cr.id as courier_id, cr.name as courier_name, cr.provider, cr.api_enabled,
      (select s2.courier_id from public.shipments s2 where s2.order_id = e.order_id order by s2.is_active desc, s2.created_at desc limit 1) as original_courier_id,
      (select coalesce(s2.consignment_id, s2.tracking_number) from public.shipments s2 where s2.order_id = e.order_id
       order by s2.is_active desc, s2.created_at desc limit 1) as original_consignment,
      case when e.received_at is not null then 'RECEIVED'
           when xo.status in ('CANCELLED', 'REJECTED_FRAUD', 'FAILED_DELIVERY', 'RETURNING', 'RETURNED', 'LOST') then 'CANCELLED'
           when xo.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then 'TO_RECEIVE'
           -- Booked: its own tracking number, or made as Pathao's exchange on the original consignment.
           when coalesce(nullif(s.tracking_number, ''), nullif(s.consignment_id, ''), s.provider_payload ->> 'exchange_of') is not null then 'ON_THE_WAY'
           else 'TO_BOOK' end as state
    from public.order_exchanges e
    join public.orders o on o.id = e.order_id
    join public.orders xo on xo.id = e.exchange_order_id
    left join public.shipments s on s.order_id = xo.id and s.is_active
    left join public.couriers cr on cr.id = s.courier_id
    where v_q is null
       or o.order_number ilike v_like or xo.order_number ilike v_like or xo.customer_name ilike v_like
       or s.tracking_number ilike v_like or s.consignment_id ilike v_like
       or (length(v_digits) >= 4 and regexp_replace(xo.customer_phone, '\D', '', 'g') like '%' || v_digits || '%')
  ),
  picked as (
    select * from x
    where v_state = 'ALL' or x.state = v_state or (v_state = 'OPEN' and x.state in ('TO_BOOK', 'ON_THE_WAY', 'TO_RECEIVE'))
  )
  select jsonb_build_object(
    'counts', (select jsonb_build_object(
        'OPEN', count(*) filter (where state in ('TO_BOOK', 'ON_THE_WAY', 'TO_RECEIVE')),
        'TO_BOOK', count(*) filter (where state = 'TO_BOOK'),
        'ON_THE_WAY', count(*) filter (where state = 'ON_THE_WAY'),
        'TO_RECEIVE', count(*) filter (where state = 'TO_RECEIVE'),
        'RECEIVED', count(*) filter (where state = 'RECEIVED'),
        'CANCELLED', count(*) filter (where state = 'CANCELLED'),
        'ALL', count(*)) from x),
    'total', (select count(*) from picked),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', y.id, 'created_at', y.created_at, 'state', y.state,
        'order_id', y.order_id, 'order_number', y.order_number,
        'exchange_order_id', y.exchange_order_id, 'exchange_number', y.exchange_number, 'exchange_status', y.exchange_status,
        'customer_name', y.customer_name, 'customer_phone', y.customer_phone, 'district', y.shipping_district,
        'items_back', y.items_back,
        'items_out', coalesce((select jsonb_agg(jsonb_build_object(
            'name', i.product_name || coalesce(' · ' || nullif(i.variant_title, ''), ''), 'quantity', i.quantity) order by i.created_at, i.id)
          from public.order_items i where i.order_id = y.exchange_order_id), '[]'::jsonb),
        'collect', y.cod_amount, 'refund_due', y.refund_due, 'courier_note', y.courier_note,
        'courier', case when y.courier_id is null then null else jsonb_build_object(
            'id', y.courier_id, 'name', y.courier_name, 'provider', y.provider, 'api_enabled', y.api_enabled) end,
        'original_courier_id', y.original_courier_id, 'original_consignment', y.original_consignment, 'exchange_of', y.exchange_of,
        'tracking_number', coalesce(nullif(y.tracking_number, ''), nullif(y.consignment_id, '')), 'shipment_status', y.shipment_status,
        'received_at', y.received_at, 'received_items', y.received_items)
      order by y.created_at desc, y.id)
      from (select * from picked order by created_at desc, id limit v_limit offset v_offset) y), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

-- 2. Pathao's messages about an exchange reach the exchange order -----------------------------------------------

select pg_temp.patch_many('public._process_courier_webhook(uuid)', array[
  $a$  v_note text; v_collected boolean := false;$a$,
  $b$  v_note text; v_collected boolean := false; v_x public.shipments;$b$,
  $a$  v_prev := v_ship.status;$a$,
  $b$  if e.provider = 'pathao' and v_ship.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then select s2.* into v_x from public.shipments s2 where s2.is_active and s2.courier_id = v_ship.courier_id and s2.order_id <> v_ship.order_id and s2.provider_payload ->> 'exchange_of' in (v_ship.consignment_id, v_ship.tracking_number) and s2.status not in ('DELIVERED', 'PARTIALLY_DELIVERED', 'RETURNED', 'CANCELLED') order by s2.created_at desc limit 1; if found and (e.consignment_id is distinct from coalesce(v_ship.consignment_id, v_ship.tracking_number) or e.event_type ilike '%exchang%' or e.provider_status ilike '%exchang%') then if v_x.consignment_id is null and e.consignment_id is not null and e.consignment_id is distinct from coalesce(v_ship.consignment_id, v_ship.tracking_number) then update public.shipments set consignment_id = e.consignment_id, tracking_number = coalesce(tracking_number, e.consignment_id) where id = v_x.id returning * into v_x; end if; v_ship := v_x; end if; end if; v_prev := v_ship.status;$b$]);

revoke all on function public.list_order_exchanges(jsonb) from public, anon;
grant execute on function public.list_order_exchanges(jsonb) to authenticated, service_role;

select public._tenancy_own_functions();
