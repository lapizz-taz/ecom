-- =============================================================================
-- SQL 13. AI reply credits. Safe to run again; run after SQL 12 (20261230000100_ai_training_versions.sql).
--
-- One AI reply delivered to a customer costs one credit, from the credit system that already sells SMS credits (the
-- "AI" credit type was reserved for this). A failed answer, a reply Meta refused, a repeated webhook and a test chat
-- cost nothing.
--
--   1. Charging is OFF until Super Admin turns it on (platform setting ai_billing.enforce). While it is off nothing
--      is deducted and nobody is stopped, so nothing changes for stores that use the assistant today.
--   2. Plans are credit packages Super Admin can edit: Starter (6,600 replies, Tk 5,000) and Pro (10,000 replies,
--      Tk 7,800), each valid for 30 days from the purchase. Paid with the gateways already set up.
--   3. A store marked "unlimited" by Super Admin is never charged and never stopped (merchants.ai_unlimited). Only
--      Super Admin can set or remove it.
--   4. With charging on and no credits left, the assistant does not answer: the chat waits in Unreplied with the
--      reason, so no customer is lost.
-- =============================================================================

update public.credit_types set name = 'AI reply credits', unit = 'reply', used_by = 'AI replies',
  description = 'One credit is one AI reply delivered to a customer. Failed answers, repeated messages and test chats cost nothing.'
where code = 'AI';

-- ---------------------------------------------------------------- 2. packages that run out
alter table public.credit_packages add column if not exists valid_days integer check (valid_days is null or valid_days between 1 and 366);
comment on column public.credit_packages.valid_days is 'Credits bought with this package expire this many days after the purchase (null: they do not expire).';

insert into public.credit_packages (credit_type, name, credits, bonus_credits, price, sort_order, valid_days)
select 'AI', x.name, x.credits, 0, x.price, x.sort_order, 30
from (values ('AI Messaging Starter', 6600, 5000::numeric, 10), ('AI Messaging Pro', 10000, 7800::numeric, 20)) x(name, credits, price, sort_order)
where not exists (select 1 from public.credit_packages where credit_type = 'AI');

-- The purchase carries the package's validity; the credits granted expire with it. Patched in place.
do $$
declare
  d text;
