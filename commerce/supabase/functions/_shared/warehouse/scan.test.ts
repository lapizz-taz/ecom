import { describe, expect, it } from 'vitest'
import { type CatalogItem, scanRack, toBox } from './scan'

const catalog: CatalogItem[] = [
  { product_id: 'p-ring', name: 'Moon Ring', sku: 'MR', category: 'Rings', image: 'https://img/ring.jpg', variants: [{ id: 'v6', title: '6' }, { id: 'v7', title: '7' }] },
  { product_id: 'p-chain', name: 'Leaf Chain', sku: null, category: 'Necklaces', image: 'https://img/chain.jpg', variants: [{ id: 'vc', title: 'Default' }] },
  { product_id: 'p-box', name: 'Gift Box', sku: null, category: null, image: null, variants: [] },
]
const photo = { mime: 'image/jpeg', data: 'AAAA' }

/** A stand-in Gemini: answers each request with the next JSON, and keeps what it was asked. */
function model(answers: unknown[]) {
  const asked: string[] = []
  const fetch = async (_url: string, init: RequestInit) => {
    asked.push(String(init.body))
    const text = JSON.stringify(answers.shift() ?? {})
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  return { g: { apiKey: 'k'.repeat(30), model: 'gemini-test', fetch }, asked }
}

describe('toBox', () => {
  it('turns [ymin, xmin, ymax, xmax] out of 1000 into parts of the photo and drops nonsense', () => {
    expect(toBox([100, 200, 400, 500])).toEqual({ x: 0.2, y: 0.1, w: 0.3, h: 0.3 })
    expect(toBox([100, 200, 100, 500])).toBeNull()
    expect(toBox([0, 0, 2000, 2000])).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    expect(toBox('x')).toBeNull()
  })
})

describe('scanRack', () => {
  it('reads the products on the rack, checks them against their own photos, and drops a look-alike', async () => {
    const { g, asked } = model([
      { description: 'Rings and chains', items: [
        { n: 1, variant: '7', shelf: 2, box: [600, 100, 800, 300], confidence: 0.8 },
        { n: 2, shelf: 4, box: [50, 400, 200, 700], confidence: 0.7 },
        { n: 3, shelf: 9, confidence: 0.6 },
        { n: 99, shelf: 1, confidence: 0.9 },
      ] },
      { products: [{ k: 1, on_rack: true, confidence: 0.92, shelf: 2 }, { k: 2, on_rack: false, confidence: 0.3 }] },
    ])
    const loaded: string[] = []
    const r = await scanRack(g, photo, { name: 'B', shelves: 4 }, catalog, async (url) => { loaded.push(url); return { mime: 'image/jpeg', data: 'BBBB' } })
    expect(loaded).toEqual(['https://img/ring.jpg', 'https://img/chain.jpg'])
    expect(r.description).toBe('Rings and chains')
    expect(r.found.map((f) => f.name)).toEqual(['Moon Ring', 'Gift Box'])
    expect(r.found[0]).toMatchObject({ variant_id: 'v7', shelf: 2, checked: true, confidence: 0.92, box: { x: 0.1, y: 0.6, w: 0.2, h: 0.2 } })
    // A shelf the rack does not have is not kept; a product with no photo of its own is shown, not checked.
    expect(r.found[1]).toMatchObject({ shelf: null, checked: false })
    expect(asked[0]).toContain('shelf 1 is the BOTTOM')
    expect(asked).toHaveLength(2)
  })

  it('asks nothing for an empty catalog and survives an answer that is not JSON', async () => {
    const empty = model([])
    expect(await scanRack(empty.g, photo, { name: 'A', shelves: 3 }, [], async () => null)).toEqual({ description: '', found: [] })
    expect(empty.asked).toHaveLength(0)
    const broken = model(['not json'])
    expect((await scanRack(broken.g, photo, { name: 'A', shelves: 3 }, catalog, async () => null)).found).toEqual([])
  })
})
