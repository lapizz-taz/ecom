-- =============================================================================
-- SQL 45 · Own Delivery: approvals and rider cash, from the security audit (18 Dec 2026, run 7, group B).
--
-- 1. The outcome a rider sends is read the same way everywhere (trimmed, upper case), so "delivered" in lower case
--    no longer skips the office's approval of a changed amount, a partial delivery, a charge or a reschedule (finding 4).
-- 2. A rider's approval request is the kind its outcome calls for; the rider cannot label a delivery as a reschedule.
--    The office's Approve checks again that what it approves is what the request says (finding 27).
-- 3. A request that waits while its parcel moves on (another attempt recorded, or the parcel given to another rider)
--    is cancelled, and the office can no longer approve an old request onto another rider's parcel (finding 132).
-- 4. "I have it · Start delivery" in the rider app keeps to the rider cash limit, as Dispatch does (finding 133).
-- 5. A rider's cash with them and the cash lines of a parcel's timeline need the Cash permission (finding 130).
-- 6. Delivery proof photos are read only by staff with Own Delivery access; riders upload them but never list or
--    read anyone's (finding 131; the rider app never showed them).
-- Safe to run again. Run after SQL 44. Nothing is deleted.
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
    raise exception 'own delivery security: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- ---------------------------------------------------------------- 1. one way to read an outcome
-- The outcome and the return type, trimmed and in upper case, whatever the phone sent.
create or replace function public._od_normal(p jsonb)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(p, '{}'::jsonb)
    || jsonb_build_object('outcome', upper(btrim(coalesce(p ->> 'outcome', ''))))
    || case when p ? 'return_type' then jsonb_build_object('return_type', upper(btrim(coalesce(p ->> 'return_type', '')))) else '{}'::jsonb end
$$;

create or replace function public._od_approval_kind(p_parcel public.own_parcels, p jsonb)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case n ->> 'outcome'
    when 'PARTIAL' then 'PARTIAL'
    when 'DELIVERED' then case when n ? 'amount' and (n ->> 'amount')::numeric is distinct from p_parcel.collect_amount then 'AMOUNT_CHANGE' end
    when 'RETURN' then case when n ->> 'return_type' = 'PAID' and n ? 'charge'
                              and (n ->> 'charge')::numeric is distinct from public._od_refusal_charge(p_parcel.zone_id) then 'CHARGE_CHANGE'
                            else 'REFUSAL_RETURN' end
    when 'ON_HOLD' then 'RESCHEDULE'
  end
  from (select public._od_normal(p) as n) x
$$;

-- Whether a request's outcome is the one its kind stands for.
create or replace function public._od_kind_fits(p_kind text, p jsonb)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case p_kind
    when 'PARTIAL' then n ->> 'outcome' = 'PARTIAL'
    when 'AMOUNT_CHANGE' then n ->> 'outcome' = 'DELIVERED'
    when 'CHARGE_CHANGE' then n ->> 'outcome' = 'RETURN' and n ->> 'return_type' = 'PAID'
    when 'REFUSAL_RETURN' then n ->> 'outcome' = 'RETURN'
    when 'RESCHEDULE' then n ->> 'outcome' = 'ON_HOLD'
    else false
  end
  from (select public._od_normal(p) as n) x
$$;

