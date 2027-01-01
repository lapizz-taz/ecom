// The AI assistant in Messaging: the store's settings and training (approved answers, suggestions, questions it
// could not answer, the store's catalog), one conversation's state (take over / let it reply / resolve), AI
// Management (Active, Order requests, Unreplied, Tickets, Resolved), customer tickets, recent runs, the "Try it"
// preview, and Super Admin's Gemini key.
import { invokeFunction } from '@/lib/functions'
import type { SetupKnowledge } from '../../supabase/functions/_shared/ai/setup.ts'
import { supabase } from '@/lib/supabase'
import type { ConversationRow } from '@/services/inbox'

/** BANGLISH_EN: the customer's language, never Bangla script (Banglish or English). */
export type ReplyLanguage = 'AUTO' | 'BANGLISH_EN' | 'BN' | 'EN' | 'BANGLISH'
/** FEATURE_OFF: Fullfilio has switched AI Messaging off for this business. */
export type ChannelBlock = 'FEATURE_OFF' | 'PLATFORM_OFF' | 'OFF' | 'DISCONNECTED' | 'CHANNEL_OFF' | 'COMMENT'

/** How products are shown to a customer who wants to see them: all of them (0) or 3, 5 or 10 at a time, and what goes under each photo. */
/** How several products are sent on Messenger and Instagram (SQL 24): a carousel or one by one. */
export type AiProductSend = 'CAROUSEL_LIMIT' | 'CAROUSEL' | 'ONE_BY_ONE' | 'SMART'
export interface AiShowProducts { show: number; link: boolean; feature: boolean; out_of_stock: boolean; send: AiProductSend }

export interface AiSettings {
  enabled: boolean
  channel_ids: string[]
  reply_language: ReplyLanguage
  can_take_orders: boolean
  can_track_orders: boolean
  can_change_orders: boolean
  order_after: 'PENDING' | 'CONFIRM'
  pause_minutes: number
  shop_notes: string
  handover_notes: string
  /** What the customer gets when the assistant hands the chat to the team. */
  handoff_message: string
  /** The store's greeting, sent first when a customer writes for the first time (null: none; absent before SQL 8). */
  greeting?: string | null
  /** Showing products (null: all of them, each with its feature and link; absent before SQL 10). */
  products?: Partial<AiShowProducts> | null
  /**
   * Minutes after the assistant passed a chat to the team, with no answer from the team, after which the assistant
   * answers again (null: never; absent before SQL 18).
   */
  resume_after_minutes?: number | null
  updated_at?: string | null
}

export const DEFAULT_HANDOFF = 'Someone from our team will get back to you as soon as possible.'

export interface AiChannel {
  id: string; platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP'; name: string; username: string | null; status: string
  on: boolean; live: boolean; block: ChannelBlock | null
}

export interface AiStoreKnowledge {
  id: string; platform: 'SHOPIFY' | 'WOOCOMMERCE'; name: string; status: string; stock_from_store: boolean
  store_products: number; linked_products: number; not_linked: number; last_change_at: string | null; last_sync_at: string | null
}

export interface AiSettingsView {
  settings: AiSettings
  platform: { ready: boolean; enabled: boolean; has_key: boolean; model: string }
  channels: AiChannel[]
  /** Approved answers in use. */
  examples: number
  /** Answers team members suggested, waiting for a manager. */
  suggested: number
  /** Questions it handed to the team in 14 days. */
  unanswered: number
  knowledge: { store: AiStoreKnowledge | null; products: number; with_description: number }
  photos: { products: number; described: number; working: boolean }
  activity: { replies: number; orders: number; handovers: number; failed: number; with_person: number }
  shop_name: string | null
  can_manage: boolean
  can_sync: boolean
}

