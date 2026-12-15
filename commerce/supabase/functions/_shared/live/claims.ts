/**
 * Facebook Live selling (SQL 33, 15 Dec 2026): what a comment on a live video claims, and what the customer is told.
 *
 * A code is the shop's own word for a product in this live ("R12" = Moon Ring), so reading it is exact, not a guess:
 * "R12 M", "r-12 size m 2ta", "R 12 x2", "N5, R12 7" and Bangla digits ("R১২") all name their codes. What follows a code,
 * up to the next code, is about that code: a size or colour of the product (matched against its own sizes and colours)
 * and how many (x2, 2x, 2pcs, 2 ta, 2টা, qty 2, or a bare 2 to 20 that is not one of its sizes).
 */

export interface LiveVariant { id: string; title: string; size?: string | null; color?: string | null; options?: Record<string, unknown> | null }
export interface LiveCode { id: string; code: string; product_name: string; variant_id?: string | null; variants: LiveVariant[] }
export interface ParsedClaim { code_id: string; variant_id?: string; option_text?: string; quantity: number }

const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯'
const toAscii = (s: string) => s.replace(/[০-৯]/g, (d) => String(BANGLA_DIGITS.indexOf(d)))
const norm = (s: string) => toAscii(s).toLowerCase().normalize('NFKC')

/** The words of a comment, Bangla words kept whole, "2ta"/"2টা" split into a number and its word. */
function words(text: string): string[] {
  return norm(text)
    .replace(/(\d)(টা|টি|ta|ti|pcs|pc|piece|pieces|p)\b/g, '$1 $2')
    .replace(/(\d)(টা|টি)/g, '$1 $2')
    .split(/[^a-z0-9ঀ-৿×]+/u)
    .filter(Boolean)
}

/** Every word a variant answers to: its title's parts, its size, its colour and its option values. */
function variantWords(v: LiveVariant): string[] {
  const out = new Set<string>()
  const add = (x: unknown) => {
    if (typeof x !== 'string' && typeof x !== 'number') return
    const s = norm(String(x)).trim()
    if (!s || s === 'default' || s === 'default title') return
    out.add(s)
    for (const part of s.split(/\s*[/|,-]\s*/)) if (part) out.add(part)
  }
  add(v.title)
  add(v.size)
  add(v.color)
  for (const val of Object.values(v.options ?? {})) add(val)
  return [...out]
}

const QTY_WORDS = new Set(['টা', 'টি', 'ta', 'ti', 'pcs', 'pc', 'piece', 'pieces', 'p'])

/** How many a segment asks for: an explicit count first, else a bare 2 to 20 that is not a size. */
function quantityOf(seg: string[], sizeWords: Set<string>): number {
  for (let i = 0; i < seg.length; i++) {
    const w = seg[i]
    const m = /^[x×](\d{1,2})$/.exec(w) ?? /^(\d{1,2})[x×]$/.exec(w)
    if (m) return clampQty(Number(m[1]))
    if ((w === 'x' || w === '×' || w === 'qty' || w === 'quantity') && /^\d{1,2}$/.test(seg[i + 1] ?? '')) return clampQty(Number(seg[i + 1]))
    if (/^\d{1,2}$/.test(w) && QTY_WORDS.has(seg[i + 1] ?? '')) return clampQty(Number(w))
  }
  for (const w of seg) {
    if (/^\d{1,2}$/.test(w) && !sizeWords.has(w)) {
      const n = Number(w)
      if (n >= 2 && n <= 20) return n
    }
  }
  return 1
}
const clampQty = (n: number) => Math.min(99, Math.max(1, n || 1))

/** The variant the segment names: the one matching the most of its words; none when two match equally. */
function variantOf(seg: string[], code: LiveCode): { variant_id?: string; option_text?: string } {
  if (code.variant_id) return { variant_id: code.variant_id }
  const variants = code.variants ?? []
  if (variants.length === 1) return { variant_id: variants[0].id }
  const segSet = new Set(seg)
  // Two-word values ("free size", "rose gold") count as one.
  const pairs = new Set(seg.slice(0, -1).map((w, i) => `${w} ${seg[i + 1]}`))
  let best: { v: LiveVariant; score: number; hit: string[] } | null = null
  let tie = false
  for (const v of variants) {
    const hit = variantWords(v).filter((w) => segSet.has(w) || pairs.has(w))
    if (!hit.length) continue
    const score = hit.length
    if (!best || score > best.score) { best = { v, score, hit }; tie = false } else if (score === best.score) tie = true
  }
  if (!best) return {}
  const option_text = [...new Set(best.hit)].join(' ').slice(0, 60)
  return tie ? { option_text } : { variant_id: best.v.id, option_text }
}

