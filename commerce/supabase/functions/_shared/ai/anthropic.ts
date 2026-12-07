// Claude (Anthropic) behind the same input and output as the Gemini client, one of the providers Super Admin can list
// (Integrations → AI model): the Messages API through the official SDK, with the system prompt, the conversation,
// tools (each tool_use answered by its tool_result), photos and PDFs as base64 blocks, and JSON answers asked for in
// words. Claude's own content blocks (thinking included) go back unchanged on the next call, as the API requires.
// Claude takes no audio: another provider in the list writes voice notes down. The key ("ai.anthropic" in Vault)
// goes to the SDK, never in a URL or a log.
//
// gemini.ts hands requests here when the provider is ANTHROPIC; this file only uses its types and its error class
// inside functions, so the two modules can import each other.

import Anthropic from '@anthropic-ai/sdk'
import { env } from '../env.ts'
import { type Content, GeminiError, type GeminiFetch, type GenerateInput, type GenerateOutput, type Part } from './gemini.ts'

export const ANTHROPIC_SECRET = 'ai.anthropic'
/** The model Super Admin starts from (any Claude model id can be typed instead, like claude-haiku-5-5). */
export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-5'
/** An Anthropic API key: "sk-ant-" then letters, digits, dashes and underscores. */
export const ANTHROPIC_KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{20,300}$/

/** ANTHROPIC_API_URL points the tests at a local stand-in; production uses Anthropic's address (the SDK's default). */
const anthropicBase = () => env('ANTHROPIC_API_URL') ?? undefined

/** Models that take an effort level (the 4.6 family and later). */
const takesEffort = (model: string) => /claude-(opus|sonnet|haiku|fable|mythos)-(5|4-[6-9])/i.test(model)
/** Models whose declined requests the API can re-run on another Claude model by itself (server-side fallback). */
const fallsBack = (model: string) => /^claude-(fable-5-2|fable-5-1|opus-5-5|opus-5|sonnet-5-5)$/i.test(model)

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

const client = (apiKey: string, f: GeminiFetch, timeout: number, retries: number) =>
  new Anthropic({ apiKey, baseURL: anthropicBase(), fetch: f as unknown as typeof fetch, timeout, maxRetries: retries })

type Block = Anthropic.Beta.BetaContentBlockParam
type Message = Anthropic.Beta.BetaMessageParam

/**
 * The conversation as Messages API turns. Claude's own blocks (kept on the parts it returned) go back as they came;
 * another provider's turns are rewritten as text and tool_use blocks. Every tool_use is answered in the next user
 * turn (an unanswered one gets an error result), and the conversation starts with the customer.
 */
export function toClaudeMessages(contents: Content[]): Message[] {
  const out: Message[] = []
  let waiting: Array<{ id: string; name: string }> = []
  let n = 0
  const push = (role: 'user' | 'assistant', blocks: Block[]) => {
    if (!blocks.length) return
    const last = out[out.length - 1]
    if (last && last.role === role && Array.isArray(last.content)) (last.content as Block[]).push(...blocks)
    else out.push({ role, content: blocks })
  }
  const unanswered = (): Block[] => {
    const blocks: Block[] = waiting.map((w) => ({ type: 'tool_result', tool_use_id: w.id, content: JSON.stringify({ error: 'No answer' }), is_error: true }))
    waiting = []
    return blocks
  }
  for (const c of contents) {
    if (c.role === 'model') {
      push('user', unanswered())
      const blocks: Block[] = []
      for (const p of c.parts) {
        if (p.raw && typeof p.raw === 'object') {
          blocks.push(p.raw as Block)
          const raw = p.raw as { type?: string; id?: string; name?: string }
          if (raw.type === 'tool_use' && raw.id) waiting.push({ id: raw.id, name: raw.name ?? '' })
        } else if (p.functionCall) {
          const id = p.functionCall.id || `call_${++n}`
          blocks.push({ type: 'tool_use', id, name: p.functionCall.name, input: p.functionCall.args ?? {} })
          waiting.push({ id, name: p.functionCall.name })
        } else if (typeof p.text === 'string' && p.text && !p.thought) {
          blocks.push({ type: 'text', text: p.text })
        }
      }
      push('assistant', blocks)
      continue
    }
    const results: Block[] = []
    const rest: Block[] = []
    for (const p of c.parts) {
      if (p.functionResponse) {
        const r = p.functionResponse
        let i = r.id ? waiting.findIndex((w) => w.id === r.id) : -1
        if (i < 0) i = waiting.findIndex((w) => w.name === r.name)
        if (i < 0) continue
        results.push({ type: 'tool_result', tool_use_id: waiting[i].id, content: JSON.stringify(r.response ?? {}) })
        waiting.splice(i, 1)
      } else if (p.inlineData) {
        const mime = p.inlineData.mimeType.toLowerCase()
        if (IMAGE_TYPES.has(mime)) {
          rest.push({ type: 'image', source: { type: 'base64', media_type: mime as 'image/jpeg', data: p.inlineData.data.replace(/\s+/g, '') } })
        } else if (mime === 'application/pdf') {
          rest.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.inlineData.data.replace(/\s+/g, '') } })
        } else if (mime.startsWith('audio/')) {
          rest.push({ type: 'text', text: '(a voice note)' })
        }
      } else if (typeof p.text === 'string' && p.text) {
        rest.push({ type: 'text', text: p.text })
      }
    }
    // Tool results first, then anything else; calls left without an answer get one.
    push('user', [...results, ...unanswered(), ...rest])
  }
  push('user', unanswered())
  if (out[0]?.role === 'assistant') out.unshift({ role: 'user', content: [{ type: 'text', text: '(the conversation so far)' }] })
  if (!out.length || out[out.length - 1].role !== 'user') out.push({ role: 'user', content: [{ type: 'text', text: '(the customer is waiting for an answer)' }] })
  return out
}

