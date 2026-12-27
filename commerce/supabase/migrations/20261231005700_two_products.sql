-- =============================================================================
-- SQL 69: Order Management and AI Messaging, two products (27 Dec 2026, the owner's word).
--
-- * Every plan belongs to one product: ORDERS (Order Management: Starter, Growth, Pro, Founder) or AI (AI Messaging
--   on its own, like LazyChat). A business has one plan, as before (one current subscription).
-- * Order Management keeps the normal inbox (Messages, Comments, Auto Replies, Channels) but no longer includes AI
--   Messaging: a business adds it as an add-on (plan_addons with features, billed on the same invoice as its own
--   line), cheaper than AI Messaging alone. AI_STARTER (৳5,000, 6,600 AI replies a month) and AI_PRO (৳7,000, 10,000)
--   are the plans for AI Messaging alone.
-- * Businesses that already set up the AI keep it (a store exception, reason "Kept …"), until the platform team moves
--   them. Hidden plans (Founder) keep what they include.
-- * A business on an AI plan sees only the AI Messaging workspace (the admin reads my_products().product).
-- * The add-on is bought from Billing: an invoice for the rest of the current period; once paid it joins the plan and
--   renews with it (_billing_invoice_for already bills active add-ons).
-- Safe to run again. Run after SQL 68.
-- =============================================================================

create or replace function pg_temp.lf(p text) returns text
language sql immutable as $$ select replace(p, E'\r', '') $$;

-- Replaces one piece of a function's text: exactly once, or stops (nothing changes) when the function is not as
-- expected; returns quietly when the change is already in (p_mark).
create or replace function pg_temp.patch(p_fn text, p_mark text, p_from text, p_to text) returns void
language plpgsql as $$
declare
  v_old text := pg_temp.lf(pg_get_functiondef(p_fn::regprocedure));
  v_from text := pg_temp.lf(p_from);
begin
  if position(pg_temp.lf(p_mark) in v_old) > 0 then
    return;
  end if;
  if (length(v_old) - length(replace(v_old, v_from, ''))) / length(v_from) <> 1 then
    raise exception 'two products: % is not as expected (looked for: %)', p_fn, left(v_from, 120);
  end if;
  execute replace(v_old, v_from, pg_temp.lf(p_to));
end $$;

-- ---------------------------------------------------------------- 1. Columns
alter table public.plans add column if not exists product text not null default 'ORDERS';
do $$ begin
  alter table public.plans add constraint plans_product_check check (product in ('ORDERS', 'AI'));
exception when duplicate_object then null; end $$;

-- Add-ons can now switch features on (AI Messaging), and say which product they belong to and which plan they mirror.
alter table public.plan_addons add column if not exists features jsonb not null default '{}'::jsonb;
alter table public.plan_addons add column if not exists product text;
alter table public.plan_addons add column if not exists plan_code text;
alter table public.plan_addons add column if not exists is_public boolean not null default false;
alter table public.plan_addons add column if not exists sort_order int not null default 100;

-- An invoice that buys an add-on (like plan_change for plans).
alter table public.billing_invoices add column if not exists addon_change jsonb;
-- What a sign-up request asked for besides the plan.
alter table public.signup_requests add column if not exists ai_addon text;

-- ---------------------------------------------------------------- 2. AI Messaging plans and add-ons
insert into public.plans (code, name, description, product, is_public, price, billing_interval, trial_days, limits, features, sort_order)
values
  ('AI_STARTER', 'AI Messaging Starter', 'AI Messaging on its own: the AI answers on Messenger, Instagram and WhatsApp.', 'AI', true, 5000, 'MONTH', 0,
   '{"ai_replies": 6600}'::jsonb, '{"ai_messaging": true, "shopify": true, "woocommerce": true}'::jsonb, 200),
  ('AI_PRO', 'AI Messaging Pro', 'AI Messaging on its own, for busier pages.', 'AI', true, 7000, 'MONTH', 0,
   '{"ai_replies": 10000}'::jsonb, '{"ai_messaging": true, "shopify": true, "woocommerce": true}'::jsonb, 210)
on conflict (code) do nothing;

-- The same two as add-ons to an Order Management plan, 20% less than on their own with the same replies (the owner left
-- the price to us, 27 Dec 2026): ৳4,000 and ৳5,600 a month, on sale. Changed later in Super Admin → Plans → Add-ons.
insert into public.plan_addons (code, name, description, price, grants, features, product, plan_code, is_public, sort_order, status)
values
  ('AI_STARTER_ADDON', 'AI Messaging Starter', 'AI Messaging added to your Order Management plan.', 4000,
   '{"ai_replies": 6600}'::jsonb, '{"ai_messaging": true}'::jsonb, 'AI', 'AI_STARTER', true, 200, 'ACTIVE'),
  ('AI_PRO_ADDON', 'AI Messaging Pro', 'AI Messaging added to your Order Management plan, for busier pages.', 5600,
   '{"ai_replies": 10000}'::jsonb, '{"ai_messaging": true}'::jsonb, 'AI', 'AI_PRO', true, 210, 'ACTIVE')
on conflict (code) do nothing;
-- The first copy of this SQL made them hidden at ৳0: price those now, unless someone has priced or shown them since.
update public.plan_addons a set price = v.price, is_public = true
from (values ('AI_STARTER_ADDON', 4000), ('AI_PRO_ADDON', 5600)) v(code, price)
where a.code = v.code and a.price = 0 and not a.is_public;

-- ---------------------------------------------------------------- 3. Features from add-ons
-- merchant_entitlements: a feature an active add-on switches on counts like one the plan includes.
select pg_temp.patch('public.merchant_entitlements(uuid)', 'v_addon jsonb',
$a$  v_failing text[] := '{}';$a$,
$b$  v_failing text[] := '{}';
  v_addon jsonb := '{}'::jsonb;$b$);
select pg_temp.patch('public.merchant_entitlements(uuid)', 'from public.subscription_addons sa join public.plan_addons a on a.id = sa.addon_id, jsonb_each(a.features)',
$a$  select p.* into v_plan from public.subscriptions s join public.plans p on p.id = s.plan_id where s.merchant_id = v_id and s.ended_at is null;$a$,
$b$  select p.* into v_plan from public.subscriptions s join public.plans p on p.id = s.plan_id where s.merchant_id = v_id and s.ended_at is null;
  -- Features switched on by an active add-on (AI Messaging added to an Order Management plan; SQL 69).
  v_addon := coalesce((select jsonb_object_agg(e.key, true)
                       from public.subscription_addons sa join public.plan_addons a on a.id = sa.addon_id, jsonb_each(a.features) e
                       where sa.merchant_id = v_id and sa.ended_at is null and e.value = 'true'::jsonb), '{}'::jsonb);$b$);
select pg_temp.patch('public.merchant_entitlements(uuid)', 'or coalesce((v_addon ->> f.code)::boolean, false)',
$a$      when coalesce((v_plan.features ->> f.code)::boolean, false) then 'ENABLED'$a$,
$b$      when coalesce((v_plan.features ->> f.code)::boolean, false) or coalesce((v_addon ->> f.code)::boolean, false) then 'ENABLED'$b$);

-- The one gate for AI Messaging (the assistant, its staff tools and the store's screens): the catalogue's switch, the
-- store's own exception, then its plan or an active add-on. A store with no plan on record keeps it (as before).
create or replace function public._platform_ai_feature(p_merchant uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p_merchant is null then true
    when not exists (select 1 from public.features f where f.code = 'ai_messaging') then true
    when not (select f.globally_enabled from public.features f where f.code = 'ai_messaging') then false
    when (select o.enabled from public.merchant_features o where o.merchant_id = p_merchant and o.feature_code = 'ai_messaging'
            and (o.expires_at is null or o.expires_at > now())) is not null
      then (select o.enabled from public.merchant_features o where o.merchant_id = p_merchant and o.feature_code = 'ai_messaging'
              and (o.expires_at is null or o.expires_at > now()))
    when not exists (select 1 from public.subscriptions s where s.merchant_id = p_merchant and s.ended_at is null) then true
    else coalesce((select (p.features ->> 'ai_messaging')::boolean from public.subscriptions s join public.plans p on p.id = s.plan_id
                   where s.merchant_id = p_merchant and s.ended_at is null limit 1), true)
      or exists (select 1 from public.subscription_addons sa join public.plan_addons a on a.id = sa.addon_id
                 where sa.merchant_id = p_merchant and sa.ended_at is null and coalesce((a.features ->> 'ai_messaging')::boolean, false))
  end
$$;

-- ---------------------------------------------------------------- 4. Who keeps the AI, and Order Management without it
-- Businesses that started the AI setup keep AI Messaging as it is today (the owner's choice); an exception the platform
-- team set before (on or off) stays as it was.
insert into public.merchant_features (merchant_id, feature_code, enabled, reason, set_at)
select s.merchant_id, 'ai_messaging', true, 'Kept: set up the AI before AI Messaging became its own plan (SQL 69, 27 Dec 2026)', now()
from public.ai_settings s
join public.merchants m on m.id = s.merchant_id
where not exists (select 1 from public.merchant_features o where o.merchant_id = s.merchant_id and o.feature_code = 'ai_messaging')
  -- A hidden plan that includes it (Founder) already keeps it.
  and not exists (select 1 from public.subscriptions x join public.plans p on p.id = x.plan_id
                  where x.merchant_id = s.merchant_id and x.ended_at is null and not p.is_public
                    and coalesce((p.features ->> 'ai_messaging')::boolean, false))
on conflict (merchant_id, feature_code) do nothing;

-- Public Order Management plans no longer include it (hidden plans, such as Founder, keep what they have).
do $$
declare
  r public.plans;
begin
  for r in update public.plans set features = coalesce(features, '{}'::jsonb) || jsonb_build_object('ai_messaging', false)
           where product = 'ORDERS' and is_public and coalesce((features ->> 'ai_messaging')::boolean, true)
           returning * loop
    perform public._config_version('plan', r.id::text, to_jsonb(r), 'SQL 69: AI Messaging is its own product now (an add-on to this plan)');
  end loop;
end $$;

-- ---------------------------------------------------------------- 5. The business's products
-- ORDERS or AI: the product of the business's current plan (ORDERS without one).
create or replace function public.merchant_product(p_merchant uuid default null)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select p.product from public.subscriptions s join public.plans p on p.id = s.plan_id
                   where s.merchant_id = coalesce(p_merchant, public.current_merchant_id()) and s.ended_at is null limit 1), 'ORDERS')
$$;

-- For the store's own screens: which product it has, how it has AI Messaging, and what it can add.
create or replace function public.my_products()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  s public.subscriptions;
  v_plan public.plans;
  v_addon record;
  v_override boolean;
  v_product text;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and merchant_id = v_merchant and is_active) then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into s from public.subscriptions where merchant_id = v_merchant and ended_at is null;
  select * into v_plan from public.plans where id = s.plan_id;
  v_product := coalesce(v_plan.product, 'ORDERS');
  select a.code, a.name, a.grants, sa.price, sa.started_at into v_addon
  from public.subscription_addons sa join public.plan_addons a on a.id = sa.addon_id
  where sa.merchant_id = v_merchant and sa.ended_at is null and coalesce((a.features ->> 'ai_messaging')::boolean, false)
  order by sa.started_at desc limit 1;
  select o.enabled into v_override from public.merchant_features o
  where o.merchant_id = v_merchant and o.feature_code = 'ai_messaging' and (o.expires_at is null or o.expires_at > now());
  return jsonb_build_object(
    'product', v_product,
    'plan', case when v_plan.id is null then null else jsonb_build_object('code', v_plan.code, 'name', v_plan.name, 'price', s.price,
              'status', s.status, 'billing_interval', s.billing_interval, 'current_period_end', s.current_period_end) end,
    'ai', jsonb_build_object(
      'allowed', public._platform_ai_feature(v_merchant),
      -- PLAN: an AI Messaging plan (or a plan that includes it); ADDON: bought as an add-on; KEPT / OFF: an exception
      -- the platform team (or SQL 69) set; NONE: not on the plan.
      'source', case
        when v_override is false then 'OFF'
        when v_product = 'AI' then 'PLAN'
        when v_addon.code is not null then 'ADDON'
        when v_override is true then 'KEPT'
        when coalesce((v_plan.features ->> 'ai_messaging')::boolean, false) then 'PLAN'
        else 'NONE' end,
      'addon', case when v_addon.code is null then null else jsonb_build_object('code', v_addon.code, 'name', v_addon.name,
                 'price', v_addon.price, 'started_at', v_addon.started_at, 'replies', nullif(v_addon.grants ->> 'ai_replies', '')::numeric) end,
      'replies', coalesce(nullif(v_plan.limits ->> 'ai_replies', '')::numeric, nullif(v_addon.grants ->> 'ai_replies', '')::numeric)),
    'offers', jsonb_build_object(
      'addons', case when v_product <> 'ORDERS' then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object(
          'code', a.code, 'name', a.name, 'description', a.description, 'price', a.price,
          'replies', nullif(a.grants ->> 'ai_replies', '')::numeric, 'plan_code', a.plan_code) order by a.sort_order, a.price)
        from public.plan_addons a where a.status = 'ACTIVE' and a.is_public and a.product = 'AI' and a.price > 0), '[]'::jsonb) end,
      'plans', coalesce((select jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name, 'description', p.description, 'price', p.price,
          'billing_interval', p.billing_interval, 'replies', nullif(p.limits ->> 'ai_replies', '')::numeric) order by p.sort_order, p.price)
        from public.plans p where p.status = 'ACTIVE' and p.is_public and p.product = 'AI'), '[]'::jsonb)),
    'pending', (select jsonb_build_object('invoice_id', i.id, 'number', i.number, 'total', i.total, 'amount_paid', i.amount_paid,
                                          'code', i.addon_change ->> 'code', 'name', i.addon_change ->> 'name')
                from public.billing_invoices i
                where i.merchant_id = v_merchant and i.addon_change is not null and i.status = 'OPEN'
                order by i.created_at desc limit 1),
    'can_pay', public.billing_can_pay());
