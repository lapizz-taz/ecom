import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, closePool, inTx, value } from '../support/db'
import { createOrder, createProduct } from '../support/fixtures'

afterAll(closePool)

// SQL 52 (security audit run 7, group J): e-mail reply links after a merge, unproven domain claims.

describe('security: reply links and domain claims (SQL 52)', () => {
  it("follows a merged order only when it is the same customer's", () =>
    inTx(async (db) => {
      const p = await createProduct(db, { price: 500, stock: 20 })
      const mine = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }], phone: '01711000501' })
      const theirs = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 3 }], phone: '01811000502' })
      await asSystem(db)
      await db.query(`update public.orders set merged_into = $2 where id = $1`, [mine.id, theirs.id])
      const token = await value<string>(db, `select public._order_reply_token($1)`, [mine.id])
      const total = (t: string) => asService(db).then(() => value<{ order: { total: string } } | null>(db, `select public.order_reply_view($1)`, [t]))

      // Another customer's order: the link stays on its own order and never shows theirs.
      const other = await total(token)
      expect(Number(other?.order.total)).not.toBe(Number(await value(db, `select total_amount from public.orders where id = $1`, [theirs.id])))

      // The same customer's: it follows the merge as before.
      await asSystem(db)
      await db.query(`update public.orders set customer_phone = '01711000501' where id = $1`, [theirs.id])
      const same = await total(token)
      expect(Number(same?.order.total)).toBe(Number(await value(db, `select total_amount from public.orders where id = $1`, [theirs.id])))
    }))

  it('releases a domain another store never proved after 24 hours, not a week', () =>
    inTx(async (db) => {
      await asSystem(db)
      await db.query(`insert into public.store_domains (domain, status, verify_code, created_at) values
        ('j-old.test', 'PENDING', 'a', now() - interval '25 hours'),
        ('j-new.test', 'PENDING', 'b', now() - interval '23 hours')`)
      const someoneElse = randomUUID()
      await db.query(`select public._store_domain_release('j-old.test', $1)`, [someoneElse])
      await db.query(`select public._store_domain_release('j-new.test', $1)`, [someoneElse])
      expect(await value(db, `select array_agg(domain order by domain) from public.store_domains where domain like 'j-%.test'`)).toEqual(['j-new.test'])
    }))
})
