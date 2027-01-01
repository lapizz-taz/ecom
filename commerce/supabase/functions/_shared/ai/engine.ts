// One answer: voice notes become text (kept for the team too), the customer's newest photos go along inline, the
// team's approved answers closest to the question go into the instructions, and the AI model reads the conversation
// and decides what to do, calling tools as often as it needs (at most 6 rounds): which products to show, whose order
// to look up, when to take an order. No saved words decide that. The engine carries the decision out and checks the
// reply before it leaves: products go as the shop set them up (each photo with its name, price, feature and link, then
// which one to order), the order summary or the real order number is added if the model left it out, a reported
// problem opens a ticket even if the model missed it, and a chat handed to the team gets the store's own handoff
// message, once, as the last message. Only when every AI model fails do fixed rules read the customer's words, so the
// store's own data (their order's status, the products they asked to see) still answers.
import { browseCard, browseMemory, browsePage, closingFor, closingText, leftText, MAX_CARDS, matchingHits, moreText, namedIn,
  narrowed, noMatchText, otherWords, productQuestion, showProducts, styled } from './availability.ts'
import { findBadWord } from '../inbox/badwords.ts'
import { type Content, GeminiError, generate, type Part, type ProviderCall, via } from './gemini.ts'
import { openaiTranscribe } from './openai.ts'
import { isYes } from './confirm.ts'
import { type Lang, replyLanguage, wrongScript } from './language.ts'
import { deniesWebsite, websiteText } from './website.ts'
import { readReply, unsafeReply } from './output.ts'
import { buildHistory, systemPrompt } from './prompt.ts'
import { rankPassages } from './knowledge.ts'
import { detectProblem, type Intent, intentOf, rankExamples } from './routing.ts'
import { focusFromHistory, sessionOf } from './session.ts'
import { humanize } from './style.ts'
import { notOursText, paymentText, placedText, preorderText, stillCheckingText, ticketText } from './summary.ts'
import { createToolState, openTicket, runTool, spamCleared, toolsFor, type ToolState } from './tools.ts'
import { asksOrderStatus, mentionsOrders, notFoundText, onNumber, orderNumberIn, phonesIn, statusText } from './tracking.ts'
import type { AiContext, AiMessage, CatalogHit, InlineMedia, Outgoing, ProductCard, ProductDetail, ToolEnv } from './types.ts'
import type { GeminiCtx } from './vision.ts'
import { callsMade } from '../calls.ts'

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
  /** The AI model that answered, when it was not the first in Super Admin's list (that one failed and the next stepped in). */
  model?: string
  /** Where the conversation goes in AI Management (null: where it is, or Active; an order request is set when placed). */
  route: { queue: 'TICKET' | 'UNREPLIED' | 'PREORDER' | 'PAYMENT' | 'SPAM' | null; intent: Intent | null }
  /** Where the time went: each call to the AI model, and the whole turn (tools and checks included). */
  timing?: { model_ms: number[]; turn_ms: number; setup_ms?: number; answered_ms?: number; sent_ms?: number }
}

const MAX_ROUNDS = 6
/** Outgoing requests after which no new round of the model starts (Cloudflare stops a server call at 50). */
const MODEL_CALLS = 38
const MAX_INLINE_PHOTOS = 3
/**
 * A reply that says photos went ("pic pathiye dilam", "here are the photos", "ছবি পাঠিয়ে দিলাম"): the model's own words,
 * checked against what it did (seen live on 8 Dec 2026: it said so and sent none).
 */
const PIC = '(pic|pics|picture|pictures|photo|photos|chobi|chhobi|image|images|ছবি|ছবিগুলো|পিক|ফটো)'
const SENT = '(pathi|pathal|pathano|pathacchi|dilam|dicchi|diyechi|diyesi|sent|sending|here (are|is)|পাঠি|পাঠা|দিলাম|দিচ্ছি|দিয়েছি)'
const CLAIMS_PHOTOS = new RegExp(`${PIC}[^\\n.।?]{0,40}${SENT}|${SENT}[^\\n.।?]{0,40}${PIC}`.normalize('NFC'), 'i')
export const claimsPhotos = (reply: string) => CLAIMS_PHOTOS.test(reply.normalize('NFC'))
/** The output check's one retry: the model's last answer carried notes, instructions or the same words twice. */
const OUTPUT_RETRY = '(Your last answer was not sent: it contained notes, instructions or reasoning, or the same words twice. Write only the message for the customer, once, between <reply> and </reply>. No notes, no explanation, no section names.)'
const NO_PHOTOS_SENT = '(No photos went to the customer: send_product_photos was not called. Call it now, with query for a kind of product, all: true for every product, more: true for the next ones, or product_ids; or answer without saying photos were sent.)'
export const DEFAULT_HANDOFF = 'Someone from our team will get back to you as soon as possible.'
// A goodbye the model wrote itself on handing over ("a team member will reply soon"): the store's message replaces it.
const OWN_GOODBYE = /(team|someone|colleague|staff|person|agent|get back|reply (you )?(soon|shortly)|contact you|টিম|প্রতিনিধি|যোগাযোগ|শীঘ্রই|team er|janabe|reply dib|kotha bolb|jogajog)/i

