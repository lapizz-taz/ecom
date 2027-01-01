-- =============================================================================
-- Tickets (SQL 70, 1 Jan 2027, the owner's new module): a customer says a product came damaged, the wrong one
-- arrived, something is missing, the parcel is late, or they want a return or a refund → a ticket. The AI opens it
-- by the shop's own rules (Messaging → Tickets → How the AI opens tickets): it first asks for the product's photo,
-- the order number, the mobile number and what the customer wants (refund, replacement, exchange, return, …), once,
-- then opens the ticket with what it has. The team works it on its own page: the photos, the order with its
-- products, the phone, what the customer wants, then In progress, On hold (with why), Release (off hold), Fixed
-- (with what was done) or Reopen, a priority, who is on it, notes and the whole history.
--
--   * inbox_tickets: status ON_HOLD; wants + wants_note; priority; assigned_to; hold_reason; resolution;
--     product_note; photo_ids (the customer's messages with the photos the AI gathered).
--   * inbox_ticket_events: every change (CREATED, ADDED, STATUS, PRIORITY, ASSIGNED, DETAILS, NOTE), who and when.
--   * inbox_settings.tickets: the shop's rules for the AI ({collect: {photos, order_number, phone, wants},
--     instructions}); none saved: all four asked for.
--   * inbox_tickets_list / inbox_ticket_view / inbox_ticket_update / inbox_ticket_comment / inbox_ticket_counts /
--     inbox_ticket_settings / inbox_ticket_settings_save for the page; ai_create_ticket(…, p_details default null) and
--     ai_ticket_rules() for the AI (one ai_create_ticket: a server that sends four arguments still works).
--
-- Seeing tickets needs inbox.view, working them inbox.reply, the AI's rules inbox.manage. One store never reads
-- another's: the tables have the store's row-level security, the functions run as the store.
--
-- Safe to run again. Run after 20261231005700_two_products.sql.
-- =============================================================================

-- ---------------------------------------------------------------- columns and tables
alter table public.inbox_tickets drop constraint if exists inbox_tickets_status_check;
alter table public.inbox_tickets add constraint inbox_tickets_status_check check (status in ('OPEN', 'IN_PROGRESS', 'ON_HOLD', 'RESOLVED'));
alter table public.inbox_tickets add column if not exists wants text;
alter table public.inbox_tickets drop constraint if exists inbox_tickets_wants_check;
alter table public.inbox_tickets add constraint inbox_tickets_wants_check
  check (wants in ('REFUND', 'REPLACEMENT', 'EXCHANGE', 'RETURN', 'REPAIR', 'INFO', 'OTHER'));
alter table public.inbox_tickets add column if not exists wants_note text;
alter table public.inbox_tickets drop constraint if exists inbox_tickets_wants_note_check;
alter table public.inbox_tickets add constraint inbox_tickets_wants_note_check check (length(wants_note) <= 500);
alter table public.inbox_tickets add column if not exists priority text not null default 'NORMAL';
alter table public.inbox_tickets drop constraint if exists inbox_tickets_priority_check;
alter table public.inbox_tickets add constraint inbox_tickets_priority_check check (priority in ('LOW', 'NORMAL', 'HIGH', 'URGENT'));
alter table public.inbox_tickets add column if not exists assigned_to uuid references public.profiles(id) on delete set null;
alter table public.inbox_tickets add column if not exists hold_reason text;
alter table public.inbox_tickets drop constraint if exists inbox_tickets_hold_reason_check;
alter table public.inbox_tickets add constraint inbox_tickets_hold_reason_check check (length(hold_reason) <= 300);
alter table public.inbox_tickets add column if not exists held_at timestamptz;
alter table public.inbox_tickets add column if not exists resolution text;
alter table public.inbox_tickets drop constraint if exists inbox_tickets_resolution_check;
alter table public.inbox_tickets add constraint inbox_tickets_resolution_check check (length(resolution) <= 1000);
alter table public.inbox_tickets add column if not exists product_note text;
alter table public.inbox_tickets drop constraint if exists inbox_tickets_product_note_check;
alter table public.inbox_tickets add constraint inbox_tickets_product_note_check check (length(product_note) <= 300);
alter table public.inbox_tickets add column if not exists photo_ids uuid[] not null default '{}';
alter table public.inbox_tickets drop constraint if exists inbox_tickets_photo_ids_check;
alter table public.inbox_tickets add constraint inbox_tickets_photo_ids_check check (cardinality(photo_ids) <= 24);
create index if not exists inbox_tickets_assigned_idx on public.inbox_tickets (merchant_id, assigned_to) where assigned_to is not null;

