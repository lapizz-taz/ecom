-- SQL 22 (11 Dec 2026): a chat the team takes out of Spam stays out.
-- Live, the owner moved a chat from Spam to Active ("Not spam"); the assistant answered its waiting messages, which
-- were the same abusive ones, and its bad-word check put the chat straight back in Spam. Now "Not spam" (and "Let AI
-- reply" on a spam chat) records when the team cleared it; the assistant then never marks that chat spam by itself
-- (no bad-word check, no mark_spam tool), and the database refuses its move to Spam as well. Only the team's own
-- "Mark as spam" puts it back. Safe to run again; run after SQL 21.

alter table public.ai_conversations add column if not exists spam_cleared_at timestamptz;
comment on column public.ai_conversations.spam_cleared_at is 'When the team took this chat out of Spam: the assistant never moves it back (only the team can).';

create or replace function public.ai_hand_back(p_conversation uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  x public.ai_conversations;
  v_answer boolean;
  v_queue text;
begin
  perform public.require_permission('inbox.reply');
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  select * into x from public.ai_conversations where conversation_id = c.id for update;
  v_answer := c.last_message_direction = 'IN' and c.last_customer_message_at > now() - interval '30 minutes'
              and (x.answered_until is null or c.last_customer_message_at > x.answered_until);
  v_queue := case when x.queue = 'SPAM' then 'ACTIVE'
                  when not v_answer or x.queue = 'TICKET' then x.queue
                  when public._ai_order_request_waiting(x.order_request_id) then 'ORDER_REQUEST'
                  else 'ACTIVE' end;
  insert into public.ai_conversations as a (conversation_id, mode, answered_until)
  values (c.id, 'AI', c.last_message_at)
  on conflict (conversation_id) do update set mode = 'AI', handover_by = null, handover_at = null, handover_reason = null,
    paused_until = null, paused_by = null, updated_at = now(),
    due_at = case when v_answer then now() end,
    spam_reason = case when a.queue = 'SPAM' then null else a.spam_reason end,
    -- The team took it out of Spam: the assistant never moves it back by itself (SQL 22).
    spam_cleared_at = case when a.queue = 'SPAM' then now() else a.spam_cleared_at end,
    queue = v_queue,
    queue_at = case when v_queue is distinct from a.queue then now() else a.queue_at end;
  perform public._ai_label(c.id, null, 'Needs a person', 'Pre-order');
  perform public._ai_label(c.id, null, 'Spam');
  return public.ai_conversation_view(p_conversation);
end;
$$;


create or replace function public.ai_mark_spam(p_conversation uuid, p_spam boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.reply');
  if not exists (select 1 from public.inbox_conversations where id = p_conversation and kind = 'MESSAGE') then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  if not coalesce(p_spam, true) then
    return public.ai_hand_back(p_conversation);
  end if;
  -- The team's own decision: the chat goes to Spam (and a later "Not spam" clears it again).
  insert into public.ai_conversations as x (conversation_id, queue, queue_at, mode, handover_by, handover_at, handover_reason, spam_reason, spam_cleared_at)
  values (p_conversation, 'SPAM', now(), 'HUMAN', auth.uid(), now(), 'Marked as spam by the team', 'Marked as spam by the team', null)
  on conflict (conversation_id) do update set queue = 'SPAM', queue_at = now(), mode = 'HUMAN', handover_by = auth.uid(), handover_at = now(),
    handover_reason = 'Marked as spam by the team', spam_reason = 'Marked as spam by the team', spam_cleared_at = null, pending = null, due_at = null, updated_at = now();
  perform public._ai_label(p_conversation, 'Spam', 'Needs a person');
  return public.ai_conversation_view(p_conversation);
end;
$$;

-- The database's own guard: a chat the team cleared does not go back to Spam unless the same change clears the mark
-- (only ai_mark_spam does that). Whatever the assistant's run reports, the chat stays where it was.
create or replace function public._ai_conversations_keep_cleared()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.queue = 'SPAM' and old.queue is distinct from 'SPAM' and new.spam_cleared_at is not null then
    new.queue := old.queue;
    new.queue_at := old.queue_at;
    new.mode := old.mode;
    new.handover_reason := old.handover_reason;
    new.handover_at := old.handover_at;
    new.handover_by := old.handover_by;
    new.spam_reason := old.spam_reason;
  end if;
  return new;
end;
$$;

drop trigger if exists ai_conversations_keep_cleared on public.ai_conversations;
create trigger ai_conversations_keep_cleared before update on public.ai_conversations
  for each row execute function public._ai_conversations_keep_cleared();

-- The assistant is told (its chat state carries spam_cleared_at): patched in place, so every earlier change stays.
do $$
declare
  d text;
begin
  select pg_get_functiondef('public._ai_context(uuid)'::regprocedure) into d;
  if d !~ 'spam_cleared_at' then
    if position('''answered_until'', a.answered_until, ''queue'', a.queue)' in d) = 0 then
      raise exception 'SQL 22: _ai_context is not the shape this file expects; nothing was changed';
    end if;
    d := replace(d, '''answered_until'', a.answered_until, ''queue'', a.queue)', '''answered_until'', a.answered_until, ''queue'', a.queue, ''spam_cleared_at'', a.spam_cleared_at)');
    execute d;
  end if;
end $$;

revoke all on function public._ai_conversations_keep_cleared() from public, anon, authenticated;

select public._tenancy_own_functions();
