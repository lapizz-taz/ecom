import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createPlatformStaff, createStaff, finishAiSetup } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 44 (18 Dec 2026, the owner's screenshot "AI generation failed · Anthropic did not accept t…"): a store reads plain
// words when the AI model fails, never the provider, the model or its error; Super Admin reads both, and reads each AI
// reply with the model that wrote it (AI Chats).

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
const STORE_WORDS = 'AI generation failed: the AI could not answer this time. It tries again by itself; after three tries the chat is yours.'

async function platform(db: Db) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', '{"enabled": true, "model": "gemini-3.5-flash-lite"}'::jsonb)
                  on conflict (key) do update set value = excluded.value`)
  await asService(db, null)
  await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'test…key', null)`)
}

async function chatWithFailure(db: Db) {
  await platform(db)
  await asService(db)
  const ch = (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: '700100200300', name: 'Sonar Page' })])).id
  const owner = await createStaff(db, 'OWNER')
  await finishAiSetup(db, owner)
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: [ch] })])
  await asService(db)
  const m = await value<{ conversation_id: string; message_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: 't-privacy', customer: { external_id: 't-privacy', name: 'Mahabuba' },
    message: { external_id: 'm-privacy-1', body: 'R ki ki ase?', created_at: ago(30) },
  })])
  await db.query(`select public.ai_on_message($1, $2)`, [m.conversation_id, m.message_id])
  const c = await value<{ lease?: string }>(db, `select public.ai_claim($1, 0)`, [m.conversation_id])
  const real = 'Anthropic did not accept the request: your credit balance is too low (claude-haiku-5-5)'
  await db.query(`select public.ai_finish($1, $2, $3::jsonb)`, [m.conversation_id, c.lease, JSON.stringify({
    status: 'FAILED', kind: 'AI_FAILED', error: real, store_error: STORE_WORDS, model: 'ANTHROPIC claude-haiku-5-5', ms: 900,
    steps: [{ tool: 'model', args: { model: 'ANTHROPIC claude-haiku-5-5' }, note: 'The first AI model did not answer: the next one in the list answered instead' },
      { tool: 'delivery', note: STORE_WORDS }],
  })])
  return { owner, conversation: m.conversation_id, real }
}

describe('what a store reads about the AI', () => {
  it('a failed AI model: plain words in the inbox and in Activity; the run keeps the real error and model', () =>
    inTx(async (db) => {
      const { owner, conversation, real } = await chatWithFailure(db)
      await asSystem(db)
      const a = await one<{ unreplied_reason: string | null; last_error: string | null; queue: string }>(db,
        `select unreplied_reason, last_error, queue from public.ai_conversations where conversation_id = $1`, [conversation])
      expect(a.queue).toBe('UNREPLIED')
      expect(a.unreplied_reason).toBe(STORE_WORDS)
      expect(a.last_error).toBe(STORE_WORDS)
      const run = await one<{ error: string; model: string }>(db, `select error, model from public.ai_runs where conversation_id = $1`, [conversation])
      expect(run).toEqual({ error: real, model: 'ANTHROPIC claude-haiku-5-5' })

      await asUser(db, owner)
      const runs = await value<Array<{ error: string | null; model: string | null; steps: Array<{ tool: string; args?: Record<string, unknown> }> }>>(db, `select public.ai_runs_recent(10)`)
      const text = JSON.stringify(runs)
      expect(text).not.toMatch(/anthropic|claude|credit balance/i)
      expect(runs[0].model).toBeNull()
      expect(runs[0].steps.map((s) => s.tool)).toEqual(['delivery'])
    }))

  it('an older answer that named its model or a provider error reads in plain words in Activity', () =>
    inTx(async (db) => {
      const { owner, conversation } = await chatWithFailure(db)
      await asSystem(db)
      await db.query(`insert into public.ai_runs (merchant_id, conversation_id, status, steps, model, error)
        select merchant_id, conversation_id, 'REPLIED', $2::jsonb, 'gemini-3.5-flash-lite', 'Gemini: Request contains an invalid argument.'
        from public.ai_conversations where conversation_id = $1`, [conversation, JSON.stringify([
        { tool: 'trace', args: { model: 'GEMINI gemini-3.5-flash-lite', delivered: 1 }, note: 'Answered 1 customer message with GEMINI gemini-3.5-flash-lite: 1 message delivered' },
        { tool: 'delivery', error: 'Meta refused: the Page is on hold', note: 'Meta send failed: the Page is on hold' },
      ])])
      await asUser(db, owner)
      const runs = await value<Array<{ error: string | null; steps: Array<{ tool: string; note?: string; error?: string; args?: Record<string, unknown> }> }>>(db, `select public.ai_runs_recent(10)`)
      expect(JSON.stringify(runs)).not.toMatch(/gemini|anthropic|claude/i)
      const older = runs.find((r) => r.steps.some((s) => s.tool === 'trace'))!
      expect(older.error).toBe('The AI could not answer this time')
      expect(older.steps[0]).toEqual({ tool: 'trace', args: { delivered: 1 }, note: 'Answered 1 customer message: 1 message delivered' })
      // Meta's own words stay: the store acts on them (Page Quality).
      expect(older.steps[1]).toMatchObject({ error: 'Meta refused: the Page is on hold', note: 'Meta send failed: the Page is on hold' })
    }))
})

