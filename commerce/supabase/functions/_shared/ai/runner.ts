// Answering real conversations: claim the conversation (one run at a time, after the customer stops typing), answer
// with the engine, send in the customer's own thread as "AI assistant", save what it learnt, release. A failure is
// tried again by the scheduled run (three times), then the conversation goes to the team. Also the team's preview
// ("Try it", nothing sent, no order made) and the background descriptions of product photos.
import type { SupabaseClient } from '@supabase/supabase-js'
import { callsMade } from '../calls.ts'
import type { BookingJson, BookResult, BusinessInfo, DaySlots } from './services.ts'
import { type CardInput, failureText, InboxGraph, inboxChannelKey, PAGE_ON_HOLD, sendCardsBatch, sendCarousel, type SendFailure, sendFailure, sendMessage, type SentCard } from '../inbox/meta.ts'
import { insideReplyWindow } from '../inbox/parse.ts'
import { logEvent } from '../monitoring.ts'
import { merchantOf, rpc } from '../supabase.ts'
import { leftText, notShown } from './availability.ts'
import { runTurn, type TurnResult } from './engine.ts'
import { DEFAULT_MODEL, GeminiError, type GeminiFetch, type AiProvider } from './gemini.ts'
import { type Lang } from './language.ts'
import { customerMedia, productImage } from './media.ts'
import { providerChain, PROVIDERS, savedProviders, storeRows } from './providers.ts'
import type { DeliveryFacts, SetupKnowledge } from './setup.ts'
import type { AiContext, AiMessage, BriefItem, ProductSend, CatalogHit, FindResult, InlineMedia, OrderJson, Pending, PlaceResult, ProductDetail, Quote, TicketResult, TicketRules, ToolEnv } from './types.ts'
import { describeProductPhoto, type GeminiCtx } from './vision.ts'
import { storeSteps } from './store-safe.ts'

export interface LiveDeps {
  admin: SupabaseClient
  merchantId: string
  /** The Meta app's secret (appsecret_proof on Graph calls). */
  appSecret: string
  fetch?: GeminiFetch
  sleep?: (ms: number) => Promise<void>
}

interface Claim { skip?: string; retry_in_ms?: number; lease?: string; last_customer_at?: string; context?: AiContext }

/**
 * The models the platform answers with: Super Admin's providers in order, each with its own key; the first answers and
 * the next ones step in when it fails. `model` is the model shown in the settings (used when nothing else is saved).
 */
/**
 * Kept for a minute in the Worker (it serves many answers, each with a database client of its own): the AI model's keys
 * (the platform's, the same for every store) and a channel's token (each channel's own) are read once, not on every
 * answer (12 Dec 2026: each read cost about half a second on the live database). A key or token changed in the settings
 * is used within the minute.
 */
const CACHE_MS = 60_000
const cache = new Map<string, { at: number; value: Promise<unknown> }>()
function remember<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as Promise<T>
  const value = load()
  cache.set(key, { at: Date.now(), value })
  // A failed or empty read is not kept: the next answer asks again.
  value.then((v) => { if (!v) cache.delete(key) }, () => cache.delete(key))
  return value
}
/** Forgets the kept keys and tokens (tests; a store that changed its keys gets them within the minute anyway). */
export function clearAnswerCaches(): void { cache.clear() }

export async function geminiFor(admin: SupabaseClient, model: string, f?: GeminiFetch): Promise<GeminiCtx | null> {
  const allowed = await storeModels(admin)
  const g = await remember(`ai:${model}:${allowed ? allowed.join('|') : '*'}`, () => loadGemini(admin, model, allowed))
  return g ? { ...g, fetch: f } : null
}

/**
 * The models this store may use (Super Admin → Credits → AI replies → AI models): null = all of them. Read once a minute
 * per store. Before SQL 55, or for a call that answers no one store, every model.
 */
async function storeModels(admin: SupabaseClient): Promise<string[] | null> {
  let merchant: string | null = null
  try { merchant = merchantOf(admin) } catch { merchant = null }
  if (!merchant) return null
  const kept = await remember(`models:${merchant}`, async () => {
    const { data, error } = await admin.rpc('ai_store_models')
    if (error) {
      // Not installed yet: every model, as before.
      if (/ai_store_models|PGRST202|42883|does not exist|Could not find the function/i.test(error.message)) return { models: null }
      throw new Error(`The store's AI models could not be read: ${error.message}`)
    }
    return { models: Array.isArray(data) && data.length ? (data as string[]) : null }
  })
  return kept.models
}

async function loadGemini(admin: SupabaseClient, model: string, allowed: string[] | null = null): Promise<GeminiCtx | null> {
  // A read that failed is an error, not "no key" (11 Dec 2026: while the database was stalled, every comment said "No AI
  // model key is saved", though the key was there).
  const { data: row, error: settingsError } = await admin.from('platform_settings').select('value').eq('key', 'ai_assistant').maybeSingle()
  if (settingsError) throw new Error(`The AI model's settings could not be read: ${settingsError.message}`)
  const saved = savedProviders(row?.value)
  const keys: Partial<Record<AiProvider, string>> = {}
  // The keys of the rows this store may use (its own models may be switched off for the other stores).
  const usable = [...new Set(storeRows(saved, allowed).filter((p) => p.on).map((p) => p.id))]
  await Promise.all(usable.map(async (id) => {
    const { data, error } = await admin.rpc('platform_secret_get', { p_key: PROVIDERS[id].secret })
    if (error) throw new Error(`The AI model's key could not be read: ${error.message}`)
    const key = (data as { api_key?: string } | null)?.api_key
    if (key) keys[id] = key
  }))
  // Before the list: the one provider's model as the settings show it.
  if (saved.length === 1 && !saved[0].model && model) saved[0] = { ...saved[0], model }
  const chain = providerChain(saved, keys, allowed)
  if (!chain.length) return null
  const [head, ...fallbacks] = chain
  return { ...head, fallbacks }
}

const NO_KEY = 'No AI model key is saved (Super Admin → Integrations → AI model)'

function channelToken(admin: SupabaseClient, channelId: string): Promise<string> {
  return remember(`token:${channelId}`, async () => {
    const { data } = await admin.rpc('integration_secret_get', { p_key: inboxChannelKey(channelId) })
    return (data as { access_token?: string } | null)?.access_token ?? ''
  })
}

/**
 * The product search: the AI Product Map's groups first (a customer's words for a kind of product), then the catalog
 * search; only the catalog search before the map's SQL is installed.
 */
export async function searchCatalog(client: SupabaseClient, q: string, limit: number): Promise<CatalogHit[]> {
  try {
    return await rpc<CatalogHit[]>(client, 'ai_product_search', { p_query: q, p_limit: limit })
  } catch (e) {
    if (!/ai_product_search|PGRST202|42883|does not exist|Could not find the function/i.test(e instanceof Error ? e.message : String(e))) throw e
    return rpc<CatalogHit[]>(client, 'ai_catalog_search', { p_query: q, p_limit: limit })
  }
}

/** The tools on the real database, as the service, for one conversation. */
export function liveEnv(admin: SupabaseClient, conversationId: string, graph: InboxGraph | null): ToolEnv {
  return {
    preview: false,
    searchProducts: (q, limit) => searchCatalog(admin, q, limit),
    product: (id) => rpc<ProductDetail | null>(admin, 'ai_product', { p_product_id: id }),
    products: (ids) => productDetails(admin, ids),
    catalogBrief: () => rpc<BriefItem[]>(admin, 'ai_catalog_brief', { p_limit: 1500 }),
    quote: (items, district, area, phone, coupon) => rpc<Quote>(admin, 'ai_quote', { p_items: items, p_district: district, p_area: area, p_phone: phone, p_coupon: coupon ?? null }),
    findOrders: (num, phone) => rpc<FindResult>(admin, 'ai_find_orders', { p_conversation: conversationId, p_order_number: num, p_phone: phone }),
    placeOrder: (p) => rpc<PlaceResult>(admin, 'ai_place_order', { p_conversation: conversationId, p_pending_id: p.id }),
    applyChange: (p) => rpc<OrderJson>(admin, 'ai_apply_order_change', { p_conversation: conversationId, p_pending_id: p.id }),
    addNote: (orderId, note) => rpc<OrderJson>(admin, 'ai_add_order_note', { p_conversation: conversationId, p_order_id: orderId, p_note: note }),
    cancelOrder: (orderId, words) => rpc<OrderJson>(admin, 'ai_cancel_order', { p_conversation: conversationId, p_order: orderId, p_words: words }),
    createTicket: async (kind, summary, orderNumber, details) => {
      const base = { p_conversation: conversationId, p_kind: kind, p_summary: summary, p_order_number: orderNumber }
      if (!details) return rpc<TicketResult>(admin, 'ai_create_ticket', base)
      // With the details (SQL 70); a database without them opens the ticket as before.
      return rpc<TicketResult>(admin, 'ai_create_ticket', { ...base, p_details: details }).catch((e) => {
        if (MISSING_FUNCTION.test(String((e as Error).message ?? e))) return rpc<TicketResult>(admin, 'ai_create_ticket', base)
        throw e
      })
    },
    ticketRules: () => rpc<TicketRules | null>(admin, 'ai_ticket_rules', {}),
    image: (url) => productImage(url),
    customerMedia: (m) => customerMedia(m, graph),
    linkedPhotos: (ids) => linkedPhotos(admin, ids),
    variantImages: (id) => variantImages(admin, id),
    slots: (service, day) => rpc<DaySlots>(admin, 'ai_service_slots', { p_service: service, p_day: day }),
    book: (service, local, name, phone, note) => rpc<BookResult>(admin, 'ai_book', { p_conversation: conversationId, p_service: service, p_local: local, p_name: name, p_phone: phone, p_note: note }),
    bookings: () => rpc<BookingJson[]>(admin, 'ai_bookings_for', { p_conversation: conversationId }),
    changeBooking: (id, action, local, reason) => rpc<BookResult>(admin, 'ai_booking_change', { p_conversation: conversationId, p_booking: id, p_action: action, p_local: local, p_reason: reason }),
  }
}

