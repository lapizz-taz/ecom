import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createPlatformStaff, createStaff } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 32 (14 Dec 2026, the owner): every hold of a Page is recorded; the owner's and managers' devices hear when Meta
// pauses a Page and when it sends again; Super Admin sees every held Page across stores and how often.

const STORE_1 = '00000000-0000-4000-8000-000000000001'
const HOLD = 'Meta has temporarily stopped this Page from sending messages. Fullfilio cannot lift this. [HTTP 400, code 10, subcode 1893063]'

async function channel(db: Db, externalId: string, name = 'Soñar', merchant = STORE_1): Promise<string> {
  await asService(db, merchant)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name })])).id
}
const status = async (db: Db, ch: string, s: 'OK' | 'FAILED', error: string | null = null, merchant = STORE_1) => {
  await asService(db, merchant)
  await db.query(`select public.inbox_channel_status($1, $2, $3)`, [ch, s, error])
}
async function device(db: Db, user: string, n: number, merchant = STORE_1) {
  await asSystem(db, merchant)
  await db.query(`insert into public.push_subscriptions (merchant_id, user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4, $5)`,
    [merchant, user, `https://fcm.googleapis.com/fcm/send/test-${n}`, 'A'.repeat(87), 'B'.repeat(22)])
}
type Hold = { refusals: number; ended_by: string | null; open: boolean }
const holds = async (db: Db, ch: string) => {
  await asSystem(db)
  return (await db.query<Hold>(`select refusals, ended_by, ended_at is null as open from public.inbox_channel_holds where channel_id = $1 order by started_at`, [ch])).rows
}
const alerts = async (db: Db, merchant = STORE_1) => {
  await asSystem(db, merchant)
  return (await db.query<{ kind: string; title: string; body: string; url: string; tag: string }>(
    `select kind, title, body, url, tag from public.push_alerts where merchant_id = $1 order by id`, [merchant])).rows
}

describe('holds of a Page', () => {
  it('a hold opens on Meta\'s words, counts more refusals, and ends when a message goes through', () =>
    inTx(async (db) => {
      const ch = await channel(db, '5558101')
      await status(db, ch, 'FAILED', HOLD)
      await status(db, ch, 'FAILED', HOLD)
      expect(await holds(db, ch)).toEqual([{ refusals: 2, ended_by: null, open: true }])
      await status(db, ch, 'OK')
      await status(db, ch, 'OK')
      expect(await holds(db, ch)).toEqual([{ refusals: 2, ended_by: 'SENT', open: false }])
      // Another kind of refusal is not a hold.
      await status(db, ch, 'FAILED', 'The connection to this Page expired or was revoked.')
      expect(await holds(db, ch)).toHaveLength(1)
    }))

  it('a refusal more than 2 hours after the open hold\'s last one is a new hold', () =>
    inTx(async (db) => {
      const ch = await channel(db, '5558102')
      await status(db, ch, 'FAILED', HOLD)
      await asSystem(db)
      await db.query(`update public.inbox_channel_holds set started_at = now() - interval '3 hours', last_refusal_at = now() - interval '3 hours' where channel_id = $1`, [ch])
      await status(db, ch, 'FAILED', HOLD)
      expect(await holds(db, ch)).toEqual([{ refusals: 1, ended_by: 'UNKNOWN', open: false }, { refusals: 1, ended_by: null, open: true }])
    }))
})

