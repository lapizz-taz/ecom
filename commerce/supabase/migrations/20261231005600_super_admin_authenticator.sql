-- =============================================================================
-- SQL 68 · Super Admin: an authenticator code at every sign-in (26 Dec 2026).
--
-- The owner: "an extra step to log in to the Super Admin: set up an authenticator … then it must be required
-- to log in to our software. Just for the Super Admin."
--
-- Everyone who opens the Super Admin panel (platform staff) enters the 6-digit code from an authenticator app
-- (Google Authenticator, Microsoft Authenticator, 1Password …) after signing in. The code is Supabase Auth's own
-- TOTP second factor: once it is entered, the sign-in's token says aal2. Store admins are not affected.
--  1. _platform_session_ok(), which every Super Admin permission check, the Super Admin role check and support
--     sessions already call, now also needs aal2. Its old check is kept as _platform_session_alive().
--  2. platform_me() says when the code is needed (mfa_required, and mfa_enrolled once an app is set up) and
--     returns nothing else of the panel until then.
--  3. is_platform_staff() follows the same rule.
--  4. platform_staff_mfa_reset(user, reason): a security manager removes a person's authenticator (a lost phone);
--     their sign-ins end and they set it up again at their next sign-in. Only a Super Admin resets a Super Admin.
--
-- The only Super Admin lost the phone: in the SQL editor,
--   delete from auth.mfa_factors where user_id = (select user_id from public.platform_staff where email = '<their e-mail>');
-- then sign in again and set the app up again.
--
-- Safe to run again. Run after SQL 67, once the Super Admin screen for the code is published.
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
    raise exception 'super admin authenticator: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

insert into public.tenancy_exempt_functions (name, reason) values
  ('_platform_session_alive', 'Platform security: reads the caller''s own sign-in session'),
  ('_platform_mfa_ok', 'Platform security: reads the caller''s own token'),
  ('platform_staff_mfa_reset', 'Platform security: removes a platform employee''s authenticator and sign-ins, permission-checked')
on conflict (name) do nothing;

-- ---------------------------------------------------------------- 1. the session check needs the code
-- The check SQL 48 made, under its own name: the session exists, is younger than the staff session limit and
-- was made after the employee was last signed out everywhere.
create or replace function public._platform_session_alive()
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

-- The sign-in passed the authenticator code: Supabase puts aal2 in the token of a session that verified a factor.
create or replace function public._platform_mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
$$;

create or replace function public._platform_session_ok()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public._platform_session_alive() and public._platform_mfa_ok()
$$;

do $$
declare
  f text;
begin
  foreach f in array array['_platform_session_alive()', '_platform_mfa_ok()', '_platform_session_ok()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------- 2. the panel asks for the code
select pg_temp.patch_fn('public.platform_me()',
  $f$  if not public._platform_session_ok() then
    return jsonb_build_object('user_id', s.user_id, 'email', s.email, 'session_expired', true);
  end if;$f$,
  $t$  if not public._platform_session_alive() then
    return jsonb_build_object('user_id', s.user_id, 'email', s.email, 'session_expired', true);
  end if;
  -- The authenticator code first (SQL 68): the panel shows the set-up or the code box, nothing else.
  if not public._platform_mfa_ok() then
    return jsonb_build_object('user_id', s.user_id, 'email', s.email, 'full_name', s.full_name, 'mfa_required', true,
      'mfa_enrolled', exists (select 1 from auth.mfa_factors f where f.user_id = s.user_id and f.factor_type = 'totp' and f.status = 'verified'));
  end if;$t$);

-- A refusal says why: the code was not entered, rather than "not allowed".
select pg_temp.patch_fn('public._platform_require(text, text, uuid)',
  $f$    if not public._platform_session_ok() and exists (select 1 from public.platform_staff where user_id = auth.uid() and is_active) then$f$,
  $t$    if public._platform_session_alive() and not public._platform_mfa_ok()
       and exists (select 1 from public.platform_staff where user_id = auth.uid() and is_active) then
      raise exception 'MFA_REQUIRED: enter the code from your authenticator app to use the Super Admin' using errcode = '42501';
    end if;
    if not public._platform_session_ok() and exists (select 1 from public.platform_staff where user_id = auth.uid() and is_active) then$t$);

-- ---------------------------------------------------------------- 3. the plain staff check follows
create or replace function public.is_platform_staff()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(auth.jwt() ->> 'role', '') = 'authenticated'
     and exists (select 1 from public.platform_staff where user_id = auth.uid() and is_active)
     and public._platform_session_ok()
$$;

-- ---------------------------------------------------------------- 4. reset a lost authenticator
create or replace function public.platform_staff_mfa_reset(p_user uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_staff public.platform_staff;
  v_factors int;
  v_sessions int;
begin
  perform public._platform_require('security', 'manage');
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'VALIDATION: say why (at least 5 characters)' using errcode = '22023';
  end if;
  select * into v_staff from public.platform_staff where user_id = p_user;
  if v_staff.user_id is null then
    raise exception 'NOT_FOUND: not a platform employee' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.platform_roles r where r.id = v_staff.role_id and r.is_super) and not public._platform_is_super() then
    raise exception 'PERMISSION_DENIED: only a Super Admin can reset a Super Admin''s authenticator' using errcode = '42501';
  end if;
  delete from auth.mfa_factors where user_id = p_user;
  get diagnostics v_factors = row_count;
  -- Their sign-ins end, also one minted again from an older Clerk sign-in, so the new app is set up at once.
  delete from auth.sessions where user_id = p_user;
  get diagnostics v_sessions = row_count;
  update public.platform_staff set signed_out_at = now() where user_id = p_user;
  update public.support_sessions set ended_at = now(), ended_by = auth.uid(), end_reason = 'Authenticator reset'
  where staff_user_id = p_user and ended_at is null;
  perform public._platform_log('security.staff_mfa_reset', null, 'platform_staff', p_user::text, trim(p_reason), null,
    jsonb_build_object('factors', v_factors, 'sessions', v_sessions, 'email', v_staff.email));
  return jsonb_build_object('factors_removed', v_factors, 'sessions_ended', v_sessions);
end;
$$;
revoke all on function public.platform_staff_mfa_reset(uuid, text) from public, anon;
grant execute on function public.platform_staff_mfa_reset(uuid, text) to authenticated;

select public._tenancy_own_functions();
