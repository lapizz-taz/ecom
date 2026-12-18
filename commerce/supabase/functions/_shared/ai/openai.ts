// OpenAI behind the same input and output as the Gemini client, so the assistant runs on either provider (Super Admin →
// Integrations → AI model): the Chat Completions API with the system prompt, the conversation, function calling (each
// tool call goes back with its answer by id), photos as data URLs and JSON answers. Voice notes go to the
// transcription endpoint. The key ("ai.openai" in Vault) goes in the Authorization header, never in a URL or a log.
//
// Groq, OpenRouter and any address that speaks the same API (CUSTOM: OmniRoute, LiteLLM, a gateway of the platform's
// own) use this client too, each at its own address with its own key ("ai.groq", "ai.openrouter", "ai.custom").
//
// gemini.ts hands requests here when the provider is OPENAI, GROQ, OPENROUTER or CUSTOM; this file only uses its types
// and its error class inside functions, so the two modules can import each other.

import { env } from '../env.ts'
import { type AiProvider, type Content, type FunctionDeclaration, GeminiError, type GeminiFetch, type GenerateInput, type GenerateOutput, type Part } from './gemini.ts'

export const OPENAI_SECRET = 'ai.openai'
export const OPENAI_DEFAULT_MODEL = 'gpt-4.1-mini'
/** Voice notes are written down by this model (it reads Bangla, and the ogg/opus files WhatsApp sends). */
export const OPENAI_TRANSCRIBE_MODEL = 'whisper-1'

/** OPENAI_API_URL points the tests at a local stand-in; production uses OpenAI's address. */
export const openaiBase = () => (env('OPENAI_API_URL') ?? 'https://api.openai.com/v1').replace(/\/+$/, '')

/** An OpenAI API key: "sk-" then letters, digits, dashes and underscores (project keys are long). */
export const OPENAI_KEY_PATTERN = /^sk-[A-Za-z0-9_-]{20,300}$/

/** The providers that speak OpenAI's Chat Completions API. */
export type OpenAiStyle = 'OPENAI' | 'GROQ' | 'OPENROUTER' | 'CUSTOM'
export const isOpenAiStyle = (p: AiProvider | undefined): p is OpenAiStyle => p === 'OPENAI' || p === 'GROQ' || p === 'OPENROUTER' || p === 'CUSTOM'

/** Each provider's name in messages, its default model, the shape of its keys and where voice notes go (when it has it). */
export const OPENAI_STYLE: Record<OpenAiStyle, { name: string; model: string; key: RegExp; transcribe: string | null }> = {
  OPENAI: { name: 'OpenAI', model: OPENAI_DEFAULT_MODEL, key: OPENAI_KEY_PATTERN, transcribe: OPENAI_TRANSCRIBE_MODEL },
  GROQ: { name: 'Groq', model: 'llama-3.3-70b-versatile', key: /^gsk_[A-Za-z0-9]{20,200}$/, transcribe: 'whisper-large-v3-turbo' },
  OPENROUTER: { name: 'OpenRouter', model: 'openrouter/auto', key: /^sk-or-[A-Za-z0-9_-]{20,300}$/, transcribe: null },
  // Gateways have keys of every shape: any 8 to 400 visible characters.
  CUSTOM: { name: 'Your AI address', model: '', key: /^[\x21-\x7e]{8,400}$/, transcribe: null },
}

