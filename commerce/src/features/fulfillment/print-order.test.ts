import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { printSortLabel, sortForPrint, storedSort } from './print-order'

const o = (n: string, ...lines: Array<[string, string?]>) => ({ order_number: n, order_items: lines.map(([name, sku]) => ({ product_name: name, sku: sku ?? null })) })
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
  it('grouped by SKU: the same products together, single orders before mixed ones, each group by invoice number', () => {
    // AK-9 alone, AK-9 with MR-2, then MR-2 alone (1001 before 1005), then MR-10.
    expect(numbers(sortForPrint(orders, 'SKU'))).toEqual(['1002', '1010', '1001', '1005', '1004'])
  })
  it('three orders of the same product come out one after another', () => {
    const r = sortForPrint([o('1', ['Moon Ring', 'MR-2']), o('2', ['Anklet', 'AK-9']), o('3', ['Moon Ring', 'MR-2']), o('4', ['Bangle', 'BG-1']), o('5', ['Moon Ring', 'MR-2'])], 'SKU')
    expect(numbers(r)).toEqual(['2', '4', '1', '3', '5'])
  })
  it('puts lines with no SKU after those with one', () => {
    expect(numbers(sortForPrint([o('1', ['Zeta']), o('2', ['Alpha', 'A-1'])], 'SKU'))).toEqual(['2', '1'])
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
