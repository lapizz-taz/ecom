-- SQL 67: Cloud Calling lines that check our server's IP address instead of a password, and line companies that
-- send calls from more than one address (26 Dec 2026, the owner's full readiness check before iHelpBD's line).
--   * A line company (IPTSP) either gives a user name and password, or adds our gateway's IP address to its list and
--     asks no password. Until now a line without a saved password was never given to the gateway, so an IP-checked
--     line would have done nothing. pbx_businesses.trunk_auth: PASSWORD (as before) or IP.
--   * The gateway took calls only from the one trunk host typed in. Many line companies send calls from other
--     servers too. pbx_businesses.trunk_match: up to 10 more addresses (IP, range like 203.0.113.0/24, or name).
--   * TLS is refused on save: the gateway has no TLS line connection (the form offered it; it would have gone as UDP).
-- Nothing changes for an existing line (every line keeps PASSWORD). Safe to run again. Run after SQL 66.

alter table public.pbx_businesses add column if not exists trunk_auth text not null default 'PASSWORD';
alter table public.pbx_businesses add column if not exists trunk_match text[];
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pbx_businesses_trunk_auth_check') then
    alter table public.pbx_businesses add constraint pbx_businesses_trunk_auth_check check (trunk_auth in ('PASSWORD', 'IP'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'pbx_businesses_trunk_match_check') then
    alter table public.pbx_businesses add constraint pbx_businesses_trunk_match_check check (trunk_match is null or (
      cardinality(trunk_match) between 1 and 10
      and array_to_string(trunk_match, ',') ~ '^[a-z0-9.:-]{1,253}(/[0-9]{1,3})?(,[a-z0-9.:-]{1,253}(/[0-9]{1,3})?)*$'));
  end if;
end $$;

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
    raise exception 'SQL 67: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Saving a line: also how the line company checks us and the other addresses it calls from.
create or replace function public.pbx_provision_business_did(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  b public.pbx_businesses;
  v_did text := public.normalize_phone(nullif(trim(p ->> 'did'), ''));
  v_caller text := public.normalize_phone(nullif(trim(p ->> 'caller_id'), ''));
  v_host text := lower(nullif(trim(p ->> 'trunk_host'), ''));
  v_auth text;
  v_match text[];
  v_bad text;
begin
  perform public._vd_require_super();
  select * into b from public.pbx_businesses where id = (p ->> 'business_id')::uuid for update;
  if b.id is null then raise exception 'NOT_FOUND: business not found' using errcode = 'P0002'; end if;
  if v_did is null or v_did !~ '^0[0-9]{9,12}$' then
    raise exception 'VALIDATION: enter the DID like 09639XXXXXX' using errcode = '22023';
  end if;
  if v_caller is not null and v_caller !~ '^0[0-9]{9,12}$' then
    raise exception 'VALIDATION: enter the caller ID like 09639XXXXXX' using errcode = '22023';
  end if;
  if v_host is null or v_host !~ '^[a-z0-9.-]{1,253}$' then
    raise exception 'VALIDATION: enter the trunk host (name or IP) from your IPTSP' using errcode = '22023';
  end if;
  if exists (select 1 from public.pbx_businesses where did = v_did and id <> b.id) then
    raise exception 'VALIDATION: this number is already used by another business' using errcode = '22023';
  end if;
  if coalesce(p ->> 'trunk_transport', 'udp') = 'tls' then
    raise exception 'VALIDATION: TLS lines are not supported yet; choose UDP or TCP' using errcode = '22023';
  end if;
  if coalesce(p ->> 'trunk_transport', 'udp') not in ('udp', 'tcp') or coalesce(p ->> 'dial_format', 'LOCAL') not in ('LOCAL', 'E164', 'E164_NO_PLUS') then
    raise exception 'VALIDATION: check the transport and dial format' using errcode = '22023';
  end if;
  v_auth := upper(coalesce(nullif(trim(p ->> 'trunk_auth'), ''), b.trunk_auth));
  if v_auth not in ('PASSWORD', 'IP') then
    raise exception 'VALIDATION: choose how the line company checks us (password or our IP address)' using errcode = '22023';
  end if;
  if p ? 'trunk_match' then
    -- A JSON list or one text with commas, spaces or new lines between the addresses.
    select array_agg(distinct x order by x) into v_match from (
      select lower(trim(e)) as x
      from unnest(case when jsonb_typeof(p -> 'trunk_match') = 'array' then array(select jsonb_array_elements_text(p -> 'trunk_match'))
                       else regexp_split_to_array(coalesce(p ->> 'trunk_match', ''), '[\s,;]+') end) e
      where nullif(trim(e), '') is not null) s;
    select x into v_bad from unnest(coalesce(v_match, '{}')) x where x !~ '^[a-z0-9.:-]{1,253}(/[0-9]{1,3})?$' limit 1;
    if v_bad is not null then
      raise exception 'VALIDATION: "%" is not an IP address, range or name', left(v_bad, 60) using errcode = '22023';
    end if;
    if cardinality(v_match) > 10 then
      raise exception 'VALIDATION: up to 10 other addresses' using errcode = '22023';
    end if;
  else
    v_match := b.trunk_match;
  end if;
  update public.pbx_businesses set did = v_did, caller_id = coalesce(v_caller, v_did), trunk_host = v_host,
    trunk_port = coalesce((p ->> 'trunk_port')::int, trunk_port), trunk_transport = coalesce(p ->> 'trunk_transport', trunk_transport),
    trunk_user = case when v_auth = 'IP' and p ? 'trunk_user' and nullif(trim(p ->> 'trunk_user'), '') is null then null
                      else coalesce(nullif(trim(p ->> 'trunk_user'), ''), trunk_user) end,
    -- A line that checks our IP address has nothing to register with.
    trunk_register = case when v_auth = 'IP' then false else coalesce((p ->> 'trunk_register')::boolean, trunk_register) end,
    trunk_auth = v_auth,
    trunk_match = v_match,
    dial_format = coalesce(p ->> 'dial_format', dial_format),
    pbx_enabled = coalesce((p ->> 'pbx_enabled')::boolean, pbx_enabled),
    -- Changing the trunk means the gateway must be checked again.
    bridge_ready = case when b.did is distinct from v_did or b.trunk_host is distinct from v_host
      or b.trunk_user is distinct from coalesce(nullif(trim(p ->> 'trunk_user'), ''), b.trunk_user)
      or b.trunk_auth is distinct from v_auth or b.trunk_match is distinct from v_match then false else bridge_ready end,
    provisioned_at = now(), provisioned_by = auth.uid()
  where id = b.id returning * into b;
  perform public.log_audit('pbx.business_provisioned', 'pbx_business', b.id::text, null,
    jsonb_build_object('did', b.did, 'caller_id', b.caller_id, 'trunk_host', b.trunk_host, 'trunk_auth', b.trunk_auth,
      'trunk_match', b.trunk_match, 'pbx_enabled', b.pbx_enabled));
  return jsonb_build_object('id', b.id, 'did', b.did, 'callerId', b.caller_id, 'bridgeReady', b.bridge_ready, 'pbxEnabled', b.pbx_enabled);
end;
$$;

-- Marking a line tested: a password is needed only when the line company asks for one.
create or replace function public.pbx_set_pbx_bridge_ready(p_business_id uuid, p_ready boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  b public.pbx_businesses;
begin
  perform public._vd_require_super();
  select * into b from public.pbx_businesses where id = p_business_id;
  if b.id is null then raise exception 'NOT_FOUND: business not found' using errcode = 'P0002'; end if;
  if p_ready and (b.did is null or b.trunk_host is null or (b.trunk_auth = 'PASSWORD' and not b.trunk_secret_set)) then
    raise exception 'VALIDATION: add the number, trunk host and trunk password first' using errcode = '22023';
  end if;
  if p_ready and not coalesce((select last_seen_at > now() - interval '2 minutes' from public.pbx_gateway_status), false) then
    raise exception 'VALIDATION: the gateway has not checked in for 2 minutes — start it, then try again' using errcode = '22023';
  end if;
  update public.pbx_businesses set bridge_ready = p_ready, bridge_ready_at = case when p_ready then now() end,
    bridge_ready_by = case when p_ready then auth.uid() end
  where id = b.id returning * into b;
  perform public.log_audit('pbx.bridge_ready', 'pbx_business', b.id::text, null, jsonb_build_object('ready', p_ready));
  return jsonb_build_object('id', b.id, 'bridgeReady', b.bridge_ready, 'bridgeReadyAt', b.bridge_ready_at);
end;
$$;

-- The lines the gateway carries: a password line once its password is saved, an IP-checked line at once.
create or replace function public.pbx_gw_trunks()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._vd_require_system();
  return coalesce((select jsonb_agg(jsonb_build_object('businessId', id, 'code', code, 'did', did, 'callerId', coalesce(caller_id, did),
      'host', trunk_host, 'port', trunk_port, 'transport', trunk_transport, 'user', trunk_user, 'register', trunk_register,
      'auth', trunk_auth, 'match', coalesce(to_jsonb(trunk_match), '[]'::jsonb),
      'dialFormat', dial_format, 'enabled', pbx_enabled) order by code)
    from public.pbx_businesses where trunk_host is not null and did is not null and (trunk_secret_set or trunk_auth = 'IP')), '[]'::jsonb);
end;
$$;

-- Super Admin sees both on the line.
select pg_temp.patch_fn('public._platform_pbx_business_json(public.pbx_businesses)',
  $f$'trunk_register', b.trunk_register, 'trunk_secret_set', b.trunk_secret_set,$f$,
  $t$'trunk_register', b.trunk_register, 'trunk_secret_set', b.trunk_secret_set,
    'trunk_auth', b.trunk_auth, 'trunk_match', b.trunk_match,$t$);

-- Test the line: no password is fine for an IP-checked line.
select pg_temp.patch_fn('public.platform_pbx_check(uuid)',
  $f$jsonb_build_object('key', 'secret', 'ok', b.trunk_secret_set, 'detail', case when b.trunk_secret_set then 'Trunk password saved (encrypted)' else 'Trunk password missing' end),$f$,
  $t$jsonb_build_object('key', 'secret', 'ok', b.trunk_secret_set or b.trunk_auth = 'IP', 'detail', case when b.trunk_auth = 'IP' then 'No password: the line company checks our server''s IP address' when b.trunk_secret_set then 'Trunk password saved (encrypted)' else 'Trunk password missing' end),$t$);

select public._tenancy_own_functions();
