-- =============================================================================
-- SQL 59. AI Marketing, Phase 1: the foundation. Safe to run again; run after SQL 58
-- (20261231004600_print_by_invoice.sql). Plan: docs/AI-MARKETING.md.
--
-- From the owner's master prompt of 20 Dec 2026 (an AI marketing team in one dashboard). Phase 1 builds what every
-- later part depends on, and changes nothing for any store until Super Admin turns AI Marketing on for it:
--
--   1. AI Marketing in the feature catalogue (early access: a store sees it only once Super Admin turns it on for
--      that store), its permissions, the role grants, the "AI marketing credits" credit type and the Super Admin
--      module "AI Costs & Limits".
--   2. What AI costs Fullfilio: a price list per model (only prices checked on the providers' own pages are filled
--      in), and one cost record per billable call. Every AI Messaging answer is recorded too, from ai_runs.
--   3. What it costs a store: credit rules per operation (fixed, per unit, or the provider's cost with a markup),
--      held before a job and settled after it, never twice. Charging is off until Super Admin turns it on.
--   4. Budgets (whole platform, plan, store, provider, operation; per day or month) and a kill switch that stops
--      every AI Marketing job at once. Customer chats (AI Messaging) are never stopped by them.
--   5. A job queue: idempotent, a lease per job, retries with backoff, a dead-letter state, queues that can be
--      paused, a cap on jobs running at once, and a Super Admin view.
--   6. The business profile (the owner's answers, the website import, the AI's profile to review, edit, approve and
--      regenerate, every approved version kept) and the brand knowledge base.
-- =============================================================================

-- ---------------------------------------------------------------- 1. feature, permissions, credit type, module
insert into public.features (code, name, description, category, is_core, globally_enabled, release_stage, sort_order)
values ('ai_marketing', 'AI Marketing', 'An AI marketing team: business profile, brand knowledge, content, research and video (early access)',
        'service', false, true, 'BETA', 34)
on conflict (code) do nothing;
-- In every plan once it leaves early access; until then only the stores Super Admin turns it on for.
update public.plans set features = coalesce(features, '{}'::jsonb) || jsonb_build_object('ai_marketing', true)
where not (coalesce(features, '{}'::jsonb) ? 'ai_marketing');

insert into public.permissions (code, module, name) values
  ('ai_marketing.view', 'AI marketing', 'See AI Marketing: the business profile, brand knowledge, jobs and credits'),
  ('ai_marketing.create', 'AI marketing', 'Ask the AI to generate (spends AI marketing credits)'),
  ('ai_marketing.approve', 'AI marketing', 'Approve the business profile and content'),
  ('ai_marketing.publish', 'AI marketing', 'Publish approved content to connected accounts'),
  ('ai_marketing.manage', 'AI marketing', 'Edit the business profile and brand knowledge, import the website, change AI Marketing settings')
on conflict (code) do nothing;

-- Which roles get which (OWNER has every permission already).
create or replace function public._mkt_role_grants()
returns table (role_code text, permission_code text)
language sql
immutable
as $$
  values ('ADMIN', 'ai_marketing.view'), ('ADMIN', 'ai_marketing.create'), ('ADMIN', 'ai_marketing.approve'),
         ('ADMIN', 'ai_marketing.publish'), ('ADMIN', 'ai_marketing.manage'),
         ('MANAGER', 'ai_marketing.view'), ('MANAGER', 'ai_marketing.create'), ('MANAGER', 'ai_marketing.approve'),
         ('MANAGER', 'ai_marketing.publish'),
         ('FINANCE_MANAGER', 'ai_marketing.view'),
         ('VIEWER', 'ai_marketing.view')
$$;

create or replace function public._roles_seed_ai_marketing()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.role_permissions (merchant_id, role_id, permission_id)
  select new.merchant_id, new.id, p.id
  from public._mkt_role_grants() g join public.permissions p on p.code = g.permission_code
  where g.role_code = new.code
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function public._roles_seed_ai_marketing() from public, anon, authenticated;
drop trigger if exists roles_seed_ai_marketing on public.roles;
create trigger roles_seed_ai_marketing after insert on public.roles for each row execute function public._roles_seed_ai_marketing();

-- Existing stores, one at a time (each store's rows under its own context).
do $$
declare m record;
begin
  for m in select id from public.merchants loop
    perform set_config('app.merchant_id', m.id::text, true);
    insert into public.role_permissions (merchant_id, role_id, permission_id)
    select r.merchant_id, r.id, p.id
    from public.roles r
    join public._mkt_role_grants() g on g.role_code = r.code
    join public.permissions p on p.code = g.permission_code
    where r.merchant_id = m.id
    on conflict do nothing;
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

-- The credit type. used_by stays empty while charging is off, so stores' credit lists do not show it (my_credits
-- lists only types that something spends); Super Admin's charging switch fills it in.
insert into public.credit_types (code, name, unit, description, used_by, sort_order)
values ('MARKETING', 'AI marketing credits', 'credit',
        'Spent by AI Marketing (profiles, content, research, video). One credit is worth about Tk 1; each job shows its credits before it starts.',
        null, 5)
on conflict (code) do nothing;

-- Super Admin → AI Costs & Limits.
insert into public.platform_modules (code, name, sort_order, actions) values ('ai_costs', 'AI Costs & Limits', 21, '{view,manage}')
on conflict (code) do nothing;
-- Roles that see credits see AI costs; roles that manage credits manage them.
insert into public.platform_role_permissions (role_id, module, action)
select distinct rp.role_id, 'ai_costs', rp.action
from public.platform_role_permissions rp
where rp.module = 'credits' and rp.action in ('view', 'manage')
on conflict do nothing;

-- ---------------------------------------------------------------- 2. platform tables: prices, rules, budgets
create table if not exists public.ai_price_list (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider ~ '^[A-Z][A-Z0-9_]{1,30}$'),
  -- The model's id as the provider names it (lower case), or * for every model of the provider.
  model text not null check (model ~ '^(\*|[a-z0-9][a-z0-9._:/-]{0,119})$'),
  unit text not null check (unit in ('TOKEN_IN_1M', 'TOKEN_OUT_1M', 'SECOND', 'IMAGE', 'RESULT', 'RUN', 'REQUEST', 'CHAR_1K', 'MINUTE')),
  usd numeric(14, 6) not null check (usd >= 0),
  effective_from timestamptz not null default now(),
  source text check (length(source) <= 300),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique (provider, model, unit, effective_from)
);
comment on table public.ai_price_list is 'What one unit of an AI provider costs Fullfilio, in US dollars, from a date. Super Admin → AI Costs & Limits → Prices.';

create table if not exists public.ai_credit_rules (
  operation text primary key check (operation ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,3}$' and length(operation) <= 60),
  name text not null check (length(name) between 2 and 80),
  mode text not null default 'COST_PLUS' check (mode in ('FIXED', 'PER_UNIT', 'COST_PLUS')),
  -- FIXED: credits per operation.
  credits integer not null default 0 check (credits between 0 and 100000),
  -- PER_UNIT: credits per unit (a second of video, a result, an image …).
  per_unit numeric(12, 4) not null default 0 check (per_unit >= 0),
  unit text check (unit in ('SECOND', 'IMAGE', 'RESULT', 'RUN', 'REQUEST', 'CHAR_1K', 'MINUTE')),
  -- COST_PLUS: credits = the provider's cost in taka × markup (one credit ≈ Tk 1).
  markup numeric(8, 3) not null default 3 check (markup between 0 and 100),
  -- What one operation usually costs the provider, used to hold credits before the real cost is known.
  est_usd numeric(14, 6) not null default 0 check (est_usd >= 0),
  min_credits integer not null default 0 check (min_credits >= 0),
  max_credits integer check (max_credits is null or max_credits >= min_credits),
  free_monthly integer not null default 0 check (free_monthly >= 0),
  -- A failed try that will be tried again: charged again (true) or not (false, the default).
  charge_retries boolean not null default false,
  -- A job that failed for good gets its credits back (the default) or keeps the charge for work already done.
  refund_on_failure boolean not null default true,
  active boolean not null default true,
  note text check (length(note) <= 500),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.ai_credit_rules is 'How many AI marketing credits each operation costs a store. Super Admin → AI Costs & Limits → Credit pricing.';

create table if not exists public.ai_budgets (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('GLOBAL', 'PLAN', 'STORE', 'PROVIDER', 'OPERATION')),
  -- GLOBAL: none. PLAN: the plan's code. STORE: the store's id. PROVIDER: GEMINI, OPENAI … OPERATION: its name or the
  -- start of it (marketing.video counts every video operation).
  scope_key text check (length(scope_key) <= 80),
  period text not null check (period in ('DAY', 'MONTH')),
  limit_usd numeric(12, 2) not null check (limit_usd >= 0),
  -- BLOCK: AI Marketing jobs in its scope stop once it is reached. WARN: Super Admin is told, nothing stops.
  action text not null default 'BLOCK' check (action in ('BLOCK', 'WARN')),
  warn_pct integer not null default 80 check (warn_pct between 1 and 100),
  active boolean not null default true,
  note text check (length(note) <= 300),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check ((scope = 'GLOBAL') = (scope_key is null))
);
create unique index if not exists ai_budgets_scope_uq on public.ai_budgets (scope, coalesce(scope_key, ''), period);
comment on table public.ai_budgets is 'Spending limits in US dollars. Only AI Marketing jobs stop at a limit; customer chats never do.';

