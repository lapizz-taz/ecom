/**
 * The order labels come out of the printer (the owner, 16 Dec 2026): as listed, by SKU or by product. Orders with the
 * same products come out together, and packing follows the same serial (SQL 38 keeps each label's place in the run).
 */
export type PrintSort = 'LISTED' | 'SKU' | 'PRODUCT'

export const PRINT_SORTS: Array<{ id: PrintSort; label: string; hint: string }> = [
  { id: 'LISTED', label: 'As listed', hint: 'In the order they are in the list' },
  { id: 'SKU', label: 'By SKU', hint: 'Orders with the same SKU together' },
  { id: 'PRODUCT', label: 'By product', hint: 'Orders with the same product together, A to Z' },
]
export const printSortLabel = (s: PrintSort | string | null | undefined) => PRINT_SORTS.find((p) => p.id === s)?.label ?? 'As listed'

const KEY = 'label_print_sort'
export function storedSort(): PrintSort {
  try {
    const v = localStorage.getItem(KEY)
    return PRINT_SORTS.some((p) => p.id === v) ? (v as PrintSort) : 'LISTED'
  } catch {
    return 'LISTED'
  }
}
export function rememberSort(s: PrintSort) {
  try { localStorage.setItem(KEY, s) } catch { /* private mode: not remembered */ }
}

type Line = { product_name?: string | null; variant_title?: string | null; sku?: string | null; quantity?: number | null }
type Sortable = { order_number?: string | null; order_items?: Line[] | null }

const text = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** A line's sort fields: by SKU, lines with a SKU first; by product, the name first. */
const lineKey = (l: Line, by: PrintSort): string[] => {
  const sku = l.sku?.trim() ?? ''
  return by === 'SKU'
    ? [sku ? '0' : '1', sku, l.product_name ?? '', l.variant_title ?? '']
    : [l.product_name ?? '', l.variant_title ?? '', sku]
}
const compareLine = (a: string[], b: string[]) => {
  for (let k = 0; k < a.length; k++) {
    const c = text.compare(a[k], b[k])
    if (c) return c
  }
  return 0
}

/**
 * The orders in print order. By SKU or product: the order's lines sorted, then orders compared line by line, so orders
 * holding the same products sit next to each other (one-product orders of a product before mixed ones); ties keep the
 * order they were listed in. As listed: unchanged.
 */
export function sortForPrint<T extends Sortable>(orders: T[], by: PrintSort): T[] {
  if (by === 'LISTED') return orders
  const keys = new Map(orders.map((o, i) => [o, { i, lines: (o.order_items ?? []).map((l) => lineKey(l, by)).sort(compareLine) }]))
  return [...orders].sort((a, b) => {
    const ka = keys.get(a)!
    const kb = keys.get(b)!
    const n = Math.max(ka.lines.length, kb.lines.length)
    for (let k = 0; k < n; k++) {
      if (ka.lines[k] === undefined) return -1
      if (kb.lines[k] === undefined) return 1
      const c = compareLine(ka.lines[k], kb.lines[k])
      if (c) return c
    }
    return ka.i - kb.i
  })
}
