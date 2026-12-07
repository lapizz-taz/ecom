import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createProduct, createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// SQL 7 (7 Dec 2026): Comment replies (defaults for every post, a post's own settings, removal of comments with
// bad words), the AI Product Map and the AI Trainer.

async function channel(db: Db, platform = 'FACEBOOK', externalId = '5550001'): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform, external_id: externalId, name: 'Sonar Page' })])).id
}

type Ingested = { conversation_id: string; message_id: string }
const ingest = async (db: Db, p: Record<string, unknown>) => {
  await asService(db)
  return value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify(p)])
}
const comment = (ch: string, id: string, post: string, body: string, opts: { who?: string; parent?: string } = {}) => ({
  channel_id: ch, kind: 'COMMENT', thread_key: opts.parent ?? id, customer: { external_id: opts.who ?? `u-${id}`, name: `User ${id}` },
  post: { id: post }, message: { external_id: id, body, sender_name: `User ${id}`, reply_to_external_id: opts.parent },
})
const savePost = async (db: Db, ch: string, post: Record<string, unknown>) => {
  await asService(db)
  await db.query(`select public.inbox_post_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, ...post })])
}

interface CommentPlan {
  replies: Array<{ rule_id: string; name: string }>
  moderate?: { reason: string }
  comments?: {
    removal: { on: boolean; bad_words: string; links: string; phones: string; words: string[]; words_action: string; allow: string[]; ai_check: boolean }
    reply: { source: string; public: Record<string, unknown>; private: Record<string, unknown> } | null
    why_not: string | null
    top: boolean
    ai: boolean
    repeat: boolean
    customer_name: string
    post: { id: string; caption: string | null; is_live: boolean; note: string | null; product_ids: string[]; source: string }
  }
}
const plan = async (db: Db, r: Ingested) => {
  await asService(db)
  return value<CommentPlan>(db, `select public.inbox_automation_plan($1, $2)`, [r.conversation_id, r.message_id])
}
const record = async (db: Db, p: Record<string, unknown>) => {
  await asService(db)
  await db.query(`select public.inbox_automation_record($1::jsonb)`, [JSON.stringify(p)])
}

describe('comment replies: defaults for every post', () => {
  it('before anything is saved: bad words are deleted, the earlier moderation carries over, no replies', () =>
    inTx(async (db) => {
      const ch = await channel(db)
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      let s = await value<{ settings: { saved: boolean; removal: Record<string, unknown>; public: { on: boolean; mode: string } } }>(db, `select public.inbox_comment_settings()`)
      expect(s.settings.saved).toBe(false)
      expect(s.settings.removal).toMatchObject({ on: true, bad_words: 'DELETE', links: 'OFF', phones: 'OFF', words: [], ai_check: true })
      expect(s.settings.public).toMatchObject({ on: false, mode: 'AI' })

      // The earlier moderation (hide links, phones and "scam") becomes HIDE for each.
      await db.query(`select public.inbox_settings_save($1::jsonb)`, [JSON.stringify({ moderation: { enabled: true, keywords: ['scam'] }, moderation_channels: [ch] })])
      s = await value(db, `select public.inbox_comment_settings()`)
      expect(s.settings.removal).toMatchObject({ on: true, bad_words: 'DELETE', links: 'HIDE', phones: 'HIDE', words: ['scam'] })

      const c = await ingest(db, comment(ch, 'c1', 'post_A', 'f*ck this'))
      const p = await plan(db, c)
      expect(p.comments?.removal).toMatchObject({ on: true, bad_words: 'DELETE' })
      expect(p.comments?.reply).toBeNull()
      expect(p.comments?.why_not).toBe('Public and private replies are off')
      expect(p.comments?.top).toBe(true)
      expect(p.replies).toEqual([])
    }))

  it('saving checks every choice and keeps the earlier moderation keys in step', () =>
    inTx(async (db) => {
      const ch = await channel(db)
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await expectError(db, `select public.inbox_comment_settings_save($1::jsonb)`, [JSON.stringify({ public: { on: true, mode: 'TEXT', text: '  ' } })], /write the public reply/)
      await expectError(db, `select public.inbox_comment_settings_save($1::jsonb)`, [JSON.stringify({ removal: { links: 'BURN' } })], /Delete, Hide or Off/)
      await expectError(db, `select public.inbox_comment_settings_save($1::jsonb)`,
        [JSON.stringify({ removal: { words: Array.from({ length: 101 }, (_, i) => `w${i}`) } })], /at most 100 words of your own/)
      await expectError(db, `select public.inbox_comment_settings_save($1::jsonb)`, [JSON.stringify({ channel_ids: ['00000000-0000-4000-8000-00000000dead'] })], /unknown channel/)

      const saved = await value<{ settings: Record<string, unknown> }>(db, `select public.inbox_comment_settings_save($1::jsonb)`, [JSON.stringify({
        public: { on: true, mode: 'AI', say_price: true }, private: { on: true, mode: 'TEXT', text: 'Hi {name}, details in your inbox' },
        removal: { on: true, bad_words: 'DELETE', links: 'DELETE', phones: 'HIDE', words: [' Fake ', 'fake', 'ভুয়া'], words_action: 'DELETE', allow: ['Bala'] },
        live_videos: true, channel_ids: [ch],
      })])
      expect(saved.settings).toMatchObject({
        saved: true, live_videos: true, channel_ids: [ch],
        public: { on: true, mode: 'AI', say_price: true }, private: { on: true, mode: 'TEXT', text: 'Hi {name}, details in your inbox' },
        removal: { on: true, bad_words: 'DELETE', links: 'DELETE', phones: 'HIDE', words: ['fake', 'ভুয়া'], words_action: 'DELETE', allow: ['bala'] },
      })
      await asSystem(db)
      const row = await one<{ moderation: Record<string, unknown>; moderation_channels: string[] }>(db, `select moderation, moderation_channels from public.inbox_settings`)
      expect(row.moderation).toEqual({ enabled: true, hide_phone: true, hide_links: true, keywords: ['fake', 'ভুয়া'] })
      expect(row.moderation_channels).toEqual([ch])

      // A part saved on its own keeps the rest.
      await asUser(db, owner)
      const part = await value<{ settings: { removal: { bad_words: string; links: string }; public: { on: boolean } } }>(db,
        `select public.inbox_comment_settings_save($1::jsonb)`, [JSON.stringify({ removal: { bad_words: 'HIDE' } })])
      expect(part.settings.removal).toMatchObject({ bad_words: 'HIDE', links: 'DELETE' })
      expect(part.settings.public.on).toBe(true)

      // A moderator sees the settings but cannot change them.
      const mod = await createStaff(db, 'MODERATOR')
      await asUser(db, mod)
      expect((await value<{ can_manage: boolean }>(db, `select public.inbox_comment_settings()`)).can_manage).toBe(false)
      await expectError(db, `select public.inbox_comment_settings_save('{}'::jsonb)`, [], /permission|PERMISSION/)
    }))

  it('what a comment gets: replies from the defaults or the post, never on a reply in a thread, a live video or another page', () =>
    inTx(async (db) => {
      const ch = await channel(db)
      const other = await channel(db, 'INSTAGRAM', '5550002')
      const owner = await createStaff(db, 'OWNER')
      const ring = await createProduct(db, { name: 'Moon ring', price: 950 })
      await asUser(db, owner)
      await db.query(`select public.inbox_comment_settings_save($1::jsonb)`, [JSON.stringify({
        public: { on: true, mode: 'AI' }, private: { on: true, mode: 'AI' }, channel_ids: [ch] })])

      const c1 = await ingest(db, comment(ch, 'c1', 'post_A', 'price koto?'))
      await savePost(db, ch, { external_id: 'post_A', caption: 'Moon ring, silver plated' })
      let p = await plan(db, c1)
      expect(p.comments?.reply).toMatchObject({ source: 'DEFAULT', public: { on: true, mode: 'AI' }, private: { on: true, mode: 'AI' } })
      expect(p.comments?.post).toMatchObject({ id: 'post_A', caption: 'Moon ring, silver plated', is_live: false, source: 'DEFAULT' })
      expect(p.comments?.customer_name).toBe('User c1')

      // The post's own settings: its text and products; keys it leaves out come from the defaults.
      await asUser(db, owner)
      await expectError(db, `select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'nope', mode: 'CUSTOM' })], /post not found/)
      await expectError(db, `select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'post_A', mode: 'CUSTOM', private: { on: true, mode: 'TEXT' } })], /write the private reply/)
      await db.query(`select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({
        channel_id: ch, post_external_id: 'post_A', mode: 'CUSTOM', public: { on: true, mode: 'TEXT', text: 'Thanks {name}! Check your inbox' },
        product_ids: [ring.productId, '00000000-0000-4000-8000-00000000beef', 'not-a-uuid'], note: 'Eid offer: 10% off until Friday' })])
      p = await plan(db, c1)
      expect(p.comments?.reply).toMatchObject({ source: 'POST', public: { on: true, mode: 'TEXT', text: 'Thanks {name}! Check your inbox' }, private: { on: true, mode: 'AI' } })
      expect(p.comments?.post).toMatchObject({ note: 'Eid offer: 10% off until Friday', product_ids: [ring.productId], source: 'POST' })

      // Turned off: no replies, removal still on.
      await asUser(db, owner)
      await db.query(`select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'post_A', mode: 'OFF' })])
      p = await plan(db, c1)
      expect(p.comments?.reply).toBeNull()
      expect(p.comments?.why_not).toBe('Replies are turned off for this post')
      expect(p.comments?.removal.on).toBe(true)

      // A reply in a thread: removal only.
      const reply = await ingest(db, comment(ch, 'c1-r', 'post_A', 'koto?', { parent: 'c1' }))
      await asUser(db, owner)
      await db.query(`select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'post_A', mode: 'DEFAULT' })])
      p = await plan(db, reply)
      expect(p.comments?.top).toBe(false)
      expect(p.comments?.reply).toBeNull()
      expect(p.comments?.why_not).toBe('A reply in a thread')

      // A live video: only when replies on live videos are on.
      const live = await ingest(db, comment(ch, 'c2', 'live_1', 'dam koto'))
      await savePost(db, ch, { external_id: 'live_1', caption: 'Live sale', is_live: true })
      expect((await plan(db, live)).comments?.why_not).toBe('Replies on live videos are off')
      // Its own replies win over the switch: the owner chose replies for this live video.
      await asUser(db, owner)
      await db.query(`select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'live_1', mode: 'CUSTOM' })])
      p = await plan(db, live)
      expect(p.comments?.why_not).toBeNull()
      expect(p.comments?.reply).not.toBeNull()
      expect(p.comments?.post.source).toBe('POST')
      await asUser(db, owner)
      await db.query(`select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'live_1', mode: 'DEFAULT' })])
      expect((await plan(db, live)).comments?.why_not).toBe('Replies on live videos are off')
      await asUser(db, owner)
      await db.query(`select public.inbox_comment_settings_save('{"live_videos": true}'::jsonb)`)
      expect((await plan(db, live)).comments?.reply).not.toBeNull()

      // Another page (not in the list): nothing at all.
      const ig = await ingest(db, comment(other, 'c3', 'post_IG', 'shit product'))
      p = await plan(db, ig)
      expect(p.comments?.removal.on).toBe(false)
      expect(p.comments?.why_not).toBe('Comment automation is not on for this page')
    }))

  it('a keyword auto reply that matches still wins; the default first reply gives way to comment replies', () =>
    inTx(async (db) => {
      const ch = await channel(db)
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await db.query(`select public.inbox_settings_save($1::jsonb)`, [JSON.stringify({ auto_reply_channels: [ch] })])
      await db.query(`select public.inbox_auto_reply_save($1::jsonb)`, [JSON.stringify({ name: 'Price', keywords: ['price'], applies_to: 'COMMENT', reply_text: 'Inbox checked!' })])
      await db.query(`select public.inbox_auto_reply_save($1::jsonb)`, [JSON.stringify({ name: 'First', is_default: true, applies_to: 'BOTH', reply_text: 'Thanks!' })])
      const first = await ingest(db, comment(ch, 'c1', 'post_A', 'hello'))
      expect((await plan(db, first)).replies.map((r) => r.name)).toEqual(['First'])
      await asUser(db, owner)
      await db.query(`select public.inbox_comment_settings_save('{"public": {"on": true, "mode": "AI"}}'::jsonb)`)
      const second = await ingest(db, comment(ch, 'c2', 'post_A', 'hello'))
      expect((await plan(db, second)).replies).toEqual([])
      const price = await ingest(db, comment(ch, 'c3', 'post_A', 'price please'))
      const p = await plan(db, price)
      expect(p.replies.map((r) => r.name)).toEqual(['Price'])
      expect(p.comments?.reply).not.toBeNull()
    }))
})

