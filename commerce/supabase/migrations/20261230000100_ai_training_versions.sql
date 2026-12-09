-- =============================================================================
-- SQL 12. AI training versions: draft, test, publish, restore. Safe to run again; run after SQL 11
-- (20261229000100_ai_inbox_reliability.sql).
--
-- What the owner teaches the AI sales agent (how it behaves, the business's answers, the approved answers, the
-- documents and the product map) is a DRAFT while it is being edited. Customers are answered from the PUBLISHED
-- version only, a complete copy taken when the owner publishes. Every version is kept: it can be opened, compared,
-- tested and restored (a restore makes a new version from the old one; nothing is deleted).
--
--   1. ai_settings.config: how the agent behaves (personality, tone, reply length, sales style, recommendations,
--      order rules, customer rules, things never to say, the business's own instructions).
--   2. ai_training_versions and ai_training_audit.
--   3. Customers get the published version: _ai_settings(), the approved answers, the documents and the product map
--      are read from it whenever the server answers a customer. People in the admin (and the test chat) read the draft.
--   4. Every store that already has the assistant set up gets "Version 1 · Initial training", published, made from
--      what it has now, so nothing changes for its customers when this runs. A store that turns the assistant on
--      later gets its Version 1 at that moment.
--   5. Training examples: Draft / Approved (Published is "in the published version"), a category and an explanation.
-- =============================================================================

-- ---------------------------------------------------------------- 1. how the agent behaves
alter table public.ai_settings add column if not exists config jsonb not null default '{}'::jsonb;
comment on column public.ai_settings.config is
  'How the AI sales agent behaves: personality, tone, reply_length, sales_style, recommend, order_rules, customer_rules, never_say, instructions.';

-- ---------------------------------------------------------------- 5. training examples
alter table public.ai_examples add column if not exists category text check (category is null or length(category) <= 60);
alter table public.ai_examples add column if not exists explanation text check (explanation is null or length(explanation) <= 1000);
alter table public.ai_examples drop constraint if exists ai_examples_status_check;
alter table public.ai_examples add constraint ai_examples_status_check check (status in ('APPROVED', 'SUGGESTED', 'DRAFT'));

-- ---------------------------------------------------------------- 2. the versions
create table if not exists public.ai_training_versions (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  number integer not null check (number >= 1),
  name text not null check (length(btrim(name)) between 1 and 120),
  note text check (length(note) <= 1000),
  -- DRAFT: saved, never live. PUBLISHED: the one customers are answered from. ARCHIVED: was published before.
  status text not null default 'DRAFT' check (status in ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  -- The whole training at that moment: settings (with config), examples, documents, product_map.
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  -- What changed against the version before it (counts and the names of the settings that changed).
  changes jsonb not null default '{}'::jsonb,
  -- The version this one was made from (a restore, or "new version from this one").
  based_on uuid references public.ai_training_versions(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  published_by uuid references public.profiles(id) on delete set null,
  published_at timestamptz,
  unique (merchant_id, number)
);
create unique index if not exists ai_training_versions_one_published on public.ai_training_versions (merchant_id) where status = 'PUBLISHED';
create index if not exists ai_training_versions_recent_idx on public.ai_training_versions (merchant_id, number desc);

create table if not exists public.ai_training_audit (
  id bigint generated always as identity primary key,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  version_id uuid references public.ai_training_versions(id) on delete set null,
  version_number integer,
  action text not null check (action in ('SAVED', 'PUBLISHED', 'RESTORED', 'RENAMED', 'AUTOSAVED', 'INITIAL')),
  detail text check (length(detail) <= 500),
  actor uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists ai_training_audit_recent_idx on public.ai_training_audit (merchant_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['ai_training_versions', 'ai_training_audit'] loop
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

-- ---------------------------------------------------------------- the draft as one document
-- Everything that is training, as it stands in the tables people edit. p_merchant is given only where no store is
-- signed in (this file's own first versions, the turn-on trigger).
create or replace function public._ai_training_working(p_merchant uuid default null)
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  with m as (select coalesce(p_merchant, public.current_merchant_id()) as id),
  s as (select st.* from public.ai_settings st, m where st.merchant_id = m.id limit 1)
  select jsonb_build_object(
    'settings', coalesce((select jsonb_build_object(
      'reply_language', s.reply_language, 'can_take_orders', s.can_take_orders, 'can_track_orders', s.can_track_orders,
      'can_change_orders', s.can_change_orders, 'order_after', s.order_after, 'shop_notes', coalesce(s.shop_notes, ''),
      'handover_notes', coalesce(s.handover_notes, ''), 'handoff_message', s.handoff_message, 'greeting', s.greeting,
      'products', s.products, 'knowledge', coalesce(s.knowledge, '{}'::jsonb),
      'preorder_products', to_jsonb(coalesce(s.preorder_products, '{}'::uuid[])), 'config', coalesce(s.config, '{}'::jsonb)) from s), '{}'::jsonb),
    'examples', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'customer', e.customer_text, 'reply', e.reply_text, 'note', e.note,
        'category', e.category, 'explanation', e.explanation, 'source', e.source, 'created_at', e.created_at) order by e.created_at, e.id)
      from public.ai_examples e, m where e.merchant_id = m.id and e.enabled and e.status = 'APPROVED'), '[]'::jsonb),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'body', d.body, 'file_name', d.file_name, 'mime', d.mime)
        order by d.created_at, d.id)
      from public.ai_knowledge_docs d, m where d.merchant_id = m.id and d.enabled), '[]'::jsonb),
    'product_map', coalesce((select pm.groups from public.ai_product_map pm, m where pm.merchant_id = m.id limit 1), '[]'::jsonb))