export interface AiExample {
  id: string; customer_text: string; reply_text: string; note: string | null; enabled: boolean
  status: 'APPROVED' | 'SUGGESTED' | 'DRAFT'
  /** What it is about, why it is right, and whether it is in the published training (so it answers customers now). */
  category?: string | null; explanation?: string | null; published?: boolean
  source: 'MANUAL' | 'PREVIEW' | 'CHAT'; created_at: string; updated_at: string; created_by_name: string | null
  conversation_id?: string | null; question_message_id?: string | null; answer_message_id?: string | null
  approved_at?: string | null; approved_by_name?: string | null
}

export interface AiUnanswered {
  conversation_id: string; customer_name: string | null; platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP'; handoff_at: string; reason: string | null
  queue: AiQueue | null
  question: { id: string; text: string; at: string } | null
  reply: { id: string; text: string; by: string | null; at: string } | null
  taught: boolean
}

// ---------------------------------------------------------------- AI Management
export type AiQueue = 'ACTIVE' | 'ORDER_REQUEST' | 'UNREPLIED' | 'PREORDER' | 'PAYMENT' | 'TICKET' | 'RESOLVED' | 'SPAM'
/** A tab of the AI Unified Inbox: one list, or All of them (SQL 28). */
export type AiTab = AiQueue | 'ALL'
export type AiIntent = 'PRODUCT' | 'ORDER' | 'TRACKING' | 'CHANGE' | 'PROBLEM' | 'OTHER'
export type TicketKind = 'DAMAGED' | 'MISSING_ITEM' | 'WRONG_ITEM' | 'DELIVERY' | 'RETURN_REFUND' | 'OTHER'
export type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'ON_HOLD' | 'RESOLVED'

export const TICKET_KIND_LABEL: Record<TicketKind, string> = {
  DAMAGED: 'Damaged', MISSING_ITEM: 'Item missing', WRONG_ITEM: 'Wrong item', DELIVERY: 'Delivery', RETURN_REFUND: 'Return or refund', OTHER: 'Other',
}
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = { OPEN: 'Open', IN_PROGRESS: 'In progress', ON_HOLD: 'On hold', RESOLVED: 'Fixed' }

export interface InboxTicket {
  id: string; number: number; kind: TicketKind; summary: string; status: TicketStatus; source: 'AI' | 'STAFF'
  conversation_id: string | null; order_id: string | null; order_number: string | null
  customer_name: string | null; customer_phone: string | null; note: string | null
  created_at: string; updated_at: string; resolved_at: string | null; created_by_name: string | null; resolved_by_name: string | null
}
export interface AiOrderRequest { id: string; number: string; status: string; total: number; approved: boolean }

export interface AiInboxCounts { enabled: boolean; ACTIVE: number; ORDER_REQUEST: number; UNREPLIED: number; PREORDER?: number; PAYMENT?: number; TICKET: number; RESOLVED: number; SPAM?: number }
export interface AiInboxItem extends ConversationRow {
  ai: {
    queue: AiQueue; queue_at: string | null; mode: 'AI' | 'HUMAN'; intent: AiIntent | null; paused: boolean; collecting: boolean
    pending_kind: 'NEW_ORDER' | 'CHANGE_ORDER' | null; handoff_sent_at: string | null; reason: string | null; preorder?: string | null
    /** The payment proof passed to the team (Advance payment), and why a chat is in Spam. */
    payment?: string | null; spam?: string | null; replies: number
    last_run_at: string | null; order: AiOrderRequest | null; ticket: InboxTicket | null; resolved_by_name: string | null
  }
}

