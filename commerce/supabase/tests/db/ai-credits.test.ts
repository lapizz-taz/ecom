import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, MERCHANT_1, one, value } from '../support/db'
import { createPlatformStaff, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 13 (AI reply credits): one delivered AI reply costs one credit once charging is on; failed, repeated and test
// replies cost nothing; a store Super Admin marked unlimited is never charged or stopped.

async function conversation(db: Db): Promise<string> {
  await asService(db)
  const ch = (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: '777000111', name: 'Sonar Page' })])).id
  return (await value<{ conversation_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: 'c-1', customer: { external_id: 'c-1', name: 'Mahabuba' },
    message: { external_id: 'cm-1', body: 'Price koto?', created_at: new Date().toISOString() },
  })])).conversation_id
}
const charging = async (db: Db, on: boolean) => {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_billing', $1::jsonb) on conflict (key) do update set value = excluded.value`, [JSON.stringify({ enforce: on })])
}
const grant = async (db: Db, amount: number) => {
  await asSystem(db)
  await db.query(`select public._credit_post($1, 'AI', $2, 'PROMO', 'Test grant', null, 'SYSTEM', 'test', 'grant', $3)`, [MERCHANT_1, amount, `grant-${Math.random()}`])
}
type Gate = { ok: boolean; charging: boolean; available?: number; unlimited?: boolean }
const gate = async (db: Db, conv: string) => { await asService(db); return value<Gate>(db, `select public.ai_credit_gate($1)`, [conv]) }
const charge = async (db: Db, conv: string, key: string) => { await asService(db); return value<{ charged: boolean; reason?: string; available?: number }>(db, `select public.ai_credit_charge($1, $2)`, [conv, key]) }

describe('AI reply credits', () => {
  it('while charging is off nothing is deducted and nobody is stopped', () =>
    inTx(async (db) => {
      const conv = await conversation(db)
      await charging(db, false)
      expect(await gate(db, conv)).toMatchObject({ ok: true, charging: false })
      expect(await charge(db, conv, 'lease-1')).toMatchObject({ charged: false, reason: 'CHARGING_OFF' })
    }))

  it('with charging on: no credits stops the assistant; one delivered reply is one credit, charged once', () =>
    inTx(async (db) => {
      const conv = await conversation(db)
      await charging(db, true)
      expect(await gate(db, conv)).toMatchObject({ ok: false, charging: true, available: 0 })
      await grant(db, 3)
      expect(await gate(db, conv)).toMatchObject({ ok: true, charging: true, available: 3 })
      expect(await charge(db, conv, 'lease-1')).toMatchObject({ charged: true, available: 2 })
      // The same answer again (a retry, a repeated webhook): not charged twice.
      expect(await charge(db, conv, 'lease-1')).toMatchObject({ charged: false, reason: 'ALREADY_CHARGED' })
      expect(await charge(db, conv, 'lease-2')).toMatchObject({ charged: true, available: 1 })
      expect(await charge(db, conv, '')).toMatchObject({ charged: false, reason: 'NO_KEY' })
      await asSystem(db)
      expect(await value(db, `select public.credit_available($1, 'AI')`, [MERCHANT_1])).toBe(1)
    }))

  it('a store marked unlimited by Super Admin is never charged or stopped; a store cannot mark itself', () =>
    inTx(async (db) => {
      const conv = await conversation(db)
      await charging(db, true)
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await expectError(db, `select public.platform_ai_unlimited($1, true)`, [MERCHANT_1], /PERMISSION|permission|not allowed/i)
      await expectError(db, `select public.platform_ai_billing_save(false)`, [], /PERMISSION|permission|not allowed/i)
      // A platform employee who manages credits but is not a Super Admin cannot give it either.
      const billing = await createPlatformStaff(db, 'BILLING_MANAGER')
      await asUser(db, billing, 'billing@platform.example', null)
      await expectError(db, `select public.platform_ai_unlimited($1, true)`, [MERCHANT_1], /only a Super Admin/)
      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'staff@platform.example', null)
      const view = await value<{ enforce: boolean; stores: Array<{ id: string; unlimited: boolean }> }>(db, `select public.platform_ai_unlimited($1, true, 'The founder store')`, [MERCHANT_1])
      expect(view.enforce).toBe(true)
      expect(view.stores.find((s) => s.id === MERCHANT_1)?.unlimited).toBe(true)
      expect(await gate(db, conv)).toMatchObject({ ok: true, charging: false, unlimited: true })
      expect(await charge(db, conv, 'lease-9')).toMatchObject({ charged: false, reason: 'UNLIMITED' })
    }))

  it('the store sees its balance, replies and the packages; credits bought with a package expire with it', () =>
    inTx(async (db) => {
      await conversation(db)
      await charging(db, true)
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const view = await value<{ charging: boolean; unlimited: boolean; available: number; packages: Array<{ id: string; name: string; credits: number; price: number; valid_days: number }> }>(db, `select public.ai_credits_view()`)
      expect(view).toMatchObject({ charging: true, unlimited: false, available: 0 })
      expect(view.packages.map((p) => [p.name, p.credits, Number(p.price), p.valid_days])).toEqual([['AI Messaging Starter', 6600, 5000, 30], ['AI Messaging Pro', 10000, 7000, 30]])
      const inv = await value<{ id: string; lines: Array<{ valid_days: number; credits: number }> }>(db, `select public.credits_start_recharge($1)`, [view.packages[0].id])
      expect(inv.lines[0]).toMatchObject({ valid_days: 30, credits: 6600 })
      // Paid: the credits arrive with their last day.
      await asSystem(db)
      await db.query(`select public._billing_grant_credits(i) from public.billing_invoices i where i.id = $1`, [inv.id])
      const lot = await one<{ remaining: number; days: number }>(db, `select remaining, round(extract(epoch from (expires_at - now())) / 86400)::int as days from public.credit_lots where merchant_id = $1 and credit_type = 'AI'`, [MERCHANT_1])
      expect(lot).toEqual({ remaining: 6600, days: 30 })
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.ai_credits_view()`, [], /PERMISSION|permission/)
    }))
})