const MISSING_FUNCTION = /PGRST202|42883|does not exist|Could not find the function/i

/**
 * Several products' details in one request (each is a request of its own otherwise, and one server call may make only
 * so many). Before the SQL for it is installed: one by one for the first few, none for the rest (they still go, with
 * what the search knows of them).
 */
export async function productDetails(client: SupabaseClient, ids: string[]): Promise<Array<ProductDetail | null>> {
  if (!ids.length) return []
  try {
    const list = await rpc<Array<ProductDetail | null>>(client, 'ai_products', { p_product_ids: ids })
    return ids.map((_, i) => (Array.isArray(list) ? list[i] ?? null : null))
  } catch (e) {
    if (!MISSING_FUNCTION.test(e instanceof Error ? e.message : String(e))) throw e
    return Promise.all(ids.map((id, i) => (i < 4 ? rpc<ProductDetail | null>(client, 'ai_product', { p_product_id: id }).catch(() => null) : null)))
  }
}

/** Customers' photos linked to products (Train AI); none before SQL 8 is installed. */
async function linkedPhotos(client: SupabaseClient, ids: string[]): Promise<Array<{ product_id: string; mime: string; data: string }>> {
  if (!ids.length) return []
  return rpc<Array<{ product_id: string; mime: string; data: string }>>(client, 'ai_photo_links_for', { p_product_ids: ids }).catch(() => [])
}

/**
 * Each variant's own photo for a product ({variant_id: url}). Before the SQL for it is installed nothing is known:
 * it throws, and the product's main photo goes under the product's own name.
 */
export async function variantImages(client: SupabaseClient, productId: string): Promise<Record<string, string>> {
  const out = await rpc<Record<string, string> | null>(client, 'ai_variant_images', { p_product_id: productId })
  return out && typeof out === 'object' ? out : {}
}

/** The button on a product card. */
const VIEW: Record<string, string> = { BN: 'দেখুন', BANGLISH: 'Dekhun', EN: 'View' }

interface SendCtx {
  kind: 'MESSAGE' | 'COMMENT'; thread_key: string; last_customer_message_at: string | null
  channel: { id: string; platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP' | 'WEB'; external_id: string; page_id: string | null; status: string }
}

/**
 * One server call sends a few products with their photos, and the ones left go in the next calls: a call must end
 * within about 30 seconds and may make only so many outgoing requests (50 on Cloudflare's free plan), and one product
 * takes seven (its photo fetched, uploaded and sent, its words sent, both recorded, and the database told it went).
 * The ones left wait in the database (ai_conversations.unsent): each call takes only the few it sends and ticks each
 * off as it goes, so a call that dies loses nothing, and when the customer writes again the ones still waiting are
 * not sent any more (the new answer knows they were not shown).
 */
export const FIRST_BATCH = 3
export const NEXT_BATCH = 5
const CALLS_PER_PRODUCT = 7
const CALL_LIMIT = 50
/** What the end of a call still needs (the answer saved, the rest handed on). */
const CALLS_RESERVED = 5
/** How many products this call can still send, at most `max`. */
export const roomFor = (max: number) => Math.max(0, Math.min(max, Math.floor((CALL_LIMIT - CALLS_RESERVED - callsMade()) / CALLS_PER_PRODUCT)))

/**
 * The part of an answer that did not fit in one server call: the products still to send, and the words after them.
 * `at` names the answer it belongs to (a newer answer's rest takes its place).
 */
export interface Unsent { cards: CardInput[]; after: string[]; lang: string; at: string }
/**
 * What one call takes of it (ai_unsent_take): the next few products, and how many still wait after them. `tries`: how
 * many calls in a row before this one took products and could send none.
 */
interface Taken { cards: CardInput[]; left: number; lang: string; at: string; tries?: number }

type Target = { platform: SendCtx['channel']['platform']; account_id: string; page_id: string | null; kind: 'MESSAGE'; to: string; inside_window: boolean }

/**
 * A reply that could not be sent (the answer itself was made): Meta refused it, or did not say whether it arrived.
 * The message is the failure in words with Meta's own numbers (HTTP status, code, subcode, trace id).
 */
export class SendError extends Error {
  constructor(readonly failure: SendFailure, message: string) {
    super(message)
  }
}
const asSendError = (e: unknown) => (e instanceof SendError ? e : new SendError(sendFailure(e), failureText(e)))

/** What a failed try was: the AI model, sending through Meta, or a send Meta did not confirm (ai_finish's `kind`). */
const KIND_LABEL = { AI_FAILED: 'AI generation failed', SEND_FAILED: 'Meta send failed', UNCONFIRMED: 'Delivery unconfirmed' } as const
/** What a store reads when the AI model could not answer: never the provider, the model or its error (the owner, 18 Dec
 *  2026: "don't show that Anthropic failed"). Super Admin reads the real error on the run (ai_runs.error). */
export const AI_FAILED_FOR_STORE = 'AI generation failed: the AI could not answer this time. It tries again by itself; after three tries the chat is yours.'

/*
 * Error #17765 (12 Dec 2026): Meta put Sonar's Page on hold (code 10, subcode 1893063) about an hour after each of two
 * bursts to one customer, 30 and then 46 messages in 15 minutes (each product went as its photo, then its words).
 * Several products go as carousels on Messenger and Instagram (up to 10 in one message), or one by one (the store
 * chooses, AI Controls → Showing products). The 15-messages-in-15-minutes safety limit after a hold was taken out at the
 * owner's word on 14 Dec 2026 (the Page had no hold since 12 Dec). While Meta holds the Page, nothing is tried there for 20 minutes after its last refusal (Meta's holds
 * lasted about 15 to 20 minutes); the chat stays with the assistant, which tries again by itself then (waitOutHold).
 */
/** After Meta refused because the Page is on hold, nothing is tried there for this long; then the assistant tries again by itself. */
export const HOLD_PAUSE_MS = 20 * 60_000
/** On a Page Meta held in the last LIMIT_AFTER_HOLD_MS: at most this many assistant messages to one customer in LIMIT_WINDOW_MS. */
export const SEND_LIMIT = 15
export const LIMIT_WINDOW_MS = 15 * 60_000
/** The safety limit is on for this long after Meta last held a Page (the owner, 14 Dec 2026: only after a hold; 20 days was too long). */
export const LIMIT_AFTER_HOLD_MS = 3 * 24 * 60 * 60_000
/** Smart: this many products each as its photo then its words, the rest in one carousel. */
export const SMART_FIRST = 3

/**
 * Meta holds the Page: the chat stays with the assistant, which tries again by itself HOLD_PAUSE_MS after Meta's last
 * refusal (the owner, 12 Dec 2026: "the reply will not go to human, that will be AI managing"). The customer's messages
 * stay unanswered for it, and the next answer begins with a sorry for the wait (memory.held). Nothing goes to the team,
 * unless the hold outlasts Meta's 24 hours to reply ('ENDED': the chat then waits in Unreplied). 'MISSING': before
 * SQL 26 is run, the chat is handed to the team as before.
 */
async function waitOutHold(deps: LiveDeps, conversationId: string, lease: string | null | undefined,
  p: { until: number; error: string; ms: number; model?: string; steps: unknown[] }): Promise<'WAITING' | 'ENDED' | 'MISSING'> {
  const at = new Date(p.until).toISOString()
  try {
    const r = await rpc<{ waiting?: boolean; ended?: boolean } | null>(deps.admin, 'ai_hold_wait', { p_conversation: conversationId, p_lease: lease ?? null,
      p: { until: at, error: p.error.slice(0, 500), ms: p.ms, model: p.model ?? null,
        steps: [...p.steps, { tool: 'hold', note: `Meta has this Page on hold: nothing was sent. The assistant keeps this chat and tries again by itself at ${at} (${HOLD_PAUSE_MS / 60_000} minutes after Meta's last refusal)` }].slice(0, 30) } })
    return r?.waiting ? 'WAITING' : r?.ended ? 'ENDED' : 'MISSING'
  } catch {
    return 'MISSING'
  }
}

/** How this store sends several products; none saved: a carousel and the limit. */
export const productSend = (c: Pick<AiContext, 'settings'>): ProductSend => {
  const s = c.settings.products?.send
  return s === 'CAROUSEL' || s === 'ONE_BY_ONE' || s === 'SMART' ? s : 'CAROUSEL_LIMIT'
}

/**
 * Meta refused for a reason that is the store's Page, connection or customer (on hold, signed out, a permission, the 24
 * hours, a customer who blocked the Page). Not a fault in Fullfilio: the store sees it beside the channel and the chat
 * waits in Unreplied, so it is not written to the error log (logged, every customer message during a hold opened the
 * Error Tracker again, whatever its level).
 */
export const storeSideRefusal = (e: unknown) => e instanceof SendError && ['RESTRICTED', 'TOKEN', 'PERMISSION', 'WINDOW', 'UNREACHABLE'].includes(e.failure.kind)

/** When Meta last refused because the Page is on hold, while that is less than HOLD_PAUSE_MS ago; else null. */
export function heldSince(row: { status?: string | null; status_error?: string | null; updated_at?: string | null } | null | undefined, now = Date.now()): string | null {
  if (!row || row.status !== 'FAILED' || !row.updated_at || !String(row.status_error ?? '').startsWith(PAGE_ON_HOLD)) return null
  const at = Date.parse(row.updated_at)
  return Number.isFinite(at) && now - at < HOLD_PAUSE_MS ? row.updated_at : null
}

/** Whether the safety limit applies to this Page: Meta held it in the last 3 days. Unknown (before SQL 27): no limit. */
export function limitedPage(row: { last_hold_at?: string | null } | null | undefined, now = Date.now()): boolean {
  const at = row?.last_hold_at ? Date.parse(row.last_hold_at) : NaN
  return Number.isFinite(at) && now - at < LIMIT_AFTER_HOLD_MS
}

/** How many messages the assistant (or an automation) sent this customer in the last LIMIT_WINDOW_MS. */
async function recentSent(deps: LiveDeps, conversationId: string): Promise<number> {
  try {
    const since = new Date(Date.now() - LIMIT_WINDOW_MS).toISOString()
    const { count, error } = await deps.admin.from('inbox_messages').select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId).eq('direction', 'OUT').not('auto_kind', 'is', null).is('error', null).gte('created_at', since)
    return error ? 0 : count ?? 0
  } catch {
    return 0
  }
}

