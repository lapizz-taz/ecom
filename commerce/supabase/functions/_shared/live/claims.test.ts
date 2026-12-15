import { describe, expect, it } from 'vitest'
import { adSection } from '../ai/prompt'
import type { AiContext } from '../ai/types'
import { liveChatTitle, liveDm, livePublic, parseLiveComment, type LiveCode, type SavedClaim } from './claims'

const ring: LiveCode = { id: 'c-ring', code: 'R12', product_name: 'Moon Ring', variants: [
  { id: 'v6', title: '6', size: '6' }, { id: 'v7', title: '7', size: '7' }, { id: 'v8', title: '8', size: '8' }] }
const tee: LiveCode = { id: 'c-tee', code: 'T3', product_name: 'Cotton Tee', variants: [
  { id: 'tm-red', title: 'M / Red', options: { Size: 'M', Color: 'Red' } },
  { id: 'tm-blue', title: 'M / Blue', options: { Size: 'M', Color: 'Blue' } },
  { id: 'tl-red', title: 'L / Red', options: { Size: 'L', Color: 'Red' } }] }
const chain: LiveCode = { id: 'c-chain', code: 'N5', product_name: 'Leaf Chain', variants: [{ id: 'chain', title: 'Default' }] }
const fixed: LiveCode = { id: 'c-fixed', code: 'B1', product_name: 'Gold Bangle', variant_id: 'gold', variants: [{ id: 'gold', title: 'Gold' }, { id: 'silver', title: 'Silver' }] }
const codes = [ring, tee, chain, fixed]

describe('reading a live comment', () => {
  it('finds the code however it is written, with the size', () => {
    for (const text of ['R12 7', 'r12 7', 'R-12 7', 'R 12 size 7', 'r_12 7 please', 'R১২ ৭']) {
      expect(parseLiveComment(text, codes), text).toEqual([{ code_id: 'c-ring', variant_id: 'v7', option_text: '7', quantity: 1 }])
    }
  })

  it('reads how many: x2, 2x, 2pcs, 2 ta, 2টা, qty 2, or a bare number that is not a size', () => {
    expect(parseLiveComment('R12 7 x2', codes)[0].quantity).toBe(2)
    expect(parseLiveComment('R12 7 2x', codes)[0].quantity).toBe(2)
    expect(parseLiveComment('R12 7 2pcs', codes)[0].quantity).toBe(2)
    expect(parseLiveComment('R12 7 2ta', codes)[0].quantity).toBe(2)
    expect(parseLiveComment('R12 7 ২টা', codes)[0].quantity).toBe(2)
    expect(parseLiveComment('R12 size 7 qty 3', codes)[0]).toMatchObject({ variant_id: 'v7', quantity: 3 })
    // A bare 7 is a size here, not seven rings; a bare 3 is not a size, so it is how many.
    expect(parseLiveComment('R12 7', codes)[0].quantity).toBe(1)
    expect(parseLiveComment('N5 3', codes)[0]).toMatchObject({ code_id: 'c-chain', variant_id: 'chain', quantity: 3 })
  })

  it('several codes in one comment are several claims, each with its own size', () => {
    expect(parseLiveComment('N5, R12 8 and T3 L red', codes)).toEqual([
      { code_id: 'c-chain', variant_id: 'chain', quantity: 1 },
      { code_id: 'c-ring', variant_id: 'v8', option_text: '8', quantity: 1 },
      { code_id: 'c-tee', variant_id: 'tl-red', option_text: 'l / red l red', quantity: 1 },
    ].map((c) => expect.objectContaining({ code_id: c.code_id, variant_id: c.variant_id, quantity: c.quantity })))
  })

  it('a size that fits two variants leaves the choice to the team; no size at all too', () => {
    const [m] = parseLiveComment('T3 m', codes)
    expect(m.variant_id).toBeUndefined()
    expect(m.option_text).toBe('m')
    expect(parseLiveComment('T3 m blue', codes)[0].variant_id).toBe('tm-blue')
    expect(parseLiveComment('R12 please', codes)[0].variant_id).toBeUndefined()
  })

  it('one size for the product, or a code with its size fixed, needs nothing written', () => {
    expect(parseLiveComment('n5', codes)[0].variant_id).toBe('chain')
    expect(parseLiveComment('B1 silver', codes)[0].variant_id).toBe('gold')
  })

  it('the same code and size twice adds up; words that are not codes claim nothing', () => {
    expect(parseLiveComment('R12 7 R12 7', codes)).toEqual([expect.objectContaining({ variant_id: 'v7', quantity: 2 })])
    expect(parseLiveComment('price koto? R13 ache?', codes)).toEqual([])
    expect(parseLiveComment('wow so pretty', codes)).toEqual([])
    expect(parseLiveComment('', codes)).toEqual([])
    // "R12" inside another word is not the code.
    expect(parseLiveComment('ABCR12', codes)).toEqual([])
  })
})

