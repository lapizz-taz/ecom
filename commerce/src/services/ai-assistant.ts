// The AI assistant in Messaging: the store's settings and training (approved answers, suggestions, questions it
// could not answer, the store's catalog), one conversation's state (take over / let it reply / resolve), AI
// Management (Active, Order requests, Unreplied, Tickets, Resolved), customer tickets, recent runs, the "Try it"
// preview, and Super Admin's Gemini key.
import { invokeFunction } from '@/lib/functions'
import type { SetupKnowledge } from '../../supabase/functions/_shared/ai/setup.ts'
import { supabase } from '@/lib/supabase'
import type { ConversationRow } from '@/services/inbox'

export type ReplyLanguage = 'AUTO' | 'BN' | 'EN' | 'BANGLISH'
export type ChannelBlock = 'PLATFORM_OFF' | 'OFF' | 'DISCONNECTED' | 'CHANNEL_OFF' | 'COMMENT'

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
  status: 'APPROVED' | 'SUGGESTED'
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
export type AiQueue = 'ACTIVE' | 'ORDER_REQUEST' | 'UNREPLIED' | 'PREORDER' | 'TICKET' | 'RESOLVED'
export type AiIntent = 'PRODUCT' | 'ORDER' | 'TRACKING' | 'CHANGE' | 'PROBLEM' | 'OTHER'
export type TicketKind = 'DAMAGED' | 'MISSING_ITEM' | 'WRONG_ITEM' | 'DELIVERY' | 'RETURN_REFUND' | 'OTHER'
export type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED'

export const TICKET_KIND_LABEL: Record<TicketKind, string> = {
  DAMAGED: 'Damaged', MISSING_ITEM: 'Item missing', WRONG_ITEM: 'Wrong item', DELIVERY: 'Delivery', RETURN_REFUND: 'Return or refund', OTHER: 'Other',
}
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = { OPEN: 'Open', IN_PROGRESS: 'In progress', RESOLVED: 'Resolved' }

export interface InboxTicket {
  id: string; number: number; kind: TicketKind; summary: string; status: TicketStatus; source: 'AI' | 'STAFF'
  conversation_id: string | null; order_id: string | null; order_number: string | null
  customer_name: string | null; customer_phone: string | null; note: string | null
  created_at: string; updated_at: string; resolved_at: string | null; created_by_name: string | null; resolved_by_name: string | null
}
export interface AiOrderRequest { id: string; number: string; status: string; total: number; approved: boolean }

export interface AiInboxCounts { enabled: boolean; ACTIVE: number; ORDER_REQUEST: number; UNREPLIED: number; PREORDER?: number; TICKET: number; RESOLVED: number }
export interface AiInboxItem extends ConversationRow {
  ai: {
    queue: AiQueue; queue_at: string | null; mode: 'AI' | 'HUMAN'; intent: AiIntent | null; paused: boolean; collecting: boolean
    pending_kind: 'NEW_ORDER' | 'CHANGE_ORDER' | null; handoff_sent_at: string | null; reason: string | null; preorder?: string | null; replies: number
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
export const aiConversation = (id: string) => rpc<AiConversationView | null>('ai_conversation_view', { p_conversation: id })
export const aiTakeOver = (id: string) => rpc<AiConversationView>('ai_take_over', { p_conversation: id })
export const aiHandBack = (id: string) => rpc<AiConversationView>('ai_hand_back', { p_conversation: id })
export const aiRunsRecent = (limit = 30) => rpc<AiRun[]>('ai_runs_recent', { p_limit: limit })
export const aiResolve = (id: string, ticket = true) => rpc<AiConversationView>('ai_resolve', { p_conversation: id, p_ticket: ticket })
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
export const aiInboxList = (p: { queue: AiQueue; q?: string; platform?: string; limit?: number; offset?: number }) =>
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
export interface PreviewResult {
  replies: Array<{ kind: 'text' | 'image'; text?: string; url?: string; caption?: string; handoff?: boolean }>
  steps: AiStep[]
  state: PreviewState & { language: 'BN' | 'EN' | 'BANGLISH'; handed_over: string | null }
  /** Where the chat would go in AI Management. */
  route?: { queue: 'TICKET' | 'UNREPLIED' | 'PREORDER' | null; intent: AiIntent | null; handoff: boolean; ticket: string | null }
  transcripts: Array<{ index: number; text: string }>
  usage: { input: number; output: number }
  ms: number
}

export const aiPreview = (input: {
  platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP'; phone?: string | null; messages: PreviewMessage[]; state?: PreviewState
  overrides?: Partial<Pick<AiSettings, 'reply_language' | 'shop_notes' | 'handover_notes' | 'handoff_message' | 'order_after' | 'can_take_orders' | 'can_track_orders' | 'can_change_orders'>>
  /** Approved answers to try before they are saved (the AI Trainer's changes waiting for Go live). */
  extra_examples?: Array<{ customer: string; reply: string }>
}) => invokeFunction<PreviewResult>('inbox', { action: 'ai_preview', ...input })

// ---------------------------------------------------------------- Super Admin
/** Which company's model the AI assistant runs on (Super Admin chooses; each keeps its own key). */
export type AiProviderName = 'GEMINI' | 'OPENAI'
export interface AiService {
  enabled: boolean
  provider?: AiProviderName
  model: string
  /** The chosen provider's key. */
  has_key: boolean
  key_hint: string | null
  keys?: Record<AiProviderName, { has_key: boolean; hint: string | null }>
  can_manage: boolean
}
export const aiServiceStatus = () => invokeFunction<AiService>('platform-admin', { action: 'ai_service_status' })
export const aiServiceSave = (input: { enabled: boolean; model: string; provider?: AiProviderName; api_key?: string }) =>
  invokeFunction<{ ok: boolean; tested: boolean }>('platform-admin', { action: 'ai_service_save', ...input })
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