async function sendTarget(deps: LiveDeps, conversationId: string): Promise<{ ctx: SendCtx; target: Target }> {
  const ctx = await rpc<SendCtx>(deps.admin, 'inbox_send_context', { p_conversation: conversationId })
  // Meta's 24-hour rule; the website chat has none.
  const inside = ctx.channel.platform === 'WEB' || insideReplyWindow(ctx.last_customer_message_at)
  if (!inside) throw new SendError({ kind: 'WINDOW', final: true, action: null }, 'More than 24 hours since the customer wrote: Meta does not allow an automatic reply')
  return { ctx, target: { platform: ctx.channel.platform, account_id: ctx.channel.external_id, page_id: ctx.channel.page_id, kind: 'MESSAGE', to: ctx.thread_key, inside_window: inside } }
}

/**
 * What Meta's refusal means for the channel, beside it under Messaging → Channels (what the owner does about it); a
 * send that works again clears it. Only refusals that are about the Page or its connection, not about one customer.
 */
async function noteChannel(deps: LiveDeps, channel: { id: string; status: string }, failure: SendFailure | null): Promise<void> {
  if (failure) {
    if (!failure.action) return
    const facts = [failure.status ? `HTTP ${failure.status}` : '', failure.code !== undefined ? `code ${failure.code}` : '', failure.subcode !== undefined ? `subcode ${failure.subcode}` : '', failure.trace ? `trace ${failure.trace}` : ''].filter(Boolean).join(', ')
    await rpc(deps.admin, 'inbox_channel_status', { p_id: channel.id, p_status: 'FAILED', p_error: `${failure.action}${facts ? ` [${facts}]` : ''}`.slice(0, 500) }).catch(() => undefined)
  } else if (channel.status === 'FAILED') {
    await rpc(deps.admin, 'inbox_channel_status', { p_id: channel.id, p_status: 'OK', p_error: null }).catch(() => undefined)
  }
}

/**
 * This answer did something that must be told to the customer, whatever they wrote meanwhile: an order placed, changed
 * or cancelled, a ticket, a pre-order, a payment proof, a booking, a hand-over or spam.
 */
export function acted(turn: Pick<TurnResult, 'state' | 'handoff'>): boolean {
  const st = turn.state as TurnResult['state'] & { changed?: unknown; booked?: unknown }
  return Boolean(turn.handoff || st.orderId || st.placed || st.cancelled || st.changed || st.booked || st.ticket || st.handover
    || st.preorder || st.payment || st.spam)
}

/** Asked before a reply goes, and before each product photo (none before the SQL for it is installed: then it may go). */
type MaySend = () => Promise<{ ok: boolean; newer: boolean }>
const maySendFor = (deps: LiveDeps, conversationId: string, lease: string | undefined, lastCustomerAt: string | undefined): MaySend => () =>
  rpc<{ ok?: boolean; newer?: boolean } | null>(deps.admin, 'ai_may_send', { p_conversation: conversationId, p_lease: lease ?? null, p_last_customer_at: lastCustomerAt ?? null })
    .then((r) => ({ ok: r?.ok !== false, newer: r?.newer === true }), () => ({ ok: true, newer: false }))

/**
 * Records one message the assistant sent. When Meta's own echo of it got here first, the row is there already,
 * without the assistant's name or the product its photo shows: it gets them, so the inbox shows who answered and a
 * customer who replies "ata" to the photo is understood.
 */
async function record(deps: LiveDeps, conversationId: string, autoKind: string, m: { body: string; external_id?: string | null; attachments?: unknown[]; error?: string }): Promise<void> {
  const out = await rpc<{ message_id?: string | null } | null>(deps.admin, 'inbox_record_outgoing', {
    p: { conversation_id: conversationId, body: m.body, auto_kind: autoKind, ...(m.error ? { error: m.error } : { external_id: m.external_id ?? null, attachments: m.attachments ?? [] }) }, p_actor: null })
  if (!m.error && m.external_id && out && !out.message_id) {
    await deps.admin.from('inbox_messages').update({ auto_kind: autoKind, sender_name: 'AI assistant', ...(m.attachments?.length ? { attachments: m.attachments } : {}) })
      .eq('conversation_id', conversationId).eq('external_id', m.external_id).is('auto_kind', null).then(() => undefined, () => undefined)
  }
}

/** Products one by one (photo, name, price, main feature, the page to open), each message recorded as it goes. */
async function sendProducts(deps: LiveDeps, conversationId: string, graph: InboxGraph, target: Target, cards: CardInput[], lang: string, autoKind: string,
  opts: { deadline?: number; max: number; next?: () => Promise<boolean>; steps?: { push(step: { tool: string; note: string }): unknown } }): Promise<{ sent: number; rest: CardInput[]; stopped: boolean }> {
  // Why a photo did not go as a photo, in the words of the step that failed (the photo server, Meta's code and words,
  // the time it took): in the answer's Activity and in the error log, so the cause is never lost again (14 Dec 2026:
  // every step swallowed its error and nobody could say why the photos failed).
  const issues: string[] = []
  const report = () => {
    if (!issues.length) return
    const note = `Product photos: ${issues.slice(0, 12).join('; ')}`.slice(0, 1500)
    opts.steps?.push({ tool: 'delivery', note })
    void logEvent({ level: 'WARN', category: 'META', source: 'ai-photos', merchantId: deps.merchantId, message: note,
      context: { platform: target.platform, products: cards.length } })
  }
  try {
    const out = await sendCardsBatch(graph, target, cards, VIEW[lang] ?? VIEW.EN, { deadline: opts.deadline, max: opts.max, next: opts.next,
      onSent: (r: SentCard) => record(deps, conversationId, autoKind, r), onIssue: (why) => { issues.push(why) } })
    report()
    return { sent: out.sent.length, rest: out.rest, stopped: !!out.stopped }
  } catch (e) {
    report()
    const body = cards.map((c) => `• ${c.title}: ${c.subtitle}`).join('\n')
    const failed = asSendError(e)
    await record(deps, conversationId, autoKind, { body, error: failed.message.slice(0, 480) }).catch(() => undefined)
    throw failed
  }
}

/**
 * Sends the answer in the customer's thread, each message recorded as the assistant's (failed ones too). An answer
 * that hands the chat to the team is recorded as the handoff (AI_HANDOFF): the customer still waits for a person.
 * Of its products, as many go as this call has room and time for (photos stop at `deadline`); the ones left come back
 * in `rest`, with the words that follow them.
 */
