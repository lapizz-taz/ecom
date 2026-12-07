// A small client for Google's Gemini API (generateContent): system instruction, the conversation, function
// calling, and images or voice notes sent inline. The key is the platform's ("ai.gemini" in Vault, Super Admin →
// Integrations → Gemini); it goes in the x-goog-api-key header, never in a URL or a log.
//
// Function calling on thinking models (Gemini 2.5, 3) returns "thought signatures" on the model's parts; the parts
// are handed back exactly as received in the next request, which those models require.

import { env } from '../env.ts'
import { openaiGenerate } from './openai.ts'

export const GEMINI_SECRET = 'ai.gemini'
export const DEFAULT_MODEL = 'gemini-2.5-flash'
/** Which company's model answers: Super Admin chooses (platform_settings ai_assistant.provider). */
export type AiProvider = 'GEMINI' | 'OPENAI'

/** GEMINI_API_URL points the tests at a local stand-in; production uses Google's address. */
export const geminiBase = () => (env('GEMINI_API_URL') ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '')

export interface Part {
  text?: string
  inlineData?: { mimeType: string; data: string }
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string }
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string }
  thought?: boolean
  thoughtSignature?: string
}
export interface Content { role: 'user' | 'model'; parts: Part[] }
export interface FunctionDeclaration { name: string; description: string; parameters?: Record<string, unknown> }

export interface GenerateInput {
  /** OPENAI sends the same request to OpenAI (openai.ts); Gemini otherwise. */
  provider?: AiProvider
  apiKey: string
  model: string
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
}

export class GeminiError extends Error {
  constructor(message: string, readonly status: number, readonly retryable: boolean) {
    super(message)
    this.name = 'GeminiError'
  }
}

export type GeminiFetch = (url: string, init: RequestInit) => Promise<Response>

const thinks = (model: string) => /gemini-(2\.5|[3-9])/i.test(model)

interface RawResponse {
  candidates?: Array<{ content?: { parts?: Part[] }; finishReason?: string }>
  promptFeedback?: { blockReason?: string }
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
  error?: { message?: string; status?: string; code?: number }
}

/** One generateContent call; 429 and 5xx are retried once after a short wait. */
export async function generate(input: GenerateInput, f: GeminiFetch = fetch, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<GenerateOutput> {
  if (input.provider === 'OPENAI') return openaiGenerate(input, f, sleep)
  const body: Record<string, unknown> = {
    contents: input.contents,
    generationConfig: {
      temperature: input.temperature ?? 0.4,
      maxOutputTokens: input.maxOutputTokens ?? 1024,
      ...(input.json ? { responseMimeType: 'application/json' } : {}),
      ...(thinks(input.model) && input.thinking !== undefined ? { thinkingConfig: { thinkingBudget: input.thinking } } : {}),
    },
  }
  if (input.system) body.systemInstruction = { parts: [{ text: input.system }] }
  if (input.tools?.length) {
    body.tools = [{ functionDeclarations: input.tools }]
    body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } }
  }
  const url = `${geminiBase()}/models/${encodeURIComponent(input.model)}:generateContent`
  let last: GeminiError | null = null
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await sleep(1200)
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
      last = new GeminiError(friendlyGeminiError(status, message), status, status === 429 || status >= 500)
      if (last.retryable) continue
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

/** Super Admin's "Save and test": the key can use the model. */
export async function checkGeminiKey(apiKey: string, model: string, f: GeminiFetch = fetch): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  try {
    const r = await f(`${geminiBase()}/models/${encodeURIComponent(model)}`, { headers: { 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(15_000) })
    const body = await r.json().catch(() => ({})) as { displayName?: string; name?: string; error?: { message?: string } }
    if (!r.ok) return { ok: false, error: friendlyGeminiError(r.status, body.error?.message ?? `HTTP ${r.status}`) }
    return { ok: true, name: body.displayName ?? body.name ?? model }
  } catch (e) {
    return { ok: false, error: `Gemini could not be reached: ${(e as Error).message}` }
  }
}
