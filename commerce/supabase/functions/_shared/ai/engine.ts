// One answer: voice notes become text (kept for the team too), the customer's newest photos go along inline, the
// team's approved answers closest to the question go into the instructions, Gemini reads the conversation and calls
// tools as often as it needs (at most 6 rounds), and the reply is checked before it leaves: the order summary or the
// real order number is added if the model left it out, a reported problem opens a ticket even if the model missed
// it, a customer asking "ring ache?" hears yes with the products' names and prices, and a chat handed to the team gets
// the store's own handoff message, once, as the last message.
import { asksForPhotos, browseMemory, cardOf, closingText, inStockFor, leadFrom, listText, matchingHits, mentionsProducts, moreText, namedIn, narrowed,
  noMatchText, photosLead, productCards, type ProductQuestion, productQuestion, saysNone } from './availability.ts'
import { findBadWord } from '../inbox/badwords.ts'
import { type Content, generate, type Part, type ProviderCall, via } from './gemini.ts'
import { openaiTranscribe } from './openai.ts'
import { type Lang, replyLanguage } from './language.ts'
import { buildHistory, systemPrompt } from './prompt.ts'
import { rankPassages } from './knowledge.ts'
import { detectProblem, type Intent, intentOf, rankExamples } from './routing.ts'
import { humanize } from './style.ts'
import { paymentText, placedText, preorderText, ticketText } from './summary.ts'
import { createToolState, noteFor, openTicket, runTool, TOOL_DECLARATIONS, type ToolState } from './tools.ts'
import type { AiContext, CatalogHit, InlineMedia, Outgoing, ProductCard, ToolEnv } from './types.ts'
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
  route: { queue: 'TICKET' | 'UNREPLIED' | 'PREORDER' | 'PAYMENT' | 'SPAM' | null; intent: Intent | null }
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
  const clean = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 2000)
  // The providers in Super Admin's list that hear voice notes, in its order: Gemini listens itself; OpenAI's and Groq's
  // Whisper write them down. Claude, OpenRouter and a custom address are skipped (no voice note is lost: the message
  // stays as it is when none can).
  const chain: ProviderCall[] = [{ provider: g.provider ?? 'GEMINI', apiKey: g.apiKey, model: g.model, baseUrl: g.baseUrl }, ...(g.fallbacks ?? [])]
  const able = chain.filter((p) => p.provider === 'GEMINI' || p.provider === 'OPENAI' || p.provider === 'GROQ')
  let last: unknown = null
  for (const p of able) {
    try {
      if (p.provider === 'OPENAI' || p.provider === 'GROQ') return { text: clean(await openaiTranscribe(p.apiKey, audio, g.fetch, p.provider)), usage: { input: 0, output: 0 } }
      const out = await generate({
        provider: 'GEMINI', apiKey: p.apiKey, model: p.model, temperature: 0, maxOutputTokens: 600, thinking: 0, timeoutMs: 30_000,
        contents: [{ role: 'user', parts: [
          { inlineData: { mimeType: audio.mime, data: audio.data } },
          { text: 'This is a voice note from a customer of an online shop in Bangladesh. Write down exactly what they say, in the script of the language spoken: Bangla in Bangla script, English or Banglish in English letters. Write numbers (sizes, quantities, phone numbers, prices) as digits. Mark any word you cannot hear clearly with [?]. Reply with the words only.' },
        ] }],
      }, g.fetch)
      return { text: clean(out.text), usage: out.usage }
    } catch (e) {
      last = e
    }
  }
  if (last) throw last
  return { text: '', usage: { input: 0, output: 0 } }
}

