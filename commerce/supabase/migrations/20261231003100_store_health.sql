-- Store health and churn signals (17 Dec 2026, the owner's pick from the feature list).
--
-- Super Admin → Store health lists every real store (not demo, not deleted, Active or Onboarding) with the signals that
-- say it may leave (no sign-in, no orders, orders falling, stopped booking couriers, payment past due, cancelling,
-- a broken store connection, setup not finished, trial ending) and the ones that say it may upgrade (near its plan's
-- order, product or staff limit). Every figure is counted from the store's own rows; nothing is estimated.
-- The team logs a call (who, outcome, a note, when to look again): kept on the merchant row and as a merchant note.
-- Safe to run again.

alter table public.merchants
  add column if not exists health_contacted_at timestamptz,
  add column if not exists health_contacted_by uuid,
  add column if not exists health_contact_outcome text,
  add column if not exists health_snooze_until timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'merchants_health_contact_outcome_check') then
    alter table public.merchants add constraint merchants_health_contact_outcome_check
      check (health_contact_outcome is null or health_contact_outcome in ('REACHED', 'NO_ANSWER', 'WILL_UPGRADE', 'LEAVING', 'OTHER'));
  end if;
end $$;

-- ---------------------------------------------------------------- the list
create or replace function public.platform_store_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_stores jsonb;
  v_month_days numeric := extract(day from (date_trunc('month', now()) + interval '1 month' - interval '1 day'));
  v_day numeric := greatest(extract(day from now()), 1);
