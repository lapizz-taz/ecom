-- SQL 15. AI Messaging: Contacts, Segments, Broadcast, and the team pages (Team Overview, Agent Assignment,
-- Team Performance). Safe to run again. Run after SQL 14.
--
-- Nothing here messages a customer by itself: a broadcast is sent only after a manager presses Send, only to chats
-- Meta still allows a message in (the customer wrote in the last 24 hours; the website chat has no such rule),
-- never to a contact who opted out, and never twice.

-- ---------------------------------------------------------------- contacts: who opted out of broadcasts
alter table public.inbox_conversations
  add column if not exists marketing_opt_out boolean not null default false,
  add column if not exists marketing_opt_out_at timestamptz;

-- ---------------------------------------------------------------- "Broadcast" as a kind of message nobody typed
do $$
declare
  v_def text;
  r record;
begin
  for r in select * from (values ('inbox_messages', 'inbox_messages_auto_kind_check', 'auto_kind'),
                                 ('inbox_automation_log', 'inbox_automation_log_kind_check', 'kind')) as t(tbl, con, col) loop
    select pg_get_constraintdef(c.oid) into v_def from pg_constraint c
    where c.conname = r.con and c.conrelid = ('public.' || r.tbl)::regclass;
    if v_def is not null and v_def not like '%BROADCAST%' then
      execute format('alter table public.%I drop constraint %I', r.tbl, r.con);
      execute format('alter table public.%I add constraint %I check (%I = any (array[%s]))', r.tbl, r.con, r.col,
        (select string_agg(quote_literal(m[1]), ', ') from regexp_matches(v_def || ' ''BROADCAST''', '''([A-Z_]+)''', 'g') m));
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- tables
create table if not exists public.inbox_segments (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  name text not null check (length(btrim(name)) between 1 and 80),
  filter jsonb not null default '{}'::jsonb check (jsonb_typeof(filter) = 'object' and length(filter::text) <= 2000),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists inbox_segments_merchant_idx on public.inbox_segments (merchant_id, created_at);

create table if not exists public.inbox_broadcasts (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  name text not null check (length(btrim(name)) between 1 and 80),
  body text not null check (length(btrim(body)) between 1 and 1000),
  segment_id uuid references public.inbox_segments(id) on delete set null,
  segment_name text,
  filter jsonb not null default '{}'::jsonb,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'SCHEDULED', 'SENDING', 'DONE', 'CANCELLED')),
  scheduled_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists inbox_broadcasts_merchant_idx on public.inbox_broadcasts (merchant_id, created_at desc);
create index if not exists inbox_broadcasts_due_idx on public.inbox_broadcasts (scheduled_at) where status in ('SCHEDULED', 'SENDING');

create table if not exists public.inbox_broadcast_recipients (
  broadcast_id uuid not null references public.inbox_broadcasts(id) on delete cascade,
  conversation_id uuid not null references public.inbox_conversations(id) on delete cascade,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  status text not null default 'PENDING' check (status in ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED')),
  detail text check (length(detail) <= 300),
  claimed_at timestamptz,
  sent_at timestamptz,
  primary key (broadcast_id, conversation_id)
);
create index if not exists inbox_broadcast_recipients_pending_idx on public.inbox_broadcast_recipients (broadcast_id) where status in ('PENDING', 'SENDING');
create index if not exists inbox_broadcast_recipients_conversation_idx on public.inbox_broadcast_recipients (conversation_id, sent_at desc) where status = 'SENT';

-- Who got which chat, and how (a rule, or a person).
create table if not exists public.inbox_assignments (
  id bigint generated always as identity primary key,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  conversation_id uuid not null references public.inbox_conversations(id) on delete cascade,
  assigned_to uuid references public.profiles(id) on delete set null,
  how text not null check (how in ('RULE', 'MANUAL')),
  event text check (length(event) <= 40),
  actor uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists inbox_assignments_recent_idx on public.inbox_assignments (merchant_id, created_at desc);
create index if not exists inbox_assignments_user_idx on public.inbox_assignments (merchant_id, assigned_to, created_at desc);

alter table public.inbox_settings add column if not exists assignment jsonb;

do $$
declare t text;
begin
  foreach t in array array['inbox_segments', 'inbox_broadcasts', 'inbox_broadcast_recipients', 'inbox_assignments'] loop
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

-- ---------------------------------------------------------------- segments: a saved choice of contacts
-- Keeps only what a segment may hold, in one shape.
create or replace function public._inbox_segment_clean(p jsonb)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'platforms', (select nullif(jsonb_agg(distinct upper(x)), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(p -> 'platforms') = 'array' then p -> 'platforms' else '[]'::jsonb end) x
                  where upper(x) in ('FACEBOOK', 'INSTAGRAM', 'WHATSAPP', 'WEB')),
    'labels', (select nullif(jsonb_agg(distinct left(btrim(x), 40)), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(p -> 'labels') = 'array' then p -> 'labels' else '[]'::jsonb end) x
               where btrim(x) <> ''),
    'lead', (select nullif(jsonb_agg(distinct upper(x)), '[]'::jsonb) from jsonb_array_elements_text(case when jsonb_typeof(p -> 'lead') = 'array' then p -> 'lead' else '[]'::jsonb end) x
             where upper(x) in ('NEW', 'CONTACTED', 'QUALIFIED', 'WON', 'LOST')),
    'has_order', case upper(p ->> 'has_order') when 'YES' then 'YES' when 'NO' then 'NO' end,
    'has_phone', case when (p ->> 'has_phone') = 'true' then true end,
    'from_ads', case when (p ->> 'from_ads') = 'true' then true end,
    'active_days', case when (p ->> 'active_days') ~ '^[0-9]{1,3}$' and (p ->> 'active_days')::int between 1 and 365 then (p ->> 'active_days')::int end,
    'inactive_days', case when (p ->> 'inactive_days') ~ '^[0-9]{1,3}$' and (p ->> 'inactive_days')::int between 1 and 365 then (p ->> 'inactive_days')::int end))
