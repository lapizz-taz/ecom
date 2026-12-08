-- =============================================================================
-- SQL 9: no customer left unanswered unseen; order status by the customer's mobile number; replies to a photo
-- (8 Dec 2026, from the owner's live chats; run after 20261226000100_ai_shop_flow.sql)
--
--  1. A try that failed (the AI model busy or down, a run the server stopped, a customer message reached too late)
--     puts the chat in AI Management -> Unreplied at once, so a person sees it. The assistant keeps trying; when it
--     answers, the chat moves on (back to Order requests while its order waits). After three failed tries the team
--     takes the chat, as before.
--  2. Order status: a mobile number the customer gives (or the one saved on the chat) finds the latest orders on it,
--     for their status only (no name or address goes to the assistant). Changing an order still needs the order
--     number with the mobile number on it, unless the order was made or linked in this chat.
--  3. The assistant's view of the chat says which message each customer message replies to (Messenger's and
--     WhatsApp's reply), so "ata" in reply to a product photo means that product.
--
-- Safe to run again.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Unreplied when the assistant could not answer
-- -----------------------------------------------------------------------------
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
  v_queue text;
  v_more boolean;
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
    -- Answered after a failed try: back to Order requests while its order waits, else Active.
    when a.queue = 'UNREPLIED' and public._ai_order_request_waiting(a.order_request_id) then 'ORDER_REQUEST'
    when a.queue = 'UNREPLIED' then 'ACTIVE'
    when v_order is not null and v_order = a.order_request_id then coalesce(a.queue, 'ACTIVE')
    else 'ACTIVE' end;
  update public.ai_conversations set
    lease_id = null, lease_until = null, last_run_at = now(),
    answered_until = case when v_status = 'FAILED' and coalesce(a.attempts, 0) < 3 then a.answered_until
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
    unreplied_reason = case when v_status = 'FAILED' and v_queue = 'UNREPLIED' then left('The assistant could not answer: ' || coalesce(nullif(p ->> 'error', ''), 'an error'), 300)
                            when v_queue = 'UNREPLIED' and v_handover is not null then v_handover else unreplied_reason end,
    preorder_note = case when v_queue = 'PREORDER' and nullif(btrim(coalesce(p ->> 'preorder_note', '')), '') is not null
                         then left(btrim(p ->> 'preorder_note'), 1000) else preorder_note end,
    payment_note = case when v_queue = 'PAYMENT' and nullif(btrim(coalesce(p ->> 'payment_note', '')), '') is not null
                        then left(btrim(p ->> 'payment_note'), 1000) else payment_note end,
    spam_reason = case when v_queue = 'SPAM' then coalesce(nullif(btrim(left(coalesce(p ->> 'spam_reason', ''), 300)), ''), spam_reason, 'Not a real customer chat')
                       else spam_reason end,
    order_request_id = coalesce(v_order, order_request_id),
    due_at = case when v_status = 'FAILED' and coalesce(a.attempts, 0) < 3 then now() + interval '1 minute' end,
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

create or replace function public.ai_claim(p_conversation uuid, p_settle_ms int default 2500)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  c public.inbox_conversations;
  ch public.inbox_channels;
  v_last_in timestamptz;
  v_block text;
  v_lease uuid := gen_random_uuid();
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  if a.conversation_id is null then
    return jsonb_build_object('skip', 'NONE');
  end if;
  if a.mode = 'HUMAN' or a.paused_until > now() then
    update public.ai_conversations set due_at = null where conversation_id = a.conversation_id;
    return jsonb_build_object('skip', case when a.mode = 'HUMAN' then 'HUMAN' else 'PAUSED' end);
  end if;
  if a.lease_id is not null and a.lease_until > now() then
    return jsonb_build_object('skip', 'BUSY', 'retry_in_ms', greatest(extract(epoch from (a.lease_until - now())) * 1000, 500)::int);
  end if;
  select * into c from public.inbox_conversations where id = a.conversation_id;
  select * into ch from public.inbox_channels where id = c.channel_id;
  v_block := case when c.kind <> 'MESSAGE' then 'COMMENT' else public._ai_channel_block(ch, public._ai_settings(), public._platform_ai_settings()) end;
  if v_block is not null then
    update public.ai_conversations set due_at = null, lease_id = null, lease_until = null where conversation_id = a.conversation_id;
    return jsonb_build_object('skip', v_block);
  end if;
  select max(created_at) into v_last_in from public.inbox_messages where conversation_id = a.conversation_id and direction = 'IN';
  if v_last_in is null or (a.answered_until is not null and v_last_in <= a.answered_until) then
    update public.ai_conversations set due_at = null, lease_id = null, lease_until = null where conversation_id = a.conversation_id;
    return jsonb_build_object('skip', 'ANSWERED');
  end if;
  -- Old messages (synced history, a retry long after) are left to the team.
  -- A customer who waited that long (the assistant failed, or was busy) waits for a person in Unreplied, not silently.
  if v_last_in < now() - interval '30 minutes' then
    update public.ai_conversations set due_at = null, lease_id = null, lease_until = null, answered_until = v_last_in,
      queue = case when queue in ('TICKET', 'SPAM') then queue else 'UNREPLIED' end,
      queue_at = case when queue in ('TICKET', 'SPAM', 'UNREPLIED') then queue_at else now() end,
      unreplied_reason = case when queue in ('TICKET', 'SPAM') then unreplied_reason
                              else 'The customer waited over 30 minutes and the assistant did not answer' end,
      updated_at = now()
    where conversation_id = a.conversation_id;
    return jsonb_build_object('skip', 'TOO_OLD');
  end if;
  if v_last_in > now() - make_interval(secs => greatest(coalesce(p_settle_ms, 0), 0) / 1000.0) then
    return jsonb_build_object('skip', 'SETTLING',
      'retry_in_ms', greatest(ceil(extract(epoch from (v_last_in + make_interval(secs => greatest(coalesce(p_settle_ms, 0), 0) / 1000.0) - now())) * 1000), 200)::int);
  end if;
  update public.ai_conversations set lease_id = v_lease, lease_until = now() + interval '2 minutes', due_at = null,
    attempts = attempts + 1, updated_at = now()
  where conversation_id = a.conversation_id;
  return jsonb_build_object('lease', v_lease, 'last_customer_at', v_last_in, 'context', public._ai_context(a.conversation_id));
end;
$$;

-- A run that stopped without finishing (the server ended it): tried again a minute later, the chat in Unreplied
-- meanwhile; after three stops the team takes it.
create or replace function public.ai_due_list(p_limit int default 20)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
begin
  perform public._ai_require_service();
  for r in
    update public.ai_conversations set lease_id = null, lease_until = null,
      due_at = case when attempts < 3 then now() end,
      last_error = case when attempts >= 3 then 'The assistant stopped while answering, three times' else 'The assistant stopped while answering' end,
      mode = case when attempts >= 3 then 'HUMAN' else mode end,
      handover_reason = case when attempts >= 3 then 'The assistant stopped while answering, three times' else handover_reason end,
      handover_at = case when attempts >= 3 then now() else handover_at end,
      handover_by = case when attempts >= 3 then null else handover_by end,
      queue = case when queue = 'TICKET' then queue else 'UNREPLIED' end,
      queue_at = case when queue in ('TICKET', 'UNREPLIED') then queue_at else now() end,
      unreplied_reason = case when queue = 'TICKET' then unreplied_reason else 'The assistant stopped while answering' end,
      updated_at = now()
    where lease_id is not null and lease_until < now()
    returning conversation_id, mode
  loop
    if r.mode = 'HUMAN' then
      perform public._ai_label(r.conversation_id, 'Needs a person');
    end if;
  end loop;
  return coalesce((select jsonb_agg(conversation_id) from (
    select conversation_id from public.ai_conversations where due_at <= now() + interval '5 seconds'
    order by due_at limit least(greatest(coalesce(p_limit, 20), 1), 100)) d), '[]'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Order status by the customer's mobile number
-- -----------------------------------------------------------------------------
-- An order for its status only: no name, address or district (a mobile number alone proves nothing more).
create or replace function public._ai_order_status_json(p_order_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select (public._ai_order_json(p_order_id) - 'customer_name' - 'phone_last_digits' - 'address' - 'district') || jsonb_build_object('status_only', true)
$$;

create or replace function public._ai_find_orders_core(p_platform text, p_sender_phone text, p_known uuid[], p_order_number text, p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_num text := public._ai_order_number(p_order_number);
  v_phone text := public.clean_phone(nullif(btrim(coalesce(p_phone, '')), ''));
  v_wa_phone text := case when p_platform = 'WHATSAPP' then public.clean_phone(nullif(btrim(coalesce(p_sender_phone, '')), '')) end;
  v_ids uuid[] := array(select distinct x from unnest(coalesce(p_known, '{}'::uuid[])) x where x is not null);
  v_status uuid[] := '{}'::uuid[];
  v_by text;
  v_found uuid[];
begin
  -- 1. Already proven in this thread (made or linked here, or found with its number and mobile).
  if cardinality(v_ids) > 0 then v_by := 'THREAD'; end if;

  -- 2. WhatsApp: the sender's own number.
  if v_wa_phone is not null then
    v_found := array(select o.id from public.orders o where o.customer_phone = v_wa_phone and o.merged_into is null
                      and (v_num is null or public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num))
                     order by o.created_at desc limit 10);
    if cardinality(v_found) > 0 then
      v_ids := array(select distinct x from unnest(v_ids || v_found) x);
      v_by := coalesce(v_by, 'WHATSAPP');
    end if;
  end if;

  -- 3. Order number and the phone on the order (the storefront's "Track your order"): proof enough to change it.
  if v_num is not null and v_phone is not null then
    v_found := array(select o.id from public.orders o where o.customer_phone = v_phone and o.merged_into is null
                      and public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num) limit 3);
    if cardinality(v_found) > 0 then
      v_ids := array(select distinct x from unnest(v_ids || v_found) x);
      v_by := coalesce(v_by, 'NUMBER_AND_PHONE');
    end if;
  end if;

  -- 4. A mobile number they gave (or the one saved on this chat): the latest orders on it, for their status only (the
  --    owner, 8 Dec 2026). They are no proof for a change.
  if v_phone is not null then
    v_status := array(select o.id from public.orders o where o.customer_phone = v_phone and o.merged_into is null
                        and o.created_at > now() - interval '120 days' and not (o.id = any(v_ids))
                        and (v_num is null or public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num))
                      order by o.created_at desc limit 3);
    if cardinality(v_status) > 0 then v_by := coalesce(v_by, 'PHONE'); end if;
  end if;

  return jsonb_build_object(
    'verified_by', v_by,
    'ids', to_jsonb(v_ids),
    'orders', coalesce((select jsonb_agg(case when o.id = any(v_ids) then public._ai_order_json(o.id) else public._ai_order_status_json(o.id) end
                          order by o.created_at desc)
      from (select o.id, o.created_at from public.orders o
            where (o.id = any(v_ids) and (v_num is null or public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num)))
               or o.id = any(v_status)
            order by o.created_at desc limit 5) o), '[]'::jsonb),
    'needs', case
      when v_num is not null and not exists (select 1 from public.orders o where (o.id = any(v_ids) or o.id = any(v_status))
                                               and public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num))
        then case when v_phone is null and v_wa_phone is null then jsonb_build_array('phone')
                  else jsonb_build_array('check_number_and_phone') end
      when v_num is null and cardinality(v_ids) = 0 and cardinality(v_status) = 0 then
        case when v_phone is not null then jsonb_build_array('order_number') else jsonb_build_array('order_number', 'phone') end
      else '[]'::jsonb end);
