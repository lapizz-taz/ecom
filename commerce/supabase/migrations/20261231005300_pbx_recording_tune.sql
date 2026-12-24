-- SQL 65: Cloud Calling call recording and caller tune.
--
-- Recording (off until a manager turns it on, per phone line): the gateway records the
-- two sides of an answered call, makes a small MP3 and uploads it to the private bucket
-- pbx-audio at <merchant>/recordings/<YYYY-MM>/<call id>.mp3 through a signed upload link
-- the server function makes. Owners, admins (pbx.manage) and whoever sees call tracking
-- (calls.view) play it through a 5-minute signed link. Recordings are deleted for good
-- after the line's "keep for" days (7 to 365; a daily job), and the row says when.
--
-- Caller tune: a WAV the manager uploads (made 8 kHz mono in the browser) to
-- <merchant>/tunes/<business id>/tune.wav. An incoming caller hears it while agents ring.
-- The recording notice (notice.wav, the same way) plays to both sides when a recorded
-- call is joined, and is in the recording.
--
-- Safe to run again. Run after SQL 64.

alter table public.pbx_businesses
  add column if not exists record_calls boolean not null default false,
  add column if not exists record_keep_days int not null default 90,
  add column if not exists tune_path text,
  add column if not exists tune_updated_at timestamptz,
  add column if not exists notice_path text,
  add column if not exists notice_updated_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pbx_businesses_record_keep_days_check') then
    alter table public.pbx_businesses add constraint pbx_businesses_record_keep_days_check check (record_keep_days between 7 and 365);
  end if;
end $$;

alter table public.pbx_call_records
  add column if not exists recording_wanted boolean not null default false,
  add column if not exists recording_path text,
  add column if not exists recording_bytes int,
  add column if not exists recording_seconds numeric(10,1),
  add column if not exists recording_at timestamptz,
  add column if not exists recording_deleted_at timestamptz;
create index if not exists pbx_calls_recording_idx on public.pbx_call_records(recording_at)
  where recording_path is not null and recording_deleted_at is null;

-- ---------------------------------------------------------------- private bucket
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pbx-audio', 'pbx-audio', false, 31457280, array['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/wave'])
on conflict (id) do nothing;

drop policy if exists "pbx audio read" on storage.objects;
create policy "pbx audio read" on storage.objects for select to authenticated
  using (bucket_id = 'pbx-audio' and (storage.foldername(name))[1] = (select public.current_merchant_id())::text
         and (((storage.foldername(name))[2] = 'tunes' and (select public.has_permission('pbx.manage')))
           or ((storage.foldername(name))[2] = 'recordings'
               and ((select public.has_permission('pbx.manage')) or (select public.has_permission('calls.view'))))));
-- Staff only ever write tunes; recordings come from the gateway through a signed upload link.
drop policy if exists "pbx audio write" on storage.objects;
create policy "pbx audio write" on storage.objects for insert to authenticated
  with check (bucket_id = 'pbx-audio' and (storage.foldername(name))[1] = (select public.current_merchant_id())::text
              and (storage.foldername(name))[2] = 'tunes' and (select public.has_permission('pbx.manage')));
drop policy if exists "pbx audio replace" on storage.objects;
create policy "pbx audio replace" on storage.objects for update to authenticated
  using (bucket_id = 'pbx-audio' and (storage.foldername(name))[1] = (select public.current_merchant_id())::text
         and (storage.foldername(name))[2] = 'tunes' and (select public.has_permission('pbx.manage')))
  with check (bucket_id = 'pbx-audio' and (storage.foldername(name))[1] = (select public.current_merchant_id())::text
              and (storage.foldername(name))[2] = 'tunes' and (select public.has_permission('pbx.manage')));
drop policy if exists "pbx audio remove" on storage.objects;
create policy "pbx audio remove" on storage.objects for delete to authenticated
  using (bucket_id = 'pbx-audio' and (storage.foldername(name))[1] = (select public.current_merchant_id())::text
         and (storage.foldername(name))[2] = 'tunes' and (select public.has_permission('pbx.manage')));