begin
  select pg_get_functiondef('public.credits_start_recharge(uuid)'::regprocedure) into d;
  if d !~ 'valid_days' then
    d := replace(d, '''credits'', k.credits + k.bonus_credits, ''bonus'', k.bonus_credits)', '''credits'', k.credits + k.bonus_credits, ''bonus'', k.bonus_credits, ''valid_days'', k.valid_days)');
    if d !~ 'valid_days' then
      raise exception 'SQL 13: credits_start_recharge is not the shape this file expects; nothing was changed';
    end if;
    execute d;
  end if;
  select pg_get_functiondef('public._billing_grant_credits(public.billing_invoices)'::regprocedure) into d;
  if d !~ 'valid_days' then
    d := replace(d, '''invoice:'' || p_inv.id || '':'' || l.n, null, jsonb_build_object(',
      '''invoice:'' || p_inv.id || '':'' || l.n, case when (l.line ->> ''valid_days'') ~ ''^\d+$'' then now() + make_interval(days => (l.line ->> ''valid_days'')::int) end, jsonb_build_object(');
    if d !~ 'valid_days' then
      raise exception 'SQL 13: _billing_grant_credits is not the shape this file expects; nothing was changed';
    end if;
    execute d;
  end if;
  select pg_get_functiondef('public.platform_credit_package_save(jsonb)'::regprocedure) into d;
  if d !~ 'valid_days' then
    d := replace(d, '(credit_type, name, credits, bonus_credits, price, sort_order, created_by)', '(credit_type, name, credits, bonus_credits, price, sort_order, created_by, valid_days)');
    d := replace(d, 'coalesce((p ->> ''sort_order'')::int, 100), auth.uid())', 'coalesce((p ->> ''sort_order'')::int, 100), auth.uid(), nullif(p ->> ''valid_days'', '''')::int)');
    d := replace(d, 'status = coalesce(p ->> ''status'', status), sort_order = coalesce((p ->> ''sort_order'')::int, sort_order)',
      'status = coalesce(p ->> ''status'', status), sort_order = coalesce((p ->> ''sort_order'')::int, sort_order),' || chr(10) ||
      '      valid_days = case when p ? ''valid_days'' then nullif(p ->> ''valid_days'', '''')::int else valid_days end');
    execute d;
  end if;
  -- Stores see the validity when they choose a package.
  select pg_get_functiondef('public.my_credits()'::regprocedure) into d;
  if d !~ 'valid_days' then
    d := replace(d, '''bonus_credits'', k.bonus_credits, ''price'', k.price, ''currency'', k.currency)', '''bonus_credits'', k.bonus_credits, ''price'', k.price, ''currency'', k.currency, ''valid_days'', k.valid_days)');
    execute d;
  end if;
end $$;

-- ---------------------------------------------------------------- 3. unlimited stores
alter table public.merchants add column if not exists ai_unlimited boolean not null default false;
comment on column public.merchants.ai_unlimited is 'Set by Super Admin only: this store''s AI replies are never charged and never stopped for lack of credits.';

-- ---------------------------------------------------------------- 1. the switch
-- These read or change platform-wide settings and stores, and check the caller themselves.
insert into public.tenancy_exempt_functions (name, reason) values
  ('_platform_ai_billing_on', 'Reads the platform''s switch for charging AI replies (yes or no)'),
  ('_platform_ai_offer', 'Reads the platform''s AI reply packages on sale and the payment gateways that are on (a public price list)'),
  ('platform_ai_billing', 'Super Admin: AI reply packages, usage and revenue across stores; checks the platform permission'),
  ('platform_ai_billing_save', 'Super Admin: turns charging for AI replies on or off; checks the platform permission'),
  ('platform_ai_unlimited', 'Super Admin: marks one store as unlimited for AI replies; checks the platform permission')
on conflict (name) do nothing;

insert into public.platform_settings (key, value) values ('ai_billing', '{"enforce": false}'::jsonb) on conflict (key) do nothing;

create or replace function public._platform_ai_billing_on()
returns boolean
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select coalesce((select (value ->> 'enforce')::boolean from public.platform_settings where key = 'ai_billing'), false)
$$;

-- The AI reply packages on sale and the ways to pay (the platform's price list, the same for every store).
create or replace function public._platform_ai_offer()
returns jsonb
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'packages', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'credits', k.credits + k.bonus_credits, 'price', k.price,
        'currency', k.currency, 'valid_days', k.valid_days) order by k.sort_order, k.price)
      from public.credit_packages k where k.credit_type = 'AI' and k.status = 'ACTIVE'), '[]'::jsonb),
    'gateways', (select coalesce(jsonb_agg(g.key order by g.key), '[]'::jsonb) from public.platform_settings ps, jsonb_each(ps.value) g
                 where ps.key = 'billing_gateways' and (g.value ->> 'enabled')::boolean))
$$;