const claim = (c: Partial<SavedClaim>): SavedClaim => ({ claim_id: 'x', duplicate: false, status: 'NEW', code: 'R12', product_name: 'Moon Ring',
  variant_title: '7', sizes: ['6', '7', '8'], quantity: 1, ...c })
const TEMPLATE = 'Hi {name}, you claimed {items} in our live. Please send your name, mobile number and full address to confirm the order.'

describe('what the customer is told', () => {
  it('the shop\'s message with what they claimed, a size question, and what is sold out', () => {
    expect(liveDm(TEMPLATE, 'Rima Akter', [claim({}), claim({ product_name: 'Leaf Chain', variant_title: 'Default', quantity: 2 })]))
      .toBe('Hi Rima, you claimed Moon Ring (7) × 1, Leaf Chain × 2 in our live. Please send your name, mobile number and full address to confirm the order.')
    const mixed = liveDm(TEMPLATE, 'Rima', [claim({ status: 'NEEDS_SIZE', variant_title: null }), claim({ status: 'SOLD_OUT', product_name: 'Leaf Chain', variant_title: null })])!
    expect(mixed).toContain('you claimed Moon Ring × 1')
    expect(mixed).toContain('Which size or colour of Moon Ring would you like? 6, 7, 8')
    expect(mixed).toContain('Leaf Chain is sold out.')
    expect(liveDm(TEMPLATE, 'Rima', [claim({ status: 'SOLD_OUT' })])).toBe('Sorry Rima, Moon Ring (7) is sold out. Thank you for joining our live.')
  })

  it('nothing for a comment already handled; a public reply only when the shop wrote one', () => {
    expect(liveDm(TEMPLATE, 'Rima', [claim({ duplicate: true })])).toBeNull()
    expect(livePublic('Got it {name}! Check your inbox.', 'Rima Akter', [claim({})])).toBe('Got it Rima! Check your inbox.')
    expect(livePublic('', 'Rima', [claim({})])).toBeNull()
    expect(livePublic('Got it', 'Rima', [claim({ status: 'SOLD_OUT' })])).toBeNull()
    expect(liveChatTitle('Friday live', [claim({}), claim({ status: 'SOLD_OUT', product_name: 'X' })])).toBe('Claimed in the live "Friday live": Moon Ring (7) × 1')
  })

  it('the AI assistant in that chat is told what was claimed and to take exactly that order', () => {
    const ctx = { ad: { source: 'POST', ref: 'live', post_id: 'p1', title: 'Claimed in the live "Friday live": Moon Ring (7) × 1' } } as unknown as AiContext
    const text = adSection(ctx, {} as never)
    expect(text).toContain('commented in the shop\'s live video')
    expect(text).toContain('Moon Ring (7) × 1')
    expect(text).toContain('prepare_order')
    // Any other post: as before.
    const post = adSection({ ad: { source: 'POST', post_id: 'p1', title: 'New rings' } } as unknown as AiContext, {} as never)
    expect(post).toContain('one of the shop\'s posts')
  })
})
