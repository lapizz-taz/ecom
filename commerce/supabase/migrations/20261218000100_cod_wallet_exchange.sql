-- =============================================================================
-- COD wallet and easy exchange.
--
-- Asked for on 1 Dec 2026 (like codur's COD wallet): what the couriers collected and still owe, what is on
-- the way, and every payout, checked parcel by parcel against the orders; and an exchange made from an order
-- that books the replacement parcel on Steadfast or Pathao.
--
-- COD wallet
--   * A payout is one payment from a courier: Steadfast's payment (SFC-…, read from its payments API by the
--     courier function) or Pathao's payment invoice (the "order.paid" webhook names its invoice_id, one
--     message per parcel; they were ignored until now).
--   * Each payout becomes a courier invoice (the existing check: Finance → Courier invoices), filled in by
--     itself, so nobody uploads a file. When the courier says it is paid, the invoice is marked paid like
--     "Mark paid" does: the orders get their COD payment. Lines already paid on another statement are
--     duplicates and are not paid twice.
--   * Pathao's parcels of one invoice arrive one by one: the invoice is made 10 minutes after the last one,
--     by the webhook retry job (every 5 minutes). Pathao's earlier "paid" messages are read again below.
--   * cod_wallet_overview(): couriers owe you (Steadfast's own balance when it was read in the last 6 hours,
--     otherwise delivered parcels not paid yet, less their fees), on the way, collected today and in 7 days,
--     next and last payouts. cod_wallet_payouts() and cod_wallet_payout_lines(): the transactions.
--     Permission finance.view.
--
-- Exchange
--   * create_exchange_order(): from a delivered order, choose what comes back and what goes out. It makes a
--     confirmed order numbered after the original (1046 → 1046-E1), linked to it, priced at the difference
--     (the returned items are a discount) plus the delivery the customer pays, and the parcel note for the
--     rider. The admin then books it on the courier as any order (with that note): neither Steadfast nor
--     Pathao documents an exchange field for apps.
--   * What comes back is received on the original order, at the scanner (scanning either parcel in
--     Returned mode) or with Receive return: process_order_return() now takes a delivered order with an
--     exchange on its way, for the items of the exchange only. Back in stock (or damaged), cost reversed;
--     the original sale stands.
--
-- New: courier_payouts, courier_payout_parcels, courier_wallets, order_exchanges, orders.exchange_of and the
-- functions below, and the scheduled job courier-wallet-sync. Changed in place: _process_courier_webhook(), retry_courier_webhooks(),
-- _raw_process_order_return(), scan_parcel(). Safe to re-run.
-- =============================================================================

-- 1. Payouts --------------------------------------------------------------------------------------------

create table if not exists public.courier_payouts (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  courier_id uuid not null references public.couriers(id) on delete cascade,
  provider text not null check (provider ~ '^[a-z0-9_]+$'),
  -- The courier's own number: Steadfast's payment id, Pathao's invoice id.
  external_id text not null check (length(external_id) between 1 and 80),
  -- READY: the courier made it but has not paid it yet (Steadfast). PAID: paid out.
  status text not null default 'READY' check (status in ('READY', 'PAID')),
  -- What the courier says it pays (Steadfast); null when it does not say (Pathao: worked out from the parcels).
  amount numeric(12,2),
  method text check (length(method) <= 60),
  ready_at timestamptz,
  paid_at timestamptz,
  parcel_count int not null default 0,
  cod_collected numeric(12,2) not null default 0,
  fees numeric(12,2) not null default 0,
  last_parcel_at timestamptz,
  last_error text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (courier_id, external_id)
);
create index if not exists courier_payouts_time_idx on public.courier_payouts (merchant_id, (coalesce(paid_at, ready_at, created_at)) desc);

