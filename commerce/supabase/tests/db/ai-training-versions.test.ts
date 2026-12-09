import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// SQL 12 (AI training versions): what the owner edits is a draft; customers are answered from the published version;
// every version is kept and an old one comes back as a new version.

type Version = { id: string; number: number; name: string; status: string; based_on_number: number | null; changes: Record<string, unknown> }
type View = {
  published: { id: string; number: number; name: string } | null
  unpublished: { total: number; settings: string[]; examples: { added: number; removed: number; changed: number } } | null
  unsaved: boolean; versions: Version[]; config: Record<string, string>; saved?: string
  audit: Array<{ action: string; version_number: number | null }>
}
type Context = { settings: { greeting: string | null; shop_notes: string; config?: Record<string, string> }; examples: Array<{ customer: string; reply: string }>; training?: { number: number } }

async function channel(db: Db): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: '555000111', name: 'Sonar Page' })])).id
}
async function conversation(db: Db, ch: string): Promise<string> {
  await asService(db)
  return (await value<{ conversation_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: 't-1', customer: { external_id: 't-1', name: 'Mahabuba' },
    message: { external_id: 'm-1', body: 'Delivery charge koto?', created_at: new Date().toISOString() },
  })])).conversation_id
}
/** What the server reads when it answers a customer. */
async function live(db: Db, conv: string): Promise<Context> {
  await asService(db)
  return value<Context>(db, `select public._ai_context($1)`, [conv])
}
const view = (db: Db) => value<View>(db, `select public.ai_training_view()`)

async function start(db: Db) {
  const ch = await channel(db)
  const owner = await createStaff(db, 'OWNER')
  await finishAiSetup(db, owner)
  await db.query(`select public.ai_greeting_save($1)`, ['Assalamu alaikum! Sonar e shagotom.'])
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: [ch] })])
  const conv = await conversation(db, ch)
  await asUser(db, owner)
  return { owner, conv }
}