/** Only hello, salam or a greeting like it (then the store's greeting is the whole answer). */
const HELLO = /^(hi+|hello+|hlw|helo|hey|hy|hii+|salam|salaam|slm|assalamu ?alaikum|asalamu ?alaikum|assalamualaikum|asalamualaikum|asslamualaikum|aslamualaikum|as-?salamu ?alaikum|good (morning|evening|afternoon)|হ্যালো|হাই|সালাম|আসসালামু ?আলাইকুম|আস্সালামু ?আলাইকুম)( (apu|vai|bhai|bhaiya|sir|madam|ji|everyone|আপু|ভাই|ভাইয়া))?$/i
export const isHello = (text: string) => HELLO.test(text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ').trim())

/** The customer's preferences in a few words for the prompt: "silver, up to ৳600". */
const wantsText = (q: ProductQuestion) => [q.extra.join(' '), q.max != null ? `up to ৳${q.max}` : '', q.min != null ? `from ৳${q.min}` : ''].filter(Boolean).join(', ') || null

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
  // A chat that only abuses (short messages with a bad word, nothing else, no problem with an order to report) goes to
  // Spam: nothing is sent and the model is not asked. A customer who swears while asking something is answered (the
  // model may still call mark_spam).
  const abusive = asked.map((t) => ({ t, hit: findBadWord(t) }))
  const onlyAbuse = abusive.length > 0 && abusive.every((x) => x.hit && x.t.trim().split(/\s+/).length <= 5) && !detectProblem(asked)
  const abuse = onlyAbuse ? abusive[0].hit : null
  if (abuse) {
    state.spam = `Abusive words (${abuse.label})`
    state.steps.push({ tool: 'mark_spam', args: { by: 'the bad word check' }, note: `Marked as spam: ${state.spam}` })
    return { outgoing: [], text: '', state, lang, transcripts, usage, rounds: 0, handoff: false, route: { queue: 'SPAM', intent: null } }
  }

  // The store's own greeting at the start of a chat (nothing went to this customer before); only hello: it is the answer.
  const greeting = (context.settings.greeting ?? '').trim()
  const greet = !!greeting && !messages.some((m) => m.direction === 'OUT')
  if (greet) state.steps.push({ tool: 'greeting', note: 'Sent your greeting' })
  if (greet && asked.length > 0 && asked.every((t) => isHello(t))) {
    return { outgoing: [{ kind: 'text', text: greeting }], text: greeting, state, lang, transcripts, usage, rounds: 0, handoff: false, route: { queue: null, intent: null } }
  }

  // "Bracelet আছে?": the shop's products of that kind (in a colour, within a budget), looked up before the model answers,
  // so the reply is yes with each one's photo, name and price. A follow-up ("600 er moddhe?") keeps the earlier
  // preferences. Not for "ring ta ache?" about the ring the chat is already on (the model has it), nor a yes to an
  // order summary.
  let available: { question: ProductQuestion; matches: CatalogHit[]; capped: boolean } | null = null
  let question = productQuestion(asked, state.memory.browse ?? null, now())
  if (question?.followUp && context.state.pending) question = null
  if (question && !(question.specific && state.memory.focus)) {
    const started = Date.now()
    const hits = await deps.env.searchProducts(question.query, AVAILABILITY_LIMIT).catch(() => null)
    if (hits) {
      const matches = matchingHits(hits, question, context.product_map ?? [])
      available = { question, matches, capped: hits.length >= AVAILABILITY_LIMIT }
      const list = inStockFor(matches, question)
      // None fits a colour or budget that some of them have: say so and offer others.
      const none = !list.length && matches.some((h) => h.in_stock) && narrowed(question, matches) ? noMatchText(question, lang) : null
      ctx.asked_products = matches.length ? { query: question.query, kind: question.kind, products: matches.slice(0, 8), more: matches.length > 8 || available.capped,
        cards: list.length > 0, none, wants: wantsText(question) } : null
      state.memory.browse = browseMemory(question, now(), !!none)
      // In Activity when it is a kind we know or it found something (not for every "X ache?").
      const found = { products: matches.map((h) => ({ name: h.name })) }
      if (question.kind || matches.length) {
        state.steps.push({ tool: 'search_products', args: { query: question.query, by: 'the availability check', ...(wantsText(question) ? { wants: wantsText(question) } : {}) },
          note: noteFor('search_products', {}, found), ms: Date.now() - started })
      }
    }
  }
  const system = systemPrompt({ context: ctx, lang, memory: state.memory, pending: state.pending, now: now(), greeted: greet })
  const toolDeps = { context: ctx, env: deps.env, gemini: deps.gemini, lang, refs: history.refs, unanswered: history.unanswered, now, pendingAtStart: context.state.pending }

  const contents: Content[] = history.contents
  let text = ''
  let rounds = 0
  for (; rounds < MAX_ROUNDS; rounds++) {
    if (deps.deadline && Date.now() > deps.deadline) break
    const out = await generate({ ...via(deps.gemini),
      system, contents, tools: TOOL_DECLARATIONS, temperature: 0.5, maxOutputTokens: 1200, thinking: 512 }, deps.gemini.fetch)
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
    if (state.spam) break
  }

  // As the shop writes: no dashes, ৳ before the amount.
  text = humanize(text.trim(), lang)

  // Spam (the model saw abuse, a scam or a useless chat): nothing is sent.
  if (state.spam) {
    return { outgoing: [], text: '', state, lang, transcripts, usage, rounds: rounds + 1, handoff: false, route: { queue: 'SPAM', intent: null } }
  }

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
  // "Bracelet আছে?", "akta bracelet chai": yes, then (the owner's way, 8 Dec 2026) every product that fits with its name
  // and price, then each one's photo with its price, one by one, then which one to confirm, whatever the model wrote;
  // pictures of what they already saw listed ("pic of all"): the photos and the question. Not when it hands over,
  // sends photos itself, takes an order or a payment, or says the shop has none. None fits the customer's colour or
  // budget: say so and offer others.
  let cards: ProductCard[] = []
  let closing = ''
  if (available && !state.handover && !state.ticket && !state.preorder && !state.orderId && !newSummary && !state.payment
      && !state.outgoing.some((o) => o.kind !== 'text')) {
    const list = inStockFor(available.matches, available.question)
    if (list.length && !(text && saysNone(text))) {
      cards = productCards(list, lang)
      const shown = list.slice(0, cards.length)
      const q = available.question
      text = q.photos && q.followUp
        ? photosLead(lang)
        : [leadFrom(text, list, lang), listText(shown, lang), list.length > shown.length ? moreText(lang) : ''].filter(Boolean).join('\n\n')
      closing = closingText(lang, shown.length)
      // One product shown: the chat is about it now ("eta nibo" means this one).
      if (shown.length === 1) state.memory.focus = { product_id: shown[0].product_id, name: shown[0].name }
      state.steps.push({ tool: 'availability', note: `Sent ${cards.length} product${cards.length === 1 ? '' : 's'}: the list with prices, then each photo with its price` })
    } else if (!list.length && ctx.asked_products?.none && !(text && saysNone(text)) && !(text && mentionsProducts(text, available.matches))) {
      text = ctx.asked_products.none
      state.steps.push({ tool: 'availability', note: 'Said none fits and offered others' })
    }
  }
  // "Pic of all" after a list the model wrote itself (seen live on 8 Dec 2026: it said the photos were sent and none
  // went): the photos of the products the last reply named, each with its price, whatever the model did.
  const lastAsked = asked[asked.length - 1] ?? ''
  if (!cards.length && asksForPhotos(lastAsked) && !state.outgoing.some((o) => o.kind !== 'text') && !state.handover && !state.ticket
      && !state.preorder && !state.orderId && !newSummary && !state.payment) {
    const lastOut = [...messages].reverse().find((m) => m.direction === 'OUT' && m.body)
    const named = lastOut?.body ? namedIn(lastOut.body, await deps.env.catalogBrief().catch(() => [])).slice(0, 10) : []
    for (const p of named) {
      const card = await deps.env.product(p.product_id).then((d) => (d ? cardOf(d, lang) : null)).catch(() => null)
      if (card) cards.push(card)
    }
    if (cards.length) {
      text = photosLead(lang)
      closing = closingText(lang, cards.length)
      if (named.length === 1) state.memory.focus = { product_id: named[0].product_id, name: named[0].name }
      state.steps.push({ tool: 'send_product_photos', args: { by: 'the photo request check' }, note: `Sent ${cards.length} photo${cards.length === 1 ? '' : 's'}, each with its name and price` })
    }
  }
  // Nothing to say at all (no answer, nothing sent): the team takes it.
  if (!text && !state.handover && !state.outgoing.length && !cards.length && !newSummary && !state.orderId && !state.preorder && !state.payment) {
    state.handover = 'The assistant had no answer'
  }

  // A pre-order or a payment proof goes to the team with the assistant's own words, not the handoff message.
  const handoff = state.handover !== null && !state.preorder && !state.payment
  // On handing over, the model's own goodbye gives way to the store's message.
  if (handoff && text && !/\d/.test(text) && text.length <= 200 && OWN_GOODBYE.test(text)) text = ''
  // The order summary goes exactly as made (products, subtotal, delivery charge, total), never the model's version.
  if (!handoff && newSummary) text = ''
  // What is still needed for the order ("To place your order, we need: 1. Mobile number 2. Delivery address") and the
  // confirmation once it is in go as the owner wrote them (8 Dec 2026), never the model's version.
  if (!handoff && !newSummary && state.ask && !state.orderId) text = state.ask
  if (!handoff && state.placed) text = ''
  // What must reach the customer, whatever the model wrote.
  const extra: string[] = []
  if (state.ticket && !text.includes(state.ticket.number)) extra.push(ticketText(state.ticket.number, lang, !text))
  if (state.preorder && !state.ticket && !/team|টিম|confirm|কনফার্ম/i.test(text)) extra.push(preorderText(lang))
  if (state.payment && !/team|টিম|check|যাচাই|confirm|কনফার্ম/i.test(text)) extra.push(paymentText(lang, !text))
  if (!handoff && newSummary) extra.push(newSummary.summary)
  if (state.placed) extra.push(state.placed)
  else if (state.memory.last_order && state.orderId && !text.includes(state.memory.last_order.number)) {
    extra.push(placedText(state.memory.last_order.number, state.memory.last_order.total, lang))
  }
  const body = [text, ...extra].filter(Boolean).join('\n\n')
  const outgoing: Outgoing[] = []
  // The store's greeting first, at the start of a chat.
  if (greet) outgoing.push({ kind: 'text', text: greeting })
  outgoing.push(...state.outgoing)
  for (const part of splitText(body)) outgoing.push({ kind: 'text', text: part })
  if (cards.length) outgoing.push({ kind: 'cards', cards })
  if (closing) outgoing.push({ kind: 'text', text: closing })
  // The store's handoff message, exactly as written, once, as the last message.
  const handoffMessage = (context.settings.handoff_message ?? '').trim() || DEFAULT_HANDOFF
  if (handoff) outgoing.push({ kind: 'text', text: handoffMessage })

  const route = {
    queue: state.ticket ? 'TICKET' as const : state.preorder ? 'PREORDER' as const : state.payment ? 'PAYMENT' as const : handoff ? 'UNREPLIED' as const : null,
    intent: intentOf(state.steps, { ticket: !!state.ticket, handoff, pending: state.pending, orderPlaced: !!state.orderId }),
  }
  // For Activity: the words sent, with the photos named (their prices are in the list, or on each photo).
  const photosLine = cards.length ? `Photos: ${cards.map((c) => `${c.title} (${c.subtitle})`).join(', ')}` : ''
  const logged = [greet ? greeting : '', body, photosLine, closing, handoff ? handoffMessage : ''].filter(Boolean).join('\n\n')
  return { outgoing, text: logged, state, lang, transcripts, usage, rounds: rounds + 1, handoff, route }
}
