-- SQL 66: Cloud Calling server health in Super Admin (Super Admin → Cloud Calling → Server).
-- The gateway already checks in every 30 seconds (pbx_gw_ping). It now also sends the server's figures (CPU,
-- memory, disk, swap, network), its services (Asterisk, the web proxy and its certificate, TURN, Asterisk's
-- database link), the phone lines' registrations, recordings waiting and its last errors. This file keeps:
--   * 24 hours of figures, one point every 5 minutes (pbx_gateway_status.health_history);
--   * an issue log: each problem opens when a check-in shows it and closes when two check-ins in a row no longer do;
--     restarts, updates and missed check-ins are logged as closed events (pbx_gateway_status.health_issues);
--   * platform_pbx_health(): what the Server tab shows, with today's calls and the uptime over 24 hours.
-- No new table: the figures live on the gateway's single status row. Counts and states only: never a phone number,
-- password, token or database address. Safe to run again. Run after SQL 65.

alter table public.pbx_gateway_status
  add column if not exists health_history jsonb not null default '[]'::jsonb,
  add column if not exists health_issues jsonb not null default '[]'::jsonb,
  add column if not exists history_at timestamptz;

-- A JSON number as numeric, else null (a text or a missing key never breaks a check-in).
create or replace function public._pbx_num(p jsonb)
returns numeric
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when jsonb_typeof(p) = 'number' then (p #>> '{}')::numeric end
$$;

-- The problems one check-in shows: [{key, severity (critical | warning), title, detail}].
create or replace function public._pbx_health_problems(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  h jsonb := p -> 'health';
  host jsonb;
  svc jsonb;
  o jsonb := '[]'::jsonb;
  v numeric;
  v2 numeric;
  l jsonb;
begin
  if p ? 'trunkSync' and jsonb_typeof(p -> 'trunkSync' -> 'error') = 'string' then
    o := o || jsonb_build_object('key', 'trunk_sync', 'severity', 'warning', 'title', 'Could not fetch the phone lines',
      'detail', left(p -> 'trunkSync' ->> 'error', 160));
  end if;
  if h is null or jsonb_typeof(h) <> 'object' then return o; end if;
  if jsonb_typeof(h -> 'error') = 'string' then
    o := o || jsonb_build_object('key', 'health', 'severity', 'warning', 'title', 'The health check failed', 'detail', left(h ->> 'error', 160));
  end if;
  host := coalesce(h -> 'host', '{}'::jsonb);
  svc := coalesce(h -> 'services', '{}'::jsonb);

  v := public._pbx_num(host -> 'disk' -> 'usedPct');
  if v >= 80 then
    o := o || jsonb_build_object('key', 'disk', 'severity', case when v >= 90 then 'critical' else 'warning' end,
      'title', case when v >= 90 then 'Disk almost full' else 'Disk filling up' end,
      'detail', format('%s%% used (%s of %s GB)', v, public._pbx_num(host -> 'disk' -> 'usedGb'), public._pbx_num(host -> 'disk' -> 'totalGb')));
  end if;
  v := public._pbx_num(host -> 'memUsedPct');
  if v >= 85 then
    o := o || jsonb_build_object('key', 'memory', 'severity', case when v >= 93 then 'critical' else 'warning' end,
      'title', case when v >= 93 then 'Memory almost full' else 'Memory high' end,
      'detail', format('%s%% used, %s MB free', v, public._pbx_num(host -> 'memAvailableMb')));
  end if;
  v := public._pbx_num(host -> 'swapUsedPct');
  if v >= 50 then
    o := o || jsonb_build_object('key', 'swap', 'severity', 'warning', 'title', 'Heavy swap use',
      'detail', format('%s%% of swap in use: the server is short of memory and calls may stutter', v));
  end if;
  v := public._pbx_num(host -> 'load' -> 1);
  v2 := nullif(public._pbx_num(host -> 'cores'), 0);
  if v2 is not null and v / v2 >= 1.5 then
    o := o || jsonb_build_object('key', 'cpu', 'severity', case when v / v2 >= 3 then 'critical' else 'warning' end,
      'title', 'CPU overloaded', 'detail', format('5-minute load %s on %s core(s)', v, v2));
  end if;
  v := public._pbx_num(host -> 'stealPct');
  if v >= 25 then
    o := o || jsonb_build_object('key', 'steal', 'severity', 'warning', 'title', 'The VPS host is slowing this server',
      'detail', format('%s%% of CPU time taken by other servers on the same host (steal)', v));
  end if;

  if svc -> 'asterisk' ->> 'ok' = 'false' then
    o := o || jsonb_build_object('key', 'asterisk', 'severity', 'critical', 'title', 'Asterisk is not answering',
      'detail', coalesce(left(svc -> 'asterisk' ->> 'error', 160), 'No calls can be made or received'));
  end if;
  if svc -> 'proxy' ->> 'ok' = 'false' then
    o := o || jsonb_build_object('key', 'proxy', 'severity', 'critical', 'title', 'Browser phones cannot connect',
      'detail', 'The web proxy on port 8089 did not answer' || coalesce(' (' || left(svc -> 'proxy' ->> 'error', 40) || ')', ''));
  end if;
  v := public._pbx_num(svc -> 'proxy' -> 'certDaysLeft');
  if v < 14 then
    o := o || jsonb_build_object('key', 'cert', 'severity', case when v < 3 then 'critical' else 'warning' end,
      'title', case when v < 0 then 'Certificate expired' else 'Certificate ends soon' end,
      'detail', case when v < 0 then 'Browser phones refuse the connection' else format('%s day(s) left; renewal should run by itself', v) end);
  end if;
  if svc -> 'turn' ->> 'ok' = 'false' then
    o := o || jsonb_build_object('key', 'turn', 'severity', 'warning', 'title', 'TURN relay is down',
      'detail', 'Calls from offices or mobile networks with strict firewalls may have no sound');
  end if;
  if svc -> 'database' ->> 'state' = 'down' then
    o := o || jsonb_build_object('key', 'database', 'severity', 'critical', 'title', 'Asterisk lost the database',
      'detail', 'Softphones cannot sign in until it reconnects');
  elsif svc -> 'database' ->> 'state' = 'stale' then
    o := o || jsonb_build_object('key', 'database', 'severity', 'warning', 'title', 'Database link not checked',
      'detail', format('Last checked %s minute(s) ago', round(coalesce(public._pbx_num(svc -> 'database' -> 'checkedSecondsAgo'), 0) / 60)));
  end if;

  if jsonb_typeof(h -> 'lines') = 'array' then
    for l in select value from jsonb_array_elements(h -> 'lines') loop
      if coalesce(l ->> 'status', '') <> 'Registered' then
        o := o || jsonb_build_object('key', 'line:' || left(l ->> 'name', 60), 'severity', 'warning',
          'title', 'Phone line not registered', 'detail', format('%s: %s', left(l ->> 'name', 60), left(coalesce(l ->> 'status', 'unknown'), 30)));
      end if;
    end loop;
  end if;
  v := public._pbx_num(h -> 'recordings' -> 'waiting');
  if v >= 20 then
    o := o || jsonb_build_object('key', 'recordings', 'severity', 'warning', 'title', 'Recordings not uploading',
      'detail', format('%s recording(s) waiting on the server', v));
  end if;
  v := public._pbx_num(h -> 'errors' -> 'last10m');
  if v >= 5 then
    o := o || jsonb_build_object('key', 'errors', 'severity', 'warning', 'title', 'The gateway is logging errors',
      'detail', format('%s error(s) in the last 10 minutes', v));
  end if;
  return o;
end;
$$;

create or replace function public.pbx_gw_ping(p_version text, p_detail jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  g public.pbx_gateway_status;
  v_now timestamptz := now();
  v_detail jsonb := case when length(coalesce(p_detail, '{}'::jsonb)::text) > 20000 then jsonb_build_object('truncated', true)
                         else coalesce(p_detail, '{}'::jsonb) end;
  v_old jsonb;
  v_new jsonb;
  v_active jsonb;
  v_events jsonb := '[]'::jsonb;
  v_issues jsonb;
  v_hist jsonb;
  a jsonb;
  i int;
  event jsonb := jsonb_build_object('severity', 'info', 'opened_at', v_now, 'last_seen_at', v_now, 'resolved_at', v_now);
begin
  perform public._vd_require_system();
  select * into g from public.pbx_gateway_status where id for update;
  v_old := g.detail -> 'health';
  v_new := v_detail -> 'health';
  v_issues := case when jsonb_typeof(g.health_issues) = 'array' then g.health_issues else '[]'::jsonb end;

  -- Events: logged closed at once, for the timeline.
  if g.last_seen_at is not null and v_now - g.last_seen_at > interval '2 minutes' then
    v_events := v_events || jsonb_build_object('key', 'offline', 'severity', 'warning', 'title', 'Gateway was offline',
      'detail', format('No check-in for %s minute(s)', ceil(extract(epoch from v_now - g.last_seen_at) / 60)),
      'opened_at', g.last_seen_at, 'last_seen_at', v_now, 'resolved_at', v_now);
  end if;
  if jsonb_typeof(v_old) = 'object' and jsonb_typeof(v_new) = 'object' then
    if public._pbx_num(v_new -> 'host' -> 'uptimeSeconds') < public._pbx_num(v_old -> 'host' -> 'uptimeSeconds') then
      v_events := v_events || (event || jsonb_build_object('key', 'reboot', 'title', 'Server restarted', 'detail', 'The VPS started again'));
    elsif v_new -> 'services' -> 'asterisk' ->> 'startedAt' is distinct from v_old -> 'services' -> 'asterisk' ->> 'startedAt'
          and v_new -> 'services' -> 'asterisk' ->> 'startedAt' is not null and v_old -> 'services' -> 'asterisk' ->> 'startedAt' is not null then
      v_events := v_events || (event || jsonb_build_object('key', 'asterisk_restart', 'title', 'Asterisk restarted', 'detail', 'Calls in progress were cut'));
    end if;
    if v_new ->> 'commit' is distinct from v_old ->> 'commit' and v_new ->> 'commit' is not null and v_old ->> 'commit' is not null then
      v_events := v_events || (event || jsonb_build_object('key', 'update', 'title', 'Gateway updated',
        'detail', format('Code %s (was %s)', left(v_new ->> 'commit', 12), left(v_old ->> 'commit', 12))));
    end if;
  end if;

  -- Problems: open a new one, refresh one still open, close one two check-ins no longer showed (about a minute),
  -- so a figure that hovers on a limit does not open and close every 30 seconds.
  v_active := public._pbx_health_problems(v_detail);
  for a in select value from jsonb_array_elements(v_active) loop
    select (e.ord - 1)::int into i from jsonb_array_elements(v_issues) with ordinality e(x, ord)
      where e.x ->> 'key' = a ->> 'key' and e.x ->> 'resolved_at' is null limit 1;
    if i is null then
      v_issues := v_issues || (a || jsonb_build_object('opened_at', v_now, 'last_seen_at', v_now, 'resolved_at', null));
    else
      v_issues := jsonb_set(v_issues, array[i::text], (v_issues -> i) || jsonb_build_object(
        'severity', a -> 'severity', 'title', a -> 'title', 'detail', a -> 'detail', 'last_seen_at', v_now));
    end if;
  end loop;
  select coalesce(jsonb_agg(case
      when e.x ->> 'resolved_at' is null
       and not exists (select 1 from jsonb_array_elements(v_active) y where y ->> 'key' = e.x ->> 'key')
       and coalesce((e.x ->> 'last_seen_at')::timestamptz, v_now) < v_now - interval '55 seconds'
      then e.x || jsonb_build_object('resolved_at', v_now) else e.x end order by e.ord), '[]'::jsonb)
    into v_issues from jsonb_array_elements(v_issues) with ordinality e(x, ord);
  v_issues := v_issues || v_events;
  -- Every open issue, and the 80 closed ones last closed.
  select coalesce(jsonb_agg(s.x order by (s.x ->> 'opened_at')::timestamptz), '[]'::jsonb) into v_issues from (
    select x from jsonb_array_elements(v_issues) x where x ->> 'resolved_at' is null
    union all
    (select x from jsonb_array_elements(v_issues) x where x ->> 'resolved_at' is not null
      order by (x ->> 'resolved_at')::timestamptz desc limit 80)) s;

  -- One point every 5 minutes, 24 hours kept.
  if jsonb_typeof(v_new -> 'host') = 'object' and (g.history_at is null or v_now - g.history_at >= interval '290 seconds') then
    v_hist := (case when jsonb_typeof(g.health_history) = 'array' then g.health_history else '[]'::jsonb end) || jsonb_strip_nulls(jsonb_build_object(
      't', v_now,
      'cpu', public._pbx_num(v_new -> 'host' -> 'cpuPct'),
      'load', public._pbx_num(v_new -> 'host' -> 'load' -> 1),
      'mem', public._pbx_num(v_new -> 'host' -> 'memUsedPct'),
      'swap', public._pbx_num(v_new -> 'host' -> 'swapUsedPct'),
      'disk', public._pbx_num(v_new -> 'host' -> 'disk' -> 'usedPct'),
      'rx', public._pbx_num(v_new -> 'host' -> 'net' -> 'rxBps'),
      'tx', public._pbx_num(v_new -> 'host' -> 'net' -> 'txBps'),
      'calls', public._pbx_num(v_detail -> 'activeCalls'),
      'phones', public._pbx_num(v_detail -> 'softphonesOnline')));
    select coalesce(jsonb_agg(e.x order by e.ord), '[]'::jsonb) into v_hist
      from jsonb_array_elements(v_hist) with ordinality e(x, ord) where e.ord > jsonb_array_length(v_hist) - 288;
  end if;

  update public.pbx_gateway_status set last_seen_at = v_now, version = left(p_version, 80), detail = v_detail,
    health_issues = v_issues,
    health_history = coalesce(v_hist, health_history),
    history_at = case when v_hist is not null then v_now else history_at end
  where id;
  return jsonb_build_object('ok', true, 'at', v_now);
end;
$$;

-- It reads every store's call figures (only the stores the employee may see) and checks the platform permission
-- itself, so it keeps the migration owner (named here before it is created).
insert into public.tenancy_exempt_functions (name, reason) values
  ('platform_pbx_health', 'Super Admin: Cloud Calling server health; checks the pbx permission and counts calls only in the stores the employee may see')
on conflict (name) do nothing;

-- Super Admin → Cloud Calling → Server.
create or replace function public.platform_pbx_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  g public.pbx_gateway_status;
  v_now timestamptz := now();
  v_online boolean;
  v_all boolean := public._platform_scope_all();
  v_from timestamptz;
  v_first timestamptz;
  v_down numeric := 0;
  v_issues jsonb;
  v_day_start timestamptz := (date_trunc('day', now() at time zone 'Asia/Dhaka')) at time zone 'Asia/Dhaka';
begin
  perform public._platform_require('pbx', 'view');
  select * into g from public.pbx_gateway_status where id;
  v_online := coalesce(g.last_seen_at > v_now - interval '2 minutes', false);
  v_issues := case when jsonb_typeof(g.health_issues) = 'array' then g.health_issues else '[]'::jsonb end;
  -- Not checking in right now: an open critical issue the gateway cannot report itself.
  if not v_online and g.last_seen_at is not null then
    v_issues := v_issues || jsonb_build_object('key', 'offline', 'severity', 'critical', 'title', 'Gateway is offline',
      'detail', format('No check-in for %s minute(s): the server, Docker or the controller is down, or it cannot reach Fullfilio',
        ceil(extract(epoch from v_now - g.last_seen_at) / 60)),
      'opened_at', g.last_seen_at, 'last_seen_at', v_now, 'resolved_at', null);
  end if;

  -- Uptime: the share of the last 24 hours (or since monitoring began) with check-ins.
  select min((x ->> 't')::timestamptz) into v_first from jsonb_array_elements(
    case when jsonb_typeof(g.health_history) = 'array' then g.health_history else '[]'::jsonb end) x;
  v_from := greatest(v_now - interval '24 hours', coalesce(v_first, g.last_seen_at, v_now));
  select coalesce(sum(extract(epoch from least((x ->> 'resolved_at')::timestamptz, v_now) - greatest((x ->> 'opened_at')::timestamptz, v_from))), 0)
    into v_down from jsonb_array_elements(v_issues) x
    where x ->> 'key' = 'offline' and coalesce((x ->> 'resolved_at')::timestamptz, v_now) > v_from;

  return jsonb_build_object(
    'server_time', v_now,
    'online', v_online,
    'last_seen_at', g.last_seen_at,
    'version', g.version,
    'softphones_online', g.detail -> 'softphonesOnline',
    'active_calls', g.detail -> 'activeCalls',
    'trunk_sync', g.detail -> 'trunkSync',
    'health', g.detail -> 'health',
    'history', case when jsonb_typeof(g.health_history) = 'array' then g.health_history else '[]'::jsonb end,
    'issues', v_issues,
    'uptime', jsonb_build_object('since', v_from,
      'pct', case when v_now - v_from < interval '5 minutes' then null
                  else round(greatest(0, 100 - 100 * v_down / extract(epoch from v_now - v_from))::numeric, 2) end),
    -- The phone lines: Asterisk's registration and endpoint state, with the store's name where the employee may see it.
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'name', t.name, 'state', t.state, 'registration', r.status,
        'merchant', (select jsonb_build_object('id', m.id, 'number', m.number, 'name', m.name)
                     from public.pbx_businesses b join public.merchants m on m.id = b.merchant_id
                     where 'vdtrunk-' || b.code::text = t.name and b.merchant_id in (select public._platform_merchant_ids()) limit 1))
        order by t.name)
      from (select coalesce(e ->> 'name', rr ->> 'name') as name, e ->> 'state' as state, coalesce(e ->> 'name', rr ->> 'name') as k
            from jsonb_array_elements(coalesce(g.detail -> 'trunks', '[]'::jsonb)) e
            full join jsonb_array_elements(case when jsonb_typeof(g.detail -> 'health' -> 'lines') = 'array' then g.detail -> 'health' -> 'lines' else '[]'::jsonb end) rr
              on rr ->> 'name' = e ->> 'name') t
      left join lateral (select x ->> 'status' as status
                         from jsonb_array_elements(case when jsonb_typeof(g.detail -> 'health' -> 'lines') = 'array' then g.detail -> 'health' -> 'lines' else '[]'::jsonb end) x
                         where x ->> 'name' = t.k limit 1) r on true
      where v_all or exists (select 1 from public.pbx_businesses b where 'vdtrunk-' || b.code::text = t.name
                             and b.merchant_id in (select public._platform_merchant_ids()))), '[]'::jsonb),
    -- Today's calls (Bangladesh time) in the stores the employee may see.
    'calls_today', (select jsonb_build_object(
        'total', count(*),
        'answered', count(*) filter (where c.answered_at is not null),
        'missed', count(*) filter (where c.direction = 'INBOUND' and c.answered_at is null and c.status not in ('REQUESTED', 'RINGING', 'ANSWERED')),
        'not_reached', count(*) filter (where c.direction = 'OUTBOUND' and c.answered_at is null and c.status not in ('REQUESTED', 'RINGING', 'ANSWERED')),
        'failed', count(*) filter (where c.status in ('FAILED', 'REJECTED')),
        'minutes', round(coalesce(sum(c.billed_seconds), 0) / 60.0, 1),
        'live', count(*) filter (where c.status in ('REQUESTED', 'RINGING', 'ANSWERED') and c.requested_at > v_now - interval '6 hours'),
        'stores', count(distinct c.merchant_id),
        'by_hour', (select jsonb_agg(coalesce(h.n, 0) order by s.hr) from generate_series(0, 23) s(hr)
                    left join (select extract(hour from c2.requested_at at time zone 'Asia/Dhaka')::int as hr, count(*) as n
                               from public.pbx_call_records c2
                               where c2.requested_at >= v_day_start and c2.merchant_id in (select public._platform_merchant_ids())
                               group by 1) h on h.hr = s.hr))
      from public.pbx_call_records c
      where c.requested_at >= v_day_start and c.merchant_id in (select public._platform_merchant_ids())),
    'scope_all', v_all);
end;
$$;

revoke all on function public._pbx_num(jsonb), public._pbx_health_problems(jsonb) from public, anon, authenticated;
revoke all on function public.platform_pbx_health() from public, anon;
grant execute on function public.platform_pbx_health() to authenticated, service_role;
revoke all on function public.pbx_gw_ping(text, jsonb) from public, anon, authenticated;
grant execute on function public.pbx_gw_ping(text, jsonb) to service_role;

select public._tenancy_own_functions();
