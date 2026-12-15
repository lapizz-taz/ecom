-- SQL 33 (15 Dec 2026, the owner chose two features from the list):
--
--   1. Facebook Live selling. A store starts a live session for a Page (the next live video on it, or one that is on
--      now) with product codes ("R12" = Moon Ring). During the live, a customer's comment that names a code ("R12 M",
--      "r12 size m 2ta", "N5, R12 7") becomes a claim: the product, the size or colour they wrote, how many. Each
--      comment gets one private message (Meta allows one per comment) asking for their name, mobile and address, and
--      the page shows a live counter per code. A claim is a draft: the team (or the AI assistant in that chat) makes
--      the real order from it in New Order, which links the claims and marks them Ordered. "Sell up to" per code and
--      the product's own stock stop claims past what can be sold (Sold out); a product with several sizes and none
--      written waits as Needs size.
--   2. Ads that lose money. report_ads_losing: every ad (Meta's own ads; campaigns where the ad is not known) with
--      orders in the period, judged on the orders that are finished: what delivered orders brought in, less product
--      cost, courier charges (returns included) and the ad spend for those orders. Flagged LOSS when that is below
--      zero, HIGH_RETURNS when 30% or more of the finished orders came back.
--
-- Safe to run again; run after SQL 32.

-- ---------------------------------------------------------------- tables
create table if not exists public.live_sessions (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  channel_id uuid not null references public.inbox_channels(id) on delete cascade,
  -- The live video's post id; null until the first comment on the Page's next live video arrives.
  post_external_id text check (length(post_external_id) <= 200),
  title text not null check (length(trim(title)) between 1 and 120),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'ENDED')),
  -- The private message for a claim: {name} the first name, {items} what they claimed.
  dm_text text not null check (length(dm_text) between 1 and 640),
  -- Optional reply under the comment ({name}); empty: none.
  public_text text check (length(public_text) <= 300),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists live_sessions_one_active on public.live_sessions (channel_id) where status = 'ACTIVE';
create index if not exists live_sessions_merchant_idx on public.live_sessions (merchant_id, started_at desc);

create table if not exists public.live_codes (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  session_id uuid not null references public.live_sessions(id) on delete cascade,
  code text not null check (code ~ '^[A-Z0-9]{1,12}$'),
  product_id uuid not null references public.products(id) on delete cascade,
  -- A fixed size or colour for this code; null: the customer writes it (or the product has one).
  variant_id uuid references public.product_variants(id) on delete set null,
  -- "Sell up to" in this live; null: only the stock limits it.
  max_qty int check (max_qty is null or max_qty between 1 and 100000),
  position int not null default 0,
  unique (session_id, code)
);
create index if not exists live_codes_session_idx on public.live_codes (session_id, position);

create table if not exists public.live_claims (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  session_id uuid not null references public.live_sessions(id) on delete cascade,
  code_id uuid not null references public.live_codes(id) on delete cascade,
  conversation_id uuid references public.inbox_conversations(id) on delete set null,
  message_id uuid references public.inbox_messages(id) on delete set null,
  comment_external_id text not null check (length(comment_external_id) <= 200),
  customer_external_id text check (length(customer_external_id) <= 200),
  customer_name text check (length(customer_name) <= 200),
  comment_text text check (length(comment_text) <= 2000),
  variant_id uuid references public.product_variants(id) on delete set null,
  -- What they wrote for the size or colour ("M", "7", "silver").
  option_text text check (length(option_text) <= 60),
  quantity int not null default 1 check (quantity between 1 and 99),
  status text not null default 'NEW' check (status in ('NEW', 'NEEDS_SIZE', 'SOLD_OUT', 'ORDERED', 'CANCELLED')),
  -- The private message: SENT, FAILED (with why), or null before it was tried.
  dm_status text check (dm_status in ('SENT', 'FAILED', 'SKIPPED')),
  dm_error text check (length(dm_error) <= 300),
  -- The customer's chat that the private message starts (Messenger's thread id for them).
  dm_thread_key text check (length(dm_thread_key) <= 200),
  order_id uuid references public.orders(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, comment_external_id, code_id)
);
create index if not exists live_claims_session_idx on public.live_claims (session_id, created_at desc);
create index if not exists live_claims_code_idx on public.live_claims (code_id) where status in ('NEW', 'NEEDS_SIZE', 'ORDERED');
create index if not exists live_claims_customer_idx on public.live_claims (session_id, customer_external_id);

