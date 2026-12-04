-- =============================================================================
-- Incomplete no response (4 Dec 2026).
--
-- Web Orders → Incomplete (a business selling on Shopify or WooCommerce) lists the checkouts nobody has called
-- yet. Each one opens on its own page, like a web order, where staff call the customer and then Approve (the
-- order is made), mark No response, or Cancel (not interested). No response moves the checkout to a new tab next
-- to Incomplete, "Incomplete no response": the checkouts called but not answered, until approved or cancelled.
--
-- No new column: a checkout called and not ordered is follow_up CONTACTED already (Log a call, Mark contacted).
-- admin_shopify_abandoned gets two views, uncalled (follow_up NONE) and no_response (CONTACTED), both still
-- open; abandoned_counts gets shopify_no_response for the new tab's number; admin_abandoned_checkout_draft (what
-- the page opens with) also returns the calls so far, when the customer left, the total and the store's platform.
--
-- The three functions are patched in place (CREATE OR REPLACE keeps their owner and grants). Safe to re-run.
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
    raise exception 'incomplete no response: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.
select pg_temp.patch_fn('public.admin_shopify_abandoned(text,text,integer,integer)',
  $a$          when 'recovered' then a.status = 'RECOVERED'$a$,
  $b$          when 'uncalled' then a.status = 'OPEN' and a.follow_up = 'NONE' when 'no_response' then a.status = 'OPEN' and a.follow_up = 'CONTACTED' when 'recovered' then a.status = 'RECOVERED'$b$);

select pg_temp.patch_fn('public.abandoned_counts()',
  $a$    'shopify', (select count(*) from public.shopify_abandoned_checkouts where status = 'OPEN' and follow_up = 'NONE'$a$,
  $b$    'shopify_no_response', (select count(*) from public.shopify_abandoned_checkouts where status = 'OPEN' and follow_up = 'CONTACTED'), 'shopify', (select count(*) from public.shopify_abandoned_checkouts where status = 'OPEN' and follow_up = 'NONE'$b$);

select pg_temp.patch_fn('public.admin_abandoned_checkout_draft(uuid)',
  $a$    'id', v_row.id, 'name', v_row.name, 'status', v_row.status, 'order_id', v_row.order_id,$a$,
  $b$    'id', v_row.id, 'name', v_row.name, 'status', v_row.status, 'order_id', v_row.order_id, 'follow_up', v_row.follow_up, 'contact_count', v_row.contact_count, 'last_contacted_at', v_row.last_contacted_at, 'notes', v_row.notes, 'shop_created_at', v_row.shop_created_at, 'total', v_row.total, 'recovery_url', v_row.recovery_url, 'platform', (select c.platform from public.sales_channels c where c.id = v_row.channel_id),$b$);

select public._tenancy_own_functions();
