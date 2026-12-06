// The AI assistant in Messaging: the store's settings and examples, one conversation's state (take over / let it
// reply), recent runs, the "Try it" preview, and Super Admin's Gemini key.
import { invokeFunction } from '@/lib/functions'
import { supabase } from '@/lib/supabase'

export type ReplyLanguage = 'AUTO' | 'BN' | 'EN' | 'BANGLISH'
export type ChannelBlock = 'PLATFORM_OFF' | 'OFF' | 'DISCONNECTED' | 'CHANNEL_OFF' | 'INSTAGRAM_PENDING' | 'COMMENT'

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
  updated_at?: string | null
}

export interface AiChannel {
  id: string; platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP'; name: string; username: string | null; status: string
  on: boolean; waiting_approval: boolean; live: boolean; block: ChannelBlock | null
}

export interface AiSettingsView {
  settings: AiSettings
  platform: { ready: boolean; enabled: boolean; has_key: boolean; model: string; instagram_approved: boolean }
  channels: AiChannel[]
  examples: number
  photos: { products: number; described: number; working: boolean }
  activity: { replies: number; orders: number; handovers: number; failed: number; with_person: number }
  shop_name: string | null
  can_manage: boolean
}

export interface AiExample {
  id: string; customer_text: string; reply_text: string; note: string | null; enabled: boolean
  source: 'MANUAL' | 'PREVIEW' | 'CHAT'; created_at: string; updated_at: string; created_by_name: string | null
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
export const aiExampleSave = (e: Partial<AiExample> & { customer_text: string; reply_text: string }) => rpc<AiExample>('ai_example_save', { p: e })
export const aiExampleDelete = (id: string) => rpc<void>('ai_example_delete', { p_id: id })
export const aiConversation = (id: string) => rpc<AiConversationView | null>('ai_conversation_view', { p_conversation: id })
export const aiTakeOver = (id: string) => rpc<AiConversationView>('ai_take_over', { p_conversation: id })
export const aiHandBack = (id: string) => rpc<AiConversationView>('ai_hand_back', { p_conversation: id })
export const aiRunsRecent = (limit = 30) => rpc<AiRun[]>('ai_runs_recent', { p_limit: limit })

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
  replies: Array<{ kind: 'text' | 'image'; text?: string; url?: string; caption?: string }>
  steps: AiStep[]
  state: PreviewState & { language: 'BN' | 'EN' | 'BANGLISH'; handed_over: string | null }
  transcripts: Array<{ index: number; text: string }>
  usage: { input: number; output: number }
  ms: number
}

export const aiPreview = (input: {
  platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP'; phone?: string | null; messages: PreviewMessage[]; state?: PreviewState
  overrides?: Partial<Pick<AiSettings, 'reply_language' | 'shop_notes' | 'handover_notes' | 'can_take_orders' | 'can_track_orders' | 'can_change_orders'>>
}) => invokeFunction<PreviewResult>('inbox', { action: 'ai_preview', ...input })

// ---------------------------------------------------------------- Super Admin
export interface AiService { enabled: boolean; model: string; instagram_approved: boolean; has_key: boolean; key_hint: string | null; can_manage: boolean }
export const aiServiceStatus = () => invokeFunction<AiService>('platform-admin', { action: 'ai_service_status' })
export const aiServiceSave = (input: { enabled: boolean; model: string; instagram_approved: boolean; api_key?: string }) =>
  invokeFunction<{ ok: boolean; tested: boolean }>('platform-admin', { action: 'ai_service_save', ...input })
export const aiServiceClear = () => invokeFunction<{ ok: boolean }>('platform-admin', { action: 'ai_service_clear' })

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
