-- SQL 40 (17 Dec 2026, the owner's ask): the status button in Approved Orders shows the courier's own status in
-- short (Pathao: Pickup requested, Picked, At sorting hub, In transit, Delivered …), not ours. A parcel the courier
-- has paid for still reads Delivered there (Paid stays a filter).
--
--   _parcel_courier_status(shipment): the courier's own words for the parcel's status now: the latest status its
--   webhook or a status check gave that matches the parcel's status here (so a parcel changed by hand since, for
--   example received back by a scan, falls back to our own status). Null when the courier said nothing yet.
--   admin_search_orders gives it on each order's shipment as courier_status.
--
-- admin_search_orders is patched in place (CREATE OR REPLACE keeps its owner and grants). Safe to run again; run after SQL 39.

create or replace function public._parcel_courier_status(p_shipment uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select left(btrim(x.said), 60)
  from public.shipments s
  join lateral (
    select w.provider_status as said, coalesce(w.occurred_at, w.received_at) as at, w.new_status::text as status
      from public.courier_webhook_events w
     where w.shipment_id = s.id and w.new_status is not null and nullif(btrim(w.provider_status), '') is not null
    union all
    select substring(e.description from '^Courier status: (.+)$'), e.occurred_at, e.status::text
      from public.shipment_events e
     where e.shipment_id = s.id and e.description like 'Courier status: %'
  ) x on x.status = s.status::text and nullif(btrim(x.said), '') is not null
  where s.id = p_shipment
  order by x.at desc nulls last
  limit 1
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
select pg_temp.patch_fn('public.admin_search_orders(jsonb,text,text,integer,integer)',
  $a$'stage', public._parcel_stage(s.id), 'booked_at', s.created_at,$a$,
  $b$'stage', public._parcel_stage(s.id), 'courier_status', public._parcel_courier_status(s.id), 'booked_at', s.created_at,$b$);

revoke all on function public._parcel_courier_status(uuid) from public, anon;
grant execute on function public._parcel_courier_status(uuid) to authenticated, service_role;

select public._tenancy_own_functions();
