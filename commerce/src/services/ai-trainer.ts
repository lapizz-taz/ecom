import { invokeFunction } from '@/lib/functions'
import { fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'
import type { ProposedChange, TrainerChange } from '../../supabase/functions/_shared/ai/trainer.ts'

// AI assistant → AI Product Map (groups of products with the words customers use) and AI Trainer (the setup plan,
// teaching by chatting with Go live and Undo, and the Full check).

const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never)
  if (error) throw error
  return fromJson<T>(data)
}

// ---------------------------------------------------------------- product map
export interface MapGroup { name: string; words: string[]; product_ids: string[] }
export interface MapProduct { id: string; name: string; category: string | null; brand: string | null; tags: string[]; price: number | null; image_url: string | null }
export interface MapChange { id: string; summary: string; groups: number; products: number; created_at: string; by: string | null }
export interface ProductMapView { groups: MapGroup[]; saved: boolean; updated_at: string | null; can_manage: boolean; products: MapProduct[]; changes: MapChange[] }
export interface Recommendation {
  groups: Array<{ name: string; word: string; count: number }>
  products: Array<{ product_id: string; name: string; group?: string; price_min: number | null; price_max: number | null; in_stock: boolean; image_url: string | null }>
}

export const productMapView = () => rpc<ProductMapView>('ai_product_map_view')
export const productMapSave = (groups: MapGroup[], summary: string) => rpc<ProductMapView>('ai_product_map_save', { p_groups: groups, p_summary: summary })
export const productRecommend = (q: string) => rpc<Recommendation>('ai_product_recommend', { p_query: q })

// ---------------------------------------------------------------- trainer
export interface TrainerFacts {
  platform_ready: boolean; ai_on: boolean; ai_channels: number; setup_done: boolean; reply_language: string
  can_take_orders: boolean; can_track_orders: boolean; can_change_orders: boolean; order_after: string; pause_minutes: number
  handoff_assignee: boolean; handover_notes: boolean; shop_notes: number; knowledge: string[]; common_questions: number
  approved_answers: number; suggested_answers: number; unanswered_14d: number; documents: number; products: number; products_described: number
  map_groups: number; delivery_zones: number; channels: number; comment_channels: number; comment_public: boolean; comment_private: boolean
  comment_removal: boolean; follow_up: boolean; automations: number; welcome_automation: boolean; ad_automation: boolean; no_reply_automation: boolean
  preview_runs_30d: number; pending_changes: number; last_check: { score: number; passed: number; total: number; at: string } | null
}
export interface PracticeResult { stage: string; question: string; reply: string; handoff: boolean; score: number; verdict: string; teach: string | null }
export interface TrainerCheck { id: string; score: number; passed: number; total: number; with_changes: boolean; created_at: string; results: PracticeResult[]; by: string | null }
export interface TrainerView { can_manage: boolean; facts: TrainerFacts; pending: TrainerChange[]; recent: TrainerChange[]; checks: TrainerCheck[] }

export const trainerView = () => rpc<TrainerView>('ai_trainer_view')
export const trainerGoLive = () => rpc<number>('ai_trainer_go_live')
export const trainerDiscard = (id?: string) => rpc<number>('ai_trainer_discard', { p_id: id ?? null })
export const trainerUndo = (id: string) => rpc<TrainerChange>('ai_trainer_undo', { p_id: id })
export const trainerStage = (change: ProposedChange & { instruction?: string }) =>
  rpc<TrainerChange>('ai_trainer_stage', { p: { kind: change.kind, title: change.title, instruction: change.instruction ?? null, payload: change.payload } })
export const trainerPropose = (instruction: string) =>
  invokeFunction<{ change: TrainerChange; reply: string; ai: boolean }>('inbox', { action: 'trainer_propose', instruction })
export const trainerCheck = (withChanges: boolean) =>
  invokeFunction<{ id: string; score: number; passed: number; total: number; created_at: string; results: PracticeResult[] }>('inbox', { action: 'trainer_check', with_changes: withChanges })
