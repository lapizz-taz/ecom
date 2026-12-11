-- SQL 19 (11 Dec 2026). Run after SQL 18. Safe to run again.
--
-- From the owner's list of 11 Dec 2026:
--   1. Version Control: an old training version can be moved to the trash. It stays there for 14 days (it can be put
--      back any time before that) and is then deleted for good. The version customers are answered from can never
--      be trashed, and a version number is never used twice.
--   2. The AI Messaging Pro package costs ৳7,000 (it was ৳7,800), only where nobody changed its price.
--   3. Super Admin: one store's AI usage (answers, failed tries, hand-overs and credits used per day; every credit
--      added or taken away, with who and why), and across stores the answers that were slow and the chats that have
--      waited too long for a person.
-- Deleting a trashed version after 14 days is the only thing here that removes data, and only what a manager put in
-- the trash themselves.

-- ---------------------------------------------------------------- 1. version trash
alter table public.ai_training_versions add column if not exists trashed_at timestamptz;
alter table public.ai_training_versions add column if not exists trashed_by uuid references public.profiles(id) on delete set null;
create index if not exists ai_training_versions_trash_idx on public.ai_training_versions (trashed_at) where trashed_at is not null;

-- The history also says who moved a version to the trash, who put it back, and when it was deleted.
alter table public.ai_training_audit drop constraint if exists ai_training_audit_action_check;
alter table public.ai_training_audit add constraint ai_training_audit_action_check
  check (action in ('SAVED', 'PUBLISHED', 'RESTORED', 'RENAMED', 'AUTOSAVED', 'INITIAL', 'TRASHED', 'UNTRASHED', 'DELETED'));

-- A version that goes live is never in the trash (so the 14-day deletion can never reach the live version).
create or replace function public._ai_training_live_untrash()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.status = 'PUBLISHED' then
    new.trashed_at := null;
    new.trashed_by := null;
  end if;
  return new;
end;
$$;
drop trigger if exists ai_training_versions_live_untrash on public.ai_training_versions;
create trigger ai_training_versions_live_untrash before insert or update on public.ai_training_versions
  for each row execute function public._ai_training_live_untrash();

-- A version number is never used twice: the next one is above every number the store ever had (the history keeps the
-- numbers of deleted versions). Patched in place, so whatever else the function does stays.
do $$
declare
  v_def text := replace(pg_get_functiondef('public._ai_training_insert(uuid, jsonb, text, text, text, uuid, uuid)'::regprocedure), E'\r', '');
  v_old text := 'select coalesce(max(number), 0) + 1 into v_number from public.ai_training_versions where merchant_id = p_merchant;';
  v_new text := 'select greatest(coalesce((select max(number) from public.ai_training_versions where merchant_id = p_merchant), 0),'
    || ' coalesce((select max(version_number) from public.ai_training_audit where merchant_id = p_merchant), 0)) + 1 into v_number;';
