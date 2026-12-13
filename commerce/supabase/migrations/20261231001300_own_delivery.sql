-- =============================================================================
-- Own Delivery (Phase 1): a business's in-house courier under its own brand name, riders, scan to update,
-- approvals in the rider app, delivery attempts, returns and the riders' cash. Plan: docs/OWN-DELIVERY.md.
--
--   * Feature own_delivery (BETA, off for everyone until launch) and the business's own switch
--     (settings.own_delivery). With either off, nothing here changes how Fullfilio behaves today.
--   * Permissions own_delivery.view / dispatch / manage / cash and rider.app; the Delivery man role.
--   * A parcel of the own courier is a normal shipment: booking issues the tracking code, every rider and
--     dispatch action goes through _apply_shipment_status, so the order, stock, finance, profit and the
--     store sync follow on their own. No SMS for this courier.
-- Safe to re-run.
-- =============================================================================

-- ---------------------------------------------------------------- the feature
insert into public.features (code, name, description, category, is_core, globally_enabled, release_stage, sort_order)
values ('own_delivery', 'Own Delivery', 'Your own riders under your own delivery brand: rider app, scan to update, cash and tracking',
        'couriers', false, false, 'BETA', 60)
on conflict (code) do nothing;

update public.plans set features = features || jsonb_build_object('own_delivery', true)
where not features ? 'own_delivery';

-- ---------------------------------------------------------------- permissions
insert into public.permissions (code, module, name) values
  ('own_delivery.view', 'Own delivery', 'See the Own Delivery tab, parcels, runs and riders'),
  ('own_delivery.dispatch', 'Own delivery', 'Assign riders, dispatch scan, reschedule, decide approvals and record outcomes for a rider'),
  ('own_delivery.manage', 'Own delivery', 'Riders, fees, settings and turning Own Delivery on or off'),
  ('own_delivery.cash', 'Own delivery', 'Riders'' cash: balances and receiving handovers'),
  ('rider.app', 'Own delivery', 'The rider app only: their own parcels, the customer''s name, phone and address, and the amount to collect')
on conflict (code) do nothing;

-- Which roles get which (OWNER has every permission already).
create or replace function public._od_role_grants()
returns table (role_code text, permission_code text)
language sql
immutable
as $$
  values ('ADMIN', 'own_delivery.view'), ('ADMIN', 'own_delivery.dispatch'), ('ADMIN', 'own_delivery.manage'),
         ('ADMIN', 'own_delivery.cash'), ('ADMIN', 'rider.app'),
         ('MANAGER', 'own_delivery.view'), ('MANAGER', 'own_delivery.dispatch'), ('MANAGER', 'own_delivery.cash'),
         ('ORDER_MANAGER', 'own_delivery.view'), ('ORDER_MANAGER', 'own_delivery.dispatch'),
         ('FINANCE_MANAGER', 'own_delivery.view'), ('FINANCE_MANAGER', 'own_delivery.cash')
$$;

