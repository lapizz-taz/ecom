-- =============================================================================
-- SQL 53 · Security audit run 7, group I: courier webhook events and ad accounts
-- =============================================================================
-- Safe to run again. Run after SQL 52. Deletes no business data.
--
-- A courier's event key is kept per courier (or per store on the shared address), so one store can never use up
-- another store's event keys and block its parcel updates (#161). An ad account is unique per store, not across the
-- platform: one store connecting a Google or TikTok login no longer blocks every other store that can see the same
-- account, also after it disconnected (#163).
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
    raise exception 'SQL 53: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- ---------------------------------------------------------------- #161 courier event keys per courier
select pg_temp.patch_fn('public.record_courier_webhook(uuid, text, jsonb)',
  $f$values (p_courier_id, p_provider, left(p_event ->> 'event_key', 300),$f$,
  $t$values (p_courier_id, p_provider, left(coalesce(p_courier_id::text, public.current_merchant_id()::text, '-') || ':' || (p_event ->> 'event_key'), 300),$t$);

-- ---------------------------------------------------------------- #163 ad accounts unique per store
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.ad_accounts'::regclass and conname = 'ad_accounts_merchant_platform_external_id_key') then
    alter table public.ad_accounts add constraint ad_accounts_merchant_platform_external_id_key unique (merchant_id, platform, external_id);
  end if;
end $$;

select pg_temp.patch_fn('public.ad_connection_save(text, jsonb, uuid)',
  $f$  on conflict (platform, external_id) do update set$f$,
  $t$  on conflict (merchant_id, platform, external_id) do update set$t$);

alter table public.ad_accounts drop constraint if exists ad_accounts_platform_external_id_key;

select public._tenancy_own_functions();