begin
  if position(v_new in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise notice '_ai_training_insert: the line that picks the next number was not found; a deleted version''s number could be used again';
    return;
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- Deletes this store's versions that have been in the trash for 14 days (never the live one). Returns how many.
create or replace function public._ai_training_purge_store()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_training_versions;
  n integer := 0;
begin
  for v in select * from public.ai_training_versions
           where merchant_id = public.current_merchant_id() and trashed_at is not null and trashed_at < now() - interval '14 days' and status <> 'PUBLISHED'
           for update skip locked loop
    perform public._ai_training_audit(v, 'DELETED', 'Deleted after 14 days in the trash · ' || v.name, null);
    delete from public.ai_training_versions where id = v.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

insert into public.tenancy_exempt_functions (name, reason) values
  ('_platform_ai_training_purge', 'The daily job: deletes training versions that have been in the trash for 14 days, in every store; no caller, no input, never the live version'),
  ('platform_ai_usage', 'Super Admin: one store''s AI usage and credit history; checks the platform permission and that the employee may see that store')
on conflict (name) do nothing;

-- The daily job: the same, for every store.
create or replace function public._platform_ai_training_purge()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_training_versions;
  n integer := 0;
begin
  for v in select * from public.ai_training_versions
           where trashed_at is not null and trashed_at < now() - interval '14 days' and status <> 'PUBLISHED'
           for update skip locked loop
    -- Written here, not through the store's own helper: the job runs for no one store.
    insert into public.ai_training_audit (merchant_id, version_id, version_number, action, detail, actor)
    values (v.merchant_id, v.id, v.number, 'DELETED', left('Deleted after 14 days in the trash · ' || v.name, 500), null);
    delete from public.ai_training_versions where id = v.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Versions, with the trash listed apart (and what is past its 14 days never shown, even before the job removed it).
create or replace function public.ai_training_view()
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_pub public.ai_training_versions;
  v_work jsonb;
  v_latest jsonb;
begin
  perform public.require_permission('inbox.view');
  v_pub := public._ai_training_published();
  v_work := public._ai_training_working();
  select snapshot into v_latest from public.ai_training_versions where merchant_id = v_merchant and trashed_at is null order by number desc limit 1;
  return jsonb_build_object(
    'can_manage', public.has_permission('inbox.manage'),
    'config', coalesce(v_work -> 'settings' -> 'config', '{}'::jsonb),
    'published', case when v_pub.id is not null then jsonb_build_object('id', v_pub.id, 'number', v_pub.number, 'name', v_pub.name, 'published_at', v_pub.published_at,
      'published_by_name', (select full_name from public.profiles where id = v_pub.published_by)) end,
    -- What the draft has that the published version does not (nothing published yet: everything is new).
    'unpublished', case when v_pub.id is null then null else public._ai_training_diff(v_pub.snapshot, v_work) end,
    -- Whether the draft was changed since the latest saved version.
    'unsaved', v_latest is null or (public._ai_training_diff(v_latest, v_work) ->> 'total')::int > 0,
    'counts', jsonb_build_object('examples', jsonb_array_length(v_work -> 'examples'), 'documents', jsonb_array_length(v_work -> 'documents'),
      'groups', jsonb_array_length(v_work -> 'product_map')),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'number', v.number, 'name', v.name, 'note', v.note, 'status', v.status,
        'changes', v.changes, 'based_on_number', (select b.number from public.ai_training_versions b where b.id = v.based_on),
        'created_at', v.created_at, 'created_by_name', (select full_name from public.profiles where id = v.created_by),
        'published_at', v.published_at, 'published_by_name', (select full_name from public.profiles where id = v.published_by),
        'counts', jsonb_build_object('examples', jsonb_array_length(coalesce(v.snapshot -> 'examples', '[]'::jsonb)),
          'documents', jsonb_array_length(coalesce(v.snapshot -> 'documents', '[]'::jsonb)),
          'groups', jsonb_array_length(coalesce(v.snapshot -> 'product_map', '[]'::jsonb)))) order by v.number desc)
      from public.ai_training_versions v where v.merchant_id = v_merchant and v.trashed_at is null), '[]'::jsonb),
    -- The trash: kept 14 days from the day it was moved there, then deleted.
    'trash_days', 14,
    'trash', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'number', v.number, 'name', v.name, 'note', v.note, 'status', v.status,
        'created_at', v.created_at, 'trashed_at', v.trashed_at, 'trashed_by_name', (select full_name from public.profiles where id = v.trashed_by),
        'delete_at', v.trashed_at + interval '14 days',
        'days_left', least(greatest(ceil(extract(epoch from (v.trashed_at + interval '14 days' - now())) / 86400.0)::int, 0), 14)) order by v.trashed_at desc)
      from public.ai_training_versions v
      where v.merchant_id = v_merchant and v.trashed_at is not null and v.trashed_at >= now() - interval '14 days'), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'version_number', a.version_number, 'detail', a.detail, 'at', a.created_at,
        'by_name', (select full_name from public.profiles where id = a.actor)) order by a.created_at desc)
      from (select * from public.ai_training_audit where merchant_id = v_merchant order by created_at desc limit 50) a), '[]'::jsonb));
