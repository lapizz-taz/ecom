-- =============================================================================
-- SQL 7 (7 Dec 2026): Comment replies, AI Product Map and AI Trainer. Safe to run again.
--
-- 1. Comment replies (Messaging → Comment replies). Defaults for every post: public replies, private replies,
--    automatic comment removal and live videos; and settings per post (its own replies, or turned off, the
--    products it is about, a note for the assistant). Comments with bad words are deleted by default (English,
--    Bangla, Banglish and Hindi, however they are spelt: the list lives in the inbox function); links, phone
--    numbers and the shop's own words are hidden or deleted as the shop chooses. The inbox function decides and
--    does it; this file keeps the settings, says what applies to a comment and records what was done.
-- 2. AI Product Map (AI assistant → Product map): the shop's products in groups with the words customers use
--    (ring, angti, আংটি), so the assistant finds the right products and knows what the shop sells.
-- 3. AI Trainer (AI assistant → Trainer): the setup plan by the customer's journey, changes taught by chatting
--    kept until Go live (a rule in the assistant's notes, an approved answer, or one of a few settings), Undo,
--    and the Full check's saved results.
-- =============================================================================

-- ================================================================ 1. comment replies

alter table public.inbox_settings add column if not exists comments jsonb;
alter table public.inbox_settings drop constraint if exists inbox_settings_comments_check;
alter table public.inbox_settings add constraint inbox_settings_comments_check check (comments is null or jsonb_typeof(comments) = 'object');

-- A live video (Facebook Live, Instagram Live): replies there have their own switch.
alter table public.inbox_posts add column if not exists is_live boolean not null default false;

-- What was done to a comment: DELETE or HIDE (removal), PUBLIC or PRIVATE (replies).
alter table public.inbox_automation_log add column if not exists action text;
alter table public.inbox_automation_log drop constraint if exists inbox_automation_log_action_check;
alter table public.inbox_automation_log add constraint inbox_automation_log_action_check
  check (action is null or action in ('DELETE', 'HIDE', 'PUBLIC', 'PRIVATE'));
alter table public.inbox_automation_log drop constraint if exists inbox_automation_log_kind_check;
alter table public.inbox_automation_log add constraint inbox_automation_log_kind_check
  check (kind in ('AUTO_REPLY', 'FOLLOW_UP', 'MODERATION', 'COMMENT_ACTION', 'FLOW', 'COMMENT_REPLY'));
create index if not exists inbox_automation_log_kind_idx on public.inbox_automation_log (merchant_id, kind, created_at desc);

-- A post's own settings. No row: the post uses the defaults.
create table if not exists public.inbox_post_settings (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  channel_id uuid not null references public.inbox_channels(id) on delete cascade,
  post_external_id text not null check (length(post_external_id) between 1 and 200),
  -- CUSTOM: its own replies (keys it leaves out come from the defaults); OFF: no replies here (removal still runs).
  mode text not null default 'CUSTOM' check (mode in ('CUSTOM', 'OFF')),
  public_reply jsonb not null default '{}'::jsonb check (jsonb_typeof(public_reply) = 'object'),
  private_reply jsonb not null default '{}'::jsonb check (jsonb_typeof(private_reply) = 'object'),
  -- The products the post is about (the assistant's replies use them).
  product_ids uuid[] not null default '{}' check (cardinality(product_ids) <= 20),
  -- What to tell people about this post ("Eid offer: 10% off until Friday").
  note text check (length(note) <= 1000),
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel_id, post_external_id)
);

do $$
begin
  alter table public.inbox_post_settings enable row level security;
  drop policy if exists tenant_isolation on public.inbox_post_settings;
  create policy tenant_isolation on public.inbox_post_settings as restrictive for all to public
    using (merchant_id = (select public.current_merchant_id()))
    with check (merchant_id = (select public.current_merchant_id()) and not (select public._support_read_only()));
  drop policy if exists app_owner_all on public.inbox_post_settings;
  create policy app_owner_all on public.inbox_post_settings for all to app_owner using (true) with check (true);
  revoke all on public.inbox_post_settings from anon, authenticated;
end $$;

-- ---------------------------------------------------------------- helpers
-- A list of channel ids (empty: every channel) holds this channel.
create or replace function public._inbox_has_channel(p_list jsonb, p_channel uuid)
returns boolean
language sql
immutable
as $$
  select coalesce(jsonb_array_length(case when jsonb_typeof(p_list) = 'array' then p_list end), 0) = 0
    or exists (select 1 from jsonb_array_elements_text(p_list) x where x = p_channel::text)
$$;

-- The store's comment settings, or what they mean before they were saved: bad words deleted; links, phone
-- numbers and words as the earlier moderation had them (hidden, when it was on).
create or replace function public._inbox_comment_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  s public.inbox_settings := public._inbox_settings();
  c jsonb := coalesce(s.comments, '{}'::jsonb);
  m jsonb := coalesce(s.moderation, '{}'::jsonb);
  r jsonb := coalesce(case when jsonb_typeof(s.comments -> 'removal') = 'object' then s.comments -> 'removal' end, '{}'::jsonb);
  v_old boolean := coalesce((m ->> 'enabled')::boolean, false);
begin
  return jsonb_build_object(
    'saved', s.comments is not null,
    'public', jsonb_build_object(
      'on', coalesce((c -> 'public' ->> 'on')::boolean, false),
      'mode', case when c -> 'public' ->> 'mode' = 'TEXT' then 'TEXT' else 'AI' end,
      'text', coalesce(c -> 'public' ->> 'text', ''),
      'say_price', coalesce((c -> 'public' ->> 'say_price')::boolean, false)),
    'private', jsonb_build_object(
      'on', coalesce((c -> 'private' ->> 'on')::boolean, false),
      'mode', case when c -> 'private' ->> 'mode' = 'TEXT' then 'TEXT' else 'AI' end,
      'text', coalesce(c -> 'private' ->> 'text', '')),
    'removal', jsonb_build_object(
      'on', coalesce((r ->> 'on')::boolean, true),
      'bad_words', case when r ->> 'bad_words' in ('DELETE', 'HIDE', 'OFF') then r ->> 'bad_words' else 'DELETE' end,
      'links', case when r ->> 'links' in ('DELETE', 'HIDE', 'OFF') then r ->> 'links'
                    when s.comments is null and v_old and coalesce((m ->> 'hide_links')::boolean, true) then 'HIDE' else 'OFF' end,
      'phones', case when r ->> 'phones' in ('DELETE', 'HIDE', 'OFF') then r ->> 'phones'
                     when s.comments is null and v_old and coalesce((m ->> 'hide_phone')::boolean, true) then 'HIDE' else 'OFF' end,
      'words', case when jsonb_typeof(r -> 'words') = 'array' then r -> 'words'
                    when s.comments is null and v_old and jsonb_typeof(m -> 'keywords') = 'array' then m -> 'keywords' else '[]'::jsonb end,
      'words_action', case when r ->> 'words_action' in ('DELETE', 'HIDE') then r ->> 'words_action' else 'HIDE' end,
      'allow', case when jsonb_typeof(r -> 'allow') = 'array' then r -> 'allow' else '[]'::jsonb end,
      'ai_check', coalesce((r ->> 'ai_check')::boolean, true)),
    'live_videos', coalesce((c ->> 'live_videos')::boolean, false),
    'channel_ids', case when jsonb_typeof(c -> 'channel_ids') = 'array' then c -> 'channel_ids' else to_jsonb(coalesce(s.moderation_channels, '{}'::uuid[])) end);
end;
$$;

-- What applies to comments on one post: the removal rules, the replies (null when none go out, with why),
-- and the post itself.
create or replace function public._inbox_comment_rules(p_channel uuid, p_post text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_cfg jsonb := public._inbox_comment_settings();
  v_post public.inbox_posts;
  ps public.inbox_post_settings;
  v_on boolean;
  v_public jsonb := v_cfg -> 'public';
  v_private jsonb := v_cfg -> 'private';
  v_source text := 'DEFAULT';
  v_why text;
begin
  v_on := public._inbox_has_channel(v_cfg -> 'channel_ids', p_channel);
  select * into v_post from public.inbox_posts where channel_id = p_channel and external_id = p_post;
  select * into ps from public.inbox_post_settings where channel_id = p_channel and post_external_id = p_post;
  if ps.id is not null and ps.mode = 'OFF' then
    v_source := 'OFF';
  elsif ps.id is not null then
    v_source := 'POST';
    v_public := v_public || ps.public_reply;
    v_private := v_private || ps.private_reply;
  end if;
  v_why := case
    when not v_on then 'Comment automation is not on for this page'
    when v_source = 'OFF' then 'Replies are turned off for this post'
    -- A live video's own replies (Post settings) win over the Live videos switch, as Turned off does.
    when coalesce(v_post.is_live, false) and v_source <> 'POST' and not coalesce((v_cfg ->> 'live_videos')::boolean, false) then 'Replies on live videos are off'
    when not coalesce((v_public ->> 'on')::boolean, false) and not coalesce((v_private ->> 'on')::boolean, false) then 'Public and private replies are off'
  end;
  return jsonb_build_object(
    'removal', case when v_on then v_cfg -> 'removal' else (v_cfg -> 'removal') || jsonb_build_object('on', false) end,
    'reply', case when v_why is null then jsonb_build_object('source', v_source, 'public', v_public, 'private', v_private) end,
    'why_not', v_why,
    'post', jsonb_build_object('id', p_post, 'caption', left(v_post.caption, 1500), 'image_url', v_post.image_url,
      'permalink', v_post.permalink, 'media_type', v_post.media_type, 'is_live', coalesce(v_post.is_live, false),
      'is_ad', coalesce(v_post.is_ad, false), 'note', ps.note, 'source', v_source,
      'product_ids', to_jsonb(coalesce(ps.product_ids, '{}'::uuid[]))));
end;
$$;

-- Products as the catalog search lists them (price range, in stock, picture), in the order given.
create or replace function public._ai_catalog_rows(p_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_store jsonb := public._ai_store();
begin
  if coalesce(cardinality(p_ids), 0) = 0 then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('product_id', p.id, 'name', p.name, 'category', cat.name,
      'price_min', (select min(coalesce(v.price, p.price)) from public.product_variants v where v.product_id = p.id and v.is_active),
      'price_max', (select max(coalesce(v.price, p.price)) from public.product_variants v where v.product_id = p.id and v.is_active),
      'in_stock', exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active
                            and coalesce(public._ai_variant_available(v.id, p.track_inventory, v_store), 1) > 0),
      'variants', (select count(*) from public.product_variants v where v.product_id = p.id and v.is_active),
      'image_url', (select pi.url from public.product_images pi where pi.product_id = p.id order by pi.is_primary desc, pi.position limit 1))
      order by array_position(p_ids, p.id))
    from public.products p
    left join public.categories cat on cat.id = p.category_id
    where p.id = any (p_ids) and p.status = 'ACTIVE'), '[]'::jsonb);
