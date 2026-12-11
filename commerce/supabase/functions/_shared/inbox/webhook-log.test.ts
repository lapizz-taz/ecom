import { describe, expect, it } from 'vitest'
import { parseWebhook } from './parse.ts'
import { webhookProblem } from './webhook-log.ts'

describe('webhookProblem (error #1508)', () => {
  it('a read receipt stores no message and is not an error', () => {
    // The newest occurrence of #1508: one "read" event for a connected Page, nothing skipped.
    expect(webhookProblem({ events: 1, stored: 0, no_store: 0, no_channel: 0 })).toBeNull()
  })
  it('statuses, referrals and repeated messages are not errors either', () => {
    expect(webhookProblem({ events: 4, stored: 1, no_store: 0, no_channel: 0 })).toBeNull()
  })
  it('an event for an account no store has connected is written, with why', () => {
    expect(webhookProblem({ events: 2, stored: 1, no_store: 1, no_channel: 0 })).toBe('Meta webhook: 2 event(s), 1 stored; not handled: 1 for an account no store has connected')
    expect(webhookProblem({ events: 1, stored: 0, no_store: 0, no_channel: 1 })).toMatch(/1 with no channel/)
  })
  it('the read receipt Meta sends is parsed as a read event (what #1508 carried)', () => {
    const body = { object: 'page', entry: [{ id: '1488200421046850', time: 1, messaging: [{ sender: { id: 'psid' }, recipient: { id: '1488200421046850' }, timestamp: 1, read: { watermark: 1765478000000 } }] }] }
    const events = parseWebhook(body)
    expect(events.map((e) => e.type)).toEqual(['read'])
  })
})
