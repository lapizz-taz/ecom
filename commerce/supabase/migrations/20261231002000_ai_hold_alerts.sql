-- SQL 32 (14 Dec 2026, the owner): when Meta pauses a Page, the owner hears about it, and Fullfilio's team sees every
-- held Page across stores.
--
--   * inbox_channel_holds: one row per hold of a Page (its first refusal, its last, how many, when it ended and how we
--     know). Written by a trigger beside SQL 27's mark (inbox_channels.last_hold_at) whenever the channel's status is
--     set: Meta's hold words open a hold (or count one more refusal of the open one); a message that goes through
--     ends it. A refusal more than 2 hours after the open hold's last one is a new hold. Filled once from the refusals
--     already recorded on messages in the last 30 days.
--   * push_alerts: notifications that are not about one order. A new hold queues "Meta paused messages from <Page>"
--     and its end "<Page> is sending again", for the devices of the store's owner and managers (inbox.manage) that
--     have notifications on (My account → App and notifications). Sent by the push function with the new orders.
--   * platform_ai_holds (Super Admin → Credits & Wallets → AI replies): every Page held in the period, in every store
--     the employee may see, with how often, the last holds and how the store sends products.
-- Safe to run again; run after SQL 31.

-- ---------------------------------------------------------------- hold history
create table if not exists public.inbox_channel_holds (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  channel_id uuid not null references public.inbox_channels(id) on delete cascade,
  started_at timestamptz not null default now(),
  last_refusal_at timestamptz not null default now(),
  refusals int not null default 1,
  ended_at timestamptz,
  -- SENT: a message went through again; UNKNOWN: nothing was sent after it (closed when the next hold began).
  ended_by text check (ended_by in ('SENT', 'UNKNOWN'))
);
create index if not exists inbox_channel_holds_channel_idx on public.inbox_channel_holds (channel_id, started_at desc);
create index if not exists inbox_channel_holds_open_idx on public.inbox_channel_holds (channel_id) where ended_at is null;
create index if not exists inbox_channel_holds_started_idx on public.inbox_channel_holds (started_at);

