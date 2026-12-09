-- =============================================================================
-- SQL 14. AI Messaging: leads, the dashboard, ad attribution, Meta conversations and chat orders. Safe to run again;
-- run after SQL 13 (20261230000200_ai_credits.sql).
--
-- Every figure is counted from the store's own records (chats, messages, the assistant's answers, orders, ad
-- referrals from Meta, ad spend synced from Meta). Nothing is estimated except where the page says so.
--
--   1. Leads: a chat becomes a lead when the customer gives a mobile number or an order is linked to the chat (or
--      someone marks it). It has a status: New, Contacted, Qualified, Won (an order), Lost.
--   2. ai_dashboard: messages, AI and team replies, leads, chat orders, what to do today, comments, per day and hour.
--   3. ai_meta_ads: for each ad, the chats it started, the leads and orders among them, and its spend from Meta.
--   4. ai_meta_conversations: Messenger and Instagram chats with where they came from and who answered.
--   5. ai_orders: orders made in chats, by the assistant or by the team.
-- =============================================================================

-- ---------------------------------------------------------------- 1. leads
alter table public.inbox_conversations add column if not exists lead_status text;
alter table public.inbox_conversations add column if not exists lead_at timestamptz;
alter table public.inbox_conversations add column if not exists lead_note text;
alter table public.inbox_conversations drop constraint if exists inbox_conversations_lead_status_check;
alter table public.inbox_conversations add constraint inbox_conversations_lead_status_check
  check (lead_status is null or lead_status in ('NEW', 'CONTACTED', 'QUALIFIED', 'WON', 'LOST'));
alter table public.inbox_conversations drop constraint if exists inbox_conversations_lead_note_check;
alter table public.inbox_conversations add constraint inbox_conversations_lead_note_check check (lead_note is null or length(lead_note) <= 500);
create index if not exists inbox_conversations_leads_idx on public.inbox_conversations (merchant_id, lead_at desc) where lead_at is not null;

-- A chat becomes a lead by itself, and an order makes it Won.
create or replace function public._inbox_lead_mark()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.kind <> 'MESSAGE' then
    return new;
  end if;
  if new.lead_at is null and (new.customer_phone is not null or new.linked_order_id is not null or new.lead_status is not null) then
    new.lead_at := now();
    new.lead_status := coalesce(new.lead_status, 'NEW');
  end if;
  if new.linked_order_id is not null and (tg_op = 'INSERT' or new.linked_order_id is distinct from old.linked_order_id) then
    new.lead_status := 'WON';
  end if;
  return new;
end;
$$;

drop trigger if exists inbox_conversations_lead_mark on public.inbox_conversations;
create trigger inbox_conversations_lead_mark before insert or update of customer_phone, linked_order_id, lead_status on public.inbox_conversations
  for each row execute function public._inbox_lead_mark();

-- Chats that were leads before this ran.
update public.inbox_conversations c
set lead_at = c.created_at, lead_status = case when c.linked_order_id is not null then 'WON' else 'NEW' end
where c.kind = 'MESSAGE' and c.lead_at is null and (c.customer_phone is not null or c.linked_order_id is not null);

-- Who answered a chat in a period: 'AI' (the assistant only), 'HUMAN' (the team only), 'BOTH' or 'NONE'.
create or replace function public._inbox_handled(p_conversation uuid, p_from timestamptz, p_to timestamptz)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select case when ai and human then 'BOTH' when ai then 'AI' when human then 'HUMAN' else 'NONE' end
  from (select
      exists (select 1 from public.inbox_messages m where m.conversation_id = p_conversation and m.direction = 'OUT' and m.status <> 'FAILED'
                and m.auto_kind = 'AI' and m.created_at >= p_from and m.created_at < p_to) as ai,
      exists (select 1 from public.inbox_messages m where m.conversation_id = p_conversation and m.direction = 'OUT' and m.status <> 'FAILED'
                and m.sent_by is not null and m.created_at >= p_from and m.created_at < p_to) as human) x
$$;

