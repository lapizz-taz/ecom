import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createPlatformStaff, createProduct, createStaff, finishAiSetup } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 19 (11 Dec 2026, the owner's list): Version Control's trash (an old training version waits 14 days in the trash
// and is then deleted; the live version never), the ৳7,000 package, and for Super Admin one store's AI usage with
// its credit history, the answers that were slow and the chats that have waited too long.

const STORE_1 = '00000000-0000-4000-8000-000000000001'
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

interface Version { id: string; number: number; name: string; status: string }
interface Trashed extends Version { days_left: number; trashed_at: string; delete_at: string; trashed_by_name: string | null }
interface View { versions: Version[]; trash: Trashed[]; trash_days: number; published: { id: string; number: number } | null; audit: Array<{ action: string; version_number: number; detail: string | null }>; saved?: string }
const view = (db: Db) => value<View>(db, `select public.ai_training_view()`)

async function channel(db: Db, externalId: string, merchant?: string): Promise<string> {
  await asService(db, merchant)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name: 'Page' })])).id
}

/** A store with the assistant on (Version 1 published) and its owner signed in. */
async function start(db: Db, externalId = '555000111', merchant?: string) {
  const ch = await channel(db, externalId, merchant)
  const owner = await createStaff(db, 'OWNER', undefined, merchant)
  await finishAiSetup(db, owner, {}, merchant)
  await asUser(db, owner, 'owner@example.com', merchant)
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: [ch] })])
  return { owner, ch }
}

/** A saved draft version with something new in it. */
async function saveVersion(db: Db, name: string, greeting: string): Promise<string> {
  await db.query(`select public.ai_greeting_save($1)`, [greeting])
  return (await value<View>(db, `select public.ai_training_save($1, null)`, [name])).saved!
}

