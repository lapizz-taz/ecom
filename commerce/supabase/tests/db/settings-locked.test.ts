import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asSystem, asUser, closePool, inTx, value, type Db } from '../support/db'
import { createStaff } from '../support/fixtures'

afterAll(closePool)

const stored = async (db: Db, key: string) => {
  await asSystem(db)
  return value<Record<string, any>>(db, `select value from public.settings where merchant_id = $1 and key = $2`, [MERCHANT_1, key])
}

// Settings audit, 13 Dec 2026: these are Fullfilio's own, and a save keeps them whatever it sends.
describe('settings a shop cannot change', () => {
  it('delivery: always the 64 districts and the two fixed methods; Express on/off and its charge are the shop\'s', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const before = await stored(db, 'delivery')
      await asUser(db, owner)
      await db.query(`select public.admin_update_setting('delivery', $1::jsonb)`, [JSON.stringify({
        ...before, free_delivery_threshold: 2000, districts: ['Dhaka'],
        methods: [{ code: 'std', name: 'Mine', extra_charge: 99, active: false }, { code: 'express', name: 'Fast!', extra_charge: 80, active: true }],
      })])
      const after = await stored(db, 'delivery')
      expect(after.free_delivery_threshold).toBe(2000)
      expect(after.districts).toHaveLength(64)
      expect(after.districts).toContain("Cox's Bazar")
      expect(after.methods).toEqual([
        { code: 'standard', name: 'Standard delivery', extra_charge: 0, active: true },
        { code: 'express', name: 'Express delivery', extra_charge: 80, active: true },
      ])
      // No Express sent: the stored one is kept; a nonsense charge falls back to the default.
      await asUser(db, owner)
      await db.query(`select public.admin_update_setting('delivery', $1::jsonb)`, [JSON.stringify({ ...after, methods: [] })])
      expect((await stored(db, 'delivery')).methods[1]).toMatchObject({ code: 'express', extra_charge: 80, active: true })
      await asUser(db, owner)
      await db.query(`select public.admin_update_setting('delivery', $1::jsonb)`, [JSON.stringify({ ...after, methods: [{ code: 'express', extra_charge: 'lots', active: false }] })])
      expect((await stored(db, 'delivery')).methods[1]).toMatchObject({ extra_charge: 60, active: false })
    }))

  it('store: Bangladesh money, time and phone numbers; the order prefix is the shop\'s', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const before = await stored(db, 'store')
      await asUser(db, owner)
      await db.query(`select public.admin_update_setting('store', $1::jsonb)`, [JSON.stringify({
        ...before, order_prefix: 'ATH', currency: 'USD', currency_symbol: '$', locale: 'en-US', timezone: 'UTC', phone_country_code: '1', phone_pattern: '.*',
      })])
      expect(await stored(db, 'store')).toMatchObject({
        order_prefix: 'ATH', currency: 'BDT', currency_symbol: '৳', locale: 'en-BD', timezone: 'Asia/Dhaka', phone_country_code: '880', phone_pattern: '^01[3-9][0-9]{8}$',
      })
    }))

  it('fraud: score bands, unknown score, reuse time and the other API stay as stored; the shop\'s switches save', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const before = await stored(db, 'fraud')
      await asUser(db, owner)
      await db.query(`select public.admin_update_setting('fraud', $1::jsonb)`, [JSON.stringify({
        ...before, enabled: false, block_mode: 'REVIEW', providers: ['internal', 'http'],
        thresholds: { medium: 1, high: 2, critical: 3 }, new_customer_score: 99, cache_minutes: 0, http: { method: 'POST' },
      })])
      const after = await stored(db, 'fraud')
      expect(after).toMatchObject({ enabled: false, block_mode: 'REVIEW', providers: ['internal'] })
      expect(after.thresholds).toEqual(before.thresholds ?? { medium: 30, high: 60, critical: 80 })
      expect(after.new_customer_score).toEqual(before.new_customer_score ?? 20)
      expect(after.cache_minutes).toEqual(before.cache_minutes ?? 30)
      expect(after.http).toEqual(before.http)
    }))
})