do $$
declare t text;
begin
  foreach t in array array['live_sessions', 'live_codes', 'live_claims'] loop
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

drop trigger if exists live_sessions_updated_at on public.live_sessions;
create trigger live_sessions_updated_at before update on public.live_sessions for each row execute function public.set_updated_at();
drop trigger if exists live_claims_updated_at on public.live_claims;
create trigger live_claims_updated_at before update on public.live_claims for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- helpers
-- Units a code has taken: claims waiting for an order and orders made (not sold out, not cancelled).
create or replace function public._live_code_taken(p_code uuid)
returns int
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(sum(c.quantity), 0)::int from public.live_claims c where c.code_id = p_code and c.status in ('NEW', 'NEEDS_SIZE', 'ORDERED')
$$;

-- The codes of a session with everything the server and the page need: product, picture, price, sizes, stock.
create or replace function public._live_codes_json(p_session uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', lc.id, 'code', lc.code, 'product_id', lc.product_id, 'product_name', p.name, 'variant_id', lc.variant_id,
      'max_qty', lc.max_qty, 'track_inventory', p.track_inventory,
      'image_url', (select pi.url from public.product_images pi where pi.product_id = p.id order by pi.is_primary desc, pi.position, pi.created_at limit 1),
      'price', coalesce((select v.price from public.product_variants v where v.id = lc.variant_id), p.price),
      'taken', public._live_code_taken(lc.id),
      'ordered', (select coalesce(sum(c.quantity), 0) from public.live_claims c where c.code_id = lc.id and c.status = 'ORDERED'),
      'claims', (select count(*) from public.live_claims c where c.code_id = lc.id and c.status in ('NEW', 'NEEDS_SIZE', 'ORDERED')),
      'variants', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title, 'size', v.size, 'color', v.color,
            'options', v.option_values, 'price', coalesce(v.price, p.price), 'available', i.available) order by v.position, v.created_at)
          from public.product_variants v left join public.inventory i on i.variant_id = v.id
          where v.product_id = p.id and v.is_active), '[]'::jsonb)
    ) order by lc.position, lc.code), '[]'::jsonb)
  from public.live_codes lc join public.products p on p.id = lc.product_id
  where lc.session_id = p_session
$$;

-- ---------------------------------------------------------------- staff
create or replace function public.live_sessions_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not (public.has_permission('inbox.view') or public.has_permission('orders.create')) then
    perform public.require_permission('inbox.view');
  end if;
  return jsonb_build_object(
    'can_manage', public.has_permission('inbox.manage'),
    'channels', coalesce((select jsonb_agg(jsonb_build_object('id', ch.id, 'platform', ch.platform, 'name', ch.name,
        'receive_comments', ch.receive_comments, 'status', ch.status) order by ch.created_at)
      from public.inbox_channels ch where ch.status <> 'DISCONNECTED' and ch.platform in ('FACEBOOK', 'INSTAGRAM')), '[]'::jsonb),
    -- Live videos the store already has comments from (to attach a session to one that is on now).
    'live_posts', coalesce((select jsonb_agg(x order by x ->> 'at' desc) from (
        select jsonb_build_object('channel_id', ip.channel_id, 'external_id', ip.external_id, 'caption', left(ip.caption, 160),
               'permalink', ip.permalink, 'image_url', ip.image_url, 'at', coalesce(ip.posted_at, ip.created_at)) as x
        from public.inbox_posts ip where ip.is_live order by coalesce(ip.posted_at, ip.created_at) desc limit 10) l), '[]'::jsonb),
    'sessions', coalesce((select jsonb_agg(s order by s ->> 'started_at' desc) from (
        select jsonb_build_object('id', ls.id, 'title', ls.title, 'status', ls.status, 'channel_id', ls.channel_id,
               'channel_name', ch.name, 'platform', ch.platform, 'post_external_id', ls.post_external_id,
               'started_at', ls.started_at, 'ended_at', ls.ended_at,
               'claims', (select count(*) from public.live_claims c where c.session_id = ls.id and c.status <> 'CANCELLED'),
               'ordered', (select count(distinct c.order_id) from public.live_claims c where c.session_id = ls.id and c.order_id is not null)) as s
        from public.live_sessions ls join public.inbox_channels ch on ch.id = ls.channel_id
        order by ls.started_at desc limit 30) q), '[]'::jsonb)
  );