describe('comment replies: what was done', () => {
  it('a deleted comment shows under Deleted with its reason and waits for no answer; replies are counted', () =>
    inTx(async (db) => {
      const ch = await channel(db)
      const owner = await createStaff(db, 'OWNER')
      const bad = await ingest(db, comment(ch, 'c1', 'post_A', 'khankir pola'))
      const hide = await ingest(db, comment(ch, 'c2', 'post_A', 'call 01712345678'))
      const good = await ingest(db, comment(ch, 'c3', 'post_A', 'price?'))
      await record(db, { kind: 'MODERATION', status: 'DONE', action: 'DELETE', conversation_id: bad.conversation_id, message_id: bad.message_id, detail: 'Bad word: k…' })
      await record(db, { kind: 'MODERATION', status: 'DONE', action: 'HIDE', conversation_id: hide.conversation_id, message_id: hide.message_id, detail: 'Phone number' })
      await record(db, { kind: 'COMMENT_REPLY', status: 'SENT', action: 'PUBLIC', conversation_id: good.conversation_id, message_id: good.message_id })
      await record(db, { kind: 'COMMENT_REPLY', status: 'SENT', action: 'PRIVATE', conversation_id: good.conversation_id, message_id: good.message_id })
      await record(db, { kind: 'COMMENT_REPLY', status: 'FAILED', action: 'nonsense', conversation_id: good.conversation_id, message_id: good.message_id, detail: 'Meta said no' })
      await asSystem(db)
      const m1 = await one<{ removed_at: string | null; hidden: boolean; filtered: string }>(db, `select removed_at, hidden, filtered from public.inbox_messages where id = $1`, [bad.message_id])
      expect(m1.removed_at).not.toBeNull()
      expect(m1.filtered).toBe('Bad word: k…')
      expect(await value(db, `select awaiting_since from public.inbox_conversations where id = $1`, [bad.conversation_id])).toBeNull()
      const m2 = await one<{ removed_at: string | null; hidden: boolean; filtered: string }>(db, `select removed_at, hidden, filtered from public.inbox_messages where id = $1`, [hide.message_id])
      expect(m2).toMatchObject({ removed_at: null, hidden: true, filtered: 'Phone number' })
      expect(await value(db, `select action from public.inbox_automation_log where detail = 'Meta said no'`)).toBeNull()

      await asUser(db, owner)
      const s = await value<{ stats: Record<string, number>; recent: Array<{ action: string | null; comment: string; status: string }> }>(db, `select public.inbox_comment_settings()`)
      expect(s.stats).toEqual({ deleted: 1, hidden: 1, public: 1, private: 1, failed: 1 })
      expect(s.recent.find((r) => r.action === 'DELETE')?.comment).toBe('khankir pola')

      // Deleted comments leave the comment list's main tabs (the Deleted tab has them).
      expect((await value<{ total: number }>(db, `select public.inbox_comments($1::jsonb)`, [JSON.stringify({})])).total).toBe(2)
      expect((await value<{ total: number }>(db, `select public.inbox_comments($1::jsonb)`, [JSON.stringify({ state: 'deleted' })])).total).toBe(1)
    }))

  it('the same person answered on the same post a few minutes ago: one answer for a burst', () =>
    inTx(async (db) => {
      const ch = await channel(db)
      const a = await ingest(db, comment(ch, 'c1', 'post_A', 'price?', { who: 'nadia' }))
      await record(db, { kind: 'COMMENT_REPLY', status: 'SENT', action: 'PUBLIC', conversation_id: a.conversation_id, message_id: a.message_id })
      const b = await ingest(db, comment(ch, 'c2', 'post_A', 'price??', { who: 'nadia' }))
      expect((await plan(db, b)).comments?.repeat).toBe(true)
      const other = await ingest(db, comment(ch, 'c3', 'post_B', 'price?', { who: 'nadia' }))
      expect((await plan(db, other)).comments?.repeat).toBe(false)
    }))
})

