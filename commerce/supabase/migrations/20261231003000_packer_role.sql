-- SQL 42 (17 Dec 2026, the owner's ask: "a new user for packing who will pack and get access of warehouse map and packing
-- list and check in and check out dashboard"): a standard Packer role in every store (and every new store).
--
--   * Packer: orders.fulfill (Packing: the list of orders to pack, Start packing, tick the items, Ready to ship) and the new
--     warehouse.view (the warehouse map, where each product is). Nothing else: no order lists, customers, prices, costs,
--     sales, stock figures, reports or settings. Their Dashboard is their day (check in, breaks, check out), as for every
--     role without dashboard.view, and "Require check-in to work" holds their packing like any other work.
--   * warehouse.view: the warehouse map without the stock pages. warehouse_view, warehouse_rack_detail and warehouse_search
--     take it as well as inventory.view (patched in place). Changing racks and places still needs inventory.adjust.
--
-- Safe to run again; run after SQL 41.

insert into public.permissions (code, module, name) values
  ('warehouse.view', 'inventory', 'See the warehouse map and where each product is (no stock figures)')
on conflict (code) do nothing;

create or replace function public._seed_packer_role(p_merchant uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role uuid;
begin
  insert into public.roles (merchant_id, code, name, description, is_system, rank)
  values (p_merchant, 'PACKER', 'Packer',
    'Packs orders: the Packing list, ticking each item and Ready to ship, and the warehouse map to find products. Checks in and out on the Dashboard. No order lists, customers, prices, costs, sales, stock figures, reports or settings.',
    true, 22)
  on conflict do nothing;
  select id into v_role from public.roles where merchant_id = p_merchant and code = 'PACKER';
  if v_role is null then
    return;
  end if;
  insert into public.role_permissions (merchant_id, role_id, permission_id)
  select p_merchant, v_role, p.id from public.permissions p
  where p.code in ('orders.fulfill', 'warehouse.view')
  on conflict do nothing;
end;
$$;
revoke all on function public._seed_packer_role(uuid) from public, anon, authenticated;

-- New stores: their default roles are seeded together; the Viewer role is the last of them.
create or replace function public._roles_seed_packer()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.code = 'VIEWER' then
    perform public._seed_packer_role(new.merchant_id);
  end if;
  return new;
end;
$$;
revoke all on function public._roles_seed_packer() from public, anon, authenticated;
drop trigger if exists roles_seed_packer on public.roles;
create trigger roles_seed_packer after insert on public.roles for each row execute function public._roles_seed_packer();

-- Existing stores, one at a time (the audit log belongs to that store).
do $$
declare m record;
begin
  for m in select id from public.merchants loop
    perform set_config('app.merchant_id', m.id::text, true);
    perform public._seed_packer_role(m.id);
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

-- The warehouse map for warehouse.view too.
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
    raise exception 'packer role: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

do $$
declare f text;
begin
  foreach f in array array['warehouse_view', 'warehouse_rack_detail', 'warehouse_search'] loop
    perform pg_temp.patch_fn((select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                               where n.nspname = 'public' and p.proname = f),
      $a$perform public.require_permission('inventory.view');$a$,
      $b$if not public.has_permission('warehouse.view') then perform public.require_permission('inventory.view'); end if;$b$);
  end loop;
end $$;

select public._tenancy_own_functions();
