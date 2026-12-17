import { describe, expect, it } from 'vitest'
import type { StoreHealthRow } from '@/services/platform'
import { inTab, signalText, sortRows, whatsappLink } from './store-health'

const row = (p: Partial<StoreHealthRow>): StoreHealthRow => ({
  id: 'x', number: 1, name: 'Shop', status: 'ACTIVE', owner_email: null, phone: null, created_at: '2026-10-01T00:00:00Z', age_days: 70,
  account_manager: null, plan: null, level: 'HEALTHY', upgrade: false, signals: [], last_active_at: null, orders_30d: 0, orders_prev_30d: 0,
  orders_total: 0, last_order_at: null, orders_month: 0, orders_month_pace: 0, order_limit: null, products: 0, product_limit: null,
  staff: 0, staff_limit: null, last_booking_at: null, contact: null, snoozed: false, ...p,
})

describe('store health words', () => {
  it('says each signal with the store\'s own numbers', () => {
    expect(signalText({ code: 'NO_ORDERS', kind: 'RISK', days: 18, count: 240 })).toBe('No order in 18 days (240 orders before)')
    expect(signalText({ code: 'NO_SIGN_IN', kind: 'RISK', days: null })).toBe('Nobody from the store has opened Fullfilio')
    expect(signalText({ code: 'NO_SIGN_IN', kind: 'RISK', days: 1 })).toBe('Nobody signed in for 1 day')
    expect(signalText({ code: 'ORDERS_DROP', kind: 'WATCH', count: 40, before: 120, pct: 67 }))
      .toBe('Orders down 67%: 40 in 30 days, 120 the 30 days before')
    expect(signalText({ code: 'SETUP', kind: 'WATCH', days: 9, no_orders: true, no_courier: true }))
      .toBe('Setup not finished after 9 days: no order yet, no courier connected')
    expect(signalText({ code: 'ORDER_LIMIT', kind: 'UPGRADE', used: 900, limit: 1100, pace: 1500 }))
      .toBe('900 of 1,100 orders this month, on pace for 1,500')
    expect(signalText({ code: 'ORDER_LIMIT', kind: 'UPGRADE', used: 1200, limit: 1100, pace: 1500 }))
      .toBe('Over the plan\'s orders: 1,200 of 1,100 this month')
  })

  it('a call rests a store out of the working tabs, not out of All', () => {
    const risky = row({ level: 'AT_RISK', upgrade: true })
    expect([inTab(risky, 'call'), inTab(risky, 'upgrade'), inTab(risky, 'all')]).toEqual([true, true, true])
    const rested = { ...risky, snoozed: true }
    expect([inTab(rested, 'call'), inTab(rested, 'upgrade'), inTab(rested, 'all')]).toEqual([false, false, true])
    expect(inTab(row({}), 'call')).toBe(false)
  })

  it('puts the most urgent first: at risk, more leaving signals, more orders to lose', () => {
    const order = sortRows([
      row({ id: 'healthy', number: 1 }),
      row({ id: 'watch', number: 2, level: 'WATCH' }),
      row({ id: 'risk-small', number: 3, level: 'AT_RISK', signals: [{ code: 'NO_SIGN_IN', kind: 'RISK' }], orders_prev_30d: 5 }),
      row({ id: 'risk-big', number: 4, level: 'AT_RISK', signals: [{ code: 'NO_SIGN_IN', kind: 'RISK' }], orders_prev_30d: 500 }),
      row({ id: 'risk-two', number: 5, level: 'AT_RISK', signals: [{ code: 'NO_SIGN_IN', kind: 'RISK' }, { code: 'NO_ORDERS', kind: 'RISK' }] }),
    ]).map((r) => r.id)
    expect(order).toEqual(['risk-two', 'risk-big', 'risk-small', 'watch', 'healthy'])
  })

  it('makes a WhatsApp link only for a Bangladeshi mobile number', () => {
    expect(whatsappLink('01712-345678')).toBe('https://wa.me/8801712345678')
    expect(whatsappLink('+880 1712 345678')).toBe('https://wa.me/8801712345678')
    expect(whatsappLink('029876543')).toBeNull()
    expect(whatsappLink(null)).toBeNull()
  })
})
