import { describe, expect, it } from 'vitest'
import { behaviourText } from './behaviour.ts'

describe('how the shop wants the agent to behave', () => {
  it('adds nothing when nothing is set', () => {
    expect(behaviourText(null)).toBe('')
    expect(behaviourText({})).toBe('')
    expect(behaviourText({ personality: '   ' })).toBe('')
  })

  it('puts each choice in the instructions, the things never to say last', () => {
    const text = behaviourText({ personality: 'Nadia from Sonar, calm and helpful', tone: 'FRIENDLY', reply_length: 'SHORT', sales_style: 'SOFT', recommend: 'UPSELL',
      order_rules: 'Ask for the ring size before the address.', customer_rules: 'Angry customer: apologise once, then hand over.',
      never_say: 'Same-day delivery.\nThat a product is real gold.', instructions: 'Call women customers apu.' })
    expect(text).toMatch(/^HOW THE SHOP WANTS YOU TO BEHAVE/)
    expect(text).toContain('Who you are: Nadia from Sonar, calm and helpful')
    expect(text).toContain('Tone: Warm and friendly')
    expect(text).toContain('Length: Keep replies short')
    expect(text).toContain('Selling: Do not push')
    expect(text).toContain('Recommending products: Before the order summary')
    expect(text).toContain('Ask for the ring size before the address.')
    expect(text).toContain('Call women customers apu.')
    expect(text.indexOf('NEVER say or promise')).toBeGreaterThan(text.indexOf('The shop\'s own instructions'))
    expect(text).toContain('That a product is real gold.')
    // The shop's choices never loosen the facts.
    expect(text).toContain('still comes only from the tools')
  })

  it('ignores values it does not know and cuts over-long text', () => {
    const text = behaviourText({ tone: 'RUDE' as never, personality: 'x'.repeat(500) })
    expect(text).not.toContain('Tone:')
    expect(text).toContain(`Who you are: ${'x'.repeat(300)}`)
    expect(text).not.toContain('x'.repeat(301))
  })
})