describe('comment replies: post settings', () => {
  it('lists the posts by tab with counts, searches captions, and loads posts in bulk', () =>
    inTx(async (db) => {
      const ch = await channel(db)
      const owner = await createStaff(db, 'OWNER')
      await asService(db)
      expect(await value(db, `select public.inbox_posts_save($1, $2::jsonb)`, [ch, JSON.stringify([
        { external_id: 'p1', caption: 'Moon ring', posted_at: '2026-12-01T10:00:00Z' },
        { external_id: 'p2', caption: 'Eid necklace sale', posted_at: '2026-12-03T10:00:00Z', is_ad: true },
        { external_id: 'p3', caption: 'Live tonight', posted_at: '2026-12-05T10:00:00Z', is_live: true },
        { external_id: '', caption: 'no id' },
        { external_id: 'p0', caption: 'A post with no date' },
      ])])).toBe(4)
      await ingest(db, comment(ch, 'c1', 'p1', 'price?'))
      await asUser(db, owner)
      await db.query(`select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'p1', mode: 'CUSTOM', note: 'Only 5 left' })])
      await db.query(`select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'p2', mode: 'OFF' })])
      type List = { counts: Record<string, number>; total: number; posts: Array<{ external_id: string; mode: string; inbox_comments: number; note: string | null }> }
      const all = await value<List>(db, `select public.inbox_post_settings_list($1::jsonb)`, [JSON.stringify({ channel_id: ch })])
      expect(all.counts).toEqual({ all: 4, custom: 1, off: 1, live: 1, ads: 1, default: 2 })
      // Newest first; a post with no date last.
      expect(all.posts.map((x) => x.external_id)).toEqual(['p3', 'p2', 'p1', 'p0'])
      expect(all.posts.find((x) => x.external_id === 'p1')).toMatchObject({ mode: 'CUSTOM', inbox_comments: 1, note: 'Only 5 left' })
      expect((await value<List>(db, `select public.inbox_post_settings_list($1::jsonb)`, [JSON.stringify({ channel_id: ch, tab: 'OFF' })])).posts.map((x) => x.external_id)).toEqual(['p2'])
      expect((await value<List>(db, `select public.inbox_post_settings_list($1::jsonb)`, [JSON.stringify({ channel_id: ch, tab: 'LIVE' })])).total).toBe(1)
      expect((await value<List>(db, `select public.inbox_post_settings_list($1::jsonb)`, [JSON.stringify({ channel_id: ch, q: 'NECKLACE' })])).posts.map((x) => x.external_id)).toEqual(['p2'])
      // Back to the defaults: the row goes.
      await db.query(`select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'p2', mode: 'DEFAULT' })])
      expect((await value<List>(db, `select public.inbox_post_settings_list($1::jsonb)`, [JSON.stringify({ channel_id: ch })])).counts.off).toBe(0)
      // Too many products on one post.
      const ids = await Promise.all(Array.from({ length: 21 }, (_, i) => createProduct(db, { name: `P${i}`, price: 100 }).then((x) => x.productId)))
      await asUser(db, owner)
      await expectError(db, `select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'p1', mode: 'CUSTOM', product_ids: ids })], /at most 20 products/)
    }))

  it('Test a comment reads the same rules and facts for a post, with recent real comments', () =>
    inTx(async (db) => {
      const ch = await channel(db)
      const owner = await createStaff(db, 'OWNER')
      const ring = await createProduct(db, { name: 'Moon ring', price: 950 })
      await finishAiSetup(db, owner)
      await ingest(db, comment(ch, 'c1', 'p1', 'price koto apu?'))
      await savePost(db, ch, { external_id: 'p1', caption: 'Moon ring' })
      await asUser(db, owner)
      await db.query(`select public.inbox_post_settings_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'p1', mode: 'CUSTOM', product_ids: [ring.productId] })])
      await expectError(db, `select public.inbox_comment_preview_context($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'zzz' })], /post not found/)
      const ctx = await value<{ rules: { post: { caption: string } }; products: Array<{ name: string; price_min: number; in_stock: boolean }>; shop: { name: string };
        settings: { setup: { sells: string } }; delivery: { zones: unknown[] }; samples: string[]; ai: boolean }>(db,
        `select public.inbox_comment_preview_context($1::jsonb)`, [JSON.stringify({ channel_id: ch, post_external_id: 'p1', samples: true })])
      expect(ctx.rules.post.caption).toBe('Moon ring')
      expect(ctx.products).toEqual([expect.objectContaining({ name: 'Moon ring', price_min: 950, in_stock: true })])
      expect(ctx.settings.setup.sells).toBe("Women's jewellery")
      expect(ctx.delivery.zones.length).toBeGreaterThan(0)
      expect(ctx.samples).toEqual(['price koto apu?'])
      expect(ctx.ai).toBe(false)
    }))
})