create table if not exists public.courier_payout_parcels (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  payout_id uuid not null references public.courier_payouts(id) on delete cascade,
  line_key text not null check (length(line_key) between 1 and 120),
  shipment_id uuid references public.shipments(id) on delete set null,
  consignment_id text,
  order_ref text,
  courier_status text,
  -- The courier's figures when it gives them (Steadfast); ours are used when it does not (Pathao).
  cod_collected numeric(12,2),
  delivery_fee numeric(12,2),
  return_fee numeric(12,2),
  cod_fee numeric(12,2),
  other_fee numeric(12,2),
  payout numeric(12,2),
  -- The courier invoice it was checked on (several when parcels came after the first one was made).
  invoice_id uuid references public.courier_invoices(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (payout_id, line_key)
);
create index if not exists courier_payout_parcels_shipment_idx on public.courier_payout_parcels (shipment_id);
create index if not exists courier_payout_parcels_unbilled_idx on public.courier_payout_parcels (payout_id) where invoice_id is null;

-- Steadfast's own balance ("current_balance"), read with its payments.
create table if not exists public.courier_wallets (
  courier_id uuid primary key references public.couriers(id) on delete cascade,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  balance numeric(12,2),
  balance_at timestamptz,
  synced_at timestamptz,
  last_error text
);

-- 2. Exchanges -------------------------------------------------------------------------------------------

alter table public.orders add column if not exists exchange_of uuid references public.orders(id) on delete set null;
create index if not exists orders_exchange_of_idx on public.orders (exchange_of) where exchange_of is not null;

create table if not exists public.order_exchanges (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  -- The delivered order the customer sends items back from.
  order_id uuid not null references public.orders(id) on delete cascade,
  -- The new order with the replacement items.
  exchange_order_id uuid not null unique references public.orders(id) on delete cascade,
  -- [{order_item_id, quantity, name}]: what the customer gives the rider.
  items_back jsonb not null,
  back_value numeric(12,2) not null default 0,
  refund_due numeric(12,2) not null default 0,
  courier_note text,
  received_at timestamptz,
  received_items jsonb,
  received_by uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists order_exchanges_order_idx on public.order_exchanges (order_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['courier_payouts', 'courier_payout_parcels', 'courier_wallets', 'order_exchanges'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format('create policy tenant_isolation on public.%I as restrictive for all to public
      using (merchant_id = (select public.current_merchant_id()))
      with check (merchant_id = (select public.current_merchant_id()) and not (select public._support_read_only()))', t);
    execute format('drop policy if exists app_owner_all on public.%I', t);
    execute format('create policy app_owner_all on public.%I for all to app_owner using (true) with check (true)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- 3. Recording payouts -----------------------------------------------------------------------------------

-- Totals of a payout from what was checked on its invoices (and the parcels not checked yet).
create or replace function public._courier_payout_totals(p_payout_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.courier_payouts p set
    parcel_count = (select count(*) from public.courier_payout_parcels pp where pp.payout_id = p.id),
    cod_collected = coalesce((select sum(ci.cod_collected) from public.courier_invoices ci
                              where ci.id in (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p.id)), 0),
    fees = coalesce((select sum(ci.delivery_fees + ci.return_fees + ci.cod_fees + ci.other_fees) from public.courier_invoices ci
                     where ci.id in (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p.id)), 0),
    updated_at = now()
  where p.id = p_payout_id;
end;
$$;

-- The parcels of a payout not checked yet become a courier invoice (the existing check), paid when the payout is.
create or replace function public._bill_courier_payout(p_payout_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.courier_payouts;
  v_lines jsonb;
  v_n int;
  v_earlier int;
  v_number text;
  v_inv uuid;
  v_status public.courier_invoice_status;
  v_res jsonb;
begin
  select * into v from public.courier_payouts where id = p_payout_id for update;
  if not found then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'consignment_id', coalesce(pp.consignment_id, s.consignment_id),
      'order_ref', coalesce(pp.order_ref, o.order_number),
      'courier_status', coalesce(pp.courier_status, case when v.status = 'PAID' then 'Paid' else 'Ready' end),
      -- What the courier gives; otherwise our record: the cash it reported, or the order's COD when delivered.
      'cod_collected', coalesce(pp.cod_collected, s.collected_amount, nullif(s.delivered_amount, 0),
                                case when s.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then o.cod_amount end, 0),
      'delivery_fee', coalesce(pp.delivery_fee, (select sum(ch.amount) from public.shipment_charges ch where ch.shipment_id = s.id and ch.kind = 'DELIVERY')),
      'return_fee', coalesce(pp.return_fee, (select sum(ch.amount) from public.shipment_charges ch where ch.shipment_id = s.id and ch.kind = 'RETURN')),
      'cod_fee', coalesce(pp.cod_fee, (select sum(ch.amount) from public.shipment_charges ch where ch.shipment_id = s.id and ch.kind = 'COD_FEE')),
      'other_fee', pp.other_fee,
      'payout', pp.payout) order by pp.created_at, pp.line_key), '[]'::jsonb), count(*)
  into v_lines, v_n
  from public.courier_payout_parcels pp
  left join public.shipments s on s.id = pp.shipment_id
  left join public.orders o on o.id = s.order_id
  where pp.payout_id = p_payout_id and pp.invoice_id is null;
  if v_n = 0 then
    return null;
  end if;

  select count(distinct pp.invoice_id) into v_earlier from public.courier_payout_parcels pp
  where pp.payout_id = p_payout_id and pp.invoice_id is not null;
  v_number := left(v.external_id || case when v_earlier > 0 then '-' || (v_earlier + 1) else '' end, 80);
  -- Uploaded by hand already under the same number: that one stands.
  select id into v_inv from public.courier_invoices where courier_id = v.courier_id and lower(invoice_number) = lower(v_number);
  if v_inv is null then
    v_res := public.import_courier_invoice(jsonb_build_object(
      'courier_id', v.courier_id, 'invoice_number', v_number,
      'invoice_date', (coalesce(v.paid_at, v.ready_at, now()) at time zone public.store_timezone())::date,
      'notes', format('%s payout %s, recorded by Fullfilio from the courier', initcap(v.provider), v.external_id),
      'lines', v_lines)
      || case when v.amount is not null and v_earlier = 0 then jsonb_build_object('payout_reported', v.amount) else '{}'::jsonb end);
    v_inv := (v_res ->> 'invoice_id')::uuid;
  end if;
  update public.courier_payout_parcels set invoice_id = v_inv where payout_id = p_payout_id and invoice_id is null;

  select status into v_status from public.courier_invoices where id = v_inv;
  if v.status = 'PAID' and v_status <> 'PAID' then
    perform public.set_courier_invoice_status(v_inv, 'PAID', null, null, v.external_id);
    update public.courier_invoices set paid_at = coalesce(v.paid_at, paid_at) where id = v_inv;
  end if;
  perform public._courier_payout_totals(p_payout_id);
  return v_inv;
end;
$$;

-- One parcel of a payout the courier told us about (Pathao: one "paid" message per parcel).
create or replace function public._courier_payout_parcel(p_courier_id uuid, p_provider text, p_external_id text,
  p_shipment_id uuid, p_at timestamptz)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := (select merchant_id from public.couriers where id = p_courier_id);
  v_id uuid;
begin
  insert into public.courier_payouts (merchant_id, courier_id, provider, external_id, status, paid_at, last_parcel_at)
  values (v_merchant, p_courier_id, p_provider, left(trim(p_external_id), 80), 'PAID', coalesce(p_at, now()), now())
  on conflict (courier_id, external_id) do update set
    status = 'PAID', last_parcel_at = now(), updated_at = now(),
    paid_at = least(coalesce(public.courier_payouts.paid_at, excluded.paid_at), excluded.paid_at)
  returning id into v_id;
  insert into public.courier_payout_parcels (merchant_id, payout_id, line_key, shipment_id, consignment_id, order_ref)
  select v_merchant, v_id, coalesce(s.consignment_id, s.tracking_number, o.order_number), s.id,
         coalesce(s.consignment_id, s.tracking_number), o.order_number
  from public.shipments s join public.orders o on o.id = s.order_id
  where s.id = p_shipment_id
  on conflict (payout_id, line_key) do nothing;
  return v_id;
end;
$$;

-- A payout read from the courier's payments API (Steadfast), with its parcels when the courier lists them.
--   p: {external_id, status ('READY'|'PAID'), amount, method, ready_at, paid_at, payload,
--       parcels: [{consignment_id, order_ref, courier_status, cod_collected, delivery_fee, return_fee, cod_fee, other_fee, payout}]}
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
  v_ship uuid;
  v_new int := 0;
  v_inv uuid;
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
    paid_at = coalesce(excluded.paid_at, public.courier_payouts.paid_at),
    payload = excluded.payload, last_error = null, updated_at = now()
  returning id into v_id;

  if jsonb_typeof(p -> 'parcels') = 'array' then
    for v_line in select value from jsonb_array_elements(p -> 'parcels') limit 5000 loop
      v_key := coalesce(nullif(trim(v_line ->> 'consignment_id'), ''), nullif(trim(v_line ->> 'order_ref'), ''));
      continue when v_key is null;
      select s.id into v_ship from public.shipments s join public.orders o on o.id = s.order_id
      where s.courier_id = v_courier.id
        and ((nullif(trim(v_line ->> 'consignment_id'), '') is not null
              and trim(v_line ->> 'consignment_id') in (s.consignment_id, s.tracking_number))
          or (nullif(trim(v_line ->> 'order_ref'), '') is not null
              and upper(trim(v_line ->> 'order_ref')) in (upper(o.order_number), upper(o.web_number))))
      order by s.is_active desc, s.created_at desc limit 1;
      insert into public.courier_payout_parcels (merchant_id, payout_id, line_key, shipment_id, consignment_id, order_ref,
        courier_status, cod_collected, delivery_fee, return_fee, cod_fee, other_fee, payout)
      values (v_courier.merchant_id, v_id, left(v_key, 120), v_ship, nullif(trim(v_line ->> 'consignment_id'), ''),
        nullif(trim(v_line ->> 'order_ref'), ''), left(nullif(trim(v_line ->> 'courier_status'), ''), 60),
        nullif(v_line ->> 'cod_collected', '')::numeric, nullif(v_line ->> 'delivery_fee', '')::numeric,
        nullif(v_line ->> 'return_fee', '')::numeric, nullif(v_line ->> 'cod_fee', '')::numeric,
        nullif(v_line ->> 'other_fee', '')::numeric, nullif(v_line ->> 'payout', '')::numeric)
      on conflict (payout_id, line_key) do nothing;
      if found then
        v_new := v_new + 1;
      end if;
      v_ship := null;
    end loop;
  end if;

  v_inv := public._bill_courier_payout(v_id);
  -- Made earlier while it was ready, paid now.
  if v_status = 'PAID' then
    for r in select distinct ci.id from public.courier_invoices ci
             join public.courier_payout_parcels pp on pp.invoice_id = ci.id
             where pp.payout_id = v_id and ci.status <> 'PAID' loop
      perform public.set_courier_invoice_status(r.id, 'PAID', null, null, p ->> 'external_id');
      update public.courier_invoices set paid_at = coalesce(nullif(p ->> 'paid_at', '')::timestamptz, paid_at) where id = r.id;
    end loop;
  end if;
  perform public._courier_payout_totals(v_id);
  return jsonb_build_object('payout_id', v_id, 'status', v_status, 'new_parcels', v_new, 'invoice_id', v_inv);
end;
$$;

create or replace function public.cod_wallet_balance_save(p_courier_id uuid, p_balance numeric, p_error text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  insert into public.courier_wallets (courier_id, merchant_id, balance, balance_at, synced_at, last_error)
  select c.id, c.merchant_id, p_balance, case when p_balance is not null then now() end, now(), left(nullif(trim(p_error), ''), 300)
  from public.couriers c where c.id = p_courier_id
  on conflict (courier_id) do update set
    balance = coalesce(excluded.balance, public.courier_wallets.balance),
    balance_at = coalesce(excluded.balance_at, public.courier_wallets.balance_at),
    synced_at = now(), last_error = excluded.last_error;
end;
$$;

-- Pathao's parcels of one invoice come one by one: the invoice is made once none came for 10 minutes.
create or replace function public._finalize_courier_payouts()
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_n int := 0;
begin
  for v_id in
    select p.id from public.courier_payouts p
    where exists (select 1 from public.courier_payout_parcels pp where pp.payout_id = p.id and pp.invoice_id is null)
      and coalesce(p.last_parcel_at, p.updated_at) < now() - interval '10 minutes'
    order by p.last_parcel_at limit 50
  loop
    begin
      perform public._bill_courier_payout(v_id);
      update public.courier_payouts set last_error = null where id = v_id;
      v_n := v_n + 1;
    exception when others then
      update public.courier_payouts set last_error = left(sqlerrm, 300) where id = v_id;
    end;
  end loop;
  return v_n;
end;
$$;

-- 4. Pathao's "paid" message -----------------------------------------------------------------------------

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
    raise exception 'cod wallet: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.

select pg_temp.patch_fn('public._process_courier_webhook(uuid)',
  $a$v_result := case when v_applied or v_charged <> 0 or v_collected then 'PROCESSED' else 'IGNORED' end;$a$,
  $b$if e.provider = 'pathao' and e.event_type = 'order.paid' and nullif(e.payload ->> 'invoice_id', '') is not null then perform public._courier_payout_parcel(v_ship.courier_id, 'pathao', e.payload ->> 'invoice_id', v_ship.id, e.occurred_at); v_collected := true; end if; v_result := case when v_applied or v_charged <> 0 or v_collected then 'PROCESSED' else 'IGNORED' end;$b$);
select pg_temp.patch_fn('public._process_courier_webhook(uuid)',
  $a$when v_applied then null$a$,
  $b$when e.provider = 'pathao' and e.event_type = 'order.paid' and nullif(e.payload ->> 'invoice_id', '') is not null then 'Paid out on Pathao invoice ' || (e.payload ->> 'invoice_id') when v_applied then null$b$);

-- The retry job (every 5 minutes, every business) also makes the invoices of finished Pathao payouts.
select pg_temp.patch_fn('public.retry_courier_webhooks(integer)',
  $a$  return v_counts;$a$,
  $b$  begin perform public._finalize_courier_payouts(); exception when others then perform public._log_system_event('ERROR', 'JOB', 'finalize_courier_payouts', sqlerrm, '{}'::jsonb); end; return v_counts;$b$);

-- 5. What the wallet shows --------------------------------------------------------------------------------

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
  v_last jsonb;
begin
  perform public.require_permission('finance.view');

  with c as (
    select cr.id, cr.name, cr.provider, w.balance, w.balance_at, w.synced_at
    from public.couriers cr left join public.courier_wallets w on w.courier_id = cr.id
    where cr.is_active
  ),
  -- Delivered parcels and what is left of their cash after the courier's fees.
  d as (
    select s.id, s.courier_id, s.delivered_at,
      coalesce(s.collected_amount, nullif(s.delivered_amount, 0), o.cod_amount) as cash,
      coalesce((select sum(ch.amount) from public.shipment_charges ch where ch.shipment_id = s.id), 0) as fees,
      s.cod_collected_at is not null or exists (select 1 from public.courier_payout_parcels pp where pp.shipment_id = s.id) as paid
    from public.shipments s join public.orders o on o.id = s.order_id
    where s.status in ('DELIVERED', 'PARTIALLY_DELIVERED') and s.delivered_at > now() - interval '120 days'
  ),
  -- Couriers pay in the order parcels were delivered: what was delivered before the oldest parcel of the last
  -- payout was paid with an earlier one. With no payout yet, the last 14 days count.
  cut as (
    select c.id as courier_id, coalesce((
      select min(s.delivered_at) from public.courier_payout_parcels pp join public.shipments s on s.id = pp.shipment_id
      where pp.payout_id = (select p.id from public.courier_payouts p where p.courier_id = c.id and p.status = 'PAID'
                            order by p.paid_at desc nulls last limit 1)), now() - interval '14 days') as since
    from c
  ),
  owed as (
    select d.courier_id, sum(d.cash - d.fees) as amount, count(*) as parcels
    from d join cut on cut.courier_id = d.courier_id
    where not d.paid and d.delivered_at >= cut.since
    group by d.courier_id
  ),
  way as (
    select s.courier_id, sum(s.cod_amount) as amount, count(*) as parcels
    from public.shipments s
    where s.is_active and s.status in ('PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD')
    group by s.courier_id
  ),
  r0 as (
    select c.id, c.name, c.provider,
      case when c.balance is not null and c.balance_at > now() - interval '6 hours' then c.balance else coalesce(owed.amount, 0) end as owed,
      case when c.balance is not null and c.balance_at > now() - interval '6 hours' then 'COURIER' else 'ESTIMATE' end as owed_source,
      coalesce(owed.parcels, 0) as owed_parcels,
      coalesce(way.amount, 0) as on_the_way, coalesce(way.parcels, 0) as on_the_way_count,
      c.synced_at,
      (select jsonb_build_object('amount', coalesce(p.amount, p.cod_collected - p.fees), 'at', p.ready_at, 'method', p.method,
                                 'external_id', p.external_id, 'parcels', p.parcel_count, 'status', 'READY')
       from public.courier_payouts p where p.courier_id = c.id and p.status = 'READY' order by p.ready_at desc nulls last limit 1) as ready,
      (select jsonb_build_object('amount', coalesce(p.amount, (select sum(ci.payout_reported) from public.courier_invoices ci
                                   where ci.id in (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p.id)),
                                   p.cod_collected - p.fees),
                                 'paid_at', p.paid_at, 'external_id', p.external_id, 'parcels', p.parcel_count, 'method', p.method)
       from public.courier_payouts p where p.courier_id = c.id and p.status = 'PAID' order by p.paid_at desc nulls last limit 1) as last_payout,
      exists (select 1 from public.shipments s where s.courier_id = c.id and s.created_at > now() - interval '60 days') as active
    from c left join owed on owed.courier_id = c.id left join way on way.courier_id = c.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'name', r.name, 'provider', r.provider,
      'owed', round(r.owed, 2), 'owed_source', r.owed_source, 'owed_parcels', r.owed_parcels,
      'on_the_way', r.on_the_way, 'on_the_way_count', r.on_the_way_count,
      'next_payout', coalesce(r.ready, case when r.owed_parcels > 0 and r.provider <> 'steadfast' then jsonb_build_object(
          'amount', round(r.owed, 2), 'parcels', r.owed_parcels, 'status', 'EXPECTED') end),
      'last_payout', r.last_payout,
      'updates', case when r.provider = 'steadfast' then 'API' when r.provider = 'pathao' then 'WEBHOOK' else 'STATEMENT' end,
      'synced_at', r.synced_at)
    order by r.owed desc, r.name), '[]'::jsonb)
  into v_couriers
  from r0 r
  where r.active or r.owed <> 0 or r.ready is not null or r.last_payout is not null;

  select jsonb_build_object('courier', cr.name, 'provider', p.provider, 'external_id', p.external_id, 'paid_at', p.paid_at,
      'amount', coalesce(p.amount, sum(ci.payout_reported), 0),
      'difference', coalesce(sum(ci.difference), 0),
      'issues', coalesce(sum(ci.mismatch_count + ci.unmatched_count), 0),
      'checked', count(ci.id) > 0)
  into v_last
  from public.courier_payouts p join public.couriers cr on cr.id = p.courier_id
  left join public.courier_invoices ci on ci.id in (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p.id)
  where p.status = 'PAID'
  group by p.id, cr.name
  order by p.paid_at desc nulls last
  limit 1;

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

create or replace function public.cod_wallet_payouts(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tz text := public.store_timezone();
  v_rows jsonb;
begin
  perform public.require_permission('finance.view');
  with p as (
    select p.*, cr.name as courier_name,
      (coalesce(p.paid_at, p.ready_at, p.created_at) at time zone v_tz)::date as day
    from public.courier_payouts p join public.couriers cr on cr.id = p.courier_id
  ),
  inv as (
    select payout_id, max(invoice_id::text) as invoice_id from public.courier_payout_parcels
    where invoice_id is not null group by payout_id
  ),
  chk as (
    select x.payout_id, sum(ci.payout_reported) as reported, sum(ci.difference) as difference,
      sum(ci.matched_count) as matched, sum(ci.mismatch_count) as mismatched, sum(ci.unmatched_count) as unmatched,
      sum(ci.duplicate_count) as duplicates
    from (select distinct payout_id, invoice_id from public.courier_payout_parcels where invoice_id is not null) x
    join public.courier_invoices ci on ci.id = x.invoice_id
    group by x.payout_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'courier_id', p.courier_id, 'courier', p.courier_name, 'provider', p.provider,
      'external_id', p.external_id, 'status', p.status, 'day', p.day, 'ready_at', p.ready_at, 'paid_at', p.paid_at,
      'method', p.method, 'parcels', p.parcel_count, 'cod_collected', p.cod_collected, 'fees', p.fees,
      'amount', coalesce(p.amount, chk.reported, p.cod_collected - p.fees),
      'checked', chk.payout_id is not null,
      'difference', coalesce(chk.difference, 0), 'matched', coalesce(chk.matched, 0), 'mismatched', coalesce(chk.mismatched, 0),
      'unmatched', coalesce(chk.unmatched, 0), 'duplicates', coalesce(chk.duplicates, 0),
      'invoice_id', inv.invoice_id, 'waiting', exists (select 1 from public.courier_payout_parcels pp where pp.payout_id = p.id and pp.invoice_id is null),
      'error', p.last_error)
    order by p.day desc, p.created_at desc), '[]'::jsonb)
  into v_rows
  from p left join chk on chk.payout_id = p.id left join inv on inv.payout_id = p.id
  -- A payout made but not paid yet is always listed (its date can be after the chosen dates).
  where p.status = 'READY' or ((p_from is null or p.day >= p_from) and (p_to is null or p.day <= p_to));

  return jsonb_build_object(
    'payouts', v_rows,
    'paid_total', coalesce((select sum((x ->> 'amount')::numeric) from jsonb_array_elements(v_rows) x where x ->> 'status' = 'PAID'), 0),
    'paid_count', (select count(*) from jsonb_array_elements(v_rows) x where x ->> 'status' = 'PAID'),
    'fees', coalesce((select sum(amount) from public.shipment_charges
                      where (p_from is null or (created_at at time zone v_tz)::date >= p_from)
                        and (p_to is null or (created_at at time zone v_tz)::date <= p_to)), 0),
    'collected', coalesce((select sum(coalesce(s.collected_amount, nullif(s.delivered_amount, 0), o.cod_amount))
                           from public.shipments s join public.orders o on o.id = s.order_id
                           where s.status in ('DELIVERED', 'PARTIALLY_DELIVERED')
                             and (p_from is null or (s.delivered_at at time zone v_tz)::date >= p_from)
                             and (p_to is null or (s.delivered_at at time zone v_tz)::date <= p_to)), 0));
end;
$$;

create or replace function public.cod_wallet_payout_lines(p_payout_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('finance.view');
  return coalesce((
    select jsonb_agg(t.j order by t.billed, t.line_no) from (
      -- Checked on a courier invoice: the check's own line.
      select 1 as billed, l.line_no, jsonb_build_object(
        'order_id', l.order_id, 'order_number', o.order_number, 'consignment_id', l.consignment_id,
        'courier_status', l.courier_status, 'cod_collected', l.cod_collected,
        'fee', coalesce(l.delivery_fee, 0) + coalesce(l.return_fee, 0) + coalesce(l.cod_fee, 0) + coalesce(l.other_fee, 0),
        'payout', coalesce(l.payout, coalesce(l.cod_collected, 0) - coalesce(l.delivery_fee, 0) - coalesce(l.return_fee, 0) - coalesce(l.cod_fee, 0) - coalesce(l.other_fee, 0)),
        'match_status', l.match_status, 'issues', to_jsonb(l.issues), 'invoice_id', l.invoice_id) as j
      from public.courier_invoice_lines l left join public.orders o on o.id = l.order_id
      where l.invoice_id in (select pp.invoice_id from public.courier_payout_parcels pp where pp.payout_id = p_payout_id)
      union all
      -- Not checked yet (Pathao's parcels still arriving).
      select 2, 0, jsonb_build_object('order_id', s.order_id, 'order_number', coalesce(o.order_number, pp.order_ref),
        'consignment_id', pp.consignment_id, 'courier_status', pp.courier_status, 'cod_collected', pp.cod_collected,
        'fee', null, 'payout', pp.payout, 'match_status', 'WAITING', 'issues', '[]'::jsonb, 'invoice_id', null)
      from public.courier_payout_parcels pp left join public.shipments s on s.id = pp.shipment_id
      left join public.orders o on o.id = s.order_id
      where pp.payout_id = p_payout_id and pp.invoice_id is null
    ) t
  ), '[]'::jsonb);
end;
$$;

-- 6. Exchange ---------------------------------------------------------------------------------------------

-- The exchange on its way for an order (the original or the replacement), with the items coming back.
create or replace function public._exchange_coming_back(p_order_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('exchange_id', e.id, 'order_id', e.order_id, 'exchange_order_id', e.exchange_order_id,
    'exchange_number', xo.order_number,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', oi.id, 'product_name', oi.product_name, 'variant_title', oi.variant_title, 'sku', oi.sku,
        'quantity', oi.quantity, 'returned_quantity', oi.returned_quantity, 'damaged_quantity', oi.damaged_quantity,
        'expected_back', (b ->> 'quantity')::int) order by oi.created_at, oi.id)
      from jsonb_array_elements(e.items_back) b join public.order_items oi on oi.id = (b ->> 'order_item_id')::uuid), '[]'::jsonb))
  from public.order_exchanges e
  join public.orders o on o.id = e.order_id
  join public.orders xo on xo.id = e.exchange_order_id
  where (e.order_id = p_order_id or e.exchange_order_id = p_order_id)
    and e.received_at is null and o.status = 'DELIVERED'
    and xo.status not in ('CANCELLED', 'REJECTED_FRAUD', 'FAILED_DELIVERY', 'RETURNING', 'RETURNED', 'LOST')
  order by e.created_at desc
  limit 1
$$;

create or replace function public.create_exchange_order(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_orig public.orders;
  v_root public.orders;
  v_new public.orders;
  v_req jsonb;
  v_item public.order_items;
  v_qty int;
  v_back jsonb := '[]'::jsonb;
  v_back_value numeric := 0;
  v_back_text text := '';
  v_send_text text;
  v_n int;
  v_number text;
  v_delivery numeric := greatest(coalesce(nullif(p ->> 'delivery_charge', '')::numeric, 0), 0);
  v_discount numeric;
  v_refund numeric;
  v_note text;
  v_exchange uuid;
  v_pending jsonb;
begin
  perform public.require_permission('orders.create');
  select * into v_orig from public.orders where id = (p ->> 'order_id')::uuid for update;
  if not found then
    raise exception 'NOT_FOUND: order not found' using errcode = 'P0002';
  end if;
  if v_orig.status <> 'DELIVERED' then
    raise exception 'VALIDATION: only a delivered order can be exchanged (% is %)', v_orig.order_number,
      replace(lower(v_orig.status::text), '_', ' ') using errcode = '22023';
  end if;
  v_pending := public._exchange_coming_back(v_orig.id);
  if v_pending is not null then
    raise exception 'VALIDATION: exchange % for this order is still on its way. Receive what came back first, or cancel it',
      v_pending ->> 'exchange_number' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'back') is distinct from 'array' or jsonb_array_length(p -> 'back') = 0 then
    raise exception 'VALIDATION: choose what comes back from the customer' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'send') is distinct from 'array' or jsonb_array_length(p -> 'send') = 0 then
    raise exception 'VALIDATION: choose what to send to the customer' using errcode = '22023';
  end if;

  for v_req in select value from jsonb_array_elements(p -> 'back') loop
    select * into v_item from public.order_items where id = (v_req ->> 'order_item_id')::uuid and order_id = v_orig.id;
    if not found then
      raise exception 'VALIDATION: an item coming back is not on order %', v_orig.order_number using errcode = '22023';
    end if;
    v_qty := coalesce((v_req ->> 'quantity')::int, 0);
    continue when v_qty <= 0;
    if v_qty > v_item.quantity - v_item.returned_quantity - v_item.damaged_quantity then
      raise exception 'VALIDATION: only % × % can come back', v_item.quantity - v_item.returned_quantity - v_item.damaged_quantity,
        v_item.product_name using errcode = '22023';
    end if;
    v_back := v_back || jsonb_build_object('order_item_id', v_item.id, 'quantity', v_qty,
      'name', v_item.product_name || coalesce(' · ' || nullif(v_item.variant_title, ''), ''));
    -- What the customer paid for it (after its line discount).
    v_back_value := v_back_value + public.money(v_item.line_total / greatest(v_item.quantity, 1) * v_qty);
    v_back_text := v_back_text || case when v_back_text = '' then '' else ', ' end
      || v_qty || ' × ' || v_item.product_name || coalesce(' ' || nullif(v_item.variant_title, ''), '');
  end loop;
  if jsonb_array_length(v_back) = 0 then
    raise exception 'VALIDATION: choose what comes back from the customer' using errcode = '22023';
  end if;

  -- Numbered after the original order: 1046-E1, 1046-E2 (an exchange of an exchange counts on the first order).
  v_root := v_orig;
  if v_orig.exchange_of is not null then
    select * into v_root from public.orders where id = v_orig.exchange_of;
  end if;
  select count(*) + 1 into v_n from public.orders where exchange_of = v_root.id;
  loop
    v_number := left(v_root.order_number, 40) || '-E' || v_n;
    exit when not exists (select 1 from public.orders where order_number = v_number);
    v_n := v_n + 1;
  end loop;

  v_new := public._create_order(jsonb_build_object(
    'customer', jsonb_build_object('full_name', v_orig.customer_name, 'phone', v_orig.customer_phone, 'email', v_orig.customer_email),
    'shipping', jsonb_build_object('address', v_orig.shipping_address, 'district', v_orig.shipping_district,
                                   'area', v_orig.shipping_area, 'city', v_orig.shipping_city, 'postal_code', v_orig.shipping_postal_code),
    'items', (select jsonb_agg(jsonb_build_object('variant_id', s ->> 'variant_id', 'quantity', greatest(coalesce((s ->> 'quantity')::int, 1), 1))
                               || case when nullif(s ->> 'unit_price', '') is not null then jsonb_build_object('unit_price', (s ->> 'unit_price')::numeric) else '{}'::jsonb end)
              from jsonb_array_elements(p -> 'send') s),
    'delivery_charge', v_delivery,
    'payment_method', 'COD',
    'internal_note', format('Exchange for order %s: the customer gives back %s.', v_orig.order_number, v_back_text)
      || coalesce(' ' || nullif(trim(p ->> 'note'), ''), '')), 'ADMIN');

  -- The items coming back pay for the new ones (never below zero: a refund is paid by hand).
  v_discount := least(v_back_value, v_new.subtotal - coalesce(v_new.coupon_discount, 0));
  v_refund := greatest(v_back_value - (v_new.subtotal - coalesce(v_new.coupon_discount, 0)), 0);
  update public.orders set manual_discount = v_discount, exchange_of = v_root.id,
    web_number = order_number, order_number = v_number
  where id = v_new.id;
  v_new := public.recalculate_order_totals(v_new.id);
  v_new := public._transition_order(v_new.id, 'CONFIRMED', format('Exchange for order %s', v_orig.order_number));

  select string_agg(i.quantity || ' × ' || i.product_name || coalesce(' ' || nullif(i.variant_title, ''), ''), ', ' order by i.created_at)
  into v_send_text from public.order_items i where i.order_id = v_new.id;
  v_note := left(format('EXCHANGE for order %s. Give %s. Take back %s. %s', v_orig.order_number, v_send_text, v_back_text,
    case when v_new.cod_amount > 0 then 'Collect Tk ' || trim(to_char(v_new.cod_amount, 'FM999999990')) || '.' else 'Collect nothing.' end), 300);

  insert into public.order_exchanges (merchant_id, order_id, exchange_order_id, items_back, back_value, refund_due, courier_note, created_by)
  values (v_orig.merchant_id, v_orig.id, v_new.id, v_back, v_back_value, v_refund, v_note, auth.uid())
  returning id into v_exchange;

  perform public._order_log(v_orig.id, 'EXCHANGE_CREATED',
    format('Exchange %s made: %s comes back, %s goes out', v_new.order_number, v_back_text, v_send_text), null, null,
    jsonb_build_object('exchange_order_id', v_new.id, 'items_back', v_back, 'refund_due', v_refund));
  perform public._order_log(v_new.id, 'EXCHANGE_CREATED',
    format('Exchange for order %s: the customer gives back %s', v_orig.order_number, v_back_text), null, null,
    jsonb_build_object('order_id', v_orig.id, 'items_back', v_back));
  perform public.log_audit('order.exchange_created', 'order', v_new.id::text, null,
    jsonb_build_object('order', v_orig.order_number, 'exchange', v_new.order_number, 'items_back', v_back), null);

  return jsonb_build_object('exchange_id', v_exchange, 'order_id', v_new.id, 'order_number', v_new.order_number,
    'cod_amount', v_new.cod_amount, 'total_amount', v_new.total_amount, 'refund_due', v_refund, 'courier_note', v_note);
end;
$$;

-- What an order page shows: exchanges made from it, or the order it replaces.
create or replace function public.order_exchange_info(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('orders.view');
  return jsonb_build_object(
    'exchanges', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'exchange_order_id', e.exchange_order_id, 'exchange_number', xo.order_number, 'exchange_status', xo.status,
        'items_back', e.items_back, 'refund_due', e.refund_due, 'courier_note', e.courier_note,
        'received_at', e.received_at, 'received_items', e.received_items, 'created_at', e.created_at,
        'booked', exists (select 1 from public.shipments s where s.order_id = xo.id and s.is_active and s.tracking_number is not null),
        'coming_back', e.received_at is null and public._exchange_coming_back(e.order_id) ->> 'exchange_id' = e.id::text)
      order by e.created_at desc)
      from public.order_exchanges e join public.orders xo on xo.id = e.exchange_order_id where e.order_id = p_order_id), '[]'::jsonb),
    'exchange_for', (select jsonb_build_object('order_id', o.id, 'order_number', o.order_number, 'items_back', e.items_back,
        'courier_note', e.courier_note, 'received_at', e.received_at, 'refund_due', e.refund_due,
        'coming_back', e.received_at is null and public._exchange_coming_back(e.order_id) is not null)
      from public.order_exchanges e join public.orders o on o.id = e.order_id where e.exchange_order_id = p_order_id));