describe('Super Admin → AI Chats', () => {
  it('reads a store\'s chats and the model of each AI reply; only stores the employee may see; opening is audited', () =>
    inTx(async (db) => {
      const { owner, conversation, real } = await chatWithFailure(db)
      await asSystem(db)
      const shop = await value<string>(db, `select merchant_id from public.inbox_conversations where id = $1`, [conversation])
      // The AI's reply and the run that sent it.
      await db.query(`insert into public.inbox_messages (merchant_id, conversation_id, direction, body, auto_kind, status, created_at)
        values ($1, $2, 'OUT', 'Ring, bracelet ar necklace ache.', 'AI', 'SENT', now() - interval '5 seconds')`, [shop, conversation])
      await db.query(`insert into public.ai_runs (merchant_id, conversation_id, status, model, created_at)
        values ($1, $2, 'REPLIED', 'GEMINI gemini-3.5-flash-lite', now() - interval '4 seconds')`, [shop, conversation])

      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'admin@example.com', null)
      const stores = await value<Array<{ merchant_id: string; chats: number }>>(db, `select public.platform_ai_chat_stores()`)
      expect(stores.find((s) => s.merchant_id === shop)).toMatchObject({ chats: 1 })
      const chats = await value<Array<{ id: string; models: string[]; failed: number }>>(db, `select public.platform_ai_chats($1, null, 50)`, [shop])
      expect(chats).toEqual([expect.objectContaining({ id: conversation, models: ['GEMINI gemini-3.5-flash-lite'], failed: 1 })])
      const thread = await value<{ messages: Array<{ by: string; body: string; model: string | null }>; runs: Array<{ status: string; error: string | null }> }>(db,
        `select public.platform_ai_chat($1)`, [conversation])
      expect(thread.messages.map((m) => [m.by, m.body, m.model])).toEqual([
        ['CUSTOMER', 'R ki ki ase?', null],
        ['AI', 'Ring, bracelet ar necklace ache.', 'GEMINI gemini-3.5-flash-lite'],
      ])
      // Super Admin reads the real error the store never sees.
      expect(thread.runs.find((r) => r.status === 'FAILED')?.error).toBe(real)
      await asSystem(db, null)
      expect(await value(db, `select count(*)::int from public.platform_audit_logs where action = 'ai.chat_view' and merchant_id = $1`, [shop])).toBe(1)

      // An employee limited to another store sees neither the store nor its chat.
      const other = await createMerchant(db)
      const agent = await createPlatformStaff(db, 'SUPPORT_AGENT', { scope: 'ASSIGNED', merchants: [other] })
      await asUser(db, agent, 'agent@example.com', null)
      expect((await value<Array<{ merchant_id: string }>>(db, `select public.platform_ai_chat_stores()`)).some((s) => s.merchant_id === shop)).toBe(false)
      await expectError(db, `select public.platform_ai_chats($1, null, 50)`, [shop], /PERMISSION_DENIED/)
      await expectError(db, `select public.platform_ai_chat($1)`, [conversation], /PERMISSION_DENIED/)

      // A store owner is not Super Admin.
      await asUser(db, owner)
      await expectError(db, `select public.platform_ai_chat($1)`, [conversation], /PERMISSION_DENIED|permission/i)
    }))
})
