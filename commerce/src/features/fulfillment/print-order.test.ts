import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { printSortLabel, sortForPrint, storedSort } from './print-order'

const o = (n: string, ...lines: Array<[string, string?, number?]>) => ({
  order_number: n,
  order_items: lines.map(([name, sku, quantity]) => ({ product_name: name, sku: sku ?? null, quantity: quantity ?? 1 })),
})
// A line with a product and a colour: [product, colour, pieces].
const v = (n: string, ...lines: Array<[string, string, number]>) => ({
  order_number: n,
  order_items: lines.map(([p, colour, quantity]) => ({ product_id: p, product_name: p, variant_id: `${p}-${colour}`, variant_title: colour, quantity })),
})
const numbers = (r: Array<{ order_number: string }>) => r.map((x) => x.order_number)

describe('sortForPrint', () => {
  const orders = [
    o('1005', ['Moon Ring', 'MR-2']),
    o('1002', ['Anklet', 'AK-9']),
    o('1010', ['Moon Ring', 'MR-2'], ['Anklet', 'AK-9']),
    o('1004', ['Moon Ring', 'MR-10']),
    o('1001', ['Moon Ring', 'MR-2']),
  ]
  it('by invoice: the order number in number order, whatever the list order', () => {
    expect(numbers(sortForPrint(orders, 'INVOICE'))).toEqual(['1001', '1002', '1004', '1005', '1010'])
  })
  it('by invoice: a prefix and an exchange number sort by their number', () => {
    expect(numbers(sortForPrint([o('ATH-1010'), o('ATH-999'), o('ATH-1001-E1'), o('ATH-1001')], 'INVOICE')))
      .toEqual(['ATH-999', 'ATH-1001', 'ATH-1001-E1', 'ATH-1010'])
  })
  it('grouped by SKU: the product with most pieces first, its orders together, single-item before mixed, then by invoice', () => {
    // Moon Ring has 4 pieces in the run (MR-2: 3, MR-10: 1), Anklet 2. MR-2 alone (1001, 1005), MR-2 + anklet (1010), MR-10, then the anklet.
    expect(numbers(sortForPrint(orders, 'SKU'))).toEqual(['1001', '1005', '1010', '1004', '1002'])
  })
  it('three orders of the same product come out one after another', () => {
    const r = sortForPrint([o('1', ['Moon Ring', 'MR-2']), o('2', ['Anklet', 'AK-9']), o('3', ['Moon Ring', 'MR-2']), o('4', ['Bangle', 'BG-1']), o('5', ['Moon Ring', 'MR-2'])], 'SKU')
    expect(numbers(r)).toEqual(['1', '3', '5', '2', '4'])
  })
  it('most pieces first down to 1 pc, the same colour together, the colour with most pieces first', () => {
    const r = sortForPrint([
      v('1001', ['Bracelet', 'Gold', 1]),
      v('1002', ['Bracelet', 'Silver', 2]),
      v('1003', ['Ring', 'Gold', 1]),
      v('1004', ['Bracelet', 'Gold', 3]),
      v('1005', ['Bracelet', 'Silver', 1]),
      v('1006', ['Bracelet', 'Gold', 2]),
      v('1007', ['Bracelet', 'Gold', 1]),
    ], 'SKU')
    // Bracelet 10 pcs before Ring 1; Gold 7 before Silver 3; 3 pcs, 2 pcs, then the 1 pc orders by invoice.
    expect(numbers(r)).toEqual(['1004', '1006', '1001', '1007', '1002', '1005', '1003'])
  })
  it('a mixed order sits with its biggest item, after the orders of only that item', () => {
    const r = sortForPrint([
      v('1', ['Bracelet', 'Gold', 1], ['Ring', 'Gold', 2]),
      v('2', ['Ring', 'Gold', 1]),
      v('3', ['Ring', 'Gold', 2]),
      v('4', ['Bracelet', 'Gold', 1]),
    ], 'SKU')
    expect(numbers(r)).toEqual(['3', '2', '1', '4'])
  })
  it('an old run name still sorts', () => {
    expect(numbers(sortForPrint(orders, 'LISTED'))).toEqual(numbers(orders))
  })
})

describe('print choice', () => {
  const store = new Map<string, string>()
  beforeEach(() => vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) }))
  afterEach(() => { store.clear(); vi.unstubAllGlobals() })
  it('starts by invoice; old choices map to the two new ones', () => {
    expect(storedSort()).toBe('INVOICE')
    localStorage.setItem('label_print_sort', 'PRODUCT')
    expect(storedSort()).toBe('SKU')
    localStorage.setItem('label_print_sort', 'LISTED')
    expect(storedSort()).toBe('INVOICE')
  })
  it('names old and new runs', () => {
    expect(printSortLabel('INVOICE')).toBe('By invoice number')
    expect(printSortLabel('SKU')).toBe('Grouped by SKU')
    expect(printSortLabel('LISTED')).toBe('As listed')
  })
})