/** An address the platform may send customers' words to: https, a real host name, no local or private network. */
export function checkBaseUrl(raw: string | null | undefined): { ok: true; url: string } | { ok: false; error: string } {
  const text = (raw ?? '').trim().replace(/\/+$/, '')
  let u: URL
  try {
    u = new URL(text)
  } catch {
    return { ok: false, error: 'Type the full address of the API, like https://api.example.com/v1' }
  }
  if (u.protocol !== 'https:') return { ok: false, error: 'The address must start with https://' }
  if (u.username || u.password) return { ok: false, error: 'Put the key in the key box, not in the address' }
  if (u.search || u.hash) return { ok: false, error: 'The address cannot have ? or # in it' }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const privateHost = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')
    || !host.includes('.') || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')
  if (privateHost) return { ok: false, error: 'Use the API\'s public host name, not an IP address or a local name' }
  if (text.length > 300) return { ok: false, error: 'The address is too long' }
  return { ok: true, url: `${u.origin}${u.pathname.replace(/\/+$/, '')}` }
}

/** Where a provider's Chat Completions API lives. GROQ_API_URL and OPENROUTER_API_URL point the tests at a stand-in. */
export function chatBase(provider: AiProvider | undefined, baseUrl?: string): string {
  switch (provider) {
    case 'GROQ': return (env('GROQ_API_URL') ?? 'https://api.groq.com/openai/v1').replace(/\/+$/, '')
    case 'OPENROUTER': return (env('OPENROUTER_API_URL') ?? 'https://openrouter.ai/api/v1').replace(/\/+$/, '')
    case 'CUSTOM': {
      const c = checkBaseUrl(baseUrl)
      if (!c.ok) throw new GeminiError(`Your AI address: ${c.error}`, 400, false)
      return c.url
    }
    default: return openaiBase()
  }
}

const nameOf = (provider: AiProvider | undefined) => OPENAI_STYLE[isOpenAiStyle(provider) ? provider : 'OPENAI'].name

type ChatPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file: { filename: string; file_data: string } }
interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ChatPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

/** Models that reason first (o1, o3, o4-mini, gpt-5…): no temperature, and room for their reasoning in the token limit. */
const reasons = (model: string) => /^(o\d|gpt-5)/i.test(model)