describe('AI Product Map', () => {
  it('saves groups (one group per product, unknown products left out) and finds products by the words customers use', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const ring = await createProduct(db, { name: 'Moon silver', price: 950 })
      const ring2 = await createProduct(db, { name: 'Star gold', price: 1200, stock: 0 })
      const neck = await createProduct(db, { name: 'Pearl chain', price: 1500 })
      await asUser(db, owner)
      await expectError(db, `select public.ai_product_map_save($1::jsonb)`, [JSON.stringify([{ name: 'Ring' }, { name: 'ring ' }])], /two groups are called/)
      await expectError(db, `select public.ai_product_map_save($1::jsonb)`, [JSON.stringify([{ name: '' }])], /needs a name/)
      const view = await value<{ groups: Array<{ name: string; words: string[]; product_ids: string[] }>; changes: Array<{ summary: string; groups: number; products: number }> }>(db,
        `select public.ai_product_map_save($1::jsonb, 'Made the groups')`, [JSON.stringify([
          { name: 'Ring', words: ['Angti', 'আংটি', 'angti', ' '], product_ids: [ring.productId, ring2.productId, '00000000-0000-4000-8000-00000000beef'] },
          { name: 'Necklace', words: ['mala', 'gold chain'], product_ids: [neck.productId, ring.productId] },
        ])])
      expect(view.groups).toEqual([
        { name: 'Ring', words: ['angti', 'আংটি'], product_ids: expect.arrayContaining([ring.productId, ring2.productId]) },
        { name: 'Necklace', words: ['mala', 'gold chain'], product_ids: [neck.productId] },
      ])
      expect(view.changes[0]).toMatchObject({ summary: 'Made the groups', groups: 2, products: 3 })

      type Found = Array<{ product_id: string; name: string; group?: string; in_stock: boolean }>
      const find = (q: string) => value<Found>(db, `select public.ai_product_search($1, 8)`, [q])
      // Banglish, Bangla with an ending, a plural, a word of two words: the group's products, in stock first.
      expect((await find('ekta angti dekhan')).map((x) => x.name)).toEqual(['Moon silver', 'Star gold'])
      expect((await find('আংটিটা কত?'))[0]).toMatchObject({ name: 'Moon silver', group: 'Ring' })
      expect((await find('rings please')).map((x) => x.group)).toEqual(['Ring', 'Ring'])
      expect((await find('i want a gold chain')).map((x) => x.name)).toContain('Pearl chain')
      // The catalog search still adds what the map does not name.
      expect((await find('pearl')).map((x) => x.name)).toEqual(['Pearl chain'])
      // "earrings" is not a ring.
      expect((await find('earrings')).map((x) => x.group)).not.toContain('Ring')

      const rec = await value<{ groups: Array<{ name: string; word: string; count: number }>; products: Found }>(db, `select public.ai_product_recommend('angti')`)
      expect(rec.groups).toEqual([{ name: 'Ring', word: 'angti', count: 2 }])
      expect(rec.products).toHaveLength(2)

      // The assistant's prompt gets what the shop sells.
      await asSystem(db)
      const ch = await channel(db)
      const c = await ingest(db, { channel_id: ch, kind: 'MESSAGE', thread_key: 'psid-1', customer: { external_id: 'psid-1' }, message: { external_id: 'm1', body: 'hi' } })
      await asService(db)
      const ctx = await value<{ product_map: Array<{ name: string; words: string[]; count: number }> }>(db, `select public._ai_context($1)`, [c.conversation_id])
      expect(ctx.product_map).toEqual([{ name: 'Ring', words: ['angti', 'আংটি'], count: 2 }, { name: 'Necklace', words: ['mala', 'gold chain'], count: 1 }])

      // A moderator can look, not change.
      const mod = await createStaff(db, 'MODERATOR')
      await asUser(db, mod)
      expect((await value<{ can_manage: boolean }>(db, `select public.ai_product_map_view()`)).can_manage).toBe(false)
      await expectError(db, `select public.ai_product_map_save('[]'::jsonb)`, [], /permission|PERMISSION/)
    }))
})

