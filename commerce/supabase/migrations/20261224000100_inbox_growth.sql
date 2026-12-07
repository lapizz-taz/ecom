-- =============================================================================
-- Inbox growth (LazyChat parity, from LazyChat's public pages; our own design):
--   1. Ad context: the ad, post or link a chat came from (Meta's referral), on the
--      conversation and the message; a "From ad" label; an order made from that
--      chat is credited to the ad; the assistant knows which product the ad shows.
--   2. Coupons in chat: the assistant checks a code the customer gives (the same
--      rules as checkout) and the order carries it (usage counted once).
--   3. Chat reports: first reply times, chats closed, orders and sales from chats,
--      the assistant's share, chats from ads; by channel and by team member.
--   4. Knowledge files: the shop's own documents (FAQs, policies, size guides) the
--      assistant answers from (up to 30 documents, 200,000 characters).
--   5. Website chat: a chat bubble on the store's own website; its chats are a
--      channel (Website) in Unified Inbox and the assistant can answer them.
--   6. Automations: a trigger (a new chat, words in a message, a chat from an ad,
--      no reply for a while) and steps in order (send a message, label, assign,
--      status, wait, hand to the team, let the assistant reply).
-- Safe to run more than once.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Ad context
-- -----------------------------------------------------------------------------
alter table public.inbox_conversations add column if not exists ad_referral jsonb;
alter table public.inbox_conversations add column if not exists ad_referral_at timestamptz;
alter table public.inbox_conversations drop constraint if exists inbox_conversations_ad_referral_check;
alter table public.inbox_conversations add constraint inbox_conversations_ad_referral_check
  check (ad_referral is null or (jsonb_typeof(ad_referral) = 'object' and length(ad_referral::text) <= 6000));
alter table public.inbox_messages add column if not exists referral jsonb;
alter table public.inbox_messages drop constraint if exists inbox_messages_referral_check;
alter table public.inbox_messages add constraint inbox_messages_referral_check
  check (referral is null or (jsonb_typeof(referral) = 'object' and length(referral::text) <= 6000));
create index if not exists inbox_conversations_ad_idx on public.inbox_conversations (merchant_id, (ad_referral ->> 'ad_id'))
  where ad_referral is not null;

-- A customer who opened the chat from an ad (or tapped Get Started) before writing: kept until the first message.
create table if not exists public.inbox_referral_pending (
  channel_id uuid not null references public.inbox_channels(id) on delete cascade,
  thread_key text not null check (length(thread_key) between 1 and 200),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  referral jsonb not null check (jsonb_typeof(referral) = 'object' and length(referral::text) <= 6000),
  received_at timestamptz not null default now(),
  primary key (channel_id, thread_key)
);
create index if not exists inbox_referral_pending_age_idx on public.inbox_referral_pending (received_at);

do $$
declare t text;
begin
  foreach t in array array['inbox_referral_pending'] loop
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

-- Only what we use, in known shapes: ids, short texts and http(s) links. Nothing useful → null.
create or replace function public._inbox_clean_referral(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v jsonb;
  id_chars constant text := '[^0-9A-Za-z_.:-]';
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return null;
  end if;
  v := jsonb_strip_nulls(jsonb_build_object(
    'source', case when upper(coalesce(p ->> 'source', '')) in ('AD', 'POST', 'LINK', 'PRODUCT', 'OTHER') then upper(p ->> 'source') else 'OTHER' end,
    'ad_id', left(nullif(regexp_replace(coalesce(p ->> 'ad_id', ''), id_chars, '', 'g'), ''), 64),
    'post_id', left(nullif(regexp_replace(coalesce(p ->> 'post_id', ''), id_chars, '', 'g'), ''), 128),
    'product_id', left(nullif(regexp_replace(coalesce(p ->> 'product_id', ''), id_chars, '', 'g'), ''), 64),
    'ref', left(nullif(btrim(p ->> 'ref'), ''), 250),
    'title', left(nullif(btrim(p ->> 'title'), ''), 300),
    'body', left(nullif(btrim(p ->> 'body'), ''), 1000),
    'photo_url', case when p ->> 'photo_url' ~* '^https?://' then left(p ->> 'photo_url', 1000) end,
    'video_url', case when p ->> 'video_url' ~* '^https?://' then left(p ->> 'video_url', 1000) end,
    'source_url', case when p ->> 'source_url' ~* '^https?://' then left(p ->> 'source_url', 1000) end,
    'click_id', left(nullif(btrim(p ->> 'click_id'), ''), 250)));
  if not (v ?| array['ad_id', 'post_id', 'product_id', 'ref', 'title', 'photo_url', 'source_url']) then
    return null;
  end if;
  return v;
end;
$$;

-- Puts a referral on the conversation: the newest one wins, except that a bare link (WhatsApp sends only the
-- link when the customer writes before the ad loaded) does not replace a full one from the last day.
-- An ad chat gets the label "From ad" (filterable in the list).
create or replace function public._inbox_apply_referral(p_conversation uuid, p_referral jsonb, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  v_weak boolean := not (p_referral ?| array['ad_id', 'post_id', 'title', 'photo_url']);
begin
  select * into c from public.inbox_conversations where id = p_conversation for update;
  if c.id is null or p_referral is null then
    return;
  end if;
  if c.ad_referral is not null and (c.ad_referral_at > p_at
       or (v_weak and c.ad_referral ?| array['ad_id', 'post_id', 'title', 'photo_url'] and c.ad_referral_at > p_at - interval '1 day')) then
    return;
  end if;
  update public.inbox_conversations set
    ad_referral = p_referral,
    ad_referral_at = p_at,
    labels = case when p_referral ->> 'source' = 'AD' and not ('From ad' = any (labels)) and cardinality(labels) < 20
                  then labels || array['From ad'] else labels end,
    updated_at = now()
  where id = c.id;
end;
$$;

-- The inbox function stores a referral: on the message (when given) and its conversation, or, before the
-- customer has written, until their first message arrives.
create or replace function public.inbox_referral_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ref jsonb := public._inbox_clean_referral(p -> 'referral');
  v_channel public.inbox_channels;
  v_conv uuid;
  v_at timestamptz := coalesce((p ->> 'at')::timestamptz, now());
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if v_ref is null then
    return jsonb_build_object('saved', false);
  end if;
  select * into v_channel from public.inbox_channels where id = (p ->> 'channel_id')::uuid;
  if v_channel.id is null then
    raise exception 'NOT_FOUND: unknown inbox channel' using errcode = 'P0001';
  end if;
  if nullif(p ->> 'message_id', '') is not null then
    update public.inbox_messages m set referral = v_ref
    where m.id = (p ->> 'message_id')::uuid
      and exists (select 1 from public.inbox_conversations c where c.id = m.conversation_id and c.channel_id = v_channel.id)
    returning m.conversation_id into v_conv;
  end if;
  if v_conv is null then
    select id into v_conv from public.inbox_conversations
    where channel_id = v_channel.id and kind = 'MESSAGE' and thread_key = p ->> 'thread_key';
  end if;
  if v_conv is null then
    if coalesce(length(p ->> 'thread_key'), 0) not between 1 and 200 then
      return jsonb_build_object('saved', false);
    end if;
    insert into public.inbox_referral_pending (channel_id, thread_key, merchant_id, referral, received_at)
    values (v_channel.id, p ->> 'thread_key', v_channel.merchant_id, v_ref, v_at)
    on conflict (channel_id, thread_key) do update set referral = excluded.referral, received_at = excluded.received_at;
    delete from public.inbox_referral_pending where received_at < now() - interval '7 days';
    return jsonb_build_object('saved', true, 'pending', true);
  end if;
  perform public._inbox_apply_referral(v_conv, v_ref, v_at);
  return jsonb_build_object('saved', true, 'conversation_id', v_conv);
end;
$$;

-- A new conversation picks up the ad its customer opened the chat from.
create or replace function public._inbox_referral_from_pending()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.inbox_referral_pending;
begin
  if new.kind <> 'MESSAGE' then
    return null;
  end if;
  delete from public.inbox_referral_pending where channel_id = new.channel_id and thread_key = new.thread_key returning * into v;
  if v.referral is not null and v.received_at > now() - interval '7 days' then
    perform public._inbox_apply_referral(new.id, v.referral, v.received_at);
  end if;
  return null;
end;
$$;
drop trigger if exists inbox_conversations_referral_pending on public.inbox_conversations;
create trigger inbox_conversations_referral_pending after insert on public.inbox_conversations
  for each row execute function public._inbox_referral_from_pending();

-- An order made from a chat that started on an ad (in the last 7 days) is credited to that ad: paid social,
-- Meta, with the ad (and its ad set and campaign when the store's Meta ads are synced). A source the storefront
-- tracked to an ad or campaign stays; an older order linked to the chat keeps its own source.
create or replace function public._inbox_order_from_ad()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ref jsonb := new.ad_referral;
  v_order public.orders;
  v_old public.order_attributions;
  v_platform text;
  v_params jsonb;
  v_label text;
  v_ad record;
begin
  if new.linked_order_id is null or new.linked_order_id is not distinct from old.linked_order_id then
    return null;
  end if;
  if v_ref is null or v_ref ->> 'source' <> 'AD' or nullif(v_ref ->> 'ad_id', '') is null
     or new.ad_referral_at is null or new.ad_referral_at < now() - interval '7 days' then
    return null;
  end if;
  select * into v_order from public.orders where id = new.linked_order_id and merchant_id = new.merchant_id;
  if v_order.id is null or v_order.created_at < new.ad_referral_at - interval '5 minutes' or v_order.created_at < now() - interval '1 day' then
    return null;
  end if;
  select * into v_old from public.order_attributions where order_id = v_order.id;
  if v_old.order_id is not null and v_old.recorded_by = 'STOREFRONT' and v_old.channel not in ('unknown', 'direct') then
    return null;
  end if;
  select platform into v_platform from public.inbox_channels where id = new.channel_id;
  select a.name as ad_name, a.adset_id, a.campaign_id, s.name as adset_name, c.name as campaign_name, c.marketing_campaign_id
    into v_ad
  from public.meta_ads a
  left join public.meta_adsets s on s.id = a.adset_id and s.merchant_id = a.merchant_id
  left join public.meta_campaigns c on c.id = a.campaign_id and c.merchant_id = a.merchant_id
  where a.id = v_ref ->> 'ad_id' and a.merchant_id = new.merchant_id;
  v_label := case v_platform when 'WHATSAPP' then 'WhatsApp Ads' when 'INSTAGRAM' then 'Instagram Ads' else 'Messenger Ads' end;
  v_params := jsonb_strip_nulls(jsonb_build_object(
    'utm_source', case v_platform when 'INSTAGRAM' then 'instagram' else 'facebook' end, 'utm_medium', 'paid',
    'ad_id', v_ref ->> 'ad_id', 'adset_id', v_ad.adset_id, 'campaign_id', v_ad.campaign_id,
    'ad_name', coalesce(v_ad.ad_name, v_ref ->> 'title'), 'adset_name', v_ad.adset_name, 'campaign_name', v_ad.campaign_name));
  insert into public.order_attributions (order_id, channel, source, medium, is_paid, platform, campaign, adset, ad, campaign_id, adset_id, ad_id,
    click_id_type, click_id, utm_source, utm_medium, first_channel, first_source, last_touch, last_touch_at, marketing_campaign_id, recorded_by, note)
  values (v_order.id, 'paid_social', v_label, 'Paid', true, 'META', left(v_ad.campaign_name, 200), left(v_ad.adset_name, 200),
    left(coalesce(v_ad.ad_name, v_ref ->> 'title'), 200), left(v_ad.campaign_id, 64), left(v_ad.adset_id, 64), left(v_ref ->> 'ad_id', 64),
    case when v_ref ? 'click_id' then 'ctwa_clid' end, left(v_ref ->> 'click_id', 200), v_params ->> 'utm_source', 'paid',
    'paid_social', v_label, jsonb_build_object('params', v_params, 'at', new.ad_referral_at, 'via', 'chat'), new.ad_referral_at,
    v_ad.marketing_campaign_id, 'SYSTEM', 'The customer started the chat from this ad')
  on conflict (order_id) do update set channel = excluded.channel, source = excluded.source, medium = excluded.medium, is_paid = true,
    platform = excluded.platform, campaign = excluded.campaign, adset = excluded.adset, ad = excluded.ad, campaign_id = excluded.campaign_id,
    adset_id = excluded.adset_id, ad_id = excluded.ad_id, click_id_type = excluded.click_id_type, click_id = excluded.click_id,
    utm_source = excluded.utm_source, utm_medium = excluded.utm_medium, last_touch = excluded.last_touch, last_touch_at = excluded.last_touch_at,
    marketing_campaign_id = coalesce(excluded.marketing_campaign_id, order_attributions.marketing_campaign_id),
    recorded_by = 'SYSTEM', note = excluded.note, attributed_at = now();
  perform public._order_log(v_order.id, 'SOURCE_SET', format('Order source set to %s (the chat started from the ad "%s")', v_label,
    left(coalesce(v_ad.ad_name, v_ref ->> 'title', v_ref ->> 'ad_id'), 120)), null, null,
    jsonb_build_object('source', v_label, 'ad_id', v_ref ->> 'ad_id', 'conversation_id', new.id));
  return null;
exception when others then
  -- Crediting the ad is a nicety: linking the order to the chat must not fail because of it.
  return null;
end;
$$;
drop trigger if exists inbox_conversations_order_from_ad on public.inbox_conversations;
create trigger inbox_conversations_order_from_ad after update of linked_order_id on public.inbox_conversations
  for each row execute function public._inbox_order_from_ad();

revoke all on function public._inbox_clean_referral(jsonb), public._inbox_apply_referral(uuid, jsonb, timestamptz),
  public.inbox_referral_save(jsonb), public._inbox_referral_from_pending(), public._inbox_order_from_ad()
  from public, anon, authenticated;
grant execute on function public.inbox_referral_save(jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- 2. Coupons in chat
-- -----------------------------------------------------------------------------
-- The price check takes a coupon code (one more argument, so the old one goes).
drop function if exists public.ai_quote(jsonb, text, text, text);
create or replace function public.ai_quote(p_items jsonb, p_district text default null, p_area text default null, p_phone text default null,
  p_coupon text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
  v_bad text;
begin
  perform public._ai_can_read();
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'VALIDATION: choose at least one product' using errcode = '22023';
  end if;
  -- Only what is for sale (staff orders may use hidden variants; the assistant never does).
  select string_agg(coalesce(p.name, 'a product'), ', ') into v_bad
  from jsonb_array_elements(p_items) i
  left join public.product_variants pv on pv.id = (i ->> 'variant_id')::uuid
  left join public.products p on p.id = pv.product_id
  where pv.id is null or not pv.is_active or p.status <> 'ACTIVE';
  if v_bad is not null then
    raise exception 'VALIDATION: % is not for sale', v_bad using errcode = '22023';
  end if;
  v := public.calculate_order_quote(
    (select jsonb_agg(jsonb_build_object('variant_id', i ->> 'variant_id', 'quantity', coalesce((i ->> 'quantity')::int, 1))) from jsonb_array_elements(p_items) i),
    coalesce(p_district, ''), p_area, 'standard', nullif(btrim(coalesce(p_coupon, '')), ''), p_phone, true, true);
  return jsonb_build_object(
    'lines', coalesce((select jsonb_agg(jsonb_build_object('variant_id', l ->> 'variant_id', 'product_id', l ->> 'product_id',
      'name', l ->> 'product_name', 'variant', nullif(l ->> 'variant_title', 'Default'), 'quantity', (l ->> 'quantity')::int,
      'unit_price', (l ->> 'unit_price')::numeric, 'line_total', (l ->> 'line_subtotal')::numeric,
      'available', l -> 'available')) from jsonb_array_elements(v -> 'lines') l), '[]'::jsonb),
    'subtotal', (v ->> 'subtotal')::numeric,
    'discount', coalesce((v ->> 'discount_total')::numeric, 0),
    'delivery_charge', coalesce((v ->> 'delivery_charge')::numeric, 0) - coalesce((v ->> 'delivery_discount')::numeric, 0),
    'total', (v ->> 'total')::numeric,
    'delivery_zone', v #>> '{delivery_zone,name}',
    'estimated_days', v #>> '{delivery_zone,estimated_days}',
    'stock_errors', coalesce(v -> 'stock_errors', '[]'::jsonb),
    -- A code the customer gave: whether it works (the checkout's own rules) and what it takes off.
    'coupon', case when jsonb_typeof(v -> 'coupon') = 'object' then jsonb_build_object(
      'code', upper(btrim(p_coupon)), 'valid', coalesce((v #>> '{coupon,valid}')::boolean, false), 'message', v #>> '{coupon,message}',
      'reason', v #>> '{coupon,reason}', 'discount', coalesce((v #>> '{coupon,discount_amount}')::numeric, 0),
      'delivery_discount', coalesce((v #>> '{coupon,delivery_discount}')::numeric, 0)) end);
end;
$$;

revoke all on function public.ai_quote(jsonb, text, text, text, text) from public, anon;
grant execute on function public.ai_quote(jsonb, text, text, text, text) to authenticated, service_role;

-- An order the assistant places carries the customer's coupon.
create or replace function public.ai_place_order(p_conversation uuid, p_pending_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  c public.inbox_conversations;
  ch public.inbox_channels;
  s public.ai_settings := public._ai_settings();
  v_key text := 'ai:' || p_pending_id::text;
  v_order public.orders;
  v_pending jsonb;
  v_payload jsonb;
  v_new boolean := false;
  v_queue text;
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  select * into c from public.inbox_conversations where id = p_conversation;
  select * into ch from public.inbox_channels where id = c.channel_id;
  select * into v_order from public.orders where idempotency_key = v_key;
  if v_order.id is null then
    v_pending := a.pending;
    if v_pending is null or v_pending ->> 'kind' <> 'NEW_ORDER' or (v_pending ->> 'id')::uuid is distinct from p_pending_id then
      raise exception 'NO_PENDING: there is no order summary waiting for this customer''s yes' using errcode = 'P0001';
    end if;
    if not s.can_take_orders then
      raise exception 'NOT_ALLOWED: the store does not let the assistant take orders' using errcode = 'P0001';
    end if;
    v_payload := jsonb_build_object(
      'customer', jsonb_build_object('full_name', v_pending #>> '{customer,name}', 'phone', v_pending #>> '{customer,phone}'),
      'shipping', jsonb_build_object('address', v_pending #>> '{customer,address}', 'district', coalesce(v_pending #>> '{customer,district}', ''),
                                     'area', v_pending #>> '{customer,area}'),
      'items', (select jsonb_agg(jsonb_build_object('variant_id', i ->> 'variant_id', 'quantity', (i ->> 'quantity')::int)) from jsonb_array_elements(v_pending -> 'items') i),
      'payment_method', 'COD',
      'customer_note', nullif(v_pending ->> 'note', ''),
      -- The coupon the customer gave and the summary showed: checked again and counted once, as at checkout.
      'coupon_code', nullif(btrim(coalesce(v_pending ->> 'coupon', '')), ''),
      'internal_note', format('Taken by the AI assistant in the %s chat%s.', initcap(lower(ch.platform)),
                              case when nullif(c.customer_name, '') is not null then ' with ' || c.customer_name else '' end),
      'idempotency_key', v_key);
    v_order := public.admin_create_order(v_payload, s.order_after = 'CONFIRM');
    v_new := true;
    begin
      if ch.platform = 'WEB' then
        -- The store's own website chat has no entry in the order sources: the order is written as coming from it.
        insert into public.order_attributions (order_id, channel, source, medium, is_paid, recorded_by, note, first_channel, first_source)
        values (v_order.id, 'messaging', 'Website chat', 'Chat', false, 'SYSTEM', 'Taken by the AI assistant', 'messaging', 'Website chat')
        on conflict (order_id) do update set channel = excluded.channel, source = excluded.source, medium = excluded.medium, is_paid = false,
          recorded_by = 'SYSTEM', note = excluded.note, attributed_at = now()
        where order_attributions.recorded_by is distinct from 'STOREFRONT';
      else
        perform public.admin_set_order_source(v_order.id, case ch.platform when 'WHATSAPP' then 'WHATSAPP' when 'INSTAGRAM' then 'INSTAGRAM_DM' else 'MESSENGER' end,
                                              'Taken by the AI assistant');
      end if;
    exception when others then
      null; -- the source is a nicety; the order stands
    end;
  end if;
  update public.inbox_conversations set linked_order_id = v_order.id, customer_phone = coalesce(customer_phone, v_order.customer_phone),
    customer_address = coalesce(customer_address, left(v_order.shipping_address, 300)), updated_at = now()
  where id = p_conversation;
  -- A new order waits in Order Requests for the team (one the store approves at once needs nobody: Resolved; an
  -- open ticket keeps the conversation in Tickets). A repeated yes or retried webhook leaves it where it is.
  v_queue := case when not v_new or a.queue = 'TICKET' then null
                  when public._ai_order_request_waiting(v_order.id) then 'ORDER_REQUEST'
                  else 'RESOLVED' end;
  update public.ai_conversations set pending = null,
    verified_order_ids = array(select distinct y from unnest(verified_order_ids || array[v_order.id]) y),
    memory = memory || jsonb_build_object('last_order', jsonb_build_object('id', v_order.id, 'number', v_order.order_number, 'total', v_order.total_amount)),
    order_request_id = case when v_new then v_order.id else coalesce(order_request_id, v_order.id) end,
    queue = coalesce(v_queue, queue), queue_at = case when v_queue is null or v_queue is not distinct from queue then queue_at else now() end,
    intent = 'ORDER', updated_at = now()
  where conversation_id = p_conversation;
  return jsonb_build_object('order_id', v_order.id, 'order_number', v_order.order_number, 'total', v_order.total_amount,
    'delivery_charge', v_order.delivery_charge - v_order.delivery_discount, 'status', v_order.status, 'new', v_new);
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Chat reports (Messaging → Chat reports; managers: inbox.manage)
-- -----------------------------------------------------------------------------
create index if not exists inbox_messages_out_staff_idx on public.inbox_messages (sent_by, created_at) where sent_by is not null;

-- The headline figures for one period. First reply: from the customer's first message in the period to the first
-- answer from the team or the assistant (auto replies, follow-ups and the handoff message are not answers).
create or replace function public._inbox_report_totals(p_from timestamptz, p_to timestamptz, p_channel uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- PL/pgSQL, not SQL: the Cloudflare copy of the database then works it out once per call instead of inlining it
  -- (with all its CTEs) into every query that asks for it, per channel.
  return (
  with conv as (
    select c.id, c.created_at, c.status, c.ad_referral
    from public.inbox_conversations c
    where c.kind = 'MESSAGE' and (p_channel is null or c.channel_id = p_channel)
  ),
  active as (
    select m.conversation_id, min(m.created_at) as first_in, count(*) as n
    from public.inbox_messages m join conv on conv.id = m.conversation_id
    where m.direction = 'IN' and m.created_at >= p_from and m.created_at < p_to
    group by m.conversation_id
  ),
  -- The first answer after the customer's first message in the period (the team's or the assistant's), and how long it took.
  replies as (
    select a.conversation_id, a.first_in, r.created_at as reply_at, r.auto_kind, extract(epoch from r.created_at - a.first_in) as reply_s
    from active a
    left join lateral (
      select o.created_at, o.auto_kind from public.inbox_messages o
      where o.conversation_id = a.conversation_id and o.direction = 'OUT' and o.created_at >= a.first_in and o.status <> 'FAILED'
        and (o.auto_kind is null or o.auto_kind = 'AI')
      order by o.created_at limit 1) r on true
  ),
  linked as (
    select o.id, o.total_amount, o.idempotency_key, c.ad_referral
    from public.orders o join public.inbox_conversations c on c.linked_order_id = o.id and c.kind = 'MESSAGE'
    where o.created_at >= p_from and o.created_at < p_to and o.status <> 'CANCELLED' and (p_channel is null or c.channel_id = p_channel)
  )
  select jsonb_build_object(
    'chats', (select count(*) from active),
    'new_chats', (select count(*) from conv where created_at >= p_from and created_at < p_to),
    'customer_messages', coalesce((select sum(n) from active), 0),
    'replied', (select count(*) from replies where reply_at is not null),
    'first_reply_median_s', (select round(percentile_cont(0.5) within group (order by reply_s))::int from replies where reply_at is not null),
    'within_15m', (select count(*) from replies where reply_at - first_in <= interval '15 minutes'),
    'within_1h', (select count(*) from replies where reply_at - first_in <= interval '1 hour'),
    'closed', (select count(*) from active a join conv on conv.id = a.conversation_id where conv.status = 'DONE'),
    'ai_answered', (select count(distinct m.conversation_id) from public.inbox_messages m join conv on conv.id = m.conversation_id
                    where m.direction = 'OUT' and m.auto_kind = 'AI' and m.status <> 'FAILED' and m.created_at >= p_from and m.created_at < p_to),
    'ai_first', (select count(*) from replies where auto_kind = 'AI'),
    'ai_handed_over', (select count(*) from public.ai_conversations ac join conv on conv.id = ac.conversation_id
                       where ac.handoff_sent_at >= p_from and ac.handoff_sent_at < p_to),
    'orders', (select count(*) from linked),
    'sales', coalesce((select sum(total_amount) from linked), 0),
    'ai_orders', (select count(*) from linked where idempotency_key like 'ai:%'),
    'ai_sales', coalesce((select sum(total_amount) from linked where idempotency_key like 'ai:%'), 0),
    'from_ads', (select count(*) from active a join conv on conv.id = a.conversation_id where conv.ad_referral ->> 'source' = 'AD'),
    'ad_orders', (select count(*) from linked where ad_referral ->> 'source' = 'AD'),
    'ad_sales', coalesce((select sum(total_amount) from linked where ad_referral ->> 'source' = 'AD'), 0)));
end;
$$;

create or replace function public.inbox_report(p_from timestamptz, p_to timestamptz, p_channel uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_len interval;
begin
  perform public.require_permission('inbox.manage');
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'VALIDATION: choose a period' using errcode = '22023';
  end if;
  if p_to - p_from > interval '400 days' then
    raise exception 'VALIDATION: choose a period of at most a year' using errcode = '22023';
  end if;
  v_len := p_to - p_from;
  return jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'totals', public._inbox_report_totals(p_from, p_to, p_channel),
    'previous', public._inbox_report_totals(p_from - v_len, p_from, p_channel),
    'waiting_now', (select count(*) from public.inbox_conversations c
                    where c.kind = 'MESSAGE' and c.status <> 'DONE' and c.awaiting_since is not null and not c.no_reply_needed
                      and (p_channel is null or c.channel_id = p_channel)),
    -- Each channel: chats, how fast they were answered, and what they sold.
    'channels', coalesce((
      select jsonb_agg(x.j order by (x.j ->> 'chats')::int desc, x.j ->> 'name')
      from (
        select jsonb_build_object('channel_id', ch.id, 'platform', ch.platform, 'name', ch.name) || public._inbox_report_totals(p_from, p_to, ch.id) as j
        from public.inbox_channels ch
        where ch.status <> 'DISCONNECTED' or exists (select 1 from public.inbox_conversations c where c.channel_id = ch.id and c.last_message_at >= p_from)
      ) x
      where p_channel is null or (x.j ->> 'channel_id')::uuid = p_channel), '[]'::jsonb),
    -- Each team member: replies sent, chats answered, first replies and how fast, chat orders they linked.
    'team', coalesce((
      with sent as (
        select m.sent_by as user_id, count(*) as replies, count(distinct m.conversation_id) as chats
        from public.inbox_messages m join public.inbox_conversations c on c.id = m.conversation_id
        where m.direction = 'OUT' and m.sent_by is not null and m.auto_kind is null and m.status <> 'FAILED'
          and m.created_at >= p_from and m.created_at < p_to and c.kind = 'MESSAGE' and (p_channel is null or c.channel_id = p_channel)
        group by m.sent_by
      ),
      firsts as (
        select x.sent_by as user_id, count(*) as first_replies, round(percentile_cont(0.5) within group (order by x.reply_s))::int as median_s
        from (
        select r.sent_by, extract(epoch from r.created_at - a.first_in) as reply_s
        from (
          select m.conversation_id, min(m.created_at) as first_in
          from public.inbox_messages m join public.inbox_conversations c on c.id = m.conversation_id
          where m.direction = 'IN' and m.created_at >= p_from and m.created_at < p_to and c.kind = 'MESSAGE' and (p_channel is null or c.channel_id = p_channel)
          group by m.conversation_id) a
        join lateral (
          select o.created_at, o.sent_by from public.inbox_messages o
          where o.conversation_id = a.conversation_id and o.direction = 'OUT' and o.created_at >= a.first_in and o.status <> 'FAILED'
            and (o.auto_kind is null or o.auto_kind = 'AI')
          order by o.created_at limit 1) r on r.sent_by is not null
        ) x
        group by x.sent_by
      )
      select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', coalesce(nullif(pr.full_name, ''), pr.email, 'Team member'),
          'replies', s.replies, 'chats', s.chats, 'first_replies', coalesce(f.first_replies, 0), 'first_reply_median_s', f.median_s)
        order by s.replies desc)
      from sent s left join firsts f on f.user_id = s.user_id left join public.profiles pr on pr.id = s.user_id), '[]'::jsonb),
    -- The ads chats came from (top 10 by chats), with what they sold.
    'ads', coalesce((
      select jsonb_agg(x order by x.chats desc, x.orders desc)
      from (
        select c.ad_referral ->> 'ad_id' as ad_id,
          coalesce(max(ma.name), max(c.ad_referral ->> 'title'), 'Ad ' || (c.ad_referral ->> 'ad_id')) as title,
          max(c.ad_referral ->> 'photo_url') as photo_url,
          count(*)::int as chats,
          count(o.id) filter (where o.created_at >= p_from and o.created_at < p_to and o.status <> 'CANCELLED')::int as orders,
          coalesce(sum(o.total_amount) filter (where o.created_at >= p_from and o.created_at < p_to and o.status <> 'CANCELLED'), 0) as sales
        from public.inbox_conversations c
        left join public.orders o on o.id = c.linked_order_id
        left join public.meta_ads ma on ma.id = c.ad_referral ->> 'ad_id' and ma.merchant_id = c.merchant_id
        where c.kind = 'MESSAGE' and c.ad_referral ->> 'source' = 'AD' and c.ad_referral ? 'ad_id'
          and c.ad_referral_at >= p_from and c.ad_referral_at < p_to and (p_channel is null or c.channel_id = p_channel)
        group by c.ad_referral ->> 'ad_id'
        order by count(*) desc
        limit 10) x), '[]'::jsonb),
    -- Chats and chat orders per day (Bangladesh time).
    'days', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'chats', d.chats, 'orders', coalesce(o.orders, 0)) order by d.day)
      from (
        select (m.created_at at time zone 'Asia/Dhaka')::date as day, count(distinct m.conversation_id) as chats
        from public.inbox_messages m join public.inbox_conversations c on c.id = m.conversation_id
        where m.direction = 'IN' and m.created_at >= p_from and m.created_at < p_to and c.kind = 'MESSAGE' and (p_channel is null or c.channel_id = p_channel)
        group by 1) d
      left join (
        select (o.created_at at time zone 'Asia/Dhaka')::date as day, count(*) as orders
        from public.orders o join public.inbox_conversations c on c.linked_order_id = o.id and c.kind = 'MESSAGE'
        where o.created_at >= p_from and o.created_at < p_to and o.status <> 'CANCELLED' and (p_channel is null or c.channel_id = p_channel)
        group by 1) o on o.day = d.day), '[]'::jsonb));
end;
$$;

revoke all on function public._inbox_report_totals(timestamptz, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.inbox_report(timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.inbox_report(timestamptz, timestamptz, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Knowledge files (AI assistant → Training)
-- -----------------------------------------------------------------------------
create table if not exists public.ai_knowledge_docs (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  title text not null check (length(btrim(title)) between 1 and 120),
  body text not null check (length(body) between 1 and 100000),
  file_name text check (length(file_name) <= 200),
  mime text check (length(mime) <= 100),
  enabled boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_knowledge_docs_merchant_idx on public.ai_knowledge_docs (merchant_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['ai_knowledge_docs'] loop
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

create or replace function public._ai_knowledge_list()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'docs', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'file_name', d.file_name, 'mime', d.mime,
        'enabled', d.enabled, 'chars', length(d.body), 'preview', left(regexp_replace(d.body, '\s+', ' ', 'g'), 240),
        'updated_at', d.updated_at, 'updated_by_name', coalesce(nullif(pr.full_name, ''), pr.email)) order by d.created_at desc)
      from public.ai_knowledge_docs d left join public.profiles pr on pr.id = coalesce(d.updated_by, d.created_by)), '[]'::jsonb),
    'chars', coalesce((select sum(length(body)) from public.ai_knowledge_docs), 0),
    'max_docs', 30, 'max_chars', 200000,
    'can_manage', public.has_permission('inbox.manage'))
$$;

create or replace function public.ai_knowledge_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return public._ai_knowledge_list();
end;
$$;

create or replace function public.ai_knowledge_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  d public.ai_knowledge_docs;
begin
  perform public.require_permission('inbox.view');
  select * into d from public.ai_knowledge_docs where id = p_id;
  if d.id is null then
    raise exception 'NOT_FOUND: that document is gone' using errcode = 'P0001';
  end if;
  return jsonb_build_object('id', d.id, 'title', d.title, 'body', d.body, 'file_name', d.file_name, 'mime', d.mime, 'enabled', d.enabled, 'updated_at', d.updated_at);
end;
$$;

-- Adds or replaces a document: a title, the text (control characters dropped), the file it came from.
create or replace function public.ai_knowledge_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_title text := left(btrim(regexp_replace(coalesce(p ->> 'title', ''), '\s+', ' ', 'g')), 120);
  v_body text := btrim(regexp_replace(replace(coalesce(p ->> 'body', ''), E'\r', ''), E'[\\x01-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]', '', 'g'));
  v_others bigint;
  v_count int;
begin
  perform public.require_permission('inbox.manage');
  if v_title = '' then
    raise exception 'VALIDATION: give the document a name' using errcode = '22023';
  end if;
  if length(v_body) < 20 then
    raise exception 'VALIDATION: the document needs some text (at least 20 characters)' using errcode = '22023';
  end if;
  if length(v_body) > 100000 then
    raise exception 'VALIDATION: one document can have at most 100,000 characters; split it in two' using errcode = '22023';
  end if;
  if v_id is not null and not exists (select 1 from public.ai_knowledge_docs where id = v_id) then
    raise exception 'NOT_FOUND: that document is gone' using errcode = 'P0001';
  end if;
  select coalesce(sum(length(body)), 0), count(*) into v_others, v_count from public.ai_knowledge_docs where v_id is null or id <> v_id;
  if v_id is null and v_count >= 30 then
    raise exception 'VALIDATION: up to 30 documents; remove one first' using errcode = '22023';
  end if;
  if v_others + length(v_body) > 200000 then
    raise exception 'VALIDATION: all documents together can have at most 200,000 characters (% left)', greatest(200000 - v_others, 0) using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.ai_knowledge_docs (title, body, file_name, mime, enabled, created_by, updated_by)
    values (v_title, v_body, left(nullif(btrim(p ->> 'file_name'), ''), 200), left(nullif(btrim(p ->> 'mime'), ''), 100),
      coalesce((p ->> 'enabled')::boolean, true), auth.uid(), auth.uid())
    returning id into v_id;
  else
    update public.ai_knowledge_docs set title = v_title, body = v_body,
      file_name = case when p ? 'file_name' then left(nullif(btrim(p ->> 'file_name'), ''), 200) else file_name end,
      mime = case when p ? 'mime' then left(nullif(btrim(p ->> 'mime'), ''), 100) else mime end,
      enabled = coalesce((p ->> 'enabled')::boolean, enabled), updated_by = auth.uid(), updated_at = now()
    where id = v_id;
  end if;
  perform public.log_audit('ai.knowledge_saved', 'ai_knowledge_doc', v_id::text, null, jsonb_build_object('title', v_title, 'chars', length(v_body)));
  return public._ai_knowledge_list() || jsonb_build_object('saved_id', v_id);
end;
$$;

create or replace function public.ai_knowledge_delete(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_title text;
begin
  perform public.require_permission('inbox.manage');
  delete from public.ai_knowledge_docs where id = p_id returning title into v_title;
  if v_title is not null then
    perform public.log_audit('ai.knowledge_deleted', 'ai_knowledge_doc', p_id::text, jsonb_build_object('title', v_title), null);
  end if;
  return public._ai_knowledge_list();
end;
$$;

-- What the assistant reads (and Test your assistant): the documents that are on.
create or replace function public.ai_knowledge_docs()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    perform public.require_permission('inbox.view');
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'body', d.body) order by d.created_at)
    from public.ai_knowledge_docs d where d.enabled), '[]'::jsonb);
end;
$$;

revoke all on function public._ai_knowledge_list() from public, anon, authenticated;
revoke all on function public.ai_knowledge_list(), public.ai_knowledge_get(uuid), public.ai_knowledge_save(jsonb), public.ai_knowledge_delete(uuid),
  public.ai_knowledge_docs() from public, anon;
grant execute on function public.ai_knowledge_list(), public.ai_knowledge_get(uuid), public.ai_knowledge_save(jsonb), public.ai_knowledge_delete(uuid),
  public.ai_knowledge_docs() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Website chat (Messaging → Channels → Website chat)
-- -----------------------------------------------------------------------------
alter table public.inbox_channels drop constraint if exists inbox_channels_platform_check;
alter table public.inbox_channels add constraint inbox_channels_platform_check check (platform in ('FACEBOOK', 'INSTAGRAM', 'WHATSAPP', 'WEB'));

create or replace function public._webchat_settings()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'enabled', coalesce((s.v ->> 'enabled')::boolean, false),
    'title', nullif(btrim(s.v ->> 'title'), ''),
    'greeting', coalesce(nullif(btrim(s.v ->> 'greeting'), ''), 'Hi! How can we help you today?'),
    'channel_id', (select id from public.inbox_channels where platform = 'WEB' order by created_at limit 1))
  from (select coalesce((select value from public.settings where key = 'webchat'), '{}'::jsonb) as v) s
$$;

-- What the storefront shows: the bubble's title and greeting, or nothing while it is off.
create or replace function public._webchat_public()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when (w ->> 'enabled')::boolean and exists (select 1 from public.inbox_channels where id = (w ->> 'channel_id')::uuid and status <> 'DISCONNECTED')
    then jsonb_build_object('title', coalesce(w ->> 'title', (select name from public.merchants where id = public.current_merchant_id())), 'greeting', w ->> 'greeting') end
  from (select public._webchat_settings() as w) x
$$;

create or replace function public.webchat_settings_view()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  w jsonb := public._webchat_settings();
begin
  perform public.require_permission('inbox.view');
  return w || jsonb_build_object(
    'store_name', (select name from public.merchants where id = public.current_merchant_id()),
    'website_on', coalesce((select value ->> 'mode' from public.settings where key = 'storefront'), 'OWN') = 'OWN',
    'chats_7d', (select count(*) from public.inbox_conversations c where c.channel_id = (w ->> 'channel_id')::uuid and c.last_message_at > now() - interval '7 days'),
    'last_message_at', (select max(c.last_message_at) from public.inbox_conversations c where c.channel_id = (w ->> 'channel_id')::uuid),
    'can_manage', public.has_permission('inbox.manage'));
end;
$$;

-- Turns the bubble on or off, with its title and greeting; the first time on makes the Website channel.
create or replace function public.webchat_settings_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_on boolean := coalesce((p ->> 'enabled')::boolean, false);
  v_title text := left(nullif(btrim(regexp_replace(coalesce(p ->> 'title', ''), '\s+', ' ', 'g')), ''), 60);
  v_greeting text := left(nullif(btrim(coalesce(p ->> 'greeting', '')), ''), 300);
  v_channel uuid;
  v_name text;
begin
  perform public.require_permission('inbox.manage');
  insert into public.settings (key, value, is_public, description)
  values ('webchat', jsonb_strip_nulls(jsonb_build_object('enabled', v_on, 'title', v_title, 'greeting', v_greeting)), false, 'Website chat bubble')
  on conflict (merchant_id, key) do update set value = excluded.value, updated_at = now();
  v_name := left(coalesce(v_title, (select name from public.merchants where id = public.current_merchant_id()), 'Website chat'), 120);
  select id into v_channel from public.inbox_channels where platform = 'WEB' order by created_at limit 1;
  if v_channel is null and v_on then
    insert into public.inbox_channels (platform, external_id, name, receive_comments, status, connected_by)
    values ('WEB', '9' || substr(regexp_replace(gen_random_uuid()::text || gen_random_uuid()::text, '[^0-9]', '', 'g') || '000000000000000', 1, 15),
      v_name, false, 'OK', auth.uid());
  elsif v_channel is not null then
    update public.inbox_channels set status = case when v_on then 'OK' else 'DISCONNECTED' end, name = v_name, status_error = null, updated_at = now()
    where id = v_channel;
  end if;
  perform public.log_audit('webchat.settings_saved', 'setting', 'webchat', null, jsonb_build_object('enabled', v_on));
  return public.webchat_settings_view();
end;
$$;

-- A visitor's message (the inbox function, for the bubble): into Unified Inbox as the Website channel.
create or replace function public.webchat_ingest(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  w jsonb := public._webchat_settings();
  v_thread text := p ->> 'thread_key';
  v_channel public.inbox_channels;
  v_recent int;
  v_r jsonb;
  v_name text := left(nullif(btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')), ''), 80);
  v_phone text := public._inbox_bd_phone(p ->> 'phone');
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if not coalesce((w ->> 'enabled')::boolean, false) then
    raise exception 'WEBCHAT_OFF: the chat is not available right now' using errcode = 'P0001';
  end if;
  select * into v_channel from public.inbox_channels where id = (w ->> 'channel_id')::uuid and status <> 'DISCONNECTED';
  if v_channel.id is null then
    raise exception 'WEBCHAT_OFF: the chat is not available right now' using errcode = 'P0001';
  end if;
  if v_thread is null or v_thread !~ '^w_[0-9a-f]{40}$' then
    raise exception 'VALIDATION: start the chat again' using errcode = '22023';
  end if;
  if coalesce(length(btrim(p ->> 'text')), 0) not between 1 and 1000 then
    raise exception 'VALIDATION: write a message (at most 1,000 characters)' using errcode = '22023';
  end if;
  select count(*) into v_recent from public.inbox_messages m join public.inbox_conversations c on c.id = m.conversation_id
  where c.channel_id = v_channel.id and c.kind = 'MESSAGE' and c.thread_key = v_thread and m.direction = 'IN' and m.created_at > now() - interval '10 minutes';
  if v_recent >= 20 then
    raise exception 'RATE_LIMITED: that is a lot of messages; please wait a few minutes' using errcode = 'P0001';
  end if;
  v_r := public.inbox_ingest(jsonb_build_object('channel_id', v_channel.id, 'kind', 'MESSAGE', 'thread_key', v_thread,
    'customer', jsonb_strip_nulls(jsonb_build_object('external_id', v_thread, 'name', v_name, 'phone', v_phone)),
    'message', jsonb_build_object('external_id', 'web-in-' || gen_random_uuid()::text, 'direction', 'IN', 'body', btrim(p ->> 'text'), 'created_at', now())));
  update public.inbox_conversations set customer_name = coalesce(customer_name, v_name, 'Website visitor'),
    customer_phone = coalesce(customer_phone, v_phone)
  where id = (v_r ->> 'conversation_id')::uuid and (customer_name is null or (customer_phone is null and v_phone is not null));
  return v_r;
end;
$$;

-- The visitor's own chat: their messages and the answers (who answered: the team, the assistant or an auto reply).
-- From p_after on (the same moment included: the bubble drops what it already has by id).
create or replace function public.webchat_thread(p_thread_key text, p_after timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select conv.* into c from public.inbox_conversations conv join public.inbox_channels ch on ch.id = conv.channel_id
  where ch.platform = 'WEB' and conv.kind = 'MESSAGE' and conv.thread_key = p_thread_key
  order by conv.created_at limit 1;
  return jsonb_build_object(
    'chat', public._webchat_public(),
    'messages', case when c.id is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'at', m.created_at, 'text', m.body,
          'from', case when m.direction = 'IN' then 'visitor' when m.auto_kind in ('AI', 'AI_HANDOFF') then 'assistant'
                       when m.auto_kind is not null then 'auto' else 'team' end,
          'images', coalesce((select jsonb_agg(a ->> 'url') from jsonb_array_elements(m.attachments) a
                              where a ->> 'type' = 'image' and a ->> 'url' ~* '^https://'), '[]'::jsonb))
        order by m.created_at)
      from (select * from public.inbox_messages where conversation_id = c.id and status <> 'FAILED' and not coalesce(private_reply, false)
              and (p_after is null or created_at >= p_after)
            order by created_at desc limit 60) m), '[]'::jsonb) end);
end;
$$;

revoke all on function public._webchat_settings(), public._webchat_public() from public, anon, authenticated;
revoke all on function public.webchat_settings_view(), public.webchat_settings_save(jsonb) from public, anon;
grant execute on function public.webchat_settings_view(), public.webchat_settings_save(jsonb) to authenticated;
revoke all on function public.webchat_ingest(jsonb), public.webchat_thread(text, timestamptz) from public, anon, authenticated;
grant execute on function public.webchat_ingest(jsonb), public.webchat_thread(text, timestamptz) to service_role;

-- The storefront's settings also carry the website chat bubble. Patched in place, as 20261121001900_storefront_publish.sql
-- did (it added merchant_id), so every earlier change to the function stays.
do $$
declare
  v_old text := replace(pg_get_functiondef('public.storefront_config()'::regprocedure), E'\r\n', E'\n');
  v_from text := $a$'phone_pattern', public.setting_text('store', array['phone_pattern'], '^01[3-9][0-9]{8}$')$a$;
  v_to text := $b$'phone_pattern', public.setting_text('store', array['phone_pattern'], '^01[3-9][0-9]{8}$'),
    -- The website chat bubble, when the store turned it on.
    'webchat', public._webchat_public()$b$;
begin
  if position('_webchat_public()' in v_old) > 0 then
    return;
  end if;
  if (length(v_old) - length(replace(v_old, v_from, ''))) / length(v_from) <> 1 then
    raise exception 'inbox growth: storefront_config has changed; add the webchat key to it by hand';
  end if;
  execute replace(v_old, v_from, v_to);
end $$;

-- -----------------------------------------------------------------------------
-- 6. Automations (Messaging → Automations)
-- -----------------------------------------------------------------------------
alter table public.inbox_messages drop constraint if exists inbox_messages_auto_kind_check;
alter table public.inbox_messages add constraint inbox_messages_auto_kind_check check (auto_kind in ('AUTO_REPLY', 'FOLLOW_UP', 'AI', 'AI_HANDOFF', 'FLOW'));
alter table public.inbox_automation_log drop constraint if exists inbox_automation_log_kind_check;
alter table public.inbox_automation_log add constraint inbox_automation_log_kind_check check (kind in ('AUTO_REPLY', 'FOLLOW_UP', 'MODERATION', 'COMMENT_ACTION', 'FLOW'));

create table if not exists public.inbox_flows (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  name text not null check (length(btrim(name)) between 1 and 80),
  enabled boolean not null default true,
  trigger jsonb not null check (jsonb_typeof(trigger) = 'object' and length(trigger::text) <= 4000),
  conditions jsonb not null default '{}' check (jsonb_typeof(conditions) = 'object' and length(conditions::text) <= 2000),
  steps jsonb not null check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) between 1 and 20 and length(steps::text) <= 30000),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists inbox_flows_merchant_idx on public.inbox_flows (merchant_id, enabled);

create table if not exists public.inbox_flow_runs (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  flow_id uuid not null references public.inbox_flows(id) on delete cascade,
  conversation_id uuid not null references public.inbox_conversations(id) on delete cascade,
  status text not null default 'WAITING' check (status in ('WAITING', 'DONE', 'STOPPED', 'FAILED')),
  step int not null default 0 check (step >= 0),
  resume_at timestamptz,
  wait_from timestamptz,
  -- No reply: the wait (awaiting_since) the run was started for, so it runs once per wait.
  episode timestamptz,
  log jsonb not null default '[]' check (jsonb_typeof(log) = 'array'),
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists inbox_flow_runs_flow_idx on public.inbox_flow_runs (flow_id, started_at desc);
create index if not exists inbox_flow_runs_due_idx on public.inbox_flow_runs (merchant_id, resume_at) where status = 'WAITING';
create unique index if not exists inbox_flow_runs_one_waiting on public.inbox_flow_runs (flow_id, conversation_id) where status = 'WAITING';
create unique index if not exists inbox_flow_runs_episode on public.inbox_flow_runs (flow_id, conversation_id, episode) where episode is not null;

do $$
declare t text;
begin
  foreach t in array array['inbox_flows', 'inbox_flow_runs'] loop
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

-- A flow as saved: known triggers, conditions and steps only, every value checked.
create or replace function public._inbox_flow_clean(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  t jsonb := coalesce(p -> 'trigger', '{}'::jsonb);
  c jsonb := coalesce(p -> 'conditions', '{}'::jsonb);
  v_type text := upper(coalesce(t ->> 'type', ''));
  v_trigger jsonb;
  v_cond jsonb := '{}'::jsonb;
  v_steps jsonb := '[]'::jsonb;
  st jsonb;
  v_kind text;
  v_words text[];
  v_min int;
  v_users uuid[];
begin
  if v_type not in ('NEW_CHAT', 'KEYWORD', 'FROM_AD', 'NO_REPLY') then
    raise exception 'VALIDATION: choose when the automation starts' using errcode = '22023';
  end if;
  v_trigger := jsonb_build_object('type', v_type);
  if v_type = 'KEYWORD' then
    select coalesce(array_agg(distinct w order by w), '{}') into v_words
    from (select left(lower(btrim(x)), 60) as w from jsonb_array_elements_text(coalesce(t -> 'keywords', '[]'::jsonb)) x) k where w <> '';
    if cardinality(v_words) = 0 or cardinality(v_words) > 20 then
      raise exception 'VALIDATION: add 1 to 20 words or phrases to look for' using errcode = '22023';
    end if;
    v_trigger := v_trigger || jsonb_build_object('keywords', to_jsonb(v_words));
  elsif v_type = 'FROM_AD' and nullif(btrim(t ->> 'ad_id'), '') is not null then
    if btrim(t ->> 'ad_id') !~ '^[0-9]{3,32}$' then
      raise exception 'VALIDATION: an ad id is a number from Meta Ads Manager' using errcode = '22023';
    end if;
    v_trigger := v_trigger || jsonb_build_object('ad_id', btrim(t ->> 'ad_id'));
  elsif v_type = 'NO_REPLY' then
    v_min := coalesce((t ->> 'minutes')::int, 0);
    if v_min not between 5 and 10080 then
      raise exception 'VALIDATION: no reply for 5 minutes to 7 days' using errcode = '22023';
    end if;
    v_trigger := v_trigger || jsonb_build_object('minutes', v_min);
  end if;

  if jsonb_typeof(c -> 'platforms') = 'array' and jsonb_array_length(c -> 'platforms') > 0 then
    v_cond := v_cond || jsonb_build_object('platforms', (select coalesce(jsonb_agg(distinct upper(x) order by upper(x)), '[]'::jsonb)
      from jsonb_array_elements_text(c -> 'platforms') x where upper(x) in ('FACEBOOK', 'INSTAGRAM', 'WHATSAPP', 'WEB')));
  end if;
  if jsonb_typeof(c -> 'hours') = 'object' then
    if coalesce(c #>> '{hours,from}', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(c #>> '{hours,to}', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or c #>> '{hours,from}' = c #>> '{hours,to}' then
      raise exception 'VALIDATION: choose the hours as HH:MM, from and to different' using errcode = '22023';
    end if;
    v_cond := v_cond || jsonb_build_object('hours', jsonb_build_object('from', c #>> '{hours,from}', 'to', c #>> '{hours,to}'));
  end if;

  if jsonb_typeof(p -> 'steps') <> 'array' or jsonb_array_length(p -> 'steps') not between 1 and 20 then
    raise exception 'VALIDATION: add 1 to 20 steps' using errcode = '22023';
  end if;
  for st in select * from jsonb_array_elements(p -> 'steps') loop
    v_kind := upper(coalesce(st ->> 'type', ''));
    if v_kind = 'SEND' then
      if coalesce(length(btrim(st ->> 'text')), 0) not between 1 and 1000 then
        raise exception 'VALIDATION: a message step needs a message (at most 1,000 characters)' using errcode = '22023';
      end if;
      v_steps := v_steps || jsonb_build_array(jsonb_build_object('type', 'SEND', 'text', btrim(st ->> 'text')));
    elsif v_kind = 'LABEL' then
      if coalesce(length(btrim(st ->> 'label')), 0) not between 1 and 40 then
        raise exception 'VALIDATION: a label step needs a label (at most 40 characters)' using errcode = '22023';
      end if;
      v_steps := v_steps || jsonb_build_array(jsonb_build_object('type', 'LABEL', 'label', btrim(st ->> 'label'), 'remove', coalesce((st ->> 'remove')::boolean, false)));
    elsif v_kind = 'ASSIGN' then
      select coalesce(array_agg(distinct pr.id order by pr.id), '{}') into v_users
      from jsonb_array_elements_text(coalesce(st -> 'users', '[]'::jsonb)) u join public.profiles pr on pr.id::text = u and pr.is_active;
      if cardinality(v_users) = 0 or cardinality(v_users) > 30 then
        raise exception 'VALIDATION: choose who gets the chat' using errcode = '22023';
      end if;
      v_steps := v_steps || jsonb_build_array(jsonb_build_object('type', 'ASSIGN', 'users', to_jsonb(v_users)));
    elsif v_kind = 'STATUS' then
      if upper(coalesce(st ->> 'status', '')) not in ('OPEN', 'FOLLOW_UP', 'DONE') then
        raise exception 'VALIDATION: choose Open, Follow-up or Done' using errcode = '22023';
      end if;
      v_steps := v_steps || jsonb_build_array(jsonb_build_object('type', 'STATUS', 'status', upper(st ->> 'status')));
    elsif v_kind = 'WAIT' then
      v_min := coalesce((st ->> 'minutes')::int, 0);
      if v_min not between 1 and 10080 then
        raise exception 'VALIDATION: wait 1 minute to 7 days' using errcode = '22023';
      end if;
      v_steps := v_steps || jsonb_build_array(jsonb_build_object('type', 'WAIT', 'minutes', v_min, 'stop_on_reply', coalesce((st ->> 'stop_on_reply')::boolean, true)));
    elsif v_kind in ('HAND_OVER', 'AI_ON') then
      v_steps := v_steps || jsonb_build_array(jsonb_build_object('type', v_kind));
    else
      raise exception 'VALIDATION: unknown step "%"', left(coalesce(st ->> 'type', ''), 30) using errcode = '22023';
    end if;
  end loop;
  return jsonb_build_object('trigger', v_trigger, 'conditions', v_cond, 'steps', v_steps);
end;
$$;

-- Whether the assistant would answer this chat now (its sends make a flow's messages stand aside).
create or replace function public._inbox_ai_would_answer(p_conversation uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  ch public.inbox_channels;
begin
  select * into c from public.inbox_conversations where id = p_conversation;
  select * into ch from public.inbox_channels where id = c.channel_id;
  if c.id is null or c.kind <> 'MESSAGE' or public._ai_channel_block(ch, public._ai_settings(), public._platform_ai_settings()) is not null then
    return false;
  end if;
  return not exists (select 1 from public.ai_conversations a where a.conversation_id = c.id and (a.mode = 'HUMAN' or a.paused_until > now()));
exception when others then
  return false;
end;
$$;

-- Runs a flow's steps from where it stopped, up to a wait or the end. Labels, assignments, status and the
-- assistant switch happen here; the messages to send come back (the inbox function sends them).
create or replace function public._inbox_flow_continue(p_run uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.inbox_flow_runs;
  f public.inbox_flows;
  c public.inbox_conversations;
  st jsonb;
  v_sends jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
  v_user uuid;
  v_first text;
  v_n int;
begin
  select * into r from public.inbox_flow_runs where id = p_run for update;
  select * into f from public.inbox_flows where id = r.flow_id;
  select * into c from public.inbox_conversations where id = r.conversation_id;
  if r.id is null or f.id is null or c.id is null then
    return '[]'::jsonb;
  end if;
  v_n := jsonb_array_length(f.steps);
  while r.step < v_n loop
    st := f.steps -> r.step;
    r.step := r.step + 1;
    case st ->> 'type'
      when 'SEND' then
        if public._inbox_ai_would_answer(c.id) then
          v_log := v_log || jsonb_build_array(jsonb_build_object('step', r.step, 'at', now(), 'note', 'Message left out: the AI assistant answers this chat'));
        else
          v_first := nullif(split_part(btrim(coalesce(c.customer_name, '')), ' ', 1), '');
          if v_first in ('Website', 'Customer') then v_first := null; end if;
          v_sends := v_sends || jsonb_build_array(jsonb_build_object('run_id', r.id, 'flow_id', f.id, 'flow_name', f.name, 'conversation_id', c.id,
            'text', btrim(replace(replace(st ->> 'text', '{name}', coalesce(v_first, '')), '  ', ' '))));
          v_log := v_log || jsonb_build_array(jsonb_build_object('step', r.step, 'at', now(), 'note', 'Message sent'));
        end if;
      when 'LABEL' then
        update public.inbox_conversations set labels = case
            when coalesce((st ->> 'remove')::boolean, false) then array_remove(labels, st ->> 'label')
            when (st ->> 'label') = any (labels) or cardinality(labels) >= 20 then labels
            else labels || array[st ->> 'label'] end, updated_at = now()
        where id = c.id;
        v_log := v_log || jsonb_build_array(jsonb_build_object('step', r.step, 'at', now(),
          'note', format('%s label "%s"', case when coalesce((st ->> 'remove')::boolean, false) then 'Removed' else 'Added' end, st ->> 'label')));
      when 'ASSIGN' then
        -- One person, or whoever of them has the fewest open chats.
        select u.id into v_user
        from (select x::uuid as id from jsonb_array_elements_text(st -> 'users') x) u
        join public.profiles pr on pr.id = u.id and pr.is_active
        order by (select count(*) from public.inbox_conversations o where o.assigned_to = u.id and o.status <> 'DONE'), u.id
        limit 1;
        if v_user is not null then
          update public.inbox_conversations set assigned_to = v_user, updated_at = now() where id = c.id;
          v_log := v_log || jsonb_build_array(jsonb_build_object('step', r.step, 'at', now(), 'note', 'Assigned to ' ||
            coalesce((select coalesce(nullif(full_name, ''), email) from public.profiles where id = v_user), 'a team member')));
        else
          v_log := v_log || jsonb_build_array(jsonb_build_object('step', r.step, 'at', now(), 'note', 'Nobody to assign (the team members left)'));
        end if;
      when 'STATUS' then
        update public.inbox_conversations set status = st ->> 'status', updated_at = now() where id = c.id;
        v_log := v_log || jsonb_build_array(jsonb_build_object('step', r.step, 'at', now(), 'note', 'Status ' || initcap(replace(lower(st ->> 'status'), '_', '-'))));
      when 'WAIT' then
        update public.inbox_flow_runs set step = r.step, status = 'WAITING', resume_at = now() + make_interval(mins => (st ->> 'minutes')::int),
          wait_from = now(), log = log || v_log || jsonb_build_array(jsonb_build_object('step', r.step, 'at', now(), 'note', format('Waiting %s min', st ->> 'minutes'))),
          updated_at = now()
        where id = r.id;
        return v_sends;
      when 'HAND_OVER' then
        insert into public.ai_conversations as a (conversation_id, merchant_id, mode, handover_at, handover_reason)
        values (c.id, c.merchant_id, 'HUMAN', now(), left('Automation: ' || f.name, 300))
        on conflict (conversation_id) do update set mode = 'HUMAN', handover_at = now(), handover_reason = excluded.handover_reason,
          due_at = null, pending = null, paused_until = null, updated_at = now();
        v_log := v_log || jsonb_build_array(jsonb_build_object('step', r.step, 'at', now(), 'note', 'Handed to the team (the assistant stops in this chat)'));
      when 'AI_ON' then
        update public.ai_conversations set mode = 'AI', paused_until = null, handover_reason = null, updated_at = now() where conversation_id = c.id;
        v_log := v_log || jsonb_build_array(jsonb_build_object('step', r.step, 'at', now(), 'note', 'The assistant answers this chat again'));
      else
        null;
    end case;
  end loop;
  update public.inbox_flow_runs set step = r.step, status = 'DONE', resume_at = null, finished_at = now(), log = log || v_log, updated_at = now()
  where id = r.id;
  return v_sends;
exception when others then
  update public.inbox_flow_runs set status = 'FAILED', finished_at = now(), updated_at = now(),
    log = log || jsonb_build_array(jsonb_build_object('at', now(), 'note', left('Stopped: ' || sqlerrm, 300)))
  where id = p_run;
  return '[]'::jsonb;
end;
$$;

-- The conditions of a flow for one chat: its channel and the time of day (Bangladesh time).
create or replace function public._inbox_flow_applies(p_flow public.inbox_flows, p_platform text)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select (jsonb_typeof(p_flow.conditions -> 'platforms') is distinct from 'array' or jsonb_array_length(p_flow.conditions -> 'platforms') = 0
          or p_flow.conditions -> 'platforms' ? p_platform)
    and (jsonb_typeof(p_flow.conditions -> 'hours') is distinct from 'object' or (
      case when (p_flow.conditions #>> '{hours,from}') < (p_flow.conditions #>> '{hours,to}')
        then to_char(now() at time zone 'Asia/Dhaka', 'HH24:MI') >= p_flow.conditions #>> '{hours,from}'
         and to_char(now() at time zone 'Asia/Dhaka', 'HH24:MI') < p_flow.conditions #>> '{hours,to}'
        else to_char(now() at time zone 'Asia/Dhaka', 'HH24:MI') >= p_flow.conditions #>> '{hours,from}'
          or to_char(now() at time zone 'Asia/Dhaka', 'HH24:MI') < p_flow.conditions #>> '{hours,to}' end))
$$;

-- A customer message (the inbox function, after storing it): starts the flows it matches and runs them.
create or replace function public.inbox_flows_on_message(p_conversation uuid, p_message uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  ch public.inbox_channels;
  m public.inbox_messages;
  f public.inbox_flows;
  v_first boolean;
  v_body text;
  v_run uuid;
  v_sends jsonb := '[]'::jsonb;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into c from public.inbox_conversations where id = p_conversation;
  select * into m from public.inbox_messages where id = p_message and conversation_id = p_conversation;
  if c.id is null or m.id is null or c.kind <> 'MESSAGE' or m.direction <> 'IN' then
    return jsonb_build_object('sends', '[]'::jsonb, 'started', 0);
  end if;
  select * into ch from public.inbox_channels where id = c.channel_id;
  v_first := not exists (select 1 from public.inbox_messages o where o.conversation_id = c.id and o.direction = 'IN' and o.id <> m.id and o.created_at <= m.created_at);
  v_body := lower(regexp_replace(coalesce(m.body, '') || ' ' || coalesce(m.transcript, ''), '\s+', ' ', 'g'));
  for f in select * from public.inbox_flows where enabled and trigger ->> 'type' in ('NEW_CHAT', 'KEYWORD', 'FROM_AD') order by created_at loop
    continue when not public._inbox_flow_applies(f, ch.platform);
    continue when exists (select 1 from public.inbox_flow_runs r where r.flow_id = f.id and r.conversation_id = c.id and r.status = 'WAITING');
    if f.trigger ->> 'type' = 'NEW_CHAT' then
      continue when not v_first or exists (select 1 from public.inbox_flow_runs r where r.flow_id = f.id and r.conversation_id = c.id);
    elsif f.trigger ->> 'type' = 'FROM_AD' then
      continue when c.ad_referral ->> 'source' is distinct from 'AD'
        or (f.trigger ? 'ad_id' and c.ad_referral ->> 'ad_id' is distinct from f.trigger ->> 'ad_id')
        or exists (select 1 from public.inbox_flow_runs r where r.flow_id = f.id and r.conversation_id = c.id and r.started_at >= coalesce(c.ad_referral_at, '-infinity'));
    else
      continue when not exists (select 1 from jsonb_array_elements_text(f.trigger -> 'keywords') k where position(k in v_body) > 0)
        -- The same words again within 10 minutes do not start it twice.
        or exists (select 1 from public.inbox_flow_runs r where r.flow_id = f.id and r.conversation_id = c.id and r.started_at > now() - interval '10 minutes');
    end if;
    insert into public.inbox_flow_runs (merchant_id, flow_id, conversation_id, log)
    values (c.merchant_id, f.id, c.id, jsonb_build_array(jsonb_build_object('at', now(), 'note', 'Started by a customer message')))
    returning id into v_run;
    v_sends := v_sends || public._inbox_flow_continue(v_run);
  end loop;
  return jsonb_build_object('sends', v_sends);
end;
$$;

-- Every minute (the inbox function's automation job): flows whose wait is over, and chats waiting too long.
create or replace function public.inbox_flows_tick()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.inbox_flow_runs;
  f public.inbox_flows;
  c record;
  v_run uuid;
  v_sends jsonb := '[]'::jsonb;
  v_started int := 0;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  -- Waits that are over: go on, unless the customer wrote since and the step said to stop then.
  for r in select * from public.inbox_flow_runs where status = 'WAITING' and resume_at <= now() order by resume_at limit 200 loop
    select * into f from public.inbox_flows where id = r.flow_id;
    if f.id is null or not f.enabled then
      update public.inbox_flow_runs set status = 'STOPPED', finished_at = now(), updated_at = now(),
        log = log || jsonb_build_array(jsonb_build_object('at', now(), 'note', 'Stopped: the automation was switched off'))
      where id = r.id;
    elsif coalesce(((f.steps -> (r.step - 1)) ->> 'stop_on_reply')::boolean, true)
          and exists (select 1 from public.inbox_messages m where m.conversation_id = r.conversation_id and m.direction = 'IN' and m.created_at > r.wait_from) then
      update public.inbox_flow_runs set status = 'STOPPED', finished_at = now(), updated_at = now(),
        log = log || jsonb_build_array(jsonb_build_object('at', now(), 'note', 'Stopped: the customer wrote during the wait'))
      where id = r.id;
    else
      v_sends := v_sends || public._inbox_flow_continue(r.id);
    end if;
  end loop;
  -- Chats that have waited for a reply longer than a "no reply" automation allows (once per wait).
  for f in select * from public.inbox_flows where enabled and trigger ->> 'type' = 'NO_REPLY' order by created_at loop
    for c in
      select conv.id, conv.awaiting_since, ch.platform from public.inbox_conversations conv join public.inbox_channels ch on ch.id = conv.channel_id
      where conv.kind = 'MESSAGE' and conv.status <> 'DONE' and conv.awaiting_since is not null and not conv.no_reply_needed
        and conv.awaiting_since <= now() - make_interval(mins => (f.trigger ->> 'minutes')::int)
        and conv.awaiting_since > now() - interval '7 days'
        and not exists (select 1 from public.inbox_flow_runs x where x.flow_id = f.id and x.conversation_id = conv.id and x.episode = conv.awaiting_since)
      order by conv.awaiting_since limit 100
    loop
      continue when not public._inbox_flow_applies(f, c.platform);
      insert into public.inbox_flow_runs (merchant_id, flow_id, conversation_id, episode, log)
      values (public.current_merchant_id(), f.id, c.id, c.awaiting_since,
        jsonb_build_array(jsonb_build_object('at', now(), 'note', format('Started: no reply for %s min', f.trigger ->> 'minutes'))))
      on conflict do nothing
      returning id into v_run;
      if v_run is not null then
        v_started := v_started + 1;
        v_sends := v_sends || public._inbox_flow_continue(v_run);
      end if;
    end loop;
  end loop;
  return jsonb_build_object('sends', v_sends, 'started', v_started);
end;
$$;

-- Whether a flow's message went out (the inbox function, after sending).
create or replace function public.inbox_flow_sent(p_run uuid, p_ok boolean, p_detail text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if not p_ok then
    update public.inbox_flow_runs set log = log || jsonb_build_array(jsonb_build_object('at', now(), 'note', left('Message not sent: ' || coalesce(p_detail, 'unknown'), 300))),
      updated_at = now()
    where id = p_run;
  end if;
end;
$$;

create or replace function public._inbox_flows_view()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'flows', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'enabled', f.enabled, 'trigger', f.trigger, 'conditions', f.conditions,
        'steps', f.steps, 'updated_at', f.updated_at,
        'runs_7d', (select count(*) from public.inbox_flow_runs r where r.flow_id = f.id and r.started_at > now() - interval '7 days'),
        'waiting', (select count(*) from public.inbox_flow_runs r where r.flow_id = f.id and r.status = 'WAITING'),
        'last_run_at', (select max(r.started_at) from public.inbox_flow_runs r where r.flow_id = f.id)) order by f.created_at)
      from public.inbox_flows f), '[]'::jsonb),
    'runs', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'flow_id', r.flow_id, 'flow_name', f.name, 'conversation_id', r.conversation_id,
        'customer_name', c.customer_name, 'status', r.status, 'started_at', r.started_at, 'finished_at', r.finished_at, 'resume_at', r.resume_at,
        'log', r.log) order by r.started_at desc)
      from (select * from public.inbox_flow_runs order by started_at desc limit 40) r
      join public.inbox_flows f on f.id = r.flow_id left join public.inbox_conversations c on c.id = r.conversation_id), '[]'::jsonb),
    'team', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', coalesce(nullif(pr.full_name, ''), pr.email)) order by pr.full_name)
      from public.profiles pr where pr.is_active), '[]'::jsonb),
    'labels', coalesce((select jsonb_agg(distinct l order by l) from public.inbox_conversations c, unnest(c.labels) l), '[]'::jsonb),
    'max_flows', 30,
    'can_manage', public.has_permission('inbox.manage'))
$$;

create or replace function public.inbox_flows_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return public._inbox_flows_view();
end;
$$;

create or replace function public.inbox_flow_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_name text := left(btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')), 80);
  v jsonb;
begin
  perform public.require_permission('inbox.manage');
  if v_name = '' then
    raise exception 'VALIDATION: give the automation a name' using errcode = '22023';
  end if;
  v := public._inbox_flow_clean(p);
  if v_id is null then
    if (select count(*) from public.inbox_flows) >= 30 then
      raise exception 'VALIDATION: up to 30 automations; remove one first' using errcode = '22023';
    end if;
    insert into public.inbox_flows (name, enabled, trigger, conditions, steps, created_by, updated_by)
    values (v_name, coalesce((p ->> 'enabled')::boolean, true), v -> 'trigger', v -> 'conditions', v -> 'steps', auth.uid(), auth.uid())
    returning id into v_id;
  else
    update public.inbox_flows set name = v_name, enabled = coalesce((p ->> 'enabled')::boolean, enabled), trigger = v -> 'trigger',
      conditions = v -> 'conditions', steps = v -> 'steps', updated_by = auth.uid(), updated_at = now()
    where id = v_id;
    if not found then
      raise exception 'NOT_FOUND: that automation is gone' using errcode = 'P0001';
    end if;
  end if;
  perform public.log_audit('inbox.flow_saved', 'inbox_flow', v_id::text, null, jsonb_build_object('name', v_name) || v);
  return public._inbox_flows_view() || jsonb_build_object('saved_id', v_id);
end;
$$;

create or replace function public.inbox_flow_toggle(p_id uuid, p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.manage');
  update public.inbox_flows set enabled = p_enabled, updated_by = auth.uid(), updated_at = now() where id = p_id;
  return public._inbox_flows_view();
end;
$$;

create or replace function public.inbox_flow_delete(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text;
begin
  perform public.require_permission('inbox.manage');
  delete from public.inbox_flows where id = p_id returning name into v_name;
  if v_name is not null then
    perform public.log_audit('inbox.flow_deleted', 'inbox_flow', p_id::text, jsonb_build_object('name', v_name), null);
  end if;
  return public._inbox_flows_view();
end;
$$;

revoke all on function public._inbox_flow_clean(jsonb), public._inbox_ai_would_answer(uuid), public._inbox_flow_continue(uuid),
  public._inbox_flow_applies(public.inbox_flows, text), public._inbox_flows_view() from public, anon, authenticated;
revoke all on function public.inbox_flows_on_message(uuid, uuid), public.inbox_flows_tick(), public.inbox_flow_sent(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.inbox_flows_on_message(uuid, uuid), public.inbox_flows_tick(), public.inbox_flow_sent(uuid, boolean, text) to service_role;
revoke all on function public.inbox_flows_list(), public.inbox_flow_save(jsonb), public.inbox_flow_toggle(uuid, boolean), public.inbox_flow_delete(uuid) from public, anon;
grant execute on function public.inbox_flows_list(), public.inbox_flow_save(jsonb), public.inbox_flow_toggle(uuid, boolean), public.inbox_flow_delete(uuid) to authenticated;

-- The every-minute automation job also runs for automations (waits that are over, chats waiting too long).
create index if not exists inbox_conversations_awaiting_idx on public.inbox_conversations (awaiting_since) where awaiting_since is not null;
create or replace function public.inbox_automation_due()
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.inbox_conversations where auto_follow_up_at <= now())
    or exists (select 1 from public.inbox_flow_runs where status = 'WAITING' and resume_at <= now())
    or exists (select 1 from public.inbox_flows f join public.inbox_conversations c on c.merchant_id = f.merchant_id
               where f.enabled and f.trigger ->> 'type' = 'NO_REPLY' and c.kind = 'MESSAGE' and c.status <> 'DONE'
                 and c.awaiting_since is not null and not c.no_reply_needed
                 and c.awaiting_since <= now() - make_interval(mins => (f.trigger ->> 'minutes')::int)
                 and c.awaiting_since > now() - interval '7 days'
                 and not exists (select 1 from public.inbox_flow_runs r where r.flow_id = f.id and r.conversation_id = c.id and r.episode = c.awaiting_since))
$$;

-- A full store reset also removes the automations, knowledge files and waiting ad referrals.
do $$
declare
  v_def text := replace(pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure), E'\r', '');
  v_anchor text := $a$delete from public.inbox_settings where merchant_id = p_merchant;$a$;
begin
  if position('inbox_flows' in v_def) > 0 then
    return; -- already applied
  end if;
  if position(v_anchor in v_def) = 0 then
    raise notice 'platform_store_reset: the inbox step was not found; automations and knowledge files are not part of a reset';
    return;
  end if;
  v_def := replace(v_def, v_anchor, v_anchor || $b$
    delete from public.inbox_flow_runs where merchant_id = p_merchant;
    delete from public.inbox_flows where merchant_id = p_merchant;
    delete from public.inbox_referral_pending where merchant_id = p_merchant;
    delete from public.ai_knowledge_docs where merchant_id = p_merchant;$b$);
  execute v_def;
end $$;

-- The assistant's view of a conversation: as before, plus where the chat came from and the shop's documents.
create or replace function public._ai_context(p_conversation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  ch public.inbox_channels;
  a public.ai_conversations;
  s public.ai_settings := public._ai_settings();
begin
  select * into c from public.inbox_conversations where id = p_conversation;
  select * into ch from public.inbox_channels where id = c.channel_id;
  select * into a from public.ai_conversations where conversation_id = c.id;
  return jsonb_build_object(
    'conversation', jsonb_build_object('id', c.id, 'thread_key', c.thread_key, 'customer_name', c.customer_name,
      'customer_phone', c.customer_phone, 'customer_address', c.customer_address, 'linked_order_id', c.linked_order_id,
      'last_customer_message_at', c.last_customer_message_at),
    -- The ad, post or link the chat came from (last 30 days), with the ad's own words and the post's caption when known.
    'ad', case when c.ad_referral is not null and c.ad_referral_at > now() - interval '30 days' then
      c.ad_referral || jsonb_strip_nulls(jsonb_build_object('at', c.ad_referral_at,
        'ad_name', (select ma.name from public.meta_ads ma where ma.id = c.ad_referral ->> 'ad_id' and ma.merchant_id = c.merchant_id),
        'ad_text', (select left(concat_ws(' · ', nullif(ma.title, ''), nullif(ma.body, '')), 1000) from public.meta_ads ma
                    where ma.id = c.ad_referral ->> 'ad_id' and ma.merchant_id = c.merchant_id),
        'post_caption', (select left(ip.caption, 1500) from public.inbox_posts ip
                         where ip.channel_id = c.channel_id and ip.external_id = c.ad_referral ->> 'post_id'),
        'post_image_url', (select ip.image_url from public.inbox_posts ip
                           where ip.channel_id = c.channel_id and ip.external_id = c.ad_referral ->> 'post_id'))) end,
    'channel', jsonb_build_object('id', ch.id, 'platform', ch.platform, 'name', ch.name, 'external_id', ch.external_id, 'page_id', ch.page_id,
      'status', ch.status),
    'shop', jsonb_build_object('name', (select name from public.merchants where id = c.merchant_id)),
    'settings', jsonb_build_object('reply_language', s.reply_language, 'can_take_orders', s.can_take_orders,
      'can_track_orders', s.can_track_orders, 'can_change_orders', s.can_change_orders, 'order_after', s.order_after,
      'shop_notes', coalesce(s.shop_notes, ''), 'handover_notes', coalesce(s.handover_notes, ''), 'handoff_message', s.handoff_message,
      'setup', coalesce(s.knowledge, '{}'::jsonb)),
    'delivery', public._ai_delivery(),
    'platform', public._platform_ai_settings() - 'has_key',
    'state', jsonb_build_object('memory', coalesce(a.memory, '{}'::jsonb), 'pending', a.pending, 'language', a.language,
      'verified_order_ids', to_jsonb(coalesce(a.verified_order_ids, '{}'::uuid[])), 'answered_until', a.answered_until, 'queue', a.queue),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'body', m.body, 'attachments', m.attachments,
        'transcript', m.transcript, 'created_at', m.created_at, 'auto_kind', m.auto_kind, 'staff', m.sent_by is not null,
        'external_id', m.external_id, 'status', m.status) order by m.created_at)
      from (select * from public.inbox_messages where conversation_id = c.id and status <> 'FAILED'
            order by created_at desc limit 40) m), '[]'::jsonb),
    'examples', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'customer', e.customer_text, 'reply', e.reply_text, 'note', e.note) order by e.created_at desc)
      from (select * from public.ai_examples where enabled and status = 'APPROVED' order by created_at desc limit 500) e), '[]'::jsonb),
    -- The shop's documents that are on (Knowledge files).
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'body', d.body) order by d.created_at)
      from public.ai_knowledge_docs d where d.enabled), '[]'::jsonb));
end;
$$;

select public._tenancy_own_functions();