/** The conversation as Chat Completions messages. Every tool call is answered by its id before anything else follows. */
export function toChatMessages(system: string | undefined, contents: Content[]): ChatMessage[] {
  const out: ChatMessage[] = []
  if (system) out.push({ role: 'system', content: system })
  let waiting: Array<{ id: string; name: string }> = []
  let n = 0
  const unanswered = () => {
    for (const call of waiting) out.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: 'No answer' }) })
    waiting = []
  }
  for (const c of contents) {
    if (c.role === 'model') {
      unanswered()
      const text = c.parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('')
      const calls: ToolCall[] = c.parts.filter((p) => p.functionCall).map((p) => ({
        id: p.functionCall!.id || `call_${++n}`, type: 'function', function: { name: p.functionCall!.name, arguments: JSON.stringify(p.functionCall!.args ?? {}) },
      }))
      if (!text && !calls.length) continue
      out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) })
      waiting = calls.map((x) => ({ id: x.id, name: x.function.name }))
      continue
    }
    for (const p of c.parts) {
      const r = p.functionResponse
      if (!r) continue
      let i = r.id ? waiting.findIndex((x) => x.id === r.id) : -1
      if (i < 0) i = waiting.findIndex((x) => x.name === r.name)
      const call = i >= 0 ? waiting.splice(i, 1)[0] : null
      out.push({ role: 'tool', tool_call_id: call?.id ?? r.id ?? `call_${++n}`, content: JSON.stringify(r.response ?? {}) })
    }
    const rest: ChatPart[] = []
    for (const p of c.parts) {
      if (p.functionResponse || p.thought) continue
      if (typeof p.text === 'string' && p.text) rest.push({ type: 'text', text: p.text })
      else if (p.inlineData?.mimeType.startsWith('image/')) rest.push({ type: 'image_url', image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` } })
      // A PDF (a knowledge file being read): Chat Completions takes it as a file part.
      else if (p.inlineData?.mimeType === 'application/pdf') rest.push({ type: 'file', file: { filename: 'document.pdf', file_data: `data:application/pdf;base64,${p.inlineData.data}` } })
      // Voice notes are written down before the conversation is sent (transcribe), so other files are not sent.
    }
    if (!rest.length) continue
    unanswered()
    out.push({ role: 'user', content: rest.length === 1 && rest[0].type === 'text' ? rest[0].text : rest })
  }
  unanswered()
  return out
}

/** A tool's parameters as JSON Schema (lower-case types; Gemini's "nullable" is left out). */
function schema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(schema)
  if (!s || typeof s !== 'object') return s
  const o: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (k === 'nullable') continue
    if (k === 'type' && typeof v === 'string') o.type = v.toLowerCase()
    else if (k === 'properties' && v && typeof v === 'object') o.properties = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([name, p]) => [name, schema(p)]))
    else o[k] = schema(v)
  }
  if (o.type === 'object' && !o.properties) o.properties = {}
  return o
}

export const toChatTools = (tools: FunctionDeclaration[]) => tools.map((t) => ({
  type: 'function' as const,
  function: { name: t.name, description: t.description, parameters: schema(t.parameters ?? { type: 'object', properties: {} }) },
}))

/** The provider's errors in words the team can act on (never the key). */
export function friendlyOpenAiError(status: number, message: string, code = '', name = 'OpenAI', key = ''): string {
  // Never the key: not the one sent (a gateway may echo it in any format, #151), not a known key shape,
  // and not any long token-like run of characters.
  let m = key && key.length >= 8 ? message.split(key).join('…') : message
  m = m.replace(/\b(sk-or-v1|sk-or|sk|gsk)[-_][A-Za-z0-9_-]{4,}/g, '$1-…').replace(/[A-Za-z0-9_-]{32,}/g, '…')
  if (status === 401) return `${name} did not accept the API key`
  if (status === 402) return `The ${name} account has no credit left`
  if (status === 403) return `${name} refused the key (${m.slice(0, 160)})`
  if (status === 404) return `This ${name} model is not available to the key (${m.slice(0, 160)})`
  if (status === 429 && /insufficient_quota|exceeded your current quota/i.test(`${code} ${m}`)) {
    return name === 'OpenAI' ? 'The OpenAI account has no credit left (Billing on platform.openai.com)' : `The ${name} account has no credit left`
  }
  if (status === 429) return `${name} is busy or the key reached its limit; it tries again shortly`
  if (status >= 500) return `${name} had a problem on its side; it tries again shortly`
  return `${name}: ${m.slice(0, 200)}`
}

interface ChatResponse {
  choices?: Array<{ message?: { content?: string | null; tool_calls?: ToolCall[]; refusal?: string | null }; finish_reason?: string }>
  usage?: { prompt_tokens?: number; completion_tokens?: number }
  error?: { message?: string; type?: string; code?: string }
}

const args = (text: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(text || '{}') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** One Chat Completions call with the Gemini client's input and output; 429 and 5xx are retried once after a short wait. */
export async function openaiGenerate(input: GenerateInput, f: GeminiFetch = fetch, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<GenerateOutput> {
  const provider = isOpenAiStyle(input.provider) ? input.provider : 'OPENAI'
  const name = nameOf(provider)
  // OpenRouter names models "openai/gpt-5", "anthropic/…": the part after the slash says whether it reasons first.
  const thinking = reasons(input.model.split('/').pop() ?? input.model)
  const limit = thinking ? Math.max((input.maxOutputTokens ?? 1024) * 3, 2048) : input.maxOutputTokens ?? 1024
  const body: Record<string, unknown> = {
    model: input.model,
    messages: toChatMessages(input.system, input.contents),
    // OpenAI's own name for the limit; the others all take the older max_tokens.
    ...(provider === 'OPENAI' ? { max_completion_tokens: limit } : { max_tokens: limit }),
  }
  if (!thinking) body.temperature = input.temperature ?? 0.4
  else if (provider === 'OPENAI') body.reasoning_effort = /^gpt-5/i.test(input.model) ? 'minimal' : 'low'
  if (input.json) body.response_format = { type: 'json_object' }
  if (input.tools?.length) {
    body.tools = toChatTools(input.tools)
    body.tool_choice = 'auto'
  }
  const url = `${chatBase(provider, input.baseUrl)}/chat/completions`
  let last: GeminiError | null = null
  let adjusted = false
  for (let attempt = 0; attempt < 3; attempt++) {
    let response: Response
    try {
      response = await f(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${input.apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(input.timeoutMs ?? 30_000),
      })
    } catch (e) {
      last = new GeminiError(`${name} could not be reached: ${(e as Error).message}`, 0, true)
      if (attempt) break
      await sleep(1200)
      continue
    }
    const text = await response.text()
    let raw: ChatResponse = {}
    try {
      raw = JSON.parse(text) as ChatResponse
    } catch {
      // not JSON
    }
    if (!response.ok || raw.error) {
      const status = response.status || 0
      const message = raw.error?.message ?? `HTTP ${status}`
      // A model that does not take one of these settings (newer or older than expected): once more without them.
      if (status === 400 && !adjusted && /(temperature|reasoning_effort|max_completion_tokens|response_format)/i.test(message)) {
        adjusted = true
        for (const k of ['temperature', 'reasoning_effort', 'response_format'] as const) if (message.includes(k)) delete body[k]
        if (message.includes('max_completion_tokens')) { body.max_tokens = body.max_completion_tokens; delete body.max_completion_tokens }
        continue
      }
      const quota = /insufficient_quota/.test(`${raw.error?.code ?? ''} ${raw.error?.type ?? ''}`)
      last = new GeminiError(friendlyOpenAiError(status, message, `${raw.error?.code ?? ''} ${raw.error?.type ?? ''}`, name, input.apiKey), status, !quota && (status === 429 || status >= 500))
      if (!last.retryable || attempt) throw last
      await sleep(1200)
      continue
    }
    const choice = raw.choices?.[0]
    const message = choice?.message
    if (!message) throw new GeminiError(`${name} sent no answer`, 200, false)
    if (message.refusal && !message.content && !message.tool_calls?.length) throw new GeminiError(`${name} refused the message (${message.refusal.slice(0, 120)})`, 200, false)
    const parts: Part[] = []
    if (message.content) parts.push({ text: message.content })
    for (const call of message.tool_calls ?? []) {
      if (call.type !== 'function') continue
      parts.push({ functionCall: { name: call.function.name, args: args(call.function.arguments), id: call.id } })
    }
    return {
      parts,
      text: (message.content ?? '').trim(),
      calls: parts.filter((p) => p.functionCall).map((p) => ({ name: p.functionCall!.name, args: p.functionCall!.args ?? {}, id: p.functionCall!.id })),
      finishReason: choice?.finish_reason ?? null,
      usage: { input: raw.usage?.prompt_tokens ?? 0, output: raw.usage?.completion_tokens ?? 0 },
    }
  }
  throw last ?? new GeminiError(`${name} could not be reached`, 0, true)
}

const AUDIO_EXT: Record<string, string> = {
  'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/m4a': 'm4a', 'audio/x-m4a': 'm4a',
  'audio/aac': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/webm': 'webm', 'audio/flac': 'flac', 'video/mp4': 'mp4',
}

/** What a voice note says, written down by OpenAI (or Groq's Whisper). A format it cannot read gives no text (the
 *  message stays as it is). */
export async function openaiTranscribe(apiKey: string, audio: { mime: string; data: string }, f: GeminiFetch = fetch, provider: 'OPENAI' | 'GROQ' = 'OPENAI'): Promise<string> {
  const name = nameOf(provider)
  const type = audio.mime.split(';')[0].trim().toLowerCase()
  const bytes = Uint8Array.from(atob(audio.data), (c) => c.charCodeAt(0))
  const form = new FormData()
  form.set('model', OPENAI_STYLE[provider].transcribe ?? OPENAI_TRANSCRIBE_MODEL)
  form.set('file', new Blob([bytes], { type }), `voice-note.${AUDIO_EXT[type] ?? 'ogg'}`)
  form.set('prompt', 'A customer of an online shop in Bangladesh, in Bangla, Banglish or English. Sizes, quantities, phone numbers and prices as digits.')
  let response: Response
  try {
    response = await f(`${chatBase(provider)}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal: AbortSignal.timeout(30_000) })
  } catch (e) {
    throw new GeminiError(`${name} could not be reached: ${(e as Error).message}`, 0, true)
  }
  const raw = await response.json().catch(() => ({})) as { text?: string; error?: { message?: string; code?: string; type?: string } }
  if (response.ok) return (raw.text ?? '').trim()
  if (response.status === 400) return ''
  const quota = /insufficient_quota/.test(`${raw.error?.code ?? ''} ${raw.error?.type ?? ''}`)
  throw new GeminiError(friendlyOpenAiError(response.status, raw.error?.message ?? `HTTP ${response.status}`, raw.error?.code, name, apiKey), response.status, !quota && (response.status === 429 || response.status >= 500))
}