end;
$$;

-- A public or private reply's settings, checked: {on, mode AI | TEXT, text, say_price (public only)}.
create or replace function public._inbox_comment_reply_clean(p jsonb, p_private boolean)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_on boolean;
  v_mode text;
  v_text text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return null;
  end if;
  v_on := coalesce((p ->> 'on')::boolean, false);
  v_mode := case when p ->> 'mode' = 'TEXT' then 'TEXT' else 'AI' end;
  v_text := nullif(btrim(coalesce(p ->> 'text', '')), '');
  if length(coalesce(v_text, '')) > 1000 then
    raise exception 'VALIDATION: the % reply can be 1000 characters at most', case when p_private then 'private' else 'public' end using errcode = '22023';
  end if;
  if v_on and v_mode = 'TEXT' and v_text is null then
    raise exception 'VALIDATION: write the % reply, or let the AI write it', case when p_private then 'private' else 'public' end using errcode = '22023';
  end if;
  return jsonb_strip_nulls(jsonb_build_object('on', v_on, 'mode', v_mode, 'text', coalesce(v_text, ''),
    'say_price', case when not p_private then coalesce((p ->> 'say_price')::boolean, false) end));
end;
$$;

-- A list of words: trimmed, lower case, no repeats, 1 to 60 characters each, at most p_max.
create or replace function public._inbox_word_list(p jsonb, p_max int, p_label text)
returns jsonb
language plpgsql
immutable
as $$
declare
  v jsonb;
begin
  select coalesce(jsonb_agg(w order by w), '[]'::jsonb) into v
  from (select distinct left(lower(btrim(x)), 60) as w
        from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) x
        where btrim(x) <> '') t;
  if jsonb_array_length(v) > p_max then
    raise exception 'VALIDATION: at most % %', p_max, p_label using errcode = '22023';
  end if;
  return v;
end;
$$;

