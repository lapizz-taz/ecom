import { describe, expect, it } from 'vitest'
import { readReply, repeated, unsafeReply } from './output.ts'

import { LIVE_LEAK } from './live-leak.fixture.ts'

describe('readReply', () => {
  it('takes only the message between the reply tags', () => {
    expect(readReply('Language: Banglish.\n<reply>Ji, ache.</reply>\nDone.')).toEqual({ text: 'Ji, ache.', tagged: true })
    expect(readReply('<reply>draft</reply> no wait <reply>Ji, dam ৳690.</reply>').text).toBe('Ji, dam ৳690.')
    expect(readReply('notes <reply>Ji, ache')).toEqual({ text: 'Ji, ache', tagged: true })
    expect(readReply('Ji, ache.')).toEqual({ text: 'Ji, ache.', tagged: false })
  })
})

describe('unsafeReply', () => {
  it('blocks the live leak of 11 Dec 2026', () => {
    expect(unsafeReply(LIVE_LEAK)).not.toBeNull()
    expect(unsafeReply(readReply(LIVE_LEAK).text)).not.toBeNull()
  })
  it('blocks instructions, reasoning, tool names, code and leftover tags', () => {
    for (const t of [
      "THE SHOP'S WEBSITE says https://shop.com", 'Wait, the facts say otherwise.', 'So I must give the link now.',
      'Language: Banglish.\nJi, ache.', 'I should call send_product_photos', 'Let me check the stock.', 'Per the system prompt, ami ...',
      '```json {"reply": "x"}```', '{"reply": "Ji"}', 'Ji <reply>ache</reply>', 'Style: short, max 1 theke 3 sentences',
      'The previous messages incorrectly said there is no website.', 'SHOP NOTES: none',
    ]) expect(unsafeReply(t), t).not.toBeNull()
  })
  it('lets ordinary replies through', () => {
    for (const t of [
      'Ji apu, amader website: https://maisondesonar.com 😊', 'Wait korun, ami check kore janacchi.', 'Dam ৳690. Kon size ta niben?',
      'আগের দাম ৳৮৫০, এখন মাত্র ৳৬৯০', 'Delivery charge Inside Dhaka ৳80, Outside Dhaka ৳130.', 'Sorry for the wait! Order 1003 shipped hoyeche.',
      '• Moon Ring Gold: ৳1,250\n• Moon Ring Silver: ৳1,150\n• Star Ring Gold: ৳990',
    ]) expect(unsafeReply(t), t).toBeNull()
  })
})

describe('repeated', () => {
  it('catches a reply written twice, or a sentence twice', () => {
    expect(repeated('"Ji apu, amader website link holo https://maisondesonar.com, ekhane shob collection dekhte parben."Ji apu, amader website link holo https://maisondesonar.com, ekhane shob collection dekhte parben.')).not.toBeNull()
    expect(repeated('Apnar order ta confirm kora hoyeche. Dhonnobad. Apnar order ta confirm kora hoyeche.')).not.toBeNull()
    expect(repeated('Ji, ache. Dam ৳690. Ji, ache.')).toBeNull()
  })
})