describe('alerts for the owner and managers', () => {
  it('one alert when the hold starts (with the Carousel tip for one by one) and one when it ends; only where a device listens', () =>
    inTx(async (db) => {
      const ch = await channel(db, '5558201')
      // No device: nothing queued.
      await status(db, ch, 'FAILED', HOLD)
      await status(db, ch, 'OK')
      expect(await alerts(db)).toEqual([])

      const owner = await createStaff(db, 'OWNER')
      await device(db, owner, 1)
      await asSystem(db)
      await db.query(`insert into public.ai_settings (merchant_id, products) values ($1, '{"send":"ONE_BY_ONE"}'::jsonb)
                      on conflict (merchant_id) do update set products = excluded.products`, [STORE_1])
      await status(db, ch, 'FAILED', HOLD)
      await status(db, ch, 'FAILED', HOLD)
      await status(db, ch, 'OK')
      const a = await alerts(db)
      expect(a.map((x) => x.kind)).toEqual(['PAGE_HOLD', 'PAGE_RESUMED'])
      expect(a[0]).toMatchObject({ title: 'Meta paused messages from Soñar', url: '/admin/ai/controls', tag: `page-hold-${ch}` })
      expect(a[0].body).toContain('Tip: Carousel sends fewer messages')
      expect(a[1].title).toBe('Soñar is sending again')
      expect(a[1].body).toMatch(/after a pause of about 1 minute\. Safe sending stays on/)
      // Sending again after a refusal of another kind is not an end of a hold.
      await status(db, ch, 'FAILED', 'The connection to this Page expired or was revoked.')
      await status(db, ch, 'OK')
      expect(await alerts(db)).toHaveLength(2)
    }))

  it('the claim goes to active owners and managers only, once, and push_due sees it', () =>
    inTx(async (db) => {
      const ch = await channel(db, '5558301')
      const owner = await createStaff(db, 'OWNER')
      const admin = await createStaff(db, 'ADMIN')
      const caller = await createStaff(db, 'CALL')
      await device(db, owner, 11)
      await device(db, admin, 12)
      await device(db, caller, 13)
      await status(db, ch, 'FAILED', HOLD)
      await asSystem(db, null)
      expect(await value<boolean>(db, `select public.push_due()`)).toBe(true)
      await asService(db)
      const claim = await value<{ alerts: Array<{ kind: string }>; devices: Array<{ user_id: string }> }>(db, `select public.push_alert_claim(50)`)
      expect(claim.alerts.map((x) => x.kind)).toEqual(['PAGE_HOLD'])
      expect(claim.devices.map((d) => d.user_id).sort()).toEqual([owner, admin].sort())
      expect((await value<{ alerts: unknown[] }>(db, `select public.push_alert_claim(50)`)).alerts).toEqual([])
      // A store's staff cannot claim or read the queue themselves.
      await asUser(db, owner)
      await expectError(db, `select public.push_alert_claim(50)`, [], /permission denied/i)
      await expectError(db, `select * from public.push_alerts`, [], /permission denied/i)
    }))

  it('one store\'s hold queues nothing for another store, and its claim never sees the other\'s alerts', () =>
    inTx(async (db) => {
      const other = await createMerchant(db)
      const mine = await channel(db, '5558401')
      const theirs = await channel(db, '5558402', 'Other Page', other)
      await device(db, await createStaff(db, 'OWNER'), 21)
      await device(db, await createStaff(db, 'OWNER', undefined, other), 22, other)
      await status(db, theirs, 'FAILED', HOLD, other)
      expect(await alerts(db)).toEqual([])
      expect(await alerts(db, other)).toHaveLength(1)
      await asService(db)
      expect((await value<{ alerts: unknown[] }>(db, `select public.push_alert_claim(50)`)).alerts).toEqual([])
      void mine
    }))
})

describe('Super Admin: Pages Meta paused', () => {
  it('lists each held Page with how often, the last holds and how the store sends; employees see only their stores', () =>
    inTx(async (db) => {
      const other = await createMerchant(db)
      const ch = await channel(db, '5558501')
      const theirs = await channel(db, '5558502', 'Other Page', other)
      await status(db, ch, 'FAILED', HOLD)
      await status(db, ch, 'OK')
      await status(db, ch, 'FAILED', HOLD)
      await asSystem(db)
      // The first hold was a week and a half ago.
      await db.query(`update public.inbox_channel_holds set started_at = now() - interval '10 days', last_refusal_at = now() - interval '10 days', ended_at = now() - interval '10 days' + interval '18 minutes'
                      where channel_id = $1 and ended_by = 'SENT'`, [ch])
      await status(db, theirs, 'FAILED', HOLD, other)

      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'admin@example.com', null)
      type Page = { channel_id: string; page: string; store_id: string; held_now: boolean; holds: number; holds_7d: number; refusals: number; send: string; safe_until: string | null;
        recent: Array<{ ended_by: string | null }> }
      const v = await value<{ days: number; pages: Page[]; holds: number; stores: number }>(db, `select public.platform_ai_holds(30)`)
      expect(v.stores).toBe(2)
      const mine = v.pages.find((p) => p.channel_id === ch)!
      expect(mine).toMatchObject({ page: 'Soñar', store_id: STORE_1, held_now: true, holds: 2, holds_7d: 1, refusals: 2, send: 'CAROUSEL_LIMIT' })
      expect(mine.safe_until).toBeTruthy()
      expect(mine.recent.map((r) => r.ended_by)).toEqual([null, 'SENT'])
      // 7 days: the old hold is out.
      expect((await value<{ pages: Page[] }>(db, `select public.platform_ai_holds(7)`)).pages.find((p) => p.channel_id === ch)?.holds).toBe(1)

      const limited = await createPlatformStaff(db, 'BILLING_MANAGER', { scope: 'ASSIGNED', merchants: [other] })
      await asUser(db, limited, 'support@example.com', null)
      const seen = await value<{ pages: Page[] }>(db, `select public.platform_ai_holds(30)`)
      expect(seen.pages.map((p) => p.store_id)).toEqual([other])

      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await expectError(db, `select public.platform_ai_holds(30)`, [], /PERMISSION_DENIED|permission/i)
    }))
})
