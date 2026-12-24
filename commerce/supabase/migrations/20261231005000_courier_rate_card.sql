-- =============================================================================
-- SQL 62: each store's own courier charges, and Pathao's exact charges from its invoices
--
-- The owner (24 Dec 2026): every store has its own deal with a courier: its delivery charge, a discount for
-- some, a return charge for some and none for others, and a COD charge as a percentage. Set them, so the
-- charge on each parcel is exact; and take the exact delivery charge from Pathao's invoices.
--
--   * couriers.config.rates: a rate card per courier connection, set in Settings → Couriers → edit:
--       {on, zones: {<delivery_zone_id>: {charge, per_kg}}, other: {charge, per_kg}, base_kg,
--        discount: {type: NONE|PERCENT|FLAT, value}, return: {type: NONE|SAME|PERCENT|FLAT, value}}
--     The COD charge stays couriers.config.cod_fee_percent (of the cash collected).
--   * _courier_rate_quote(courier, order): the parcel's delivery and return charge by the card (the order's
--     delivery zone, its weight from the variants, extra kilos above base_kg rounded up, then the discount).
--   * shipments_rate_card: a parcel booked on a courier with the card on gets the card's delivery and return
--     charge as its estimate (the courier's own quote is not used then). Its invoice replaces them later.
--   * courier_rates_apply(courier): the card for that courier's parcels of the last 180 days that no invoice,
--     webhook or courier report has charged yet (their recorded estimates corrected, never a courier's figure).
--   * Invoices: a courier's invoice with its parcels' figures (Pathao's, Steadfast's) now sets each parcel's
--     charges as soon as it is read, not only once it is paid (the figures do not change when it is paid).
--
-- New: _courier_rates_ok(), _courier_rate_quote(), _shipments_rate_card() + trigger, courier_rates_apply(),
--   courier_rates_learned() (the card read from the courier's own invoices).
-- Replaced: _apply_stated_charges(). Changed in place: cod_wallet_record_payout(). Safe to run again.
-- Run after SQL 61.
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
    raise exception 'courier rate card: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- 1. The rate card ------------------------------------------------------------------------------------------------

-- A card is an object of non-negative numbers in the known places; anything else is refused when it is saved.
create or replace function public._courier_rates_ok(p jsonb)
returns boolean
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  k text;
  z jsonb;
  n numeric;
begin
  if p is null then
    return true;
  end if;
  if jsonb_typeof(p) <> 'object' then
    return false;
  end if;
  if p ? 'zones' and jsonb_typeof(p -> 'zones') <> 'object' then
    return false;
  end if;
  for k, z in select e.key, e.value from jsonb_each(coalesce(p -> 'zones', '{}'::jsonb)
                                                     || jsonb_build_object('__other', coalesce(p -> 'other', 'null'::jsonb))) e loop
    continue when z is null or z = 'null'::jsonb;
    if jsonb_typeof(z) <> 'object' then
      return false;
    end if;
    n := nullif(z ->> 'charge', '')::numeric;
    if n is not null and (n < 0 or n > 100000) then return false; end if;
    n := nullif(z ->> 'per_kg', '')::numeric;
    if n is not null and (n < 0 or n > 100000) then return false; end if;
  end loop;
  n := nullif(p ->> 'base_kg', '')::numeric;
  if n is not null and (n <= 0 or n > 100) then return false; end if;
  if coalesce(p -> 'discount' ->> 'type', 'NONE') not in ('NONE', 'PERCENT', 'FLAT') then return false; end if;
  if coalesce(p -> 'return' ->> 'type', 'NONE') not in ('NONE', 'SAME', 'PERCENT', 'FLAT') then return false; end if;
  n := nullif(p -> 'discount' ->> 'value', '')::numeric;
  if n is not null and (n < 0 or (p -> 'discount' ->> 'type' = 'PERCENT' and n > 100) or n > 100000) then return false; end if;
  n := nullif(p -> 'return' ->> 'value', '')::numeric;
  if n is not null and (n < 0 or (p -> 'return' ->> 'type' = 'PERCENT' and n > 100) or n > 100000) then return false; end if;
  return true;
exception when others then
  return false;
end;
$$;

alter table public.couriers drop constraint if exists couriers_rates_ok;
alter table public.couriers add constraint couriers_rates_ok check (public._courier_rates_ok(config -> 'rates'));

-- What the courier charges this store for an order's parcel, by the store's card; null when the card is off or
-- has no charge for the order's zone.
create or replace function public._courier_rate_quote(p_courier_id uuid, p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rates jsonb;
  v_zone_id uuid;
  v_zone jsonb;
  v_base numeric;
  v_grams numeric;
  v_kg numeric;
  v_extra numeric;
  v_del numeric;
  v_ret numeric;
begin
  select c.config -> 'rates' into v_rates from public.couriers c where c.id = p_courier_id and c.provider <> 'own';
  if v_rates is null or coalesce((v_rates ->> 'on')::boolean, false) is false then
    return null;
  end if;
  select o.delivery_zone_id into v_zone_id from public.orders o where o.id = p_order_id;
  if not found then
    return null;
  end if;
  v_zone := case when v_zone_id is not null then v_rates -> 'zones' -> (v_zone_id::text) end;
  if v_zone is null or nullif(v_zone ->> 'charge', '') is null then
    v_zone := v_rates -> 'other';
  end if;
  if v_zone is null or nullif(v_zone ->> 'charge', '') is null then
    return null;
  end if;

  v_base := coalesce(nullif(v_rates ->> 'base_kg', '')::numeric, 1);
  -- The weight only when every item has one; otherwise the base weight (as the booking does).
  select case when count(*) > 0 and bool_and(coalesce(pv.weight_grams, 0) > 0) then sum(oi.quantity * pv.weight_grams) end
    into v_grams
  from public.order_items oi left join public.product_variants pv on pv.id = oi.variant_id
  where oi.order_id = p_order_id;
  v_kg := coalesce(v_grams / 1000.0, v_base);
  v_extra := greatest(ceil(round(v_kg - v_base, 3)), 0);

  v_del := (v_zone ->> 'charge')::numeric + v_extra * coalesce(nullif(v_zone ->> 'per_kg', '')::numeric, 0);
  v_del := case v_rates -> 'discount' ->> 'type'
             when 'PERCENT' then v_del * (1 - coalesce(nullif(v_rates -> 'discount' ->> 'value', '')::numeric, 0) / 100)
             when 'FLAT' then v_del - coalesce(nullif(v_rates -> 'discount' ->> 'value', '')::numeric, 0)
             else v_del end;
  v_del := round(greatest(v_del, 0), 2);
  v_ret := case v_rates -> 'return' ->> 'type'
             when 'SAME' then v_del
             when 'PERCENT' then v_del * coalesce(nullif(v_rates -> 'return' ->> 'value', '')::numeric, 0) / 100
             when 'FLAT' then coalesce(nullif(v_rates -> 'return' ->> 'value', '')::numeric, 0)
             else 0 end;
  return jsonb_build_object('delivery', v_del, 'return', round(greatest(v_ret, 0), 2), 'kg', round(v_kg, 3),
                            'extra_kg', v_extra, 'zone_id', v_zone_id);
end;
$$;

-- A parcel booked (or moved) on a courier whose card is on takes the card's charges as its estimate.
create or replace function public._shipments_rate_card()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  q jsonb;
begin
  if new.courier_id is null or new.order_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.courier_id is not distinct from new.courier_id then
    return new;
  end if;
  q := public._courier_rate_quote(new.courier_id, new.order_id);
  if q is not null then
    new.shipping_cost := (q ->> 'delivery')::numeric;
    new.return_charge := (q ->> 'return')::numeric;
  end if;
  return new;
end;
$$;

drop trigger if exists shipments_rate_card on public.shipments;
create trigger shipments_rate_card before insert or update of courier_id on public.shipments
  for each row execute function public._shipments_rate_card();

-- The card for parcels already booked: those of the last 180 days whose charges are still only estimates.
create or replace function public.courier_rates_apply(p_courier_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  q jsonb;
  v_n int := 0;
  v_skipped int := 0;
  v_date date := (now() at time zone public.store_timezone())::date;
  v_cod numeric;
begin
  perform public.require_permission('couriers.manage');
  if not exists (select 1 from public.couriers where id = p_courier_id and merchant_id = public.current_merchant_id()) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if coalesce((select (config -> 'rates' ->> 'on')::boolean from public.couriers where id = p_courier_id), false) is false then
    raise exception 'RATES_OFF: turn on your charges for this courier first' using errcode = 'P0001';
  end if;

  for r in
    select s.id, s.order_id, s.status, o.cod_amount, o.status as order_status
    from public.shipments s join public.orders o on o.id = s.order_id
    where s.courier_id = p_courier_id and s.is_active and s.status <> 'CANCELLED'
      and s.created_at > now() - interval '180 days'
  loop
    -- A charge a courier stated (invoice, webhook, its API) or someone set by hand is never touched.
    if exists (select 1 from public.shipment_charges c where c.shipment_id = r.id and c.source <> 'ESTIMATE') then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    q := public._courier_rate_quote(p_courier_id, r.order_id);
    continue when q is null;
    update public.shipments set shipping_cost = (q ->> 'delivery')::numeric, return_charge = (q ->> 'return')::numeric
    where id = r.id;
    -- Estimates already recorded (delivered or returned) are corrected to the card.
    if exists (select 1 from public.shipment_charges c where c.shipment_id = r.id and c.kind = 'DELIVERY') then
      perform public._set_shipment_charge(r.id, 'DELIVERY', (q ->> 'delivery')::numeric, 'ESTIMATE',
        format('rate_card:%s:delivery:%s', r.id, q ->> 'delivery'), 'Courier charge (your rates)', null, v_date);
    end if;
    if exists (select 1 from public.shipment_charges c where c.shipment_id = r.id and c.kind = 'RETURN') then
      perform public._set_shipment_charge(r.id, 'RETURN', (q ->> 'return')::numeric, 'ESTIMATE',
        format('rate_card:%s:return:%s', r.id, q ->> 'return'), 'Courier return charge (your rates)', null, v_date);
    end if;
    if exists (select 1 from public.shipment_charges c where c.shipment_id = r.id and c.kind = 'COD_FEE') then
      v_cod := public._courier_cod_fee(p_courier_id, r.cod_amount);
      perform public._set_shipment_charge(r.id, 'COD_FEE', v_cod, 'ESTIMATE',
        format('rate_card:%s:cod_fee:%s', r.id, v_cod), 'Courier COD fee (your rates)', null, v_date);
    end if;
    v_n := v_n + 1;
  end loop;

  perform public.log_audit('courier.rates_apply', 'couriers', p_courier_id::text, null,
    jsonb_build_object('parcels', v_n, 'kept_courier_figures', v_skipped));
  return jsonb_build_object('updated', v_n, 'kept', v_skipped);
end;
$$;

revoke all on function public.courier_rates_apply(uuid) from public, anon;
grant execute on function public.courier_rates_apply(uuid) to authenticated;
revoke all on function public._courier_rate_quote(uuid, uuid), public._shipments_rate_card() from public, anon, authenticated;

-- 2. A courier's invoice sets each parcel's charges as soon as it is read ----------------------------------------

-- Was: only a PAID payout with an amount. Now a READY one too: the courier's figures on an invoice are the
-- final ones; added up over every payout the parcel was on (Pathao bills a partly delivered or returned parcel twice).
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
  if not found or v.status not in ('PAID', 'READY') then
    return 0;
  end if;
  v_inv := (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p_payout_id and pp.invoice_id is not null limit 1);
  v_date := (coalesce(v.paid_at, v.ready_at, now()) at time zone public.store_timezone())::date;
  v_label := initcap(v.provider) || ' invoice ' || v.external_id;
  for r in
    select pp.shipment_id,
      sum(coalesce(pp.delivery_fee, 0)) as del, sum(coalesce(pp.return_fee, 0)) as ret,
      sum(coalesce(pp.cod_fee, 0)) as codfee, sum(coalesce(pp.other_fee, 0)) as other
    from public.courier_payout_parcels pp join public.courier_payouts p on p.id = pp.payout_id
    where p.status in ('PAID', 'READY') and p.courier_id = v.courier_id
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
revoke all on function public._apply_stated_charges(uuid) from public, anon, authenticated;

-- Matched on the function's last line, not its exact wording (the live copy differs a little from the files).
-- Only v_id is used, so it fits every version of the function.
do $$
declare
  v_old text := replace(pg_get_functiondef('public.cod_wallet_record_payout(uuid,jsonb)'::regprocedure), E'\r', '');
  v_hits int;
begin
  if position('final figures (SQL 62)' in v_old) > 0 then
    return; -- already patched
  end if;
  select count(*) into v_hits from regexp_matches(v_old, 'return\s+jsonb_build_object\(\s*''payout_id''', 'g');
  if v_hits <> 1 then
    raise exception 'courier rate card: cod_wallet_record_payout has % matching return lines; nothing was changed', v_hits;
  end if;
  execute regexp_replace(v_old,
    '\n([ \t]*)(return\s+jsonb_build_object\(\s*''payout_id'')',
    E'\n\\1-- An invoice not paid yet already has its parcels'' final figures (SQL 62).\n'
    || E'\\1if (select p.status from public.courier_payouts p where p.id = v_id) <> ''PAID'' then\n'
    || E'\\1  perform public._apply_stated_charges(v_id);\n'
    || E'\\1  perform public._courier_payout_totals(v_id);\n'
    || E'\\1end if;\n\\1\\2');
end $$;

-- Invoices read before this SQL whose parcels have figures and are not paid yet: their charges now.
do $$
declare
  r record;
begin
  for r in select p.id from public.courier_payouts p
           where p.status = 'READY'
             and exists (select 1 from public.courier_payout_parcels pp where pp.payout_id = p.id and pp.shipment_id is not null
                         and coalesce(pp.cod_collected, pp.delivery_fee, pp.return_fee, pp.cod_fee, pp.other_fee) is not null)
  loop
    perform set_config('app.merchant_id', (select merchant_id::text from public.courier_payouts where id = r.id), true);
    perform public._apply_stated_charges(r.id);
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

-- 4. The card read from the courier's own invoices ----------------------------------------------------------------

-- What this courier really charged this store on its invoices of the last 180 days, so nobody has to type it in:
-- the usual delivery charge per delivery zone (the median, after the courier's discount), the COD % (its COD fees
-- over the cash it collected) and the return charge (its return fees against the delivery charge: the same, a
-- share of it, or nothing). The screen fills the card from it; nothing is saved until the person saves.
create or replace function public.courier_rates_learned(p_courier_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_zones jsonb;
  v_other jsonb;
  v_cod numeric;
  v_ret jsonb;
  v_n int;
  v_since timestamptz;
begin
  perform public.require_permission('couriers.manage');
  if not exists (select 1 from public.couriers where id = p_courier_id and merchant_id = public.current_merchant_id()) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;

  create temp table if not exists pg_temp.learned_parcels (
    zone_id uuid, delivery numeric, ret numeric, returned boolean, cod_fee numeric, collected numeric, booked numeric, at timestamptz
  ) on commit drop;
  truncate pg_temp.learned_parcels;
  insert into pg_temp.learned_parcels
  select o.delivery_zone_id,
         -- The delivery fee after the courier's own discount (other_fee below 0); extra charges are not the rate.
         greatest(coalesce(pp.delivery_fee, 0) + least(coalesce(pp.other_fee, 0), 0), 0),
         coalesce(pp.return_fee, 0),
         coalesce(pp.return_fee, 0) > 0 or coalesce(pp.courier_status, '') ~* 'return' and coalesce(pp.courier_status, '') !~* 'partial',
         pp.cod_fee, pp.cod_collected, nullif(s.shipping_cost, 0), pp.created_at
  from public.courier_payout_parcels pp
  join public.courier_payouts p on p.id = pp.payout_id
  join public.shipments s on s.id = pp.shipment_id
  join public.orders o on o.id = s.order_id
  where p.courier_id = p_courier_id and p.merchant_id = public.current_merchant_id()
    and pp.created_at > now() - interval '180 days'
    and coalesce(pp.delivery_fee, pp.return_fee, pp.cod_fee) is not null;

  select count(*), min(at) into v_n, v_since from pg_temp.learned_parcels;
  if v_n = 0 then
    return jsonb_build_object('parcels', 0);
  end if;

  -- Each of the store's delivery zones, and every other place (orders with no zone or a zone no longer active).
  select coalesce(jsonb_object_agg(zone_id, jsonb_build_object('charge', charge, 'parcels', n)), '{}'::jsonb)
  into v_zones
  from (select l.zone_id, round(percentile_cont(0.5) within group (order by l.delivery)::numeric) as charge, count(*) as n
        from pg_temp.learned_parcels l join public.delivery_zones z on z.id = l.zone_id and z.is_active
        where not l.returned and l.delivery > 0 group by l.zone_id) t;
  select case when count(*) > 0 then jsonb_build_object('charge', round(percentile_cont(0.5) within group (order by l.delivery)::numeric), 'parcels', count(*)) end
  into v_other
  from pg_temp.learned_parcels l left join public.delivery_zones z on z.id = l.zone_id and z.is_active
  where not l.returned and l.delivery > 0 and z.id is null;

  select round(100 * sum(cod_fee) / nullif(sum(collected), 0), 2) into v_cod
  from pg_temp.learned_parcels where cod_fee is not null and coalesce(collected, 0) > 0;

  -- Returns: the fee against what the parcel's delivery cost (its zone's usual charge, else its booked cost).
  with r as (
    select l.ret, coalesce(d.charge, l.booked) as base
    from pg_temp.learned_parcels l
    left join (select zone_id, percentile_cont(0.5) within group (order by delivery) as charge
               from pg_temp.learned_parcels where not returned and delivery > 0 group by zone_id) d
      on d.zone_id is not distinct from l.zone_id
    where l.returned
  ), m as (
    select count(*) as n, count(*) filter (where ret > 0) as charged,
           percentile_cont(0.5) within group (order by ret / base) filter (where base > 0) as ratio,
           percentile_cont(0.5) within group (order by ret) as fee
    from r
  )
  select case
           when n = 0 then null
           when charged = 0 then jsonb_build_object('type', 'NONE', 'parcels', n)
           when ratio between 0.95 and 1.05 then jsonb_build_object('type', 'SAME', 'parcels', n)
           when ratio is not null then jsonb_build_object('type', 'PERCENT', 'value', round(ratio::numeric * 100), 'parcels', n)
           else jsonb_build_object('type', 'FLAT', 'value', round(fee::numeric), 'parcels', n)
         end
  into v_ret from m;

  return jsonb_build_object('parcels', v_n, 'since', v_since, 'zones', v_zones, 'other', v_other,
                            'cod_percent', v_cod, 'return', v_ret);
end $$;
revoke all on function public.courier_rates_learned(uuid) from public, anon;
grant execute on function public.courier_rates_learned(uuid) to authenticated;

select public._tenancy_own_functions();