end;
$$;

-- ---------------------------------------------------------------- 6. Buying the AI Messaging add-on
-- Raises the invoice; nothing changes until it is paid (the verified payment path, as for plan changes). The invoice
-- covers the rest of the current period, so the add-on renews with the plan from then on.
create or replace function public.billing_addon_buy(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  a public.plan_addons;
  s public.subscriptions;
  v_plan public.plans;
  v_inv public.billing_invoices;
  v_due int := coalesce((select nullif(value ->> 'invoice_due_days', '')::int from public.platform_settings where key = 'billing'), 7);
  v_start timestamptz;
  v_end timestamptz;
  v_total numeric;
begin
  if not public.billing_can_pay() then
    raise exception 'PERMISSION_DENIED: only the owner or staff who manage settings can add AI Messaging' using errcode = '42501';
  end if;
  select * into a from public.plan_addons
  where code = upper(trim(coalesce(p_code, ''))) and status = 'ACTIVE' and is_public and product = 'AI' and price > 0;
  if a.id is null then
    raise exception 'NOT_FOUND: that AI Messaging plan is not available' using errcode = 'P0001';
  end if;
  select * into s from public.subscriptions where merchant_id = v_merchant and ended_at is null for update;
  if s.id is null then
    raise exception 'VALIDATION: choose an Order Management plan first' using errcode = '22023';
  end if;
  select * into v_plan from public.plans where id = s.plan_id;
  if v_plan.product <> 'ORDERS' then
    raise exception 'VALIDATION: AI Messaging is already your plan' using errcode = '22023';
  end if;
  if s.status in ('PAUSED', 'CANCELLED', 'EXPIRED') then
    raise exception 'VALIDATION: your plan is not running; contact Fullfilio to add AI Messaging' using errcode = '22023';
  end if;
  if exists (select 1 from public.subscription_addons sa join public.plan_addons x on x.id = sa.addon_id
             where sa.merchant_id = v_merchant and sa.ended_at is null and x.product = 'AI') then
    raise exception 'VALIDATION: AI Messaging is already on your plan; contact Fullfilio to change it' using errcode = '22023';
  end if;
  if (select count(*) from public.billing_invoices
      where merchant_id = v_merchant and addon_change is not null and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'RATE_LIMITED: too many tries in an hour; try again later' using errcode = 'P0001';
  end if;
  -- Only the latest choice waits for payment.
  update public.billing_invoices set status = 'VOID', void_reason = 'Another AI Messaging plan was chosen'
  where merchant_id = v_merchant and addon_change is not null and status = 'OPEN' and amount_paid = 0;

  v_start := coalesce(s.current_period_start, s.started_at);
  v_end := coalesce(s.current_period_end, s.trial_ends_at);
  if v_end is not null and v_end > now() + interval '1 day' and v_start is not null and v_start < now() then
    -- The share of the add-on's price for the days left in this period, in whole taka.
    v_total := least(a.price, ceil(a.price * extract(epoch from (v_end - now())) / extract(epoch from (v_end - v_start))));
  else
    v_end := now() + public._billing_interval(v_plan.billing_interval);
    v_total := a.price;
  end if;

  insert into public.billing_invoices (merchant_id, subscription_id, kind, period_start, period_end, lines, total, currency, due_at, created_by, addon_change)
  values (v_merchant, s.id, 'ADDON', now(), v_end,
          jsonb_build_array(jsonb_build_object('label', format('%s, %s – %s', a.name, to_char(now(), 'DD Mon YYYY'), to_char(v_end, 'DD Mon YYYY')),
                                               'amount', v_total, 'kind', 'addon', 'full_price', a.price)),
          v_total, coalesce(s.currency, 'BDT'), now() + make_interval(days => v_due), auth.uid(),
          jsonb_build_object('addon_id', a.id, 'code', a.code, 'name', a.name))
  returning * into v_inv;
  perform public._subscription_event(s, 'addon.invoiced', jsonb_build_object('addon', a.code, 'invoice', v_inv.number, 'total', v_total));
  return jsonb_build_object('id', v_inv.id, 'number', v_inv.number, 'total', v_inv.total, 'amount_paid', v_inv.amount_paid,
                            'currency', v_inv.currency, 'status', v_inv.status);
end;
$$;

-- On payment: the add-on joins the plan from now and renews with it.
create or replace function public._billing_apply_addon_change(p_inv public.billing_invoices)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.plan_addons;
  s public.subscriptions;
begin
  select * into a from public.plan_addons where id = (p_inv.addon_change ->> 'addon_id')::uuid;
  select * into s from public.subscriptions where merchant_id = p_inv.merchant_id and ended_at is null for update;
  -- The plan changed product, was paused or ended, or the add-on is gone: keep the money, flag it, change nothing.
  if a.id is null or s.id is null or s.status = 'PAUSED' or (select p.product from public.plans p where p.id = s.plan_id) <> 'ORDERS' then
    update public.billing_payments set needs_review = true,
      review_note = left(format('AI Messaging add-on %s was paid but not added (subscription %s): refund it or add it by hand',
                                p_inv.number, coalesce(s.status, 'none')), 500)
    where invoice_id = p_inv.id and status = 'SUCCEEDED';
    return;
  end if;
  if not exists (select 1 from public.subscription_addons where merchant_id = p_inv.merchant_id and addon_id = a.id and ended_at is null) then
    insert into public.subscription_addons (merchant_id, subscription_id, addon_id, quantity, price)
    values (p_inv.merchant_id, s.id, a.id, 1, a.price);
  end if;
  update public.billing_invoices set subscription_id = s.id where id = p_inv.id and subscription_id is null;
  perform public._subscription_event(s, 'addon.added', jsonb_build_object('addon', a.code, 'invoice', p_inv.number, 'via', 'payment'));
end;
$$;

select pg_temp.patch('public._billing_apply_payment(public.billing_payments)', '_billing_apply_addon_change',
$a$  elsif v_inv.status = 'PAID' and v_inv.plan_change is not null then$a$,
$b$  elsif v_inv.status = 'PAID' and v_inv.addon_change is not null then
    perform public._billing_apply_addon_change(v_inv);
  elsif v_inv.status = 'PAID' and v_inv.plan_change is not null then$b$);

-- ---------------------------------------------------------------- 7. Plan changes stay within the product
select pg_temp.patch('public.billing_plan_options()', 'pl.product = public.merchant_product(v_merchant)',
$a$      from public.plans pl where pl.status = 'ACTIVE' and pl.is_public), '[]'::jsonb),$a$,
$b$      from public.plans pl where pl.status = 'ACTIVE' and pl.is_public and pl.product = public.merchant_product(v_merchant)), '[]'::jsonb),$b$);

