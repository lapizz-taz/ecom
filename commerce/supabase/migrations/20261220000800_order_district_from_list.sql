-- =============================================================================
-- An order made by staff needs a district from the store's list (5 Dec 2026).
--
-- New order (and an incomplete checkout's Approve) let an order through when its district had been filled in from a saved
-- customer, a checkout or a paste with text that is not one of the list's names: the District box showed "Choose
-- district", yet the order was created and could be approved at once. The pages now turn such text into the list's own
-- name or leave the box for the agent to choose; here the database refuses it too, so an old open tab cannot either.
--
-- Only for orders staff create (admin_create_order), and only when the store has a district list. Storefront, website-API
-- and store-import orders keep their own district reading. _raw_admin_create_order is patched in place (CREATE OR REPLACE
-- keeps owner and grants). Safe to re-run.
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
    raise exception 'order district: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.
select pg_temp.patch_fn('public._raw_admin_create_order(jsonb,boolean)',
  $a$  v_order := public._create_order(p_payload, 'ADMIN');$a$,
  $b$  if v_is_new and not public.is_system_context() and jsonb_array_length(coalesce(public.get_setting('delivery') -> 'districts', '[]'::jsonb)) > 0 and not (coalesce(public.get_setting('delivery') -> 'districts', '[]'::jsonb) ? trim(coalesce(p_payload #>> '{shipping,district}', ''))) then raise exception 'VALIDATION: choose the district from the list' using errcode = '22023'; end if;
  v_order := public._create_order(p_payload, 'ADMIN');$b$);

select public._tenancy_own_functions();
