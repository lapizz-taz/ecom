-- =============================================================================
-- SQL 55 · Which AI models a store uses (Super Admin)
-- =============================================================================
-- Safe to run again. Run after SQL 54. Deletes no business data.
--
-- Super Admin → Credits & Wallets → AI replies → a store's "AI models": All models (the platform's list, in its
-- order, as before) or Only these (for example only Claude Haiku 5.5, or only Claude Opus 5.5). A store on "Only
-- these" is answered by its chosen models alone, in the platform's order, even a model switched off for the other
-- stores ("Don't use" in AI models); never by any other model. Nothing is set for any store, so every store keeps
-- using all models until a Super Admin chooses.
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
    raise exception 'SQL 55: % has changed (% matches for "%")', p_fn, v_hits, left(p_from, 60);
  end if;
  execute replace(v_old, p_from, p_to);
end $$;

-- A store's models: null = all of them. Each entry is a row of the platform's list, "PROVIDER:model".
alter table public.merchants add column if not exists ai_models text[];
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'merchants_ai_models_check') then
    alter table public.merchants add constraint merchants_ai_models_check
      check (ai_models is null or (cardinality(ai_models) between 1 and 20));
  end if;
end $$;

-- It reads and writes the store it is given (not the caller's own store) and checks the caller itself, so it keeps the
-- migration owner (named here before it is created).
insert into public.tenancy_exempt_functions (name, reason) values
  ('platform_ai_models', 'Super Admin: chooses which AI models one store uses; checks the platform permission and the stores the employee may see')
on conflict (name) do nothing;

-- Super Admin chooses a store's models. p_models null or empty: all models.
create or replace function public.platform_ai_models(p_merchant uuid, p_models text[], p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_before text[];
  v_found boolean;
  v_next text[];
  v_bad text;
begin
  perform public._platform_require('credits', 'manage', p_merchant);
  -- Which model answers a store (and what it costs the platform) is set by a Super Admin only.
  if not public._platform_is_super() then
    raise exception 'PERMISSION_DENIED: only a Super Admin can choose a store''s AI models' using errcode = '42501';
  end if;
  select ai_models, true into v_before, v_found from public.merchants where id = p_merchant and deleted_at is null;
  if not coalesce(v_found, false) then
    raise exception 'NOT_FOUND: store not found' using errcode = 'P0002';
  end if;
  -- Kept in the order given, each once, trimmed; the platform's own order decides which answers first.
  select array_agg(m order by first_at) into v_next
  from (select btrim(x) as m, min(o) as first_at from unnest(coalesce(p_models, '{}'::text[])) with ordinality as t(x, o)
        where btrim(x) <> '' group by btrim(x)) s;
  if v_next is not null then
    select m into v_bad from unnest(v_next) as m
    where m !~ '^(GEMINI|OPENAI|ANTHROPIC|GROQ|OPENROUTER|CUSTOM):[A-Za-z0-9._:/@-]{1,120}$' limit 1;
    if v_bad is not null then
      raise exception 'VALIDATION: "%" is not a model of the AI models list', left(v_bad, 80) using errcode = '22023';
    end if;
    if cardinality(v_next) > 20 then
      raise exception 'VALIDATION: choose 20 models at most' using errcode = '22023';
    end if;
  end if;
  update public.merchants set ai_models = v_next where id = p_merchant;
  perform public._platform_log('ai.store_models', p_merchant, 'merchant', p_merchant::text, left(p_note, 500),
    jsonb_build_object('ai_models', to_jsonb(v_before)), jsonb_build_object('ai_models', to_jsonb(v_next)));
  return public.platform_ai_billing();
end;
$$;

-- The server that answers a store's customers reads that store's models (the store from the request).
create or replace function public.ai_store_models()
returns text[]
language plpgsql
stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_system();
  return (select ai_models from public.merchants where id = public.current_merchant_id());
end;
$$;

revoke all on function public.platform_ai_models(uuid, text[], text) from public, anon;
grant execute on function public.platform_ai_models(uuid, text[], text) to authenticated, service_role;
revoke all on function public.ai_store_models() from public, anon, authenticated;
grant execute on function public.ai_store_models() to service_role;

-- Super Admin's list of stores shows each store's models.
select pg_temp.patch_fn('public.platform_ai_billing()',
  $f$'unlimited', m.ai_unlimited,$f$,
  $f$'unlimited', m.ai_unlimited, 'models', to_jsonb(m.ai_models),$f$);

select public._tenancy_own_functions();
