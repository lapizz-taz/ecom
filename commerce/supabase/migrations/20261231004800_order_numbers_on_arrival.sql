-- =============================================================================
-- SQL 60: web orders get the business's own number as they come in (21 Dec 2026, the owner's ask).
--
-- Until now a web order waited under a web reference (W10501, one running count for every business) and got
-- the business's number (1000, 1001, …) only when it was approved. Now, by default, every new order, web
-- orders and Shopify / WooCommerce orders included, gets the business's next number the moment it is made,
-- and keeps it when it is approved: Web Orders and Approved Orders show the same number.
--
-- Settings → Advanced → Order numbers (the 'store' setting):
--   * number_orders: 'ARRIVAL' (when the order comes in; the default) or 'APPROVAL' (when it is approved,
--     web orders wait as W10501, as before). A cancelled or fake web order keeps its number, so with
--     ARRIVAL the approved list can skip numbers.
--   * first_order_number: the first number (default 1000). The count never goes back: the next number is the
--     higher of this and the last number given plus one, and a number already used is skipped.
--   * order_prefix stays as it was ("ATH" gives ATH-1000).
--
-- Not changed: orders already made keep their numbers (a web order waiting as W10600 still gets its number when
-- approved); an exchange is still numbered after its order (1046-E1) and uses no number of the count; a Shopify
-- order's own number stays on the order (external_order_number, and web_number so a search for it still finds
-- it). Safe to run again; run after SQL 59.
-- =============================================================================

-- 1. How and from where this business numbers its orders --------------------------------------------------

create or replace function public._order_number_mode(p_merchant uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when upper(coalesce(s.value ->> 'number_orders', '')) = 'APPROVAL' then 'APPROVAL' else 'ARRIVAL' end
  from (select 1) one
  left join public.settings s on s.merchant_id = p_merchant and s.key = 'store'
$$;

-- 2. The next number, from the business's first number ----------------------------------------------------

create or replace function public._approved_order_number(p_merchant uuid, p_order uuid default null)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_store jsonb := (select s.value from public.settings s where s.merchant_id = p_merchant and s.key = 'store');
  v_prefix text := left(upper(regexp_replace(coalesce(v_store ->> 'order_prefix', ''), '[^A-Za-z0-9]', '', 'g')), 8);
  v_start bigint := case when coalesce(v_store ->> 'first_order_number', '') ~ '^[0-9]{1,9}$'
                         then greatest((v_store ->> 'first_order_number')::bigint, 1) else 1000 end;
  v_n bigint;
  v_number text;
begin
  loop
    insert into public.order_counters (merchant_id, last_number) values (p_merchant, v_start)
    on conflict (merchant_id) do update set last_number = greatest(public.order_counters.last_number + 1, v_start)
    returning last_number into v_n;
    v_number := case when v_prefix = '' then v_n::text else v_prefix || '-' || v_n::text end;
    exit when not exists (select 1 from public.orders o
                         where o.merchant_id = p_merchant and o.order_number = v_number and o.id is distinct from p_order);
  end loop;
  return v_number;
end;
$$;

-- 3. Given as the order is made -------------------------------------------------------------------------------
-- Runs after every other check on a new order (triggers run in name order), so a refused order uses no number.
-- web_number is set, so the approval trigger leaves the number as it is. A Shopify / WooCommerce order keeps its
-- store number there (a search for it still finds the order); any other order has its own number there, so the
-- ad Purchase event id (web_number, else order_number) is the number the browser saw at checkout.

create or replace function public._orders_number_on_arrival()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_was text := new.order_number;
  v_store_number text := coalesce(current_setting('app.order_number', true), '');
begin
  if new.web_number is not null
     or coalesce(current_setting('app.order_exchange', true), '') = 'on'
     or public._order_number_mode(new.merchant_id) <> 'ARRIVAL' then
    return new;
  end if;
  new.order_number := public._approved_order_number(new.merchant_id, new.id);
  new.web_number := case when v_store_number <> '' and v_store_number = v_was then v_was else new.order_number end;
  return new;
end;
$$;

drop trigger if exists orders_zz_number_on_arrival on public.orders;
create trigger orders_zz_number_on_arrival before insert on public.orders
  for each row execute function public._orders_number_on_arrival();

do $$
declare f text;
begin
  foreach f in array array['_order_number_mode(uuid)', '_approved_order_number(uuid,uuid)', '_orders_number_on_arrival()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

-- 4. An exchange is numbered after its order and takes no number of the count -------------------------------

create or replace function pg_temp.patch_fn(p_fn text, p_from text, p_to text)
returns void
language plpgsql as $$
declare
  v_old text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  v_hits int;
begin
  if position(p_to in v_old) > 0 then
    return; -- already patched
  end if;
  v_hits := (length(v_old) - length(replace(v_old, p_from, ''))) / length(p_from);
  if v_hits <> 1 then
    raise exception 'order numbers on arrival: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

do $$
declare v_fn text := (select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                      where n.nspname = 'public' and p.proname = 'create_exchange_order' limit 1);
begin
  if v_fn is null then
    raise notice 'create_exchange_order is not here: nothing to patch';
    return;
  end if;
  perform pg_temp.patch_fn(v_fn,
    $a$  v_new := public._create_order(jsonb_build_object($a$,
    $b$  perform set_config('app.order_exchange', 'on', true);
  v_new := public._create_order(jsonb_build_object($b$);
  perform pg_temp.patch_fn(v_fn,
    $a$      || coalesce(' ' || nullif(trim(p ->> 'note'), ''), '')), 'ADMIN');$a$,
    $b$      || coalesce(' ' || nullif(trim(p ->> 'note'), ''), '')), 'ADMIN');
  perform set_config('app.order_exchange', '', true);$b$);
end $$;

-- 5. The two new settings are checked when saved ---------------------------------------------------------------

select pg_temp.patch_fn('public.admin_update_setting(text,jsonb)',
  $a$  if p_key = 'advanced' and coalesce((p_value ->> 'idle_logout_minutes')::int, 0) not between 0 and 1440 then$a$,
  $b$  if p_key = 'store' and coalesce(p_value ->> 'number_orders', 'ARRIVAL') not in ('ARRIVAL', 'APPROVAL') then
    raise exception 'VALIDATION: orders are numbered when they come in or when they are approved' using errcode = '22023';
  end if;
  if p_key = 'store' and p_value ? 'first_order_number' and p_value -> 'first_order_number' <> 'null'::jsonb
     and coalesce(p_value ->> 'first_order_number', '') !~ '^[1-9][0-9]{0,8}$' then
    raise exception 'VALIDATION: the first order number is a whole number from 1 to 999999999' using errcode = '22023';
  end if;
  if p_key = 'advanced' and coalesce((p_value ->> 'idle_logout_minutes')::int, 0) not between 0 and 1440 then$b$);

select public._tenancy_own_functions();
