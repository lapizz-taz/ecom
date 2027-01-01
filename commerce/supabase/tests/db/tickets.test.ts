import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 70 (1 Jan 2027, the owner's Tickets module): the AI opens a ticket with what the customer wants, their mobile number,
// the product and their photos; the team works it (in progress, on hold with why, released, fixed with what was done,
// reopened), with a priority, a person, notes and the whole history; the shop sets the AI's rules.

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

async function channel(db: Db, externalId: string): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name: 'Page' })])).id
}

type Ingested = { conversation_id: string; message_id: string }
async function customerSays(db: Db, ch: string, thread: string, body: string, attachments: unknown[] = []): Promise<Ingested> {
  await asService(db)
  return value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Mahabuba' },
    message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, attachments, created_at: ago(10) },
  })])
}

type Ticket = { id: string; number: number; status: string; wants: string | null; customer_phone: string | null; product_note: string | null
  priority: string; hold_reason: string | null; resolution: string | null; assigned_to: string | null; new?: boolean }

describe('tickets', () => {
  it('the AI opens a ticket with the details and photos; the team holds, releases, fixes and reopens it', () =>
    inTx(async (db) => {
      const fb = await channel(db, '5557001')
      const owner = await createStaff(db, 'OWNER')
      const photo = await customerSays(db, fb, 'psid-t1', 'Ring ta bhanga ashche', [{ type: 'image', url: 'https://example.com/broken.jpg' }])
      const p = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 5 })
      const order = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }], phone: '01301734510' })
      await asSystem(db)
      await db.query(`update public.ai_conversations set verified_order_ids = array[$2::uuid] where conversation_id = $1`, [photo.conversation_id, order.id])
      await db.query(`insert into public.ai_conversations (conversation_id, merchant_id, verified_order_ids)
                      select id, merchant_id, array[$2::uuid] from public.inbox_conversations where id = $1 on conflict (conversation_id) do nothing`,
        [photo.conversation_id, order.id])
      const num = await value<string>(db, `select coalesce(order_number, web_number) from public.orders where id = $1`, [order.id])

      await asService(db)
      const t = await value<Ticket>(db, `select public.ai_create_ticket($1, 'DAMAGED', 'The ring arrived broken', $2, $3::jsonb)`,
        [photo.conversation_id, num, JSON.stringify({ wants: 'replacement', phone: '+880 1301-734510', product: 'Moon Ring', photo_message_ids: [photo.message_id, 'not-an-id'] })])
      expect(t.new).toBe(true)
      expect(t.wants).toBe('REPLACEMENT')
      expect(t.customer_phone).toBe('01301734510')
      expect(t.product_note).toBe('Moon Ring')
      expect(t.priority).toBe('HIGH')
      // The AI's rules: none saved → all four details asked.
      expect(await value(db, `select public.ai_ticket_rules()`)).toEqual({ collect: { photos: true, order_number: true, phone: true, wants: true }, instructions: '' })

      // The team's view: the order with its products, the photo, the history.
      await asUser(db, owner, 'owner@example.com')
      const v = await value<{ ticket: { id: string; wants: string }; order: { number: string; items: unknown[] }; photos: Array<{ message_id: string }>; events: Array<{ kind: string }> }>(db,
        `select public.inbox_ticket_view($1)`, [t.id])
      expect(v.ticket).toMatchObject({ id: t.id, wants: 'REPLACEMENT' })
      expect(v.order.number).toBe(num)
      expect(v.order.items).toHaveLength(1)
      expect(v.photos.map((x) => x.message_id)).toEqual([photo.message_id])
      expect(v.events.map((e) => e.kind)).toEqual(['CREATED', 'DETAILS'])

      // On hold needs a reason; release; fix with what was done; reopen.
      await expectError(db, `select public.inbox_ticket_update($1, '{"status":"ON_HOLD"}'::jsonb)`, [t.id], /say why/)
      let u = await value<Ticket>(db, `select public.inbox_ticket_update($1, $2::jsonb)`, [t.id, JSON.stringify({ status: 'ON_HOLD', hold_reason: 'Waiting for the courier' })])
      expect(u.status).toBe('ON_HOLD')
      expect(u.hold_reason).toBe('Waiting for the courier')
      u = await value<Ticket>(db, `select public.inbox_ticket_update($1, '{"status":"IN_PROGRESS","priority":"URGENT"}'::jsonb)`, [t.id])
      expect(u.hold_reason).toBeNull()
      expect(u.priority).toBe('URGENT')
      u = await value<Ticket>(db, `select public.inbox_ticket_update($1, $2::jsonb)`, [t.id, JSON.stringify({ status: 'RESOLVED', resolution: 'Sent a new ring' })])
      expect(u.resolution).toBe('Sent a new ring')
      await db.query(`select public.inbox_ticket_comment($1, 'Customer happy')`, [t.id])
      const list = await value<{ rows: Ticket[]; counts: Record<string, number> }>(db, `select public.inbox_tickets_list('{"status":"RESOLVED"}'::jsonb)`)
      expect(list.rows.map((r) => r.id)).toEqual([t.id])
      expect(list.counts.RESOLVED).toBe(1)
      expect(list.counts.ACTIVE).toBe(0)
      u = await value<Ticket>(db, `select public.inbox_ticket_update($1, '{"status":"OPEN"}'::jsonb)`, [t.id])
      expect(u.resolution).toBeNull()
      const kinds = (await value<{ events: Array<{ kind: string; from: string | null; to: string | null }> }>(db, `select public.inbox_ticket_view($1)`, [t.id])).events
      expect(kinds.filter((e) => e.kind === 'STATUS').map((e) => `${e.from}>${e.to}`)).toEqual(['OPEN>ON_HOLD', 'ON_HOLD>IN_PROGRESS', 'IN_PROGRESS>RESOLVED', 'RESOLVED>OPEN'])
      expect(kinds.some((e) => e.kind === 'NOTE')).toBe(true)

      // Search by phone and by ticket number; the menu's count.
      expect((await value<{ total: number }>(db, `select public.inbox_tickets_list('{"status":"ALL","q":"734510"}'::jsonb)`)).total).toBe(1)
      expect((await value<{ total: number }>(db, `select public.inbox_tickets_list($1::jsonb)`, [JSON.stringify({ status: 'ALL', q: String(t.number) })])).total).toBe(1)
      expect((await value<{ waiting: number }>(db, `select public.inbox_ticket_counts()`)).waiting).toBe(1)

      // The shop's rules: saved by a manager, read by the AI.
      await db.query(`select public.inbox_ticket_settings_save($1::jsonb)`, [JSON.stringify({ collect: { order_number: false }, instructions: 'Ask for an unboxing video' })])
      await asService(db)
      expect(await value(db, `select public.ai_ticket_rules()`)).toEqual({ collect: { photos: true, order_number: false, phone: true, wants: true }, instructions: 'Ask for an unboxing video' })
    }))

  it('who may do what: staff without inbox.reply cannot change a ticket, nobody outside the team is given one, visitors nothing', () =>
    inTx(async (db) => {
      const fb = await channel(db, '5557002')
      const m = await customerSays(db, fb, 'psid-t2', 'parcel ashe nai')
      await asService(db)
      const t = await value<Ticket>(db, `select public.ai_create_ticket($1, 'DELIVERY', 'Parcel late', null, '{}'::jsonb)`, [m.conversation_id])
      const owner = await createStaff(db, 'OWNER')
      const packer = await createStaff(db, 'PACKER')
      await asUser(db, packer)
      await expectError(db, `select public.inbox_tickets_list('{}'::jsonb)`, [], /permission|PERMISSION/i)
      await expectError(db, `select public.inbox_ticket_update($1, '{"status":"RESOLVED"}'::jsonb)`, [t.id], /permission|PERMISSION/i)
      await asUser(db, owner)
      await expectError(db, `select public.inbox_ticket_update($1, $2::jsonb)`, [t.id, JSON.stringify({ assigned_to: '00000000-0000-0000-0000-000000000123' })], /not on this team/)
      const mine = await value<Ticket>(db, `select public.inbox_ticket_update($1, $2::jsonb)`, [t.id, JSON.stringify({ assigned_to: owner })])
      expect(mine.assigned_to).toBe(owner)
      expect((await value<{ total: number }>(db, `select public.inbox_tickets_list('{"mine":true}'::jsonb)`)).total).toBe(1)
      await db.query('set local role anon')
      await expectError(db, `select public.inbox_tickets_list('{}'::jsonb)`, [], /permission denied/i)
    }))
})