$$;

-- The version customers are answered from (null before a store's first one).
create or replace function public._ai_training_published()
returns public.ai_training_versions
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select v.* from public.ai_training_versions v where v.merchant_id = public.current_merchant_id() and v.status = 'PUBLISHED' limit 1
$$;

-- What changed from one snapshot to another, in counts (the page compares two versions line by line itself).
create or replace function public._ai_training_diff(a jsonb, b jsonb)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  with keys as (
    select k from (select jsonb_object_keys(coalesce(a -> 'settings', '{}'::jsonb)) as k
                   union select jsonb_object_keys(coalesce(b -> 'settings', '{}'::jsonb))) x
    where k not in ('config', 'knowledge') and (a -> 'settings' -> k) is distinct from (b -> 'settings' -> k)
    union all
    select 'config.' || k from (select jsonb_object_keys(coalesce(a -> 'settings' -> 'config', '{}'::jsonb)) as k
                                union select jsonb_object_keys(coalesce(b -> 'settings' -> 'config', '{}'::jsonb))) x
    where coalesce(a -> 'settings' -> 'config' ->> k, '') is distinct from coalesce(b -> 'settings' -> 'config' ->> k, '')
    union all
    select 'knowledge.' || k from (select jsonb_object_keys(coalesce(a -> 'settings' -> 'knowledge', '{}'::jsonb)) as k
                                   union select jsonb_object_keys(coalesce(b -> 'settings' -> 'knowledge', '{}'::jsonb))) x
    where (a -> 'settings' -> 'knowledge' -> k) is distinct from (b -> 'settings' -> 'knowledge' -> k)),
  lists as (
    select part,
      (select count(*) from jsonb_array_elements(coalesce(b -> part, '[]'::jsonb)) y
        where not exists (select 1 from jsonb_array_elements(coalesce(a -> part, '[]'::jsonb)) x where x ->> key = y ->> key))::int as added,
      (select count(*) from jsonb_array_elements(coalesce(a -> part, '[]'::jsonb)) x
        where not exists (select 1 from jsonb_array_elements(coalesce(b -> part, '[]'::jsonb)) y where x ->> key = y ->> key))::int as removed,
      (select count(*) from jsonb_array_elements(coalesce(a -> part, '[]'::jsonb)) x
        join jsonb_array_elements(coalesce(b -> part, '[]'::jsonb)) y on x ->> key = y ->> key
        where (x - 'created_at') is distinct from (y - 'created_at'))::int as changed
    from (values ('examples', 'id'), ('documents', 'id'), ('product_map', 'name')) p(part, key))
  select jsonb_build_object(
    'settings', coalesce((select jsonb_agg(k order by k) from keys), '[]'::jsonb),
    'examples', (select jsonb_build_object('added', added, 'removed', removed, 'changed', changed) from lists where part = 'examples'),
    'documents', (select jsonb_build_object('added', added, 'removed', removed, 'changed', changed) from lists where part = 'documents'),
    'product_map', (select jsonb_build_object('added', added, 'removed', removed, 'changed', changed) from lists where part = 'product_map'),
    'total', (select count(*) from keys)::int + (select coalesce(sum(added + removed + changed), 0) from lists)::int)
$$;

-- ---------------------------------------------------------------- 3. customers get the published version
-- The store's assistant settings. When the server answers a customer (system context), the training part comes from
-- the published version; people in the admin read and change the draft.
create or replace function public._ai_settings()
returns public.ai_settings
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  s public.ai_settings;
  v jsonb;
begin
  select * into s from public.ai_settings limit 1;
  if s.id is null then
    s.enabled := false;
    s.channel_ids := '{}';
    s.reply_language := 'AUTO';
    s.can_take_orders := true;
    s.can_track_orders := true;
    s.can_change_orders := true;
    s.order_after := 'PENDING';
    s.pause_minutes := 60;
    s.handoff_message := 'Someone from our team will get back to you as soon as possible.';
    s.config := '{}'::jsonb;
    return s;
  end if;
  if public.is_system_context() then
    select snapshot -> 'settings' into v from public.ai_training_versions
    where merchant_id = s.merchant_id and status = 'PUBLISHED' limit 1;
    if v is not null then
      s.reply_language := coalesce(v ->> 'reply_language', s.reply_language);
      s.can_take_orders := coalesce((v ->> 'can_take_orders')::boolean, s.can_take_orders);
      s.can_track_orders := coalesce((v ->> 'can_track_orders')::boolean, s.can_track_orders);
      s.can_change_orders := coalesce((v ->> 'can_change_orders')::boolean, s.can_change_orders);
      s.order_after := coalesce(v ->> 'order_after', s.order_after);
      s.shop_notes := v ->> 'shop_notes';
      s.handover_notes := v ->> 'handover_notes';
      s.handoff_message := coalesce(v ->> 'handoff_message', s.handoff_message);
      s.greeting := v ->> 'greeting';
      s.products := case when jsonb_typeof(v -> 'products') = 'object' then v -> 'products' end;
      s.knowledge := coalesce(v -> 'knowledge', '{}'::jsonb);
      s.preorder_products := coalesce(array(select x::uuid from jsonb_array_elements_text(coalesce(v -> 'preorder_products', '[]'::jsonb)) x), '{}'::uuid[]);
      s.config := coalesce(v -> 'config', '{}'::jsonb);
    end if;
  end if;
  return s;
end;
$$;

-- The product map's groups: the published ones for customers, the draft for people in the admin.
create or replace function public._ai_map_groups()
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
begin
  if public.is_system_context() then
    select snapshot -> 'product_map' into v from public.ai_training_versions
    where merchant_id = public.current_merchant_id() and status = 'PUBLISHED' limit 1;
    if v is not null then
      return v;
    end if;
  end if;
  select groups into v from public.ai_product_map limit 1;
  return coalesce(v, '[]'::jsonb);
end;
$$;

-- The approved answers and the documents a customer's answer may use: from the published version.
create or replace function public._ai_training_overlay(p_context jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_training_versions;
begin
  if not public.is_system_context() then
    return p_context;
  end if;
  v := public._ai_training_published();
  if v.id is null then
    return p_context;
  end if;
  return p_context || jsonb_build_object(
    'examples', coalesce((select jsonb_agg(jsonb_build_object('id', e ->> 'id', 'customer', e ->> 'customer', 'reply', e ->> 'reply', 'note', e ->> 'note')
        order by e ->> 'created_at' desc)
      from (select value as e from jsonb_array_elements(coalesce(v.snapshot -> 'examples', '[]'::jsonb)) limit 500) x), '[]'::jsonb),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d ->> 'id', 'title', d ->> 'title', 'body', d ->> 'body'))
      from jsonb_array_elements(coalesce(v.snapshot -> 'documents', '[]'::jsonb)) d), '[]'::jsonb),
    'training', jsonb_build_object('version_id', v.id, 'number', v.number, 'name', v.name));
