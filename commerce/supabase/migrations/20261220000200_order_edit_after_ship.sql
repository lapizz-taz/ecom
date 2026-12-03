-- =============================================================================
-- An order can be corrected after it ships (3 Dec 2026).
--
-- Asked for: "delivered orders can not be edited", for the edit popup in the order lists' ⋯ menu. Until now
-- admin_update_order refused every change once an order shipped. Now, after it ships (Shipped, Delivered, Partial,
-- Return pending, Returned, Lost, Cancelled…):
--   * anyone who may edit orders can change the customer's name, phone, e-mail, address and the note;
--   * owners and admins (orders.override) can also change the delivery charge and the extra discount, so the total
--     and the COD still due, with a reason, kept in the order's history and the audit log;
--   * the products, the delivery method and the payment method stay as they are (the stock has left).
-- The totals, the COD still due and the payment status are worked out again as before (recalculate_order_totals).
-- Before it ships nothing changes. The courier's own record of the parcel (what it was booked with) is not touched.
--
-- _raw_admin_update_order is patched in place (CREATE OR REPLACE keeps its owner and grants). Safe to re-run.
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
    raise exception 'order edit: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.

-- 1. After shipping: only the details, and the money for owners and admins with a reason.
select pg_temp.patch_fn('public._raw_admin_update_order(uuid,jsonb)',
  $a$    raise exception 'VALIDATION: orders cannot be edited after they ship (status %)', v_old.status using errcode = '22023';$a$,
  $b$    if exists (select 1 from jsonb_object_keys(p_changes) k where k not in ('customer_name', 'customer_phone', 'customer_email', 'shipping_address', 'shipping_area', 'shipping_city', 'shipping_district', 'shipping_postal_code', 'customer_note', 'delivery_charge', 'manual_discount', 'reason')) then raise exception 'VALIDATION: after an order ships only the customer''s details, the note, the delivery charge and the discount can change (status %)', v_old.status using errcode = '22023'; end if; if (p_changes ? 'delivery_charge' or p_changes ? 'manual_discount') and not public.has_permission('orders.override') and not public.is_system_context() then raise exception 'PERMISSION_DENIED: only owners and admins can change the money of an order that has shipped' using errcode = '42501'; end if; if (p_changes ? 'delivery_charge' or p_changes ? 'manual_discount') and length(trim(coalesce(p_changes ->> 'reason', ''))) < 3 then raise exception 'VALIDATION: say why the amount of a shipped order changes (kept in its history)' using errcode = '22023'; end if;$b$);

-- 2. The reason goes in the order's history and in the audit log.
select pg_temp.patch_fn('public._raw_admin_update_order(uuid,jsonb)',
  $a$  perform public._order_log(p_order_id, 'EDITED', 'Order details updated', null, null,$a$,
  $b$  perform public._order_log(p_order_id, 'EDITED', case when nullif(trim(p_changes ->> 'reason'), '') is not null then 'Order details updated: ' || left(trim(p_changes ->> 'reason'), 300) else 'Order details updated' end, null, null,$b$);
select pg_temp.patch_fn('public._raw_admin_update_order(uuid,jsonb)',
  $a$    (select jsonb_object_agg(k, to_jsonb(v_order) -> k) from jsonb_object_keys(p_changes) k where k <> 'cost_total'));$a$,
  $b$    (select jsonb_object_agg(k, case when k = 'reason' then to_jsonb(left(trim(p_changes ->> 'reason'), 300)) else to_jsonb(v_order) -> k end) from jsonb_object_keys(p_changes) k where k <> 'cost_total'));$b$);

select public._tenancy_own_functions();
