import { afterAll, describe, expect, it } from 'vitest'
import { asService, asUser, closePool, type Db, inTx, value } from '../support/db'
import { createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// 20261231001700_ai_controls_live.sql: AI Messaging → AI Controls works the moment it is pressed. Live on Sonar, Bangla
// was chosen and the AI kept answering in Banglish, because the choice waited in the draft for Publish.

type Settings = {
  reply_language: string; can_take_orders: boolean; can_track_orders: boolean; can_change_orders: boolean
  products: { show: number; link: boolean; feature: boolean; out_of_stock: boolean; send: string } | null
  greeting: string | null
}
type View = { published: { number: number } | null; unpublished: { total: number; settings: string[] } | null; versions: Array<{ number: number }> }

async function start(db: Db) {
  await asService(db)
  const ch = (await value<{ id: string }>(db, `select to_jsonb(c) from public.inbox_channel_save($1::jsonb, null) c`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: '777000111', name: 'Sonar Page' })])).id
  const owner = await createStaff(db, 'OWNER')
  await finishAiSetup(db, owner)
  await db.query(`select public.ai_greeting_save($1)`, ['Assalamu alaikum! Sonar e shagotom.'])
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: [ch] })])
  await asService(db)
  const conv = (await value<{ conversation_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: 't-9', customer: { external_id: 't-9', name: 'Customer' },
    message: { external_id: 'm-9', body: 'Collection show', created_at: new Date().toISOString() },
  })])).conversation_id
  await asUser(db, owner)
  return { owner, conv }
}
/** What the server answering the customer reads. */
async function live(db: Db, conv: string): Promise<Settings> {
  await asService(db)
  return (await value<{ settings: Settings }>(db, `select public._ai_context($1)`, [conv])).settings
}

describe('AI Controls reach customers at once', () => {
  it('the reply language, the order switches and Showing products go live without Publish or a new version', () =>
    inTx(async (db) => {
      const { owner, conv } = await start(db)
      const before = await value<View>(db, `select public.ai_training_view()`)
      expect((await live(db, conv)).reply_language).toBe('AUTO')

      await asUser(db, owner)
      await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ reply_language: 'BN' })])
      expect((await live(db, conv)).reply_language).toBe('BN')

      await asUser(db, owner)
      await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ can_take_orders: false, can_track_orders: false, can_change_orders: false })])
      await asUser(db, owner)
      await db.query(`select public.ai_products_save($1::jsonb)`, [JSON.stringify({ show: 5, link: false, feature: false, out_of_stock: false, send: 'CAROUSEL' })])
      let s = await live(db, conv)
      expect([s.can_take_orders, s.can_track_orders, s.can_change_orders]).toEqual([false, false, false])
      expect(s.products).toEqual({ show: 5, link: false, feature: false, out_of_stock: false, send: 'CAROUSEL' })

      // Every choice there is, each live at once.
      for (const lang of ['EN', 'BANGLISH', 'BANGLISH_EN', 'AUTO', 'BN']) {
        await asUser(db, owner)
        await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ reply_language: lang })])
        expect((await live(db, conv)).reply_language).toBe(lang)
      }
      for (const p of [{ show: 3, send: 'ONE_BY_ONE' }, { show: 10, send: 'CAROUSEL_LIMIT' }, { show: 0, link: true, feature: true, out_of_stock: true }]) {
        await asUser(db, owner)
        await db.query(`select public.ai_products_save($1::jsonb)`, [JSON.stringify(p)])
        expect((await live(db, conv)).products).toMatchObject(p)
      }
      await asUser(db, owner)
      await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ can_take_orders: true, can_track_orders: true, can_change_orders: true })])
      s = await live(db, conv)
      expect([s.can_take_orders, s.can_track_orders, s.can_change_orders]).toEqual([true, true, true])

      // No draft waits and no version was made for them: still Version 1, nothing to publish.
      await asUser(db, owner)
      const after = await value<View>(db, `select public.ai_training_view()`)
      expect(after.versions.map((v) => v.number)).toEqual(before.versions.map((v) => v.number))
      expect(after.published?.number).toBe(before.published?.number)
      expect(after.unpublished?.total ?? 0).toBe(0)
    }))

  it('the shop\'s own training still waits for Publish (a new greeting is not live until published)', () =>
    inTx(async (db) => {
      const { owner, conv } = await start(db)
      await db.query(`select public.ai_greeting_save($1)`, ['Hello! Notun greeting.'])
      await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ reply_language: 'EN' })])
      const s = await live(db, conv)
      expect(s.reply_language).toBe('EN')
      expect(s.greeting).toBe('Assalamu alaikum! Sonar e shagotom.')
      await asUser(db, owner)
      const v = await value<View>(db, `select public.ai_training_view()`)
      expect(v.unpublished?.settings).toEqual(['greeting'])
    }))
})
