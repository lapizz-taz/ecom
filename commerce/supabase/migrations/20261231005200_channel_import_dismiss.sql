-- =============================================================================
-- SQL 64: "Don't import" for an order from Shopify or WooCommerce (24 Dec 2026)
--
-- Sales channels → Orders received: an order that could not be imported (a wrong phone number, …) waits under
-- Need fixing until someone fixes it. Now it can also be left out: "Don't import" moves it to Skipped and it stays
-- there, also when the store sends the order again (Shopify sends it on every change, and the 15-minute sync reads
-- it again). "Import it after all" puts it back under Need fixing; Fix & import works on it as before.
--
-- New: channel_order_imports.dismissed_at / dismissed_by / dismiss_note, channel_import_dismiss().
-- Changed in place: channel_ingest_order() (a left-out order is not imported again, except by Fix & import) and
-- channel_import_for_retry() (Fix & import clears the mark); both matched by a line, nothing is changed if it is
-- not found. Replaced: channel_imports_list() (gives who left it out and when). Nothing is deleted.
-- Safe to run again. Run after SQL 63.
-- =============================================================================

alter table public.channel_order_imports
  add column if not exists dismissed_at timestamptz,
  add column if not exists dismissed_by uuid references public.profiles(id) on delete set null,
  add column if not exists dismiss_note text;

-- A left-out order stays out when the store sends it again.
do $$
declare
  v_old text := replace(pg_get_functiondef('public.channel_ingest_order(uuid,jsonb,text)'::regprocedure), E'\r', '');
  v_new text;
  v_hits int;
  v_re text := '(if found and v_import\.status = ''IMPORTED'' then.*?end if;)';
