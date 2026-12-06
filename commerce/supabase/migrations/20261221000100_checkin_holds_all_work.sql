-- =============================================================================
-- "Require check-in to work" holds every kind of work (6 Dec 2026).
--
-- Before, the rule held only the operational modules (orders, products, stock, customers, couriers,
-- purchases, payments, fraud, production, calls): a Moderator who had not checked in could not take an
-- order, but could still answer messages and comments. Now staff who must check in can do no work
-- until they do: replying to messages and comments, liking, hiding or deleting comments, connecting
-- channels, sending SMS, email and WhatsApp, coupons and ads, and income and expenses, as well as
-- everything held before.
--
-- Still open before check-in, as before:
--   * looking and exporting (every *.view and *.export);
--   * HR (checking in itself, breaks, leave requests, and HR's own pages);
--   * support (help requests; support.manage also decides who reads the store's tickets);
--   * settings and the team (users, devices): an admin can always fix the rules, and these permissions
--     also decide who may read delivery zones and the team list.
-- The owner and staff marked exempt are never held, as before. A permission added later is held
-- unless it is in one of the open modules.
--
-- has_permission (every table and database function) and the edge functions (requireStaff) both ask
-- _hr_gate, so the rule applies everywhere a change is made. Safe to re-run.
-- =============================================================================

create or replace function public._hr_gate(p_code text)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_cfg jsonb;
  v_role text;
  v_att public.hr_attendance;
begin
  if auth.uid() is null or p_code like '%.view' or p_code like '%.export' then
    return null;
  end if;
  v_cfg := public._hr_cfg();
  if not coalesce((v_cfg ->> 'require_check_in')::boolean, false) then
    return null;
  end if;
  -- Every kind of work, except the modules that must stay open (see above).
  if not exists (select 1 from public.permissions pm where pm.code = p_code
                 and pm.module not in ('hr', 'support', 'settings', 'users')) then
    return null;
  end if;
  select r.code into v_role from public.profiles p join public.roles r on r.id = p.role_id where p.id = auth.uid();
  if v_role is null or v_role = 'OWNER' then
    return null;
  end if;
  if exists (select 1 from public.hr_employees e where e.profile_id = auth.uid() and e.attendance_exempt) then
    return null;
  end if;
  v_att := public._hr_open_session(auth.uid());
  if v_att.id is null then
    return 'CHECK_IN_REQUIRED';
  end if;
  if coalesce((v_cfg ->> 'block_during_breaks')::boolean, true)
     and exists (select 1 from public.hr_breaks b where b.attendance_id = v_att.id and b.ended_at is null) then
    return 'ON_BREAK';
  end if;
  return null;
end;
$$;
revoke all on function public._hr_gate(text) from public, anon, authenticated;

select public._tenancy_own_functions();
