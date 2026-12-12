import { describe, expect, it } from 'vitest'
import type { AiSettingsView, AiSetupView, AiSetupZone } from '@/services/ai-assistant'
import { planDelivery } from './builder-apply'
import { builderTopics } from './builder-topics'

const zone = (z: Partial<AiSetupZone> & { id: string; name: string }): AiSetupZone =>
  ({ districts: [], areas: [], charge: 0, return_charge: 0, estimated_days: null, is_default: false, sort_order: 10, ...z })

describe('AI Agent Builder: delivery charges saved on the store\'s own zones', () => {
  it('updates a zone of the same name and the default for "outside Dhaka", keeping their areas', () => {
    const existing = [
      zone({ id: 'a', name: 'Inside Dhaka', districts: ['dhaka'], areas: ['mirpur'], charge: 60, sort_order: 10 }),
      zone({ id: 'b', name: 'Rest of Bangladesh', is_default: true, charge: 130, estimated_days: '3-5', sort_order: 30 }),
    ]
    const plan = planDelivery([{ name: 'inside dhaka', charge: 70, days: '1-2' }, { name: 'Outside Dhaka', charge: 120, everywhere_else: true }], existing)
    expect(plan).toEqual([
      { id: 'a', name: 'inside dhaka', districts: ['dhaka'], areas: ['mirpur'], charge: 70, return_charge: 0, estimated_days: '1-2', is_default: false, is_active: true, sort_order: 10 },
      { id: 'b', name: 'Outside Dhaka', districts: [], areas: [], charge: 120, return_charge: 0, estimated_days: '3-5', is_default: true, is_active: true, sort_order: 30 },
    ])
  })

  it('makes new zones for a store with none: Inside Dhaka covers Dhaka, Outside Dhaka is everywhere else, the default last', () => {
    const plan = planDelivery([{ name: 'Outside Dhaka', charge: 120, days: '3-5' }, { name: 'Inside Dhaka', charge: 60, days: '1-2' }, { name: 'Gazipur', charge: 100, districts: ['Gazipur'] }], [])
    expect(plan.map((z) => [z.name, z.districts, z.is_default, z.id])).toEqual([
      ['Inside Dhaka', ['dhaka'], false, undefined],
      ['Gazipur', ['gazipur'], false, undefined],
      ['Outside Dhaka', [], true, undefined],
    ])
  })
})

describe('AI Agent Builder: the questions it offers', () => {
  const settings = { settings: { greeting: null, handover_notes: '' }, examples: 0 } as unknown as AiSettingsView
  it('offers only what is not set up yet', () => {
    const setup = {
      knowledge: { sells: 'Jewellery', payment_methods: ['COD'], pickup: false },
      delivery: { zones: [zone({ id: 'a', name: 'Inside Dhaka', estimated_days: '1-2' })], free_over: 0, can_edit: true },
    } as unknown as AiSetupView
    const open = builderTopics(setup, settings).filter((t) => !t.done).map((t) => t.id)
    expect(open).toEqual(['returns', 'voice', 'answers', 'greeting', 'handover', 'parcel', 'preorder'])
  })

  it('offers everything to a store that has set nothing up', () => {
    expect(builderTopics(null, settings).every((t) => !t.done)).toBe(true)
  })
})
