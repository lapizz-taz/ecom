import { describe, expect, it, vi } from 'vitest'
import { type CardInput, InboxGraph, sendCarousel, type SendTarget } from './meta.ts'

// Error #17765 (12 Dec 2026): several products go as carousels (up to 10 in one message) instead of a photo message
// and a words message per product, so showing a kind no longer sends Meta a burst it reads as spam.

const card = (n: number): CardInput => ({ product_id: `p-${n}`, title: `Bracelet ${n}`, subtitle: `৳${400 + n}`, feature: 'Tarnish free',
  image_url: `https://cdn.shopify.com/s/files/bracelet-${n}.png?v=1`, url: `https://sonar.example/products/bracelet-${n}` })
const target: SendTarget = { platform: 'FACEBOOK', account_id: 'PAGE', page_id: null, kind: 'MESSAGE', to: 'psid-1', inside_window: true }

function graph(answer: (body: Record<string, unknown>) => Response) {
  const bodies: Array<Record<string, unknown>> = []
  const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    bodies.push(body)
    return answer(body)
  })
  return { g: new InboxGraph('TOKEN', '', fetchFn as unknown as typeof fetch), bodies }
}
const ok = () => new Response(JSON.stringify({ recipient_id: 'psid-1', message_id: 'mid.1' }), { status: 200 })
const elementsOf = (b: Record<string, unknown>) => ((b.message as { attachment?: { payload?: { elements?: Array<Record<string, unknown>> } } }).attachment?.payload?.elements) ?? []

describe('sendCarousel', () => {
  it('12 products: two messages of 10 and 2 cards, each with its photo (Shopify as a JPEG), name, price and feature, and a button', async () => {
    const { g, bodies } = graph(ok)
    const sent = await sendCarousel(g, target, Array.from({ length: 12 }, (_, i) => card(i + 1)), 'Dekhun')
    expect(bodies.map((b) => elementsOf(b).length)).toEqual([10, 2])
    const first = elementsOf(bodies[0])[0]
    expect(first).toMatchObject({ title: 'Bracelet 1', subtitle: '৳401 · Tarnish free', buttons: [{ type: 'web_url', url: 'https://sonar.example/products/bracelet-1', title: 'Dekhun' }] })
    expect(String(first.image_url)).toMatch(/format=jpg/)
    expect(sent).toHaveLength(2)
    expect(sent[0].attachments[0]).toMatchObject({ type: 'image', product_id: 'p-1', name: 'Bracelet 1' })
    expect(sent[0].body).toContain('Bracelet 10')
  })

  it('a carousel Meta refuses for its content goes as one text message with every name and price', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { g, bodies } = graph((b) => (elementsOf(b).length
      ? new Response(JSON.stringify({ error: { message: '(#100) Invalid image', code: 100 } }), { status: 400 })
      : ok()))
    const sent = await sendCarousel(g, target, [card(1), card(2)], 'View')
    expect(bodies).toHaveLength(2)
    expect(String((bodies[1].message as { text?: string }).text)).toContain('Bracelet 2')
    expect(sent).toHaveLength(1)
    warn.mockRestore()
  })

  it('a Page on hold at Meta is passed up (the chat waits for the team), not turned into another message', async () => {
    const { g, bodies } = graph(() => new Response(JSON.stringify({ error: { message: '(#10) You are temporarily restricted from sending messages.', code: 10, error_subcode: 1893063 } }), { status: 400 }))
    await expect(sendCarousel(g, target, [card(1), card(2)], 'View')).rejects.toThrow()
    expect(bodies).toHaveLength(1)
  })
})
