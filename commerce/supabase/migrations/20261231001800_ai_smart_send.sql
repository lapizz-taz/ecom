-- SQL 30 (14 Dec 2026, the owner): a Smart way to send products, and the Pages Meta put on hold shown in the store's
-- settings. Showing products → "How they are sent on Messenger and Instagram" gets a third choice:
--   SMART:          the first 3 products each as its photo then its words, the rest in one carousel (with photos);
--   CAROUSEL_LIMIT: (none saved means this) up to 10 products in one swipeable message (the name is kept from SQL 24);
--   CAROUSEL:       the same carousel (an older saved name);
--   ONE_BY_ONE:     every product as its own photo then its words.
-- A Page Meta held in the last 3 days gets the safety limit whatever is chosen (15 assistant messages to one customer in
-- 15 minutes): what fits goes as chosen, the rest in one carousel with photos; never a line saying more are there with
-- no photo sent. Other Pages send normally. ai_channel_holds lists the store's Pages held in those 3 days for AI
-- Controls. Safe to run again; run after SQL 29.

create or replace function public.ai_products_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
begin
  perform public.require_permission('inbox.manage');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION: choose how products are shown' using errcode = '22023';
  end if;
  if coalesce(p ->> 'show', '0') !~ '^(0|3|5|10)$' then
    raise exception 'VALIDATION: show all of them, or 3, 5 or 10 at a time' using errcode = '22023';
  end if;
  if coalesce(p ->> 'send', 'CAROUSEL_LIMIT') not in ('CAROUSEL_LIMIT', 'CAROUSEL', 'ONE_BY_ONE', 'SMART') then
    raise exception 'VALIDATION: send products as Smart, a carousel or one by one' using errcode = '22023';
  end if;
  v := jsonb_build_object(
    'show', coalesce(p ->> 'show', '0')::int,
    'link', coalesce(p ->> 'link', 'true') <> 'false',
    'feature', coalesce(p ->> 'feature', 'true') <> 'false',
    'out_of_stock', coalesce(p ->> 'out_of_stock', 'true') <> 'false',
    'send', coalesce(p ->> 'send', 'CAROUSEL_LIMIT'));
  insert into public.ai_settings as a (merchant_id, products, updated_by, updated_at)
  values (public.current_merchant_id(), v, auth.uid(), now())
  on conflict (merchant_id) do update set products = excluded.products, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform public.log_audit('ai.products_saved', 'ai_settings', null, null, v);
  return public.ai_settings_view();
end;
$$;

revoke all on function public.ai_products_save(jsonb) from public, anon;
grant execute on function public.ai_products_save(jsonb) to authenticated, service_role;

-- The store's Pages Meta held in the last 3 days: the safety limit is on for them until 3 days after the last hold.
create or replace function public.ai_channel_holds()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_permission('inbox.view');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'platform', c.platform, 'name', c.name, 'last_hold_at', c.last_hold_at,
      'held_now', c.status = 'FAILED' and c.status_error like 'Meta has temporarily stopped this Page%' and c.updated_at > now() - interval '20 minutes',
      'limit_until', c.last_hold_at + interval '3 days') order by c.last_hold_at desc)
    from public.inbox_channels c
    where c.merchant_id = public.current_merchant_id()
      and c.status <> 'DISCONNECTED'
      and c.last_hold_at > now() - interval '3 days'), '[]'::jsonb);
end;
$$;

revoke all on function public.ai_channel_holds() from public, anon;
grant execute on function public.ai_channel_holds() to authenticated, service_role;

select public._tenancy_own_functions();