end;
$$;

-- What came back from an exchange, received on the original order (stock, cost reversal; the sale stands).
create or replace function public._receive_exchange_items(p_order_id uuid, p_items jsonb, p_note text)
returns public.orders
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_x jsonb := public._exchange_coming_back(p_order_id);
  v_orig uuid;
  v_req jsonb;
  v_allowed int;
  v_count int;
  v_order public.orders;
begin
  if v_x is null then
    raise exception 'VALIDATION: no exchange is on its way for this order' using errcode = '22023';
  end if;
  v_orig := (v_x ->> 'order_id')::uuid;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'VALIDATION: choose the items that came back' using errcode = '22023';
  end if;
  for v_req in select value from jsonb_array_elements(p_items) loop
    select coalesce(sum((b ->> 'quantity')::int), 0) into v_allowed
    from public.order_exchanges e, jsonb_array_elements(e.items_back) b
    where e.id = (v_x ->> 'exchange_id')::uuid and b ->> 'order_item_id' = v_req ->> 'order_item_id';
    if v_allowed = 0 then
      raise exception 'VALIDATION: that item is not part of exchange %', v_x ->> 'exchange_number' using errcode = '22023';
    end if;
    if coalesce((v_req ->> 'quantity')::int, 0) > v_allowed then
      raise exception 'VALIDATION: only % of that item come back with exchange %', v_allowed, v_x ->> 'exchange_number' using errcode = '22023';
    end if;
  end loop;
  v_count := public._return_order_stock(v_orig, p_items, coalesce(nullif(trim(p_note), ''), 'Came back with exchange ' || (v_x ->> 'exchange_number')));
  update public.order_exchanges set received_at = now(), received_items = p_items, received_by = auth.uid()
  where id = (v_x ->> 'exchange_id')::uuid;
  perform public._order_log(v_orig, 'EXCHANGE_RECEIVED',
    coalesce(nullif(trim(p_note), ''), format('What came back with exchange %s was received (%s line(s))', v_x ->> 'exchange_number', v_count)),
    null, null, jsonb_build_object('items', p_items, 'exchange_order_id', v_x ->> 'exchange_order_id'));
  perform public._order_log((v_x ->> 'exchange_order_id')::uuid, 'EXCHANGE_RECEIVED', 'The items the customer gave back were received', null, null,
    jsonb_build_object('items', p_items));
  perform public.log_audit('order.exchange_received', 'order', v_orig::text, null, p_items, jsonb_build_object('note', p_note));
  select * into v_order from public.orders where id = v_orig;
  return v_order;