end;
$$;

-- The live chat: the orders proven in it, the order linked to it, and (for status) the mobile number given or saved
-- on the chat.
create or replace function public.ai_find_orders(p_conversation uuid, p_order_number text default null, p_phone text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  ch public.inbox_channels;
  a public.ai_conversations;
  v jsonb;
  v_ids uuid[];
begin
  perform public._ai_require_service();
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  select * into ch from public.inbox_channels where id = c.channel_id;
  select * into a from public.ai_conversations where conversation_id = c.id;
  v := public._ai_find_orders_core(ch.platform, c.thread_key,
    coalesce(a.verified_order_ids, '{}'::uuid[]) || case when c.linked_order_id is not null then array[c.linked_order_id] else '{}'::uuid[] end
      || case when a.order_request_id is not null then array[a.order_request_id] else '{}'::uuid[] end,
    p_order_number, coalesce(nullif(btrim(coalesce(p_phone, '')), ''), c.customer_phone));
  v_ids := array(select jsonb_array_elements_text(v -> 'ids')::uuid);
  if cardinality(v_ids) > 0 then
    insert into public.ai_conversations as x (conversation_id, merchant_id, verified_order_ids) values (c.id, c.merchant_id, v_ids)
    on conflict (conversation_id) do update set verified_order_ids = array(select distinct y from unnest(x.verified_order_ids || excluded.verified_order_ids) y);
  end if;
  return v - 'ids';
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Which message a customer's message replies to, in the assistant's view of the chat
-- -----------------------------------------------------------------------------
do $$
declare
  v_def text := replace(pg_get_functiondef('public._ai_context(uuid)'::regprocedure), E'\r', '');
  v_anchor text := $a$'external_id', m.external_id, 'status', m.status)$a$;
begin
  if position($a$'reply_to', m.reply_to_id$a$ in v_def) > 0 then
    return; -- already applied
  end if;
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
    raise notice '_ai_context: the message line was not found once; replies are not in the assistant''s context';
    return;
  end if;
  execute replace(v_def, v_anchor, $b$'external_id', m.external_id, 'status', m.status, 'reply_to', m.reply_to_id)$b$);
end $$;

revoke all on function public._ai_order_status_json(uuid) from public, anon, authenticated;

select public._tenancy_own_functions();