do $$
declare t text;
begin
  foreach t in array array['ai_price_list', 'ai_credit_rules', 'ai_budgets'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists app_owner_read on public.%I', t);
    execute format('create policy app_owner_read on public.%I for select to app_owner using (true)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Prices checked on the providers' own pages on 20 Dec 2026 (standard tier, prompts under 100K tokens for Haiku).
-- From 1 Jan 2026 so the AI Messaging answers recorded below get a cost; change them in Super Admin.
insert into public.ai_price_list (provider, model, unit, usd, effective_from, source) values
  ('GEMINI', 'gemini-3.5-flash-lite', 'TOKEN_IN_1M', 0.30, '2026-01-01', 'ai.google.dev/gemini-api/docs/pricing, checked 20 Dec 2026'),
  ('GEMINI', 'gemini-3.5-flash-lite', 'TOKEN_OUT_1M', 2.50, '2026-01-01', 'ai.google.dev/gemini-api/docs/pricing, checked 20 Dec 2026 (thinking tokens included)'),
  ('ANTHROPIC', 'claude-opus-5-5', 'TOKEN_IN_1M', 4.00, '2026-01-01', 'platform.claude.com/docs/en/about-claude/pricing, checked 20 Dec 2026'),
  ('ANTHROPIC', 'claude-opus-5-5', 'TOKEN_OUT_1M', 20.00, '2026-01-01', 'platform.claude.com/docs/en/about-claude/pricing, checked 20 Dec 2026'),
  ('ANTHROPIC', 'claude-haiku-5-5', 'TOKEN_IN_1M', 0.10, '2026-01-01', 'platform.claude.com/docs/en/about-claude/pricing, checked 20 Dec 2026 (prompts up to 100K tokens)'),
  ('ANTHROPIC', 'claude-haiku-5-5', 'TOKEN_OUT_1M', 0.50, '2026-01-01', 'platform.claude.com/docs/en/about-claude/pricing, checked 20 Dec 2026 (prompts up to 100K tokens)')
on conflict (provider, model, unit, effective_from) do nothing;

-- The operations. Phase 1's are on; the later ones are listed off, so their prices can be set before they ship.
insert into public.ai_credit_rules (operation, name, mode, credits, per_unit, unit, markup, est_usd, min_credits, max_credits, free_monthly, active, note) values
  ('marketing.website_import', 'Website import', 'FIXED', 0, 0, null, 3, 0, 0, null, 0, true, 'Fullfilio reads the website itself: no provider cost.'),
  ('marketing.profile_generate', 'Business profile', 'COST_PLUS', 0, 0, null, 3, 0.02, 1, 30, 5, true, null),
  ('marketing.agent_message', 'AI marketing agent: one answer', 'COST_PLUS', 0, 0, null, 3, 0.01, 1, 20, 0, false, 'Phase 2'),
  ('marketing.content_generate', 'Content: one set of drafts', 'COST_PLUS', 0, 0, null, 3, 0.01, 1, 20, 0, false, 'Phase 2'),
  ('marketing.research_competitor', 'Competitor research', 'COST_PLUS', 0, 0, null, 3, 0.05, 2, 100, 0, false, 'Phase 3'),
  ('marketing.ads_search', 'Ad research: per ad found', 'PER_UNIT', 0, 0.5, 'RESULT', 3, 0.005, 1, 200, 0, false, 'Phase 3'),
  ('marketing.video_hybrid', 'Video (hybrid): per second', 'PER_UNIT', 0, 4, 'SECOND', 3, 0.30, 10, 600, 0, false, 'Phase 4'),
  ('marketing.video_premium', 'Video (premium): per second', 'PER_UNIT', 0, 30, 'SECOND', 3, 3.50, 60, 3000, 0, false, 'Phase 4: per-second model prices 0.15 to 0.60 USD'),
  ('marketing.voiceover', 'Voiceover: per minute', 'PER_UNIT', 0, 30, 'MINUTE', 3, 0.08, 5, 300, 0, false, 'Phase 4')
on conflict (operation) do nothing;

-- The switches: kill switch, taka per dollar, charging, jobs at once, paused queues.
insert into public.platform_settings (key, value)
values ('ai_cost_guard', jsonb_build_object('kill_switch', false, 'kill_reason', null, 'killed_by', null, 'killed_at', null,
  'usd_bdt', 122, 'charging', false, 'max_running_jobs', 10, 'paused_queues', '[]'::jsonb))
on conflict (key) do nothing;

-- Shared, platform-wide tables: no merchant_id.
create or replace function public._tenancy_global_tables()
returns text[]
language sql
immutable
as $$
  select array['permissions', 'order_status_transitions', 'pbx_packages', 'pbx_gateway_status',
               'merchants', 'platform_staff', 'support_sessions', 'tenancy_exempt_functions',
               'platform_settings', 'platform_audit_logs', 'platform_credentials',
               'platform_modules', 'platform_roles', 'platform_role_permissions', 'platform_staff_merchants',
               'merchant_notes', 'platform_approvals', 'config_versions', 'features', 'plans', 'plan_addons',
               'credit_types', 'credit_packages', 'platform_notifications', 'support_ticket_events', 'platform_cost_entries',
               'platform_incidents', 'platform_incident_merchants', 'platform_incident_updates', 'platform_announcements',
               'platform_announcement_deliveries', 'platform_announcement_reads', 'platform_automation_rules', 'platform_automation_runs',
               'platform_data_exports', 'merchant_deletion_requests', 'platform_restore_tests',
               'platform_contact_messages', 'account_removals', 'signup_requests',
               'platform_finance_categories', 'platform_finance_entries', 'platform_ad_accounts',
               'platform_meta_campaigns', 'platform_meta_adsets', 'platform_meta_ads', 'platform_meta_insights', 'platform_lead_touches',
               'notification_defaults', 'clerk_session_exchanges', 'rate_limits',
               'ai_price_list', 'ai_credit_rules', 'ai_budgets']
$$;

-- ---------------------------------------------------------------- 3. per-store tables
create table if not exists public.ai_cost_events (
  id bigint generated always as identity primary key,
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  operation text not null check (operation ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,3}$' and length(operation) <= 60),
  provider text check (length(provider) <= 40),
  model text check (length(model) <= 120),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  units numeric(14, 4) not null default 0 check (units >= 0),
  unit text check (unit in ('SECOND', 'IMAGE', 'RESULT', 'RUN', 'REQUEST', 'CHAR_1K', 'MINUTE')),
  -- From the price list at the time of the call; null when the list has no price for the model.
  est_usd numeric(14, 6),
  -- What the provider itself reported, when it does.
  actual_usd numeric(14, 6),
  retry boolean not null default false,
  status text not null default 'SUCCEEDED' check (status in ('SUCCEEDED', 'FAILED')),
  source text not null default 'JOB' check (source in ('AI_RUN', 'JOB', 'SYSTEM')),
  job_id uuid,
  user_id uuid,
  reference text check (length(reference) <= 200),
  idempotency_key text not null check (length(idempotency_key) between 1 and 200),
  created_at timestamptz not null default now(),
  unique (merchant_id, idempotency_key)
);
create index if not exists ai_cost_events_store_idx on public.ai_cost_events (merchant_id, created_at desc);
create index if not exists ai_cost_events_created_idx on public.ai_cost_events (created_at desc);
create index if not exists ai_cost_events_job_idx on public.ai_cost_events (job_id) where job_id is not null;
comment on table public.ai_cost_events is 'One row per billable AI provider call, with its cost to Fullfilio. Never shown to stores.';

create table if not exists public.ai_credit_holds (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  operation text not null references public.ai_credit_rules(operation),
  job_id uuid,
  status text not null default 'HELD' check (status in ('HELD', 'SETTLED', 'RELEASED')),
  -- CREDITS: taken from the balance. FREE: within the free allowance. OFF: charging is off. UNLIMITED: Owner plan.
  charge text not null check (charge in ('CREDITS', 'FREE', 'OFF', 'UNLIMITED')),
  held integer not null default 0 check (held >= 0),
  settled integer check (settled >= 0),
  -- What the store would have been charged (shown while charging is off).
  quoted integer not null default 0 check (quoted >= 0),
  est_usd numeric(14, 6),
  actual_usd numeric(14, 6),
  ledger_entry_id bigint references public.credit_ledger(id),
  idempotency_key text not null check (length(idempotency_key) between 1 and 200),
  created_by uuid,
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique (merchant_id, idempotency_key)
);
create index if not exists ai_credit_holds_store_idx on public.ai_credit_holds (merchant_id, created_at desc);

create table if not exists public.mkt_jobs (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  kind text not null check (kind ~ '^[A-Z][A-Z_]{2,40}$'),
  queue text not null check (queue in ('ai', 'scrape', 'video', 'render', 'publish', 'sync', 'report', 'notify')),
  operation text not null references public.ai_credit_rules(operation),
  -- QUEUED (waiting, or waiting to be tried again after run_after), RUNNING, SUCCEEDED, FAILED (an error that a new
  -- try cannot fix), DEAD (every try used: dead letter, Super Admin can try it again), CANCELLED.
  status text not null default 'QUEUED' check (status in ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD', 'CANCELLED')),
  priority integer not null default 100 check (priority between 0 and 1000),
  -- Sizes and shapes of the JSON columns are kept by the functions that write them (no JSON checks on tables).
  payload jsonb not null default '{}'::jsonb,
  result jsonb,
  error text check (length(error) <= 1000),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  run_after timestamptz not null default now(),
  lease_id uuid,
  lease_until timestamptz,
  hold_id uuid references public.ai_credit_holds(id),
  cost_usd numeric(14, 6) not null default 0,
  idempotency_key text not null check (length(idempotency_key) between 1 and 200),
  created_by uuid,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (merchant_id, idempotency_key)
);
create index if not exists mkt_jobs_due_idx on public.mkt_jobs (status, run_after) where status in ('QUEUED', 'RUNNING');
create index if not exists mkt_jobs_store_idx on public.mkt_jobs (merchant_id, created_at desc);

create table if not exists public.mkt_profiles (
  merchant_id uuid primary key default public.current_merchant_id() references public.merchants(id),
  -- The owner's answers (§2 of the prompt): name, website, category, audience, competitors, voice …
  inputs jsonb not null default '{}'::jsonb,
  -- What was read from the website: {url, status, fetched_at, pages: [{url, title, description, excerpt}], error}.
  website jsonb,
  -- The AI's profile: summary, positioning, USPs, personas, product knowledge, guidelines, competitors, strategy,
  -- content pillars, opportunities.
  profile jsonb,
  -- DRAFT: answers only. GENERATING: the AI is writing it. REVIEW: written or edited, not approved. APPROVED.
  status text not null default 'DRAFT' check (status in ('DRAFT', 'GENERATING', 'REVIEW', 'APPROVED')),
  version integer not null default 0 check (version >= 0),
  edited boolean not null default false,
  generated_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table if not exists public.mkt_profile_versions (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  version integer not null check (version >= 1),
  inputs jsonb not null,
  profile jsonb not null,
  approved_by uuid,
  approved_at timestamptz not null default now(),
  unique (merchant_id, version)
);

create table if not exists public.mkt_knowledge (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null default public.current_merchant_id() references public.merchants(id),
  kind text not null check (kind in ('NOTE', 'WEBSITE_PAGE', 'DOCUMENT', 'PRODUCT', 'CORRECTION', 'PREFERENCE', 'COMPETITOR')),
  title text not null check (length(btrim(title)) between 1 and 200),
  body text not null check (length(btrim(body)) between 1 and 20000),
  source_url text check (length(source_url) <= 500),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'ARCHIVED')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists mkt_knowledge_store_idx on public.mkt_knowledge (merchant_id, status, updated_at desc);

-- Everything per store is reached through the functions below: no direct reads or writes from the browser, and
-- costs are never readable by a store.
do $$
declare t text;
begin
  foreach t in array array['ai_cost_events', 'ai_credit_holds', 'mkt_jobs', 'mkt_profiles', 'mkt_profile_versions', 'mkt_knowledge'] loop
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

-- ---------------------------------------------------------------- 4. prices and costs
-- Which company a model belongs to, from its name (ai_runs keeps the model only).
create or replace function public._ai_model_provider(p_model text)
returns text
language sql
immutable
as $$
  select case
    when p_model is null then null
    when lower(p_model) like 'gemini%' then 'GEMINI'
    when lower(p_model) like 'claude%' then 'ANTHROPIC'
    when lower(p_model) ~ '^(gpt|o[0-9]|chatgpt|whisper|text-embedding)' then 'OPENAI'
    when lower(p_model) ~ '^(llama|mixtral|gemma|qwen|deepseek)' then 'GROQ'
    when p_model like '%/%' then 'OPENROUTER'
    else null end
$$;

-- One unit's price at a moment: the model's own price first, then the provider's price for every model (*).
create or replace function public._ai_unit_price(p_provider text, p_model text, p_unit text, p_at timestamptz default now())
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select usd from public.ai_price_list
  where unit = p_unit and effective_from <= coalesce(p_at, now())
    and ((lower(model) = lower(coalesce(p_model, '')) and (p_provider is null or provider = p_provider))
         or (model = '*' and provider = coalesce(p_provider, public._ai_model_provider(p_model))))
  order by (model = '*'), effective_from desc
  limit 1
$$;

-- A call's cost in dollars: tokens, plus units (seconds, results …). Null when a price it needs is missing.
create or replace function public._ai_cost_usd(p_provider text, p_model text, p_in integer, p_out integer, p_units numeric, p_unit text,
  p_at timestamptz default now())
returns numeric
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_in numeric;
  v_out numeric;
  v_unit numeric;
  v_total numeric := 0;
begin
  if coalesce(p_in, 0) > 0 then
    v_in := public._ai_unit_price(p_provider, p_model, 'TOKEN_IN_1M', p_at);
    if v_in is null then return null; end if;
    v_total := v_total + p_in * v_in / 1000000;
  end if;
  if coalesce(p_out, 0) > 0 then
    v_out := public._ai_unit_price(p_provider, p_model, 'TOKEN_OUT_1M', p_at);
    if v_out is null then return null; end if;
    v_total := v_total + p_out * v_out / 1000000;
  end if;
  if coalesce(p_units, 0) > 0 and p_unit is not null then
    v_unit := public._ai_unit_price(p_provider, p_model, p_unit, p_at);
    if v_unit is null then return null; end if;
    v_total := v_total + p_units * v_unit;
  end if;
  return round(v_total, 6);
end;
$$;

-- Records one billable call for the store in context. The same key twice records it once.
create or replace function public._ai_cost_insert(p_merchant uuid, p jsonb)
returns public.ai_cost_events
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e public.ai_cost_events;
  v_provider text := coalesce(nullif(p ->> 'provider', ''), public._ai_model_provider(p ->> 'model'));
  v_in integer := greatest(coalesce((p ->> 'input_tokens')::integer, 0), 0);
  v_out integer := greatest(coalesce((p ->> 'output_tokens')::integer, 0), 0);
  v_units numeric := greatest(coalesce((p ->> 'units')::numeric, 0), 0);
  v_at timestamptz := coalesce((p ->> 'at')::timestamptz, now());
begin
  if coalesce(p ->> 'key', '') = '' then
    raise exception 'VALIDATION: a cost record needs a key' using errcode = '22023';
  end if;
  insert into public.ai_cost_events (merchant_id, operation, provider, model, input_tokens, output_tokens, units, unit, est_usd, actual_usd,
    retry, status, source, job_id, user_id, reference, idempotency_key, created_at)
  values (p_merchant, p ->> 'operation', left(v_provider, 40), left(lower(p ->> 'model'), 120), v_in, v_out, v_units, nullif(p ->> 'unit', ''),
    public._ai_cost_usd(v_provider, p ->> 'model', v_in, v_out, v_units, nullif(p ->> 'unit', ''), v_at),
    case when (p ->> 'actual_usd') ~ '^[0-9]+(\.[0-9]+)?$' then (p ->> 'actual_usd')::numeric end,
    coalesce((p ->> 'retry')::boolean, false), coalesce(nullif(p ->> 'status', ''), 'SUCCEEDED'), coalesce(nullif(p ->> 'source', ''), 'JOB'),
    nullif(p ->> 'job_id', '')::uuid, nullif(p ->> 'user_id', '')::uuid, left(p ->> 'reference', 200), left(p ->> 'key', 200), v_at)
  on conflict (merchant_id, idempotency_key) do nothing
  returning * into e;
  if e.id is null then
    select * into e from public.ai_cost_events where merchant_id = p_merchant and idempotency_key = left(p ->> 'key', 200);
  end if;
  return e;
end;
$$;

-- Every AI Messaging answer (and test chat) with tokens is a cost. Best-effort on purpose: recording a cost must never
-- stop a customer's answer, so a failure here is swallowed (the run is still saved).
create or replace function public._ai_runs_record_cost()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(new.input_tokens, 0) + coalesce(new.output_tokens, 0) > 0 then
    begin
      perform public._ai_cost_insert(new.merchant_id, jsonb_build_object(
        'operation', case when new.preview then 'ai_messaging.test' else 'ai_messaging.reply' end,
        'model', new.model, 'input_tokens', new.input_tokens, 'output_tokens', new.output_tokens,
        'status', case when new.status = 'FAILED' then 'FAILED' else 'SUCCEEDED' end, 'source', 'AI_RUN',
        'reference', 'ai_run:' || new.id, 'key', 'ai-run:' || new.id, 'at', new.created_at, 'user_id', new.created_by));
    exception when others then
      null;
    end;
  end if;
  return new;
end;
$$;
revoke all on function public._ai_runs_record_cost() from public, anon, authenticated;
drop trigger if exists ai_runs_record_cost on public.ai_runs;
create trigger ai_runs_record_cost after insert on public.ai_runs for each row execute function public._ai_runs_record_cost();

-- The last 90 days of AI Messaging answers, once (the key makes running this file again harmless).
do $$
declare m record;
begin
  for m in select distinct merchant_id from public.ai_runs where created_at > now() - interval '90 days' loop
    perform set_config('app.merchant_id', m.merchant_id::text, true);
    perform public._ai_cost_insert(r.merchant_id, jsonb_build_object(
        'operation', case when r.preview then 'ai_messaging.test' else 'ai_messaging.reply' end,
        'model', r.model, 'input_tokens', r.input_tokens, 'output_tokens', r.output_tokens,
        'status', case when r.status = 'FAILED' then 'FAILED' else 'SUCCEEDED' end, 'source', 'AI_RUN',
        'reference', 'ai_run:' || r.id, 'key', 'ai-run:' || r.id, 'at', r.created_at, 'user_id', r.created_by))
    from public.ai_runs r
    where r.merchant_id = m.merchant_id and r.created_at > now() - interval '90 days'
      and coalesce(r.input_tokens, 0) + coalesce(r.output_tokens, 0) > 0;
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

-- ---------------------------------------------------------------- 5. the guard: kill switch and budgets
create or replace function public._platform_ai_guard_settings()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select value from public.platform_settings where key = 'ai_cost_guard'), '{}'::jsonb)
$$;

-- The start of the budget's period, in Bangladesh time.
create or replace function public._ai_period_start(p_period text)
returns timestamptz
language sql
stable
as $$
  select date_trunc(case p_period when 'DAY' then 'day' else 'month' end, now() at time zone 'Asia/Dhaka') at time zone 'Asia/Dhaka'
$$;

-- What one budget has spent in its period so far (recorded costs; the provider's own figure where it gave one).
create or replace function public._platform_ai_budget_spent(b public.ai_budgets)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(coalesce(e.actual_usd, e.est_usd, 0)), 0)
  from public.ai_cost_events e
  where e.created_at >= public._ai_period_start(b.period)
    and case b.scope
      when 'GLOBAL' then true
      when 'STORE' then e.merchant_id::text = b.scope_key
      when 'PROVIDER' then e.provider = b.scope_key
      when 'OPERATION' then e.operation = b.scope_key or e.operation like b.scope_key || '.%'
      when 'PLAN' then exists (select 1 from public.subscriptions s join public.plans p on p.id = s.plan_id
                               where s.merchant_id = e.merchant_id and s.ended_at is null and p.code = b.scope_key)
      else false end
$$;

-- May this store start an AI Marketing operation that may cost p_est_usd? Reads spending across stores (platform
-- budgets) and returns only yes or no with a reason, so it keeps the migration owner. Warnings go to Super Admin.
create or replace function public._platform_ai_guard(p_merchant uuid, p_operation text, p_provider text, p_est_usd numeric)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  g jsonb := public._platform_ai_guard_settings();
  b public.ai_budgets;
  v_plan text;
  v_spent numeric;
  v_est numeric := greatest(coalesce(p_est_usd, 0), 0);
begin
  if coalesce((g ->> 'kill_switch')::boolean, false) then
    return jsonb_build_object('ok', false, 'reason', 'KILL_SWITCH',
      'message', 'AI Marketing is paused by Fullfilio for a short while. Your work is kept and continues once it is back.');
  end if;
  select p.code into v_plan from public.subscriptions s join public.plans p on p.id = s.plan_id
  where s.merchant_id = p_merchant and s.ended_at is null limit 1;
  for b in select * from public.ai_budgets x where x.active
             and case x.scope
               when 'GLOBAL' then true
               when 'STORE' then x.scope_key = p_merchant::text
               when 'PLAN' then x.scope_key = v_plan
               when 'PROVIDER' then x.scope_key = p_provider
               when 'OPERATION' then p_operation = x.scope_key or p_operation like x.scope_key || '.%'
               else false end
           order by x.action, x.limit_usd loop
    v_spent := public._platform_ai_budget_spent(b);
    if b.action = 'BLOCK' and v_spent + v_est > b.limit_usd then
      perform public._platform_notify('ai_costs', 'view', case when b.scope = 'STORE' then p_merchant end, 'ai.budget_reached', 'CRITICAL',
        format('AI budget reached: %s %s', initcap(lower(b.scope)), coalesce(b.scope_key, '')),
        format('Spent $%s of $%s this %s. AI Marketing jobs in it are stopped until the period ends or the limit is raised.',
          round(v_spent, 2), b.limit_usd, lower(b.period)),
        '/super-admin/ai-costs?tab=budgets', 'ai-budget-block:' || b.id || ':' || to_char(public._ai_period_start(b.period), 'YYYYMMDD'));
      return jsonb_build_object('ok', false, 'reason', 'BUDGET_REACHED', 'budget_id', b.id,
        'message', 'AI Marketing has reached its spending limit for now. Your work is kept; try again later or contact Fullfilio support.');
    end if;
    if v_spent + v_est >= b.limit_usd * b.warn_pct / 100.0 then
      perform public._platform_notify('ai_costs', 'view', case when b.scope = 'STORE' then p_merchant end, 'ai.budget_warning', 'WARN',
        format('AI budget at %s%%: %s %s', b.warn_pct, initcap(lower(b.scope)), coalesce(b.scope_key, '')),
        format('Spent $%s of $%s this %s.', round(v_spent, 2), b.limit_usd, lower(b.period)),
        '/super-admin/ai-costs?tab=budgets', 'ai-budget-warn:' || b.id || ':' || to_char(public._ai_period_start(b.period), 'YYYYMMDD'));
    end if;
  end loop;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------- 6. credits: quote, hold, settle, release
-- Credits for an operation, from its rule: fixed, per unit, or the cost in taka × markup; within its minimum and
-- maximum. Rounded up: a part of a credit is a credit.
create or replace function public._ai_credits_for(r public.ai_credit_rules, p_units numeric, p_usd numeric)
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rate numeric := coalesce(nullif(public._platform_ai_guard_settings() ->> 'usd_bdt', '')::numeric, 122);
  v numeric;
begin
  v := case r.mode
    when 'FIXED' then r.credits
    when 'PER_UNIT' then ceil(r.per_unit * greatest(coalesce(p_units, 0), 0))
    else ceil(greatest(coalesce(p_usd, 0), 0) * v_rate * r.markup) end;
  v := greatest(v, r.min_credits);
  if r.max_credits is not null then v := least(v, r.max_credits); end if;
  return v::integer;
end;
$$;

-- Holds the credits of one job before it starts. The same key twice returns the first hold. Charging off: the hold
-- records what would be charged and takes nothing. Owner plan (merchants.ai_unlimited): nothing. Free allowance first.
create or replace function public._ai_hold(p_merchant uuid, p_operation text, p_units numeric, p_est_usd numeric, p_key text, p_job uuid, p_user uuid)
returns public.ai_credit_holds
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.ai_credit_rules;
  h public.ai_credit_holds;
  e public.credit_ledger;
  v_quote integer;
  v_charge text;
  v_month timestamptz := public._ai_period_start('MONTH');
  v_free_used integer;
begin
  select * into h from public.ai_credit_holds where merchant_id = p_merchant and idempotency_key = p_key;
  if h.id is not null then
    return h;
  end if;
  select * into r from public.ai_credit_rules where operation = p_operation;
  if r.operation is null or not r.active then
    raise exception 'FEATURE_OFF: this AI Marketing action is not available yet' using errcode = 'P0001';
  end if;
  -- One store's holds are decided one at a time, so two jobs cannot both take the last free use or the last credits.
  perform pg_advisory_xact_lock(hashtextextended(p_merchant::text || ':ai-hold', 0));
  v_quote := public._ai_credits_for(r, p_units, coalesce(p_est_usd, r.est_usd));
  select count(*) into v_free_used from public.ai_credit_holds
  where merchant_id = p_merchant and operation = p_operation and charge = 'FREE' and status <> 'RELEASED' and created_at >= v_month;
  v_charge := case
    when coalesce((select ai_unlimited from public.merchants where id = p_merchant), false) then 'UNLIMITED'
    when v_quote = 0 or v_free_used < r.free_monthly then 'FREE'
    when not coalesce((public._platform_ai_guard_settings() ->> 'charging')::boolean, false) then 'OFF'
    else 'CREDITS' end;
  insert into public.ai_credit_holds (merchant_id, operation, job_id, status, charge, held, quoted, est_usd, idempotency_key, created_by)
  values (p_merchant, p_operation, p_job, 'HELD', v_charge, case when v_charge = 'CREDITS' then v_quote else 0 end, v_quote,
          coalesce(p_est_usd, r.est_usd), p_key, p_user)
  returning * into h;
  if v_charge = 'CREDITS' then
    begin
      e := public._credit_post(p_merchant, 'MARKETING', -v_quote, 'USAGE', r.name, p_user, 'SYSTEM', 'ai_credit_hold', h.id::text, 'ai-hold:' || h.id);
    exception when others then
      if sqlerrm like 'INSUFFICIENT_CREDITS%' then
        raise exception 'NO_CREDITS: % needs % AI marketing credits and % are left. Buy credits in Settings → Billing.', r.name, v_quote,
          public.credit_available(p_merchant, 'MARKETING') using errcode = 'P0001';
      end if;
      raise;
    end;
    update public.ai_credit_holds set ledger_entry_id = e.id where id = h.id returning * into h;
  end if;
  return h;
end;
$$;

-- Settles a hold at what the job really cost: the difference goes back. More than held is charged only up to the
-- rule's maximum and only while the balance allows (the estimate shown before the job is what the store agreed to).
create or replace function public._ai_settle(p_hold uuid, p_units numeric, p_usd numeric)
returns public.ai_credit_holds
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  h public.ai_credit_holds;
  r public.ai_credit_rules;
  v_final integer;
  v_extra integer;
begin
  select * into h from public.ai_credit_holds where id = p_hold for update;
  if h.id is null or h.status <> 'HELD' then
    return h;
  end if;
  select * into r from public.ai_credit_rules where operation = h.operation;
  v_final := case when h.charge = 'CREDITS' then public._ai_credits_for(r, p_units, coalesce(p_usd, h.est_usd)) else 0 end;
  if v_final < h.held then
    perform public._credit_post(h.merchant_id, 'MARKETING', h.held - v_final, 'REFUND', r.name || ': settled below the estimate', null, 'SYSTEM',
      'ai_credit_hold', h.id::text, 'ai-settle:' || h.id, null, jsonb_build_object('refund_of', h.ledger_entry_id));
  elsif v_final > h.held then
    v_extra := v_final - h.held;
    begin
      perform public._credit_post(h.merchant_id, 'MARKETING', -v_extra, 'USAGE', r.name || ': above the estimate', null, 'SYSTEM',
        'ai_credit_hold', h.id::text, 'ai-settle:' || h.id);
    exception when others then
      -- The work is done; a balance that ran out meanwhile is Fullfilio's loss, not a failed job.
      v_final := h.held;
    end;
  end if;
  update public.ai_credit_holds set status = 'SETTLED', settled = v_final, actual_usd = p_usd, settled_at = now()
  where id = h.id returning * into h;
  return h;
end;
$$;

-- Gives a hold back in full (the job did not happen, or failed and the rule refunds failures).
create or replace function public._ai_release(p_hold uuid, p_reason text)
returns public.ai_credit_holds
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  h public.ai_credit_holds;
begin
  select * into h from public.ai_credit_holds where id = p_hold for update;
  if h.id is null or h.status <> 'HELD' then
    return h;
  end if;
  if h.charge = 'CREDITS' and h.held > 0 and h.ledger_entry_id is not null then
    perform public._credit_post(h.merchant_id, 'MARKETING', h.held, 'REFUND', left(coalesce(p_reason, 'Not done'), 120), null, 'SYSTEM',
      'ai_credit_hold', h.id::text, 'ai-release:' || h.id, null, jsonb_build_object('refund_of', h.ledger_entry_id));
  end if;
  update public.ai_credit_holds set status = 'RELEASED', settled = 0, settled_at = now() where id = h.id returning * into h;
  return h;
end;
$$;

-- ---------------------------------------------------------------- 7. jobs
-- The kinds of job, their queue, operation and tries. Later phases add theirs here.
create or replace function public._mkt_job_kinds()
returns jsonb
language sql
immutable
as $$
  select '{
    "WEBSITE_IMPORT": {"queue": "scrape", "operation": "marketing.website_import", "max_attempts": 3},
    "PROFILE_GENERATE": {"queue": "ai", "operation": "marketing.profile_generate", "max_attempts": 3}
  }'::jsonb
$$;

-- The store may use AI Marketing (the catalogue, its own switch, its plan).
create or replace function public._mkt_enabled(p_merchant uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((public.merchant_entitlements(p_merchant) -> 'ai_marketing' ->> 'enabled')::boolean, false)
$$;

-- Puts a job in the queue for the store in context: the guard, then the credits held. Returns {ok, job} or
-- {ok: false, reason, message} (KILL_SWITCH, BUDGET_REACHED, NO_CREDITS): a refusal is an answer, not an error, so the
-- notice a reached budget sends Super Admin is kept, and nothing of the job is left behind. The same key returns the
-- job made with it.
create or replace function public._mkt_job_enqueue(p_kind text, p_payload jsonb, p_key text, p_units numeric default null,
  p_est_usd numeric default null, p_priority integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  k jsonb := public._mkt_job_kinds() -> p_kind;
  j public.mkt_jobs;
  h public.ai_credit_holds;
  g jsonb;
begin
  if k is null then
    raise exception 'VALIDATION: unknown job kind %', p_kind using errcode = '22023';
  end if;
  if coalesce(btrim(p_key), '') = '' then
    raise exception 'VALIDATION: a job needs a key' using errcode = '22023';
  end if;
  if p_payload is not null and (jsonb_typeof(p_payload) <> 'object' or length(p_payload::text) > 65536) then
    raise exception 'VALIDATION: a job''s details must be an object of at most 64 KB' using errcode = '22023';
  end if;
  select * into j from public.mkt_jobs where merchant_id = v_merchant and idempotency_key = p_key;
  if j.id is not null then
    return jsonb_build_object('ok', true, 'existing', true, 'job', public._mkt_job_json(j));
  end if;
  if not public._mkt_enabled(v_merchant) then
    raise exception 'FEATURE_OFF: AI Marketing is not on for this store yet. Ask Fullfilio support to turn it on.' using errcode = 'P0001';
  end if;
  g := public._platform_ai_guard(v_merchant, k ->> 'operation', null, p_est_usd);
  if not (g ->> 'ok')::boolean then
    return jsonb_build_object('ok', false, 'reason', g ->> 'reason', 'message', g ->> 'message');
  end if;
  begin
    insert into public.mkt_jobs (merchant_id, kind, queue, operation, priority, payload, max_attempts, idempotency_key, created_by)
    values (v_merchant, p_kind, k ->> 'queue', k ->> 'operation', coalesce(p_priority, 100), coalesce(p_payload, '{}'::jsonb),
            coalesce((k ->> 'max_attempts')::integer, 3), p_key, auth.uid())
    returning * into j;
    h := public._ai_hold(v_merchant, k ->> 'operation', p_units, p_est_usd, 'job:' || j.id, j.id, auth.uid());
    update public.mkt_jobs set hold_id = h.id where id = j.id returning * into j;
  exception when others then
    -- The job and its hold are undone with this block.
    if sqlerrm like 'NO_CREDITS:%' then
      return jsonb_build_object('ok', false, 'reason', 'NO_CREDITS', 'message', regexp_replace(sqlerrm, '^NO_CREDITS:\s*', ''));
    end if;
    raise;
  end;
  return jsonb_build_object('ok', true, 'existing', false, 'job', public._mkt_job_json(j));
end;
$$;

-- Jobs running now across stores (the cap on jobs at once). A number only.
create or replace function public._platform_mkt_running()
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select count(*)::integer from public.mkt_jobs where status = 'RUNNING' and lease_until > now()
$$;

-- Is any job due anywhere? (pg_cron calls the server only then.)
create or replace function public.platform_mkt_jobs_due()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select not coalesce((public._platform_ai_guard_settings() ->> 'kill_switch')::boolean, false)
    and exists (select 1 from public.mkt_jobs
                where (status = 'QUEUED' and run_after <= now()) or (status = 'RUNNING' and lease_until < now()))
$$;

-- The stores with a job due (the server then claims each store's jobs as that store).
create or replace function public.platform_mkt_due_stores(p_limit integer default 20)
returns setof uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  return query
    select j.merchant_id from public.mkt_jobs j
    where (j.status = 'QUEUED' and j.run_after <= now()) or (j.status = 'RUNNING' and j.lease_until < now())
    group by j.merchant_id
    order by min(j.run_after)
    limit greatest(least(coalesce(p_limit, 20), 100), 1);
end;
$$;

-- The time before the next try: 30 seconds, 2 minutes, 8 minutes … at most an hour.
create or replace function public._mkt_backoff(p_attempts integer)
returns interval
language sql
immutable
as $$
  select least(interval '30 seconds' * power(4, greatest(p_attempts - 1, 0)), interval '1 hour')
$$;

-- Hands the server up to p_limit jobs of the store in context, each with a lease. A job whose lease ran out (the
-- server stopped mid-way) is tried again, or dead-lettered when its tries are used. Nothing is handed out while the
-- kill switch is on, from a paused queue, or past the cap on jobs running at once: those jobs wait, kept.
create or replace function public.mkt_job_claim(p_limit integer default 3, p_lease_seconds integer default 120)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  g jsonb := public._platform_ai_guard_settings();
  v_paused text[] := coalesce(array(select jsonb_array_elements_text(g -> 'paused_queues')), '{}');
  v_room integer;
  j public.mkt_jobs;
  v_out jsonb := '[]'::jsonb;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if coalesce((g ->> 'kill_switch')::boolean, false) then
    return v_out;
  end if;
  -- Leases that ran out with no tries left: dead letter, credits back.
  for j in select * from public.mkt_jobs
           where merchant_id = v_merchant and status = 'RUNNING' and lease_until < now() and attempts >= max_attempts
           for update skip locked loop
    update public.mkt_jobs set status = 'DEAD', error = 'Stopped without finishing on its last try', lease_id = null, lease_until = null,
      finished_at = now(), updated_at = now() where id = j.id;
    if j.hold_id is not null then perform public._ai_release(j.hold_id, 'Job stopped without finishing'); end if;
  end loop;
  v_room := least(greatest(coalesce(p_limit, 3), 1), greatest(coalesce((g ->> 'max_running_jobs')::integer, 10) - public._platform_mkt_running(), 0));
  if v_room = 0 then
    return v_out;
  end if;
  for j in select * from public.mkt_jobs
           where merchant_id = v_merchant
             and ((status = 'QUEUED' and run_after <= now()) or (status = 'RUNNING' and lease_until < now()))
             and queue <> all (v_paused)
           order by priority, run_after, created_at
           limit v_room
           for update skip locked loop
    update public.mkt_jobs set status = 'RUNNING', attempts = attempts + 1, lease_id = gen_random_uuid(),
      lease_until = now() + make_interval(secs => greatest(least(coalesce(p_lease_seconds, 120), 900), 30)),
      started_at = coalesce(started_at, now()), updated_at = now()
    where id = j.id returning * into j;
    v_out := v_out || jsonb_build_object('id', j.id, 'kind', j.kind, 'queue', j.queue, 'operation', j.operation, 'payload', j.payload,
      'attempt', j.attempts, 'max_attempts', j.max_attempts, 'lease', j.lease_id, 'created_by', j.created_by);
  end loop;
  return v_out;
end;
$$;

-- The job's recorded cost so far.
create or replace function public._mkt_job_cost(p_job uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(coalesce(actual_usd, est_usd, 0)), 0) from public.ai_cost_events where job_id = p_job
$$;

-- A job finished: its result, its cost, its credits settled. Only the holder of the lease can finish it.
create or replace function public.mkt_job_finish(p_job uuid, p_lease uuid, p_result jsonb default null, p_units numeric default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  j public.mkt_jobs;
  h public.ai_credit_holds;
  v_cost numeric;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into j from public.mkt_jobs where id = p_job and merchant_id = public.current_merchant_id() for update;
  if j.id is null or j.status <> 'RUNNING' or j.lease_id is distinct from p_lease then
    return jsonb_build_object('ok', false, 'reason', 'NOT_HELD');
  end if;
  v_cost := public._mkt_job_cost(j.id);
  if j.hold_id is not null then
    h := public._ai_settle(j.hold_id, p_units, v_cost);
  end if;
  update public.mkt_jobs set status = 'SUCCEEDED',
    result = case when p_result is null or length(p_result::text) <= 65536 then p_result else jsonb_build_object('note', 'result too large to keep') end,
    error = null, cost_usd = v_cost, lease_id = null, lease_until = null,
    finished_at = now(), updated_at = now() where id = j.id;
  return jsonb_build_object('ok', true, 'credits', coalesce(h.settled, 0));
end;
$$;

-- A try failed. p_retry: an error that can pass (a timeout, a provider outage) is tried again later while tries are
-- left; otherwise the job ends FAILED (or DEAD once every try is used) and its credits go back (unless the rule keeps
-- them for work done).
create or replace function public.mkt_job_fail(p_job uuid, p_lease uuid, p_error text, p_retry boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  j public.mkt_jobs;
  r public.ai_credit_rules;
  v_cost numeric;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into j from public.mkt_jobs where id = p_job and merchant_id = public.current_merchant_id() for update;
  if j.id is null or j.status <> 'RUNNING' or j.lease_id is distinct from p_lease then
    return jsonb_build_object('ok', false, 'reason', 'NOT_HELD');
  end if;
  v_cost := public._mkt_job_cost(j.id);
  if coalesce(p_retry, true) and j.attempts < j.max_attempts then
    update public.mkt_jobs set status = 'QUEUED', error = left(p_error, 1000), cost_usd = v_cost, lease_id = null, lease_until = null,
      run_after = now() + public._mkt_backoff(j.attempts), updated_at = now() where id = j.id;
    return jsonb_build_object('ok', true, 'status', 'QUEUED', 'retry_in_seconds', extract(epoch from public._mkt_backoff(j.attempts))::integer);
  end if;
  update public.mkt_jobs set status = case when coalesce(p_retry, true) then 'DEAD' else 'FAILED' end, error = left(p_error, 1000), cost_usd = v_cost,
    lease_id = null, lease_until = null, finished_at = now(), updated_at = now() where id = j.id;
  if j.hold_id is not null then
    select * into r from public.ai_credit_rules where operation = j.operation;
    if coalesce(r.refund_on_failure, true) then
      perform public._ai_release(j.hold_id, 'Job failed: ' || left(coalesce(p_error, ''), 80));
    else
      perform public._ai_settle(j.hold_id, null, v_cost);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'status', case when coalesce(p_retry, true) then 'DEAD' else 'FAILED' end);
end;
$$;

-- The server records each billable provider call of a job (or any other AI call of the store in context), after a
-- guard check for the next one. Returns the record and whether the next call may go ahead.
create or replace function public.ai_cost_record(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  e public.ai_cost_events;
  j public.mkt_jobs;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if nullif(p ->> 'job_id', '') is not null then
    select * into j from public.mkt_jobs where id = (p ->> 'job_id')::uuid and merchant_id = v_merchant;
    if j.id is null then
      raise exception 'NOT_FOUND: no such job' using errcode = 'P0002';
    end if;
    -- A retry's call is marked so (and charged again only where the rule says so).
    p := p || jsonb_build_object('retry', j.attempts > 1, 'operation', coalesce(nullif(p ->> 'operation', ''), j.operation));
  end if;
  e := public._ai_cost_insert(v_merchant, p);
  return jsonb_build_object('id', e.id, 'est_usd', e.est_usd, 'priced', e.est_usd is not null);
end;
$$;

-- May the store in context make its next provider call for this operation?
create or replace function public.ai_guard_check(p_operation text, p_provider text default null, p_est_usd numeric default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  return public._platform_ai_guard(public.current_merchant_id(), p_operation, p_provider, p_est_usd);
end;
$$;

-- ---------------------------------------------------------------- 8. the business profile and knowledge (store)
-- The owner's answers, cleaned: only the known fields, trimmed and capped.
create or replace function public._mkt_clean_inputs(p jsonb)
returns jsonb
language plpgsql
immutable
as $$
declare
  v jsonb := '{}'::jsonb;
  f record;
  a jsonb;
  t text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return v;
  end if;
  -- Text fields and their longest length.
  for f in select * from (values ('business_name', 120), ('website', 300), ('category', 80), ('industry', 80), ('description', 3000),
      ('audience', 1500), ('products', 3000), ('voice', 1000), ('restricted_topics', 1000), ('brand_fonts', 200), ('logo_url', 500),
      ('budget', 120)) x(k, n) loop
    t := btrim(coalesce(p ->> f.k, ''));
    if t <> '' then
      v := v || jsonb_build_object(f.k, left(t, f.n));
    end if;
  end loop;
  if v ? 'website' and (v ->> 'website') !~* '^https?://[^\s/$.?#][^\s]*$' then
    v := v || jsonb_build_object('website', 'https://' || regexp_replace(v ->> 'website', '^\W+', ''));
  end if;
  -- Lists and their most items.
  for f in select * from (values ('countries', 10, 60), ('languages', 10, 40), ('objectives', 10, 200), ('competitors', 10, 300),
      ('content_types', 12, 60), ('brand_colors', 6, 20)) x(k, n, l) loop
    if jsonb_typeof(p -> f.k) = 'array' then
      select coalesce(jsonb_agg(left(btrim(e), f.l)), '[]'::jsonb) into a
      from (select e from jsonb_array_elements_text(p -> f.k) e where btrim(e) <> '' limit f.n) s;
      if jsonb_array_length(a) > 0 then
        v := v || jsonb_build_object(f.k, a);
      end if;
    end if;
  end loop;
  return v;
end;
$$;

create or replace function public._mkt_profile_json(p public.mkt_profiles)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object('inputs', coalesce(p.inputs, '{}'::jsonb), 'website', p.website, 'profile', p.profile,
    'status', coalesce(p.status, 'DRAFT'), 'version', coalesce(p.version, 0), 'edited', coalesce(p.edited, false),
    'generated_at', p.generated_at, 'approved_at', p.approved_at, 'approved_by', p.approved_by, 'updated_at', p.updated_at)
$$;

-- A job as a store sees it: no cost, no provider.
create or replace function public._mkt_job_json(j public.mkt_jobs)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('id', j.id, 'kind', j.kind, 'status', j.status, 'attempts', j.attempts, 'max_attempts', j.max_attempts,
    'error', case when j.status in ('FAILED', 'DEAD') or (j.status = 'QUEUED' and j.attempts > 0) then j.error end,
    'run_after', j.run_after, 'created_at', j.created_at, 'finished_at', j.finished_at,
    'credits', (select case h.status when 'SETTLED' then h.settled when 'HELD' then h.held else 0 end from public.ai_credit_holds h where h.id = j.hold_id),
    'quoted', (select h.quoted from public.ai_credit_holds h where h.id = j.hold_id),
    'charge', (select h.charge from public.ai_credit_holds h where h.id = j.hold_id))
$$;

create or replace function public.mkt_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  p public.mkt_profiles;
  g jsonb := public._platform_ai_guard_settings();
begin
  perform public.require_permission('ai_marketing.view');
  perform public.require_feature('ai_marketing');
  select * into p from public.mkt_profiles where merchant_id = v_merchant;
  return jsonb_build_object(
    'profile', jsonb_build_object('status', coalesce(p.status, 'DRAFT'), 'version', coalesce(p.version, 0),
      'has_inputs', coalesce(p.inputs, '{}'::jsonb) <> '{}'::jsonb, 'website', p.website ->> 'status', 'approved_at', p.approved_at,
      'business_name', p.inputs ->> 'business_name'),
    'knowledge', (select jsonb_build_object('active', count(*) filter (where status = 'ACTIVE'),
        'website_pages', count(*) filter (where status = 'ACTIVE' and kind = 'WEBSITE_PAGE'))
      from public.mkt_knowledge where merchant_id = v_merchant),
    'credits', jsonb_build_object('charging', coalesce((g ->> 'charging')::boolean, false),
      'unlimited', coalesce((select ai_unlimited from public.merchants where id = v_merchant), false),
      'available', public.credit_available(v_merchant, 'MARKETING'),
      'used_month', coalesce((select sum(case status when 'SETTLED' then settled when 'HELD' then held else 0 end)
        from public.ai_credit_holds where merchant_id = v_merchant and created_at >= public._ai_period_start('MONTH')), 0)),
    'paused', coalesce((g ->> 'kill_switch')::boolean, false),
    'jobs', coalesce((select jsonb_agg(public._mkt_job_json(j) order by j.created_at desc)
      from (select * from public.mkt_jobs where merchant_id = v_merchant order by created_at desc limit 10) j), '[]'::jsonb),
    'prices', coalesce((select jsonb_object_agg(r.operation, jsonb_build_object('name', r.name, 'credits',
        public._ai_credits_for(r, null, r.est_usd), 'free_monthly', r.free_monthly))
      from public.ai_credit_rules r where r.active and r.operation like 'marketing.%'), '{}'::jsonb));
end;
$$;

create or replace function public.mkt_profile_view()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  p public.mkt_profiles;
begin
  perform public.require_permission('ai_marketing.view');
  perform public.require_feature('ai_marketing');
  select * into p from public.mkt_profiles where merchant_id = public.current_merchant_id();
  return public._mkt_profile_json(p) || jsonb_build_object(
    'versions', coalesce((select jsonb_agg(jsonb_build_object('version', v.version, 'approved_at', v.approved_at,
        'approved_by', (select full_name from public.profiles where id = v.approved_by)) order by v.version desc)
      from public.mkt_profile_versions v where v.merchant_id = public.current_merchant_id()), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(public._mkt_job_json(j) order by j.created_at desc)
      from (select * from public.mkt_jobs where merchant_id = public.current_merchant_id() and kind in ('WEBSITE_IMPORT', 'PROFILE_GENERATE')
            order by created_at desc limit 5) j), '[]'::jsonb));
end;
$$;

-- The owner's answers. Saving them leaves the AI's profile as it was (regenerate to use them).
create or replace function public.mkt_profile_save_inputs(p_inputs jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v jsonb := public._mkt_clean_inputs(p_inputs);
  p public.mkt_profiles;
begin
  perform public.require_permission('ai_marketing.manage');
  perform public.require_feature('ai_marketing');
  if coalesce(v ->> 'business_name', '') = '' then
    raise exception 'VALIDATION: the business name is needed' using errcode = '22023';
  end if;
  insert into public.mkt_profiles (merchant_id, inputs, updated_by) values (v_merchant, v, auth.uid())
  on conflict (merchant_id) do update set inputs = excluded.inputs, updated_by = auth.uid(), updated_at = now()
  returning * into p;
  perform public.log_audit('ai_marketing.profile_inputs', 'mkt_profile', v_merchant::text, null, null, jsonb_build_object('fields', (select jsonb_agg(k) from jsonb_object_keys(v) k)));
  return public._mkt_profile_json(p);
end;
$$;

-- The profile as the team edited it. Must stay the same shape; an approved profile goes back to review.
create or replace function public.mkt_profile_update(p_profile jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  p public.mkt_profiles;
begin
  perform public.require_permission('ai_marketing.manage');
  perform public.require_feature('ai_marketing');
  if p_profile is null or jsonb_typeof(p_profile) <> 'object' or length(p_profile::text) > 131072
     or coalesce(btrim(p_profile ->> 'summary'), '') = '' then
    raise exception 'VALIDATION: the profile needs at least a summary' using errcode = '22023';
  end if;
  select * into p from public.mkt_profiles where merchant_id = v_merchant for update;
  if p.merchant_id is null or p.profile is null then
    raise exception 'VALIDATION: generate the profile first' using errcode = '22023';
  end if;
  if p.status = 'GENERATING' then
    raise exception 'VALIDATION: the AI is writing the profile; wait for it to finish' using errcode = '22023';
  end if;
  update public.mkt_profiles set profile = p_profile, status = 'REVIEW', edited = true, updated_by = auth.uid(), updated_at = now()
  where merchant_id = v_merchant returning * into p;
  perform public.log_audit('ai_marketing.profile_edit', 'mkt_profile', v_merchant::text, null, null, '{}'::jsonb);
  return public._mkt_profile_json(p);
end;
$$;

-- Approves the profile: every AI feature uses the approved one, and each approved version is kept.
create or replace function public.mkt_profile_approve()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  p public.mkt_profiles;
begin
  perform public.require_permission('ai_marketing.approve');
  perform public.require_feature('ai_marketing');
  select * into p from public.mkt_profiles where merchant_id = v_merchant for update;
  if p.merchant_id is null or p.profile is null or p.status <> 'REVIEW' then
    raise exception 'VALIDATION: there is no profile waiting for approval' using errcode = '22023';
  end if;
  update public.mkt_profiles set status = 'APPROVED', version = version + 1, edited = false, approved_by = auth.uid(), approved_at = now(),
    updated_at = now() where merchant_id = v_merchant returning * into p;
  insert into public.mkt_profile_versions (merchant_id, version, inputs, profile, approved_by, approved_at)
  values (v_merchant, p.version, p.inputs, p.profile, auth.uid(), now());
  perform public.log_audit('ai_marketing.profile_approve', 'mkt_profile', v_merchant::text, null, null, jsonb_build_object('version', p.version));
  return public._mkt_profile_json(p);
end;
$$;

-- Asks the AI to write (or rewrite) the profile. p_request: the screen's own id for this press, so a double click
-- makes one job.
create or replace function public.mkt_profile_generate(p_request uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  p public.mkt_profiles;
  v jsonb;
begin
  perform public.require_permission('ai_marketing.create');
  perform public.require_feature('ai_marketing');
  if p_request is null then
    raise exception 'VALIDATION: missing request id' using errcode = '22023';
  end if;
  select * into p from public.mkt_profiles where merchant_id = v_merchant for update;
  if p.merchant_id is null or coalesce(p.inputs ->> 'business_name', '') = '' then
    raise exception 'VALIDATION: save the business details first' using errcode = '22023';
  end if;
  if exists (select 1 from public.mkt_jobs where merchant_id = v_merchant and kind = 'PROFILE_GENERATE' and status in ('QUEUED', 'RUNNING')
             and idempotency_key <> 'profile:' || p_request) then
    raise exception 'VALIDATION: the profile is being written already' using errcode = '22023';
  end if;
  v := public._mkt_job_enqueue('PROFILE_GENERATE', jsonb_build_object('version', p.version), 'profile:' || p_request);
  if (v ->> 'ok')::boolean and not (v ->> 'existing')::boolean then
    update public.mkt_profiles set status = 'GENERATING', updated_at = now() where merchant_id = v_merchant;
  end if;
  return v;
end;
$$;

-- Reads the website the owner gave (public addresses only, done by the server).
create or replace function public.mkt_website_import(p_request uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  p public.mkt_profiles;
  v jsonb;
begin
  perform public.require_permission('ai_marketing.manage');
  perform public.require_feature('ai_marketing');
  if p_request is null then
    raise exception 'VALIDATION: missing request id' using errcode = '22023';
  end if;
  select * into p from public.mkt_profiles where merchant_id = v_merchant for update;
  if p.merchant_id is null or coalesce(p.inputs ->> 'website', '') = '' then
    raise exception 'VALIDATION: save the website address first' using errcode = '22023';
  end if;
  if exists (select 1 from public.mkt_jobs where merchant_id = v_merchant and kind = 'WEBSITE_IMPORT' and status in ('QUEUED', 'RUNNING')
             and idempotency_key <> 'website:' || p_request) then
    raise exception 'VALIDATION: the website is being read already' using errcode = '22023';
  end if;
  v := public._mkt_job_enqueue('WEBSITE_IMPORT', jsonb_build_object('url', p.inputs ->> 'website'), 'website:' || p_request);
  if (v ->> 'ok')::boolean and not (v ->> 'existing')::boolean then
    update public.mkt_profiles set website = coalesce(website, '{}'::jsonb) || jsonb_build_object('status', 'QUEUED', 'url', p.inputs ->> 'website',
      'error', null), updated_at = now() where merchant_id = v_merchant;
  end if;
  return v;
end;
$$;

-- Cancels a job that has not started; its credits go back.
create or replace function public.mkt_job_cancel(p_job uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  j public.mkt_jobs;
begin
  perform public.require_permission('ai_marketing.create');
  select * into j from public.mkt_jobs where id = p_job and merchant_id = public.current_merchant_id() for update;
  if j.id is null then
    raise exception 'NOT_FOUND: no such job' using errcode = 'P0002';
  end if;
  if j.status <> 'QUEUED' then
    raise exception 'VALIDATION: only a job that has not started can be cancelled' using errcode = '22023';
  end if;
  update public.mkt_jobs set status = 'CANCELLED', finished_at = now(), updated_at = now() where id = j.id returning * into j;
  if j.hold_id is not null then perform public._ai_release(j.hold_id, 'Cancelled'); end if;
  if j.kind = 'PROFILE_GENERATE' then
    update public.mkt_profiles set status = case when profile is null then 'DRAFT' when approved_at is not null and not edited then 'APPROVED' else 'REVIEW' end
    where merchant_id = j.merchant_id and status = 'GENERATING';
  end if;
  return public._mkt_job_json(j);
end;
$$;

create or replace function public.mkt_jobs_list(p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('ai_marketing.view');
  return coalesce((select jsonb_agg(public._mkt_job_json(j) order by j.created_at desc)
    from (select * from public.mkt_jobs where merchant_id = public.current_merchant_id() order by created_at desc
          limit greatest(least(coalesce(p_limit, 30), 100), 1)) j), '[]'::jsonb);
end;
$$;

create or replace function public.mkt_knowledge_list(p_q text default null, p_kind text default null, p_status text default 'ACTIVE')
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
begin
  perform public.require_permission('ai_marketing.view');
  perform public.require_feature('ai_marketing');
  return coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'title', k.title, 'body', k.body, 'source_url', k.source_url,
      'status', k.status, 'updated_at', k.updated_at) order by k.updated_at desc)
    from (select * from public.mkt_knowledge
          where merchant_id = public.current_merchant_id()
            and (p_status is null or status = p_status)
            and (p_kind is null or kind = p_kind)
            and (v_q is null or title ilike '%' || v_q || '%' or body ilike '%' || v_q || '%')
          order by updated_at desc limit 300) k), '[]'::jsonb);
end;
$$;

create or replace function public.mkt_knowledge_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'NOTE');
  k public.mkt_knowledge;
begin
  perform public.require_permission('ai_marketing.manage');
  perform public.require_feature('ai_marketing');
  if v_kind not in ('NOTE', 'DOCUMENT', 'PRODUCT', 'CORRECTION', 'PREFERENCE', 'COMPETITOR') then
    raise exception 'VALIDATION: choose what kind of knowledge this is' using errcode = '22023';
  end if;
  if coalesce(btrim(p ->> 'title'), '') = '' or coalesce(btrim(p ->> 'body'), '') = '' then
    raise exception 'VALIDATION: a title and the text are needed' using errcode = '22023';
  end if;
  if length(p ->> 'body') > 20000 then
    raise exception 'VALIDATION: the text is longer than 20,000 characters' using errcode = '22023';
  end if;
  if v_id is null then
    if (select count(*) from public.mkt_knowledge where merchant_id = v_merchant and status = 'ACTIVE') >= 300 then
      raise exception 'VALIDATION: up to 300 knowledge entries; archive some first' using errcode = '22023';
    end if;
    insert into public.mkt_knowledge (merchant_id, kind, title, body, source_url, created_by)
    values (v_merchant, v_kind, left(btrim(p ->> 'title'), 200), btrim(p ->> 'body'), left(nullif(btrim(p ->> 'source_url'), ''), 500), auth.uid())
    returning * into k;
  else
    update public.mkt_knowledge set kind = v_kind, title = left(btrim(p ->> 'title'), 200), body = btrim(p ->> 'body'),
      source_url = left(nullif(btrim(p ->> 'source_url'), ''), 500), status = 'ACTIVE', updated_at = now()
    where id = v_id and merchant_id = v_merchant returning * into k;
    if k.id is null then
      raise exception 'NOT_FOUND: no such knowledge entry' using errcode = 'P0002';
    end if;
  end if;
  return jsonb_build_object('id', k.id, 'kind', k.kind, 'title', k.title, 'body', k.body, 'source_url', k.source_url, 'status', k.status,
    'updated_at', k.updated_at);
end;
$$;

create or replace function public.mkt_knowledge_archive(p_id uuid, p_archived boolean default true)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('ai_marketing.manage');
  update public.mkt_knowledge set status = case when coalesce(p_archived, true) then 'ARCHIVED' else 'ACTIVE' end, updated_at = now()
  where id = p_id and merchant_id = public.current_merchant_id();
  if not found then
    raise exception 'NOT_FOUND: no such knowledge entry' using errcode = 'P0002';
  end if;
end;
$$;

-- ---------------------------------------------------------------- 9. what the server reads and writes for jobs
-- What the AI needs to write the profile: the answers, the website, the store's products and best sellers, the
-- knowledge. Read as the store in context.
create or replace function public.mkt_profile_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  p public.mkt_profiles;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into p from public.mkt_profiles where merchant_id = v_merchant;
  return jsonb_build_object(
    'store_name', (select name from public.merchants where id = v_merchant),
    'inputs', coalesce(p.inputs, '{}'::jsonb),
    'website', p.website,
    'previous', p.profile,
    -- The catalogue as customers see it: names, categories, price range (no costs).
    'products', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'category', x.category, 'price', x.price, 'about', x.about,
        'sold_90d', coalesce(x.sold, 0)) order by x.sold desc nulls last, x.name)
      from (select pr.name, c.name as category, pr.price, left(regexp_replace(coalesce(pr.description, ''), '<[^>]*>', ' ', 'g'), 300) as about,
              (select sum(oi.quantity) from public.order_items oi join public.orders o on o.id = oi.order_id
               where oi.product_id = pr.id and o.merchant_id = v_merchant and o.created_at > now() - interval '90 days') as sold
            from public.products pr left join public.categories c on c.id = pr.category_id
            where pr.merchant_id = v_merchant and pr.status = 'ACTIVE'
            order by sold desc nulls last, pr.created_at desc limit 60) x), '[]'::jsonb),
    'knowledge', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'title', k.title, 'body', left(k.body, 4000)) order by k.updated_at desc)
      from (select * from public.mkt_knowledge where merchant_id = v_merchant and status = 'ACTIVE' order by updated_at desc limit 200) k), '[]'::jsonb));
