-- SQL 39 (17 Dec 2026, the owner's ask): find parcels by where they are and how old they are.
--
--   _parcel_stage(shipment): the parcel's stage in a word the team uses: PENDING (booked, waiting for pickup),
--   PICKUP_FAILED (held before it was ever picked up, or the courier said pickup failed), PICKED, IN_TRANSIT,
--   OUT_FOR_DELIVERY, ON_HOLD, DELIVERED, PARTIAL, PAID (delivered and the courier's payout for it is settled),
--   DELIVERY_FAILED, RETURNING (return marked), RETURNED, CANCELLED.
--   The order list (admin_search_orders) gives each order's shipment its stage, and takes two new filters:
--     parcel: [stages]                         orders whose active parcel is at one of these stages
--     parcel_age_min / parcel_age_max: days    days since the parcel was booked with the courier
--
-- admin_search_orders is patched in place (CREATE OR REPLACE keeps its owner and grants). Safe to run again; run after SQL 38.

create or replace function public._parcel_stage(p_shipment uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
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
  from public.shipments s where s.id = p_shipment
$$;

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
    raise exception 'order list: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.
-- 1. Each order's parcel carries its stage.
select pg_temp.patch_fn('public.admin_search_orders(jsonb,text,text,integer,integer)',
  $a$'status', s.status, 'booked_at', s.created_at,$a$,
  $b$'status', s.status, 'stage', public._parcel_stage(s.id), 'booked_at', s.created_at,$b$);

-- 2. The parcel and parcel age filters.
select pg_temp.patch_fn('public.admin_search_orders(jsonb,text,text,integer,integer)',
  $a$ and (jsonb_typeof(p_filters -> 'ids') is distinct from 'array' or o.id::text in (select jsonb_array_elements_text(p_filters -> 'ids')))$a$,
  $b$ and (jsonb_typeof(p_filters -> 'ids') is distinct from 'array' or o.id::text in (select jsonb_array_elements_text(p_filters -> 'ids'))) and (jsonb_typeof(p_filters -> 'parcel') is distinct from 'array' or exists (select 1 from public.shipments ps where ps.order_id = o.id and ps.is_active and public._parcel_stage(ps.id) in (select jsonb_array_elements_text(p_filters -> 'parcel')))) and ((coalesce(p_filters ->> 'parcel_age_min', '') !~ '^\d{1,4}$' and coalesce(p_filters ->> 'parcel_age_max', '') !~ '^\d{1,4}$') or exists (select 1 from public.shipments pa where pa.order_id = o.id and pa.is_active and (coalesce(p_filters ->> 'parcel_age_min', '') !~ '^\d{1,4}$' or pa.created_at <= now() - make_interval(days => (p_filters ->> 'parcel_age_min')::int)) and (coalesce(p_filters ->> 'parcel_age_max', '') !~ '^\d{1,4}$' or pa.created_at > now() - make_interval(days => (p_filters ->> 'parcel_age_max')::int + 1))))$b$);

revoke all on function public._parcel_stage(uuid) from public, anon;
grant execute on function public._parcel_stage(uuid) to authenticated, service_role;

select public._tenancy_own_functions();
