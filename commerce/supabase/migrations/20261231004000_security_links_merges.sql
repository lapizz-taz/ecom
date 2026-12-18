-- =============================================================================
-- SQL 52 · Security audit run 7, group J: e-mail reply links after a merge, unproven domain claims
-- =============================================================================
-- Safe to run again. Run after SQL 51. Deletes no business data.
--
-- A customer's e-mail confirm or cancel link follows its order into a merged order only when that order is the same
-- customer's (the same phone); otherwise the link is closed (#119). A domain another store added and never proved is
-- released after 24 hours instead of 7 days, so nobody can hold a store's own domain for a week (#117).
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
    raise exception 'SQL 52: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- ---------------------------------------------------------------- #119 e-mail reply links after a merge
select pg_temp.patch_fn('public.order_reply_view(text)',
  $f$  if o.merged_into is not null then
    select * into o from public.orders where id = o.merged_into;
  end if;$f$,
  $t$  -- Into the merged order only when it is the same customer's (#119); otherwise the link stays on its own (closed) order.
  if o.merged_into is not null and exists (
       select 1 from public.orders m
       where m.id = o.merged_into and public.sms_phone(m.customer_phone) is not distinct from public.sms_phone(o.customer_phone)) then
    select * into o from public.orders where id = o.merged_into;
  end if;$t$);

select pg_temp.patch_fn('public.order_reply_apply(text, text, text, text)',
  $f$  if o.merged_into is not null then
    select * into o from public.orders where id = o.merged_into;
  end if;$f$,
  $t$  -- Into the merged order only when it is the same customer's (#119); otherwise the link stays on its own (closed) order.
  if o.merged_into is not null and exists (
       select 1 from public.orders m
       where m.id = o.merged_into and public.sms_phone(m.customer_phone) is not distinct from public.sms_phone(o.customer_phone)) then
    select * into o from public.orders where id = o.merged_into;
  end if;$t$);

-- ---------------------------------------------------------------- #117 unproven domain claims
select pg_temp.patch_fn('public._store_domain_release(text, uuid)',
  $f$(verified_at is null and created_at < now() - interval '7 days')$f$,
  $t$(verified_at is null and created_at < now() - interval '24 hours')$t$);

select public._tenancy_own_functions();