async function sendAll(deps: LiveDeps, conversationId: string, graph: InboxGraph, turn: TurnResult, deadline?: number, maySend?: MaySend,
  ready?: Promise<{ ctx: SendCtx; target: Target }>, style: ProductSend = 'CAROUSEL_LIMIT', checked?: { ok: boolean; newer: boolean }, limited = false): Promise<{ sent: number; rest: Unsent | null; cancelled?: 'TAKEN_OVER' | 'CUSTOMER_WROTE' }> {
  // Where to send (read while the AI model was answering) and whether it may still go, side by side (asked once: a
  // check made just before is used).
  const [{ ctx, target }, allowed] = await Promise.all([ready ?? sendTarget(deps, conversationId), checked ? Promise.resolve(checked) : maySend ? maySend() : Promise.resolve({ ok: true, newer: false })])
  // A person took the chat over while the answer was being made: nothing of it is sent.
  if (!allowed.ok) return { sent: 0, rest: null, cancelled: 'TAKEN_OVER' }
  let sent = 0
  let rest: Unsent | null = null
  let cleared = false
  /** The first message Meta took: a refusal noted beside the channel before is over. */
  const worked = async () => {
    if (cleared) return
    cleared = true
    await noteChannel(deps, ctx.channel, null)
  }
  const autoKind = turn.handoff ? 'AI_HANDOFF' : 'AI'
  /** Messages of products sent and recorded (a failure recorded too, then thrown). */
  const sendRecorded = async (cards: CardInput[], go: () => Promise<SentCard[]>): Promise<number> => {
    try {
      const rs = await go()
      for (const r of rs) await record(deps, conversationId, autoKind, r)
      if (rs.length) await worked()
      return rs.length
    } catch (e) {
      const failed = asSendError(e)
      await record(deps, conversationId, autoKind, { body: cards.map((c) => `• ${c.title}: ${c.subtitle}`).join('\n'), error: failed.message.slice(0, 480) }).catch(() => undefined)
      throw failed
    }
  }
  /** Sent to this customer in the last 15 minutes before this answer (read once, only on a held Page). */
  let before: number | null = null
  for (const o of turn.outgoing) {
    // After products left for the next call, the words that follow them wait too (the question which one to order).
    if (rest) {
      if (o.kind === 'text') rest.after.push(o.text)
      continue
    }
    if (o.kind === 'cards') {
      const cards = o.cards.map((c) => ({ product_id: c.product_id, title: c.title, subtitle: c.subtitle, feature: c.feature ?? null, image_url: c.image_url, url: c.url }))
      // Before the photos, and after each: the customer wrote again (a correction: "gold na, silver") or a person took
      // the chat over. Then the ones not sent yet are not sent, nor the words after them; the new message is answered.
      const state = maySend ? await maySend() : { ok: true, newer: false }
      if (!state.ok || state.newer) return { sent, rest: null, cancelled: state.ok ? 'CUSTOMER_WROTE' : 'TAKEN_OVER' }
      const view = VIEW[turn.lang] ?? VIEW.EN
      const onMeta = target.platform === 'FACEBOOK' || target.platform === 'INSTAGRAM'
      // Two or more on Messenger or Instagram, as the store chose (AI Controls → Showing products): Carousel, up to 10
      // products in one message; Smart, the first SMART_FIRST each as its photo then its words and the rest in one
      // carousel; One by one, every one as its photo then its words. On a Page Meta held in the last 3 days (the owner,
      // 14 Dec 2026: "if hold, limits apply", other Pages send normally) at most SEND_LIMIT assistant messages reach one
      // customer in 15 minutes: what fits goes as chosen and the rest in one carousel with photos, never a line saying
      // more are there with no photo sent.
      if (onMeta && cards.length > 1) {
        let first = style === 'ONE_BY_ONE' ? cards.length : style === 'SMART' ? SMART_FIRST : 0
        if (limited) {
          before ??= await recentSent(deps, conversationId)
          // One message is kept for the carousel of the rest.
          const fit = Math.max(0, Math.floor((SEND_LIMIT - before - sent - 1) / 2))
          if (fit < first) turn.state.steps.push({ tool: 'delivery', note: `Safety limit (Meta held this Page in the last 3 days): ${before + sent} messages to this customer in the last 15 minutes, so ${Math.min(fit, cards.length)} of the ${cards.length} products went one by one and the rest in one carousel with their photos` })
          first = Math.min(first, fit)
        }
        if (first === 0) {
          sent += await sendRecorded(cards, () => sendCarousel(graph, target, cards, view))
          continue
        }
        if (style === 'SMART' || first < cards.length) {
          const now = cards.slice(0, first)
          const r = await sendProducts(deps, conversationId, graph, target, now, turn.lang, autoKind, { deadline, max: roomFor(now.length), steps: turn.state.steps,
            next: maySend ? () => maySend().then((x) => x.ok && !x.newer) : undefined })
          sent += r.sent
          if (r.sent) await worked()
          if (r.stopped) return { sent, rest: null, cancelled: 'CUSTOMER_WROTE' }
          // The rest, with any this call had no time for, in one carousel now: every product reaches the customer
          // with its photo before the question which one to order.
          const others = [...r.rest, ...cards.slice(first)]
          if (others.length) {
            const again = maySend ? await maySend() : { ok: true, newer: false }
            if (!again.ok || again.newer) return { sent, rest: null, cancelled: again.ok ? 'CUSTOMER_WROTE' : 'TAKEN_OVER' }
            sent += await sendRecorded(others, () => sendCarousel(graph, target, others, view))
          }
          continue
        }
      }
      // One by one, each as its photo and then its words, every one of them (the owner, 13 Dec 2026: One by one is never
      // a carousel and never a list of names). What does not fit in this call (its time, its requests) goes in the next
      // calls, one by one too (ai_conversations.unsent), and the words after them wait with them.
      const r = await sendProducts(deps, conversationId, graph, target, cards, turn.lang, autoKind, { deadline, max: roomFor(FIRST_BATCH), steps: turn.state.steps,
        next: maySend ? () => maySend().then((x) => x.ok && !x.newer) : undefined })
      sent += r.sent
      if (r.sent) await worked()
      if (r.stopped) return { sent, rest: null, cancelled: 'CUSTOMER_WROTE' }
      if (r.rest.length) rest = { cards: r.rest, after: [], lang: turn.lang, at: new Date().toISOString() }
      continue
    }
    const body = o.kind === 'text' ? o.text : o.caption ?? ''
    try {
      const r = await sendMessage(graph, target, o.kind === 'text' ? { text: o.text } : { image_url: o.url, text: o.caption })
      await record(deps, conversationId, autoKind, { body, external_id: r.external_id, attachments: r.attachments })
      sent++
      await worked()
    } catch (e) {
      const failed = asSendError(e)
      await record(deps, conversationId, autoKind, { body, error: failed.message.slice(0, 480) }).catch(() => undefined)
      // A photo that could not go is not worth the whole answer.
      if (o.kind === 'text') throw failed
    }
  }
  return { sent, rest }
}

/** What is left of an answer, in one message as text and then the words after it (when it cannot go in a later call). */
async function sendRestAsText(deps: LiveDeps, conversationId: string, graph: InboxGraph, target: Target, rest: Unsent, turn: TurnResult): Promise<number> {
  let sent = 0
  // Each as its photo and its words, as many as this call still has room for; the others are offered ("Aro 3 ta ache.
  // Dekhte chaile bolun.") and count as not shown. Never a carousel or a list of names (the owner, 13 Dec 2026).
  const r = await sendProducts(deps, conversationId, graph, target, rest.cards, rest.lang, 'AI', { max: roomFor(rest.cards.length), steps: turn.state.steps })
  sent += r.sent
  const after = [...rest.after]
  if (r.rest.length) {
    turn.state.memory = notShown(turn.state.memory, r.rest.map((c) => c.product_id ?? '').filter(Boolean))
    after.unshift(leftText(r.rest.length, rest.lang as Lang))
  }
  for (const text of after) {
    const m = await sendMessage(graph, target, { text })
    await record(deps, conversationId, 'AI', { body: text, external_id: m.external_id, attachments: m.attachments })
    sent++
  }
  return sent
}

/**
 * The next products of an answer that did not fit in one server call: this call takes a few (ai_unsent_take), sends
 * them one by one, telling the database after each (ai_unsent_next), and asks for the next call at once (ai_kick: the
 * database calls the server back); without that it carries on here while there is time and room, and the scheduled
 * run picks up what is left. What it took and did not send in time waits again (the next call's take puts it first).
 * After the last product, the words that follow them (ai_unsent_finish), once. It stops at once when the customer
 * writes again or a person takes the chat over: the new answer knows which products were not shown.
 */