end;
$$;

-- The AI's profile, written by a job that still holds its lease.
create or replace function public.mkt_profile_store_generated(p_job uuid, p_lease uuid, p_profile jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.mkt_jobs where id = p_job and merchant_id = public.current_merchant_id() and status = 'RUNNING'
                 and lease_id = p_lease and kind = 'PROFILE_GENERATE') then
    raise exception 'VALIDATION: the job no longer holds its lease' using errcode = '22023';
  end if;
  if p_profile is null or jsonb_typeof(p_profile) <> 'object' or length(p_profile::text) > 131072 then
    raise exception 'VALIDATION: not a profile' using errcode = '22023';
  end if;
  update public.mkt_profiles set profile = p_profile, status = 'REVIEW', edited = false, generated_at = now(), updated_at = now()
  where merchant_id = public.current_merchant_id();
end;
$$;

-- Puts the profile back as it was when its job failed for good (from the server, after mkt_job_fail).
create or replace function public.mkt_profile_generate_failed(p_job uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  update public.mkt_profiles set status = case when profile is null then 'DRAFT' when approved_at is not null and not edited then 'APPROVED' else 'REVIEW' end,
    updated_at = now()
  where merchant_id = public.current_merchant_id() and status = 'GENERATING'
    and exists (select 1 from public.mkt_jobs where id = p_job and merchant_id = public.current_merchant_id() and status in ('FAILED', 'DEAD', 'CANCELLED'));
end;
$$;

-- What was read from the website: a summary on the profile, each page as knowledge (the last import replaces the
-- pages of the one before).
create or replace function public.mkt_website_store(p_job uuid, p_lease uuid, p_site jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  pg jsonb;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.mkt_jobs where id = p_job and merchant_id = v_merchant and status = 'RUNNING'
                 and lease_id = p_lease and kind = 'WEBSITE_IMPORT') then
    raise exception 'VALIDATION: the job no longer holds its lease' using errcode = '22023';
  end if;
  if p_site is null or jsonb_typeof(p_site -> 'pages') <> 'array' then
    raise exception 'VALIDATION: not a website import' using errcode = '22023';
  end if;
  update public.mkt_profiles set website = jsonb_build_object('status', 'DONE', 'url', p_site ->> 'url', 'fetched_at', now(),
      'pages', coalesce((select jsonb_agg(jsonb_build_object('url', left(x ->> 'url', 500), 'title', left(x ->> 'title', 200),
        'description', left(x ->> 'description', 400))) from (select x from jsonb_array_elements(p_site -> 'pages') x limit 25) s), '[]'::jsonb)),
    updated_at = now()
  where merchant_id = v_merchant;
  delete from public.mkt_knowledge where merchant_id = v_merchant and kind = 'WEBSITE_PAGE';
  for pg in select x from jsonb_array_elements(p_site -> 'pages') x limit 25 loop
    if coalesce(btrim(pg ->> 'text'), '') <> '' then
      insert into public.mkt_knowledge (merchant_id, kind, title, body, source_url)
      values (v_merchant, 'WEBSITE_PAGE', left(coalesce(nullif(btrim(pg ->> 'title'), ''), pg ->> 'url', 'Website page'), 200),
              left(btrim(pg ->> 'text'), 20000), left(pg ->> 'url', 500));
    end if;
  end loop;
end;
$$;

-- The website import failed for good: say so on the profile.
create or replace function public.mkt_website_failed(p_job uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  update public.mkt_profiles set website = coalesce(website, '{}'::jsonb) || jsonb_build_object('status', 'FAILED', 'error', left(p_error, 300)),
    updated_at = now()
  where merchant_id = public.current_merchant_id()
    and exists (select 1 from public.mkt_jobs where id = p_job and merchant_id = public.current_merchant_id() and kind = 'WEBSITE_IMPORT');
end;
$$;

-- ---------------------------------------------------------------- 10. Super Admin → AI Costs & Limits
-- Cross-store views and platform-wide settings: they check the platform permission and the stores the employee may
-- see themselves, so they keep the migration owner.
insert into public.tenancy_exempt_functions (name, reason) values
  ('_platform_ai_guard', 'Checks platform-wide AI budgets (spending across stores) for one store; returns only yes or no and a reason'),
  ('_platform_ai_budget_spent', 'Sums one AI budget''s spending in its period (across stores for platform budgets); a number only'),
  ('_platform_mkt_running', 'Counts AI Marketing jobs running now across stores (the cap on jobs at once); a number only'),
  ('_platform_ai_guard_settings', 'Reads the platform''s AI cost switches (kill switch, charging, taka rate, job limits) for any store'),
  ('platform_mkt_jobs_due', 'Tells pg_cron whether any store has an AI Marketing job due (yes or no)'),
  ('platform_mkt_due_stores', 'The server only: the stores with an AI Marketing job due; it then works each as that store'),
  ('platform_ai_costs', 'Super Admin: AI costs across stores; checks the platform permission and the stores the employee may see'),
  ('platform_ai_profitability', 'Super Admin: revenue against AI cost per store; checks the platform permission and the stores the employee may see'),
  ('platform_ai_pricing', 'Super Admin: the AI price list, credit rules, budgets and switches; checks the platform permission'),
  ('platform_ai_price_save', 'Super Admin: saves an AI price; platform-wide, checks the permission and every-store scope'),
  ('platform_ai_price_delete', 'Super Admin: removes an AI price; platform-wide, checks the permission and every-store scope'),
  ('platform_ai_rule_save', 'Super Admin: saves a credit rule; platform-wide, checks the permission and every-store scope'),
  ('platform_ai_budget_save', 'Super Admin: saves an AI budget; platform-wide, checks the permission and every-store scope'),
  ('platform_ai_budget_delete', 'Super Admin: removes an AI budget; platform-wide, checks the permission and every-store scope'),
  ('platform_ai_guard_save', 'Super Admin: the kill switch, charging, the taka rate and the job limits; platform-wide, checks the permission and every-store scope'),
  ('platform_ai_simulate', 'Super Admin: estimates a plan''s AI margin from the price list and credit rules; checks the platform permission'),
  ('platform_ai_jobs', 'Super Admin: AI Marketing jobs across stores; checks the platform permission and the stores the employee may see'),
  ('platform_ai_job_action', 'Super Admin: retries or cancels one store''s AI Marketing job; checks the platform permission and that store')
on conflict (name) do nothing;

create or replace function public._platform_ai_rate()
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(nullif(public._platform_ai_guard_settings() ->> 'usd_bdt', '')::numeric, 122)
$$;

create or replace function public.platform_ai_costs(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_from timestamptz := coalesce(p_from, (now() at time zone 'Asia/Dhaka')::date - 29)::timestamp at time zone 'Asia/Dhaka';
  v_to timestamptz := (coalesce(p_to, (now() at time zone 'Asia/Dhaka')::date) + 1)::timestamp at time zone 'Asia/Dhaka';
begin
  perform public._platform_require('ai_costs', 'view');
  if v_to - v_from > interval '370 days' then
    raise exception 'VALIDATION: choose at most a year' using errcode = '22023';
  end if;
  return (
    with e as (
      select x.*, coalesce(x.actual_usd, x.est_usd) as usd from public.ai_cost_events x
      where x.created_at >= v_from and x.created_at < v_to and x.merchant_id in (select public._platform_merchant_ids())
    )
    select jsonb_build_object(
      'from', v_from, 'to', v_to, 'usd_bdt', public._platform_ai_rate(),
      'total', jsonb_build_object('usd', coalesce(round(sum(usd), 4), 0), 'calls', count(*), 'unpriced', count(*) filter (where usd is null),
        'input_tokens', coalesce(sum(input_tokens), 0), 'output_tokens', coalesce(sum(output_tokens), 0), 'failed', count(*) filter (where status = 'FAILED'),
        'retries', count(*) filter (where retry)),
      'today', (select coalesce(round(sum(usd), 4), 0) from e where created_at >= public._ai_period_start('DAY')),
      'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'usd', usd, 'calls', calls) order by d) from (
          select (created_at at time zone 'Asia/Dhaka')::date d, round(sum(usd), 4) usd, count(*) calls from e group by 1) s), '[]'::jsonb),
      'by_provider', coalesce((select jsonb_agg(jsonb_build_object('provider', provider, 'usd', usd, 'calls', calls) order by usd desc nulls last) from (
          select coalesce(provider, 'UNKNOWN') provider, round(sum(usd), 4) usd, count(*) calls from e group by 1) s), '[]'::jsonb),
      'by_model', coalesce((select jsonb_agg(jsonb_build_object('model', model, 'provider', provider, 'usd', usd, 'calls', calls, 'unpriced', unpriced)
          order by usd desc nulls last) from (
          select coalesce(model, 'unknown') model, max(provider) provider, round(sum(usd), 4) usd, count(*) calls, count(*) filter (where usd is null) unpriced
          from e group by 1) s), '[]'::jsonb),
      'by_operation', coalesce((select jsonb_agg(jsonb_build_object('operation', operation, 'usd', usd, 'calls', calls) order by usd desc nulls last) from (
          select operation, round(sum(usd), 4) usd, count(*) calls from e group by 1) s), '[]'::jsonb),
      'by_store', coalesce((select jsonb_agg(jsonb_build_object('merchant_id', merchant_id, 'name', (select name from public.merchants m where m.id = s.merchant_id),
          'usd', usd, 'calls', calls) order by usd desc nulls last) from (
          select merchant_id, round(sum(usd), 4) usd, count(*) calls from e group by 1 order by 2 desc nulls last limit 50) s), '[]'::jsonb),
      'unpriced_models', coalesce((select jsonb_agg(distinct coalesce(model, 'unknown')) from e where usd is null), '[]'::jsonb))
    from e);