-- The Cloudflare file store (staging) asks file_access; it cannot tell folders apart, so
-- writes there need pbx.manage and recordings are only ever written by the server.
do $$
declare
  v text := replace(pg_get_functiondef('public.file_access(text,text)'::regprocedure), E'\r', '');
  v_at text := '    when ''documents'' then case p_action';
begin
  if position('pbx-audio' in v) > 0 then
    return;
  end if;
  if position(v_at in v) = 0 then
    raise notice 'pbx recording: file_access has changed; the Cloudflare file store does not know pbx-audio (Supabase Storage is not affected)';
    return;
  end if;
  v := replace(v, v_at, $b$    when 'pbx-audio' then case p_action
      when 'read' then public.has_permission('pbx.manage') or public.has_permission('calls.view')
      when 'write' then public.has_permission('pbx.manage')
      when 'delete' then public.has_permission('pbx.manage') end
$b$ || v_at);
  execute v;
end $$;

-- ---------------------------------------------------------------- helpers
create or replace function public._vd_audio_path(p_business uuid, p_kind text)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select public.current_merchant_id()::text || '/tunes/' || p_business::text || '/' || p_kind || '.wav'
$$;

create or replace function public._vd_media_json(b public.pbx_businesses)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'recordCalls', b.record_calls, 'recordKeepDays', b.record_keep_days,
    'tune', case when b.tune_path is null then null else jsonb_build_object('path', b.tune_path, 'updatedAt', b.tune_updated_at) end,
    'notice', case when b.notice_path is null then null else jsonb_build_object('path', b.notice_path, 'updatedAt', b.notice_updated_at) end)
$$;

