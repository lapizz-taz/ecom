// Comment replies: what happens by itself to a customer's comment on a Facebook or Instagram post.
//
// 1. Removal first: a bad word (the built-in list, English, Bangla, Banglish and Hindi however spelt), one of the
//    shop's own words, a phone number or a link: deleted or hidden as the shop chose.
// 2. Then the replies, from the defaults or the post's own settings: a public reply under the comment and a private
//    message (Meta allows one per comment, within 7 days), each a text the shop wrote ({name} is the first name) or
//    written by the AI from the post, its products and the shop's facts.
// 3. The AI also says whether a comment the lists missed is abusive (insults, threats, slurs); then it is removed
//    as a bad word would be.
//
// The same decision runs for a real comment (the inbox function then does it on Meta) and for "Test a comment"
// (nothing is posted).
import { generate } from '../ai/gemini.ts'
import { detectLanguage, type Lang } from '../ai/language.ts'
import { type DeliveryFacts, setupPrompt, type SetupKnowledge } from '../ai/setup.ts'
import type { GeminiCtx } from '../ai/vision.ts'
import { findBadWord, findOwnWord, foldLatin } from './badwords.ts'

export type RemovalAction = 'DELETE' | 'HIDE' | 'OFF'

export interface RemovalSettings {
  on: boolean
  bad_words: RemovalAction
  links: RemovalAction
  phones: RemovalAction
  words: string[]
  words_action: 'DELETE' | 'HIDE'
  allow: string[]
  ai_check: boolean
}

export interface ReplySettings { on: boolean; mode: 'AI' | 'TEXT'; text: string; say_price?: boolean }

export interface CommentPost {
  id: string; caption: string | null; image_url: string | null; permalink?: string | null; media_type?: string | null
  is_live: boolean; is_ad: boolean; note: string | null; product_ids: string[]; source: 'DEFAULT' | 'POST' | 'OFF'
}

/** What applies to comments on one post (inbox_automation_plan → comments, or the preview context's rules). */
export interface CommentRules {
  removal: RemovalSettings
  reply: { source: 'DEFAULT' | 'POST'; public: ReplySettings; private: ReplySettings } | null
  why_not: string | null
  post: CommentPost
}

export interface Removal { action: 'DELETE' | 'HIDE'; reason: string; kind: 'BAD_WORD' | 'OWN_WORD' | 'PHONE' | 'LINK' | 'AI' }

// ------------------------------------------------------------------ removal
const BN_DIGITS = '০১২৩৪৫৬৭৮৯'
const westernDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)))

/** A Bangladeshi mobile number ("01712-345678", "+880 1712 345678", Bangla digits too), or ten digits or more. */
export function hasPhone(text: string): boolean {
  const t = westernDigits(text)
  if (/(?<![0-9])(?:\+?880|0)1[3-9][0-9]{8}(?![0-9])/.test(t.replace(/[\s().-]/g, ''))) return true
  return /[0-9]{10,}/.test(t.replace(/[^0-9]/g, ''))
}

const LINK = /(https?:\/\/|www\.|bit\.ly|t\.me\/|wa\.me\/|\b[a-z0-9-]+\.(com|net|org|xyz|link|shop|store|online|site|me|io|bd)\b)/i
export const hasLink = (text: string) => LINK.test(foldLatin(text))

/** Whether the comment is removed by the lists, and how. */
export function decideRemoval(text: string | null | undefined, r: RemovalSettings): Removal | null {
  if (!r.on || !text || !text.trim()) return null
  if (r.bad_words !== 'OFF') {
    const b = findBadWord(text, r.allow ?? [])
    if (b) return { action: r.bad_words, reason: `Bad word: ${b.label}`, kind: 'BAD_WORD' }
  }
  if (r.words?.length) {
    const w = findOwnWord(text, r.words)
    if (w) return { action: r.words_action === 'DELETE' ? 'DELETE' : 'HIDE', reason: `Word: ${w}`, kind: 'OWN_WORD' }
  }
  if (r.phones !== 'OFF' && hasPhone(text)) return { action: r.phones, reason: 'Phone number', kind: 'PHONE' }
  if (r.links !== 'OFF' && hasLink(text)) return { action: r.links, reason: 'Link', kind: 'LINK' }
  return null
}

