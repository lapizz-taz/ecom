import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asService, asSystem, closePool, inTx, value, type Db } from '../support/db'
import { createStaff } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 53 (security audit run 7, group I): courier event keys per courier, ad accounts per store.

async function courier(db: Db, merchant: string): Promise<string> {
  await asSystem(db, merchant)
  return value<string>(db, `insert into public.couriers(name, provider, api_enabled, default_shipping_cost, config)
                            values ('Pathao', 'pathao', true, 70, '{}'::jsonb) returning id`)
}

describe('security: courier events and ad accounts (SQL 53)', () => {
  it("keeps courier event keys per courier, so one store cannot take another's", () =>
    inTx(async (db) => {
      const other = await createMerchant(db)
      const mine = await courier(db, MERCHANT_1)
      const theirs = await courier(db, other)
      const event = { event_key: `pathao:CONS-${randomUUID().slice(0, 6)}:delivered:2026-12-18T10:00:00Z`, consignment_id: 'CONS-1', status: 'DELIVERED' }
      await asService(db, other)
      const first = await value<{ status: string }>(db, `select public.record_courier_webhook($1, 'pathao', $2)`, [theirs, JSON.stringify(event)])
      await asService(db, MERCHANT_1)
      const second = await value<{ status: string }>(db, `select public.record_courier_webhook($1, 'pathao', $2)`, [mine, JSON.stringify(event)])
      expect(first.status).not.toBe('duplicate')
      expect(second.status).not.toBe('duplicate')
    }))

  it('lets two stores connect the same Google or TikTok ad account', () =>
    inTx(async (db) => {
      const other = await createMerchant(db)
      const save = async (merchant: string) => {
        const staff = await createStaff(db, 'OWNER', undefined, merchant)
        await asService(db, merchant)
        return value<{ id: string }>(db, `select public.ad_connection_save('google', $1, $2)`,
          [JSON.stringify({ external_user: 'agency@example.com', display_name: 'Agency', token_hint: '••••abcd', accounts: [{ external_id: '1234567890', name: 'Client' }] }), staff])
      }
      await save(MERCHANT_1)
      await save(other)
      await asSystem(db, null)
      expect(await value(db, `select count(distinct merchant_id)::int from public.ad_accounts where platform = 'GOOGLE' and external_id = '1234567890'`)).toBe(2)
    }))
})