-- ---------------------------------------------------------------- settings (managers)
create or replace function public.pbx_set_business_settings(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := public._vd_business(nullif(p ->> 'business_id', '')::uuid);
  b public.pbx_businesses;
  v_kind text;
  v_path text;
begin
  perform public.require_permission('pbx.manage');
  if p ? 'max_call_minutes' and coalesce((p ->> 'max_call_minutes')::int, 0) not between 1 and 120 then
    raise exception 'VALIDATION: the longest call must be 1–120 minutes' using errcode = '22023';
  end if;
  if p ? 'record_keep_days' and coalesce((p ->> 'record_keep_days')::int, 0) not between 7 and 365 then
    raise exception 'VALIDATION: keep recordings for 7 to 365 days' using errcode = '22023';
  end if;
  if p ? 'record_calls' and jsonb_typeof(p -> 'record_calls') <> 'boolean' then
    raise exception 'VALIDATION: record_calls must be true or false' using errcode = '22023';
  end if;
  -- An audio file is set only at its own fixed place in this store's folder, or cleared (null).
  foreach v_kind in array array['tune', 'notice'] loop
    if p ? (v_kind || '_path') then
      v_path := p ->> (v_kind || '_path');
      if v_path is not null and v_path <> public._vd_audio_path(v_id, v_kind) then
        raise exception 'VALIDATION: the % file is not in this line''s folder', v_kind using errcode = '22023';
      end if;
    end if;
  end loop;

  update public.pbx_businesses set
    max_call_minutes = coalesce((p ->> 'max_call_minutes')::int, max_call_minutes),
    record_calls = coalesce((p ->> 'record_calls')::boolean, record_calls),
    record_keep_days = coalesce((p ->> 'record_keep_days')::int, record_keep_days),
    tune_path = case when p ? 'tune_path' then p ->> 'tune_path' else tune_path end,
    tune_updated_at = case when p ? 'tune_path' then case when p ->> 'tune_path' is null then null else now() end else tune_updated_at end,
    notice_path = case when p ? 'notice_path' then p ->> 'notice_path' else notice_path end,
    notice_updated_at = case when p ? 'notice_path' then case when p ->> 'notice_path' is null then null else now() end else notice_updated_at end
  where id = v_id returning * into b;
  perform public.log_audit('pbx.business_settings', 'pbx_business', b.id::text, null, jsonb_build_object(
    'max_call_minutes', b.max_call_minutes, 'record_calls', b.record_calls, 'record_keep_days', b.record_keep_days,
    'tune', b.tune_path is not null, 'notice', b.notice_path is not null));
  return jsonb_build_object('maxCallMinutes', b.max_call_minutes) || public._vd_media_json(b);
end;
$$;

-- The line's recording and tune settings for the Phone settings page.
create or replace function public.pbx_media_settings(p_business_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  b public.pbx_businesses;
begin
  perform public.require_permission('pbx.manage');
  v_id := public._vd_business(p_business_id);
  select * into b from public.pbx_businesses where id = v_id;
  return public._vd_media_json(b) || jsonb_build_object(
    'businessId', b.id,
    'tuneUploadPath', public._vd_audio_path(b.id, 'tune'),
    'noticeUploadPath', public._vd_audio_path(b.id, 'notice'),
    'recordings30d', (select count(*) from public.pbx_call_records
      where business_id = b.id and recording_path is not null and recording_deleted_at is null and recording_at > now() - interval '30 days'));
end;
$$;

-- Where a call's recording is, for a 5-minute signed link the browser asks Storage for.
create or replace function public.pbx_recording_path(p_call_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.pbx_call_records;
begin
  if not (public.has_permission('pbx.manage') or public.has_permission('calls.view')) then
    raise exception 'PERMISSION_DENIED: pbx.manage or calls.view is required' using errcode = '42501';
  end if;
  select * into c from public.pbx_call_records where id = p_call_id;
  if c.id is null or c.recording_path is null or c.recording_deleted_at is not null then
    raise exception 'NOT_FOUND: this call has no recording' using errcode = 'P0002';
  end if;
  perform public.log_audit('pbx.recording_play', 'pbx_call', c.id::text, null, null);
  return c.recording_path;
end;
$$;

-- Call rows say whether a recording can be played; the path itself is never in the list.
create or replace function public._vd_call_json(c public.pbx_call_records)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', c.id, 'createdAt', c.requested_at, 'status', c.status, 'outcome', c.outcome, 'outcomeNote', c.outcome_note,
    'direction', c.direction, 'kind', c.kind, 'orderId', c.order_id,
    'orderNumber', (select order_number from public.orders where id = c.order_id),
    'customerPhone', c.customer_phone, 'normalizedCustomerPhone', c.normalized_customer_phone,
    'callerId', c.caller_id, 'did', c.did, 'agentExtension', c.agent_extension,
    'agentName', (select p.full_name from public.pbx_agents a join public.profiles p on p.id = a.profile_id where a.id = c.agent_id),
    'startedAt', c.started_at, 'answeredAt', c.answered_at, 'endedAt', c.ended_at,
    'billedSeconds', c.billed_seconds, 'costTk', c.cost_tk, 'vatTk', c.vat_tk, 'chargedTk', c.charged_tk,
    'maxSeconds', c.max_seconds, 'rejectReason', c.reject_reason, 'hangupCause', c.hangup_cause,
    'callbackOf', c.callback_of, 'recordingUrl', c.recording_url,
    'hasRecording', c.recording_path is not null and c.recording_deleted_at is null,
    'recordingSeconds', c.recording_seconds,
    'recordingDeleted', c.recording_deleted_at is not null,
    'calledBack', exists (select 1 from public.pbx_call_records x where x.callback_of = c.id))
$$;

-- ---------------------------------------------------------------- gateway (system context, one merchant)
-- Asked right after a call is allowed: whether to record it, and the line's tune and notice.
-- The call keeps the choice made now, so turning recording off later never loses this call's file.
create or replace function public.pbx_gw_call_media(p_call_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.pbx_call_records;
  b public.pbx_businesses;
begin
  perform public._vd_require_system();
  select * into c from public.pbx_call_records where id = p_call_id;
  if c.id is null then
    return null;
  end if;
  select * into b from public.pbx_businesses where id = c.business_id;
  update public.pbx_call_records set recording_wanted = b.record_calls where id = c.id and recording_wanted is distinct from b.record_calls;
  return jsonb_build_object('businessId', b.id, 'code', b.code, 'record', b.record_calls,
    'tune', case when b.tune_path is null then null else jsonb_build_object('path', b.tune_path,
      'version', floor(extract(epoch from b.tune_updated_at))::bigint) end,
    'notice', case when b.notice_path is null then null else jsonb_build_object('path', b.notice_path,
      'version', floor(extract(epoch from b.notice_updated_at))::bigint) end);
end;
$$;

-- Where the gateway may upload a finished call's recording (null: not wanted, or already there).
create or replace function public.pbx_gw_recording_target(p_call_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.pbx_call_records;
begin
  perform public._vd_require_system();
  select * into c from public.pbx_call_records where id = p_call_id;
  if c.id is null or not c.recording_wanted or c.recording_path is not null or c.answered_at is null then
    return null;
  end if;
  return c.merchant_id::text || '/recordings/' || to_char(coalesce(c.answered_at, c.requested_at) at time zone 'Asia/Dhaka', 'YYYY-MM')
    || '/' || c.id::text || '.mp3';
end;
$$;

create or replace function public.pbx_gw_recording_done(p_call_id uuid, p_path text, p_bytes int, p_seconds numeric)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_expected text := public.pbx_gw_recording_target(p_call_id);
begin
  perform public._vd_require_system();
  if v_expected is null or p_path is distinct from v_expected then
    return jsonb_build_object('saved', false);
  end if;
  update public.pbx_call_records set recording_path = p_path, recording_bytes = greatest(0, coalesce(p_bytes, 0)),
    recording_seconds = round(least(greatest(coalesce(p_seconds, 0), 0), 86400)::numeric, 1), recording_at = now()
  where id = p_call_id;
  return jsonb_build_object('saved', true);
end;
$$;

-- Recordings past the line's "keep for" days (the server deletes the files, then marks them).
create or replace function public.pbx_recordings_expired(p_limit int default 200)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._vd_require_system();
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'path', c.recording_path))
    from (select c.id, c.recording_path from public.pbx_call_records c
          join public.pbx_businesses b on b.id = c.business_id
          where c.recording_path is not null and c.recording_deleted_at is null
            and c.recording_at < now() - make_interval(days => b.record_keep_days)
          order by c.recording_at limit greatest(1, least(p_limit, 1000))) c), '[]'::jsonb);