select pg_temp.patch('public.billing_choose_plan(text)', 'move between Order Management and AI Messaging',
$a$  if s.id is not null and s.status in ('PAUSED') then$a$,
$b$  -- Order Management and AI Messaging are two products (SQL 69): a plan change stays within the one the business has,
  -- except while a new business waits for its first payment.
  if s.id is not null and (select p.product from public.plans p where p.id = s.plan_id) is distinct from v_plan.product
     and coalesce((select onboarding ->> 'activation' from public.merchants where id = v_merchant), '') <> 'awaiting_payment' then
    raise exception 'VALIDATION: to move between Order Management and AI Messaging, contact Fullfilio' using errcode = '22023';
  end if;
  if s.id is not null and s.status in ('PAUSED') then$b$);

-- ---------------------------------------------------------------- 8. The website and sign-up
-- Plans with their product, the new-business offer on Order Management plans only, and the AI add-ons with a price.
create or replace function public.public_signup_options()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'enabled', coalesce((select value ->> 'enabled' from public.platform_settings where key = 'signup'), 'true') <> 'false',
    'whatsapp_signup', jsonb_build_object(
      'enabled', (public._platform_signup_settings() #>> '{whatsapp,enabled}') = 'true' and public._platform_signup_whatsapp() is not null,
      'number', public._platform_signup_whatsapp()),
    'default_plan', (select value ->> 'default_plan' from public.platform_settings where key = 'billing'),
    'onboarding', (select jsonb_build_object('method', o ->> 'method', 'whatsapp_number', o ->> 'whatsapp_number') from (select public._onboarding_settings() as o) x),
    'order_fee', (select case when coalesce(value ->> 'enabled', 'false') = 'true'
                    then jsonb_build_object('fee', (value ->> 'fee')::numeric, 'free_per_month', coalesce((value ->> 'free_per_month')::int, 0)) end
                  from public.platform_settings where key = 'order_fee'),
    'plans', coalesce((select jsonb_agg(jsonb_build_object(
        'code', pl.code, 'name', pl.name, 'description', pl.description, 'price', pl.price, 'currency', pl.currency, 'product', pl.product,
        'billing_interval', pl.billing_interval,
        'trial_days', case when pl.product = 'ORDERS' then coalesce((public._signup_offer_for(pl.price) ->> 'trial_days')::int, pl.trial_days) else pl.trial_days end,
        'offer', case when pl.product = 'ORDERS' then public._signup_offer_for(pl.price) end, 'limits', pl.limits,
        'features', coalesce((select jsonb_agg(f.name order by f.sort_order, f.name) from public.features f
                              where not f.is_core and f.globally_enabled and coalesce((pl.features ->> f.code)::boolean, false)), '[]'::jsonb))
      order by pl.sort_order, pl.price)
      from public.plans pl where pl.status = 'ACTIVE' and pl.is_public), '[]'::jsonb),
    'addons', coalesce((select jsonb_agg(jsonb_build_object(
        'code', a.code, 'name', a.name, 'description', a.description, 'price', a.price, 'product', a.product, 'plan_code', a.plan_code,
        'replies', nullif(a.grants ->> 'ai_replies', '')::numeric)
      order by a.sort_order, a.price)
      from public.plan_addons a where a.status = 'ACTIVE' and a.is_public and a.price > 0), '[]'::jsonb))