$$;

-- The store's contacts (one per chat) a filter picks.
create or replace function public._inbox_segment_ids(f jsonb)
returns setof uuid
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select c.id
  from public.inbox_conversations c join public.inbox_channels ch on ch.id = c.channel_id
  where c.merchant_id = public.current_merchant_id() and c.kind = 'MESSAGE'
    and (f -> 'platforms' is null or f -> 'platforms' ? ch.platform)
    and (f -> 'labels' is null or exists (select 1 from unnest(c.labels) l where f -> 'labels' ? l))
    and (f -> 'lead' is null or (c.lead_status is not null and f -> 'lead' ? c.lead_status))
    and (f ->> 'has_order' is null or (f ->> 'has_order' = 'YES') = (c.linked_order_id is not null))
    and (f -> 'has_phone' is null or c.customer_phone is not null)
    and (f -> 'from_ads' is null or coalesce(c.ad_referral ->> 'source' = 'AD', false))
    and (f ->> 'active_days' is null or c.last_customer_message_at >= now() - make_interval(days => (f ->> 'active_days')::int))
    and (f ->> 'inactive_days' is null or c.last_customer_message_at is null or c.last_customer_message_at < now() - make_interval(days => (f ->> 'inactive_days')::int))
$$;

-- May a message nobody asked for go to this chat now? Meta: only within 24 hours of the customer's last message.
create or replace function public._inbox_reachable(p_platform text, p_last timestamptz, p_channel_status text)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select p_channel_status is distinct from 'DISCONNECTED'
     and (p_platform = 'WEB' or (p_last is not null and p_last >= now() - interval '23 hours 55 minutes'))
$$;

-- How many contacts a filter picks, how many can get a message now, and how many opted out.
create or replace function public._inbox_segment_size(f jsonb)
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'contacts', count(*),
    'opted_out', count(*) filter (where c.marketing_opt_out),
    'reachable', count(*) filter (where not c.marketing_opt_out and public._inbox_reachable(ch.platform, c.last_customer_message_at, ch.status)))
  from public._inbox_segment_ids(f) s join public.inbox_conversations c on c.id = s
  join public.inbox_channels ch on ch.id = c.channel_id
$$;

create or replace function public.ai_segments()
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return jsonb_build_object(
    'can_manage', public.has_permission('inbox.manage'),
    'max', 50,
    'labels', coalesce((select jsonb_agg(distinct l order by l) from public.inbox_conversations c, unnest(c.labels) l where c.kind = 'MESSAGE'), '[]'::jsonb),
    'all', public._inbox_segment_size('{}'::jsonb),
    'segments', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'filter', s.filter, 'created_at', s.created_at, 'updated_at', s.updated_at,
        'size', public._inbox_segment_size(s.filter)) order by s.created_at) from public.inbox_segments s), '[]'::jsonb));
end;
$$;