begin
  perform public._platform_require('merchants', 'view');

  with base as (
    select m.id, m.number, m.name, m.status, m.owner_email, m.phone, m.created_at,
      m.health_contacted_at, m.health_contact_outcome, m.health_snooze_until,
      (select coalesce(nullif(s.full_name, ''), s.email) from public.platform_staff s where s.user_id = m.health_contacted_by) as contacted_by,
      (select coalesce(nullif(s.full_name, ''), s.email) from public.platform_staff s where s.user_id = m.account_manager_id) as manager,
      extract(day from now() - m.created_at)::int as age_days,
      (select max(p.last_seen_at) from public.user_presence p where p.area = 'admin' and p.merchant_id = m.id) as last_active_at,
      (select count(*) from public.orders o where o.merchant_id = m.id) as orders_total,
      (select count(*) from public.orders o where o.merchant_id = m.id and o.created_at > now() - interval '14 days') as orders_14d,
      (select count(*) from public.orders o where o.merchant_id = m.id and o.created_at > now() - interval '30 days') as orders_30d,
      (select count(*) from public.orders o where o.merchant_id = m.id
         and o.created_at > now() - interval '60 days' and o.created_at <= now() - interval '30 days') as orders_prev_30d,
      (select max(o.created_at) from public.orders o where o.merchant_id = m.id) as last_order_at,
      (select count(*) from public.orders o where o.merchant_id = m.id and o.created_at >= date_trunc('month', now())) as orders_month,
      (select count(*) from public.shipments s where s.merchant_id = m.id) as bookings_total,
      (select count(*) from public.shipments s where s.merchant_id = m.id and s.created_at > now() - interval '14 days') as bookings_14d,
      (select max(s.created_at) from public.shipments s where s.merchant_id = m.id) as last_booking_at,
      (select count(*) from public.products p where p.merchant_id = m.id and p.status <> 'ARCHIVED') as products,
      (select count(*) from public.profiles p where p.merchant_id = m.id and p.is_active) as staff,
      (select count(*) from public.sales_channels c where c.merchant_id = m.id and c.status = 'ERROR') as store_errors,
      (select count(*) from public.couriers c where c.merchant_id = m.id and c.api_enabled) as couriers,
      sub.status as sub_status, sub.trial_ends_at, sub.current_period_end, sub.cancel_at_period_end, sub.price as sub_price,
      pl.code as plan_code, pl.name as plan_name,
      (select coalesce(jsonb_object_agg(k.key, (pl.limits ->> k.key)::numeric + coalesce((
          select sum(g.value::numeric * sa.quantity) from public.subscription_addons sa join public.plan_addons a on a.id = sa.addon_id,
            jsonb_each_text(a.grants) g
          where sa.merchant_id = m.id and sa.subscription_id = sub.id and sa.ended_at is null and g.key = k.key), 0)), '{}'::jsonb)
       from jsonb_object_keys(coalesce(pl.limits, '{}'::jsonb)) k(key)) as limits
    from public.merchants m
    left join public.subscriptions sub on sub.merchant_id = m.id and sub.ended_at is null
    left join public.plans pl on pl.id = sub.plan_id
    where m.id in (select public._platform_merchant_ids())
      and not m.is_demo and m.deleted_at is null and m.status in ('ACTIVE', 'ONBOARDING')
  ), signals as (
    select b.*,
      (b.limits ->> 'orders_per_month')::numeric as order_limit,
      (b.limits ->> 'products')::numeric as product_limit,
      (b.limits ->> 'staff')::numeric as staff_limit,
      round(b.orders_month / v_day * v_month_days) as orders_month_pace,
      array_remove(array[
        -- Leaving signals.
        case when b.sub_status is not null and b.cancel_at_period_end then
          jsonb_build_object('code', 'CANCELLING', 'kind', 'RISK', 'at', b.current_period_end) end,
        case when b.sub_status = 'PAST_DUE' then jsonb_build_object('code', 'PAST_DUE', 'kind', 'RISK') end,
        case when b.orders_total > 0 and b.orders_14d = 0 and b.age_days >= 14 then
          jsonb_build_object('code', 'NO_ORDERS', 'kind', 'RISK',
            'days', extract(day from now() - b.last_order_at)::int, 'count', b.orders_total) end,
        case when b.age_days >= 14 and (b.last_active_at is null or b.last_active_at < now() - interval '14 days') then
          jsonb_build_object('code', 'NO_SIGN_IN', 'kind', 'RISK',
            'days', case when b.last_active_at is null then null else extract(day from now() - b.last_active_at)::int end) end,
        -- Worth a look.
        case when b.orders_prev_30d >= 20 and b.orders_30d < b.orders_prev_30d * 0.5 then
          jsonb_build_object('code', 'ORDERS_DROP', 'kind', 'WATCH', 'count', b.orders_30d, 'before', b.orders_prev_30d,
            'pct', round((b.orders_prev_30d - b.orders_30d) * 100.0 / b.orders_prev_30d)) end,
        case when b.bookings_total > 0 and b.bookings_14d = 0 and b.orders_14d >= 10 then
          jsonb_build_object('code', 'NO_BOOKINGS', 'kind', 'WATCH',
            'days', extract(day from now() - b.last_booking_at)::int, 'count', b.orders_14d) end,
        case when b.store_errors > 0 then jsonb_build_object('code', 'STORE_ERROR', 'kind', 'WATCH', 'count', b.store_errors) end,
        case when b.age_days >= 7 and (b.orders_total = 0 or b.couriers = 0) then
          jsonb_build_object('code', 'SETUP', 'kind', 'WATCH', 'days', b.age_days,
            'no_orders', b.orders_total = 0, 'no_courier', b.couriers = 0) end,
        case when b.sub_status = 'TRIALING' and b.trial_ends_at is not null and b.trial_ends_at <= now() + interval '3 days' then
          jsonb_build_object('code', 'TRIAL_ENDING', 'kind', 'WATCH', 'at', b.trial_ends_at) end,
        -- Upgrade chances.
        case when (b.limits ->> 'orders_per_month') is not null and (b.limits ->> 'orders_per_month')::numeric > 0
              and (b.orders_month >= (b.limits ->> 'orders_per_month')::numeric * 0.8
                   or (v_day >= 7 and b.orders_month / v_day * v_month_days >= (b.limits ->> 'orders_per_month')::numeric)) then
          jsonb_build_object('code', 'ORDER_LIMIT', 'kind', 'UPGRADE', 'used', b.orders_month,
            'limit', (b.limits ->> 'orders_per_month')::numeric, 'pace', round(b.orders_month / v_day * v_month_days)) end,
        case when (b.limits ->> 'products') is not null and (b.limits ->> 'products')::numeric > 0
              and b.products >= (b.limits ->> 'products')::numeric * 0.9 then
          jsonb_build_object('code', 'PRODUCT_LIMIT', 'kind', 'UPGRADE', 'used', b.products, 'limit', (b.limits ->> 'products')::numeric) end,
        case when (b.limits ->> 'staff') is not null and (b.limits ->> 'staff')::numeric > 0
              and b.staff >= (b.limits ->> 'staff')::numeric then
          jsonb_build_object('code', 'STAFF_LIMIT', 'kind', 'UPGRADE', 'used', b.staff, 'limit', (b.limits ->> 'staff')::numeric) end,
        -- Good news, shown beside the rest.
        case when b.orders_prev_30d >= 20 and b.orders_30d >= b.orders_prev_30d * 1.5 then
          jsonb_build_object('code', 'GROWING', 'kind', 'GOOD', 'count', b.orders_30d, 'before', b.orders_prev_30d,
            'pct', round((b.orders_30d - b.orders_prev_30d) * 100.0 / b.orders_prev_30d)) end
      ], null) as list
    from base b
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'number', s.number, 'name', s.name, 'status', s.status,
      'owner_email', s.owner_email, 'phone', s.phone, 'created_at', s.created_at, 'age_days', s.age_days,
      'account_manager', s.manager,
      'plan', case when s.plan_code is null then null else jsonb_build_object('code', s.plan_code, 'name', s.plan_name,
                'status', s.sub_status, 'price', s.sub_price, 'trial_ends_at', s.trial_ends_at, 'period_end', s.current_period_end) end,
      'level', case when exists (select 1 from unnest(s.list) x where x ->> 'kind' = 'RISK') then 'AT_RISK'
                    when exists (select 1 from unnest(s.list) x where x ->> 'kind' = 'WATCH') then 'WATCH'
                    else 'HEALTHY' end,
      'upgrade', exists (select 1 from unnest(s.list) x where x ->> 'kind' = 'UPGRADE'),
      'signals', to_jsonb(s.list),
      'last_active_at', s.last_active_at,
      'orders_30d', s.orders_30d, 'orders_prev_30d', s.orders_prev_30d, 'orders_total', s.orders_total, 'last_order_at', s.last_order_at,
      'orders_month', s.orders_month, 'orders_month_pace', s.orders_month_pace, 'order_limit', s.order_limit,
      'products', s.products, 'product_limit', s.product_limit, 'staff', s.staff, 'staff_limit', s.staff_limit,
      'last_booking_at', s.last_booking_at,
      'contact', case when s.health_contacted_at is null then null else jsonb_build_object('at', s.health_contacted_at,
                   'by', s.contacted_by, 'outcome', s.health_contact_outcome, 'snooze_until', s.health_snooze_until) end,
      'snoozed', s.health_snooze_until is not null and s.health_snooze_until > now())
    order by s.number), '[]'::jsonb)
  into v_stores
  from signals s;

  return jsonb_build_object('at', now(), 'stores', v_stores);