/** Super Admin's "Check and save": the key can use the model. */
export async function checkOpenAiKey(apiKey: string, model: string, f: GeminiFetch = fetch): Promise<KeyCheck> {
  try {
    const r = await f(`${openaiBase()}/models/${encodeURIComponent(model)}`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) })
    const body = await r.json().catch(() => ({})) as { id?: string; error?: { message?: string; code?: string } }
    if (!r.ok) {
      const error = friendlyOpenAiError(r.status, body.error?.message ?? `HTTP ${r.status}`, body.error?.code, 'OpenAI', apiKey)
      if (r.status !== 404) return { ok: false, error }
      // A name OpenAI does not know: the key's own list has the one meant, or the nearest names.
      const ids = await listModels(openaiBase(), apiKey, f)
      const near = ids ? closestModel(model, ids) : null
      return near && near !== model ? { ok: true, name: near, corrected: near } : { ok: false, error: didYouMean(error, model, ids) }
    }
    return { ok: true, name: body.id ?? model }
  } catch (e) {
    return { ok: false, error: `OpenAI could not be reached: ${(e as Error).message}` }
  }
}

/** Letters and digits people mix up when they copy a model name by eye (l, I, 1 and |; o and 0), and its spacing. */
const lookalike = (s: string) => s.trim().toLowerCase().replace(/[i1|!]/g, 'l').replace(/0/g, 'o').replace(/[\s_]+/g, '-')