revoke all on function public._inbox_has_channel(jsonb, uuid), public._inbox_comment_settings(), public._inbox_comment_rules(uuid, text),
  public._ai_catalog_rows(uuid[]), public._inbox_comment_reply_clean(jsonb, boolean), public._inbox_word_list(jsonb, int, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- system (the inbox function)
-- The details of a post or ad (fetched from Meta when its first comment arrives, or loaded for Post settings).
create or replace function public.inbox_post_save(p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  insert into public.inbox_posts (channel_id, external_id, caption, image_url, permalink, media_type, is_ad, is_live, posted_at, likes, shares, comments, fetched_at, fetch_error)
  values ((p ->> 'channel_id')::uuid, left(p ->> 'external_id', 200), left(nullif(p ->> 'caption', ''), 4000), left(nullif(p ->> 'image_url', ''), 2000),
    left(nullif(p ->> 'permalink', ''), 1000), left(nullif(p ->> 'media_type', ''), 40), coalesce((p ->> 'is_ad')::boolean, false),
    coalesce((p ->> 'is_live')::boolean, false),
    (p ->> 'posted_at')::timestamptz, (p ->> 'likes')::int, (p ->> 'shares')::int, (p ->> 'comments')::int, now(), left(nullif(p ->> 'error', ''), 300))
  on conflict (channel_id, external_id) do update set
    caption = coalesce(excluded.caption, inbox_posts.caption), image_url = coalesce(excluded.image_url, inbox_posts.image_url),
    permalink = coalesce(excluded.permalink, inbox_posts.permalink), media_type = coalesce(excluded.media_type, inbox_posts.media_type),
    is_ad = inbox_posts.is_ad or excluded.is_ad, is_live = inbox_posts.is_live or excluded.is_live,
    posted_at = coalesce(excluded.posted_at, inbox_posts.posted_at),
    likes = coalesce(excluded.likes, inbox_posts.likes), shares = coalesce(excluded.shares, inbox_posts.shares),
    comments = coalesce(excluded.comments, inbox_posts.comments), fetched_at = now(), fetch_error = excluded.fetch_error, updated_at = now();
end;
$$;

-- The Page's latest posts (Post settings → Load posts), up to 100 at a time.
create or replace function public.inbox_posts_save(p_channel uuid, p_posts jsonb)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  x jsonb;
  n int := 0;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.inbox_channels where id = p_channel) then
    raise exception 'NOT_FOUND: unknown inbox channel' using errcode = 'P0001';
  end if;
  for x in select value from jsonb_array_elements(case when jsonb_typeof(p_posts) = 'array' then p_posts else '[]'::jsonb end) limit 100 loop
    if coalesce(length(x ->> 'external_id'), 0) between 1 and 200 then
      perform public.inbox_post_save(x || jsonb_build_object('channel_id', p_channel));
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- What to do by itself with a new customer message. Comments: `comments` holds the removal rules, the replies
-- (from the defaults or the post's own settings) and the post, and the inbox function decides; keyword auto
-- replies that match still win. `moderate` is the earlier answer (hide only), for an inbox function from before.
create or replace function public.inbox_automation_plan(p_conversation uuid, p_message uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  m public.inbox_messages;
  s public.inbox_settings;
  r public.inbox_auto_replies;
  v_reason text;
  v_rule uuid;
  v_first boolean;
  v_top boolean;
  v_rules jsonb;
  v_ai jsonb;
  v_out jsonb := jsonb_build_object('replies', '[]'::jsonb);
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into c from public.inbox_conversations where id = p_conversation;
  select * into m from public.inbox_messages where id = p_message and conversation_id = p_conversation;
  if c.id is null or m.id is null or m.direction <> 'IN' then
    return v_out;
  end if;
  s := public._inbox_settings();
  v_top := m.external_id is not distinct from c.thread_key;

  if c.kind = 'COMMENT' then
    v_rules := public._inbox_comment_rules(c.channel_id, c.post_external_id);
    v_ai := public._platform_ai_settings();
    v_out := v_out || jsonb_build_object('comments', v_rules || jsonb_build_object(
      -- Only the comment itself is answered, not every reply in its thread (removal covers them all).
      'reply', case when v_top then v_rules -> 'reply' end,
      'why_not', case when v_top then v_rules ->> 'why_not' else 'A reply in a thread' end,
      'top', v_top,
      'customer_name', coalesce(nullif(btrim(m.sender_name), ''), c.customer_name),
      'ai', coalesce((v_ai ->> 'enabled')::boolean, false) and coalesce((v_ai ->> 'has_key')::boolean, false),
      'public_sent', exists (select 1 from public.inbox_messages o where o.conversation_id = c.id and o.direction = 'OUT'
                               and not o.private_reply and o.status <> 'FAILED'),
      'private_sent', exists (select 1 from public.inbox_messages o where o.conversation_id = c.id and o.direction = 'OUT'
                                and o.private_reply and o.status <> 'FAILED'),
      -- The same person was answered on this post a few minutes ago (one answer for a burst of comments).
      'repeat', c.customer_external_id is not null and exists (
        select 1 from public.inbox_automation_log l join public.inbox_conversations o on o.id = l.conversation_id
        where l.kind = 'COMMENT_REPLY' and l.status = 'SENT' and l.created_at > now() - interval '10 minutes'
          and o.id <> c.id and o.channel_id = c.channel_id and o.kind = 'COMMENT' and o.post_external_id = c.post_external_id
          and o.customer_external_id = c.customer_external_id)));
    if coalesce((s.moderation ->> 'enabled')::boolean, false)
       and (cardinality(s.moderation_channels) = 0 or c.channel_id = any (s.moderation_channels)) then
      v_reason := public._inbox_moderation_reason(m.body, s.moderation);
      if v_reason is not null then
        v_out := v_out || jsonb_build_object('moderate', jsonb_build_object('hide', true, 'reason', v_reason));
      end if;
    end if;
  end if;

  if not (c.channel_id = any (s.auto_reply_channels)) or (c.kind = 'COMMENT' and not v_top) then
    return v_out;
  end if;
  v_rule := public._inbox_rule_for(m.body, c.kind, c.channel_id, c.post_external_id);
  if v_rule is null then
    -- The comment replies stand in for the default first reply.
    if c.kind = 'COMMENT' and jsonb_typeof(v_out -> 'comments' -> 'reply') = 'object' then
      return v_out;
    end if;
    v_first := case when c.kind = 'MESSAGE'
      then not exists (select 1 from public.inbox_messages x where x.conversation_id = c.id and x.id <> m.id)
      else c.customer_external_id is null or not exists (select 1 from public.inbox_conversations o
        where o.channel_id = c.channel_id and o.kind = 'COMMENT' and o.id <> c.id and o.customer_external_id = c.customer_external_id and o.created_at < c.created_at) end;
    if v_first then
      select id into v_rule from public.inbox_auto_replies
      where is_default and enabled and applies_to in (c.kind, 'BOTH') and (cardinality(channel_ids) = 0 or c.channel_id = any (channel_ids));
    end if;
  end if;
  if v_rule is null then
    return v_out;
  end if;
  select * into r from public.inbox_auto_replies where id = v_rule;
  if exists (select 1 from public.inbox_automation_log l where l.conversation_id = c.id and l.rule_id = r.id and l.status = 'SENT'
             and (r.once_per_customer or l.created_at > now() - interval '10 minutes')) then
    return v_out || jsonb_build_object('skipped', r.name);
  end if;
  return v_out || jsonb_build_object('replies', jsonb_build_array(jsonb_build_object(
    'rule_id', r.id, 'name', r.name, 'reply_text', nullif(trim(coalesce(r.reply_text, '')), ''),
    'private_text', case when c.kind = 'COMMENT' then nullif(trim(coalesce(r.private_text, '')), '') end,
    'like', c.kind = 'COMMENT' and r.like_comment)));
end;
$$;

-- The outcome of something that ran by itself (or a comment action that failed).
-- p: {kind, status, rule_id, conversation_id, message_id, detail, actor, action}. A removal that was done marks
-- the comment hidden, or deleted (it then shows under Deleted and no longer waits for an answer).
create or replace function public.inbox_automation_record(p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rule uuid := nullif(p ->> 'rule_id', '')::uuid;
  v_action text := upper(nullif(p ->> 'action', ''));
  v_msg uuid := nullif(p ->> 'message_id', '')::uuid;
  m public.inbox_messages;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_action is not null and v_action not in ('DELETE', 'HIDE', 'PUBLIC', 'PRIVATE') then
    v_action := null;
  end if;
  insert into public.inbox_automation_log (kind, status, rule_id, conversation_id, message_id, detail, actor, action)
  values (p ->> 'kind', p ->> 'status', v_rule, nullif(p ->> 'conversation_id', '')::uuid, v_msg,
    left(nullif(p ->> 'detail', ''), 500), nullif(p ->> 'actor', '')::uuid, v_action);
  if p ->> 'kind' = 'AUTO_REPLY' and p ->> 'status' = 'SENT' and v_rule is not null then
    update public.inbox_auto_replies set sent_count = sent_count + 1, last_sent_at = now() where id = v_rule;
  end if;
  if p ->> 'kind' = 'MODERATION' and p ->> 'status' = 'DONE' and v_msg is not null then
    if v_action = 'DELETE' then
      update public.inbox_messages set removed_at = coalesce(removed_at, now()),
        filtered = left(coalesce(nullif(p ->> 'detail', ''), 'Removed'), 120)
      where id = v_msg
      returning * into m;
      if m.id is not null then
        update public.inbox_conversations c set awaiting_since = null where c.id = m.conversation_id and c.thread_key = m.external_id;
      end if;
    else
      update public.inbox_messages set hidden = true, filtered = left(coalesce(nullif(p ->> 'detail', ''), 'Moderation'), 120)
      where id = v_msg;
    end if;
  end if;
end;
$$;

-- What the assistant needs to answer comments on one post: the shop, its setup answers and delivery charges,
-- the post (caption, note, products) and the latest approved answers.
create or replace function public._ai_comment_context(p_channel uuid, p_post text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  s public.ai_settings := public._ai_settings();
  v_rules jsonb := public._inbox_comment_rules(p_channel, p_post);
begin
  return jsonb_build_object(
    'rules', v_rules,
    'channel', (select jsonb_build_object('id', ch.id, 'platform', ch.platform, 'name', ch.name) from public.inbox_channels ch where ch.id = p_channel),
    'shop', jsonb_build_object('name', (select mm.name from public.merchants mm join public.inbox_channels ch on ch.merchant_id = mm.id where ch.id = p_channel)),
    'settings', jsonb_build_object('reply_language', s.reply_language, 'shop_notes', coalesce(s.shop_notes, ''),
      'setup', coalesce(s.knowledge, '{}'::jsonb)),
    'delivery', public._ai_delivery(),
    'products', public._ai_catalog_rows(array(select x::uuid from jsonb_array_elements_text(v_rules -> 'post' -> 'product_ids') x)),
    'examples', coalesce((select jsonb_agg(jsonb_build_object('customer', e.customer_text, 'reply', e.reply_text) order by e.created_at desc)
      from (select * from public.ai_examples where enabled and status = 'APPROVED' order by created_at desc limit 40) e), '[]'::jsonb));
end;
$$;

create or replace function public.ai_comment_context(p_conversation uuid, p_message uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  m public.inbox_messages;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into c from public.inbox_conversations where id = p_conversation;
  select * into m from public.inbox_messages where id = p_message and conversation_id = p_conversation;
  if c.id is null or m.id is null then
    raise exception 'NOT_FOUND: comment not found' using errcode = 'P0001';
  end if;
  return public._ai_comment_context(c.channel_id, c.post_external_id) || jsonb_build_object(
    'comment', jsonb_build_object('text', left(coalesce(m.body, ''), 2000), 'name', coalesce(nullif(btrim(m.sender_name), ''), c.customer_name),
      'at', m.created_at, 'photo', coalesce(jsonb_array_length(m.attachments), 0) > 0),
    'thread', coalesce((select jsonb_agg(jsonb_build_object('direction', x.direction, 'text', left(coalesce(x.body, ''), 500), 'private', x.private_reply)
        order by x.created_at)
      from (select * from public.inbox_messages where conversation_id = c.id and id <> m.id and status <> 'FAILED'
            order by created_at desc limit 10) x), '[]'::jsonb));
end;
$$;

-- A comment the customer changed (Facebook sends the new words): kept, so removal can check them again.
create or replace function public.inbox_comment_edited(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  m public.inbox_messages;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  update public.inbox_messages im set body = left(coalesce(p ->> 'body', ''), 8000)
  from public.inbox_conversations c
  where im.conversation_id = c.id and c.channel_id = (p ->> 'channel_id')::uuid and c.kind = 'COMMENT'
    and im.external_id = p ->> 'external_id' and im.direction = 'IN' and im.removed_at is null
  returning im.* into m;
  if m.id is null then
    return null;
  end if;
  return jsonb_build_object('conversation_id', m.conversation_id, 'message_id', m.id);
end;
$$;

revoke all on function public.inbox_post_save(jsonb), public.inbox_posts_save(uuid, jsonb), public.inbox_automation_plan(uuid, uuid),
  public.inbox_automation_record(jsonb), public._ai_comment_context(uuid, text), public.ai_comment_context(uuid, uuid),
  public.inbox_comment_edited(jsonb) from public, anon, authenticated;
grant execute on function public.inbox_post_save(jsonb), public.inbox_posts_save(uuid, jsonb), public.inbox_automation_plan(uuid, uuid),
  public.inbox_automation_record(jsonb), public.ai_comment_context(uuid, uuid), public.inbox_comment_edited(jsonb) to service_role;

-- ---------------------------------------------------------------- staff: Comment replies
create or replace function public.inbox_comment_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ai jsonb := public._platform_ai_settings();
begin
  perform public.require_permission('inbox.view');
  return jsonb_build_object(
    'settings', public._inbox_comment_settings(),
    'can_manage', public.has_permission('inbox.manage'),
    'ai', jsonb_build_object('available', coalesce((v_ai ->> 'enabled')::boolean, false) and coalesce((v_ai ->> 'has_key')::boolean, false)),
    'channels', coalesce((select jsonb_agg(jsonb_build_object('id', ch.id, 'platform', ch.platform, 'name', ch.name, 'status', ch.status,
        'receive_comments', ch.receive_comments) order by ch.created_at)
      from public.inbox_channels ch where ch.status <> 'DISCONNECTED' and ch.platform in ('FACEBOOK', 'INSTAGRAM')), '[]'::jsonb),
    'stats', (select jsonb_build_object(
        'deleted', count(*) filter (where kind = 'MODERATION' and status = 'DONE' and action = 'DELETE'),
        'hidden', count(*) filter (where kind = 'MODERATION' and status = 'DONE' and coalesce(action, 'HIDE') = 'HIDE'),
        'public', count(*) filter (where kind = 'COMMENT_REPLY' and status = 'SENT' and action = 'PUBLIC'),
        'private', count(*) filter (where kind = 'COMMENT_REPLY' and status = 'SENT' and action = 'PRIVATE'),
        'failed', count(*) filter (where status = 'FAILED'))
      from public.inbox_automation_log where kind in ('MODERATION', 'COMMENT_REPLY') and created_at > now() - interval '7 days'),
    'recent', coalesce((select jsonb_agg(x.j order by x.created_at desc) from (
        select l.created_at, jsonb_build_object('id', l.id, 'kind', l.kind, 'status', l.status, 'action', l.action, 'detail', l.detail,
          'created_at', l.created_at, 'conversation_id', l.conversation_id,
          'comment', left(coalesce(m.body, ''), 300), 'name', coalesce(m.sender_name, c.customer_name), 'platform', ch.platform,
          'post_caption', left(ip.caption, 120)) as j
        from public.inbox_automation_log l
        left join public.inbox_messages m on m.id = l.message_id
        left join public.inbox_conversations c on c.id = l.conversation_id
        left join public.inbox_channels ch on ch.id = c.channel_id
        left join public.inbox_posts ip on ip.channel_id = c.channel_id and ip.external_id = c.post_external_id
        where l.kind in ('MODERATION', 'COMMENT_REPLY')
        order by l.created_at desc limit 30) x), '[]'::jsonb));
end;
$$;

-- Saves the defaults for every post. The earlier moderation keys follow (an inbox function from before hides
-- by them; it knows no bad-word list).
create or replace function public.inbox_comment_settings_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  cur jsonb := public._inbox_comment_settings();
  r jsonb;
  k text;
  v_public jsonb;
  v_private jsonb;
  v_removal jsonb;
  v_words jsonb;
  v_allow jsonb;
  v_ids uuid[];
  v jsonb;
begin
  perform public.require_permission('inbox.manage');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION: comment settings are not valid' using errcode = '22023';
  end if;
  v_public := public._inbox_comment_reply_clean(case when jsonb_typeof(p -> 'public') = 'object' then p -> 'public' else cur -> 'public' end, false);
  v_private := public._inbox_comment_reply_clean(case when jsonb_typeof(p -> 'private') = 'object' then p -> 'private' else cur -> 'private' end, true);
  r := case when jsonb_typeof(p -> 'removal') = 'object' then (cur -> 'removal') || (p -> 'removal') else cur -> 'removal' end;
  foreach k in array array['bad_words', 'links', 'phones'] loop
    if coalesce(r ->> k, 'OFF') not in ('DELETE', 'HIDE', 'OFF') then
      raise exception 'VALIDATION: choose Delete, Hide or Off' using errcode = '22023';
    end if;
  end loop;
  if coalesce(r ->> 'words_action', 'HIDE') not in ('DELETE', 'HIDE') then
    raise exception 'VALIDATION: choose Delete or Hide for your words' using errcode = '22023';
  end if;
  v_words := public._inbox_word_list(r -> 'words', 100, 'words of your own');
  v_allow := public._inbox_word_list(r -> 'allow', 100, 'allowed words');
  v_removal := jsonb_build_object('on', coalesce((r ->> 'on')::boolean, true), 'bad_words', coalesce(r ->> 'bad_words', 'DELETE'),
    'links', coalesce(r ->> 'links', 'OFF'), 'phones', coalesce(r ->> 'phones', 'OFF'), 'words', v_words,
    'words_action', coalesce(r ->> 'words_action', 'HIDE'), 'allow', v_allow, 'ai_check', coalesce((r ->> 'ai_check')::boolean, true));
  select coalesce(array_agg(distinct x::uuid), '{}') into v_ids
  from jsonb_array_elements_text(case when jsonb_typeof(p -> 'channel_ids') = 'array' then p -> 'channel_ids' else cur -> 'channel_ids' end) x;
  if exists (select 1 from unnest(v_ids) u where not exists (select 1 from public.inbox_channels ch where ch.id = u)) then
    raise exception 'VALIDATION: unknown channel' using errcode = '22023';
  end if;
  v := jsonb_build_object('public', v_public, 'private', v_private, 'removal', v_removal,
    'live_videos', coalesce((p ->> 'live_videos')::boolean, (cur ->> 'live_videos')::boolean, false), 'channel_ids', to_jsonb(v_ids));
  insert into public.inbox_settings (merchant_id) values (public.current_merchant_id()) on conflict (merchant_id) do nothing;
  update public.inbox_settings set
    comments = v,
    moderation = jsonb_build_object('enabled', (v_removal ->> 'on')::boolean, 'hide_phone', v_removal ->> 'phones' <> 'OFF',
      'hide_links', v_removal ->> 'links' <> 'OFF', 'keywords', v_words),
    moderation_channels = v_ids,
    updated_by = auth.uid(), updated_at = now()
  where merchant_id = public.current_merchant_id();
  return public.inbox_comment_settings();
end;
$$;

-- Post settings: the posts Fullfilio knows on a Page (from comments, or loaded), by tab, newest first.
-- p: {channel_id, tab: ALL | CUSTOM | OFF | LIVE | ADS | DEFAULT, q, limit, offset}
create or replace function public.inbox_post_settings_list(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_channel uuid := nullif(p ->> 'channel_id', '')::uuid;
  v_tab text := upper(coalesce(nullif(p ->> 'tab', ''), 'ALL'));
  v_q text := nullif(btrim(coalesce(p ->> 'q', '')), '');
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 30), 1), 100);
  v_offset int := greatest(coalesce((p ->> 'offset')::int, 0), 0);
  v_out jsonb;
begin
  perform public.require_permission('inbox.view');
  with base as (
    select ip.id, ip.channel_id, ip.external_id, ip.caption, ip.image_url, ip.permalink, ip.media_type, ip.is_ad, ip.is_live,
      ip.posted_at, ip.likes, ip.comments, ip.created_at, ch.platform,
      ps.mode as ps_mode, ps.public_reply, ps.private_reply, ps.product_ids, ps.note
    from public.inbox_posts ip
    join public.inbox_channels ch on ch.id = ip.channel_id and ch.platform in ('FACEBOOK', 'INSTAGRAM') and ch.status <> 'DISCONNECTED'
    left join public.inbox_post_settings ps on ps.channel_id = ip.channel_id and ps.post_external_id = ip.external_id
    where (v_channel is null or ip.channel_id = v_channel)
      and (v_q is null or strpos(lower(coalesce(ip.caption, '')), lower(v_q)) > 0 or ip.external_id = v_q)
  ), tabbed as (
    select * from base
    where case v_tab when 'CUSTOM' then ps_mode = 'CUSTOM' when 'OFF' then ps_mode = 'OFF' when 'LIVE' then is_live
                     when 'ADS' then is_ad when 'DEFAULT' then ps_mode is null else true end
  )
  select jsonb_build_object(
    'counts', (select jsonb_build_object('all', count(*), 'custom', count(*) filter (where ps_mode = 'CUSTOM'),
        'off', count(*) filter (where ps_mode = 'OFF'), 'live', count(*) filter (where is_live),
        'ads', count(*) filter (where is_ad), 'default', count(*) filter (where ps_mode is null)) from base),
    'total', (select count(*) from tabbed),
    'posts', coalesce((select jsonb_agg(jsonb_build_object(
        'channel_id', t.channel_id, 'platform', t.platform, 'external_id', t.external_id, 'caption', left(t.caption, 600),
        'image_url', t.image_url, 'permalink', t.permalink, 'media_type', t.media_type, 'is_ad', t.is_ad, 'is_live', t.is_live,
        'posted_at', t.posted_at, 'likes', t.likes, 'comments', t.comments,
        'inbox_comments', (select count(*) from public.inbox_conversations c
                           where c.channel_id = t.channel_id and c.kind = 'COMMENT' and c.post_external_id = t.external_id),
        'last_comment_at', (select max(c.last_message_at) from public.inbox_conversations c
                            where c.channel_id = t.channel_id and c.kind = 'COMMENT' and c.post_external_id = t.external_id),
        'mode', coalesce(t.ps_mode, 'DEFAULT'), 'public_reply', coalesce(t.public_reply, '{}'::jsonb),
        'private_reply', coalesce(t.private_reply, '{}'::jsonb), 'note', t.note,
        'products', public._ai_catalog_rows(coalesce(t.product_ids, '{}'::uuid[])))
        order by t.posted_at desc nulls last, t.created_at desc)
      from (select * from tabbed order by posted_at desc nulls last, created_at desc limit v_limit offset v_offset) t), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

-- A post's own settings. p: {channel_id, post_external_id, mode: DEFAULT | CUSTOM | OFF, public, private, product_ids, note}
create or replace function public.inbox_post_settings_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_channel uuid := nullif(p ->> 'channel_id', '')::uuid;
  v_post text := nullif(btrim(coalesce(p ->> 'post_external_id', '')), '');
  v_mode text := upper(coalesce(nullif(p ->> 'mode', ''), 'CUSTOM'));
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_ids uuid[];
begin
  perform public.require_permission('inbox.manage');
  if v_channel is null or v_post is null or not exists (select 1 from public.inbox_posts where channel_id = v_channel and external_id = v_post) then
    raise exception 'NOT_FOUND: post not found' using errcode = 'P0001';
  end if;
  if v_mode not in ('DEFAULT', 'CUSTOM', 'OFF') then
    raise exception 'VALIDATION: choose Use defaults, Customize or Turn off' using errcode = '22023';
  end if;
  if v_mode = 'DEFAULT' then
    delete from public.inbox_post_settings where channel_id = v_channel and post_external_id = v_post;
    return jsonb_build_object('mode', 'DEFAULT');
  end if;
  if length(coalesce(v_note, '')) > 1000 then
    raise exception 'VALIDATION: the note can be 1000 characters at most' using errcode = '22023';
  end if;
  select coalesce(array_agg(pr.id order by x.ord), '{}') into v_ids
  from jsonb_array_elements_text(case when jsonb_typeof(p -> 'product_ids') = 'array' then p -> 'product_ids' else '[]'::jsonb end) with ordinality x(id, ord)
  join public.products pr on pr.id::text = lower(x.id);
  if cardinality(v_ids) > 20 then
    raise exception 'VALIDATION: at most 20 products per post' using errcode = '22023';
  end if;
  insert into public.inbox_post_settings (channel_id, post_external_id, mode, public_reply, private_reply, product_ids, note, updated_by)
  values (v_channel, v_post, v_mode,
    coalesce(public._inbox_comment_reply_clean(p -> 'public', false), '{}'::jsonb),
    coalesce(public._inbox_comment_reply_clean(p -> 'private', true), '{}'::jsonb),
    v_ids, v_note, auth.uid())
  on conflict (channel_id, post_external_id) do update set mode = excluded.mode, public_reply = excluded.public_reply,
    private_reply = excluded.private_reply, product_ids = excluded.product_ids, note = excluded.note,
    updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('mode', v_mode);
end;
$$;

-- Test a comment: the same rules and facts the inbox function uses for a post, for a comment typed by the team
-- (nothing is posted). p: {channel_id, post_external_id, samples: recent real comments on the Page too}
create or replace function public.inbox_comment_preview_context(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_channel uuid := nullif(p ->> 'channel_id', '')::uuid;
  v_post text := nullif(btrim(coalesce(p ->> 'post_external_id', '')), '');
  v_ai jsonb := public._platform_ai_settings();
  v jsonb;
begin
  perform public.require_permission('inbox.view');
  if v_channel is null or v_post is null or not exists (select 1 from public.inbox_posts where channel_id = v_channel and external_id = v_post) then
    raise exception 'NOT_FOUND: post not found' using errcode = 'P0001';
  end if;
  v := public._ai_comment_context(v_channel, v_post) || jsonb_build_object(
    'ai', coalesce((v_ai ->> 'enabled')::boolean, false) and coalesce((v_ai ->> 'has_key')::boolean, false));
  if coalesce((p ->> 'samples')::boolean, false) then
    v := v || jsonb_build_object('samples', coalesce((select jsonb_agg(x.body) from (
        select m.body from public.inbox_messages m join public.inbox_conversations c on c.id = m.conversation_id
        where c.kind = 'COMMENT' and c.channel_id = v_channel and m.direction = 'IN' and coalesce(btrim(m.body), '') <> ''
          and m.created_at > now() - interval '30 days'
        order by m.created_at desc limit 12) x), '[]'::jsonb));
  end if;
  return v;
end;
$$;

revoke all on function public.inbox_comment_settings(), public.inbox_comment_settings_save(jsonb), public.inbox_post_settings_list(jsonb),
  public.inbox_post_settings_save(jsonb), public.inbox_comment_preview_context(jsonb) from public, anon;
grant execute on function public.inbox_comment_settings(), public.inbox_comment_settings_save(jsonb), public.inbox_post_settings_list(jsonb),
  public.inbox_post_settings_save(jsonb), public.inbox_comment_preview_context(jsonb) to authenticated;

-- ================================================================ 2. AI Product Map

-- The map: groups of products with the words customers use for them. groups: [{name, words: [..], product_ids: [..]}]
create table if not exists public.ai_product_map (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id) unique,
  groups jsonb not null default '[]'::jsonb check (jsonb_typeof(groups) = 'array'),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_product_map_changes (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  summary text not null check (length(btrim(summary)) between 1 and 500),
  groups int not null default 0 check (groups >= 0),
  products int not null default 0 check (products >= 0),
  actor uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ai_product_map_changes_recent_idx on public.ai_product_map_changes (merchant_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['ai_product_map', 'ai_product_map_changes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format($p$create policy tenant_isolation on public.%I as restrictive for all to public
      using (merchant_id = (select public.current_merchant_id()))
      with check (merchant_id = (select public.current_merchant_id()) and not (select public._support_read_only()))$p$, t);
    execute format('drop policy if exists app_owner_all on public.%I', t);
    execute format('create policy app_owner_all on public.%I for all to app_owner using (true) with check (true)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Text as customers write it: lower case, and the Bangla letters people swap (ী/ি, ূ/ু, ষ/স/শ, ণ/ন) as one.
create or replace function public._ai_fold(p text)
returns text
language sql
immutable
as $$
  select translate(lower(coalesce(p, '')), 'ীূঈঊষসণঁ', 'িুইউশশন')
$$;

-- Letters and digits only (English and Bangla), one space between words.
create or replace function public._ai_words(p text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(public._ai_fold(p), '[^a-z0-9ঀ-৿]+', ' ', 'g'))
$$;

-- A word without its English plural ending (rings → ring, watches → watch; dress stays).
create or replace function public._ai_singular(p text)
returns text
language sql
immutable
as $$
  select case
    when length(p) > 4 and right(p, 3) in ('ses', 'xes', 'zes', 'hes') then left(p, -2)
    when length(p) > 3 and right(p, 1) = 's' and right(p, 2) <> 'ss' then left(p, -1)
    else p end
$$;

-- The groups a customer's words name, best first: a group's name or one of its words is one of the words (a word
-- and its plural are one; a word of 4 letters or more also matches a longer word that starts with it, as আংটি in
-- আংটিটা), or the words hold a group word of several words ("gold ring"). [{name, word, hits, product_ids}]
create or replace function public._ai_product_map_match(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_groups jsonb;
  v_q text := ' ' || public._ai_words(p_query) || ' ';
  v_terms text[];
  g jsonb;
  w text;
  fw text;
  t text;
  v_hit text;
  v_hits int;
  v_i int := 0;
  v_out jsonb := '[]'::jsonb;
begin
  select groups into v_groups from public.ai_product_map limit 1;
  v_terms := array(select x from unnest(string_to_array(btrim(v_q), ' ')) x where length(x) >= 2 limit 12);
  if v_groups is null or jsonb_array_length(v_groups) = 0 or cardinality(v_terms) = 0 then
    return '[]'::jsonb;
  end if;
  for g in select value from jsonb_array_elements(v_groups) loop
    v_i := v_i + 1;
    v_hit := null;
    v_hits := 0;
    for w in select x from jsonb_array_elements_text(coalesce(g -> 'words', '[]'::jsonb) || jsonb_build_array(g ->> 'name')) x loop
      fw := public._ai_words(w);
      continue when length(fw) < 2;
      if strpos(fw, ' ') > 0 then
        if strpos(v_q, ' ' || fw || ' ') > 0 then
          v_hits := v_hits + 2;
          v_hit := coalesce(v_hit, w);
        end if;
      else
        foreach t in array v_terms loop
          if t = fw or public._ai_singular(t) = public._ai_singular(fw)
             or (length(fw) >= 4 and length(t) > length(fw) and left(t, length(fw)) = fw) then
            v_hits := v_hits + 1;
            v_hit := coalesce(v_hit, w);
            exit;
          end if;
        end loop;
      end if;
    end loop;
    if v_hits > 0 then
      v_out := v_out || jsonb_build_array(jsonb_build_object('name', g ->> 'name', 'word', v_hit, 'hits', v_hits, 'ord', v_i,
        'product_ids', coalesce(g -> 'product_ids', '[]'::jsonb)));
    end if;
  end loop;
  return coalesce((select jsonb_agg(x order by (x ->> 'hits')::int desc, (x ->> 'ord')::int) from jsonb_array_elements(v_out) x), '[]'::jsonb);
end;
$$;

-- Products for a customer's words: the products of the groups they name (in stock first), then the catalog
-- search's. The assistant's product search, and the Recommend panel's.
create or replace function public.ai_product_search(p_query text, p_limit int default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 8), 1), 20);
  v_groups jsonb;
  g jsonb;
  pid text;
  v_ids uuid[] := '{}';
  v_names text[] := '{}';
  v_map jsonb := '[]'::jsonb;
  v_search jsonb;
  x jsonb;
begin
  perform public._ai_can_read();
  v_groups := public._ai_product_map_match(p_query);
  for g in select value from jsonb_array_elements(v_groups) loop
    for pid in select y from jsonb_array_elements_text(g -> 'product_ids') y loop
      if pid ~ '^[0-9a-fA-F-]{36}$' and not (pid::uuid = any (v_ids)) and cardinality(v_ids) < 60 then
        v_ids := v_ids || pid::uuid;
        v_names := v_names || (g ->> 'name');
      end if;
    end loop;
  end loop;
  if cardinality(v_ids) > 0 then
    select coalesce(jsonb_agg(z.j order by z.stock desc, z.pos), '[]'::jsonb) into v_map
    from (select r.value || jsonb_build_object('group', v_names[array_position(v_ids, (r.value ->> 'product_id')::uuid)]) as j,
            coalesce((r.value ->> 'in_stock')::boolean, false) as stock, r.ordinality as pos
          from jsonb_array_elements(public._ai_catalog_rows(v_ids)) with ordinality r
          order by stock desc, pos
          limit v_limit) z;
  end if;
  if jsonb_array_length(v_map) >= v_limit then
    return v_map;
  end if;
  v_search := public.ai_catalog_search(p_query, v_limit);
  for x in select value from jsonb_array_elements(v_search) loop
    exit when jsonb_array_length(v_map) >= v_limit;
    if not ((x ->> 'product_id')::uuid = any (v_ids)) then
      v_map := v_map || jsonb_build_array(x);
    end if;
  end loop;
  return v_map;
end;
$$;

-- What the shop sells, for the assistant's prompt: each group with a few of its words and how many products.
create or replace function public._ai_product_map_brief()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object('name', g.value ->> 'name',
      'words', coalesce((select jsonb_agg(w.value) from (select value from jsonb_array_elements(coalesce(g.value -> 'words', '[]'::jsonb)) limit 6) w), '[]'::jsonb),
      'count', jsonb_array_length(coalesce(g.value -> 'product_ids', '[]'::jsonb))) order by g.ordinality)
    from public.ai_product_map m, jsonb_array_elements(m.groups) with ordinality g
    where g.ordinality <= 120), '[]'::jsonb)
$$;

create or replace function public.ai_product_map_brief()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return public._ai_product_map_brief();
end;
$$;

-- AI assistant → Product map: the groups, every product to place, recent changes.
create or replace function public.ai_product_map_view()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_product_map;
begin
  perform public.require_permission('inbox.view');
  select * into v from public.ai_product_map limit 1;
  return jsonb_build_object(
    'groups', coalesce(v.groups, '[]'::jsonb),
    'saved', v.id is not null,
    'updated_at', v.updated_at,
    'can_manage', public.has_permission('inbox.manage'),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'category', p.category, 'brand', p.brand,
        'tags', to_jsonb(p.tags), 'price', p.price, 'image_url', p.image_url) order by p.name)
      from (select pr.id, pr.name, cat.name as category, pr.brand, pr.tags, pr.price,
              (select pi.url from public.product_images pi where pi.product_id = pr.id order by pi.is_primary desc, pi.position limit 1) as image_url
            from public.products pr left join public.categories cat on cat.id = pr.category_id
            where pr.status = 'ACTIVE' order by pr.updated_at desc limit 3000) p), '[]'::jsonb),
    'changes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'summary', c.summary, 'groups', c.groups, 'products', c.products,
        'created_at', c.created_at, 'by', (select pf.full_name from public.profiles pf where pf.id = c.actor)) order by c.created_at desc)
      from (select * from public.ai_product_map_changes order by created_at desc limit 10) c), '[]'::jsonb));