/**
 * The forms a voice note goes to Gemini in. Messenger's voice clips are MP4 files (AAC inside), and the Gemini API's
 * audio list has AAC but not MP4: as AAC first, then as a video (Gemini hears a video's sound), then as it is. The
 * owner's live chat on 8 Dec 2026: a Messenger voice note sent as audio/mp4 got "Request contains an invalid argument".
 */
export const geminiAudioForms = (mime: string): string[] => (mime === 'audio/mp4' ? ['audio/aac', 'video/mp4', 'audio/mp4'] : [mime])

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
      const forms = geminiAudioForms(audio.mime)
      for (const [i, mimeType] of forms.entries()) {
        try {
          const out = await generate({
            provider: 'GEMINI', apiKey: p.apiKey, model: p.model, temperature: 0, maxOutputTokens: 600, thinking: 0, timeoutMs: 30_000,
            contents: [{ role: 'user', parts: [
              { inlineData: { mimeType, data: audio.data } },
              { text: 'This is a voice note from a customer of an online shop in Bangladesh. Write down exactly what they say, in the script of the language spoken: Bangla in Bangla script, English or Banglish in English letters. Write numbers (sizes, quantities, phone numbers, prices) as digits. Mark any word you cannot hear clearly with [?]. Reply with the words only.' },
            ] }],
          }, g.fetch)
          return { text: clean(out.text), usage: out.usage }
        } catch (e) {
          // Gemini refused the file in this form ("Request contains an invalid argument"): the next form.
          if (!(e instanceof GeminiError) || e.status !== 400 || i === forms.length - 1) throw e
        }
      }
    } catch (e) {
      last = e
    }
  }
  if (last) throw last
  return { text: '', usage: { input: 0, output: 0 } }
}

/**
 * The product a customer's newest reply answers: the shop's own photo of it (its record says which product), or the
 * shop's message that names exactly one product. Null when they replied to nothing, or to something else.
 */
export async function repliedProduct(unanswered: AiMessage[], messages: AiMessage[], env: ToolEnv): Promise<{ product_id: string; name: string } | null> {
  for (const m of [...unanswered].reverse()) {
    if (!m.reply_to) continue
    // The shop's message it points at. A reply to their own earlier message ("ata order krbo" on their "want to order
    // this", itself a reply to the shop's photo) is followed back to the shop's message.
    let r: AiMessage | undefined
    let from: AiMessage = m
    for (let hop = 0; hop < 4 && from.reply_to; hop++) {
      const next = messages.find((x) => x.id === from.reply_to)
      if (!next) break
      if (next.direction === 'OUT') { r = next; break }
      from = next
    }
    if (!r) continue
    const photo = (r.attachments ?? []).find((a) => a.type === 'image' && a.product_id)
    if (photo?.product_id) return { product_id: photo.product_id, name: photo.name ?? 'the product' }
    const brief = await env.catalogBrief().catch(() => [])
    if (r.body?.trim()) {
      const named = namedIn(r.body, brief)
      if (named.length === 1) return { product_id: named[0].product_id, name: named[0].name }
    }
    // A photo whose record does not say which product it shows (sent by the team, from Meta's own inbox, or before the
    // records kept it): the shop's words right after it (a product goes as its photo, then its name and price), or
    // right before it, name the product (the owner's live chat, 9 Dec 2026: "want to order this" on such a photo).
    if ((r.attachments ?? []).some((a) => a.type === 'image')) {
      const at = Date.parse(r.created_at)
      const i = messages.findIndex((x) => x.id === r!.id)
      const near = [messages[i + 1], messages[i - 1]].filter((x): x is AiMessage => !!x && x.direction === 'OUT' && !!x.body?.trim()
        && !(x.attachments ?? []).some((a) => a.type === 'image') && Math.abs(Date.parse(x.created_at) - at) <= 30_000)
      for (const x of near) {
        const named = namedIn(x.body!, brief)
        if (named.length === 1) return { product_id: named[0].product_id, name: named[0].name }
      }
    }
    return null
  }
  return null
}

/** The answer in the language it should be in, when the model wrote it in another script; the same words otherwise. */
async function inLanguage(g: GeminiCtx, text: string, lang: Lang): Promise<{ text: string; usage: { input: number; output: number } }> {
  const target = lang === 'EN' ? 'English' : lang === 'BN' ? 'Bangla, in Bangla script'
    : 'Banglish: Bangla written in English letters, the way people in Bangladesh chat ("Ji, ei ring ta ache. Dam 1250 taka."). No Bangla script at all'
  const out = await generate({ ...via(g), temperature: 0.2, maxOutputTokens: 900, thinking: 0, timeoutMs: 15_000,
    contents: [{ role: 'user', parts: [{ text: `Rewrite this message from a shop to its customer in ${target}. Keep the meaning and the tone, and keep every number, price, link, order number and product name exactly as written. Add nothing and leave nothing out. Reply with the message only.\n\n${text}` }] }] }, g.fetch)
  return { text: readReply(out.text).text, usage: out.usage }
}

/**
 * The model's word for "nothing to add" after the shop's greeting (the customer only said hello). No list of greeting
 * words is kept: the AI model reads the message, in any language, and says so itself (the owner, 9 Dec 2026).
 */
export const NOTHING_TO_ADD = 'NONE'
const saysNothing = (text: string) => /^[\s\p{P}]*none[\s\p{P}]*$/iu.test(text)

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