-- May the assistant answer this chat? (Asked by the server before it writes an answer.)
create or replace function public.ai_credit_gate(p_conversation uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid;
  v_unlimited boolean;
  v_available integer;
begin
  perform public._ai_require_service();
  select c.merchant_id into v_merchant from public.inbox_conversations c where c.id = p_conversation;
  if v_merchant is null or not public._platform_ai_billing_on() then
    return jsonb_build_object('ok', true, 'charging', false);
  end if;
  select ai_unlimited into v_unlimited from public.merchants where id = v_merchant;
  if coalesce(v_unlimited, false) then
    return jsonb_build_object('ok', true, 'charging', false, 'unlimited', true);
  end if;
  v_available := public.credit_available(v_merchant, 'AI');
  return jsonb_build_object('ok', v_available > 0, 'charging', true, 'available', v_available);
end;
$$;

-- One delivered answer, one credit. p_key names the answer (its lease, or a comment's id), so the same answer is
-- never charged twice, whatever is retried.
create or replace function public.ai_credit_charge(p_conversation uuid, p_key text, p_what text default 'AI reply')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid;
  v_unlimited boolean;
begin
  perform public._ai_require_service();
  if coalesce(btrim(p_key), '') = '' then
    return jsonb_build_object('charged', false, 'reason', 'NO_KEY');
  end if;
  select c.merchant_id into v_merchant from public.inbox_conversations c where c.id = p_conversation;
  if v_merchant is null or not public._platform_ai_billing_on() then
    return jsonb_build_object('charged', false, 'reason', 'CHARGING_OFF');
  end if;
  select ai_unlimited into v_unlimited from public.merchants where id = v_merchant;
  if coalesce(v_unlimited, false) then
    return jsonb_build_object('charged', false, 'reason', 'UNLIMITED');
  end if;
  if exists (select 1 from public.credit_ledger where merchant_id = v_merchant and credit_type = 'AI' and idempotency_key = 'ai-reply:' || p_key) then
    return jsonb_build_object('charged', false, 'reason', 'ALREADY_CHARGED');
  end if;
  begin
    perform public._credit_post(v_merchant, 'AI', -1, 'USAGE', left(coalesce(nullif(btrim(p_what), ''), 'AI reply'), 120), null, 'SYSTEM',
      'inbox_conversation', p_conversation::text, 'ai-reply:' || p_key);
  exception when others then
    -- The reply has gone already; a balance that ran out between the check and the reply is not the customer's problem.
    return jsonb_build_object('charged', false, 'reason', 'NOT_ENOUGH');
  end;
  return jsonb_build_object('charged', true, 'available', public.credit_available(v_merchant, 'AI'));
end;
$$;

-- ---------------------------------------------------------------- what a store sees
create or replace function public.ai_credits_view()
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
declare
  v_merchant uuid := public.current_merchant_id();
  v_unlimited boolean;
  v_since30 timestamptz := now() - interval '30 days';
begin
  perform public.require_permission('inbox.manage');
  select ai_unlimited into v_unlimited from public.merchants where id = v_merchant;
  return jsonb_build_object(
    'charging', public._platform_ai_billing_on(),
    'unlimited', coalesce(v_unlimited, false),
    'available', public.credit_available(v_merchant, 'AI'),
    'expiring', coalesce((select jsonb_agg(jsonb_build_object('amount', remaining, 'expires_at', expires_at) order by expires_at)
      from public.credit_lots where merchant_id = v_merchant and credit_type = 'AI' and remaining > 0 and expires_at > now()), '[]'::jsonb),
    -- Replies delivered to customers (every one, charged or not) and the answers that failed.
    'replies', (select jsonb_build_object(
        'today', count(*) filter (where r.status = 'REPLIED' and r.created_at >= date_trunc('day', now() at time zone 'Asia/Dhaka') at time zone 'Asia/Dhaka'),
        'd7', count(*) filter (where r.status = 'REPLIED' and r.created_at > now() - interval '7 days'),
        'd30', count(*) filter (where r.status = 'REPLIED'),
        'failed_d30', count(*) filter (where r.status = 'FAILED'))
      from public.ai_runs r where r.merchant_id = v_merchant and not r.preview and r.created_at > v_since30),
    'used', (select jsonb_build_object(
        'd7', coalesce(-sum(l.amount) filter (where l.created_at > now() - interval '7 days'), 0),
        'd30', coalesce(-sum(l.amount), 0))
      from public.credit_ledger l where l.merchant_id = v_merchant and l.credit_type = 'AI' and l.kind = 'USAGE' and l.created_at > v_since30),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'replies', d.replies) order by d.day)
      from (select (r.created_at at time zone 'Asia/Dhaka')::date as day, count(*) as replies
            from public.ai_runs r where r.merchant_id = v_merchant and not r.preview and r.status = 'REPLIED' and r.created_at > now() - interval '14 days'
            group by 1) d), '[]'::jsonb),
    'packages', public._platform_ai_offer() -> 'packages',
    'ledger', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'amount', l.amount, 'balance_after', l.balance_after, 'reason', l.reason,
        'expires_at', l.expires_at, 'created_at', l.created_at) order by l.id desc)
      from (select * from public.credit_ledger where merchant_id = v_merchant and credit_type = 'AI' and kind <> 'USAGE' order by id desc limit 30) l), '[]'::jsonb),
    'purchases', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'total', i.total, 'status', i.status, 'label', i.lines -> 0 ->> 'label',
        'credits', (i.lines -> 0 ->> 'credits')::int, 'created_at', i.created_at, 'paid_at', i.paid_at) order by i.created_at desc)
      from (select * from public.billing_invoices where merchant_id = v_merchant and kind = 'CREDITS' and status <> 'VOID'
              and lines -> 0 ->> 'credit_type' = 'AI' order by created_at desc limit 24) i), '[]'::jsonb),
    'can_pay', public.billing_can_pay(),
    'gateways', public._platform_ai_offer() -> 'gateways');