// ------------------------------------------------------------------ templates
/** The first name, for {name}: "Nadia Islam" → "Nadia"; nothing usable → "". */
export function firstName(name: string | null | undefined): string {
  const n = (name ?? '').trim().split(/\s+/)[0] ?? ''
  return /^[\p{L}][\p{L}\p{M}'.-]{0,30}$/u.test(n) ? n : ''
}

/** A reply the shop wrote, with {name} filled in (and tidied when there is no name: "Hi {name}," → "Hi,"). */
export function fillTemplate(text: string, name: string | null | undefined): string {
  const n = firstName(name)
  return text.replace(/\s*\{name\}/gi, n ? ` ${n}` : '').replace(/^\s+/, '').replace(/\s+([,.!?।])/g, '$1').trim()
}

// ------------------------------------------------------------------ the AI's part
export interface CommentFacts {
  shop: { name: string | null }
  settings: { reply_language: 'AUTO' | Lang; shop_notes: string; setup: SetupKnowledge }
  delivery: DeliveryFacts | null
  /** The post's own products (Post settings), or ones the catalog search found from its caption. */
  products: Array<{ product_id: string; name: string; category?: string | null; price_min: number | null; price_max: number | null; in_stock: boolean; variants?: number }>
  /** True when the products were only guessed from the caption. */
  products_guessed?: boolean
  examples: Array<{ customer: string; reply: string }>
  channel: { platform: 'FACEBOOK' | 'INSTAGRAM' | string; name?: string | null } | null
}

export interface CommentAiInput {
  comment: { text: string; name: string | null; photo?: boolean }
  /** Earlier messages in this comment's thread (the shop's replies, the customer's replies). */
  thread: Array<{ direction: 'IN' | 'OUT'; text: string; private?: boolean }>
  post: CommentPost
  facts: CommentFacts
  want: { public: boolean; private: boolean; check: boolean; say_price: boolean }
}

export interface CommentAiOutput {
  abusive: boolean
  abuse_reason: string | null
  intent: string
  public_reply: string | null
  private_reply: string | null
  language: Lang
}

const tk = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`
const LANG_NAME: Record<Lang, string> = {
  BN: 'Bangla in Bangla script',
  EN: 'English',
  BANGLISH: 'Banglish (Bangla written in English letters, the way people type on Facebook)',
}

/** The language of the replies: the shop's choice, else the comment's own (Bangla script, Banglish or English). */
export function commentLanguage(setting: 'AUTO' | Lang, text: string): Lang {
  if (setting !== 'AUTO') return setting
  return detectLanguage(text) ?? 'BANGLISH'
}

/** The instructions and facts for one comment. */
export function commentPrompt(input: CommentAiInput): { system: string; user: string; lang: Lang } {
  const f = input.facts
  const lang = commentLanguage(f.settings.reply_language, input.comment.text)
  const where = f.channel?.platform === 'INSTAGRAM' ? 'Instagram' : 'Facebook'
  const setup = setupPrompt(f.settings.setup ?? {}, f.delivery)
    .replace(/ \(from the shop's delivery settings; for an exact total with the products always use quote\)/, '')
    .replace(/ \(quote applies it\)/, '')
    .replace(/the out-of-stock products get_product marks pre_order/, 'some out-of-stock products')
  const products = f.products.slice(0, 12).map((p) => {
    const price = p.price_min === null ? 'price not set'
      : p.price_max !== null && p.price_max !== p.price_min ? `${tk(p.price_min)} to ${tk(p.price_max)}` : tk(p.price_min)
    return `- ${p.name}${p.category ? ` (${p.category})` : ''}: ${price}, ${p.in_stock ? 'in stock' : 'out of stock'}`
  })
  const examples = f.examples.slice(0, 15).map((e) => `- Customer: ${e.customer.slice(0, 200)}\n  Shop: ${e.reply.slice(0, 300)}`)
  const thread = input.thread.slice(-6).map((m) => `- ${m.direction === 'IN' ? 'Customer' : m.private ? 'Shop (private message)' : 'Shop'}: ${m.text.slice(0, 300)}`)

  const tasks: string[] = []
  if (input.want.check) {
    tasks.push('"abusive": true only if the comment insults, threatens, harasses or uses slurs or sexual abuse against anyone, in any language or spelling (also disguised: letters swapped, spaced out or censored). '
      + 'A complaint, a bad review, "product baje", "fake", a price objection or a question is NOT abusive: those are real customers. "abuse_reason": a few words, or null.')
  }
  if (input.want.public) {
    tasks.push('"public_reply": the reply under the comment, seen by everyone. One or two short sentences, at most 200 characters, warm and polite. '
      + (input.want.private ? 'A private message is sent as well, so say the details were sent to their inbox (in the reply\'s language). ' : 'Invite them to message the page for details. ')
      + (input.want.say_price ? 'You may say the price if it is in the facts. ' : 'Never write a price, a discount or a phone number in public. ')
      + 'No hashtags, no links.')
  }
  if (input.want.private) {
    tasks.push('"private_reply": a private message to the person who commented. Greet them by first name if you have it, answer what they asked from the facts '
      + '(price, sizes, stock, delivery charge, payment), then invite them to order here by sending their name, mobile number and address. '
      + 'At most 600 characters. If the comment is spam, an advert for another business or abusive, use null.')
  }
  tasks.push('"intent": one of PRICE, ORDER, DETAILS, DELIVERY, COMPLAINT, PRAISE, TAG, SPAM, OTHER.')

  const system = [
    `You answer comments on ${f.shop.name ? `${f.shop.name}'s` : 'a shop\'s'} ${where} posts for the shop, a Bangladeshi online shop that delivers with cash on delivery.`,
    `Write every reply in ${LANG_NAME[lang]}.`,
    'Use only the facts below. Never make up a price, stock, size, delivery charge, discount, offer or date. If a fact is missing, say the team will tell them in the inbox.',
    'Never argue, never promise refunds, never share anyone\'s personal details. If the comment complains, apologise briefly and offer help in the inbox.',
    'Answer as JSON only: {"abusive": boolean, "abuse_reason": string|null, "intent": string, "public_reply": string|null, "private_reply": string|null}.',
    ...tasks,
  ].join('\n')

  const user = [
    `THE POST${input.post.is_ad ? ' (an ad)' : ''}${input.post.is_live ? ' (a live video)' : ''}: ${input.post.caption ? input.post.caption.slice(0, 1200) : '(no caption)'}`,
    input.post.note ? `NOTE FROM THE SHOP ABOUT THIS POST: ${input.post.note}` : '',
    products.length ? `${f.products_guessed ? 'PRODUCTS THAT MAY BE IN THE POST (use one only if it clearly is the post\'s product)' : 'THE POST\'S PRODUCTS'}:\n${products.join('\n')}` : 'PRODUCTS: not known for this post.',
    setup ? `THE SHOP:\n${setup}` : '',
    f.settings.shop_notes?.trim() ? `NOTES FROM THE SHOP:\n${f.settings.shop_notes.trim().slice(0, 2000)}` : '',
    examples.length ? `ANSWERS THE SHOP APPROVED (follow their facts and tone):\n${examples.join('\n')}` : '',
    thread.length ? `EARLIER IN THIS COMMENT'S THREAD:\n${thread.join('\n')}` : '',
    `THE COMMENT, by ${input.comment.name?.trim() || 'a customer'}: ${input.comment.text.slice(0, 1500)}${input.comment.photo ? ' [with a photo]' : ''}`,
  ].filter(Boolean).join('\n\n')
  return { system, user, lang }
}

