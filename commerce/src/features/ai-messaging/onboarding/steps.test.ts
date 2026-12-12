import { describe, expect, it } from 'vitest'
import type { AiChannel, AiSetupView } from '@/services/ai-assistant'
import { aiLocked } from './gate'
import { initialDraft, resumeAt, STEPS, stepProblem, summary } from './steps'

const view = (patch: Partial<AiSetupView> = {}): AiSetupView => ({
  knowledge: {}, step: 0, done_at: null, missing: ['sells', 'delivery', 'payment', 'returns'],
  settings: { enabled: false, reply_language: 'AUTO', can_take_orders: true, can_track_orders: true, can_change_orders: true, order_after: 'PENDING', handover_notes: '', handoff_message: '', handoff_assignee: null },
  store: { name: 'Sonar', platform: null },
  delivery: { zones: [], free_over: 0, can_edit: true },
  team: [], can_manage: true,
  ...patch,
})
const ch = (id: string, platform: AiChannel['platform'], status = 'CONNECTED'): AiChannel => ({ id, platform, name: id, username: null, status, on: false, live: false, block: null })
const at = (id: string) => STEPS.findIndex((s) => s.id === id)

describe('AI Messaging stays closed until the AI is set up', () => {
  it('is locked only for a store that has neither finished the setup nor turned the AI on', () => {
    expect(aiLocked(view())).toBe(true)
    expect(aiLocked(view({ done_at: '2026-12-12T10:00:00Z' }))).toBe(false)
    // A store that had the AI on before this onboarding keeps every page.
    expect(aiLocked(view({ settings: { ...view().settings, enabled: true } }))).toBe(false)
    // Unknown (loading, the setup's SQL not run) never locks.
    expect(aiLocked(null)).toBe(false)
    expect(aiLocked(undefined)).toBe(false)
  })
})

describe('the setup steps', () => {
  it('has the eight steps of the design, Learn from chats the only optional one', () => {
    expect(STEPS.map((s) => s.title)).toEqual(['Channels', 'What you sell', 'Delivery', 'Payment', 'Returns', 'How it talks', 'Learn from chats', 'Try it and go live'])
    expect(STEPS.filter((s) => s.optional).map((s) => s.id)).toEqual(['learn'])
  })

  it('starts a new store with every connected Page chosen, two starter areas and cash on delivery', () => {
    const d = initialDraft(view(), [ch('fb', 'FACEBOOK'), ch('ig', 'INSTAGRAM'), ch('old', 'FACEBOOK', 'DISCONNECTED')], [], null)
    expect(d.channelIds).toEqual(['fb', 'ig'])
    expect(d.zones.map((z) => [z.name, z.charge, z.is_default])).toEqual([['Inside Dhaka', '60', false], ['Outside Dhaka', '120', true]])
    expect(d.payment_methods).toEqual(['COD'])
    expect(d.store_name).toBe('Sonar')
  })

  it('keeps what the store already has: its delivery areas, its choices, its answers', () => {
    const v = view({
      knowledge: { sells: 'Rings', payment_methods: ['COD', 'BKASH'], return_days: 3 },
      delivery: { zones: [{ id: 'z1', name: 'Dhaka city', districts: ['dhaka'], areas: [], charge: 70, return_charge: 0, estimated_days: '1', is_default: false, sort_order: 10 },
        { id: 'z2', name: 'Rest', districts: [], areas: [], charge: 130, return_charge: 0, estimated_days: null, is_default: true, sort_order: 20 }], free_over: 2000, can_edit: true },
    })
    const d = initialDraft(v, [ch('fb', 'FACEBOOK'), ch('ig', 'INSTAGRAM')], ['ig'], 'Hello')
    expect(d.channelIds).toEqual(['ig'])
    expect(d.zones.map((z) => [z.id, z.name, z.districts, z.charge])).toEqual([['z1', 'Dhaka city', 'Dhaka', '70'], ['z2', 'Rest', '', '130']])
    expect([d.freeOn, d.freeOver]).toEqual([true, '2000'])
    expect([d.sells, d.return_days, d.greeting]).toEqual(['Rings', 3, 'Hello'])
  })

  it('asks for what each step needs before Continue', () => {
    const d = initialDraft(view(), [], [], null)
    expect(stepProblem('sells', d)).toBe('Write what you sell')
    expect(stepProblem('sells', { ...d, sells: 'Rings' })).toBeNull()
    expect(stepProblem('delivery', d)).toBeNull()
    expect(stepProblem('delivery', { ...d, zones: [{ ...d.zones[0], charge: '' }] })).toBe('Give every area its charge')
    expect(stepProblem('delivery', { ...d, freeOn: true, freeOver: '' })).toBe('Give the order amount for free delivery')
    expect(stepProblem('payment', { ...d, payment_methods: [] })).toBe('Pick at least one way to pay')
    expect(stepProblem('returns', d)).toBe('Pick how many days')
    expect(stepProblem('returns', { ...d, return_days: 0 })).toBeNull()
    expect(stepProblem('channels', d)).toBeNull()
  })

  it('opens again where it was left: the first needed answer missing, else the last step on this device', () => {
    expect(resumeAt(view())).toBe(0)
    expect(resumeAt(view({ knowledge: { sells: 'Rings' } }))).toBe(at('delivery'))
    const zones = [{ id: 'z', name: 'All', districts: [], areas: [], charge: 100, return_charge: 0, estimated_days: null, is_default: true, sort_order: 1 }]
    const half = view({ knowledge: { sells: 'Rings', payment_methods: ['COD'] }, delivery: { zones, free_over: 0, can_edit: true } })
    expect(resumeAt(half)).toBe(at('returns'))
    const all = view({ knowledge: { sells: 'Rings', payment_methods: ['COD'], return_days: 0 }, delivery: { zones, free_over: 0, can_edit: true } })
    expect(resumeAt(all)).toBe(at('voice'))
    expect(resumeAt(all, 'learn')).toBe(at('learn'))
    expect(resumeAt(all, 'nonsense')).toBe(at('voice'))
  })

  it('sums up what goes live in plain words', () => {
    const d = { ...initialDraft(view(), [ch('fb', 'FACEBOOK'), ch('ig', 'INSTAGRAM')], [], null), return_days: 3 }
    expect(summary(d, [ch('fb', 'FACEBOOK'), ch('ig', 'INSTAGRAM')], 2)).toEqual([
      'Answers on Messenger and Instagram', 'Delivery: Inside Dhaka ৳60, Outside Dhaka ৳120', 'Cash on delivery', 'Returns within 3 days',
      'Replies in the customer’s language', '2 answers learnt from your chats',
    ])
    expect(summary({ ...d, channelIds: [], return_days: 0, reply_language: 'BN', payment_methods: ['BKASH'] }, [], 0)).toEqual([
      'No Page chosen yet: connect one, then choose it in AI Controls', 'Delivery: Inside Dhaka ৳60, Outside Dhaka ৳120', 'No returns after delivery', 'Always replies in Bangla',
    ])
  })
})
