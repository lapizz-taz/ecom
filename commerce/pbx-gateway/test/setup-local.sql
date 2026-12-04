-- Local end-to-end setup (dev database only, never production): one line on a fake IPTSP at
-- 127.0.0.2:5070 for merchant 1, the gateway token "vdgw-local-test-token-0123456789abcdef",
-- a package, 50 tk balance, and owner@example.com as extension 101.
--
-- Run as the database owner (psql -U postgres) after the migrations and seed.sql.
-- VoiceDrive is a platform service (Super Admin → PBX Setup), so the line, package, balance and
-- agent are set up the way platform PBX staff do it, as a local PBX admin.
\set ON_ERROR_STOP on

-- The platform's gateway addresses. Production refuses ws:// (browsers need wss://); this local
-- setup writes it directly, since Asterisk here has no TLS certificate.
update public.platform_settings
set value = value || jsonb_build_object('sip_domain', '127.0.0.1', 'wss_url', 'ws://127.0.0.1:8088/ws',
  'stun_urls', '[]'::jsonb, 'turn_urls', '[]'::jsonb)
where key = 'voicedrive';

-- Platform credentials the gateway API reads: the gateway token (as its SHA-256) and the trunk password.
select public.platform_secret_store('voicedrive.gateway',
  jsonb_build_object('token_sha256', encode(sha256('vdgw-local-test-token-0123456789abcdef'::bytea), 'hex')), 'vdgw_••••cdef', null);
select public.platform_secret_store('voicedrive.trunk.' || replace(b.id::text, '-', ''), '{"password":"trunkpass"}'::jsonb, '••ss', null)
from public.pbx_businesses b where b.merchant_id = '00000000-0000-4000-8000-000000000001' and b.is_primary;

-- A local platform PBX admin.
insert into auth.users (id, email, raw_user_meta_data)
values ('00000000-0000-4000-8000-0000000000a1', 'pbx-admin@platform.example', '{"full_name":"Local PBX admin"}')
on conflict (id) do nothing;
insert into public.platform_staff (user_id, email, full_name, role_id, merchant_scope)
values ('00000000-0000-4000-8000-0000000000a1', 'pbx-admin@platform.example', 'Local PBX admin',
  (select id from public.platform_roles where code = 'PBX_ADMIN'), 'ALL')
on conflict (user_id) do nothing;

-- The gateway has checked in (Confirm bridge ready needs it online).
select public.pbx_gw_ping('local setup', '{}');

begin;
-- Read as the owner first: a platform admin does not see a merchant's profiles or the package table.
select set_config('vd.owner', (select id::text from public.profiles where email = 'owner@example.com'), true),
  set_config('vd.package', (select id::text from public.pbx_packages where code = 'GROWTH'), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","email":"pbx-admin@platform.example"}', true);
do $$
declare
  m constant uuid := '00000000-0000-4000-8000-000000000001';
  v_owner uuid := nullif(current_setting('vd.owner', true), '')::uuid;
  v_pkg uuid := nullif(current_setting('vd.package', true), '')::uuid;
  v_line jsonb;
begin
  perform public.platform_pbx_setup(m, jsonb_build_object('did', '09639123456', 'trunk_host', '127.0.0.2', 'trunk_port', 5070,
    'trunk_transport', 'udp', 'trunk_user', 'acct1', 'trunk_register', true), 'Local end-to-end test line');
  perform public.platform_pbx_trunk_secret_saved(m, true, '••ss');
  perform public.platform_pbx_set_enabled(m, true, 'Local end-to-end test');
  v_line := public.platform_pbx_check(m);
  if not coalesce((v_line #>> '{package,active}')::boolean, false) and v_pkg is not null then
    perform public.platform_pbx_grant_package(m, jsonb_build_object('package_id', v_pkg, 'months', 1), 'Local end-to-end test package');
  end if;
  perform public.platform_pbx_adjust_balance(m, 50, 'Local end-to-end test credit');
  if v_owner is null or v_pkg is null then raise exception 'local setup: owner@example.com or the GROWTH package is missing'; end if;
  perform public.platform_pbx_agent_save(m, jsonb_build_object('profile_id', v_owner, 'extension', '101'));
  perform public.platform_pbx_bridge_ready(m, true, 'Local end-to-end test');
end $$;
commit;

select code, did, pbx_enabled, bridge_ready, trunk_secret_set from public.pbx_businesses where is_primary and merchant_id = '00000000-0000-4000-8000-000000000001';
select sip_username, extension from public.pbx_agents;