/** A refused or failed request, in words for the log and for Super Admin. */
function claudeError(e: unknown): GeminiError {
  if (e instanceof Anthropic.APIError) {
    const status = typeof e.status === 'number' ? e.status : 0
    const words = status === 401 ? 'Anthropic did not accept the API key'
      : status === 403 ? 'This Anthropic key may not use that model'
      : status === 404 ? 'Anthropic has no model with that name'
      : status === 429 ? 'Anthropic is busy or the key has reached its limit (try again later)'
      : status === 529 || status >= 500 ? 'Anthropic is overloaded right now'
      : status === 0 ? 'Anthropic could not be reached'
      : `Anthropic refused the request (${e.message.slice(0, 160)})`
    return new GeminiError(`${words} (HTTP ${status || 'no answer'})`, status, status === 0 || status === 429 || status >= 500)
  }
  return new GeminiError(`Anthropic could not be reached (${e instanceof Error ? e.message.slice(0, 160) : String(e)})`, 0, true)
}

/** One Messages API call with the same input and output as the Gemini client. */
export async function anthropicGenerate(input: GenerateInput, f: GeminiFetch = fetch): Promise<GenerateOutput> {
  const model = input.model
  const system = [input.system, input.json ? 'Reply with the JSON only, with no other text.' : ''].filter(Boolean).join('\n\n')
  const effort = !takesEffort(model) || input.thinking === undefined ? undefined : input.thinking <= 1024 ? 'low' as const : 'medium' as const
  let res: Anthropic.Beta.BetaMessage
  try {
    res = await client(input.apiKey, f, input.timeoutMs ?? 60_000, 1).beta.messages.create({
      model,
      // Room for its thinking as well as the answer (the answer itself stays short: the instructions ask for it).
      max_tokens: Math.max(16_000, input.maxOutputTokens ?? 0),
      ...(system ? { system } : {}),
      messages: toClaudeMessages(input.contents),
      ...(input.tools?.length ? { tools: input.tools.map((t) => ({ name: t.name, description: t.description,
        input_schema: (t.parameters ?? { type: 'object', properties: {} }) as Anthropic.Beta.BetaTool.InputSchema })) } : {}),
      ...(effort ? { output_config: { effort } } : {}),
      // A request Claude declines is re-run on another Claude model by the API itself.
      ...(fallsBack(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    })
  } catch (e) {
    throw claudeError(e)
  }
  if (res.stop_reason === 'refusal') {
    throw new GeminiError(`Anthropic declined to answer${res.stop_details?.category ? ` (${res.stop_details.category})` : ''}`, 200, false)
  }
  const parts: Part[] = []
  const calls: GenerateOutput['calls'] = []
  let text = ''
  for (const b of res.content) {
    if (b.type === 'text') {
      parts.push({ text: b.text, raw: b })
      text += b.text
    } else if (b.type === 'tool_use') {
      const args = (b.input && typeof b.input === 'object' ? b.input : {}) as Record<string, unknown>
      parts.push({ functionCall: { name: b.name, args, id: b.id }, raw: b })
      calls.push({ name: b.name, args, id: b.id })
    } else {
      // Thinking and anything else Claude returns go back exactly as they came.
      parts.push({ thought: true, raw: b })
    }
  }
  return {
    parts, text: text.trim(), calls, finishReason: res.stop_reason ?? null,
    usage: { input: res.usage?.input_tokens ?? 0, output: res.usage?.output_tokens ?? 0 },
    ...(res.model && res.model !== model ? { model: res.model } : {}),
  }
}

/** Super Admin's key check: the key and the model looked up (no tokens spent). */
export async function checkAnthropicKey(apiKey: string, model: string, f: GeminiFetch = fetch): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  try {
    const m = await client(apiKey, f, 15_000, 0).models.retrieve(model)
    return { ok: true, name: m.display_name || model }
  } catch (e) {
    const err = claudeError(e)
    if (err.status === 404) return { ok: false, error: `Anthropic has no model called ${model}. Type a Claude model id, like ${ANTHROPIC_DEFAULT_MODEL} or claude-haiku-5-5.` }
    return { ok: false, error: err.message }
  }
}
