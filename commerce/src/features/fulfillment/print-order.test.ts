import { describe, expect, it } from 'vitest'
import { sortForPrint } from './print-order'

const o = (n: string, ...lines: Array<[string, string?]>) => ({ order_number: n, order_items: lines.map(([name, sku]) => ({ product_name: name, sku: sku ?? null })) })

describe('sortForPrint', () => {
  const orders = [
    o('1001', ['Moon Ring', 'MR-2']),
    o('1002', ['Anklet', 'AK-9']),
    o('1003', ['Moon Ring', 'MR-2'], ['Anklet', 'AK-9']),
    o('1004', ['Moon Ring', 'MR-10']),
    o('1005', ['Moon Ring', 'MR-2']),
  ]
  it('keeps the list as it is', () => {
    expect(sortForPrint(orders, 'LISTED').map((x) => x.order_number)).toEqual(['1001', '1002', '1003', '1004', '1005'])
  })
  it('groups by SKU, numbers in number order, single orders before mixed ones', () => {
    expect(sortForPrint(orders, 'SKU').map((x) => x.order_number)).toEqual(['1002', '1003', '1001', '1005', '1004'])
  })
  it('groups by product name', () => {
    expect(sortForPrint(orders, 'PRODUCT').map((x) => x.order_number)).toEqual(['1002', '1003', '1001', '1005', '1004'])
  })
  it('puts lines with no SKU after those with one', () => {
    const r = sortForPrint([o('1', ['Zeta']), o('2', ['Alpha', 'A-1'])], 'SKU')
    expect(r.map((x) => x.order_number)).toEqual(['2', '1'])
  })
})
