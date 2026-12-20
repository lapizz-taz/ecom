/**
 * The order labels come out of the printer by invoice number or grouped by SKU (the owner, 20 Dec 2026: "print sticker
 * by invoice, print sticker grouped by SKU"). Packing follows the same serial (SQL 38 keeps each label's place in the
 * run). LISTED and PRODUCT are older runs' names, still read from the database; they are no longer offered.
 */
export type PrintSort = 'INVOICE' | 'SKU'
type RunSort = PrintSort | 'LISTED' | 'PRODUCT'

export const PRINT_SORTS: Array<{ id: PrintSort; label: string; short: string; hint: string }> = [
  { id: 'INVOICE', label: 'By invoice number', short: 'by invoice', hint: '1000, 1001, 1002 … in number order' },
  { id: 'SKU', label: 'Grouped by SKU', short: 'by SKU', hint: 'Orders with the same products come out one after another' },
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

type Line = { product_name?: string | null; variant_title?: string | null; sku?: string | null; quantity?: number | null }
type Sortable = { order_number?: string | null; order_items?: Line[] | null }

const text = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** A line's sort fields: lines with a SKU first, then the SKU, then the name and size or colour. */
const lineKey = (l: Line): string[] => {
  const sku = l.sku?.trim() ?? ''
  return [sku ? '0' : '1', sku, l.product_name ?? '', l.variant_title ?? '']
}
const compareLine = (a: string[], b: string[]) => {
  for (let k = 0; k < a.length; k++) {
    const c = text.compare(a[k], b[k])
    if (c) return c
  }
  return 0
}

/**
 * The orders in print order.
 * By invoice: the order number in number order (1000 before 1001 before 1010; ATH-1000 likewise), ties as listed.
 * Grouped by SKU: each order's lines sorted, then orders compared line by line, so orders holding the same products sit
 * next to each other (one-product orders of a SKU before mixed ones), and within one group by invoice number.
 */
export function sortForPrint<T extends Sortable>(orders: T[], by: RunSort): T[] {
  const index = new Map(orders.map((o, i) => [o, i]))
  const byNumber = (a: T, b: T) => text.compare(a.order_number ?? '', b.order_number ?? '') || index.get(a)! - index.get(b)!
  if (by === 'INVOICE') return [...orders].sort(byNumber)
  if (by !== 'SKU' && by !== 'PRODUCT') return orders
  const keys = new Map(orders.map((o) => [o, (o.order_items ?? []).map(lineKey).sort(compareLine)]))
  return [...orders].sort((a, b) => {
    const la = keys.get(a)!
    const lb = keys.get(b)!
    const n = Math.max(la.length, lb.length)
    for (let k = 0; k < n; k++) {
      if (la[k] === undefined) return -1
      if (lb[k] === undefined) return 1
      const c = compareLine(la[k], lb[k])
      if (c) return c
    }
    return byNumber(a, b)
  })
}
