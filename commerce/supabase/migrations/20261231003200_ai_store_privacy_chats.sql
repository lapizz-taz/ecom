-- SQL 44 (18 Dec 2026, the owner's screenshot): a store's Unified Inbox showed "AI generation failed · Anthropic did
-- not accept t…". Stores never read which AI provider or model answers, nor a provider's error: only plain words. Super
-- Admin keeps the real error and model on each run (ai_runs.error, ai_runs.model) and gets a chat reader that shows,
-- for every AI reply, the provider and model that wrote it.
--
--   1. What a store reads when the AI model failed: "AI generation failed: the AI could not answer this time. …"
--      (unreplied reason, last error, hand-over reason). The answering server sends the store's words as
--      p.store_error beside the real error; ai_finish keeps the real one on the run only.
--   2. AI assistant → Activity (ai_runs_recent): no model, no provider error, no step that names a model.
--   3. Chats already holding a provider's words get the plain words (the run keeps the original).
--   4. Super Admin → AI Chats: platform_ai_chat_stores, platform_ai_chats, platform_ai_chat (support view, only the
--      stores the employee may see; opening a chat is written to the audit log).
--
-- Safe to run again. Run after SQL 43.

-- ---------------------------------------------------------------- 1. the store's words for a failed AI model
create or replace function public._ai_failed_for_store()
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select 'AI generation failed: the AI could not answer this time. It tries again by itself; after three tries the chat is yours.'::text
$$;

-- A provider's or model's words, as they appear in errors and older step notes.
create or replace function public._ai_names_provider(p_text text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(p_text, '') ~* '(gemini|openai|anthropic|claude|groq|openrouter|gpt-|llama|deepseek|mistral|generativelanguage|\mmodel\M|api key|quota|rate limit)'
$$;

-- ai_finish: the store's columns take p.store_error when the server sends it (else the error, as before); the run keeps
-- the real error. Patched in place, so every earlier change to ai_finish stays.
do $$
declare
  v_def text := pg_get_functiondef('public.ai_finish(uuid,uuid,jsonb)'::regprocedure);
  v_new text := v_def;
begin
  if position('p ->> ''store_error''' in v_def) > 0 then
    raise notice 'ai_finish already uses store_error';
    return;
  end if;
  v_new := replace(v_new,
    $a$last_error = case when v_status = 'FAILED' then left(p ->> 'error', 500) else null end$a$,
    $a$last_error = case when v_status = 'FAILED' then left(coalesce(nullif(p ->> 'store_error', ''), p ->> 'error'), 500) else null end$a$);
  v_new := replace(v_new,
    $a$public._ai_reason(v_kind, coalesce(nullif(p ->> 'error', ''), 'an error'))$a$,
    $a$public._ai_reason(v_kind, coalesce(nullif(p ->> 'store_error', ''), nullif(p ->> 'error', ''), 'an error'))$a$);
  if v_new = v_def or position('store_error' in v_new) = 0 then
    raise exception 'ai_finish could not be patched: run SQL 11 (20261229000100_ai_inbox_reliability.sql) first';
  end if;
  execute v_new;
end $$;

-- ---------------------------------------------------------------- 2. Activity as a store reads it
-- Steps without the model: the step that says another model answered is left out, a step's args lose "model", and an
-- older note that named the model ("… with GEMINI gemini-…: 2 messages delivered") or carried a provider's error says
-- it in plain words.
create or replace function public._ai_store_steps(p_steps jsonb)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    case when jsonb_typeof(s) <> 'object' then s else
      (s - 'args' - 'note' - 'error')
      || case when jsonb_typeof(s -> 'args') = 'object' then jsonb_build_object('args', (s -> 'args') - 'model') else '{}'::jsonb end
      || case when s ? 'note' then jsonb_build_object('note',
           case when public._ai_names_provider(regexp_replace(s ->> 'note', ' with [A-Z_]+ [^:]+:', ':'))
                then 'The AI could not answer this time'
                else regexp_replace(s ->> 'note', ' with [A-Z_]+ [^:]+:', ':') end) else '{}'::jsonb end
      || case when s ? 'error' then jsonb_build_object('error',
           case when public._ai_names_provider(s ->> 'error') then to_jsonb('The AI could not answer this time'::text) else s -> 'error' end) else '{}'::jsonb end
    end order by n), '[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(p_steps) = 'array' then p_steps else '[]'::jsonb end) with ordinality as e(s, n)
  where not (jsonb_typeof(s) = 'object' and s ->> 'tool' = 'model')
$$;

create or replace function public.ai_runs_recent(p_limit int default 30)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when public.has_permission('inbox.manage') then coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'conversation_id', r.conversation_id, 'preview', r.preview, 'status', r.status,
      'reply', left(r.reply, 300), 'steps', public._ai_store_steps(r.steps), 'model', null, 'input_tokens', r.input_tokens, 'output_tokens', r.output_tokens,
      'ms', r.ms, 'error', case when public._ai_names_provider(r.error) then 'The AI could not answer this time' else r.error end,
      'order_id', r.order_id, 'created_at', r.created_at,
      'customer_name', (select customer_name from public.inbox_conversations where id = r.conversation_id)) order by r.created_at desc)
    from (select * from public.ai_runs order by created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) r), '[]'::jsonb) end