export interface AiConversationView {
  available: boolean
  block: ChannelBlock | null
  mode: 'AI' | 'HUMAN'
  paused_until: string | null
  paused_by_name: string | null
  handover_reason: string | null
  handover_at: string | null
  handover_by_name: string | null
  language: 'BN' | 'EN' | 'BANGLISH' | null
  pending: { kind: 'NEW_ORDER' | 'CHANGE_ORDER'; summary: string; order_number: string | null; created_at: string } | null
  replies: number
  last_run_at: string | null
  last_error: string | null
  /** Where the conversation shows in AI Management (null: the assistant never worked on it). */
  queue: AiQueue | null
  queue_at: string | null
  intent: AiIntent | null
  handoff_sent_at: string | null
  unreplied_reason: string | null
  /** The pre-order the assistant passed to the team (Pre-orders). */
  preorder_note?: string | null
  /** The advance payment the customer says they made, for the team to check (Advance payment). */
  payment_note?: string | null
  /** Why the chat is in Spam. */
  spam_reason?: string | null
  resolved_by_name: string | null
  order_request: AiOrderRequest | null
  ticket: InboxTicket | null
  ai_on: boolean
}

export interface AiStep { tool: string; args?: Record<string, unknown>; result?: string; note?: string; ms?: number; error?: string }
export interface AiRun {
  id: string; conversation_id: string | null; preview: boolean; status: 'REPLIED' | 'HANDED_OVER' | 'SKIPPED' | 'FAILED'
  reply: string | null; steps: AiStep[]; model: string | null; input_tokens: number | null; output_tokens: number | null
  ms: number | null; error: string | null; order_id: string | null; created_at: string; customer_name: string | null
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>)(fn, args)
  if (error) throw error
  return data as T
}

export const aiSettingsView = () => rpc<AiSettingsView>('ai_settings_view')
export const aiSettingsSave = (patch: Partial<AiSettings>) => rpc<AiSettingsView>('ai_settings_save', { p: patch })
/** The store's greeting (empty: none). */
export const aiGreetingSave = (text: string) => rpc<AiSettingsView>('ai_greeting_save', { p_text: text })
/** How this shop shows its products. */
export const aiProductsSave = (p: AiShowProducts) => rpc<AiSettingsView>('ai_products_save', { p })