end;
$$;

-- Saves the whole map. Each product sits in one group (a later group's copy is dropped); unknown products are left out.
create or replace function public.ai_product_map_save(p_groups jsonb, p_summary text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  g jsonb;
  v_name text;
  v_words jsonb;
  v_ids uuid[];
  v_seen uuid[] := '{}';
  v_names text[] := '{}';
  v_out jsonb := '[]'::jsonb;
  v_products int := 0;
begin
  perform public.require_permission('inbox.manage');
  if p_groups is null or jsonb_typeof(p_groups) <> 'array' then
    raise exception 'VALIDATION: the product map is not valid' using errcode = '22023';
  end if;
  if jsonb_array_length(p_groups) > 300 then
    raise exception 'VALIDATION: at most 300 groups' using errcode = '22023';
  end if;
  for g in select value from jsonb_array_elements(p_groups) loop
    v_name := btrim(coalesce(g ->> 'name', ''));
    if length(v_name) not between 1 and 60 then
      raise exception 'VALIDATION: every group needs a name of up to 60 characters' using errcode = '22023';
    end if;
    if lower(v_name) = any (v_names) then
      raise exception 'VALIDATION: two groups are called "%"', v_name using errcode = '22023';
    end if;
    v_names := v_names || lower(v_name);
    select coalesce(jsonb_agg(w order by n), '[]'::jsonb) into v_words
    from (select min(n) as n, w from (select left(lower(btrim(x)), 40) as w, n
            from jsonb_array_elements_text(case when jsonb_typeof(g -> 'words') = 'array' then g -> 'words' else '[]'::jsonb end) with ordinality y(x, n)
            where btrim(x) <> '') z group by w) q;
    if jsonb_array_length(v_words) > 30 then
      raise exception 'VALIDATION: at most 30 words in "%"', v_name using errcode = '22023';
    end if;
    select coalesce(array_agg(pr.id order by y.n), '{}') into v_ids
    from jsonb_array_elements_text(case when jsonb_typeof(g -> 'product_ids') = 'array' then g -> 'product_ids' else '[]'::jsonb end) with ordinality y(x, n)
    join public.products pr on pr.id::text = lower(y.x)
    where not (pr.id = any (v_seen));
    select coalesce(array_agg(distinct u), '{}') into v_ids from unnest(v_ids) u;
    v_seen := v_seen || v_ids;
    v_products := v_products + cardinality(v_ids);
    v_out := v_out || jsonb_build_array(jsonb_build_object('name', v_name, 'words', v_words, 'product_ids', to_jsonb(v_ids)));
  end loop;
  insert into public.ai_product_map (groups, updated_by) values (v_out, auth.uid())
  on conflict (merchant_id) do update set groups = excluded.groups, updated_by = excluded.updated_by, updated_at = now();
  insert into public.ai_product_map_changes (summary, groups, products, actor)
  values (left(coalesce(nullif(btrim(p_summary), ''), 'Saved the product map'), 500), jsonb_array_length(v_out), v_products, auth.uid());
  delete from public.ai_product_map_changes where id in (select id from public.ai_product_map_changes order by created_at desc offset 50);
  return public.ai_product_map_view();
end;
$$;

-- The Recommend panel: the groups a customer's words name and the products the assistant would find.
create or replace function public.ai_product_recommend(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('name', g ->> 'name', 'word', g ->> 'word',
        'count', jsonb_array_length(coalesce(g -> 'product_ids', '[]'::jsonb))))
      from jsonb_array_elements(public._ai_product_map_match(p_query)) g), '[]'::jsonb),
    'products', public.ai_product_search(p_query, 12));