end;
$$;

create or replace function public.pbx_recordings_mark_deleted(p_ids uuid[])
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n int;
begin
  perform public._vd_require_system();
  update public.pbx_call_records set recording_deleted_at = now()
  where id = any(p_ids) and recording_path is not null and recording_deleted_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public._vd_audio_path(uuid, text), public._vd_media_json(public.pbx_businesses),
  public.pbx_media_settings(uuid), public.pbx_recording_path(uuid), public.pbx_gw_call_media(uuid),
  public.pbx_gw_recording_target(uuid), public.pbx_gw_recording_done(uuid, text, int, numeric),
  public.pbx_recordings_expired(int), public.pbx_recordings_mark_deleted(uuid[]) from public, anon;
grant execute on function public.pbx_media_settings(uuid), public.pbx_recording_path(uuid) to authenticated, service_role;
grant execute on function public._vd_audio_path(uuid, text), public._vd_media_json(public.pbx_businesses) to authenticated, service_role;
grant execute on function public.pbx_gw_call_media(uuid), public.pbx_gw_recording_target(uuid),
  public.pbx_gw_recording_done(uuid, text, int, numeric), public.pbx_recordings_expired(int),
  public.pbx_recordings_mark_deleted(uuid[]) to service_role;

-- ---------------------------------------------------------------- daily delete of old recordings
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron')
     or not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice 'pg_cron or pg_net missing: voicedrive-recordings not scheduled';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'voicedrive-recordings';
  perform cron.schedule('voicedrive-recordings', '17 21 * * *', $job$
  select net.http_post(
    url := 'https://fullfilio.com/functions/v1/voicedrive',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{"action": "purge_recordings"}'::jsonb,
    timeout_milliseconds := 120000)
  where exists (select 1 from public.pbx_call_records where recording_path is not null and recording_deleted_at is null)
$job$);
end $$;

select public._tenancy_own_functions();
