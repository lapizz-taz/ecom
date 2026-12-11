-- SQL 20: the assistant knows the shop's website (11 Dec 2026).
--
-- Live, a customer on a store that sells on Shopify asked "Web link ta dio" and the assistant answered "Amader kono
-- website nei". The assistant's context never named the shop's website: only a product's own link reached it, and
-- only when it looked a product up, so with no product named it concluded there was none.
--
-- _ai_store_link() is the address of the website where this shop's customers buy, taken only from the shop's own
-- connection, never made up:
--   OWN          the store's primary domain (ACTIVE or MANUAL), as _ai_product_link uses for product pages;
--   SHOPIFY      the address the shop typed under "Where do customers buy?" (storefront.redirect_url), else the
--   WOOCOMMERCE  public domain of the products' own pages saved by the catalog import (Shopify's onlineStoreUrl,
--                WooCommerce's permalink), else the connected store's own domain;
--   OFF          none: the shop has no website.
-- It reaches the assistant as context.website {url, platform} (customers' chats and the team's test chat alike).
-- Safe to run again; run after SQL 19.

create or replace function public._ai_store_link()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with m as (select public.storefront_mode() as mode),
  typed as (
    select nullif(trim(public.get_setting('storefront') ->> 'redirect_url'), '') as url
  ),
  linked as (
    select c.platform, c.shop_domain,
      (select substring(ci.product_url from '^(https?://[^/?#]+)')
         from public.channel_catalog_items ci
        where ci.channel_id = c.id and ci.removed_at is null and ci.product_url ~ '^https?://[^/?#]+'
        order by ci.product_url limit 1) as page_origin
    from public.sales_channels c, m
    where c.platform = m.mode and c.status <> 'DISCONNECTED'
    order by (c.status = 'CONNECTED') desc, c.created_at
    limit 1
  )
  select case (select mode from m)
    when 'OWN' then (
      select 'https://' || d.domain from public.store_domains d
      where d.is_primary and d.status in ('ACTIVE', 'MANUAL') limit 1)
    when 'SHOPIFY' then coalesce(
      (select url from typed where url ~* '^https?://'),
      (select page_origin from linked),
      (select 'https://' || regexp_replace(shop_domain, '^https?://', '') from linked where coalesce(shop_domain, '') <> ''))
    when 'WOOCOMMERCE' then coalesce(
      (select url from typed where url ~* '^https?://'),
      (select page_origin from linked),
      (select 'https://' || regexp_replace(shop_domain, '^https?://', '') from linked where coalesce(shop_domain, '') <> ''))
  end
$$;

create or replace function public._ai_store_website()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when l is null then null else jsonb_build_object('url', rtrim(l, '/'), 'platform', public.storefront_mode()) end
  from (select public._ai_store_link() as l) x
$$;

-- The context overlay (SQL 16) adds it for customers' chats …
create or replace function public._ai_business_overlay(p jsonb)
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select p || jsonb_build_object('business', public._ai_business_brief(), 'contact', nullif(public._ai_business() -> 'contact', '{}'::jsonb),
    'website', public._ai_store_website())
$$;

-- … and the team's test chat reads the same.
create or replace function public.ai_business_brief()
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return jsonb_build_object('business', public._ai_business_brief(), 'contact', nullif(public._ai_business() -> 'contact', '{}'::jsonb),
    'website', public._ai_store_website());
end;
$$;

revoke all on function public._ai_store_link(), public._ai_store_website(), public._ai_business_overlay(jsonb) from public, anon, authenticated;
grant execute on function public._ai_store_link(), public._ai_store_website() to service_role;
revoke all on function public.ai_business_brief() from public, anon;
grant execute on function public.ai_business_brief() to authenticated, service_role;

select public._tenancy_own_functions();