end;
$$;

-- Each store's revenue (paid invoices: plan and credits) against what its AI cost, in taka.
create or replace function public.platform_ai_profitability(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_from timestamptz := coalesce(p_from, (now() at time zone 'Asia/Dhaka')::date - 29)::timestamp at time zone 'Asia/Dhaka';
  v_to timestamptz := (coalesce(p_to, (now() at time zone 'Asia/Dhaka')::date) + 1)::timestamp at time zone 'Asia/Dhaka';
  v_rate numeric := public._platform_ai_rate();
  v_can_billing boolean := public.platform_can('subscriptions', 'view');
begin
  perform public._platform_require('ai_costs', 'view');
  if v_to - v_from > interval '370 days' then
    raise exception 'VALIDATION: choose at most a year' using errcode = '22023';
  end if;
  return jsonb_build_object('from', v_from, 'to', v_to, 'usd_bdt', v_rate, 'revenue_shown', v_can_billing,
    'stores', coalesce((select jsonb_agg(row_to_json(s)::jsonb order by s.cost_bdt desc) from (
      select m.id as merchant_id, m.name,
        (select p.code from public.subscriptions su join public.plans p on p.id = su.plan_id where su.merchant_id = m.id and su.ended_at is null limit 1) as plan,
        m.ai_unlimited as owner_plan,
        case when v_can_billing then coalesce((select sum(i.amount_paid) from public.billing_invoices i where i.merchant_id = m.id and i.status = 'PAID'
          and i.paid_at >= v_from and i.paid_at < v_to), 0) end as revenue_bdt,
        round(coalesce(c.usd, 0), 4) as cost_usd,
        round(coalesce(c.usd, 0) * v_rate, 2) as cost_bdt,
        coalesce(c.unpriced, 0) as unpriced_calls,
        case when v_can_billing and coalesce((select sum(i.amount_paid) from public.billing_invoices i where i.merchant_id = m.id and i.status = 'PAID'
          and i.paid_at >= v_from and i.paid_at < v_to), 0) > 0
          then round(100 * coalesce(c.usd, 0) * v_rate / (select sum(i.amount_paid) from public.billing_invoices i where i.merchant_id = m.id
            and i.status = 'PAID' and i.paid_at >= v_from and i.paid_at < v_to), 1) end as cost_pct
      from public.merchants m
      join lateral (select sum(coalesce(e.actual_usd, e.est_usd)) usd, count(*) filter (where coalesce(e.actual_usd, e.est_usd) is null) unpriced
                    from public.ai_cost_events e where e.merchant_id = m.id and e.created_at >= v_from and e.created_at < v_to) c on true
      where m.id in (select public._platform_merchant_ids()) and (c.usd > 0 or c.unpriced > 0)
    ) s), '[]'::jsonb));
end;
$$;

create or replace function public.platform_ai_pricing()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._platform_require('ai_costs', 'view');
  return jsonb_build_object(
    'guard', public._platform_ai_guard_settings(),
    'prices', coalesce((select jsonb_agg(row_to_json(p)::jsonb order by p.provider, p.model, p.unit, p.effective_from desc) from public.ai_price_list p), '[]'::jsonb),
    'rules', coalesce((select jsonb_agg(row_to_json(r)::jsonb || jsonb_build_object('estimate_credits', public._ai_credits_for(r, 1, r.est_usd))
      order by r.operation) from public.ai_credit_rules r), '[]'::jsonb),
    'budgets', coalesce((select jsonb_agg(row_to_json(b)::jsonb || jsonb_build_object('spent_usd', round(public._platform_ai_budget_spent(b), 4),
      'store_name', case when b.scope = 'STORE' then (select name from public.merchants where id::text = b.scope_key) end)
      order by b.scope, b.period) from public.ai_budgets b), '[]'::jsonb),
    'queues', jsonb_build_array('ai', 'scrape', 'video', 'render', 'publish', 'sync', 'report', 'notify'));
end;
$$;

create or replace function public.platform_ai_price_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.ai_price_list;
begin
  perform public._platform_require('ai_costs', 'manage');
  perform public._platform_require_all_stores();
  if coalesce((p ->> 'usd'), '') !~ '^[0-9]+(\.[0-9]+)?$' then
    raise exception 'VALIDATION: the price must be a number of dollars (0 or more)' using errcode = '22023';
  end if;
  insert into public.ai_price_list (provider, model, unit, usd, effective_from, source, updated_by)
  values (upper(btrim(p ->> 'provider')), lower(btrim(p ->> 'model')), p ->> 'unit', (p ->> 'usd')::numeric,
          coalesce(nullif(p ->> 'effective_from', '')::timestamptz, now()), left(nullif(btrim(p ->> 'source'), ''), 300), auth.uid())
  on conflict (provider, model, unit, effective_from) do update set usd = excluded.usd, source = excluded.source, updated_by = auth.uid(), updated_at = now()
  returning * into r;
  perform public._platform_log('ai_costs.price_save', null, 'ai_price_list', r.id::text, null, null, row_to_json(r)::jsonb);
  return row_to_json(r)::jsonb;
end;
$$;

create or replace function public.platform_ai_price_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.ai_price_list;
begin
  perform public._platform_require('ai_costs', 'manage');
  perform public._platform_require_all_stores();
  delete from public.ai_price_list where id = p_id returning * into r;
  if r.id is null then
    raise exception 'NOT_FOUND: no such price' using errcode = 'P0002';
  end if;
  perform public._platform_log('ai_costs.price_delete', null, 'ai_price_list', r.id::text, null, row_to_json(r)::jsonb, null);
end;
$$;

create or replace function public.platform_ai_rule_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  old public.ai_credit_rules;
  r public.ai_credit_rules;
begin
  perform public._platform_require('ai_costs', 'manage');
  perform public._platform_require_all_stores();
  select * into old from public.ai_credit_rules where operation = p ->> 'operation';
  if old.operation is null then
    raise exception 'NOT_FOUND: no such operation' using errcode = 'P0002';
  end if;
  update public.ai_credit_rules set
    name = coalesce(nullif(btrim(p ->> 'name'), ''), name),
    mode = coalesce(nullif(p ->> 'mode', ''), mode),
    credits = coalesce((p ->> 'credits')::integer, credits),
    per_unit = coalesce((p ->> 'per_unit')::numeric, per_unit),
    markup = coalesce((p ->> 'markup')::numeric, markup),
    est_usd = coalesce((p ->> 'est_usd')::numeric, est_usd),
    min_credits = coalesce((p ->> 'min_credits')::integer, min_credits),
    max_credits = case when p ? 'max_credits' then nullif(p ->> 'max_credits', '')::integer else max_credits end,
    free_monthly = coalesce((p ->> 'free_monthly')::integer, free_monthly),
    charge_retries = coalesce((p ->> 'charge_retries')::boolean, charge_retries),
    refund_on_failure = coalesce((p ->> 'refund_on_failure')::boolean, refund_on_failure),
    active = coalesce((p ->> 'active')::boolean, active),
    note = case when p ? 'note' then left(nullif(btrim(p ->> 'note'), ''), 500) else note end,
    updated_by = auth.uid(), updated_at = now()
  where operation = old.operation returning * into r;
  perform public._platform_log('ai_costs.rule_save', null, 'ai_credit_rules', r.operation, null, row_to_json(old)::jsonb, row_to_json(r)::jsonb);
  return row_to_json(r)::jsonb;
end;
$$;

create or replace function public.platform_ai_budget_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_scope text := upper(coalesce(p ->> 'scope', ''));
  v_key text := nullif(btrim(coalesce(p ->> 'scope_key', '')), '');
  old public.ai_budgets;
  b public.ai_budgets;
begin
  perform public._platform_require('ai_costs', 'manage');
  perform public._platform_require_all_stores();
  if v_scope = 'GLOBAL' then v_key := null; end if;
  if v_scope = 'STORE' and (v_key is null or not exists (select 1 from public.merchants where id::text = v_key)) then
    raise exception 'VALIDATION: choose a store' using errcode = '22023';
  end if;
  if v_scope = 'PLAN' and (v_key is null or not exists (select 1 from public.plans where code = v_key)) then
    raise exception 'VALIDATION: choose a plan' using errcode = '22023';
  end if;
  if v_scope in ('PROVIDER', 'OPERATION') and v_key is null then
    raise exception 'VALIDATION: say which %', lower(v_scope) using errcode = '22023';
  end if;
  if coalesce(p ->> 'limit_usd', '') !~ '^[0-9]+(\.[0-9]+)?$' then
    raise exception 'VALIDATION: the limit must be a number of dollars' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.ai_budgets (scope, scope_key, period, limit_usd, action, warn_pct, active, note, updated_by)
    values (v_scope, v_key, upper(p ->> 'period'), (p ->> 'limit_usd')::numeric, coalesce(nullif(upper(p ->> 'action'), ''), 'BLOCK'),
            coalesce((p ->> 'warn_pct')::integer, 80), coalesce((p ->> 'active')::boolean, true), left(nullif(btrim(p ->> 'note'), ''), 300), auth.uid())
    returning * into b;
  else
    select * into old from public.ai_budgets where id = v_id;
    update public.ai_budgets set scope = v_scope, scope_key = v_key, period = upper(p ->> 'period'), limit_usd = (p ->> 'limit_usd')::numeric,
      action = coalesce(nullif(upper(p ->> 'action'), ''), action), warn_pct = coalesce((p ->> 'warn_pct')::integer, warn_pct),
      active = coalesce((p ->> 'active')::boolean, active), note = left(nullif(btrim(p ->> 'note'), ''), 300), updated_by = auth.uid(), updated_at = now()
    where id = v_id returning * into b;
    if b.id is null then
      raise exception 'NOT_FOUND: no such budget' using errcode = 'P0002';
    end if;
  end if;
  perform public._platform_log('ai_costs.budget_save', case when b.scope = 'STORE' then b.scope_key::uuid end, 'ai_budgets', b.id::text, null,
    case when old.id is not null then row_to_json(old)::jsonb end, row_to_json(b)::jsonb);
  return row_to_json(b)::jsonb;
end;
$$;

create or replace function public.platform_ai_budget_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  b public.ai_budgets;
begin
  perform public._platform_require('ai_costs', 'manage');
  perform public._platform_require_all_stores();
  delete from public.ai_budgets where id = p_id returning * into b;
  if b.id is null then
    raise exception 'NOT_FOUND: no such budget' using errcode = 'P0002';
  end if;
  perform public._platform_log('ai_costs.budget_delete', null, 'ai_budgets', b.id::text, null, row_to_json(b)::jsonb, null);
end;
$$;

-- The switches. Turning the kill switch on needs a reason; turning charging on makes the credit type show in stores'
-- credit lists.
create or replace function public.platform_ai_guard_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  old jsonb := public._platform_ai_guard_settings();
  v jsonb := old;
  v_kill boolean;
  v_paused jsonb;
begin
  perform public._platform_require('ai_costs', 'manage');
  perform public._platform_require_all_stores();
  if p ? 'kill_switch' then
    v_kill := (p ->> 'kill_switch')::boolean;
    if v_kill and coalesce(btrim(p ->> 'kill_reason'), '') = '' then
      raise exception 'VALIDATION: say why AI Marketing is being stopped' using errcode = '22023';
    end if;
    v := v || jsonb_build_object('kill_switch', v_kill, 'kill_reason', case when v_kill then left(btrim(p ->> 'kill_reason'), 300) end,
      'killed_by', case when v_kill then (select email from public.platform_staff where user_id = auth.uid()) end,
      'killed_at', case when v_kill then now() end);
  end if;
  if p ? 'usd_bdt' then
    if coalesce(p ->> 'usd_bdt', '') !~ '^[0-9]+(\.[0-9]+)?$' or (p ->> 'usd_bdt')::numeric not between 50 and 500 then
      raise exception 'VALIDATION: taka per dollar must be between 50 and 500' using errcode = '22023';
    end if;
    v := v || jsonb_build_object('usd_bdt', (p ->> 'usd_bdt')::numeric);
  end if;
  if p ? 'charging' then
    v := v || jsonb_build_object('charging', (p ->> 'charging')::boolean);
    update public.credit_types set used_by = case when (p ->> 'charging')::boolean then 'AI Marketing' end where code = 'MARKETING';
  end if;
  if p ? 'max_running_jobs' then
    if (p ->> 'max_running_jobs')::integer not between 1 and 200 then
      raise exception 'VALIDATION: jobs at once must be between 1 and 200' using errcode = '22023';
    end if;
    v := v || jsonb_build_object('max_running_jobs', (p ->> 'max_running_jobs')::integer);
  end if;
  if p ? 'paused_queues' then
    select coalesce(jsonb_agg(distinct q), '[]'::jsonb) into v_paused
    from jsonb_array_elements_text(p -> 'paused_queues') q where q in ('ai', 'scrape', 'video', 'render', 'publish', 'sync', 'report', 'notify');
    v := v || jsonb_build_object('paused_queues', v_paused);
  end if;
  update public.platform_settings set value = v, updated_by = auth.uid(), updated_at = now() where key = 'ai_cost_guard';
  perform public._platform_log(case when coalesce((v ->> 'kill_switch')::boolean, false) and not coalesce((old ->> 'kill_switch')::boolean, false)
      then 'ai_costs.kill_switch_on' when not coalesce((v ->> 'kill_switch')::boolean, false) and coalesce((old ->> 'kill_switch')::boolean, false)
      then 'ai_costs.kill_switch_off' else 'ai_costs.guard_save' end,
    null, 'platform_settings', 'ai_cost_guard', v ->> 'kill_reason', old, v);
  return v;
end;
$$;

-- A plan's AI margin before it is published: the plan price and what a typical store would use each month.
-- p: {plan_price_bdt, credits_price_bdt (what a store pays per credit, default 1), usage: [{operation, count, units}]}.
create or replace function public.platform_ai_simulate(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rate numeric := public._platform_ai_rate();
  v_credit_bdt numeric := coalesce(nullif(p ->> 'credits_price_bdt', '')::numeric, 1);
  v_plan numeric := coalesce(nullif(p ->> 'plan_price_bdt', '')::numeric, 0);
  u jsonb;
  r public.ai_credit_rules;
  v_count numeric;
  v_units numeric;
  v_lines jsonb := '[]'::jsonb;
  v_cost numeric := 0;
  v_credits numeric := 0;
  v_line_cost numeric;
  v_line_credits numeric;
begin
  perform public._platform_require('ai_costs', 'view');
  for u in select x from jsonb_array_elements(coalesce(p -> 'usage', '[]'::jsonb)) x limit 30 loop
    select * into r from public.ai_credit_rules where operation = u ->> 'operation';
    continue when r.operation is null;
    v_count := greatest(coalesce((u ->> 'count')::numeric, 0), 0);
    v_units := greatest(coalesce((u ->> 'units')::numeric, 1), 0);
    -- Per-unit operations cost their estimate per unit.
    v_line_cost := v_count * r.est_usd * case when r.mode = 'PER_UNIT' then v_units else 1 end;
    v_line_credits := v_count * public._ai_credits_for(r, v_units, r.est_usd * case when r.mode = 'PER_UNIT' then v_units else 1 end);
    v_cost := v_cost + v_line_cost;
    v_credits := v_credits + v_line_credits;
    v_lines := v_lines || jsonb_build_object('operation', r.operation, 'name', r.name, 'count', v_count, 'units', v_units,
      'cost_usd', round(v_line_cost, 4), 'cost_bdt', round(v_line_cost * v_rate, 2), 'credits', v_line_credits);
  end loop;
  return jsonb_build_object('usd_bdt', v_rate, 'lines', v_lines,
    'cost_usd', round(v_cost, 4), 'cost_bdt', round(v_cost * v_rate, 2),
    'credits', v_credits, 'credits_bdt', round(v_credits * v_credit_bdt, 2),
    'plan_price_bdt', v_plan,
    'revenue_bdt', round(v_plan + v_credits * v_credit_bdt, 2),
    'margin_bdt', round(v_plan + v_credits * v_credit_bdt - v_cost * v_rate, 2),
    'margin_pct', case when v_plan + v_credits * v_credit_bdt > 0
      then round(100 * (v_plan + v_credits * v_credit_bdt - v_cost * v_rate) / (v_plan + v_credits * v_credit_bdt), 1) end);
end;
$$;

create or replace function public.platform_ai_jobs(p_status text default null, p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._platform_require('ai_costs', 'view');
  return jsonb_build_object(
    'guard', public._platform_ai_guard_settings(),
    'running_now', public._platform_mkt_running(),
    'counts', coalesce((select jsonb_agg(jsonb_build_object('queue', queue, 'status', status, 'jobs', n)) from (
        select queue, case when status = 'QUEUED' and run_after > now() then 'DELAYED' else status end status, count(*) n
        from public.mkt_jobs where merchant_id in (select public._platform_merchant_ids())
          and (status in ('QUEUED', 'RUNNING') or finished_at > now() - interval '7 days')
        group by 1, 2) s), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'merchant_id', j.merchant_id,
        'store', (select name from public.merchants m where m.id = j.merchant_id), 'kind', j.kind, 'queue', j.queue, 'status', j.status,
        'attempts', j.attempts, 'max_attempts', j.max_attempts, 'error', j.error, 'run_after', j.run_after, 'lease_until', j.lease_until,
        'cost_usd', j.cost_usd, 'created_at', j.created_at, 'finished_at', j.finished_at) order by j.created_at desc)
      from (select * from public.mkt_jobs
            where merchant_id in (select public._platform_merchant_ids())
              and (p_status is null or status = p_status or (p_status = 'DELAYED' and status = 'QUEUED' and run_after > now()))
            order by created_at desc limit greatest(least(coalesce(p_limit, 100), 500), 1)) j), '[]'::jsonb));