end;
$$;

-- The approved answers as rows (for functions that read them like the table): published for customers, the draft
-- for people in the admin.
create or replace function public._ai_training_examples(p_limit integer default 500)
returns table (id uuid, customer_text text, reply_text text, note text, created_at timestamptz)
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_training_versions;
begin
  if public.is_system_context() then
    v := public._ai_training_published();
  end if;
  if v.id is not null then
    return query
      select (e ->> 'id')::uuid, e ->> 'customer', e ->> 'reply', e ->> 'note', (e ->> 'created_at')::timestamptz
      from jsonb_array_elements(coalesce(v.snapshot -> 'examples', '[]'::jsonb)) e
      order by (e ->> 'created_at')::timestamptz desc limit greatest(coalesce(p_limit, 500), 1);
  else
    return query
      select x.id, x.customer_text, x.reply_text, x.note, x.created_at from public.ai_examples x
      where x.enabled and x.status = 'APPROVED' order by x.created_at desc limit greatest(coalesce(p_limit, 500), 1);
  end if;
end;
$$;

-- _ai_context, _ai_comment_context, the product map's brief list and its matching: patched in place, so whatever
-- the earlier files made of them stays.
do $$
declare
  f text;
  d text;
begin
  -- The chat's facts: the published answers and documents, and how the agent behaves.
  select pg_get_functiondef('public._ai_context(uuid)'::regprocedure) into d;
  if d !~ '_ai_training_overlay' then
    d := replace(d, 'return jsonb_build_object(' || chr(10) || '    ''conversation''', 'return public._ai_training_overlay(jsonb_build_object(' || chr(10) || '    ''conversation''');
    d := regexp_replace(d, '\)\s*;\s*end;\s*\$function\$\s*$', '));' || chr(10) || 'end;' || chr(10) || '$function$');
    if d !~ '_ai_training_overlay' then
      raise exception 'SQL 12: _ai_context is not the shape this file expects; nothing was changed';
    end if;
    execute d;
  end if;
  select pg_get_functiondef('public._ai_context(uuid)'::regprocedure) into d;
  if d !~ '''config''' then
    d := replace(d, '''setup'', coalesce(s.knowledge, ''{}''::jsonb)', '''setup'', coalesce(s.knowledge, ''{}''::jsonb), ''config'', coalesce(s.config, ''{}''::jsonb)');
    execute d;
  end if;
  -- The product map.
  select pg_get_functiondef('public._ai_product_map_brief()'::regprocedure) into d;
  if d !~ '_ai_map_groups' then
    d := replace(d, 'from public.ai_product_map m, jsonb_array_elements(m.groups)', 'from (select public._ai_map_groups() as groups) m, jsonb_array_elements(m.groups)');
    execute d;
  end if;
  select pg_get_functiondef('public._ai_product_map_match(text)'::regprocedure) into d;
  if d !~ '_ai_map_groups' then
    d := replace(d, 'select groups into v_groups from public.ai_product_map limit 1;', 'v_groups := public._ai_map_groups();');
    execute d;
  end if;
  -- Comment replies read the approved answers too.
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '_ai_comment_context' loop
    execute format('select pg_get_functiondef(%L::regprocedure)', f) into d;
    if d !~ '_ai_training_examples' then
      d := regexp_replace(d, 'from \(select \* from public\.ai_examples where enabled and status = ''APPROVED'' order by created_at desc limit (\d+)\) e',
        'from public._ai_training_examples(\1) e');
      execute d;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- making versions
create or replace function public._ai_training_audit(p_version public.ai_training_versions, p_action text, p_detail text default null, p_actor uuid default auth.uid())
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.ai_training_audit (merchant_id, version_id, version_number, action, detail, actor)
  values (p_version.merchant_id, p_version.id, p_version.number, p_action, left(p_detail, 500), p_actor)
$$;

-- A new version row from a snapshot (the store's numbers run 1, 2, 3 … with no gaps reused).
create or replace function public._ai_training_insert(p_merchant uuid, p_snapshot jsonb, p_name text, p_note text, p_status text,
  p_based_on uuid default null, p_actor uuid default auth.uid())
returns public.ai_training_versions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_training_versions;
  v_prev jsonb;
  v_number integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('ai_training:' || p_merchant::text, 0));
  select coalesce(max(number), 0) + 1 into v_number from public.ai_training_versions where merchant_id = p_merchant;
  select snapshot into v_prev from public.ai_training_versions where merchant_id = p_merchant order by number desc limit 1;
  if p_status = 'PUBLISHED' then
    update public.ai_training_versions set status = 'ARCHIVED' where merchant_id = p_merchant and status = 'PUBLISHED';
  end if;
  insert into public.ai_training_versions (merchant_id, number, name, note, status, snapshot, changes, based_on, created_by, published_by, published_at)
  values (p_merchant, v_number, left(coalesce(nullif(btrim(p_name), ''), 'Version ' || v_number), 120), nullif(left(btrim(coalesce(p_note, '')), 1000), ''),
    p_status, p_snapshot, case when v_prev is null then '{}'::jsonb else public._ai_training_diff(v_prev, p_snapshot) end, p_based_on, p_actor,
    case when p_status = 'PUBLISHED' then p_actor end, case when p_status = 'PUBLISHED' then clock_timestamp() end)
  returning * into v;
  return v;
end;
$$;

-- Puts a version's training back into the tables people edit (the draft). Approved answers and documents the
-- version does not have leave the draft (they stay in the versions that had them); products that no longer exist
-- leave the product map.
create or replace function public._ai_training_load(p_snapshot jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  st jsonb := coalesce(p_snapshot -> 'settings', '{}'::jsonb);
  v_groups jsonb;
begin
  insert into public.ai_settings (merchant_id) values (v_merchant) on conflict (merchant_id) do nothing;
  update public.ai_settings set
    reply_language = coalesce(st ->> 'reply_language', reply_language),
    can_take_orders = coalesce((st ->> 'can_take_orders')::boolean, can_take_orders),
    can_track_orders = coalesce((st ->> 'can_track_orders')::boolean, can_track_orders),
    can_change_orders = coalesce((st ->> 'can_change_orders')::boolean, can_change_orders),
    order_after = coalesce(st ->> 'order_after', order_after),
    shop_notes = st ->> 'shop_notes',
    handover_notes = st ->> 'handover_notes',
    handoff_message = coalesce(st ->> 'handoff_message', handoff_message),
    greeting = st ->> 'greeting',
    products = case when jsonb_typeof(st -> 'products') = 'object' then st -> 'products' end,
    knowledge = coalesce(st -> 'knowledge', '{}'::jsonb),
    preorder_products = coalesce(array(select p.id from jsonb_array_elements_text(coalesce(st -> 'preorder_products', '[]'::jsonb)) x
                                       join public.products p on p.id::text = x), '{}'::uuid[]),
    config = coalesce(st -> 'config', '{}'::jsonb),
    updated_by = auth.uid(), updated_at = now()
  where merchant_id = v_merchant;

  -- Approved answers.
  delete from public.ai_examples e where e.merchant_id = v_merchant and e.status = 'APPROVED'
    and not exists (select 1 from jsonb_array_elements(coalesce(p_snapshot -> 'examples', '[]'::jsonb)) x where x ->> 'id' = e.id::text);
  insert into public.ai_examples (id, merchant_id, customer_text, reply_text, note, category, explanation, source, status, enabled, created_by, created_at, approved_by, approved_at)
  select (x ->> 'id')::uuid, v_merchant, x ->> 'customer', x ->> 'reply', x ->> 'note', x ->> 'category', x ->> 'explanation',
    coalesce(nullif(x ->> 'source', ''), 'MANUAL'), 'APPROVED', true, auth.uid(), coalesce((x ->> 'created_at')::timestamptz, now()), auth.uid(), now()
  from jsonb_array_elements(coalesce(p_snapshot -> 'examples', '[]'::jsonb)) x
  on conflict (id) do update set customer_text = excluded.customer_text, reply_text = excluded.reply_text, note = excluded.note,
    category = excluded.category, explanation = excluded.explanation, status = 'APPROVED', enabled = true, updated_at = now()
  where public.ai_examples.merchant_id = v_merchant;

  -- Documents: the ones in the version are on, the others are switched off (not deleted: a file is kept).
  update public.ai_knowledge_docs d set enabled = false, updated_at = now() where d.merchant_id = v_merchant and d.enabled
    and not exists (select 1 from jsonb_array_elements(coalesce(p_snapshot -> 'documents', '[]'::jsonb)) x where x ->> 'id' = d.id::text);
  insert into public.ai_knowledge_docs (id, merchant_id, title, body, file_name, mime, enabled, created_by, updated_by)
  select (x ->> 'id')::uuid, v_merchant, x ->> 'title', x ->> 'body', x ->> 'file_name', x ->> 'mime', true, auth.uid(), auth.uid()
  from jsonb_array_elements(coalesce(p_snapshot -> 'documents', '[]'::jsonb)) x
  on conflict (id) do update set title = excluded.title, body = excluded.body, enabled = true, updated_by = excluded.updated_by, updated_at = now()
  where public.ai_knowledge_docs.merchant_id = v_merchant;

  -- The product map, without products that are gone.
  select coalesce(jsonb_agg(jsonb_build_object('name', g ->> 'name', 'words', coalesce(g -> 'words', '[]'::jsonb),
    'product_ids', coalesce((select jsonb_agg(p.id) from jsonb_array_elements_text(coalesce(g -> 'product_ids', '[]'::jsonb)) x
                             join public.products p on p.id::text = x), '[]'::jsonb)) order by n), '[]'::jsonb)
  into v_groups from jsonb_array_elements(coalesce(p_snapshot -> 'product_map', '[]'::jsonb)) with ordinality y(g, n);
  insert into public.ai_product_map (merchant_id, groups, updated_by) values (v_merchant, v_groups, auth.uid())
  on conflict (merchant_id) do update set groups = excluded.groups, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

-- ---------------------------------------------------------------- what the page shows
create or replace function public.ai_training_view()
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_pub public.ai_training_versions;
  v_work jsonb;
  v_latest jsonb;
begin
  perform public.require_permission('inbox.view');
  v_pub := public._ai_training_published();
  v_work := public._ai_training_working();
  select snapshot into v_latest from public.ai_training_versions where merchant_id = v_merchant order by number desc limit 1;
  return jsonb_build_object(
    'can_manage', public.has_permission('inbox.manage'),
    'config', coalesce(v_work -> 'settings' -> 'config', '{}'::jsonb),
    'published', case when v_pub.id is not null then jsonb_build_object('id', v_pub.id, 'number', v_pub.number, 'name', v_pub.name, 'published_at', v_pub.published_at,
      'published_by_name', (select full_name from public.profiles where id = v_pub.published_by)) end,
    -- What the draft has that the published version does not (nothing published yet: everything is new).
    'unpublished', case when v_pub.id is null then null else public._ai_training_diff(v_pub.snapshot, v_work) end,
    -- Whether the draft was changed since the latest saved version.
    'unsaved', v_latest is null or (public._ai_training_diff(v_latest, v_work) ->> 'total')::int > 0,
    'counts', jsonb_build_object('examples', jsonb_array_length(v_work -> 'examples'), 'documents', jsonb_array_length(v_work -> 'documents'),
      'groups', jsonb_array_length(v_work -> 'product_map')),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'number', v.number, 'name', v.name, 'note', v.note, 'status', v.status,
        'changes', v.changes, 'based_on_number', (select b.number from public.ai_training_versions b where b.id = v.based_on),
        'created_at', v.created_at, 'created_by_name', (select full_name from public.profiles where id = v.created_by),
        'published_at', v.published_at, 'published_by_name', (select full_name from public.profiles where id = v.published_by),
        'counts', jsonb_build_object('examples', jsonb_array_length(coalesce(v.snapshot -> 'examples', '[]'::jsonb)),
          'documents', jsonb_array_length(coalesce(v.snapshot -> 'documents', '[]'::jsonb)),
          'groups', jsonb_array_length(coalesce(v.snapshot -> 'product_map', '[]'::jsonb)))) order by v.number desc)
      from public.ai_training_versions v where v.merchant_id = v_merchant), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'version_number', a.version_number, 'detail', a.detail, 'at', a.created_at,
        'by_name', (select full_name from public.profiles where id = a.actor)) order by a.created_at desc)
      from (select * from public.ai_training_audit where merchant_id = v_merchant order by created_at desc limit 50) a), '[]'::jsonb));
