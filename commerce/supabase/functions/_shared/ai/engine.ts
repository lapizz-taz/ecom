// One answer: voice notes become text (kept for the team too), the customer's newest photos go along inline, the
// team's approved answers closest to the question go into the instructions, Gemini reads the conversation and calls
// tools as often as it needs (at most 6 rounds), and the reply is checked before it leaves: the order summary or the
// real order number is added if the model left it out, a reported problem opens a ticket even if the model missed
// it, a customer asking "ring ache?" hears yes with the products' names and prices, and a chat handed to the team gets
// the store's own handoff message, once, as the last message.
import { availableText, inStockFor, matchingHits, mentionsProducts, type ProductQuestion, productLines, productQuestion, saysNone } from './availability.ts'
import { type Content, generate, type Part } from './gemini.ts'
import { openaiTranscribe } from './openai.ts'
import { type Lang, replyLanguage } from './language.ts'
import { buildHistory, systemPrompt } from './prompt.ts'
import { rankPassages } from './knowledge.ts'
import { detectProblem, type Intent, intentOf, rankExamples } from './routing.ts'
import { mentionsAmount, placedText, preorderText, ticketText } from './summary.ts'
import { createToolState, noteFor, openTicket, runTool, TOOL_DECLARATIONS, type ToolState } from './tools.ts'
import type { AiContext, CatalogHit, InlineMedia, Outgoing, ToolEnv } from './types.ts'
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
  /** The chat goes to the team: every message of this answer is the handoff (the customer still waits for a person). */
  handoff: boolean
  /** Where the conversation goes in AI Management (null: where it is, or Active; an order request is set when placed). */
  route: { queue: 'TICKET' | 'UNREPLIED' | 'PREORDER' | null; intent: Intent | null }
}

const MAX_ROUNDS = 6
const MAX_INLINE_PHOTOS = 3
/** Products looked up for "ring ache?" (the catalog search gives at most 20). */
const AVAILABILITY_LIMIT = 20
export const DEFAULT_HANDOFF = 'Someone from our team will get back to you as soon as possible.'
// A goodbye the model wrote itself on handing over ("a team member will reply soon"): the store's message replaces it.
const OWN_GOODBYE = /(team|someone|colleague|staff|person|agent|get back|reply (you )?(soon|shortly)|contact you|টিম|প্রতিনিধি|যোগাযোগ|শীঘ্রই|team er|janabe|reply dib|kotha bolb|jogajog)/i

