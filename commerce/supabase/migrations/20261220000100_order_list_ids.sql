-- =============================================================================
-- Search shows what Approved Orders shows (3 Dec 2026).
--
-- Asked for: product pictures in Search, what the customer kept and what came back on a partly delivered
-- order, the tracking link to copy for the customer, the note, who handled it and Print, like the order list.
-- The Search page finds its orders as before, then reads them through the order list (admin_search_orders)
-- with a new filter: ids, the orders it found. Everything else in the list is unchanged.
--
-- admin_search_orders is patched in place (CREATE OR REPLACE keeps its owner and grants). Safe to re-run.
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
    raise exception 'order list: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.
select pg_temp.patch_fn('public.admin_search_orders(jsonb,text,text,integer,integer)',
  $a$ and (not coalesce((p_filters ->> 'exchange')::boolean, false) or o.exchange_of is not null)$a$,
  $b$ and (not coalesce((p_filters ->> 'exchange')::boolean, false) or o.exchange_of is not null) and (jsonb_typeof(p_filters -> 'ids') is distinct from 'array' or o.id::text in (select jsonb_array_elements_text(p_filters -> 'ids')))$b$);

select public._tenancy_own_functions();