-- The Delivery man role: the rider app and nothing else.
create or replace function public._seed_delivery_man_role(p_merchant uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role uuid;
begin
  insert into public.roles (merchant_id, code, name, description, is_system, rank)
  values (p_merchant, 'DELIVERY_MAN', 'Delivery man',
    'Delivers parcels with the rider app: sees only their own parcels, the customer''s name, phone and address, and the amount to collect. No prices, costs, profit, sales, reports or settings.',
    true, 20)
  on conflict do nothing;
  select id into v_role from public.roles where merchant_id = p_merchant and code = 'DELIVERY_MAN';
  if v_role is null then
    return;
  end if;
  insert into public.role_permissions (merchant_id, role_id, permission_id)
  select p_merchant, v_role, p.id from public.permissions p where p.code = 'rider.app'
  on conflict do nothing;
end;
$$;
revoke all on function public._seed_delivery_man_role(uuid) from public, anon, authenticated;

-- New stores: the extra grants when each role is made, and the Delivery man role after the Viewer role (the last one seeded).
create or replace function public._roles_seed_own_delivery()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.role_permissions (merchant_id, role_id, permission_id)
  select new.merchant_id, new.id, p.id
  from public._od_role_grants() g join public.permissions p on p.code = g.permission_code
  where g.role_code = new.code
  on conflict do nothing;
  if new.code = 'VIEWER' then
    perform public._seed_delivery_man_role(new.merchant_id);
  end if;
  return new;
end;
$$;
revoke all on function public._roles_seed_own_delivery() from public, anon, authenticated;
drop trigger if exists roles_seed_own_delivery on public.roles;
create trigger roles_seed_own_delivery after insert on public.roles for each row execute function public._roles_seed_own_delivery();

-- Existing stores, one at a time (the audit log belongs to that store).
do $$
declare m record;
begin
  for m in select id from public.merchants loop
    perform set_config('app.merchant_id', m.id::text, true);
    insert into public.role_permissions (merchant_id, role_id, permission_id)
    select r.merchant_id, r.id, p.id
    from public.roles r
    join public._od_role_grants() g on g.role_code = r.code
    join public.permissions p on p.code = g.permission_code
    where r.merchant_id = m.id
    on conflict do nothing;
    perform public._seed_delivery_man_role(m.id);
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

-- ---------------------------------------------------------------- tables
create table if not exists public.riders (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  profile_id uuid references public.profiles(id) on delete set null,
  name text not null check (length(btrim(name)) between 1 and 80),
  phone text check (phone is null or length(phone) <= 20),
  vehicle text not null default 'BIKE' check (vehicle in ('BIKE', 'CYCLE', 'FOOT', 'VAN')),
  zone_ids uuid[] not null default '{}',
  is_active boolean not null default true,
  cash_limit numeric(12,2) check (cash_limit is null or cash_limit >= 0),
  fee_overrides jsonb not null default '{}'::jsonb check (jsonb_typeof(fee_overrides) = 'object'),
  note text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists riders_profile_uniq on public.riders (merchant_id, profile_id) where profile_id is not null;
drop trigger if exists riders_updated_at on public.riders;
create trigger riders_updated_at before update on public.riders for each row execute function public.set_updated_at();

create table if not exists public.rider_fee_rules (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  outcome text not null check (outcome in ('DELIVERED', 'PARTIAL', 'PAID_RETURN', 'UNPAID_RETURN', 'FAILED_ATTEMPT', 'PICKUP')),
  zone_id uuid references public.delivery_zones(id) on delete cascade,
  amount numeric(12,2) not null check (amount >= 0 and amount <= 100000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists rider_fee_rules_uniq on public.rider_fee_rules (merchant_id, outcome, coalesce(zone_id, '00000000-0000-0000-0000-000000000000'::uuid));
drop trigger if exists rider_fee_rules_updated_at on public.rider_fee_rules;
create trigger rider_fee_rules_updated_at before update on public.rider_fee_rules for each row execute function public.set_updated_at();

create table if not exists public.delivery_runs (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  rider_id uuid not null references public.riders(id),
  run_date date not null,
  kind text not null default 'DELIVERY' check (kind in ('PICKUP', 'DELIVERY')),
  status text not null default 'OPEN' check (status in ('OPEN', 'CLOSED')),
  opened_by uuid,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists delivery_runs_open_uniq on public.delivery_runs (merchant_id, rider_id, run_date, kind) where status = 'OPEN';

create table if not exists public.own_delivery_approvals (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  rider_id uuid references public.riders(id),
  kind text not null check (kind in ('PARTIAL', 'AMOUNT_CHANGE', 'CHARGE_CHANGE', 'REFUSAL_RETURN', 'RESCHEDULE')),
  requested jsonb not null default '{}'::jsonb,
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  event_key text not null unique check (length(event_key) between 1 and 120),
  created_at timestamptz not null default now()
);
create index if not exists own_delivery_approvals_pending_idx on public.own_delivery_approvals (merchant_id, status, created_at);
create index if not exists own_delivery_approvals_shipment_idx on public.own_delivery_approvals (shipment_id, created_at desc);

create table if not exists public.own_parcels (
  shipment_id uuid primary key references public.shipments(id) on delete cascade,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  tracking_code text not null check (tracking_code ~ '^[A-Z]{2,4}[A-HJ-NP-Z2-9]{8}$'),
  rider_id uuid references public.riders(id),
  run_id uuid references public.delivery_runs(id) on delete set null,
  zone_id uuid references public.delivery_zones(id) on delete set null,
  attempt_count int not null default 0 check (attempt_count >= 0),
  max_attempts int not null default 3 check (max_attempts between 1 and 10),
  next_attempt_on date,
  collect_amount numeric(12,2) not null default 0 check (collect_amount >= 0),
  collected_amount numeric(12,2) not null default 0 check (collected_amount >= 0),
  return_type text check (return_type in ('PAID', 'UNPAID')),
  last_reason text,
  pending_approval_id uuid references public.own_delivery_approvals(id) on delete set null,
  proof_photo_path text check (proof_photo_path is null or length(proof_photo_path) <= 300),
  lat numeric(9,6),
  lng numeric(9,6),
  calls int not null default 0,
  last_call_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One code across every store: the public tracking page finds a parcel by it alone.
create unique index if not exists own_parcels_code_uniq on public.own_parcels (tracking_code);
create index if not exists own_parcels_rider_idx on public.own_parcels (merchant_id, rider_id);
drop trigger if exists own_parcels_updated_at on public.own_parcels;
create trigger own_parcels_updated_at before update on public.own_parcels for each row execute function public.set_updated_at();

create table if not exists public.delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  rider_id uuid references public.riders(id),
  attempt_no int not null,
  outcome text not null check (outcome in ('DELIVERED', 'PARTIAL', 'FAILED', 'ON_HOLD', 'RETURN')),
  reason text,
  note text check (note is null or length(note) <= 500),
  amount_collected numeric(12,2) not null default 0,
  proof text not null default 'NONE' check (proof in ('PHOTO', 'NONE')),
  approval_id uuid references public.own_delivery_approvals(id) on delete set null,
  occurred_at timestamptz not null default now(),
  recorded_by uuid,
  event_key text not null unique check (length(event_key) between 1 and 120)
);
create index if not exists delivery_attempts_shipment_idx on public.delivery_attempts (shipment_id, occurred_at);

create table if not exists public.rider_handovers (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  rider_id uuid not null references public.riders(id),
  expected_cash numeric(12,2) not null,
  received_cash numeric(12,2) not null check (received_cash >= 0),
  difference numeric(12,2) not null,
  returns_expected int not null default 0,
  returns_received int not null default 0,
  received_by uuid,
  note text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists rider_handovers_rider_idx on public.rider_handovers (merchant_id, rider_id, created_at desc);

create table if not exists public.rider_cash_ledger (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  rider_id uuid not null references public.riders(id),
  shipment_id uuid references public.shipments(id) on delete set null,
  kind text not null check (kind in ('COLLECTED', 'HANDED_OVER', 'FEE_KEPT', 'ADJUSTMENT')),
  amount numeric(12,2) not null,
  handover_id uuid references public.rider_handovers(id),
  note text check (note is null or length(note) <= 500),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists rider_cash_ledger_rider_idx on public.rider_cash_ledger (merchant_id, rider_id, created_at);

create table if not exists public.rider_earnings (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  rider_id uuid not null references public.riders(id),
  shipment_id uuid references public.shipments(id) on delete set null,
  outcome text not null check (outcome in ('DELIVERED', 'PARTIAL', 'PAID_RETURN', 'UNPAID_RETURN', 'FAILED_ATTEMPT', 'PICKUP')),
  amount numeric(12,2) not null check (amount >= 0),
  created_at timestamptz not null default now()
);
create index if not exists rider_earnings_rider_idx on public.rider_earnings (merchant_id, rider_id, created_at);

do $$
declare t text;
begin
  foreach t in array array['riders', 'rider_fee_rules', 'delivery_runs', 'own_delivery_approvals', 'own_parcels', 'delivery_attempts',
                           'rider_handovers', 'rider_cash_ledger', 'rider_earnings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format($p$create policy tenant_isolation on public.%I as restrictive for all to public
      using (merchant_id = (select public.current_merchant_id()))
      with check (merchant_id = (select public.current_merchant_id()) and not (select public._support_read_only()))$p$, t);
    execute format('drop policy if exists app_owner_all on public.%I', t);
    execute format('create policy app_owner_all on public.%I for all to app_owner using (true) with check (true)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('create index if not exists %I on public.%I (merchant_id)', left(t, 45) || '_merchant_idx', t);
  end loop;
end $$;

-- Fees paid to riders: kept from the cash at a handover (KEEP_FROM_CASH) or paid separately (PAY_SEPARATELY).
-- A rider's unpaid fees are their earnings less these.
create table if not exists public.rider_fee_payouts (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  rider_id uuid not null references public.riders(id),
  kind text not null check (kind in ('KEPT_FROM_CASH', 'PAID')),
  amount numeric(12,2) not null check (amount > 0),
  handover_id uuid references public.rider_handovers(id),
  note text check (note is null or length(note) <= 500),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists rider_fee_payouts_rider_idx on public.rider_fee_payouts (merchant_id, rider_id, created_at);
alter table public.rider_fee_payouts enable row level security;
drop policy if exists tenant_isolation on public.rider_fee_payouts;
create policy tenant_isolation on public.rider_fee_payouts as restrictive for all to public
  using (merchant_id = (select public.current_merchant_id()))
  with check (merchant_id = (select public.current_merchant_id()) and not (select public._support_read_only()));
drop policy if exists app_owner_all on public.rider_fee_payouts;
create policy app_owner_all on public.rider_fee_payouts for all to app_owner using (true) with check (true);
revoke all on public.rider_fee_payouts from anon, authenticated;
drop trigger if exists rider_fee_payouts_immutable on public.rider_fee_payouts;
create trigger rider_fee_payouts_immutable before update or delete on public.rider_fee_payouts for each row execute function public.prevent_mutation();

-- Permanent records: corrections are new rows, never edits.
drop trigger if exists delivery_attempts_immutable on public.delivery_attempts;
create trigger delivery_attempts_immutable before update or delete on public.delivery_attempts for each row execute function public.prevent_mutation();
drop trigger if exists rider_cash_ledger_immutable on public.rider_cash_ledger;
create trigger rider_cash_ledger_immutable before update or delete on public.rider_cash_ledger for each row execute function public.prevent_mutation();
drop trigger if exists rider_earnings_immutable on public.rider_earnings;
create trigger rider_earnings_immutable before update or delete on public.rider_earnings for each row execute function public.prevent_mutation();

drop trigger if exists riders_audit on public.riders;
create trigger riders_audit after insert or update or delete on public.riders for each row execute function public.audit_row_change();
drop trigger if exists rider_fee_rules_audit on public.rider_fee_rules;
create trigger rider_fee_rules_audit after insert or update or delete on public.rider_fee_rules for each row execute function public.audit_row_change();
drop trigger if exists own_delivery_approvals_audit on public.own_delivery_approvals;
create trigger own_delivery_approvals_audit after insert or update or delete on public.own_delivery_approvals for each row execute function public.audit_row_change();

-- A store reset may empty the permanent ones too (the Cloudflare copy reads this list).
create or replace function public._store_reset_tables()
returns text[]
language sql
immutable
as $$
  select array['inventory_movements', 'order_status_history', 'order_payments', 'order_merges', 'shipment_events',
               'shipment_charges', 'parcel_scans', 'fraud_reviews', 'fraud_checks', 'production_status_history',
               'finance_transactions', 'finance_account_movements',
               'delivery_attempts', 'rider_cash_ledger', 'rider_earnings', 'rider_fee_payouts']
$$;

-- ---------------------------------------------------------------- settings and helpers
create or replace function public._od_settings()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('enabled', false, 'brand_name', null, 'brand_logo', null, 'show_store_name_on_tracking', false,
           'tracking_prefix', null, 'max_attempts', 3, 'proof_required', 'NONE', 'approvals_enabled', true,
           'approval_types', jsonb_build_array('PARTIAL', 'AMOUNT_CHANGE', 'CHARGE_CHANGE'), 'dispatch_phone', null,
           'refusal_charge_source', 'ZONE_CHARGE', 'refusal_charge_amount', 0, 'fee_mode', 'KEEP_FROM_CASH',
           'show_rider_earnings', false, 'show_rider_on_tracking', true, 'rider_cash_limit', null, 'extra_cost_per_parcel', 0,
           'auto_assign_by_zone', false, 'courier_id', null)
      || coalesce((select s.value from public.settings s where s.key = 'own_delivery' and s.merchant_id = public.current_merchant_id()), '{}'::jsonb)
$$;

create or replace function public._od_on()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.feature_enabled('own_delivery') and coalesce((public._od_settings() ->> 'enabled')::boolean, false)
$$;

-- The permission, the feature, and (unless finishing what is already out) the business's own switch.
create or replace function public._od_require(p_permission text, p_allow_off boolean default false)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission(p_permission);
  perform public.require_feature('own_delivery');
  if not p_allow_off and not coalesce((public._od_settings() ->> 'enabled')::boolean, false) then
    raise exception 'FEATURE_OFF: Own Delivery is switched off for this business. Turn it on in Settings → Couriers.' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public._od_is_own_courier(p_courier uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.couriers c where c.id = p_courier and c.provider = 'own')
$$;

-- Is the order's parcel with the business's own delivery (no SMS for it)?
create or replace function public._od_order_is_own(p_order uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.shipments s join public.couriers c on c.id = s.courier_id
                 where s.order_id = p_order and s.is_active and c.provider = 'own')
$$;

create or replace function public._od_public_base()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select 'https://fullfilio.com'::text
$$;

-- The delivery zone an order falls in: its district or area named by a zone, else the default zone.
create or replace function public._od_zone_for_order(p_order uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select z.id
  from public.orders o
  join public.delivery_zones z on z.is_active
  where o.id = p_order
    and (lower(coalesce(o.shipping_area, '')) <> '' and lower(o.shipping_area) = any (select lower(a) from unnest(z.areas) a)
         or lower(coalesce(o.shipping_district, '')) <> '' and lower(o.shipping_district) = any (select lower(d) from unnest(z.districts) d)
         or z.is_default)
  order by (lower(coalesce(o.shipping_area, '')) <> '' and lower(o.shipping_area) = any (select lower(a) from unnest(z.areas) a)) desc,
           z.is_default, z.sort_order
  limit 1
$$;

-- The rider's fee for an outcome: the rider's own, else the zone's rule, else the rule for every zone, else the default.
create or replace function public._od_fee(p_outcome text, p_zone uuid, p_rider uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select nullif(r.fee_overrides ->> p_outcome, '')::numeric from public.riders r where r.id = p_rider),
    (select f.amount from public.rider_fee_rules f where f.outcome = p_outcome and f.zone_id = p_zone),
    (select f.amount from public.rider_fee_rules f where f.outcome = p_outcome and f.zone_id is null),
    case p_outcome when 'DELIVERED' then 40 when 'PARTIAL' then 40 when 'PAID_RETURN' then 20 else 0 end)
$$;

-- A new tracking code: the business's prefix and 8 letters and digits that cannot be misread (no 0, O, 1, I).
create or replace function public._od_new_code()
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_alpha constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_s jsonb := public._od_settings();
  v_prefix text := upper(coalesce(v_s ->> 'tracking_prefix', ''));
  v_code text := '';
  i int;
begin
  if v_prefix !~ '^[A-Z]{2,4}$' then
    v_prefix := left(upper(regexp_replace(coalesce(v_s ->> 'brand_name', ''), '[^A-Za-z]', '', 'g')), 2);
    if length(v_prefix) < 2 then v_prefix := 'OD'; end if;
  end if;
  for i in 1 .. 8 loop
    v_code := v_code || substr(v_alpha, 1 + floor(random() * 32)::int, 1);
  end loop;
  return v_prefix || v_code;
end;
$$;

-- The legal moves of an Own Delivery parcel.
create or replace function public._od_can_move(p_from public.shipment_status, p_to public.shipment_status)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select p_from = p_to
      or (p_from = 'PENDING' and p_to in ('BOOKED', 'CANCELLED'))
      or (p_from = 'BOOKED' and p_to in ('PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'CANCELLED'))
      or (p_from = 'PICKED_UP' and p_to in ('IN_TRANSIT', 'OUT_FOR_DELIVERY', 'CANCELLED'))
      or (p_from = 'IN_TRANSIT' and p_to = 'OUT_FOR_DELIVERY')
      or (p_from = 'OUT_FOR_DELIVERY' and p_to in ('DELIVERED', 'PARTIALLY_DELIVERED', 'FAILED', 'ON_HOLD', 'RETURNING'))
      or (p_from in ('FAILED', 'ON_HOLD') and p_to in ('OUT_FOR_DELIVERY', 'RETURNING'))
      or (p_from = 'RETURNING' and p_to = 'RETURNED')
$$;

-- ---------------------------------------------------------------- internal copies without the permission check
-- Rider and dispatch functions check their own permission, then use these. Made from the live definitions so the
-- public ones (and their behaviour) are untouched.
create or replace function pg_temp.od_internal(p_fn text, p_name text, p_new text, p_check text)
returns void
language plpgsql as $$
declare
  v text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
begin
  if position('FUNCTION public.' || p_name || '(' in v) = 0 or position(p_check in v) = 0 then
    raise exception 'own delivery: % has changed; make % by hand', p_fn, p_new;
  end if;
  v := replace(v, 'FUNCTION public.' || p_name || '(', 'FUNCTION public.' || p_new || '(');
  v := replace(v, p_check, '');
  execute v;
end $$;

select pg_temp.od_internal('public.apply_shipment_status(uuid,public.shipment_status,text,text,timestamptz,public.data_source,jsonb,text)',
  'apply_shipment_status', '_apply_shipment_status', $c$  perform public.require_permission('shipments.manage');
$c$);
select pg_temp.od_internal('public._raw_record_partial_delivery(uuid,jsonb,text)',
  '_raw_record_partial_delivery', '_record_partial_delivery', $c$  perform public.require_permission('orders.status');
$c$);
select pg_temp.od_internal('public.record_order_payment(uuid,public.order_payment_kind,public.payment_channel,numeric,text,text,text)',
  'record_order_payment', '_record_order_payment', $c$  perform public.require_permission('payments.record');
$c$);
revoke all on function public._apply_shipment_status(uuid, public.shipment_status, text, text, timestamptz, public.data_source, jsonb, text),
  public._record_partial_delivery(uuid, jsonb, text),
  public._record_order_payment(uuid, public.order_payment_kind, public.payment_channel, numeric, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- booking and the status machine
-- A parcel booked with the own courier gets its tracking code, BOOKED and its cost (the rider's DELIVERED fee for
-- the zone plus the business's extra cost per parcel, so profit per order stays right). Bookings stop while switched off.
create or replace function public._od_shipment_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_zone uuid;
begin
  if not public._od_is_own_courier(new.courier_id) then
    return new;
  end if;
  perform public.require_feature('own_delivery');
  if not coalesce((public._od_settings() ->> 'enabled')::boolean, false) then
    raise exception 'FEATURE_OFF: Own Delivery is switched off for this business. Turn it on in Settings → Couriers.' using errcode = 'P0001';
  end if;
  if new.tracking_number is null or new.tracking_number !~ '^[A-Z]{2,4}[A-HJ-NP-Z2-9]{8}$' then
    new.tracking_number := public._od_new_code();
  end if;
  if new.status = 'PENDING' then
    new.status := 'BOOKED';
  end if;
  v_zone := public._od_zone_for_order(new.order_id);
  new.shipping_cost := public._od_fee('DELIVERED', v_zone, null) + coalesce((public._od_settings() ->> 'extra_cost_per_parcel')::numeric, 0);
  return new;
end;
$$;

create or replace function public._od_shipment_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_s jsonb;
  v_zone uuid;
  v_rider uuid;
  v_code text := new.tracking_number;
  v_try int := 0;
begin
  if not public._od_is_own_courier(new.courier_id) then
    return null;
  end if;
  v_s := public._od_settings();
  v_zone := public._od_zone_for_order(new.order_id);
  if coalesce((v_s ->> 'auto_assign_by_zone')::boolean, false) and v_zone is not null then
    select r.id into v_rider from public.riders r
    where r.is_active and v_zone = any (r.zone_ids)
    order by (select count(*) from public.own_parcels p where p.rider_id = r.id
              and exists (select 1 from public.shipments s where s.id = p.shipment_id and s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY'))), r.created_at
    limit 1;
  end if;
  loop
    begin
      insert into public.own_parcels (shipment_id, merchant_id, tracking_code, rider_id, zone_id, max_attempts, collect_amount)
      values (new.id, new.merchant_id, v_code, v_rider, v_zone, greatest(1, least(10, coalesce((v_s ->> 'max_attempts')::int, 3))), new.cod_amount);
      exit;
    exception when unique_violation then
      v_try := v_try + 1;
      if v_try > 5 then raise; end if;
      v_code := public._od_new_code();
      update public.shipments set tracking_number = v_code where id = new.id;
    end;
  end loop;
  return null;
end;
$$;

-- The status machine holds for every way a parcel of the own courier changes (also apply_shipment_status by staff).
create or replace function public._od_shipment_before_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status is not distinct from old.status or not public._od_is_own_courier(new.courier_id) then
    return new;
  end if;
  if coalesce(current_setting('app.od_correct', true), '') = 'on' then
    return new;
  end if;
  if not public._od_can_move(old.status, new.status) then
    raise exception 'INVALID_TRANSITION: an Own Delivery parcel cannot go from % to %', lower(replace(old.status::text, '_', ' ')),
      lower(replace(new.status::text, '_', ' ')) using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists shipments_od_before_insert on public.shipments;
create trigger shipments_od_before_insert before insert on public.shipments for each row execute function public._od_shipment_before_insert();
drop trigger if exists shipments_od_after_insert on public.shipments;
create trigger shipments_od_after_insert after insert on public.shipments for each row execute function public._od_shipment_after_insert();
drop trigger if exists shipments_od_before_update on public.shipments;
create trigger shipments_od_before_update before update of status on public.shipments for each row execute function public._od_shipment_before_update();

-- ---------------------------------------------------------------- no SMS for this courier
create or replace function public._shipment_status_notifications()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_open boolean;
begin
  if not new.is_active then
    return null;
  end if;
  -- Own Delivery sends no messages: customers follow the parcel on its tracking page.
  if public._od_is_own_courier(new.courier_id) then
    return null;
  end if;
  select o.status not in ('DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED', 'RETURNING', 'RETURNED',
                          'CANCELLED', 'REJECTED_FRAUD', 'LOST')
  into v_open from public.orders o where o.id = new.order_id;
  if new.status = 'OUT_FOR_DELIVERY' and v_open then
    -- At most one a day: a parcel can go out again after a failed attempt.
    perform public._enqueue_order_notification(new.order_id, 'OUT_FOR_DELIVERY',
      new.id || ':' || (now() at time zone public.store_timezone())::date, null);
  elsif new.status in ('FAILED', 'ON_HOLD') and old.status in ('PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY') and v_open then
    -- On its way and the courier could not hand it over: ask the customer to call before it turns into a return.
    perform public._enqueue_order_notification(new.order_id, 'DELIVERY_FAILED',
      new.id || ':failed:' || (now() at time zone public.store_timezone())::date, null);
  elsif new.status = 'RETURNING' then
    perform public._enqueue_order_notification(new.order_id, 'RETURN_INITIATED', null, null);
  end if;
  return null;
end;
$$;

-- The order's own delivery messages (shipped, delivered, returned) are not queued for an Own Delivery parcel either.
do $$
declare
  v text := replace(pg_get_functiondef('public._enqueue_order_notification(uuid,public.notification_event,text,jsonb)'::regprocedure), E'\r', '');
  v_at text := $a$  if not exists (select 1 from public.notifications where event = p_event and is_enabled) then
    return 0;
  end if;$a$;
  v_hits int;
begin
  if position('_od_order_is_own' in v) > 0 then
    return;
  end if;
  v_hits := (length(v) - length(replace(v, v_at, ''))) / length(v_at);
  if v_hits <> 1 then
    raise exception 'own delivery: _enqueue_order_notification has changed (% matches)', v_hits;
  end if;
  v := replace(v, v_at, $b$  if p_event::text in ('ORDER_SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERY_FAILED', 'ORDER_DELIVERED', 'RETURN_INITIATED', 'ORDER_RETURNED')
     and public._od_order_is_own(p_order_id) then
    return 0;
  end if;
$b$ || v_at);
  execute v;
end $$;

-- ---------------------------------------------------------------- settings, switch, brand
create or replace function public.own_delivery_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_s jsonb := public._od_settings();
begin
  if not (public.has_permission('own_delivery.view') or public.has_permission('own_delivery.manage') or public.has_permission('settings.view')) then
    perform public.require_permission('own_delivery.view');
  end if;
  return v_s || jsonb_build_object(
    'feature', public.feature_enabled('own_delivery'),
    'active', public._od_on(),
    'courier', (select jsonb_build_object('id', c.id, 'name', c.name, 'is_active', c.is_active, 'tracking_url_template', c.tracking_url_template)
                from public.couriers c where c.id = nullif(v_s ->> 'courier_id', '')::uuid),
    'fee_rules', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'outcome', f.outcome, 'zone_id', f.zone_id, 'zone', z.name, 'amount', f.amount)
                                            order by f.outcome, z.name nulls first)
                           from public.rider_fee_rules f left join public.delivery_zones z on z.id = f.zone_id), '[]'::jsonb),
    'can_manage', public.has_permission('own_delivery.manage'),
    'can_dispatch', public.has_permission('own_delivery.dispatch'),
    'can_cash', public.has_permission('own_delivery.cash'),
    'public_base', public._od_public_base());
end;
$$;

create or replace function public._od_put_settings(p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.settings (key, value, is_public, description)
  values ('own_delivery', p, false, 'Own Delivery')
  on conflict (merchant_id, key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
end;
$$;

create or replace function public.own_delivery_set_enabled(p_on boolean, p_brand_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_s jsonb := public._od_settings();
  v_brand text := nullif(btrim(coalesce(p_brand_name, '')), '');
  v_courier uuid := nullif(v_s ->> 'courier_id', '')::uuid;
begin
  perform public._od_require('own_delivery.manage', true);
  if p_on then
    v_brand := coalesce(v_brand, nullif(v_s ->> 'brand_name', ''));
    if v_brand is null or length(v_brand) < 2 or length(v_brand) > 60 then
      raise exception 'VALIDATION: give your delivery brand a name (2 to 60 characters)' using errcode = '22023';
    end if;
    if v_courier is null or not exists (select 1 from public.couriers where id = v_courier) then
      insert into public.couriers (name, provider, api_enabled, api_status, tracking_url_template, notes, is_active)
      values (v_brand, 'own', true, 'CONNECTED', public._od_public_base() || '/t/{tracking}', 'Your own riders (Own Delivery)', true)
      returning id into v_courier;
    else
      update public.couriers set name = v_brand, is_active = true, api_enabled = true, api_status = 'CONNECTED' where id = v_courier;
    end if;
    if not exists (select 1 from public.rider_fee_rules) then
      insert into public.rider_fee_rules (outcome, amount)
      values ('DELIVERED', 40), ('PARTIAL', 40), ('PAID_RETURN', 20), ('UNPAID_RETURN', 0), ('FAILED_ATTEMPT', 0), ('PICKUP', 0);
    end if;
  elsif v_courier is not null then
    -- New bookings stop; parcels already out can still be finished and settled.
    update public.couriers set is_active = false where id = v_courier;
  end if;
  perform public._od_put_settings((v_s - 'courier_id') || jsonb_build_object('enabled', p_on, 'courier_id', v_courier)
    || case when v_brand is not null then jsonb_build_object('brand_name', v_brand) else '{}'::jsonb end);
  perform public.log_audit('own_delivery.switch', 'settings', 'own_delivery', jsonb_build_object('enabled', (v_s ->> 'enabled')::boolean),
    jsonb_build_object('enabled', p_on, 'brand_name', v_brand));
  return public.own_delivery_settings();
end;
$$;

create or replace function public.own_delivery_save_settings(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old jsonb := public._od_settings();
  v_new jsonb := v_old;
  v_brand text;
  v_types jsonb;
begin
  perform public._od_require('own_delivery.manage', true);
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'VALIDATION: nothing to save' using errcode = '22023';
  end if;
  if p ? 'brand_name' then
    v_brand := nullif(btrim(p ->> 'brand_name'), '');
    if v_brand is null or length(v_brand) < 2 or length(v_brand) > 60 then
      raise exception 'VALIDATION: give your delivery brand a name (2 to 60 characters)' using errcode = '22023';
    end if;
    v_new := v_new || jsonb_build_object('brand_name', v_brand);
  end if;
  if p ? 'brand_logo' then
    if p ->> 'brand_logo' is not null and (length(p ->> 'brand_logo') > 500 or (p ->> 'brand_logo') !~ '^(https://|/)') then
      raise exception 'VALIDATION: the logo must be an https link' using errcode = '22023';
    end if;
    v_new := v_new || jsonb_build_object('brand_logo', p -> 'brand_logo');
  end if;
  if p ? 'tracking_prefix' then
    if p ->> 'tracking_prefix' is not null and upper(p ->> 'tracking_prefix') !~ '^[A-Z]{2,4}$' then
      raise exception 'VALIDATION: the tracking prefix is 2 to 4 letters' using errcode = '22023';
    end if;
    v_new := v_new || jsonb_build_object('tracking_prefix', upper(p ->> 'tracking_prefix'));
  end if;
  if p ? 'max_attempts' then
    if coalesce((p ->> 'max_attempts')::int, 0) not between 1 and 10 then
      raise exception 'VALIDATION: delivery attempts are 1 to 10' using errcode = '22023';
    end if;
    v_new := v_new || jsonb_build_object('max_attempts', (p ->> 'max_attempts')::int);
  end if;
  if p ? 'proof_required' then
    if p ->> 'proof_required' not in ('NONE', 'PHOTO') then
      raise exception 'VALIDATION: proof is none or a photo' using errcode = '22023';
    end if;
    v_new := v_new || jsonb_build_object('proof_required', p ->> 'proof_required');
  end if;
  if p ? 'approval_types' then
    v_types := coalesce(p -> 'approval_types', '[]'::jsonb);
    if jsonb_typeof(v_types) <> 'array' or exists (select 1 from jsonb_array_elements_text(v_types) t
        where t not in ('PARTIAL', 'AMOUNT_CHANGE', 'CHARGE_CHANGE', 'REFUSAL_RETURN', 'RESCHEDULE')) then
      raise exception 'VALIDATION: unknown approval type' using errcode = '22023';
    end if;
    v_new := v_new || jsonb_build_object('approval_types', v_types);
  end if;
  if p ? 'dispatch_phone' then
    if p ->> 'dispatch_phone' is not null and (p ->> 'dispatch_phone') !~ '^[+0-9 -]{6,20}$' then
      raise exception 'VALIDATION: the office phone number does not look right' using errcode = '22023';
    end if;
    v_new := v_new || jsonb_build_object('dispatch_phone', p -> 'dispatch_phone');
  end if;
  if p ? 'refusal_charge_source' then
    if p ->> 'refusal_charge_source' not in ('ZONE_CHARGE', 'FIXED') then
      raise exception 'VALIDATION: the refusal charge is the zone''s delivery charge or a fixed amount' using errcode = '22023';
    end if;
    v_new := v_new || jsonb_build_object('refusal_charge_source', p ->> 'refusal_charge_source');
  end if;
  if p ? 'fee_mode' then
    if p ->> 'fee_mode' not in ('KEEP_FROM_CASH', 'PAY_SEPARATELY') then
      raise exception 'VALIDATION: unknown fee mode' using errcode = '22023';
    end if;
    v_new := v_new || jsonb_build_object('fee_mode', p ->> 'fee_mode');
  end if;
  -- Switches and amounts.
  v_new := v_new || coalesce((select jsonb_object_agg(k, case when jsonb_typeof(p -> k) = 'boolean' then p -> k else to_jsonb((p ->> k)::boolean) end)
    from unnest(array['show_store_name_on_tracking', 'approvals_enabled', 'show_rider_earnings', 'show_rider_on_tracking', 'auto_assign_by_zone']) k
    where p ? k and p -> k <> 'null'::jsonb), '{}'::jsonb);
  v_new := v_new || coalesce((select jsonb_object_agg(k, case when p -> k = 'null'::jsonb then 'null'::jsonb else to_jsonb(greatest(0, least(1000000, (p ->> k)::numeric))) end)
    from unnest(array['refusal_charge_amount', 'rider_cash_limit', 'extra_cost_per_parcel']) k where p ? k), '{}'::jsonb);
  perform public._od_put_settings(v_new);
  if v_brand is not null and nullif(v_new ->> 'courier_id', '') is not null then
    update public.couriers set name = v_brand where id = (v_new ->> 'courier_id')::uuid;
  end if;
  perform public.log_audit('own_delivery.settings', 'settings', 'own_delivery', v_old - 'courier_id', v_new - 'courier_id');
  return public.own_delivery_settings();
end;
$$;

-- ---------------------------------------------------------------- riders and fees
create or replace function public.riders_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._od_require('own_delivery.view', true);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'phone', r.phone, 'vehicle', r.vehicle, 'zone_ids', to_jsonb(r.zone_ids),
             'is_active', r.is_active, 'cash_limit', r.cash_limit, 'fee_overrides', r.fee_overrides, 'note', r.note, 'profile_id', r.profile_id,
             'login', (select coalesce(nullif(btrim(pr.full_name), ''), pr.email) from public.profiles pr where pr.id = r.profile_id),
             'cash_with_rider', coalesce((select sum(l.amount) from public.rider_cash_ledger l where l.rider_id = r.id), 0),
             'parcels_out', (select count(*) from public.own_parcels p join public.shipments s on s.id = p.shipment_id
                             where p.rider_id = r.id and s.status = 'OUT_FOR_DELIVERY'))
           order by r.is_active desc, r.name)
    from public.riders r), '[]'::jsonb);
end;
$$;

create or replace function public.rider_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_name text := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_profile uuid := nullif(p ->> 'profile_id', '')::uuid;
  v_zones uuid[];
  v_row public.riders;
begin
  perform public._od_require('own_delivery.manage', true);
  if v_name is null or length(v_name) > 80 then
    raise exception 'VALIDATION: give the rider a name' using errcode = '22023';
  end if;
  if p ->> 'phone' is not null and (p ->> 'phone') !~ '^[+0-9 -]{6,20}$' then
    raise exception 'VALIDATION: the rider''s phone number does not look right' using errcode = '22023';
  end if;
  if coalesce(p ->> 'vehicle', 'BIKE') not in ('BIKE', 'CYCLE', 'FOOT', 'VAN') then
    raise exception 'VALIDATION: unknown vehicle' using errcode = '22023';
  end if;
  if v_profile is not null and not exists (select 1 from public.profiles where id = v_profile and merchant_id = public.current_merchant_id()) then
    raise exception 'VALIDATION: that login is not on your team' using errcode = '22023';
  end if;
  select coalesce(array_agg(z.id), '{}') into v_zones from public.delivery_zones z
  where z.id::text in (select jsonb_array_elements_text(coalesce(p -> 'zone_ids', '[]'::jsonb)));
  if v_id is null then
    insert into public.riders (name, phone, vehicle, zone_ids, cash_limit, fee_overrides, note, profile_id, is_active)
    values (v_name, nullif(btrim(p ->> 'phone'), ''), coalesce(p ->> 'vehicle', 'BIKE'), v_zones, nullif(p ->> 'cash_limit', '')::numeric,
            coalesce(p -> 'fee_overrides', '{}'::jsonb), nullif(btrim(p ->> 'note'), ''), v_profile, coalesce((p ->> 'is_active')::boolean, true))
    returning * into v_row;
  else
    update public.riders set name = v_name, phone = nullif(btrim(p ->> 'phone'), ''), vehicle = coalesce(p ->> 'vehicle', vehicle), zone_ids = v_zones,
      cash_limit = nullif(p ->> 'cash_limit', '')::numeric, fee_overrides = coalesce(p -> 'fee_overrides', fee_overrides),
      note = nullif(btrim(p ->> 'note'), ''), profile_id = v_profile, is_active = coalesce((p ->> 'is_active')::boolean, is_active)
    where id = v_id returning * into v_row;
    if not found then
      raise exception 'NOT_FOUND: rider not found' using errcode = 'P0002';
    end if;
  end if;
  return to_jsonb(v_row);
exception when unique_violation then
  raise exception 'VALIDATION: that login is already a rider' using errcode = '22023';
end;
$$;

create or replace function public.rider_deactivate(p_rider uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.riders;
begin
  perform public._od_require('own_delivery.manage', true);
  update public.riders set is_active = false where id = p_rider returning * into v_row;
  if not found then
    raise exception 'NOT_FOUND: rider not found' using errcode = 'P0002';
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.rider_fee_rules_save(p_rules jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r jsonb;
begin
  perform public._od_require('own_delivery.manage', true);
  if jsonb_typeof(p_rules) <> 'array' then
    raise exception 'VALIDATION: send the fee rules as a list' using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(p_rules) loop
    if r ->> 'outcome' not in ('DELIVERED', 'PARTIAL', 'PAID_RETURN', 'UNPAID_RETURN', 'FAILED_ATTEMPT', 'PICKUP')
       or coalesce((r ->> 'amount')::numeric, -1) not between 0 and 100000 then
      raise exception 'VALIDATION: each fee needs an outcome and an amount from 0' using errcode = '22023';
    end if;
    if nullif(r ->> 'zone_id', '') is not null and not exists (select 1 from public.delivery_zones where id = (r ->> 'zone_id')::uuid) then
      raise exception 'VALIDATION: unknown delivery zone' using errcode = '22023';
    end if;
    if coalesce((r ->> 'remove')::boolean, false) then
      delete from public.rider_fee_rules where outcome = r ->> 'outcome' and zone_id is not distinct from nullif(r ->> 'zone_id', '')::uuid;
    else
      update public.rider_fee_rules set amount = (r ->> 'amount')::numeric
      where outcome = r ->> 'outcome' and zone_id is not distinct from nullif(r ->> 'zone_id', '')::uuid;
      if not found then
        insert into public.rider_fee_rules (outcome, zone_id, amount) values (r ->> 'outcome', nullif(r ->> 'zone_id', '')::uuid, (r ->> 'amount')::numeric);
      end if;
    end if;
  end loop;
  return public.own_delivery_settings() -> 'fee_rules';
end;
$$;

-- ---------------------------------------------------------------- outcomes (the one place a parcel's result is recorded)
-- The rider (or the office for the rider) records what happened at the door. p: outcome (DELIVERED, PARTIAL, FAILED,
-- ON_HOLD, RETURN), reason, note, items (the items coming back on a partial delivery: [{order_item_id, quantity}]),
-- amount (what was collected, when it differs), return_type (PAID, UNPAID) and charge (a paid return), date (ON_HOLD),
-- photo_path, lat, lng, event_key (the same key twice records once).
create or replace function public._od_reason_ok(p_reason text)
returns boolean
language sql
immutable
as $$
  select p_reason in ('CUSTOMER_REFUSED', 'NOT_REACHABLE', 'PHONE_OFF', 'WRONG_ADDRESS', 'ASKED_LATER_DATE', 'NO_MONEY', 'DAMAGED', 'OTHER')
$$;

-- A partial delivery names what the customer kept ("kept": [{order_item_id, quantity}], or "kept_item_ids": whole
-- lines kept) or what came back ("items"). Turned into the items coming back, which the rest of the code uses.
create or replace function public._od_items_from(p_order uuid, p jsonb)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p ? 'items' then p -> 'items'
    when p ? 'kept' or p ? 'kept_item_ids' then coalesce((
      select jsonb_agg(jsonb_build_object('order_item_id', oi.id, 'quantity', oi.quantity - k.kept))
      from public.order_items oi
      cross join lateral (select least(oi.quantity, greatest(0, coalesce(
          (select sum(greatest(coalesce((r ->> 'quantity')::int, 0), 0)) from jsonb_array_elements(coalesce(p -> 'kept', '[]'::jsonb)) r
            where (r ->> 'order_item_id')::uuid = oi.id),
          case when oi.id::text in (select jsonb_array_elements_text(coalesce(p -> 'kept_item_ids', '[]'::jsonb))) then oi.quantity end,
          0)))::int as kept) k
      where oi.order_id = p_order and oi.quantity - k.kept > 0), '[]'::jsonb)
    else '[]'::jsonb end
$$;

-- The value of the items coming back, and the units.
create or replace function public._od_items_back(p_order uuid, p_items jsonb)
returns table (value numeric, units int, all_units int)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(round(oi.line_total / oi.quantity * b.back, 2)), 0), coalesce(sum(b.back), 0)::int,
         (select coalesce(sum(quantity), 0)::int from public.order_items where order_id = p_order)
  from (select (r ->> 'order_item_id')::uuid as id, sum(greatest(coalesce((r ->> 'quantity')::int, 0), 0)) as back
        from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) r group by 1) b
  join public.order_items oi on oi.id = b.id and oi.order_id = p_order
$$;

-- The refusal charge for a paid return: the zone's delivery charge, or the business's fixed amount.
create or replace function public._od_refusal_charge(p_zone uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when public._od_settings() ->> 'refusal_charge_source' = 'FIXED'
              then coalesce((public._od_settings() ->> 'refusal_charge_amount')::numeric, 0)
              else coalesce((select z.charge from public.delivery_zones z where z.id = p_zone), 0) end
$$;

-- What a payload would change, for an approval (null: nothing to approve).
create or replace function public._od_approval_kind(p_parcel public.own_parcels, p jsonb)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case p ->> 'outcome'
    when 'PARTIAL' then 'PARTIAL'
    when 'DELIVERED' then case when p ? 'amount' and (p ->> 'amount')::numeric is distinct from p_parcel.collect_amount then 'AMOUNT_CHANGE' end
    when 'RETURN' then case when p ->> 'return_type' = 'PAID' and p ? 'charge'
                              and (p ->> 'charge')::numeric is distinct from public._od_refusal_charge(p_parcel.zone_id) then 'CHARGE_CHANGE'
                            else 'REFUSAL_RETURN' end
    when 'ON_HOLD' then 'RESCHEDULE'
  end
$$;

create or replace function public._od_outcome(p_shipment uuid, p jsonb, p_approval uuid, p_by text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_key text := coalesce(nullif(btrim(p ->> 'event_key'), ''), gen_random_uuid()::text);
  v_s jsonb := public._od_settings();
  v_par public.own_parcels;
  v_ship public.shipments;
  v_outcome text := upper(coalesce(p ->> 'outcome', ''));
  v_reason text := nullif(upper(btrim(coalesce(p ->> 'reason', ''))), '');
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_to public.shipment_status;
  v_amount numeric := 0;
  v_back record;
  v_date date;
  v_fee_outcome text;
  v_fee numeric := 0;
  v_attempt int;
  v_rts boolean := false;
  v_text text;
  v_photo text := nullif(btrim(coalesce(p ->> 'photo_path', '')), '');
begin
  if exists (select 1 from public.delivery_attempts where event_key = v_key) then
    return jsonb_build_object('duplicate', true, 'shipment_id', p_shipment);
  end if;
  select * into v_par from public.own_parcels where shipment_id = p_shipment for update;
  if not found then
    raise exception 'NOT_FOUND: parcel not found' using errcode = 'P0002';
  end if;
  select * into v_ship from public.shipments where id = p_shipment for update;
  if v_ship.status <> 'OUT_FOR_DELIVERY' then
    raise exception 'INVALID_TRANSITION: this parcel is not out for delivery (it is %)', lower(replace(v_ship.status::text, '_', ' ')) using errcode = 'P0001';
  end if;
  if v_par.rider_id is null then
    raise exception 'VALIDATION: this parcel has no rider' using errcode = '22023';
  end if;
  if v_outcome not in ('DELIVERED', 'PARTIAL', 'FAILED', 'ON_HOLD', 'RETURN') then
    raise exception 'VALIDATION: unknown outcome' using errcode = '22023';
  end if;
  if v_outcome in ('FAILED', 'ON_HOLD', 'RETURN') then
    if v_reason is null or not public._od_reason_ok(v_reason) then
      raise exception 'VALIDATION: choose a reason' using errcode = '22023';
    end if;
    if v_reason = 'OTHER' and v_note is null then
      raise exception 'VALIDATION: write what happened' using errcode = '22023';
    end if;
  end if;
  if v_outcome in ('DELIVERED', 'PARTIAL') and v_s ->> 'proof_required' = 'PHOTO' and v_photo is null and p_by = 'RIDER' then
    raise exception 'VALIDATION: take a photo of the parcel with the customer first' using errcode = '22023';
  end if;
  if v_photo is not null and length(v_photo) > 300 then
    raise exception 'VALIDATION: the photo link is too long' using errcode = '22023';
  end if;

  v_attempt := v_par.attempt_count + 1;
  if v_outcome = 'DELIVERED' then
    v_to := 'DELIVERED';
    v_amount := coalesce((p ->> 'amount')::numeric, v_par.collect_amount);
    v_fee_outcome := 'DELIVERED';
    v_text := 'Delivered';
  elsif v_outcome = 'PARTIAL' then
    p := p || jsonb_build_object('items', public._od_items_from(v_ship.order_id, p));
    select * into v_back from public._od_items_back(v_ship.order_id, p -> 'items');
    if v_back.units = 0 then
      raise exception 'VALIDATION: choose the items the customer gave back' using errcode = '22023';
    end if;
    if v_back.units >= v_back.all_units then
      raise exception 'VALIDATION: everything came back: record a return instead' using errcode = '22023';
    end if;
    v_to := 'PARTIALLY_DELIVERED';
    v_amount := coalesce((p ->> 'amount')::numeric, greatest(0, v_par.collect_amount - v_back.value));
    v_fee_outcome := 'PARTIAL';
    v_text := format('Partly delivered: %s item(s) coming back', v_back.units);
  elsif v_outcome = 'FAILED' then
    v_to := 'FAILED';
    v_fee_outcome := 'FAILED_ATTEMPT';
    v_rts := v_attempt >= v_par.max_attempts;
    v_text := 'Delivery attempt failed: ' || lower(replace(v_reason, '_', ' '));
  elsif v_outcome = 'ON_HOLD' then
    v_date := nullif(p ->> 'date', '')::date;
    if v_date is null or v_date < (now() at time zone public.store_timezone())::date then
      raise exception 'VALIDATION: choose the day to try again' using errcode = '22023';
    end if;
    v_to := 'ON_HOLD';
    v_text := 'On hold until ' || to_char(v_date, 'DD Mon YYYY');
  else
    if coalesce(p ->> 'return_type', '') not in ('PAID', 'UNPAID') then
      raise exception 'VALIDATION: say whether the customer paid the charge' using errcode = '22023';
    end if;
    v_to := 'RETURNING';
    if p ->> 'return_type' = 'PAID' then
      v_amount := coalesce((p ->> 'charge')::numeric, public._od_refusal_charge(v_par.zone_id));
      v_fee_outcome := 'PAID_RETURN';
    else
      v_fee_outcome := 'UNPAID_RETURN';
    end if;
    v_text := 'Refused: ' || case when p ->> 'return_type' = 'PAID' then 'the customer paid the charge' else 'nothing paid' end;
  end if;
  if v_amount < 0 or v_amount > 10000000 then
    raise exception 'VALIDATION: the amount does not look right' using errcode = '22023';
  end if;

  insert into public.delivery_attempts (merchant_id, shipment_id, rider_id, attempt_no, outcome, reason, note, amount_collected, proof, approval_id, recorded_by, event_key)
  values (v_par.merchant_id, p_shipment, v_par.rider_id, v_attempt, v_outcome, v_reason, v_note, v_amount,
          case when v_photo is not null then 'PHOTO' else 'NONE' end, p_approval, auth.uid(), v_key);

  perform public._apply_shipment_status(p_shipment, v_to, v_text || coalesce(' · ' || v_note, ''), null, null, 'MANUAL',
    jsonb_build_object('own_delivery', jsonb_build_object('by', p_by, 'outcome', v_outcome, 'reason', v_reason, 'amount', v_amount)), 'od:' || v_key);
  if v_outcome = 'PARTIAL' then
    perform public._record_partial_delivery(v_ship.order_id, p -> 'items', v_note);
  end if;
  if v_rts then
    perform public._apply_shipment_status(p_shipment, 'RETURNING', format('Returning after %s attempts', v_attempt), null, null, 'MANUAL',
      jsonb_build_object('own_delivery', jsonb_build_object('by', 'SYSTEM', 'outcome', 'MAX_ATTEMPTS')), 'od:' || v_key || ':rts');
    v_to := 'RETURNING';
  end if;

  update public.own_parcels set
    attempt_count = case when v_outcome in ('FAILED', 'ON_HOLD', 'RETURN') or v_outcome in ('DELIVERED', 'PARTIAL') then v_attempt else attempt_count end,
    collected_amount = collected_amount + v_amount,
    last_reason = coalesce(v_reason, last_reason),
    return_type = case when v_outcome = 'RETURN' then p ->> 'return_type' when v_rts then 'UNPAID' else return_type end,
    next_attempt_on = case when v_outcome = 'ON_HOLD' then v_date else next_attempt_on end,
    proof_photo_path = coalesce(v_photo, proof_photo_path),
    lat = coalesce(nullif(p ->> 'lat', '')::numeric, lat), lng = coalesce(nullif(p ->> 'lng', '')::numeric, lng),
    pending_approval_id = null
  where shipment_id = p_shipment;
  if v_amount > 0 then
    update public.shipments set collected_amount = v_amount where id = p_shipment;
    insert into public.rider_cash_ledger (merchant_id, rider_id, shipment_id, kind, amount, note, created_by)
    values (v_par.merchant_id, v_par.rider_id, p_shipment, 'COLLECTED', v_amount, v_text, auth.uid());
  end if;
  if v_fee_outcome is not null then
    v_fee := public._od_fee(v_fee_outcome, v_par.zone_id, v_par.rider_id);
    if v_fee > 0 then
      insert into public.rider_earnings (merchant_id, rider_id, shipment_id, outcome, amount)
      values (v_par.merchant_id, v_par.rider_id, p_shipment, v_fee_outcome, v_fee);
    end if;
  end if;
  return jsonb_build_object('shipment_id', p_shipment, 'status', v_to, 'collected', v_amount, 'attempt', v_attempt, 'returning_after_max', v_rts);
end;
$$;

-- An approval for a payload: the request, with the amounts the server works out.
create or replace function public._od_request(p_par public.own_parcels, p jsonb, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_key text := coalesce(nullif(btrim(p ->> 'event_key'), ''), gen_random_uuid()::text);
  v_row public.own_delivery_approvals;
  v_req jsonb := p;
  v_back record;
  v_order uuid;
begin
  select * into v_row from public.own_delivery_approvals where event_key = 'req:' || v_key;
  if found then
    return jsonb_build_object('status', 'PENDING_APPROVAL', 'approval', to_jsonb(v_row), 'duplicate', true);
  end if;
  if p_par.pending_approval_id is not null and exists (select 1 from public.own_delivery_approvals where id = p_par.pending_approval_id and status = 'PENDING') then
    raise exception 'VALIDATION: this parcel is waiting for approval already' using errcode = '22023';
  end if;
  select order_id into v_order from public.shipments where id = p_par.shipment_id;
  v_req := v_req || jsonb_build_object('old_amount', p_par.collect_amount);
  if p ->> 'outcome' = 'PARTIAL' then
    p := p || jsonb_build_object('items', public._od_items_from(v_order, p));
    v_req := (v_req - 'kept' - 'kept_item_ids') || jsonb_build_object('items', p -> 'items');
    select * into v_back from public._od_items_back(v_order, p -> 'items');
    if v_back.units = 0 then
      raise exception 'VALIDATION: choose the items the customer gave back' using errcode = '22023';
    end if;
    if v_back.units >= v_back.all_units then
      raise exception 'VALIDATION: everything came back: record a return instead' using errcode = '22023';
    end if;
    v_req := v_req || jsonb_build_object('returned_value', v_back.value,
      'new_amount', coalesce((p ->> 'amount')::numeric, greatest(0, p_par.collect_amount - v_back.value)),
      'items_back', coalesce((select jsonb_agg(jsonb_build_object('order_item_id', oi.id, 'name', oi.product_name, 'variant', oi.variant_title,
                                'quantity', (r ->> 'quantity')::int))
                              from jsonb_array_elements(p -> 'items') r join public.order_items oi on oi.id = (r ->> 'order_item_id')::uuid), '[]'::jsonb));
  elsif p ->> 'outcome' = 'RETURN' and p ->> 'return_type' = 'PAID' then
    v_req := v_req || jsonb_build_object('default_charge', public._od_refusal_charge(p_par.zone_id));
  end if;
  insert into public.own_delivery_approvals (merchant_id, shipment_id, rider_id, kind, requested, event_key)
  values (p_par.merchant_id, p_par.shipment_id, p_par.rider_id, p_kind, v_req - 'event_key', 'req:' || v_key)
  returning * into v_row;
  update public.own_parcels set pending_approval_id = v_row.id where shipment_id = p_par.shipment_id;
  return jsonb_build_object('status', 'PENDING_APPROVAL', 'approval', to_jsonb(v_row));
end;
$$;

-- ---------------------------------------------------------------- the rider
create or replace function public._od_me()
returns public.riders
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v public.riders;
begin
  perform public._od_require('rider.app', true);
  select * into v from public.riders where profile_id = auth.uid() and is_active;
  if not found then
    raise exception 'PERMISSION_DENIED: you are not set up as a rider yet. Ask the office to add you.' using errcode = '42501';
  end if;
  return v;
end;
$$;

-- One parcel as the rider sees it: no prices, costs or other orders; one figure, the amount to collect.
create or replace function public._od_rider_parcel_json(p_shipment uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'shipment_id', s.id, 'tracking_code', p.tracking_code, 'order_number', coalesce(o.order_number, o.web_number),
    'status', s.status, 'customer_name', o.customer_name, 'phone', o.customer_phone, 'address', o.shipping_address,
    'area', o.shipping_area, 'district', o.shipping_district, 'note', nullif(concat_ws(' · ', nullif(btrim(o.customer_note), ''), nullif(btrim(s.notes), '')), ''),
    'items', coalesce((select jsonb_agg(jsonb_build_object('order_item_id', oi.id, 'name', oi.product_name, 'variant', oi.variant_title, 'quantity', oi.quantity)
                                        order by oi.product_name) from public.order_items oi where oi.order_id = o.id), '[]'::jsonb),
    'collect', greatest(0, p.collect_amount - p.collected_amount), 'attempt_count', p.attempt_count, 'max_attempts', p.max_attempts,
    'next_attempt_on', p.next_attempt_on, 'calls', p.calls,
    -- The request as the rider may see it: what changes for them (the new amount to collect, the items coming back),
    -- never the value of the items or the old amount.
    'approval', (select jsonb_build_object('id', a.id, 'kind', a.kind, 'status', a.status, 'note', a.decision_note,
                                           'collect', coalesce(a.requested -> 'amount', a.requested -> 'charge', a.requested -> 'new_amount', a.requested -> 'default_charge'),
                                           'items_back', a.requested -> 'items_back', 'reason', a.requested -> 'reason', 'date', a.requested -> 'date',
                                           'created_at', a.created_at, 'decided_at', a.decided_at)
                 from public.own_delivery_approvals a where a.shipment_id = s.id order by a.created_at desc limit 1))
  from public.shipments s
  join public.own_parcels p on p.shipment_id = s.id
  join public.orders o on o.id = s.order_id
  where s.id = p_shipment
$$;

create or replace function public.rider_my_day()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me public.riders := public._od_me();
  v_s jsonb := public._od_settings();
  v_today date := (now() at time zone public.store_timezone())::date;
  v_cash numeric;
begin
  select coalesce(sum(amount), 0) into v_cash from public.rider_cash_ledger where rider_id = v_me.id;
  return jsonb_build_object(
    'rider', jsonb_build_object('id', v_me.id, 'name', v_me.name),
    'brand_name', v_s ->> 'brand_name', 'dispatch_phone', v_s ->> 'dispatch_phone', 'proof_required', v_s ->> 'proof_required',
    'parcels', coalesce((select jsonb_agg(public._od_rider_parcel_json(p.shipment_id) order by s.status <> 'OUT_FOR_DELIVERY', s.updated_at desc)
                         from public.own_parcels p join public.shipments s on s.id = p.shipment_id
                         where p.rider_id = v_me.id and s.is_active
                           and (s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'FAILED', 'ON_HOLD', 'RETURNING')
                                or (s.updated_at at time zone public.store_timezone())::date = v_today)), '[]'::jsonb),
    'counts', (select jsonb_build_object(
                 'out', count(*) filter (where s.status = 'OUT_FOR_DELIVERY'),
                 'delivered_today', count(*) filter (where s.status in ('DELIVERED', 'PARTIALLY_DELIVERED') and (s.delivered_at at time zone public.store_timezone())::date = v_today),
                 'returning', count(*) filter (where s.status = 'RETURNING'))
               from public.own_parcels p join public.shipments s on s.id = p.shipment_id where p.rider_id = v_me.id and s.is_active),
    'cash_with_you', v_cash,
    'earnings_today', case when coalesce((v_s ->> 'show_rider_earnings')::boolean, false)
      then (select coalesce(sum(e.amount), 0) from public.rider_earnings e where e.rider_id = v_me.id
            and (e.created_at at time zone public.store_timezone())::date = v_today) end);
end;
$$;

-- The rider's parcel by its code, order number or id; only their own.
create or replace function public._od_my_parcel(p_ref text)
returns public.own_parcels
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_me public.riders := public._od_me();
  v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '\s', '', 'g'));
  v public.own_parcels;
begin
  select p.* into v from public.own_parcels p join public.shipments s on s.id = p.shipment_id join public.orders o on o.id = s.order_id
  where p.rider_id = v_me.id and s.is_active
    and (p.shipment_id::text = lower(p_ref) or p.tracking_code = v_ref or upper(o.order_number) = v_ref or upper(coalesce(o.web_number, '')) = v_ref)
  limit 1;
  if v.shipment_id is null then
    raise exception 'NOT_FOUND: this parcel is not in your list' using errcode = 'P0002';
  end if;
  return v;
end;
$$;

create or replace function public.rider_parcel(p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  return public._od_rider_parcel_json((public._od_my_parcel(p_ref)).shipment_id);
end;
$$;

-- What the rider tapped. With approvals on for that kind, it waits for the office; otherwise it is recorded now.
create or replace function public.rider_record_outcome(p_shipment uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_par public.own_parcels := public._od_my_parcel(p_shipment::text);
  v_s jsonb := public._od_settings();
  v_kind text;
  v_res jsonb;
begin
  if p ? 'event_key' and exists (select 1 from public.delivery_attempts where event_key = p ->> 'event_key') then
    return public._od_rider_parcel_json(p_shipment) || jsonb_build_object('result', 'DUPLICATE');
  end if;
  if v_par.pending_approval_id is not null and exists (select 1 from public.own_delivery_approvals where id = v_par.pending_approval_id and status = 'PENDING') then
    raise exception 'VALIDATION: waiting for the office to approve. Call the office or cancel the request.' using errcode = '22023';
  end if;
  v_kind := public._od_approval_kind(v_par, p);
  if v_kind is not null and coalesce((v_s ->> 'approvals_enabled')::boolean, true)
     and coalesce(v_s -> 'approval_types', '[]'::jsonb) ? v_kind then
    v_res := public._od_request(v_par, p, v_kind);
    return public._od_rider_parcel_json(p_shipment) || jsonb_build_object('result', 'PENDING_APPROVAL', 'approval', v_res -> 'approval');
  end if;
  v_res := public._od_outcome(p_shipment, p, null, 'RIDER');
  return public._od_rider_parcel_json(p_shipment) || jsonb_build_object('result', 'DONE', 'outcome', v_res);
end;
$$;

-- An approval asked for on purpose (a different amount or charge), whatever the settings.
create or replace function public.rider_request_approval(p_shipment uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_par public.own_parcels := public._od_my_parcel(p_shipment::text);
  v_kind text := coalesce(nullif(p ->> 'kind', ''), public._od_approval_kind(v_par, p));
  v_ship public.shipments;
begin
  select * into v_ship from public.shipments where id = p_shipment;
  if v_ship.status <> 'OUT_FOR_DELIVERY' then
    raise exception 'INVALID_TRANSITION: this parcel is not out for delivery' using errcode = 'P0001';
  end if;
  if v_kind is null or v_kind not in ('PARTIAL', 'AMOUNT_CHANGE', 'CHARGE_CHANGE', 'REFUSAL_RETURN', 'RESCHEDULE') then
    raise exception 'VALIDATION: there is nothing to approve here' using errcode = '22023';
  end if;
  return public._od_rider_parcel_json(p_shipment) || jsonb_build_object('result', 'PENDING_APPROVAL', 'approval', public._od_request(v_par, p, v_kind) -> 'approval');
end;
$$;

create or replace function public.rider_cancel_approval(p_approval uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me public.riders := public._od_me();
  v_row public.own_delivery_approvals;
begin
  update public.own_delivery_approvals set status = 'CANCELLED', decided_at = now()
  where id = p_approval and rider_id = v_me.id and status = 'PENDING' returning * into v_row;
  if not found then
    raise exception 'NOT_FOUND: there is no request waiting' using errcode = 'P0002';
  end if;
  update public.own_parcels set pending_approval_id = null where shipment_id = v_row.shipment_id and pending_approval_id = v_row.id;
  return public._od_rider_parcel_json(v_row.shipment_id);
end;
$$;

create or replace function public.rider_log_call(p_shipment uuid, p_outcome text default 'ANSWERED')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_par public.own_parcels := public._od_my_parcel(p_shipment::text);
  v_order uuid;
begin
  if coalesce(p_outcome, 'ANSWERED') not in ('ANSWERED', 'NO_ANSWER', 'BUSY', 'SWITCHED_OFF', 'WRONG_NUMBER') then
    raise exception 'VALIDATION: unknown call outcome' using errcode = '22023';
  end if;
  select order_id into v_order from public.shipments where id = v_par.shipment_id;
  insert into public.parcel_calls (order_id, party, outcome, called_by) values (v_order, 'CUSTOMER', coalesce(p_outcome, 'ANSWERED'), auth.uid());
  update public.own_parcels set calls = calls + 1, last_call_at = now() where shipment_id = v_par.shipment_id;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.rider_my_cash()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me public.riders := public._od_me();
  v_s jsonb := public._od_settings();
  v_today date := (now() at time zone public.store_timezone())::date;
  v_show boolean := coalesce((v_s ->> 'show_rider_earnings')::boolean, false);
begin
  return jsonb_build_object(
    -- What they collected less what they handed over (and fees they kept at a handover).
    'cash_with_you', (select coalesce(sum(amount), 0) from public.rider_cash_ledger where rider_id = v_me.id),
    'collected_today', (select coalesce(sum(amount), 0) from public.rider_cash_ledger where rider_id = v_me.id and kind = 'COLLECTED'
                        and (created_at at time zone public.store_timezone())::date = v_today),
    'handed_over_today', (select coalesce(-sum(amount), 0) from public.rider_cash_ledger where rider_id = v_me.id and kind = 'HANDED_OVER'
                          and (created_at at time zone public.store_timezone())::date = v_today),
    'last_handover', (select jsonb_build_object('at', h.created_at, 'received', h.received_cash) from public.rider_handovers h
                      where h.rider_id = v_me.id order by h.created_at desc limit 1),
    'returns', coalesce((select jsonb_agg(jsonb_build_object('shipment_id', p.shipment_id, 'tracking_code', p.tracking_code,
                  'order_number', (select coalesce(o.order_number, o.web_number) from public.orders o where o.id = s.order_id),
                  'customer_name', (select o.customer_name from public.orders o where o.id = s.order_id)) order by s.updated_at)
                from public.own_parcels p join public.shipments s on s.id = p.shipment_id
                where p.rider_id = v_me.id and s.status = 'RETURNING'), '[]'::jsonb),
    'show_earnings', v_show,
    'earnings_today', case when v_show then (select coalesce(sum(e.amount), 0) from public.rider_earnings e where e.rider_id = v_me.id
                      and (e.created_at at time zone public.store_timezone())::date = v_today) end,
    'unpaid_fees', case when v_show then public._od_unpaid_fees(v_me.id) end);
end;
$$;

-- What the rider collects if the customer keeps these items (the server works it out; no prices go to the rider).
create or replace function public.rider_partial_preview(p_shipment uuid, p_kept jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_par public.own_parcels := public._od_my_parcel(p_shipment::text);
  v_order uuid;
  v_items jsonb;
  v_back record;
begin
  select order_id into v_order from public.shipments where id = v_par.shipment_id;
  v_items := public._od_items_from(v_order, case when jsonb_typeof(p_kept) = 'array' and (jsonb_array_length(p_kept) = 0 or jsonb_typeof(p_kept -> 0) = 'string')
                                                 then jsonb_build_object('kept_item_ids', p_kept) else jsonb_build_object('kept', p_kept) end);
  select * into v_back from public._od_items_back(v_order, v_items);
  return jsonb_build_object('collect', greatest(0, v_par.collect_amount - v_par.collected_amount - v_back.value),
    'units_back', v_back.units, 'units_kept', v_back.all_units - v_back.units);
end;
$$;

-- ---------------------------------------------------------------- dispatch
create or replace function public._od_open_run(p_rider uuid, p_kind text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone public.store_timezone())::date;
  v uuid;
begin
  select id into v from public.delivery_runs where rider_id = p_rider and run_date = v_today and kind = p_kind and status = 'OPEN';
  if v is null then
    insert into public.delivery_runs (rider_id, run_date, kind, opened_by) values (p_rider, v_today, p_kind, auth.uid()) returning id into v;
  end if;
  return v;
end;
$$;

create or replace function public._od_rider_ok(p_rider uuid)
returns public.riders
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v public.riders;
begin
  select * into v from public.riders where id = p_rider and is_active;
  if not found then
    raise exception 'NOT_FOUND: rider not found or switched off' using errcode = 'P0002';
  end if;
  return v;
end;
$$;


drop function if exists public.dispatch_assign(uuid[], uuid);
drop function if exists public.dispatch_scan(text, uuid, text);

-- A rider over their cash limit gets no new parcels until they hand over; the office can let them go anyway with a
-- reason (written to the audit log). Returns null when they may go, else the sentence to show.
create or replace function public._od_cash_check(p_rider public.riders, p_override text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit numeric := coalesce(p_rider.cash_limit, nullif(public._od_settings() ->> 'rider_cash_limit', '')::numeric);
  v_cash numeric;
begin
  if v_limit is null then
    return null;
  end if;
  select coalesce(sum(amount), 0) into v_cash from public.rider_cash_ledger where rider_id = p_rider.id;
  if v_cash < v_limit then
    return null;
  end if;
  if length(btrim(coalesce(p_override, ''))) >= 3 then
    perform public.log_audit('own_delivery.cash_limit_override', 'rider', p_rider.id::text, null,
      jsonb_build_object('cash', v_cash, 'limit', v_limit, 'reason', btrim(p_override)));
    return null;
  end if;
  return format('%s holds ৳%s in cash, over the ৳%s limit. Receive a handover first, or give a reason to send them anyway.',
    p_rider.name, to_char(v_cash, 'FM999,999,990'), to_char(v_limit, 'FM999,999,990'));
end;
$$;

create or replace function public.dispatch_assign(p_shipments uuid[], p_rider uuid, p_override text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rider public.riders;
  v_run uuid;
  v_n int;
  v_block text;
begin
  perform public._od_require('own_delivery.dispatch');
  v_rider := public._od_rider_ok(p_rider);
  v_block := public._od_cash_check(v_rider, p_override);
  if v_block is not null then
    raise exception 'CASH_LIMIT: %', v_block using errcode = 'P0001';
  end if;
  v_run := public._od_open_run(v_rider.id, 'DELIVERY');
  update public.own_parcels p set rider_id = v_rider.id, run_id = v_run
  from public.shipments s
  where s.id = p.shipment_id and p.shipment_id = any (p_shipments)
    and s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'FAILED', 'ON_HOLD');
  get diagnostics v_n = row_count;
  return jsonb_build_object('assigned', v_n, 'skipped', cardinality(p_shipments) - v_n);
end;
$$;

create or replace function public.dispatch_unassign(p_shipments uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n int;
begin
  perform public._od_require('own_delivery.dispatch', true);
  update public.own_parcels p set rider_id = null, run_id = null
  from public.shipments s
  where s.id = p.shipment_id and p.shipment_id = any (p_shipments)
    and s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'FAILED', 'ON_HOLD');
  get diagnostics v_n = row_count;
  return jsonb_build_object('unassigned', v_n, 'skipped', cardinality(p_shipments) - v_n);
end;
$$;

-- The office's scan: OUT hands the parcel to the rider (out for delivery), PICKUP and HUB record those steps.
create or replace function public.dispatch_scan(p_code text, p_rider uuid default null, p_action text default 'OUT', p_override text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  v_action text := upper(coalesce(p_action, 'OUT'));
  v_par public.own_parcels;
  v_ship public.shipments;
  v_rider public.riders;
  v_to public.shipment_status;
  v_block text;
  v_key text;
begin
  perform public._od_require('own_delivery.dispatch');
  if v_action not in ('OUT', 'PICKUP', 'HUB') then
    raise exception 'VALIDATION: unknown scan' using errcode = '22023';
  end if;
  select p.* into v_par from public.own_parcels p join public.shipments s on s.id = p.shipment_id join public.orders o on o.id = s.order_id
  where s.is_active and (p.tracking_code = v_code or upper(o.order_number) = v_code or upper(coalesce(o.web_number, '')) = v_code)
  limit 1;
  if v_par.shipment_id is null then
    return jsonb_build_object('result', 'NOT_FOUND', 'message', 'No Own Delivery parcel matches this code', 'code', v_code);
  end if;
  select * into v_ship from public.shipments where id = v_par.shipment_id for update;
  v_to := case v_action when 'OUT' then 'OUT_FOR_DELIVERY' when 'PICKUP' then 'PICKED_UP' else 'IN_TRANSIT' end;
  if p_rider is not null then
    v_rider := public._od_rider_ok(p_rider);
  elsif v_action = 'OUT' then
    if v_par.rider_id is null then
      raise exception 'VALIDATION: choose the rider first' using errcode = '22023';
    end if;
    v_rider := public._od_rider_ok(v_par.rider_id);
  end if;
  if v_ship.status = v_to and (v_rider.id is null or v_par.rider_id = v_rider.id) then
    return jsonb_build_object('result', 'ALREADY', 'message', 'Already ' || lower(replace(v_to::text, '_', ' ')),
      'parcel', public._od_parcel_json(v_par.shipment_id));
  end if;
  if not public._od_can_move(v_ship.status, v_to) then
    return jsonb_build_object('result', 'ERROR', 'message', format('This parcel is %s and cannot be %s', lower(replace(v_ship.status::text, '_', ' ')),
      lower(replace(v_to::text, '_', ' '))), 'parcel', public._od_parcel_json(v_par.shipment_id));
  end if;
  if v_action = 'OUT' then
    v_block := public._od_cash_check(v_rider, p_override);
    if v_block is not null then
      return jsonb_build_object('result', 'CASH_LIMIT', 'message', v_block, 'parcel', public._od_parcel_json(v_par.shipment_id));
    end if;
  end if;
  if v_rider.id is not null then
    update public.own_parcels set rider_id = v_rider.id,
      run_id = public._od_open_run(v_rider.id, case when v_action = 'PICKUP' then 'PICKUP' else 'DELIVERY' end)
    where shipment_id = v_par.shipment_id;
  end if;
  v_key := format('scan:%s:%s:%s', v_par.shipment_id, v_to, coalesce(v_par.attempt_count, 0));
  perform public._apply_shipment_status(v_par.shipment_id, v_to,
    case v_action when 'OUT' then 'Out for delivery with ' || v_rider.name when 'PICKUP' then 'Picked up' || coalesce(' by ' || v_rider.name, '') else 'At the hub' end,
    null, null, 'MANUAL', jsonb_build_object('own_delivery', jsonb_build_object('by', 'DISPATCH', 'scan', v_action)), v_key);
  if v_action = 'PICKUP' and v_rider.id is not null then
    insert into public.rider_earnings (rider_id, shipment_id, outcome, amount)
    select v_rider.id, v_par.shipment_id, 'PICKUP', public._od_fee('PICKUP', v_par.zone_id, v_rider.id)
    where public._od_fee('PICKUP', v_par.zone_id, v_rider.id) > 0;
  end if;
  return jsonb_build_object('result', 'OK', 'message', initcap(lower(replace(v_to::text, '_', ' '))), 'parcel', public._od_parcel_json(v_par.shipment_id));
end;
$$;

create or replace function public.own_parcel_reschedule(p_shipment uuid, p_date date, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ship public.shipments;
begin
  perform public._od_require('own_delivery.dispatch', true);
  select * into v_ship from public.shipments where id = p_shipment;
  if not found or not exists (select 1 from public.own_parcels where shipment_id = p_shipment) then
    raise exception 'NOT_FOUND: parcel not found' using errcode = 'P0002';
  end if;
  if p_date is null or p_date < (now() at time zone public.store_timezone())::date then
    raise exception 'VALIDATION: choose the day to try again' using errcode = '22023';
  end if;
  if v_ship.status = 'OUT_FOR_DELIVERY' then
    perform public._od_outcome(p_shipment, jsonb_build_object('outcome', 'ON_HOLD', 'reason', 'ASKED_LATER_DATE', 'date', p_date, 'note', p_note), null, 'DISPATCH');
  elsif v_ship.status in ('FAILED', 'ON_HOLD', 'BOOKED', 'PICKED_UP', 'IN_TRANSIT') then
    update public.own_parcels set next_attempt_on = p_date where shipment_id = p_shipment;
  else
    raise exception 'INVALID_TRANSITION: this parcel cannot be rescheduled now' using errcode = 'P0001';
  end if;
  return public._od_parcel_json(p_shipment);
end;
$$;

-- The office records the outcome for the rider (on the phone with them): no approval needed.
create or replace function public.own_parcel_record_outcome(p_shipment uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res jsonb;
begin
  perform public._od_require('own_delivery.dispatch', true);
  update public.own_delivery_approvals set status = 'CANCELLED', decided_by = auth.uid(), decided_at = now(),
    decision_note = 'Recorded by the office'
  where shipment_id = p_shipment and status = 'PENDING';
  v_res := public._od_outcome(p_shipment, p, null, 'DISPATCH');
  return public._od_parcel_json(p_shipment) || jsonb_build_object('outcome', v_res);
end;
$$;

-- Changing a parcel after it was delivered: managers only, with a reason, in the audit log.
create or replace function public.own_parcel_correct(p_shipment uuid, p_status public.shipment_status, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ship public.shipments;
begin
  perform public._od_require('own_delivery.manage', true);
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'VALIDATION: say why the parcel is changed' using errcode = '22023';
  end if;
  select * into v_ship from public.shipments where id = p_shipment;
  if not found or not exists (select 1 from public.own_parcels where shipment_id = p_shipment) then
    raise exception 'NOT_FOUND: parcel not found' using errcode = 'P0002';
  end if;
  perform set_config('app.od_correct', 'on', true);
  perform public._apply_shipment_status(p_shipment, p_status, 'Corrected: ' || btrim(p_reason), null, null, 'MANUAL',
    jsonb_build_object('own_delivery', jsonb_build_object('by', 'MANAGER', 'correction', true)), 'od:correct:' || gen_random_uuid());
  perform set_config('app.od_correct', '', true);
  perform public.log_audit('own_delivery.correct', 'shipment', p_shipment::text, jsonb_build_object('status', v_ship.status),
    jsonb_build_object('status', p_status, 'reason', btrim(p_reason)));
  return public._od_parcel_json(p_shipment);
end;
$$;

-- ---------------------------------------------------------------- approvals (office)
create or replace function public.own_delivery_approvals_list(p_status text default 'PENDING')
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._od_require('own_delivery.view', true);
  return jsonb_build_object(
    'pending', (select count(*) from public.own_delivery_approvals where status = 'PENDING'),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'status', a.status, 'requested', a.requested, 'created_at', a.created_at,
               'decided_at', a.decided_at, 'decision_note', a.decision_note,
               'decided_by', (select coalesce(nullif(btrim(pr.full_name), ''), pr.email) from public.profiles pr where pr.id = a.decided_by),
               'rider', (select r.name from public.riders r where r.id = a.rider_id),
               'parcel', public._od_parcel_json(a.shipment_id)) order by a.created_at desc)
      from (select * from public.own_delivery_approvals
            where p_status = 'ALL' or status = coalesce(p_status, 'PENDING') order by created_at desc limit 200) a), '[]'::jsonb));
end;
$$;

create or replace function public.own_delivery_approval_decide(p_approval uuid, p_approve boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.own_delivery_approvals;
  v_res jsonb;
begin
  perform public._od_require('own_delivery.dispatch', true);
  select * into v_row from public.own_delivery_approvals where id = p_approval for update;
  if not found then
    raise exception 'NOT_FOUND: request not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'PENDING' then
    raise exception 'VALIDATION: this request was already %', lower(v_row.status) using errcode = '22023';
  end if;
  update public.own_delivery_approvals set status = case when p_approve then 'APPROVED' else 'REJECTED' end, decided_by = auth.uid(),
    decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '')
  where id = p_approval returning * into v_row;
  update public.own_parcels set pending_approval_id = null where shipment_id = v_row.shipment_id and pending_approval_id = v_row.id;
  if p_approve then
    v_res := public._od_outcome(v_row.shipment_id,
      (v_row.requested - 'old_amount' - 'returned_value' - 'items_back' - 'default_charge' - 'new_amount')
        || case when v_row.kind = 'PARTIAL' and v_row.requested ? 'new_amount' and not v_row.requested ? 'amount'
                then jsonb_build_object('amount', v_row.requested -> 'new_amount') else '{}'::jsonb end
        || jsonb_build_object('event_key', 'appr:' || v_row.id), v_row.id, 'RIDER');
  end if;
  return jsonb_build_object('approval', to_jsonb(v_row), 'outcome', v_res, 'parcel', public._od_parcel_json(v_row.shipment_id));
end;
$$;

-- ---------------------------------------------------------------- the office's views
create or replace function public._od_parcel_json(p_shipment uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'shipment_id', s.id, 'order_id', o.id, 'order_number', coalesce(o.order_number, o.web_number), 'order_status', o.status,
    'tracking_code', p.tracking_code, 'status', s.status, 'customer_name', o.customer_name, 'phone', o.customer_phone,
    'address', o.shipping_address, 'area', o.shipping_area, 'district', o.shipping_district,
    'zone_id', p.zone_id, 'zone', (select z.name from public.delivery_zones z where z.id = p.zone_id),
    'rider_id', p.rider_id, 'rider', (select r.name from public.riders r where r.id = p.rider_id),
    'collect_amount', p.collect_amount, 'collected_amount', p.collected_amount, 'attempt_count', p.attempt_count, 'max_attempts', p.max_attempts,
    'next_attempt_on', p.next_attempt_on, 'return_type', p.return_type, 'last_reason', p.last_reason,
    'pending_approval_id', p.pending_approval_id, 'proof_photo_path', p.proof_photo_path, 'booked_at', s.created_at, 'updated_at', s.updated_at,
    'delivered_at', s.delivered_at)
  from public.own_parcels p join public.shipments s on s.id = p.shipment_id join public.orders o on o.id = s.order_id
  where p.shipment_id = p_shipment
$$;

-- Every Own Delivery parcel, filtered: stage (a parcel status, or PACKED / READY_TO_SHIP for the order's own stages),
-- rider, zone, booked between two days, and search by order number, tracking code or phone.
create or replace function public.own_parcels_list(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_stage text := nullif(upper(coalesce(p ->> 'stage', '')), '');
  v_q text := nullif(lower(btrim(coalesce(p ->> 'q', ''))), '');
  v_from date := nullif(p ->> 'from', '')::date;
  v_to date := nullif(p ->> 'to', '')::date;
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
  v_offset int := greatest(coalesce((p ->> 'offset')::int, 0), 0);
  v_total int;
  v_rows jsonb;
begin
  perform public._od_require('own_delivery.view', true);
  with base as (
    select p2.shipment_id, s.created_at
    from public.own_parcels p2 join public.shipments s on s.id = p2.shipment_id join public.orders o on o.id = s.order_id
    where s.is_active
      and (v_stage is null
           or (v_stage = 'PACKED' and o.status = 'PACKING') or (v_stage = 'READY_TO_SHIP' and o.status = 'READY_TO_SHIP')
           or (v_stage in ('PARTIAL', 'PARTIALLY_DELIVERED') and s.status = 'PARTIALLY_DELIVERED')
           or (v_stage in ('RTS', 'RETURNING') and s.status = 'RETURNING')
           or s.status::text = v_stage)
      and (case when nullif(p ->> 'rider_id', '') is null then true
                when p ->> 'rider_id' = 'none' then p2.rider_id is null
                else p2.rider_id::text = p ->> 'rider_id' end)
      and (nullif(p ->> 'zone_id', '') is null or p2.zone_id = (p ->> 'zone_id')::uuid)
      and (v_from is null or (s.created_at at time zone public.store_timezone())::date >= v_from)
      and (v_to is null or (s.created_at at time zone public.store_timezone())::date <= v_to)
      and (v_q is null or lower(p2.tracking_code) = v_q or lower(coalesce(o.order_number, '')) = v_q or lower(coalesce(o.web_number, '')) = v_q
           or o.customer_phone like '%' || regexp_replace(v_q, '[^0-9]', '', 'g') || '%' and length(regexp_replace(v_q, '[^0-9]', '', 'g')) >= 5)
  )
  select (select count(*) from base),
         coalesce((select jsonb_agg(public._od_parcel_json(b.shipment_id) order by b.created_at desc)
                   from (select * from base order by created_at desc limit v_limit offset v_offset) b), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;

-- One timeline for a parcel: the order's stages, the parcel's events, attempts, approvals, scans, calls and cash.
create or replace function public.own_parcel_timeline(p_shipment uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_order uuid;
begin
  perform public._od_require('own_delivery.view', true);
  select order_id into v_order from public.shipments where id = p_shipment;
  if v_order is null or not exists (select 1 from public.own_parcels where shipment_id = p_shipment) then
    raise exception 'NOT_FOUND: parcel not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('parcel', public._od_parcel_json(p_shipment), 'steps', coalesce((
    select jsonb_agg(x order by x ->> 'at') from (
      select jsonb_build_object('at', h.created_at, 'kind', 'ORDER', 'status', h.to_status, 'text', h.message) as x
        from public.order_status_history h where h.order_id = v_order and h.to_status in ('PACKING', 'READY_TO_SHIP')
      union all
      select jsonb_build_object('at', e.occurred_at, 'kind', 'PARCEL', 'status', e.status, 'text', e.description)
        from public.shipment_events e where e.shipment_id = p_shipment
      union all
      select jsonb_build_object('at', a.occurred_at, 'kind', 'ATTEMPT', 'status', a.outcome, 'text', concat_ws(' · ', a.reason, a.note),
               'amount', a.amount_collected, 'rider', (select r.name from public.riders r where r.id = a.rider_id), 'proof', a.proof)
        from public.delivery_attempts a where a.shipment_id = p_shipment
      union all
      select jsonb_build_object('at', ap.created_at, 'kind', 'APPROVAL', 'status', ap.status, 'text', ap.kind, 'note', ap.decision_note)
        from public.own_delivery_approvals ap where ap.shipment_id = p_shipment
      union all
      select jsonb_build_object('at', sc.created_at, 'kind', 'SCAN', 'status', sc.action, 'text', sc.message, 'by', sc.scanned_by_name)
        from public.parcel_scans sc where sc.order_id = v_order
      union all
      select jsonb_build_object('at', c.called_at, 'kind', 'CALL', 'status', c.outcome, 'text', c.party)
        from public.parcel_calls c where c.order_id = v_order
      union all
      select jsonb_build_object('at', l.created_at, 'kind', 'CASH', 'status', l.kind, 'amount', l.amount, 'text', l.note)
        from public.rider_cash_ledger l where l.shipment_id = p_shipment
    ) t), '[]'::jsonb));
end;
$$;

create or replace function public.own_delivery_overview(p_date date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_day date := coalesce(p_date, (now() at time zone public.store_timezone())::date);
  v_cash boolean := public.has_permission('own_delivery.cash');
  v jsonb;
begin
  perform public._od_require('own_delivery.view', true);
  select jsonb_build_object(
    'date', v_day,
    'to_dispatch', count(*) filter (where s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT')),
    'unassigned', count(*) filter (where s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT') and p.rider_id is null),
    'out_for_delivery', count(*) filter (where s.status = 'OUT_FOR_DELIVERY'),
    'delivered', count(*) filter (where s.status = 'DELIVERED' and (s.delivered_at at time zone public.store_timezone())::date = v_day),
    'partial', count(*) filter (where s.status = 'PARTIALLY_DELIVERED' and (s.delivered_at at time zone public.store_timezone())::date = v_day),
    'failed', count(*) filter (where s.status = 'FAILED'),
    'on_hold', count(*) filter (where s.status = 'ON_HOLD'),
    'rts', count(*) filter (where s.status = 'RETURNING'),
    'due_today', count(*) filter (where s.status in ('FAILED', 'ON_HOLD') and p.next_attempt_on <= v_day),
    'approvals', (select count(*) from public.own_delivery_approvals where status = 'PENDING'),
    'expected_out', case when v_cash then coalesce(sum(greatest(0, p.collect_amount - p.collected_amount)) filter (where s.status = 'OUT_FOR_DELIVERY'), 0) end)
  into v
  from public.own_parcels p join public.shipments s on s.id = p.shipment_id where s.is_active;
  if v_cash then
    v := v || jsonb_build_object(
      'cash_with_riders', (select coalesce(sum(amount), 0) from public.rider_cash_ledger),
      'collected_today', (select coalesce(sum(amount), 0) from public.rider_cash_ledger
                          where kind = 'COLLECTED' and (created_at at time zone public.store_timezone())::date = v_day),
      'handed_over_today', (select coalesce(-sum(amount), 0) from public.rider_cash_ledger
                            where kind = 'HANDED_OVER' and (created_at at time zone public.store_timezone())::date = v_day),
      'short_or_over_today', (select coalesce(sum(difference), 0) from public.rider_handovers
                              where (created_at at time zone public.store_timezone())::date = v_day));
  end if;
  return v;
end;
$$;

-- Today's runs: one line per rider with parcels on them or a run today.
create or replace function public.own_delivery_runs(p_date date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_day date := coalesce(p_date, (now() at time zone public.store_timezone())::date);
  v_cash boolean := public.has_permission('own_delivery.cash');
begin
  perform public._od_require('own_delivery.view', true);
  return coalesce((
    select jsonb_agg(x order by x ->> 'name') from (
      select jsonb_build_object('rider_id', r.id, 'name', r.name, 'phone', r.phone, 'vehicle', r.vehicle,
        'run_open', exists (select 1 from public.delivery_runs d where d.rider_id = r.id and d.run_date = v_day and d.status = 'OPEN'),
        'assigned', (select count(*) from public.own_parcels p join public.shipments s on s.id = p.shipment_id
                     where p.rider_id = r.id and s.is_active and s.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'FAILED', 'ON_HOLD')),
        'out', (select count(*) from public.own_parcels p join public.shipments s on s.id = p.shipment_id where p.rider_id = r.id and s.status = 'OUT_FOR_DELIVERY'),
        'returns_with_rider', (select count(*) from public.own_parcels p join public.shipments s on s.id = p.shipment_id where p.rider_id = r.id and s.status = 'RETURNING'),
        'outcomes', (select jsonb_build_object(
                       'delivered', count(*) filter (where a.outcome = 'DELIVERED'), 'partial', count(*) filter (where a.outcome = 'PARTIAL'),
                       'failed', count(*) filter (where a.outcome = 'FAILED'), 'on_hold', count(*) filter (where a.outcome = 'ON_HOLD'),
                       'returned', count(*) filter (where a.outcome = 'RETURN'))
                     from public.delivery_attempts a where a.rider_id = r.id and (a.occurred_at at time zone public.store_timezone())::date = v_day),
        'cash_with_rider', case when v_cash then (select coalesce(sum(l.amount), 0) from public.rider_cash_ledger l where l.rider_id = r.id) end,
        'cash_limit', case when v_cash then coalesce(r.cash_limit, nullif(public._od_settings() ->> 'rider_cash_limit', '')::numeric) end) as x
      from public.riders r
      where r.is_active or exists (select 1 from public.own_parcels p join public.shipments s on s.id = p.shipment_id
                                   where p.rider_id = r.id and s.status in ('OUT_FOR_DELIVERY', 'RETURNING'))) t), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- cash
create or replace function public.rider_balances()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone public.store_timezone())::date;
begin
  perform public._od_require('own_delivery.cash', true);
  return coalesce((
    select jsonb_agg(jsonb_build_object('rider_id', r.id, 'name', r.name, 'is_active', r.is_active,
             'balance', coalesce((select sum(l.amount) from public.rider_cash_ledger l where l.rider_id = r.id), 0),
             'collected_today', coalesce((select sum(l.amount) from public.rider_cash_ledger l where l.rider_id = r.id and l.kind = 'COLLECTED'
                                          and (l.created_at at time zone public.store_timezone())::date = v_today), 0),
             'returns_with_rider', (select count(*) from public.own_parcels p join public.shipments s on s.id = p.shipment_id
                                    where p.rider_id = r.id and s.status = 'RETURNING'),
             'unpaid_fees', public._od_unpaid_fees(r.id),
             'last_handover', (select jsonb_build_object('at', h.created_at, 'received', h.received_cash, 'difference', h.difference)
                               from public.rider_handovers h where h.rider_id = r.id order by h.created_at desc limit 1))
           order by r.name)
    from public.riders r), '[]'::jsonb);
end;
$$;

-- The rider hands over the cash (and the returns): expected is what they hold, the difference stays on their balance.
create or replace function public._od_unpaid_fees(p_rider uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select sum(amount) from public.rider_earnings where rider_id = p_rider), 0)
       - coalesce((select sum(amount) from public.rider_fee_payouts where rider_id = p_rider), 0)
$$;

-- The cash a rider hands over settles their parcels in the order they were collected: each parcel whose cash has now
-- reached the business is recorded as COD received on its order (the same record as a courier's COD settlement,
-- idempotency key cod:<shipment>), so the COD wallet, payments and profit stay right. A paid return only marks the
-- charge as received. A parcel whose cash is still short waits for the next handover.
create or replace function public._od_settle_cod(p_rider uuid, p_handover uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_paid_in numeric;
  v_settled numeric;
  v_left numeric;
  r record;
  v_due numeric;
  v_n int := 0;
begin
  -- Everything the rider collected that they no longer owe has reached the business (handed over, kept as fees,
  -- or adjusted away with a reason).
  select coalesce(sum(amount) filter (where kind = 'COLLECTED'), 0) - coalesce(sum(amount), 0)
  into v_paid_in from public.rider_cash_ledger where rider_id = p_rider;
  select coalesce(sum(s.collected_amount), 0) into v_settled
  from public.own_parcels p join public.shipments s on s.id = p.shipment_id
  where p.rider_id = p_rider and s.cod_collected_at is not null and coalesce(s.collected_amount, 0) > 0;
  v_left := v_paid_in - v_settled;
  for r in
    select s.id as shipment_id, s.order_id, s.status, s.collected_amount
    from public.own_parcels p join public.shipments s on s.id = p.shipment_id
    where p.rider_id = p_rider and s.cod_collected_at is null and coalesce(s.collected_amount, 0) > 0
    -- Oldest first; parcels finished at the same moment go smallest first, so the cash covers as many as it can
    -- and the order never depends on a random id.
    order by coalesce(s.delivered_at, s.updated_at), s.collected_amount, s.id
  loop
    exit when r.collected_amount > v_left;
    if r.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then
      select total_amount - amount_paid into v_due from public.orders where id = r.order_id;
      if least(r.collected_amount, v_due) > 0 then
        perform public._record_order_payment(r.order_id, 'COD', 'COURIER_COD', least(r.collected_amount, v_due),
          'handover:' || left(p_handover::text, 8), 'Cash handed over by the rider (Own Delivery)', 'cod:' || r.shipment_id);
      end if;
    end if;
    update public.shipments set cod_collected = r.collected_amount, cod_collected_at = now() where id = r.shipment_id;
    v_left := v_left - r.collected_amount;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- The rider hands over the cash and the returns. With KEEP_FROM_CASH the rider first keeps their unpaid fees
-- (FEE_KEPT). Expected = what they hold after that; whatever is short (or over) stays on their balance, never hidden.
create or replace function public.receive_handover(p_rider uuid, p_received numeric, p_returned_codes text[] default '{}', p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rider public.riders;
  v_s jsonb := public._od_settings();
  v_balance numeric;
  v_fees numeric := 0;
  v_expected numeric;
  v_codes text[] := coalesce((select array_agg(distinct upper(regexp_replace(c, '\s', '', 'g'))) from unnest(coalesce(p_returned_codes, '{}')) c), '{}');
  v_returns int;
  v_got int;
  v_row public.rider_handovers;
  v_settled int;
begin
  perform public._od_require('own_delivery.cash', true);
  select * into v_rider from public.riders where id = p_rider;
  if not found then
    raise exception 'NOT_FOUND: rider not found' using errcode = 'P0002';
  end if;
  if p_received is null or p_received < 0 or p_received > 100000000 then
    raise exception 'VALIDATION: enter the cash received' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('od-handover:' || p_rider::text, 0));
  select coalesce(sum(amount), 0) into v_balance from public.rider_cash_ledger where rider_id = p_rider;
  if v_s ->> 'fee_mode' = 'KEEP_FROM_CASH' then
    v_fees := greatest(0, least(public._od_unpaid_fees(p_rider), greatest(v_balance, 0)));
  end if;
  v_expected := v_balance - v_fees;
  select count(*), count(*) filter (where p.tracking_code = any (v_codes))
  into v_returns, v_got
  from public.own_parcels p join public.shipments s on s.id = p.shipment_id where p.rider_id = p_rider and s.status = 'RETURNING';
  insert into public.rider_handovers (rider_id, expected_cash, received_cash, difference, returns_expected, returns_received, received_by, note)
  values (p_rider, v_expected, p_received, p_received - v_expected, v_returns, v_got, auth.uid(), nullif(btrim(coalesce(p_note, '')), ''))
  returning * into v_row;
  if v_fees > 0 then
    insert into public.rider_cash_ledger (rider_id, kind, amount, handover_id, note, created_by)
    values (p_rider, 'FEE_KEPT', -v_fees, v_row.id, 'Fees kept from the cash', auth.uid());
    insert into public.rider_fee_payouts (rider_id, kind, amount, handover_id, created_by)
    values (p_rider, 'KEPT_FROM_CASH', v_fees, v_row.id, auth.uid());
  end if;
  if p_received > 0 then
    insert into public.rider_cash_ledger (rider_id, kind, amount, handover_id, note, created_by)
    values (p_rider, 'HANDED_OVER', -p_received, v_row.id, 'Cash handed over', auth.uid());
  end if;
  v_settled := public._od_settle_cod(p_rider, v_row.id);
  perform public.log_audit('own_delivery.handover', 'rider', p_rider::text, null,
    jsonb_build_object('expected', v_expected, 'received', p_received, 'fees_kept', v_fees, 'returns_expected', v_returns, 'returns_received', v_got));
  return to_jsonb(v_row) || jsonb_build_object('fees_kept', v_fees, 'balance_after', v_expected - p_received, 'parcels_settled', v_settled);
end;
$$;

-- What the office would expect at a handover now (shown before the cash is counted).
create or replace function public.rider_handover_preview(p_rider uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_balance numeric;
  v_fees numeric := 0;
begin
  perform public._od_require('own_delivery.cash', true);
  if not exists (select 1 from public.riders where id = p_rider) then
    raise exception 'NOT_FOUND: rider not found' using errcode = 'P0002';
  end if;
  select coalesce(sum(amount), 0) into v_balance from public.rider_cash_ledger where rider_id = p_rider;
  if public._od_settings() ->> 'fee_mode' = 'KEEP_FROM_CASH' then
    v_fees := greatest(0, least(public._od_unpaid_fees(p_rider), greatest(v_balance, 0)));
  end if;
  return jsonb_build_object('cash_with_rider', v_balance, 'fees_to_keep', v_fees, 'expected', v_balance - v_fees,
    'unpaid_fees', public._od_unpaid_fees(p_rider), 'fee_mode', public._od_settings() ->> 'fee_mode',
    'returns', coalesce((select jsonb_agg(public._od_parcel_json(p.shipment_id) order by s.updated_at)
                         from public.own_parcels p join public.shipments s on s.id = p.shipment_id
                         where p.rider_id = p_rider and s.status = 'RETURNING'), '[]'::jsonb));
end;
$$;

-- Fees paid to a rider separately (PAY_SEPARATELY), up to what is unpaid.
create or replace function public.rider_fee_pay(p_rider uuid, p_amount numeric, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_unpaid numeric;
begin
  perform public._od_require('own_delivery.cash', true);
  perform public.require_permission('finance.manage');
  perform pg_advisory_xact_lock(hashtextextended('od-handover:' || p_rider::text, 0));
  v_unpaid := public._od_unpaid_fees(p_rider);
  if p_amount is null or p_amount <= 0 or p_amount > v_unpaid then
    raise exception 'VALIDATION: pay between ৳1 and the ৳% unpaid', v_unpaid using errcode = '22023';
  end if;
  insert into public.rider_fee_payouts (rider_id, kind, amount, note, created_by)
  values (p_rider, 'PAID', p_amount, nullif(btrim(coalesce(p_note, '')), ''), auth.uid());
  perform public.log_audit('own_delivery.fee_paid', 'rider', p_rider::text, null, jsonb_build_object('amount', p_amount));
  return jsonb_build_object('unpaid_fees', v_unpaid - p_amount);
end;
$$;

-- One rider's cash: every ledger line and handover, newest first.
create or replace function public.rider_cash_history(p_rider uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._od_require('own_delivery.cash', true);
  return jsonb_build_object(
    'ledger', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', l.created_at, 'kind', l.kind, 'amount', l.amount, 'note', l.note,
                 'order_number', (select coalesce(o.order_number, o.web_number) from public.shipments s join public.orders o on o.id = s.order_id where s.id = l.shipment_id),
                 'by', (select coalesce(nullif(btrim(pr.full_name), ''), pr.email) from public.profiles pr where pr.id = l.created_by))
               order by l.created_at desc, l.id)
             from (select * from public.rider_cash_ledger where rider_id = p_rider order by created_at desc limit 300) l), '[]'::jsonb),
    'handovers', coalesce((select jsonb_agg(to_jsonb(h) || jsonb_build_object('received_by_name',
                 (select coalesce(nullif(btrim(pr.full_name), ''), pr.email) from public.profiles pr where pr.id = h.received_by)) order by h.created_at desc)
             from (select * from public.rider_handovers where rider_id = p_rider order by created_at desc limit 100) h), '[]'::jsonb),
    'unpaid_fees', public._od_unpaid_fees(p_rider));
end;
$$;

create or replace function public.rider_cash_adjust(p_rider uuid, p_amount numeric, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._od_require('own_delivery.cash', true);
  perform public.require_permission('finance.manage');
  if not exists (select 1 from public.riders where id = p_rider) then
    raise exception 'NOT_FOUND: rider not found' using errcode = 'P0002';
  end if;
  if p_amount is null or p_amount = 0 or abs(p_amount) > 10000000 then
    raise exception 'VALIDATION: enter the amount to add (or take away, with a minus)' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'VALIDATION: say why' using errcode = '22023';
  end if;
  insert into public.rider_cash_ledger (rider_id, kind, amount, note, created_by) values (p_rider, 'ADJUSTMENT', p_amount, btrim(p_reason), auth.uid());
  perform public.log_audit('own_delivery.cash_adjust', 'rider', p_rider::text, null, jsonb_build_object('amount', p_amount, 'reason', btrim(p_reason)));
  return jsonb_build_object('balance', (select coalesce(sum(amount), 0) from public.rider_cash_ledger where rider_id = p_rider));
end;
$$;

create or replace function public.own_delivery_report(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_cash boolean := public.has_permission('own_delivery.cash');
begin
  perform public._od_require('own_delivery.view', true);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'VALIDATION: choose a period of up to a year' using errcode = '22023';
  end if;
  return jsonb_build_object('from', p_from, 'to', p_to,
    'riders', coalesce((
      select jsonb_agg(x.row order by x.name) from (
        select r.name, jsonb_build_object('rider_id', r.id, 'name', r.name,
                 'assigned', (select count(*) from public.own_parcels p join public.shipments s on s.id = p.shipment_id
                              where p.rider_id = r.id and (s.created_at at time zone public.store_timezone())::date between p_from and p_to),
                 'delivered', count(a.id) filter (where a.outcome = 'DELIVERED'),
                 'partial', count(a.id) filter (where a.outcome = 'PARTIAL'),
                 'failed', count(a.id) filter (where a.outcome = 'FAILED'),
                 'on_hold', count(a.id) filter (where a.outcome = 'ON_HOLD'),
                 'returned', count(a.id) filter (where a.outcome = 'RETURN'),
                 'success_rate', case when count(a.id) filter (where a.outcome in ('DELIVERED', 'PARTIAL', 'RETURN')) = 0 then null
                                      else round(100.0 * count(a.id) filter (where a.outcome in ('DELIVERED', 'PARTIAL'))
                                                 / count(a.id) filter (where a.outcome in ('DELIVERED', 'PARTIAL', 'RETURN')), 1) end,
                 'average_attempts', round(avg(a.attempt_no) filter (where a.outcome in ('DELIVERED', 'PARTIAL', 'RETURN')), 2),
                 'collected', case when v_cash then coalesce(sum(a.amount_collected), 0) end,
                 'shortages', case when v_cash then (select coalesce(-sum(h.difference) filter (where h.difference < 0), 0) from public.rider_handovers h
                               where h.rider_id = r.id and (h.created_at at time zone public.store_timezone())::date between p_from and p_to) end,
                 'fees', case when v_cash then coalesce((select sum(e.amount) from public.rider_earnings e where e.rider_id = r.id
                                 and (e.created_at at time zone public.store_timezone())::date between p_from and p_to), 0) end) as row
        from public.riders r
        left join public.delivery_attempts a on a.rider_id = r.id and (a.occurred_at at time zone public.store_timezone())::date between p_from and p_to
        group by r.id, r.name) x), '[]'::jsonb),
    'zones', coalesce((
      select jsonb_agg(jsonb_build_object('zone_id', z.id, 'zone', coalesce(z.name, 'No zone'), 'finished', z.finished, 'delivered', z.delivered,
               'success_rate', case when z.finished = 0 then null else round(100.0 * z.delivered / z.finished, 1) end) order by z.name)
      from (select p.zone_id as id, (select name from public.delivery_zones where id = p.zone_id) as name,
                   count(*) filter (where a.outcome in ('DELIVERED', 'PARTIAL', 'RETURN')) as finished,
                   count(*) filter (where a.outcome in ('DELIVERED', 'PARTIAL')) as delivered
            from public.delivery_attempts a join public.own_parcels p on p.shipment_id = a.shipment_id
            where (a.occurred_at at time zone public.store_timezone())::date between p_from and p_to
            group by p.zone_id) z), '[]'::jsonb),
    'days', case when v_cash then coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'collected', d.collected, 'handed_over', d.handed_over, 'short_or_over', d.diff) order by d.day)
      from (select g::date as day,
                   (select coalesce(sum(amount), 0) from public.rider_cash_ledger where kind = 'COLLECTED' and (created_at at time zone public.store_timezone())::date = g::date) as collected,
                   (select coalesce(-sum(amount), 0) from public.rider_cash_ledger where kind = 'HANDED_OVER' and (created_at at time zone public.store_timezone())::date = g::date) as handed_over,
                   (select coalesce(sum(difference), 0) from public.rider_handovers where (created_at at time zone public.store_timezone())::date = g::date) as diff
            from generate_series(p_from, p_to, interval '1 day') g) d), '[]'::jsonb) end);
end;
$$;

-- ---------------------------------------------------------------- the public tracking page
-- Anyone with the code, on the platform address or the store's own domain. It finds the parcel in any store by its
-- code alone, so it runs outside the per-store isolation (tenancy_exempt_functions) and returns only what the page shows.
create or replace function public.track_parcel(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_par public.own_parcels;
  v_ship public.shipments;
  v_order public.orders;
  v_s jsonb;
  v_header uuid := public.current_merchant_id();
  v_rider public.riders;
  v_zone public.delivery_zones;
begin
  if v_code !~ '^[A-Z]{2,4}[A-HJ-NP-Z2-9]{8}$' then
    return null;
  end if;
  select * into v_par from public.own_parcels where tracking_code = v_code;
  if not found or (v_header is not null and v_header <> v_par.merchant_id) then
    return null;
  end if;
  if not public.feature_enabled('own_delivery', v_par.merchant_id) then
    return null;
  end if;
  select * into v_ship from public.shipments where id = v_par.shipment_id;
  if not v_ship.is_active then
    return null;
  end if;
  select * into v_order from public.orders where id = v_ship.order_id;
  select value into v_s from public.settings where merchant_id = v_par.merchant_id and key = 'own_delivery';
  v_s := coalesce(v_s, '{}'::jsonb);
  select * into v_rider from public.riders where id = v_par.rider_id;
  select * into v_zone from public.delivery_zones where id = v_par.zone_id;
  return jsonb_build_object(
    'code', v_code,
    'brand_name', coalesce(v_s ->> 'brand_name', (select name from public.couriers where id = v_ship.courier_id)),
    'brand_logo', v_s ->> 'brand_logo',
    'store_name', case when coalesce((v_s ->> 'show_store_name_on_tracking')::boolean, false)
                       then (select name from public.merchants where id = v_par.merchant_id) end,
    'status', v_ship.status,
    'order_stage', case when v_order.status in ('PACKING', 'READY_TO_SHIP') then v_order.status end,
    'steps', coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'at', e.occurred_at) order by e.occurred_at)
                       from public.shipment_events e where e.shipment_id = v_ship.id
                         and e.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'PARTIALLY_DELIVERED',
                                          'FAILED', 'ON_HOLD', 'RETURNING', 'RETURNED', 'CANCELLED')), '[]'::jsonb),
    'expected', case when v_ship.status in ('FAILED', 'ON_HOLD') then to_jsonb(v_par.next_attempt_on)
                     when v_ship.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY') then to_jsonb(v_zone.estimated_days) end,
    'amount_to_pay', case when v_ship.status in ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'FAILED', 'ON_HOLD')
                          then greatest(0, v_par.collect_amount - v_par.collected_amount) end,
    'rider', case when v_ship.status = 'OUT_FOR_DELIVERY' and coalesce((v_s ->> 'show_rider_on_tracking')::boolean, true) and v_rider.id is not null
                  then jsonb_build_object('name', split_part(btrim(v_rider.name), ' ', 1), 'phone', v_rider.phone) end);
end;
$$;

insert into public.tenancy_exempt_functions (name, reason)
values ('track_parcel', 'Public parcel tracking by its code: finds the parcel in any store by the code alone and returns only what the public page shows')
on conflict do nothing;

-- ---------------------------------------------------------------- proof photos (private)
-- Riders upload into their store's folder; staff who can see Own Delivery read them through 5-minute signed links.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('delivery-proof', 'delivery-proof', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists "delivery proof read" on storage.objects;
create policy "delivery proof read" on storage.objects for select to authenticated
  using (bucket_id = 'delivery-proof' and (storage.foldername(name))[1] = (select public.current_merchant_id())::text
         and ((select public.has_permission('own_delivery.view')) or (select public.has_permission('rider.app'))));
drop policy if exists "delivery proof write" on storage.objects;
create policy "delivery proof write" on storage.objects for insert to authenticated
  with check (bucket_id = 'delivery-proof' and (storage.foldername(name))[1] = (select public.current_merchant_id())::text
              and ((select public.has_permission('rider.app')) or (select public.has_permission('own_delivery.dispatch'))));

do $$
declare
  v text := replace(pg_get_functiondef('public.file_access(text,text)'::regprocedure), E'\r', '');
  v_at text := '    when ''documents'' then case p_action';
begin
  if position('delivery-proof' in v) > 0 then
    return;
  end if;
  if position(v_at in v) = 0 then
    raise exception 'own delivery: file_access has changed; add the delivery-proof bucket by hand';
  end if;
  v := replace(v, v_at, $b$    when 'delivery-proof' then case p_action
      when 'read' then public.has_permission('own_delivery.view') or public.has_permission('rider.app')
      when 'write' then public.has_permission('rider.app') or public.has_permission('own_delivery.dispatch') end
$b$ || v_at);
  execute v;
end $$;

-- ---------------------------------------------------------------- store reset
do $$
declare
  d text := replace(pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure), E'\r', '');
  v_at text := '  delete from public.parcel_scans where merchant_id = p_merchant;';
begin
  if d !~ 'own_parcels' then
    if position(v_at in d) = 0 then
      raise notice 'platform_store_reset: the parcel scans step was not found; Own Delivery records are removed with their orders';
    else
      d := replace(d, v_at,
        '  delete from public.own_delivery_approvals where merchant_id = p_merchant;' || chr(10) ||
        '  delete from public.delivery_attempts where merchant_id = p_merchant;' || chr(10) ||
        '  delete from public.rider_cash_ledger where merchant_id = p_merchant;' || chr(10) ||
        '  delete from public.rider_earnings where merchant_id = p_merchant;' || chr(10) ||
        '  delete from public.rider_handovers where merchant_id = p_merchant;' || chr(10) ||
        '  delete from public.own_parcels where merchant_id = p_merchant;' || chr(10) ||
        '  delete from public.delivery_runs where merchant_id = p_merchant;' || chr(10) || v_at);
      execute d;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public._od_role_grants(), public._od_settings(), public._od_on(), public._od_require(text, boolean), public._od_is_own_courier(uuid),
  public._od_order_is_own(uuid), public._od_public_base(), public._od_zone_for_order(uuid), public._od_fee(text, uuid, uuid), public._od_new_code(),
  public._od_can_move(public.shipment_status, public.shipment_status), public._od_shipment_before_insert(), public._od_shipment_after_insert(),
  public._od_shipment_before_update(), public._od_put_settings(jsonb), public._od_reason_ok(text), public._od_items_back(uuid, jsonb),
  public._od_refusal_charge(uuid), public._od_approval_kind(public.own_parcels, jsonb), public._od_outcome(uuid, jsonb, uuid, text),
  public._od_request(public.own_parcels, jsonb, text), public._od_me(), public._od_rider_parcel_json(uuid), public._od_my_parcel(text),
  public._od_open_run(uuid, text), public._od_rider_ok(uuid), public._od_parcel_json(uuid),
  public._od_items_from(uuid, jsonb), public._od_cash_check(public.riders, text), public._od_unpaid_fees(uuid), public._od_settle_cod(uuid, uuid)
  from public, anon, authenticated;

revoke all on function public.own_delivery_settings(), public.own_delivery_set_enabled(boolean, text), public.own_delivery_save_settings(jsonb),
  public.riders_list(), public.rider_save(jsonb), public.rider_deactivate(uuid), public.rider_fee_rules_save(jsonb),
  public.rider_my_day(), public.rider_parcel(text), public.rider_record_outcome(uuid, jsonb), public.rider_request_approval(uuid, jsonb),
  public.rider_cancel_approval(uuid), public.rider_log_call(uuid, text), public.rider_my_cash(),
  public.dispatch_assign(uuid[], uuid, text), public.dispatch_unassign(uuid[]), public.dispatch_scan(text, uuid, text, text),
  public.own_parcel_reschedule(uuid, date, text), public.own_parcel_record_outcome(uuid, jsonb), public.own_parcel_correct(uuid, public.shipment_status, text),
  public.own_delivery_approvals_list(text), public.own_delivery_approval_decide(uuid, boolean, text), public.own_parcels_list(jsonb),
  public.own_parcel_timeline(uuid), public.own_delivery_overview(date), public.rider_balances(), public.receive_handover(uuid, numeric, text[], text),
  public.rider_cash_adjust(uuid, numeric, text), public.own_delivery_report(date, date),
  public.rider_handover_preview(uuid), public.rider_fee_pay(uuid, numeric, text), public.rider_cash_history(uuid),
  public.own_delivery_runs(date), public.rider_partial_preview(uuid, jsonb)
  from public, anon;
grant execute on function public.own_delivery_settings(), public.own_delivery_set_enabled(boolean, text), public.own_delivery_save_settings(jsonb),
  public.riders_list(), public.rider_save(jsonb), public.rider_deactivate(uuid), public.rider_fee_rules_save(jsonb),
  public.rider_my_day(), public.rider_parcel(text), public.rider_record_outcome(uuid, jsonb), public.rider_request_approval(uuid, jsonb),
  public.rider_cancel_approval(uuid), public.rider_log_call(uuid, text), public.rider_my_cash(),
  public.dispatch_assign(uuid[], uuid, text), public.dispatch_unassign(uuid[]), public.dispatch_scan(text, uuid, text, text),
  public.own_parcel_reschedule(uuid, date, text), public.own_parcel_record_outcome(uuid, jsonb), public.own_parcel_correct(uuid, public.shipment_status, text),
  public.own_delivery_approvals_list(text), public.own_delivery_approval_decide(uuid, boolean, text), public.own_parcels_list(jsonb),
  public.own_parcel_timeline(uuid), public.own_delivery_overview(date), public.rider_balances(), public.receive_handover(uuid, numeric, text[], text),
  public.rider_cash_adjust(uuid, numeric, text), public.own_delivery_report(date, date),
  public.rider_handover_preview(uuid), public.rider_fee_pay(uuid, numeric, text), public.rider_cash_history(uuid),
  public.own_delivery_runs(date), public.rider_partial_preview(uuid, jsonb)
  to authenticated, service_role;

revoke all on function public.track_parcel(text) from public;
grant execute on function public.track_parcel(text) to anon, authenticated, service_role;

select public._tenancy_own_functions();