end;
$$;

-- ---------------------------------------------------------------- log a call
create or replace function public.platform_store_health_contact(p_merchant uuid, p_outcome text, p_note text default null, p_snooze_days int default 14)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_outcome text := upper(coalesce(p_outcome, ''));
  v_days int := least(greatest(coalesce(p_snooze_days, 14), 0), 90);
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_label text;
  v_before jsonb;
begin
  perform public._platform_require('merchants', 'edit', p_merchant);
  if v_outcome not in ('REACHED', 'NO_ANSWER', 'WILL_UPGRADE', 'LEAVING', 'OTHER') then
    raise exception 'VALIDATION: choose what happened on the call' using errcode = '22023';
  end if;
  if v_note is not null and length(v_note) > 1000 then
    raise exception 'VALIDATION: the note is longer than 1,000 characters' using errcode = '22023';
  end if;
  select jsonb_build_object('outcome', health_contact_outcome, 'at', health_contacted_at, 'snooze_until', health_snooze_until)
    into v_before from public.merchants where id = p_merchant and deleted_at is null;
  if v_before is null then
    raise exception 'NOT_FOUND: merchant not found' using errcode = 'P0002';
  end if;

  update public.merchants
     set health_contacted_at = now(), health_contacted_by = auth.uid(), health_contact_outcome = v_outcome,
         health_snooze_until = case when v_days > 0 then now() + make_interval(days => v_days) end
   where id = p_merchant;

  v_label := case v_outcome when 'REACHED' then 'Reached' when 'NO_ANSWER' then 'No answer' when 'WILL_UPGRADE' then 'Will upgrade'
                            when 'LEAVING' then 'Leaving' else 'Other' end;
  insert into public.merchant_notes (merchant_id, author_id, author_email, body)
  values (p_merchant, auth.uid(), (select email from public.platform_staff where user_id = auth.uid()),
    'Store health call: ' || v_label || '.'
      || coalesce(' ' || v_note || case when v_note ~ '[.!?]$' then '' else '.' end, '')
      || case when v_days > 0 then format(' Look again in %s days.', v_days) else '' end);

  perform public._platform_log('merchant.health_contact', p_merchant, 'merchant', p_merchant::text, v_note, v_before,
    jsonb_build_object('outcome', v_outcome, 'snooze_days', v_days));
  return jsonb_build_object('ok', true, 'outcome', v_outcome,
    'snooze_until', case when v_days > 0 then now() + make_interval(days => v_days) end);
end;
$$;

-- ---------------------------------------------------------------- grants
insert into public.tenancy_exempt_functions (name, reason) values
  ('platform_store_health', 'Super Admin: store health and churn signals across stores; checks the platform permission and the stores the employee may see; counts only, no customer data'),
  ('platform_store_health_contact', 'Super Admin: records a call to a store (outcome, note, when to look again) on the merchant row; checks merchants.edit for that store')
on conflict (name) do nothing;

alter function public.platform_store_health() owner to postgres;
alter function public.platform_store_health_contact(uuid, text, text, int) owner to postgres;
revoke all on function public.platform_store_health(), public.platform_store_health_contact(uuid, text, text, int) from public, anon;
grant execute on function public.platform_store_health(), public.platform_store_health_contact(uuid, text, text, int) to authenticated, service_role;

select public._tenancy_own_functions();
