import { describe, expect, it } from 'vitest'
import type { TrainerFacts } from '@/services/ai-trainer'
import { trainerPlan } from './trainer-plan'

const facts = (f: Partial<TrainerFacts> = {}): TrainerFacts => ({
  platform_ready: false, ai_on: false, ai_channels: 0, setup_done: false, reply_language: 'AUTO', can_take_orders: true, can_track_orders: true,
  can_change_orders: true, order_after: 'PENDING', pause_minutes: 60, handoff_assignee: false, handover_notes: false, shop_notes: 0, knowledge: [],
  common_questions: 0, approved_answers: 0, suggested_answers: 0, unanswered_14d: 0, documents: 0, products: 0, products_described: 0, map_groups: 0,
  delivery_zones: 0, channels: 0, comment_channels: 0, comment_public: false, comment_private: false, comment_removal: true, follow_up: false,
  automations: 0, welcome_automation: false, ad_automation: false, no_reply_automation: false, preview_runs_30d: 0, pending_changes: 0, last_check: null, ...f,
})

describe('the setup plan', () => {
  it('eleven steps of the journey; optional checks shown but not counted', () => {
    const p = trainerPlan(facts())
    expect(p.stages.map((s) => s.id)).toEqual(['hello', 'product', 'delivery', 'payment', 'order', 'after_order', 'other', 'not_bought', 'comments', 'before_live', 'turn_on'])
    const delivery = p.stages.find((s) => s.id === 'delivery')!
    expect(delivery.total).toBe(1)
    expect(delivery.checks.map((c) => c.optional ?? false)).toEqual([false, true])
    expect(p.readiness).toBe(Math.round((p.done / p.total) * 100))
  })
  it('a store that has done everything is 100% ready', () => {
    const p = trainerPlan(facts({
      platform_ready: true, ai_on: true, ai_channels: 2, setup_done: true, knowledge: ['sells', 'payment_methods', 'return_days', 'style_example'],
      approved_answers: 6, products: 10, map_groups: 4, delivery_zones: 3, comment_public: true, follow_up: true, preview_runs_30d: 3,
      last_check: { score: 82, passed: 9, total: 10, at: '2026-12-07T10:00:00Z' },
    }))
    expect(p.readiness).toBe(100)
    expect(p.stages.every((s) => s.done === s.total)).toBe(true)
  })
  it('each check says where to do it', () => {
    const p = trainerPlan(facts())
    expect(p.stages.find((s) => s.id === 'comments')!.checks.map((c) => c.to)).toEqual(['/admin/inbox/comment-replies', '/admin/inbox/comment-replies'])
    expect(p.stages.find((s) => s.id === 'before_live')!.checks.find((c) => c.id === 'check')!.to).toBe('#full-check')
  })
})
