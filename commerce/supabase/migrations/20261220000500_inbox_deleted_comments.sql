-- =============================================================================
-- Comments: a deleted comment shows only under Deleted (4 Dec 2026).
--
-- Before, a comment deleted on Facebook or Instagram (by staff with "Delete on Meta", or by the customer)
-- stayed in All and in every other tab with a "Deleted" badge. Now every tab but Deleted leaves it out:
-- All, Awaiting reply, Replied, No reply needed, Unread, Liked, Hidden, Filtered. The counts follow (All,
-- Unread), and a post's "total" counts only the comments still there.
--
-- _inbox_comment_state is short and replaced whole; inbox_comments_overview is patched in place
-- (CREATE OR REPLACE keeps owner and grants). Safe to re-run.
-- =============================================================================

create or replace function public._inbox_comment_state(c public.inbox_conversations, r public.inbox_messages, p_state text)
returns boolean
language sql
stable
as $$
  select case coalesce(nullif(p_state, ''), 'all')
    when 'deleted' then r.removed_at is not null
    else r.removed_at is null and case coalesce(nullif(p_state, ''), 'all')
      when 'awaiting' then c.awaiting_since is not null and not c.no_reply_needed and c.status <> 'DONE'
      when 'replied' then exists (select 1 from public.inbox_messages o where o.conversation_id = c.id and o.direction = 'OUT' and o.status <> 'FAILED')
      when 'no_reply' then c.no_reply_needed
      when 'unread' then c.unread_count > 0
      when 'liked' then coalesce(r.liked, false)
      when 'hidden' then coalesce(r.hidden, false)
      when 'filtered' then r.filtered is not null
      else true end
    end
$$;
revoke all on function public._inbox_comment_state(public.inbox_conversations, public.inbox_messages, text) from public, anon, authenticated;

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
    raise exception 'inbox deleted comments: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- Single-line texts only: an SQL editor may send its own line breaks, which would never match.
select pg_temp.patch_fn('public.inbox_comments_overview(jsonb)',
  $a$'all', (select count(*) from base),$a$,
  $b$'all', (select count(*) from base b where public._inbox_comment_state(b.c, b.r, 'all')),$b$);

select pg_temp.patch_fn('public.inbox_comments_overview(jsonb)',
  $a$'unread', (select count(*) from base b where (b.c).unread_count > 0),$a$,
  $b$'unread', (select count(*) from base b where public._inbox_comment_state(b.c, b.r, 'unread')),$b$);

select pg_temp.patch_fn('public.inbox_comments_overview(jsonb)',
  $a$and t.post_external_id is not distinct from f.post_id),$a$,
  $b$and t.post_external_id is not distinct from f.post_id and not exists (select 1 from public.inbox_messages d where d.conversation_id = t.id and d.external_id = t.thread_key and d.removed_at is not null)),$b$);

select public._tenancy_own_functions();
