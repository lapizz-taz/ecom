-- =============================================================================
-- COD wallet: Pathao's own invoices (2 Dec 2026).
--
-- Seen on Atheron's wallet: "Couriers owe you ৳5,674 (Pathao, 3 parcels)" and "Last payout −৳40", while
-- Pathao's own Invoices page showed every invoice paid and its last one ৳9.60. Pathao's "paid" message names
-- the invoice and the parcel but no amounts, so each payout was worked out from Fullfilio's own estimate of the
-- fees (the collected cash was right: ৳41,306 on both sides; the fees were not, Pathao also takes a COD fee and
-- charges no return fee on a return the customer paid for), and what Pathao owes was worked out from parcels
-- marked delivered here, two of them by hand with no word from Pathao.
--   * The courier function now reads Pathao's merchant panel every 30 minutes (as it does Steadfast's
--     payments): each invoice with its parcels and Pathao's own figures (cash collected, delivery fee, COD
--     fee, additional charges less discounts, what it paid out), and what Pathao has not paid yet: its invoices
--     not paid, payments in review and finished parcels on no invoice yet.
--   * A payout recorded from those figures is stated by the courier. A payout made earlier from the "paid"
--     message takes them: the statement Fullfilio made from it is put right (each parcel's figures, the amount
--     paid), the courier charges on the orders become Pathao's (so their profit is exact), and cash a customer
--     paid at the door on a returned parcel is recorded as paid.
--   * An exchange Pathao made on a delivered parcel's consignment is its own line, matched to the exchange order.
--   * Couriers owe you: Pathao's own count. Parcels marked delivered here that are on none of Pathao's lists
--     are listed under "Check these" (marked by hand, or Pathao has not confirmed them).
-- New: courier_wallets.pending/pending_at, _restate_courier_payout(), _apply_stated_charges().
-- Replaced: cod_wallet_balance_save() (takes the parcels owed), cod_wallet_record_payout(), cod_wallet_overview().
-- Changed in place: _bill_courier_payout(). Safe to re-run.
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
    raise exception 'pathao invoices: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- 1. What the courier has not paid yet ------------------------------------------------------------------------

-- The parcels it owes for, as the courier lists them: [{consignment_id, order_ref, stage, amount}].
alter table public.courier_wallets add column if not exists pending jsonb;
alter table public.courier_wallets add column if not exists pending_at timestamptz;

