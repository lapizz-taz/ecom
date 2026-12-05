-- =============================================================================
-- The district is optional on an order made by staff (5 Dec 2026).
--
-- New order (and an incomplete checkout's Approve) can create an order without a district, as an order imported from
-- the store already could. The delivery charge then comes from the default delivery zone (or the delivery override), and
-- the district can be chosen later on the order; couriers that need one (Pathao, RedX) ask for it when booking.
-- A district that is given must still be one of the store's list names (20261220000800): text that is not on the list
-- never makes an order. Checkout orders on the store's own website still need a district.
--
-- _create_order and _raw_admin_create_order are patched in place (CREATE OR REPLACE keeps owner and grants). Safe to re-run.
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
    raise exception 'district optional: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.
select pg_temp.patch_fn('public._create_order(jsonb,public.order_source)',
  $a$  if v_district = '' and not v_store_import then$a$,
  $b$  if v_district = '' and not v_store_import and p_source <> 'ADMIN' then$b$);

select pg_temp.patch_fn('public._raw_admin_create_order(jsonb,boolean)',
  $a$jsonb_array_length(coalesce(public.get_setting('delivery') -> 'districts', '[]'::jsonb)) > 0 and not ($a$,
  $b$trim(coalesce(p_payload #>> '{shipping,district}', '')) <> '' and jsonb_array_length(coalesce(public.get_setting('delivery') -> 'districts', '[]'::jsonb)) > 0 and not ($b$);

select public._tenancy_own_functions();
