-- =============================================================================
-- SQL 11. The inbox and the AI assistant, from the owner's live screenshots of 9 Dec 2026. Safe to run again; run
-- after SQL 10 (20261228000100_ai_show_products.sql).
--
--   1. AI replies can be turned on again after a Page is connected again. The assistant's settings still pointed at
--      the Page's old connection (removed, or disconnected), and saving refused with "a chosen channel is not
--      connected to this store". Connections that no longer exist are now left out by themselves, a disconnected one
--      keeps its choice for when it is connected again, and removing a channel takes it out of the settings.
--   2. Unreplied says why a chat waits: "AI generation failed", "Meta send failed", "Needs staff answer" or "Delivery
--      unconfirmed", before the details. A new customer message no longer takes a chat out of Unreplied by itself; a
--      late answer to an older message never clears a newer question.
--   3. A reply from the team that only says "let me check" can be sent as such (inbox_messages.holding): the question
--      stays in Unreplied until a real answer goes.
--   4. A reply whose delivery Meta did not confirm (a timeout) is not sent twice: when Meta's own copy of it arrives,
--      the chat leaves "Delivery unconfirmed" by itself.
--   5. ai_may_send: before the assistant sends, and before each product photo, it asks whether a person took the chat
--      over and whether the customer wrote again (a queued photo is then not sent).
--   6. ai_variant_images: each colour's own photo, so "silver ta dekhan" never gets the gold one's photo.
-- =============================================================================

-- ---------------------------------------------------------------- 3. a reply that only holds the customer
alter table public.inbox_messages add column if not exists holding boolean not null default false;
comment on column public.inbox_messages.holding is
  'A reply from the team that only holds the customer ("let me check"): the question it follows stays in Unreplied.';