end;
$$;

-- The assistant's view of a conversation also lists what the shop sells, from the map (patched in place, so
-- earlier changes to it stay).
do $$
declare
  v_def text := replace(pg_get_functiondef('public._ai_context(uuid)'::regprocedure), E'\r', '');
  v_anchor text := $a$'delivery', public._ai_delivery(),$a$;
begin
  if position('_ai_product_map_brief' in v_def) > 0 then
    return; -- already applied
  end if;
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
    raise notice '_ai_context: the delivery line was not found once; the product map is not in the assistant''s prompt';
    return;
  end if;
  v_def := replace(v_def, v_anchor, v_anchor || $b$
    'product_map', public._ai_product_map_brief(),$b$);
  execute v_def;
end $$;

revoke all on function public._ai_fold(text), public._ai_words(text), public._ai_singular(text), public._ai_product_map_match(text),
  public._ai_product_map_brief() from public, anon, authenticated;
revoke all on function public.ai_product_search(text, int), public.ai_product_map_brief(), public.ai_product_map_view(),
  public.ai_product_map_save(jsonb, text), public.ai_product_recommend(text) from public, anon;
grant execute on function public.ai_product_search(text, int), public.ai_product_map_brief(), public.ai_product_map_view(),
  public.ai_product_map_save(jsonb, text), public.ai_product_recommend(text) to authenticated, service_role;

