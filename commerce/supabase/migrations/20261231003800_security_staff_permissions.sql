-- =============================================================================
-- SQL 50 · Security audit run 7, group E: store staff roles and permissions
-- =============================================================================
-- Safe to run again. Run after SQL 49. Deletes no business data.
--
-- Each action checks its own permission: price override for discounts and the delivery charge (#12), fraud review to
-- move an order out of Advance needed or Fraud review (#14), inventory adjust for opening stock (#74), a write
-- permission for call logs (#88), the report's own permission (#80), finance for account notes (#85), orders for the
-- dashboard's recent orders (#84), marketing for ad spend in AI Messaging (#128), orders update to re-source an order
-- from a live (#134). The Packer gets orders.pack instead of orders.fulfill (#28). API key scopes stay within the
-- maker's permissions and keys stop while the store is blocked or read-only (#106, #107, #175). Purchase orders keep
-- their status rules (#76, #77). An HR manager does not change their own attendance (#112). Branch stock, transfers
-- and assignments need inventory.view (#113). A signed-in customer no longer reads staff fields on their own record
-- (#160). A finance entry names only this store's orders, customers and suppliers (#164).
-- =============================================================================

create or replace function pg_temp.patch_fn(p_fn text, p_from text, p_to text)
returns void
language plpgsql as $$
declare
  v_old text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  v_hits int;
begin
  p_from := replace(p_from, E'\r', '');
  p_to := replace(p_to, E'\r', '');
  if position(p_to in v_old) > 0 then
    return; -- already patched
  end if;
  v_hits := (length(v_old) - length(replace(v_old, p_from, ''))) / length(p_from);
  if v_hits <> 1 then
    raise exception 'SQL 50: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- ---------------------------------------------------------------- #12 discounts and delivery charge on new orders
select pg_temp.patch_fn('public._create_order(jsonb, order_source)',
  $f$  if v_manual_discount < 0 or (v_delivery_override is not null and v_delivery_override < 0) then$f$,
  $t$  -- A discount of their own or a delivery charge typed by hand needs price override (#12).
  if v_is_admin and (v_manual_discount > 0 or v_delivery_override is not null)
     and coalesce(current_setting('app.copying_order', true), '') <> '1'
     and not (public.is_system_context() or public.has_permission('orders.price_override')) then
    raise exception 'PERMISSION_DENIED: a discount or a delivery charge of your own needs the price override permission' using errcode = '42501';
  end if;
  if v_manual_discount < 0 or (v_delivery_override is not null and v_delivery_override < 0) then$t$);

-- A duplicate copies the original order's own prices; that is not a price typed by hand.
select pg_temp.patch_fn('public._raw_admin_duplicate_order(uuid)',
  $f$  v_new := public._create_order(jsonb_build_object($f$,
  $t$  perform set_config('app.copying_order', '1', true);
  v_new := public._create_order(jsonb_build_object($t$);
select pg_temp.patch_fn('public._raw_admin_duplicate_order(uuid)',
  $f$  ), 'ADMIN');
  perform public.log_audit('order.duplicated'$f$,
  $t$  ), 'ADMIN');
  perform set_config('app.copying_order', '', true);
  perform public.log_audit('order.duplicated'$t$);

-- ---------------------------------------------------------------- #14 leaving Advance needed or Fraud review
select pg_temp.patch_fn('public._raw_transition_order_status(uuid, order_status, text)',
  $f$  if p_to = 'CONFIRMED' and v_before in ('ADVANCE_REQUIRED', 'FRAUD_REVIEW') then$f$,
  $t$  if p_to not in ('CANCELLED', 'PENDING_CANCEL') and v_before in ('ADVANCE_REQUIRED', 'FRAUD_REVIEW') then$t$);

-- ---------------------------------------------------------------- #28 the Packer packs, nothing more
insert into public.permissions (code, module, name) values
  ('orders.pack', 'orders', 'Pack orders: the Packing list, ticking items and Ready to ship (no order lists or customer details)')
on conflict (code) do nothing;

create or replace function public._require_pack()
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- Staff who fulfil orders pack too; the Packer has orders.pack only.
  if public._has_permission_raw('orders.fulfill') then
    perform public.require_permission('orders.fulfill');
  else
    perform public.require_permission('orders.pack');
  end if;
end $$;
revoke all on function public._require_pack() from public, anon;
grant execute on function public._require_pack() to authenticated;

select pg_temp.patch_fn('public.packing_queue(integer)', $f$  perform public.require_permission('orders.fulfill');$f$, $t$  perform public._require_pack();$t$);
select pg_temp.patch_fn('public.packing_claim(uuid, boolean)', $f$  perform public.require_permission('orders.fulfill');$f$, $t$  perform public._require_pack();$t$);
select pg_temp.patch_fn('public.packing_release(uuid)', $f$  perform public.require_permission('orders.fulfill');$f$, $t$  perform public._require_pack();$t$);
select pg_temp.patch_fn('public.packing_done(uuid)', $f$  perform public.require_permission('orders.fulfill');$f$, $t$  perform public._require_pack();$t$);
select pg_temp.patch_fn('public.packing_find(text)', $f$  perform public.require_permission('orders.fulfill');$f$, $t$  perform public._require_pack();$t$);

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
  where p.code in ('orders.pack', 'warehouse.view')
  on conflict do nothing;
end;
$$;
revoke all on function public._seed_packer_role(uuid) from public, anon, authenticated;

-- Every store's standard Packer role: orders.pack in, orders.fulfill out (a role the owner made themselves is left alone).
do $$
declare m record;
begin
  for m in select id from public.merchants loop
    perform set_config('app.merchant_id', m.id::text, true);
    perform public._seed_packer_role(m.id);
    delete from public.role_permissions rp using public.roles r, public.permissions p
    where rp.role_id = r.id and rp.permission_id = p.id and r.merchant_id = m.id and r.code = 'PACKER' and r.is_system
      and p.code = 'orders.fulfill';
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

-- ---------------------------------------------------------------- #74 opening stock
select pg_temp.patch_fn('public.admin_save_product(jsonb)',
  $f$      if v_initial > 0 then
        perform public._apply_inventory_movement($f$,
  $t$      if v_initial > 0 then
        perform public.require_permission('inventory.adjust');
        perform public._apply_inventory_movement($t$);

-- ---------------------------------------------------------------- #76, #77 purchase orders
select pg_temp.patch_fn('public.admin_save_purchase_order(jsonb)',
  $f$  if v_id is null then
    insert into public.purchase_orders(supplier_id, status,$f$,
  $t$  -- Receiving and closing go through their own steps (stock, received quantities); here only a draft or an order.
  if nullif(p ->> 'status', '') is not null and p ->> 'status' not in ('DRAFT', 'ORDERED') then
    raise exception 'VALIDATION: a purchase order is saved as a draft or ordered; receive it to change its status' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.purchase_orders(supplier_id, status,$t$);
select pg_temp.patch_fn('public.admin_save_purchase_order(jsonb)',
  $f$  where po.id = v_po.id returning po.* into v_po;$f$,
  $t$  where po.id = v_po.id returning po.* into v_po;
  if v_po.total_cost < coalesce(v_po.amount_paid, 0) then
    raise exception 'VALIDATION: the total cannot be less than what was already paid to the supplier' using errcode = '22023';
  end if;$t$);

-- ---------------------------------------------------------------- #80 each report its own permission
select pg_temp.patch_fn('public._report_access(text)',
  $f$  if not (public.is_system_context() or public.has_permission(p_permission) or public.has_permission('reports.view')) then$f$,
  $t$  if not (public.is_system_context() or public.has_permission(p_permission)) then$t$);

-- ---------------------------------------------------------------- #84 the dashboard's recent orders
select pg_temp.patch_fn('public.dashboard_command_center(date, date)',
  $f$    'recent_orders', coalesce((select jsonb_agg(r) from (
      select o.id, o.order_number, o.customer_name, o.customer_phone, o.total_amount, o.status, o.source, o.created_at,
             (o.confirmed_at is not null) as approved
      from public.orders o order by o.created_at desc limit 8) r), '[]'::jsonb),$f$,
  $t$    'recent_orders', case when v_sys or public.has_permission('orders.view') then coalesce((select jsonb_agg(r) from (
      select o.id, o.order_number, o.customer_name, o.customer_phone, o.total_amount, o.status, o.source, o.created_at,
             (o.confirmed_at is not null) as approved
      from public.orders o order by o.created_at desc limit 8) r), '[]'::jsonb) else '[]'::jsonb end,$t$);

-- ---------------------------------------------------------------- #85 finance account notes
select pg_temp.patch_fn('public.finance_accounts_list()',
  $f$    select a.id, a.name, a.kind, a.is_active, a.notes,$f$,
  $t$    select a.id, a.name, a.kind, a.is_active, case when v_full then a.notes end as notes,$t$);

-- ---------------------------------------------------------------- #88 call logs are a change
select pg_temp.patch_fn('public.parcel_call_log(uuid, text, text, text)',
  $f$  perform public.require_permission('couriers.view');$f$,
  $t$  perform public.require_permission('couriers.view');
  perform public.require_permission('shipments.manage');$t$);

-- ---------------------------------------------------------------- #106, #107, #175 API keys
select pg_temp.patch_fn('public.admin_api_key_create(text, text[], timestamp with time zone)',
  $f$  if p_expires_at is not null and p_expires_at <= now() then$f$,
  $t$  -- A key can do only what its maker may do (#106).
  if exists (select 1 from unnest(v_scopes) s where not public.has_permission(case s
       when 'orders:read' then 'orders.view' when 'orders:write' then 'orders.status' when 'products:read' then 'products.view'
       when 'inventory:read' then 'inventory.view' when 'inventory:write' then 'inventory.adjust' when 'customers:read' then 'customers.view' end)) then
    raise exception 'PERMISSION_DENIED: a key can only do what you may do yourself' using errcode = '42501';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then$t$);

select pg_temp.patch_fn('public._api_require(uuid, text)',
  $f$  perform public.require_feature('external_api');
end;$f$,
  $t$  perform public.require_feature('external_api');
  -- A store the platform blocked, or made read-only, is blocked or read-only through its keys too (#107).
  if public.merchant_access_mode() = 'BLOCKED' or (public.merchant_access_mode() = 'READ_ONLY' and p_scope like '%:write') then
    raise exception 'ACCOUNT_RESTRICTED: this account is restricted; the API cannot change it now' using errcode = '42501';
  end if;
  -- Approvals through a key are the store's own (#175): the order fee's "refuse when the balance is empty" applies.
  perform set_config('app.via_api_key', '1', true);
end;$t$);

select pg_temp.patch_fn('public._order_fee_charge(uuid, uuid, text)',
  $f$  elsif v_t ->> 'on_empty' = 'ALLOW' or public.is_system_context() then$f$,
  $t$  elsif v_t ->> 'on_empty' = 'ALLOW' or (public.is_system_context() and coalesce(current_setting('app.via_api_key', true), '') <> '1') then$t$);

-- ---------------------------------------------------------------- #112 HR managers and their own records
select pg_temp.patch_fn('public.hr_attendance_set(uuid, date, hr_attendance_status, timestamp with time zone, timestamp with time zone, text)',
  $f$  perform public.require_permission('hr.manage');
  if not exists (select 1 from public.profiles where id = p_profile) then$f$,
  $t$  perform public.require_permission('hr.manage');
  if p_profile = auth.uid() and not public.has_permission('settings.manage') then
    raise exception 'PERMISSION_DENIED: someone else changes your own attendance' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_profile) then$t$);
select pg_temp.patch_fn('public.hr_employee_save(uuid, jsonb)',
  $f$  perform public.require_permission('hr.manage');
  if not exists (select 1 from public.profiles where id = p_profile) then$f$,
  $t$  perform public.require_permission('hr.manage');
  if p_profile = auth.uid() and not public.has_permission('settings.manage') then
    raise exception 'PERMISSION_DENIED: someone else changes your own HR record' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_profile) then$t$);

-- ---------------------------------------------------------------- #113 branch stock, transfers and assignments
do $$
declare t text;
begin
  foreach t in array array['branch_stock', 'branch_transfers', 'branch_staff'] loop
    execute format('drop policy if exists staff_read on public.%I', t);
    execute format('create policy staff_read on public.%I for select to authenticated using ((select public.has_permission(%L)) or (select public.has_permission(%L)))',
      t, 'inventory.view', case when t = 'branch_staff' then 'users.manage' else 'inventory.view' end);
  end loop;
end $$;

-- ---------------------------------------------------------------- #128 ad spend in AI Messaging
select pg_temp.patch_fn('public.ai_meta_ads(timestamp with time zone, timestamp with time zone, text)',
  $f$  v_d2 date := ((p_to - interval '1 second') at time zone 'Asia/Dhaka')::date;
begin$f$,
  $t$  v_d2 date := ((p_to - interval '1 second') at time zone 'Asia/Dhaka')::date;
  v_mkt boolean := public.has_permission('marketing.view');
begin$t$);
select pg_temp.patch_fn('public.ai_meta_ads(timestamp with time zone, timestamp with time zone, text)',
  $f$          'adset_id', adset_id, 'adset_name', adset_name, 'campaign_id', campaign_id, 'campaign_name', campaign_name, 'platforms', coalesce(to_jsonb(platforms), '[]'::jsonb),
          'chats', chats, 'leads', leads, 'orders', orders, 'sales', sales, 'spend', spend, 'impressions', impressions, 'clicks', clicks)$f$,
  $t$          'adset_id', adset_id, 'adset_name', case when v_mkt then adset_name end, 'campaign_id', campaign_id,
          'campaign_name', case when v_mkt then campaign_name end, 'platforms', coalesce(to_jsonb(platforms), '[]'::jsonb),
          'chats', chats, 'leads', leads, 'orders', orders, 'sales', sales, 'spend', case when v_mkt then spend end,
          'impressions', case when v_mkt then impressions end, 'clicks', case when v_mkt then clicks end)$t$);
select pg_temp.patch_fn('public.ai_meta_ads(timestamp with time zone, timestamp with time zone, text)',
  $f$        'spend', (select coalesce(sum(spend), 0) from ads where p_campaign is null or campaign_id = p_campaign)),
      'campaigns', coalesce((select jsonb_agg(distinct jsonb_build_object('id', campaign_id, 'name', coalesce(campaign_name, campaign_id))) from ads where campaign_id is not null), '[]'::jsonb),$f$,
  $t$        'spend', case when v_mkt then (select coalesce(sum(spend), 0) from ads where p_campaign is null or campaign_id = p_campaign) end),
      'campaigns', coalesce((select jsonb_agg(distinct jsonb_build_object('id', campaign_id, 'name', case when v_mkt then coalesce(campaign_name, campaign_id) else campaign_id end)) from ads where campaign_id is not null), '[]'::jsonb),$t$);
select pg_temp.patch_fn('public.ai_meta_conversations(jsonb)',
  $f$            'campaign', (select cp.name$f$,
  $t$            'campaign', (select case when public.has_permission('marketing.view') then cp.name end$t$);

-- ---------------------------------------------------------------- #134 live claims and an order's source
select pg_temp.patch_fn('public.live_claims_link(uuid[], uuid)',
  $f$  if not exists (select 1 from public.orders o where o.id = p_order) then raise exception 'NOT_FOUND: no such order' using errcode = 'P0002'; end if;$f$,
  $t$  if not exists (select 1 from public.orders o where o.id = p_order) then raise exception 'NOT_FOUND: no such order' using errcode = 'P0002'; end if;
  -- Only the order just made from these claims, unless the person may change orders.
  if not public.has_permission('orders.update') and not exists (
       select 1 from public.orders o where o.id = p_order and o.created_by = auth.uid() and o.created_at > now() - interval '1 hour') then
    raise exception 'PERMISSION_DENIED: claims are linked to the order you just made from them' using errcode = '42501';
  end if;
  perform public.log_audit('live.claims_linked', 'order', p_order::text, null, jsonb_build_object('claims', to_jsonb(p_ids)));$t$);

-- ---------------------------------------------------------------- Announcements (from SQL 49, again for a database that ran
-- its first version): notices for everyone, and those naming at least one of the employee's stores, stay visible.
create or replace function pg_temp.patch_any(p_fn text, p_froms text[], p_to text)
returns void
language plpgsql as $$
declare
  v_old text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  f text;
begin
  if position(p_to in v_old) > 0 then
    return; -- already patched
  end if;
  foreach f in array p_froms loop
    if position(f in v_old) > 0 then
      execute replace(v_old, f, p_to);
      return;
    end if;
  end loop;
  raise exception 'SQL: % has changed', p_fn;
end $$;
create or replace function public._platform_announcement_visible(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public._platform_scope_all() or exists (
    select 1 from public.platform_announcements a
    where a.id = p_id and (coalesce(a.audience ->> 'type', 'ALL') <> 'MERCHANTS'
      or exists (select 1 from jsonb_array_elements_text(coalesce(a.audience -> 'merchants', '[]'::jsonb)) e(id)
                 where e.id::uuid in (select public._platform_merchant_ids()))))
$$;
revoke all on function public._platform_announcement_visible(uuid) from public, anon;
grant execute on function public._platform_announcement_visible(uuid) to authenticated;
select pg_temp.patch_any('public.platform_announcements_list(integer)', array[$f$      from (select * from public.platform_announcements order by created_at desc$f$,
         $f$      from (select * from public.platform_announcements x where public._platform_announcement_in_scope(x.id) order by created_at desc$f$],
  $t$      from (select * from public.platform_announcements x where public._platform_announcement_visible(x.id) order by created_at desc$t$);
select pg_temp.patch_any('public.platform_announcement_get(uuid)', array[$f$    from public.platform_announcements a where a.id = p_id);$f$,
         $f$    from public.platform_announcements a where a.id = p_id and public._platform_announcement_in_scope(a.id));$f$],
  $t$    from public.platform_announcements a where a.id = p_id and public._platform_announcement_visible(a.id));$t$);
insert into public.tenancy_exempt_functions (name, reason)
select '_platform_announcement_visible', 'Platform checks: which notices a scoped employee may see'
on conflict (name) do nothing;

-- ---------------------------------------------------------------- Packing's label run columns (SQL 38) readable like the rest
grant select (label_batch_at, label_batch_pos, label_batch_size, label_batch_sort) on public.orders to authenticated;

-- ---------------------------------------------------------------- #160 a customer's own record
-- Customers read their profile through the store's own functions; the table's staff fields (fraud score, notes,
-- block reason) are not theirs to read.
drop policy if exists customers_self_read on public.customers;

-- ---------------------------------------------------------------- #164 finance entries name this store's records
select pg_temp.patch_fn('public.create_finance_transaction(jsonb)',
  $f$  insert into public.finance_transactions(type, category_id, amount, txn_date, is_cash, payment_channel, reference,$f$,
  $t$  if (nullif(p ->> 'order_id', '') is not null and not exists (select 1 from public.orders where id = (p ->> 'order_id')::uuid))
     or (nullif(p ->> 'customer_id', '') is not null and not exists (select 1 from public.customers where id = (p ->> 'customer_id')::uuid))
     or (nullif(p ->> 'supplier_id', '') is not null and not exists (select 1 from public.suppliers where id = (p ->> 'supplier_id')::uuid)) then
    raise exception 'NOT_FOUND: the order, customer or supplier is not in this store' using errcode = 'P0002';
  end if;
  insert into public.finance_transactions(type, category_id, amount, txn_date, is_cash, payment_channel, reference,$t$);

select public._tenancy_own_functions();
