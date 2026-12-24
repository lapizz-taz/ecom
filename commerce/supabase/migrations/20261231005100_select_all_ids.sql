-- =============================================================================
-- SQL 63: Select all reads only the order ids (24 Dec 2026)
--
-- Select all in Web Orders and Approved Orders read every matching order in full (items with pictures, parcel,
-- fraud check, …) 200 at a time, up to 5,000, only to tick them. With the filter key "ids_only" the order search
-- now gives just each order's id and stage, up to 5,000 in one call; everything else it does is unchanged.
--
-- Changed in place: admin_search_orders() (matched by its last lines, so it fits every earlier version; nothing is
-- changed if they are not found). Safe to run again. Run after SQL 62.
-- =============================================================================

do $$
declare
  v_old text := replace(pg_get_functiondef('public.admin_search_orders(jsonb,text,text,integer,integer)'::regprocedure), E'\r', '');
  v_new text;
  v_hits int;
begin
  if position('ids only (SQL 63)' in v_old) > 0 then
    return; -- already changed
  end if;

  -- The page size: up to 5,000 for ids only, 200 otherwise.
  select count(*) into v_hits from regexp_matches(v_old, 'limit\s+least\(greatest\(p_limit,\s*1\),\s*200\)', 'g');
  if v_hits <> 1 then
    raise exception 'select all ids: admin_search_orders page size found % times; nothing was changed', v_hits;
  end if;
  v_new := regexp_replace(v_old, 'limit\s+least\(greatest\(p_limit,\s*1\),\s*200\)',
    'limit least(greatest(p_limit, 1), case when coalesce((p_filters ->> ''ids_only'')::boolean, false) then 5000 else 200 end)');

  -- The items: id and stage only for ids only.
  select count(*) into v_hits from regexp_matches(v_new, '''items'',\s*coalesce\(\(select\s+jsonb_agg\(jsonb_build_object\(', 'g');
  if v_hits <> 1 then
    raise exception 'select all ids: admin_search_orders items found % times; nothing was changed', v_hits;
  end if;
  select count(*) into v_hits from regexp_matches(v_new, '\)\)\s+from\s+page\s+p\),\s*''\[\]''::jsonb\)', 'g');
  if v_hits <> 1 then
    raise exception 'select all ids: admin_search_orders items end found % times; nothing was changed', v_hits;
  end if;
  v_new := regexp_replace(v_new, '''items'',\s*coalesce\(\(select\s+jsonb_agg\(jsonb_build_object\(',
    E'''items'', case when coalesce((p_filters ->> ''ids_only'')::boolean, false) then -- ids only (SQL 63)\n'
    || E'      (select coalesce(jsonb_agg(jsonb_build_object(''id'', p.id, ''stage'', public.order_stage(p.status, p.confirmed_at))), ''[]''::jsonb) from page p)\n'
    || E'    else coalesce((select jsonb_agg(jsonb_build_object(');
  v_new := regexp_replace(v_new, '(\)\)\s+from\s+page\s+p\),\s*''\[\]''::jsonb\))', '\1 end');
  execute v_new;
end $$;

select public._tenancy_own_functions();
