// One answer: voice notes become text (kept for the team too), the customer's newest photos go along inline, Gemini
// reads the conversation and calls tools as often as it needs (at most 6 rounds), and the reply is checked before it
// leaves: the order summary or the real order number is added if the model left it out.
import { type Content, generate, type Part } from './gemini.ts'
import { type Lang, replyLanguage } from './language.ts'
import { buildHistory, systemPrompt } from './prompt.ts'
import { mentionsAmount, placedText } from './summary.ts'
import { createToolState, runTool, TOOL_DECLARATIONS, type ToolState } from './tools.ts'
import type { AiContext, InlineMedia, Outgoing, ToolEnv } from './types.ts'
import type { GeminiCtx } from './vision.ts'

export interface TurnDeps {
  env: ToolEnv
  gemini: GeminiCtx
  now?: () => Date
  /** Stop starting new Gemini rounds after this (the reply still goes out). */
  deadline?: number
}

export interface TurnResult {
  outgoing: Outgoing[]
  /** The reply's text (for the log). */
  text: string
  state: ToolState
  lang: Lang
  transcripts: Array<{ message_id: string; text: string }>
  usage: { input: number; output: number }
  rounds: number
}

const MAX_ROUNDS = 6
const MAX_INLINE_PHOTOS = 3
const HANDOVER_TEXT: Record<Lang, string> = {
  EN: 'Thank you! A member of our team will reply to you here shortly.',
  BN: 'ধন্যবাদ! আমাদের টিমের একজন শীঘ্রই এখানে আপনাকে উত্তর দেবেন।',
  BANGLISH: 'Dhonnobad! Amader team er ekjon shiggiri ekhane apnake reply diben.',
}

/** What a Bangla, Banglish or English voice note says, with unclear words marked [?]. */
export async function transcribe(g: GeminiCtx, audio: InlineMedia): Promise<{ text: string; usage: { input: number; output: number } }> {
  const out = await generate({
    apiKey: g.apiKey, model: g.model, temperature: 0, maxOutputTokens: 600, thinking: 0, timeoutMs: 30_000,
    contents: [{ role: 'user', parts: [
      { inlineData: { mimeType: audio.mime, data: audio.data } },
      { text: 'This is a voice note from a customer of an online shop in Bangladesh. Write down exactly what they say, in the script of the language spoken: Bangla in Bangla script, English or Banglish in English letters. Write numbers (sizes, quantities, phone numbers, prices) as digits. Mark any word you cannot hear clearly with [?]. Reply with the words only.' },
    ] }],
  }, g.fetch)
  return { text: out.text.replace(/\s+/g, ' ').trim().slice(0, 2000), usage: out.usage }
}

/** Long replies split where a paragraph ends (Messenger takes 2,000 characters per message). */
export function splitText(text: string, max = 1900): string[] {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max)
    if (cut < max / 2) cut = rest.lastIndexOf('\n', max)
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max)
    if (cut < 1) cut = max
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

export async function runTurn(context: AiContext, deps: TurnDeps): Promise<TurnResult> {
  const now = deps.now ?? (() => new Date())
  const usage = { input: 0, output: 0 }
  const add = (u: { input: number; output: number }) => { usage.input += u.input; usage.output += u.output }
  const messages = context.messages.map((m) => ({ ...m, attachments: m.attachments ?? [] }))
  const ctx: AiContext = { ...context, messages }

  // The customer messages this answer is for, and their voice notes as text.
  const pre = buildHistory(messages, context.state.answered_until, new Map())
  const transcripts: TurnResult['transcripts'] = []
  for (const m of pre.unanswered) {
    if (m.transcript || !m.attachments.some((a) => a.type === 'audio')) continue
    const audio = await deps.env.customerMedia(m).catch(() => null)
    if (!audio) continue
    const t = await transcribe(deps.gemini, audio)
    add(t.usage)
    if (t.text) {
      m.transcript = t.text
      transcripts.push({ message_id: m.id, text: t.text })
    }
  }

  // Their newest photos go along so the model sees them (match_photo checks them against the catalog).
  const media = new Map<string, InlineMedia>()
  for (const m of [...pre.unanswered].reverse()) {
    if (media.size >= MAX_INLINE_PHOTOS) break
    if (!m.attachments.some((a) => a.type === 'image')) continue
    const img = await deps.env.customerMedia(m).catch(() => null)
    if (img) media.set(m.id, img)
  }

  const history = buildHistory(messages, context.state.answered_until, media)
  const customerTexts = messages.filter((m) => m.direction === 'IN').map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`.trim()).filter(Boolean)
  const lang = replyLanguage(context.settings.reply_language, context.state.language, customerTexts)
  const state = createToolState(context.state.memory, context.state.pending)
  const system = systemPrompt({ context: ctx, lang, memory: state.memory, pending: state.pending, now: now() })
  const toolDeps = { context: ctx, env: deps.env, gemini: deps.gemini, lang, refs: history.refs, unanswered: history.unanswered, now, pendingAtStart: context.state.pending }

  const contents: Content[] = history.contents
  let text = ''
  let rounds = 0
  for (; rounds < MAX_ROUNDS; rounds++) {
    if (deps.deadline && Date.now() > deps.deadline) break
    const out = await generate({ apiKey: deps.gemini.apiKey, model: deps.gemini.model, system, contents, tools: TOOL_DECLARATIONS, temperature: 0.5, maxOutputTokens: 1200, thinking: 512 }, deps.gemini.fetch)
    add(out.usage)
    if (!out.calls.length) {
      text = out.text
      break
    }
    contents.push({ role: 'model', parts: out.parts })
    const responses: Part[] = []
    for (const call of out.calls) {
      const response = await runTool(call.name, call.args, toolDeps, state)
      responses.push({ functionResponse: { name: call.name, response, ...(call.id ? { id: call.id } : {}) } })
    }
    contents.push({ role: 'user', parts: responses })
  }

  text = text.trim()
  if (!text && state.handover) text = HANDOVER_TEXT[lang]
  // What must reach the customer, whatever the model wrote.
  const extra: string[] = []
  if (state.pending && state.pending !== context.state.pending && !mentionsAmount(text, state.pending.total)) extra.push(state.pending.summary)
  if (state.memory.last_order && state.orderId && !text.includes(state.memory.last_order.number)) {
    extra.push(placedText(state.memory.last_order.number, state.memory.last_order.total, lang))
  }
  const outgoing: Outgoing[] = [...state.outgoing]
  for (const part of splitText([text, ...extra].filter(Boolean).join('\n\n'))) outgoing.push({ kind: 'text', text: part })
  return { outgoing, text: [text, ...extra].filter(Boolean).join('\n\n'), state, lang, transcripts, usage, rounds: rounds + 1 }
}