describe('Version Control: the trash', () => {
  it('an old version goes to the trash, waits there 14 days and can be put back', () =>
    inTx(async (db) => {
      await start(db)
      const two = await saveVersion(db, 'Trying a new greeting', 'Hello! Welcome.')
      const before = await view(db)
      expect(before.versions.map((v) => v.number)).toEqual([2, 1])
      expect(before.trash).toEqual([])
      expect(before.trash_days).toBe(14)

      const after = await value<View>(db, `select public.ai_training_trash($1)`, [two])
      expect(after.versions.map((v) => v.number)).toEqual([1])
      expect(after.trash).toHaveLength(1)
      expect(after.trash[0]).toMatchObject({ id: two, number: 2, name: 'Trying a new greeting', days_left: 14 })
      expect(after.audit.find((x) => x.action === 'TRASHED')).toMatchObject({ version_number: 2 })
      // Trashing it again changes nothing (no second line in the history).
      const again = await value<View>(db, `select public.ai_training_trash($1)`, [two])
      expect(again.audit.filter((a) => a.action === 'TRASHED')).toHaveLength(1)

      // Ten days later: four days left.
      await asSystem(db)
      await db.query(`update public.ai_training_versions set trashed_at = $2 where id = $1`, [two, ago(10 * 86400 + 60)])
      const owner = await value<string>(db, `select created_by from public.ai_training_versions where id = $1`, [two])
      await asUser(db, owner)
      expect((await view(db)).trash[0].days_left).toBe(4)

      // Put back: a version like any other again.
      const back = await value<View>(db, `select public.ai_training_untrash($1)`, [two])
      expect(back.versions.map((v) => v.number)).toEqual([2, 1])
      expect(back.trash).toEqual([])
      expect(back.audit.find((x) => x.action === 'UNTRASHED')).toMatchObject({ version_number: 2 })
    }))

  it('the version customers are answered from can never be trashed; publishing a trashed version takes it out of the trash', () =>
    inTx(async (db) => {
      await start(db)
      const live = (await view(db)).published!
      await expectError(db, `select public.ai_training_trash($1)`, [live.id], /VERSION_LIVE/)
      // A trashed version that is published (by its id) is live and no longer in the trash.
      const two = await saveVersion(db, 'Second', 'Hi!')
      await db.query(`select public.ai_training_trash($1)`, [two])
      const published = await value<View>(db, `select public.ai_training_publish($1)`, [two])
      expect(published.published).toMatchObject({ id: two })
      expect(published.trash).toEqual([])
      await asSystem(db)
      expect(await value<string | null>(db, `select trashed_at from public.ai_training_versions where id = $1`, [two])).toBeNull()
    }))

  it('after 14 days it is deleted for good, with a line in the history, and its number is never used again', () =>
    inTx(async (db) => {
      const { owner } = await start(db)
      const two = await saveVersion(db, 'Old idea', 'Hello there')
      const three = await saveVersion(db, 'Newer idea', 'Hello again')
      await db.query(`select public.ai_training_trash($1)`, [three])
      await db.query(`select public.ai_training_trash($1)`, [two])
      await asSystem(db)
      await db.query(`update public.ai_training_versions set trashed_at = $2 where id = $1`, [three, ago(14 * 86400 + 60)])
      // Past its 14 days it is not shown any more, even before the daily job ran.
      await asUser(db, owner)
      expect((await view(db)).trash.map((v) => v.number)).toEqual([2])
      await expectError(db, `select public.ai_training_untrash($1)`, [three], /NOT_FOUND/)
      // The daily job deletes it; the one with days left stays.
      await asService(db, null)
      expect(await value<number>(db, `select public._platform_ai_training_purge()`)).toBe(1)
      await asSystem(db)
      expect(await value<number>(db, `select count(*)::int from public.ai_training_versions where id = $1`, [three])).toBe(0)
      expect(await value<number>(db, `select count(*)::int from public.ai_training_versions where id = $1`, [two])).toBe(1)
      await asUser(db, owner)
      const now = await view(db)
      expect(now.audit.find((a) => a.action === 'DELETED')).toMatchObject({ version_number: 3, detail: 'Deleted after 14 days in the trash · Newer idea' })
      // The next version is 4: 3 is in the history as deleted and is not given out again.
      const next = await saveVersion(db, 'After the delete', 'Salam!')
      expect((await view(db)).versions.find((v) => v.id === next)?.number).toBe(4)
      // The live version is never deleted, whatever its row says.
      await asSystem(db)
      await db.query(`update public.ai_training_versions set trashed_at = $1 where merchant_id = $2 and status = 'PUBLISHED'`, [ago(30 * 86400), STORE_1])
      expect(await value<number>(db, `select count(*)::int from public.ai_training_versions where merchant_id = $1 and status = 'PUBLISHED'`, [STORE_1])).toBe(1)
      await asService(db, null)
      await db.query(`select public._platform_ai_training_purge()`)
      await asSystem(db)
      expect(await value<number>(db, `select count(*)::int from public.ai_training_versions where merchant_id = $1 and status = 'PUBLISHED'`, [STORE_1])).toBe(1)
    }))

  it('using the trash also clears what is past its 14 days in that store only', () =>
    inTx(async (db) => {
      const other = await createMerchant(db, 'Second store')
      const { owner } = await start(db)
      const two = await saveVersion(db, 'Old', 'One')
      const three = await saveVersion(db, 'Older', 'Two')
      const b = await start(db, '555000222', other)
      const theirs = (await value<View>(db, `select public.ai_training_save($1, null)`, ['Their idea'])).saved ?? (await view(db)).versions[0].id
      await db.query(`select public.ai_greeting_save($1)`, ['B says hi'])
      const theirs2 = (await value<View>(db, `select public.ai_training_save($1, null)`, ['Their second idea'])).saved!
      await db.query(`select public.ai_training_trash($1)`, [theirs2])
      await asUser(db, owner)
      await db.query(`select public.ai_training_trash($1)`, [two])
      await asSystem(db)
      await db.query(`update public.ai_training_versions set trashed_at = $1 where id = any($2::uuid[])`, [ago(15 * 86400), [two, theirs2]])
      // Store A trashes another version: its own expired one goes, store B's expired one is not touched by it.
      await asUser(db, owner)
      await db.query(`select public.ai_training_trash($1)`, [three])
      await asSystem(db)
      expect(await value<number>(db, `select count(*)::int from public.ai_training_versions where id = $1`, [two])).toBe(0)
      expect(await value<number>(db, `select count(*)::int from public.ai_training_versions where id = $1`, [theirs2])).toBe(1)
      // One store cannot trash, put back or see another store's versions.
      await asUser(db, owner)
      await expectError(db, `select public.ai_training_trash($1)`, [theirs], /NOT_FOUND/)
      await expectError(db, `select public.ai_training_untrash($1)`, [theirs2], /NOT_FOUND/)
      expect((await view(db)).trash.map((v) => v.id)).toEqual([three])
      await asUser(db, b.owner, 'owner@example.com', other)
      expect((await view(db)).trash).toEqual([])
    }))

  it('only a manager moves a version to the trash or puts it back', () =>
    inTx(async (db) => {
      await start(db)
      const two = await saveVersion(db, 'Second', 'Hi!')
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.ai_training_trash($1)`, [two], /PERMISSION_DENIED|permission/i)
      await expectError(db, `select public.ai_training_untrash($1)`, [two], /PERMISSION_DENIED|permission/i)
    }))
})

describe('Super Admin: the ৳7,000 package, one store\'s AI usage, slow and missing replies', () => {
  it('AI Messaging Pro costs ৳7,000; Starter stays ৳5,000', () =>
    inTx(async (db) => {
      await asSystem(db, null)
      const rows = (await db.query(`select name, price::int as price, credits from public.credit_packages where credit_type = 'AI' order by sort_order`)).rows
      expect(rows).toEqual([{ name: 'AI Messaging Starter', price: 5000, credits: 6600 }, { name: 'AI Messaging Pro', price: 7000, credits: 10000 }])
    }))

  it('one store\'s usage per day and every credit added or taken away; an employee sees only the stores they may', () =>
    inTx(async (db) => {
      const other = await createMerchant(db, 'Second store')
      await start(db)
      await asSystem(db)
      // Answers of store 1: two delivered (one slow), one failed, one handed over; a test chat is never counted.
      await db.query(`insert into public.ai_runs (merchant_id, status, ms, preview, error, reply) values
        ($1, 'REPLIED', 4000, false, null, 'secret words'), ($1, 'REPLIED', 26000, false, null, 'more secret words'),
        ($1, 'FAILED', 9000, false, 'Gemini: timeout', null), ($1, 'HANDED_OVER', 3000, false, null, null), ($1, 'REPLIED', 99000, true, null, null)`, [STORE_1])
      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'admin@example.com', null)
      // Credits a Super Admin added, and one answer charged.
      await asSystem(db)
      await db.query(`insert into public.credit_ledger (merchant_id, credit_type, kind, amount, balance_after, reason, actor_kind, idempotency_key) values
        ($1, 'AI', 'ADJUSTMENT', 500, 500, 'Welcome credits', 'PLATFORM', 'test-add'), ($1, 'AI', 'USAGE', -1, 499, 'AI reply', 'SYSTEM', 'ai-reply:test-1')`, [STORE_1])
      await asUser(db, admin, 'admin@example.com', null)
      const usage = await value<{ store: string; unlimited: boolean; feature_on: boolean; totals: { replies: number; failed: number; handed_over: number; slow: number; median_ms: number };
        balance: number; credits_used: number; by_day: Array<{ replies: number; failed: number; handed_over: number; credits: number }>; ledger: Array<{ kind: string; amount: number; reason: string | null; by: string }> }>(
        db, `select public.platform_ai_usage($1, 30)`, [STORE_1])
      expect(usage.totals).toMatchObject({ replies: 2, failed: 1, handed_over: 1, slow: 1 })
      expect(usage.by_day[0]).toMatchObject({ replies: 2, failed: 1, handed_over: 1, credits: 1 })
      expect(usage.balance).toBe(499)
      expect(usage.credits_used).toBe(1)
      // The per-answer deductions are counted by day; the list is what people added or took away.
      expect(usage.ledger).toEqual([expect.objectContaining({ kind: 'ADJUSTMENT', amount: 500, reason: 'Welcome credits', by: 'Platform' })])
      expect(usage.unlimited).toBe(false)
      expect(usage.feature_on).toBe(true)
      expect(JSON.stringify(usage)).not.toContain('secret words')

      // Slow answers per store.
      const health = await value<{ slow: Array<{ store_id: string; slow: number; replies: number; max_ms: number }>; missing: Array<{ store_id: string; count: number; reasons: Array<{ reason: string; count: number }> }> }>(
        db, `select public.platform_ai_health(7)`)
      expect(health.slow.find((s) => s.store_id === STORE_1)).toMatchObject({ slow: 1, replies: 2, max_ms: 26000 })
      expect(health.missing).toEqual([])

      // An employee limited to the second store cannot open the first store's usage.
      const limited = await createPlatformStaff(db, 'BILLING_MANAGER', { scope: 'ASSIGNED', merchants: [other] })
      await asUser(db, limited, 'support@example.com', null)
      await expectError(db, `select public.platform_ai_usage($1, 30)`, [STORE_1], /NOT_FOUND|PERMISSION_DENIED|permission/i)
      // A store's own owner is not a platform employee.
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await expectError(db, `select public.platform_ai_usage($1, 30)`, [STORE_1], /PERMISSION_DENIED|permission|platform/i)
    }))

  it('a chat that has waited over 30 minutes for a person shows as a missing reply, with why', () =>
    inTx(async (db) => {
      const { ch } = await start(db)
      await asService(db)
      const r = await value<{ conversation_id: string; message_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
        channel_id: ch, kind: 'MESSAGE', thread_key: 'psid-w1', customer: { external_id: 'psid-w1', name: 'Customer' },
        message: { external_id: 'mw1', body: 'kobe pabo?', created_at: ago(10) } })])
      // The chat as the assistant leaves it when an answer fails: waiting in Unreplied, 45 minutes ago.
      await asSystem(db)
      await db.query(`insert into public.ai_conversations (conversation_id, merchant_id, queue, queue_at, unreplied_reason)
        values ($1, $3, 'UNREPLIED', $2, 'The assistant could not answer: Gemini: timeout')
        on conflict (conversation_id) do update set queue = 'UNREPLIED', queue_at = excluded.queue_at, unreplied_reason = excluded.unreplied_reason`,
      [r.conversation_id, ago(45 * 60), STORE_1])
      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'admin@example.com', null)
      const health = await value<{ missing: Array<{ store_id: string; count: number; oldest_at: string; reasons: Array<{ reason: string; count: number }> }> }>(db, `select public.platform_ai_health(7)`)
      const mine = health.missing.find((m) => m.store_id === STORE_1)
      expect(mine).toMatchObject({ count: 1, reasons: [{ reason: 'The assistant could not answer: Gemini: timeout', count: 1 }] })
      expect(JSON.stringify(health)).not.toContain('kobe pabo')
      // A chat that has waited 10 minutes is not yet "missing".
      await asSystem(db)
      await db.query(`update public.ai_conversations set queue_at = $2 where conversation_id = $1`, [r.conversation_id, ago(10 * 60)])
      await asUser(db, admin, 'admin@example.com', null)
      expect((await value<{ missing: unknown[] }>(db, `select public.platform_ai_health(7)`)).missing).toEqual([])
    }))
})

// The owner's list, points 7 and 11: "keep every store's AI knowledge separate … if one store charges ৳80 and another
// ৳120, each customer must get their own store's rate, including after a model switch or reconnect". The AI model is
// one for every store and holds nothing of any store: everything it is told comes from these functions, called as
// one store, so the test is on them.
describe('two stores, two catalogs, two delivery charges: nothing crosses over', () => {
  async function platformOn(db: Db) {
    await asSystem(db, null)
    await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', '{"enabled": true, "model": "gemini-3.5-flash-lite"}'::jsonb)
                    on conflict (key) do update set value = excluded.value`)
    await asService(db, null)
    await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'test…key', null)`)
  }
  async function zone(db: Db, name: string, charge: number, merchant?: string) {
    await asSystem(db, merchant)
    await db.query(`update public.delivery_zones set is_active = false where merchant_id = public.current_merchant_id()`)
    await db.query(`insert into public.delivery_zones (name, districts, areas, charge, return_charge, estimated_days, is_default, is_active, sort_order)
                    values ($1, '{}', '{}', $2, 0, '1-2', true, true, 1)`, [name, charge])
  }
  async function says(db: Db, ch: string, thread: string, merchant?: string) {
    await asService(db, merchant)
    const r = await value<{ conversation_id: string; message_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
      channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Customer' },
      message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body: 'delivery charge koto?', created_at: ago(10) } })])
    await db.query(`select public.ai_on_message($1, $2)`, [r.conversation_id, r.message_id])
    return JSON.stringify((await value<{ context?: unknown }>(db, `select public.ai_claim($1, 0)`, [r.conversation_id])).context ?? null)
  }
  type Quote = { delivery_charge: number; total: number; lines: Array<{ name: string }>; stock_errors: unknown[] }
  type Hit = { name: string }

  it('each store\'s assistant finds only its own products and quotes its own delivery charge, also after its Page is removed and connected again', () =>
    inTx(async (db) => {
      await platformOn(db)
      const other = await createMerchant(db, 'Gadget store')
      const a = await start(db, '5559210')
      const b = await start(db, '5559211', other)
      await zone(db, 'Store A zone', 80)
      await zone(db, 'Store B zone', 120, other)
      const ring = await createProduct(db, { name: 'Moon Ring', price: 500 })
      const fan = await createProduct(db, { name: 'Desk Fan', price: 900, merchantId: other })

      // The price check, as each store's server: its own product with its own delivery charge.
      await asService(db)
      const qa = await value<Quote>(db, `select public.ai_quote($1::jsonb)`, [JSON.stringify([{ variant_id: ring.variantIds[0], quantity: 1 }])])
      expect(qa).toMatchObject({ delivery_charge: 80, total: 580 })
      await asService(db, other)
      const qb = await value<Quote>(db, `select public.ai_quote($1::jsonb)`, [JSON.stringify([{ variant_id: fan.variantIds[0], quantity: 1 }])])
      expect(qb).toMatchObject({ delivery_charge: 120, total: 1020 })
      // Store B's server cannot price store A's product at all.
      const crossed = await db.query('savepoint crossed').then(() => db.query(`select public.ai_quote($1::jsonb) as q`, [JSON.stringify([{ variant_id: ring.variantIds[0], quantity: 1 }])]))
        .then((r) => r.rows[0].q as Quote, async () => { await db.query('rollback to savepoint crossed'); return null })
      expect(crossed === null || crossed.lines.length === 0 || crossed.stock_errors.length > 0).toBe(true)

      // The product search, as each store's server: the other store's product is never found.
      const names = async (merchant?: string) => {
        await asService(db, merchant)
        return (await value<Hit[]>(db, `select public.ai_product_search('', 20)`)).map((h) => h.name)
      }
      expect(await names()).toContain('Moon Ring')
      expect(await names()).not.toContain('Desk Fan')
      expect(await names(other)).toContain('Desk Fan')
      expect(await names(other)).not.toContain('Moon Ring')

      // What the assistant is told about delivery in a chat: its own store's zone, before and after a reconnect.
      const before = await says(db, a.ch, 'psid-x1')
      expect(before).toContain('Store A zone')
      expect(before).not.toContain('Store B zone')
      const theirs = await says(db, b.ch, 'psid-x2', other)
      expect(theirs).toContain('Store B zone')
      expect(theirs).not.toContain('Store A zone')

      // Store A removes its Page and connects it again (a new connection), and turns the AI on for it.
      await asService(db)
      await db.query(`select public.inbox_channel_remove($1, $2)`, [a.ch, a.owner])
      const again = await channel(db, '5559210')
      await asUser(db, a.owner)
      await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: [again] })])
      const after = await says(db, again, 'psid-x3')
      expect(after).toContain('Store A zone')
      expect(after).not.toContain('Store B zone')
      expect(after).not.toContain('Desk Fan')
      await asService(db)
      expect(await value<Quote>(db, `select public.ai_quote($1::jsonb)`, [JSON.stringify([{ variant_id: ring.variantIds[0], quantity: 1 }])])).toMatchObject({ delivery_charge: 80 })
      await asService(db, other)
      expect(await value<Quote>(db, `select public.ai_quote($1::jsonb)`, [JSON.stringify([{ variant_id: fan.variantIds[0], quantity: 1 }])])).toMatchObject({ delivery_charge: 120 })
    }))
})