/** A Page Meta held in the last 3 days (SQL 30): the safety limit is on for it until limit_until. */
export interface AiChannelHold { id: string; platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP'; name: string; last_hold_at: string; held_now: boolean; limit_until: string }
/** The store's Pages Meta held in the last 3 days; none before SQL 30 is run. */
export const aiChannelHolds = () => rpc<AiChannelHold[]>('ai_channel_holds').catch(() => [] as AiChannelHold[])
/** Turn safe sending off for a Page by hand (SQL 31): it sends as chosen again until Meta's next hold. */
export const aiChannelHoldClear = (channelId: string) => rpc<AiChannelHold[]>('ai_channel_hold_clear', { p_channel: channelId })
/** The hand-over timer: the assistant answers again after this many minutes without an answer from the team (null: never). */
export const aiResumeSave = (minutes: number | null) => rpc<AiSettingsView>('ai_resume_save', { p_minutes: minutes ?? 0 })
/** The choices for the hand-over timer. 23 hours 30 minutes: just before Meta closes the chat to the Page (24 hours). */
export const RESUME_CHOICES: Array<[number, string]> = [[0, 'Never'], [60, 'After 1 hour'], [180, 'After 3 hours'], [360, 'After 6 hours'], [720, 'After 12 hours'], [1410, 'After 23 hours 30 minutes']]
/** May this business use AI Messaging (Fullfilio switches it per plan or per business)? True before SQL 18. */
export const aiAccess = () => rpc<{ allowed: boolean }>('ai_access').catch(() => ({ allowed: false }))
export const aiPhotosRequest = () => rpc<AiSettingsView>('ai_photos_request')
export const aiExamples = () => rpc<AiExample[]>('ai_examples_list')

/** The setup (7 Dec 2026): the store's answers, the settings they touch, its delivery areas and what is missing. */
export interface AiSetupZone { id: string; name: string; districts: string[]; areas: string[]; charge: number; return_charge: number; estimated_days: string | null; is_default: boolean; sort_order: number }
export interface AiSetupView {
  knowledge: SetupKnowledge
  step: number
  done_at: string | null
  missing: string[]
  settings: { enabled: boolean; reply_language: ReplyLanguage; can_take_orders: boolean; can_track_orders: boolean; can_change_orders: boolean; order_after: 'PENDING' | 'CONFIRM'; handover_notes: string; handoff_message: string; handoff_assignee: string | null }
  store: { name: string | null; platform: string | null }
  delivery: { zones: AiSetupZone[]; free_over: number; can_edit: boolean }
  team: Array<{ id: string; name: string; role: string | null }>
  /** Products out of stock now (every variant), the ones a store can open to pre-orders; and those it opened. */
  out_of_stock?: Array<{ id: string; name: string; category: string | null; image: string | null }>
  preorder_products?: string[]
  can_manage: boolean
}
export interface AiSetupSave {
  knowledge?: { [K in keyof SetupKnowledge]?: SetupKnowledge[K] | null }
  settings?: Partial<Pick<AiSetupView['settings'], 'reply_language' | 'can_track_orders' | 'can_change_orders' | 'handover_notes'>>
  handoff_assignee?: string | null
  preorder_products?: string[]
  step?: number
  finish?: boolean
}
/** The setup, or null while its SQL is not installed (no Setup tab then, and no error report for a missing function). */
export const aiSetupView = () => rpc<AiSetupView | null>('ai_setup_view').catch((e: unknown) => {
  if (notInstalled(e)) return null
  throw e
})
export const aiSetupSave = (p: AiSetupSave) => rpc<AiSetupView>('ai_setup_save', { p })
export const aiExampleSave = (e: Partial<AiExample> & { customer_text: string; reply_text: string }) => rpc<AiExample>('ai_example_save', { p: e })
export const aiExampleDelete = (id: string) => rpc<void>('ai_example_delete', { p_id: id })
/** A product found for Train AI's photo picker (the assistant's own catalog search). */
export interface AiProductHit { product_id: string; name: string; price_min: number; price_max: number; in_stock: boolean; image_url: string | null }
export const aiProductSearch = (q: string) => rpc<AiProductHit[]>('ai_catalog_search', { p_query: q, p_limit: 8 })
/** Train AI: a customer's photo linked to the product it shows (the photo itself, or one in a chat). */
export const aiPhotoLink = (input: { product_id: string; variant_id?: string | null; notes?: string; description?: string; status?: 'DRAFT' | 'APPROVED'; image?: { mime: string; data: string }; conversation_id?: string; message_id?: string }) =>
  invokeFunction<{ id: string; product_id: string; product_name: string; photos: number }>('inbox', { action: 'ai_photo_link', ...input })
export const aiConversation = (id: string) => rpc<AiConversationView | null>('ai_conversation_view', { p_conversation: id })
export const aiTakeOver = (id: string) => rpc<AiConversationView>('ai_take_over', { p_conversation: id })
export const aiHandBack = (id: string) => rpc<AiConversationView>('ai_hand_back', { p_conversation: id })
export const aiRunsRecent = (limit = 30) => rpc<AiRun[]>('ai_runs_recent', { p_limit: limit })
export const aiResolve = (id: string, ticket = true) => rpc<AiConversationView>('ai_resolve', { p_conversation: id, p_ticket: ticket })
/** Moves a chat to Spam (the assistant stops answering it), or out of it again. */
export const aiMarkSpam = (id: string, spam = true) => rpc<AiConversationView>('ai_mark_spam', { p_conversation: id, p_spam: spam })
/** The function is not installed yet: the assistant's SQL has not been run on this database. */
const notInstalled = (e: unknown) => {
  const err = e as { code?: string; message?: string } | null
  return err?.code === 'PGRST202' || /Could not find the function|function [\w.]+\(.*\) does not exist/i.test(err?.message ?? '')
}
/** AI Management's counts, or null while the assistant is not installed (the menu asks on every admin page). */
export const aiInboxCounts = () => rpc<AiInboxCounts | null>('ai_inbox_counts').catch((e: unknown) => {
  if (notInstalled(e)) return null
  throw e
})
export const aiInboxList = (p: { queue: AiTab; q?: string; platform?: string; limit?: number; offset?: number }) =>
  rpc<{ total: number; items: AiInboxItem[] }>('ai_inbox_list', { p: Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '' && v !== undefined)) })