/** The shop's products by name and category, kept 5 minutes per channel while the server runs. */
const catalogCache = new Map<string, { at: number; names: string[] }>()
const CATALOG_NAMES = 200
export async function shopCatalog(env: ToolEnv, key: string, at: number): Promise<string[]> {
  const hit = catalogCache.get(key)
  if (hit && at - hit.at < 5 * 60_000) return hit.names
  const items = await env.catalogBrief().catch(() => null)
  if (!items) return hit?.names ?? []
  const names = [...new Set(items.filter((i) => i?.name).map((i) => (i.category && !i.name.toLowerCase().includes(i.category.toLowerCase()) ? `${i.name} (${i.category})` : i.name)))]
    .slice(0, CATALOG_NAMES)
  if (catalogCache.size > 500) catalogCache.clear()
  catalogCache.set(key, { at, names })
  return names
}
/** Forget the kept product names (tests). */
export function clearCatalogCache() { catalogCache.clear() }

export async function runTurn(context: AiContext, deps: TurnDeps): Promise<TurnResult> {
  const turnStarted = Date.now()
  const now = deps.now ?? (() => new Date())
  const usage = { input: 0, output: 0 }
  const add = (u: { input: number; output: number }) => { usage.input += u.input; usage.output += u.output }
  // The session these messages belong to: after 12 hours without a message from the customer a new one starts, with
  // nothing remembered and only its own messages read (the transcript stays for the team).
  const session = sessionOf(context.messages, context.state.memory)
  const messages = session.messages.map((m) => ({ ...m, attachments: m.attachments ?? [] }))
  const ctx: AiContext = { ...context, messages,
    state: session.fresh ? { ...context.state, memory: context.state.memory?.customer ? { customer: context.state.memory.customer } : {}, pending: null, language: null } : context.state }

  // The customer messages this answer is for, and their voice notes as text.
  const pre = buildHistory(messages, ctx.state.answered_until, new Map())
  const transcripts: TurnResult['transcripts'] = []
  let voiceFailed: string | null = null
  for (const m of pre.unanswered) {
    if (m.transcript || !m.attachments.some((a) => a.type === 'audio')) continue
    const audio = await deps.env.customerMedia(m).catch(() => null)
    if (!audio) continue
    // The AI model down (the owner's live chat, 8 Dec 2026: a voice note, a mobile number, "order staus ki atat"): the
    // rest of what they wrote is still answered; the note is written down on a later try.
    const t = await transcribe(deps.gemini, audio).catch((e: unknown) => {
      if (!(e instanceof GeminiError)) throw e
      voiceFailed = e.message.slice(0, 200)
      return null
    })
    if (!t) continue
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

  const history = buildHistory(messages, ctx.state.answered_until, media)
  const customerTexts = messages.filter((m) => m.direction === 'IN').map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`.trim()).filter(Boolean)
  const asked = history.unanswered.map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`.trim()).filter(Boolean)
  const lang = replyLanguage(context.settings.reply_language, ctx.state.language, customerTexts)
  const state = createToolState(ctx.state.memory, ctx.state.pending)
  if (session.start) state.memory.session = session.start
  // The store's hand-over time passed and the team has not answered: the assistant answers the waiting messages again
  // (the database gave the chat back and says so in the memory; said once).
  const resumed = !!context.state.memory?.resumed
  if (resumed) {
    delete state.memory.resumed
    state.steps.push({ tool: 'resumed', note: 'The team had not answered in the time the store set: the assistant answers again' })
  }
  // Meta held the Page and the chat waited for it to end (the database tried again by itself): a short sorry first.
  // Cleared from the memory once this answer is saved; a hold that comes back keeps it until one goes through.
  const held = !!context.state.memory?.held
  if (held) {
    delete state.memory.held
    state.steps.push({ tool: 'hold', note: 'Meta had held the Page: the assistant tried again by itself and begins with a sorry for the wait' })
  }
  if (session.fresh) state.steps.push({ tool: 'session', note: 'A new chat session: the customer was away for 12 hours or more, so earlier messages are not used' })
  // The product this session is about, when nothing says so yet (the chat began with the team or another AI model):
  // the one product photo the shop last sent in it.
  if (!state.memory.focus) {
    const shown = focusFromHistory(messages)
    if (shown) {
      state.memory.focus = shown
      state.steps.push({ tool: 'history', note: `Read from the chat: it is about ${shown.name}` })
    }
  }
  if (voiceFailed) state.steps.push({ tool: 'voice_note', error: voiceFailed, note: 'The voice note could not be written down: the rest of the messages were answered' })
  // "Ata", "eta", "this one" in reply to the shop's own product photo or its words (Messenger's and WhatsApp's reply):
  // that product, so the order goes on (the owner, 8 Dec 2026: "Ata" in reply to a bracelet's photo was not understood).
  const replied = await repliedProduct(history.unanswered, messages, deps.env).catch(() => null)
  if (replied) {
    state.memory.focus = replied
    state.steps.push({ tool: 'reply_to', note: `The customer replied to the message about ${replied.name}` })
  }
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
  // The team took this chat out of Spam (11 Dec 2026, the owner: it went straight back, because the waiting messages
  // were the same abusive ones): it stays where the team put it, and the assistant answers it as a real customer.
  if (abuse && spamCleared(ctx)) state.steps.push({ tool: 'mark_spam', args: { by: 'the bad word check' }, note: 'Abusive words, but your team took this chat out of Spam: not moved back' })
  else if (abuse) {
    state.spam = `Abusive words (${abuse.label})`
    state.steps.push({ tool: 'mark_spam', args: { by: 'the bad word check' }, note: `Marked as spam: ${state.spam}` })
    return { outgoing: [], text: '', state, lang, transcripts, usage, rounds: 0, handoff: false, route: { queue: 'SPAM', intent: null } }
  }

  // The store's own greeting, once per session: before the first reply of a chat, or of a new session after 12 hours
  // away (nothing reached this customer in it yet, from the assistant or the team). Whatever they wrote goes to the AI
  // model all the same: it answers their question after the greeting, or says there is nothing to add.
  const greeting = (context.settings.greeting ?? '').trim()
  const greet = !!greeting && !messages.some((m) => m.direction === 'OUT')
  if (greet) state.steps.push({ tool: 'greeting', note: 'Sent your greeting' })

  // How this shop shows products (AI assistant → Settings → Showing products).
  const show = showProducts(context.settings.products)
  // What the shop sells, for a shop with no AI Product Map (the owner's live chat, 14 Dec 2026: "amk ring dekhao and
  // chain" got "Amader kache chain nei" from a shop with 8 necklaces; the model had no picture of the catalog and never
  // searched). Every product's name and category go in the instructions, so the model itself sees what the customer's
  // word means in this shop.
  if (!ctx.product_map?.length) ctx.catalog = await shopCatalog(deps.env, ctx.channel.id, now().getTime())
  const system = systemPrompt({ context: ctx, lang, memory: state.memory, pending: state.pending, now: now(), greeting: greet ? greeting : null, replied, resumed, held })
  const toolDeps = { context: ctx, env: deps.env, gemini: deps.gemini, lang, refs: history.refs, unanswered: history.unanswered, now, pendingAtStart: ctx.state.pending }
  /** Products are on their way (send_product_photos). */
  const showing = () => !!state.browse || state.outgoing.some((o) => o.kind === 'cards')

  const contents: Content[] = history.contents
  let text = ''
  let rounds = 0
  let nudged = false
  /** How long each call to the AI model took (for Activity: where an answer's time goes). */
  const modelMs: number[] = []
  let answeredBy = ''
  /** The model's last answer when it was words only, no tool call (the output check asks again after it). */
  let lastOut: string | null = null
  // A plain yes to the summary they were shown places the order (or applies the change) at once, without asking the AI
  // model first (12 Dec 2026, the owner: the order took too long to come; the model's turn alone was seconds).
  const quickYes = await confirmYes()
  if (quickYes) state.steps.push({ tool: 'confirmation', note: 'A plain yes to the summary: done at once, without the AI model' })
  try {
    for (; !quickYes && rounds < MAX_ROUNDS; rounds++) {
      if (deps.deadline && Date.now() > deps.deadline) break
      // A server call has a fixed number of outgoing requests: the last ones are kept for sending and saving the answer.
      if (rounds > 0 && callsMade() >= MODEL_CALLS) break
      const askedAt = Date.now()
      const out = await generate({ ...via(deps.gemini),
        system, contents, tools: toolsFor(ctx), temperature: 0.5, maxOutputTokens: 1200, thinking: 512 }, deps.gemini.fetch)
      modelMs.push(Date.now() - askedAt)
      add(out.usage)
      // Another model of Super Admin's list answered (the first one failed): noted once, for tracing.
      const by = (out as { provider?: string; model?: string }).provider
      if (by && !answeredBy) {
        answeredBy = `${by} ${(out as { model?: string }).model ?? ''}`.trim()
        // The model's name is in args only: Super Admin reads it, stores never do (storeSteps).
        state.steps.push({ tool: 'model', args: { model: answeredBy }, note: 'The first AI model did not answer: the next one in the list answered instead, with the same chat history and instructions' })
      }
      if (!out.calls.length) {
        // It wrote that photos were sent and sent none: told so once, it calls send_product_photos (or takes the words back).
        if (!nudged && claimsPhotos(out.text) && !showing() && !(deps.deadline && Date.now() > deps.deadline)) {
          nudged = true
          contents.push({ role: 'model', parts: out.parts.length ? out.parts : [{ text: out.text }] })
          contents.push({ role: 'user', parts: [{ text: NO_PHOTOS_SENT }] })
          state.steps.push({ tool: 'send_product_photos', args: { by: 'the photo check' }, note: 'It wrote that photos were sent without sending any: asked to send them' })
          continue
        }
        text = out.text
        lastOut = out.text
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
      // The answer is complete (an order summary, the question for the details, a confirmation, a cancelled order, a
      // hand-over): the engine's own words go, at once. No further round of the model (the owner's live chat, 10 Dec
      // 2026: a change was applied and the customer heard nothing, because the words waited for another round).
      if (state.done) {
        text = out.text
        break
      }
      // Products on their way: they are the answer, after the words the model gave for before them. No further round
      // (it would only cost the time the photos need to go).
      if (showing()) {
        text = (state.words ?? '').trim() || out.text
        break
      }
    }
  } catch (e) {
    // Every AI model failed (busy, down, its key refused): what the store's own data answers still goes (their orders'
    // status, the products they asked to see), read from their words by fixed rules, the only time those are used. With
    // nothing to answer from, the try fails and the chat waits for a person in Unreplied.
    if (!(e instanceof GeminiError) || state.outgoing.length || state.browse || state.pending !== ctx.state.pending || state.orderId) throw e
    // Their yes to the summary they were shown needs no model: the order is placed (or the change applied).
    if (await confirmYes()) {
      state.steps.push({ tool: 'model', error: e.message.slice(0, 200), note: 'The AI model could not answer: the customer\'s yes was acted on all the same' })
    } else {
      const said = await fromStoreData()
      if (said === null) throw e
      text = said
      state.steps.push({ tool: 'model', error: e.message.slice(0, 200), note: 'The AI model could not answer: the reply was made from the store\'s own data' })
    }
  }
  // The model answered a plain yes with something else (the owner's live chat, 9 Dec 2026: "Yes" got ring photos).
  await confirmYes()

  /**
   * The customer said yes, and only yes, to the summary they were shown, and this answer neither placed the order
   * nor applied the change (the owner, 11 Dec 2026: "when confirmation is the pending question, understand yes,
   * confirm, জি or হ্যাঁ; create the order once and return its order number"). The engine does it, through the same
   * tool the model would call (the same checks, the summary's id as the order's key, so never twice). Anything else
   * in their messages (a question, a change, a photo) is left to the model.
   */
  async function confirmYes(): Promise<boolean> {
    const p = ctx.state.pending
    if (!p || !p.presented_at || state.pending?.id !== p.id) return false
    if (state.orderId || state.changed || state.cancelled || state.handover || state.ticket || state.spam || state.ask || state.preorder || state.payment) return false
    const waiting = history.unanswered
    const after = Date.parse(p.presented_at)
    const said = waiting.map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`.trim())
    if (!waiting.length || waiting.some((m) => m.attachments?.length || Date.parse(m.created_at) <= after) || !said.every((t) => isYes(t))) return false
    // The summary is what their yes answers: nothing else was said to them between it and the yes (a later question
    // of the shop's, from the assistant or the team, may be what they answer; the model decides then).
    const first = Date.parse(waiting[0].created_at)
    if (messages.some((m) => m.direction === 'OUT' && Date.parse(m.created_at) > after + 15_000 && Date.parse(m.created_at) < first)) return false
    const by = 'the confirmation check'
    const r = await runTool(p.kind === 'NEW_ORDER' ? 'place_order' : 'apply_order_change', { confirmation: said[said.length - 1], by }, toolDeps, state)
    // The price or the delivery charge changed since the summary: a new summary, for a new yes.
    if (p.kind === 'NEW_ORDER' && !state.orderId && !state.pending && p.items?.length && p.customer && /changed since the summary/i.test(String(r.error ?? ''))) {
      await runTool('prepare_order', { items: p.items, customer_name: p.customer.name, phone: p.customer.phone, address: p.customer.address,
        ...(p.note ? { note: p.note } : {}), ...(p.coupon ? { coupon_code: p.coupon } : {}), again: true, by }, toolDeps, state)
    }
    // The order locked meanwhile (printed, booked) or the coupon ran out: the customer hears why, not something else.
    const reason = typeof r.reason === 'string' ? r.reason : null
    const made = !!state.orderId || !!state.changed || (!!state.pending && state.pending.id !== p.id)
    if (!made && !reason) return false
    // Whatever the model wrote or queued instead (photos, a question) does not go: the engine's own words do.
    state.outgoing = []
    state.browse = null
    state.words = null
    text = made ? '' : reason!
    return true
  }

  /**
   * With the AI model down: their order's status when they ask about an order, and the products of the kind they ask
   * to see. Null when their words ask for neither (nothing to answer from).
   */
  async function fromStoreData(): Promise<string | null> {
    let any = false
    let words = ''
    if (context.settings.can_track_orders !== false && !ctx.state.pending) {
      const recent = customerTexts.slice(-4)
      const askedPhone = phonesIn(asked)[0] ?? null
      // The order they ask about: named now, or in the message their mobile number answers ("1002 order ?", then "0177…").
      const askedNumber = orderNumberIn(asked, { bare: true }) ?? (askedPhone ? orderNumberIn(recent) : null)
      if (asked.some(asksOrderStatus) || (!!askedPhone && (recent.some(asksOrderStatus) || !!askedNumber))) {
        const started = Date.now()
        const found = await deps.env.findOrders(askedNumber, askedPhone).catch(() => null)
        // With a mobile number given, only the orders on it; none on it is said plainly, never another order's status.
        const orders = (found?.orders ?? []).filter((o) => !askedPhone || onNumber(o, askedPhone))
        if (orders.length) {
          state.tracked = orders.slice(0, 3)
          any = true
          state.steps.push({ tool: 'find_orders', args: { by: 'the order status check' }, note: `Found ${orders.length} order${orders.length === 1 ? '' : 's'} for the customer's question`, ms: Date.now() - started })
        } else if (found && askedPhone) {
          state.notFound = notFoundText(lang, askedPhone, askedNumber)
          any = true
          state.steps.push({ tool: 'find_orders', args: { by: 'the order status check' }, note: `No order${askedNumber ? ` ${askedNumber}` : ''} on the mobile number they gave`, ms: Date.now() - started })
        }
      }
    }
    const last = state.memory.browse ?? null
    let question = productQuestion(asked, last, now())
    if (question?.followUp && ctx.state.pending) question = null
    if (question && !(question.specific && state.memory.focus)) {
      const started = Date.now()
      const hits = await deps.env.searchProducts(question.query, MAX_CARDS).catch(() => null)
      if (hits) {
        const matches = matchingHits(hits, question, context.product_map ?? [])
        // A follow-up that changes nothing ("aro dekhan") gives the next ones.
        const next = !!question.followUp && !!last?.left && question.extra.join(' ') === last.extra.join(' ') && (question.max ?? null) === (last.max ?? null) && (question.min ?? null) === (last.min ?? null)
        const page = browsePage(question, matches, hits.length >= MAX_CARDS, show, next ? last!.shown ?? [] : [])
        if (page.shown.length) {
          state.browse = page
          state.memory.browse = browseMemory(question, now(), false, { shown: [...(next ? last!.shown ?? [] : []), ...page.shown.map((h) => h.product_id)], left: page.left })
          any = true
          state.steps.push({ tool: 'search_products', args: { query: question.query, by: 'the availability check' }, note: `${page.shown.length} found for the customer's question`, ms: Date.now() - started })
        } else if (matches.some((h) => h.in_stock) && narrowed(question, matches)) {
          // None fits a colour or budget that some of them have: say so and offer others.
          words = noMatchText(question, lang)
          state.memory.browse = browseMemory(question, now(), true)
          any = true
          state.steps.push({ tool: 'availability', note: 'Said none fits and offered others' })
        }
      }
    }
    return any ? words : null
  }

  // Only the message for the customer leaves (11 Dec 2026, the leak on Sonar: the model wrote its instructions and its
  // reasoning, and all of it was sent). The model writes it between <reply> tags; what is outside them never goes. A
  // reply that still carries instructions, reasoning, tool names, code or the same words twice is not sent: the model is
  // asked once more for the message alone, and if that fails too, nothing it wrote goes and the team takes the chat.
  text = await checkedReply(text)

  async function checkedReply(raw: string): Promise<string> {
    if (!raw.trim()) return ''
    const first = readReply(raw)
    const why = unsafeReply(first.text)
    if (!why) {
      if (!first.tagged && lastOut !== null) state.steps.push({ tool: 'output', note: 'The reply came without its reply tags; it passed the check and was sent' })
      return first.text
    }
    // Words that came with tool calls (before products, with an order summary or a hand-over): they are dropped, and
    // what the tools prepared still goes (with nothing left to say, the team takes it further down).
    if (lastOut === null) {
      state.steps.push({ tool: 'output', error: why, note: 'Words the AI model wrote with its tool calls were not sent: they carried text that is not for the customer' })
      state.words = null
      return ''
    }
    state.steps.push({ tool: 'output', error: why, note: 'The reply was not sent: it carried text that is not for the customer. The AI model was asked again for the message alone' })
    if (!(deps.deadline && Date.now() > deps.deadline) && callsMade() < MODEL_CALLS + 2) {
      try {
        const again = await generate({ ...via(deps.gemini), system, temperature: 0.3, maxOutputTokens: 600, thinking: 0,
          contents: [...contents, { role: 'model', parts: [{ text: lastOut }] }, { role: 'user', parts: [{ text: OUTPUT_RETRY }] }] }, deps.gemini.fetch)
        add(again.usage)
        const second = readReply(again.text)
        const still = again.calls.length ? 'it called a tool instead of writing the message' : second.text ? unsafeReply(second.text) : 'it wrote nothing'
        if (!still) {
          state.steps.push({ tool: 'output', note: 'The second try was clean and was sent' })
          return second.text
        }
        state.steps.push({ tool: 'output', error: still, note: 'The second try failed too' })
      } catch (e) {
        state.steps.push({ tool: 'output', error: (e as Error).message.slice(0, 200), note: 'The second try failed' })
      }
    }
    // Nothing the model wrote goes: the team answers (the shop's handoff message, the chat in Unreplied).
    state.handover = state.handover ?? `The AI reply was blocked: ${why}`
    return ''
  }

  // After the shop's greeting the model had nothing to add (the customer only said hello): the greeting is the answer.
  if (greet && saysNothing(text)) text = ''
  // As the shop writes: no dashes, ৳ before the amount.
  text = humanize(text.trim(), lang)
  // In the customer's language: a reply the model wrote in the other script is written again in the right one (the
  // owner's live chat, 9 Dec 2026: English messages answered in Bangla script).
  const fixedLang = ['EN', 'BANGLISH'].includes(String(context.settings.reply_language ?? 'AUTO'))
  if (text && wrongScript(text, lang, fixedLang) && !(deps.deadline && Date.now() > deps.deadline)) {
    const fixed = await inLanguage(deps.gemini, text, lang).catch(() => null)
    if (fixed) add(fixed.usage)
    if (fixed?.text && !wrongScript(fixed.text, lang, fixedLang) && !unsafeReply(fixed.text)) {
      text = humanize(fixed.text, lang)
      state.steps.push({ tool: 'language', note: `The reply was in the wrong language: written again in ${lang === 'EN' ? 'English' : lang === 'BN' ? 'Bangla' : 'Banglish'}` })
    }
  }

  // The shop has a website (its own connection says so): a reply that says it has none is never sent. The shop's own
  // sentence with the address goes instead (live, 11 Dec 2026: "Amader kono website nei" on a store selling on Shopify).
  const site = context.website?.url
  if (text && site && deniesWebsite(text, site)) {
    text = websiteText(lang, site)
    state.steps.push({ tool: 'website', note: 'The reply said the shop has no website: the connected website was given instead' })
  }

  // Spam (the model saw abuse, a scam or a useless chat): nothing is sent. Never for a chat the team took out of Spam.
  if (state.spam && spamCleared(ctx)) state.spam = null
  if (state.spam) {
    return { outgoing: [], text: '', state, lang, transcripts, usage, rounds: rounds + 1, handoff: false, route: { queue: 'SPAM', intent: null } }
  }
  // A customer's photo nothing in the catalog matches with confidence: only the shop's handoff message goes (never "we
  // do not have it", never another product's photo or price), and the chat waits for the team in Unreplied.
  // A photo of something the shop does not sell at all: the customer is told so, in the shop's words (no person needed).
  if (state.notOurs && !state.unknownPhoto && !state.ticket && !state.orderId) {
    text = notOursText(lang, (context.product_map ?? []).map((g) => g.name))
    state.outgoing = []
    state.browse = null
    state.handover = null
    state.memory.focus = ctx.state.memory?.focus
  }
  // A photo that could be one of the shop's products but matches none with confidence: one question, in the shop's
  // words (the products it came closest to are named, never shown or priced). The team is asked only if that fails.
  if (state.photoAsk && !state.unknownPhoto && !state.notOurs && !state.ticket && !state.orderId) {
    text = state.photoAsk
    state.outgoing = []
    state.browse = null
    state.handover = null
    state.memory.focus = ctx.state.memory?.focus
  }
  if (state.unknownPhoto) {
    text = ''
    state.outgoing = []
    state.browse = null
    // Nor does a product the model looked up anyway become the product of the chat.
    state.memory.focus = ctx.state.memory?.focus
  }

  // A customer who says an item came damaged, wrong or short gets a ticket even if the model missed it.
  if (!state.ticket && !state.ticketAsk && !state.orderId) {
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
  const newSummary = state.pending && state.pending !== ctx.state.pending ? state.pending : null
  // The products the model chose to show, as this shop shows them (the owner's video, 8 Dec 2026): each one as its photo,
  // then its name, its price (each colour with its price; "Ekhon stock e nei" for those out of stock, after the others),
  // its main feature and its link, then which one to order; no list before them. What the model answered to another
  // question in the same messages goes first. Not when it hands over, takes an order or a payment.
  let cards: ProductCard[] = []
  let closing = ''
  const modelCards = () => state.outgoing.flatMap((o) => (o.kind === 'cards' ? o.cards : []))
  const dropModelCards = () => { state.outgoing = state.outgoing.filter((o) => o.kind !== 'cards') }
  const free = !state.handover && !state.ticket && !state.preorder && !state.orderId && !newSummary && !state.payment && !state.ask && !state.changed && !state.cancelled && !state.notOurs && !state.photoAsk
  /** Each product's own details (its colours and prices, its description for the feature), in one call when there is one. */
  const detailsOf = (ids: string[]): Promise<Array<ProductDetail | null>> => (deps.env.products
    ? deps.env.products(ids).catch(() => ids.map(() => null))
    : Promise.all(ids.map((id) => deps.env.product(id).catch(() => null))))
  if (state.browse && free) {
    // A kind, the whole shop, or the next ones (send_product_photos with query, all or more).
    const page = state.browse
    dropModelCards()
    const details = await detailsOf(page.shown.map((h) => h.product_id))
    cards = page.shown.map((h, i) => styled(browseCard(h, details[i], lang), show))
    text = otherWords(text, page.shown, '')
    closing = [page.left ? leftText(page.left, lang) : page.capped ? moreText(lang) : '', closingFor(page.question, lang, page.seen)].filter(Boolean).join('\n\n')
    // One product in all: the chat is about it now ("eta nibo" means this one).
    if (page.seen === 1 && !page.left) state.memory.focus = { product_id: page.shown[0].product_id, name: page.shown[0].name }
    const out = page.shown.filter((h) => !h.in_stock).length
    state.steps.push({ tool: 'availability', note: `Sent ${cards.length} product${cards.length === 1 ? '' : 's'}, each photo with its name and price${show.feature ? ', feature' : ''}${show.link ? ' and link' : ''}${out ? ` (${out} out of stock, marked)` : ''}${page.left ? `; ${page.left} more to show when they ask` : ''}` })
  } else if (state.browse) {
    // Not shown after all (the chat went to the team, or an order took over): nothing is remembered as shown.
    state.browse = null
    state.memory.browse = ctx.state.memory?.browse
  }
  // Particular products the model chose (the look-alikes of a customer's photo, products they named): the photos one
  // by one, then its question or "Kon ta order korte chan?".
  const chosen = modelCards()
  if (!cards.length && chosen.length && free) {
    dropModelCards()
    cards = chosen.slice(0, MAX_CARDS).map((c) => styled(c, show))
    const lines = text.split('\n')
    const last = lines[lines.length - 1].trim()
    const question = /[?？]$/.test(last) && last.length <= 160 ? last : ''
    text = question ? lines.slice(0, -1).join('\n').trim() : text
    closing = question || closingText(lang, cards.length)
    // One product shown: the chat is about it now ("eta nibo" means this one).
    if (cards.length === 1 && state.memory.focus?.product_id !== cards[0].product_id) state.memory.focus = { product_id: cards[0].product_id, name: cards[0].title }
  }
  // A reply that lists products it looked up, as text: they go as photos instead, like every product shown (seen live on
  // 8 Dec 2026: eleven bracelets as one text and no photo).
  if (!cards.length && free && text && (state.found?.length ?? 0) >= 2) {
    const listed = [...new Set(namedIn(text, state.found!).map((n) => n.product_id))]
      .map((id) => state.found!.find((h) => h.product_id === id)).filter((h): h is CatalogHit => !!h).slice(0, MAX_CARDS)
    if (listed.length >= 2) {
      const details = await detailsOf(listed.map((h) => h.product_id))
      cards = listed.map((h, i) => styled(browseCard(h, details[i], lang), show))
      text = otherWords(text, listed, '')
      closing = closingText(lang, cards.length)
      state.steps.push({ tool: 'send_product_photos', args: { by: 'the list check' }, note: `It listed ${cards.length} products as text: sent as photos with their names and prices instead` })
    }
  }
  const plain = !state.handover && !newSummary && !state.ask && !state.orderId && !state.pending && !state.ticket && !state.preorder && !state.payment && !state.changed && !state.cancelled
  // No order on the mobile number they gave (find_orders): said plainly in the shop's language, whatever the model wrote
  // (it may have repeated another order's status from earlier in the chat).
  if (state.notFound && plain && text !== state.notFound) {
    text = state.notFound
    state.steps.push({ tool: 'find_orders', args: { by: 'the order status check' }, note: 'Said there is no order on the mobile number they gave' })
  } else if (state.tracked?.length && plain && !mentionsOrders(text, state.tracked)
      && !state.tracked.every((o) => !!o.shipment?.tracking_url && text.includes(o.shipment.tracking_url))) {
    // Their orders were looked up and the reply leaves their status out (or there is no reply): it is added.
    text = [text, statusText(state.tracked, lang)].filter(Boolean).join('\n\n')
    state.steps.push({ tool: 'find_orders', args: { by: 'the order status check' }, note: 'Gave the status of their order' })
  }
  // Nothing to say at all (no answer, nothing sent): the team takes it.
  if (!text && !greet && !state.handover && !state.outgoing.length && !cards.length && !newSummary && !state.orderId && !state.preorder && !state.payment && !state.changed && !state.cancelled && !state.ask) {
    state.handover = 'The assistant had no answer'
  }

  // Back from the team after the store's time, and still no answer to give: the customer already has the handoff
  // message, so they are told the team is still checking; the chat stays in Unreplied and the assistant keeps answering.
  let holding = false
  if (resumed && state.handover && !state.ticket && !state.preorder && !state.payment) {
    holding = true
    state.handover = null
    if (!text || (text.length <= 200 && OWN_GOODBYE.test(text))) text = stillCheckingText(lang)
    state.steps.push({ tool: 'resumed', note: 'It still has no answer: the customer was told the team is still checking; the chat stays in Unreplied' })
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
  // An order changed or cancelled in this answer: the customer hears it in the engine's words, whatever the model wrote.
  if (state.changed || state.cancelled) text = ''
  // What must reach the customer, whatever the model wrote.
  const extra: string[] = []
  if (state.ticket && !text.includes(state.ticket.number)) extra.push(ticketText(state.ticket.number, lang, !text))
  if (state.preorder && !state.ticket && !/team|টিম|confirm|কনফার্ম/i.test(text)) extra.push(preorderText(lang))
  if (state.payment && !/team|টিম|check|যাচাই|confirm|কনফার্ম/i.test(text)) extra.push(paymentText(lang, !text))
  if (!handoff && newSummary) extra.push(newSummary.summary)
  if (state.changed) extra.push(state.changed)
  if (state.cancelled) extra.push(state.cancelled)
  if (state.placed) extra.push(state.placed)
  else if (state.memory.last_order && state.orderId && !text.includes(state.memory.last_order.number)) {
    extra.push(placedText(state.memory.last_order.number, state.memory.last_order.total, lang))
  }
  // "Some were not sent" is said to the model once: after this answer they are simply the ones not shown yet.
  if (state.memory.browse?.cut) state.memory.browse = { ...state.memory.browse, cut: undefined }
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
    queue: state.ticket ? 'TICKET' as const : state.preorder ? 'PREORDER' as const : state.payment ? 'PAYMENT' as const : handoff || holding ? 'UNREPLIED' as const : null,
    intent: intentOf(state.steps, { ticket: !!state.ticket, handoff, pending: state.pending, orderPlaced: !!state.orderId }),
  }
  // For Activity: the words sent, with the photos named (their prices are in the list, or on each photo).
  const flat = (t: string) => t.split('\n').map((l) => l.replace(/^•\s*/, '').trim()).filter(Boolean).join(', ')
  const photosLine = cards.length ? `Photos: ${cards.map((c) => `${c.title} (${flat(c.subtitle)})`).join('; ')}` : ''
  const logged = [greet ? greeting : '', body, photosLine, closing, handoff ? handoffMessage : ''].filter(Boolean).join('\n\n')
  return { outgoing, text: logged, state, lang, transcripts, usage, rounds: rounds + 1, handoff, route, ...(answeredBy ? { model: answeredBy } : {}),
    timing: { model_ms: modelMs, turn_ms: Date.now() - turnStarted } }
}
