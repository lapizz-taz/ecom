-- =============================================================================
-- SQL 58. Stickers print by invoice number or grouped by SKU (20 Dec 2026).
--
-- The owner: "In printing, there will be two options: print sticker by invoice, print sticker grouped by SKU." The
-- browser sorts the labels (by the order number, 1000, 1001, 1002 …, or with orders holding the same SKUs one after
-- another) and mark_labels_printed keeps each label's place in the run, as since SQL 38. This only lets it record the
-- new choice, INVOICE, so packing says "By invoice number"; before it is run an invoice run is recorded as LISTED and
-- packing still follows the printed order. Old runs (LISTED, PRODUCT) keep their names.
--
-- mark_labels_printed is patched in place (CREATE OR REPLACE keeps its owner and grants). Safe to run again.
-- Run after SQL 57.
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
    raise exception 'SQL 58: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.
select pg_temp.patch_fn('public.mark_labels_printed(uuid[],text,text)',
  $a$in ('LISTED', 'SKU', 'PRODUCT')$a$,
  $b$in ('LISTED', 'INVOICE', 'SKU', 'PRODUCT')$b$);

select public._tenancy_own_functions();
