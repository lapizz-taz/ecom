import { describe, expect, it } from 'vitest'
import { friendlySendError } from './send-error'

// The owner, 12 Dec 2026: the red line under a failed message in words normal people understand; Meta's numbers in Details.
describe('friendlySendError', () => {
  const live = 'Meta has temporarily stopped this Page from sending messages. Meta said: "You are temporarily restricted from sending messages. Learn more about when and why we restrict messaging." [HTTP 400, code 10, subcode 1893063, trace A5XXQ1vT0_A4J-gJ5X7zGBx]'

  it('the live Page hold: plain words, the AI tries again by itself, the numbers kept for Details', () => {
    const r = friendlySendError(live, 'FACEBOOK', true)
    expect(r.text).toBe('Not sent. Facebook has paused messages from this Page for a short while (usually 15 to 20 minutes). The AI will try again by itself. If it keeps happening, check Page Quality in Meta Business Suite.')
    expect(r.text).not.toMatch(/HTTP|code 10|subcode|trace/)
    expect(r.details).toBe(live)
  })

  it('a person\'s own reply on Instagram during a hold: send it again later', () => {
    expect(friendlySendError(live, 'INSTAGRAM', false).text).toContain('Instagram has paused messages from this Page')
    expect(friendlySendError(live, 'INSTAGRAM', false).text).toContain('Send it again in a few minutes.')
  })

  it('the other refusals in plain words', () => {
    expect(friendlySendError('The connection to this Page expired or was revoked. [HTTP 400, code 190]').text).toMatch(/connection to this Page has expired/)
    expect(friendlySendError('More than 24 hours since the customer wrote: Meta does not allow an automatic reply', 'WHATSAPP').text).toMatch(/WhatsApp only allows a reply within 24 hours/)
    expect(friendlySendError('This person is not available right now (they may have blocked the Page).').text).toMatch(/cannot receive messages/)
    expect(friendlySendError('Delivery unconfirmed: Meta did not answer in time, so the message may or may not have arrived').text).toMatch(/did not confirm this message/)
  })

  it('anything else: the sentence without its numbers', () => {
    const r = friendlySendError('Meta: Something odd happened [HTTP 500, code 2]')
    expect(r.text).toBe('Not sent. Something odd happened')
    expect(r.details).toBe('Meta: Something odd happened [HTTP 500, code 2]')
  })
})
