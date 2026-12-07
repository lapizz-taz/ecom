// AI Product Map → Make groups for me: the shop's products in groups by what they are (Ring, Saree, Lipstick…),
// from their names, categories and tags, each with the words Bangladeshi customers use for it in English, Banglish and
// Bangla. The owner can rename, move and add words afterwards; nothing is saved until they press Save.
import type { MapGroup, MapProduct } from '@/services/ai-trainer'
import { PRODUCT_TYPES } from '../../../supabase/functions/_shared/inbox/product-types.ts'

export { PRODUCT_TYPES }

const norm = (s: string | null | undefined) => ` ${(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `

/** The kind of product a text names, the longest key first ("smart watch" before "watch", "earring" never "ring"). */
export function productType(text: string): (typeof PRODUCT_TYPES)[number] | null {
  const t = norm(text)
  let best: { type: (typeof PRODUCT_TYPES)[number]; len: number } | null = null
  for (const type of PRODUCT_TYPES) {
    for (const k of type.keys) {
      if (t.includes(` ${k} `) && (!best || k.length > best.len)) best = { type, len: k.length }
    }
  }
  return best?.type ?? null
}

const singular = (w: string) => (w.length > 4 && /(ses|xes|zes|hes)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)
const title = (w: string) => w.charAt(0).toUpperCase() + w.slice(1)

/**
 * The groups: a product goes to the kind its name names, else its category's, else its tags'; the rest by their
 * category, or by a last word of the name two products or more share, or under Other.
 */
export function buildGroups(products: MapProduct[]): MapGroup[] {
  const groups = new Map<string, MapGroup>()
  const add = (name: string, words: string[], id: string) => {
    const key = name.toLowerCase()
    const g = groups.get(key) ?? { name, words: [...new Set(words.map((w) => w.toLowerCase()))], product_ids: [] }
    g.product_ids.push(id)
    groups.set(key, g)
  }
  const rest: MapProduct[] = []
  for (const p of products) {
    const type = productType(p.name) ?? productType(p.category ?? '') ?? productType(p.tags.join(' '))
    if (type) add(type.name, type.words, p.id)
    else rest.push(p)
  }
  // Last words shared by two products or more ("Silk Scarf", "Cotton Scarf" → Scarf).
  const lastWord = (p: MapProduct) => singular(norm(p.name).trim().split(' ').filter((w) => w.length >= 3 && !/^\d+$/.test(w)).at(-1) ?? '')
  const shared = new Map<string, number>()
  for (const p of rest) { const w = lastWord(p); if (w) shared.set(w, (shared.get(w) ?? 0) + 1) }
  for (const p of rest) {
    if (p.category?.trim()) { add(p.category.trim(), [p.category.trim().toLowerCase()], p.id); continue }
    const w = lastWord(p)
    if (w && (shared.get(w) ?? 0) >= 2) add(title(w), [w], p.id)
    else add('Other', [], p.id)
  }
  return [...groups.values()].sort((a, b) => (a.name === 'Other' ? 1 : b.name === 'Other' ? -1 : b.product_ids.length - a.product_ids.length || a.name.localeCompare(b.name)))
}

/** What changed between two maps, in a line for Recent changes. */
export function describeMapChange(before: MapGroup[], after: MapGroup[]): string {
  if (!before.length && after.length) return `Made ${after.length} group${after.length === 1 ? '' : 's'}`
  const parts: string[] = []
  const b = new Map(before.map((g) => [g.name.toLowerCase(), g]))
  const a = new Map(after.map((g) => [g.name.toLowerCase(), g]))
  const added = after.filter((g) => !b.has(g.name.toLowerCase()))
  const removed = before.filter((g) => !a.has(g.name.toLowerCase()))
  if (added.length) parts.push(`added ${added.map((g) => g.name).slice(0, 3).join(', ')}${added.length > 3 ? ` and ${added.length - 3} more` : ''}`)
  if (removed.length) parts.push(`removed ${removed.map((g) => g.name).slice(0, 3).join(', ')}${removed.length > 3 ? ` and ${removed.length - 3} more` : ''}`)
  const where = (m: MapGroup[]) => new Map(m.flatMap((g) => g.product_ids.map((id) => [id, g.name.toLowerCase()] as const)))
  const wb = where(before)
  const wa = where(after)
  const moved = [...wa].filter(([id, g]) => wb.has(id) && wb.get(id) !== g).length + [...wa.keys()].filter((id) => !wb.has(id)).length
  if (moved) parts.push(`placed ${moved} product${moved === 1 ? '' : 's'}`)
  const words = after.reduce((n, g) => { const old = b.get(g.name.toLowerCase()); return n + (old ? g.words.filter((w) => !old.words.includes(w)).length : 0) }, 0)
  if (words) parts.push(`added ${words} word${words === 1 ? '' : 's'}`)
  const s = parts.join('; ') || 'Saved the product map'
  return s.charAt(0).toUpperCase() + s.slice(1)
}