end;
$$;

-- Move a saved version to the trash (managers). Never the version customers are answered from.
create or replace function public.ai_training_trash(p_version uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v public.ai_training_versions;
begin
  perform public.require_permission('inbox.manage');
  perform pg_advisory_xact_lock(hashtextextended('ai_training:' || v_merchant::text, 0));
  select * into v from public.ai_training_versions where id = p_version and merchant_id = v_merchant;
  if v.id is null then
    raise exception 'NOT_FOUND: that version does not exist' using errcode = 'P0002';
  end if;
  if v.status = 'PUBLISHED' then
    raise exception 'VERSION_LIVE: customers are answered from Version %. Publish another version first, then this one can go to the trash.', v.number using errcode = 'P0001';
  end if;
  if v.trashed_at is null then
    update public.ai_training_versions set trashed_at = clock_timestamp(), trashed_by = auth.uid() where id = v.id returning * into v;
    perform public._ai_training_audit(v, 'TRASHED', 'Moved to the trash · ' || v.name || ' · deleted after 14 days');
  end if;
  perform public._ai_training_purge_store();
  return public.ai_training_view() || jsonb_build_object('trashed', v.id);
end;
$$;

-- Put a version back from the trash (managers), any time in its 14 days.
create or replace function public.ai_training_untrash(p_version uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v public.ai_training_versions;
begin
  perform public.require_permission('inbox.manage');
  perform pg_advisory_xact_lock(hashtextextended('ai_training:' || v_merchant::text, 0));
  select * into v from public.ai_training_versions where id = p_version and merchant_id = v_merchant;
  if v.id is null or (v.trashed_at is not null and v.trashed_at < now() - interval '14 days') then
    raise exception 'NOT_FOUND: that version is no longer in the trash' using errcode = 'P0002';
  end if;
  if v.trashed_at is not null then
    update public.ai_training_versions set trashed_at = null, trashed_by = null where id = v.id returning * into v;
    perform public._ai_training_audit(v, 'UNTRASHED', 'Put back from the trash · ' || v.name);
  end if;
  perform public._ai_training_purge_store();
  return public.ai_training_view() || jsonb_build_object('restored', v.id);
end;
$$;

-- Once a day, where the database can schedule jobs.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron missing: ai-training-trash not scheduled (trashed versions are deleted when someone next uses the trash)';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'ai-training-trash';
  perform cron.schedule('ai-training-trash', '41 21 * * *', 'select public._platform_ai_training_purge()');
end $$;

-- ---------------------------------------------------------------- 2. the ৳7,000 package
-- AI Messaging Pro: ৳7,000 for 10,000 credits. Only where the price is still the ৳7,800 it was created with.
update public.credit_packages set price = 7000
where credit_type = 'AI' and name = 'AI Messaging Pro' and price = 7800;

-- ---------------------------------------------------------------- 3. Super Admin: usage, slow and missing replies
-- One store's AI usage: per day, and every credit added or taken away (never a customer's words).
create or replace function public.platform_ai_usage(p_merchant uuid, p_days int default 30)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_days int := least(greatest(coalesce(p_days, 30), 1), 90);
  v_since timestamptz := now() - make_interval(days => v_days);
  m public.merchants;
begin
  perform public._platform_require('credits', 'view');
  select * into m from public.merchants where id = p_merchant and deleted_at is null and id in (select public._platform_merchant_ids());
  if m.id is null then
    raise exception 'NOT_FOUND: that store does not exist, or you may not see it' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'store', m.name, 'store_id', m.id, 'days', v_days,
    'unlimited', coalesce(m.ai_unlimited, false),
    'feature_on', public._platform_ai_feature(m.id),
    'balance', coalesce((select l.balance_after from public.credit_ledger l where l.merchant_id = m.id and l.credit_type = 'AI' order by l.id desc limit 1), 0),
    'totals', (select jsonb_build_object(
        'replies', count(*) filter (where r.status = 'REPLIED'), 'failed', count(*) filter (where r.status = 'FAILED'),
        'handed_over', count(*) filter (where r.status = 'HANDED_OVER'), 'slow', count(*) filter (where r.status = 'REPLIED' and r.ms >= 20000),
        'median_ms', (percentile_cont(0.5) within group (order by r.ms) filter (where r.status = 'REPLIED' and r.ms is not null))::int)
      from public.ai_runs r where r.merchant_id = m.id and not r.preview and r.created_at > v_since),
    'credits_used', (select coalesce(-sum(l.amount), 0) from public.credit_ledger l
                     where l.merchant_id = m.id and l.credit_type = 'AI' and l.kind = 'USAGE' and l.created_at > v_since),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'replies', d.replies, 'failed', d.failed, 'handed_over', d.handed_over,
        'credits', coalesce((select -sum(l.amount) from public.credit_ledger l where l.merchant_id = m.id and l.credit_type = 'AI' and l.kind = 'USAGE'
                             and (l.created_at at time zone 'Asia/Dhaka')::date = d.day), 0)) order by d.day desc)
      from (select (r.created_at at time zone 'Asia/Dhaka')::date as day, count(*) filter (where r.status = 'REPLIED') as replies,
              count(*) filter (where r.status = 'FAILED') as failed, count(*) filter (where r.status = 'HANDED_OVER') as handed_over
            from public.ai_runs r where r.merchant_id = m.id and not r.preview and r.created_at > v_since group by 1) d), '[]'::jsonb),
    -- Every credit added or taken away by a person or a purchase (the per-answer deductions are in by_day).
    'ledger', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'amount', l.amount, 'balance_after', l.balance_after, 'reason', l.reason,
        'by', coalesce((select p.full_name from public.profiles p where p.id = l.actor_id), initcap(l.actor_kind)), 'expires_at', l.expires_at, 'created_at', l.created_at)
        order by l.id desc)
      from (select * from public.credit_ledger where merchant_id = m.id and credit_type = 'AI' and kind <> 'USAGE' order by id desc limit 50) l), '[]'::jsonb));
