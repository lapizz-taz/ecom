-- SQL 27 (12 Dec 2026, the owner): the safety limit (at most 15 AI messages to one customer in 15 minutes) only for a
-- Page that Meta put on hold, for 20 days after its last hold; every other Page sends with no limit ("after hold only,
-- many pages don't have limit"). A new hold starts the 20 days again.
--
-- inbox_channels.last_hold_at: when Meta last refused because the Page is on hold. Set by a trigger whenever the hold is
-- noted beside the channel (inbox_channel_status with Meta's hold words), so nothing else changes. Filled once from the
-- refusals already recorded on messages in the last 20 days. Safe to run again. Run after SQL 26.

alter table public.inbox_channels add column if not exists last_hold_at timestamptz;

create or replace function public._inbox_channel_note_hold()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.status = 'FAILED' and coalesce(new.status_error, '') like 'Meta has temporarily stopped this Page from sending messages.%' then
    new.last_hold_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists inbox_channels_note_hold on public.inbox_channels;
create trigger inbox_channels_note_hold before update of status, status_error on public.inbox_channels
  for each row execute function public._inbox_channel_note_hold();

-- The holds already recorded (a reply Meta refused with the hold's words), per Page, in the last 20 days.
update public.inbox_channels ch set last_hold_at = h.at
from (
  select c.channel_id, max(m.created_at) as at
  from public.inbox_messages m
  join public.inbox_conversations c on c.id = m.conversation_id
  where m.direction = 'OUT' and m.created_at > now() - interval '20 days'
    and m.error like 'Meta has temporarily stopped this Page from sending messages%'
  group by c.channel_id
) h
where ch.id = h.channel_id and (ch.last_hold_at is null or ch.last_hold_at < h.at);

-- A Page still noted as on hold.
update public.inbox_channels set last_hold_at = greatest(coalesce(last_hold_at, updated_at), updated_at)
where status = 'FAILED' and coalesce(status_error, '') like 'Meta has temporarily stopped this Page from sending messages.%';

select public._tenancy_own_functions();