/** What a Bangla, Banglish or English voice note says, with unclear words marked [?]. */
export async function transcribe(g: GeminiCtx, audio: InlineMedia): Promise<{ text: string; usage: { input: number; output: number } }> {
  // OpenAI's chat models do not take audio: its transcription model writes the voice note down.
  if (g.provider === 'OPENAI') return { text: (await openaiTranscribe(g.apiKey, audio, g.fetch)).replace(/\s+/g, ' ').trim().slice(0, 2000), usage: { input: 0, output: 0 } }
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
  const asked = history.unanswered.map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`.trim()).filter(Boolean)
  const lang = replyLanguage(context.settings.reply_language, context.state.language, customerTexts)
  const state = createToolState(context.state.memory, context.state.pending)
  // The approved answers closest to what the customer asks (the rest for the shop's style).
  const ranked = rankExamples(context.examples ?? [], asked.length ? asked : customerTexts.slice(-2))
  ctx.examples = ranked.picked
  if (ranked.relevant.length) {
    state.steps.push({ tool: 'approved_answers', args: { closest: ranked.relevant.slice(0, 3).map((e) => e.customer.slice(0, 80)) },
      note: `Closest approved answer${ranked.relevant.length === 1 ? '' : 's'}: ${ranked.relevant.slice(0, 3).map((e) => `"${e.customer.slice(0, 60)}"`).join(', ')}` })
  }
  // The passages of the shop's documents closest to what the customer asks.
  const passages = rankPassages(context.documents ?? [], asked.length ? asked : customerTexts.slice(-2))
  ctx.passages = passages
  if (passages.length) {
    state.steps.push({ tool: 'knowledge_files', args: { passages: passages.map((p) => `${p.doc}${p.heading ? ` › ${p.heading}` : ''}`) },
      note: `From the shop's documents: ${[...new Set(passages.map((p) => `"${p.doc}${p.heading ? ` › ${p.heading}` : ''}"`))].slice(0, 3).join(', ')}` })
  }
  // "Ring ache?": the shop's products of that kind, looked up before the model answers, so it says yes with the names and
  // prices. Not for "ring ta ache?" about the ring the chat is already on (the model has it).
  let available: { question: ProductQuestion; matches: CatalogHit[]; capped: boolean } | null = null
  const question = productQuestion(asked)
  if (question && !(question.specific && state.memory.focus)) {
    const started = Date.now()
    const hits = await deps.env.searchProducts(question.query, AVAILABILITY_LIMIT).catch(() => null)
    if (hits) {
      const matches = matchingHits(hits, question, context.product_map ?? [])
      available = { question, matches, capped: hits.length >= AVAILABILITY_LIMIT }
      ctx.asked_products = matches.length ? { query: question.query, kind: question.kind, products: matches.slice(0, 8), more: matches.length > 8 || available.capped } : null
      // In Activity when it is a kind we know or it found something (not for every "X ache?").
      const found = { products: matches.map((h) => ({ name: h.name })) }
      if (question.kind || matches.length) state.steps.push({ tool: 'search_products', args: { query: question.query, by: 'the availability check' }, note: noteFor('search_products', {}, found), ms: Date.now() - started })
    }
  }
  const system = systemPrompt({ context: ctx, lang, memory: state.memory, pending: state.pending, now: now() })
  const toolDeps = { context: ctx, env: deps.env, gemini: deps.gemini, lang, refs: history.refs, unanswered: history.unanswered, now, pendingAtStart: context.state.pending }

  const contents: Content[] = history.contents
  let text = ''
  let rounds = 0
  for (; rounds < MAX_ROUNDS; rounds++) {
    if (deps.deadline && Date.now() > deps.deadline) break
    const out = await generate({ provider: deps.gemini.provider, apiKey: deps.gemini.apiKey, model: deps.gemini.model, system, contents, tools: TOOL_DECLARATIONS, temperature: 0.5, maxOutputTokens: 1200, thinking: 512 }, deps.gemini.fetch)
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

  // A customer who says an item came damaged, wrong or short gets a ticket even if the model missed it.
  if (!state.ticket && !state.orderId) {
    const problem = detectProblem(asked)
    if (problem) {
      const step = { tool: 'report_problem', args: { kind: problem.kind, by: 'the problem check' } as Record<string, unknown>, note: '', result: '' }
      try {
        const r = await openTicket(toolDeps, state, problem.kind, problem.summary, null)
        step.note = `Ticket ${r.ticket_number}${r.new === false ? ' (added to it)' : ' opened'}: the customer reported a problem`
        step.result = JSON.stringify(r).slice(0, 300)
      } catch (e) {
        step.note = `The ticket could not be opened: ${(e as Error).message.slice(0, 160)}`
        state.handover = state.handover ?? `The customer reported a problem: ${problem.summary.slice(0, 200)}`
      }
      state.steps.push(step)
    }
  }
  const newSummary = state.pending && state.pending !== context.state.pending ? state.pending : null
  // "Ring ache?": the reply names the products in stock with their prices, whatever the model wrote (not when it hands
  // over, sends photos, takes an order or says the shop has none).
  if (available && !state.handover && !state.ticket && !state.preorder && !state.orderId && !newSummary && !state.outgoing.some((o) => o.kind === 'image')) {
    const list = inStockFor(available.matches, available.question)
    const n = Math.min(list.length, 5)
    const named = n === 1 ? '1 product and its price' : `${n} products and their prices`
    if (list.length && !text) {
      text = availableText(list, lang, available.capped)
      state.steps.push({ tool: 'availability', note: `Answered with ${named}` })
    } else if (list.length && !mentionsProducts(text, available.matches) && !saysNone(text)) {
      text = `${text}\n${productLines(list, lang, { capped: available.capped })}`
      state.steps.push({ tool: 'availability', note: `Added ${named} to the reply` })
    }
  }
  // Nothing to say at all (no answer, nothing sent): the team takes it.
  if (!text && !state.handover && !state.outgoing.length && !newSummary && !state.orderId && !state.preorder) state.handover = 'The assistant had no answer'

  // A pre-order goes to the team in Pre-orders with the assistant's own words, not the handoff message.
  const handoff = state.handover !== null && !state.preorder
  // On handing over, the model's own goodbye gives way to the store's message.
  if (handoff && text && !/\d/.test(text) && text.length <= 200 && OWN_GOODBYE.test(text)) text = ''
  // What must reach the customer, whatever the model wrote.
  const extra: string[] = []
  if (state.ticket && !text.includes(state.ticket.number)) extra.push(ticketText(state.ticket.number, lang, !text))
  if (state.preorder && !state.ticket && !/team|টিম|confirm|কনফার্ম/i.test(text)) extra.push(preorderText(lang))
  if (!handoff && newSummary && !mentionsAmount(text, newSummary.total)) extra.push(newSummary.summary)
  if (state.memory.last_order && state.orderId && !text.includes(state.memory.last_order.number)) {
    extra.push(placedText(state.memory.last_order.number, state.memory.last_order.total, lang))
  }
  const body = [text, ...extra].filter(Boolean).join('\n\n')
  const outgoing: Outgoing[] = [...state.outgoing]
  for (const part of splitText(body)) outgoing.push({ kind: 'text', text: part })
  // The store's handoff message, exactly as written, once, as the last message.
  const handoffMessage = (context.settings.handoff_message ?? '').trim() || DEFAULT_HANDOFF
  if (handoff) outgoing.push({ kind: 'text', text: handoffMessage })

  const route = {
    queue: state.ticket ? 'TICKET' as const : state.preorder ? 'PREORDER' as const : handoff ? 'UNREPLIED' as const : null,
    intent: intentOf(state.steps, { ticket: !!state.ticket, handoff, pending: state.pending, orderPlaced: !!state.orderId }),
  }
  return { outgoing, text: [body, handoff ? handoffMessage : ''].filter(Boolean).join('\n\n'), state, lang, transcripts, usage, rounds: rounds + 1, handoff, route }
}