$$;

-- A sign-up request names the AI Messaging add-on chosen with the plan (WhatsApp message and Super Admin).
do $$
declare
  v_old text := pg_temp.lf(pg_get_functiondef('public.public_signup_request(jsonb)'::regprocedure));
begin
  -- The variable the two patches below use, declared first.
  if position('v_ai_addon text;' in v_old) = 0 then
    if position(E'  v_plan public.plans;\n' in v_old) = 0 then
      raise exception 'two products: public_signup_request is not as expected';
    end if;
    execute replace(v_old, E'  v_plan public.plans;\n', E'  v_plan public.plans;\n  v_ai_addon text;\n');
  end if;
end $$;
select pg_temp.patch('public.public_signup_request(jsonb)', 'AI Messaging added to an Order Management plan (SQL 69)',
$a$  select * into v_plan from public.plans where code = nullif(p ->> 'plan_code', '') and status = 'ACTIVE' and is_public;$a$,
$b$  select * into v_plan from public.plans where code = nullif(p ->> 'plan_code', '') and status = 'ACTIVE' and is_public;
  -- AI Messaging added to an Order Management plan (SQL 69): named with the plan in the message.
  v_ai_addon := (select a.code from public.plan_addons a where a.code = upper(nullif(trim(p ->> 'ai_addon'), ''))
                   and a.status = 'ACTIVE' and a.is_public and a.product = 'AI' and a.price > 0 and v_plan.product = 'ORDERS');
  if v_ai_addon is not null then
    v_plan.name := v_plan.name || (select format(' + %s (%s %s / month)', a.name, trim(to_char(a.price, 'FM999999990.##')), v_plan.currency)
                                   from public.plan_addons a where a.code = v_ai_addon);
  end if;$b$);
