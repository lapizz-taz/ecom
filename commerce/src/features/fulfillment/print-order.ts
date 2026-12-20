/**
 * The order labels come out of the printer by invoice number or grouped by SKU (the owner, 20 Dec 2026: "print sticker
 * by invoice, print sticker grouped by SKU"). Packing follows the same serial (SQL 38 keeps each label's place in the
 * run). LISTED and PRODUCT are older runs' names, still read from the database; they are no longer offered.
 */
export type PrintSort = 'INVOICE' | 'SKU'
type RunSort = PrintSort | 'LISTED' | 'PRODUCT'

export const PRINT_SORTS: Array<{ id: PrintSort; label: string; short: string; hint: string }> = [
  { id: 'INVOICE', label: 'By invoice number', short: 'by invoice', hint: '1000, 1001, 1002 … in number order' },
  { id: 'SKU', label: 'Grouped by SKU', short: 'by SKU', hint: 'Same product and colour together, most pieces first down to 1 pc' },
]
const OLD: Record<string, string> = { LISTED: 'As listed', PRODUCT: 'By product' }
export const printSortLabel = (s: RunSort | string | null | undefined) =>
  PRINT_SORTS.find((p) => p.id === s)?.label ?? OLD[s ?? ''] ?? 'As listed'

const KEY = 'label_print_sort'
export function storedSort(): PrintSort {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'SKU' || v === 'PRODUCT') return 'SKU'
    return 'INVOICE'
  } catch {
    return 'INVOICE'
  }
}
export function rememberSort(s: PrintSort) {
  try { localStorage.setItem(KEY, s) } catch { /* private mode: not remembered */ }
}

type Line = {
  product_name?: string | null; variant_title?: string | null; sku?: string | null; quantity?: number | null
  product_id?: string | null; variant_id?: string | null
}
type Sortable = { order_number?: string | null; order_items?: Line[] | null }

const text = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()
/** The product a line is (its id, else its name) and the size or colour of it (its variant, else its SKU or option). */
const productOf = (l: Line) => l.product_id || `name:${norm(l.product_name)}`
const variantOf = (l: Line) => `${productOf(l)}|${l.variant_id || norm(l.sku) || norm(l.variant_title)}`
const qty = (l: Line) => Math.max(1, Math.floor(Number(l.quantity) || 1))

/**
 * The orders in print order.
 * By invoice: the order number in number order (1000 before 1001 before 1010; ATH-1000 likewise), ties as listed.
 * Grouped by SKU (the owner, 20 Dec 2026: "most quantity to 1 pcs, same product follows, even the colour"): orders of
 * the same product come one after another, the product with the most pieces in the run first; inside a product, the
 * same colour or size together, the one with the most pieces first; inside that, orders of only that item first, from
 * the most pieces down to 1 pc, then orders that also hold other items (the same mix together); ties by invoice number.
 * An order sits with its biggest item (most pieces; on a tie the item more of the run has).
 */
export function sortForPrint<T extends Sortable>(orders: T[], by: RunSort): T[] {
  const index = new Map(orders.map((o, i) => [o, i]))
  const byNumber = (a: T, b: T) => text.compare(a.order_number ?? '', b.order_number ?? '') || index.get(a)! - index.get(b)!
  if (by === 'INVOICE') return [...orders].sort(byNumber)
  if (by !== 'SKU' && by !== 'PRODUCT') return orders

  // Pieces of each product and of each size or colour across the whole run.
  const productPcs = new Map<string, number>()
  const variantPcs = new Map<string, number>()
  for (const o of orders) {
    for (const l of o.order_items ?? []) {
      productPcs.set(productOf(l), (productPcs.get(productOf(l)) ?? 0) + qty(l))
      variantPcs.set(variantOf(l), (variantPcs.get(variantOf(l)) ?? 0) + qty(l))
    }
  }
  const label = (l: Line) => [l.product_name ?? '', l.variant_title ?? '', l.sku ?? '']
  const byLabel = (a: Line, b: Line) => {
    const la = label(a), lb = label(b)
    for (let k = 0; k < la.length; k++) { const c = text.compare(la[k], lb[k]); if (c) return c }
    return 0
  }
  // An item before another: more pieces of it in the order, then more of its product and its colour in the run, then by name.
  const biggerFirst = (a: Line, b: Line) =>
    qty(b) - qty(a)
    || (productPcs.get(productOf(b)) ?? 0) - (productPcs.get(productOf(a)) ?? 0)
    || (variantPcs.get(variantOf(b)) ?? 0) - (variantPcs.get(variantOf(a)) ?? 0)
    || byLabel(a, b)

  const info = new Map(orders.map((o) => {
    const lines = [...(o.order_items ?? [])].sort(biggerFirst)
    const main = lines[0]
    const only = main ? lines.every((l) => variantOf(l) === variantOf(main)) : true
    const pcs = main ? lines.filter((l) => variantOf(l) === variantOf(main)).reduce((s, l) => s + qty(l), 0) : 0
    // The rest of a mixed order, in one fixed order, so the same mix sits together.
    const rest = lines.filter((l) => !main || variantOf(l) !== variantOf(main)).map((l) => `${variantOf(l)}×${qty(l)}`).sort().join(',')
    return [o, { main, only, pcs, rest }]
  }))

  return [...orders].sort((a, b) => {
    const A = info.get(a)!
    const B = info.get(b)!
    if (!A.main || !B.main) return A.main ? -1 : B.main ? 1 : byNumber(a, b)
    return (productPcs.get(productOf(B.main)) ?? 0) - (productPcs.get(productOf(A.main)) ?? 0)
      || text.compare(A.main.product_name ?? '', B.main.product_name ?? '')
      || text.compare(productOf(A.main), productOf(B.main))
      || (variantPcs.get(variantOf(B.main)) ?? 0) - (variantPcs.get(variantOf(A.main)) ?? 0)
      || byLabel(A.main, B.main)
      || text.compare(variantOf(A.main), variantOf(B.main))
      || Number(B.only) - Number(A.only)
      || B.pcs - A.pcs
      || text.compare(A.rest, B.rest)
      || byNumber(a, b)
  })
}