/** How many letters to add, remove or change to turn one name into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

/**
 * The model the person meant, among the ones the key can use: the same name once look-alike letters are read alike
 * ("ilama-3.3-70b-versatile" is "llama-3.3-70b-versatile", seen in Super Admin on 8 Dec 2026), the name without its
 * prefix ("gpt-4.1-mini" for "openai/gpt-4.1-mini"), or one or two wrong letters. Null when none is that near, or
 * more than one is.
 */
export function closestModel(typed: string, ids: string[]): string | null {
  const t = lookalike(typed)
  if (!t) return null
  const only = (list: string[]) => (list.length === 1 ? list[0] : null)
  const same = ids.filter((id) => lookalike(id) === t)
  if (same.length) return only(same)
  const unprefixed = ids.filter((id) => lookalike(id).endsWith(`/${t}`))
  if (unprefixed.length) return only(unprefixed)
  const near = ids.map((id) => ({ id, d: distance(t, lookalike(id)) })).sort((a, b) => a.d - b.d)
  const limit = t.length >= 12 ? 2 : 1
  return near.length && near[0].d <= limit && (near.length === 1 || near[1].d > near[0].d) ? near[0].id : null
}

/** The names nearest to what was typed, for "did you mean" (models that do not chat are left out). */
export function nearestModels(typed: string, ids: string[], max = 6): string[] {
  const t = lookalike(typed)
  return ids.filter((id) => !/whisper|tts|embed|moderation|guard|rerank|transcribe|speech|image|dall-e|sora/i.test(id))
    .map((id) => ({ id, d: distance(t, lookalike(id)) })).sort((a, b) => a.d - b.d || a.id.localeCompare(b.id)).slice(0, max).map((x) => x.id)
}

