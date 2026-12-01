-- =============================================================================
-- COD wallet: a partly delivered parcel, and a Pathao parcel on two payouts.
--
-- Seen on 1 Dec 2026 (Atheron #1016): partly delivered (the customer kept one of two items and paid
-- ৳1,980), yet the payout check said "Collected 1980.00, expected 3811.40".
--   * The check of a parcel (import_courier_invoice, also for uploaded statements) expected the whole
--     order's cash from a partly delivered parcel. Now, unless the returned value was recorded with
--     "Partial delivery…" (then the order's remaining COD, as before), it expects what the courier
--     reported collecting at the door; failing that, the order's cash less the items received back.
--   * Pathao puts a partly delivered or returned parcel on two payouts: the cash on the first, the
--     return later (#1016: 8 and 10 Nov). Its "paid" message gives no amounts, so Fullfilio works the
--     payout out from the parcels: a parcel already on an earlier payout now counts ৳0 on the later
--     one (it counted its cash twice: "৳1,873.7 more"). Payouts are made in the order Pathao paid them.
--   * The payouts list says which payouts the courier states (Steadfast) and which are worked out
--     (Pathao), so a worked-out one is judged by its parcels, not by the courier rounding ৳1,985.70
--     to ৳1,986 on each.
--   * A payout of only return charges came out below zero and could not be marked paid ("amount paid"
--     cannot be negative): it retried for ever. What was paid is now never below zero.
--   * The payouts already made are put right: the one that could not be made is made, the cash of #1016
--     and #1025 moves to their first payout, the second shows them at ৳0, partly delivered parcels are
--     checked again.
-- Changed in place: import_courier_invoice(), cod_wallet_record_payout(), cod_wallet_payouts(), cod_wallet_overview(). Replaced:
-- _bill_courier_payout(), _finalize_courier_payouts(). New: _courier_invoice_recount(), _cod_wallet_repair().
-- Safe to re-run.
-- =============================================================================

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
    raise exception 'cod wallet partial: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.

-- 1. What a partly delivered parcel should bring in ----------------------------------------------------

select pg_temp.patch_fn('public.import_courier_invoice(jsonb)',
  $a$v_exp_cod := case when v_ship.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then v_order.cod_amount$a$,
  $b$v_exp_cod := case when (v_ship.status = 'PARTIALLY_DELIVERED' or v_order.status = 'PARTIALLY_DELIVERED') and coalesce(v_order.partial_return_amount, 0) <= 0 then coalesce(nullif(v_ship.collected_amount, 0), case when exists (select 1 from public.order_items oi where oi.order_id = v_order.id and oi.returned_quantity + oi.damaged_quantity > 0) then greatest(v_order.cod_amount - (select coalesce(sum(round(oi.line_total / greatest(oi.quantity, 1) * (oi.returned_quantity + oi.damaged_quantity), 2)), 0) from public.order_items oi where oi.order_id = v_order.id), 0) end, v_cod, v_order.cod_amount) when v_ship.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then v_order.cod_amount$b$);

-- 2. A Pathao parcel on a second payout counts nothing there; payouts are made in the order they were paid --

create or replace function public._bill_courier_payout(p_payout_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.courier_payouts;
  v_lines jsonb;
  v_n int;
  v_earlier int;
  v_number text;
  v_inv uuid;
  v_status public.courier_invoice_status;
  v_res jsonb;
begin
  select * into v from public.courier_payouts where id = p_payout_id for update;
  if not found then
    return null;
  end if;
  -- A worked-out payout (the courier states no amount, as Pathao): a parcel already on an earlier payout
  -- (its cash came with that one; this one is its return) counts nothing here.
  select coalesce(jsonb_agg(case when x.again then jsonb_build_object(
        'consignment_id', x.consignment_id, 'order_ref', x.order_ref, 'courier_status', 'On an earlier payout',
        'cod_collected', 0, 'delivery_fee', 0, 'return_fee', 0, 'cod_fee', 0)
      else jsonb_build_object(
        'consignment_id', x.consignment_id, 'order_ref', x.order_ref, 'courier_status', x.courier_status,
        'cod_collected', x.cod_collected, 'delivery_fee', x.delivery_fee, 'return_fee', x.return_fee, 'cod_fee', x.cod_fee,
        'other_fee', x.other_fee, 'payout', x.payout) end
      order by x.created_at, x.line_key), '[]'::jsonb), count(*)
  into v_lines, v_n
  from (
    select pp.created_at, pp.line_key,
      coalesce(pp.consignment_id, s.consignment_id) as consignment_id,
      coalesce(pp.order_ref, o.order_number) as order_ref,
      coalesce(pp.courier_status, case when v.status = 'PAID' then 'Paid' else 'Ready' end) as courier_status,
      -- What the courier gives; otherwise our record: the cash it reported, or the order's COD when delivered.
      coalesce(pp.cod_collected, s.collected_amount, nullif(s.delivered_amount, 0),
               case when s.status in ('DELIVERED', 'PARTIALLY_DELIVERED') then o.cod_amount end, 0) as cod_collected,
      coalesce(pp.delivery_fee, (select sum(ch.amount) from public.shipment_charges ch where ch.shipment_id = s.id and ch.kind = 'DELIVERY')) as delivery_fee,
      coalesce(pp.return_fee, (select sum(ch.amount) from public.shipment_charges ch where ch.shipment_id = s.id and ch.kind = 'RETURN')) as return_fee,
      coalesce(pp.cod_fee, (select sum(ch.amount) from public.shipment_charges ch where ch.shipment_id = s.id and ch.kind = 'COD_FEE')) as cod_fee,
      pp.other_fee, pp.payout,
      v.amount is null and s.id is not null and exists (
        select 1 from public.courier_invoice_lines l where l.shipment_id = s.id and l.match_status in ('MATCHED', 'MISMATCH')) as again
    from public.courier_payout_parcels pp
    left join public.shipments s on s.id = pp.shipment_id
    left join public.orders o on o.id = s.order_id
    where pp.payout_id = p_payout_id and pp.invoice_id is null
  ) x;
  if v_n = 0 then
    return null;
  end if;

  select count(distinct pp.invoice_id) into v_earlier from public.courier_payout_parcels pp
  where pp.payout_id = p_payout_id and pp.invoice_id is not null;
  v_number := left(v.external_id || case when v_earlier > 0 then '-' || (v_earlier + 1) else '' end, 80);
  -- Uploaded by hand already under the same number: that one stands.
  select id into v_inv from public.courier_invoices where courier_id = v.courier_id and lower(invoice_number) = lower(v_number);
  if v_inv is null then
    v_res := public.import_courier_invoice(jsonb_build_object(
      'courier_id', v.courier_id, 'invoice_number', v_number,
      'invoice_date', (coalesce(v.paid_at, v.ready_at, now()) at time zone public.store_timezone())::date,
      'notes', format('%s payout %s, recorded by Fullfilio from the courier', initcap(v.provider), v.external_id),
      'lines', v_lines)
      || case when v.amount is not null and v_earlier = 0 then jsonb_build_object('payout_reported', v.amount) else '{}'::jsonb end);
    v_inv := (v_res ->> 'invoice_id')::uuid;
  end if;
  update public.courier_payout_parcels set invoice_id = v_inv where payout_id = p_payout_id and invoice_id is null;

  select status into v_status from public.courier_invoices where id = v_inv;
  if v.status = 'PAID' and v_status <> 'PAID' then
    -- A payout of only return charges comes out below zero: the courier takes it off a later one; nothing was paid.
    perform public.set_courier_invoice_status(v_inv, 'PAID', null,
      greatest((select payout_reported from public.courier_invoices where id = v_inv), 0), v.external_id);
    update public.courier_invoices set paid_at = coalesce(v.paid_at, paid_at) where id = v_inv;
  end if;
  perform public._courier_payout_totals(p_payout_id);
  return v_inv;
end;
$$;

create or replace function public._finalize_courier_payouts()
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_n int := 0;
begin
  -- In the order the courier paid them: a parcel's cash belongs to its first payout.
  for v_id in
    select p.id from public.courier_payouts p
    where exists (select 1 from public.courier_payout_parcels pp where pp.payout_id = p.id and pp.invoice_id is null)
      and coalesce(p.last_parcel_at, p.updated_at) < now() - interval '10 minutes'
    order by p.paid_at nulls last, p.last_parcel_at limit 50
  loop
    begin
      perform public._bill_courier_payout(v_id);
      update public.courier_payouts set last_error = null where id = v_id;
      v_n := v_n + 1;
    exception when others then
      update public.courier_payouts set last_error = left(sqlerrm, 300) where id = v_id;
    end;
  end loop;
  return v_n;
end;
$$;

-- 3. Stated by the courier, or worked out ---------------------------------------------------------------

select pg_temp.patch_fn('public.cod_wallet_payouts(date,date)',
  $a$'checked', chk.payout_id is not null,$a$,
  $b$'checked', chk.payout_id is not null, 'stated', p.amount is not null,$b$);
select pg_temp.patch_fn('public.cod_wallet_record_payout(uuid,jsonb)',
  $a$      perform public.set_courier_invoice_status(r.id, 'PAID', null, null, p ->> 'external_id');$a$,
  $b$      perform public.set_courier_invoice_status(r.id, 'PAID', null, greatest((select payout_reported from public.courier_invoices where id = r.id), 0), p ->> 'external_id');$b$);
select pg_temp.patch_fn('public.cod_wallet_overview()',
  $a$'checked', count(ci.id) > 0)$a$,
  $b$'checked', count(ci.id) > 0, 'stated', p.amount is not null)$b$);

-- 4. Putting right the payouts already made ---------------------------------------------------------------

-- A statement's counts and totals from its lines (as import_courier_invoice adds them up). A worked-out
-- payout's amount is the sum of its parcels; a paid statement stays paid.
create or replace function public._courier_invoice_recount(p_invoice_id uuid, p_worked_out boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.courier_invoices ci set
    matched_count = t.matched, mismatch_count = t.mismatched, unmatched_count = t.unmatched, duplicate_count = t.duplicates,
    cod_collected = t.cod, delivery_fees = t.del, return_fees = t.ret, cod_fees = t.codfee, other_fees = t.other,
    expected_cod_collected = t.e_cod, expected_delivery_fees = t.e_del, expected_return_fees = t.e_ret, expected_cod_fees = t.e_codfee,
    payout_expected = t.e_payout,
    payout_reported = case when p_worked_out then t.cod - t.del - t.ret - t.codfee - t.other else ci.payout_reported end,
    amount_paid = case when p_worked_out and ci.status = 'PAID' then greatest(t.cod - t.del - t.ret - t.codfee - t.other, 0) else ci.amount_paid end,
    status = case when ci.status in ('PAID', 'VERIFIED') then ci.status
                  when t.mismatched + t.unmatched + t.duplicates > 0 then 'DISCREPANCY'::public.courier_invoice_status
                  else 'NEEDS_REVIEW'::public.courier_invoice_status end
  from (
    select count(*) filter (where match_status = 'MATCHED') as matched,
      count(*) filter (where match_status = 'MISMATCH') as mismatched,
      count(*) filter (where match_status = 'UNMATCHED') as unmatched,
      count(*) filter (where match_status = 'DUPLICATE') as duplicates,
      coalesce(sum(cod_collected), 0) as cod, coalesce(sum(delivery_fee), 0) as del, coalesce(sum(return_fee), 0) as ret,
      coalesce(sum(cod_fee), 0) as codfee, coalesce(sum(other_fee), 0) as other,
      coalesce(sum(expected_cod) filter (where match_status in ('MATCHED', 'MISMATCH')), 0) as e_cod,
      coalesce(sum(coalesce(expected_delivery_fee, delivery_fee, 0)) filter (where match_status in ('MATCHED', 'MISMATCH')), 0) as e_del,
      coalesce(sum(coalesce(expected_return_fee, 0)) filter (where match_status in ('MATCHED', 'MISMATCH')), 0) as e_ret,
      coalesce(sum(coalesce(expected_cod_fee, cod_fee, 0)) filter (where match_status in ('MATCHED', 'MISMATCH')), 0) as e_codfee,
      coalesce(sum(coalesce(expected_cod, 0) - coalesce(expected_delivery_fee, delivery_fee, 0) - coalesce(expected_return_fee, 0)
                   - coalesce(expected_cod_fee, cod_fee, 0)) filter (where match_status in ('MATCHED', 'MISMATCH')), 0) as e_payout
    from public.courier_invoice_lines where invoice_id = p_invoice_id
  ) t
  where ci.id = p_invoice_id;
end;
$$;

-- For the business in context: the payouts Fullfilio made.
create or replace function public._cod_wallet_repair()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_first public.courier_invoice_lines;
  v_cash public.courier_invoice_lines;
  v_moved int := 0;
  v_zeroed int := 0;
  v_partial int := 0;
  v_billed int := 0;
begin
  if not public.is_system_context() then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;

  -- 0. Payouts that could not be made (a payout of only return charges came out below zero), in the order paid.
  for r in
    select p.id from public.courier_payouts p
    where exists (select 1 from public.courier_payout_parcels pp where pp.payout_id = p.id and pp.invoice_id is null)
    order by p.paid_at nulls last, p.created_at
  loop
    begin
      perform public._bill_courier_payout(r.id);
      update public.courier_payouts set last_error = null where id = r.id;
      v_billed := v_billed + 1;
    exception when others then
      update public.courier_payouts set last_error = left(sqlerrm, 300) where id = r.id;
    end;
  end loop;

  -- a. A parcel on two worked-out payouts: its cash belongs to the first one the courier paid.
  for r in
    select l.shipment_id
    from public.courier_invoice_lines l
    join public.courier_payout_parcels pp on pp.invoice_id = l.invoice_id and pp.shipment_id = l.shipment_id
    join public.courier_payouts p on p.id = pp.payout_id and p.amount is null
    where l.shipment_id is not null
    group by l.shipment_id having count(distinct l.invoice_id) > 1
  loop
    select l.* into v_first
    from public.courier_invoice_lines l
    join public.courier_payout_parcels pp on pp.invoice_id = l.invoice_id and pp.shipment_id = l.shipment_id
    join public.courier_payouts p on p.id = pp.payout_id
    where l.shipment_id = r.shipment_id
    order by p.paid_at nulls last, p.created_at, l.line_no
    limit 1;
    select l.* into v_cash
    from public.courier_invoice_lines l
    join public.courier_payout_parcels pp on pp.invoice_id = l.invoice_id and pp.shipment_id = l.shipment_id
    where l.shipment_id = r.shipment_id and l.match_status in ('MATCHED', 'MISMATCH')
    limit 1;
    if v_cash.id is not null and v_first.id is distinct from v_cash.id and v_first.match_status = 'DUPLICATE' then
      update public.courier_invoice_lines set
        courier_status = v_cash.courier_status, cod_collected = v_cash.cod_collected, delivery_fee = v_cash.delivery_fee,
        return_fee = v_cash.return_fee, cod_fee = v_cash.cod_fee, other_fee = v_cash.other_fee, payout = v_cash.payout,
        expected_cod = v_cash.expected_cod, expected_delivery_fee = v_cash.expected_delivery_fee,
        expected_return_fee = v_cash.expected_return_fee, expected_cod_fee = v_cash.expected_cod_fee,
        match_status = v_cash.match_status, issues = v_cash.issues, settled_at = coalesce(v_cash.settled_at, settled_at)
      where id = v_first.id;
      update public.courier_invoice_lines set match_status = 'DUPLICATE',
        issues = array['Already billed on statement ' || coalesce((select invoice_number from public.courier_invoices where id = v_first.invoice_id), '?')]
      where id = v_cash.id;
      v_moved := v_moved + 1;
    end if;
  end loop;

  -- b. On a worked-out payout, a parcel that was on an earlier one counts nothing.
  update public.courier_invoice_lines l set courier_status = 'On an earlier payout', cod_collected = 0, delivery_fee = 0,
    return_fee = 0, cod_fee = 0, other_fee = null, payout = null
  where l.match_status = 'DUPLICATE'
    and (coalesce(l.cod_collected, 0) <> 0 or coalesce(l.delivery_fee, 0) <> 0 or coalesce(l.return_fee, 0) <> 0 or coalesce(l.cod_fee, 0) <> 0)
    and exists (select 1 from public.courier_payout_parcels pp join public.courier_payouts p on p.id = pp.payout_id
                where pp.invoice_id = l.invoice_id and p.amount is null);
  get diagnostics v_zeroed = row_count;

  -- c. Partly delivered parcels, checked again against what the courier collected at the door.
  update public.courier_invoice_lines l set expected_cod = s.collected_amount,
    issues = array(select i from unnest(l.issues) i where i not like 'Collected %')
      || case when abs(coalesce(l.cod_collected, 0) - s.collected_amount) >= 1
              then array[format('Collected %s, expected %s', l.cod_collected, s.collected_amount)] else '{}'::text[] end
  from public.shipments s join public.orders o on o.id = s.order_id
  where s.id = l.shipment_id and l.match_status in ('MATCHED', 'MISMATCH')
    and (s.status = 'PARTIALLY_DELIVERED' or o.status = 'PARTIALLY_DELIVERED')
    and coalesce(o.partial_return_amount, 0) <= 0 and coalesce(s.collected_amount, 0) > 0
    and l.expected_cod is distinct from s.collected_amount
    and l.invoice_id in (select invoice_id from public.courier_payout_parcels where invoice_id is not null);
  get diagnostics v_partial = row_count;
  update public.courier_invoice_lines l set match_status = case when cardinality(l.issues) = 0 then 'MATCHED' else 'MISMATCH' end
  where l.match_status in ('MATCHED', 'MISMATCH')
    and l.invoice_id in (select invoice_id from public.courier_payout_parcels where invoice_id is not null);

  -- d. Every statement Fullfilio made, added up again; the payouts' totals too.
  for r in
    select distinct pp.invoice_id, p.amount is null as worked_out
    from public.courier_payout_parcels pp join public.courier_payouts p on p.id = pp.payout_id
    where pp.invoice_id is not null
  loop
    perform public._courier_invoice_recount(r.invoice_id, r.worked_out);
  end loop;
  for r in select id from public.courier_payouts loop
    perform public._courier_payout_totals(r.id);
  end loop;
  return jsonb_build_object('billed', v_billed, 'moved', v_moved, 'zeroed', v_zeroed, 'partial', v_partial);
end;
$$;

revoke all on function public._courier_invoice_recount(uuid, boolean), public._cod_wallet_repair() from public, anon, authenticated;

select public._tenancy_own_functions();

do $$
declare m record;
begin
  for m in select id from public.merchants loop
    perform set_config('app.merchant_id', m.id::text, true);
    if exists (select 1 from public.courier_payouts where merchant_id = m.id) then
      perform public._cod_wallet_repair();
    end if;
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

select public._tenancy_own_functions();
