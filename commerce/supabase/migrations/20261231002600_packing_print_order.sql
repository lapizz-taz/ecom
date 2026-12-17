-- SQL 38 (16 Dec 2026, the owner's ask): packing follows the way the labels were printed, and packing by scanning.
--
--   Labels are printed in an order chosen at print time: as listed, by SKU or by product (the browser sorts them).
--   mark_labels_printed now keeps each order's place in that print run (orders.label_batch_at, label_batch_pos,
--   label_batch_size, label_batch_sort), and packing_queue lists printed orders in that same serial (the oldest print
--   run first, label 1, 2, 3 …), then orders with no label yet by approval time. Each order carries its serial
--   ("Label 3 of 40, printed 14:20, by SKU").
--   packing_find(code): the order a scanned label or parcel barcode belongs to (order number, web number, tracking
--   number or consignment id), and whether it can be packed now; nothing is changed.
--
-- Safe to run again; run after SQL 37.

alter table public.orders add column if not exists label_batch_at timestamptz;
alter table public.orders add column if not exists label_batch_pos int;
alter table public.orders add column if not exists label_batch_size int;
alter table public.orders add column if not exists label_batch_sort text;

-- The old two-argument version is replaced by one with the print order (calls with two arguments still work).
drop function if exists public.mark_labels_printed(uuid[], text);