end;
$$;

-- Receive return on a delivered order with an exchange on its way: the exchange's items.
select pg_temp.patch_fn('public._raw_process_order_return(uuid,jsonb,text)',
  $a$  if v_order.status not in ('FAILED_DELIVERY', 'RETURN_REQUESTED', 'RETURNING', 'PENDING_CANCEL', 'LOST') then$a$,
  $b$  if v_order.status = 'DELIVERED' and public._exchange_coming_back(p_order_id) is not null then return public._receive_exchange_items(p_order_id, p_items, p_note); end if; if v_order.status not in ('FAILED_DELIVERY', 'RETURN_REQUESTED', 'RETURNING', 'PENDING_CANCEL', 'LOST') then$b$);

-- The scanner: either parcel of an exchange, scanned in Returned mode, opens the items coming back.
select pg_temp.patch_fn('public.scan_parcel(text,text,uuid)',
  $a$      elsif v_order.status = 'DELIVERED' then$a$,
  $b$      elsif v_order.status = 'DELIVERED' and public._exchange_coming_back(v_order.id) is not null then v_recorded := public._exchange_coming_back(v_order.id); v_items := v_recorded -> 'items'; select * into v_order from public.orders where id = (v_recorded ->> 'order_id')::uuid for update; v_result := 'CHOOSE'; v_message := 'Exchange ' || (v_recorded ->> 'exchange_number') || ' — choose what came back'; elsif v_order.status = 'DELIVERED' then$b$);