create table if not exists public.inbox_ticket_events (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  ticket_id uuid not null references public.inbox_tickets(id) on delete cascade,
  kind text not null check (kind in ('CREATED', 'ADDED', 'STATUS', 'PRIORITY', 'ASSIGNED', 'DETAILS', 'NOTE')),
  from_value text check (length(from_value) <= 100),
  to_value text check (length(to_value) <= 100),
  body text check (length(body) <= 1000),
  source text not null default 'STAFF' check (source in ('AI', 'STAFF')),
  actor uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists inbox_ticket_events_ticket_idx on public.inbox_ticket_events (ticket_id, created_at);

alter table public.inbox_settings add column if not exists tickets jsonb;
alter table public.inbox_settings drop constraint if exists inbox_settings_tickets_check;
alter table public.inbox_settings add constraint inbox_settings_tickets_check check (tickets is null or jsonb_typeof(tickets) = 'object');

do $$
declare t text;
begin
  foreach t in array array['inbox_ticket_events'] loop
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

-- Tickets opened before this file: their opening in the history, once.
insert into public.inbox_ticket_events (merchant_id, ticket_id, kind, to_value, body, source, actor, created_at)
select t.merchant_id, t.id, 'CREATED', t.status, left(t.summary, 1000), t.source, t.created_by, t.created_at
from public.inbox_tickets t
where not exists (select 1 from public.inbox_ticket_events e where e.ticket_id = t.id and e.kind = 'CREATED');

-- ---------------------------------------------------------------- helpers
-- The shop's rules for the AI, with the defaults filled in (every detail asked for, no instructions).
create or replace function public._inbox_ticket_rules(p jsonb)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'collect', jsonb_build_object(
      'photos', coalesce((p -> 'collect' ->> 'photos')::boolean, true),
      'order_number', coalesce((p -> 'collect' ->> 'order_number')::boolean, true),
      'phone', coalesce((p -> 'collect' ->> 'phone')::boolean, true),
      'wants', coalesce((p -> 'collect' ->> 'wants')::boolean, true)),
    'instructions', coalesce(nullif(btrim(left(coalesce(p ->> 'instructions', ''), 1000)), ''), ''))
$$;

create or replace function public._inbox_ticket_event(p_ticket uuid, p_kind text, p_from text, p_to text, p_body text, p_source text, p_actor uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.inbox_ticket_events (merchant_id, ticket_id, kind, from_value, to_value, body, source, actor)
  select t.merchant_id, t.id, p_kind, left(p_from, 100), left(p_to, 100), nullif(btrim(left(coalesce(p_body, ''), 1000)), ''),
    case when p_source = 'AI' then 'AI' else 'STAFF' end, p_actor
  from public.inbox_tickets t where t.id = p_ticket
$$;

-- A Bangladeshi mobile number as 01XXXXXXXXX, from +880…, 880…, spaces and dashes; null when it is not one.
create or replace function public._inbox_bd_mobile(p text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when d ~ '^01[3-9][0-9]{8}$' then d end
  from (select regexp_replace(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), '^(880|0088)', '0') as d) x
$$;

create or replace function public._inbox_ticket_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id', t.id, 'number', t.number, 'kind', t.kind, 'summary', t.summary, 'status', t.status, 'source', t.source,
    'conversation_id', t.conversation_id, 'order_id', t.order_id,
    'order_number', (select coalesce(o.order_number, o.web_number, o.external_order_number) from public.orders o where o.id = t.order_id),
    'customer_name', t.customer_name, 'customer_phone', t.customer_phone, 'note', t.note,
    'wants', t.wants, 'wants_note', t.wants_note, 'priority', t.priority, 'assigned_to', t.assigned_to,
    'assigned_name', (select full_name from public.profiles where id = t.assigned_to),
    'hold_reason', t.hold_reason, 'held_at', t.held_at, 'resolution', t.resolution, 'product_note', t.product_note,
    'platform', (select ch.platform from public.inbox_conversations c join public.inbox_channels ch on ch.id = c.channel_id where c.id = t.conversation_id),
    'created_at', t.created_at, 'updated_at', t.updated_at, 'resolved_at', t.resolved_at,
    'created_by_name', (select full_name from public.profiles where id = t.created_by),
    'resolved_by_name', (select full_name from public.profiles where id = t.resolved_by))
  from public.inbox_tickets t where t.id = p_id