end;
$$;

-- ---------------------------------------------------------------- Super Admin
create or replace function public.platform_ai_billing()
returns jsonb
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public._platform_require('credits', 'view');
  -- A platform employee limited to some stores sees those stores' figures only.
  return jsonb_build_object(
    'enforce', public._platform_ai_billing_on(),
    'packages', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'credits', k.credits, 'bonus_credits', k.bonus_credits, 'price', k.price,
        'status', k.status, 'valid_days', k.valid_days, 'sort_order', k.sort_order) order by k.sort_order, k.price)
      from public.credit_packages k where k.credit_type = 'AI'), '[]'::jsonb),
    'totals', (select jsonb_build_object(
        'replies_d30', count(*) filter (where r.status = 'REPLIED'),
        'failed_d30', count(*) filter (where r.status = 'FAILED'),
        'stores_d30', count(distinct r.merchant_id) filter (where r.status = 'REPLIED'))
      from public.ai_runs r where not r.preview and r.created_at > now() - interval '30 days' and r.merchant_id in (select public._platform_merchant_ids())),
    'credits_used_d30', (select coalesce(-sum(amount), 0) from public.credit_ledger where credit_type = 'AI' and kind = 'USAGE' and created_at > now() - interval '30 days'
                           and merchant_id in (select public._platform_merchant_ids())),
    'revenue_d30', (select coalesce(sum(i.amount_paid), 0) from public.billing_invoices i
                    where i.kind = 'CREDITS' and i.status = 'PAID' and i.lines -> 0 ->> 'credit_type' = 'AI' and i.paid_at > now() - interval '30 days'
                      and i.merchant_id in (select public._platform_merchant_ids())),
    'revenue_all', (select coalesce(sum(i.amount_paid), 0) from public.billing_invoices i
                    where i.kind = 'CREDITS' and i.status = 'PAID' and i.lines -> 0 ->> 'credit_type' = 'AI' and i.merchant_id in (select public._platform_merchant_ids())),
    'stores', coalesce((select jsonb_agg(x order by (x ->> 'replies_d30')::int desc, x ->> 'name')
      from (select jsonb_build_object('id', m.id, 'number', m.number, 'name', m.name, 'unlimited', m.ai_unlimited,
              'enabled', coalesce((select s.enabled from public.ai_settings s where s.merchant_id = m.id), false),
              'available', public.credit_available(m.id, 'AI'),
              'replies_d30', (select count(*) from public.ai_runs r where r.merchant_id = m.id and not r.preview and r.status = 'REPLIED' and r.created_at > now() - interval '30 days'),
              'failed_d30', (select count(*) from public.ai_runs r where r.merchant_id = m.id and not r.preview and r.status = 'FAILED' and r.created_at > now() - interval '30 days'),
              'used_d30', (select coalesce(-sum(l.amount), 0) from public.credit_ledger l where l.merchant_id = m.id and l.credit_type = 'AI' and l.kind = 'USAGE'
                             and l.created_at > now() - interval '30 days'),
              'paid_all', (select coalesce(sum(i.amount_paid), 0) from public.billing_invoices i where i.merchant_id = m.id and i.kind = 'CREDITS' and i.status = 'PAID'
                             and i.lines -> 0 ->> 'credit_type' = 'AI')) as x
            from public.merchants m
            where m.deleted_at is null and m.id in (select public._platform_merchant_ids()) and (m.ai_unlimited or exists (select 1 from public.ai_settings s where s.merchant_id = m.id)
              or exists (select 1 from public.credit_ledger l where l.merchant_id = m.id and l.credit_type = 'AI'))) y), '[]'::jsonb));
