-- SQL 24 (12 Dec 2026, error #17765): how several products are sent, chosen per store (AI Controls → Showing
-- products). Meta put Sonar's Page on hold about an hour after each of two bursts to one customer (30 and then 46
-- messages in 15 minutes: every product as its photo, then its words). The way that sent them is gone; a store
-- chooses one of:
--   CAROUSEL_LIMIT (none saved means this): up to 10 products in one swipeable message on Messenger and Instagram,
--                  and at most 15 assistant messages to one customer in 15 minutes;
--   CAROUSEL:       the carousel without the limit;
--   ONE_BY_ONE:     each product as its photo, then its words, at most 5 (the rest in one text message).
-- Kept in ai_settings.products (with show, link, feature, out_of_stock), so it is part of the training versions like
-- the rest of Showing products. Safe to run again; run after SQL 10.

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
  if coalesce(p ->> 'send', 'CAROUSEL_LIMIT') not in ('CAROUSEL_LIMIT', 'CAROUSEL', 'ONE_BY_ONE') then
    raise exception 'VALIDATION: send products as a carousel (with or without the limit) or one by one' using errcode = '22023';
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