create or replace function public.ai_segment_preview(p_filter jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return public._inbox_segment_size(public._inbox_segment_clean(coalesce(p_filter, '{}'::jsonb)));
end;
$$;

create or replace function public.ai_segment_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_filter jsonb := public._inbox_segment_clean(coalesce(p -> 'filter', '{}'::jsonb));
begin
  perform public.require_permission('inbox.manage');
  if length(v_name) not between 1 and 80 then
    raise exception 'VALIDATION: give the segment a name (up to 80 characters)' using errcode = '22023';
  end if;
  if v_filter = '{}'::jsonb then
    raise exception 'VALIDATION: choose at least one thing the contacts have in common' using errcode = '22023';
  end if;
  if exists (select 1 from public.inbox_segments where lower(name) = lower(v_name) and id is distinct from v_id) then
    raise exception 'VALIDATION: another segment already has this name' using errcode = '22023';
  end if;
  if v_id is null then
    if (select count(*) from public.inbox_segments) >= 50 then
      raise exception 'VALIDATION: a store can keep up to 50 segments' using errcode = '22023';
    end if;
    insert into public.inbox_segments (name, filter, created_by) values (v_name, v_filter, auth.uid()) returning id into v_id;
  else
    update public.inbox_segments set name = v_name, filter = v_filter, updated_at = now() where id = v_id;
    if not found then
      raise exception 'NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;
  return jsonb_build_object('id', v_id, 'size', public._inbox_segment_size(v_filter));
end;
$$;

create or replace function public.ai_segment_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.manage');
  delete from public.inbox_segments where id = p_id;
end;
$$;

-- ---------------------------------------------------------------- contacts
create or replace function public.ai_contacts(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_q text := nullif(btrim(p ->> 'q'), '');
  v_segment uuid := nullif(p ->> 'segment_id', '')::uuid;
  v_filter jsonb := public._inbox_segment_clean(coalesce(p -> 'filter', '{}'::jsonb));
  v_opted text := nullif(upper(p ->> 'opted'), '');
  v_limit integer := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
  v_offset integer := greatest(coalesce((p ->> 'offset')::int, 0), 0);
begin
  perform public.require_permission('inbox.view');
  if v_segment is not null then
    select s.filter into v_filter from public.inbox_segments s where s.id = v_segment;
    if not found then
      raise exception 'NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;
  return (
    with base as (
      select c.*, ch.platform, ch.name as channel_name, ch.status as channel_status
      from public._inbox_segment_ids(v_filter) s join public.inbox_conversations c on c.id = s
      join public.inbox_channels ch on ch.id = c.channel_id
      where (v_q is null or c.customer_name ilike '%' || v_q || '%' or c.customer_phone ilike '%' || v_q || '%')
        and (v_opted is null or (v_opted = 'OUT') = c.marketing_opt_out)),
    picked as (select * from base b order by b.last_message_at desc nulls last, b.created_at desc limit v_limit offset v_offset)
    select jsonb_build_object(
      'total', (select count(*) from base),
      'opted_out', (select count(*) from base where marketing_opt_out),
      'reachable', (select count(*) from base b where not b.marketing_opt_out and public._inbox_reachable(b.platform, b.last_customer_message_at, b.channel_status)),
      'can_edit', public.has_permission('inbox.reply'),
      'segments', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.created_at) from public.inbox_segments s), '[]'::jsonb),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'conversation_id', k.id, 'name', k.customer_name, 'phone', k.customer_phone, 'platform', k.platform, 'channel', k.channel_name,
          'labels', to_jsonb(k.labels), 'lead_status', k.lead_status, 'from_ad', coalesce(k.ad_referral ->> 'source' = 'AD', false),
          'has_order', k.linked_order_id is not null, 'first_seen', k.created_at, 'last_customer_message_at', k.last_customer_message_at,
          'opted_out', k.marketing_opt_out,
          'reachable', not k.marketing_opt_out and public._inbox_reachable(k.platform, k.last_customer_message_at, k.channel_status))
          order by k.last_message_at desc nulls last, k.created_at desc) from picked k), '[]'::jsonb)));
end;
$$;

-- A contact asked not to get broadcasts (or changed their mind).
create or replace function public.ai_contact_opt(p_conversation uuid, p_out boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.reply');
  update public.inbox_conversations
     set marketing_opt_out = coalesce(p_out, false), marketing_opt_out_at = case when coalesce(p_out, false) then now() end, updated_at = now()
   where id = p_conversation and kind = 'MESSAGE';
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  return jsonb_build_object('conversation_id', p_conversation, 'opted_out', coalesce(p_out, false));
end;
$$;

-- ---------------------------------------------------------------- broadcasts
create or replace function public._inbox_broadcast_json(b public.inbox_broadcasts)
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', b.id, 'name', b.name, 'body', b.body, 'segment_id', b.segment_id, 'segment_name', b.segment_name, 'status', b.status,
    'scheduled_at', b.scheduled_at, 'started_at', b.started_at, 'finished_at', b.finished_at, 'created_at', b.created_at,
    'created_by', (select coalesce(nullif(full_name, ''), email) from public.profiles where id = b.created_by),
    'counts', (select jsonb_build_object(
        'audience', count(*), 'sent', count(*) filter (where r.status = 'SENT'), 'failed', count(*) filter (where r.status = 'FAILED'),
        'skipped', count(*) filter (where r.status = 'SKIPPED'), 'pending', count(*) filter (where r.status in ('PENDING', 'SENDING')),
        'replied', count(*) filter (where r.status = 'SENT' and exists (
          select 1 from public.inbox_messages m where m.conversation_id = r.conversation_id and m.direction = 'IN'
            and m.created_at > r.sent_at and m.created_at <= r.sent_at + interval '72 hours')))
      from public.inbox_broadcast_recipients r where r.broadcast_id = b.id))
$$;

create or replace function public.ai_broadcasts()
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.manage');
  return jsonb_build_object(
    'can_manage', true,
    'all', public._inbox_segment_size('{}'::jsonb),
    'segments', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'size', public._inbox_segment_size(s.filter)) order by s.created_at)
                          from public.inbox_segments s), '[]'::jsonb),
    'broadcasts', coalesce((select jsonb_agg(public._inbox_broadcast_json(b) order by b.created_at desc)
                            from (select * from public.inbox_broadcasts order by created_at desc limit 100) b), '[]'::jsonb));
