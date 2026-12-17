-- SQL 36 (16 Dec 2026, the owner's ask): Settings → Packing turns Packing mode and the Warehouse map on or off.
--
--   A settings row 'packing' per store: {"packing_mode": true|false, "warehouse_map": true|false}. No row, or a key not
--   saved, means on (both were already live for every store). Off hides the page from the menu and shows a notice on
--   it; the places, racks and claims stay as they are, so turning it on again brings everything back.
--
-- Safe to run again; run after SQL 35.

create or replace function public.packing_settings_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old jsonb := coalesce((select s.value from public.settings s where s.key = 'packing'), '{}'::jsonb);
  v_new jsonb;
begin
  perform public.require_permission('settings.manage');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION: settings must be a JSON object' using errcode = '22023';
  end if;
  v_new := jsonb_build_object(
    'packing_mode', case when jsonb_typeof(p -> 'packing_mode') = 'boolean' then (p ->> 'packing_mode')::boolean
                         else coalesce((v_old ->> 'packing_mode')::boolean, true) end,
    'warehouse_map', case when jsonb_typeof(p -> 'warehouse_map') = 'boolean' then (p ->> 'warehouse_map')::boolean
                          else coalesce((v_old ->> 'warehouse_map')::boolean, true) end);
  insert into public.settings (key, value, is_public, description)
  values ('packing', v_new, false, 'Packing mode and the warehouse map: on or off')
  on conflict (merchant_id, key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  return v_new;
end;
$$;

revoke all on function public.packing_settings_save(jsonb) from public, anon;
grant execute on function public.packing_settings_save(jsonb) to authenticated, service_role;

select public._tenancy_own_functions();