create or replace function public.rider_record_outcome(p_shipment uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_par public.own_parcels := public._od_my_parcel(p_shipment::text);
  v_s jsonb := public._od_settings();
  v_kind text;
  v_res jsonb;
begin
  p := public._od_normal(p) - 'kind';
  if p ? 'event_key' and exists (select 1 from public.delivery_attempts where event_key = p ->> 'event_key') then
    return public._od_rider_parcel_json(p_shipment) || jsonb_build_object('result', 'DUPLICATE');
  end if;
  if v_par.pending_approval_id is not null and exists (select 1 from public.own_delivery_approvals where id = v_par.pending_approval_id and status = 'PENDING') then
    raise exception 'VALIDATION: waiting for the office to approve. Call the office or cancel the request.' using errcode = '22023';
  end if;
  v_kind := public._od_approval_kind(v_par, p);
  if v_kind is not null and coalesce((v_s ->> 'approvals_enabled')::boolean, true)
     and coalesce(v_s -> 'approval_types', '[]'::jsonb) ? v_kind then
    v_res := public._od_request(v_par, p, v_kind);
    return public._od_rider_parcel_json(p_shipment) || jsonb_build_object('result', 'PENDING_APPROVAL', 'approval', v_res -> 'approval');
  end if;
  v_res := public._od_outcome(p_shipment, p, null, 'RIDER');
  return public._od_rider_parcel_json(p_shipment) || jsonb_build_object('result', 'DONE', 'outcome', v_res);
end;
$$;

-- ---------------------------------------------------------------- 2. the request is what the outcome calls for
create or replace function public.rider_request_approval(p_shipment uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_par public.own_parcels := public._od_my_parcel(p_shipment::text);
  v_kind text;
  v_asked text := upper(btrim(coalesce(p ->> 'kind', '')));
  v_ship public.shipments;
begin
  p := public._od_normal(p) - 'kind';
  v_kind := public._od_approval_kind(v_par, p);
  select * into v_ship from public.shipments where id = p_shipment;
  if v_ship.status <> 'OUT_FOR_DELIVERY' then
    raise exception 'INVALID_TRANSITION: this parcel is not out for delivery' using errcode = 'P0001';
  end if;
  if v_kind is null or v_kind not in ('PARTIAL', 'AMOUNT_CHANGE', 'CHARGE_CHANGE', 'REFUSAL_RETURN', 'RESCHEDULE') then
    raise exception 'VALIDATION: there is nothing to approve here' using errcode = '22023';
  end if;
  if v_asked <> '' and v_asked <> v_kind then
    raise exception 'VALIDATION: this request does not match what you recorded. Record the delivery again.' using errcode = '22023';
  end if;
  return public._od_rider_parcel_json(p_shipment) || jsonb_build_object('result', 'PENDING_APPROVAL', 'approval', public._od_request(v_par, p, v_kind) -> 'approval');
end;
$$;

-- ---------------------------------------------------------------- 3. the office approves only a current request
create or replace function public.own_delivery_approval_decide(p_approval uuid, p_approve boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.own_delivery_approvals;
  v_par public.own_parcels;
  v_req jsonb;
  v_res jsonb;
begin
  perform public._od_require('own_delivery.dispatch', true);
  select * into v_row from public.own_delivery_approvals where id = p_approval for update;
  if not found then
    raise exception 'NOT_FOUND: request not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'PENDING' then
    raise exception 'VALIDATION: this request was already %', lower(v_row.status) using errcode = '22023';
  end if;
  select * into v_par from public.own_parcels where shipment_id = v_row.shipment_id for update;
  v_req := public._od_normal(v_row.requested) - 'kind';
  if p_approve and (v_par.shipment_id is null
                    or v_par.pending_approval_id is distinct from v_row.id
                    or v_par.rider_id is distinct from v_row.rider_id
                    or not public._od_kind_fits(v_row.kind, v_req)) then
    raise exception 'VALIDATION: this request is out of date or does not match its parcel. Reject it and ask the rider to record the delivery again.' using errcode = '22023';
  end if;
  update public.own_delivery_approvals set status = case when p_approve then 'APPROVED' else 'REJECTED' end, decided_by = auth.uid(),
    decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '')
  where id = p_approval returning * into v_row;
  update public.own_parcels set pending_approval_id = null where shipment_id = v_row.shipment_id and pending_approval_id = v_row.id;
  if p_approve then
    v_res := public._od_outcome(v_row.shipment_id,
      (v_req - 'old_amount' - 'returned_value' - 'items_back' - 'default_charge' - 'new_amount')
        || case when v_row.kind = 'PARTIAL' and v_req ? 'new_amount' and not v_req ? 'amount'
                then jsonb_build_object('amount', v_req -> 'new_amount') else '{}'::jsonb end
        || jsonb_build_object('event_key', 'appr:' || v_row.id), v_row.id, 'RIDER');
  end if;
  return jsonb_build_object('approval', to_jsonb(v_row), 'outcome', v_res, 'parcel', public._od_parcel_json(v_row.shipment_id));
end;
$$;

-- A request still waiting is cancelled when its parcel is given to another rider or a newer attempt is recorded.
create or replace function public._od_parcel_moved()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_note text;
begin
  if new.rider_id is distinct from old.rider_id then
    v_note := 'Cancelled: the parcel went to another rider';
    new.pending_approval_id := null;
  elsif new.attempt_count is distinct from old.attempt_count then
    v_note := 'Cancelled: a newer attempt was recorded';
  else
    return new;
  end if;
  update public.own_delivery_approvals set status = 'CANCELLED', decided_at = now(), decision_note = v_note
  where shipment_id = new.shipment_id and status = 'PENDING';
  return new;
end;
$$;
revoke all on function public._od_parcel_moved() from public, anon, authenticated;

drop trigger if exists own_parcels_moved on public.own_parcels;
create trigger own_parcels_moved before update of rider_id, attempt_count on public.own_parcels
  for each row execute function public._od_parcel_moved();

-- Requests already waiting on a parcel that moved on: cancelled once.
update public.own_delivery_approvals a set status = 'CANCELLED', decided_at = now(),
  decision_note = 'Cancelled: the parcel moved on before the office decided'
from public.own_parcels p
where a.shipment_id = p.shipment_id and a.status = 'PENDING'
  and (p.pending_approval_id is distinct from a.id or p.rider_id is distinct from a.rider_id);

-- ---------------------------------------------------------------- 4. the cash limit when a rider takes a parcel out
select pg_temp.patch_fn('public.rider_receive(uuid)',
  $a$  update public.own_parcels set run_id = public._od_open_run(v_me.id, 'DELIVERY') where shipment_id = v_par.shipment_id;$a$,
  $b$  if public._od_cash_check(v_me, null) is not null then
    raise exception 'CASH_LIMIT: you hold more cash than the shop allows. Hand over the cash at the office before taking more parcels out.' using errcode = 'P0001';
  end if;
  update public.own_parcels set run_id = public._od_open_run(v_me.id, 'DELIVERY') where shipment_id = v_par.shipment_id;$b$);

-- ---------------------------------------------------------------- 5. cash figures need the Cash permission
select pg_temp.patch_fn('public.riders_list()',
  $a$'cash_with_rider', coalesce((select sum(l.amount) from public.rider_cash_ledger l where l.rider_id = r.id), 0),$a$,
  $b$'cash_with_rider', case when public.has_permission('own_delivery.cash')
                then coalesce((select sum(l.amount) from public.rider_cash_ledger l where l.rider_id = r.id), 0) end,$b$);
select pg_temp.patch_fn('public.own_parcel_timeline(uuid)',
  $a$        from public.rider_cash_ledger l where l.shipment_id = p_shipment$a$,
  $b$        from public.rider_cash_ledger l where l.shipment_id = p_shipment and public.has_permission('own_delivery.cash')$b$);

-- ---------------------------------------------------------------- 6. proof photos: staff read, riders only upload
drop policy if exists "delivery proof read" on storage.objects;
create policy "delivery proof read" on storage.objects for select to authenticated
  using (bucket_id = 'delivery-proof' and (storage.foldername(name))[1] = (select public.current_merchant_id())::text
         and (select public.has_permission('own_delivery.view')));
select pg_temp.patch_fn('public.file_access(text,text)',
  $a$      when 'read' then public.has_permission('own_delivery.view') or public.has_permission('rider.app')
      when 'write' then public.has_permission('rider.app') or public.has_permission('own_delivery.dispatch') end$a$,
  $b$      when 'read' then public.has_permission('own_delivery.view')
      when 'write' then public.has_permission('rider.app') or public.has_permission('own_delivery.dispatch') end$b$);

revoke all on function public._od_normal(jsonb), public._od_kind_fits(text, jsonb) from public, anon;
grant execute on function public._od_normal(jsonb), public._od_kind_fits(text, jsonb) to authenticated, service_role;

select public._tenancy_own_functions();