const parseJson = <T>(text: string): T | null => {
  try {
    return JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim()) as T
  } catch {
    return null
  }
}

const INTENTS = new Set(['PRICE', 'ORDER', 'DETAILS', 'DELIVERY', 'COMPLAINT', 'PRAISE', 'TAG', 'SPAM', 'OTHER'])
const clean = (s: unknown, max: number): string | null => {
  if (typeof s !== 'string') return null
  const t = s.replace(/\s+\n/g, '\n').trim()
  return t ? t.slice(0, max) : null
}

/** The model's answer, checked: lengths kept, an empty reply is null, a public reply never carries a phone number. */
export function readCommentAi(text: string, want: CommentAiInput['want'], lang: Lang): CommentAiOutput {
  const j = parseJson<Record<string, unknown>>(text) ?? {}
  let pub = want.public ? clean(j.public_reply, 300) : null
  if (pub && (hasPhone(pub) || (!want.say_price && /৳\s?[0-9০-৯]|\b(tk|taka)\s?[0-9০-৯]/i.test(pub)))) pub = null
  return {
    abusive: want.check && j.abusive === true,
    abuse_reason: want.check && j.abusive === true ? clean(j.abuse_reason, 80) : null,
    intent: typeof j.intent === 'string' && INTENTS.has(j.intent.toUpperCase()) ? j.intent.toUpperCase() : 'OTHER',
    public_reply: pub,
    private_reply: want.private ? clean(j.private_reply, 1000) : null,
    language: lang,
  }
}

