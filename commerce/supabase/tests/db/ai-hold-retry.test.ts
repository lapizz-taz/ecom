import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// SQL 26 (12 Dec 2026, the owner): while Meta holds the Page the assistant keeps the chat and tries again by itself 20
// minutes later; nothing goes to the team, unless the hold outlasts Meta's 24 hours to reply.

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

async function platform(db: Db) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', '{"enabled": true, "model": "gemini-3.5-flash-lite"}'::jsonb)
                  on conflict (key) do update set value = excluded.value`)
  await asService(db, null)
  await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'test…key', null)`)
}

async function channel(db: Db, externalId: string): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name: 'Page' })])).id
}

type Ingested = { conversation_id: string; message_id: string }
async function customerSays(db: Db, ch: string, thread: string, body: string, at = ago(10)): Promise<Ingested> {
  await asService(db)
  const r = await value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Mahabuba' },
    message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, created_at: at },
  })])
  await db.query(`select public.ai_on_message($1, $2)`, [r.conversation_id, r.message_id])
  return r
}

async function turnOn(db: Db, channels: string[]) {
  const owner = await createStaff(db, 'OWNER')
  await finishAiSetup(db, owner, {})
  await asUser(db, owner, 'owner@example.com')
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: channels })])
  return owner
}

type State = { mode: string; queue: string | null; due_at: string | null; attempts: number; answered_until: string | null; memory: Record<string, unknown>; lease_id: string | null }
const state = async (db: Db, id: string) => {
  await asSystem(db)
  return one<State>(db, `select mode, queue, due_at, attempts, answered_until, memory, lease_id from public.ai_conversations where conversation_id = $1`, [id])
}
const claim = async (db: Db, id: string) => {
  await asService(db)
  return value<{ lease?: string; skip?: string }>(db, `select public.ai_claim($1, 0)`, [id])
}

describe('Meta holds the Page: the assistant waits and tries again by itself', () => {
  it('kept with the assistant, due 20 minutes later, its message still to answer, the try not counted; answered after', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559301')
      await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-h1', 'delivery charge koto?')
      const c = await claim(db, m.conversation_id)
      expect(c.lease).toBeTruthy()
      const until = new Date(Date.now() + 20 * 60_000).toISOString()
      await asService(db)
      const r = await value<{ waiting: boolean; until: string }>(db, `select public.ai_hold_wait($1, $2, $3::jsonb)`,
        [m.conversation_id, c.lease, JSON.stringify({ until, error: 'Meta has temporarily stopped this Page from sending messages.', steps: [{ tool: 'hold', note: 'x' }] })])
      expect(r.waiting).toBe(true)
      const s = await state(db, m.conversation_id)
      expect(s.mode).toBe('AI')
      expect(s.queue).not.toBe('UNREPLIED')
      expect(s.lease_id).toBeNull()
      expect(s.attempts).toBe(0)
      expect(s.answered_until).toBeNull()
      expect(Math.abs(Date.parse(s.due_at!) - Date.parse(until))).toBeLessThan(2_000)
      expect(s.memory.held).toBeTruthy()
      // Activity: nothing was sent, not a failed answer.
      const run = await one<{ status: string; error: string }>(db, `select status, error from public.ai_runs where conversation_id = $1 order by created_at desc limit 1`, [m.conversation_id])
      expect(run).toMatchObject({ status: 'SKIPPED', error: expect.stringContaining('Meta has temporarily stopped') })

      // 40 minutes on (the message is older than 30 minutes): still answered, not "too old" for the team.
      await db.query(`update public.inbox_messages set created_at = now() - interval '40 minutes' where id = $1`, [m.message_id])
      const again = await claim(db, m.conversation_id)
      expect(again.skip).toBeUndefined()
      expect(again.lease).toBeTruthy()
      // A second refusal keeps when the wait began.
      const first = (await state(db, m.conversation_id)).memory.held
      await asService(db)
      await db.query(`select public.ai_hold_wait($1, $2, $3::jsonb)`, [m.conversation_id, again.lease, JSON.stringify({ until })])
      expect((await state(db, m.conversation_id)).memory.held).toEqual(first)
    }))

  it('the hold outlasts Meta\'s 24 hours: then the chat waits in Unreplied', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559302')
      await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-h2', 'price koto?')
      const c = await claim(db, m.conversation_id)
      await asSystem(db)
      await db.query(`update public.inbox_messages set created_at = now() - interval '23 hours 50 minutes' where id = $1`, [m.message_id])
      await asService(db)
      const r = await value<{ waiting: boolean; ended?: boolean }>(db, `select public.ai_hold_wait($1, $2, $3::jsonb)`,
        [m.conversation_id, c.lease, JSON.stringify({ until: new Date(Date.now() + 20 * 60_000).toISOString(), error: 'Meta has temporarily stopped this Page from sending messages.' })])
      expect(r).toMatchObject({ waiting: false, ended: true })
      const s = await state(db, m.conversation_id)
      expect(s.queue).toBe('UNREPLIED')
      expect(s.due_at).toBeNull()
      expect(s.memory.held).toBeUndefined()
    }))

  it('a stale lease changes nothing; staff cannot call it', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559303')
      const owner = await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-h3', 'hi')
      await claim(db, m.conversation_id)
      await asService(db)
      const r = await value<{ stale?: boolean }>(db, `select public.ai_hold_wait($1, gen_random_uuid(), '{}'::jsonb)`, [m.conversation_id])
      expect(r.stale).toBe(true)
      expect((await state(db, m.conversation_id)).lease_id).not.toBeNull()
      await asUser(db, owner)
      await expectError(db, `select public.ai_hold_wait($1, null, '{}'::jsonb)`, [m.conversation_id], /permission denied|PERMISSION_DENIED/i)
    }))
})