export const inboxTicketCreate = (p: { conversation_id: string; kind: TicketKind; summary: string; order_id?: string | null }) => rpc<InboxTicket>('inbox_ticket_create', { p })
export const inboxTicketUpdate = (id: string, p: { status?: TicketStatus; kind?: TicketKind; note?: string | null }) => rpc<InboxTicket>('inbox_ticket_update', { p_id: id, p })
export const aiExampleApprove = (id: string, p: { customer_text?: string; reply_text?: string } = {}) => rpc<AiExample>('ai_example_approve', { p_id: id, p })
export const aiUnanswered = (days = 14) => rpc<AiUnanswered[]>('ai_unanswered_list', { p_days: days })

// ---------------------------------------------------------------- preview
export interface PreviewMedia { mime: string; data: string }
export interface PreviewMessage { role: 'customer' | 'assistant'; text?: string; image?: PreviewMedia; audio?: PreviewMedia; at?: string }
export interface PreviewState {
  memory?: Record<string, unknown>
  pending?: Record<string, unknown> | null
  language?: 'BN' | 'EN' | 'BANGLISH' | null
  verified_order_ids?: string[]
}
/** A product card in Test your assistant (photo, name, price, the store's page). */
export interface PreviewCard { product_id: string; title: string; subtitle: string; image_url: string | null; url: string | null; feature?: string | null }

export interface PreviewResult {
  replies: Array<{ kind: 'text' | 'image' | 'cards'; text?: string; url?: string; caption?: string; handoff?: boolean; cards?: PreviewCard[] }>
  steps: AiStep[]
  state: PreviewState & { language: 'BN' | 'EN' | 'BANGLISH'; handed_over: string | null }
  /** Where the chat would go in AI Management. */
  route?: { queue: 'TICKET' | 'UNREPLIED' | 'PREORDER' | 'PAYMENT' | 'SPAM' | null; intent: AiIntent | null; handoff: boolean; ticket: string | null }
  transcripts: Array<{ index: number; text: string }>
  usage: { input: number; output: number }
  ms: number
  /** The training that answered: a saved version (its number and name) or the draft (number null). */
  version?: { id: string | null; number: number | null; name: string }
}

export const aiPreview = (input: {
  platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP'; phone?: string | null; messages: PreviewMessage[]; state?: PreviewState
  overrides?: Partial<Pick<AiSettings, 'reply_language' | 'shop_notes' | 'handover_notes' | 'handoff_message' | 'greeting' | 'order_after' | 'can_take_orders' | 'can_track_orders' | 'can_change_orders'>>
  /** Approved answers to try before they are saved (the AI Trainer's changes waiting for Go live). */
  extra_examples?: Array<{ customer: string; reply: string }>
  /** Which training answers: 'draft' (the default), 'published' or a saved version's id. */
  training?: string
}) => invokeFunction<PreviewResult>('inbox', { action: 'ai_preview', ...input })