create or replace function public.mark_labels_printed(p_order_ids uuid[], p_format text default null, p_sort text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders;
  v_first int := 0;
  v_reprint int := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_sort text := case when upper(p_sort) in ('LISTED', 'SKU', 'PRODUCT') then upper(p_sort) else 'LISTED' end;
  v_at timestamptz := clock_timestamp();
  v_size int;
  v_pos int := 0;
begin
  perform public.require_permission('orders.fulfill');
  if coalesce(array_length(p_order_ids, 1), 0) = 0 then
    raise exception 'VALIDATION: choose at least one order' using errcode = '22023';
  end if;
  if array_length(p_order_ids, 1) > 500 then
    raise exception 'VALIDATION: print at most 500 labels at a time' using errcode = '22023';
  end if;
  select count(distinct o.id) into v_size from public.orders o
  where o.id = any(p_order_ids) and o.status not in ('CANCELLED', 'REJECTED_FRAUD');

  -- In the order the labels came out of the printer (the order of p_order_ids).
  for v_order in
    select o.* from unnest(p_order_ids) with ordinality as a(id, n) join public.orders o on o.id = a.id
    where a.n = (select min(b.n) from unnest(p_order_ids) with ordinality as b(id, n) where b.id = a.id)
    order by a.n for update of o
  loop
    if v_order.status in ('CANCELLED', 'REJECTED_FRAUD') then
      v_skipped := v_skipped || jsonb_build_object('order_number', v_order.order_number, 'reason', 'cancelled');
      continue;
    end if;
    v_pos := v_pos + 1;
    update public.orders set
      label_printed_at = coalesce(label_printed_at, now()),
      label_last_printed_at = now(),
      label_printed_by = auth.uid(),
      label_print_count = label_print_count + 1,
      label_batch_at = v_at, label_batch_pos = v_pos, label_batch_size = v_size, label_batch_sort = v_sort
    where id = v_order.id;
    if v_order.label_printed_at is null then
      v_first := v_first + 1;
      perform public._order_log(v_order.id, 'LABEL_PRINTED', 'Shipping label printed', null, null,
        jsonb_build_object('format', p_format, 'sort', v_sort, 'serial', v_pos, 'of', v_size));
    else
      v_reprint := v_reprint + 1;
      perform public._order_log(v_order.id, 'LABEL_REPRINTED',
        format('Shipping label reprinted (print #%s)', v_order.label_print_count + 1), null, null,
        jsonb_build_object('format', p_format, 'print_count', v_order.label_print_count + 1, 'sort', v_sort, 'serial', v_pos, 'of', v_size));
    end if;
  end loop;

  perform public.log_audit('order.labels_printed', 'order', null, null, null,
    jsonb_build_object('order_ids', to_jsonb(p_order_ids), 'printed', v_first, 'reprinted', v_reprint, 'format', p_format, 'sort', v_sort));
  return jsonb_build_object('printed', v_first, 'reprinted', v_reprint, 'skipped', v_skipped);
end;
$$;

-- Orders to pack: printed ones in the serial their labels came out in (oldest print run first), then the rest.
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
  select coalesce(jsonb_agg(x.j order by x.unprinted, x.batch_at, x.pos, x.at, x.num), '[]'::jsonb) into v_out from (
    select (o.label_batch_at is null) as unprinted, o.label_batch_at as batch_at, o.label_batch_pos as pos,
      coalesce(o.confirmed_at, o.created_at) as at, o.order_number as num, jsonb_build_object(
      'id', o.id, 'order_number', o.order_number, 'status', o.status, 'customer_name', o.customer_name,
      'district', o.shipping_district, 'total', o.total_amount, 'cod', o.cod_amount, 'note', o.customer_note,
      'confirmed_at', o.confirmed_at, 'label_printed', o.label_printed_at is not null,
      'serial', case when o.label_batch_at is not null then jsonb_build_object(
                 'pos', o.label_batch_pos, 'of', o.label_batch_size, 'at', o.label_batch_at, 'sort', o.label_batch_sort) end,
      'courier', (select c.name from public.shipments s join public.couriers c on c.id = s.courier_id where s.order_id = o.id and s.is_active limit 1),
      'packing', (select jsonb_build_object('user_id', p.user_id, 'name', p.user_name, 'mine', p.user_id = auth.uid(), 'since', p.started_at)
                  from public.order_packing p where p.order_id = o.id and p.started_at > now() - interval '15 minutes'),
      'items', (select coalesce(jsonb_agg(jsonb_build_object(
                   'id', oi.id, 'name', oi.product_name, 'variant', oi.variant_title, 'sku', oi.sku, 'quantity', oi.quantity,
                   'barcode', (select v.barcode from public.product_variants v where v.id = oi.variant_id),
                   'image', public._line_picture(oi.image_url, oi.product_id, oi.variant_id),
                   'location', case when oi.product_id is not null then public._product_location_json(oi.product_id, oi.variant_id) end)
                 order by oi.created_at, oi.id), '[]'::jsonb)
               from public.order_items oi where oi.order_id = o.id)) as j
    from public.orders o
    where o.status in ('CONFIRMED', 'PROCESSING', 'PACKING')
    order by (o.label_batch_at is null), o.label_batch_at, o.label_batch_pos, coalesce(o.confirmed_at, o.created_at), o.order_number
    limit greatest(1, least(coalesce(p_limit, 60), 150))
  ) x;
  return jsonb_build_object('orders', v_out,
    'waiting', (select count(*) from public.orders where status in ('CONFIRMED', 'PROCESSING', 'PACKING')),
    'label_first', public.setting_bool('fulfillment', array['require_label_before_rts'], false));
end;
$$;

-- A scanned label or parcel barcode: which order it is, and whether it can be packed now. Read only.
create or replace function public.packing_find(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  v_order public.orders;
begin
  perform public.require_permission('orders.fulfill');
  if length(v_code) < 3 or length(v_code) > 64 then
    return jsonb_build_object('result', 'NOT_FOUND', 'code', v_code);
  end if;
  select * into v_order from public.orders where v_code in (upper(order_number), upper(web_number))
  order by upper(order_number) = v_code desc limit 1;
  if not found then
    select o.* into v_order from public.shipments s join public.orders o on o.id = s.order_id
    where s.is_active and (upper(s.tracking_number) = v_code or upper(s.consignment_id) = v_code) limit 1;
  end if;
  if v_order.id is null then
    return jsonb_build_object('result', 'NOT_FOUND', 'code', v_code);
  end if;
  return jsonb_build_object('result', case when v_order.status in ('CONFIRMED', 'PROCESSING', 'PACKING') then 'PACK' else 'NOT_PACKABLE' end,
    'code', v_code, 'order_id', v_order.id, 'order_number', v_order.order_number, 'status', v_order.status);
end;
$$;

revoke all on function public.mark_labels_printed(uuid[], text, text), public.packing_find(text) from public, anon;
grant execute on function public.mark_labels_printed(uuid[], text, text), public.packing_find(text) to authenticated, service_role;

select public._tenancy_own_functions();
