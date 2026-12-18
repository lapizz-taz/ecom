// The models Super Admin can pick for each AI provider (Other Integrations → AI models), from lower to higher cost.
// The list is read from the provider with the saved key, so it holds only models that key may use; a short built-in
// list stands in when the provider cannot be asked. The cost order is by model family (lite, mini, nano and haiku cost
// least; pro, opus and the large reasoning models most): providers do not send prices with their model lists, so it
// is a guide for ordering, not a price.
import Anthropic from '@anthropic-ai/sdk'
import { env } from '../env.ts'
import { type AiProvider, geminiBase, type GeminiFetch } from './gemini.ts'
import { chatBase } from './openai.ts'

/** 1: lower cost, 2: mid, 3: higher cost. */
export type CostTier = 1 | 2 | 3
export interface CatalogModel { id: string; tier: CostTier }

const LOW = /(lite|nano|mini|haiku|flash-8b|-8b\b|instant|small|tiny|gemma)/i
const HIGH = /(opus|fable|mythos|-pro\b|pro-|ultra|large|\bo1\b|\bo3\b(?!-mini)|-405b|gpt-5(?![-.]?(mini|nano))|gpt-4\.5)/i

/** Where a model sits in cost, by its family. */
export function costTier(id: string): CostTier {
  if (LOW.test(id)) return 1
  if (HIGH.test(id)) return 3
  return 2
}

/** The models in cost order: lower first, then by name (newest version numbers first within a tier). */
export function byCost(ids: string[]): CatalogModel[] {
  const seen = new Set<string>()
  return ids.filter((id) => id && !seen.has(id) && (seen.add(id), true))
    .map((id) => ({ id, tier: costTier(id) }))
    .sort((a, b) => a.tier - b.tier || b.id.localeCompare(a.id, 'en', { numeric: true }))
}

/** Known models, when the provider's own list cannot be read (no key yet, or the provider did not answer). */
export const KNOWN_MODELS: Record<AiProvider, string[]> = {
  GEMINI: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.5-pro'],
  OPENAI: ['gpt-4.1-nano', 'gpt-4.1-mini', 'gpt-4.1', 'gpt-5-mini', 'gpt-5'],
  ANTHROPIC: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2'],
  GROQ: ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile'],
  OPENROUTER: ['openrouter/auto'],
  CUSTOM: [],
}

/** Chat models only: OpenAI's and Groq's lists also hold voice, image, embedding and moderation models. */
const NOT_CHAT = /(whisper|tts|audio|realtime|transcribe|embedding|embed|moderation|image|dall-e|davinci|babbage|search|guard|vision-preview|computer-use|codex)/i

/** The models this key may use for chat, as the provider lists them; null when the provider could not be asked. */
export async function listModels(provider: AiProvider, apiKey: string, baseUrl: string | null, f: GeminiFetch = fetch): Promise<string[] | null> {
  try {
    if (provider === 'GEMINI') {
      const out: string[] = []
      let page = ''
      for (let i = 0; i < 5; i++) {
        const r = await f(`${geminiBase()}/models?pageSize=200${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, {
          headers: { 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(10_000) })
        if (!r.ok) return out.length ? out : null
        const body = await r.json().catch(() => ({})) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>; nextPageToken?: string }
        for (const m of body.models ?? []) {
          const id = (m.name ?? '').replace(/^models\//, '')
          if (/^gemini-/.test(id) && (m.supportedGenerationMethods ?? []).includes('generateContent') && !NOT_CHAT.test(id)) out.push(id)
        }
        if (!body.nextPageToken) break
        page = body.nextPageToken
      }
      return out
    }
    if (provider === 'ANTHROPIC') {
      const client = new Anthropic({ apiKey, baseURL: env('ANTHROPIC_API_URL') ?? undefined, fetch: f as unknown as typeof fetch, timeout: 10_000, maxRetries: 0 })
      const page = await client.models.list({ limit: 100 })
      return page.data.map((m) => m.id).filter((id) => /^claude-/.test(id))
    }
    const r = await f(`${chatBase(provider, baseUrl ?? undefined)}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) })
    if (!r.ok) return null
    const body = await r.json().catch(() => ({})) as { data?: Array<{ id?: unknown }> }
    const ids = (body.data ?? []).map((m) => (typeof m?.id === 'string' ? m.id : '')).filter(Boolean)
    const chat = ids.filter((id) => !NOT_CHAT.test(id) && (provider !== 'OPENAI' || /^(gpt-|o\d|chatgpt)/.test(id)))
    return chat.slice(0, 300)
  } catch {
    return null
  }
}
