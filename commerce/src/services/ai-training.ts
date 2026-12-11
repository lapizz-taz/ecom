import { fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'

// AI Messaging → AI Trainer → Version history. What the owner edits is a draft; customers are answered from the
// published version; every version is kept and an old one comes back as a new version.

const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never)
  if (error) throw error
  return fromJson<T>(data)
}

/** How the agent behaves (part of the training). Empty or missing means "no preference". */
export interface TrainingConfig {
  personality?: string
  tone?: 'FRIENDLY' | 'PROFESSIONAL' | 'PLAYFUL' | 'FORMAL'
  reply_length?: 'SHORT' | 'BALANCED' | 'DETAILED'
  sales_style?: 'SOFT' | 'BALANCED' | 'ACTIVE'
  recommend?: 'WHEN_ASKED' | 'SUGGEST' | 'UPSELL'
  order_rules?: string
  customer_rules?: string
  never_say?: string
  instructions?: string
}

export interface TrainingExample { id: string; customer: string; reply: string; note: string | null; category: string | null; explanation: string | null }
export interface TrainingDocument { id: string; title: string; body: string }
export interface TrainingGroup { name: string; words: string[]; product_ids: string[] }
export interface TrainingSnapshot {
  settings: Record<string, unknown> & { config?: TrainingConfig; knowledge?: Record<string, unknown> }
  examples: TrainingExample[]
  documents: TrainingDocument[]
  product_map: TrainingGroup[]
}

export interface ListChange { added: number; removed: number; changed: number }
export interface TrainingChanges { settings?: string[]; examples?: ListChange; documents?: ListChange; product_map?: ListChange; total?: number }
export interface TrainingCounts { examples: number; documents: number; groups: number }

export interface TrainingVersion {
  id: string
  number: number
  name: string
  note: string | null
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED'
  changes: TrainingChanges
  based_on_number: number | null
  created_at: string
  created_by_name: string | null
  published_at: string | null
  published_by_name: string | null
  counts: TrainingCounts
}

export interface TrainingView {
  can_manage: boolean
  config: TrainingConfig
  published: { id: string; number: number; name: string; published_at: string | null; published_by_name: string | null } | null
  /** What the draft has that the published version does not; null before the first version. */
  unpublished: TrainingChanges | null
  unsaved: boolean
  counts: TrainingCounts
  versions: TrainingVersion[]
  audit: Array<{ action: string; version_number: number | null; detail: string | null; at: string; by_name: string | null }>
  /** Versions in the trash (absent until SQL 19 is run): kept `trash_days` days, then deleted. */
  trash?: TrashedVersion[]
  trash_days?: number
  saved?: string
}

export interface TrashedVersion {
  id: string
  number: number
  name: string
  note: string | null
  status: 'DRAFT' | 'ARCHIVED'
  created_at: string
  trashed_at: string
  trashed_by_name: string | null
  delete_at: string
  days_left: number
}

export interface TrainingVersionFull { id: string; number: number | null; name: string; note?: string | null; status: string; snapshot: TrainingSnapshot }

export const trainingView = () => rpc<TrainingView>('ai_training_view')
/** 'draft', 'published' or a version's id. */
export const trainingGet = (version: string) => rpc<TrainingVersionFull>('ai_training_get', { p_version: version })
export const trainingSave = (name: string, note: string) => rpc<TrainingView>('ai_training_save', { p_name: name || null, p_note: note || null })
export const trainingPublish = (version: string | null, name = '', note = '') =>
  rpc<TrainingView>('ai_training_publish', { p_version: version, p_name: name || null, p_note: note || null })
export const trainingRestore = (version: string, name = '') => rpc<TrainingView>('ai_training_restore', { p_version: version, p_name: name || null })
export const trainingRename = (version: string, name: string, note: string) => rpc<TrainingView>('ai_training_rename', { p_version: version, p_name: name, p_note: note || null })
/** Move a version to the trash (never the published one): it waits there 14 days, then it is deleted. */
export const trainingTrash = (version: string) => rpc<TrainingView>('ai_training_trash', { p_version: version })
/** Put a version back from the trash. */
export const trainingUntrash = (version: string) => rpc<TrainingView>('ai_training_untrash', { p_version: version })
export const trainingConfigSave = (config: TrainingConfig) => rpc<TrainingView>('ai_training_config_save', { p: config })

/** True before SQL 12 is run: the pages then leave versions out and nothing else changes. */
export const versionsNotInstalled = (e: unknown) => /ai_training_|PGRST202|42883|does not exist|Could not find the function/i.test(e instanceof Error ? e.message : JSON.stringify(e ?? ''))
