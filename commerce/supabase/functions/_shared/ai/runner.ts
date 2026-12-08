// Answering real conversations: claim the conversation (one run at a time, after the customer stops typing), answer
// with the engine, send in the customer's own thread as "AI assistant", save what it learnt, release. A failure is
// tried again by the scheduled run (three times), then the conversation goes to the team. Also the team's preview
// ("Try it", nothing sent, no order made) and the background descriptions of product photos.
import type { SupabaseClient } from '@supabase/supabase-js'
import { InboxGraph, inboxChannelKey, sendCards, sendMessage } from '../inbox/meta.ts'
import { insideReplyWindow } from '../inbox/parse.ts'
import { logEvent } from '../monitoring.ts'
import { rpc } from '../supabase.ts'
import { runTurn, type TurnResult } from './engine.ts'
import { DEFAULT_MODEL, GeminiError, type GeminiFetch, type AiProvider } from './gemini.ts'
import { type Lang } from './language.ts'
import { customerMedia, productImage } from './media.ts'
import { providerChain, PROVIDERS, savedProviders } from './providers.ts'
import type { DeliveryFacts, SetupKnowledge } from './setup.ts'
import type { AiContext, AiMessage, BriefItem, CatalogHit, FindResult, InlineMedia, OrderJson, Pending, PlaceResult, ProductDetail, Quote, TicketResult, ToolEnv } from './types.ts'
import { describeProductPhoto, type GeminiCtx } from './vision.ts'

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
export async function geminiFor(admin: SupabaseClient, model: string, f?: GeminiFetch): Promise<GeminiCtx | null> {
  const { data: row } = await admin.from('platform_settings').select('value').eq('key', 'ai_assistant').maybeSingle()
  const saved = savedProviders(row?.value)
  const keys: Partial<Record<AiProvider, string>> = {}
  await Promise.all(saved.filter((p) => p.on).map(async (p) => {
    const { data } = await admin.rpc('platform_secret_get', { p_key: PROVIDERS[p.id].secret })
    const key = (data as { api_key?: string } | null)?.api_key
    if (key) keys[p.id] = key
  }))
  // Before the list: the one provider's model as the settings show it.
  if (saved.length === 1 && !saved[0].model && model) saved[0] = { ...saved[0], model }
  const chain = providerChain(saved, keys)
  if (!chain.length) return null
  const [head, ...fallbacks] = chain
  return { ...head, fallbacks, fetch: f }
}

const NO_KEY = 'No AI model key is saved (Super Admin → Integrations → AI model)'

async function channelToken(admin: SupabaseClient, channelId: string): Promise<string> {
  const { data } = await admin.rpc('integration_secret_get', { p_key: inboxChannelKey(channelId) })
  return (data as { access_token?: string } | null)?.access_token ?? ''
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
    catalogBrief: () => rpc<BriefItem[]>(admin, 'ai_catalog_brief', { p_limit: 1500 }),
    quote: (items, district, area, phone, coupon) => rpc<Quote>(admin, 'ai_quote', { p_items: items, p_district: district, p_area: area, p_phone: phone, p_coupon: coupon ?? null }),
    findOrders: (num, phone) => rpc<FindResult>(admin, 'ai_find_orders', { p_conversation: conversationId, p_order_number: num, p_phone: phone }),
    placeOrder: (p) => rpc<PlaceResult>(admin, 'ai_place_order', { p_conversation: conversationId, p_pending_id: p.id }),
    applyChange: (p) => rpc<OrderJson>(admin, 'ai_apply_order_change', { p_conversation: conversationId, p_pending_id: p.id }),
    createTicket: (kind, summary, orderNumber) => rpc<TicketResult>(admin, 'ai_create_ticket', { p_conversation: conversationId, p_kind: kind, p_summary: summary, p_order_number: orderNumber }),
    image: (url) => productImage(url),
    customerMedia: (m) => customerMedia(m, graph),
    linkedPhotos: (ids) => linkedPhotos(admin, ids),
  }
}

/** Customers' photos linked to products (Train AI); none before SQL 8 is installed. */
async function linkedPhotos(client: SupabaseClient, ids: string[]): Promise<Array<{ product_id: string; mime: string; data: string }>> {
  if (!ids.length) return []
  return rpc<Array<{ product_id: string; mime: string; data: string }>>(client, 'ai_photo_links_for', { p_product_ids: ids }).catch(() => [])
}

/** The button on a product card. */
const VIEW: Record<string, string> = { BN: 'দেখুন', BANGLISH: 'Dekhun', EN: 'View' }