describe('AI Trainer', () => {
  it('changes wait for Go live, then become a rule, an approved answer and a setting; Undo takes each back', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await finishAiSetup(db, owner)
      await asUser(db, owner)
      await expectError(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({ kind: 'RULE', payload: { text: '' } })], /1 to 500/)
      await expectError(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({ kind: 'SETTING', payload: { key: 'enabled', value: true } })], /cannot set enabled/)
      await expectError(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({ kind: 'SETTING', payload: { key: 'reply_language', value: 'FR' } })], /cannot set reply_language/)
      await expectError(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({ kind: 'MAGIC', payload: {} })], /rule, an answer or a setting/)

      const rule = await value<{ id: string; status: string; title: string }>(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({
        kind: 'RULE', title: 'Delivery outside Dhaka too', instruction: 'When someone asks the delivery charge, also tell the charge outside Dhaka',
        payload: { text: 'When someone asks the delivery charge, also say the charge outside Dhaka.' } })])
      expect(rule).toMatchObject({ status: 'PENDING', title: 'Delivery outside Dhaka too' })
      const answer = await value<{ id: string }>(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({
        kind: 'ANSWER', payload: { question: 'Gift wrap ache?', answer: 'Ji apu, gift wrap free!' } })])
      const setting = await value<{ id: string; payload: { value: string } }>(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({
        kind: 'SETTING', title: 'Reply in Banglish', payload: { key: 'reply_language', value: 'BANGLISH' } })])
      expect(setting.payload.value).toBe('BANGLISH')
      const dropped = await value<{ id: string }>(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({ kind: 'RULE', payload: { text: 'Never mention Daraz.' } })])
      expect(await value(db, `select public.ai_trainer_discard($1)`, [dropped.id])).toBe(1)

      // Nothing changes before Go live.
      await asSystem(db)
      expect(await value(db, `select coalesce(shop_notes, '') from public.ai_settings`)).toBe('')
      await asUser(db, owner)
      let view = await value<{ pending: Array<{ id: string }>; facts: { pending_changes: number; reply_language: string } }>(db, `select public.ai_trainer_view()`)
      expect(view.pending.map((x) => x.id)).toEqual([rule.id, answer.id, setting.id])
      expect(view.facts).toMatchObject({ pending_changes: 3, reply_language: 'AUTO' })

      expect(await value(db, `select public.ai_trainer_go_live()`)).toBe(3)
      await asSystem(db)
      const s = await one<{ shop_notes: string; reply_language: string }>(db, `select shop_notes, reply_language from public.ai_settings`)
      expect(s).toEqual({ shop_notes: '- When someone asks the delivery charge, also say the charge outside Dhaka.', reply_language: 'BANGLISH' })
      expect(await value(db, `select count(*)::int from public.ai_examples where source = 'TRAINER' and status = 'APPROVED' and customer_text = 'Gift wrap ache?'`)).toBe(1)

      // Undo each.
      await asUser(db, owner)
      await db.query(`select public.ai_trainer_undo($1)`, [rule.id])
      await db.query(`select public.ai_trainer_undo($1)`, [answer.id])
      await db.query(`select public.ai_trainer_undo($1)`, [setting.id])
      await asSystem(db)
      expect(await one(db, `select shop_notes, reply_language from public.ai_settings`)).toEqual({ shop_notes: null, reply_language: 'AUTO' })
      expect(await value(db, `select count(*)::int from public.ai_examples where source = 'TRAINER'`)).toBe(0)
      await asUser(db, owner)
      await expectError(db, `select public.ai_trainer_undo($1)`, [rule.id], /not live/)
      view = await value(db, `select public.ai_trainer_view()`)
      expect(view.pending).toEqual([])
    }))

  it('a setting changed since cannot be undone; notes the owner wrote stay around an undone rule', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await finishAiSetup(db, owner)
      await asUser(db, owner)
      await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ shop_notes: 'We are closed on Friday.' })])
      const rule = await value<{ id: string }>(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({ kind: 'RULE', payload: { text: 'Say thanks first.' } })])
      const handover = await value<{ id: string }>(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({ kind: 'RULE', payload: { text: 'Wholesale questions go to the team.', target: 'handover_notes' } })])
      const pause = await value<{ id: string }>(db, `select public.ai_trainer_stage($1::jsonb)`, [JSON.stringify({ kind: 'SETTING', payload: { key: 'pause_minutes', value: 30 } })])
      await db.query(`select public.ai_trainer_go_live()`)
      await asSystem(db)
      expect(await one(db, `select shop_notes, handover_notes, pause_minutes from public.ai_settings`))
        .toEqual({ shop_notes: 'We are closed on Friday.\n- Say thanks first.', handover_notes: '- Wholesale questions go to the team.', pause_minutes: 30 })
      await asUser(db, owner)
      await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ pause_minutes: 90 })])
      await expectError(db, `select public.ai_trainer_undo($1)`, [pause.id], /changed since/)
      await db.query(`select public.ai_trainer_undo($1)`, [rule.id])
      await db.query(`select public.ai_trainer_undo($1)`, [handover.id])
      await asSystem(db)
      expect(await one(db, `select shop_notes, handover_notes from public.ai_settings`)).toEqual({ shop_notes: 'We are closed on Friday.', handover_notes: null })
    }))

  it('a Full check is saved with its score; the facts behind the setup plan', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await finishAiSetup(db, owner)
      await createProduct(db, { name: 'Moon ring', price: 950 })
      await asUser(db, owner)
      await expectError(db, `select public.ai_trainer_check_save($1::jsonb)`, [JSON.stringify({ score: 50, results: [] })], /1 to 40 practice chats/)
      const saved = await value<{ score: number; passed: number; total: number }>(db, `select public.ai_trainer_check_save($1::jsonb)`, [JSON.stringify({
        score: 72, results: [
          { stage: 'delivery', question: 'Delivery charge koto?', reply: 'Inside Dhaka ৳60', score: 90, verdict: 'Good' },
          { stage: 'payment', question: 'bKash e dite parbo?', reply: 'Sorry I do not know', score: 40, verdict: 'Did not answer', teach: 'Say which payments you take' },
        ] })])
      expect(saved).toMatchObject({ score: 72, passed: 1, total: 2 })
      const view = await value<{ facts: Record<string, unknown>; checks: Array<{ score: number; results: unknown[] }> }>(db, `select public.ai_trainer_view()`)
      expect(view.checks[0]).toMatchObject({ score: 72, results: expect.any(Array) })
      expect(view.facts).toMatchObject({
        setup_done: true, ai_on: false, products: 1, comment_removal: true, comment_public: false,
        last_check: expect.objectContaining({ score: 72, passed: 1, total: 2 }),
      })
      expect(view.facts.delivery_zones).toBeGreaterThan(0)
      expect(view.facts.knowledge).toEqual(expect.arrayContaining(['payment_methods', 'return_days', 'sells']))
      // A moderator can read the plan but not save a check.
      const mod = await createStaff(db, 'MODERATOR')
      await asUser(db, mod)
      expect((await value<{ can_manage: boolean }>(db, `select public.ai_trainer_view()`)).can_manage).toBe(false)
      await expectError(db, `select public.ai_trainer_go_live()`, [], /permission|PERMISSION/)
    }))
})
