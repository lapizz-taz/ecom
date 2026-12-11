// A small client for Google's Gemini API (generateContent): system instruction, the conversation, function
// calling, and images or voice notes sent inline. The key is the platform's ("ai.gemini" in Vault, Super Admin →
// Integrations → Gemini); it goes in the x-goog-api-key header, never in a URL or a log.
//
// Function calling on thinking models (Gemini 2.5, 3) returns "thought signatures" on the model's parts; the parts
// are handed back exactly as received in the next request, which those models require.

import { env } from '../env.ts'
import { anthropicGenerate } from './anthropic.ts'
import { openaiGenerate } from './openai.ts'

export const GEMINI_SECRET = 'ai.gemini'
/** Google stopped giving gemini-2.5-flash to new keys in 2026 ("no longer available to new users") and names
 *  gemini-3.5-flash-lite in its place. */
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite'
/** Which company's model answers: Super Admin lists them in order (platform_settings ai_assistant.providers). GROQ,
 *  OPENROUTER and CUSTOM (an address that speaks OpenAI's API, like OmniRoute) go through the OpenAI client. */
export type AiProvider = 'GEMINI' | 'OPENAI' | 'ANTHROPIC' | 'GROQ' | 'OPENROUTER' | 'CUSTOM'
export const AI_PROVIDERS: AiProvider[] = ['GEMINI', 'OPENAI', 'ANTHROPIC', 'GROQ', 'OPENROUTER', 'CUSTOM']

/** One provider with its key, model and (CUSTOM) address: the next one tried when the one before fails. */
export interface ProviderCall { provider: AiProvider; apiKey: string; model: string; baseUrl?: string }

/** GEMINI_API_URL points the tests at a local stand-in; production uses Google's address. */
export const geminiBase = () => (env('GEMINI_API_URL') ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '')

export interface Part {
  text?: string
  inlineData?: { mimeType: string; data: string }
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string }
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string }
  thought?: boolean
  thoughtSignature?: string
  /** A provider's own block (Claude's content blocks, thinking included), handed back to it unchanged. */
  raw?: unknown
}
export interface Content { role: 'user' | 'model'; parts: Part[] }
export interface FunctionDeclaration { name: string; description: string; parameters?: Record<string, unknown> }

export interface GenerateInput {
  /** OPENAI, GROQ, OPENROUTER and CUSTOM go to openai.ts, ANTHROPIC to anthropic.ts; Gemini otherwise. */
  provider?: AiProvider
  apiKey: string
  model: string
  /** CUSTOM: the address of the OpenAI-style API (https://…/v1). */
  baseUrl?: string
  /** Tried in order when this provider fails (Super Admin's list after the first). */
  fallbacks?: ProviderCall[]
  system?: string
  contents: Content[]
  tools?: FunctionDeclaration[]
  temperature?: number
  maxOutputTokens?: number
  /** Ask for JSON only (no tools). */
  json?: boolean
  /** Thinking budget for models that think (0 turns it off where allowed). */
  thinking?: number
  timeoutMs?: number
}

export interface FunctionCall { name: string; args: Record<string, unknown>; id?: string }
export interface GenerateOutput {
  /** The model's parts, as received (handed back unchanged on the next call). */
  parts: Part[]
  text: string
  calls: FunctionCall[]
  finishReason: string | null
  usage: { input: number; output: number }
  /** The model that answered, when Gemini had to use another than the one asked for (or a fallback answered). */
  model?: string
  /** The provider that answered, when the first in the list failed. */
  provider?: AiProvider
}

/** The provider fields of a model context, for a generate call: `generate({ ...via(g), contents })`. */
export const via = (g: { provider?: AiProvider; apiKey: string; model: string; baseUrl?: string; fallbacks?: ProviderCall[] }) =>
  ({ provider: g.provider, apiKey: g.apiKey, model: g.model, baseUrl: g.baseUrl, fallbacks: g.fallbacks })

export class GeminiError extends Error {
  constructor(message: string, readonly status: number, readonly retryable: boolean) {
    super(message)
    this.name = 'GeminiError'
  }
}

export type GeminiFetch = (url: string, init: RequestInit) => Promise<Response>

const thinks = (model: string) => /gemini-(2\.5|[3-9])/i.test(model)

/**
 * Models that refused a thinking setting (model + budget), remembered while the Worker runs so later calls do not pay
 * for the refusal again. Gemini answers some refusals only with "Request contains an invalid argument." (11 Dec 2026:
 * every call that turned thinking off, thinkingBudget 0, failed so on the live model: comment replies, photo matching,
 * voice notes; the chat answers, with a budget of 512, went through).
 */
const refusedThinking = new Map<string, number | undefined>()
/**
 * A thinking budget this model refused, and what to send instead: when it refused thinking as such ("Thinking budget is
 * not supported"), none; when it only said "invalid argument" to "off", 512 (the least the chat answers use).
 */
const thinkingInstead = (budget: number | undefined, message: string) => (budget === 0 && !/thinking/i.test(message) ? 512 : undefined)

