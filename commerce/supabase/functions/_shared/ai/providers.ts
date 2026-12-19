// The AI providers Super Admin can list (Integrations → AI model), all at once and in order: the first one with its
// key answers, the next ones step in when it fails (a bad key, a closed model, a limit, an outage). Each keeps its own
// key in Vault ("ai.<provider>") and its own model; a custom address (OmniRoute, LiteLLM or any API that speaks
// OpenAI's) also keeps its https address. platform_settings "ai_assistant" holds {enabled, providers: [{id, model,
// base_url, on}], …}; before the list it held {provider, model} for one provider, which still reads as a list of one.
import { ANTHROPIC_DEFAULT_MODEL, ANTHROPIC_KEY_PATTERN, ANTHROPIC_SECRET } from './anthropic.ts'
import { AI_PROVIDERS, type AiProvider, DEFAULT_MODEL, GEMINI_KEY_PATTERN, GEMINI_SECRET, type ProviderCall } from './gemini.ts'
import { OPENAI_SECRET, OPENAI_STYLE } from './openai.ts'

export interface ProviderInfo {
  /** Its name on screens and in messages. */
  name: string
  /** Where its key is kept (platform_credentials / Vault). */
  secret: string
  /** The model used when Super Admin types none (CUSTOM has none: the address decides). */
  model: string
  /** The shape of its keys, checked before the provider is asked. */
  key: RegExp
  /** What a key of it starts with, for the error when another kind is pasted. */
  keyHint: string
  /** Hears voice notes (writes them down). */
  voice: boolean
}

export const PROVIDERS: Record<AiProvider, ProviderInfo> = {
  GEMINI: { name: 'Gemini', secret: GEMINI_SECRET, model: DEFAULT_MODEL, key: GEMINI_KEY_PATTERN, keyHint: 'AIza', voice: true },
  OPENAI: { name: 'OpenAI', secret: OPENAI_SECRET, model: OPENAI_STYLE.OPENAI.model, key: OPENAI_STYLE.OPENAI.key, keyHint: 'sk-', voice: true },
  ANTHROPIC: { name: 'Claude', secret: ANTHROPIC_SECRET, model: ANTHROPIC_DEFAULT_MODEL, key: ANTHROPIC_KEY_PATTERN, keyHint: 'sk-ant-', voice: false },
  GROQ: { name: 'Groq', secret: 'ai.groq', model: OPENAI_STYLE.GROQ.model, key: OPENAI_STYLE.GROQ.key, keyHint: 'gsk_', voice: true },
  OPENROUTER: { name: 'OpenRouter', secret: 'ai.openrouter', model: OPENAI_STYLE.OPENROUTER.model, key: OPENAI_STYLE.OPENROUTER.key, keyHint: 'sk-or-', voice: false },
  CUSTOM: { name: 'Custom (OpenAI-style)', secret: 'ai.custom', model: '', key: OPENAI_STYLE.CUSTOM.key, keyHint: '', voice: false },
}

export const isProvider = (v: unknown): v is AiProvider => typeof v === 'string' && (AI_PROVIDERS as string[]).includes(v)

/** A row's name in the list: its provider and model (no model: the provider's own default). */
export const rowKey = (id: AiProvider, model: string | null) => `${id}:${model ?? PROVIDERS[id].model}`

/** One row of Super Admin's list as saved. */
export interface SavedProvider { id: AiProvider; model: string | null; base_url: string | null; on: boolean }

/** The list as saved, in order, rows of unknown providers and repeats left out; the one-provider setting before the
 *  list reads as a list of one. */
export function savedProviders(value: unknown): SavedProvider[] {
  const v = (value && typeof value === 'object' ? value : {}) as { providers?: unknown; provider?: unknown; model?: unknown }
  const text = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : null)
  if (Array.isArray(v.providers) && v.providers.length) {
    // One row per model: a provider may be in the list more than once, each time with another model (the owner, 18 Dec
    // 2026: Gemini's cheap model first, Claude next, Gemini's stronger one after). A repeat of the same model is left out.
    const seen = new Set<string>()
    const out: SavedProvider[] = []
    for (const row of v.providers) {
      const r = (row && typeof row === 'object' ? row : {}) as { id?: unknown; model?: unknown; base_url?: unknown; on?: unknown }
      const id = typeof r.id === 'string' ? r.id.toUpperCase() : ''
      if (!isProvider(id)) continue
      const model = text(r.model)
      const key = rowKey(id, model)
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ id, model, base_url: text(r.base_url), on: r.on !== false })
    }
    return out
  }
  const id: AiProvider = typeof v.provider === 'string' && v.provider.toUpperCase() === 'OPENAI' ? 'OPENAI' : 'GEMINI'
  return [{ id, model: text(v.model), base_url: null, on: true }]
}

/**
 * The rows one store may use: all of them (null, the platform's choice), or only the models Super Admin chose for it
 * (Super Admin → Credits → AI replies → AI models), in the platform's order. A chosen model answers that store even when
 * it is switched off for the other stores; a model the store was not given never answers it.
 */
export function storeRows(saved: SavedProvider[], allowed: readonly string[] | null | undefined): SavedProvider[] {
  if (!allowed || allowed.length === 0) return saved
  const only = new Set(allowed)
  return saved.filter((p) => only.has(rowKey(p.id, p.model))).map((p) => ({ ...p, on: true }))
}

/** The calls to try, in order: the switched-on providers that have a key (and a model and an address where needed). */
export function providerChain(saved: SavedProvider[], keys: Partial<Record<AiProvider, string>>, allowed?: readonly string[] | null): ProviderCall[] {
  const out: ProviderCall[] = []
  for (const p of storeRows(saved, allowed)) {
    const apiKey = keys[p.id]
    if (!p.on || !apiKey) continue
    const model = p.model ?? PROVIDERS[p.id].model
    if (!model) continue
    if (p.id === 'CUSTOM' && !p.base_url) continue
    out.push({ provider: p.id, apiKey, model, ...(p.id === 'CUSTOM' ? { baseUrl: p.base_url! } : {}) })
  }
  return out
}