end;
$$;

-- Failed answers (as before), and now also: answers that took 20 seconds or more, and chats that have waited more than
-- 30 minutes for a person, per store. No customer text anywhere: counts, times, the store and the error only.
create or replace function public.platform_ai_health(p_days int default 7)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30));
begin
  perform public._platform_require('credits', 'view');
  return jsonb_build_object(
    'days', least(greatest(coalesce(p_days, 7), 1), 30),
    -- May each store use AI Messaging (the feature switch)?
    'features', coalesce((select jsonb_object_agg(m.id, public._platform_ai_feature(m.id)) from public.merchants m
                          where m.deleted_at is null and m.id in (select public._platform_merchant_ids())), '{}'::jsonb),
    -- The same failure counted across stores, most frequent first (no customer text: the error only).
    'kinds', coalesce((select jsonb_agg(k order by (k ->> 'count')::int desc) from (
        select jsonb_build_object('error', left(coalesce(nullif(btrim(r.error), ''), 'No error text'), 160), 'count', count(*), 'stores', count(distinct r.merchant_id),
          'last_at', max(r.created_at)) as k
        from public.ai_runs r
        where r.status = 'FAILED' and not r.preview and r.created_at > v_since and r.merchant_id in (select public._platform_merchant_ids())
        group by left(coalesce(nullif(btrim(r.error), ''), 'No error text'), 160)
        order by count(*) desc limit 20) x), '[]'::jsonb),
    -- The latest failed answers, with the store and the error (no customer message, no reply text).
    'recent', coalesce((select jsonb_agg(e order by e ->> 'at' desc) from (
        select jsonb_build_object('id', r.id, 'at', r.created_at, 'store', m.name, 'store_id', m.id, 'error', left(coalesce(r.error, ''), 300), 'model', r.model, 'ms', r.ms) as e
        from public.ai_runs r join public.merchants m on m.id = r.merchant_id
        where r.status = 'FAILED' and not r.preview and r.created_at > v_since and r.merchant_id in (select public._platform_merchant_ids())
        order by r.created_at desc limit 100) y), '[]'::jsonb),
    -- Chats waiting for a person now, per store (failed answers, hand-overs).
    'waiting', coalesce((select jsonb_agg(w order by (w ->> 'unreplied')::int desc) from (
        select jsonb_build_object('store', m.name, 'store_id', m.id, 'unreplied', count(*)) as w
        from public.ai_conversations a join public.merchants m on m.id = a.merchant_id
        where a.queue = 'UNREPLIED' and a.merchant_id in (select public._platform_merchant_ids())
        group by m.id, m.name) z), '[]'::jsonb),
    -- Slow answers: how many took 20 seconds or more, per store, with the usual and the longest time.
    'slow', coalesce((select jsonb_agg(s order by (s ->> 'slow')::int desc) from (
        select jsonb_build_object('store', m.name, 'store_id', m.id, 'replies', count(*), 'slow', count(*) filter (where r.ms >= 20000),
          'median_ms', (percentile_cont(0.5) within group (order by r.ms))::int, 'max_ms', max(r.ms)) as s
        from public.ai_runs r join public.merchants m on m.id = r.merchant_id
        where r.status = 'REPLIED' and not r.preview and r.ms is not null and r.created_at > v_since and r.merchant_id in (select public._platform_merchant_ids())
        group by m.id, m.name having count(*) filter (where r.ms >= 20000) > 0) q), '[]'::jsonb),
    -- Missing replies: chats that have waited more than 30 minutes for a person, per store, with the longest wait and why.
    'missing', coalesce((select jsonb_agg(w order by (w ->> 'count')::int desc) from (
        select jsonb_build_object('store', m.name, 'store_id', m.id, 'count', count(*), 'oldest_at', min(coalesce(a.queue_at, a.updated_at)),
          'reasons', (select jsonb_agg(jsonb_build_object('reason', x.reason, 'count', x.n) order by x.n desc) from (
              select left(coalesce(nullif(btrim(b.unreplied_reason), ''), 'Passed to the team'), 80) as reason, count(*) as n
              from public.ai_conversations b
              where b.merchant_id = m.id and b.queue = 'UNREPLIED' and coalesce(b.queue_at, b.updated_at) < now() - interval '30 minutes'
              group by 1 order by count(*) desc limit 5) x)) as w
        from public.ai_conversations a join public.merchants m on m.id = a.merchant_id
        where a.queue = 'UNREPLIED' and coalesce(a.queue_at, a.updated_at) < now() - interval '30 minutes' and a.merchant_id in (select public._platform_merchant_ids())
        group by m.id, m.name) u), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public._ai_training_live_untrash() from public, anon, authenticated;
revoke all on function public._ai_training_purge_store() from public, anon, authenticated;
revoke all on function public._platform_ai_training_purge() from public, anon, authenticated;
grant execute on function public._platform_ai_training_purge() to service_role;
revoke all on function public.ai_training_trash(uuid) from public, anon;
revoke all on function public.ai_training_untrash(uuid) from public, anon;
revoke all on function public.platform_ai_usage(uuid, int) from public, anon;
grant execute on function public.ai_training_trash(uuid), public.ai_training_untrash(uuid), public.platform_ai_usage(uuid, int) to authenticated, service_role;

-- Functions that act for one store are owned by the store-scoped role (the two named above keep the migration owner).
select public._tenancy_own_functions();