// ---------------------------------------------------------------- Super Admin
/** The companies whose models the AI assistant can run on (Super Admin lists several; each keeps its own key). */
export type AiProviderName = 'GEMINI' | 'OPENAI' | 'ANTHROPIC' | 'GROQ' | 'OPENROUTER' | 'CUSTOM'
/** One provider in Super Admin's list, in the order they answer. */
export interface AiProviderRow {
  id: AiProviderName
  name: string
  model: string
  default_model: string
  /** CUSTOM: the https address of the OpenAI-style API. */
  base_url: string | null
  on: boolean
  has_key: boolean
  key_hint: string | null
  /** Hears voice notes. */
  voice: boolean
  /** 1 answers first, 2 steps in when it fails…; null: not used (off, no key, or no address). */
  position: number | null
  /** The row's name in the list (provider and model; a provider can be in the list once per model). */
  key?: string
  /** 1 lower cost, 2 mid, 3 higher cost (by model family). */
  tier?: 1 | 2 | 3
  /** A model row (false: only the provider's place for its key). */
  listed?: boolean
}
/** A model a provider's key may use, from lower to higher cost. */
export interface AiCatalogModel { id: string; tier: 1 | 2 | 3 }
export interface AiService {
  enabled: boolean
  /** The provider that answers first (the first in the list before any key is saved). */
  provider?: AiProviderName
  model: string
  /** A provider with its key answers. */
  has_key: boolean
  key_hint: string | null
  keys?: Partial<Record<AiProviderName, { has_key: boolean; hint: string | null }>>
  providers?: AiProviderRow[]
  can_manage: boolean
}
export const aiServiceStatus = () => invokeFunction<AiService>('platform-admin', { action: 'ai_service_status' })
/** Stores may use the assistant, and the providers' order and switches. */
export const aiServiceSave = (input: { enabled: boolean; providers?: Array<{ id: AiProviderName; model?: string | null; on: boolean }> }) =>
  invokeFunction<{ ok: boolean; tested: boolean }>('platform-admin', { action: 'ai_service_save', ...input })
/** One provider's key, model and (custom) address, checked with the provider before it is saved. */
export const aiProviderSave = (input: { provider: AiProviderName; api_key?: string; model?: string; base_url?: string; on?: boolean }) =>
  // `corrected_from`: the model name typed with a slip; `model` is the provider's own name, saved instead.
  // `held`: the model failed the practice chat, so it is saved but not switched on (why, in words).
  invokeFunction<{ ok: boolean; tested: boolean; model?: string; corrected_from?: string; held?: string }>('platform-admin', { action: 'ai_provider_save', ...input })
/** The models a provider's saved key may use, lower cost first ('KNOWN': the provider could not be asked). */
export const aiModelsList = (provider: AiProviderName) =>
  invokeFunction<{ models: AiCatalogModel[]; from: 'PROVIDER' | 'KNOWN' }>('platform-admin', { action: 'ai_models_list', provider })
/** One more model in the list: checked with the provider and a practice chat (`held`: added, not switched on). */
export const aiModelAdd = (provider: AiProviderName, model: string) =>
  invokeFunction<{ ok: boolean; model: string; corrected_from?: string; held?: string }>('platform-admin', { action: 'ai_model_add', provider, model })
export const aiServiceClear = (provider?: AiProviderName) =>
  invokeFunction<{ ok: boolean }>('platform-admin', { action: 'ai_service_clear', ...(provider ? { provider } : {}) })

/** A file from the browser as base64 (no "data:" prefix), for the preview. */
export function fileToMedia(file: Blob): Promise<PreviewMedia> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => {
      const s = String(r.result)
      resolve({ mime: file.type || 'application/octet-stream', data: s.slice(s.indexOf(',') + 1) })
    }
    r.onerror = () => reject(r.error ?? new Error('Could not read the file'))
    r.readAsDataURL(file)
  })
}

// ------------------------------------------------------------------ knowledge files
/** One of the shop's documents the assistant answers from (AI assistant → Training → Knowledge files). */
export interface KnowledgeDocRow {
  id: string; title: string; file_name: string | null; mime: string | null; enabled: boolean
  chars: number; preview: string; updated_at: string; updated_by_name: string | null
}
export interface KnowledgeList { docs: KnowledgeDocRow[]; chars: number; max_docs: number; max_chars: number; can_manage: boolean; saved_id?: string }
export interface KnowledgeDoc { id: string; title: string; body: string; file_name: string | null; mime: string | null; enabled: boolean; updated_at: string }

