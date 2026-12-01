-- =============================================================================
-- Approved Orders → Exchange, and the COD wallet for couriers without a payout API (1 Dec 2026).
--
--   * list_order_exchanges(): every exchange with where it stands: to book, on its way (booked), to receive
--     (the rider swapped the items, what came back is on its way to you), received, or not done (the
--     exchange parcel was cancelled or came back). Counts per state, a search, pages.
--   * RedX, Carrybee and any courier added by hand have no payments API or "paid" message: their
--     statements, uploaded under Courier invoices, are their payouts in the COD wallet (transactions, next
--     and last payout, what they still owe), each with its parcel-by-parcel check. A statement not marked
--     paid yet is "Ready, not paid yet".
-- New: list_order_exchanges(), _cod_wallet_statements(). Changed in place: cod_wallet_payouts(),
-- cod_wallet_overview(), cod_wallet_payout_lines(). Safe to re-run.
-- =============================================================================

create or replace function pg_temp.patch_fn(p_fn text, p_from text, p_to text)
returns void
language plpgsql as $$
declare
  v_old text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  v_hits int;
begin
  if position(p_to in v_old) > 0 then
    return; -- already patched
  end if;
  v_hits := (length(v_old) - length(replace(v_old, p_from, ''))) / length(p_from);
  if v_hits <> 1 then
    raise exception 'exchange tab: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Several changes to one function at once (the first change's new text marks it done).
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
      raise exception 'exchange tab: % has changed (% matches for "%")', p_fn, v_hits, left(p_pairs[2 * i - 1], 60);
    end if;
    v_def := replace(v_def, p_pairs[2 * i - 1], p_pairs[2 * i]);
  end loop;
  execute v_def;
end $$;

-- 1. The Exchange tab ---------------------------------------------------------------------------------------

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
      s.tracking_number, s.consignment_id, s.status as shipment_status,
      cr.id as courier_id, cr.name as courier_name, cr.provider, cr.api_enabled,
      (select s2.courier_id from public.shipments s2 where s2.order_id = e.order_id order by s2.is_active desc, s2.created_at desc limit 1) as original_courier_id,
      case when e.received_at is not null then 'RECEIVED'
           when xo.status in ('CANCELLED', 'REJECTED_FRAUD', 'FAILED_DELIVERY', 'RETURNING', 'RETURNED', 'LOST') then 'CANCELLED'
           when xo.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then 'TO_RECEIVE'
           when coalesce(nullif(s.tracking_number, ''), nullif(s.consignment_id, '')) is not null then 'ON_THE_WAY'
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
        'original_courier_id', y.original_courier_id,
        'tracking_number', coalesce(nullif(y.tracking_number, ''), nullif(y.consignment_id, '')), 'shipment_status', y.shipment_status,
        'received_at', y.received_at, 'received_items', y.received_items)
      order by y.created_at desc, y.id)
      from (select * from picked order by created_at desc, id limit v_limit offset v_offset) y), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

-- Approved Orders → Exchange (a tab after Pre-order): the exchange parcels, in the order list.
select pg_temp.patch_fn('public.admin_search_orders(jsonb,text,text,integer,integer)',
  $a$      and (not coalesce((p_filters ->> 'has_due')::boolean, false) or o.cod_amount > 0)$a$,
  $b$      and (not coalesce((p_filters ->> 'has_due')::boolean, false) or o.cod_amount > 0) and (not coalesce((p_filters ->> 'exchange')::boolean, false) or o.exchange_of is not null)$b$);

-- 2. Uploaded statements: the payouts of couriers without a payments API --------------------------------------