select pg_temp.patch('public.public_signup_request(jsonb)', 'set ai_addon = v_ai_addon',
$a$  return jsonb_build_object('id', v_id, 'reference',$a$,
$b$  update public.signup_requests set ai_addon = v_ai_addon where id = v_id;
  return jsonb_build_object('id', v_id, 'reference',$b$);

-- ---------------------------------------------------------------- 9. Super Admin: plans and add-ons
select pg_temp.patch('public.platform_plan_save(jsonb)', 'a plan''s product',
$a$  perform public._config_version('plan', v_plan.id::text, to_jsonb(v_plan), p ->> 'note');$a$,
$b$  -- A plan's product (SQL 69): ORDERS or AI; not changed while businesses are on the plan.
  if upper(nullif(p ->> 'product', '')) in ('ORDERS', 'AI') and upper(p ->> 'product') <> v_plan.product then
    if exists (select 1 from public.subscriptions s where s.plan_id = v_plan.id and s.ended_at is null) then
      raise exception 'VALIDATION: businesses are on this plan; make a new plan for the other product' using errcode = '22023';
    end if;
    update public.plans set product = upper(p ->> 'product') where id = v_plan.id returning * into v_plan;
  end if;
  perform public._config_version('plan', v_plan.id::text, to_jsonb(v_plan), p ->> 'note');$b$);

create or replace function public.platform_addon_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.plan_addons;
  v_before jsonb;
begin
  perform public._platform_require('subscriptions', 'edit');
  if nullif(p ->> 'price', '') is not null and (p ->> 'price')::numeric < 0 then
    raise exception 'VALIDATION: prices cannot be below 0' using errcode = '22023';
  end if;
  if nullif(p ->> 'product', '') is not null and upper(p ->> 'product') not in ('ORDERS', 'AI') then
    raise exception 'VALIDATION: the product is ORDERS or AI' using errcode = '22023';
  end if;
  if nullif(p ->> 'id', '') is null then
    insert into public.plan_addons (code, name, description, price, grants, features, product, plan_code, is_public, sort_order)
    values (upper(regexp_replace(coalesce(nullif(p ->> 'code', ''), p ->> 'name'), '[^A-Za-z0-9]+', '_', 'g')), trim(p ->> 'name'), p ->> 'description',
            coalesce((p ->> 'price')::numeric, 0), coalesce(p -> 'grants', '{}'::jsonb), coalesce(p -> 'features', '{}'::jsonb),
            upper(nullif(p ->> 'product', '')), upper(nullif(p ->> 'plan_code', '')), coalesce((p ->> 'is_public')::boolean, false),
            coalesce((p ->> 'sort_order')::int, 100))
    returning * into v;
  else
    select to_jsonb(x) into v_before from public.plan_addons x where id = (p ->> 'id')::uuid;
    if v_before is null then
      raise exception 'NOT_FOUND: add-on not found' using errcode = 'P0002';
    end if;
    -- Businesses that have the add-on keep the price they pay until it is changed on purpose (as for plans).
    update public.plan_addons set name = coalesce(nullif(trim(p ->> 'name'), ''), name),
      description = case when p ? 'description' then p ->> 'description' else description end,
      price = coalesce((p ->> 'price')::numeric, price), grants = coalesce(p -> 'grants', grants),
      features = coalesce(p -> 'features', features),
      product = case when p ? 'product' then upper(nullif(p ->> 'product', '')) else product end,
      plan_code = case when p ? 'plan_code' then upper(nullif(p ->> 'plan_code', '')) else plan_code end,
      is_public = coalesce((p ->> 'is_public')::boolean, is_public), sort_order = coalesce((p ->> 'sort_order')::int, sort_order),
      status = coalesce(p ->> 'status', status)
    where id = (p ->> 'id')::uuid returning * into v;
  end if;
  perform public._platform_log('subscription.addon_saved', null, 'plan_addon', v.id::text, p ->> 'note', v_before, to_jsonb(v));
  return to_jsonb(v);
end;
$$;

-- ---------------------------------------------------------------- 10. Grants and ownership
revoke all on function public.merchant_product(uuid), public.my_products(), public.billing_addon_buy(text),
  public._billing_apply_addon_change(public.billing_invoices) from public, anon;
grant execute on function public.my_products(), public.billing_addon_buy(text) to authenticated;
revoke all on function public.merchant_product(uuid) from authenticated;

-- These read the store's own plan, add-ons and invoices (billing tables the platform writes), like my_plan and
-- billing_choose_plan, so they keep the migration owner.
insert into public.tenancy_exempt_functions (name, reason) values
  ('merchant_product', 'The product (ORDERS or AI) of one business''s current plan; reads plans and subscriptions'),
  ('my_products', 'The signed-in staff member''s own business: its product, how it has AI Messaging, the AI add-ons on offer'),
  ('billing_addon_buy', 'The owner buys the AI Messaging add-on for their own business: raises its invoice'),
  ('_billing_apply_addon_change', 'On a verified payment, adds the paid add-on to that business''s plan')
on conflict (name) do nothing;

select public._tenancy_own_functions();