$$;

-- ---------------------------------------------------------------- 3. chats that already hold a provider's words
-- Only the text a store reads changes; each run keeps its real error for Super Admin.
update public.ai_conversations
   set unreplied_reason = public._ai_failed_for_store()
 where unreplied_reason like 'AI generation failed%'
   and unreplied_reason is distinct from public._ai_failed_for_store()
   and public._ai_names_provider(unreplied_reason);
update public.ai_conversations
   set handover_reason = public._ai_failed_for_store()
 where handover_reason like 'AI generation failed%' and public._ai_names_provider(handover_reason);
update public.ai_conversations
   set last_error = 'The AI could not answer this time'
 where last_error is not null and public._ai_names_provider(last_error);

-- ---------------------------------------------------------------- 4. Super Admin → AI Chats
insert into public.tenancy_exempt_functions (name, reason) values
  ('platform_ai_chat_stores', 'Super Admin: stores with AI chats (support view, the employee''s stores only)'),
  ('platform_ai_chats', 'Super Admin: one store''s AI chats (support view for that store)'),
  ('platform_ai_chat', 'Super Admin: one AI chat with the model of each reply (support view for its store; audit logged)')
on conflict (name) do nothing;

-- The stores with chats the AI assistant took part in, newest first.
create or replace function public.platform_ai_chat_stores()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._platform_require('support', 'view');
  return coalesce((
    select jsonb_agg(x order by x ->> 'last_at' desc nulls last)
    from (
      select jsonb_build_object('merchant_id', m.id, 'name', m.name,
        'chats', count(distinct a.conversation_id),
        'replies_7d', (select count(*) from public.ai_runs r where r.merchant_id = m.id and not r.preview and r.status = 'REPLIED' and r.created_at > now() - interval '7 days'),
        'failed_7d', (select count(*) from public.ai_runs r where r.merchant_id = m.id and not r.preview and r.status = 'FAILED' and r.created_at > now() - interval '7 days'),
        'last_at', max(c.last_message_at)) as x
      from public.merchants m
      join public.ai_conversations a on a.merchant_id = m.id
      join public.inbox_conversations c on c.id = a.conversation_id
      where m.id in (select public._platform_merchant_ids()) and m.deleted_at is null
      group by m.id, m.name
    ) s), '[]'::jsonb);
end;
$$;