end;
$$;

-- One broadcast with who it went to.
create or replace function public.ai_broadcast_get(p_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  b public.inbox_broadcasts;
begin
  perform public.require_permission('inbox.manage');
  select * into b from public.inbox_broadcasts where id = p_id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  return public._inbox_broadcast_json(b) || jsonb_build_object(
    'recipients', coalesce((select jsonb_agg(x.j) from (
      select jsonb_build_object('conversation_id', r.conversation_id, 'name', c.customer_name, 'platform', ch.platform, 'status', r.status,
          'detail', r.detail, 'sent_at', r.sent_at,
          'replied', r.status = 'SENT' and exists (select 1 from public.inbox_messages m where m.conversation_id = r.conversation_id and m.direction = 'IN'
              and m.created_at > r.sent_at and m.created_at <= r.sent_at + interval '72 hours')) as j
      from public.inbox_broadcast_recipients r join public.inbox_conversations c on c.id = r.conversation_id
      join public.inbox_channels ch on ch.id = c.channel_id
      where r.broadcast_id = b.id
      order by case r.status when 'FAILED' then 0 when 'SKIPPED' then 1 when 'SENT' then 2 else 3 end, r.sent_at desc nulls last
      limit 300) x), '[]'::jsonb));
end;
$$;

-- Saves a draft. Nothing is sent.
create or replace function public.ai_broadcast_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_body text := btrim(coalesce(p ->> 'body', ''));
  v_segment uuid := nullif(p ->> 'segment_id', '')::uuid;
  v_segment_name text;
begin
  perform public.require_permission('inbox.manage');
  if length(v_name) not between 1 and 80 then
    raise exception 'VALIDATION: give the broadcast a name (up to 80 characters)' using errcode = '22023';
  end if;
  if length(v_body) not between 1 and 1000 then
    raise exception 'VALIDATION: write the message (up to 1,000 characters)' using errcode = '22023';
  end if;
  if v_segment is not null then
    select name into v_segment_name from public.inbox_segments where id = v_segment;
    if not found then
      raise exception 'VALIDATION: that segment no longer exists' using errcode = '22023';
    end if;
  end if;
  if v_id is null then
    insert into public.inbox_broadcasts (name, body, segment_id, segment_name, created_by)
    values (v_name, v_body, v_segment, v_segment_name, auth.uid()) returning id into v_id;
  else
    update public.inbox_broadcasts set name = v_name, body = v_body, segment_id = v_segment, segment_name = v_segment_name, updated_at = now()
     where id = v_id and status = 'DRAFT';
    if not found then
      raise exception 'VALIDATION: only a draft can be changed' using errcode = '22023';
    end if;
  end if;
  return jsonb_build_object('id', v_id);
end;
$$;

-- Send now, or at a time: fixes who gets it (the segment as it is now, without the contacts who opted out).
create or replace function public.ai_broadcast_start(p_id uuid, p_at timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  b public.inbox_broadcasts;
  v_filter jsonb := '{}'::jsonb;
  v_n integer;
begin
  perform public.require_permission('inbox.manage');
  select * into b from public.inbox_broadcasts where id = p_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if b.status <> 'DRAFT' then
    raise exception 'VALIDATION: this broadcast was already sent or scheduled' using errcode = '22023';
  end if;
  if p_at is not null and p_at > now() + interval '30 days' then
    raise exception 'VALIDATION: schedule it within 30 days' using errcode = '22023';
  end if;
  if b.segment_id is not null then
    select filter into v_filter from public.inbox_segments where id = b.segment_id;
  elsif b.segment_name is not null then
    raise exception 'VALIDATION: its segment was deleted. Choose who gets it again.' using errcode = '22023';
  end if;
  insert into public.inbox_broadcast_recipients (broadcast_id, conversation_id)
  select b.id, c.id from public._inbox_segment_ids(v_filter) s join public.inbox_conversations c on c.id = s
  where not c.marketing_opt_out
  order by c.last_customer_message_at desc nulls last limit 5000
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'VALIDATION: nobody is in this audience' using errcode = '22023';
  end if;
  update public.inbox_broadcasts set status = 'SCHEDULED', filter = v_filter, scheduled_at = greatest(coalesce(p_at, now()), now()), updated_at = now()
   where id = b.id;
  return jsonb_build_object('id', b.id, 'audience', v_n, 'scheduled_at', greatest(coalesce(p_at, now()), now()));
end;
$$;

-- Stops a broadcast: what has not gone yet does not go.
create or replace function public.ai_broadcast_cancel(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n integer;
begin
  perform public.require_permission('inbox.manage');
  update public.inbox_broadcasts set status = 'CANCELLED', finished_at = now(), updated_at = now() where id = p_id and status in ('SCHEDULED', 'SENDING');
  if not found then
    raise exception 'VALIDATION: only a scheduled or sending broadcast can be stopped' using errcode = '22023';
  end if;
  update public.inbox_broadcast_recipients set status = 'SKIPPED', detail = 'The broadcast was stopped' where broadcast_id = p_id and status = 'PENDING';
  get diagnostics v_n = row_count;
  return jsonb_build_object('id', p_id, 'not_sent', v_n);
end;
$$;

create or replace function public.ai_broadcast_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.manage');
  delete from public.inbox_broadcasts where id = p_id and status = 'DRAFT';
  if not found then
    raise exception 'VALIDATION: only a draft can be deleted; sent broadcasts stay as a record' using errcode = '22023';
  end if;
end;
$$;

-- The server: the next few messages of the broadcasts that are due. Each recipient is handed out once.
create or replace function public.inbox_broadcast_claim(p_limit integer default 6)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_out jsonb := '[]'::jsonb;
  v_skip text;
  v_left integer := least(greatest(coalesce(p_limit, 6), 1), 50);
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  -- A message handed out and never confirmed is not sent again: it may have gone.
  update public.inbox_broadcast_recipients set status = 'FAILED', detail = 'No confirmation from the server; not sent again'
   where status = 'SENDING' and claimed_at < now() - interval '10 minutes';
  update public.inbox_broadcasts set status = 'SENDING', started_at = coalesce(started_at, now()), updated_at = now()
   where status = 'SCHEDULED' and scheduled_at <= now();
  for r in
    select x.broadcast_id, x.conversation_id, b.body, c.customer_name, c.marketing_opt_out, c.last_customer_message_at, ch.platform, ch.status as channel_status
    from public.inbox_broadcast_recipients x
    join public.inbox_broadcasts b on b.id = x.broadcast_id and b.status = 'SENDING'
    join public.inbox_conversations c on c.id = x.conversation_id
    join public.inbox_channels ch on ch.id = c.channel_id
    where x.status = 'PENDING'
    order by b.scheduled_at, c.last_customer_message_at desc nulls last
    limit 200
    for update of x skip locked
  loop
    exit when v_left <= 0;
    v_skip := case
      when r.marketing_opt_out then 'Opted out of broadcasts'
      when r.channel_status = 'DISCONNECTED' then 'The channel is disconnected'
      when not public._inbox_reachable(r.platform, r.last_customer_message_at, r.channel_status)
        then 'More than 24 hours since the customer wrote: Meta does not allow it'
      when exists (select 1 from public.inbox_broadcast_recipients o where o.conversation_id = r.conversation_id and o.status in ('SENT', 'SENDING')
                     and o.broadcast_id <> r.broadcast_id and coalesce(o.sent_at, o.claimed_at) > now() - interval '20 hours')
        then 'Already got a broadcast in the last 20 hours' end;
    if v_skip is not null then
      update public.inbox_broadcast_recipients set status = 'SKIPPED', detail = v_skip where broadcast_id = r.broadcast_id and conversation_id = r.conversation_id;
    else
      update public.inbox_broadcast_recipients set status = 'SENDING', claimed_at = now() where broadcast_id = r.broadcast_id and conversation_id = r.conversation_id;
      v_out := v_out || jsonb_build_object('broadcast_id', r.broadcast_id, 'conversation_id', r.conversation_id,
        'text', replace(r.body, '{name}', coalesce(nullif(split_part(btrim(coalesce(r.customer_name, '')), ' ', 1), ''), '')));
      v_left := v_left - 1;
    end if;
  end loop;
  update public.inbox_broadcasts b set status = 'DONE', finished_at = now(), updated_at = now()
   where b.status = 'SENDING' and not exists (select 1 from public.inbox_broadcast_recipients x where x.broadcast_id = b.id and x.status in ('PENDING', 'SENDING'));
  return v_out;
end;
$$;

-- The server: one broadcast message went, or did not.
create or replace function public.inbox_broadcast_sent(p_broadcast uuid, p_conversation uuid, p_ok boolean, p_detail text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  update public.inbox_broadcast_recipients
     set status = case when p_ok then 'SENT' else 'FAILED' end, sent_at = case when p_ok then now() end, detail = left(p_detail, 300)
   where broadcast_id = p_broadcast and conversation_id = p_conversation and status = 'SENDING';
  update public.inbox_broadcasts b set status = 'DONE', finished_at = now(), updated_at = now()
   where b.id = p_broadcast and b.status = 'SENDING'
     and not exists (select 1 from public.inbox_broadcast_recipients x where x.broadcast_id = b.id and x.status in ('PENDING', 'SENDING'));
end;
$$;

-- The every-minute job also has work while a broadcast is due. Patched in place, so its other checks stay.
do $$
declare
  d text := replace(pg_get_functiondef('public.inbox_automation_due()'::regprocedure), E'\r', '');
  v_at text := 'select exists (select 1 from public.inbox_conversations where auto_follow_up_at <= now())';
begin
  if d !~ 'inbox_broadcasts' then
    if position(v_at in d) = 0 then
      raise notice 'inbox_automation_due: its first check was not found; broadcasts go with the next follow-up or automation run';
    else
      execute replace(d, v_at, v_at || chr(10) ||
        '    or exists (select 1 from public.inbox_broadcasts where status in (''SCHEDULED'', ''SENDING'') and scheduled_at <= now())');
    end if;
  end if;
end $$;

-- A broadcast message is named "Broadcast" in the chat. Patched in place.
do $$
declare
  r record;
  d text;
  v_at text := $a$when 'AI_HANDOFF' then 'AI assistant' else$a$;
begin
  for r in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'inbox_record_outgoing' loop
    d := replace(pg_get_functiondef(r.oid), E'\r', '');
    if position($c$'Broadcast'$c$ in d) = 0 and position(v_at in d) > 0 then
      execute replace(d, v_at, $b$when 'AI_HANDOFF' then 'AI assistant' when 'BROADCAST' then 'Broadcast' else$b$);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- agent assignment
create or replace function public._inbox_assignment(p_merchant uuid default null)
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('mode', 'OFF', 'members', '[]'::jsonb, 'paused', '[]'::jsonb, 'new_chat', true, 'handover', true,
           'only_checked_in', false, 'max_open', null)
      || coalesce((select s.assignment from public.inbox_settings s where s.merchant_id = coalesce(p_merchant, public.current_merchant_id()) limit 1), '{}'::jsonb)
$$;

-- Gives an unassigned chat to a team member by the store's rule. Returns who got it (null: nobody, or no rule).
create or replace function public._inbox_auto_assign(p_conversation uuid, p_event text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  a jsonb;
  v_user uuid;
  v_today date := (now() at time zone 'Asia/Dhaka')::date;
begin
  select * into c from public.inbox_conversations where id = p_conversation;
  if not found or c.kind <> 'MESSAGE' or c.assigned_to is not null or c.status = 'DONE' then
    return null;
  end if;
  a := public._inbox_assignment(c.merchant_id);
  if a ->> 'mode' not in ('ROUND_ROBIN', 'LEAST_BUSY')
     or (p_event = 'NEW_CHAT' and not coalesce((a ->> 'new_chat')::boolean, true))
     or (p_event = 'HANDOVER' and not coalesce((a ->> 'handover')::boolean, true)) then
    return null;
  end if;
  select u.id into v_user
  from (select x::uuid as id from jsonb_array_elements_text(a -> 'members') x) u
  join public.profiles pr on pr.id = u.id and pr.is_active and pr.merchant_id = c.merchant_id
  cross join lateral (select count(*) as open_chats from public.inbox_conversations o
                      where o.merchant_id = c.merchant_id and o.assigned_to = u.id and o.status <> 'DONE' and o.kind = 'MESSAGE') n
  where not (a -> 'paused' ? u.id::text)
    and ((a ->> 'max_open') is null or n.open_chats < (a ->> 'max_open')::int)
    and (not coalesce((a ->> 'only_checked_in')::boolean, false) or exists (
      select 1 from public.hr_attendance h where h.merchant_id = c.merchant_id and h.profile_id = u.id and h.work_date = v_today
        and h.check_in_at is not null and h.check_out_at is null))
  order by
    case when a ->> 'mode' = 'LEAST_BUSY' then n.open_chats end,
    (select max(g.id) from public.inbox_assignments g where g.merchant_id = c.merchant_id and g.assigned_to = u.id and g.how = 'RULE') nulls first,
    u.id
  limit 1;
  if v_user is null then
    return null;
  end if;
  perform set_config('app.assign_rule', coalesce(p_event, 'RULE'), true);
  update public.inbox_conversations set assigned_to = v_user, updated_at = now() where id = c.id and assigned_to is null;
  perform set_config('app.assign_rule', '', true);
  return v_user;
end;
$$;

-- Every change of who has a chat is written down.
create or replace function public._inbox_assignment_log()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rule text := nullif(current_setting('app.assign_rule', true), '');
begin
  if new.kind = 'MESSAGE' and new.assigned_to is distinct from old.assigned_to then
    insert into public.inbox_assignments (merchant_id, conversation_id, assigned_to, how, event, actor)
    values (new.merchant_id, new.id, new.assigned_to, case when v_rule is null then 'MANUAL' else 'RULE' end, v_rule,
            case when v_rule is null then (select id from public.profiles where id = auth.uid()) end);
  end if;
  return null;
end;
$$;
drop trigger if exists inbox_conversations_assignment_log on public.inbox_conversations;
create trigger inbox_conversations_assignment_log after update of assigned_to on public.inbox_conversations
  for each row execute function public._inbox_assignment_log();

-- A new chat, and a chat the assistant hands to the team, go to somebody by the rule.
create or replace function public._inbox_assign_new()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.kind = 'MESSAGE' and new.assigned_to is null then
    perform public._inbox_auto_assign(new.id, 'NEW_CHAT');
  end if;
  return null;
end;
$$;
drop trigger if exists inbox_conversations_assign_new on public.inbox_conversations;
create trigger inbox_conversations_assign_new after insert on public.inbox_conversations
  for each row execute function public._inbox_assign_new();

create or replace function public._inbox_assign_handover()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.queue in ('UNREPLIED', 'TICKET', 'PREORDER', 'PAYMENT') and new.queue is distinct from old.queue then
    perform public._inbox_auto_assign(new.conversation_id, 'HANDOVER');
  end if;
  return null;
end;
$$;
-- Named to run after the setup's own trigger (ai_conversations_assign_handover, which gives a handed-over chat to the
-- person chosen in the setup): that person keeps it, and the rule only takes a chat nobody has.
drop trigger if exists ai_conversations_zz_assign_by_rule on public.ai_conversations;
create trigger ai_conversations_zz_assign_by_rule after update of queue on public.ai_conversations
  for each row execute function public._inbox_assign_handover();

create or replace function public.ai_assignment_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mode text := upper(coalesce(p ->> 'mode', 'OFF'));
  v_members jsonb;
  v_paused jsonb;
  v_max integer := case when (p ->> 'max_open') ~ '^[0-9]{1,4}$' then (p ->> 'max_open')::int end;
  v_new jsonb;
begin
  perform public.require_permission('inbox.manage');
  if v_mode not in ('OFF', 'ROUND_ROBIN', 'LEAST_BUSY') then
    raise exception 'VALIDATION: choose how chats are shared out' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(pr.id::text order by pr.full_name), '[]'::jsonb) into v_members
  from public.profiles pr where pr.is_active and pr.id::text in (select jsonb_array_elements_text(case when jsonb_typeof(p -> 'members') = 'array' then p -> 'members' else '[]'::jsonb end));
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_paused
  from jsonb_array_elements_text(case when jsonb_typeof(p -> 'paused') = 'array' then p -> 'paused' else '[]'::jsonb end) x where v_members ? x;
  if v_mode <> 'OFF' and jsonb_array_length(v_members) = 0 then
    raise exception 'VALIDATION: choose at least one team member to share chats between' using errcode = '22023';
  end if;
  if v_max is not null and v_max not between 1 and 500 then
    raise exception 'VALIDATION: the most open chats per person is between 1 and 500' using errcode = '22023';
  end if;
  v_new := jsonb_build_object('mode', v_mode, 'members', v_members, 'paused', v_paused,
    'new_chat', coalesce((p ->> 'new_chat')::boolean, true), 'handover', coalesce((p ->> 'handover')::boolean, true),
    'only_checked_in', coalesce((p ->> 'only_checked_in')::boolean, false), 'max_open', v_max);
  insert into public.inbox_settings (assignment, updated_by) values (v_new, auth.uid())
  on conflict (merchant_id) do update set assignment = excluded.assignment, updated_by = excluded.updated_by, updated_at = now();
  return v_new;
end;
$$;

-- Shares out the open chats nobody has, oldest waiting first.
create or replace function public.ai_assign_now()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_n integer := 0;
begin
  perform public.require_permission('inbox.manage');
  if (public._inbox_assignment() ->> 'mode') = 'OFF' then
    raise exception 'VALIDATION: turn a sharing rule on first' using errcode = '22023';
  end if;
  for r in select id from public.inbox_conversations
           where kind = 'MESSAGE' and status <> 'DONE' and assigned_to is null
           order by awaiting_since nulls last, last_message_at desc nulls last limit 300 loop
    if public._inbox_auto_assign(r.id, 'ASSIGN_NOW') is not null then
      v_n := v_n + 1;
    end if;
  end loop;
  return jsonb_build_object('assigned', v_n);
end;
$$;

-- The team in the inbox: who has what now, and what each did in the period.
create or replace function public.ai_team(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_from timestamptz := coalesce(p_from, date_trunc('day', now() at time zone 'Asia/Dhaka') at time zone 'Asia/Dhaka');
  v_to timestamptz := coalesce(p_to, clock_timestamp());
  v_today date := (now() at time zone 'Asia/Dhaka')::date;
  a jsonb := public._inbox_assignment();
  v_report jsonb;
begin
  perform public.require_permission('inbox.manage');
  v_report := public.inbox_report(v_from, v_to);
  return jsonb_build_object(
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'assignment', a,
    'attendance', exists (select 1 from public.hr_attendance h where h.work_date >= v_today - 14),
    'unassigned', (select jsonb_build_object('open', count(*), 'waiting', count(*) filter (where awaiting_since is not null),
                     'oldest_wait', min(awaiting_since))
                   from public.inbox_conversations where kind = 'MESSAGE' and status <> 'DONE' and assigned_to is null),
    'by_rule', (select count(*) from public.inbox_assignments g where g.how = 'RULE' and g.created_at >= v_from and g.created_at < v_to),
    'by_hand', (select count(*) from public.inbox_assignments g where g.how = 'MANUAL' and g.assigned_to is not null and g.created_at >= v_from and g.created_at < v_to),
    'recent', coalesce((select jsonb_agg(x.j) from (
        select jsonb_build_object('at', g.created_at, 'how', g.how, 'event', g.event,
          'to', (select coalesce(nullif(full_name, ''), email) from public.profiles where id = g.assigned_to),
          'by', (select coalesce(nullif(full_name, ''), email) from public.profiles where id = g.actor),
          'conversation_id', g.conversation_id, 'customer', (select customer_name from public.inbox_conversations where id = g.conversation_id)) as j
        from public.inbox_assignments g order by g.created_at desc limit 30) x), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', pr.id, 'name', coalesce(nullif(pr.full_name, ''), pr.email), 'role', ro.name,
        'in_rule', a -> 'members' ? pr.id::text, 'paused', a -> 'paused' ? pr.id::text,
        'checked_in', exists (select 1 from public.hr_attendance h where h.profile_id = pr.id and h.work_date = v_today and h.check_in_at is not null and h.check_out_at is null),
        'last_seen_at', pr.last_seen_at,
        'open_chats', (select count(*) from public.inbox_conversations o where o.assigned_to = pr.id and o.status <> 'DONE' and o.kind = 'MESSAGE'),
        'waiting', (select count(*) from public.inbox_conversations o where o.assigned_to = pr.id and o.status <> 'DONE' and o.kind = 'MESSAGE' and o.awaiting_since is not null),
        'oldest_wait', (select min(o.awaiting_since) from public.inbox_conversations o where o.assigned_to = pr.id and o.status <> 'DONE' and o.kind = 'MESSAGE'),
        'replies', coalesce((t.j ->> 'replies')::int, 0), 'chats', coalesce((t.j ->> 'chats')::int, 0),
        'first_replies', coalesce((t.j ->> 'first_replies')::int, 0), 'first_reply_median_s', (t.j ->> 'first_reply_median_s')::int,
        'orders', (select count(*) from public.orders o join public.inbox_conversations c on c.linked_order_id = o.id
                   where o.created_by = pr.id and o.created_at >= v_from and o.created_at < v_to and o.status::text <> 'CANCELLED'),
        'assigned', (select count(*) from public.inbox_assignments g where g.assigned_to = pr.id and g.created_at >= v_from and g.created_at < v_to))
        order by coalesce((t.j ->> 'replies')::int, 0) desc, pr.full_name)
      from public.profiles pr join public.roles ro on ro.id = pr.role_id
      left join lateral (select x as j from jsonb_array_elements(v_report -> 'team') x where (x ->> 'user_id')::uuid = pr.id limit 1) t on true
      where pr.is_active and pr.deleted_at is null and pr.removed_at is null
        and (ro.code = 'OWNER' or exists (select 1 from public.role_permissions rp join public.permissions pm on pm.id = rp.permission_id
                                          where rp.role_id = ro.id and pm.code = 'inbox.reply'))), '[]'::jsonb));
end;
$$;

-- A store that is emptied (Super Admin) loses these too.
do $$
declare
  d text := replace(pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure), E'\r', '');
  v_at text := '    delete from public.inbox_flows where merchant_id = p_merchant;';