describe('AI training versions', () => {
  it('turning the assistant on publishes Version 1 from what the store has', () =>
    inTx(async (db) => {
      await start(db)
      const v = await view(db)
      expect(v.versions.map((x) => [x.number, x.name, x.status])).toEqual([[1, 'Initial training', 'PUBLISHED']])
      expect(v.published?.number).toBe(1)
      expect(v.unpublished?.total).toBe(0)
      expect(v.audit[0]).toMatchObject({ action: 'INITIAL', version_number: 1 })
    }))

  it('a draft never reaches customers: the greeting, an approved answer and the behaviour go live only when published', () =>
    inTx(async (db) => {
      const { owner, conv } = await start(db)
      await db.query(`select public.ai_greeting_save($1)`, ['Hello! Notun greeting.'])
      await db.query(`select public.ai_example_save($1::jsonb)`, [JSON.stringify({ customer_text: 'Gift wrap hobe?', reply_text: 'Ji apu, gift wrap free.' })])
      await db.query(`select public.ai_training_config_save($1::jsonb)`, [JSON.stringify({ tone: 'FRIENDLY', reply_length: 'SHORT', never_say: 'Never promise same-day delivery.' })])
      const draft = await view(db)
      expect(draft.unpublished?.total).toBeGreaterThanOrEqual(3)
      expect(draft.unpublished?.settings).toEqual(expect.arrayContaining(['greeting', 'config.tone', 'config.never_say']))
      expect(draft.unpublished?.examples.added).toBe(1)

      // Customers still get Version 1.
      let ctx = await live(db, conv)
      expect(ctx.settings.greeting).toBe('Assalamu alaikum! Sonar e shagotom.')
      expect(ctx.examples).toEqual([])
      expect(ctx.settings.config ?? {}).toEqual({})
      expect(ctx.training?.number).toBe(1)

      // The owner, in the admin, reads the draft (what the test chat answers from).
      await asUser(db, owner)
      const mine = await value<{ snapshot: { settings: { greeting: string }; examples: Array<{ customer: string }> } }>(db, `select public.ai_training_get('draft')`)
      expect(mine.snapshot.settings.greeting).toBe('Hello! Notun greeting.')
      expect(mine.snapshot.examples.map((e) => e.customer)).toEqual(['Gift wrap hobe?'])

      const published = await value<View>(db, `select public.ai_training_publish(null, $1, $2)`, ['Friendlier replies', 'New greeting and the gift wrap answer'])
      expect(published.versions.map((x) => [x.number, x.status])).toEqual([[2, 'PUBLISHED'], [1, 'ARCHIVED']])
      expect(published.versions[0]).toMatchObject({ name: 'Friendlier replies' })
      expect(published.unpublished?.total).toBe(0)
      ctx = await live(db, conv)
      expect(ctx.settings.greeting).toBe('Hello! Notun greeting.')
      expect(ctx.examples.map((e) => e.reply)).toEqual(['Ji apu, gift wrap free.'])
      expect(ctx.settings.config).toMatchObject({ tone: 'FRIENDLY', reply_length: 'SHORT' })
      expect(ctx.training?.number).toBe(2)
    }))

  it('a saved draft version is not live; publishing it later makes it live', () =>
    inTx(async (db) => {
      const { conv } = await start(db)
      await db.query(`select public.ai_greeting_save($1)`, ['Draft greeting'])
      const saved = await value<View>(db, `select public.ai_training_save($1, $2)`, ['Trying a new greeting', null])
      expect(saved.versions.map((x) => [x.number, x.status])).toEqual([[2, 'DRAFT'], [1, 'PUBLISHED']])
      expect(saved.unsaved).toBe(false)
      expect((await live(db, conv)).settings.greeting).toBe('Assalamu alaikum! Sonar e shagotom.')
      await asUser(db, (await one<{ id: string }>(db, `select created_by as id from public.ai_training_versions where number = 2`)).id)
      // Publishing with no version given publishes that same saved draft (no twin is made).
      const published = await value<View>(db, `select public.ai_training_publish()`)
      expect(published.versions.map((x) => [x.number, x.status])).toEqual([[2, 'PUBLISHED'], [1, 'ARCHIVED']])
      expect((await live(db, conv)).settings.greeting).toBe('Draft greeting')
    }))

  it('restoring an old version makes a new version from it and keeps every newer one', () =>
    inTx(async (db) => {
      const { owner, conv } = await start(db)
      await db.query(`select public.ai_greeting_save($1)`, ['Greeting two'])
      await db.query(`select public.ai_example_save($1::jsonb)`, [JSON.stringify({ customer_text: 'COD ache?', reply_text: 'Ji, sara desh e COD ache.' })])
      await db.query(`select public.ai_training_publish(null, 'Version two', null)`)
      await asUser(db, owner)
      // Something being edited when the owner restores: it is kept as a version of its own.
      await db.query(`select public.ai_greeting_save($1)`, ['Half-written greeting'])
      const v1 = (await view(db)).versions.find((x) => x.number === 1)!
      const restored = await value<View>(db, `select public.ai_training_restore($1)`, [v1.id])
      expect(restored.versions.map((x) => [x.number, x.status])).toEqual([[4, 'DRAFT'], [3, 'DRAFT'], [2, 'PUBLISHED'], [1, 'ARCHIVED']])
      expect(restored.versions[0]).toMatchObject({ name: 'Restored from Version 1', based_on_number: 1 })
      expect(restored.versions[1].name).toMatch(/Draft kept before restoring Version 1/)
      // The draft is Version 1's training again; customers still get Version 2 until the restored one is published.
      const draft = await value<{ snapshot: { settings: { greeting: string }; examples: unknown[] } }>(db, `select public.ai_training_get('draft')`)
      expect(draft.snapshot.settings.greeting).toBe('Assalamu alaikum! Sonar e shagotom.')
      expect(draft.snapshot.examples).toEqual([])
      expect((await live(db, conv)).settings.greeting).toBe('Greeting two')
      await asUser(db, owner)
      const live4 = await value<View>(db, `select public.ai_training_publish($1)`, [restored.saved])
      expect(live4.versions.map((x) => [x.number, x.status])).toEqual([[4, 'PUBLISHED'], [3, 'DRAFT'], [2, 'ARCHIVED'], [1, 'ARCHIVED']])
      const ctx = await live(db, conv)
      expect(ctx.settings.greeting).toBe('Assalamu alaikum! Sonar e shagotom.')
      expect(ctx.examples).toEqual([])
      // Version 2 is still there, whole, to open or restore.
      await asUser(db, owner)
      const two = await value<{ snapshot: { examples: Array<{ customer: string }> } }>(db, `select public.ai_training_get($1)`, [live4.versions.find((x) => x.number === 2)!.id])
      expect(two.snapshot.examples.map((e) => e.customer)).toEqual(['COD ache?'])
      expect(live4.audit.map((a) => a.action)).toEqual(expect.arrayContaining(['INITIAL', 'PUBLISHED', 'AUTOSAVED', 'RESTORED']))
    }))

  it('only managers publish, a version of another store cannot be opened, and the behaviour is checked', () =>
    inTx(async (db) => {
      await start(db)
      await expectError(db, `select public.ai_training_get($1)`, ['00000000-0000-4000-8000-00000000ffff'], /NOT_FOUND/)
      await expectError(db, `select public.ai_training_config_save($1::jsonb)`, [JSON.stringify({ tone: 'RUDE' })], /unknown reply tone/)
      await expectError(db, `select public.ai_training_config_save($1::jsonb)`, [JSON.stringify({ personality: 'x'.repeat(301) })], /up to 300/)
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.ai_training_publish()`, [], /PERMISSION|permission/)
      await expectError(db, `select public.ai_training_save('x', null)`, [], /PERMISSION|permission/)
      await asSystem(db)
      const policies = await value<string[]>(db, `select array_agg(policyname::text order by policyname) from pg_policies where tablename = 'ai_training_versions'`)
      expect(policies).toEqual(['app_owner_all', 'tenant_isolation'])
    }))
})
