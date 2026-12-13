-- =============================================================================
-- Own Delivery: a rider cash limit of ৳0 means "no limit" (13 Dec 2026).
-- Live, a store had saved its rider cash limit as 0, so every rider, even one
-- holding ৳0, was "over the cash limit" on Dispatch and needed a reason for each
-- parcel. Riders always collect cash on delivery, so a limit of 0 has no use:
-- only a limit above 0 holds a rider back (the store's or the rider's own).
-- Safe to run again.
-- =============================================================================

create or replace function pg_temp.patch_fn(p_fn text, p_from text, p_to text)
returns void
language plpgsql as $$
declare
  v_old text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  v_hits int;
begin
  -- A copy and paste can turn line ends into \r\n; the function's own text has \n.
  p_from := replace(p_from, E'\r', '');
  p_to := replace(p_to, E'\r', '');
  if position(p_to in v_old) > 0 then
    return; -- already patched
  end if;
  v_hits := (length(v_old) - length(replace(v_old, p_from, ''))) / length(p_from);
  if v_hits <> 1 then
    raise exception 'cash limit zero: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- The check that holds a rider back.
select pg_temp.patch_fn('public._od_cash_check(public.riders,text)',
  $a$v_limit numeric := coalesce(p_rider.cash_limit, nullif(public._od_settings() ->> 'rider_cash_limit', '')::numeric);$a$,
  $b$v_limit numeric := coalesce(nullif(p_rider.cash_limit, 0), nullif(nullif(public._od_settings() ->> 'rider_cash_limit', '')::numeric, 0));$b$);

-- The limit shown on the Runs page.
select pg_temp.patch_fn('public.own_delivery_runs(date)',
  $a$'cash_limit', case when v_cash then coalesce(r.cash_limit, nullif(public._od_settings() ->> 'rider_cash_limit', '')::numeric) end$a$,
  $b$'cash_limit', case when v_cash then coalesce(nullif(r.cash_limit, 0), nullif(nullif(public._od_settings() ->> 'rider_cash_limit', '')::numeric, 0)) end$b$);

select public._tenancy_own_functions();