/** The model Google names in a "model not available" answer ("… Please update your code to use
 *  models/gemini-3.5-flash-lite …"), when it is a Gemini model other than the one asked for. */
export function suggestedModel(message: string, asked: string): string | null {
  const name = /\buse\s+(?:models\/)?(gemini-[0-9][a-z0-9.-]{0,58}[a-z0-9])/i.exec(message)?.[1]?.toLowerCase() ?? null
  return name && name !== asked.toLowerCase() ? name : null
}

/** A model Gemini refused (404) and the one that answered in its place, kept while this instance runs so later
 *  calls go straight to it. */
const replaced = new Map<string, string>()

interface RawResponse {
  candidates?: Array<{ content?: { parts?: Part[] }; finishReason?: string }>
  promptFeedback?: { blockReason?: string }
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
  error?: { message?: string; status?: string; code?: number }
}

/**
 * One generateContent call. 429 and 5xx are retried once after a short wait. A model Gemini no longer gives the
 * key (404, as gemini-2.5-flash for new keys) is swapped once for the model Google names, else ours, and the swap
 * is remembered; a thinking setting the model refuses (400) is dropped once.
 */
export async function generate(input: GenerateInput, f: GeminiFetch = fetch, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<GenerateOutput> {
  // Super Admin's providers in order: the next one answers when this one fails (a bad key, a closed model, a limit,
  // an outage), so customers are still answered.
  const chain: ProviderCall[] = [{ provider: input.provider ?? 'GEMINI', apiKey: input.apiKey, model: input.model, baseUrl: input.baseUrl }, ...(input.fallbacks ?? [])]
  let last: unknown = null
  for (let i = 0; i < chain.length; i++) {
    const p = chain[i]
    try {
      const out = await generateOne({ ...input, provider: p.provider, apiKey: p.apiKey, model: p.model, baseUrl: p.baseUrl, fallbacks: undefined }, f, sleep)
      return i === 0 ? out : { ...out, provider: p.provider, model: out.model ?? p.model }
    } catch (e) {
      last = e
      if (i < chain.length - 1) console.warn(`AI provider ${p.provider} failed, ${chain[i + 1].provider} answers instead: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`)
    }
  }
  throw last
}

function generateOne(input: GenerateInput, f: GeminiFetch, sleep: (ms: number) => Promise<unknown>): Promise<GenerateOutput> {
  switch (input.provider) {
    case 'OPENAI': case 'GROQ': case 'OPENROUTER': case 'CUSTOM':
      return openaiGenerate(input, f, sleep as (ms: number) => Promise<void>)
    case 'ANTHROPIC':
      return anthropicGenerate(input, f)
    default:
      return geminiGenerate(input, f, sleep)
  }
}

/** Parts as Gemini takes them: another provider's own blocks (Claude's thinking) left out, its text and calls kept. */
const forGemini = (contents: Content[]): Content[] => contents.map((c) => ({
  role: c.role,
  parts: c.parts.filter((p) => !(p.raw && p.thought)).map(({ raw: _raw, ...rest }) => rest),
})).filter((c) => c.parts.length)

async function geminiGenerate(input: GenerateInput, f: GeminiFetch, sleep: (ms: number) => Promise<unknown>): Promise<GenerateOutput> {
  let model = replaced.get(input.model) ?? input.model
  let thinking = input.thinking
  const remembered = `${model}:${thinking}`
  // Refused before (remembered while the Worker runs): what worked instead, at once.
  let thinkingRetry = !refusedThinking.has(remembered)
  if (!thinkingRetry) thinking = refusedThinking.get(remembered)
  let json = input.json
  let swapped = false
  let busyRetried = false
  let last: GeminiError | null = null
  for (let tries = 0; tries < 4; tries++) {
    const sendsThinking = thinks(model) && thinking !== undefined
    const body: Record<string, unknown> = {
      contents: forGemini(input.contents),
      generationConfig: {
        temperature: input.temperature ?? 0.4,
        maxOutputTokens: input.maxOutputTokens ?? 1024,
        ...(json ? { responseMimeType: 'application/json' } : {}),
        ...(sendsThinking ? { thinkingConfig: { thinkingBudget: thinking } } : {}),
      },
    }
    if (input.system) body.systemInstruction = { parts: [{ text: input.system }] }
    if (input.tools?.length) {
      body.tools = [{ functionDeclarations: input.tools }]
      body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } }
    }
    const url = `${geminiBase()}/models/${encodeURIComponent(model)}:generateContent`
    let response: Response
    try {
      response = await f(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': input.apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(input.timeoutMs ?? 30_000),
      })
    } catch (e) {
      last = new GeminiError(`Gemini could not be reached: ${(e as Error).message}`, 0, true)
      if (busyRetried) break
      busyRetried = true
      await sleep(1200)
      continue
    }
    const text = await response.text()
    let raw: RawResponse = {}
    try {
      raw = JSON.parse(text) as RawResponse
    } catch {
      // not JSON
    }
    if (!response.ok || raw.error) {
      const status = response.status || raw.error?.code || 0
      const message = raw.error?.message ?? `HTTP ${status}`
      // A model this key may not use: once, the one Google names (or ours), remembered for the next calls.
      if (status === 404 && !swapped) {
        const next = suggestedModel(message, model) ?? (model !== DEFAULT_MODEL ? DEFAULT_MODEL : null)
        if (next) {
          console.warn(`Gemini refused ${model} (${message.slice(0, 160)}); answering with ${next}. Change the model in Super Admin → Integrations → AI model.`)
          replaced.set(input.model, next)
          model = next
          swapped = true
          continue
        }
      }
      // A thinking setting this model does not take: once more without it (Gemini may only say "invalid argument").
      if (status === 400 && sendsThinking && thinkingRetry && /thinking|invalid argument/i.test(message)) {
        const instead = thinkingInstead(thinking, message)
        console.warn(`Gemini refused thinking ${thinking} on ${model} (${message.slice(0, 120)}); asked again with ${instead ?? 'no setting'}`)
        refusedThinking.set(remembered, instead)
        thinking = instead
        thinkingRetry = false
        continue
      }
      // Still refused with a JSON answer asked for: once more without (the prompt asks for JSON all the same).
      if (status === 400 && json && /invalid argument/i.test(message)) {
        console.warn(`Gemini refused a JSON answer on ${model} (${message.slice(0, 120)}); asked again without it`)
        json = false
        continue
      }
      last = new GeminiError(friendlyGeminiError(status, message), status, status === 429 || status >= 500)
      if (last.retryable && !busyRetried) {
        busyRetried = true
        await sleep(1200)
        continue
      }
      throw last
    }
    const candidate = raw.candidates?.[0]
    if (!candidate) {
      throw new GeminiError(raw.promptFeedback?.blockReason ? `Gemini refused the message (${raw.promptFeedback.blockReason})` : 'Gemini sent no answer', 200, false)
    }
    const parts = candidate.content?.parts ?? []
    return {
      parts,
      text: parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim(),
      calls: parts.filter((p) => p.functionCall).map((p) => ({ name: p.functionCall!.name, args: p.functionCall!.args ?? {}, id: p.functionCall!.id })),
      finishReason: candidate.finishReason ?? null,
      usage: {
        input: raw.usageMetadata?.promptTokenCount ?? 0,
        output: (raw.usageMetadata?.candidatesTokenCount ?? 0) + (raw.usageMetadata?.thoughtsTokenCount ?? 0),
      },
      ...(model !== input.model ? { model } : {}),
    }
  }
  throw last ?? new GeminiError('Gemini could not be reached', 0, true)
}

