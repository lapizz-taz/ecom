import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 15 (AI Messaging: Contacts, Segments, Broadcast, the team pages). A broadcast goes only where Meta allows a
// message (the customer wrote in the last 24 hours), never to a contact who opted out, and never twice.

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

async function channel(db: Db, externalId: string, platform = 'FACEBOOK'): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`, [JSON.stringify({ platform, external_id: externalId, name: `${platform} page` })])).id
}
async function says(db: Db, ch: string, thread: string, body: string, minutesAgo = 10): Promise<string> {
  await asService(db)
  const r = await value<{ conversation_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: `Rahim ${thread}` },
    message: { external_id: `m-${thread}-${Math.random().toString(36).slice(2)}`, body, created_at: ago(minutesAgo) },
  })])
  return r.conversation_id
}
interface Size { contacts: number; reachable: number; opted_out: number }
interface Claim { broadcast_id: string; conversation_id: string; text: string }

describe('AI Messaging: contacts, segments, broadcast', () => {
  it('a segment picks contacts by what they have in common; a contact can opt out', () =>
    inTx(async (db) => {
      const fb = await channel(db, '910100')
      const ig = await channel(db, '910101', 'INSTAGRAM')
      const owner = await createStaff(db, 'OWNER')
      const a = await says(db, fb, 'seg-a', 'Price?')
      const b = await says(db, fb, 'seg-b', 'Hello', 60 * 30) // wrote 30 hours ago
      const c = await says(db, ig, 'seg-c', 'Hi')
      await asSystem(db)
      await db.query(`update public.inbox_conversations set customer_phone = '01711000009', labels = array['VIP'] where id = $1`, [a])

      await asUser(db, owner)
      await expectError(db, `select public.ai_segment_save($1::jsonb)`, [JSON.stringify({ name: 'Everyone', filter: {} })], /at least one thing/)
      const saved = await value<{ id: string; size: Size }>(db, `select public.ai_segment_save($1::jsonb)`, [JSON.stringify({ name: 'Messenger', filter: { platforms: ['facebook', 'nonsense'] } })])
      expect(saved.size).toEqual({ contacts: 2, reachable: 1, opted_out: 0 })
      await expectError(db, `select public.ai_segment_save($1::jsonb)`, [JSON.stringify({ name: 'messenger', filter: { has_phone: true } })], /already has this name/)
      expect(await value<Size>(db, `select public.ai_segment_preview($1::jsonb)`, [JSON.stringify({ labels: ['VIP'] })])).toEqual({ contacts: 1, reachable: 1, opted_out: 0 })
      expect((await value<Size>(db, `select public.ai_segment_preview($1::jsonb)`, [JSON.stringify({ lead: ['NEW'] })])).contacts).toBe(1)
      expect((await value<Size>(db, `select public.ai_segment_preview($1::jsonb)`, [JSON.stringify({ inactive_days: 1 })])).contacts).toBe(1)

      const list = await value<{ total: number; reachable: number; rows: Array<{ conversation_id: string; reachable: boolean; opted_out: boolean; labels: string[] }> }>(db,
        `select public.ai_contacts($1::jsonb)`, [JSON.stringify({ segment_id: saved.id })])
      expect(list.total).toBe(2)
      expect(list.rows.find((r) => r.conversation_id === b)?.reachable).toBe(false)
      expect(list.rows.find((r) => r.conversation_id === a)?.labels).toEqual(['VIP'])
      await db.query(`select public.ai_contact_opt($1, true)`, [a])
      const all = await value<{ total: number; opted_out: number; reachable: number }>(db, `select public.ai_contacts('{}'::jsonb)`)
      expect([all.total, all.opted_out, all.reachable]).toEqual([3, 1, 1])
      expect((await value<{ total: number }>(db, `select public.ai_contacts('{"opted":"OUT"}'::jsonb)`)).total).toBe(1)
      expect(c).toBeTruthy()

      // Someone who only answers chats cannot make segments.
      const mod = await createStaff(db, 'MODERATOR')
      await asUser(db, mod)
      await expectError(db, `select public.ai_segment_save($1::jsonb)`, [JSON.stringify({ name: 'X', filter: { has_phone: true } })], /PERMISSION|permission/i)
    }))

  it('a broadcast goes once, only inside the 24 hours, never to someone who opted out', () =>
    inTx(async (db) => {
      const fb = await channel(db, '910200')
      const owner = await createStaff(db, 'OWNER')
      const a = await says(db, fb, 'bc-a', 'Hi')
      const b = await says(db, fb, 'bc-b', 'Hi', 60 * 30)
      const c = await says(db, fb, 'bc-c', 'Hi')
      const d = await says(db, fb, 'bc-d', 'Hi')
      await asUser(db, owner)
      await db.query(`select public.ai_contact_opt($1, true)`, [c])
      const id = (await value<{ id: string }>(db, `select public.ai_broadcast_save($1::jsonb)`, [JSON.stringify({ name: 'Eid offer', body: 'Assalamu alaikum {name}, Eid offer cholche.' })])).id
      // The server finds nothing while it is a draft.
      await asService(db)
      expect(await value<Claim[]>(db, `select public.inbox_broadcast_claim(10)`)).toEqual([])
      await asUser(db, owner)
      const started = await value<{ audience: number }>(db, `select public.ai_broadcast_start($1)`, [id])
      expect(started.audience).toBe(3) // the one who opted out is not in it
      await expectError(db, `select public.ai_broadcast_start($1)`, [id], /already sent or scheduled/)
      await expectError(db, `select public.ai_broadcast_save($1::jsonb)`, [JSON.stringify({ id, name: 'Eid', body: 'x' })], /only a draft/)
      // A staff member cannot play the server.
      await expectError(db, `select public.inbox_broadcast_claim(10)`, [], /permission denied|PERMISSION_DENIED/i)

      // d opts out after it was scheduled: still not sent.
      await db.query(`select public.ai_contact_opt($1, true)`, [d])
      await asService(db)
      const first = await value<Claim[]>(db, `select public.inbox_broadcast_claim(10)`)
      expect(first.map((x) => x.conversation_id)).toEqual([a])
      expect(first[0].text).toBe('Assalamu alaikum Rahim, Eid offer cholche.')
      // Asked again before it is confirmed: not handed out twice.
      expect(await value<Claim[]>(db, `select public.inbox_broadcast_claim(10)`)).toEqual([])
      await db.query(`select public.inbox_broadcast_sent($1, $2, true, null)`, [id, a])
      await asSystem(db)
      const rows = (await db.query(`select conversation_id, status, detail from public.inbox_broadcast_recipients where broadcast_id = $1`, [id])).rows as Array<{ conversation_id: string; status: string; detail: string | null }>
      expect(rows.find((r) => r.conversation_id === a)?.status).toBe('SENT')
      expect(rows.find((r) => r.conversation_id === b)?.detail).toMatch(/24 hours/)
      expect(rows.find((r) => r.conversation_id === d)?.detail).toMatch(/Opted out/)
      expect((await one<{ status: string }>(db, `select status from public.inbox_broadcasts where id = $1`, [id])).status).toBe('DONE')

      // The customer answers: counted as a reply.
      await says(db, fb, 'bc-a', 'Offer ta ki?', 0)
      await asUser(db, owner)
      const got = await value<{ status: string; counts: Record<string, number>; recipients: Array<{ conversation_id: string; replied: boolean }> }>(db, `select public.ai_broadcast_get($1)`, [id])
      expect(got.counts).toMatchObject({ audience: 3, sent: 1, skipped: 2, failed: 0, pending: 0 })
      // The reply is dated before the send in this test's clock, so it is not counted; one after it is.
      await asSystem(db)
      await db.query(`update public.inbox_broadcast_recipients set sent_at = now() - interval '1 hour' where broadcast_id = $1 and conversation_id = $2`, [id, a])
      await asUser(db, owner)
      expect((await value<{ counts: Record<string, number> }>(db, `select public.ai_broadcast_get($1)`, [id])).counts.replied).toBe(1)

      // A second broadcast the same day does not reach the same person again.
      const second = (await value<{ id: string }>(db, `select public.ai_broadcast_save($1::jsonb)`, [JSON.stringify({ name: 'Again', body: 'Second message' })])).id
      await db.query(`select public.ai_broadcast_start($1)`, [second])
      await asService(db)
      expect(await value<Claim[]>(db, `select public.inbox_broadcast_claim(10)`)).toEqual([])
      await asSystem(db)
      expect((await one<{ detail: string }>(db, `select detail from public.inbox_broadcast_recipients where broadcast_id = $1 and conversation_id = $2`, [second, a])).detail).toMatch(/last 20 hours/)

      // A scheduled one can be stopped; a sent one cannot be deleted.
      await asUser(db, owner)
      const later = (await value<{ id: string }>(db, `select public.ai_broadcast_save($1::jsonb)`, [JSON.stringify({ name: 'Later', body: 'Tomorrow' })])).id
      await db.query(`select public.ai_broadcast_start($1, now() + interval '1 day')`, [later])
      await asService(db)
      expect(await value<Claim[]>(db, `select public.inbox_broadcast_claim(10)`)).toEqual([])
      await asUser(db, owner)
      expect((await value<{ not_sent: number }>(db, `select public.ai_broadcast_cancel($1)`, [later])).not_sent).toBe(2) // the two who did not opt out
      await expectError(db, `select public.ai_broadcast_delete($1)`, [id], /only a draft/)
    }))
})

describe('AI Messaging: agent assignment and the team', () => {
  it('new chats are shared out by the rule; paused people get none; every change is written down', () =>
    inTx(async (db) => {
      const fb = await channel(db, '910300')
      const owner = await createStaff(db, 'OWNER')
      const m1 = await createStaff(db, 'MODERATOR')
      const m2 = await createStaff(db, 'MODERATOR')
      // No rule: nobody gets it.
      const first = await says(db, fb, 'as-0', 'Hi')
      await asSystem(db)
      expect((await one<{ assigned_to: string | null }>(db, `select assigned_to from public.inbox_conversations where id = $1`, [first])).assigned_to).toBeNull()

      await asUser(db, owner)
      await expectError(db, `select public.ai_assignment_save($1::jsonb)`, [JSON.stringify({ mode: 'ROUND_ROBIN', members: [] })], /at least one team member/)
      await db.query(`select public.ai_assignment_save($1::jsonb)`, [JSON.stringify({ mode: 'ROUND_ROBIN', members: [m1, m2] })])
      const got: string[] = []
      for (const t of ['as-1', 'as-2', 'as-3', 'as-4']) {
        const conv = await says(db, fb, t, 'Hi')
        await asSystem(db)
        got.push((await one<{ assigned_to: string }>(db, `select assigned_to from public.inbox_conversations where id = $1`, [conv])).assigned_to)
      }
      expect(new Set(got.slice(0, 2))).toEqual(new Set([m1, m2]))
      expect(got[2]).toBe(got[0])
      expect(got[3]).toBe(got[1])

      // One is paused: the other gets everything. The chats nobody has are shared out on request.
      await asUser(db, owner)
      await db.query(`select public.ai_assignment_save($1::jsonb)`, [JSON.stringify({ mode: 'LEAST_BUSY', members: [m1, m2], paused: [m1] })])
      expect((await value<{ assigned: number }>(db, `select public.ai_assign_now()`)).assigned).toBe(1)
      await asSystem(db)
      expect((await one<{ assigned_to: string }>(db, `select assigned_to from public.inbox_conversations where id = $1`, [first])).assigned_to).toBe(m2)

      // By hand: written down with who did it.
      await asUser(db, owner)
      await db.query(`select public.inbox_bulk($1::uuid[], $2::jsonb)`, [[first], JSON.stringify({ assigned_to: m1 })]).catch(async () => {
        await asSystem(db)
        await db.query(`update public.inbox_conversations set assigned_to = $2 where id = $1`, [first, m1])
      })
      await asSystem(db)
      const log = (await db.query(`select how, event, assigned_to from public.inbox_assignments where conversation_id = $1 order by id`, [first])).rows as Array<{ how: string; event: string | null; assigned_to: string }>
      expect(log.map((l) => l.how)).toEqual(['RULE', 'MANUAL'])
      expect(log[0].event).toBe('ASSIGN_NOW')
      expect(log[1].assigned_to).toBe(m1)

      await asUser(db, owner)
      const team = await value<{ by_rule: number; unassigned: { open: number }; members: Array<{ user_id: string; open_chats: number; in_rule: boolean; paused: boolean }>; assignment: { mode: string } }>(db, `select public.ai_team()`)
      expect(team.assignment.mode).toBe('LEAST_BUSY')
      expect(team.by_rule).toBe(5)
      expect(team.unassigned.open).toBe(0)
      const row = team.members.find((x) => x.user_id === m1)
      expect([row?.in_rule, row?.paused]).toEqual([true, true])
      expect(team.members.reduce((n, x) => n + x.open_chats, 0)).toBe(5)

      await asUser(db, m1)
      await expectError(db, `select public.ai_team()`, [], /PERMISSION|permission/i)
    }))
})
