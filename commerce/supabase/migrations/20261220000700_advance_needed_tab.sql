-- =============================================================================
-- Web Orders: an "Advance payment needed" tab next to Follow-up (4 Dec 2026).
--
-- A call status like Follow-up: staff who called the customer and agreed that an advance must be paid
-- before the order is approved put the order here (with a note: how much, by bKash, by when). It is a
-- tab of its own, so these orders are not lost among the new ones; once the advance is in, approve the
-- order from the tab (or move it back to Processing). It does not cancel the order or hold stock
-- differently, and it counts as a call (the customer was reached).
--
-- Not the same as "Advance due": that tab lists orders the courier check itself asked an advance for
-- (status ADVANCE_REQUIRED, paid online at checkout).
--
-- Added for every business, and for new businesses through _merchant_seed_defaults. A business can rename
-- or switch it off in Settings → Call statuses. Safe to re-run.
-- =============================================================================

-- Every business.
do $$
declare m record;
begin
  for m in select id from public.merchants loop
    perform set_config('app.merchant_id', m.id::text, true);
    insert into public.order_review_statuses (merchant_id, code, label, description, color, closes_order, needs_follow_up,
                                              counts_contact, is_system, is_active, sort_order)
    values (m.id, 'ADVANCE_NEEDED', 'Advance payment needed', 'Called: the customer must pay an advance before the order is approved',
            'warning', false, false, true, true, true, 45)
    on conflict do nothing;
  end loop;
  perform set_config('app.merchant_id', '', true);
end $$;

-- New businesses: after Follow-up in the defaults.
do $$
declare
  v_old text := replace(pg_get_functiondef('public._merchant_seed_defaults(uuid)'::regprocedure), E'\r', '');
  v_from text := '"needs_follow_up": true}, {"code": "DUPLICATE"';
  v_to text := '"needs_follow_up": true}, {"code": "ADVANCE_NEEDED", "color": "warning", "label": "Advance payment needed", "is_active": true, "is_system": true, "sort_order": 45, "description": "Called: the customer must pay an advance before the order is approved", "closes_order": false, "counts_contact": true, "needs_follow_up": false}, {"code": "DUPLICATE"';
  v_hits int;
begin
  if position('"code": "ADVANCE_NEEDED"' in v_old) > 0 then
    return; -- already there
  end if;
  v_hits := (length(v_old) - length(replace(v_old, v_from, ''))) / length(v_from);
  if v_hits <> 1 then
    raise exception 'advance needed tab: _merchant_seed_defaults has changed (% matches)', v_hits;
  end if;
  execute replace(v_old, v_from, v_to);
end $$;

select public._tenancy_own_functions();