export async function continueConversation(deps: LiveDeps, conversationId: string, opts: { deadline: number }): Promise<{ sent: number; left: number; skipped?: string }> {
  let sent = 0
  // A call that has made its requests already (the scheduled run, after other stores) leaves it for the next one.
  if (roomFor(1) < 1) return { sent, left: 0, skipped: 'This call has no requests left' }
  // Where to send comes first: nothing is taken that cannot be sent.
  const { ctx, target } = await sendTarget(deps, conversationId)
  const token = ctx.channel.platform === 'WEB' ? 'website-chat' : await channelToken(deps.admin, ctx.channel.id)
  if (!token) throw new Error('The channel is disconnected')
  const graph = new InboxGraph(token, deps.appSecret)
  for (let hop = 0; hop < 10; hop++) {
    const part = await rpc<Taken | null>(deps.admin, 'ai_unsent_take', { p_conversation: conversationId, p_max: roomFor(NEXT_BATCH) })
    if (!part || !Array.isArray(part.cards)) return { sent, left: 0 }
    let left = Number(part.left) || 0
    // The call before this one could not send the first product: it goes without its photo this time (its name, price
    // and link as words). The database leaves it out after that, and drops the rest when nothing goes at all.
    if (part.cards.length && (part.tries === 1 || part.tries === 3)) part.cards[0] = { ...part.cards[0], image_url: null }
    if (part.cards.length) {
      const out = await sendProducts(deps, conversationId, graph, target, part.cards, part.lang, 'AI', { deadline: opts.deadline - 4_000, max: part.cards.length,
        // One product went: the database ticks it off and says whether the next may go.
        next: () => rpc<boolean>(deps.admin, 'ai_unsent_next', { p_conversation: conversationId, p_at: part.at }).then((v) => v === true, () => false) })
        .catch(async (e) => {
          // Meta refused the Page (or did not answer): the products still waiting are not tried again and again.
          // The chat waits for a person, with Meta's reason; the refusal shows beside the channel.
          const failed = asSendError(e)
          if (failed.failure.final) {
            await rpc(deps.admin, 'ai_unsent_stop', { p_conversation: conversationId, p_at: part.at }).catch(() => undefined)
            await noteChannel(deps, ctx.channel, failed.failure)
            // A Page on hold: the answer itself went; the chat stays with the assistant (the owner, 12 Dec 2026), which
            // answers the customer's next message once the hold is over.
            if (failed.failure.kind !== 'RESTRICTED') {
              await rpc(deps.admin, 'ai_handover', { p_conversation: conversationId,
                p_reason: `${KIND_LABEL[failed.failure.kind === 'UNCONFIRMED' ? 'UNCONFIRMED' : 'SEND_FAILED']}: ${failed.message.slice(0, 240)}` }).catch(() => undefined)
            }
          }
          throw failed
        })
      sent += out.sent
      // The customer wrote again, or a person took the chat over: nothing more of this answer goes.
      if (out.stopped) return { sent, left: 0 }
      // Not sent in time: they wait again (the next call takes them first).
      left += out.rest.length
      if (left) {
        // A call that could send nothing does not ask for another (the scheduled run tries again).
        const kicked = out.sent > 0 && await rpc<boolean>(deps.admin, 'ai_kick', { p_conversation: conversationId }).then((v) => v === true, () => false)
        if (kicked || !out.sent || Date.now() > opts.deadline - 8_000 || roomFor(1) < 1) return { sent, left }
        continue
      }
    } else if (left) {
      // No room in this call for even one: the next call, or the scheduled run.
      return { sent, left }
    }
    // Every product has gone: the words after them, once.
    const after = await rpc<string[] | null>(deps.admin, 'ai_unsent_finish', { p_conversation: conversationId, p_at: part.at })
    for (const text of Array.isArray(after) ? after : []) {
      const r = await sendMessage(graph, target, { text })
      await record(deps, conversationId, 'AI', { body: text, external_id: r.external_id, attachments: r.attachments })
      sent++
    }
    return { sent, left: 0 }
  }
  return { sent, left: 0 }
}

export interface RunResult { status: string; replies: number; again?: boolean }

/**
 * Answers one conversation if it is due. `settleMs`: wait until the customer has not written for this long, so
 * messages sent one after another get one answer. Gives up starting new work at `deadline`.
 */