/** A Gemini API key as Google AI Studio gives it: the older "AIza…" keys and the newer "AQ.…" ones, which have a dot. */
export const GEMINI_KEY_PATTERN = /^[A-Za-z0-9._-]{20,200}$/

/** Gemini's errors in words the team can act on (never the key, in either form). */
export function friendlyGeminiError(status: number, message: string): string {
  const m = message.replace(/\b(AIza|AQ\.)[0-9A-Za-z_.-]{10,}/g, '$1…')
  if (status === 400 && /api key not valid|API_KEY_INVALID/i.test(m)) return 'Gemini did not accept the API key'
  if (status === 403) return `Gemini refused the key (${m.slice(0, 160)})`
  if (status === 404) return `This Gemini model is not available to the key (${m.slice(0, 160)})`
  if (status === 429) return 'Gemini is busy or the key reached its limit; it tries again shortly'
  if (status >= 500) return 'Gemini had a problem on its side; it tries again shortly'
  return `Gemini: ${m.slice(0, 200)}`
}

/** What Super Admin's "Check & save" sends: a tiny real request, so it costs next to nothing. */
export const KEY_CHECK_PROMPT = 'Reply with the word OK.'

/**
 * Super Admin's "Check & save": a tiny real request with the model, so a model the key may not use is caught
 * here, not when customers write (looking the model up passed for gemini-2.5-flash, which new keys may no longer
 * use). A refused model names the one to type instead.
 */
export async function checkGeminiKey(apiKey: string, model: string, f: GeminiFetch = fetch): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  try {
    const r = await f(`${geminiBase()}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: KEY_CHECK_PROMPT }] }], generationConfig: { temperature: 0, maxOutputTokens: 32 } }),
      signal: AbortSignal.timeout(20_000),
    })
    const body = await r.json().catch(() => ({})) as { error?: { message?: string } }
    if (!r.ok) {
      const message = body.error?.message ?? `HTTP ${r.status}`
      const instead = r.status === 404 ? suggestedModel(message, model) ?? (model !== DEFAULT_MODEL ? DEFAULT_MODEL : null) : null
      if (instead) return { ok: false, error: `Gemini does not let this key use ${model}${/new users/i.test(message) ? ' (closed to new keys)' : ''}. Type ${instead} as the model and save again` }
      return { ok: false, error: friendlyGeminiError(r.status, message) }
    }
    return { ok: true, name: model }
  } catch (e) {
    return { ok: false, error: `Gemini could not be reached: ${(e as Error).message}` }
  }
}