end;
$$;

-- One version's whole training ('draft' = what is being edited now, 'published' = the live one), to open, compare or test.
create or replace function public.ai_training_get(p_version text)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_training_versions;
begin
  perform public.require_permission('inbox.view');
  if lower(coalesce(p_version, '')) = 'draft' then
    return jsonb_build_object('id', 'draft', 'number', null, 'name', 'Draft', 'status', 'DRAFT', 'snapshot', public._ai_training_working());
  end if;
  if lower(coalesce(p_version, '')) = 'published' then
    v := public._ai_training_published();
  else
    select * into v from public.ai_training_versions where id = p_version::uuid and merchant_id = public.current_merchant_id();
  end if;
  if v.id is null then
    raise exception 'NOT_FOUND: that version does not exist' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', v.id, 'number', v.number, 'name', v.name, 'note', v.note, 'status', v.status, 'created_at', v.created_at,
    'published_at', v.published_at, 'snapshot', v.snapshot);
end;
$$;

-- Save the draft as a version (not live).
create or replace function public.ai_training_save(p_name text default null, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_training_versions;
begin
  perform public.require_permission('inbox.manage');
  v := public._ai_training_insert(public.current_merchant_id(), public._ai_training_working(), p_name, p_note, 'DRAFT');
  perform public._ai_training_audit(v, 'SAVED', v.name);
  return public.ai_training_view() || jsonb_build_object('saved', v.id);
end;
$$;

-- Publish. With no version given: the draft as it stands becomes a new version and goes live. With a version: that
-- version goes live and becomes the draft too (what was being edited is saved as a version first, so nothing is lost).
create or replace function public.ai_training_publish(p_version uuid default null, p_name text default null, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v public.ai_training_versions;
  v_latest jsonb;
  v_work jsonb := public._ai_training_working();
  v_auto public.ai_training_versions;
begin
  perform public.require_permission('inbox.manage');
  perform pg_advisory_xact_lock(hashtextextended('ai_training:' || v_merchant::text, 0));
  if p_version is null then
    -- The latest saved version is the draft exactly: publish that one, do not make a twin.
    select * into v from public.ai_training_versions where merchant_id = v_merchant order by number desc limit 1;
    if v.id is not null and v.status = 'DRAFT' and (public._ai_training_diff(v.snapshot, v_work) ->> 'total')::int = 0 then
      update public.ai_training_versions set status = 'ARCHIVED' where merchant_id = v_merchant and status = 'PUBLISHED';
      update public.ai_training_versions set status = 'PUBLISHED', published_by = auth.uid(), published_at = clock_timestamp(),
        name = coalesce(nullif(btrim(p_name), ''), name), note = coalesce(nullif(btrim(p_note), ''), note)
      where id = v.id returning * into v;
    else
      v := public._ai_training_insert(v_merchant, v_work, p_name, p_note, 'PUBLISHED');
    end if;
  else
    select * into v from public.ai_training_versions where id = p_version and merchant_id = v_merchant;
    if v.id is null then
      raise exception 'NOT_FOUND: that version does not exist' using errcode = 'P0002';
    end if;
    if v.status <> 'PUBLISHED' then
      select snapshot into v_latest from public.ai_training_versions where merchant_id = v_merchant order by number desc limit 1;
      if (public._ai_training_diff(v.snapshot, v_work) ->> 'total')::int > 0 and (public._ai_training_diff(v_latest, v_work) ->> 'total')::int > 0 then
        v_auto := public._ai_training_insert(v_merchant, v_work, 'Draft kept before publishing Version ' || v.number, null, 'DRAFT');
        perform public._ai_training_audit(v_auto, 'AUTOSAVED', 'The draft, kept before Version ' || v.number || ' was published');
      end if;
      update public.ai_training_versions set status = 'ARCHIVED' where merchant_id = v_merchant and status = 'PUBLISHED';
      update public.ai_training_versions set status = 'PUBLISHED', published_by = auth.uid(), published_at = clock_timestamp() where id = v.id returning * into v;
      perform public._ai_training_load(v.snapshot);
    end if;
  end if;
  perform public._ai_training_audit(v, 'PUBLISHED', v.name);
  return public.ai_training_view() || jsonb_build_object('saved', v.id);
end;
$$;

-- Restore an older version, or start a new one from any version: a NEW version (a draft) is made from it and becomes
-- what is being edited. The newer versions stay, and what was being edited is saved as a version first.
create or replace function public.ai_training_restore(p_version uuid, p_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_from public.ai_training_versions;
  v public.ai_training_versions;
  v_latest jsonb;
  v_work jsonb := public._ai_training_working();
  v_auto public.ai_training_versions;
begin
  perform public.require_permission('inbox.manage');
  perform pg_advisory_xact_lock(hashtextextended('ai_training:' || v_merchant::text, 0));
  select * into v_from from public.ai_training_versions where id = p_version and merchant_id = v_merchant;
  if v_from.id is null then
    raise exception 'NOT_FOUND: that version does not exist' using errcode = 'P0002';
  end if;
  select snapshot into v_latest from public.ai_training_versions where merchant_id = v_merchant order by number desc limit 1;
  if (public._ai_training_diff(v_latest, v_work) ->> 'total')::int > 0 then
    v_auto := public._ai_training_insert(v_merchant, v_work, 'Draft kept before restoring Version ' || v_from.number, null, 'DRAFT');
    perform public._ai_training_audit(v_auto, 'AUTOSAVED', 'The draft, kept before Version ' || v_from.number || ' was restored');
  end if;
  v := public._ai_training_insert(v_merchant, v_from.snapshot, coalesce(nullif(btrim(p_name), ''), 'Restored from Version ' || v_from.number), null, 'DRAFT', v_from.id);
  perform public._ai_training_load(v.snapshot);
  -- What the tables now hold is the version's truth (a product that is gone has left its map).
  update public.ai_training_versions set snapshot = public._ai_training_working() where id = v.id returning * into v;
  perform public._ai_training_audit(v, 'RESTORED', 'From Version ' || v_from.number || ' · ' || v_from.name);
  return public.ai_training_view() || jsonb_build_object('saved', v.id);
end;
$$;

create or replace function public.ai_training_rename(p_version uuid, p_name text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_training_versions;
begin
  perform public.require_permission('inbox.manage');
  if length(btrim(coalesce(p_name, ''))) not between 1 and 120 then
    raise exception 'VALIDATION: a version needs a name of up to 120 characters' using errcode = '22023';
  end if;
  update public.ai_training_versions set name = btrim(p_name), note = nullif(left(btrim(coalesce(p_note, '')), 1000), '')
  where id = p_version and merchant_id = public.current_merchant_id() returning * into v;
  if v.id is null then
    raise exception 'NOT_FOUND: that version does not exist' using errcode = 'P0002';
  end if;
  perform public._ai_training_audit(v, 'RENAMED', v.name);
  return public.ai_training_view();
end;
$$;

-- How the agent behaves (part of the draft).
create or replace function public.ai_training_config_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_out jsonb := '{}'::jsonb;
  k text;
  v_text text;
  v_max integer;
begin
  perform public.require_permission('inbox.manage');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION: nothing to save' using errcode = '22023';
  end if;
  if p ? 'tone' and coalesce(p ->> 'tone', '') not in ('', 'FRIENDLY', 'PROFESSIONAL', 'PLAYFUL', 'FORMAL') then
    raise exception 'VALIDATION: unknown reply tone' using errcode = '22023';
  end if;
  if p ? 'reply_length' and coalesce(p ->> 'reply_length', '') not in ('', 'SHORT', 'BALANCED', 'DETAILED') then
    raise exception 'VALIDATION: unknown reply length' using errcode = '22023';
  end if;
  if p ? 'sales_style' and coalesce(p ->> 'sales_style', '') not in ('', 'SOFT', 'BALANCED', 'ACTIVE') then
    raise exception 'VALIDATION: unknown sales behaviour' using errcode = '22023';
  end if;
  if p ? 'recommend' and coalesce(p ->> 'recommend', '') not in ('', 'WHEN_ASKED', 'SUGGEST', 'UPSELL') then
    raise exception 'VALIDATION: unknown recommendation behaviour' using errcode = '22023';
  end if;
  foreach k in array array['tone', 'reply_length', 'sales_style', 'recommend', 'personality', 'order_rules', 'customer_rules', 'never_say', 'instructions'] loop
    if p ? k then
      v_text := btrim(coalesce(p ->> k, ''));
      v_max := case k when 'personality' then 300 when 'instructions' then 2000 when 'tone' then 20 when 'reply_length' then 20
        when 'sales_style' then 20 when 'recommend' then 20 else 1000 end;
      if length(v_text) > v_max then
        raise exception 'VALIDATION: "%" can be up to % characters', replace(k, '_', ' '), v_max using errcode = '22023';
      end if;
      if v_text <> '' then
        v_out := v_out || jsonb_build_object(k, v_text);
      end if;
    end if;
  end loop;
  insert into public.ai_settings (merchant_id) values (v_merchant) on conflict (merchant_id) do nothing;
  update public.ai_settings s set
    config = (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(coalesce(s.config, '{}'::jsonb)) e where not (p ? e.key)) || v_out,
    updated_by = auth.uid(), updated_at = now()
  where s.merchant_id = v_merchant;
  return public.ai_training_view();
end;
$$;

-- ---------------------------------------------------------------- 4. the first version
-- A store that turns the assistant on without a published version gets one from what it has, so its later edits
-- are drafts from the first customer on.
create or replace function public._ai_training_first()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.ai_training_versions;
begin
  if new.enabled and not exists (select 1 from public.ai_training_versions where merchant_id = new.merchant_id and status = 'PUBLISHED') then
    v := public._ai_training_insert(new.merchant_id, public._ai_training_working(new.merchant_id), 'Initial training', 'Made when the assistant was turned on.', 'PUBLISHED',
      null, new.updated_by);
    perform public._ai_training_audit(v, 'INITIAL', 'The training as it was when the assistant was turned on', new.updated_by);
  end if;
  return null;
end;
$$;

drop trigger if exists ai_settings_first_version on public.ai_settings;
create trigger ai_settings_first_version after insert or update of enabled on public.ai_settings
  for each row when (new.enabled) execute function public._ai_training_first();

-- Stores that have the assistant set up already: Version 1, published, from what they have now.
do $$
declare
  r record;
  v public.ai_training_versions;
begin
  for r in select s.merchant_id, s.updated_by from public.ai_settings s
           where not exists (select 1 from public.ai_training_versions x where x.merchant_id = s.merchant_id) loop
    v := public._ai_training_insert(r.merchant_id, public._ai_training_working(r.merchant_id), 'Initial training', 'What the assistant knew when versions were added.', 'PUBLISHED',
      null, r.updated_by);
    perform public._ai_training_audit(v, 'INITIAL', 'The training as it was when versions were added', r.updated_by);
  end loop;
end $$;

-- A store reset (Super Admin) takes the versions with the rest of the assistant's training.
do $$
declare
  d text := replace(pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure), E'\r', '');
begin
  if d !~ 'ai_training_versions' then
    if position('    delete from public.ai_examples where merchant_id = p_merchant;' in d) = 0 then
      raise notice 'platform_store_reset: the assistant step was not found; training versions are not part of a reset';
    else
      d := replace(d, '    delete from public.ai_examples where merchant_id = p_merchant;',
        '    delete from public.ai_training_audit where merchant_id = p_merchant;' || chr(10) ||
        '    delete from public.ai_training_versions where merchant_id = p_merchant;' || chr(10) ||
        '    delete from public.ai_examples where merchant_id = p_merchant;');
      execute d;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------- who may call what
revoke all on function public._ai_training_working(uuid) from public, anon, authenticated;
revoke all on function public._ai_training_published() from public, anon, authenticated;
revoke all on function public._ai_training_overlay(jsonb) from public, anon, authenticated;
revoke all on function public._ai_training_examples(integer) from public, anon, authenticated;
revoke all on function public._ai_map_groups() from public, anon, authenticated;
revoke all on function public._ai_training_insert(uuid, jsonb, text, text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function public._ai_training_load(jsonb) from public, anon, authenticated;
revoke all on function public._ai_training_audit(public.ai_training_versions, text, text, uuid) from public, anon, authenticated;
revoke all on function public._ai_training_first() from public, anon, authenticated;
revoke all on function public.ai_training_view() from public, anon;
revoke all on function public.ai_training_get(text) from public, anon;
revoke all on function public.ai_training_save(text, text) from public, anon;
revoke all on function public.ai_training_publish(uuid, text, text) from public, anon;
revoke all on function public.ai_training_restore(uuid, text) from public, anon;
revoke all on function public.ai_training_rename(uuid, text, text) from public, anon;
revoke all on function public.ai_training_config_save(jsonb) from public, anon;
grant execute on function public.ai_training_view(), public.ai_training_get(text), public.ai_training_save(text, text),
  public.ai_training_publish(uuid, text, text), public.ai_training_restore(uuid, text), public.ai_training_rename(uuid, text, text),
  public.ai_training_config_save(jsonb) to authenticated, service_role;

select public._tenancy_own_functions();
