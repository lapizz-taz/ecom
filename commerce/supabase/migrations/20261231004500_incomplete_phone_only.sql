-- =============================================================================
-- SQL 57. Web Orders → Incomplete lists only checkouts with a phone number (19 Dec 2026).
--
-- The owner: "In the incomplete section of web order list will only come who have listed their phone number. With
-- no phone number, that will not come." A Shopify or WooCommerce checkout the customer left before typing a phone
-- number cannot be called, so it no longer shows in Incomplete or Incomplete no response, and their counts leave it
-- out. Nothing is deleted: Abandoned Carts still lists every checkout (e-mail only ones too), and a checkout that
-- gets a phone number on the next sync shows up in Incomplete by itself.
--
-- admin_shopify_abandoned (views uncalled and no_response) and abandoned_counts (shopify, shopify_no_response) are
-- patched in place, as SQL 20261220000300 did (CREATE OR REPLACE keeps their owner and grants). Safe to run again.
-- Run after SQL 56.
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
    raise exception 'SQL 57: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.
select pg_temp.patch_fn('public.admin_shopify_abandoned(text,text,integer,integer)',
  $a$when 'uncalled' then a.status = 'OPEN' and a.follow_up = 'NONE' when 'no_response' then a.status = 'OPEN' and a.follow_up = 'CONTACTED'$a$,
  $b$when 'uncalled' then a.status = 'OPEN' and a.follow_up = 'NONE' and coalesce(btrim(a.phone), '') <> '' when 'no_response' then a.status = 'OPEN' and a.follow_up = 'CONTACTED' and coalesce(btrim(a.phone), '') <> ''$b$);

select pg_temp.patch_fn('public.abandoned_counts()',
  $a$'shopify_no_response', (select count(*) from public.shopify_abandoned_checkouts where status = 'OPEN' and follow_up = 'CONTACTED'), 'shopify', (select count(*) from public.shopify_abandoned_checkouts where status = 'OPEN' and follow_up = 'NONE'$a$,
  $b$'shopify_no_response', (select count(*) from public.shopify_abandoned_checkouts where status = 'OPEN' and follow_up = 'CONTACTED' and coalesce(btrim(phone), '') <> ''), 'shopify', (select count(*) from public.shopify_abandoned_checkouts where status = 'OPEN' and follow_up = 'NONE' and coalesce(btrim(phone), '') <> ''$b$);

select public._tenancy_own_functions();