end;
$$;

-- Turn charging on or off for every store.
create or replace function public.platform_ai_billing_save(p_enforce boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_before jsonb;
begin
  perform public._platform_require('credits', 'manage');
  -- It changes every store, so an employee limited to some stores cannot switch it.
  if not public._platform_scope_all() then
    raise exception 'PERMISSION_DENIED: this switch is for every store' using errcode = '42501';
  end if;
  select value into v_before from public.platform_settings where key = 'ai_billing';
  insert into public.platform_settings (key, value) values ('ai_billing', jsonb_build_object('enforce', coalesce(p_enforce, false)))
  on conflict (key) do update set value = coalesce(public.platform_settings.value, '{}'::jsonb) || jsonb_build_object('enforce', coalesce(p_enforce, false));
  perform public._platform_log('ai.billing_switch', null, 'platform_setting', 'ai_billing', null, v_before, jsonb_build_object('enforce', coalesce(p_enforce, false)));
  return public.platform_ai_billing();
end;
$$;

-- Give or take away unlimited AI replies for one store.
create or replace function public.platform_ai_unlimited(p_merchant uuid, p_on boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_before boolean;
begin
  perform public._platform_require('credits', 'manage', p_merchant);
  -- Unlimited AI replies is given and taken away by a Super Admin only.
  if not public._platform_is_super() then
    raise exception 'PERMISSION_DENIED: only a Super Admin can give or take away unlimited AI replies' using errcode = '42501';
  end if;
  select ai_unlimited into v_before from public.merchants where id = p_merchant;
  if v_before is null then
    raise exception 'NOT_FOUND: store not found' using errcode = 'P0002';
  end if;
  update public.merchants set ai_unlimited = coalesce(p_on, false) where id = p_merchant;
  perform public._platform_log('ai.unlimited', p_merchant, 'merchant', p_merchant::text, left(p_note, 500), jsonb_build_object('ai_unlimited', v_before),
    jsonb_build_object('ai_unlimited', coalesce(p_on, false)));
  return public.platform_ai_billing();
end;
$$;

revoke all on function public._platform_ai_billing_on() from public, anon, authenticated;
revoke all on function public._platform_ai_offer() from public, anon, authenticated;
revoke all on function public.ai_credit_gate(uuid) from public, anon, authenticated;
revoke all on function public.ai_credit_charge(uuid, text, text) from public, anon, authenticated;
grant execute on function public.ai_credit_gate(uuid), public.ai_credit_charge(uuid, text, text) to service_role;
revoke all on function public.ai_credits_view() from public, anon;
revoke all on function public.platform_ai_billing() from public, anon;
revoke all on function public.platform_ai_billing_save(boolean) from public, anon;
revoke all on function public.platform_ai_unlimited(uuid, boolean, text) from public, anon;
grant execute on function public.ai_credits_view(), public.platform_ai_billing(), public.platform_ai_billing_save(boolean),
  public.platform_ai_unlimited(uuid, boolean, text) to authenticated, service_role;

-- A store's general credit list shows AI reply credits only while AI replies are charged (they have their own page,
-- AI Messaging → Credits). Patched in place.
do $$
declare
  d text := replace(pg_get_functiondef('public.my_credits()'::regprocedure), E'\r', '');
  v_at text := 'from public.credit_types t where t.used_by is not null)';
begin
  if d !~ '_platform_ai_billing_on' then
    if position(v_at in d) = 0 then
      raise notice 'my_credits: its list of credit kinds was not found; AI reply credits show there even while they are free';
    else
      execute replace(d, v_at, 'from public.credit_types t where t.used_by is not null and (t.code <> ''AI'' or public._platform_ai_billing_on()))');
    end if;
  end if;
end $$;

select public._tenancy_own_functions();
