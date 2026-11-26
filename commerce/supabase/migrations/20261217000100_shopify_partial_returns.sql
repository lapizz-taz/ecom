-- =============================================================================
-- Shopify: a partly delivered order shows on Shopify as it is here, and stock changes once.
--
-- Asked for on 26 Nov 2026 (Atheron #1066: partly delivered here, nothing changed on Shopify, so it was
-- done by hand there). Now, for a Shopify order that is partly delivered here:
--   * Shopify marks the fulfilment Delivered (as for a delivered order; "Mark delivered on Shopify");
--   * the items the customer sent back are recorded on Shopify once they are received here
--     (Scan parcels → Returned, Receive return): a Shopify return, opened and finished, or, when the app
--     has no permission for Shopify returns (read/write_returns), the items taken off the order as a
--     refund of nothing. No money moves and the customer is not e-mailed. What Shopify already has off
--     the order (a return made there by hand, like #1066) is not sent again;
--   * cash on delivery: the order is marked paid ("Mark paid when delivered").
-- A switch per store, on by default: "Record returned items of partly delivered orders".
--
-- Stock, never counted twice:
--   * When this app keeps Shopify's stock in step, Shopify does not restock the returned items: the
--     return here puts them back in stock here and that count is set on Shopify, once.
--   * When it does not (stock sync off), Shopify restocks the good ones itself (damaged ones are not).
--   * An order line that never counted stock here (sold before stock was counted, like #1066) is not
--     put back here on return, so Shopify restocks it and two-way stock brings it here. The guard that
--     ignores Shopify's own restock of an order we also have (20261023000100) now leaves such lines
--     alone: before, it set Shopify's count back, so that item was counted nowhere.
--
-- The work is done by the store sync job (channels function). Functions that change in a line are
-- patched in place (CREATE OR REPLACE keeps each one's owner and grants). Safe to re-run.
-- =============================================================================

-- 1. What was recorded on Shopify -------------------------------------------------------------------------

alter table public.channel_order_sync add column if not exists store_returned jsonb;
alter table public.channel_order_sync add column if not exists return_error text;
alter table public.channel_order_sync add column if not exists returned_at timestamptz;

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
    raise exception 'shopify partial returns: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.

-- The sync job saves what it recorded (and any error); the order log says what was sent.
select pg_temp.patch_fn('public.channel_order_sync_update(uuid,jsonb)',
  $a$store_restock = case when p ? 'store_restock' then p -> 'store_restock' else store_restock end,$a$,
  $b$store_restock = case when p ? 'store_restock' then p -> 'store_restock' else store_restock end, store_returned = case when p ? 'store_returned' then p -> 'store_returned' else store_returned end, returned_at = case when p ? 'store_returned' then now() else returned_at end, return_error = case when p ? 'return_error' then nullif(p ->> 'return_error', '') else return_error end,$b$);
select pg_temp.patch_fn('public.channel_order_sync_update(uuid,jsonb)',
  $a$if v_new.store_restock is distinct from v_old.store_restock then$a$,
  $b$if nullif(p ->> 'return_note', '') is not null then perform public._order_log(p_order_id, 'CHANNEL_SYNC', left(p ->> 'return_note', 900)); end if; if v_new.return_error is distinct from v_old.return_error and v_new.return_error is not null and v_new.return_error not like '%will try again' then perform public._order_log(p_order_id, 'CHANNEL_SYNC', 'Returned items not recorded on Shopify: ' || v_new.return_error); end if; if v_new.store_restock is distinct from v_old.store_restock then$b$);

-- "Send again" clears it too.
select pg_temp.patch_fn('public.channel_order_sync_retry(uuid)',
  $a$tag_error = null, event_error = null, store_status_error = null$a$,
  $b$tag_error = null, event_error = null, store_status_error = null, return_error = null$b$);

-- 2. What the sync job is told --------------------------------------------------------------------------

select pg_temp.patch_fn('public.channel_fulfillment_context(uuid)',
  $a$'fulfill_on_ship', public._channel_opt(v_c, 'fulfill_on_ship', v_c.platform = 'SHOPIFY')),$a$,
  $b$'fulfill_on_ship', public._channel_opt(v_c, 'fulfill_on_ship', v_c.platform = 'SHOPIFY'), 'partial_returns', public._channel_opt(v_c, 'partial_returns', true), 'location_id', v_c.settings ->> 'location_id'),$b$);
-- Per line received back: good and damaged, and whether that line counts stock here.
select pg_temp.patch_fn('public.channel_fulfillment_context(uuid)',
  $a$from public.order_items i where i.order_id = p_order_id and i.returned_quantity > 0), '[]'::jsonb)$a$,
  $b$from public.order_items i where i.order_id = p_order_id and i.returned_quantity > 0), '[]'::jsonb), 'return_lines', coalesce((select jsonb_agg(jsonb_build_object('external_variant_id', coalesce((select m.external_variant_id from public.sales_channel_variants m where m.channel_id = v_order.sales_channel_id and m.variant_id = i.variant_id limit 1), (select l ->> 'external_variant_id' from jsonb_array_elements(coalesce(v_import, '[]'::jsonb)) l where nullif(l ->> 'sku', '') is not null and l ->> 'sku' = i.sku limit 1)), 'name', i.product_name || coalesce(' · ' || nullif(i.variant_title, ''), ''), 'returned', i.returned_quantity, 'damaged', i.damaged_quantity, 'tracked', i.track_inventory) order by i.created_at) from public.order_items i where i.order_id = p_order_id and i.returned_quantity + i.damaged_quantity > 0), '[]'::jsonb)$b$);