-- The leads list, with a count per status.
create or replace function public.ai_leads(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_status text := nullif(upper(p ->> 'status'), '');
  v_platform text := nullif(upper(p ->> 'platform'), '');
  v_q text := nullif(btrim(p ->> 'q'), '');
  v_from timestamptz := nullif(p ->> 'from', '')::timestamptz;
  v_to timestamptz := nullif(p ->> 'to', '')::timestamptz;
  v_ads boolean := coalesce((p ->> 'from_ads')::boolean, false);
  v_due boolean := coalesce((p ->> 'follow_up_due')::boolean, false);
  v_limit integer := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
  v_offset integer := greatest(coalesce((p ->> 'offset')::int, 0), 0);
begin
  perform public.require_permission('inbox.view');
  return (
    with base as (
      select c.*, ch.platform, ch.name as channel_name
      from public.inbox_conversations c join public.inbox_channels ch on ch.id = c.channel_id
      where c.merchant_id = v_merchant and c.kind = 'MESSAGE' and c.lead_at is not null
        and (v_platform is null or ch.platform = v_platform)
        and (v_from is null or c.lead_at >= v_from) and (v_to is null or c.lead_at < v_to)
        and (not v_ads or coalesce(c.ad_referral ->> 'source' = 'AD', false))
        and (v_q is null or c.customer_name ilike '%' || v_q || '%' or c.customer_phone ilike '%' || v_q || '%')),
    picked as (
      select * from base b
      where (v_status is null or b.lead_status = v_status)
        and (not v_due or (b.remind_at is not null and b.remind_at <= now()))
      order by b.lead_at desc limit v_limit offset v_offset)
    select jsonb_build_object(
      'counts', (select coalesce(jsonb_object_agg(s, n), '{}'::jsonb) from (select lead_status as s, count(*) as n from base group by 1) x),
      'total', (select count(*) from base),
      'follow_ups_due', (select count(*) from base where remind_at is not null and remind_at <= now()),
      'can_edit', public.has_permission('inbox.reply'),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'conversation_id', k.id, 'name', k.customer_name, 'phone', k.customer_phone, 'address', k.customer_address, 'platform', k.platform,
          'channel', k.channel_name, 'status', k.lead_status, 'note', k.lead_note, 'lead_at', k.lead_at, 'last_message_at', k.last_message_at,
          'last_message', k.last_message_preview, 'follow_up_at', k.remind_at, 'follow_up_note', k.remind_note,
          'assigned_to', (select full_name from public.profiles where id = k.assigned_to),
          'ad', case when k.ad_referral ->> 'source' = 'AD' then jsonb_build_object('ad_id', k.ad_referral ->> 'ad_id', 'title', k.ad_referral ->> 'title') end,
          'order', (select jsonb_build_object('id', o.id, 'number', coalesce(o.order_number, o.web_number), 'total', o.total_amount, 'status', o.status)
                    from public.orders o where o.id = k.linked_order_id)) order by k.lead_at desc) from picked k), '[]'::jsonb)));
end;
$$;

