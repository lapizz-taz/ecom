import { invokeFunction } from '@/lib/functions'
import { fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'
import type { BuilderChange, BuilderTurn, BuilderZone } from '../../supabase/functions/_shared/ai/builder-changes.ts'

// AI Messaging → AI Agent Builder: the setup chat, and Auto-Train (answers learnt from the team's own replies).

export type { BuilderChange, BuilderTurn, BuilderZone }

export const builderChat = (messages: BuilderTurn[]) =>
  invokeFunction<{ reply: string; changes: BuilderChange[]; ai: boolean }>('inbox', { action: 'builder_chat', messages })

export interface AutoTrainDraft { id: string; question: string; answer: string; category: string | null; created_at: string }
export interface AutoTrainView { last_at: string | null; approved: number; drafts: AutoTrainDraft[] }
export interface AutoTrainResult { saved: number; skipped: number; replies: number; chats: number; days: number; few: boolean }

const notInstalled = (e: unknown) => {
  const m = String((e as { message?: string; code?: string })?.message ?? '')
  return (e as { code?: string })?.code === 'PGRST202' || /Could not find the function|does not exist/i.test(m)
}

/** Auto-Train's drafts; null while SQL 29 is not run (the page then says so). */
export async function autoTrainView(): Promise<AutoTrainView | null> {
  const { data, error } = await supabase.rpc('ai_auto_train_view' as never)
  if (error) {
    if (notInstalled(error)) return null
    throw error
  }
  return fromJson<AutoTrainView | null>(data)
}

export const autoTrainRun = (days = 90) => invokeFunction<AutoTrainResult>('inbox', { action: 'auto_train', days })

const EXPLANATION = 'Auto-Train: learnt from your team\'s replies'

/** Approves a draft (with the owner's edits, if any): the AI may use it once the training is published. */
export async function autoTrainApprove(d: Pick<AutoTrainDraft, 'id' | 'question' | 'answer' | 'category'>) {
  const { error } = await supabase.rpc('ai_train_message' as never, {
    p: { id: d.id, customer_text: d.question, reply_text: d.answer, category: d.category ?? 'OTHER', explanation: EXPLANATION, status: 'APPROVED' },
  } as never)
  if (error) throw error
}

/** Keeps a draft's edits without approving it. */
export async function autoTrainEdit(d: Pick<AutoTrainDraft, 'id' | 'question' | 'answer' | 'category'>) {
  const { error } = await supabase.rpc('ai_train_message' as never, {
    p: { id: d.id, customer_text: d.question, reply_text: d.answer, category: d.category ?? 'OTHER', explanation: EXPLANATION, status: 'DRAFT' },
  } as never)
  if (error) throw error
}
