-- =============================================================================
-- The profit of partly delivered orders, and the dashboard's ad spend (2 Dec 2026).
--
-- Seen on Atheron's dashboard: orders 1016 and 1026 were partly delivered (the courier said so) and the
-- items the customer sent back were scanned in, but nobody used "Partial delivery…", so the value of
-- those items was never recorded. Everything that reads an order's money (the dashboard's profit, Profit
-- & loss, the COD still due, the COD wallet) counted the whole order as sold: ৳5,660 too much.
--   * Receiving the items sent back on a partly delivered order now records their value, exactly as
--     "Partial delivery…" does (the COD due goes down, the books get the goods sent back), when it was
--     not recorded before.
--   * The orders already received this way are put right.
-- The dashboard's Ad spend tile counted only the spend synced from the ad accounts, while its profit
-- also takes off ad costs entered by hand under Finance: the tile now includes those too, so the two
-- agree.
-- New: _record_partial_value(). Changed in place: _raw_process_order_return(), dashboard_command_center().
-- Safe to re-run.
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
    raise exception 'partial value: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- 1. The value of what came back on a partly delivered order ----------------------------------------------

-- The value (what the customer paid for them) of the items received back, recorded as the order's partial
-- return when none was recorded: the same as "Partial delivery…" with those items.
create or replace function public._record_partial_value(p_order_id uuid)
returns numeric
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders;
  v_value numeric;
  v_units int;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.status <> 'PARTIALLY_DELIVERED' or v_order.partial_return_amount > 0 then
    return 0;
  end if;
  select coalesce(sum(round(oi.line_total / greatest(oi.quantity, 1) * (oi.returned_quantity + oi.damaged_quantity), 2)), 0),
         coalesce(sum(oi.returned_quantity + oi.damaged_quantity), 0)
  into v_value, v_units
  from public.order_items oi where oi.order_id = p_order_id;
  if v_value <= 0 then
    return 0;
  end if;
  update public.orders set partial_return_amount = least(public.money(v_value), total_amount) where id = p_order_id;
  v_order := public.recalculate_order_totals(p_order_id);
  perform public._post_partial_return_finance(p_order_id);
  perform public._order_log(p_order_id, 'PARTIAL_RECORDED',
    format('The customer kept part of the order: %s item(s) worth %s came back', v_units, v_order.partial_return_amount), null, null,
    jsonb_build_object('returned_value', v_order.partial_return_amount, 'from', 'received'));
  return v_order.partial_return_amount;
end;
$$;

select pg_temp.patch_fn('public._raw_process_order_return(uuid,jsonb,text)',
  $a$    v_count := public._return_order_stock(p_order_id, p_items, p_note);$a$,
  $b$    v_count := public._return_order_stock(p_order_id, p_items, p_note); if v_order.partial_return_amount <= 0 then perform public._record_partial_value(p_order_id); end if;$b$);

-- 2. The dashboard's ad spend: also the ad costs entered by hand ----------------------------------------

select pg_temp.patch_fn('public.dashboard_command_center(date,date)',
  $a$    'ad_spend', case when v_marketing then (select coalesce(sum(a.cost), 0) from public.ad_spend_facts a where a.date between p_from and p_to) end$a$,
  $b$    'ad_spend', case when v_marketing then (select coalesce(sum(a.cost), 0) from public.ad_spend_facts a where a.date between p_from and p_to) + (select coalesce(sum(ft.amount), 0) from public.finance_transactions ft join public.finance_categories fc on fc.id = ft.category_id where coalesce(ft.source::text, 'MANUAL') <> 'SYSTEM' and public._fin_line(fc.code, fc.pnl_group::text) = 'ads' and ft.txn_date between p_from and p_to) end$b$);

revoke all on function public._record_partial_value(uuid) from public, anon, authenticated;

select public._tenancy_own_functions();

-- 3. Partly delivered orders whose returned items were received without their value ---------------------

do $$
declare
  r record;
begin
  for r in
    select o.id, o.merchant_id from public.orders o
    where o.status = 'PARTIALLY_DELIVERED' and o.partial_return_amount <= 0
      and exists (select 1 from public.order_items oi where oi.order_id = o.id and oi.returned_quantity + oi.damaged_quantity > 0)
    order by o.merchant_id
  loop
    perform set_config('app.merchant_id', r.merchant_id::text, true);
    perform public._record_partial_value(r.id);
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;
