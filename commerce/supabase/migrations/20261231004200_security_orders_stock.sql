-- =============================================================================
-- SQL 54 · Security audit run 7, group N: orders and stock logic
-- =============================================================================
-- Safe to run again. Run after SQL 53. Deletes no business data.
--
-- A website checkout no longer overwrites a saved customer's address (it only fills what is missing; the order keeps
-- its own address) (#75). What comes back on a partly delivered order (in one go or in parts) is never more of an item
-- than was sent out and has not come back yet (#83). An exchange's returned items are counted per item across the whole list,
-- so more units than the exchange names cannot come back (#123).
-- =============================================================================

create or replace function pg_temp.patch_fn(p_fn text, p_from text, p_to text)
returns void
language plpgsql as $$
declare
  v_old text := replace(pg_get_functiondef(p_fn::regprocedure), E'\r', '');
  v_hits int;
begin
  p_from := replace(p_from, E'\r', '');
  p_to := replace(p_to, E'\r', '');
  if position(p_to in v_old) > 0 then
    return; -- already patched
  end if;
  v_hits := (length(v_old) - length(replace(v_old, p_from, ''))) / length(p_from);
  if v_hits <> 1 then
    raise exception 'SQL 54: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- ---------------------------------------------------------------- #75 a website checkout and a saved customer
select pg_temp.patch_fn('public._create_order(jsonb, order_source)',
  $f$      address = coalesce(nullif(v_address, ''), address), area = v_area, city = v_city, district = coalesce(nullif(v_district, ''), district)$f$,
  $t$      -- A visitor who only knows the phone number cannot change a saved customer's address: from the website it only
      -- fills what is missing (the order keeps the address typed at checkout) (#75).
      address = case when v_is_admin then coalesce(nullif(v_address, ''), address) else coalesce(address, nullif(v_address, '')) end,
      area = case when v_is_admin then v_area else coalesce(area, v_area) end,
      city = case when v_is_admin then v_city else coalesce(city, v_city) end,
      district = case when v_is_admin then coalesce(nullif(v_district, ''), district) else coalesce(district, nullif(v_district, '')) end$t$);

-- ---------------------------------------------------------------- #83 a partly delivered order's return, capped per item
select pg_temp.patch_fn('public._raw_process_order_return(uuid, jsonb, text)',
  $f$    if p_items is null or jsonb_array_length(p_items) = 0 then
      raise exception 'VALIDATION: choose the items that came back' using errcode = '22023';
    end if;
    v_count := public._return_order_stock(p_order_id, p_items, p_note);$f$,
  $t$    if p_items is null or jsonb_array_length(p_items) = 0 then
      raise exception 'VALIDATION: choose the items that came back' using errcode = '22023';
    end if;
    -- Never more of an item than went out and has not come back yet, however many times it is received (#83).
    if exists (select 1 from jsonb_array_elements(p_items) e where coalesce((e ->> 'quantity')::int, 0) <= 0)
       or exists (
         select 1
         from (select e ->> 'order_item_id' as item, sum((e ->> 'quantity')::int) as qty from jsonb_array_elements(p_items) e group by 1) r
         left join public.order_items oi on oi.id::text = r.item and oi.order_id = p_order_id
         where oi.id is null or r.qty > oi.quantity - coalesce(oi.returned_quantity, 0) - coalesce(oi.damaged_quantity, 0)) then
      raise exception 'VALIDATION: more came back than was sent out for an item' using errcode = '22023';
    end if;
    v_count := public._return_order_stock(p_order_id, p_items, p_note);$t$);

-- ---------------------------------------------------------------- #123 an exchange's items, counted per item
select pg_temp.patch_fn('public._receive_exchange_items(uuid, jsonb, text)',
  $f$  for v_req in select value from jsonb_array_elements(p_items) loop$f$,
  $t$  if exists (select 1 from jsonb_array_elements(p_items) e where coalesce((e ->> 'quantity')::int, 0) <= 0) then
    raise exception 'VALIDATION: each item that came back needs a quantity' using errcode = '22023';
  end if;
  -- Each item once, with all its lines added up, so several lines cannot bring back more than the exchange names (#123).
  for v_req in select jsonb_build_object('order_item_id', e ->> 'order_item_id', 'quantity', sum((e ->> 'quantity')::int))
               from jsonb_array_elements(p_items) e group by e ->> 'order_item_id' loop$t$);

select public._tenancy_own_functions();