-- One store's AI chats, newest first: the customer, the channel, the last message, where the chat is now and the
-- models that answered in it.
create or replace function public.platform_ai_chats(p_merchant uuid, p_search text default null, p_limit int default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform public._platform_require('support', 'view', p_merchant);
  return coalesce((
    select jsonb_agg(x order by x ->> 'last_at' desc nulls last)
    from (
      select jsonb_build_object('id', c.id, 'customer_name', c.customer_name, 'platform', ch.platform, 'channel', ch.name,
        'last_at', c.last_message_at, 'preview', c.last_message_preview, 'direction', c.last_message_direction,
        'queue', a.queue, 'mode', a.mode,
        'models', (select coalesce(jsonb_agg(distinct r.model), '[]'::jsonb) from public.ai_runs r
                    where r.conversation_id = c.id and not r.preview and r.model is not null and r.status in ('REPLIED', 'HANDED_OVER')),
        'failed', (select count(*) from public.ai_runs r where r.conversation_id = c.id and not r.preview and r.status = 'FAILED')) as x
      from public.ai_conversations a
      join public.inbox_conversations c on c.id = a.conversation_id
      join public.inbox_channels ch on ch.id = c.channel_id
      where a.merchant_id = p_merchant
        and (v_q is null or c.customer_name ilike '%' || v_q || '%' or c.last_message_preview ilike '%' || v_q || '%')
      order by c.last_message_at desc nulls last
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) s), '[]'::jsonb);
end;
$$;

-- One chat: its messages, the model that wrote each AI reply (the run that sent it), and the runs with their real errors.
create or replace function public.platform_ai_chat(p_conversation uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  v_out jsonb;
begin
  select * into c from public.inbox_conversations where id = p_conversation;
  if not found then raise exception 'NOT_FOUND: chat not found' using errcode = 'P0002'; end if;
  perform public._platform_require('support', 'view', c.merchant_id);
  select jsonb_build_object(
    'id', c.id, 'merchant_id', c.merchant_id, 'store', (select name from public.merchants where id = c.merchant_id),
    'customer_name', c.customer_name,
    'platform', (select platform from public.inbox_channels where id = c.channel_id),
    'channel', (select name from public.inbox_channels where id = c.channel_id),
    'queue', (select queue from public.ai_conversations where conversation_id = c.id),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'body', m.body,
          'attachments', (select coalesce(jsonb_agg(jsonb_build_object('type', at ->> 'type', 'url', at ->> 'url', 'name', at ->> 'name')), '[]'::jsonb)
                           from jsonb_array_elements(m.attachments) at),
          'auto_kind', m.auto_kind, 'status', m.status, 'error', m.error, 'created_at', m.created_at,
          'by', case when m.direction = 'IN' then 'CUSTOMER' when m.auto_kind in ('AI', 'AI_HANDOFF') then 'AI'
                     when m.auto_kind is not null then 'AUTOMATION' else 'TEAM' end,
          'staff', case when m.sent_by is not null then (select coalesce(full_name, email) from public.profiles where id = m.sent_by) end,
          'model', case when m.auto_kind = 'AI' then (
              select r.model from public.ai_runs r
              where r.conversation_id = c.id and not r.preview and r.status in ('REPLIED', 'HANDED_OVER')
                and r.created_at >= m.created_at - interval '2 seconds' and r.created_at < m.created_at + interval '10 minutes'
              order by r.created_at limit 1) end)
        order by m.created_at)
      from (select * from public.inbox_messages where conversation_id = c.id order by created_at desc limit 300) m), '[]'::jsonb),
    'runs', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'model', r.model, 'error', r.error, 'ms', r.ms,
          'input_tokens', r.input_tokens, 'output_tokens', r.output_tokens, 'created_at', r.created_at) order by r.created_at)
      from (select * from public.ai_runs where conversation_id = c.id and not preview order by created_at desc limit 100) r), '[]'::jsonb)
  ) into v_out;
  perform public._platform_log('ai.chat_view', c.merchant_id, 'inbox_conversation', c.id::text, null, null, null, 'SUCCESS', '{}'::jsonb);
  return v_out;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['platform_ai_chat_stores()', 'platform_ai_chats(uuid, text, int)', 'platform_ai_chat(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

select public._tenancy_own_functions();