create table if not exists public.push_alerts (
  id bigint generated always as identity primary key,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  kind text not null check (kind in ('PAGE_HOLD', 'PAGE_RESUMED')),
  title text not null check (length(title) <= 120),
  body text not null check (length(body) <= 300),
  url text not null check (url ~ '^/admin/' and length(url) <= 200),
  tag text not null check (length(tag) <= 80),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists push_alerts_pending_idx on public.push_alerts (merchant_id, id) where sent_at is null;

do $$
declare t text;
begin
  foreach t in array array['inbox_channel_holds', 'push_alerts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format($p$create policy tenant_isolation on public.%I as restrictive for all to public
      using (merchant_id = (select public.current_merchant_id()))
      with check (merchant_id = (select public.current_merchant_id()) and not (select public._support_read_only()))$p$, t);
    execute format('drop policy if exists app_owner_all on public.%I', t);
    execute format('create policy app_owner_all on public.%I for all to app_owner using (true) with check (true)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Meta's hold, as the AI and the inbox write it beside the channel (runner noteChannel, failureText in meta.ts).
create or replace function public._inbox_hold_words(p_status text, p_error text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select p_status = 'FAILED' and coalesce(p_error, '') like 'Meta has temporarily stopped this Page from sending messages%'
$$;

-- Queues a notification for the store's owner and managers, only where some device listens.
create or replace function public._push_alert(p_merchant uuid, p_kind text, p_title text, p_body text, p_url text, p_tag text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.push_subscriptions s where s.merchant_id = p_merchant) then
    insert into public.push_alerts (merchant_id, kind, title, body, url, tag)
    values (p_merchant, p_kind, left(p_title, 120), left(p_body, 300), p_url, left(p_tag, 80));
  end if;
end;
$$;

-- Opens, counts and ends holds as the channel's status is set. A problem here never stops the status from being saved.
create or replace function public._inbox_channel_hold_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_open public.inbox_channel_holds%rowtype;
  v_send text;
  v_page text := coalesce(nullif(btrim(new.name), ''), 'your Page');
  v_mins int;
begin
  if public._inbox_hold_words(new.status, new.status_error) then
    select * into v_open from public.inbox_channel_holds
    where channel_id = new.id and ended_at is null order by started_at desc limit 1 for update;
    if found and v_open.last_refusal_at > now() - interval '2 hours' then
      update public.inbox_channel_holds set last_refusal_at = now(), refusals = refusals + 1 where id = v_open.id;
      return null;
    end if;
    if found then
      update public.inbox_channel_holds set ended_at = v_open.last_refusal_at, ended_by = 'UNKNOWN' where id = v_open.id;
    end if;
    insert into public.inbox_channel_holds (merchant_id, channel_id) values (new.merchant_id, new.id);
    select a.products ->> 'send' into v_send from public.ai_settings a where a.merchant_id = new.merchant_id;
    perform public._push_alert(new.merchant_id, 'PAGE_HOLD',
      'Meta paused messages from ' || v_page,
      'Usually for 15 to 20 minutes. Fullfilio AI tries again by itself; customers'' chats stay with it.'
        || case when v_send = 'ONE_BY_ONE' then ' Tip: Carousel sends fewer messages (AI Controls).'
                when v_send = 'SMART' then ' Tip: Carousel sends the fewest messages (AI Controls).' else '' end,
      '/admin/ai/controls', 'page-hold-' || new.id);
  elsif new.status = 'OK' and old.status is distinct from 'OK' then
    update public.inbox_channel_holds set ended_at = now(), ended_by = 'SENT'
    where channel_id = new.id and ended_at is null
    returning greatest(1, round(extract(epoch from now() - started_at) / 60))::int into v_mins;
    if v_mins is not null then
      perform public._push_alert(new.merchant_id, 'PAGE_RESUMED',
        v_page || ' is sending again',
        'Messages go out again after a pause of about ' || v_mins || ' minute' || case when v_mins = 1 then '' else 's' end
          || '. Safe sending stays on for this Page for 3 days.',
        '/admin/ai/controls', 'page-hold-' || new.id);
    end if;
  end if;
  return null;
exception when others then
  raise warning 'inbox: hold of channel % not recorded: %', new.id, sqlerrm;
  return null;
end;
$$;

drop trigger if exists inbox_channels_hold_log on public.inbox_channels;
create trigger inbox_channels_hold_log after update of status, status_error on public.inbox_channels
  for each row execute function public._inbox_channel_hold_log();

-- The holds already recorded (replies Meta refused with the hold's words) in the last 30 days, per Page: refusals
-- within 2 hours of each other are one hold. Each ends at its last refusal (how it ended is not known), except a
-- Page still noted as held, whose latest hold stays open.
insert into public.inbox_channel_holds (merchant_id, channel_id, started_at, last_refusal_at, refusals, ended_at, ended_by)
select g.merchant_id, g.channel_id, g.started_at, g.last_at, g.n,
  case when ch.status = 'FAILED' and public._inbox_hold_words(ch.status, ch.status_error) and g.last_at > now() - interval '2 hours'
       and g.started_at = max(g.started_at) over (partition by g.channel_id) then null else g.last_at end,
  case when ch.status = 'FAILED' and public._inbox_hold_words(ch.status, ch.status_error) and g.last_at > now() - interval '2 hours'
       and g.started_at = max(g.started_at) over (partition by g.channel_id) then null else 'UNKNOWN' end
from (
  select r.merchant_id, r.channel_id, min(r.at) as started_at, max(r.at) as last_at, count(*)::int as n
  from (
    select s.*, sum(s.fresh) over (partition by s.channel_id order by s.at) as grp
    from (
      select c.merchant_id, c.channel_id, m.created_at as at,
        case when lag(m.created_at) over (partition by c.channel_id order by m.created_at) > m.created_at - interval '2 hours' then 0 else 1 end as fresh
      from public.inbox_messages m
      join public.inbox_conversations c on c.id = m.conversation_id
      where m.direction = 'OUT' and m.created_at > now() - interval '30 days'
        and m.error like 'Meta has temporarily stopped this Page from sending messages%'
    ) s
  ) r
  group by r.merchant_id, r.channel_id, r.grp
) g
join public.inbox_channels ch on ch.id = g.channel_id
where not exists (select 1 from public.inbox_channel_holds h where h.channel_id = g.channel_id);

-- ---------------------------------------------------------------- sending (the push function)
-- Claims this store's waiting alerts and says which devices hear them: those of its active owner and managers.
create or replace function public.push_alert_claim(p_limit int default 50)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_alerts jsonb;
  v_devices jsonb;
begin
  with claimed as (
    update public.push_alerts a set sent_at = now()
    where a.sent_at is null and a.id in (
      select id from public.push_alerts where sent_at is null order by id limit greatest(1, least(coalesce(p_limit, 50), 200)))
    returning a.id, a.kind, a.title, a.body, a.url, a.tag, a.created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'title', c.title, 'body', c.body, 'url', c.url, 'tag', c.tag)
    order by c.id), '[]'::jsonb)
  into v_alerts
  -- An alert older than an hour (the push function was down) is no news any more: claimed, not sent.
  from claimed c where c.created_at > now() - interval '1 hour';

  if jsonb_array_length(v_alerts) = 0 or public.merchant_access_mode() = 'BLOCKED' then
    return jsonb_build_object('alerts', '[]'::jsonb, 'devices', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'user_id', s.user_id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
  into v_devices
  from public.push_subscriptions s
  join public.profiles p on p.id = s.user_id and p.merchant_id = s.merchant_id and p.is_active
  join public.roles r on r.id = p.role_id
  where r.code = 'OWNER' or exists (
    select 1 from public.role_permissions rp join public.permissions pm on pm.id = rp.permission_id
    where rp.role_id = r.id and pm.code = 'inbox.manage');

  return jsonb_build_object('alerts', v_alerts, 'devices', v_devices);
end;
$$;

-- Something waits to be sent (new orders or alerts): the schedule's check, run as the scheduler (every business).
create or replace function public.push_due()
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.push_outbox where sent_at is null)
      or exists (select 1 from public.push_alerts where sent_at is null)
$$;

-- ---------------------------------------------------------------- Super Admin
insert into public.tenancy_exempt_functions (name, reason) values
  ('platform_ai_holds', 'Super Admin: Pages Meta held across stores and how often; checks the platform permission and the stores the employee may see; no customer data')
on conflict (name) do nothing;

create or replace function public.platform_ai_holds(p_days int default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_days int := least(greatest(coalesce(p_days, 30), 1), 90);
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 90));
  v_pages jsonb;
begin
  perform public._platform_require('credits', 'view');
  select coalesce(jsonb_agg(x.page order by x.last_at desc), '[]'::jsonb) into v_pages
  from (
    select max(h.started_at) as last_at, jsonb_build_object(
      'channel_id', ch.id, 'page', ch.name, 'platform', ch.platform, 'status', ch.status,
      'store', m.name, 'store_id', m.id, 'store_number', m.number,
      'held_now', public._inbox_hold_words(ch.status, ch.status_error) and ch.updated_at > now() - interval '20 minutes',
      'last_hold_at', max(h.started_at),
      'holds', count(*),
      'holds_7d', count(*) filter (where h.started_at > now() - interval '7 days'),
      'refusals', sum(h.refusals),
      'safe_until', case when ch.last_hold_at > now() - interval '3 days' then ch.last_hold_at + interval '3 days' end,
      'send', coalesce((select a.products ->> 'send' from public.ai_settings a where a.merchant_id = m.id), 'CAROUSEL_LIMIT'),
      'recent', (select jsonb_agg(jsonb_build_object('started_at', r.started_at, 'ended_at', r.ended_at, 'ended_by', r.ended_by, 'refusals', r.refusals)
                   order by r.started_at desc)
                 from (select * from public.inbox_channel_holds r0 where r0.channel_id = ch.id and r0.started_at > v_since
                       order by r0.started_at desc limit 5) r)) as page
    from public.inbox_channel_holds h
    join public.inbox_channels ch on ch.id = h.channel_id
    join public.merchants m on m.id = h.merchant_id
    where h.started_at > v_since and m.deleted_at is null and h.merchant_id in (select public._platform_merchant_ids())
    group by ch.id, m.id
  ) x;
  return jsonb_build_object(
    'days', v_days,
    'pages', v_pages,
    'holds', coalesce((select sum((p ->> 'holds')::int) from jsonb_array_elements(v_pages) p), 0),
    'stores', (select count(distinct p ->> 'store_id') from jsonb_array_elements(v_pages) p));
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public._inbox_hold_words(text, text) from public, anon;
grant execute on function public._inbox_hold_words(text, text) to authenticated, service_role;
revoke all on function public._push_alert(uuid, text, text, text, text, text), public._inbox_channel_hold_log() from public, anon, authenticated;
revoke all on function public.push_alert_claim(int), public.push_due() from public, anon, authenticated;
grant execute on function public.push_alert_claim(int), public.push_due() to service_role;
revoke all on function public.platform_ai_holds(int) from public, anon;
grant execute on function public.platform_ai_holds(int) to authenticated, service_role;

select public._tenancy_own_functions();