/** Null before the Knowledge files SQL is installed (the section stays hidden). */
export const aiKnowledgeList = () => rpc<KnowledgeList>('ai_knowledge_list').catch((e: unknown) => {
  if (/ai_knowledge_list|function .* does not exist|schema cache/i.test(String((e as Error)?.message ?? e))) return null
  throw e
})
export const aiKnowledgeGet = (id: string) => rpc<KnowledgeDoc>('ai_knowledge_get', { p_id: id })
export const aiKnowledgeSave = (p: { id?: string; title: string; body: string; file_name?: string | null; mime?: string | null; enabled?: boolean }) =>
  rpc<KnowledgeList>('ai_knowledge_save', { p })
export const aiKnowledgeToggle = (id: string, enabled: boolean, doc: KnowledgeDoc) =>
  rpc<KnowledgeList>('ai_knowledge_save', { p: { id, title: doc.title, body: doc.body, enabled } })
export const aiKnowledgeDelete = (id: string) => rpc<KnowledgeList>('ai_knowledge_delete', { p_id: id })
/** A PDF read into text by the AI model, for the team to check before saving. */
export const aiKnowledgeReadPdf = (file: { name: string; mime: 'application/pdf'; data: string }) =>
  invokeFunction<{ text: string; name: string }>('inbox', { action: 'ai_knowledge_read', file })

// ---------------------------------------------------------------- Train This Message / Train This Image
export const EXAMPLE_CATEGORIES: Array<[string, string]> = [['PRODUCT', 'Product'], ['PRICE', 'Price'], ['AVAILABILITY', 'Stock, size and colour'], ['DELIVERY', 'Delivery'],
  ['PAYMENT', 'Payment'], ['RETURNS', 'Returns and refunds'], ['ORDER', 'Orders'], ['SERVICE', 'Services and bookings'], ['OTHER', 'Something else']]
/** Saves a trained message: a manager's as a Draft or Approved; anyone else's as a suggestion. Live once the training is published. */
export const aiTrainMessage = (p: { id?: string; conversation_id?: string; question_message_id?: string | null; answer_message_id?: string | null; customer_text: string; reply_text: string
  explanation?: string; category?: string; status: 'DRAFT' | 'APPROVED' }) =>
  rpc<{ id: string; status: 'DRAFT' | 'APPROVED' | 'SUGGESTED'; category: string | null; published: boolean }>('ai_train_message', { p })

export interface TrainedImage {
  id: string; product_id: string; product_name: string | null; product_status: string | null; variant_id: string | null; variant: string | null
  description: string | null; notes: string | null; status: 'DRAFT' | 'APPROVED'; mime: string; conversation_id: string | null; message_id: string | null
  created_at: string; updated_at: string; created_by: string | null; approved_by: string | null; approved_at: string | null
}
export interface TrainedImagesView {
  can_manage: boolean; total: number; counts: { approved: number; draft: number }; max: number; max_per_product: number; rows: TrainedImage[]
  history: Array<{ at: string; action: 'CREATED' | 'APPROVED' | 'UPDATED' | 'REMOVED'; detail: string | null; product: string | null; by: string | null }>
}
export const aiTrainedImages = (p: { product_id?: string; status?: string; q?: string; limit?: number; offset?: number } = {}) => rpc<TrainedImagesView>('ai_photo_links_list', { p })
export const aiTrainedImage = (id: string) => rpc<{ id: string; mime: string; data: string } | null>('ai_photo_link_image', { p_id: id })
export const aiTrainedImageUpdate = (id: string, p: { product_id?: string; variant_id?: string | null; notes?: string; description?: string; status?: 'DRAFT' | 'APPROVED' }) => rpc<TrainedImage>('ai_photo_link_update', { p_id: id, p })
export const aiTrainedImageDelete = (id: string) => rpc<null>('ai_photo_link_delete', { p_id: id })
/** A product's sizes and colours, for choosing which one a photo shows. */
export const aiProductVariants = async (productId: string) => (await rpc<{ variants?: Array<{ variant_id: string; title: string; price: number; in_stock: boolean }> } | null>('ai_product', { p_product_id: productId }))?.variants ?? []
