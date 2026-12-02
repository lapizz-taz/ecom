-- =============================================================================
-- Prices changed here are sent to Shopify and WooCommerce (2 Dec 2026).
--
-- Asked for: "when we change the selling price on Fullfilio it should update on WooCommerce and Shopify".
-- Until now prices only came the other way: product details follow the store (update_products), so a price
-- changed here stayed here, and the store's next product update could even put its old price back.
--   * A price or compare-at price changed here (on the variant, or on the product for variants that take the
--     product's price) is sent to every connected store the variant is linked to: a PRICE job per variant,
--     run by the channels function like the stock jobs. Shopify gets the variant's price and compare-at price;
--     WooCommerce its regular and sale price (on sale when the compare-at price is higher).
--   * Only real changes go out: a price that is already the store's (the one it last told us) is not sent, so a
--     change that came from the store is never sent back, and nothing goes out when this is switched on.
--   * While our price is on its way (or could not be sent), the store's old price does not overwrite it here.
--   * Each store has a switch, on by default: "Send price changes to …" (price_sync).
-- New: sales_channel_variants.price_status/price_error/price_synced_at, _channel_price_changed(), channel_price_context(),
-- channel_price_update(), triggers on product_variants and products. Changed in place: channel_sync_jobs kind check, _channel_apply_store_details(),
-- channel_sync_settings_save(), channel_inventory_overview(). Safe to re-run.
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
    raise exception 'price push: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- 1. Price jobs and their state ---------------------------------------------------------------------------------

alter table public.channel_sync_jobs drop constraint if exists channel_sync_jobs_kind_check;
alter table public.channel_sync_jobs add constraint channel_sync_jobs_kind_check check (kind in ('FULFILL', 'INVENTORY', 'PRICE'));

-- PENDING: our price is on its way to the store. OK: the store has it. FAILED: it could not be sent (price_error).
alter table public.sales_channel_variants add column if not exists price_status text check (price_status in ('PENDING', 'OK', 'FAILED'));
alter table public.sales_channel_variants add column if not exists price_error text;
alter table public.sales_channel_variants add column if not exists price_synced_at timestamptz;

-- 2. What a variant sells for -------------------------------------------------------------------------------------

-- A variant's price may have changed: a price job for each connected store it is linked to whose last known
-- price differs (so a price that came from the store is not sent back).
create or replace function public._channel_price_changed(p_variant_id uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_price numeric;
  v_compare numeric;
  r record;
  v_n int := 0;
begin
  -- What it sells for (its own price, else the product's), and the crossed-out price only when it is higher.
  select public.money(coalesce(v.price, p.price)),
         case when coalesce(v.compare_at_price, p.compare_at_price) > coalesce(v.price, p.price) then public.money(coalesce(v.compare_at_price, p.compare_at_price)) end
  into v_price, v_compare
  from public.product_variants v join public.products p on p.id = v.product_id where v.id = p_variant_id;
  if v_price is null then
    return 0;
  end if;
  for r in
    select m.channel_id, ci.price as store_price,
      case when ci.compare_at_price > ci.price then public.money(ci.compare_at_price) end as store_compare, ci.channel_id is not null as known
    from public.sales_channel_variants m
    join public.sales_channels c on c.id = m.channel_id
    left join public.channel_catalog_items ci on ci.channel_id = m.channel_id and ci.external_variant_id = m.external_variant_id
    where m.variant_id = p_variant_id and c.status = 'CONNECTED' and c.platform in ('SHOPIFY', 'WOOCOMMERCE')
      and public._channel_opt(c, 'price_sync', true)
  loop
    continue when r.known and public.money(r.store_price) is not distinct from v_price and r.store_compare is not distinct from v_compare;
    update public.sales_channel_variants set price_status = 'PENDING', price_error = null
    where channel_id = r.channel_id and variant_id = p_variant_id;
    perform public.channel_job_enqueue(r.channel_id, 'PRICE', p_variant_id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

create or replace function public._variant_price_channel_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.price is distinct from old.price or new.compare_at_price is distinct from old.compare_at_price then
    perform public._channel_price_changed(new.id);
  end if;
  return new;
end;
$$;

create or replace function public._product_price_channel_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if new.price is distinct from old.price or new.compare_at_price is distinct from old.compare_at_price then
    for v_id in select v.id from public.product_variants v where v.product_id = new.id loop
      perform public._channel_price_changed(v_id);
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists product_variants_price_channel on public.product_variants;
create trigger product_variants_price_channel after update of price, compare_at_price on public.product_variants
  for each row execute function public._variant_price_channel_trigger();
drop trigger if exists products_price_channel on public.products;
create trigger products_price_channel after update of price, compare_at_price on public.products
  for each row execute function public._product_price_channel_trigger();

-- 3. For the channels function ------------------------------------------------------------------------------------

create or replace function public.channel_price_context(p_channel_id uuid, p_variant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_system();
  return (
    select jsonb_build_object(
      'variant_id', m.variant_id, 'external_variant_id', m.external_variant_id, 'external_product_id', m.external_product_id,
      'platform', c.platform, 'sync_on', c.status = 'CONNECTED' and public._channel_opt(c, 'price_sync', true),
      'price', public.money(coalesce(v.price, p.price)),
      'compare_at', case when coalesce(v.compare_at_price, p.compare_at_price) > coalesce(v.price, p.price) then public.money(coalesce(v.compare_at_price, p.compare_at_price)) end,
      'store_price', ci.price, 'store_compare_at', ci.compare_at_price, 'sku', v.sku)
    from public.sales_channel_variants m
    join public.sales_channels c on c.id = m.channel_id
    join public.product_variants v on v.id = m.variant_id
    join public.products p on p.id = v.product_id
    left join public.channel_catalog_items ci on ci.channel_id = m.channel_id and ci.external_variant_id = m.external_variant_id
    where m.channel_id = p_channel_id and m.variant_id = p_variant_id
    limit 1);
end;
$$;

-- p: {status: 'OK'|'PENDING'|'FAILED', error, price, compare_at}. Sent: the store's known price becomes ours, so
-- the store telling us its new price changes nothing here.
create or replace function public.channel_price_update(p_channel_id uuid, p_variant_id uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text := upper(coalesce(p ->> 'status', 'OK'));
begin
  perform public._require_system();
  if v_status not in ('OK', 'PENDING', 'FAILED') then
    raise exception 'VALIDATION: unknown price status %', v_status using errcode = '22023';
  end if;
  update public.sales_channel_variants set price_status = v_status,
    price_error = case when v_status = 'OK' then null else left(nullif(trim(p ->> 'error'), ''), 500) end,
    price_synced_at = case when v_status = 'OK' then now() else price_synced_at end
  where channel_id = p_channel_id and variant_id = p_variant_id;
  if v_status = 'OK' and nullif(p ->> 'price', '') is not null then
    update public.channel_catalog_items ci set price = (p ->> 'price')::numeric, compare_at_price = nullif(p ->> 'compare_at', '')::numeric
    from public.sales_channel_variants m
    where m.channel_id = p_channel_id and m.variant_id = p_variant_id and ci.channel_id = m.channel_id and ci.external_variant_id = m.external_variant_id;
  end if;
end;
$$;

-- 4. The store's old price does not overwrite ours while ours is on its way -----------------------------------------

select pg_temp.patch_fn('public._channel_apply_store_details(uuid,text[])',
  $a$    price = coalesce(ci.price, pv.price), compare_at_price = ci.compare_at_price,$a$,
  $b$    price = case when m.price_status in ('PENDING', 'FAILED') then pv.price else coalesce(ci.price, pv.price) end, compare_at_price = case when m.price_status in ('PENDING', 'FAILED') then pv.compare_at_price else ci.compare_at_price end,$b$);

-- 5. The switch -----------------------------------------------------------------------------------------------------

select pg_temp.patch_fn('public.channel_sync_settings_save(uuid,jsonb)',
  $a$'update_products', (p ->> 'update_products')::boolean,$a$,
  $b$'update_products', (p ->> 'update_products')::boolean, 'price_sync', (p ->> 'price_sync')::boolean,$b$);
select pg_temp.patch_fn('public.channel_inventory_overview(uuid)',
  $a$'update_products', public._channel_opt(v_c, 'update_products', true),$a$,
  $b$'update_products', public._channel_opt(v_c, 'update_products', true), 'price_sync', public._channel_opt(v_c, 'price_sync', true),$b$);
select pg_temp.patch_fn('public.channel_inventory_overview(uuid)',
  $a$'sku', case when j.kind = 'INVENTORY' then$a$,
  $b$'sku', case when j.kind in ('INVENTORY', 'PRICE') then$b$);

revoke all on function public._channel_price_changed(uuid),
  public._variant_price_channel_trigger(), public._product_price_channel_trigger() from public, anon, authenticated;
revoke all on function public.channel_price_context(uuid, uuid), public.channel_price_update(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.channel_price_context(uuid, uuid), public.channel_price_update(uuid, uuid, jsonb) to service_role;

select public._tenancy_own_functions();