begin
  if d !~ 'inbox_broadcasts' then
    if position(v_at in d) = 0 then
      raise notice 'platform_store_reset: the inbox step was not found; broadcasts and segments are not part of a reset';
    else
      d := replace(d, v_at,
        '    delete from public.inbox_broadcasts where merchant_id = p_merchant;' || chr(10) ||
        '    delete from public.inbox_segments where merchant_id = p_merchant;' || chr(10) ||
        '    delete from public.inbox_assignments where merchant_id = p_merchant;' || chr(10) || v_at);
      execute d;
    end if;
  end if;
end $$;

revoke all on function public._inbox_segment_clean(jsonb), public._inbox_segment_ids(jsonb), public._inbox_reachable(text, timestamptz, text),
  public._inbox_segment_size(jsonb), public._inbox_broadcast_json(public.inbox_broadcasts), public._inbox_assignment(uuid),
  public._inbox_auto_assign(uuid, text), public._inbox_assignment_log(), public._inbox_assign_new(), public._inbox_assign_handover()
  from public, anon, authenticated;
revoke all on function public.ai_segments(), public.ai_segment_preview(jsonb), public.ai_segment_save(jsonb), public.ai_segment_delete(uuid),
  public.ai_contacts(jsonb), public.ai_contact_opt(uuid, boolean), public.ai_broadcasts(), public.ai_broadcast_get(uuid), public.ai_broadcast_save(jsonb),
  public.ai_broadcast_start(uuid, timestamptz), public.ai_broadcast_cancel(uuid), public.ai_broadcast_delete(uuid),
  public.ai_assignment_save(jsonb), public.ai_assign_now(), public.ai_team(timestamptz, timestamptz) from public, anon;
grant execute on function public.ai_segments(), public.ai_segment_preview(jsonb), public.ai_segment_save(jsonb), public.ai_segment_delete(uuid),
  public.ai_contacts(jsonb), public.ai_contact_opt(uuid, boolean), public.ai_broadcasts(), public.ai_broadcast_get(uuid), public.ai_broadcast_save(jsonb),
  public.ai_broadcast_start(uuid, timestamptz), public.ai_broadcast_cancel(uuid), public.ai_broadcast_delete(uuid),
  public.ai_assignment_save(jsonb), public.ai_assign_now(), public.ai_team(timestamptz, timestamptz) to authenticated, service_role;
revoke all on function public.inbox_broadcast_claim(integer), public.inbox_broadcast_sent(uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.inbox_broadcast_claim(integer), public.inbox_broadcast_sent(uuid, uuid, boolean, text) to service_role;

select public._tenancy_own_functions();