/** The models a key can use at an OpenAI-style address (GET /models); null when the address does not say. */
async function listModels(base: string, apiKey: string, f: GeminiFetch): Promise<string[] | null> {
  try {
    const r = await f(`${base}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) })
    if (!r.ok) return null
    const body = await r.json().catch(() => ({})) as { data?: Array<{ id?: unknown }> }
    const ids = (body.data ?? []).map((m) => (typeof m?.id === 'string' ? m.id : '')).filter(Boolean)
    return ids.length ? ids : null
  } catch {
    return null
  }
}

/** A provider's answer that says the model's name is the problem (not the key, the credit or the address). */
const modelRefused = (status: number, message: string, code = '') =>
  status === 404 || (status === 400 && /model_not_found|model_decommissioned|does not exist|not a valid model|unknown model|invalid model|decommissioned/i.test(`${code} ${message}`))

/** What to tell Super Admin when a model name is refused and no model of the key is near it. */
const didYouMean = (error: string, typed: string, ids: string[] | null) => {
  const near = ids ? nearestModels(typed, ids) : []
  return near.length ? `${error}. Names this key can use: ${near.join(', ')}` : error
}

export type KeyCheck = { ok: true; name: string; /** The model saved instead of the one typed (a typo put right). */ corrected?: string } | { ok: false; error: string }

/** Super Admin's "Check and save" for Groq, OpenRouter and a custom address: one tiny real request (a few tokens), which
 *  shows the address, the key and the model all work together. A model name the provider does not know is looked up
 *  in the key's own list: a near one ("ilama-…" for "llama-…") is checked and used instead, else the nearest are named. */
export async function checkChatKey(provider: Exclude<OpenAiStyle, 'OPENAI'>, apiKey: string, model: string, baseUrl?: string, f: GeminiFetch = fetch): Promise<KeyCheck> {
  const name = nameOf(provider)
  let base: string
  try {
    base = chatBase(provider, baseUrl)
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
  const ask = async (m: string): Promise<{ ok: true; name: string } | { ok: false; error: string; refused: boolean }> => {
    try {
      const r = await f(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: m, messages: [{ role: 'user', content: 'Reply with the word OK.' }], max_tokens: 5 }),
        signal: AbortSignal.timeout(20_000),
      })
      const body = await r.json().catch(() => ({})) as ChatResponse & { model?: string }
      if (!r.ok || body.error) {
        const message = body.error?.message ?? `HTTP ${r.status}`
        return { ok: false, error: friendlyOpenAiError(r.status, message, body.error?.code, name, apiKey), refused: modelRefused(r.status, message, body.error?.code) }
      }
      if (!body.choices?.length) return { ok: false, error: `${name} answered, but not like OpenAI's API does: check the address`, refused: false }
      return { ok: true, name: body.model || m }
    } catch (e) {
      return { ok: false, error: `${name} could not be reached: ${(e as Error).message}`, refused: false }
    }
  }
  const first = await ask(model)
  if (first.ok) return first
  if (!first.refused) return { ok: false, error: first.error }
  const ids = await listModels(base, apiKey, f)
  const near = ids ? closestModel(model, ids) : null
  if (near && near !== model) {
    const again = await ask(near)
    if (again.ok) return { ok: true, name: near, corrected: near }
  }
  return { ok: false, error: didYouMean(first.error, model, ids) }
}