create or replace function public.inbox_record_outgoing(p jsonb, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_conv public.inbox_conversations;
  v_attach jsonb := case when jsonb_typeof(p -> 'attachments') = 'array' then p -> 'attachments' else '[]'::jsonb end;
  v_failed boolean := nullif(p ->> 'error', '') is not null;
  v_auto text := nullif(p ->> 'auto_kind', '');
  v_holding boolean := coalesce((p ->> 'holding')::boolean, false);
  v_settings public.inbox_settings;
  v_after int;
  v_id uuid;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_conv from public.inbox_conversations where id = (p ->> 'conversation_id')::uuid;
  if v_conv.id is null then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0001';
  end if;
  insert into public.inbox_messages (conversation_id, direction, external_id, body, attachments, reply_to_id, sender_name, sent_by, status, error, auto_kind, private_reply, holding)
  values (v_conv.id, 'OUT', nullif(p ->> 'external_id', ''), left(p ->> 'body', 8000), v_attach,
    nullif(p ->> 'reply_to_id', '')::uuid,
    case v_auto when 'AUTO_REPLY' then 'Auto reply' when 'FOLLOW_UP' then 'Auto follow-up' when 'AI' then 'AI assistant' when 'AI_HANDOFF' then 'AI assistant' else (select full_name from public.profiles where id = p_actor) end,
    p_actor, case when v_failed then 'FAILED' else 'SENT' end, left(p ->> 'error', 500), v_auto, coalesce((p ->> 'private_reply')::boolean, false), v_holding)
  on conflict (conversation_id, external_id) where external_id is not null do nothing
  returning id into v_id;
  if not v_failed then
    -- A person's reply may start the automatic follow-up (Auto Replies → Auto follow-up).
    v_settings := public._inbox_settings();
    v_after := least(greatest(coalesce((v_settings.follow_up ->> 'after_minutes')::int, 180), 15), 1380);
    update public.inbox_conversations set last_message_at = now(), last_message_preview = public._inbox_preview(p ->> 'body', v_attach),
      last_message_direction = 'OUT', unread_count = case when v_auto is null then 0 else unread_count end,
      -- A holding reply ("let me check") leaves the customer waiting for the answer.
      awaiting_since = case when v_holding then awaiting_since when v_auto is null or v_auto = 'AI' or kind = 'COMMENT' then null else awaiting_since end,
      auto_follow_up_at = case
        when v_auto is not null or kind <> 'MESSAGE' then auto_follow_up_at
        when auto_follow_up_by is not null then auto_follow_up_at
        when coalesce((v_settings.follow_up ->> 'enabled')::boolean, false)
             and last_customer_message_at > now() + make_interval(mins => v_after) - interval '23 hours 50 minutes'
          then now() + make_interval(mins => v_after)
        else auto_follow_up_at end,
      auto_follow_up_text = case
        when v_auto is not null or kind <> 'MESSAGE' or auto_follow_up_by is not null then auto_follow_up_text
        when coalesce((v_settings.follow_up ->> 'enabled')::boolean, false)
             and last_customer_message_at > now() + make_interval(mins => v_after) - interval '23 hours 50 minutes'
          then coalesce(nullif(trim(v_settings.follow_up ->> 'text'), ''), public._inbox_follow_up_default())
        else auto_follow_up_text end,
      updated_at = now()
    where id = v_conv.id;
  end if;
  return jsonb_build_object('message_id', v_id);
end;
$$;

-- A team member's reply: the chat leaves Unreplied (not for a holding reply, not for a failed one), and the assistant
-- pauses. Meta's own copy of a message whose delivery was not confirmed proves it arrived: the chat leaves "Delivery
-- unconfirmed" and the copy takes the place of the unconfirmed one.
create or replace function public._ai_after_staff_reply()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_minutes int;
  v_rows int;
begin
  if new.direction <> 'OUT' or new.status = 'FAILED' then
    return new;
  end if;
  -- 4. Meta's copy (no sender here, no automatic kind) of a reply the assistant sent without a confirmation.
  if new.sent_by is null and new.auto_kind is null then
    delete from public.inbox_messages m
    where m.conversation_id = new.conversation_id and m.id <> new.id and m.direction = 'OUT' and m.status = 'FAILED'
      and m.auto_kind in ('AI', 'AI_HANDOFF') and m.error like 'Delivery unconfirmed%'
      and m.created_at > now() - interval '15 minutes' and m.body is not distinct from new.body;
    get diagnostics v_rows = row_count;
    if v_rows > 0 then
      update public.inbox_messages set auto_kind = 'AI', sender_name = 'AI assistant' where id = new.id;
      update public.ai_conversations set
        queue = case when public._ai_order_request_waiting(order_request_id) then 'ORDER_REQUEST' else 'ACTIVE' end,
        queue_at = now(), mode = 'AI', handover_reason = null, handover_at = null, unreplied_reason = null, last_error = null, updated_at = now()
      where conversation_id = new.conversation_id and queue = 'UNREPLIED' and unreplied_reason like 'Delivery unconfirmed%'
        -- Not when the customer wrote again since: that question still waits.
        and not exists (select 1 from public.inbox_messages x where x.conversation_id = new.conversation_id and x.direction = 'IN'
                        and x.created_at > coalesce(answered_until, '-infinity'::timestamptz));
      if found then
        perform public._ai_label(new.conversation_id, null, 'Needs a person');
      end if;
    end if;
    return new;
  end if;
  if new.sent_by is null or new.auto_kind is not null then
    return new;
  end if;
  -- 3. "Let me check" is not the answer: the question stays in Unreplied.
  if not coalesce(new.holding, false) then
    update public.ai_conversations set
      queue = case when public._ai_order_request_waiting(order_request_id) then 'ORDER_REQUEST' else 'RESOLVED' end,
      queue_at = now(), resolved_by = new.sent_by, updated_at = now()
    where conversation_id = new.conversation_id and queue in ('UNREPLIED', 'PREORDER', 'PAYMENT', 'SPAM');
    get diagnostics v_rows = row_count;
    if v_rows > 0 then
      perform public._ai_label(new.conversation_id, null, 'Needs a person', 'Pre-order');
      perform public._ai_label(new.conversation_id, null, 'Advance payment', 'Spam');
    end if;
  end if;
  select pause_minutes into v_minutes from public.ai_settings where merchant_id = new.merchant_id and enabled;
  if v_minutes is null then
    return new;
  end if;
  insert into public.ai_conversations as a (conversation_id, merchant_id, mode, paused_until, paused_by, handover_by, handover_at, handover_reason, due_at, pending)
  values (new.conversation_id, new.merchant_id, case when v_minutes = 0 then 'HUMAN' else 'AI' end,
    case when v_minutes > 0 then now() + make_interval(mins => v_minutes) end, new.sent_by,
    case when v_minutes = 0 then new.sent_by end, case when v_minutes = 0 then now() end,
    case when v_minutes = 0 then 'A team member replied' end, null, null)
  on conflict (conversation_id) do update set
    paused_until = excluded.paused_until, paused_by = excluded.paused_by, due_at = null, pending = null,
    mode = case when v_minutes = 0 then 'HUMAN' else a.mode end,
    handover_by = case when v_minutes = 0 and a.mode = 'AI' then excluded.handover_by else a.handover_by end,
    handover_at = case when v_minutes = 0 and a.mode = 'AI' then now() else a.handover_at end,
    handover_reason = case when v_minutes = 0 and a.mode = 'AI' then excluded.handover_reason else a.handover_reason end,
    updated_at = now();
  return new;
end;
$$;

-- A reply Meta later says it could not deliver (WhatsApp's "failed" receipt): the customer still waits.
create or replace function public.inbox_message_status(p_channel uuid, p_external_id text, p_status text, p_error text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  for r in
    update public.inbox_messages m set status = p_status, error = coalesce(left(p_error, 500), m.error)
    from public.inbox_conversations c
    where c.id = m.conversation_id and c.channel_id = p_channel and m.external_id = p_external_id and m.direction = 'OUT'
      and (case m.status when 'SENT' then 1 when 'DELIVERED' then 2 when 'READ' then 3 else 0 end)
        < (case p_status when 'DELIVERED' then 2 when 'READ' then 3 when 'FAILED' then 4 else 0 end)
    returning m.conversation_id, m.created_at, m.holding, m.auto_kind
  loop
    -- The last reply of the chat failed after it was sent: back to Unreplied (the assistant's chats only).
    if p_status = 'FAILED' and not coalesce(r.holding, false) and coalesce(r.auto_kind, 'AI') in ('AI', 'AI_HANDOFF')
       and not exists (select 1 from public.inbox_messages x where x.conversation_id = r.conversation_id and x.direction = 'OUT'
                       and x.status <> 'FAILED' and x.created_at > r.created_at) then
      update public.ai_conversations set
        queue = case when queue = 'TICKET' then queue else 'UNREPLIED' end,
        queue_at = case when queue in ('TICKET', 'UNREPLIED') then queue_at else now() end,
        unreplied_reason = case when queue = 'TICKET' then unreplied_reason
                                else left('Meta send failed: the reply was not delivered' || coalesce(' (' || nullif(btrim(p_error), '') || ')', ''), 300) end,
        updated_at = now()
      where conversation_id = r.conversation_id and coalesce(queue, 'ACTIVE') <> 'SPAM';
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- 2. why a chat waits in Unreplied
-- The reason starts with what happened: "AI generation failed", "Meta send failed", "Needs staff answer" or "Delivery
-- unconfirmed" (the inbox shows it as a label before the details).
create or replace function public._ai_reason(p_kind text, p_detail text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select left(case
    when coalesce(p_detail, '') ~ '^(AI generation failed|Meta send failed|Needs staff answer|Delivery unconfirmed)' then p_detail
    else (case upper(coalesce(p_kind, ''))
            when 'SEND_FAILED' then 'Meta send failed'
            when 'UNCONFIRMED' then 'Delivery unconfirmed'
            when 'AI_FAILED' then 'AI generation failed'
            else 'Needs staff answer' end)
         || coalesce(': ' || nullif(btrim(p_detail), ''), '') end, 300)
$$;

create or replace function public.ai_finish(p_conversation uuid, p_lease uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  v_answered timestamptz := nullif(p ->> 'answered_until', '')::timestamptz;
  v_status text := coalesce(nullif(p ->> 'status', ''), 'REPLIED');
  v_handover text := nullif(btrim(left(coalesce(p ->> 'handover_reason', ''), 300)), '');
  v_order uuid := nullif(p ->> 'order_id', '')::uuid;
  -- What failed: the AI model (AI_FAILED), sending through Meta (SEND_FAILED), or a send Meta did not confirm (UNCONFIRMED).
  v_kind text := upper(coalesce(nullif(p ->> 'kind', ''), 'AI_FAILED'));
  -- A failure that trying again cannot fix (Meta refused the Page, delivery unknown): no automatic retry.
  v_final boolean := coalesce((p ->> 'final')::boolean, false);
  v_queue text;
  v_more boolean;
  v_newer boolean;
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  insert into public.ai_runs (merchant_id, conversation_id, status, customer_messages, reply, steps, model, input_tokens, output_tokens, ms, error, order_id)
  values (coalesce(a.merchant_id, public.current_merchant_id()), p_conversation, case when v_handover is not null and v_status = 'REPLIED' then 'HANDED_OVER' else v_status end,
    coalesce((p ->> 'customer_messages')::int, 0), left(p ->> 'reply', 4000),
    case when jsonb_typeof(p -> 'steps') = 'array' then p -> 'steps' else '[]'::jsonb end, left(p ->> 'model', 80),
    (p ->> 'input_tokens')::int, (p ->> 'output_tokens')::int, (p ->> 'ms')::int, left(p ->> 'error', 500), v_order);
  if a.conversation_id is null or a.lease_id is distinct from p_lease then
    return jsonb_build_object('stale', true);
  end if;
  -- The customer wrote again after the messages this answer was for: that newer question is not answered yet.
  v_newer := exists (select 1 from public.inbox_messages m where m.conversation_id = p_conversation and m.direction = 'IN'
    and m.created_at > coalesce(greatest(coalesce(a.answered_until, v_answered), v_answered), '-infinity'::timestamptz));
  v_queue := case
    -- A try that failed: the chat waits for a person in Unreplied at once (a ticket stays a ticket); the assistant
    -- keeps trying, and when it answers the chat moves on.
    when v_status = 'FAILED' then case when a.queue = 'TICKET' then 'TICKET' else 'UNREPLIED' end
    when p ->> 'queue' = 'SPAM' then 'SPAM'
    when p ->> 'queue' = 'TICKET' or a.queue = 'TICKET' then 'TICKET'
    when p ->> 'queue' = 'UNREPLIED' then 'UNREPLIED'
    when p ->> 'queue' = 'PREORDER' then 'PREORDER'
    when p ->> 'queue' = 'PAYMENT' then 'PAYMENT'
    when a.queue = 'ORDER_REQUEST' then 'ORDER_REQUEST'
    -- A late answer to an older message never clears a newer question: it stays in Unreplied until that is answered.
    when a.queue = 'UNREPLIED' and v_newer then 'UNREPLIED'
    -- Answered after a failed try: back to Order requests while its order waits, else Active.
    when a.queue = 'UNREPLIED' and public._ai_order_request_waiting(a.order_request_id) then 'ORDER_REQUEST'
    when a.queue = 'UNREPLIED' then 'ACTIVE'
    when v_order is not null and v_order = a.order_request_id then coalesce(a.queue, 'ACTIVE')
    else 'ACTIVE' end;
  update public.ai_conversations set
    lease_id = null, lease_until = null, last_run_at = now(),
    answered_until = case when v_status = 'FAILED' and coalesce(a.attempts, 0) < 3 and not v_final then a.answered_until
                          else greatest(coalesce(a.answered_until, v_answered), v_answered) end,
    attempts = case when v_status = 'FAILED' then attempts else 0 end,
    replies = replies + case when v_status = 'REPLIED' and v_handover is null then 1 else 0 end,
    memory = case when jsonb_typeof(p -> 'memory') = 'object' then p -> 'memory' else memory end,
    pending = case when p ? 'pending' then case when jsonb_typeof(p -> 'pending') = 'object' then p -> 'pending' end else pending end,
    language = coalesce(case when p ->> 'language' in ('BN', 'EN', 'BANGLISH') then p ->> 'language' end, language),
    last_error = case when v_status = 'FAILED' then left(p ->> 'error', 500) else null end,
    -- The assistant stops answering a chat marked as spam (Not spam lets it answer again).
    mode = case when v_handover is not null or v_queue = 'SPAM' then 'HUMAN' else mode end,
    handover_reason = case when v_queue = 'SPAM' and v_handover is null then coalesce(handover_reason, 'Marked as spam') else coalesce(v_handover, handover_reason) end,
    handover_at = case when v_handover is not null or (v_queue = 'SPAM' and a.queue is distinct from 'SPAM') then now() else handover_at end,
    handover_by = case when v_handover is not null or v_queue = 'SPAM' then null else handover_by end,
    queue = v_queue,
    queue_at = case when v_queue is distinct from a.queue then now() else queue_at end,
    intent = coalesce(case when p ->> 'intent' in ('PRODUCT', 'ORDER', 'TRACKING', 'CHANGE', 'PROBLEM', 'OTHER') then p ->> 'intent' end, intent),
    handoff_sent_at = case when coalesce((p ->> 'handoff')::boolean, false) then now() else handoff_sent_at end,
    unreplied_reason = case when v_status = 'FAILED' and v_queue = 'UNREPLIED' then public._ai_reason(v_kind, coalesce(nullif(p ->> 'error', ''), 'an error'))
                            when v_queue = 'UNREPLIED' and v_handover is not null then public._ai_reason('NEEDS_ANSWER', v_handover)
                            else unreplied_reason end,
    preorder_note = case when v_queue = 'PREORDER' and nullif(btrim(coalesce(p ->> 'preorder_note', '')), '') is not null
                         then left(btrim(p ->> 'preorder_note'), 1000) else preorder_note end,
    payment_note = case when v_queue = 'PAYMENT' and nullif(btrim(coalesce(p ->> 'payment_note', '')), '') is not null
                        then left(btrim(p ->> 'payment_note'), 1000) else payment_note end,
    spam_reason = case when v_queue = 'SPAM' then coalesce(nullif(btrim(left(coalesce(p ->> 'spam_reason', ''), 300)), ''), spam_reason, 'Not a real customer chat')
                       else spam_reason end,
    order_request_id = coalesce(v_order, order_request_id),
    due_at = case when v_status = 'FAILED' and coalesce(a.attempts, 0) < 3 and not v_final then now() + interval '1 minute' end,
    updated_at = now()
  where conversation_id = p_conversation
  returning * into a;
  if v_queue = 'SPAM' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Spam', 'Needs a person');
  elsif v_queue = 'TICKET' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Ticket', 'Needs a person');
  elsif v_queue = 'PREORDER' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Pre-order', 'Needs a person');
  elsif v_queue = 'PAYMENT' and v_status <> 'FAILED' then
    perform public._ai_label(p_conversation, 'Advance payment', 'Needs a person');
  elsif v_handover is not null then
    perform public._ai_label(p_conversation, 'Needs a person');
  end if;
  v_more := a.mode = 'AI' and v_status <> 'FAILED' and exists (
    select 1 from public.inbox_messages m where m.conversation_id = p_conversation and m.direction = 'IN'
      and m.created_at > coalesce(a.answered_until, '-infinity'::timestamptz));
  if v_more then
    update public.ai_conversations set due_at = now() + interval '1 second' where conversation_id = p_conversation;
  end if;
  return jsonb_build_object('again', v_more, 'queue', v_queue);
end;
$$;

-- A chat handed to the team from outside a run (three failed tries, a refused send).
create or replace function public.ai_handover(p_conversation uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reason text := left(coalesce(nullif(btrim(p_reason), ''), 'The assistant handed over'), 300);
begin
  perform public._ai_require_service();
  insert into public.ai_conversations as a (conversation_id, mode, handover_reason, handover_at, queue, queue_at, unreplied_reason)
  values (p_conversation, 'HUMAN', v_reason, now(), 'UNREPLIED', now(), public._ai_reason('NEEDS_ANSWER', v_reason))
  on conflict (conversation_id) do update set mode = 'HUMAN', handover_reason = excluded.handover_reason, handover_at = now(),
    handover_by = null, due_at = null, lease_id = null, lease_until = null, updated_at = now(),
    queue = case when a.queue = 'TICKET' then a.queue else 'UNREPLIED' end,
    queue_at = case when a.queue in ('TICKET', 'UNREPLIED') then a.queue_at else now() end,
    unreplied_reason = excluded.unreplied_reason;
  perform public._ai_label(p_conversation, 'Needs a person');
end;
$$;

-- A new customer message: the assistant is asked. A chat that waits in Unreplied stays there until it is answered
-- (before, any new message moved it to Active, answered or not).
create or replace function public.ai_on_message(p_conversation uuid, p_message uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  ch public.inbox_channels;
  a public.ai_conversations;
  s public.ai_settings := public._ai_settings();
  v_block text;
  v_due timestamptz := now() + interval '2500 milliseconds';
begin
  perform public._ai_require_service();
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null or c.kind <> 'MESSAGE' then
    return jsonb_build_object('handle', false, 'reason', 'COMMENT');
  end if;
  select * into ch from public.inbox_channels where id = c.channel_id;
  v_block := public._ai_channel_block(ch, s, public._platform_ai_settings());
  if v_block is not null then
    return jsonb_build_object('handle', false, 'reason', v_block);
  end if;
  select * into a from public.ai_conversations where conversation_id = c.id for update;
  if a.mode = 'HUMAN' or a.paused_until > now() then
    -- A person has this conversation: the customer now waits for them (an open ticket stays in Tickets; an order
    -- request comes back to Order Requests once the team has replied).
    update public.ai_conversations set queue = 'UNREPLIED', queue_at = now(), updated_at = now(),
      unreplied_reason = public._ai_reason('NEEDS_ANSWER', 'the customer wrote again while a person has this chat')
    where conversation_id = c.id and coalesce(queue, 'ACTIVE') in ('ACTIVE', 'RESOLVED', 'ORDER_REQUEST');
    return jsonb_build_object('handle', false, 'reason', case when a.mode = 'HUMAN' then 'HUMAN' else 'PAUSED' end,
      'until', case when a.mode <> 'HUMAN' then a.paused_until end);
  end if;
  insert into public.ai_conversations as x (conversation_id, merchant_id, due_at, queue, queue_at)
  values (c.id, c.merchant_id, v_due, 'ACTIVE', now())
  on conflict (conversation_id) do update set due_at = v_due, paused_until = null, updated_at = now(),
    queue = case when x.queue in ('ORDER_REQUEST', 'TICKET', 'UNREPLIED') then x.queue else 'ACTIVE' end,
    queue_at = case when x.queue in ('ORDER_REQUEST', 'TICKET', 'ACTIVE', 'UNREPLIED') then x.queue_at else now() end;
  return jsonb_build_object('handle', true, 'due_at', v_due);
end;
$$;

-- The texts two older functions wrote for a chat that waits: with the same start as the others.
do $$
declare
  v_def text;
  v_new text;
begin
  v_def := replace(pg_get_functiondef('public.ai_claim(uuid, integer)'::regprocedure), E'\r', '');
  v_new := replace(v_def, $t$else 'The customer waited over 30 minutes and the assistant did not answer' end$t$,
    $t$else 'Needs staff answer: the customer waited over 30 minutes and the assistant did not answer' end$t$);
  if v_new <> v_def then
    execute v_new;
  elsif position('Needs staff answer: the customer waited over 30 minutes' in v_def) = 0 then
    raise notice 'ai_claim: the waiting text was not found (run SQL 9 first); it keeps its words';
  end if;
  v_def := replace(pg_get_functiondef('public.ai_due_list(integer)'::regprocedure), E'\r', '');
  v_new := replace(v_def, $t$else 'The assistant stopped while answering' end,
      updated_at = now()$t$, $t$else 'AI generation failed: the assistant stopped while answering' end,
      updated_at = now()$t$);
  if v_new <> v_def then
    execute v_new;
  elsif position('AI generation failed: the assistant stopped while answering' in v_def) = 0 then
    raise notice 'ai_due_list: the stopped text was not found (run SQL 9 first); it keeps its words';
  end if;
end;
$$;

-- ---------------------------------------------------------------- 5. may this answer still go?
-- `ok`: the run still holds the chat (nobody took it over, it is not paused, the lease is this run's). `newer`: the
-- customer wrote again after the messages this answer is for (a correction: a queued photo is not sent).
create or replace function public.ai_may_send(p_conversation uuid, p_lease uuid, p_last_customer_at timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation;
  return jsonb_build_object(
    'ok', a.conversation_id is not null and a.mode = 'AI' and (a.paused_until is null or a.paused_until <= now())
          and a.lease_id is not distinct from p_lease,
    'newer', exists (select 1 from public.inbox_messages m where m.conversation_id = p_conversation and m.direction = 'IN'
                     and m.created_at > coalesce(p_last_customer_at, '-infinity'::timestamptz)));
end;
$$;

revoke all on function public.ai_may_send(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_may_send(uuid, uuid, timestamptz) to service_role;

-- ---------------------------------------------------------------- 6. each colour's own photo
-- {variant_id: url} for the variants of a product that have a photo of their own.
create or replace function public.ai_variant_images(p_product_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_can_read();
  return coalesce((
    select jsonb_object_agg(x.variant_id, x.url) from (
      select distinct on (pi.variant_id) pi.variant_id::text as variant_id, pi.url
      from public.product_images pi
      join public.product_variants v on v.id = pi.variant_id and v.product_id = p_product_id and v.is_active
      where pi.product_id = p_product_id and pi.variant_id is not null and coalesce(pi.url, '') <> ''
      order by pi.variant_id, pi.is_primary desc, pi.position) x), '{}'::jsonb);
end;
$$;

revoke all on function public.ai_variant_images(uuid) from public, anon;
grant execute on function public.ai_variant_images(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- 1. AI replies after a channel is connected again
create or replace function public.ai_settings_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_platform jsonb := public._platform_ai_settings();
  v_old public.ai_settings := public._ai_settings();
  v_asked uuid[] := coalesce(array(select jsonb_array_elements_text(coalesce(p -> 'channel_ids', to_jsonb(v_old.channel_ids)))::uuid), '{}'::uuid[]);
  v_channels uuid[];
  v_enabled boolean := coalesce((p ->> 'enabled')::boolean, v_old.enabled);
  v_handoff text := btrim(coalesce(p ->> 'handoff_message', v_old.handoff_message, ''));
begin
  perform public.require_permission('inbox.manage');
  if v_enabled and not coalesce(v_old.enabled, false) and v_old.setup_done_at is null then
    raise exception 'SETUP_NEEDED: finish the setup first (AI assistant → Setup), so the assistant knows your delivery, payment and return rules'
      using errcode = 'P0001';
  end if;
  -- Only this store's channels count. One that was removed since (its Page connected again is a new connection) is
  -- left out by itself, instead of refusing the whole save; a disconnected one keeps its choice for when it is
  -- connected again (it answers nothing meanwhile).
  select coalesce(array_agg(distinct c.id), '{}'::uuid[]) into v_channels
  from public.inbox_channels c where c.id = any(v_asked);
  if cardinality(v_channels) > 50 then
    raise exception 'VALIDATION: choose at most 50 channels' using errcode = '22023';
  end if;
  if coalesce(p ->> 'reply_language', v_old.reply_language) not in ('AUTO', 'BN', 'EN', 'BANGLISH') then
    raise exception 'VALIDATION: choose Auto, Bangla, English or Banglish' using errcode = '22023';
  end if;
  if coalesce(p ->> 'order_after', v_old.order_after) not in ('PENDING', 'CONFIRM') then
    raise exception 'VALIDATION: choose what happens to an order the assistant takes' using errcode = '22023';
  end if;
  if length(v_handoff) = 0 or length(v_handoff) > 500 then
    raise exception 'VALIDATION: write a handoff message of up to 500 characters' using errcode = '22023';
  end if;

  insert into public.ai_settings as a (merchant_id, enabled, channel_ids, reply_language, can_take_orders, can_track_orders, can_change_orders,
    order_after, pause_minutes, shop_notes, handover_notes, handoff_message, photos_requested_at, updated_by, updated_at)
  values (public.current_merchant_id(), v_enabled, v_channels, coalesce(p ->> 'reply_language', v_old.reply_language),
    coalesce((p ->> 'can_take_orders')::boolean, v_old.can_take_orders), coalesce((p ->> 'can_track_orders')::boolean, v_old.can_track_orders),
    coalesce((p ->> 'can_change_orders')::boolean, v_old.can_change_orders), coalesce(p ->> 'order_after', v_old.order_after),
    least(greatest(coalesce((p ->> 'pause_minutes')::int, v_old.pause_minutes), 0), 10080),
    nullif(btrim(left(coalesce(p ->> 'shop_notes', v_old.shop_notes, ''), 4000)), ''),
    nullif(btrim(left(coalesce(p ->> 'handover_notes', v_old.handover_notes, ''), 1000)), ''),
    v_handoff,
    case when v_enabled and not coalesce(v_old.enabled, false) then now() else v_old.photos_requested_at end,
    auth.uid(), now())
  on conflict (merchant_id) do update set
    enabled = excluded.enabled, channel_ids = excluded.channel_ids, reply_language = excluded.reply_language,
    can_take_orders = excluded.can_take_orders, can_track_orders = excluded.can_track_orders, can_change_orders = excluded.can_change_orders,
    order_after = excluded.order_after, pause_minutes = excluded.pause_minutes, shop_notes = excluded.shop_notes,
    handover_notes = excluded.handover_notes, handoff_message = excluded.handoff_message, photos_requested_at = excluded.photos_requested_at,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at;

  if not v_enabled then
    update public.ai_conversations set due_at = null where due_at is not null;
  end if;
  perform public.log_audit('ai.settings_saved', 'ai_settings', null,
    jsonb_build_object('enabled', v_old.enabled, 'channels', cardinality(coalesce(v_old.channel_ids, '{}'::uuid[])), 'reply_language', v_old.reply_language),
    jsonb_build_object('enabled', v_enabled, 'channels', cardinality(v_channels), 'reply_language', coalesce(p ->> 'reply_language', v_old.reply_language)));
  return public.ai_settings_view();
end;
$$;

-- Removing a channel takes it out of the assistant's settings too.
create or replace function public.inbox_channel_remove(p_id uuid, p_actor uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.inbox_channels;
  v_conversations int;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_row from public.inbox_channels where id = p_id;
  if v_row.id is null then
    raise exception 'NOT_FOUND: Channel not found' using errcode = 'P0002';
  end if;
  select count(*)::int into v_conversations from public.inbox_conversations where channel_id = p_id;
  delete from public.inbox_channels where id = p_id;
  update public.ai_settings set channel_ids = array_remove(channel_ids, p_id) where p_id = any(channel_ids);
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, old_values)
  values (p_actor, 'inbox_channel.removed', 'inbox_channel', v_row.id,
    jsonb_build_object('platform', v_row.platform, 'name', v_row.name, 'external_id', v_row.external_id, 'conversations', v_conversations));
  return jsonb_build_object('removed', true, 'conversations', v_conversations);
end;
$$;

revoke all on function public.inbox_channel_remove(uuid, uuid) from public, anon, authenticated;
grant execute on function public.inbox_channel_remove(uuid, uuid) to service_role;

-- The connections already removed leave the settings now (this is what lets the live shop save again).
update public.ai_settings s
set channel_ids = coalesce(array(select x from unnest(s.channel_ids) x
                                 where exists (select 1 from public.inbox_channels c where c.id = x and c.merchant_id = s.merchant_id)), '{}'::uuid[])
where exists (select 1 from unnest(s.channel_ids) x
              where not exists (select 1 from public.inbox_channels c where c.id = x and c.merchant_id = s.merchant_id));

select public._tenancy_own_functions();
