-- SQL 17. Train This Message and Train This Image, from the customer chat. Safe to run again. Run after SQL 16.
--
-- A trained message is a question with the answer the store wants, a category and an explanation: a Draft is kept
-- for later, an Approved one joins the training draft, and it answers customers once that training is published
-- (AI Trainer → Versions), like every other training change.
-- A trained image is a customer's photo kept with the product (and the size or colour) it shows. A Draft is not
-- compared with anything; an Approved one is compared with new customer photos of the same store, never another
-- store's. Prices and stock are always read fresh from the catalog, never from the training.

-- ---------------------------------------------------------------- a photo the agent could not identify
alter table public.inbox_messages add column if not exists ai_photo text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'inbox_messages_ai_photo_check') then
    alter table public.inbox_messages add constraint inbox_messages_ai_photo_check check (ai_photo is null or ai_photo in ('UNIDENTIFIED', 'TRAINED'));
  end if;
end $$;

create or replace function public.ai_photo_unidentified(p_conversation uuid, p_message uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  update public.inbox_messages set ai_photo = 'UNIDENTIFIED'
   where id = p_message and conversation_id = p_conversation and direction = 'IN' and ai_photo is null;
end;
$$;

-- ---------------------------------------------------------------- image references
alter table public.ai_photo_links
  add column if not exists variant_id uuid references public.product_variants(id) on delete set null,
  add column if not exists notes text,
  add column if not exists status text not null default 'APPROVED',
  add column if not exists conversation_id uuid references public.inbox_conversations(id) on delete set null,
  add column if not exists message_id uuid references public.inbox_messages(id) on delete set null,
  add column if not exists approved_by uuid references public.profiles(id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_photo_links_status_check') then
    alter table public.ai_photo_links add constraint ai_photo_links_status_check check (status in ('DRAFT', 'APPROVED'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_photo_links_notes_check') then
    alter table public.ai_photo_links add constraint ai_photo_links_notes_check check (notes is null or length(notes) <= 500);
  end if;
end $$;
create index if not exists ai_photo_links_status_idx on public.ai_photo_links (merchant_id, status, created_at desc);

-- What happened to each image reference, kept after one is removed.
create table if not exists public.ai_photo_link_events (
  id bigint generated always as identity primary key,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  link_id uuid,
  product_id uuid,
  product_name text,
  action text not null check (action in ('CREATED', 'APPROVED', 'UPDATED', 'REMOVED')),
  detail text check (length(detail) <= 500),
  actor uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists ai_photo_link_events_recent_idx on public.ai_photo_link_events (merchant_id, created_at desc);
alter table public.ai_photo_link_events enable row level security;
drop policy if exists tenant_isolation on public.ai_photo_link_events;
create policy tenant_isolation on public.ai_photo_link_events as restrictive for all to public
  using (merchant_id = (select public.current_merchant_id()))
  with check (merchant_id = (select public.current_merchant_id()) and not (select public._support_read_only()));
drop policy if exists app_owner_all on public.ai_photo_link_events;
create policy app_owner_all on public.ai_photo_link_events for all to app_owner using (true) with check (true);
revoke all on public.ai_photo_link_events from anon, authenticated;

create or replace function public._ai_photo_link_json(l public.ai_photo_links)
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id', l.id, 'product_id', l.product_id,
    'product_name', (select name from public.products where id = l.product_id),
    'product_status', (select status::text from public.products where id = l.product_id),
    'variant_id', l.variant_id, 'variant', (select title from public.product_variants where id = l.variant_id),
    'description', l.description, 'notes', l.notes, 'status', l.status, 'mime', l.mime,
    'conversation_id', l.conversation_id, 'message_id', l.message_id,
    'created_at', l.created_at, 'updated_at', l.updated_at,
    'created_by', (select coalesce(nullif(full_name, ''), email) from public.profiles where id = l.created_by),
    'approved_by', (select coalesce(nullif(full_name, ''), email) from public.profiles where id = l.approved_by), 'approved_at', l.approved_at)
$$;

-- Keeps a customer's photo as a reference for a product. Nothing is deleted to make room: at the limit it says so.
create or replace function public.ai_photo_link_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product uuid := nullif(p ->> 'product_id', '')::uuid;
  v_variant uuid := nullif(p ->> 'variant_id', '')::uuid;
  v_mime text := lower(coalesce(p ->> 'mime', ''));
  v_data text := regexp_replace(coalesce(p ->> 'data', ''), '\s+', '', 'g');
  v_status text := case when upper(coalesce(p ->> 'status', 'APPROVED')) = 'DRAFT' then 'DRAFT' else 'APPROVED' end;
  v_conv uuid := nullif(p ->> 'conversation_id', '')::uuid;
  v_msg uuid := nullif(p ->> 'message_id', '')::uuid;
  l public.ai_photo_links;
begin
  perform public.require_permission('inbox.manage');
  if v_product is null or not exists (select 1 from public.products where id = v_product) then
    raise exception 'VALIDATION: choose a product of this store' using errcode = '22023';
  end if;
  if v_variant is not null and not exists (select 1 from public.product_variants where id = v_variant and product_id = v_product) then
    raise exception 'VALIDATION: that size or colour is not one of this product''s' using errcode = '22023';
  end if;
  if v_mime not in ('image/jpeg', 'image/png', 'image/webp') then
    raise exception 'VALIDATION: a JPEG, PNG or WebP photo' using errcode = '22023';
  end if;
  if length(v_data) < 100 or length(v_data) > 600000 or v_data !~ '^[A-Za-z0-9+/]+=*$' then
    raise exception 'VALIDATION: the photo is too large or not readable (up to about 400 KB)' using errcode = '22023';
  end if;
  if (select count(*) from public.ai_photo_links where product_id = v_product) >= 6 then
    raise exception 'VALIDATION: this product already has 6 trained photos. Remove one first (AI Knowledge → Trained images).' using errcode = '22023';
  end if;
  if (select count(*) from public.ai_photo_links) >= 500 then
    raise exception 'VALIDATION: the store has 500 trained photos, the most it can keep. Remove some first (AI Knowledge → Trained images).' using errcode = '22023';
  end if;
  if v_msg is not null and not exists (select 1 from public.inbox_messages where id = v_msg and (v_conv is null or conversation_id = v_conv)) then
    v_msg := null;
  end if;
  insert into public.ai_photo_links (product_id, variant_id, mime, data, description, notes, status, conversation_id, message_id, created_by, created_at,
    approved_by, approved_at)
  values (v_product, v_variant, v_mime, v_data, nullif(btrim(left(coalesce(p ->> 'description', ''), 400)), ''),
    nullif(btrim(left(coalesce(p ->> 'notes', ''), 500)), ''), v_status, v_conv, v_msg, auth.uid(), clock_timestamp(),
    case when v_status = 'APPROVED' then auth.uid() end, case when v_status = 'APPROVED' then now() end)
  returning * into l;
  if v_msg is not null then
    update public.inbox_messages set ai_photo = 'TRAINED' where id = v_msg;
  end if;
  insert into public.ai_photo_link_events (link_id, product_id, product_name, action, detail, actor)
  values (l.id, v_product, (select name from public.products where id = v_product), 'CREATED',
    case when v_status = 'APPROVED' then 'Approved: compared with new customer photos' else 'Saved as a draft: not used yet' end, auth.uid());
  perform public.log_audit('ai.photo_linked', 'product', v_product::text, null, jsonb_build_object('photo', l.id, 'status', v_status));
  return public._ai_photo_link_json(l) || jsonb_build_object('photos', (select count(*) from public.ai_photo_links where product_id = v_product));
end;
$$;

create or replace function public.ai_photo_link_update(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  l public.ai_photo_links;
  v_product uuid;
  v_variant uuid;
  v_status text;
  v_what text[] := '{}';
begin
  perform public.require_permission('inbox.manage');
  select * into l from public.ai_photo_links where id = p_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  v_product := coalesce(nullif(p ->> 'product_id', '')::uuid, l.product_id);
  v_variant := case when p ? 'variant_id' then nullif(p ->> 'variant_id', '')::uuid when v_product = l.product_id then l.variant_id end;
  v_status := case upper(coalesce(p ->> 'status', l.status)) when 'DRAFT' then 'DRAFT' when 'APPROVED' then 'APPROVED' else l.status end;
  if not exists (select 1 from public.products where id = v_product) then
    raise exception 'VALIDATION: choose a product of this store' using errcode = '22023';
  end if;
  if v_variant is not null and not exists (select 1 from public.product_variants where id = v_variant and product_id = v_product) then
    raise exception 'VALIDATION: that size or colour is not one of this product''s' using errcode = '22023';
  end if;
  if v_product <> l.product_id and (select count(*) from public.ai_photo_links where product_id = v_product) >= 6 then
    raise exception 'VALIDATION: that product already has 6 trained photos' using errcode = '22023';
  end if;
  if v_product <> l.product_id then v_what := array_append(v_what, 'moved to another product'); end if;
  if v_variant is distinct from l.variant_id then v_what := array_append(v_what, 'size or colour changed'); end if;
  if p ? 'notes' and nullif(btrim(p ->> 'notes'), '') is distinct from l.notes then v_what := array_append(v_what, 'notes changed'); end if;
  if p ? 'description' and nullif(btrim(p ->> 'description'), '') is distinct from l.description then v_what := array_append(v_what, 'description changed'); end if;
  if v_status <> l.status then v_what := array_append(v_what, case when v_status = 'APPROVED' then 'approved' else 'back to a draft' end); end if;
  update public.ai_photo_links set product_id = v_product, variant_id = v_variant, status = v_status,
    notes = case when p ? 'notes' then nullif(btrim(left(p ->> 'notes', 500)), '') else notes end,
    description = case when p ? 'description' then nullif(btrim(left(p ->> 'description', 400)), '') else description end,
    approved_by = case when v_status = 'APPROVED' and l.status <> 'APPROVED' then auth.uid() when v_status = 'DRAFT' then null else approved_by end,
    approved_at = case when v_status = 'APPROVED' and l.status <> 'APPROVED' then now() when v_status = 'DRAFT' then null else approved_at end,
    updated_at = now()
  where id = l.id returning * into l;
  if cardinality(v_what) > 0 then
    insert into public.ai_photo_link_events (link_id, product_id, product_name, action, detail, actor)
    values (l.id, l.product_id, (select name from public.products where id = l.product_id),
      case when 'approved' = any (v_what) then 'APPROVED' else 'UPDATED' end, upper(left(array_to_string(v_what, ', '), 1)) || substr(array_to_string(v_what, ', '), 2), auth.uid());
  end if;
  return public._ai_photo_link_json(l);
end;
$$;

create or replace function public.ai_photo_link_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  l public.ai_photo_links;
begin
  perform public.require_permission('inbox.manage');
  delete from public.ai_photo_links where id = p_id returning * into l;
  if l.id is null then
    return;
  end if;
  if l.message_id is not null then
    update public.inbox_messages set ai_photo = 'UNIDENTIFIED' where id = l.message_id and ai_photo = 'TRAINED';
  end if;
  insert into public.ai_photo_link_events (link_id, product_id, product_name, action, actor)
  values (l.id, l.product_id, (select name from public.products where id = l.product_id), 'REMOVED', auth.uid());
  perform public.log_audit('ai.photo_unlinked', 'product', l.product_id::text, null, jsonb_build_object('photo', l.id));
end;
$$;

-- The store's trained images (without the pictures themselves: each is read on its own).
create or replace function public.ai_photo_links_list(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_product uuid := nullif(p ->> 'product_id', '')::uuid;
  v_status text := nullif(upper(p ->> 'status'), '');
  v_q text := nullif(btrim(p ->> 'q'), '');
  v_limit integer := least(greatest(coalesce((p ->> 'limit')::int, 24), 1), 100);
  v_offset integer := greatest(coalesce((p ->> 'offset')::int, 0), 0);
begin
  perform public.require_permission('inbox.view');
  return (
    with base as (
      select l.* from public.ai_photo_links l join public.products pr on pr.id = l.product_id
      where (v_product is null or l.product_id = v_product)
        and (v_q is null or pr.name ilike '%' || v_q || '%' or l.notes ilike '%' || v_q || '%' or l.description ilike '%' || v_q || '%'))
    select jsonb_build_object(
      'can_manage', public.has_permission('inbox.manage'),
      'total', (select count(*) from base b where v_status is null or b.status = v_status),
      'counts', jsonb_build_object('approved', (select count(*) from base where status = 'APPROVED'), 'draft', (select count(*) from base where status = 'DRAFT')),
      'max', 500, 'max_per_product', 6,
      'rows', coalesce((select jsonb_agg(public._ai_photo_link_json(k) order by k.created_at desc)
        from (select * from base b where v_status is null or b.status = v_status order by b.created_at desc limit v_limit offset v_offset) k), '[]'::jsonb),
      'history', coalesce((select jsonb_agg(x.j) from (
        select jsonb_build_object('at', e.created_at, 'action', e.action, 'detail', e.detail, 'product', e.product_name,
          'by', (select coalesce(nullif(full_name, ''), email) from public.profiles where id = e.actor)) as j
        from public.ai_photo_link_events e where v_product is null or e.product_id = v_product order by e.id desc limit 30) x), '[]'::jsonb)));
end;
$$;

create or replace function public.ai_photo_link_image(p_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return (select jsonb_build_object('id', l.id, 'mime', l.mime, 'data', l.data) from public.ai_photo_links l where l.id = p_id);
end;
$$;

-- What the agent compares a new customer photo with: approved references only, with the size or colour they show.
create or replace function public.ai_photo_links_for(p_product_ids uuid[])
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public._ai_can_read();
  return coalesce((
    select jsonb_agg(jsonb_build_object('product_id', l.product_id, 'mime', l.mime, 'data', l.data, 'description', l.description,
        'variant_id', l.variant_id, 'variant', (select title from public.product_variants where id = l.variant_id), 'notes', l.notes)
      order by l.product_id, l.created_at desc)
    from (select l.*, row_number() over (partition by l.product_id order by l.created_at desc) as n
          from public.ai_photo_links l where l.status = 'APPROVED' and l.product_id = any (coalesce(p_product_ids, '{}'::uuid[]))) l
    where l.n <= 3), '[]'::jsonb);
end;
$$;

-- The catalog's list of products that have a taught photo: approved ones only. Patched in place.
do $$
declare
  d text := replace(pg_get_functiondef('public.ai_catalog_brief(integer)'::regprocedure), E'\r', '');
  v_at text := 'where l.product_id = p.id and l.description is not null order by';
begin
  if d !~ 'l\.status = ''APPROVED''' then
    if position(v_at in d) = 0 then
      raise notice 'ai_catalog_brief: the taught-photo line was not found; a draft photo''s description may still help find its product';
    else
      execute replace(d, v_at, 'where l.product_id = p.id and l.description is not null and l.status = ''APPROVED'' order by');
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------- Train This Message
create or replace function public._ai_example_categories()
returns text[]
language sql
immutable
set search_path = public, pg_temp
as $$
  select array['PRODUCT', 'PRICE', 'AVAILABILITY', 'DELIVERY', 'PAYMENT', 'RETURNS', 'ORDER', 'SERVICE', 'OTHER']
$$;

-- Saves a trained message. A manager chooses Draft or Approved; anyone else who answers chats suggests it.
create or replace function public.ai_train_message(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_customer text := btrim(coalesce(p ->> 'customer_text', ''));
  v_reply text := btrim(coalesce(p ->> 'reply_text', ''));
  v_explanation text := nullif(btrim(left(coalesce(p ->> 'explanation', ''), 1000)), '');
  v_category text := upper(nullif(btrim(coalesce(p ->> 'category', '')), ''));
  v_manager boolean := public.has_permission('inbox.manage');
  v_conv uuid := nullif(p ->> 'conversation_id', '')::uuid;
  v_question uuid := nullif(p ->> 'question_message_id', '')::uuid;
  v_answer uuid := nullif(p ->> 'answer_message_id', '')::uuid;
  v_status text := case when upper(coalesce(p ->> 'status', 'APPROVED')) = 'DRAFT' then 'DRAFT' else 'APPROVED' end;
  r public.ai_examples;
begin
  if not v_manager then
    perform public.require_permission('inbox.reply');
    if v_id is not null then
      perform public.require_permission('inbox.manage');
    end if;
    v_status := case when v_status = 'DRAFT' then 'DRAFT' else 'SUGGESTED' end;
  end if;
  if length(v_customer) = 0 or length(v_reply) = 0 then
    raise exception 'VALIDATION: choose what the customer asked and write the right answer' using errcode = '22023';
  end if;
  if length(v_customer) > 1000 or length(v_reply) > 2000 then
    raise exception 'VALIDATION: keep the customer message under 1,000 and the answer under 2,000 characters' using errcode = '22023';
  end if;
  if v_category is not null and not (v_category = any (public._ai_example_categories())) then
    v_category := 'OTHER';
  end if;
  if v_conv is not null and not exists (select 1 from public.inbox_conversations where id = v_conv) then
    raise exception 'NOT_FOUND: conversation not found' using errcode = 'P0002';
  end if;
  if (v_question is not null and not exists (select 1 from public.inbox_messages where id = v_question and conversation_id = v_conv and direction = 'IN'))
     or (v_answer is not null and not exists (select 1 from public.inbox_messages where id = v_answer and conversation_id = v_conv and direction = 'OUT')) then
    raise exception 'VALIDATION: pick a customer message and a reply from this conversation' using errcode = '22023';
  end if;
  if v_status = 'APPROVED' and (select count(*) from public.ai_examples where status = 'APPROVED' and id is distinct from v_id) >= 500 then
    raise exception 'VALIDATION: at most 500 approved answers; delete some first' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.ai_examples (customer_text, reply_text, note, explanation, category, enabled, status, source, conversation_id, question_message_id,
      answer_message_id, created_by, approved_by, approved_at)
    values (v_customer, v_reply, left(v_explanation, 300), v_explanation, v_category, v_status = 'APPROVED', v_status, 'CHAT', v_conv, v_question, v_answer,
      auth.uid(), case when v_status = 'APPROVED' then auth.uid() end, case when v_status = 'APPROVED' then now() end)
    returning * into r;
  else
    update public.ai_examples set customer_text = v_customer, reply_text = v_reply, note = left(v_explanation, 300), explanation = v_explanation, category = v_category,
      status = v_status, enabled = v_status = 'APPROVED',
      approved_by = case when v_status = 'APPROVED' then coalesce(approved_by, auth.uid()) end,
      approved_at = case when v_status = 'APPROVED' then coalesce(approved_at, now()) end, updated_at = now()
    where id = v_id returning * into r;
    if r.id is null then
      raise exception 'NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;
  return jsonb_build_object('id', r.id, 'status', r.status, 'category', r.category,
    'published', exists (select 1 from jsonb_array_elements(coalesce((public._ai_training_published()).snapshot -> 'examples', '[]'::jsonb)) e where e ->> 'id' = r.id::text));
end;
$$;

-- The list of answers also says the category, the explanation and whether each is in the published training.
-- Patched in place, so its other fields stay.
do $$
declare
  d text := replace(pg_get_functiondef('public.ai_examples_list()'::regprocedure), E'\r', '');
  v_at text := '''created_by_name'', (select full_name from public.profiles where id = e.created_by),';
begin
  if d !~ '''published''' then
    if position(v_at in d) = 0 then
      raise notice 'ai_examples_list: its shape is not the one this file expects; the list shows no category or published mark';
    else
      execute replace(d, v_at, v_at || chr(10) ||
        '      ''category'', e.category, ''explanation'', e.explanation,' || chr(10) ||
        '      ''published'', exists (select 1 from jsonb_array_elements(coalesce((public._ai_training_published()).snapshot -> ''examples'', ''[]''::jsonb)) x' || chr(10) ||
        '                            where x ->> ''id'' = e.id::text and x ->> ''reply'' = e.reply_text),');
    end if;
  end if;
end $$;

revoke all on function public._ai_photo_link_json(public.ai_photo_links), public._ai_example_categories() from public, anon, authenticated;
revoke all on function public.ai_photo_link_save(jsonb), public.ai_photo_link_update(uuid, jsonb), public.ai_photo_link_delete(uuid),
  public.ai_photo_links_list(jsonb), public.ai_photo_link_image(uuid), public.ai_train_message(jsonb) from public, anon;
grant execute on function public.ai_photo_link_save(jsonb), public.ai_photo_link_update(uuid, jsonb), public.ai_photo_link_delete(uuid),
  public.ai_photo_links_list(jsonb), public.ai_photo_link_image(uuid), public.ai_train_message(jsonb) to authenticated, service_role;
revoke all on function public.ai_photo_unidentified(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ai_photo_unidentified(uuid, uuid) to service_role;

select public._tenancy_own_functions();