-- 3. When it runs ---------------------------------------------------------------------------------------

-- Partly delivered: Delivered on Shopify too (an order merged into a partly delivered one as well).
create or replace trigger orders_channel_delivered after update of status on public.orders
  for each row when (new.status in ('DELIVERED', 'PARTIALLY_DELIVERED') and old.status is distinct from new.status and new.sales_channel_id is not null)
  execute function public._orders_channel_delivered_trigger();
select pg_temp.patch_fn('public._orders_channel_status_trigger()',
  $a$elsif new.status = 'DELIVERED' then$a$,
  $b$elsif new.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then$b$);

-- Items received back (good or damaged) reach the store: WooCommerce puts the good ones back, Shopify records them.
create or replace function public._order_items_channel_restock_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.orders o join public.sales_channels c on c.id = o.sales_channel_id
             where o.id = new.order_id and c.platform in ('WOOCOMMERCE', 'SHOPIFY')) then
    perform public._queue_channel_order_sync(new.order_id);
  end if;
  return new;
end;
$$;
drop trigger if exists order_items_channel_restock on public.order_items;
create trigger order_items_channel_restock after update of returned_quantity, damaged_quantity on public.order_items
  for each row when (new.returned_quantity is distinct from old.returned_quantity or new.damaged_quantity is distinct from old.damaged_quantity)
  execute function public._order_items_channel_restock_trigger();

-- 4. Shopify's own restock of a line that never counted stock here is a real change -------------------

select pg_temp.patch_fn('public.channel_store_restock_seen(uuid,text,jsonb)',
  $a$where channel_id = p_channel_id and external_variant_id = v_line ->> 'external_variant_id' and last_pushed_qty is not null$a$,
  $b$where channel_id = p_channel_id and external_variant_id = v_line ->> 'external_variant_id' and last_pushed_qty is not null and (exists (select 1 from public.order_items i where i.order_id = v_order.id and i.variant_id = sales_channel_variants.variant_id and i.track_inventory) or not exists (select 1 from public.order_items i where i.order_id = v_order.id and i.variant_id = sales_channel_variants.variant_id))$b$);

-- 5. The switch (Sales channels → Shopify → Settings) ---------------------------------------------------

select pg_temp.patch_fn('public.channel_inventory_overview(uuid)',
  $a$'courier_events', v_c.platform = 'SHOPIFY' and public._channel_opt(v_c, 'courier_events', true),$a$,
  $b$'courier_events', v_c.platform = 'SHOPIFY' and public._channel_opt(v_c, 'courier_events', true), 'partial_returns', v_c.platform = 'SHOPIFY' and public._channel_opt(v_c, 'partial_returns', true),$b$);
select pg_temp.patch_fn('public.channel_sync_settings_save(uuid,jsonb)',
  $a$'courier_events', (p ->> 'courier_events')::boolean,$a$,
  $b$'courier_events', (p ->> 'courier_events')::boolean, 'partial_returns', (p ->> 'partial_returns')::boolean,$b$);

select public._tenancy_own_functions();
