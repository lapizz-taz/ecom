-- =============================================================================
-- Settings that are Fullfilio's own, not the shop's (settings audit, 13 Dec 2026,
-- items 1 to 4, approved by the owner). The screens no longer show them, and
-- admin_update_setting keeps them whatever a save sends:
--   1. delivery.districts: always the 64 districts of Bangladesh (orders are
--      checked against this list, so one deleted line used to block a district);
--   2. delivery.methods: two fixed methods. Standard is always on with no extra
--      charge; the shop only turns Express on or off and sets its extra charge;
--   3. store: currency BDT (৳), en-BD numbers, Asia/Dhaka time, phone country
--      code 880 and Bangladesh mobile numbers. The order prefix stays the shop's;
--   4. fraud: the risk score bands, the score for unknown numbers, how long a
--      check is reused and the "other courier-history API" stay as stored (the
--      platform's defaults when nothing is stored); the "http" provider is dropped.
-- Checked on the live database before this was written: every store with saved
-- settings is already on these values, so no store's value changes. Safe to run again.
-- =============================================================================

create or replace function public._bd_districts()
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select '["Bagerhat", "Bandarban", "Barguna", "Barishal", "Bhola", "Bogura", "Brahmanbaria", "Chandpur",
    "Chapainawabganj", "Chattogram", "Chuadanga", "Cox''s Bazar", "Cumilla", "Dhaka", "Dinajpur", "Faridpur", "Feni",
    "Gaibandha", "Gazipur", "Gopalganj", "Habiganj", "Jamalpur", "Jashore", "Jhalokathi", "Jhenaidah", "Joypurhat",
    "Khagrachhari", "Khulna", "Kishoreganj", "Kurigram", "Kushtia", "Lakshmipur", "Lalmonirhat", "Madaripur", "Magura",
    "Manikganj", "Meherpur", "Moulvibazar", "Munshiganj", "Mymensingh", "Naogaon", "Narail", "Narayanganj", "Narsingdi",
    "Natore", "Netrokona", "Nilphamari", "Noakhali", "Pabna", "Panchagarh", "Patuakhali", "Pirojpur", "Rajbari",
    "Rajshahi", "Rangamati", "Rangpur", "Satkhira", "Shariatpur", "Sherpur", "Sirajganj", "Sunamganj", "Sylhet",
    "Tangail", "Thakurgaon"]'::jsonb
$$;
revoke all on function public._bd_districts() from public, anon, authenticated;

-- What a save may change in the locked settings; everything else is set here.
create or replace function public._settings_locked(p_key text, p_value jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_old jsonb := (select s.value from public.settings s where s.key = p_key);
  v_express jsonb;
  v_charge numeric;
  v_active boolean;
begin
  if p_key = 'delivery' then
    select m into v_express
    from jsonb_array_elements(case when jsonb_typeof(p_value -> 'methods') = 'array' then p_value -> 'methods' else '[]'::jsonb end) m
    where m ->> 'code' = 'express' limit 1;
    if v_express is null then
      select m into v_express
      from jsonb_array_elements(case when jsonb_typeof(v_old -> 'methods') = 'array' then v_old -> 'methods' else '[]'::jsonb end) m
      where m ->> 'code' = 'express' limit 1;
    end if;
    v_charge := case when coalesce(v_express ->> 'extra_charge', '') ~ '^\s*[0-9]+(\.[0-9]+)?\s*$'
                     then trim(v_express ->> 'extra_charge')::numeric else 60 end;
    v_active := coalesce(v_express ->> 'active', 'false') = 'true';
    return p_value || jsonb_build_object(
      'districts', public._bd_districts(),
      'methods', jsonb_build_array(
        jsonb_build_object('code', 'standard', 'name', 'Standard delivery', 'extra_charge', 0, 'active', true),
        jsonb_build_object('code', 'express', 'name', 'Express delivery', 'extra_charge', least(v_charge, 100000), 'active', v_active)));
  end if;

  if p_key = 'store' then
    return p_value || jsonb_build_object(
      'currency', 'BDT', 'currency_symbol', '৳', 'locale', 'en-BD', 'timezone', 'Asia/Dhaka',
      'phone_country_code', '880', 'phone_pattern', '^01[3-9][0-9]{8}$');
  end if;

  if p_key = 'fraud' then
    p_value := (p_value - 'thresholds' - 'new_customer_score' - 'cache_minutes' - 'http') || jsonb_build_object(
      'thresholds', coalesce(v_old -> 'thresholds', '{"medium": 30, "high": 60, "critical": 80}'::jsonb),
      'new_customer_score', coalesce(v_old -> 'new_customer_score', '20'::jsonb),
      'cache_minutes', coalesce(v_old -> 'cache_minutes', '30'::jsonb))
      || case when v_old ? 'http' then jsonb_build_object('http', v_old -> 'http') else '{}'::jsonb end;
    if jsonb_typeof(p_value -> 'providers') = 'array' then
      p_value := jsonb_set(p_value, '{providers}',
        coalesce((select jsonb_agg(p) from jsonb_array_elements(p_value -> 'providers') p where p <> '"http"'::jsonb), '[]'::jsonb));
    end if;
    return p_value;
  end if;

  return p_value;
end;
$$;
revoke all on function public._settings_locked(text, jsonb) from public, anon, authenticated;

create or replace function pg_temp.patch_fn(p_fn text, p_from text, p_to text)
returns void
language plpgsql as $$
declare
  v_old text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  v_hits int;
begin
  -- A copy and paste can turn line ends into \r\n; the function's own text has \n.
  p_from := replace(p_from, E'\r', '');
  p_to := replace(p_to, E'\r', '');
  if position(p_to in v_old) > 0 then
    return; -- already patched
  end if;
  v_hits := (length(v_old) - length(replace(v_old, p_from, ''))) / length(p_from);
  if v_hits <> 1 then
    raise exception 'settings locked: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Locked values are set before the existing checks run (the fraud bands check then sees the kept bands).
select pg_temp.patch_fn('public.admin_update_setting(text,jsonb)',
  $a$  if p_key = 'fraud' then
    v_medium := (p_value #>> '{thresholds,medium}')::numeric;$a$,
  $b$  p_value := public._settings_locked(p_key, p_value);
  if p_key = 'fraud' then
    v_medium := (p_value #>> '{thresholds,medium}')::numeric;$b$);

select public._tenancy_own_functions();