-- A lead's status, note and follow-up (the follow-up is the chat's own reminder).
create or replace function public.ai_lead_update(p_conversation uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  v_status text := nullif(upper(p ->> 'status'), '');
begin
  perform public.require_permission('inbox.reply');
  if v_status is not null and v_status not in ('NEW', 'CONTACTED', 'QUALIFIED', 'WON', 'LOST') then
    raise exception 'VALIDATION: unknown lead status' using errcode = '22023';
  end if;
  if p ? 'note' and length(coalesce(p ->> 'note', '')) > 500 then
    raise exception 'VALIDATION: a note can be up to 500 characters' using errcode = '22023';
  end if;
  if p ? 'follow_up_note' and length(coalesce(p ->> 'follow_up_note', '')) > 300 then
    raise exception 'VALIDATION: a follow-up note can be up to 300 characters' using errcode = '22023';
  end if;
  update public.inbox_conversations set
    lead_status = coalesce(v_status, lead_status, 'NEW'),
    lead_note = case when p ? 'note' then nullif(btrim(p ->> 'note'), '') else lead_note end,
    remind_at = case when p ? 'follow_up_at' then nullif(p ->> 'follow_up_at', '')::timestamptz else remind_at end,
    remind_note = case when p ? 'follow_up_note' then nullif(btrim(p ->> 'follow_up_note'), '') else remind_note end,
    updated_at = now()
  where id = p_conversation and merchant_id = public.current_merchant_id() and kind = 'MESSAGE'
  returning * into c;
  if c.id is null then
    raise exception 'NOT_FOUND: that chat does not exist' using errcode = 'P0002';
  end if;
  return jsonb_build_object('conversation_id', c.id, 'status', c.lead_status, 'note', c.lead_note, 'follow_up_at', c.remind_at, 'follow_up_note', c.remind_note);
end;
$$;

-- ---------------------------------------------------------------- 2. the dashboard
create or replace function public.ai_dashboard(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_unlimited boolean;
  v_today timestamptz := date_trunc('day', now() at time zone 'Asia/Dhaka') at time zone 'Asia/Dhaka';
begin
  if not (public.has_permission('inbox.manage') or (public.has_permission('inbox.view') and public.has_permission('orders.view'))) then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'VALIDATION: choose a period of up to 400 days' using errcode = '22023';
  end if;
  select ai_unlimited into v_unlimited from public.merchants where id = v_merchant;
  return (
    with msgs as (
      select m.conversation_id, m.direction, m.auto_kind, m.sent_by, m.created_at, c.kind, ch.platform
      from public.inbox_messages m
      join public.inbox_conversations c on c.id = m.conversation_id
      join public.inbox_channels ch on ch.id = c.channel_id
      where m.merchant_id = v_merchant and m.created_at >= p_from and m.created_at < p_to and m.status <> 'FAILED'),
    chat as (select * from msgs where kind = 'MESSAGE'),
    per_chat as (
      select conversation_id,
        bool_or(direction = 'OUT' and auto_kind = 'AI') as ai, bool_or(direction = 'OUT' and sent_by is not null) as human,
        bool_or(direction = 'IN') as wrote
      from chat group by 1),
    days as (
      select (created_at at time zone 'Asia/Dhaka')::date as day,
        count(*) filter (where direction = 'IN') as incoming,
        count(*) filter (where direction = 'OUT' and auto_kind = 'AI') as ai_replies,
        count(*) filter (where direction = 'OUT' and sent_by is not null) as human_replies
      from chat group by 1),
    hours as (
      select extract(hour from created_at at time zone 'Asia/Dhaka')::int as hour, count(*) as incoming
      from chat where direction = 'IN' group by 1),
    leads as (
      select c.id, ch.platform, c.lead_status, c.linked_order_id
      from public.inbox_conversations c join public.inbox_channels ch on ch.id = c.channel_id
      where c.merchant_id = v_merchant and c.kind = 'MESSAGE' and c.lead_at >= p_from and c.lead_at < p_to),
    new_chats as (
      select c.id, ch.platform from public.inbox_conversations c join public.inbox_channels ch on ch.id = c.channel_id
      where c.merchant_id = v_merchant and c.kind = 'MESSAGE' and c.created_at >= p_from and c.created_at < p_to),
    chat_orders as (
      select o.id, o.total_amount, ch.platform,
        exists (select 1 from public.ai_runs r where r.order_id = o.id and not r.preview) as by_ai
      from public.orders o
      join public.inbox_conversations c on c.linked_order_id = o.id and c.kind = 'MESSAGE'
      join public.inbox_channels ch on ch.id = c.channel_id
      where o.merchant_id = v_merchant and o.created_at >= p_from and o.created_at < p_to and o.status <> 'CANCELLED'),
    runs as (
      select r.status, r.conversation_id from public.ai_runs r
      where r.merchant_id = v_merchant and not r.preview and r.created_at >= p_from and r.created_at < p_to)
    select jsonb_build_object(
      'period', jsonb_build_object('from', p_from, 'to', p_to),
      'messages', jsonb_build_object(
        'total', (select count(*) from chat),
        'incoming', (select count(*) from chat where direction = 'IN'),
        'ai_replies', (select count(*) from chat where direction = 'OUT' and auto_kind = 'AI'),
        'human_replies', (select count(*) from chat where direction = 'OUT' and sent_by is not null),
        'ai_handled', (select count(*) from per_chat where ai and not human),
        'human_handled', (select count(*) from per_chat where human),
        'chats', (select count(*) from per_chat where wrote),
        'busiest_day', (select jsonb_build_object('day', day, 'incoming', incoming) from days order by incoming desc, day desc limit 1),
        'peak_hour', (select jsonb_build_object('hour', hour, 'incoming', incoming) from hours order by incoming desc, hour limit 1)),
      'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'incoming', incoming, 'ai_replies', ai_replies, 'human_replies', human_replies) order by day) from days), '[]'::jsonb),
      'by_hour', coalesce((select jsonb_agg(jsonb_build_object('hour', hour, 'incoming', incoming) order by hour) from hours), '[]'::jsonb),
      'credits', jsonb_build_object('charging', public._platform_ai_billing_on(), 'unlimited', coalesce(v_unlimited, false), 'available', public.credit_available(v_merchant, 'AI')),
      'leads', jsonb_build_object(
        'total', (select count(*) from leads),
        'won', (select count(*) from leads where lead_status = 'WON'),
        'by_platform', coalesce((select jsonb_object_agg(platform, n) from (select platform, count(*) as n from leads group by 1) x), '{}'::jsonb),
        'best_source', (select platform from (select platform, count(*) as n from leads group by 1 order by n desc, platform limit 1) x)),
      'orders', jsonb_build_object(
        'total', (select count(*) from chat_orders),
        'value', (select coalesce(sum(total_amount), 0) from chat_orders),
        'by_ai', (select count(*) from chat_orders where by_ai),
        'ai_value', (select coalesce(sum(total_amount), 0) from chat_orders where by_ai),
        'by_platform', coalesce((select jsonb_object_agg(platform, n) from (select platform, count(*) as n from chat_orders group by 1) x), '{}'::jsonb),
        'new_chats', (select count(*) from new_chats),
        -- Chats started in the period that have an order now.
        'converted', (select count(*) from new_chats n join public.inbox_conversations c on c.id = n.id where c.linked_order_id is not null)),
      'ai', jsonb_build_object(
        'answers', (select count(*) from runs where status = 'REPLIED'),
        'handed_over', (select count(*) from runs where status = 'HANDED_OVER'),
        'failed', (select count(*) from runs where status = 'FAILED'),
        'chats', (select count(distinct conversation_id) from runs where status = 'REPLIED')),
      'comments', jsonb_build_object(
        'total', (select count(*) from msgs where kind = 'COMMENT' and direction = 'IN'),
        'ai_replies', (select count(*) from public.inbox_automation_log l where l.merchant_id = v_merchant and l.kind = 'COMMENT_REPLY' and l.status = 'SENT'
                         and l.created_at >= p_from and l.created_at < p_to),
        'to_inbox', (select count(*) from public.inbox_automation_log l where l.merchant_id = v_merchant and l.kind = 'COMMENT_REPLY' and l.status = 'SENT'
                       and l.action = 'PRIVATE' and l.created_at >= p_from and l.created_at < p_to),
        'removed', (select count(*) from public.inbox_automation_log l where l.merchant_id = v_merchant and l.action in ('DELETE', 'HIDE') and l.status in ('SENT', 'DONE')
                      and l.created_at >= p_from and l.created_at < p_to),
        'unanswered', (select count(*) from public.inbox_conversations c where c.merchant_id = v_merchant and c.kind = 'COMMENT' and c.status <> 'DONE'
                         and c.awaiting_since is not null and not coalesce(c.no_reply_needed, false))),
      -- What waits right now (not for the period).
      'today', jsonb_build_object(
        'unanswered', (select count(*) from public.inbox_conversations c where c.merchant_id = v_merchant and c.kind = 'MESSAGE' and c.status <> 'DONE'
                         and c.awaiting_since is not null and not coalesce(c.no_reply_needed, false)),
        'follow_ups', (select count(*) from public.inbox_conversations c where c.merchant_id = v_merchant and c.remind_at is not null and c.remind_at <= now() and c.status <> 'DONE'),
        'pending_leads', (select count(*) from public.inbox_conversations c where c.merchant_id = v_merchant and c.kind = 'MESSAGE' and c.lead_status in ('NEW', 'CONTACTED')),
        'failed_ai', (select count(*) from public.ai_conversations a where a.merchant_id = v_merchant and a.queue = 'UNREPLIED'
                        and (a.unreplied_reason like 'AI generation failed%' or a.unreplied_reason like 'Meta send failed%' or a.unreplied_reason like 'Delivery unconfirmed%')),
        'needs_person', (select count(*) from public.ai_conversations a where a.merchant_id = v_merchant and a.queue = 'UNREPLIED'
                           and not (coalesce(a.unreplied_reason, '') like 'AI generation failed%' or coalesce(a.unreplied_reason, '') like 'Meta send failed%'
                                    or coalesce(a.unreplied_reason, '') like 'Delivery unconfirmed%')),
        'tickets', (select count(*) from public.inbox_tickets t where t.merchant_id = v_merchant and t.status <> 'RESOLVED'),
        'order_requests', (select count(*) from public.ai_conversations a where a.merchant_id = v_merchant and a.queue = 'ORDER_REQUEST')),
      -- Yesterday (Bangladesh time), for the summary line.
      'yesterday', (select jsonb_build_object(
          'incoming', count(*) filter (where m.direction = 'IN'),
          'ai_replies', count(*) filter (where m.direction = 'OUT' and m.auto_kind = 'AI'),
          'human_replies', count(*) filter (where m.direction = 'OUT' and m.sent_by is not null),
          'chats', count(distinct m.conversation_id) filter (where m.direction = 'IN'),
          'handed_over', (select count(*) from public.ai_runs r where r.merchant_id = v_merchant and not r.preview and r.status = 'HANDED_OVER'
                            and r.created_at >= v_today - interval '1 day' and r.created_at < v_today),
          'ai_orders', (select count(distinct r.order_id) from public.ai_runs r where r.merchant_id = v_merchant and not r.preview and r.order_id is not null
                          and r.created_at >= v_today - interval '1 day' and r.created_at < v_today),
          'leads', (select count(*) from public.inbox_conversations c where c.merchant_id = v_merchant and c.lead_at >= v_today - interval '1 day' and c.lead_at < v_today))
        from public.inbox_messages m join public.inbox_conversations c on c.id = m.conversation_id and c.kind = 'MESSAGE'
        where m.merchant_id = v_merchant and m.status <> 'FAILED' and m.created_at >= v_today - interval '1 day' and m.created_at < v_today),
      -- Reply times, per channel and per team member, with the period before (the chat report's own figures).
      'report', case when public.has_permission('inbox.manage') then public.inbox_report(p_from, p_to) end));
end;
$$;

-- ---------------------------------------------------------------- 3. ads
-- For each ad: the chats Meta says it started in the period, the leads and orders among them, and its spend from
-- Meta for the same days. Chats Meta gave no ad for are counted as unattributed, never guessed.
create or replace function public.ai_meta_ads(p_from timestamptz, p_to timestamptz, p_campaign text default null)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_d1 date := (p_from at time zone 'Asia/Dhaka')::date;
  v_d2 date := ((p_to - interval '1 second') at time zone 'Asia/Dhaka')::date;
begin
  if not (public.has_permission('inbox.manage') or (public.has_permission('inbox.view') and public.has_permission('orders.view'))) then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'VALIDATION: choose a period of up to 400 days' using errcode = '22023';
  end if;
  return (
    with chats as (
      select c.id, c.ad_referral ->> 'ad_id' as ad_id, c.ad_referral ->> 'title' as title, c.lead_at, c.linked_order_id, ch.platform,
        coalesce(c.ad_referral ->> 'source' = 'AD' and c.ad_referral ? 'ad_id', false) as from_ad
      from public.inbox_conversations c join public.inbox_channels ch on ch.id = c.channel_id
      where c.merchant_id = v_merchant and c.kind = 'MESSAGE' and ch.platform in ('FACEBOOK', 'INSTAGRAM', 'WHATSAPP')
        and coalesce(c.ad_referral_at, c.created_at) >= p_from and coalesce(c.ad_referral_at, c.created_at) < p_to),
    per_ad as (
      select k.ad_id, max(k.title) as title, count(*) as chats, count(*) filter (where k.lead_at is not null) as leads,
        count(o.id) as orders, coalesce(sum(o.total_amount), 0) as sales,
        array_agg(distinct k.platform) as platforms
      from chats k left join public.orders o on o.id = k.linked_order_id and o.status <> 'CANCELLED'
      where k.from_ad group by k.ad_id),
    spend as (
      select i.ad_id, sum(coalesce(i.spend, 0)) as spend, sum(coalesce(i.impressions, 0)) as impressions, sum(coalesce(i.clicks, 0)) as clicks
      from public.meta_ad_insights i where i.merchant_id = v_merchant and i.date between v_d1 and v_d2 group by i.ad_id),
    ads as (
      select coalesce(p.ad_id, s.ad_id) as ad_id, p.title, coalesce(p.chats, 0) as chats, coalesce(p.leads, 0) as leads, coalesce(p.orders, 0) as orders,
        coalesce(p.sales, 0) as sales, p.platforms, s.spend, s.impressions, s.clicks,
        a.name as ad_name, a.thumbnail_url, a.effective_status, a.adset_id, st.name as adset_name, coalesce(a.campaign_id, st.campaign_id) as campaign_id, cp.name as campaign_name
      from per_ad p full join spend s on s.ad_id = p.ad_id
      left join public.meta_ads a on a.id = coalesce(p.ad_id, s.ad_id) and a.merchant_id = v_merchant
      left join public.meta_adsets st on st.id = a.adset_id and st.merchant_id = v_merchant
      left join public.meta_campaigns cp on cp.id = coalesce(a.campaign_id, st.campaign_id) and cp.merchant_id = v_merchant
      where coalesce(p.chats, 0) > 0 or coalesce(s.spend, 0) > 0)
    select jsonb_build_object(
      'period', jsonb_build_object('from', p_from, 'to', p_to),
      -- Whether Meta's ad figures (names, spend) are synced for this store at all.
      'spend_synced', exists (select 1 from public.meta_ad_insights i where i.merchant_id = v_merchant),
      'totals', jsonb_build_object(
        'chats', (select count(*) from chats), 'from_ads', (select count(*) from chats where from_ad),
        'unattributed', (select count(*) from chats where not from_ad),
        'leads', (select count(*) from chats where from_ad and lead_at is not null),
        'orders', (select coalesce(sum(orders), 0) from per_ad), 'sales', (select coalesce(sum(sales), 0) from per_ad),
        'spend', (select coalesce(sum(spend), 0) from ads where p_campaign is null or campaign_id = p_campaign)),
      'campaigns', coalesce((select jsonb_agg(distinct jsonb_build_object('id', campaign_id, 'name', coalesce(campaign_name, campaign_id))) from ads where campaign_id is not null), '[]'::jsonb),
      'ads', coalesce((select jsonb_agg(jsonb_build_object(
          'ad_id', ad_id, 'ad_name', coalesce(ad_name, title), 'title', title, 'thumbnail_url', thumbnail_url, 'status', effective_status,
          'adset_id', adset_id, 'adset_name', adset_name, 'campaign_id', campaign_id, 'campaign_name', campaign_name, 'platforms', coalesce(to_jsonb(platforms), '[]'::jsonb),
          'chats', chats, 'leads', leads, 'orders', orders, 'sales', sales, 'spend', spend, 'impressions', impressions, 'clicks', clicks)
          order by chats desc, orders desc, coalesce(spend, 0) desc)
        from (select * from ads where p_campaign is null or campaign_id = p_campaign order by chats desc, orders desc, coalesce(spend, 0) desc limit 300) x), '[]'::jsonb)));
end;
$$;

-- ---------------------------------------------------------------- 4. Meta conversations
create or replace function public.ai_meta_conversations(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_from timestamptz := coalesce(nullif(p ->> 'from', '')::timestamptz, now() - interval '30 days');
  v_to timestamptz := coalesce(nullif(p ->> 'to', '')::timestamptz, now());
  v_platform text := nullif(upper(p ->> 'platform'), '');
  v_source text := nullif(upper(p ->> 'source'), '');
  v_ad text := nullif(p ->> 'ad_id', '');
  v_campaign text := nullif(p ->> 'campaign_id', '');
  v_handled text := nullif(upper(p ->> 'handled'), '');
  v_status text := nullif(upper(p ->> 'status'), '');
  v_limit integer := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
  v_offset integer := greatest(coalesce((p ->> 'offset')::int, 0), 0);
begin
  perform public.require_permission('inbox.view');
  if v_to <= v_from or v_to - v_from > interval '400 days' then
    raise exception 'VALIDATION: choose a period of up to 400 days' using errcode = '22023';
  end if;
  return (
    with base as (
      select c.id, c.customer_name, c.customer_phone, c.status, c.created_at, c.last_message_at, c.last_message_preview, c.lead_status, c.lead_at, c.linked_order_id,
        c.ad_referral, ch.platform, ch.name as channel_name,
        case when c.ad_referral ->> 'source' = 'AD' then 'AD' when c.ad_referral ->> 'source' = 'POST' then 'POST' else 'DIRECT' end as source,
        public._inbox_handled(c.id, v_from, v_to) as handled
      from public.inbox_conversations c join public.inbox_channels ch on ch.id = c.channel_id
      where c.merchant_id = v_merchant and c.kind = 'MESSAGE' and ch.platform in ('FACEBOOK', 'INSTAGRAM')
        and c.last_message_at >= v_from and c.created_at < v_to
        and (v_platform is null or ch.platform = v_platform)
        and (v_ad is null or c.ad_referral ->> 'ad_id' = v_ad)
        and (v_campaign is null or exists (select 1 from public.meta_ads a where a.merchant_id = v_merchant and a.id = c.ad_referral ->> 'ad_id' and a.campaign_id = v_campaign))),
    filtered as (
      select * from base b
      where (v_source is null or b.source = v_source) and (v_handled is null or b.handled = v_handled) and (v_status is null or b.status = v_status))
    select jsonb_build_object(
      'period', jsonb_build_object('from', v_from, 'to', v_to),
      'totals', (select jsonb_build_object(
          'chats', count(*), 'messenger', count(*) filter (where platform = 'FACEBOOK'), 'instagram', count(*) filter (where platform = 'INSTAGRAM'),
          'from_ads', count(*) filter (where source = 'AD'), 'from_posts', count(*) filter (where source = 'POST'),
          'ai_only', count(*) filter (where handled = 'AI'), 'team', count(*) filter (where handled in ('HUMAN', 'BOTH')), 'unanswered', count(*) filter (where handled = 'NONE'),
          'leads', count(*) filter (where lead_at is not null), 'orders', count(*) filter (where linked_order_id is not null)) from base),
      'count', (select count(*) from filtered),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'conversation_id', f.id, 'name', f.customer_name, 'phone', f.customer_phone, 'platform', f.platform, 'channel', f.channel_name, 'status', f.status,
          'source', f.source, 'handled', f.handled, 'lead_status', f.lead_status, 'created_at', f.created_at, 'last_message_at', f.last_message_at,
          'last_message', f.last_message_preview,
          'ad', case when f.source = 'AD' then jsonb_build_object('ad_id', f.ad_referral ->> 'ad_id', 'title', f.ad_referral ->> 'title',
            'campaign', (select cp.name from public.meta_ads a join public.meta_campaigns cp on cp.id = a.campaign_id and cp.merchant_id = v_merchant
                         where a.merchant_id = v_merchant and a.id = f.ad_referral ->> 'ad_id')) end,
          'order', (select jsonb_build_object('id', o.id, 'number', coalesce(o.order_number, o.web_number), 'total', o.total_amount, 'status', o.status)
                    from public.orders o where o.id = f.linked_order_id)) order by f.last_message_at desc)
        from (select * from filtered order by last_message_at desc limit v_limit offset v_offset) f), '[]'::jsonb)));