export async function answerConversation(deps: LiveDeps, conversationId: string, opts: { settleMs: number; deadline: number }): Promise<RunResult> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  let replies = 0
  for (let loop = 0; loop < 4; loop++) {
    const claim = await rpc<Claim>(deps.admin, 'ai_claim', { p_conversation: conversationId, p_settle_ms: opts.settleMs })
    if (claim.skip) {
      if ((claim.skip === 'SETTLING' || claim.skip === 'BUSY') && claim.retry_in_ms && Date.now() + claim.retry_in_ms + 15_000 < opts.deadline) {
        await sleep(claim.retry_in_ms + 100)
        continue
      }
      return { status: claim.skip, replies }
    }
    const context = claim.context!
    const started = Date.now()
    let turn: TurnResult | null = null
    // The model that made this answer, as Super Admin reads it (provider and model; a fallback when one stepped in).
    // Stores never see it.
    let served = context.platform.model
    // AI reply credits (only once Super Admin has turned charging on, and never for a store marked unlimited): with
    // none left the assistant does not answer. The chat waits for the team with the reason, so no customer is lost.
    // Before the SQL for credits is installed there is nothing to check.
    // Everything the answer needs before the AI model starts, read side by side (12 Dec 2026: one after another they took
    // about two seconds on the live database): the credits, the model's keys, products an earlier answer still had to
    // send, and the channel's token.
    const [credits, geminiRead, waitingRead, tokenRead, channelRow, holdRow] = await Promise.all([
      rpc<{ ok: boolean; charging?: boolean }>(deps.admin, 'ai_credit_gate', { p_conversation: conversationId }).catch(() => ({ ok: true })),
      geminiFor(deps.admin, context.platform.model, deps.fetch).then((g) => ({ g }), (error: unknown) => ({ error })),
      rpc<Pick<Unsent, 'cards' | 'at'> | null>(deps.admin, 'ai_unsent_peek', { p_conversation: conversationId }).catch(() => null),
      context.channel.platform === 'WEB' ? Promise.resolve('website-chat') : channelToken(deps.admin, context.channel.id).catch(() => ''),
      // A channel with a refusal noted beside it: whether Meta holds the Page (read only then).
      context.channel.status === 'FAILED'
        ? Promise.resolve(deps.admin.from('inbox_channels').select('status, status_error, updated_at').eq('id', context.channel.id).maybeSingle()).then((r) => r.data, () => null)
        : Promise.resolve(null),
      // When Meta last held this Page (SQL 27): the safety limit is on for 3 days after it.
      context.channel.platform === 'WEB' ? Promise.resolve(null)
        : Promise.resolve(deps.admin.from('inbox_channels').select('last_hold_at').eq('id', context.channel.id).maybeSingle()).then((r) => (r.error ? null : r.data), () => null),
    ])
    const setupMs = Date.now() - started
    if (!credits.ok) {
      const reason = 'AI reply credits ran out. Buy credits in AI Messaging → Credits, then press Let AI reply.'
      await rpc(deps.admin, 'ai_finish', { p_conversation: conversationId, p_lease: claim.lease,
        p: { status: 'FAILED', kind: 'AI_FAILED', final: true, error: 'No AI reply credits', ms: 0, model: context.platform.model, answered_until: claim.last_customer_at,
          steps: [{ tool: 'credits', note: 'No AI reply credits left: nothing was written or sent' }] } }).catch(() => undefined)
      await rpc(deps.admin, 'ai_handover', { p_conversation: conversationId, p_reason: reason }).catch(() => undefined)
      return { status: 'FAILED', replies }
    }
    // Meta holds the Page: no answer is made or sent until 20 minutes after its last refusal. Each try during a hold is
    // one more message Meta refuses. The chat stays with the assistant, which tries again by itself then.
    const held = heldSince(channelRow as Parameters<typeof heldSince>[0])
    if (held) {
      const until = Date.parse(held) + HOLD_PAUSE_MS
      const reason = `${PAGE_ON_HOLD} The assistant tries again by itself at ${new Date(until).toISOString()}, 20 minutes after Meta's last refusal (${held}).`
      const waited = await waitOutHold(deps, conversationId, claim.lease, { until, error: reason, ms: 0, model: context.platform.model, steps: [] })
      if (waited === 'WAITING') return { status: 'WAITING', replies }
      if (waited === 'MISSING') {
        await rpc(deps.admin, 'ai_finish', { p_conversation: conversationId, p_lease: claim.lease,
          p: { status: 'FAILED', kind: 'SEND_FAILED', final: true, error: reason.slice(0, 500), ms: 0, model: context.platform.model, answered_until: claim.last_customer_at,
            steps: [{ tool: 'delivery', note: 'Meta has this Page on hold: nothing was written or sent' }] } }).catch(() => undefined)
      }
      await rpc(deps.admin, 'ai_handover', { p_conversation: conversationId, p_reason: `${KIND_LABEL.SEND_FAILED}: ${reason}`.slice(0, 280) }).catch(() => undefined)
      return { status: 'FAILED', replies }
    }
    try {
      // The customer wrote again: products an earlier answer still had to send are not sent any more (no call takes
      // them while a message waits; none before the SQL for it is installed). The assistant is told they were not
      // shown, and shows them when still wanted. They are dropped once this answer has gone (below), so an answer that
      // fails and is tried again still knows.
      if ('error' in geminiRead) throw geminiRead.error
      const gemini = geminiRead.g
      const waiting = waitingRead
      if (waiting && Array.isArray(waiting.cards) && waiting.cards.length) {
        context.state.memory = notShown(context.state.memory ?? {}, waiting.cards.map((c) => c.product_id ?? '').filter(Boolean))
      }
      if (!gemini) throw new GeminiError(NO_KEY, 0, false)
      served = `${gemini.provider ?? 'GEMINI'} ${gemini.model}`
      // The website chat has no token: its messages stay here.
      const token = tokenRead
      if (!token) throw new Error('The channel is disconnected')
      const graph = new InboxGraph(token, deps.appSecret)
      // Where the reply goes, read while the AI model answers (a refusal, such as Meta's 24 hours, comes out when sending).
      const ready = sendTarget(deps, conversationId)
      ready.catch(() => undefined)
      turn = await runTurn(context, { env: liveEnv(deps.admin, conversationId, graph), gemini, deadline: opts.deadline - 8_000 })
      if (turn.model) served = turn.model
      const answeredMs = Date.now() - started
      for (const t of turn.transcripts) await rpc(deps.admin, 'ai_save_transcript', { p_message: t.message_id, p_text: t.text }).catch(() => undefined)
      const maySend = maySendFor(deps, conversationId, claim.lease, claim.last_customer_at)
      // The customer wrote again while this answer was being made ("Yee", "Yes", "Same", "E thakbe" one after another;
      // the owner's live chat, 12 Dec 2026: two identical answers). An answer that did nothing yet is not sent: the next
      // one answers all their messages together. One that placed, cancelled or changed something is always said.
      let checked: { ok: boolean; newer: boolean } | undefined
      if (turn.outgoing.length && !acted(turn)) {
        const now = checked = await maySend()
        if (now.ok && now.newer) {
          const finish = await rpc<{ again?: boolean }>(deps.admin, 'ai_finish', { p_conversation: conversationId, p_lease: claim.lease,
            p: { status: 'SKIPPED', model: served, ms: Date.now() - started, input_tokens: turn.usage.input, output_tokens: turn.usage.output,
              steps: [...turn.state.steps, { tool: 'delivery', note: 'The customer wrote again before this answer went: nothing was sent, and the next answer replies to all their messages together' }].slice(0, 30) } })
          if (finish.again && Date.now() + 20_000 < opts.deadline) continue
          return { status: 'SKIPPED', replies, again: !!finish.again }
        }
      }
      // Photos stop 4 s before the deadline, leaving time for saving the answer and handing on what is left.
      const out: Awaited<ReturnType<typeof sendAll>> = turn.outgoing.length
        ? await sendAll(deps, conversationId, graph, turn, opts.deadline - 4_000, maySend, ready, productSend(context), checked, limitedPage(holdRow))
        : { sent: 0, rest: null }
      // Where this answer's time went, for Activity (the trace step).
      turn.timing = { ...(turn.timing ?? { model_ms: [], turn_ms: 0 }), setup_ms: setupMs, answered_ms: answeredMs, sent_ms: Date.now() - started }
      if (out.cancelled) {
        turn.state.steps.push({ tool: 'delivery', note: out.cancelled === 'TAKEN_OVER' ? 'A person took the chat over while the answer was being made: nothing more was sent'
          : 'The customer wrote again before the photos went: they were not sent, and the new message is answered' })
        // Products that were not sent were not shown.
        if (out.cancelled === 'CUSTOMER_WROTE') turn.state.memory = { ...turn.state.memory, browse: context.state.memory?.browse }
      }
      let sent = out.sent
      // Products that did not fit in this call wait for the next one (saved here, sent there). Before the SQL for it
      // is installed they go now, in one message as text.
      let later = false
      if (out.rest) {
        later = await rpc(deps.admin, 'ai_unsent_save', { p_conversation: conversationId, p_unsent: out.rest }).then(() => true, () => false)
        if (!later) sent += await sendRestAsText(deps, conversationId, graph, (await sendTarget(deps, conversationId)).target, out.rest, turn)
      }
      // What the earlier answer still had to send is over (this answer's own rest took its place when it has one).
      if (waiting && !later) await rpc(deps.admin, 'ai_unsent_stop', { p_conversation: conversationId, p_at: waiting.at }).catch(() => undefined)
      replies += sent
      // One delivered answer, one credit (however many messages or photos it took). The lease names the answer, so a
      // retry or a repeated webhook is never charged twice; nothing delivered, nothing charged.
      if (sent > 0 && claim.lease) await rpc(deps.admin, 'ai_credit_charge', { p_conversation: conversationId, p_key: claim.lease }).catch(() => undefined)
      const pending: Pending | null = turn.state.pending
        ? { ...turn.state.pending, presented_at: turn.state.pending.presented_at ?? (sent ? new Date().toISOString() : null) }
        : null
      // A customer's photo it could not match: marked in the chat, so the team can train it (nothing before its SQL is installed).
      if (turn.state.unknownPhotoMessage) await rpc(deps.admin, 'ai_photo_unidentified', { p_conversation: conversationId, p_message: turn.state.unknownPhotoMessage }).catch(() => undefined)
      const finish = await rpc<{ again?: boolean }>(deps.admin, 'ai_finish', {
        p_conversation: conversationId, p_lease: claim.lease,
        p: {
          answered_until: claim.last_customer_at, status: sent ? 'REPLIED' : 'SKIPPED', reply: turn.text.slice(0, 4000),
          memory: turn.state.memory, pending, language: turn.lang, steps: [...turn.state.steps, traceStep(context, turn, sent, out.rest?.cards.length ?? 0)].slice(0, 30), model: served,
          input_tokens: turn.usage.input, output_tokens: turn.usage.output, ms: Date.now() - started, order_id: turn.state.orderId,
          // A pre-order or a payment proof waits for the team like a hand-over (the assistant pauses in that chat).
          handover_reason: turn.state.handover ?? (turn.state.preorder ? `Pre-order: ${turn.state.preorder.item}` : turn.state.payment ? `Advance payment: ${turn.state.payment.note.slice(0, 200)}` : null),
          preorder_note: turn.state.preorder?.summary ?? null, payment_note: turn.state.payment?.note ?? null, spam_reason: turn.state.spam ?? null,
          customer_messages: context.messages.filter((m) => m.direction === 'IN' && (!context.state.answered_until || m.created_at > context.state.answered_until)).length,
          // handoff: the handoff message went for a question it could not answer (a ticket is listed as a ticket).
          queue: turn.route.queue, intent: turn.route.intent, handoff: turn.handoff && turn.route.queue === 'UNREPLIED' && sent > 0,
        },
      })
      if (later) {
        // The next call is asked for at once (the database calls the server back). Where it cannot (no pg_net: the
        // Cloudflare database, a local copy), the rest goes on from here while there is time.
        const kicked = await rpc<boolean>(deps.admin, 'ai_kick', { p_conversation: conversationId }).then((v) => v === true, () => false)
        if (!kicked) {
          replies += await continueConversation(deps, conversationId, { deadline: opts.deadline }).then((r) => r.sent, (e) => {
            if (!storeSideRefusal(e)) void logEvent({ level: 'ERROR', category: 'JOB', source: 'ai-assistant', merchantId: deps.merchantId, message: `The rest of an answer could not be sent: ${(e as Error).message}`,
              context: { conversation_id: conversationId } })
            return 0
          })
        }
      }
      if (finish.again && Date.now() + 20_000 < opts.deadline) continue
      return { status: sent ? 'REPLIED' : 'SKIPPED', replies, again: !!finish.again }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      // What failed: sending through Meta (the answer was made), a send Meta did not confirm, or the AI model.
      const send = e instanceof SendError ? e.failure : null
      const kind = send ? (send.kind === 'UNCONFIRMED' ? 'UNCONFIRMED' : 'SEND_FAILED') : 'AI_FAILED'
      // Meta refused the Page or the customer, or did not say whether the reply arrived: trying again by itself cannot
      // help (and could send the same reply twice), so the chat waits for a person at once.
      const final = !!send?.final
      // Meta put the Page on hold: shown beside the channel; the chat stays with the assistant, which tries again by
      // itself 20 minutes later (nothing to the team, nothing in the error log). What this answer did (an order placed
      // for a summary) is done again safely then: the order's key is its summary.
      if (send?.kind === 'RESTRICTED') {
        await noteChannel(deps, { id: context.channel.id, status: context.channel.status ?? 'OK' }, send)
        const waited = await waitOutHold(deps, conversationId, claim.lease, { until: Date.now() + HOLD_PAUSE_MS, error: message, ms: Date.now() - started,
          model: served, steps: [...(turn?.state.steps ?? []), { tool: 'delivery', error: message.slice(0, 300), note: `${KIND_LABEL.SEND_FAILED}: ${message.slice(0, 200)}` }] })
        if (waited === 'WAITING') return { status: 'WAITING', replies }
        if (waited === 'ENDED') {
          await rpc(deps.admin, 'ai_handover', { p_conversation: conversationId, p_reason: `${KIND_LABEL.SEND_FAILED}: ${message.slice(0, 240)}` }).catch(() => undefined)
          return { status: 'FAILED', replies }
        }
      }
      // A refusal about the store's own Page, connection or customer is not written to the error log (storeSideRefusal);
      // a model failure, an unknown refusal or a send Meta did not confirm is.
      if (!storeSideRefusal(e)) {
        void logEvent({ level: 'ERROR', category: 'JOB', source: 'ai-assistant', merchantId: deps.merchantId, message: `AI assistant could not answer: ${message}`,
          context: { conversation_id: conversationId, kind, ...(send ? { meta_status: send.status ?? null, meta_code: send.code ?? null, meta_subcode: send.subcode ?? null, meta_trace: send.trace ?? null } : {}) } })
      }
      await rpc(deps.admin, 'ai_finish', { p_conversation: conversationId, p_lease: claim.lease,
        p: { status: 'FAILED', kind, final, error: message.slice(0, 500), ms: Date.now() - started, model: served,
          // The store reads plain words; the real error stays on the run for Super Admin (SQL 44).
          ...(kind === 'AI_FAILED' ? { store_error: AI_FAILED_FOR_STORE } : {}),
          ...(final ? { answered_until: claim.last_customer_at } : {}),
          steps: [...(turn?.state.steps ?? []), kind === 'AI_FAILED'
            ? { tool: 'delivery', note: AI_FAILED_FOR_STORE }
            : { tool: 'delivery', error: message.slice(0, 300), note: `${KIND_LABEL[kind]}: ${message.slice(0, 200)}` }].slice(0, 30) } }).catch(() => undefined)
      // A refusal about the Page or its connection shows beside the channel, with what to do.
      if (send) await noteChannel(deps, { id: context.channel.id, status: context.channel.status ?? 'OK' }, send)
      const { data: state } = await deps.admin.from('ai_conversations').select('attempts').eq('conversation_id', conversationId).maybeSingle()
      const permanent = final || (e instanceof GeminiError ? !e.retryable : /disconnected/i.test(message))
      if (permanent || (state?.attempts ?? 0) >= 3) {
        await rpc(deps.admin, 'ai_handover', { p_conversation: conversationId, p_reason: kind === 'AI_FAILED' ? AI_FAILED_FOR_STORE : `${KIND_LABEL[kind]}: ${message.slice(0, 240)}` }).catch(() => undefined)
      }
      return { status: 'FAILED', replies }
    }
  }
  return { status: 'BUSY', replies }
}

