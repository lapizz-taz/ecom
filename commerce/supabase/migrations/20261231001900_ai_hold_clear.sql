-- SQL 31 (14 Dec 2026, the owner): safe sending can be turned off by hand. AI Controls shows a Page Meta held in the last
-- 3 days with "Turn off safe sending": that clears inbox_channels.last_hold_at for the Page, so it sends as the store chose
-- at once. A new hold from Meta turns it on again by itself (the trigger inbox_channels_note_hold, SQL 27). Managers only
-- (inbox.manage), the store's own Pages only, written to the audit log. Safe to run again; run after SQL 30.

create or replace function public.ai_channel_hold_clear(p_channel uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_at timestamptz;
begin
  perform public.require_permission('inbox.manage');
  select last_hold_at into v_at from public.inbox_channels
  where id = p_channel and merchant_id = public.current_merchant_id()
  for update;
  if not found then
    raise exception 'NOT_FOUND: this Page is not connected to your store' using errcode = 'P0002';
  end if;
  update public.inbox_channels set last_hold_at = null where id = p_channel;
  perform public.log_audit('ai.safe_sending_off', 'inbox_channels', p_channel::text,
    jsonb_build_object('last_hold_at', v_at), jsonb_build_object('last_hold_at', null));
  return public.ai_channel_holds();
end;
$$;

revoke all on function public.ai_channel_hold_clear(uuid) from public, anon;
grant execute on function public.ai_channel_hold_clear(uuid) to authenticated, service_role;

select public._tenancy_own_functions();