-- A statement uploaded by hand (Courier invoices) for a courier whose payouts Fullfilio does not read itself
-- (RedX, Carrybee, any courier added by hand). Steadfast's and Pathao's payouts come from the courier.
create or replace function public._cod_wallet_statements()
returns table (id uuid, courier_id uuid, courier_name text, provider text, external_id text, status text, day date,
  ready_at timestamptz, paid_at timestamptz, parcels int, cod_collected numeric, fees numeric, amount numeric,
  difference numeric, matched int, mismatched int, unmatched int, duplicates int, created_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select ci.id, ci.courier_id, cr.name, cr.provider, coalesce(nullif(trim(ci.invoice_number), ''), 'Statement'),
    case when ci.status = 'PAID' then 'PAID' else 'READY' end,
    coalesce((ci.paid_at at time zone public.store_timezone())::date, ci.invoice_date, (ci.created_at at time zone public.store_timezone())::date),
    ci.created_at, ci.paid_at, ci.line_count, ci.cod_collected,
    ci.delivery_fees + ci.return_fees + ci.cod_fees + ci.other_fees,
    case when ci.status = 'PAID' and ci.amount_paid > 0 then ci.amount_paid else ci.payout_reported end,
    coalesce(ci.difference, 0), ci.matched_count, ci.mismatch_count, ci.unmatched_count, ci.duplicate_count, ci.created_at
  from public.courier_invoices ci join public.couriers cr on cr.id = ci.courier_id
  where cr.provider not in ('steadfast', 'pathao')
    and not exists (select 1 from public.courier_payout_parcels pp where pp.invoice_id = ci.id)
$$;

-- Transactions: the statements next to the payouts (a statement not paid yet is listed for 45 days whatever the dates).
select pg_temp.patch_fn('public.cod_wallet_payouts(date,date)',
  $a$  return jsonb_build_object($a$,
  $b$  v_rows := (select coalesce(jsonb_agg(t.j order by t.j ->> 'day' desc, t.kind, t.ord), '[]'::jsonb) from (select x.j, 1 as kind, x.ord from jsonb_array_elements(v_rows) with ordinality as x(j, ord) union all select jsonb_build_object('id', s.id, 'courier_id', s.courier_id, 'courier', s.courier_name, 'provider', s.provider, 'external_id', s.external_id, 'status', s.status, 'day', s.day, 'ready_at', s.ready_at, 'paid_at', s.paid_at, 'method', null, 'parcels', s.parcels, 'cod_collected', s.cod_collected, 'fees', s.fees, 'amount', s.amount, 'checked', true, 'stated', true, 'difference', s.difference, 'matched', s.matched, 'mismatched', s.mismatched, 'unmatched', s.unmatched, 'duplicates', s.duplicates, 'invoice_id', s.id, 'waiting', false, 'error', null, 'kind', 'STATEMENT'), 2, row_number() over (order by s.created_at desc) from public._cod_wallet_statements() s where (s.status = 'READY' and s.created_at > now() - interval '45 days') or ((p_from is null or s.day >= p_from) and (p_to is null or s.day <= p_to))) t); return jsonb_build_object($b$);

-- A statement's parcels, opened from the transactions.
select pg_temp.patch_fn('public.cod_wallet_payout_lines(uuid)',
  $a$      where l.invoice_id in (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p_payout_id)$a$,
  $b$      where l.invoice_id in (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p_payout_id union all select st.id from public._cod_wallet_statements() st where st.id = p_payout_id)$b$);

-- The wallet: a statement courier's next payout (a statement not paid yet), its last one, and what it owes since
-- the oldest parcel on its last paid statement.
-- All in one go: each change alone would leave the function half written.
select pg_temp.patch_many('public.cod_wallet_overview()', array[
  $a$                            order by p.paid_at desc nulls last limit 1)), now() - interval '14 days') as since$a$,
  $b$                            order by p.paid_at desc nulls last limit 1)), (select min(s.delivered_at) from public.courier_invoice_lines l join public.shipments s on s.id = l.shipment_id where l.invoice_id = (select st.id from public._cod_wallet_statements() st where st.courier_id = c.id and st.status = 'PAID' order by st.day desc, st.created_at desc limit 1)), now() - interval '14 days') as since$b$,
  $a$      (select jsonb_build_object('amount', coalesce(p.amount, p.cod_collected - p.fees), 'at', p.ready_at, 'method', p.method,$a$,
  $b$      coalesce((select jsonb_build_object('amount', coalesce(p.amount, p.cod_collected - p.fees), 'at', p.ready_at, 'method', p.method,$b$,
  $a$       from public.courier_payouts p where p.courier_id = c.id and p.status = 'READY' order by p.ready_at desc nulls last limit 1) as ready,$a$,
  $b$       from public.courier_payouts p where p.courier_id = c.id and p.status = 'READY' order by p.ready_at desc nulls last limit 1), (select jsonb_build_object('amount', st.amount, 'at', st.ready_at, 'method', null, 'external_id', st.external_id, 'parcels', st.parcels, 'status', 'READY') from public._cod_wallet_statements() st where st.courier_id = c.id and st.status = 'READY' and st.created_at > now() - interval '45 days' order by st.created_at desc limit 1)) as ready,$b$,
  $a$      (select jsonb_build_object('amount', coalesce(p.amount, (select sum(ci.payout_reported) from public.courier_invoices ci$a$,
  $b$      coalesce((select jsonb_build_object('amount', coalesce(p.amount, (select sum(ci.payout_reported) from public.courier_invoices ci$b$,
  $a$       from public.courier_payouts p where p.courier_id = c.id and p.status = 'PAID' order by p.paid_at desc nulls last limit 1) as last_payout,$a$,
  $b$       from public.courier_payouts p where p.courier_id = c.id and p.status = 'PAID' order by p.paid_at desc nulls last limit 1), (select jsonb_build_object('amount', st.amount, 'paid_at', coalesce(st.paid_at, st.day::timestamptz), 'external_id', st.external_id, 'parcels', st.parcels, 'method', null) from public._cod_wallet_statements() st where st.courier_id = c.id and st.status = 'PAID' order by st.day desc, st.created_at desc limit 1)) as last_payout,$b$,
  $a$  v_last jsonb;$a$,
  $b$  v_last jsonb; v_st jsonb;$b$,
  $a$  return jsonb_build_object($a$,
  $b$  select jsonb_build_object('courier', st.courier_name, 'provider', st.provider, 'external_id', st.external_id, 'paid_at', coalesce(st.paid_at, st.day::timestamptz), 'amount', st.amount, 'difference', st.difference, 'issues', st.mismatched + st.unmatched, 'checked', true, 'stated', true) into v_st from public._cod_wallet_statements() st where st.status = 'PAID' order by st.day desc, st.created_at desc limit 1; if v_st is not null and (v_last is null or (v_st ->> 'paid_at')::timestamptz > coalesce((v_last ->> 'paid_at')::timestamptz, '-infinity'::timestamptz)) then v_last := v_st; end if; return jsonb_build_object($b$]);

-- 3. Who may call what ----------------------------------------------------------------------------------------

revoke all on function public._cod_wallet_statements() from public, anon, authenticated;
-- The exchange an order replaces (added on 1 Dec 2026) is readable by staff like every other order column.
grant select (exchange_of) on public.orders to authenticated;
revoke all on function public.list_order_exchanges(jsonb) from public, anon;
grant execute on function public.list_order_exchanges(jsonb) to authenticated, service_role;

select public._tenancy_own_functions();