interface SendCtx {
  kind: 'MESSAGE' | 'COMMENT'; thread_key: string; last_customer_message_at: string | null
  channel: { id: string; platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP' | 'WEB'; external_id: string; page_id: string | null; status: string }
}

/**
 * Sends the answer in the customer's thread, each message recorded as the assistant's (failed ones too). An answer
 * that hands the chat to the team is recorded as the handoff (AI_HANDOFF): the customer still waits for a person.
 * Product photos stop at `deadline`: the products left go as one text message, so the answer ends in time.
 */
async function sendAll(deps: LiveDeps, conversationId: string, graph: InboxGraph, turn: TurnResult, deadline?: number): Promise<number> {
  const ctx = await rpc<SendCtx>(deps.admin, 'inbox_send_context', { p_conversation: conversationId })
  // Meta's 24-hour rule; the website chat has none.
  const inside = ctx.channel.platform === 'WEB' || insideReplyWindow(ctx.last_customer_message_at)
  if (!inside) throw new Error('More than 24 hours since the customer wrote: Meta does not allow an automatic reply')
  let sent = 0
  const target = { platform: ctx.channel.platform, account_id: ctx.channel.external_id, page_id: ctx.channel.page_id, kind: 'MESSAGE' as const, to: ctx.thread_key, inside_window: inside }
  const autoKind = turn.handoff ? 'AI_HANDOFF' : 'AI'
  for (const o of turn.outgoing) {
    if (o.kind === 'cards') {
      // The products one by one (photo, name, price, main feature, the page to open); each message Meta took is recorded
      // (a photo with the product it shows).
      const cards = o.cards.map((c) => ({ product_id: c.product_id, title: c.title, subtitle: c.subtitle, feature: c.feature ?? null, image_url: c.image_url, url: c.url }))
      try {
        for (const r of await sendCards(graph, target, cards, VIEW[turn.lang] ?? VIEW.EN, { deadline })) {
          await rpc(deps.admin, 'inbox_record_outgoing', { p: { conversation_id: conversationId, body: r.body, auto_kind: autoKind, external_id: r.external_id, attachments: r.attachments }, p_actor: null })
          sent++
        }
      } catch (e) {
        const body = cards.map((c) => `• ${c.title}: ${c.subtitle}`).join('\n')
        await rpc(deps.admin, 'inbox_record_outgoing', { p: { conversation_id: conversationId, body, auto_kind: autoKind, error: (e as Error).message.slice(0, 400) }, p_actor: null }).catch(() => undefined)
        throw e
      }
      continue
    }
    const body = o.kind === 'text' ? o.text : o.caption ?? ''
    const base = { conversation_id: conversationId, body, auto_kind: autoKind }
    try {
      const r = await sendMessage(graph, target, o.kind === 'text' ? { text: o.text } : { image_url: o.url, text: o.caption })
      await rpc(deps.admin, 'inbox_record_outgoing', { p: { ...base, external_id: r.external_id, attachments: r.attachments }, p_actor: null })
      sent++
    } catch (e) {
      await rpc(deps.admin, 'inbox_record_outgoing', { p: { ...base, error: (e as Error).message.slice(0, 400) }, p_actor: null }).catch(() => undefined)
      // A photo that could not go is not worth the whole answer.
      if (o.kind === 'text') throw e
    }
  }
  return sent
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
    try {
      const gemini = await geminiFor(deps.admin, context.platform.model, deps.fetch)
      if (!gemini) throw new GeminiError(NO_KEY, 0, false)
      // The website chat has no token: its messages stay here.
      const token = context.channel.platform === 'WEB' ? 'website-chat' : await channelToken(deps.admin, context.channel.id)
      if (!token) throw new Error('The channel is disconnected')
      const graph = new InboxGraph(token, deps.appSecret)
      turn = await runTurn(context, { env: liveEnv(deps.admin, conversationId, graph), gemini, deadline: opts.deadline - 8_000 })
      for (const t of turn.transcripts) await rpc(deps.admin, 'ai_save_transcript', { p_message: t.message_id, p_text: t.text }).catch(() => undefined)
      // Photos stop 4 s before the deadline, leaving time for the rest as text and for recording the answer.
      const sent = turn.outgoing.length ? await sendAll(deps, conversationId, graph, turn, opts.deadline - 4_000) : 0
      replies += sent
      const pending: Pending | null = turn.state.pending
        ? { ...turn.state.pending, presented_at: turn.state.pending.presented_at ?? (sent ? new Date().toISOString() : null) }
        : null
      const finish = await rpc<{ again?: boolean }>(deps.admin, 'ai_finish', {
        p_conversation: conversationId, p_lease: claim.lease,
        p: {
          answered_until: claim.last_customer_at, status: sent ? 'REPLIED' : 'SKIPPED', reply: turn.text.slice(0, 4000),
          memory: turn.state.memory, pending, language: turn.lang, steps: turn.state.steps.slice(0, 30), model: context.platform.model,
          input_tokens: turn.usage.input, output_tokens: turn.usage.output, ms: Date.now() - started, order_id: turn.state.orderId,
          // A pre-order or a payment proof waits for the team like a hand-over (the assistant pauses in that chat).
          handover_reason: turn.state.handover ?? (turn.state.preorder ? `Pre-order: ${turn.state.preorder.item}` : turn.state.payment ? `Advance payment: ${turn.state.payment.note.slice(0, 200)}` : null),
          preorder_note: turn.state.preorder?.summary ?? null, payment_note: turn.state.payment?.note ?? null, spam_reason: turn.state.spam ?? null,
          customer_messages: context.messages.filter((m) => m.direction === 'IN' && (!context.state.answered_until || m.created_at > context.state.answered_until)).length,
          // handoff: the handoff message went for a question it could not answer (a ticket is listed as a ticket).
          queue: turn.route.queue, intent: turn.route.intent, handoff: turn.handoff && turn.route.queue === 'UNREPLIED' && sent > 0,
        },
      })
      if (finish.again && Date.now() + 20_000 < opts.deadline) continue
      return { status: sent ? 'REPLIED' : 'SKIPPED', replies, again: !!finish.again }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      void logEvent({ level: 'ERROR', category: 'JOB', source: 'ai-assistant', merchantId: deps.merchantId, message: `AI assistant could not answer: ${message}`,
        context: { conversation_id: conversationId } })
      await rpc(deps.admin, 'ai_finish', { p_conversation: conversationId, p_lease: claim.lease,
        p: { status: 'FAILED', error: message.slice(0, 500), ms: Date.now() - started, steps: turn?.state.steps.slice(0, 30) ?? [], model: context.platform.model } }).catch(() => undefined)
      const { data: state } = await deps.admin.from('ai_conversations').select('attempts').eq('conversation_id', conversationId).maybeSingle()
      const permanent = e instanceof GeminiError ? !e.retryable : /disconnected|24 hours/i.test(message)
      if (permanent || (state?.attempts ?? 0) >= 3) {
        await rpc(deps.admin, 'ai_handover', { p_conversation: conversationId, p_reason: `The assistant could not answer: ${message.slice(0, 200)}` }).catch(() => undefined)
      }
      return { status: 'FAILED', replies }
    }
  }
  return { status: 'BUSY', replies }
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
  const s = view.settings as Record<string, unknown>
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
    conversation: { id: 'preview', thread_key: input.phone ?? 'preview', customer_name: 'Test customer', customer_phone: input.platform === 'WHATSAPP' ? input.phone ?? null : null, customer_address: null, linked_order_id: null },
    channel: { id: 'preview', platform: input.platform, name: 'Preview', external_id: '0', page_id: null },
    shop: { name: view.shop_name ?? 'the shop' },
    settings: {
      reply_language: (s.reply_language as 'AUTO') ?? 'AUTO', can_take_orders: s.can_take_orders !== false, can_track_orders: s.can_track_orders !== false,
      can_change_orders: s.can_change_orders !== false, order_after: (s.order_after as 'PENDING') ?? 'PENDING',
      shop_notes: String(s.shop_notes ?? ''), handover_notes: String(s.handover_notes ?? ''), handoff_message: String(s.handoff_message ?? ''),
      greeting: typeof s.greeting === 'string' ? s.greeting : null,
      setup: setup?.knowledge ?? {},
      ...(input.overrides ?? {}),
    },
    delivery: setup ? { zones: setup.delivery.zones, free_over: Number(setup.delivery.free_over) || 0 } : null,
    platform: { enabled: true, model: view.platform.model },
    state: { memory: input.state?.memory ?? {}, pending: input.state?.pending ?? null, language: input.state?.language ?? null, verified_order_ids: [...verified], answered_until: lastOut?.created_at ?? null },
    messages,
    examples: [
      ...(input.extra_examples ?? []).map((e) => ({ customer: e.customer, reply: e.reply, note: 'Waiting for Go live' })),
      ...examples.filter((e) => e.enabled && (e.status ?? 'APPROVED') === 'APPROVED').map((e) => ({ id: e.id, customer: e.customer_text, reply: e.reply_text, note: e.note })),
    ],
    documents: Array.isArray(documents) ? documents : [],
    product_map: Array.isArray(productMap) ? productMap : [],
  }
  const env: ToolEnv = {
    preview: true,
    searchProducts: (q, limit) => searchCatalog(staff, q, limit),
    product: (id) => rpc<ProductDetail | null>(staff, 'ai_product', { p_product_id: id }),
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
    createTicket: async (kind) => ({ id: 'preview', number: 'PREVIEW', kind, status: 'OPEN', new: true }),
    image: (url) => productImage(url),
    customerMedia: async (m) => uploads.get(m.id) ?? null,
    linkedPhotos: (ids) => linkedPhotos(staff, ids),
  }
  const turn = await runTurn(context, { env, gemini, deadline: Date.now() + 45_000 })
  const pending = turn.state.pending ? { ...turn.state.pending, presented_at: turn.state.pending.presented_at ?? new Date().toISOString() } : null
  return {
    replies: turn.outgoing.map((o) => (o.kind === 'text' ? { kind: 'text' as const, text: o.text, ...(turn.handoff ? { handoff: true } : {}) }
      : o.kind === 'cards' ? { kind: 'cards' as const, cards: o.cards }
      : { kind: 'image' as const, url: o.url, caption: o.caption })),
    steps: turn.state.steps,
    state: { memory: turn.state.memory, pending, language: turn.lang, verified_order_ids: [...verified], handed_over: turn.state.handover },
    route: { ...turn.route, handoff: turn.handoff, ticket: turn.state.ticket?.number ?? null },
    transcripts: turn.transcripts.map((t) => ({ index: Number(t.message_id.slice(1)) - 1, text: t.text })),
    usage: turn.usage,
    ms: Date.now() - started,
  }
}