export type CommentWriter = (input: CommentAiInput) => Promise<CommentAiOutput>

/** The AI model writing (and checking) for one comment: one JSON answer. */
export function commentWriter(g: GeminiCtx): CommentWriter {
  return async (input) => {
    const { system, user, lang } = commentPrompt(input)
    const out = await generate({
      provider: g.provider, apiKey: g.apiKey, model: g.model, system, contents: [{ role: 'user', parts: [{ text: user }] }],
      json: true, temperature: 0.3, maxOutputTokens: 800, thinking: 0, timeoutMs: 20_000,
    }, g.fetch)
    return readCommentAi(out.text, input.want, lang)
  }
}

/** The AI's input for a comment, from ai_comment_context (or the preview's context) and what is wanted. */
export function commentAiInput(
  ctx: CommentFacts & { comment?: { text: string; name: string | null; photo?: boolean }; thread?: CommentAiInput['thread']; rules: CommentRules },
  comment: { text: string; name: string | null; photo?: boolean },
  want: CommentAiInput['want'],
  guessed?: CommentFacts['products'],
): CommentAiInput {
  const own = ctx.products ?? []
  return {
    comment,
    thread: ctx.thread ?? [],
    post: ctx.rules.post,
    facts: {
      shop: ctx.shop, settings: ctx.settings, delivery: ctx.delivery, examples: ctx.examples ?? [], channel: ctx.channel,
      products: own.length ? own : guessed ?? [], products_guessed: !own.length && !!guessed?.length,
    },
    want,
  }
}

// ------------------------------------------------------------------ the decision
export interface CommentFlags {
  /** The comment itself (not a reply in its thread). */
  top: boolean
  public_sent: boolean
  private_sent: boolean
  /** The same person was answered on this post a few minutes ago. */
  repeat: boolean
  /** The platform's AI model can be used. */
  ai: boolean
  /** Private replies can go on this channel (Facebook and Instagram). */
  can_private: boolean
  /** New enough to answer (a late or replayed comment is only checked for removal). */
  fresh: boolean
}

export interface CommentDecision {
  removal: Removal | null
  public: { text: string; by: 'AI' | 'TEXT' } | null
  private: { text: string; by: 'AI' | 'TEXT' } | null
  /** Why something did not happen (for the log and the preview). */
  notes: string[]
  ai: CommentAiOutput | null
  ai_error: string | null
}

/**
 * What to do with one comment. `write` asks the AI (null: no AI); `aiInput` builds its input (facts are read only
 * when the AI is really needed).
 */
