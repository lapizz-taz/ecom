-- SQL 28 (12 Dec 2026, the owner: "at the very first I want All"): the AI Unified Inbox's first tab, All, lists every
-- chat with the assistant, newest first, each with the place it is in now. ai_inbox_list takes the queue 'ALL'
-- (patched in place, so everything else in it stays as it is). Safe to run again. Run after SQL 27.
do $$
declare
  v_def text := replace(pg_get_functiondef('public.ai_inbox_list(jsonb)'::regprocedure), E'\r', '');
  v_new text;
begin
  if position($t$v_queue = 'ALL'$t$ in v_def) = 0 then
    v_new := replace(v_def,
      $t$if v_queue not in ('ACTIVE', 'ORDER_REQUEST', 'UNREPLIED', 'PREORDER', 'PAYMENT', 'TICKET', 'RESOLVED', 'SPAM') then$t$,
      $t$if v_queue not in ('ALL', 'ACTIVE', 'ORDER_REQUEST', 'UNREPLIED', 'PREORDER', 'PAYMENT', 'TICKET', 'RESOLVED', 'SPAM') then$t$);
    v_new := replace(v_new, $t$select * from base where q_now = v_queue$t$, $t$select * from base where v_queue = 'ALL' or q_now = v_queue$t$);
    if v_new <> v_def then
      execute v_new;
    end if;
  end if;
  v_def := replace(pg_get_functiondef('public.ai_inbox_list(jsonb)'::regprocedure), E'\r', '');
  if position($t$v_queue = 'ALL'$t$ in v_def) = 0 then
    raise notice 'ai_inbox_list: its lines were not found (run SQL 8 first); the All tab will say the list could not load';
  end if;
end $$;

select public._tenancy_own_functions();