end;
$$;

-- RETRY a dead or failed job (its credits are held again), or CANCEL a waiting or running one (credits back).
create or replace function public.platform_ai_job_action(p_job uuid, p_action text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  j public.mkt_jobs;
  h public.ai_credit_holds;
  v_n integer;
begin
  select * into j from public.mkt_jobs where id = p_job;
  if j.id is null then
    raise exception 'NOT_FOUND: no such job' using errcode = 'P0002';
  end if;
  perform public._platform_require('ai_costs', 'manage', j.merchant_id);
  -- The store's own rows: act as that store.
  perform set_config('app.merchant_id', j.merchant_id::text, true);
  select * into j from public.mkt_jobs where id = p_job for update;
  if upper(p_action) = 'RETRY' then
    if j.status not in ('DEAD', 'FAILED') then
      raise exception 'VALIDATION: only a dead or failed job can be tried again' using errcode = '22023';
    end if;
    select count(*) into v_n from public.ai_credit_holds where job_id = j.id;
    h := public._ai_hold(j.merchant_id, j.operation, null, null, 'job:' || j.id || ':retry:' || v_n, j.id, auth.uid());
    update public.mkt_jobs set status = 'QUEUED', attempts = 0, error = null, run_after = now(), finished_at = null, hold_id = h.id, updated_at = now()
    where id = j.id returning * into j;
  elsif upper(p_action) = 'CANCEL' then
    if j.status not in ('QUEUED', 'RUNNING') then
      raise exception 'VALIDATION: only a waiting or running job can be cancelled' using errcode = '22023';
    end if;
    update public.mkt_jobs set status = 'CANCELLED', lease_id = null, lease_until = null, finished_at = now(), updated_at = now(),
      error = left('Cancelled by Fullfilio' || coalesce(': ' || nullif(btrim(p_reason), ''), ''), 1000)
    where id = j.id returning * into j;
    if j.hold_id is not null then perform public._ai_release(j.hold_id, 'Cancelled by Fullfilio'); end if;
    if j.kind = 'PROFILE_GENERATE' then
      update public.mkt_profiles set status = case when profile is null then 'DRAFT' when approved_at is not null and not edited then 'APPROVED' else 'REVIEW' end
      where merchant_id = j.merchant_id and status = 'GENERATING';
    end if;
  else
    raise exception 'VALIDATION: RETRY or CANCEL' using errcode = '22023';
  end if;
  perform public._platform_log('ai_costs.job_' || lower(p_action), j.merchant_id, 'mkt_jobs', j.id::text, nullif(btrim(p_reason), ''), null,
    jsonb_build_object('status', j.status));
  return jsonb_build_object('id', j.id, 'status', j.status);
end;
$$;

-- ---------------------------------------------------------------- 11. grants
revoke all on function public._ai_model_provider(text), public._ai_unit_price(text, text, text, timestamptz),
  public._ai_cost_usd(text, text, integer, integer, numeric, text, timestamptz), public._ai_cost_insert(uuid, jsonb),
  public._platform_ai_guard_settings(), public._ai_period_start(text), public._platform_ai_budget_spent(public.ai_budgets),
  public._platform_ai_guard(uuid, text, text, numeric), public._ai_credits_for(public.ai_credit_rules, numeric, numeric),
  public._ai_hold(uuid, text, numeric, numeric, text, uuid, uuid), public._ai_settle(uuid, numeric, numeric), public._ai_release(uuid, text),
  public._mkt_job_kinds(), public._mkt_enabled(uuid), public._mkt_job_enqueue(text, jsonb, text, numeric, numeric, integer),
  public._platform_mkt_running(), public._mkt_backoff(integer), public._mkt_job_cost(uuid), public._mkt_clean_inputs(jsonb),
  public._mkt_profile_json(public.mkt_profiles), public._mkt_job_json(public.mkt_jobs), public._mkt_role_grants(), public._platform_ai_rate()
from public, anon, authenticated;

revoke all on function public.platform_mkt_jobs_due(), public.platform_mkt_due_stores(integer), public.mkt_job_claim(integer, integer),
  public.mkt_job_finish(uuid, uuid, jsonb, numeric), public.mkt_job_fail(uuid, uuid, text, boolean), public.ai_cost_record(jsonb),
  public.ai_guard_check(text, text, numeric), public.mkt_profile_context(), public.mkt_profile_store_generated(uuid, uuid, jsonb),
  public.mkt_profile_generate_failed(uuid), public.mkt_website_store(uuid, uuid, jsonb), public.mkt_website_failed(uuid, text)
from public, anon, authenticated;
grant execute on function public.platform_mkt_jobs_due(), public.platform_mkt_due_stores(integer), public.mkt_job_claim(integer, integer),
  public.mkt_job_finish(uuid, uuid, jsonb, numeric), public.mkt_job_fail(uuid, uuid, text, boolean), public.ai_cost_record(jsonb),
  public.ai_guard_check(text, text, numeric), public.mkt_profile_context(), public.mkt_profile_store_generated(uuid, uuid, jsonb),
  public.mkt_profile_generate_failed(uuid), public.mkt_website_store(uuid, uuid, jsonb), public.mkt_website_failed(uuid, text)
to service_role;

revoke all on function public.mkt_overview(), public.mkt_profile_view(), public.mkt_profile_save_inputs(jsonb), public.mkt_profile_update(jsonb),
  public.mkt_profile_approve(), public.mkt_profile_generate(uuid), public.mkt_website_import(uuid), public.mkt_job_cancel(uuid),
  public.mkt_jobs_list(integer), public.mkt_knowledge_list(text, text, text), public.mkt_knowledge_save(jsonb), public.mkt_knowledge_archive(uuid, boolean)
from public, anon;
grant execute on function public.mkt_overview(), public.mkt_profile_view(), public.mkt_profile_save_inputs(jsonb), public.mkt_profile_update(jsonb),
  public.mkt_profile_approve(), public.mkt_profile_generate(uuid), public.mkt_website_import(uuid), public.mkt_job_cancel(uuid),
  public.mkt_jobs_list(integer), public.mkt_knowledge_list(text, text, text), public.mkt_knowledge_save(jsonb), public.mkt_knowledge_archive(uuid, boolean)
to authenticated;

revoke all on function public.platform_ai_costs(date, date), public.platform_ai_profitability(date, date), public.platform_ai_pricing(),
  public.platform_ai_price_save(jsonb), public.platform_ai_price_delete(uuid), public.platform_ai_rule_save(jsonb), public.platform_ai_budget_save(jsonb),
  public.platform_ai_budget_delete(uuid), public.platform_ai_guard_save(jsonb), public.platform_ai_simulate(jsonb), public.platform_ai_jobs(text, integer),
  public.platform_ai_job_action(uuid, text, text)
from public, anon;
grant execute on function public.platform_ai_costs(date, date), public.platform_ai_profitability(date, date), public.platform_ai_pricing(),
  public.platform_ai_price_save(jsonb), public.platform_ai_price_delete(uuid), public.platform_ai_rule_save(jsonb), public.platform_ai_budget_save(jsonb),
  public.platform_ai_budget_delete(uuid), public.platform_ai_guard_save(jsonb), public.platform_ai_simulate(jsonb), public.platform_ai_jobs(text, integer),
  public.platform_ai_job_action(uuid, text, text)
to authenticated;

-- ---------------------------------------------------------------- 12. schedule
-- Every minute, only while a job is due (and the kill switch is off). Same address as the inbox's jobs.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') or not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice 'pg_cron or pg_net missing: marketing-jobs not scheduled';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'marketing-jobs';
  perform cron.schedule('marketing-jobs', '* * * * *', $job$
  select net.http_post(
    url := 'https://fullfilio.com/functions/v1/marketing',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{"action": "process_jobs"}'::jsonb,
    timeout_milliseconds := 60000)
  where public.platform_mkt_jobs_due()
$job$);
end $$;

select public._tenancy_own_functions();