$$;

-- The customer's photos for a ticket: those the AI gathered, then every photo they sent in the chat from three days
-- before the ticket until it was fixed (newest last), at most 24.
create or replace function public._inbox_ticket_photos(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with t as (select * from public.inbox_tickets where id = p_id),
  m as (
    select distinct on (msg.id) msg.id, msg.created_at, msg.attachments, msg.body, c.channel_id
    from t join public.inbox_conversations c on c.id = t.conversation_id
    join public.inbox_messages msg on msg.conversation_id = c.id
    where msg.direction = 'IN'
      and (msg.id = any(t.photo_ids)
        or (msg.created_at >= t.created_at - interval '3 days' and msg.created_at <= coalesce(t.resolved_at, now()) + interval '1 minute'))
      and exists (select 1 from jsonb_array_elements(msg.attachments) a where a ->> 'type' in ('image', 'video'))
  )
  select coalesce(jsonb_agg(x.j order by x.created_at), '[]'::jsonb)
  from (
    select m.created_at, jsonb_build_object('message_id', m.id, 'at', m.created_at, 'channel_id', m.channel_id,
      'caption', left(m.body, 300), 'attachment', a) as j
    from m, jsonb_array_elements(m.attachments) a
    where a ->> 'type' in ('image', 'video')
    order by m.created_at desc
    limit 24
  ) x
$$;

-- Opens a ticket for a conversation, or adds to its open one (one open ticket per conversation, on hold counts as
-- open), and puts the conversation in Tickets. Its opening, or what was added, goes into the history.
create or replace function public._inbox_ticket_open(p_conversation uuid, p_kind text, p_summary text, p_order_id uuid, p_source text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.inbox_conversations;
  t public.inbox_tickets;
  v_new boolean := false;
  v_kind text := case when p_kind in ('DAMAGED', 'MISSING_ITEM', 'WRONG_ITEM', 'DELIVERY', 'RETURN_REFUND', 'OTHER') then p_kind else 'OTHER' end;
  v_summary text := nullif(btrim(left(coalesce(p_summary, ''), 1000)), '');
  v_order uuid := p_order_id;
  v_phone text;
begin
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  if v_order is not null and not exists (select 1 from public.orders where id = v_order) then
    raise exception 'NOT_FOUND: order not found' using errcode = 'P0002';
  end if;
  select * into t from public.inbox_tickets where conversation_id = c.id and status <> 'RESOLVED' order by created_at desc limit 1 for update;
  if t.id is null then
    -- The chat's number, else the order's (read first, then cleaned: one value, not a function per row).
    select o.customer_phone into v_phone from public.orders o where o.id = coalesce(v_order, c.linked_order_id);
    v_phone := coalesce(public._inbox_bd_mobile(c.customer_phone), public._inbox_bd_mobile(v_phone), c.customer_phone);
    insert into public.inbox_tickets (merchant_id, number, conversation_id, order_id, kind, summary, customer_name, customer_phone, source, created_by,
      priority)
    values (c.merchant_id, public._inbox_ticket_number(), c.id, coalesce(v_order, c.linked_order_id), v_kind,
      coalesce(v_summary, 'The customer reported a problem'), left(c.customer_name, 200), left(v_phone, 30), p_source, p_actor,
      case when v_kind in ('DAMAGED', 'WRONG_ITEM', 'MISSING_ITEM') then 'HIGH' else 'NORMAL' end)
    returning * into t;
    v_new := true;
    perform public._inbox_ticket_event(t.id, 'CREATED', null, t.status, t.summary, p_source, p_actor);
  elsif v_summary is not null and position(v_summary in t.summary) = 0 then
    update public.inbox_tickets set summary = left(t.summary || E'\n' || v_summary, 1000), order_id = coalesce(t.order_id, v_order), updated_at = now()
    where id = t.id returning * into t;
    perform public._inbox_ticket_event(t.id, 'ADDED', null, null, v_summary, p_source, p_actor);
  end if;
  insert into public.ai_conversations as x (conversation_id, merchant_id, queue, queue_at, intent, ticket_id)
  values (c.id, c.merchant_id, 'TICKET', now(), 'PROBLEM', t.id)
  on conflict (conversation_id) do update set queue = 'TICKET', queue_at = case when x.queue = 'TICKET' then x.queue_at else now() end,
    intent = 'PROBLEM', ticket_id = t.id, updated_at = now();
  perform public._ai_label(c.id, 'Ticket');
  return public._inbox_ticket_json(t.id) || jsonb_build_object('new', v_new);
end;
$$;

-- What the AI learned in the chat, written onto the ticket: what the customer wants, their mobile number, the product,
-- and the messages with their photos (only this conversation's own messages from the customer).
create or replace function public._inbox_ticket_details(p_ticket uuid, p jsonb, p_source text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.inbox_tickets;
  v_wants text := upper(nullif(btrim(coalesce(p ->> 'wants', '')), ''));
  v_note text := nullif(btrim(left(coalesce(p ->> 'wants_note', ''), 500)), '');
  v_phone text := public._inbox_bd_mobile(p ->> 'phone');
  v_product text := nullif(btrim(left(coalesce(p ->> 'product', ''), 300)), '');
  v_photos uuid[];
  v_changed text[] := '{}';
begin
  select * into t from public.inbox_tickets where id = p_ticket for update;
  if t.id is null or p is null or jsonb_typeof(p) <> 'object' then
    return;
  end if;
  if v_wants is not null and v_wants not in ('REFUND', 'REPLACEMENT', 'EXCHANGE', 'RETURN', 'REPAIR', 'INFO', 'OTHER') then
    v_wants := 'OTHER';
  end if;
  if jsonb_typeof(p -> 'photo_message_ids') = 'array' then
    select coalesce(array_agg(m.id order by m.created_at), '{}') into v_photos
    from public.inbox_messages m
    where m.conversation_id = t.conversation_id and m.direction = 'IN'
      and m.id in (select (value #>> '{}')::uuid from jsonb_array_elements(p -> 'photo_message_ids')
                   where (value #>> '{}') ~ '^[0-9a-fA-F-]{36}$')
      and not (m.id = any(t.photo_ids));
    v_photos := (t.photo_ids || coalesce(v_photos, '{}'))[1:24];
  end if;
  if v_wants is not null and t.wants is distinct from v_wants then v_changed := v_changed || ('wants ' || lower(v_wants)); end if;
  if v_phone is not null and t.customer_phone is distinct from v_phone then v_changed := v_changed || ('phone ' || v_phone); end if;
  if v_product is not null and t.product_note is distinct from v_product then v_changed := v_changed || ('product ' || v_product); end if;
  if v_photos is not null and cardinality(v_photos) > cardinality(t.photo_ids) then
    v_changed := v_changed || ((cardinality(v_photos) - cardinality(t.photo_ids))::text || ' photo(s)');
  end if;
  update public.inbox_tickets set
    wants = coalesce(v_wants, wants),
    wants_note = coalesce(v_note, wants_note),
    customer_phone = coalesce(v_phone, customer_phone),
    product_note = coalesce(v_product, product_note),
    photo_ids = coalesce(v_photos, photo_ids),
    updated_at = now()
  where id = t.id;
  if cardinality(v_changed) > 0 then
    perform public._inbox_ticket_event(t.id, 'DETAILS', null, null, array_to_string(v_changed, ', '), p_source, null);
  end if;
end;
$$;

-- ---------------------------------------------------------------- the AI
-- The assistant opens (or adds to) the ticket with what it learned. An order is linked only when this customer proved
-- it is theirs (or it was made in this chat), as before.
-- One function for old and new callers: the details are optional, so a server that sends only the first four
-- arguments still opens the ticket (the 4-argument version is replaced, not kept beside it).
drop function if exists public.ai_create_ticket(uuid, text, text, text);
create or replace function public.ai_create_ticket(p_conversation uuid, p_kind text, p_summary text, p_order_number text default null, p_details jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  v_num text := public._ai_order_number(p_order_number);
  v_order uuid;
  v jsonb;
begin
  perform public._ai_require_service();
  select * into a from public.ai_conversations where conversation_id = p_conversation;
  if v_num is not null then
    select o.id into v_order from public.orders o
    where o.id = any(coalesce(a.verified_order_ids, '{}'::uuid[])) and public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_num)
    limit 1;
  end if;
  v := public._inbox_ticket_open(p_conversation, p_kind, p_summary, v_order, 'AI', null);
  if p_details is not null and jsonb_typeof(p_details) = 'object' then
    perform public._inbox_ticket_details((v ->> 'id')::uuid, p_details, 'AI');
  end if;
  return public._inbox_ticket_json((v ->> 'id')::uuid) || jsonb_build_object('new', coalesce((v ->> 'new')::boolean, false));
end;
$$;

-- The shop's rules for opening tickets, for the assistant of the store the server is answering for.
create or replace function public.ai_ticket_rules()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_require_service();
  return public._inbox_ticket_rules((select s.tickets from public.inbox_settings s limit 1));
end;
$$;

-- ---------------------------------------------------------------- the page
-- The list: one status (ACTIVE = everything not fixed), a kind, mine only, and a search by ticket number, name,
-- mobile number or order number; with the count for each status.
create or replace function public.inbox_tickets_list(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text := upper(coalesce(nullif(p ->> 'status', ''), 'ACTIVE'));
  v_kind text := upper(nullif(p ->> 'kind', ''));
  v_q text := nullif(btrim(left(coalesce(p ->> 'q', ''), 100)), '');
  v_digits text;
  v_mine boolean := coalesce((p ->> 'mine')::boolean, false);
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 100);
  v_offset int := greatest(coalesce((p ->> 'offset')::int, 0), 0);
  v_rows jsonb;
  v_total int;
  v_counts jsonb;
begin
  perform public.require_permission('inbox.view');
  v_digits := nullif(regexp_replace(coalesce(v_q, ''), '[^0-9]', '', 'g'), '');
  with f as (
    select t.id, t.created_at, t.status, t.priority
    from public.inbox_tickets t
    left join public.orders o on o.id = t.order_id
    where (v_status = 'ALL' or (v_status = 'ACTIVE' and t.status <> 'RESOLVED') or t.status = v_status)
      and (v_kind is null or t.kind = v_kind)
      and (not v_mine or t.assigned_to = auth.uid())
      and (v_q is null
        or t.number::text = v_digits
        or t.customer_name ilike '%' || v_q || '%'
        or t.summary ilike '%' || v_q || '%'
        or (v_digits is not null and length(v_digits) >= 4 and regexp_replace(coalesce(t.customer_phone, ''), '[^0-9]', '', 'g') like '%' || v_digits || '%')
        or (o.id is not null and public._ai_number_is(o.order_number, o.web_number, o.external_order_number, v_q)))
  ),
  pg as (
    select f.*, row_number() over (order by case when f.status = 'RESOLVED' then 1 else 0 end,
      case f.priority when 'URGENT' then 0 when 'HIGH' then 1 when 'NORMAL' then 2 else 3 end, f.created_at desc) as rn
    from f
  )
  select (select count(*) from f),
    coalesce((select jsonb_agg(public._inbox_ticket_json(pg.id) || jsonb_build_object('photo', public._inbox_ticket_photos(pg.id) -> -1) order by pg.rn)
              from pg where pg.rn > v_offset and pg.rn <= v_offset + v_limit), '[]'::jsonb)
    into v_total, v_rows;
  select jsonb_build_object(
      'ACTIVE', count(*) filter (where status <> 'RESOLVED'),
      'OPEN', count(*) filter (where status = 'OPEN'),
      'IN_PROGRESS', count(*) filter (where status = 'IN_PROGRESS'),
      'ON_HOLD', count(*) filter (where status = 'ON_HOLD'),
      'RESOLVED', count(*) filter (where status = 'RESOLVED'),
      'ALL', count(*),
      'MINE', count(*) filter (where status <> 'RESOLVED' and assigned_to = auth.uid()))
    into v_counts
  from public.inbox_tickets;
  return jsonb_build_object('rows', v_rows, 'total', v_total, 'counts', v_counts);
end;
$$;

-- The menu's number: tickets waiting for the team (open or in progress; on hold waits on purpose).
create or replace function public.inbox_ticket_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return (select jsonb_build_object('waiting', count(*) filter (where status in ('OPEN', 'IN_PROGRESS')),
      'open', count(*) filter (where status = 'OPEN'), 'on_hold', count(*) filter (where status = 'ON_HOLD'))
    from public.inbox_tickets);
end;
$$;

-- One ticket with everything the team needs: the order and its products with their pictures, the customer's photos,
-- the chat it came from, the history, and who can be given it.
create or replace function public.inbox_ticket_view(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  t public.inbox_tickets;
  v_order jsonb;
  v_chat jsonb;
begin
  perform public.require_permission('inbox.view');
  select * into t from public.inbox_tickets where id = p_id;
  if t.id is null then
    raise exception 'NOT_FOUND: ticket not found' using errcode = 'P0002';
  end if;
  select jsonb_build_object('id', o.id, 'number', coalesce(o.order_number, o.web_number, o.external_order_number),
      'status', o.status, 'stage', coalesce(public.order_stage(o.status, o.confirmed_at), 'WEB'),
      'created_at', o.created_at, 'total', o.total_amount, 'cod_amount', o.cod_amount,
      'customer_name', o.customer_name, 'customer_phone', o.customer_phone, 'address', o.shipping_address,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('id', oi.id, 'name', oi.product_name, 'variant', oi.variant_title,
                  'sku', oi.sku, 'quantity', oi.quantity, 'unit_price', oi.unit_price, 'line_total', oi.line_total,
                  'image_url', oi.image_url, 'returned', oi.returned_quantity, 'damaged', oi.damaged_quantity) order by oi.created_at), '[]'::jsonb)
                from public.order_items oi where oi.order_id = o.id))
    into v_order
  from public.orders o where o.id = t.order_id;
  select jsonb_build_object('id', c.id, 'platform', ch.platform, 'channel_id', c.channel_id, 'channel_name', ch.name,
      'customer_name', c.customer_name, 'customer_avatar', c.customer_avatar, 'last_message_at', c.last_message_at,
      'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'body', left(m.body, 600),
                     'at', m.created_at, 'attachments', m.attachments, 'auto_kind', m.auto_kind) order by m.created_at), '[]'::jsonb)
                   from (select * from public.inbox_messages m where m.conversation_id = c.id
                           and m.created_at <= coalesce(t.resolved_at, now()) + interval '1 minute'
                         order by m.created_at desc limit 12) m))
    into v_chat
  from public.inbox_conversations c left join public.inbox_channels ch on ch.id = c.channel_id
  where c.id = t.conversation_id;
  return jsonb_build_object(
    'ticket', public._inbox_ticket_json(t.id),
    'order', v_order,
    'chat', v_chat,
    'photos', public._inbox_ticket_photos(t.id),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'from', e.from_value, 'to', e.to_value,
                 'body', e.body, 'source', e.source, 'at', e.created_at, 'by', (select full_name from public.profiles where id = e.actor))
                 order by e.created_at), '[]'::jsonb)
               from public.inbox_ticket_events e where e.ticket_id = t.id),
    'team', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), 'Team member')) order by p.full_name), '[]'::jsonb)
             from public.profiles p
             where p.merchant_id = t.merchant_id and p.is_active and p.deleted_at is null and p.removed_at is null));
