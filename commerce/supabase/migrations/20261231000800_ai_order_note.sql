-- SQL 25 (12 Dec 2026): a note the customer asks for is added to their order at once.
-- Live (Sonar's Messenger), "Note ta die dien" right after the order got a second order summary with "Change ta korte
-- ji ba yes likhun" that looked exactly like the order (the note was not even shown). A note changes no product, price
-- or address, so it needs no second yes: the assistant adds it and says so. The same rules as a change: only an order
-- the customer proved is theirs in this chat, where the shop lets the assistant change orders, and only while it is
-- pending and its label was never printed. The note is added to what the customer noted before, never replacing it.
-- Safe to run again; run after SQL 24.

create or replace function public.ai_add_order_note(p_conversation uuid, p_order_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  a public.ai_conversations;
  s public.ai_settings := public._ai_settings();
  o public.orders;
  v_note text := left(btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), 300);
  v_lock text;
  v_now text;
begin
  perform public._ai_require_service();
  if v_note = '' then
    raise exception 'NO_NOTE: the note is empty' using errcode = 'P0001';
  end if;
  if not s.can_change_orders then
    raise exception 'NOT_ALLOWED: the store does not let the assistant change orders' using errcode = 'P0001';
  end if;
  select * into a from public.ai_conversations where conversation_id = p_conversation for update;
  if a.conversation_id is null or not (p_order_id = any(coalesce(a.verified_order_ids, '{}'::uuid[]))) then
    raise exception 'NOT_VERIFIED: the customer has not shown this order is theirs' using errcode = 'P0001';
  end if;
  select * into o from public.orders where id = p_order_id for update;
  if o.id is null then
    raise exception 'NOT_FOUND: order not found' using errcode = 'P0002';
  end if;
  v_lock := public._ai_order_lock(o.id);
  if v_lock is not null then
    raise exception 'ORDER_LOCKED: %', v_lock using errcode = 'P0001';
  end if;
  -- Added to what was noted before (the same words twice are kept once).
  v_now := case
    when nullif(btrim(o.customer_note), '') is null then v_note
    when position(lower(v_note) in lower(o.customer_note)) > 0 then o.customer_note
    else left(o.customer_note || '; ' || v_note, 1000) end;
  if v_now is distinct from o.customer_note then
    perform public._raw_admin_update_order(o.id, jsonb_build_object('customer_note', v_now,
      'reason', 'Note added by the AI assistant at the customer''s request in the chat'));
  end if;
  return public._ai_order_json(o.id);
end;
$$;

revoke all on function public.ai_add_order_note(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.ai_add_order_note(uuid, uuid, text) to service_role;

-- Business functions run as app_owner, which cannot bypass row-level security (as every function since the tenancy audit).
select public._tenancy_own_functions();
