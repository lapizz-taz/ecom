import type { TrainingChanges, TrainingSnapshot } from '@/services/ai-training'

// Comparing two versions of the AI training, line by line, for the Version history page.

export interface DiffLine {
  /** Where the change is: Behaviour, Business information, Approved answers, Documents, Product map. */
  area: string
  label: string
  kind: 'added' | 'removed' | 'changed'
  before?: string
  after?: string
}

const SETTING_LABELS: Record<string, string> = {
  reply_language: 'Reply language', can_take_orders: 'Takes orders', can_track_orders: 'Tracks orders', can_change_orders: 'Changes pending orders',
  order_after: 'Where its orders go', shop_notes: 'Notes for the assistant', handover_notes: 'When your team takes over', handoff_message: 'Handoff message',
  greeting: 'Greeting', products: 'Showing products', preorder_products: 'Products open to pre-order',
}
export const CONFIG_LABELS: Record<string, string> = {
  personality: 'Personality', tone: 'Reply tone', reply_length: 'Reply length', sales_style: 'Sales behaviour', recommend: 'Product recommendations',
  order_rules: 'Order collection rules', customer_rules: 'Customer handling rules', never_say: 'Things it never says', instructions: 'Your own instructions',
}

const words = (k: string) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

/** A value as a person reads it: text as it is, yes/no, a list's size, or compact JSON. */
export function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'string') return v
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) return v.every((x) => typeof x === 'string') ? (v as string[]).join(', ') : `${v.length} item${v.length === 1 ? '' : 's'}`
  return JSON.stringify(v)
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

function objectLines(area: string, a: Record<string, unknown>, b: Record<string, unknown>, label: (k: string) => string, skip: string[] = []): DiffLine[] {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !skip.includes(k)).sort()
  return keys.flatMap((k): DiffLine[] => {
    const before = show(a[k]), after = show(b[k])
    if (same(a[k], b[k]) || before === after) return []
    return [{ area, label: label(k), kind: !before ? 'added' : !after ? 'removed' : 'changed', before: before || undefined, after: after || undefined }]
  })
}

function listLines<T>(area: string, a: T[], b: T[], key: (x: T) => string, label: (x: T) => string, text: (x: T) => string): DiffLine[] {
  const old = new Map(a.map((x) => [key(x), x]))
  const now = new Map(b.map((x) => [key(x), x]))
  const out: DiffLine[] = []
  for (const [k, x] of now) {
    const was = old.get(k)
    if (!was) out.push({ area, label: label(x), kind: 'added', after: text(x) })
    else if (text(was) !== text(x) || label(was) !== label(x)) out.push({ area, label: label(x), kind: 'changed', before: text(was), after: text(x) })
  }
  for (const [k, x] of old) if (!now.has(k)) out.push({ area, label: label(x), kind: 'removed', before: text(x) })
  return out
}

const short = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Every difference from version `a` (older) to version `b` (newer). */
export function compareTraining(a: TrainingSnapshot, b: TrainingSnapshot): DiffLine[] {
  const sa = a.settings ?? {}, sb = b.settings ?? {}
  return [
    ...objectLines('Behaviour', (sa.config ?? {}) as Record<string, unknown>, (sb.config ?? {}) as Record<string, unknown>, (k) => CONFIG_LABELS[k] ?? words(k)),
    ...objectLines('Behaviour', sa, sb, (k) => SETTING_LABELS[k] ?? words(k), ['config', 'knowledge']),
    ...objectLines('Business information', (sa.knowledge ?? {}) as Record<string, unknown>, (sb.knowledge ?? {}) as Record<string, unknown>, words),
    ...listLines('Approved answers', a.examples ?? [], b.examples ?? [], (x) => x.id, (x) => short(x.customer), (x) => x.reply),
    ...listLines('Documents', a.documents ?? [], b.documents ?? [], (x) => x.id, (x) => x.title, (x) => x.body),
    ...listLines('Product map', a.product_map ?? [], b.product_map ?? [], (x) => x.name, (x) => x.name,
      (x) => `${x.product_ids.length} product${x.product_ids.length === 1 ? '' : 's'}${x.words.length ? ` · ${x.words.join(', ')}` : ''}`),
  ]
}

/** The stored summary of a version's changes in a few words ("2 settings, 1 answer added, 1 document changed"). */
export function changesText(c: TrainingChanges | null | undefined): string {
  if (!c || !c.total) return ''
  const parts: string[] = []
  const n = c.settings?.length ?? 0
  if (n) parts.push(`${n} setting${n === 1 ? '' : 's'}`)
  const list = (x: { added: number; removed: number; changed: number } | undefined, one: string, many: string) => {
    if (!x) return
    for (const [count, verb] of [[x.added, 'added'], [x.changed, 'changed'], [x.removed, 'removed']] as const) {
      if (count) parts.push(`${count} ${count === 1 ? one : many} ${verb}`)
    }
  }
  list(c.examples, 'answer', 'answers')
  list(c.documents, 'document', 'documents')
  list(c.product_map, 'product group', 'product groups')
  return parts.join(', ')
}