// SQL 27: when Meta last held a Page is kept, so the safety limit is on for that Page only, for 20 days.
describe('the last hold is remembered per Page', () => {
  it('noted when the hold is written beside the channel; another refusal or a send that works leaves it', () =>
    inTx(async (db) => {
      await platform(db)
      const held = await channel(db, '5559401')
      const fine = await channel(db, '5559402')
      const lastHold = async (id: string) => { await asSystem(db); return value<string | null>(db, `select last_hold_at from public.inbox_channels where id = $1`, [id]) }
      expect(await lastHold(held)).toBeNull()
      await asService(db)
      await db.query(`select public.inbox_channel_status($1, 'FAILED', $2)`, [held, 'Meta has temporarily stopped this Page from sending messages. Fullfilio cannot lift this. [HTTP 400, code 10, subcode 1893063]'])
      await db.query(`select public.inbox_channel_status($1, 'FAILED', $2)`, [fine, 'The connection to this Page expired or was revoked.'])
      const at = await lastHold(held)
      expect(at).toBeTruthy()
      expect(await lastHold(fine)).toBeNull()
      // A reply that goes through again: the Page is OK, and the hold is still remembered (the limit stays 20 days).
      await asService(db)
      await db.query(`select public.inbox_channel_status($1, 'OK', null)`, [held])
      expect(await lastHold(held)).toEqual(at)
    }))
})

// SQL 28: the All tab lists every chat with the assistant, whatever its place.
describe('the All tab of the AI Unified Inbox', () => {
  it('lists chats from every place; one place still lists only its own', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559501')
      const owner = await turnOn(db, [fb])
      const a = await customerSays(db, fb, 'psid-all-1', 'price koto?')
      const b = await customerSays(db, fb, 'psid-all-2', 'order status?')
      await asSystem(db)
      await db.query(`update public.ai_conversations set queue = 'UNREPLIED', queue_at = now() where conversation_id = $1`, [b.conversation_id])
      await asUser(db, owner)
      const all = await value<{ total: number; items: Array<{ id: string; ai: { queue: string } }> }>(db, `select public.ai_inbox_list('{"queue":"ALL"}'::jsonb)`)
      const ids = all.items.map((i) => i.id)
      expect(ids).toEqual(expect.arrayContaining([a.conversation_id, b.conversation_id]))
      expect(all.items.find((i) => i.id === b.conversation_id)?.ai.queue).toBe('UNREPLIED')
      const unreplied = await value<{ items: Array<{ id: string }> }>(db, `select public.ai_inbox_list('{"queue":"UNREPLIED"}'::jsonb)`)
      expect(unreplied.items.map((i) => i.id)).toEqual([b.conversation_id])
      await expectError(db, `select public.ai_inbox_list('{"queue":"NOPE"}'::jsonb)`, [], /unknown queue/)
    }))
})
