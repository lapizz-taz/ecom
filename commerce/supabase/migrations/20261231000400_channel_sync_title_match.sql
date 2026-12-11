-- SQL 21: store products never made twice, and a catalog refresh every 15 minutes (11 Dec 2026).
--
-- Already in place (checked on the live store 11 Dec 2026: Shopify, two-way stock, 140 product and 19 stock webhooks
-- received, every linked item in step): products/create|update|delete and inventory_levels/update (Shopify) and
-- product.created|updated|deleted (WooCommerce) webhooks; a product from the store is matched to ours by the store's
-- variant id (sales_channel_variants), then by SKU (_channel_link_by_sku, and _channel_catalog_adopt's plan), and only
-- then created; details that changed follow the store (_channel_apply_store_details); a full sync every hour.
--
-- New here:
--   1. A store product with no SKU (or a SKU we do not have) is linked to an existing product of ours with the same
--      name (and the same variant name, or our only / default variant) instead of being created again. Names are
--      compared normalised (_channel_norm_title: case, spaces, punctuation). Only one candidate: two products with
--      the same name, or one already linked to another item of the store, are left alone (nothing is guessed).
--   2. channels-sync runs every 15 minutes (:07, :22, :37, :52) instead of hourly: each store's orders, products,
--      prices and stock are read again, so a webhook the store never sent is caught.
-- Safe to run again; run after SQL 20.

create or replace function public._channel_norm_title(p text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select nullif(trim(regexp_replace(lower(coalesce(p, '')), '[^[:alnum:]]+', ' ', 'g')), '')
$$;

-- The one variant of ours a store item is the same product as, by name; null when none or more than one could be.
create or replace function public._channel_match_by_title(p_channel_id uuid, p_ci public.channel_catalog_items)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid;
  v_name text := public._channel_norm_title(p_ci.product_title);
  v_variant text := public._channel_norm_title(nullif(nullif(trim(p_ci.variant_title), ''), 'Default Title'));
  v_ids uuid[];
begin
  if v_name is null then
    return null;
  end if;
  select merchant_id into v_merchant from public.sales_channels where id = p_channel_id;
  select array_agg(v.id) into v_ids
  from public.product_variants v
  join public.products p on p.id = v.product_id
  where p.merchant_id = v_merchant and v.is_active
    and public._channel_norm_title(p.name) = v_name
    and case when v_variant is null
          then v.is_default or (select count(*) from public.product_variants v2 where v2.product_id = p.id and v2.is_active) = 1
          else public._channel_norm_title(v.title) = v_variant end
    and not exists (select 1 from public.sales_channel_variants m where m.channel_id = p_channel_id and m.variant_id = v.id);
  return case when coalesce(array_length(v_ids, 1), 0) = 1 then v_ids[1] end;
end;
$$;

-- _channel_catalog_adopt (SQL of 18 Oct 2026): after the SKU, try the name. Patched in place so later changes stay.
do $$
declare
  d text;
  v_from text := 'select id into v_existing from public.product_variants where lower(sku) = lower(v_sku) limit 1;';
begin
  select pg_get_functiondef('public._channel_catalog_adopt(uuid, text[], boolean, boolean, text)'::regprocedure) into d;
  if d !~ '_channel_match_by_title' then
    if position(v_from in d) = 0 then
      raise exception 'SQL 21: _channel_catalog_adopt is not the shape this file expects; nothing was changed';
    end if;
    d := replace(d, v_from, v_from || chr(10) || '      if v_existing is null then' || chr(10)
      || '        v_existing := public._channel_match_by_title(p_channel_id, v_ci);' || chr(10) || '      end if;');
    execute d;
  end if;
end $$;

revoke all on function public._channel_norm_title(text), public._channel_match_by_title(uuid, public.channel_catalog_items) from public, anon, authenticated;
grant execute on function public._channel_norm_title(text), public._channel_match_by_title(uuid, public.channel_catalog_items) to service_role;

-- The hourly sync (orders, products, prices and stock from every connected store) now runs every 15 minutes. Only
-- the schedule changes: the job keeps its own address and secret. Without pg_cron or the job (a local copy) nothing
-- changes.
do $$
declare
  v_job bigint;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron missing: channels-sync schedule not changed';
    return;
  end if;
  execute 'select jobid from cron.job where jobname = ''channels-sync'' limit 1' into v_job;
  if v_job is null then
    raise notice 'channels-sync job not found: schedule not changed';
    return;
  end if;
  execute format('select cron.alter_job(%s, schedule := %L)', v_job, '7,22,37,52 * * * *');
end $$;

select public._tenancy_own_functions();