-- 8. Who may call what -------------------------------------------------------------------------------------

revoke all on function public._courier_payout_totals(uuid), public._bill_courier_payout(uuid),
  public._courier_payout_parcel(uuid, text, text, uuid, timestamptz), public._finalize_courier_payouts(),
  public._exchange_coming_back(uuid), public._receive_exchange_items(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.cod_wallet_record_payout(uuid, jsonb), public.cod_wallet_balance_save(uuid, numeric, text)
  from public, anon, authenticated;
grant execute on function public.cod_wallet_record_payout(uuid, jsonb), public.cod_wallet_balance_save(uuid, numeric, text) to service_role;
revoke all on function public.cod_wallet_overview(), public.cod_wallet_payouts(date, date), public.cod_wallet_payout_lines(uuid),
  public.create_exchange_order(jsonb), public.order_exchange_info(uuid) from public, anon;
grant execute on function public.cod_wallet_overview(), public.cod_wallet_payouts(date, date), public.cod_wallet_payout_lines(uuid),
  public.create_exchange_order(jsonb), public.order_exchange_info(uuid) to authenticated, service_role;

-- 9. Steadfast's balance and payments, every 30 minutes (the courier function reads them per business) ---

do $$
declare
  v_cmd text := $job$
  select net.http_post(
    url := 'https://fullfilio.com/functions/v1/courier',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{"action": "wallet_cron"}'::jsonb,
    timeout_milliseconds := 120000)
$job$;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') or not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice 'pg_cron or pg_net missing: courier-wallet-sync not scheduled';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'courier-wallet-sync';
  perform cron.schedule('courier-wallet-sync', '23,53 * * * *', v_cmd);
end $$;

-- 7. Pathao's "paid" messages received before today -----------------------------------------------------

select public._tenancy_own_functions();

do $$
declare
  m record;
  e record;
begin
  for m in select id from public.merchants loop
    perform set_config('app.merchant_id', m.id::text, true);
    for e in select id from public.courier_webhook_events
             where merchant_id = m.id and provider = 'pathao' and event_type = 'order.paid'
               and nullif(payload ->> 'invoice_id', '') is not null and result in ('IGNORED', 'UNMATCHED', 'FAILED')
             order by received_at loop
      perform public._process_courier_webhook(e.id);
    end loop;
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

select public._tenancy_own_functions();
