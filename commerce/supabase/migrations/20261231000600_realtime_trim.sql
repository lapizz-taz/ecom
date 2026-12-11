-- SQL 23 (12 Dec 2026, error #16103): checkout_leads leaves the live change feed.
-- The Realtime feed was the heaviest work on the database (3.57 million reads of the change log, about 7 hours in all),
-- and every change to a table in it is read for every open admin. Nothing in the app listens to checkout_leads (it was
-- added on 5 Oct 2026 and never subscribed to), so its changes were read for nothing. Safe to run again; changes no data.
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'checkout_leads') then
    alter publication supabase_realtime drop table public.checkout_leads;
  end if;
end $$;