-- ================================================================ 3. AI Trainer

-- A change taught by chatting. PENDING until Go live; LIVE once applied; DISCARDED (Undo all before going live)
-- or UNDONE (taken back after). RULE: {text, target: shop_notes | handover_notes}; ANSWER: {question, answer};
-- SETTING: {key, value}.
create table if not exists public.ai_trainer_changes (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  status text not null default 'PENDING' check (status in ('PENDING', 'LIVE', 'DISCARDED', 'UNDONE')),
  kind text not null check (kind in ('RULE', 'ANSWER', 'SETTING')),
  -- The owner's own words, and what the change is in one line.
  instruction text check (length(instruction) <= 1000),
  title text not null check (length(btrim(title)) between 1 and 200),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  -- What going live did (the line added, the approved answer made, the setting's earlier value), for Undo.
  applied jsonb,
  created_by uuid references public.profiles(id) on delete set null,
  -- The clock, not the transaction's time: changes staged together keep their order.
  created_at timestamptz not null default clock_timestamp(),
  live_at timestamptz,
  live_by uuid references public.profiles(id) on delete set null,
  undone_at timestamptz,
  undone_by uuid references public.profiles(id) on delete set null
);
create index if not exists ai_trainer_changes_recent_idx on public.ai_trainer_changes (merchant_id, created_at desc);

-- A Full check: practice chats answered by the assistant and graded.
create table if not exists public.ai_trainer_checks (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  score int not null check (score between 0 and 100),
  passed int not null default 0 check (passed >= 0),
  total int not null default 0 check (total >= 0),
  results jsonb not null default '[]'::jsonb check (jsonb_typeof(results) = 'array'),
  -- The changes waiting for Go live were tried too.
  with_changes boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ai_trainer_checks_recent_idx on public.ai_trainer_checks (merchant_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['ai_trainer_changes', 'ai_trainer_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format($p$create policy tenant_isolation on public.%I as restrictive for all to public
      using (merchant_id = (select public.current_merchant_id()))
      with check (merchant_id = (select public.current_merchant_id()) and not (select public._support_read_only()))$p$, t);
    execute format('drop policy if exists app_owner_all on public.%I', t);
    execute format('create policy app_owner_all on public.%I for all to app_owner using (true) with check (true)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Approved answers the trainer made.
alter table public.ai_examples drop constraint if exists ai_examples_source_check;
alter table public.ai_examples add constraint ai_examples_source_check check (source in ('MANUAL', 'PREVIEW', 'CHAT', 'TRAINER'));

-- A setting the trainer may change, checked; its value as text.
create or replace function public._ai_trainer_setting(p_key text, p_value jsonb)
returns text
language plpgsql
immutable
as $$
declare
  v text := case when jsonb_typeof(p_value) = 'string' then p_value #>> '{}' else p_value::text end;
begin
  if p_key = 'reply_language' and v in ('AUTO', 'BN', 'EN', 'BANGLISH') then
    return v;
  elsif p_key = 'order_after' and v in ('PENDING', 'CONFIRM') then
    return v;
  elsif p_key in ('can_take_orders', 'can_track_orders', 'can_change_orders') and v in ('true', 'false') then
    return v;
  elsif p_key = 'pause_minutes' and v ~ '^[0-9]{1,5}$' and v::int between 0 and 10080 then
    return v;
  elsif p_key = 'handoff_message' and length(btrim(coalesce(v, ''))) between 1 and 500 then
    return btrim(v);
  end if;
  raise exception 'VALIDATION: the trainer cannot set % to that', coalesce(p_key, 'this') using errcode = '22023';
end;
$$;

create or replace function public._ai_trainer_change_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id', c.id, 'status', c.status, 'kind', c.kind, 'title', c.title, 'instruction', c.instruction,
    'payload', c.payload, 'applied', c.applied, 'created_at', c.created_at, 'live_at', c.live_at, 'undone_at', c.undone_at,
    'by', (select pf.full_name from public.profiles pf where pf.id = c.created_by))
  from public.ai_trainer_changes c where c.id = p_id
$$;

-- Keeps a change taught by chatting until Go live. p: {kind, title, instruction, payload}
create or replace function public.ai_trainer_stage(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_kind text := upper(coalesce(p ->> 'kind', ''));
  v_title text := btrim(coalesce(p ->> 'title', ''));
  v_payload jsonb;
  x public.ai_trainer_changes;
begin
  perform public.require_permission('inbox.manage');
  if v_kind = 'RULE' then
    if length(btrim(coalesce(p -> 'payload' ->> 'text', ''))) not between 1 and 500 then
      raise exception 'VALIDATION: the rule needs 1 to 500 characters' using errcode = '22023';
    end if;
    v_payload := jsonb_build_object('text', btrim(p -> 'payload' ->> 'text'),
      'target', case when p -> 'payload' ->> 'target' = 'handover_notes' then 'handover_notes' else 'shop_notes' end);
  elsif v_kind = 'ANSWER' then
    if length(btrim(coalesce(p -> 'payload' ->> 'question', ''))) not between 1 and 1000
       or length(btrim(coalesce(p -> 'payload' ->> 'answer', ''))) not between 1 and 2000 then
      raise exception 'VALIDATION: an answer needs the customer''s question and the reply' using errcode = '22023';
    end if;
    v_payload := jsonb_build_object('question', btrim(p -> 'payload' ->> 'question'), 'answer', btrim(p -> 'payload' ->> 'answer'));
  elsif v_kind = 'SETTING' then
    v_payload := jsonb_build_object('key', p -> 'payload' ->> 'key',
      'value', public._ai_trainer_setting(p -> 'payload' ->> 'key', p -> 'payload' -> 'value'));
  else
    raise exception 'VALIDATION: a change is a rule, an answer or a setting' using errcode = '22023';
  end if;
  if length(v_title) not between 1 and 200 then
    v_title := left(coalesce(nullif(btrim(coalesce(v_payload ->> 'text', v_payload ->> 'question', '')), ''), 'Change'), 200);
  end if;
  if (select count(*) from public.ai_trainer_changes where status = 'PENDING') >= 20 then
    raise exception 'VALIDATION: 20 changes are waiting; put them live or undo them first' using errcode = '22023';
  end if;
  insert into public.ai_trainer_changes (kind, title, instruction, payload, created_by)
  values (v_kind, v_title, left(nullif(btrim(coalesce(p ->> 'instruction', '')), ''), 1000), v_payload, auth.uid())
  returning * into x;
  return public._ai_trainer_change_json(x.id);
end;
$$;

-- Undo all (before going live): the waiting changes are dropped. p_id: one of them only.
create or replace function public.ai_trainer_discard(p_id uuid default null)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  n int;
begin
  perform public.require_permission('inbox.manage');
  update public.ai_trainer_changes set status = 'DISCARDED', undone_at = now(), undone_by = auth.uid()
  where status = 'PENDING' and (p_id is null or id = p_id);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Go live: every waiting change, oldest first. A rule becomes a line in the assistant's notes (or hand-over
-- notes), an answer becomes an approved answer, a setting is changed (its earlier value kept for Undo).
create or replace function public.ai_trainer_go_live()
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  x public.ai_trainer_changes;
  s public.ai_settings;
  v_line text;
  v_notes text;
  v_id uuid;
  v_key text;
  v_val text;
  v_before text;
  n int := 0;
begin
  perform public.require_permission('inbox.manage');
  insert into public.ai_settings (merchant_id) values (public.current_merchant_id()) on conflict (merchant_id) do nothing;
  for x in select * from public.ai_trainer_changes where status = 'PENDING' order by created_at for update loop
    select * into s from public.ai_settings limit 1;
    if x.kind = 'RULE' then
      v_line := '- ' || (x.payload ->> 'text');
      if x.payload ->> 'target' = 'handover_notes' then
        v_notes := concat_ws(E'\n', nullif(btrim(coalesce(s.handover_notes, '')), ''), v_line);
        if length(v_notes) > 1000 then
          raise exception 'VALIDATION: the hand-over notes are full (1000 characters): shorten them in AI assistant → Settings first' using errcode = '22023';
        end if;
        update public.ai_settings set handover_notes = v_notes, updated_by = auth.uid(), updated_at = now() where id = s.id;
      else
        v_notes := concat_ws(E'\n', nullif(btrim(coalesce(s.shop_notes, '')), ''), v_line);
        if length(v_notes) > 4000 then
          raise exception 'VALIDATION: the notes for the assistant are full (4000 characters): shorten them in AI assistant → Settings first' using errcode = '22023';
        end if;
        update public.ai_settings set shop_notes = v_notes, updated_by = auth.uid(), updated_at = now() where id = s.id;
      end if;
      update public.ai_trainer_changes set applied = jsonb_build_object('line', v_line, 'target', coalesce(x.payload ->> 'target', 'shop_notes'))
      where id = x.id;
    elsif x.kind = 'ANSWER' then
      if (select count(*) from public.ai_examples where status = 'APPROVED') >= 500 then
        raise exception 'VALIDATION: 500 approved answers is the most; remove some in Training first' using errcode = '22023';
      end if;
      insert into public.ai_examples (customer_text, reply_text, note, enabled, source, status, created_by, approved_by, approved_at)
      values (left(x.payload ->> 'question', 1000), left(x.payload ->> 'answer', 2000), 'From the AI Trainer', true, 'TRAINER', 'APPROVED',
        auth.uid(), auth.uid(), now())
      returning id into v_id;
      update public.ai_trainer_changes set applied = jsonb_build_object('example_id', v_id) where id = x.id;
    else
      v_key := x.payload ->> 'key';
      v_val := public._ai_trainer_setting(v_key, x.payload -> 'value');
      v_before := case v_key when 'reply_language' then s.reply_language when 'order_after' then s.order_after
        when 'can_take_orders' then s.can_take_orders::text when 'can_track_orders' then s.can_track_orders::text
        when 'can_change_orders' then s.can_change_orders::text when 'pause_minutes' then s.pause_minutes::text
        when 'handoff_message' then s.handoff_message end;
      perform public._ai_trainer_apply(v_key, v_val);
      update public.ai_trainer_changes set applied = jsonb_build_object('before', v_before) where id = x.id;
    end if;
    update public.ai_trainer_changes set status = 'LIVE', live_at = now(), live_by = auth.uid() where id = x.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- One setting set to a value already checked (one statement per setting, so no value is cast for another).
create or replace function public._ai_trainer_apply(p_key text, p_value text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_key = 'reply_language' then
    update public.ai_settings set reply_language = p_value, updated_by = auth.uid(), updated_at = now();
  elsif p_key = 'order_after' then
    update public.ai_settings set order_after = p_value, updated_by = auth.uid(), updated_at = now();
  elsif p_key = 'can_take_orders' then
    update public.ai_settings set can_take_orders = p_value::boolean, updated_by = auth.uid(), updated_at = now();
  elsif p_key = 'can_track_orders' then
    update public.ai_settings set can_track_orders = p_value::boolean, updated_by = auth.uid(), updated_at = now();
  elsif p_key = 'can_change_orders' then
    update public.ai_settings set can_change_orders = p_value::boolean, updated_by = auth.uid(), updated_at = now();
  elsif p_key = 'pause_minutes' then
    update public.ai_settings set pause_minutes = p_value::int, updated_by = auth.uid(), updated_at = now();
  elsif p_key = 'handoff_message' then
    update public.ai_settings set handoff_message = p_value, updated_by = auth.uid(), updated_at = now();
  else
    raise exception 'VALIDATION: the trainer cannot set %', coalesce(p_key, 'this') using errcode = '22023';
  end if;
end;
$$;

-- Takes back a change that went live: its line comes out of the notes, its approved answer is removed, its
-- setting goes back (unless someone changed that setting since).
create or replace function public.ai_trainer_undo(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  x public.ai_trainer_changes;
  s public.ai_settings;
  v_line text;
  v_now text;
begin
  perform public.require_permission('inbox.manage');
  select * into x from public.ai_trainer_changes where id = p_id for update;
  if x.id is null then
    raise exception 'NOT_FOUND: change not found' using errcode = 'P0001';
  end if;
  if x.status = 'PENDING' then
    perform public.ai_trainer_discard(x.id);
    select * into x from public.ai_trainer_changes where id = p_id;
    return public._ai_trainer_change_json(x.id);
  end if;
  if x.status <> 'LIVE' then
    raise exception 'VALIDATION: this change is not live' using errcode = '22023';
  end if;
  select * into s from public.ai_settings limit 1;
  if x.kind = 'RULE' then
    v_line := x.applied ->> 'line';
    if x.applied ->> 'target' = 'handover_notes' then
      update public.ai_settings set handover_notes = nullif(btrim(regexp_replace(replace(coalesce(handover_notes, ''), v_line, ''), '\n{2,}', E'\n', 'g'), E' \n'), ''),
        updated_by = auth.uid(), updated_at = now() where id = s.id;
    else
      update public.ai_settings set shop_notes = nullif(btrim(regexp_replace(replace(coalesce(shop_notes, ''), v_line, ''), '\n{2,}', E'\n', 'g'), E' \n'), ''),
        updated_by = auth.uid(), updated_at = now() where id = s.id;
    end if;
  elsif x.kind = 'ANSWER' then
    delete from public.ai_examples where id = nullif(x.applied ->> 'example_id', '')::uuid;
  else
    v_now := case x.payload ->> 'key' when 'reply_language' then s.reply_language when 'order_after' then s.order_after
      when 'can_take_orders' then s.can_take_orders::text when 'can_track_orders' then s.can_track_orders::text
      when 'can_change_orders' then s.can_change_orders::text when 'pause_minutes' then s.pause_minutes::text
      when 'handoff_message' then s.handoff_message end;
    if v_now is distinct from x.payload ->> 'value' then
      raise exception 'CONFLICT: this setting was changed since; change it in AI assistant → Settings' using errcode = 'P0001';
    end if;
    if x.applied ->> 'before' is not null then
      perform public._ai_trainer_apply(x.payload ->> 'key', x.applied ->> 'before');
    end if;
  end if;
  update public.ai_trainer_changes set status = 'UNDONE', undone_at = now(), undone_by = auth.uid() where id = x.id returning * into x;
  return public._ai_trainer_change_json(x.id);
end;
$$;

-- A Full check's results. p: {score, results: [{stage, question, reply, score, verdict, teach}], with_changes}
create or replace function public.ai_trainer_check_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_results jsonb := case when jsonb_typeof(p -> 'results') = 'array' then p -> 'results' else '[]'::jsonb end;
  x public.ai_trainer_checks;
begin
  perform public.require_permission('inbox.manage');
  if jsonb_array_length(v_results) = 0 or jsonb_array_length(v_results) > 40 or length(v_results::text) > 200000 then
    raise exception 'VALIDATION: a check has 1 to 40 practice chats' using errcode = '22023';
  end if;
  insert into public.ai_trainer_checks (score, passed, total, results, with_changes, created_by)
  values (least(greatest(coalesce((p ->> 'score')::int, 0), 0), 100),
    (select count(*) from jsonb_array_elements(v_results) r where coalesce((r ->> 'score')::int, 0) >= 70),
    jsonb_array_length(v_results), v_results, coalesce((p ->> 'with_changes')::boolean, false), auth.uid())
  returning * into x;
  delete from public.ai_trainer_checks where id in (select id from public.ai_trainer_checks order by created_at desc offset 20);
  return jsonb_build_object('id', x.id, 'score', x.score, 'passed', x.passed, 'total', x.total, 'created_at', x.created_at);
end;
$$;

-- AI assistant → Trainer: what the store has set up (the page turns these facts into the setup plan), the
-- changes waiting and recent, the saved checks.
create or replace function public.ai_trainer_view()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  s public.ai_settings := public._ai_settings();
  v_comments jsonb := public._inbox_comment_settings();
  v_inbox public.inbox_settings := public._inbox_settings();
  v_ai jsonb := public._platform_ai_settings();
  v_map jsonb;
begin
  perform public.require_permission('inbox.view');
  select groups into v_map from public.ai_product_map limit 1;
  return jsonb_build_object(
    'can_manage', public.has_permission('inbox.manage'),
    'facts', jsonb_build_object(
      'platform_ready', coalesce((v_ai ->> 'enabled')::boolean, false) and coalesce((v_ai ->> 'has_key')::boolean, false),
      'ai_on', s.enabled, 'ai_channels', cardinality(coalesce(s.channel_ids, '{}'::uuid[])), 'setup_done', s.setup_done_at is not null,
      'reply_language', s.reply_language, 'can_take_orders', s.can_take_orders, 'can_track_orders', s.can_track_orders,
      'can_change_orders', s.can_change_orders, 'order_after', s.order_after, 'pause_minutes', s.pause_minutes,
      'handoff_assignee', s.handoff_assignee is not null, 'handover_notes', length(btrim(coalesce(s.handover_notes, ''))) > 0,
      'shop_notes', length(btrim(coalesce(s.shop_notes, ''))),
      'knowledge', coalesce((select jsonb_agg(e.key order by e.key) from jsonb_each(coalesce(s.knowledge, '{}'::jsonb)) e
                             where jsonb_typeof(e.value) <> 'null' and e.value::text not in ('""', '[]', '{}')), '[]'::jsonb),
      'common_questions', (select count(*) from public.ai_examples where note = 'From the setup' and status = 'APPROVED'),
      'approved_answers', (select count(*) from public.ai_examples where status = 'APPROVED' and enabled),
      'suggested_answers', (select count(*) from public.ai_examples where status = 'SUGGESTED'),
      'unanswered_14d', (select count(*) from public.ai_conversations where handoff_sent_at > now() - interval '14 days'),
      'documents', (select count(*) from public.ai_knowledge_docs where enabled),
      'products', (select count(*) from public.products where status = 'ACTIVE'),
      'products_described', (select count(*) from public.ai_product_profiles pp join public.products pr on pr.id = pp.product_id
                             where pp.status = 'DONE' and pr.status = 'ACTIVE'),
      'map_groups', coalesce(jsonb_array_length(v_map), 0),
      'delivery_zones', (select count(*) from public.delivery_zones where is_active),
      'channels', (select count(*) from public.inbox_channels where status <> 'DISCONNECTED'),
      'comment_channels', (select count(*) from public.inbox_channels where status <> 'DISCONNECTED' and receive_comments
                           and platform in ('FACEBOOK', 'INSTAGRAM')),
      'comment_public', coalesce((v_comments -> 'public' ->> 'on')::boolean, false),
      'comment_private', coalesce((v_comments -> 'private' ->> 'on')::boolean, false),
      'comment_removal', coalesce((v_comments -> 'removal' ->> 'on')::boolean, false) and v_comments -> 'removal' ->> 'bad_words' <> 'OFF',
      'follow_up', coalesce((v_inbox.follow_up ->> 'enabled')::boolean, false),
      'automations', (select count(*) from public.inbox_flows where enabled),
      'welcome_automation', exists (select 1 from public.inbox_flows where enabled and trigger ->> 'type' = 'NEW_CHAT'),
      'ad_automation', exists (select 1 from public.inbox_flows where enabled and trigger ->> 'type' = 'FROM_AD'),
      'no_reply_automation', exists (select 1 from public.inbox_flows where enabled and trigger ->> 'type' = 'NO_REPLY'),
      'preview_runs_30d', (select count(*) from public.ai_runs where preview and created_at > now() - interval '30 days'),
      'pending_changes', (select count(*) from public.ai_trainer_changes where status = 'PENDING'),
      'last_check', (select jsonb_build_object('score', c.score, 'passed', c.passed, 'total', c.total, 'at', c.created_at)
                     from public.ai_trainer_checks c order by c.created_at desc limit 1)),
    'pending', coalesce((select jsonb_agg(public._ai_trainer_change_json(c.id) order by c.created_at)
      from public.ai_trainer_changes c where c.status = 'PENDING'), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(public._ai_trainer_change_json(c.id) order by c.created_at desc)
      from (select * from public.ai_trainer_changes where status in ('LIVE', 'UNDONE') order by created_at desc limit 20) c), '[]'::jsonb),
    'checks', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'score', c.score, 'passed', c.passed, 'total', c.total,
        'with_changes', c.with_changes, 'created_at', c.created_at, 'results', c.results,
        'by', (select pf.full_name from public.profiles pf where pf.id = c.created_by)) order by c.created_at desc)
      from (select * from public.ai_trainer_checks order by created_at desc limit 10) c), '[]'::jsonb));
