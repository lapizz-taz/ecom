-- =============================================================================
-- SQL 48 · Security audit run 7, group C: sign-in, sessions and removed staff (18 Dec 2026).
--
--  1. Support sessions end when the employee loses support rights or the store from their scope, when their
--     staff session is past the session-hour limit, and when they are signed out everywhere (#15, #16).
--  2. "Sign out everywhere" for platform staff is remembered (platform_staff.signed_out_at): a session made
--     before it is refused even if it was minted again from the same Clerk sign-in (#50).
--  3. Super Admin-only role editing needs a live staff session too (#18).
--  4. Billing follows device approval (#21).
--  5. External API keys stop when the person who made them is switched off, removed or loses the right to
--     make keys (#23, #24), and their Cloud Calling extension and SIP password stop at once (#170).
--  6. A removed employee comes back only with employees "manage", and as a Super Admin only by a Super
--     Admin (#25).
--  7. Two-person approvals: a request runs only while the person who asked still may ask it; their pending
--     requests are cancelled when they are switched off, removed or change role (#109, #110).
--  8. The device check answers only about the caller (#89); own-row reads of HR and support records follow
--     device approval (#165).
--  9. New-order and alert notifications go only to approved devices while device approval is on, and a
--     rejected or revoked device stops getting them (#120, #121).
-- Safe to run again. Run after SQL 47. Nothing is deleted except the push subscriptions and SIP passwords
-- of devices and people that lost access.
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
    raise exception 'security sessions: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- ---------------------------------------------------------------- 2. signed out everywhere, remembered
alter table public.platform_staff add column if not exists signed_out_at timestamptz;

create or replace function public._platform_session_ok()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  v_hours int := nullif((select value ->> 'staff_session_hours' from public.platform_settings where key = 'security'), '')::int;
  v_started timestamptz;
  v_signed_out timestamptz;
begin
  if v_sid is null then
    return true;
  end if;
  select created_at into v_started from auth.sessions where id = v_sid;
  if not found then
    return false;
  end if;
  -- A session made before the employee was signed out everywhere stays refused.
  select signed_out_at into v_signed_out from public.platform_staff where user_id = auth.uid();
  if v_signed_out is not null and v_started <= v_signed_out then
    return false;
  end if;
  return v_hours is null or v_started > now() - make_interval(hours => v_hours);
end;
$$;

select pg_temp.patch_fn('public.platform_staff_sign_out(uuid, text)',
  $f$  delete from auth.sessions where user_id = p_user;
  get diagnostics v_n = row_count;$f$,
  $t$  delete from auth.sessions where user_id = p_user;
  get diagnostics v_n = row_count;
  -- Remembered: a panel session minted again from an older Clerk sign-in is refused too (#50).
  update public.platform_staff set signed_out_at = now() where user_id = p_user;
  update public.support_sessions set ended_at = now(), ended_by = auth.uid(), end_reason = 'Signed out everywhere'
  where staff_user_id = p_user and ended_at is null;$t$);

-- ---------------------------------------------------------------- 1. support sessions
create or replace function public._support_session_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select s.id
  from public.support_sessions s
  join public.platform_staff ps on ps.user_id = s.staff_user_id and ps.is_active and ps.removed_at is null
  where coalesce(auth.jwt() ->> 'role', '') = 'authenticated'
    and s.staff_user_id = auth.uid()
    and s.ended_at is null
    and s.expires_at > now()
    -- Still allowed to support this store, in a staff session that is still good (#15, #16).
    and public._platform_staff_can(s.staff_user_id, 'support', 'edit', s.merchant_id)
    and public._platform_session_ok()
  order by s.started_at desc
  limit 1
$$;

-- ---------------------------------------------------------------- 3. Super Admin needs a live session
create or replace function public._platform_is_super()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.platform_staff s join public.platform_roles r on r.id = s.role_id
                 where s.user_id = auth.uid() and s.is_active and s.removed_at is null and r.is_super
                   and coalesce(auth.jwt() ->> 'role', '') = 'authenticated')
     and public._platform_session_ok()
$$;

-- ---------------------------------------------------------------- 4. billing follows device approval
create or replace function public.billing_can_pay()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p join public.roles r on r.id = p.role_id join public.merchants m on m.id = p.merchant_id
    where p.id = auth.uid() and p.merchant_id = public.current_merchant_id() and p.is_active and p.removed_at is null
      and m.status <> 'CLOSED'
      and public._device_ok(p.id, r.code)
      and (r.code = 'OWNER' or exists (select 1 from public.role_permissions rp join public.permissions pm on pm.id = rp.permission_id
                                       where rp.role_id = r.id and pm.code in ('settings.manage', 'sms.manage'))))
$$;

-- ---------------------------------------------------------------- 5. API keys and phones follow their person
-- A key works only while the person who made it is still active in the store (a key made by the system,
-- with no person, keeps working).
-- (Checked inside each function: a helper owned by app_owner would not see the profile while no store is chosen.)
drop function if exists public._api_key_owner_ok(uuid);

create or replace function public.api_key_check(p_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.api_keys;
begin
  perform public._require_system();
  update public.api_keys set last_used_at = now(), request_count = request_count + 1
  where key_hash = p_hash and revoked_at is null and (expires_at is null or expires_at > now())
    and (created_by is null or exists (select 1 from public.profiles p where p.id = api_keys.created_by
         and p.is_active and p.removed_at is null and p.deleted_at is null))
  returning * into v_row;
  if not found then
    return null;
  end if;
  return jsonb_build_object('id', v_row.id, 'name', v_row.name, 'scopes', to_jsonb(v_row.scopes),
    'feature', public.feature_enabled('external_api'));
end;
$$;

create or replace function public.api_key_merchant(p_hash text)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select k.merchant_id from public.api_keys k join public.merchants m on m.id = k.merchant_id
  where k.key_hash = p_hash and k.revoked_at is null and (k.expires_at is null or k.expires_at > now()) and m.status <> 'CLOSED'
    and (k.created_by is null or exists (select 1 from public.profiles p where p.id = k.created_by and p.merchant_id = k.merchant_id
         and p.is_active and p.removed_at is null and p.deleted_at is null))
$$;

-- When a person is switched off, removed, deleted, or moved to a role that may not manage settings (which
-- is what making a key needs), their keys are revoked for good and their Cloud Calling extension stops.
create or replace function public._profiles_access_lost()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_gone boolean := not new.is_active or new.removed_at is not null or new.deleted_at is not null;
  v_may_keys boolean;
begin
  v_may_keys := not v_gone and (
    (select code from public.roles where id = new.role_id) = 'OWNER'
    or exists (select 1 from public.role_permissions rp join public.permissions pm on pm.id = rp.permission_id
               where rp.role_id = new.role_id and pm.code = 'settings.manage'));
  if not v_may_keys then
    update public.api_keys set revoked_at = now(), revoked_by = coalesce(auth.uid(), revoked_by)
    where created_by = new.id and revoked_at is null;
  end if;
  if v_gone then
    update public.pbx_agents set active = false where profile_id = new.id and active;
    delete from public.pbx_sip_credentials c using public.pbx_agents a where a.id = c.agent_id and a.profile_id = new.id;
    -- Their phones stop getting new-order notifications.
    delete from public.push_subscriptions where user_id = new.id and merchant_id = new.merchant_id;
  end if;
  return null;
end;
$$;

drop trigger if exists profiles_access_lost on public.profiles;
create trigger profiles_access_lost
  after update of is_active, removed_at, deleted_at, role_id on public.profiles
  for each row
  when (new.is_active is distinct from old.is_active or new.removed_at is distinct from old.removed_at
        or new.deleted_at is distinct from old.deleted_at or new.role_id is distinct from old.role_id)
  execute function public._profiles_access_lost();

-- People already switched off or removed lose their keys, extensions and notifications now.
update public.api_keys k set revoked_at = now()
where k.revoked_at is null and k.created_by is not null and not exists (select 1 from public.profiles p where p.id = k.created_by
  and p.is_active and p.removed_at is null and p.deleted_at is null);
update public.pbx_agents a set active = false
from public.profiles p where p.id = a.profile_id and a.active and (not p.is_active or p.removed_at is not null or p.deleted_at is not null);
delete from public.pbx_sip_credentials c using public.pbx_agents a, public.profiles p
where a.id = c.agent_id and p.id = a.profile_id and (not p.is_active or p.removed_at is not null or p.deleted_at is not null);

-- ---------------------------------------------------------------- 6. bringing a removed employee back
select pg_temp.patch_fn('public.platform_staff_save(jsonb)',
  $f$  perform public._platform_require('employees', case when v_old.user_id is null then 'create' else 'edit' end);$f$,
  $t$  perform public._platform_require('employees', case when v_old.user_id is null then 'create' else 'edit' end);
  -- A removed employee comes back only with "manage"; a removed Super Admin only by a Super Admin (#25).
  if v_old.removed_at is not null then
    perform public._platform_require('employees', 'manage');
    if exists (select 1 from public.platform_roles r where r.id = coalesce((p ->> 'role_id')::uuid, v_old.role_id) and r.is_super)
       and not public._platform_is_super() then
      raise exception 'PERMISSION_DENIED: only a Super Admin can bring back a Super Admin' using errcode = '42501';
    end if;
  end if;
  -- A change of role cancels what they asked for under the old one (#109).
  if v_old.user_id is not null and v_old.role_id is distinct from coalesce((p ->> 'role_id')::uuid, v_old.role_id) then
    update public.platform_approvals set status = 'CANCELLED', decided_at = now(), decision_note = 'Cancelled: the requester''s role changed'
    where requested_by = v_user and status = 'PENDING';
  end if;$t$);

-- ---------------------------------------------------------------- 7. approvals follow the requester
select pg_temp.patch_fn('public.platform_approval_decide(uuid, boolean, text)',
  $f$  perform public._platform_require(a.module, 'approve', a.merchant_id);
  if not p_approve then$f$,
  $t$  perform public._platform_require(a.module, 'approve', a.merchant_id);
  -- The person who asked must still be allowed to ask it; otherwise the request is cancelled (#109, #110).
  if p_approve and (
       not exists (select 1 from public.platform_staff s where s.user_id = a.requested_by and s.is_active and s.removed_at is null)
       or not public._platform_staff_can(a.requested_by, a.module, 'edit', a.merchant_id)
       or (a.action = 'grant_super_admin' and not exists (
             select 1 from public.platform_staff s join public.platform_roles r on r.id = s.role_id
             where s.user_id = a.requested_by and s.is_active and s.removed_at is null and r.is_super))) then
    update public.platform_approvals set status = 'CANCELLED', decided_by = auth.uid(), decided_at = now(),
      decision_note = 'Cancelled: the person who asked no longer has this access'
    where id = a.id;
    perform public._platform_log('approval.cancelled', a.merchant_id, 'platform_approval', a.id::text, 'requester lost access', null,
      jsonb_build_object('action', a.action));
    return jsonb_build_object('status', 'CANCELLED', 'reason', 'The person who asked no longer has this access');
  end if;
  if not p_approve then$t$);

select pg_temp.patch_fn('public.platform_staff_set_active(uuid, boolean, text)',
  $f$  if not p_active then
    update public.support_sessions set ended_at = now(), ended_by = auth.uid(), end_reason = 'Employee deactivated'
    where staff_user_id = p_user and ended_at is null;$f$,
  $t$  if not p_active then
    update public.support_sessions set ended_at = now(), ended_by = auth.uid(), end_reason = 'Employee deactivated'
    where staff_user_id = p_user and ended_at is null;
    update public.platform_approvals set status = 'CANCELLED', decided_at = now(), decision_note = 'Cancelled: the requester was switched off'
    where requested_by = p_user and status = 'PENDING';$t$);

select pg_temp.patch_fn('public.platform_staff_remove(uuid, text)',
  $f$  update public.platform_staff set removed_at = now() where user_id = p_user;$f$,
  $t$  update public.platform_staff set removed_at = now() where user_id = p_user;
  update public.platform_approvals set status = 'CANCELLED', decided_at = now(), decision_note = 'Cancelled: the requester was removed'
  where requested_by = p_user and status = 'PENDING';$t$);

-- Requests already waiting from people who are switched off or removed.
update public.platform_approvals a set status = 'CANCELLED', decided_at = now(), decision_note = 'Cancelled: the requester no longer has access'
where a.status = 'PENDING' and not exists (
  select 1 from public.platform_staff s where s.user_id = a.requested_by and s.is_active and s.removed_at is null);

-- ---------------------------------------------------------------- 8. device check about the caller only
create or replace function public._device_ok(p_profile uuid, p_role text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select (p_profile = auth.uid() or public.is_system_context()) and (
    p_role = 'OWNER'
    or not coalesce((select (s.value ->> 'enabled')::boolean
                     from public.settings s join public.profiles p on p.merchant_id = s.merchant_id
                     where p.id = p_profile and s.key = 'device_approval'), false)
    or exists (
      select 1 from public.staff_device_sessions ds
      join public.staff_devices d on d.id = ds.device_id
      where ds.session_id = public._jwt_session() and d.profile_id = p_profile and d.status = 'APPROVED'))
$$;

-- Own HR and support records: read as staff (device approval included), like everything else (#165).
alter policy hr_attendance_read on public.hr_attendance
  using ((profile_id = (select auth.uid()) and (select public.is_staff())) or (select public.has_permission('hr.view')));
alter policy hr_employees_read on public.hr_employees
  using ((profile_id = (select auth.uid()) and (select public.is_staff())) or (select public.has_permission('hr.view')));
alter policy hr_breaks_read on public.hr_breaks
  using ((profile_id = (select auth.uid()) and (select public.is_staff())) or (select public.has_permission('hr.view')));
alter policy hr_requests_read on public.hr_requests
  using ((profile_id = (select auth.uid()) and (select public.is_staff())) or (select public.has_permission('hr.view')));
alter policy hr_sop_checks_read on public.hr_sop_checks
  using ((profile_id = (select auth.uid()) and (select public.is_staff())) or (select public.has_permission('hr.view')));
alter policy support_tickets_read on public.support_tickets
  using ((created_by = (select auth.uid()) and (select public.is_staff())) or (select public.has_permission('support.manage')));
alter policy support_ticket_messages_read on public.support_ticket_messages
  using (exists (select 1 from public.support_tickets t
                 where t.id = support_ticket_messages.ticket_id
                   and ((t.created_by = (select auth.uid()) and (select public.is_staff())) or (select public.has_permission('support.manage')))));

-- ---------------------------------------------------------------- 9. notifications only to approved devices
alter table public.push_subscriptions add column if not exists device_id uuid references public.staff_devices(id) on delete cascade;

select pg_temp.patch_fn('public.push_subscribe(text, text, text, text)',
  $f$  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device, created_at)
  values (v_user, v_endpoint, v_p256dh, v_auth, nullif(left(trim(coalesce(p_device, '')), 120), ''), clock_timestamp())
  on conflict (merchant_id, endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device,
        failures = 0, created_at = excluded.created_at;$f$,
  $t$  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device, created_at, device_id)
  values (v_user, v_endpoint, v_p256dh, v_auth, nullif(left(trim(coalesce(p_device, '')), 120), ''), clock_timestamp(),
          -- The approved device this browser signed in on, so blocking the device stops its notifications.
          (select ds.device_id from public.staff_device_sessions ds join public.staff_devices d on d.id = ds.device_id
           where ds.session_id = public._jwt_session() and d.profile_id = v_user limit 1))
  on conflict (merchant_id, endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device,
        failures = 0, created_at = excluded.created_at, device_id = excluded.device_id;$t$);

-- Who may get a notification on this subscription now: the owner, anyone while device approval is off,
-- else only from an approved device (a subscription made before devices were linked counts while the
-- person still has an approved device).
create or replace function public._push_device_ok(s public.push_subscriptions, p_role text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_role = 'OWNER'
    or not coalesce((select (st.value ->> 'enabled')::boolean from public.settings st
                     where st.merchant_id = s.merchant_id and st.key = 'device_approval'), false)
    or (s.device_id is not null and exists (select 1 from public.staff_devices d where d.id = s.device_id and d.status = 'APPROVED'))
    or (s.device_id is null and exists (select 1 from public.staff_devices d where d.profile_id = s.user_id and d.status = 'APPROVED'))
$$;
revoke all on function public._push_device_ok(public.push_subscriptions, text) from public, anon, authenticated;

select pg_temp.patch_fn('public.push_claim(integer)',
  $f$  join public.roles r on r.id = p.role_id
  where r.code = 'OWNER' or exists (
    select 1 from public.role_permissions rp join public.permissions pm on pm.id = rp.permission_id
    where rp.role_id = r.id and pm.code = 'orders.view');$f$,
  $t$  join public.roles r on r.id = p.role_id
  where public._push_device_ok(s, r.code) and (r.code = 'OWNER' or exists (
    select 1 from public.role_permissions rp join public.permissions pm on pm.id = rp.permission_id
    where rp.role_id = r.id and pm.code = 'orders.view'));$t$);

select pg_temp.patch_fn('public.push_alert_claim(integer)',
  $f$  join public.roles r on r.id = p.role_id
  where r.code = 'OWNER' or exists (
    select 1 from public.role_permissions rp join public.permissions pm on pm.id = rp.permission_id
    where rp.role_id = r.id and pm.code = 'inbox.manage');$f$,
  $t$  join public.roles r on r.id = p.role_id
  where public._push_device_ok(s, r.code) and (r.code = 'OWNER' or exists (
    select 1 from public.role_permissions rp join public.permissions pm on pm.id = rp.permission_id
    where rp.role_id = r.id and pm.code = 'inbox.manage'));$t$);

select pg_temp.patch_fn('public.device_decide(uuid, text, text)',
  $f$  where id = p_id returning * into v_row;$f$,
  $t$  where id = p_id returning * into v_row;
  -- A rejected or revoked device stops getting notifications at once (#120, #121).
  if v_status <> 'APPROVED' then
    delete from public.push_subscriptions where device_id = p_id;
    if not exists (select 1 from public.staff_devices d where d.profile_id = v_row.profile_id and d.status = 'APPROVED') then
      delete from public.push_subscriptions where user_id = v_row.profile_id and device_id is null;
    end if;
  end if;$t$);

-- -----------------------------------------------------------------------------
-- Clerk ends a session → the Fullfilio sessions made from it end too (#8, #34, #35)
-- -----------------------------------------------------------------------------
-- clerk-auth records each exchange of a Clerk session (sid) for a sign-in link; the browser
-- turns the link into a session within seconds. When Clerk reports that session revoked,
-- removed or ended, the sessions made from it (created within 2 minutes of an exchange) are
-- deleted. A password change or reset ends every session made before it.
create table if not exists public.clerk_session_exchanges (
  id bigint generated always as identity primary key,
  sid text not null check (length(sid) between 1 and 200),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
-- Logins, not businesses: no merchant_id.
create or replace function public._tenancy_global_tables()
returns text[]
language sql
immutable
as $$
  select array['permissions', 'order_status_transitions', 'pbx_packages', 'pbx_gateway_status',
               'merchants', 'platform_staff', 'support_sessions', 'tenancy_exempt_functions',
               'platform_settings', 'platform_audit_logs', 'platform_credentials',
               'platform_modules', 'platform_roles', 'platform_role_permissions', 'platform_staff_merchants',
               'merchant_notes', 'platform_approvals', 'config_versions', 'features', 'plans', 'plan_addons',
               'credit_types', 'credit_packages', 'platform_notifications', 'support_ticket_events', 'platform_cost_entries',
               'platform_incidents', 'platform_incident_merchants', 'platform_incident_updates', 'platform_announcements',
               'platform_announcement_deliveries', 'platform_announcement_reads', 'platform_automation_rules', 'platform_automation_runs',
               'platform_data_exports', 'merchant_deletion_requests', 'platform_restore_tests',
               'platform_contact_messages', 'account_removals', 'signup_requests',
               'platform_finance_categories', 'platform_finance_entries', 'platform_ad_accounts',
               'platform_meta_campaigns', 'platform_meta_adsets', 'platform_meta_ads', 'platform_meta_insights', 'platform_lead_touches',
               'notification_defaults', 'clerk_session_exchanges']
$$;

create index if not exists clerk_session_exchanges_sid_idx on public.clerk_session_exchanges (sid);
create index if not exists clerk_session_exchanges_created_idx on public.clerk_session_exchanges (created_at);
alter table public.clerk_session_exchanges enable row level security;
revoke all on public.clerk_session_exchanges from anon, authenticated;

create or replace function public.clerk_session_exchanged(p_user uuid, p_sid text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then raise exception 'PERMISSION_DENIED' using errcode = '42501'; end if;
  if p_user is null or coalesce(p_sid, '') = '' then return; end if;
  insert into public.clerk_session_exchanges (sid, user_id) values (left(p_sid, 200), p_user);
  delete from public.clerk_session_exchanges where created_at < now() - interval '90 days';
end $$;

create or replace function public.clerk_session_ended(p_sid text)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_count integer := 0;
begin
  if not public.is_system_context() then raise exception 'PERMISSION_DENIED' using errcode = '42501'; end if;
  if coalesce(p_sid, '') = '' then return 0; end if;
  with gone as (
    delete from auth.sessions s
    using public.clerk_session_exchanges x
    where x.sid = p_sid and s.user_id = x.user_id
      and s.created_at >= x.created_at - interval '5 seconds'
      and s.created_at < x.created_at + interval '2 minutes'
    returning s.id)
  select count(distinct id) into v_count from gone;
  delete from public.clerk_session_exchanges where sid = p_sid;
  return v_count;
end $$;

create or replace function public.clerk_password_changed(p_user uuid, p_at timestamptz)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_count integer := 0;
begin
  if not public.is_system_context() then raise exception 'PERMISSION_DENIED' using errcode = '42501'; end if;
  if p_user is null or p_at is null then return 0; end if;
  with gone as (delete from auth.sessions where user_id = p_user and created_at < least(p_at, now()) - interval '2 seconds' returning id)
  select count(*) into v_count from gone;
  return v_count;
end $$;

revoke execute on function public.clerk_session_exchanged(uuid, text) from public, anon, authenticated;
revoke execute on function public.clerk_session_ended(text) from public, anon, authenticated;
revoke execute on function public.clerk_password_changed(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.clerk_session_exchanged(uuid, text) to service_role;
grant execute on function public.clerk_session_ended(text) to service_role;
grant execute on function public.clerk_password_changed(uuid, timestamptz) to service_role;

insert into public.tenancy_exempt_functions (name, reason)
select f, 'Sign-in sync from Clerk: one login or Clerk session at a time; service role only'
from unnest(array['clerk_session_exchanged', 'clerk_session_ended', 'clerk_password_changed']) f
on conflict (name) do nothing;

select public._tenancy_own_functions();