end;
$$;

-- Starts or changes a session (with its codes). One active session per Page.
create or replace function public.live_session_save(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_channel uuid := nullif(p ->> 'channel_id', '')::uuid;
  v_title text := nullif(trim(p ->> 'title'), '');
  v_dm text := nullif(trim(p ->> 'dm_text'), '');
  v_public text := nullif(trim(p ->> 'public_text'), '');
  v_post text := nullif(trim(p ->> 'post_external_id'), '');
  v_codes jsonb := coalesce(p -> 'codes', '[]'::jsonb);
  v_code jsonb;
  v_kept uuid[] := '{}';
  v_code_id uuid;
  v_text text;
  v_pos int := 0;
begin
  perform public.require_permission('inbox.manage');
  if v_title is null then raise exception 'VALIDATION: give the live a name' using errcode = '22023'; end if;
  if v_dm is null then raise exception 'VALIDATION: write the message customers get' using errcode = '22023'; end if;
  if jsonb_typeof(v_codes) <> 'array' or jsonb_array_length(v_codes) = 0 then
    raise exception 'VALIDATION: add at least one product code' using errcode = '22023';
  end if;
  if jsonb_array_length(v_codes) > 200 then raise exception 'VALIDATION: 200 codes at most' using errcode = '22023'; end if;
  if (select count(*) - count(distinct upper(regexp_replace(coalesce(e ->> 'code', ''), '[^A-Za-z0-9]', '', 'g'))) from jsonb_array_elements(v_codes) e) > 0 then
    raise exception 'VALIDATION: a code is used twice' using errcode = '22023';
  end if;
  if v_id is null then
    if v_channel is null or not exists (select 1 from public.inbox_channels ch where ch.id = v_channel and ch.platform in ('FACEBOOK', 'INSTAGRAM')) then
      raise exception 'VALIDATION: choose the Facebook Page or Instagram account' using errcode = '22023';
    end if;
    if exists (select 1 from public.live_sessions s where s.channel_id = v_channel and s.status = 'ACTIVE') then
      raise exception 'ACTIVE_EXISTS: a live is already running on this Page; end it first' using errcode = '22023';
    end if;
    insert into public.live_sessions (channel_id, post_external_id, title, dm_text, public_text, created_by)
    values (v_channel, v_post, v_title, v_dm, v_public, auth.uid()) returning id into v_id;
  else
    update public.live_sessions set title = v_title, dm_text = v_dm, public_text = v_public,
           post_external_id = coalesce(v_post, post_external_id)
    where id = v_id and status = 'ACTIVE';
    if not found then raise exception 'NOT_FOUND: this live has ended or does not exist' using errcode = 'P0002'; end if;
  end if;
  for v_code in select * from jsonb_array_elements(v_codes) loop
    v_text := upper(regexp_replace(coalesce(v_code ->> 'code', ''), '[^A-Za-z0-9]', '', 'g'));
    if v_text !~ '^[A-Z0-9]{1,12}$' then raise exception 'VALIDATION: a code is letters and numbers, up to 12 (like R12)' using errcode = '22023'; end if;
    if not exists (select 1 from public.products pr where pr.id = (v_code ->> 'product_id')::uuid) then
      raise exception 'VALIDATION: code % has no product', v_text using errcode = '22023';
    end if;
    if nullif(v_code ->> 'variant_id', '') is not null and not exists (select 1 from public.product_variants pv
        where pv.id = (v_code ->> 'variant_id')::uuid and pv.product_id = (v_code ->> 'product_id')::uuid) then
      raise exception 'VALIDATION: code % has a size of another product', v_text using errcode = '22023';
    end if;
    insert into public.live_codes (session_id, code, product_id, variant_id, max_qty, position)
    values (v_id, v_text, (v_code ->> 'product_id')::uuid, nullif(v_code ->> 'variant_id', '')::uuid,
            nullif(v_code ->> 'max_qty', '')::int, v_pos)
    on conflict (session_id, code) do update set product_id = excluded.product_id, variant_id = excluded.variant_id,
            max_qty = excluded.max_qty, position = excluded.position
    returning id into v_code_id;
    v_kept := v_kept || v_code_id;
    v_pos := v_pos + 1;
  end loop;
  -- Codes taken out: gone, unless someone already claimed them (those stay so the claims keep their product).
  delete from public.live_codes lc where lc.session_id = v_id and lc.id <> all (v_kept)
    and not exists (select 1 from public.live_claims c where c.code_id = lc.id);
  return v_id;
end;
$$;

create or replace function public.live_session_end(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.manage');
  update public.live_sessions set status = 'ENDED', ended_at = now() where id = p_id and status = 'ACTIVE';
end;
$$;

create or replace function public.live_session_view(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  s public.live_sessions;
begin
  if not (public.has_permission('inbox.view') or public.has_permission('orders.create')) then
    perform public.require_permission('inbox.view');
  end if;
  select * into s from public.live_sessions where id = p_id;
  if not found then raise exception 'NOT_FOUND: no such live' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'session', jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status, 'channel_id', s.channel_id,
        'post_external_id', s.post_external_id, 'dm_text', s.dm_text, 'public_text', s.public_text,
        'started_at', s.started_at, 'ended_at', s.ended_at,
        'channel_name', (select ch.name from public.inbox_channels ch where ch.id = s.channel_id),
        'platform', (select ch.platform from public.inbox_channels ch where ch.id = s.channel_id),
        'post', (select jsonb_build_object('caption', left(ip.caption, 300), 'permalink', ip.permalink, 'image_url', ip.image_url)
                 from public.inbox_posts ip where ip.channel_id = s.channel_id and ip.external_id = s.post_external_id)),
    'can_manage', public.has_permission('inbox.manage'),
    'can_order', public.has_permission('orders.create'),
    'codes', public._live_codes_json(s.id),
    'totals', (select jsonb_build_object(
        'claims', count(*) filter (where c.status in ('NEW', 'NEEDS_SIZE', 'ORDERED')),
        'customers', count(distinct c.customer_external_id) filter (where c.status in ('NEW', 'NEEDS_SIZE', 'ORDERED')),
        'waiting', count(*) filter (where c.status in ('NEW', 'NEEDS_SIZE')),
        'ordered', count(distinct c.order_id) filter (where c.status = 'ORDERED'),
        'sold_out', count(*) filter (where c.status = 'SOLD_OUT'),
        'value', coalesce(sum(c.quantity * coalesce(v.price, pr.price, 0)) filter (where c.status in ('NEW', 'NEEDS_SIZE', 'ORDERED')), 0),
        'ordered_value', coalesce((select sum(o.total_amount) from public.orders o
            where o.id in (select distinct c2.order_id from public.live_claims c2 where c2.session_id = s.id and c2.order_id is not null)), 0))
      from public.live_claims c join public.live_codes lc on lc.id = c.code_id join public.products pr on pr.id = lc.product_id
      left join public.product_variants v on v.id = coalesce(c.variant_id, lc.variant_id)
      where c.session_id = s.id),
    'claims', coalesce((select jsonb_agg(x order by x ->> 'created_at' desc) from (
        select jsonb_build_object('id', c.id, 'code', lc.code, 'product_name', pr.name,
               'variant_id', coalesce(c.variant_id, lc.variant_id), 'variant_title', v.title, 'option_text', c.option_text,
               'quantity', c.quantity, 'status', c.status, 'customer_name', c.customer_name,
               'customer_external_id', c.customer_external_id, 'comment_text', left(c.comment_text, 300),
               'dm_status', c.dm_status, 'dm_error', c.dm_error, 'created_at', c.created_at,
               'price', coalesce(v.price, pr.price),
               'comment_conversation_id', c.conversation_id,
               'chat_id', (select ic.id from public.inbox_conversations ic where ic.channel_id = s.channel_id
                           and ic.kind = 'MESSAGE' and ic.thread_key = c.dm_thread_key limit 1),
               'replied', exists (select 1 from public.inbox_conversations ic join public.inbox_messages im on im.conversation_id = ic.id
                           where ic.channel_id = s.channel_id and ic.kind = 'MESSAGE' and ic.thread_key = c.dm_thread_key
                             and im.direction = 'IN' and im.created_at > c.created_at),
               'order_id', c.order_id,
               'order_number', (select o.order_number from public.orders o where o.id = c.order_id)) as x
        from public.live_claims c join public.live_codes lc on lc.id = c.code_id join public.products pr on pr.id = lc.product_id
        left join public.product_variants v on v.id = coalesce(c.variant_id, lc.variant_id)
        where c.session_id = s.id order by c.created_at desc limit 500) q), '[]'::jsonb)
  );
end;
$$;

-- The team fixes a claim: its size, how many, or cancels it (or brings it back).
create or replace function public.live_claim_update(p_id uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.live_claims;
  v_status text := nullif(p ->> 'status', '');
  v_variant uuid := nullif(p ->> 'variant_id', '')::uuid;
  v_qty int := nullif(p ->> 'quantity', '')::int;
begin
  perform public.require_permission('orders.create');
  select * into c from public.live_claims where id = p_id for update;
  if not found then raise exception 'NOT_FOUND: no such claim' using errcode = 'P0002'; end if;
  if c.status = 'ORDERED' then raise exception 'VALIDATION: this claim is already an order' using errcode = '22023'; end if;
  if v_status is not null and v_status not in ('NEW', 'CANCELLED') then raise exception 'VALIDATION: unknown status' using errcode = '22023'; end if;
  if v_qty is not null and (v_qty < 1 or v_qty > 99) then raise exception 'VALIDATION: 1 to 99' using errcode = '22023'; end if;
  if v_variant is not null and not exists (select 1 from public.product_variants pv join public.live_codes lc on lc.product_id = pv.product_id
      where pv.id = v_variant and lc.id = c.code_id) then
    raise exception 'VALIDATION: that size is not this product''s' using errcode = '22023';
  end if;
  update public.live_claims set
    variant_id = coalesce(v_variant, variant_id),
    quantity = coalesce(v_qty, quantity),
    -- A size chosen moves a Needs size claim on; Cancel and Bring back are the team's.
    status = case when v_status is not null then v_status when v_variant is not null and status = 'NEEDS_SIZE' then 'NEW' else status end
  where id = p_id;
end;
$$;

-- What New Order is filled with: this customer's open claims in the live (one order for all of them).
create or replace function public.live_claim_draft(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  c public.live_claims;
  s public.live_sessions;
begin
  perform public.require_permission('orders.create');
  select * into c from public.live_claims where id = p_id;
  if not found then raise exception 'NOT_FOUND: no such claim' using errcode = 'P0002'; end if;
  select * into s from public.live_sessions where id = c.session_id;
  return (
    select jsonb_build_object(
      'session_id', s.id, 'title', s.title, 'customer_name', c.customer_name,
      'chat_id', (select ic.id from public.inbox_conversations ic where ic.channel_id = s.channel_id and ic.kind = 'MESSAGE'
                  and ic.thread_key = c.dm_thread_key limit 1),
      'claim_ids', coalesce(jsonb_agg(x.id), '[]'::jsonb),
      'items', coalesce(jsonb_agg(jsonb_build_object('variant_id', x.variant_id, 'quantity', x.quantity, 'code', x.code))
                        filter (where x.variant_id is not null), '[]'::jsonb),
      'missing_size', coalesce(jsonb_agg(x.code) filter (where x.variant_id is null), '[]'::jsonb))
    from (
      select o.id, lc.code, o.quantity,
             coalesce(o.variant_id, lc.variant_id,
                      case when (select count(*) from public.product_variants v where v.product_id = lc.product_id and v.is_active) = 1
                           then (select v.id from public.product_variants v where v.product_id = lc.product_id and v.is_active limit 1) end) as variant_id
      from public.live_claims o join public.live_codes lc on lc.id = o.code_id
      where o.session_id = c.session_id and o.status in ('NEW', 'NEEDS_SIZE')
        and (o.id = c.id or (c.customer_external_id is not null and o.customer_external_id = c.customer_external_id))
    ) x
  );
end;
$$;

-- The order made from claims: they become Ordered, and the order's source is Facebook Live.
create or replace function public.live_claims_link(p_ids uuid[], p_order uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('orders.create');
  if not exists (select 1 from public.orders o where o.id = p_order) then raise exception 'NOT_FOUND: no such order' using errcode = 'P0002'; end if;
  update public.live_claims set status = 'ORDERED', order_id = p_order where id = any (p_ids) and status in ('NEW', 'NEEDS_SIZE');
  if not found then return; end if;
  -- Where it came from: Facebook Live (an order the storefront tracked keeps its own source).
  insert into public.order_attributions (order_id, channel, source, medium, is_paid, recorded_by, note, first_channel, first_source)
  values (p_order, 'organic_social', 'Facebook Live', 'Live', false, 'STAFF',
          left('Live: ' || (select s.title from public.live_sessions s join public.live_claims c on c.session_id = s.id where c.id = p_ids[1]), 300),
          'organic_social', 'Facebook Live')
  on conflict (order_id) do update set channel = excluded.channel, source = excluded.source, medium = excluded.medium,
    is_paid = false, recorded_by = 'STAFF', note = excluded.note, attributed_at = now()
  where public.order_attributions.recorded_by <> 'STOREFRONT';
  perform public._order_log(p_order, 'SOURCE_SET', 'Order source set to Facebook Live', null, null, jsonb_build_object('source', 'Facebook Live'));
end;
$$;

-- ---------------------------------------------------------------- the server (comments)
-- The live session for a comment on this post, with its codes; null when there is none. A session started for the
-- Page's next live takes the first live video a comment arrives on.
create or replace function public.live_target(p_channel uuid, p_post text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  s public.live_sessions;
begin
  if not public.is_system_context() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_post is null then return null; end if;
  select * into s from public.live_sessions where channel_id = p_channel and status = 'ACTIVE';
  if not found then return null; end if;
  if s.post_external_id is null then
    if not exists (select 1 from public.inbox_posts ip where ip.channel_id = p_channel and ip.external_id = p_post and ip.is_live) then return null; end if;
    update public.live_sessions set post_external_id = p_post where id = s.id and post_external_id is null;
    s.post_external_id := p_post;
  end if;
  if s.post_external_id <> p_post then return null; end if;
  return jsonb_build_object('session_id', s.id, 'title', s.title, 'dm_text', s.dm_text, 'public_text', s.public_text,
                            'codes', public._live_codes_json(s.id));
end;
$$;

-- Saves what one comment claimed. Each item: {code_id, variant_id?, option_text?, quantity}. Returns each claim's
-- status: NEW, NEEDS_SIZE (several sizes, none written or none matched) or SOLD_OUT (past "Sell up to" or the
-- stock), and duplicate for a comment already saved (Meta sends some twice).
create or replace function public.live_claim_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session uuid := (p ->> 'session_id')::uuid;
  v_item jsonb;
  lc public.live_codes;
  v_variant uuid;
  v_qty int;
  v_status text;
  v_id uuid;
  v_out jsonb := '[]'::jsonb;
  v_sizes int;
  v_avail int;
  v_track boolean;
  v_taken int;
begin
  if not public.is_system_context() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not exists (select 1 from public.live_sessions s where s.id = v_session and s.status = 'ACTIVE') then return '[]'::jsonb; end if;
  -- One comment at a time per session, so "Sell up to" and the stock are never passed by two comments at once.
  perform pg_advisory_xact_lock(hashtext('live:' || v_session::text));
  for v_item in select * from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) loop
    select * into lc from public.live_codes where id = (v_item ->> 'code_id')::uuid and session_id = v_session;
    if not found then continue; end if;
    v_qty := greatest(1, least(99, coalesce((v_item ->> 'quantity')::int, 1)));
    v_variant := coalesce(lc.variant_id, nullif(v_item ->> 'variant_id', '')::uuid);
    if v_variant is not null and not exists (select 1 from public.product_variants pv where pv.id = v_variant and pv.product_id = lc.product_id) then
      v_variant := null;
    end if;
    select count(*) into v_sizes from public.product_variants pv where pv.product_id = lc.product_id and pv.is_active;
    if v_variant is null and v_sizes = 1 then
      select pv.id into v_variant from public.product_variants pv where pv.product_id = lc.product_id and pv.is_active;
    end if;
    select pr.track_inventory into v_track from public.products pr where pr.id = lc.product_id;
    v_taken := public._live_code_taken(lc.id);
    v_status := case when v_variant is null then 'NEEDS_SIZE' else 'NEW' end;
    if lc.max_qty is not null and v_taken + v_qty > lc.max_qty then v_status := 'SOLD_OUT'; end if;
    if v_status = 'NEW' and coalesce(v_track, true) then
      select i.available into v_avail from public.inventory i where i.variant_id = v_variant;
      if coalesce(v_avail, 0) - (select coalesce(sum(c.quantity), 0) from public.live_claims c
                                 where c.session_id = v_session and c.status = 'NEW' and coalesce(c.variant_id, lc.variant_id) = v_variant) < v_qty then
        v_status := 'SOLD_OUT';
      end if;
    end if;
    insert into public.live_claims (session_id, code_id, conversation_id, message_id, comment_external_id, customer_external_id,
                                    customer_name, comment_text, variant_id, option_text, quantity, status)
    values (v_session, lc.id, nullif(p ->> 'conversation_id', '')::uuid, nullif(p ->> 'message_id', '')::uuid,
            p ->> 'comment_external_id', nullif(p ->> 'customer_external_id', ''), left(nullif(p ->> 'customer_name', ''), 200),
            left(p ->> 'comment_text', 2000), v_variant, left(nullif(v_item ->> 'option_text', ''), 60), v_qty, v_status)
    on conflict (session_id, comment_external_id, code_id) do nothing
    returning id into v_id;
    v_out := v_out || jsonb_build_object('claim_id', v_id, 'duplicate', v_id is null, 'status', v_status, 'code', lc.code,
      'product_name', (select pr.name from public.products pr where pr.id = lc.product_id),
      'variant_title', (select pv.title from public.product_variants pv where pv.id = v_variant),
      'sizes', (select coalesce(jsonb_agg(pv.title order by pv.position), '[]'::jsonb) from public.product_variants pv
                where pv.product_id = lc.product_id and pv.is_active),
      'quantity', v_qty);
  end loop;
  return v_out;
end;
$$;

-- What happened to the private message for these claims, and the chat it starts.
create or replace function public.live_claim_dm(p_ids uuid[], p_status text, p_error text, p_thread text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  update public.live_claims set dm_status = p_status, dm_error = left(p_error, 300), dm_thread_key = coalesce(left(p_thread, 200), dm_thread_key)
  where id = any (p_ids);
end;
$$;

-- ---------------------------------------------------------------- ads that lose money
create or replace function public.report_ads_losing(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tz text := public.store_timezone();
begin
  perform public.require_permission('marketing.view');
  if p_to < p_from or p_to - p_from > 370 then
    raise exception 'VALIDATION: choose a range of up to a year' using errcode = '22023';
  end if;
  return (
    with ord as (
      select coalesce(f.ad_key, f.campaign_key) as key,
             case when f.ad_key is not null then 'AD' else 'CAMPAIGN' end as level,
             coalesce(f.ad_name, f.campaign_name) as name, f.campaign_name,
             public._campaign_platform(f.campaign_key, f.source) as platform,
             f.status in ('DELIVERED', 'PARTIALLY_DELIVERED') as delivered,
             f.status in ('RETURN_REQUESTED', 'RETURNING', 'RETURNED', 'LOST') as returned,
             f.status in ('CANCELLED', 'REJECTED_FRAUD') as cancelled,
             case when f.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then o.total_amount - coalesce(o.partial_return_amount, 0) else 0 end as revenue,
             case when f.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then coalesce(o.cost_total, 0) else 0 end as cogs,
             case when f.status in ('DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED', 'RETURNING', 'RETURNED', 'LOST') then
               coalesce((select sum(coalesce(s.shipping_cost, 0)
                                    + case when f.status in ('RETURN_REQUESTED', 'RETURNING', 'RETURNED') then coalesce(s.return_charge, 0) else 0 end)
                         from public.shipments s where s.order_id = f.order_id), 0) else 0 end as courier_cost
      from public.order_attribution_facts f
      join public.orders o on o.id = f.order_id
      where (f.created_at at time zone v_tz)::date between p_from and p_to
        and coalesce(f.ad_key, f.campaign_key) is not null
    ), per as (
      select key, max(level) as level, max(name) as name, max(campaign_name) as campaign_name, max(platform) as platform,
             count(*) as orders, count(*) filter (where delivered) as delivered, count(*) filter (where returned) as returned,
             count(*) filter (where cancelled) as cancelled, sum(revenue) as revenue, sum(cogs) as cogs, sum(courier_cost) as courier_cost
      from ord group by key
    ), spend as (
      select coalesce(s.ad_key, s.campaign_key) as key, sum(s.cost) as cost
      from public.ad_spend_facts s where s.date between p_from and p_to group by 1
    ), judged as (
      select p.*, coalesce(sp.cost, 0) as spend,
             p.delivered + p.returned as settled,
             p.orders - p.delivered - p.returned - p.cancelled as in_progress,
             -- The spend for the orders that are finished (cancelled ones too: they cost the click), not for those still on the way.
             round(coalesce(sp.cost, 0) * (p.delivered + p.returned + p.cancelled)::numeric / greatest(p.orders, 1), 2) as spend_settled
      from per p left join spend sp on sp.key = p.key
    ), flagged as (
      select j.*, j.revenue - j.cogs - j.courier_cost - j.spend_settled as profit,
             round(100.0 * j.returned / nullif(j.settled, 0), 1) as return_rate
      from judged j where j.settled >= 3
    )
    select coalesce(jsonb_agg(jsonb_build_object(
        'key', key, 'level', level, 'name', coalesce(name, 'Ad ' || key), 'campaign_name', campaign_name, 'platform', platform,
        'spend', spend, 'spend_settled', spend_settled, 'orders', orders, 'settled', settled, 'delivered', delivered,
        'returned', returned, 'cancelled', cancelled, 'in_progress', in_progress, 'revenue', revenue, 'cogs', cogs,
        'courier_cost', courier_cost, 'profit', profit, 'return_rate', return_rate,
        'kind', case when profit < 0 then 'LOSS' else 'HIGH_RETURNS' end) order by profit), '[]'::jsonb)
    from flagged where profit < 0 or return_rate >= 30
  );
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public._live_code_taken(uuid), public._live_codes_json(uuid) from public, anon, authenticated;
revoke all on function public.live_sessions_list(), public.live_session_save(jsonb), public.live_session_end(uuid),
  public.live_session_view(uuid), public.live_claim_update(uuid, jsonb), public.live_claim_draft(uuid),
  public.live_claims_link(uuid[], uuid), public.report_ads_losing(date, date) from public, anon;
grant execute on function public.live_sessions_list(), public.live_session_save(jsonb), public.live_session_end(uuid),
  public.live_session_view(uuid), public.live_claim_update(uuid, jsonb), public.live_claim_draft(uuid),
  public.live_claims_link(uuid[], uuid), public.report_ads_losing(date, date) to authenticated, service_role;
revoke all on function public.live_target(uuid, text), public.live_claim_save(jsonb), public.live_claim_dm(uuid[], text, text, text)
  from public, anon, authenticated;
grant execute on function public.live_target(uuid, text), public.live_claim_save(jsonb), public.live_claim_dm(uuid[], text, text, text) to service_role;

select public._tenancy_own_functions();
