-- =============================================================================
-- AI assistant on OpenAI as well as Gemini (7 Dec 2026, the owner's call; after 20261223000200_ai_setup_shorter.sql)
--
-- Super Admin chooses which company's model answers (Integrations → AI model: platform_settings "ai_assistant"
-- .provider, GEMINI or OPENAI) and saves each provider's API key in Vault ("ai.gemini", "ai.openai"). The assistant
-- counts as connected when the chosen provider's key is saved, so a store's chats wait for the team (PLATFORM_OFF)
-- while it is not. The engine picks the matching key itself.
--
-- Only _platform_ai_settings changes: it says which provider is chosen, that provider's default model when none is
-- saved, and whether its key is there. The old "instagram_approved" value is no longer read (SQL 4). Safe to re-run.
-- =============================================================================

create or replace function public._platform_ai_settings()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'provider', case when upper(coalesce(v ->> 'provider', '')) = 'OPENAI' then 'OPENAI' else 'GEMINI' end,
    'model', coalesce(nullif(btrim(v ->> 'model'), ''), case when upper(coalesce(v ->> 'provider', '')) = 'OPENAI' then 'gpt-4.1-mini' else 'gemini-2.5-flash' end),
    'has_key', exists (select 1 from public.platform_credentials
                       where key = case when upper(coalesce(v ->> 'provider', '')) = 'OPENAI' then 'ai.openai' else 'ai.gemini' end
                         and hint is not null))
  from (select coalesce((select value from public.platform_settings where key = 'ai_assistant'), '{}'::jsonb) as v) s
$$;

select public._tenancy_own_functions();