/**
 * For tracing a bad reply or a missing photo (Activity): the customer messages this answer was for (Meta's own ids),
 * the AI model that answered, the products and the colour chosen, and what reached the customer.
 */
/** "; times: ready 0.6 s, AI 2.1 s + 1.4 s, sent at 4.9 s" (from the start of the answer, after the wait for more messages). */
function timingText(t: TurnResult['timing']): string {
  if (!t) return ''
  const s = (ms: number | undefined) => `${((ms ?? 0) / 1000).toFixed(1)} s`
  const ai = t.model_ms.length ? `AI ${t.model_ms.map((m) => s(m)).join(' + ')}` : 'no AI call'
  return `; times: ready ${s(t.setup_ms)}, ${ai}, answer made at ${s(t.answered_ms)}, sent at ${s(t.sent_ms)}`
}

function traceStep(context: AiContext, turn: TurnResult, sent: number, left: number): TurnResult['state']['steps'][number] {
  const from = context.state.answered_until
  const incoming = (context.messages as Array<AiMessage & { external_id?: string | null }>)
    .filter((m) => m.direction === 'IN' && (!from || m.created_at > from)).map((m) => m.external_id ?? m.id).slice(-5)
  const products = [...new Set(turn.outgoing.flatMap((o) => (o.kind === 'cards' ? o.cards.map((c) => c.title) : [])))].slice(0, 20)
  const focus = turn.state.memory.focus
  return {
    tool: 'trace',
    args: { incoming, model: turn.model ?? context.platform.model, products, variant: focus?.variant ?? null, delivered: sent, waiting: left,
      training: context.training?.number ?? null, ...(turn.timing ? { timing: turn.timing } : {}) },
    note: `Answered ${incoming.length} customer message${incoming.length === 1 ? '' : 's'}: ${sent} message${sent === 1 ? '' : 's'} delivered${left ? `, ${left} product${left === 1 ? '' : 's'} still to send` : ''}${focus?.variant ? `; ${focus.name}, ${focus.variant}` : ''}${timingText(turn.timing)}`,
  }
}

/** The scheduled run for one store: due conversations, then a few product photos to describe. */
export async function aiCronForStore(deps: LiveDeps, deadline: number): Promise<{ answered: number; failed: number; described: number }> {
  const due = await rpc<string[]>(deps.admin, 'ai_due_list', { p_limit: 20 })
  let answered = 0
  let failed = 0
  for (const id of due) {
    if (Date.now() > deadline - 15_000) break
    const r = await answerConversation(deps, id, { settleMs: 2_000, deadline })
    if (r.status === 'REPLIED') answered++
    if (r.status === 'FAILED') failed++
  }
  // Answers whose remaining products were not picked up by a call of their own (none before its SQL is installed).
  const waiting = await rpc<string[]>(deps.admin, 'ai_unsent_due', { p_limit: 10 }).catch(() => [])
  for (const id of Array.isArray(waiting) ? waiting : []) {
    if (Date.now() > deadline - 15_000) break
    await continueConversation(deps, id, { deadline }).catch((e) => storeSideRefusal(e) ? undefined : void logEvent({ level: 'ERROR', category: 'JOB', source: 'ai-assistant', merchantId: deps.merchantId,
      message: `The rest of an answer could not be sent: ${(e as Error).message}`, context: { conversation_id: id } }))
  }
  let described = 0
  if (Date.now() < deadline - 15_000) described = await describeProducts(deps, deadline)
  return { answered, failed, described }
}

/** Writes a description of each product's main photo (a few per run), for matching customers' photos. */
export async function describeProducts(deps: LiveDeps, deadline: number): Promise<number> {
  const { data: settings } = await deps.admin.from('ai_settings').select('enabled, photos_requested_at').maybeSingle()
  if (!settings?.enabled || !settings.photos_requested_at) return 0
  const { data: platform } = await deps.admin.rpc('ai_settings_view').then((r) => r, () => ({ data: null }))
  const model = (platform as { platform?: { model?: string } } | null)?.platform?.model ?? DEFAULT_MODEL
  const gemini = await geminiFor(deps.admin, model, deps.fetch)
  if (!gemini) return 0
  const todo = await rpc<Array<{ product_id: string; name: string; image_url: string | null }>>(deps.admin, 'ai_profiles_todo', { p_limit: 12 })
  let n = 0
  for (const p of todo) {
    if (Date.now() > deadline - 10_000) break
    if (!p.image_url) {
      await rpc(deps.admin, 'ai_profile_save', { p: { product_id: p.product_id, status: 'NO_IMAGE' } })
      continue
    }
    try {
      const img = await productImage(p.image_url)
      if (!img) throw new Error('The photo could not be opened')
      const caption = await describeProductPhoto(gemini, p.name, img)
      await rpc(deps.admin, 'ai_profile_save', { p: { product_id: p.product_id, image_url: p.image_url, caption, status: 'DONE' } })
      n++
    } catch (e) {
      await rpc(deps.admin, 'ai_profile_save', { p: { product_id: p.product_id, image_url: p.image_url, status: 'FAILED', error: (e as Error).message.slice(0, 300) } })
      if (e instanceof GeminiError && !e.retryable) break
    }
  }
  return n
}

// ---------------------------------------------------------------- preview ("Try it")
export interface PreviewMessage { role: 'customer' | 'assistant'; text?: string; image?: InlineMedia; audio?: InlineMedia; at?: string }
export interface PreviewInput {
  platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP'
  /** WhatsApp: the number the test customer writes from (proves their orders, as a real WhatsApp chat does). */
  phone?: string | null
  messages: PreviewMessage[]
  state?: { memory?: AiContext['state']['memory']; pending?: Pending | null; language?: Lang | null; verified_order_ids?: string[] }
  /** Unsaved settings to try before saving them. */
  overrides?: Partial<AiContext['settings']>
  /** Approved answers to try before they are saved (the AI Trainer's changes waiting for Go live). */
  extra_examples?: Array<{ customer: string; reply: string }>
  /**
   * Which training answers: 'draft' (what is being edited now, the default), 'published' (what customers get) or a
   * saved version's id. Nothing is sent and no order is made whichever it is.
   */
  training?: string | null
}

/** One saved version of the training, as ai_training_get returns it. */
type TrainingVersionRow = {
  id: string; number: number | null; name: string
  snapshot: {
    settings?: Record<string, unknown>
    examples?: Array<{ id: string; customer: string; reply: string; note?: string | null }>
    documents?: Array<{ id: string; title: string; body: string }>
    product_map?: Array<{ name: string; words?: string[]; product_ids?: string[] }>
  }
}
type PreviewCard = { product_id: string; title: string; subtitle: string; image_url: string | null; url: string | null }
export interface PreviewOutput {
  replies: Array<{ kind: 'text' | 'image' | 'cards'; text?: string; url?: string; caption?: string; handoff?: boolean; cards?: PreviewCard[] }>
  steps: TurnResult['state']['steps']
  state: { memory: AiContext['state']['memory']; pending: Pending | null; language: Lang; verified_order_ids: string[]; handed_over: string | null }
  /** Where this chat would go in AI Management (nothing is saved). */
  route: TurnResult['route'] & { handoff: boolean; ticket: string | null }
  transcripts: Array<{ index: number; text: string }>
  usage: { input: number; output: number }
  ms: number
  /** The training that answered: a saved version's number and name, or the draft (number null). */
  version: { id: string | null; number: number | null; name: string }
}

/**
 * The same engine on the team's own test messages: the catalog and pricing are real (read as the staff member),
 * order lookups need orders.view, and nothing is sent or changed: "place_order" answers with PREVIEW instead of an
 * order number.
 */