end;
$$;

-- Open → in progress → on hold (why) → released (back in progress) → fixed (what was done), or reopened; the kind,
-- the priority, who is on it, what the customer wants and the team's note. Each change goes into the history.
-- Fixing the ticket takes its chat out of Tickets in the AI's Unified Inbox; reopening puts it back.
create or replace function public.inbox_ticket_update(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.inbox_tickets;
  v_status text;
  v_kind text;
  v_priority text;
  v_wants text;
  v_assignee uuid;
  v_hold text := nullif(btrim(left(coalesce(p ->> 'hold_reason', ''), 300)), '');
  v_resolution text := nullif(btrim(left(coalesce(p ->> 'resolution', ''), 1000)), '');
begin
  perform public.require_permission('inbox.reply');
  select * into t from public.inbox_tickets where id = p_id for update;
  if t.id is null then
    raise exception 'NOT_FOUND: ticket not found' using errcode = 'P0002';
  end if;
  v_status := upper(coalesce(nullif(p ->> 'status', ''), t.status));
  v_kind := upper(coalesce(nullif(p ->> 'kind', ''), t.kind));
  v_priority := upper(coalesce(nullif(p ->> 'priority', ''), t.priority));
  v_wants := case when p ? 'wants' then upper(nullif(p ->> 'wants', '')) else t.wants end;
  if v_status not in ('OPEN', 'IN_PROGRESS', 'ON_HOLD', 'RESOLVED')
     or v_kind not in ('DAMAGED', 'MISSING_ITEM', 'WRONG_ITEM', 'DELIVERY', 'RETURN_REFUND', 'OTHER')
     or v_priority not in ('LOW', 'NORMAL', 'HIGH', 'URGENT')
     or (v_wants is not null and v_wants not in ('REFUND', 'REPLACEMENT', 'EXCHANGE', 'RETURN', 'REPAIR', 'INFO', 'OTHER')) then
    raise exception 'VALIDATION: unknown ticket status, problem, priority or request' using errcode = '22023';
  end if;
  if v_status = 'ON_HOLD' and t.status <> 'ON_HOLD' and v_hold is null then
    raise exception 'VALIDATION: say why the ticket is on hold' using errcode = '22023';
  end if;
  if p ? 'assigned_to' then
    v_assignee := nullif(p ->> 'assigned_to', '')::uuid;
    if v_assignee is not null and not exists (select 1 from public.profiles pr where pr.id = v_assignee and pr.merchant_id = t.merchant_id and pr.is_active
        and pr.deleted_at is null and pr.removed_at is null) then
      raise exception 'VALIDATION: that person is not on this team' using errcode = '22023';
    end if;
  else
    v_assignee := t.assigned_to;
  end if;
  update public.inbox_tickets set status = v_status, kind = v_kind, priority = v_priority, wants = v_wants,
    wants_note = case when p ? 'wants_note' then nullif(btrim(left(coalesce(p ->> 'wants_note', ''), 500)), '') else wants_note end,
    assigned_to = v_assignee,
    note = case when p ? 'note' then nullif(btrim(left(coalesce(p ->> 'note', ''), 2000)), '') else note end,
    hold_reason = case when v_status = 'ON_HOLD' then coalesce(v_hold, hold_reason) else null end,
    held_at = case when v_status = 'ON_HOLD' and t.status <> 'ON_HOLD' then now() when v_status = 'ON_HOLD' then held_at else null end,
    resolution = case when v_status = 'RESOLVED' then coalesce(v_resolution, resolution) when v_status <> 'RESOLVED' and t.status = 'RESOLVED' then null else resolution end,
    resolved_by = case when v_status = 'RESOLVED' and t.status <> 'RESOLVED' then auth.uid() when v_status <> 'RESOLVED' then null else resolved_by end,
    resolved_at = case when v_status = 'RESOLVED' and t.status <> 'RESOLVED' then now() when v_status <> 'RESOLVED' then null else resolved_at end,
    updated_at = now()
  where id = t.id;

  if v_status <> t.status then
    perform public._inbox_ticket_event(t.id, 'STATUS', t.status, v_status,
      case when v_status = 'ON_HOLD' then v_hold when v_status = 'RESOLVED' then v_resolution
           when t.status = 'ON_HOLD' then 'Released from hold' end, 'STAFF', auth.uid());
  end if;
  if v_priority <> t.priority then
    perform public._inbox_ticket_event(t.id, 'PRIORITY', t.priority, v_priority, null, 'STAFF', auth.uid());
  end if;
  if v_assignee is distinct from t.assigned_to then
    perform public._inbox_ticket_event(t.id, 'ASSIGNED', (select full_name from public.profiles where id = t.assigned_to),
      (select full_name from public.profiles where id = v_assignee), null, 'STAFF', auth.uid());
  end if;
  if v_kind <> t.kind or v_wants is distinct from t.wants then
    perform public._inbox_ticket_event(t.id, 'DETAILS', null, null,
      concat_ws(', ', case when v_kind <> t.kind then 'problem ' || lower(replace(v_kind, '_', ' ')) end,
        case when v_wants is distinct from t.wants then 'wants ' || coalesce(lower(v_wants), 'not said') end), 'STAFF', auth.uid());
  end if;

  if t.conversation_id is not null and v_status = 'RESOLVED' and t.status <> 'RESOLVED' then
    update public.ai_conversations set
      queue = case when public._ai_order_request_waiting(order_request_id) then 'ORDER_REQUEST' else 'RESOLVED' end,
      queue_at = now(), resolved_by = auth.uid(), updated_at = now()
    where conversation_id = t.conversation_id and queue = 'TICKET';
    perform public._ai_label(t.conversation_id, null, 'Ticket');
  elsif t.conversation_id is not null and v_status <> 'RESOLVED' and t.status = 'RESOLVED' then
    update public.ai_conversations set queue = 'TICKET', queue_at = now(), ticket_id = t.id, updated_at = now()
    where conversation_id = t.conversation_id;
    perform public._ai_label(t.conversation_id, 'Ticket');
  end if;
  return public._inbox_ticket_json(t.id);
end;
$$;

-- A note in the ticket's history (for the team only; the customer never sees it).
create or replace function public.inbox_ticket_comment(p_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_body text := nullif(btrim(left(coalesce(p_body, ''), 1000)), '');
begin
  perform public.require_permission('inbox.reply');
  if v_body is null then
    raise exception 'VALIDATION: write the note' using errcode = '22023';
  end if;
  if not exists (select 1 from public.inbox_tickets where id = p_id) then
    raise exception 'NOT_FOUND: ticket not found' using errcode = 'P0002';
  end if;
  perform public._inbox_ticket_event(p_id, 'NOTE', null, null, v_body, 'STAFF', auth.uid());
  update public.inbox_tickets set updated_at = now() where id = p_id;
  return public._inbox_ticket_json(p_id);
end;
$$;

create or replace function public.inbox_ticket_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return public._inbox_ticket_rules((select s.tickets from public.inbox_settings s limit 1));
end;
$$;

create or replace function public.inbox_ticket_settings_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb := public._inbox_ticket_rules(coalesce(p, '{}'::jsonb));
  v_old jsonb;
begin
  perform public.require_permission('inbox.manage');
  select s.tickets into v_old from public.inbox_settings s limit 1;
  insert into public.inbox_settings as s (merchant_id, tickets, updated_by, updated_at)
  values (public.current_merchant_id(), v, auth.uid(), now())
  on conflict (merchant_id) do update set tickets = excluded.tickets, updated_by = excluded.updated_by, updated_at = now();
  perform public.log_audit('inbox.ticket_rules', 'inbox_settings', 'tickets', public._inbox_ticket_rules(v_old), v, null);
  return v;
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public._inbox_ticket_rules(jsonb), public._inbox_ticket_event(uuid, text, text, text, text, text, uuid),
  public._inbox_bd_mobile(text), public._inbox_ticket_photos(uuid), public._inbox_ticket_details(uuid, jsonb, text),
  public.ai_create_ticket(uuid, text, text, text, jsonb), public.ai_ticket_rules(),
  public.inbox_tickets_list(jsonb), public.inbox_ticket_counts(), public.inbox_ticket_view(uuid),
  public.inbox_ticket_comment(uuid, text), public.inbox_ticket_settings(), public.inbox_ticket_settings_save(jsonb)
  from public, anon, authenticated;
grant execute on function public.inbox_tickets_list(jsonb), public.inbox_ticket_counts(), public.inbox_ticket_view(uuid),
  public.inbox_ticket_comment(uuid, text), public.inbox_ticket_settings(), public.inbox_ticket_settings_save(jsonb),
  public.inbox_ticket_update(uuid, jsonb) to authenticated;
grant execute on function public.ai_create_ticket(uuid, text, text, text, jsonb), public.ai_ticket_rules() to service_role;

select public._tenancy_own_functions();