drop function if exists public.cod_wallet_balance_save(uuid, numeric, text);
create or replace function public.cod_wallet_balance_save(p_courier_id uuid, p_balance numeric, p_error text default null,
  p_pending jsonb default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  insert into public.courier_wallets (courier_id, merchant_id, balance, balance_at, synced_at, last_error, pending, pending_at)
  select c.id, c.merchant_id, p_balance, case when p_balance is not null then now() end, now(), left(nullif(trim(p_error), ''), 300),
         case when jsonb_typeof(p_pending) = 'array' then p_pending end, case when jsonb_typeof(p_pending) = 'array' then now() end
  from public.couriers c where c.id = p_courier_id
  on conflict (courier_id) do update set
    balance = coalesce(excluded.balance, public.courier_wallets.balance),
    balance_at = coalesce(excluded.balance_at, public.courier_wallets.balance_at),
    pending = coalesce(excluded.pending, public.courier_wallets.pending),
    pending_at = coalesce(excluded.pending_at, public.courier_wallets.pending_at),
    synced_at = now(), last_error = excluded.last_error;
end;
$$;

-- 2. A statement Fullfilio made takes the courier's own figures --------------------------------------------------

-- The statements made from a payout by Fullfilio (not one uploaded by hand under the same number) take the
-- figures the courier now gives for each parcel; each is added up again and pays what the courier paid.
create or replace function public._restate_courier_payout(p_payout_id uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_n int := 0;
  v_cod numeric; v_del numeric; v_ret numeric; v_codfee numeric; v_other numeric;
  v_exp_cod numeric;
  v_issues text[];
begin
  for r in
    select l.id as line_id, l.match_status, l.issues, l.expected_cod, l.expected_delivery_fee, l.expected_return_fee,
      l.expected_cod_fee, pp.courier_status, pp.cod_collected, pp.delivery_fee, pp.return_fee, pp.cod_fee, pp.other_fee, pp.payout,
      s.status as ship_status, s.collected_amount, o.status as order_status, o.total_amount, o.delivery_charge
    from public.courier_payout_parcels pp
    join public.courier_invoices ci on ci.id = pp.invoice_id and ci.file_path is null and ci.notes like '%recorded by Fullfilio from the courier%'
    join public.courier_invoice_lines l on l.invoice_id = pp.invoice_id
      and (l.shipment_id = pp.shipment_id or (pp.shipment_id is null and l.shipment_id is null
           and coalesce(l.consignment_id, l.order_ref) = coalesce(pp.consignment_id, pp.order_ref)))
    left join public.shipments s on s.id = l.shipment_id
    left join public.orders o on o.id = l.order_id
    where pp.payout_id = p_payout_id
      and coalesce(pp.cod_collected, pp.delivery_fee, pp.return_fee, pp.cod_fee, pp.other_fee, pp.payout) is not null
  loop
    v_cod := coalesce(r.cod_collected, 0);
    v_del := coalesce(r.delivery_fee, 0);
    v_ret := coalesce(r.return_fee, 0);
    v_codfee := coalesce(r.cod_fee, 0);
    v_other := coalesce(r.other_fee, 0);
    v_exp_cod := r.expected_cod;
    -- A returned parcel the customer paid for at the door (the delivery charge): that cash was expected.
    if r.ship_status in ('FAILED', 'RETURNING', 'RETURNED') or r.order_status in ('FAILED_DELIVERY', 'RETURNING', 'RETURNED') then
      v_exp_cod := coalesce(case when r.collected_amount > 0 and r.collected_amount < r.total_amount then r.collected_amount end,
                            case when v_cod > 0 and v_cod <= r.delivery_charge then v_cod end, 0);
    end if;
    v_issues := r.issues;
    if r.match_status in ('MATCHED', 'MISMATCH') then
      v_issues := array(select i from unnest(r.issues) i
                        where i !~ '^(Collected|Delivery fee|Return charge|COD fee|Other fee|Courier fees) ');
      if v_exp_cod is not null and abs(v_cod - v_exp_cod) >= 1 then
        v_issues := v_issues || format('Collected %s, expected %s', v_cod, v_exp_cod);
      end if;
      -- Couriers split a return's charge between delivery and return differently: the two together are checked.
      if r.expected_delivery_fee is not null
         and abs((v_del + v_ret) - (r.expected_delivery_fee + coalesce(r.expected_return_fee, 0))) >= 1 then
        v_issues := v_issues || format('Courier fees %s, expected %s', v_del + v_ret, r.expected_delivery_fee + coalesce(r.expected_return_fee, 0));
      end if;
      if r.expected_cod_fee is not null and abs(v_codfee - r.expected_cod_fee) >= 1 then
        v_issues := v_issues || format('COD fee %s, expected %s', v_codfee, r.expected_cod_fee);
      end if;
      if v_other >= 1 then
        v_issues := v_issues || format('Other fee %s', v_other);
      end if;
    end if;
    update public.courier_invoice_lines set
      courier_status = coalesce(left(r.courier_status, 60), courier_status),
      cod_collected = v_cod, delivery_fee = v_del, return_fee = v_ret, cod_fee = v_codfee, other_fee = nullif(v_other, 0),
      payout = r.payout, expected_cod = v_exp_cod, issues = v_issues,
      match_status = case when match_status in ('MATCHED', 'MISMATCH')
                          then case when cardinality(v_issues) = 0 then 'MATCHED' else 'MISMATCH' end else match_status end
    where id = r.line_id;
    v_n := v_n + 1;
  end loop;

  for r in
    select distinct ci.id, ci.status from public.courier_payout_parcels pp
    join public.courier_invoices ci on ci.id = pp.invoice_id and ci.file_path is null and ci.notes like '%recorded by Fullfilio from the courier%'
    where pp.payout_id = p_payout_id
  loop
    perform public._courier_invoice_recount(r.id, true);
    -- Cash the courier now says it collected (a return paid for at the door) is paid with the statement.
    if r.status = 'PAID' then
      perform public._settle_invoice_cod(r.id);
    end if;
  end loop;
  return v_n;
end;
$$;

-- A paid payout the courier stated: the courier charges on each of its orders become the courier's own, added
-- up over every stated payout the parcel was on (Pathao bills a partly delivered or returned parcel twice).
create or replace function public._apply_stated_charges(p_payout_id uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.courier_payouts;
  r record;
  v_n int := 0;
  v_inv uuid;
  v_date date;
  v_label text;
begin
  select * into v from public.courier_payouts where id = p_payout_id;
  if not found or v.status <> 'PAID' or v.amount is null then
    return 0;
  end if;
  v_inv := (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p_payout_id and pp.invoice_id is not null limit 1);
  v_date := (coalesce(v.paid_at, now()) at time zone public.store_timezone())::date;
  v_label := initcap(v.provider) || ' payout ' || v.external_id;
  for r in
    select pp.shipment_id,
      sum(coalesce(pp.delivery_fee, 0)) as del, sum(coalesce(pp.return_fee, 0)) as ret,
      sum(coalesce(pp.cod_fee, 0)) as codfee, sum(coalesce(pp.other_fee, 0)) as other
    from public.courier_payout_parcels pp join public.courier_payouts p on p.id = pp.payout_id
    where p.status = 'PAID' and p.amount is not null and p.courier_id = v.courier_id
      and pp.shipment_id in (select x.shipment_id from public.courier_payout_parcels x where x.payout_id = p_payout_id and x.shipment_id is not null
                             and coalesce(x.cod_collected, x.delivery_fee, x.return_fee, x.cod_fee, x.other_fee) is not null)
      and coalesce(pp.cod_collected, pp.delivery_fee, pp.return_fee, pp.cod_fee, pp.other_fee) is not null
    group by pp.shipment_id
  loop
    -- A discount larger than the other charges comes off the delivery fee.
    perform public._set_shipment_charge(r.shipment_id, 'DELIVERY', greatest(r.del + least(r.other, 0), 0), 'INVOICE',
      format('courier_stated:%s:delivery:%s:%s', r.shipment_id, p_payout_id, greatest(r.del + least(r.other, 0), 0)), 'Delivery fee on ' || v_label, v_inv, v_date);
    perform public._set_shipment_charge(r.shipment_id, 'RETURN', r.ret, 'INVOICE',
      format('courier_stated:%s:return:%s:%s', r.shipment_id, p_payout_id, r.ret), 'Return charge on ' || v_label, v_inv, v_date);
    perform public._set_shipment_charge(r.shipment_id, 'COD_FEE', r.codfee, 'INVOICE',
      format('courier_stated:%s:cod_fee:%s:%s', r.shipment_id, p_payout_id, r.codfee), 'COD fee on ' || v_label, v_inv, v_date);
    perform public._set_shipment_charge(r.shipment_id, 'OTHER', greatest(r.other, 0), 'INVOICE',
      format('courier_stated:%s:other:%s:%s', r.shipment_id, p_payout_id, greatest(r.other, 0)), 'Other courier fee on ' || v_label, v_inv, v_date);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- 3. Recording a payout ------------------------------------------------------------------------------------------

-- A payout read from the courier (Steadfast's payments API, Pathao's merchant panel), with its parcels when the
-- courier lists them.
--   p: {external_id, status ('READY'|'PAID'), amount, method, ready_at, paid_at, payload,
--       parcels: [{consignment_id, order_ref, courier_status, cod_collected, delivery_fee, return_fee, cod_fee, other_fee, payout}]}
-- A parcel already on the payout (Pathao's "paid" message) takes the courier's figures, and so does the
-- statement made from it.
-- The same consignment twice on one invoice (an exchange Pathao does not label "Exchange"): the second is the exchange
-- made on it, if there is one, else its own line; it never overwrites the first.
create or replace function public.cod_wallet_record_payout(p_courier_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_courier public.couriers;
  v_id uuid;
  v_status text := case when upper(coalesce(p ->> 'status', '')) = 'PAID' or nullif(p ->> 'paid_at', '') is not null then 'PAID' else 'READY' end;
  v_line jsonb;
  v_key text;
  v_cons text;
  v_ref text;
  v_exchange boolean;
  v_ship uuid;
  v_new int := 0;
  v_figures boolean := false;
  v_inserted boolean;
  v_inv uuid;
  v_restated int := 0; v_seen text[] := '{}';
  r record;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_courier from public.couriers where id = p_courier_id;
  if not found then
    raise exception 'NOT_FOUND: courier not found' using errcode = 'P0002';
  end if;
  if nullif(trim(p ->> 'external_id'), '') is null then
    raise exception 'VALIDATION: the payout has no number' using errcode = '22023';
  end if;
  insert into public.courier_payouts (merchant_id, courier_id, provider, external_id, status, amount, method, ready_at, paid_at, payload)
  values (v_courier.merchant_id, v_courier.id, v_courier.provider, left(trim(p ->> 'external_id'), 80), v_status,
          nullif(p ->> 'amount', '')::numeric, left(nullif(trim(p ->> 'method'), ''), 60),
          nullif(p ->> 'ready_at', '')::timestamptz, nullif(p ->> 'paid_at', '')::timestamptz, coalesce(p -> 'payload', '{}'::jsonb))
  on conflict (courier_id, external_id) do update set
    status = case when public.courier_payouts.status = 'PAID' then 'PAID' else excluded.status end,
    amount = coalesce(excluded.amount, public.courier_payouts.amount),
    method = coalesce(excluded.method, public.courier_payouts.method),
    ready_at = coalesce(excluded.ready_at, public.courier_payouts.ready_at),
    -- Pathao's "paid" message carries the moment it paid; its invoice list may only give a later date.
    paid_at = case when public.courier_payouts.provider = 'pathao' then coalesce(public.courier_payouts.paid_at, excluded.paid_at)
                   else coalesce(excluded.paid_at, public.courier_payouts.paid_at) end,
    payload = excluded.payload, last_error = null, updated_at = now()
  returning id into v_id;

  if jsonb_typeof(p -> 'parcels') = 'array' then
    for v_line in select value from jsonb_array_elements(p -> 'parcels') limit 5000 loop
      v_cons := nullif(trim(v_line ->> 'consignment_id'), '');
      v_ref := nullif(trim(v_line ->> 'order_ref'), '');
      -- An exchange Pathao made on a delivered parcel's consignment: its own line, for the exchange order.
      v_exchange := coalesce(v_line ->> 'courier_status', '') ~* 'exchang';
      v_key := coalesce(v_cons, v_ref) || case when v_exchange then '/exchange' else '' end;
      continue when v_key is null; if v_key = any(v_seen) then if not v_exchange and v_cons is not null and exists (select 1 from public.shipments s where s.courier_id = v_courier.id and s.provider_payload ->> 'exchange_of' = v_cons) then v_exchange := true; v_key := v_cons || '/exchange'; end if; if v_key = any(v_seen) then v_key := v_key || '/' || (cardinality(v_seen) + 1); end if; end if; v_seen := v_seen || v_key;
      v_ship := null;
      if v_exchange and v_cons is not null then
        select s.id into v_ship from public.shipments s
        where s.courier_id = v_courier.id and s.provider_payload ->> 'exchange_of' = v_cons
        order by s.is_active desc, s.created_at desc limit 1;
      end if;
      if v_ship is null then
        select s.id into v_ship from public.shipments s join public.orders o on o.id = s.order_id
        where s.courier_id = v_courier.id
          and ((v_cons is not null and v_cons in (s.consignment_id, s.tracking_number))
            or (v_ref is not null and upper(v_ref) in (upper(o.order_number), upper(o.web_number))))
        order by (v_cons is not null and v_cons in (s.consignment_id, s.tracking_number)) desc, s.is_active desc, s.created_at desc limit 1;
      end if;
      v_figures := v_figures or coalesce(v_line ->> 'cod_collected', v_line ->> 'delivery_fee', v_line ->> 'return_fee',
                                         v_line ->> 'cod_fee', v_line ->> 'other_fee', v_line ->> 'payout') is not null;
      insert into public.courier_payout_parcels as pp (merchant_id, payout_id, line_key, shipment_id, consignment_id, order_ref,
        courier_status, cod_collected, delivery_fee, return_fee, cod_fee, other_fee, payout)
      values (v_courier.merchant_id, v_id, left(v_key, 120), v_ship, v_cons, v_ref, left(nullif(trim(v_line ->> 'courier_status'), ''), 60),
        nullif(v_line ->> 'cod_collected', '')::numeric, nullif(v_line ->> 'delivery_fee', '')::numeric,
        nullif(v_line ->> 'return_fee', '')::numeric, nullif(v_line ->> 'cod_fee', '')::numeric,
        nullif(v_line ->> 'other_fee', '')::numeric, nullif(v_line ->> 'payout', '')::numeric)
      on conflict (payout_id, line_key) do update set
        shipment_id = coalesce(pp.shipment_id, excluded.shipment_id),
        consignment_id = coalesce(pp.consignment_id, excluded.consignment_id),
        order_ref = coalesce(excluded.order_ref, pp.order_ref),
        courier_status = coalesce(excluded.courier_status, pp.courier_status),
        cod_collected = coalesce(excluded.cod_collected, pp.cod_collected),
        delivery_fee = coalesce(excluded.delivery_fee, pp.delivery_fee),
        return_fee = coalesce(excluded.return_fee, pp.return_fee),
        cod_fee = coalesce(excluded.cod_fee, pp.cod_fee),
        other_fee = coalesce(excluded.other_fee, pp.other_fee),
        payout = coalesce(excluded.payout, pp.payout)
      returning (xmax = 0) into v_inserted;
      if v_inserted then
        v_new := v_new + 1;
      end if;
    end loop;
  end if;

  -- Statements made earlier from this payout (worked out from our records) take the courier's figures.
  if v_figures and nullif(p ->> 'amount', '') is not null then
    v_restated := public._restate_courier_payout(v_id);
  end if;
  v_inv := public._bill_courier_payout(v_id);
  -- Made earlier while it was ready, paid now.
  if v_status = 'PAID' then
    for r in select distinct ci.id from public.courier_invoices ci
             join public.courier_payout_parcels pp on pp.invoice_id = ci.id
             where pp.payout_id = v_id and ci.status <> 'PAID' loop
      perform public.set_courier_invoice_status(r.id, 'PAID', null, greatest((select payout_reported from public.courier_invoices where id = r.id), 0), p ->> 'external_id');
      update public.courier_invoices set paid_at = coalesce(nullif(p ->> 'paid_at', '')::timestamptz, paid_at) where id = r.id;
    end loop;
    if v_figures then
      perform public._apply_stated_charges(v_id);
    end if;
  end if;
  perform public._courier_payout_totals(v_id);
  return jsonb_build_object('payout_id', v_id, 'status', v_status, 'new_parcels', v_new, 'invoice_id', v_inv, 'restated', v_restated);
end;
$$;

-- An exchange line names the exchange order (its own consignment, or none yet): the statement matches it to
-- that order, not to the original parcel whose consignment it was made on.
select pg_temp.patch_fn('public._bill_courier_payout(uuid)',
  $a$      coalesce(pp.consignment_id, s.consignment_id) as consignment_id,$a$,
  $b$      case when s.id is not null and s.provider_payload ->> 'exchange_of' is not null then coalesce(s.consignment_id, s.tracking_number) else coalesce(pp.consignment_id, s.consignment_id) end as consignment_id,$b$);
select pg_temp.patch_fn('public._bill_courier_payout(uuid)',
  $a$      coalesce(pp.order_ref, o.order_number) as order_ref,$a$,
  $b$      case when s.id is not null and s.provider_payload ->> 'exchange_of' is not null then o.order_number else coalesce(pp.order_ref, o.order_number) end as order_ref,$b$);

-- 4. What the wallet shows ---------------------------------------------------------------------------------------

create or replace function public.cod_wallet_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tz text := public.store_timezone();
  v_today date := (now() at time zone public.store_timezone())::date;
  v_couriers jsonb;
  v_last jsonb; v_st jsonb;
begin
  perform public.require_permission('finance.view');

  with c as (
    select cr.id, cr.name, cr.provider, w.balance, w.balance_at, w.synced_at, w.last_error,
      -- The courier's own count, read in the last 6 hours (Steadfast's balance; Pathao's parcels not paid yet).
      w.balance is not null and w.balance_at > now() - interval '6 hours' as fresh,
      case when w.pending_at > now() - interval '6 hours' then w.pending end as pending
    from public.couriers cr left join public.courier_wallets w on w.courier_id = cr.id
    where cr.is_active
  ),
  -- Delivered parcels and what is left of their cash after the courier's fees.
  d as (
    select s.id, s.courier_id, s.delivered_at, s.order_id, o.order_number, coalesce(s.consignment_id, s.tracking_number) as consignment,
      coalesce(s.collected_amount, nullif(s.delivered_amount, 0), o.cod_amount) as cash,
      coalesce((select sum(ch.amount) from public.shipment_charges ch where ch.shipment_id = s.id), 0) as fees,
      s.cod_collected_at is not null or exists (select 1 from public.courier_payout_parcels pp where pp.shipment_id = s.id) as paid,
      -- Marked delivered by hand: the courier never said so.
      not exists (select 1 from public.shipment_events ev where ev.shipment_id = s.id and ev.source in ('API', 'WEBHOOK')
                  and ev.status in ('DELIVERED', 'PARTIALLY_DELIVERED')) as by_hand
    from public.shipments s join public.orders o on o.id = s.order_id
    where s.status in ('DELIVERED', 'PARTIALLY_DELIVERED') and s.delivered_at > now() - interval '120 days'
  ),
  -- Couriers pay in the order parcels were delivered: what was delivered before the oldest parcel of the last
  -- payout was paid with an earlier one. With no payout yet, the last 14 days count.
  cut as (
    select c.id as courier_id, coalesce((
      select min(s.delivered_at) from public.courier_payout_parcels pp join public.shipments s on s.id = pp.shipment_id
      where pp.payout_id = (select p.id from public.courier_payouts p where p.courier_id = c.id and p.status = 'PAID'
                            order by p.paid_at desc nulls last limit 1)),
      (select min(s.delivered_at) from public.courier_invoice_lines l join public.shipments s on s.id = l.shipment_id
       where l.invoice_id = (select st.id from public._cod_wallet_statements() st where st.courier_id = c.id and st.status = 'PAID'
                             order by st.day desc, st.created_at desc limit 1)),
      now() - interval '14 days') as since
    from c
  ),
  unpaid as (
    select d.* from d join cut on cut.courier_id = d.courier_id where not d.paid and d.delivered_at >= cut.since
  ),
  owed as (
    select u.courier_id, sum(u.cash - u.fees) as amount, count(*) as parcels from unpaid u group by u.courier_id
  ),
  -- Delivered here but on none of the courier's lists of parcels it owes for.
  odd as (
    select u.courier_id, jsonb_agg(jsonb_build_object('order_id', u.order_id, 'order_number', u.order_number,
        'consignment', u.consignment, 'delivered_at', u.delivered_at, 'cash', u.cash, 'by_hand', u.by_hand)
      order by u.delivered_at desc) as parcels
    from unpaid u join c on c.id = u.courier_id
    where c.pending is not null
      and not exists (select 1 from jsonb_array_elements(c.pending) x
                      where (u.consignment is not null and x ->> 'consignment_id' = u.consignment)
                         or upper(x ->> 'order_ref') = upper(u.order_number))
    group by u.courier_id
  ),
  way as (
    select s.courier_id, sum(s.cod_amount) as amount, count(*) as parcels
    from public.shipments s
    where s.is_active and s.status in ('PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD')
    group by s.courier_id
  ),
  r0 as (
    select c.id, c.name, c.provider,
      case when c.fresh then c.balance else coalesce(owed.amount, 0) end as owed,
      case when c.fresh then 'COURIER' else 'ESTIMATE' end as owed_source,
      case when c.fresh and c.pending is not null then jsonb_array_length(c.pending) else coalesce(owed.parcels, 0) end as owed_parcels,
      coalesce(way.amount, 0) as on_the_way, coalesce(way.parcels, 0) as on_the_way_count,
      c.synced_at, c.last_error, c.pending is not null as listed, odd.parcels as to_check,
      coalesce((select jsonb_build_object('amount', coalesce(p.amount, p.cod_collected - p.fees), 'at', p.ready_at, 'method', p.method,
                                 'external_id', p.external_id, 'parcels', p.parcel_count, 'status', 'READY')
       from public.courier_payouts p where p.courier_id = c.id and p.status = 'READY' order by p.ready_at desc nulls last limit 1),
       (select jsonb_build_object('amount', st.amount, 'at', st.ready_at, 'method', null, 'external_id', st.external_id, 'parcels', st.parcels, 'status', 'READY')
        from public._cod_wallet_statements() st where st.courier_id = c.id and st.status = 'READY' and st.created_at > now() - interval '45 days'
        order by st.created_at desc limit 1)) as ready,
      coalesce((select jsonb_build_object('amount', coalesce(p.amount, (select sum(ci.payout_reported) from public.courier_invoices ci
                                   where ci.id in (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p.id)),
                                   p.cod_collected - p.fees),
                                 'paid_at', p.paid_at, 'external_id', p.external_id, 'parcels', p.parcel_count, 'method', p.method)
       from public.courier_payouts p where p.courier_id = c.id and p.status = 'PAID' order by p.paid_at desc nulls last limit 1),
       (select jsonb_build_object('amount', st.amount, 'paid_at', coalesce(st.paid_at, st.day::timestamptz), 'external_id', st.external_id, 'parcels', st.parcels, 'method', null)
        from public._cod_wallet_statements() st where st.courier_id = c.id and st.status = 'PAID' order by st.day desc, st.created_at desc limit 1)) as last_payout,
      exists (select 1 from public.shipments s where s.courier_id = c.id and s.created_at > now() - interval '60 days') as active
    from c left join owed on owed.courier_id = c.id left join way on way.courier_id = c.id left join odd on odd.courier_id = c.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'name', r.name, 'provider', r.provider,
      'owed', round(r.owed, 2), 'owed_source', r.owed_source, 'owed_parcels', r.owed_parcels,
      'on_the_way', r.on_the_way, 'on_the_way_count', r.on_the_way_count,
      'next_payout', coalesce(r.ready, case when r.owed_parcels > 0 and r.owed > 0 and r.provider <> 'steadfast' then jsonb_build_object(
          'amount', round(r.owed, 2), 'parcels', r.owed_parcels, 'status', 'EXPECTED') end),
      'last_payout', r.last_payout,
      'updates', case when r.provider = 'steadfast' or (r.provider = 'pathao' and r.listed) then 'API'
                      when r.provider = 'pathao' then 'WEBHOOK' else 'STATEMENT' end,
      'to_check', coalesce(r.to_check, '[]'::jsonb),
      'sync_error', r.last_error,
      'synced_at', r.synced_at)
    order by r.owed desc, r.name), '[]'::jsonb)
  into v_couriers
  from r0 r
  where r.active or r.owed <> 0 or r.ready is not null or r.last_payout is not null;

  select jsonb_build_object('courier', cr.name, 'provider', p.provider, 'external_id', p.external_id, 'paid_at', p.paid_at,
      'amount', coalesce(p.amount, sum(ci.payout_reported), 0),
      'difference', coalesce(sum(ci.difference), 0),
      'issues', coalesce(sum(ci.mismatch_count + ci.unmatched_count), 0),
      'checked', count(ci.id) > 0, 'stated', p.amount is not null)
  into v_last
  from public.courier_payouts p join public.couriers cr on cr.id = p.courier_id
  left join public.courier_invoices ci on ci.id in (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p.id)
  where p.status = 'PAID'
  group by p.id, cr.name
  order by p.paid_at desc nulls last
  limit 1;

  select jsonb_build_object('courier', st.courier_name, 'provider', st.provider, 'external_id', st.external_id,
      'paid_at', coalesce(st.paid_at, st.day::timestamptz), 'amount', st.amount, 'difference', st.difference,
      'issues', st.mismatched + st.unmatched, 'checked', true, 'stated', true)
  into v_st
  from public._cod_wallet_statements() st where st.status = 'PAID' order by st.day desc, st.created_at desc limit 1;
  if v_st is not null and (v_last is null or (v_st ->> 'paid_at')::timestamptz > coalesce((v_last ->> 'paid_at')::timestamptz, '-infinity'::timestamptz)) then
    v_last := v_st;
  end if;

  return jsonb_build_object(
    'owed', coalesce((select sum((x ->> 'owed')::numeric) from jsonb_array_elements(v_couriers) x), 0),
    'on_the_way', jsonb_build_object(
      'amount', coalesce((select sum(cod_amount) from public.shipments where is_active and status in ('PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD')), 0),
      'count', (select count(*) from public.shipments where is_active and status in ('PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD'))),
    'collected_today', (select jsonb_build_object('amount', coalesce(sum(coalesce(s.collected_amount, nullif(s.delivered_amount, 0), o.cod_amount)), 0), 'count', count(distinct s.order_id))
      from public.shipments s join public.orders o on o.id = s.order_id
      where s.status in ('DELIVERED', 'PARTIALLY_DELIVERED') and (s.delivered_at at time zone v_tz)::date = v_today),
    'collected_week', (select jsonb_build_object('amount', coalesce(sum(coalesce(s.collected_amount, nullif(s.delivered_amount, 0), o.cod_amount)), 0), 'count', count(distinct s.order_id))
      from public.shipments s join public.orders o on o.id = s.order_id
      where s.status in ('DELIVERED', 'PARTIALLY_DELIVERED') and (s.delivered_at at time zone v_tz)::date > v_today - 7),
    'fees_week', coalesce((select sum(amount) from public.shipment_charges where created_at > now() - interval '7 days'), 0),
    'couriers', v_couriers,
    'last_payout', v_last,
    'updated_at', greatest(
      (select max(synced_at) from public.courier_wallets),
      (select max(received_at) from public.courier_webhook_events),
      (select max(updated_at) from public.courier_payouts)));
end;
$$;

revoke all on function public._restate_courier_payout(uuid), public._apply_stated_charges(uuid) from public, anon, authenticated;
revoke all on function public.cod_wallet_balance_save(uuid, numeric, text, jsonb), public.cod_wallet_record_payout(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.cod_wallet_balance_save(uuid, numeric, text, jsonb), public.cod_wallet_record_payout(uuid, jsonb) to service_role;
revoke all on function public.cod_wallet_overview() from public, anon;
grant execute on function public.cod_wallet_overview() to authenticated, service_role;

select public._tenancy_own_functions();