export async function previewTurn(staff: SupabaseClient, admin: SupabaseClient, input: PreviewInput, f?: GeminiFetch): Promise<PreviewOutput> {
  const started = Date.now()
  const view = await rpc<{ settings: Record<string, unknown>; platform: { model: string; ready: boolean; has_key: boolean }; shop_name: string | null }>(staff, 'ai_settings_view', {})
  if (!view.platform.has_key) throw new GeminiError(NO_KEY, 0, false)
  const gemini = await geminiFor(admin, view.platform.model, f)
  if (!gemini) throw new GeminiError(NO_KEY, 0, false)
  const examples = await rpc<Array<{ id: string; customer_text: string; reply_text: string; note: string | null; enabled: boolean; status?: string }>>(staff, 'ai_examples_list', {})
  // The setup's answers and the delivery areas (none before the setup's SQL is installed).
  const setup = await rpc<{ knowledge: SetupKnowledge; delivery: DeliveryFacts }>(staff, 'ai_setup_view', {}).catch(() => null)
  // The shop's documents (none before the Knowledge files SQL is installed).
  const documents = await rpc<Array<{ id: string; title: string; body: string }>>(staff, 'ai_knowledge_docs', {}).catch(() => [])
  // What the shop sells, from the AI Product Map (none before its SQL is installed).
  const productMap = await rpc<AiContext['product_map']>(staff, 'ai_product_map_brief', {}).catch(() => [])
  // A store that sells services (none before its SQL is installed, or for a store that only sells products).
  const brief = await rpc<{ business: BusinessInfo | null; contact: AiContext['contact']; website?: AiContext['website'] } | null>(staff, 'ai_business_brief', {}).catch(() => null)
  const business = brief?.business ?? null
  // A saved version (or the published one) instead of the draft: its settings, answers, documents and product groups.
  const wanted = (input.training ?? 'draft').toLowerCase()
  const version = wanted === 'draft' ? null : await rpc<TrainingVersionRow>(staff, 'ai_training_get', { p_version: wanted })
  const snap = version?.snapshot ?? null
  const s = { ...(view.settings as Record<string, unknown>), ...(snap?.settings ?? {}) }
  const t0 = Date.now() - input.messages.length * 1000
  const messages: AiMessage[] = input.messages.map((m, i) => ({
    id: `p${i + 1}`, direction: m.role === 'customer' ? 'IN' : 'OUT', body: m.text ?? null,
    attachments: [...(m.image ? [{ type: 'image', mime: m.image.mime }] : []), ...(m.audio ? [{ type: 'audio', mime: m.audio.mime }] : [])],
    transcript: null, created_at: m.at ?? new Date(t0 + i * 1000).toISOString(), auto_kind: m.role === 'assistant' ? 'AI' : null, staff: false,
  }))
  const lastOut = [...messages].reverse().find((m) => m.direction === 'OUT')
  const uploads = new Map<string, InlineMedia>()
  input.messages.forEach((m, i) => { const media = m.image ?? m.audio; if (media) uploads.set(`p${i + 1}`, media) })
  const verified = new Set(input.state?.verified_order_ids ?? [])
  const context: AiContext = {
    business, contact: brief?.contact ?? null, website: brief?.website ?? null,
    conversation: { id: 'preview', thread_key: input.phone ?? 'preview', customer_name: 'Test customer', customer_phone: input.platform === 'WHATSAPP' ? input.phone ?? null : null, customer_address: null, linked_order_id: null },
    channel: { id: 'preview', platform: input.platform, name: 'Preview', external_id: '0', page_id: null },
    shop: { name: view.shop_name ?? 'the shop' },
    settings: {
      reply_language: (s.reply_language as 'AUTO') ?? 'AUTO', can_take_orders: s.can_take_orders !== false, can_track_orders: s.can_track_orders !== false,
      can_change_orders: s.can_change_orders !== false, order_after: (s.order_after as 'PENDING') ?? 'PENDING',
      shop_notes: String(s.shop_notes ?? ''), handover_notes: String(s.handover_notes ?? ''), handoff_message: String(s.handoff_message ?? ''),
      greeting: typeof s.greeting === 'string' ? s.greeting : null,
      products: s.products && typeof s.products === 'object' ? s.products as AiContext['settings']['products'] : null,
      config: s.config && typeof s.config === 'object' ? s.config as AiContext['settings']['config'] : null,
      setup: (snap ? snap.settings?.knowledge as SetupKnowledge | undefined : setup?.knowledge) ?? {},
      ...(input.overrides ?? {}),
    },
    training: version ? { version_id: version.id, number: version.number, name: version.name } : { number: null, name: 'Draft' },
    delivery: setup ? { zones: setup.delivery.zones, free_over: Number(setup.delivery.free_over) || 0 } : null,
    platform: { enabled: true, model: view.platform.model },
    state: { memory: input.state?.memory ?? {}, pending: input.state?.pending ?? null, language: input.state?.language ?? null, verified_order_ids: [...verified], answered_until: lastOut?.created_at ?? null },
    messages,
    examples: [
      ...(input.extra_examples ?? []).map((e) => ({ customer: e.customer, reply: e.reply, note: 'Waiting for Go live' })),
      ...(snap ? [...(snap.examples ?? [])].reverse().map((e) => ({ id: e.id, customer: e.customer, reply: e.reply, note: e.note ?? null }))
        : examples.filter((e) => e.enabled && (e.status ?? 'APPROVED') === 'APPROVED').map((e) => ({ id: e.id, customer: e.customer_text, reply: e.reply_text, note: e.note }))),
    ],
    documents: snap ? (snap.documents ?? []).map((d) => ({ id: d.id, title: d.title, body: d.body })) : Array.isArray(documents) ? documents : [],
    product_map: snap ? (snap.product_map ?? []).slice(0, 120).map((g) => ({ name: g.name, words: (g.words ?? []).slice(0, 6), count: (g.product_ids ?? []).length }))
      : Array.isArray(productMap) ? productMap : [],
  }
  const env: ToolEnv = {
    preview: true,
    searchProducts: (q, limit) => searchCatalog(staff, q, limit),
    product: (id) => rpc<ProductDetail | null>(staff, 'ai_product', { p_product_id: id }),
    products: (ids) => productDetails(staff, ids),
    catalogBrief: () => rpc<BriefItem[]>(staff, 'ai_catalog_brief', { p_limit: 1500 }),
    quote: (items, district, area, phone, coupon) => rpc<Quote>(staff, 'ai_quote', { p_items: items, p_district: district, p_area: area, p_phone: phone, p_coupon: coupon ?? null }),
    findOrders: async (num, phone) => {
      const r = await rpc<FindResult & { ids?: string[] }>(staff, 'ai_preview_find_orders', { p_platform: input.platform, p_sender_phone: input.phone ?? null, p_known: [...verified], p_order_number: num, p_phone: phone })
      for (const id of r.ids ?? []) verified.add(id)
      return r
    },
    placeOrder: async (p) => ({ order_id: 'preview', order_number: 'PREVIEW', total: p.total, status: 'PENDING', new: true, preview: true }),
    applyChange: async (p) => {
      const found = await rpc<FindResult>(staff, 'ai_preview_find_orders', { p_platform: input.platform, p_sender_phone: input.phone ?? null, p_known: [...verified], p_order_number: p.order_number ?? null, p_phone: null })
      const o = found.orders[0]
      if (!o) throw new Error('NOT_FOUND: order not found')
      if (o.lock) throw new Error(`ORDER_LOCKED: ${o.lock}`)
      return { ...o, total: p.total }
    },
    // The test chat writes nothing: the note is "added" to the order as the live chat would add it.
    addNote: async (orderId) => {
      const found = await rpc<FindResult>(staff, 'ai_preview_find_orders', { p_platform: input.platform, p_sender_phone: input.phone ?? null, p_known: [...verified], p_order_number: null, p_phone: null })
      const o = found.orders.find((x) => x.id === orderId)
      if (!o) throw new Error('NOT_FOUND: order not found')
      if (o.lock) throw new Error(`ORDER_LOCKED: ${o.lock}`)
      return o
    },
    // The test chat cancels nothing: it answers as the live chat would for an order that can still be cancelled.
    cancelOrder: async (orderId) => {
      const found = await rpc<FindResult>(staff, 'ai_preview_find_orders', { p_platform: input.platform, p_sender_phone: input.phone ?? null, p_known: [...verified], p_order_number: null, p_phone: null })
      const o = found.orders.find((x) => x.id === orderId)
      if (!o) throw new Error('NOT_FOUND: order not found')
      if (o.lock) throw new Error(`ORDER_LOCKED: ${o.lock}`)
      return o
    },
    createTicket: async (kind) => ({ id: 'preview', number: 'PREVIEW', kind, status: 'OPEN', new: true }),
    ticketRules: () => rpc<TicketRules | null>(staff, 'inbox_ticket_settings', {}).catch(() => null),
    image: (url) => productImage(url),
    customerMedia: async (m) => uploads.get(m.id) ?? null,
    linkedPhotos: (ids) => linkedPhotos(staff, ids),
    variantImages: (id) => variantImages(staff, id),
    // Bookings in a test chat: the real free times, and nothing is booked or changed.
    slots: (service, day) => rpc<DaySlots>(staff, 'ai_slots', { p_service: service, p_day: day }),
    book: async (service, local) => ({ ok: true, preview: true, booking: { id: 'preview', number: 'PREVIEW', service: business?.services.find((x) => x.service_id === service)?.name ?? 'Service',
      day: local.slice(0, 10), time: local.slice(11, 16), status: business?.auto_confirm ? 'CONFIRMED' : 'PENDING' } }),
    bookings: async () => [],
    changeBooking: async () => ({ ok: false, reason: 'NOT_THEIRS' }),
  }
  const turn = await runTurn(context, { env, gemini, deadline: Date.now() + 45_000 })
  const pending = turn.state.pending ? { ...turn.state.pending, presented_at: turn.state.pending.presented_at ?? new Date().toISOString() } : null
  return {
    replies: turn.outgoing.map((o) => (o.kind === 'text' ? { kind: 'text' as const, text: o.text, ...(turn.handoff ? { handoff: true } : {}) }
      : o.kind === 'cards' ? { kind: 'cards' as const, cards: o.cards }
      : { kind: 'image' as const, url: o.url, caption: o.caption })),
    steps: storeSteps(turn.state.steps),
    state: { memory: turn.state.memory, pending, language: turn.lang, verified_order_ids: [...verified], handed_over: turn.state.handover },
    route: { ...turn.route, handoff: turn.handoff, ticket: turn.state.ticket?.number ?? null },
    transcripts: turn.transcripts.map((t) => ({ index: Number(t.message_id.slice(1)) - 1, text: t.text })),
    usage: turn.usage,
    ms: Date.now() - started,
    version: { id: version?.id ?? null, number: version?.number ?? null, name: version?.name ?? 'Draft' },
  }
}
