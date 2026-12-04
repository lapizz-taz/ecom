-- =============================================================================
-- Cloud Calling: a call is never billed beyond the time it was allowed (4 Dec 2026).
--
-- When a call starts, the gateway is told the longest it may run (what the balance and the business's
-- limit allow) and that much money is held. Found by the gateway's end-to-end test: with 0.095 tk left
-- (12 seconds), the call ran 12.3 s because the gateway started its timer after connecting the call;
-- billing rounds up to whole seconds, so it was billed 13 s (0.0997 tk) and the balance went below zero.
-- The gateway now times the limit from the answer and never reports more; here the database also bills
-- at most the allowed seconds (max_seconds), whatever the gateway reports.
--
-- pbx_gw_call_ended is patched in place (CREATE OR REPLACE keeps owner and grants). Safe to re-run.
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
    raise exception 'pbx bill within limit: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.
select pg_temp.patch_fn('public.pbx_gw_call_ended(uuid,text,numeric,text,boolean)',
  $a$v_billed := ceil(greatest(coalesce(p_billsec, 0), 0))::int;$a$,
  $b$v_billed := least(ceil(greatest(coalesce(p_billsec, 0), 0))::int, coalesce(c.max_seconds, 2147483647));$b$);

select public._tenancy_own_functions();
