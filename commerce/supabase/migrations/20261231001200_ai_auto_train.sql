-- SQL 29 (12 Dec 2026, the owner: "auto train feature with our chats"): AI Messaging → AI Agent Builder → Auto-Train.
-- The team's own replies to customers in the last 90 days are read (a reply a person typed in Fullfilio, not the AI,
-- not an auto reply), with the customer's messages just before each. The AI model turns the questions customers ask
-- again and again into answers, saved as drafts the owner approves, edits or removes. A draft is never used with
-- customers; an approved one is part of the training draft until Publish. Safe to run again. Run after SQL 28.

-- The team's replies and the customer messages they answered, newest first (managers only).
create or replace function public.ai_auto_train_pairs(p_days int default 90, p_limit int default 200)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_days int := least(greatest(coalesce(p_days, 90), 1), 180);
  v_limit int := least(greatest(coalesce(p_limit, 200), 1), 300);
  v jsonb;
begin
  perform public.require_permission('inbox.manage');
  with outs as (
    select m.id, m.conversation_id, btrim(m.body) as answer, m.created_at
    from public.inbox_messages m
    where m.direction = 'OUT' and m.sent_by is not null and m.auto_kind is null and m.status <> 'FAILED'
      and m.created_at > now() - make_interval(days => v_days)
      and length(btrim(coalesce(m.body, ''))) between 2 and 1500
    order by m.created_at desc
    limit v_limit * 3
  ), pairs as (
    select o.created_at, o.answer, q.question
    from outs o
    cross join lateral (
      select string_agg(btrim(i.body), E'\n' order by i.created_at) as question
      from public.inbox_messages i
      where i.conversation_id = o.conversation_id and i.direction = 'IN' and i.created_at < o.created_at
        -- After the shop's last answer before it (a person's or the AI's; an auto reply or the hand-over message answers nothing).
        and i.created_at > coalesce((select max(p.created_at) from public.inbox_messages p
                                     where p.conversation_id = o.conversation_id and p.direction = 'OUT' and p.created_at < o.created_at
                                       and (p.auto_kind is null or p.auto_kind = 'AI')),
                                    o.created_at - interval '2 days')
        and length(btrim(coalesce(i.body, ''))) > 0
    ) q
    where q.question is not null and length(q.question) <= 1500
  )
  select coalesce(jsonb_agg(jsonb_build_object('q', x.question, 'a', x.answer) order by x.created_at desc), '[]'::jsonb) into v
  from (select * from pairs order by created_at desc limit v_limit) x;
  return jsonb_build_object('pairs', v,
    'chats', (select count(distinct m.conversation_id) from public.inbox_messages m
              where m.direction = 'OUT' and m.sent_by is not null and m.auto_kind is null and m.created_at > now() - make_interval(days => v_days)));
end;
$$;

-- Saves what Auto-Train found as drafts (a question the store already has is left out).
create or replace function public.ai_auto_train_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  x jsonb;
  v_q text;
  v_a text;
  v_cat text;
  v_saved int := 0;
  v_skipped int := 0;
begin
  perform public.require_permission('inbox.manage');
  if jsonb_typeof(p -> 'items') is distinct from 'array' then
    raise exception 'VALIDATION: nothing to save' using errcode = '22023';
  end if;
  for x in select value from jsonb_array_elements(p -> 'items') limit 30 loop
    v_q := btrim(left(coalesce(x ->> 'question', ''), 1000));
    v_a := btrim(left(coalesce(x ->> 'answer', ''), 2000));
    v_cat := upper(coalesce(x ->> 'category', 'OTHER'));
    if not (v_cat = any (public._ai_example_categories())) then
      v_cat := 'OTHER';
    end if;
    if length(v_q) = 0 or length(v_a) = 0
       or exists (select 1 from public.ai_examples e where lower(btrim(e.customer_text)) = lower(v_q)) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    if (select count(*) from public.ai_examples where note like 'Auto-Train%' and status = 'DRAFT') >= 200 then
      raise exception 'VALIDATION: 200 Auto-Train answers are waiting; approve or remove some first' using errcode = '22023';
    end if;
    insert into public.ai_examples (customer_text, reply_text, note, explanation, category, enabled, status, source, created_by)
    values (v_q, v_a, 'Auto-Train: learnt from your team''s replies', 'Auto-Train: learnt from your team''s replies', v_cat, false, 'DRAFT', 'TRAINER', auth.uid());
    v_saved := v_saved + 1;
  end loop;
  return jsonb_build_object('saved', v_saved, 'skipped', v_skipped);
end;
$$;

-- What Auto-Train found: the drafts waiting, and how many were approved; when it last ran.
create or replace function public.ai_auto_train_view()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when public.has_permission('inbox.manage') then jsonb_build_object(
    'last_at', (select max(created_at) from public.ai_examples where note like 'Auto-Train%'),
    'approved', (select count(*) from public.ai_examples where note like 'Auto-Train%' and status = 'APPROVED'),
    'drafts', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'question', e.customer_text, 'answer', e.reply_text, 'category', e.category, 'created_at', e.created_at)
                                order by e.created_at desc)
                        from (select * from public.ai_examples where note like 'Auto-Train%' and status = 'DRAFT' order by created_at desc limit 200) e), '[]'::jsonb))
  else null end
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public.ai_auto_train_pairs(int, int) from public, anon;
revoke all on function public.ai_auto_train_save(jsonb) from public, anon;
revoke all on function public.ai_auto_train_view() from public, anon;
grant execute on function public.ai_auto_train_pairs(int, int), public.ai_auto_train_save(jsonb), public.ai_auto_train_view() to authenticated, service_role;

select public._tenancy_own_functions();