/** The claims in a comment, one per code named (the same code and size twice adds up). */
export function parseLiveComment(text: string | null | undefined, codes: LiveCode[]): ParsedClaim[] {
  if (!text || !codes.length) return []
  const byCode = new Map(codes.map((c) => [c.code.toUpperCase(), c]))
  const w = words(text)
  const starts: Array<{ at: number; len: number; code: LiveCode }> = []
  for (let i = 0; i < w.length; i++) {
    const one = byCode.get(w[i].toUpperCase())
    if (one) { starts.push({ at: i, len: 1, code: one }); continue }
    // "R 12", "R-12", "r_12": letters then digits as two words.
    if (/^[a-z]+$/.test(w[i]) && /^\d+$/.test(w[i + 1] ?? '')) {
      const two = byCode.get((w[i] + w[i + 1]).toUpperCase())
      if (two) { starts.push({ at: i, len: 2, code: two }); i++ }
    }
  }
  const out: ParsedClaim[] = []
  starts.forEach((s, k) => {
    const end = k + 1 < starts.length ? starts[k + 1].at : w.length
    const seg = w.slice(s.at + s.len, end)
    const sizeWords = new Set(s.code.variants.flatMap(variantWords))
    const quantity = quantityOf(seg, sizeWords)
    const v = variantOf(seg, s.code)
    const same = out.find((c) => c.code_id === s.code.id && c.variant_id === v.variant_id && c.option_text === v.option_text)
    if (same) same.quantity = clampQty(same.quantity + quantity)
    else out.push({ code_id: s.code.id, quantity, ...(v.variant_id ? { variant_id: v.variant_id } : {}), ...(v.option_text ? { option_text: v.option_text } : {}) })
  })
  return out
}

// ---------------------------------------------------------------- what the customer is told
export interface SavedClaim { claim_id: string | null; duplicate: boolean; status: 'NEW' | 'NEEDS_SIZE' | 'SOLD_OUT'; code: string; product_name: string; variant_title: string | null; sizes: string[]; quantity: number }

const firstName = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || 'there'
const itemText = (c: SavedClaim) => `${c.product_name}${c.variant_title && c.variant_title !== 'Default' ? ` (${c.variant_title})` : ''} × ${c.quantity}`

/**
 * The one private message for a comment (Meta allows one per comment): the shop's own words for what was claimed,
 * then a size question for each claim without one, then what is sold out. Null when nothing new was claimed.
 */
export function liveDm(template: string, name: string | null | undefined, claims: SavedClaim[]): string | null {
  const fresh = claims.filter((c) => !c.duplicate)
  if (!fresh.length) return null
  const open = fresh.filter((c) => c.status !== 'SOLD_OUT')
  const sold = fresh.filter((c) => c.status === 'SOLD_OUT')
  const first = firstName(name)
  const lines: string[] = []
  if (open.length) lines.push(template.replaceAll('{name}', first).replaceAll('{items}', open.map(itemText).join(', ')))
  for (const c of open.filter((x) => x.status === 'NEEDS_SIZE')) {
    const sizes = c.sizes.filter((s) => s && s !== 'Default')
    lines.push(`Which size or colour of ${c.product_name} would you like?${sizes.length ? ` ${sizes.join(', ')}` : ''}`)
  }
  if (sold.length) {
    lines.push(`${open.length ? '' : `Sorry ${first}, `}${sold.map((c) => `${c.product_name}${c.variant_title && c.variant_title !== 'Default' ? ` (${c.variant_title})` : ''}`).join(', ')} ${sold.length > 1 ? 'are' : 'is'} sold out${open.length ? '.' : '. Thank you for joining our live.'}`)
  }
  return lines.join('\n\n').slice(0, 640)
}

/** The reply under the comment, when the shop wrote one and something was claimed. */
export function livePublic(template: string | null | undefined, name: string | null | undefined, claims: SavedClaim[]): string | null {
  const t = template?.trim()
  if (!t || !claims.some((c) => !c.duplicate && c.status !== 'SOLD_OUT')) return null
  return t.replaceAll('{name}', firstName(name)).slice(0, 300)
}

/** What the chat the private message starts is about, for the team and the AI assistant. */
export function liveChatTitle(liveTitle: string, claims: SavedClaim[]): string {
  const open = claims.filter((c) => !c.duplicate && c.status !== 'SOLD_OUT')
  return `Claimed in the live "${liveTitle}": ${open.map(itemText).join(', ')}`.slice(0, 300)
}