begin
  if position('left out by staff (SQL 64)' in v_old) > 0 then
    return; -- already changed
  end if;
  select count(*) into v_hits from regexp_matches(v_old, v_re, 'g');
  if v_hits <> 1 then
    raise exception 'dont import: channel_ingest_order imported check found % times; nothing was changed', v_hits;
  end if;
  v_new := regexp_replace(v_old, v_re, E'\\1\n  -- left out by staff (SQL 64): only Fix & import brings it back.\n'
    || E'  if found and v_import.dismissed_at is not null and upper(coalesce(p_via, '''')) <> ''RETRY'' then\n'
    || E'    return jsonb_build_object(''status'', ''SKIPPED'', ''import_id'', v_import.id, ''error'', ''left out'');\n'
    || E'  end if;');
  execute v_new;
end $$;

-- Fix & import on a left-out order clears the mark.
do $$
declare
  v_old text := replace(pg_get_functiondef('public.channel_import_for_retry(uuid,jsonb,uuid)'::regprocedure), E'\r', '');
  v_new text;
  v_hits int;
  v_re text := 'set\s+overrides\s*=\s*overrides\s*\|\|\s*v_clean';
begin
  if position('dismissed_at = null' in v_old) > 0 then
    return; -- already changed
  end if;
  select count(*) into v_hits from regexp_matches(v_old, v_re, 'g');
  if v_hits <> 1 then
    raise exception 'dont import: channel_import_for_retry update found % times; nothing was changed', v_hits;
  end if;
  v_new := regexp_replace(v_old, v_re, 'set overrides = overrides || v_clean, dismissed_at = null, dismissed_by = null, dismiss_note = null');
  execute v_new;
end $$;

-- Leave an order out (p_undo false) or put it back under Need fixing (p_undo true).
create or replace function public.channel_import_dismiss(p_import_id uuid, p_undo boolean default false, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.channel_order_imports;
begin
  perform public.require_permission('orders.create');
  select * into v_row from public.channel_order_imports where id = p_import_id for update;
  if not found then
    raise exception 'NOT_FOUND: import not found' using errcode = 'P0002';
  end if;
  if v_row.status = 'IMPORTED' then
    raise exception 'VALIDATION: this order is already imported' using errcode = '22023';
  end if;
  if coalesce(p_undo, false) then
    if v_row.dismissed_at is null then
      raise exception 'VALIDATION: this order was not left out by your team' using errcode = '22023';
    end if;
    update public.channel_order_imports set status = 'FAILED', dismissed_at = null, dismissed_by = null, dismiss_note = null
    where id = p_import_id returning * into v_row;
    perform public.log_audit('channel.import_undismiss', 'channel_order_import', p_import_id::text, null, null);
  else
    if v_row.status <> 'FAILED' then
      raise exception 'VALIDATION: only an order that needs fixing can be left out' using errcode = '22023';
    end if;
    update public.channel_order_imports set status = 'SKIPPED', dismissed_at = now(), dismissed_by = auth.uid(),
      dismiss_note = nullif(left(trim(coalesce(p_note, '')), 300), '')
    where id = p_import_id returning * into v_row;
    perform public.log_audit('channel.import_dismiss', 'channel_order_import', p_import_id::text, null,
      jsonb_build_object('external_number', v_row.external_number, 'note', v_row.dismiss_note));
  end if;
  return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'dismissed_at', v_row.dismissed_at);
end;
$$;

-- p: { channel_id?, status?, limit?, offset? } (as before, plus who left an order out and when)
create or replace function public.channel_imports_list(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_channel uuid := nullif(p ->> 'channel_id', '')::uuid;
  v_status text := nullif(upper(p ->> 'status'), '');
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 20), 1), 100);
  v_offset int := greatest(coalesce((p ->> 'offset')::int, 0), 0);
begin
  perform public.require_permission('orders.view');
  return (
    with rows as (
      select i.* from public.channel_order_imports i
      where (v_channel is null or i.channel_id = v_channel) and (v_status is null or i.status = v_status)
    )
    select jsonb_build_object(
      'total', (select count(*) from rows),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'id', r.id, 'channel_id', r.channel_id, 'channel', c.name, 'platform', c.platform,
          'external_id', r.external_id, 'external_number', r.external_number, 'status', r.status, 'error', r.error,
          'warnings', to_jsonb(r.warnings), 'attempts', r.attempts, 'received_via', r.received_via,
          'order_id', r.order_id, 'order_number', o.order_number,
          'dismissed_at', r.dismissed_at, 'dismissed_by', nullif(trim(coalesce(pr.full_name, pr.email, '')), ''), 'dismiss_note', r.dismiss_note,
          'customer', jsonb_build_object('name', coalesce(r.overrides ->> 'name', r.payload #>> '{customer,name}'),
                                         'phone', coalesce(r.overrides ->> 'phone', r.payload #>> '{customer,phone}')),
          'shipping', jsonb_build_object('address', coalesce(r.overrides ->> 'address', r.payload #>> '{shipping,address}'),
                                         'city', r.payload #>> '{shipping,city}', 'state', r.payload #>> '{shipping,state}',
                                         'district', r.overrides ->> 'district'),
          'total', r.payload ->> 'total', 'currency', r.payload ->> 'currency',
          'items', (select count(*) from jsonb_array_elements(case when jsonb_typeof(r.payload -> 'lines') = 'array' then r.payload -> 'lines' else '[]'::jsonb end)),
          'created_at', r.created_at, 'updated_at', r.updated_at) order by r.created_at desc)
        from (select * from rows order by created_at desc limit v_limit offset v_offset) r
        join public.sales_channels c on c.id = r.channel_id
        left join public.orders o on o.id = r.order_id
        left join public.profiles pr on pr.id = r.dismissed_by), '[]'::jsonb)
    ));
end;
$$;

revoke all on function public.channel_import_dismiss(uuid, boolean, text) from public, anon;
grant execute on function public.channel_import_dismiss(uuid, boolean, text) to authenticated;
revoke all on function public.channel_imports_list(jsonb) from public, anon;
grant execute on function public.channel_imports_list(jsonb) to authenticated;

select public._tenancy_own_functions();