export async function decideComment(
  c: { text: string | null; name: string | null; photo?: boolean },
  rules: CommentRules,
  flags: CommentFlags,
  ai: { write: CommentWriter; input: (want: CommentAiInput['want']) => Promise<CommentAiInput> } | null,
): Promise<CommentDecision> {
  const out: CommentDecision = { removal: null, public: null, private: null, notes: [], ai: null, ai_error: null }
  const text = (c.text ?? '').trim()
  out.removal = decideRemoval(text, rules.removal)
  if (out.removal) return out

  const reply = flags.top ? rules.reply : null
  if (!reply) {
    if (rules.why_not) out.notes.push(rules.why_not)
  }
  let wantPublic = !!reply?.public.on
  let wantPrivate = !!reply?.private.on
  if (wantPublic && flags.public_sent) { wantPublic = false; out.notes.push('Already answered in public') }
  if (wantPrivate && flags.private_sent) { wantPrivate = false; out.notes.push('A private message already went to this comment') }
  if (wantPrivate && !flags.can_private) { wantPrivate = false; out.notes.push('Private replies are not possible on this channel') }
  if ((wantPublic || wantPrivate) && flags.repeat) {
    wantPublic = wantPrivate = false
    out.notes.push('Answered this person on this post a few minutes ago')
  }
  if ((wantPublic || wantPrivate) && !flags.fresh) {
    wantPublic = wantPrivate = false
    out.notes.push('An older comment: only checked for removal')
  }
  const check = rules.removal.on && rules.removal.ai_check && rules.removal.bad_words !== 'OFF' && text.length > 0
  const want = {
    public: wantPublic && reply!.public.mode === 'AI',
    private: wantPrivate && reply!.private.mode === 'AI',
    check,
    say_price: !!reply?.public.say_price,
  }
  if (want.public || want.private || want.check) {
    if (!flags.ai || !ai) {
      if (want.public || want.private) out.notes.push('The AI model is not available')
    } else {
      try {
        out.ai = await ai.write(await ai.input(want))
      } catch (e) {
        out.ai_error = (e instanceof Error ? e.message : String(e)).slice(0, 300)
        out.notes.push(`The AI did not answer: ${out.ai_error}`)
      }
    }
  }
  if (out.ai?.abusive && check) {
    out.removal = { action: rules.removal.bad_words === 'HIDE' ? 'HIDE' : 'DELETE', reason: `Abusive (AI)${out.ai.abuse_reason ? `: ${out.ai.abuse_reason}` : ''}`.slice(0, 120), kind: 'AI' }
    return out
  }
  const pick = (r: ReplySettings, aiText: string | null | undefined): { text: string; by: 'AI' | 'TEXT' } | null => {
    if (r.mode === 'TEXT') return r.text.trim() ? { text: fillTemplate(r.text, c.name), by: 'TEXT' } : null
    if (aiText) return { text: aiText, by: 'AI' }
    // The AI could not write it: the shop's own text, when it gave one.
    return r.text?.trim() ? { text: fillTemplate(r.text, c.name), by: 'TEXT' } : null
  }
  if (wantPublic) {
    out.public = pick(reply!.public, out.ai?.public_reply)
    if (!out.public) out.notes.push('No public reply was written')
  }
  if (wantPrivate) {
    out.private = pick(reply!.private, out.ai?.private_reply)
    if (!out.private) out.notes.push('No private message was written')
  }
  return out
}

// ------------------------------------------------------------------ practice comments
/** Comments to try the settings on (Check it with the AI Trainer), beside the Page's own recent comments. */
export const SAMPLE_COMMENTS: Array<{ text: string; name: string; about: string }> = [
  { text: 'Price koto?', name: 'Nusrat Jahan', about: 'Asks the price (Banglish)' },
  { text: 'দাম কত আপু? ঢাকার বাইরে ডেলিভারি হবে?', name: 'Sadia Akter', about: 'Price and delivery (Bangla)' },
  { text: 'I want to order this, how?', name: 'Tanvir Ahmed', about: 'Wants to order (English)' },
  { text: 'Inbox plz', name: 'Rafi Hasan', about: 'Asks for a message' },
  { text: 'Beautiful 😍', name: 'Mim Chowdhury', about: 'Praise' },
  { text: '@Rahim Uddin dekh eta', name: 'Sabbir Rahman', about: 'Tags a friend' },
  { text: 'Product ta valo chilo na, color mile nai', name: 'Farzana Islam', about: 'A complaint (not abusive)' },
  { text: 'tui ekta b0kach0da, fake page', name: 'Unknown', about: 'A bad word, disguised' },
  { text: 'খানকির পোলা চোর', name: 'Unknown', about: 'A bad word in Bangla' },
  { text: 'Call me 01712-345678', name: 'Rakib', about: 'A phone number' },
  { text: 'Cheaper here: bit.ly/fake-shop', name: 'Spam page', about: 'A link' },
]
