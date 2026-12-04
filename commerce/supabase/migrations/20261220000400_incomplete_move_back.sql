-- =============================================================================
-- Incomplete ⇄ Incomplete no response (4 Dec 2026).
--
-- Web Orders → Incomplete and Incomplete no response (selling on Shopify or WooCommerce) move checkouts between
-- the two, or cancel them; only Approve makes a real order. Moving a checkout from Incomplete no response back to
-- Incomplete needs follow_up NONE again, which 'OPEN' does not give once it has been called (it keeps CONTACTED).
-- So both functions take a new status, UNCALLED: back to Incomplete, the calls so far kept (contact_count, notes).
--
-- Both functions are patched in place (CREATE OR REPLACE keeps their owner and grants). Safe to re-run.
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
    raise exception 'incomplete move back: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.
select pg_temp.patch_fn('public.admin_bulk_shopify_abandoned(uuid[],text)',
  $a$  if p_status not in ('CONTACTED', 'DISMISSED', 'OPEN') then$a$,
  $b$  if p_status not in ('CONTACTED', 'DISMISSED', 'OPEN', 'UNCALLED') then$b$);
select pg_temp.patch_fn('public.admin_bulk_shopify_abandoned(uuid[],text)',
  $a$    follow_up = case p_status when 'DISMISSED' then 'DISMISSED' when 'CONTACTED' then 'CONTACTED'$a$,
  $b$    follow_up = case p_status when 'DISMISSED' then 'DISMISSED' when 'CONTACTED' then 'CONTACTED' when 'UNCALLED' then 'NONE'$b$);

select pg_temp.patch_fn('public.admin_update_shopify_abandoned(uuid,text,text)',
  $a$  if p_status not in ('CONTACTED', 'DISMISSED', 'OPEN') then$a$,
  $b$  if p_status not in ('CONTACTED', 'DISMISSED', 'OPEN', 'UNCALLED') then$b$);
select pg_temp.patch_fn('public.admin_update_shopify_abandoned(uuid,text,text)',
  $a$    follow_up = case p_status when 'DISMISSED' then 'DISMISSED' when 'CONTACTED' then 'CONTACTED'$a$,
  $b$    follow_up = case p_status when 'DISMISSED' then 'DISMISSED' when 'CONTACTED' then 'CONTACTED' when 'UNCALLED' then 'NONE'$b$);

select public._tenancy_own_functions();