end;
$$;

revoke all on function public._ai_trainer_setting(text, jsonb), public._ai_trainer_change_json(uuid),
  public._ai_trainer_apply(text, text) from public, anon, authenticated;
revoke all on function public.ai_trainer_stage(jsonb), public.ai_trainer_discard(uuid), public.ai_trainer_go_live(),
  public.ai_trainer_undo(uuid), public.ai_trainer_check_save(jsonb), public.ai_trainer_view() from public, anon;
grant execute on function public.ai_trainer_stage(jsonb), public.ai_trainer_discard(uuid), public.ai_trainer_go_live(),
  public.ai_trainer_undo(uuid), public.ai_trainer_check_save(jsonb), public.ai_trainer_view() to authenticated;

-- ================================================================ store reset
-- A full store reset also removes the post settings, the product map and the trainer's changes and checks.
do $$
declare
  v_def text := replace(pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure), E'\r', '');
  v_anchor text := $a$delete from public.inbox_settings where merchant_id = p_merchant;$a$;
begin
  if position('inbox_post_settings' in v_def) > 0 then
    return; -- already applied
  end if;
  if position(v_anchor in v_def) = 0 then
    raise notice 'platform_store_reset: the inbox step was not found; post settings, the product map and the trainer are not part of a reset';
    return;
  end if;
  v_def := replace(v_def, v_anchor, v_anchor || $b$
    delete from public.inbox_post_settings where merchant_id = p_merchant;
    delete from public.ai_product_map_changes where merchant_id = p_merchant;
    delete from public.ai_product_map where merchant_id = p_merchant;
    delete from public.ai_trainer_checks where merchant_id = p_merchant;
    delete from public.ai_trainer_changes where merchant_id = p_merchant;$b$);
  execute v_def;
end $$;

select public._tenancy_own_functions();