end;
$$;

-- ---------------------------------------------------------------- 5. orders made in chats
create or replace function public.ai_orders(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_from timestamptz := coalesce(nullif(p ->> 'from', '')::timestamptz, now() - interval '30 days');
  v_to timestamptz := coalesce(nullif(p ->> 'to', '')::timestamptz, now());
  v_by text := nullif(upper(p ->> 'made_by'), '');
  v_status text := nullif(upper(p ->> 'status'), '');
  v_q text := nullif(btrim(p ->> 'q'), '');
  v_limit integer := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
  v_offset integer := greatest(coalesce((p ->> 'offset')::int, 0), 0);
begin
  if not (public.has_permission('inbox.view') and public.has_permission('orders.view')) then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  return (
    with base as (
      select o.id, coalesce(o.order_number, o.web_number) as number, o.customer_name, o.customer_phone, o.total_amount, o.status, o.source, o.created_at,
        o.shipping_district, c.id as conversation_id, ch.platform,
        case when exists (select 1 from public.ai_runs r where r.order_id = o.id and not r.preview) then 'AI' else 'TEAM' end as made_by,
        (select count(*) from public.order_items i where i.order_id = o.id) as items,
        (select string_agg(i.product_name || case when i.quantity > 1 then ' × ' || i.quantity else '' end, ', ' order by i.created_at) from
           (select * from public.order_items i2 where i2.order_id = o.id order by i2.created_at limit 3) i) as products
      from public.orders o
      join public.inbox_conversations c on c.linked_order_id = o.id and c.kind = 'MESSAGE'
      join public.inbox_channels ch on ch.id = c.channel_id
      where o.merchant_id = v_merchant and o.created_at >= v_from and o.created_at < v_to
        and (v_q is null or o.customer_name ilike '%' || v_q || '%' or o.customer_phone ilike '%' || v_q || '%' or coalesce(o.order_number, o.web_number) ilike '%' || v_q || '%')),
    filtered as (select * from base b where (v_by is null or b.made_by = v_by) and (v_status is null or b.status::text = v_status))
    select jsonb_build_object(
      'period', jsonb_build_object('from', v_from, 'to', v_to),
      'totals', (select jsonb_build_object('orders', count(*), 'value', coalesce(sum(total_amount) filter (where status <> 'CANCELLED'), 0),
          'by_ai', count(*) filter (where made_by = 'AI'), 'by_team', count(*) filter (where made_by = 'TEAM'),
          'cancelled', count(*) filter (where status = 'CANCELLED'), 'delivered', count(*) filter (where status = 'DELIVERED')) from base),
      'statuses', coalesce((select jsonb_object_agg(status, n) from (select status::text as status, count(*) as n from base group by 1) x), '{}'::jsonb),
      'count', (select count(*) from filtered),
      'rows', coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at desc) from (select * from filtered order by created_at desc limit v_limit offset v_offset) f), '[]'::jsonb)));
end;
$$;

revoke all on function public._inbox_lead_mark() from public, anon, authenticated;
revoke all on function public._inbox_handled(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.ai_leads(jsonb) from public, anon;
revoke all on function public.ai_lead_update(uuid, jsonb) from public, anon;
revoke all on function public.ai_dashboard(timestamptz, timestamptz) from public, anon;
revoke all on function public.ai_meta_ads(timestamptz, timestamptz, text) from public, anon;
revoke all on function public.ai_meta_conversations(jsonb) from public, anon;
revoke all on function public.ai_orders(jsonb) from public, anon;
grant execute on function public.ai_leads(jsonb), public.ai_lead_update(uuid, jsonb), public.ai_dashboard(timestamptz, timestamptz),
  public.ai_meta_ads(timestamptz, timestamptz, text), public.ai_meta_conversations(jsonb), public.ai_orders(jsonb) to authenticated, service_role;

select public._tenancy_own_functions();
