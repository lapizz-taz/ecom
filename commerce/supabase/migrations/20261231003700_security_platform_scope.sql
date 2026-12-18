-- =============================================================================
-- SQL 49 · Security audit run 7, group D: Super Admin permissions
-- =============================================================================
-- Safe to run again. Run after SQL 48. Deletes nothing.
--
-- * Platform-wide settings (Cloud Calling, billing gateways, the generic settings) are changed only by a
--   Super Admin or an employee whose access covers every store (#11, #22, #47, #104, #166).
-- * Which stores an employee sees is changed only by a Super Admin with "manage", never for themselves,
--   and a Super Admin's own record only by a Super Admin (#17).
-- * Negative prices are refused; one bad subscription no longer stops the billing run (#19).
-- * Manual credit grants by one person to one store add up over 24 hours for the second-approver rule (#20).
-- * A new Super Admin is approved only by a Super Admin (#93).
-- * Employees limited to some stores see only those stores in the status preview, store health billing,
--   automations, incidents, announcements, the security log and order fees (#94, #97–#103, #167, #168).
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
    raise exception 'SQL 49: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

create or replace function pg_temp.patch_any(p_fn text, p_froms text[], p_to text)
returns void
language plpgsql as $$
declare
  v_old text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  f text;
begin
  if position(p_to in v_old) > 0 then
    return; -- already patched
  end if;
  foreach f in array p_froms loop
    if position(f in v_old) > 0 then
      execute replace(v_old, f, p_to);
      return;
    end if;
  end loop;
  raise exception 'SQL: % has changed', p_fn;
end $$;

-- ---------------------------------------------------------------- 1. Platform-wide settings
create or replace function public._platform_require_all_stores()
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() and not public._platform_scope_all() then
    raise exception 'PERMISSION_DENIED: only a Super Admin or an employee with access to every store can change platform-wide settings'
      using errcode = '42501';
  end if;
end $$;
revoke all on function public._platform_require_all_stores() from public, anon;
grant execute on function public._platform_require_all_stores() to authenticated;

select pg_temp.patch_fn('public.platform_pbx_settings_save(jsonb, text)',
  $f$  perform public._platform_require('pbx', 'manage');
  if p ? 'sip_domain' then$f$,
  $t$  perform public._platform_require('pbx', 'manage');
  -- Every store's Cloud Calling uses these (#22).
  perform public._platform_require_all_stores();
  if p ? 'sip_domain' then$t$);

select pg_temp.patch_fn('public.platform_setting_save(text, jsonb, text)',
  $f$  perform public._platform_require('settings', 'edit');
  if p_key = 'access_rules' then$f$,
  $t$  perform public._platform_require('settings', 'edit');
  -- Only settings without a page of their own are saved here (signup_offer, ai_billing and the others have their own
  -- checks), and only by someone whose access covers every store (#47, #104).
  if p_key not in ('billing', 'access_rules', 'credits', 'security', 'retention', 'ai_assistant', 'email_service') then
    raise exception 'VALIDATION: % is changed on its own page', p_key using errcode = '22023';
  end if;
  perform public._platform_require_all_stores();
  if p_key = 'access_rules' then$t$);

select pg_temp.patch_fn('public.platform_billing_gateway_toggle(text, boolean)',
  $f$  perform public._platform_require('subscriptions', 'manage');
  if p_enabled$f$,
  $t$  perform public._platform_require('subscriptions', 'manage');
  -- The same rights as connecting a gateway (#166).
  perform public._platform_require('settings', 'manage');
  perform public._platform_require_all_stores();
  if p_enabled$t$);

-- ---------------------------------------------------------------- 2. Employees' store access (#17)
select pg_temp.patch_fn('public.platform_staff_save(jsonb)',
  $f$  -- A change of role cancels what they asked for under the old one (#109).$f$,
  $t$  -- Which stores an employee sees: changed only by a Super Admin with "manage", never for themselves; a Super
  -- Admin's record is changed only by a Super Admin (#17).
  if v_old.user_id is not null and p ? 'merchant_scope' and p ->> 'merchant_scope' is distinct from v_old.merchant_scope then
    perform public._platform_require('employees', 'manage');
    if not public._platform_is_super() then
      raise exception 'PERMISSION_DENIED: only a Super Admin changes which stores an employee sees' using errcode = '42501';
    end if;
    if v_user = auth.uid() then
      raise exception 'VALIDATION: you cannot change which stores you see' using errcode = '22023';
    end if;
  end if;
  if v_old.user_id is not null and not public._platform_is_super()
     and exists (select 1 from public.platform_roles r where r.id = v_old.role_id and r.is_super) then
    raise exception 'PERMISSION_DENIED: only a Super Admin changes a Super Admin' using errcode = '42501';
  end if;
  -- A change of role cancels what they asked for under the old one (#109).$t$);

select pg_temp.patch_fn('public.platform_staff_assign(uuid, uuid[])',
  $f$  select coalesce(jsonb_agg(merchant_id), '[]'::jsonb) into v_before from public.platform_staff_merchants where user_id = p_user;$f$,
  $t$  -- A different list of stores: only a Super Admin, and never for themselves (#17).
  if not public.is_system_context() and (
       exists (select merchant_id from public.platform_staff_merchants where user_id = p_user
               except select m from unnest(coalesce(p_merchants, '{}')) m)
       or exists (select m from unnest(coalesce(p_merchants, '{}')) m where exists (select 1 from public.merchants where id = m)
                  except select merchant_id from public.platform_staff_merchants where user_id = p_user)) then
    if not public._platform_is_super() then
      raise exception 'PERMISSION_DENIED: only a Super Admin changes which stores an employee sees' using errcode = '42501';
    end if;
    if p_user = auth.uid() then
      raise exception 'VALIDATION: you cannot change which stores you see' using errcode = '22023';
    end if;
  end if;
  select coalesce(jsonb_agg(merchant_id), '[]'::jsonb) into v_before from public.platform_staff_merchants where user_id = p_user;$t$);

-- ---------------------------------------------------------------- 3. Prices and the billing run (#19)
select pg_temp.patch_fn('public.platform_subscription_action(uuid, text, jsonb)',
  $f$  perform public._platform_require('subscriptions', 'manage', p_merchant);
  if v_reason is null$f$,
  $t$  perform public._platform_require('subscriptions', 'manage', p_merchant);
  if p ? 'price' and nullif(p ->> 'price', '') is not null and (p ->> 'price')::numeric < 0 then
    raise exception 'VALIDATION: the price cannot be below 0' using errcode = '22023';
  end if;
  if v_reason is null$t$);

select pg_temp.patch_fn('public.platform_plan_save(jsonb)',
  $f$  perform public._platform_require('subscriptions', case when v_id is null then 'create' else 'edit' end);$f$,
  $t$  perform public._platform_require('subscriptions', case when v_id is null then 'create' else 'edit' end);
  if (nullif(p ->> 'price', '') is not null and (p ->> 'price')::numeric < 0)
     or exists (select 1 from jsonb_each(case when jsonb_typeof(p -> 'overage') = 'object' then p -> 'overage' else '{}'::jsonb end) e
                where jsonb_typeof(e.value) = 'number' and (e.value #>> '{}')::numeric < 0) then
    raise exception 'VALIDATION: prices cannot be below 0' using errcode = '22023';
  end if;$t$);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'subscriptions_price_not_negative') then
    alter table public.subscriptions add constraint subscriptions_price_not_negative check (price >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'plans_price_not_negative') then
    alter table public.plans add constraint plans_price_not_negative check (price >= 0) not valid;
  end if;
end $$;

-- One subscription that cannot be billed is noted and skipped; the others are still renewed.
do $do$
declare
  v_old text := replace(pg_get_functiondef('public.billing_run()'::regprocedure), E'\r', '');
  v_new text;
begin
  if position('billing_run: subscription % skipped' in v_old) > 0 then
    return; -- already done
  end if;
  v_new := replace(v_old, $f$ order by created_at for update skip locked loop
    if s.status = 'TRIALING' and s.trial_ends_at <= now() then$f$, $t$ order by created_at for update skip locked loop
   begin
    if s.status = 'TRIALING' and s.trial_ends_at <= now() then$t$);
  v_new := replace(v_new, $f$      v := jsonb_set(v, '{expired}', to_jsonb((v ->> 'expired')::int + 1));
    end if;
  end loop;$f$, $t$      v := jsonb_set(v, '{expired}', to_jsonb((v ->> 'expired')::int + 1));
    end if;
   exception when others then
    v := jsonb_set(v, '{failed}', to_jsonb(coalesce((v ->> 'failed')::int, 0) + 1));
    raise warning 'billing_run: subscription % skipped: %', s.id, sqlerrm;
   end;
  end loop;$t$);
  if length(v_new) - length(v_old) < 150 then
    raise exception 'SQL 49: billing_run has changed';
  end if;
  execute v_new;
end $do$;

-- ---------------------------------------------------------------- 4. Credit grants add up (#20)
select pg_temp.patch_fn('public.platform_credit_adjust(uuid, text, integer, text, text, timestamp with time zone, uuid)',
  $f$  v_approval uuid;
begin$f$,
  $t$  v_approval uuid;
  v_recent bigint := 0;
begin$t$);
select pg_temp.patch_fn('public.platform_credit_adjust(uuid, text, integer, text, text, timestamp with time zone, uuid)',
  $f$  if abs(p_amount) > (case when p_type = 'BALANCE'$f$,
  $t$  -- The same person's grants to this store and credit type in the last 24 hours count together, so a large grant
  -- split into small ones still needs the second person.
  perform 1 from public.merchants where id = p_merchant for update;
  select coalesce(sum(abs(amount)), 0) into v_recent from public.credit_ledger
  where merchant_id = p_merchant and credit_type = p_type and actor_kind = 'PLATFORM' and actor_id = auth.uid()
    and created_at > now() - interval '24 hours';
  if abs(p_amount) + v_recent > (case when p_type = 'BALANCE'$t$);

-- ---------------------------------------------------------------- 5. A new Super Admin, approved by a Super Admin (#93)
select pg_temp.patch_fn('public._platform_execute_approval(platform_approvals)',
  $f$    when 'grant_super_admin' then
      insert into public.platform_staff$f$,
  $t$    when 'grant_super_admin' then
      if not public.is_system_context() and not public._platform_is_super() then
        raise exception 'PERMISSION_DENIED: only a Super Admin approves a new Super Admin' using errcode = '42501';
      end if;
      insert into public.platform_staff$t$);

-- ---------------------------------------------------------------- 6. Only the stores an employee may see
select pg_temp.patch_fn('public.platform_merchant_status_preview(uuid[], text)',
  $f$  from public.merchants m where m.id = any (p_ids);$f$,
  $t$  from public.merchants m where m.id = any (p_ids) and m.id in (select public._platform_merchant_ids());$t$);

-- Store health without subscriptions:view leaves out what is billing's (#97).
create or replace function public._platform_health_view(x jsonb, p_billing boolean)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when p_billing then x else
    (x - 'signals' - 'needs' - 'score' - 'facts') || jsonb_build_object(
      'signals', coalesce((select jsonb_agg(s) from jsonb_array_elements(x -> 'signals') s where s ->> 'need' is distinct from 'billing'), '[]'::jsonb),
      'needs', coalesce((select jsonb_agg(distinct s ->> 'need') from jsonb_array_elements(x -> 'signals') s where s ->> 'need' is distinct from 'billing'), '[]'::jsonb),
      'score', greatest(0, 100 - coalesce((select sum((s ->> 'points')::int) from jsonb_array_elements(x -> 'signals') s where s ->> 'need' is distinct from 'billing'), 0)),
      'facts', coalesce(x -> 'facts', '{}'::jsonb) - 'subscription')
  end
$$;
revoke all on function public._platform_health_view(jsonb, boolean) from public, anon, authenticated;

select pg_temp.patch_fn('public.platform_merchant_health(jsonb)',
  $f$        public._platform_merchant_signals(m.id) as x$f$,
  $t$        public._platform_health_view(public._platform_merchant_signals(m.id), public.platform_can('subscriptions', 'view')) as x$t$);

-- Automations: a rule that notifies stores needs announcement rights and access to every store (#98).
select pg_temp.patch_fn('public.platform_automation_rule_save(jsonb, text)',
  $f$  perform public._platform_automation_validate(p);$f$,
  $t$  perform public._platform_automation_validate(p);
  if exists (select 1 from jsonb_array_elements(coalesce(p -> 'actions', '[]'::jsonb)) a where a ->> 'type' = 'notify_merchant') then
    perform public._platform_require('notifications', 'manage');
    perform public._platform_require_all_stores();
  end if;$t$);
select pg_temp.patch_fn('public.platform_automation_run(uuid)',
  $f$    perform public._platform_require('automation', 'manage');
  end if;$f$,
  $t$    perform public._platform_require('automation', 'manage');
    if not public._platform_scope_all() and exists (
         select 1 from public.platform_automation_rules x, jsonb_array_elements(x.actions) a
         where x.archived_at is null and (p_rule is null and x.enabled or x.id = p_rule) and a ->> 'type' = 'notify_merchant') then
      raise exception 'PERMISSION_DENIED: rules that notify stores are run by someone with access to every store' using errcode = '42501';
    end if;
  end if;$t$);
select pg_temp.patch_fn('public.platform_automation_test(jsonb)',
  $f$  return (with s as (select * from public._platform_automation_subjects(r))$f$,
  $t$  return (with s as (select * from public._platform_automation_subjects(r) x
                     where x.merchant_id is null or x.merchant_id in (select public._platform_merchant_ids()))$t$);
select pg_temp.patch_fn('public.platform_automation_runs_list(uuid, integer)',
  $f$where p_rule is null or rule_id = p_rule order by id desc$f$,
  $t$where (p_rule is null or rule_id = p_rule)
            and (merchant_id is null or merchant_id in (select public._platform_merchant_ids())) order by id desc$t$);

-- Incidents (#99, #100).
select pg_temp.patch_fn('public._platform_incident_open(jsonb, text, uuid, text)',
  $f$  insert into public.platform_incidents (title,$f$,
  $t$  if not public.is_system_context() and not public._platform_scope_all() and (v_scope = 'ALL' or exists (
       select 1 from jsonb_array_elements_text(coalesce(p -> 'merchants', '[]'::jsonb)) e(id)
       where e.id::uuid not in (select public._platform_merchant_ids()))) then
    raise exception 'PERMISSION_DENIED: an incident can name only the stores you work with' using errcode = '42501';
  end if;
  insert into public.platform_incidents (title,$t$);
select pg_temp.patch_fn('public.platform_incident_update(uuid, jsonb)',
  $f$  if v_assign is not null and not public._platform_staff_can(v_assign, 'incidents', 'edit') then$f$,
  $t$  -- What stores see as unavailable, and for which stores, is "manage" work (#99).
  if (i.mark_unavailable or coalesce((p ->> 'mark_unavailable')::boolean, false))
     and (p ? 'scope' or p ? 'merchants' or p ? 'integration' or (i.status = 'RESOLVED' and v_status is not null and v_status <> 'RESOLVED')) then
    perform public._platform_require('incidents', 'manage');
  end if;
  if not public._platform_scope_all() and (upper(coalesce(p ->> 'scope', '')) = 'ALL' or exists (
       select 1 from jsonb_array_elements_text(case when jsonb_typeof(p -> 'merchants') = 'array' then p -> 'merchants' else '[]'::jsonb end) e(id)
       where e.id::uuid not in (select public._platform_merchant_ids()))) then
    raise exception 'PERMISSION_DENIED: an incident can name only the stores you work with' using errcode = '42501';
  end if;
  if v_assign is not null and not public._platform_staff_can(v_assign, 'incidents', 'edit') then$t$);
select pg_temp.patch_fn('public._platform_incident_json(platform_incidents)',
  $f$where im.incident_id = i.id) end,$f$,
  $t$where im.incident_id = i.id
                    and (public.is_system_context() or im.merchant_id in (select public._platform_merchant_ids()))) end,$t$);

-- Announcements (#102, #103): an employee limited to some stores sees notices for everyone and those addressed to at
-- least one of their stores (with only their stores' deliveries); notices addressed only to other stores stay hidden.
create or replace function public._platform_announcement_visible(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public._platform_scope_all() or exists (
    select 1 from public.platform_announcements a
    where a.id = p_id and (coalesce(a.audience ->> 'type', 'ALL') <> 'MERCHANTS'
      or exists (select 1 from jsonb_array_elements_text(coalesce(a.audience -> 'merchants', '[]'::jsonb)) e(id)
                 where e.id::uuid in (select public._platform_merchant_ids()))))
$$;
revoke all on function public._platform_announcement_visible(uuid) from public, anon;
grant execute on function public._platform_announcement_visible(uuid) to authenticated;
select pg_temp.patch_any('public.platform_announcements_list(integer)', array[$f$      from (select * from public.platform_announcements order by created_at desc$f$,
         $f$      from (select * from public.platform_announcements x where public._platform_announcement_in_scope(x.id) order by created_at desc$f$],
  $t$      from (select * from public.platform_announcements x where public._platform_announcement_visible(x.id) order by created_at desc$t$);
select pg_temp.patch_any('public.platform_announcement_get(uuid)', array[$f$    from public.platform_announcements a where a.id = p_id);$f$,
         $f$    from public.platform_announcements a where a.id = p_id and public._platform_announcement_in_scope(a.id));$f$],
  $t$    from public.platform_announcements a where a.id = p_id and public._platform_announcement_visible(a.id));$t$);

-- Security log and order fees (#167, #168).
select pg_temp.patch_fn('public.platform_security_overview()',
  $f$
            order by created_at desc limit 30) a),$f$,
  $t$
              and (merchant_id is null or merchant_id in (select public._platform_merchant_ids()))
            order by created_at desc limit 30) a),$t$);
select pg_temp.patch_fn('public.platform_order_fee_overview(text, integer)',
  $f$      from public.order_fee_charges),$f$,
  $t$      from public.order_fee_charges where merchant_id in (select public._platform_merchant_ids())),$t$);

insert into public.tenancy_exempt_functions (name, reason)
select f, 'Platform checks: whether the employee covers every store; the store health view without billing'
from unnest(array['_platform_require_all_stores', '_platform_health_view', '_platform_announcement_visible']) f
on conflict (name) do nothing;

select public._tenancy_own_functions();
