-- SQL 26 (12 Dec 2026, the owner): while Meta holds a store's Page (HTTP 400, code 10, subcode 1893063; on Sonar the
-- holds lasted about 15 to 20 minutes), the AI assistant keeps the chat and tries again by itself 20 minutes after
-- Meta's last refusal: "the reply will not go to human, that will be AI managing". Before, the chat went to the team
-- (Unreplied) at the first refusal and nothing tried again.
--
-- 1. ai_hold_wait: the server's answer that could not go because of the hold. The chat keeps its place (mode AI, its
--    list as it was), its customer messages stay unanswered for the assistant, and it is due again at the time given
--    (the every-minute list picks it up). The try does not count towards the three failed tries that hand a chat to
--    the team. memory.held marks it, so the answer after the hold begins with a short sorry for the wait. Only while
--    Meta still lets the Page write: 23 hours 30 minutes after the customer's last message at most; after that the chat
--    waits in Unreplied as before.
-- 2. ai_claim: a chat waiting out a hold is answered though its customer message is older than 30 minutes.
-- Safe to run again. Run after SQL 25.

create or replace function public.ai_hold_wait(p_conversation uuid, p_lease uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  v_until timestamptz := coalesce(nullif(p ->> 'until', '')::timestamptz, now() + interval '20 minutes');
  v_last_in timestamptz;
  v_error text := left(coalesce(nullif(p ->> 'error', ''), 'Meta has temporarily stopped this Page from sending messages.'), 500);
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  -- In Activity: nothing was sent (SKIPPED, not a failed answer), with why and when it tries again.
  insert into public.ai_runs (merchant_id, conversation_id, status, customer_messages, steps, model, ms, error)
  values (coalesce(a.merchant_id, public.current_merchant_id()), p_conversation, 'SKIPPED', 0,
    case when jsonb_typeof(p -> 'steps') = 'array' then p -> 'steps' else '[]'::jsonb end, left(p ->> 'model', 80), (p ->> 'ms')::int, v_error);
  if a.conversation_id is null or (p_lease is not null and a.lease_id is distinct from p_lease) then
    return jsonb_build_object('stale', true);
  end if;
  select max(m.created_at) into v_last_in from public.inbox_messages m where m.conversation_id = p_conversation and m.direction = 'IN';
  -- Never sooner than a minute, never later than Meta's 24 hours allow.
  v_until := least(greatest(v_until, now() + interval '1 minute'), coalesce(v_last_in, now()) + interval '23 hours 30 minutes');
  if v_until <= now() then
    -- The hold outlasted Meta's 24 hours: no automatic answer can go any more, so the chat waits for a person.
    update public.ai_conversations set lease_id = null, lease_until = null, last_run_at = now(), due_at = null,
      answered_until = greatest(coalesce(answered_until, v_last_in), v_last_in),
      memory = coalesce(memory, '{}'::jsonb) - 'held',
      last_error = v_error,
      queue = case when queue in ('TICKET', 'SPAM') then queue else 'UNREPLIED' end,
      queue_at = case when queue in ('TICKET', 'SPAM', 'UNREPLIED') then queue_at else now() end,
      unreplied_reason = case when queue in ('TICKET', 'SPAM') then unreplied_reason else public._ai_reason('SEND_FAILED', v_error) end,
      updated_at = now()
    where conversation_id = p_conversation;
    return jsonb_build_object('waiting', false, 'ended', true);
  end if;
  update public.ai_conversations set lease_id = null, lease_until = null, last_run_at = now(),
    attempts = 0, due_at = v_until, last_error = v_error,
    memory = coalesce(memory, '{}'::jsonb) || jsonb_build_object('held', coalesce(memory -> 'held', to_jsonb(now()))),
    updated_at = now()
  where conversation_id = p_conversation;
  return jsonb_build_object('waiting', true, 'until', v_until);
end;
$$;

revoke all on function public.ai_hold_wait(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ai_hold_wait(uuid, uuid, jsonb) to service_role;

-- 2. The claim: a chat waiting out a hold is not "too old" for the assistant (patched in place, so the rest stays).
do $$
declare
  v_def text := replace(pg_get_functiondef('public.ai_claim(uuid, integer)'::regprocedure), E'\r', '');
  v_new text;
begin
  if position($t$? 'held'$t$ in v_def) = 0 then
    v_new := replace(v_def, $t$and not (coalesce(a.memory, '{}'::jsonb) ? 'resumed') then$t$,
      $t$and not (coalesce(a.memory, '{}'::jsonb) ? 'resumed')
     and not (coalesce(a.memory, '{}'::jsonb) ? 'held' and v_last_in > now() - interval '23 hours 30 minutes') then$t$);
    if v_new <> v_def then
      execute v_new;
    end if;
  end if;
  v_def := replace(pg_get_functiondef('public.ai_claim(uuid, integer)'::regprocedure), E'\r', '');
  if position($t$? 'held'$t$ in v_def) = 0 then
    raise notice 'ai_claim: its "too old" line was not found (run SQL 18 first); a chat waiting out a hold over 30 minutes goes to Unreplied';
  end if;
end $$;

select public._tenancy_own_functions();
