-- =============================================================================
-- SQL 56 · Security audit run 7, the steps it skipped (entry points, second round)
-- =============================================================================
-- Safe to run again. Run after SQL 55. Deletes nothing.
--
-- * The settings with a page of their own (SMS and courier-check billing, sign-up, the new-business offer,
--   support, cost assumptions) are changed only by a Super Admin or an employee whose access covers every
--   store, like the other platform-wide settings since SQL 49 (X-62cde197b8).
-- * Staff who may not see costs no longer read item costs in an order's merge history (X-7c5965761e).
-- * Cloud Calling: a call that comes in on one business's line rings only that business, or another business
--   on the same phone line host (X-9cc8a4f7a9).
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
    raise exception 'SQL 56: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- ---------------------------------------------------------------- 1. Platform-wide settings
select pg_temp.patch_fn('public.platform_usage_policy_save(text, jsonb, text)',
  $f$  perform public._platform_require(coalesce(public._usage_module(p_service), 'sms'), 'edit');
$f$,
  $t$  perform public._platform_require(coalesce(public._usage_module(p_service), 'sms'), 'edit');
  -- Every store is charged by these rules (X-62cde197b8).
  perform public._platform_require_all_stores();
$t$);

select pg_temp.patch_fn('public.platform_signup_settings_save(jsonb, text)',
  $f$  perform public._platform_require('settings', 'edit');
  if v_wa and$f$,
  $t$  perform public._platform_require('settings', 'edit');
  -- Sign-up is the platform's (X-62cde197b8).
  perform public._platform_require_all_stores();
  if v_wa and$t$);

select pg_temp.patch_fn('public.platform_signup_offer_save(jsonb, text)',
  $f$  perform public._platform_require('subscriptions', 'manage');
  if v_months is not null$f$,
  $t$  perform public._platform_require('subscriptions', 'manage');
  -- Every new business gets this offer (X-62cde197b8).
  perform public._platform_require_all_stores();
  if v_months is not null$t$);

select pg_temp.patch_fn('public.platform_support_settings_save(jsonb, text)',
  $f$  perform public._platform_require('support', 'manage');
  v_after := v_before$f$,
  $t$  perform public._platform_require('support', 'manage');
  -- Support rules apply to every store (X-62cde197b8).
  perform public._platform_require_all_stores();
  v_after := v_before$t$);

select pg_temp.patch_fn('public.platform_cost_assumptions_save(jsonb, text)',
  $f$  perform public._platform_require('subscriptions', 'manage');
  v_after := v_before$f$,
  $t$  perform public._platform_require('subscriptions', 'manage');
  -- The platform's own cost figures (X-62cde197b8).
  perform public._platform_require_all_stores();
  v_after := v_before$t$);

-- ---------------------------------------------------------------- 2. Costs in the merge history
-- The merge history keeps each line as it was, cost included. Only order_merge_info (security definer) reads it
-- for the app; the table itself is not read by the app, so staff no longer read it directly.
revoke select on public.order_merges from authenticated;

select pg_temp.patch_fn('public.order_merge_info(uuid)',
  $f$'items', m.items, 'source_status'$f$,
  $t$'items', case when public._can_see_costs() or jsonb_typeof(m.items) <> 'array' then m.items
          else (select coalesce(jsonb_agg(case when jsonb_typeof(e) = 'object' then e - 'unit_cost' - 'line_cost' else e end), '[]'::jsonb)
                from jsonb_array_elements(m.items) e) end,
        'source_status'$t$);

-- ---------------------------------------------------------------- 3. Cloud Calling: the line a call came in on
-- Added before the retried-INVITE check. Cloud Calling is not live yet: where this database's copy of the function
-- is worded differently, the check is left out with a notice instead of stopping the script.
do $do$
begin
  perform pg_temp.patch_fn('public.pbx_gw_inbound_start(text, text, text, integer)',
    $f$  -- Same INVITE retried$f$,
    $t$  -- The gateway names the business whose line delivered the call. The number dialled may only ring that
  -- business, or another business on the same phone line host (X-9cc8a4f7a9).
  if p_business_code is not null and b.code is distinct from p_business_code and not exists (
    select 1 from public.pbx_businesses t
    where t.code = p_business_code and t.trunk_host is not null and lower(t.trunk_host) = lower(b.trunk_host)
  ) then
    return jsonb_build_object('allow', false, 'reason', 'UNKNOWN_NUMBER');
  end if;
  -- Same INVITE retried$t$);
exception when others then
  raise notice 'SQL 56: the Cloud Calling line check was not added (%)', sqlerrm;
end $do$;

select public._tenancy_own_functions();
