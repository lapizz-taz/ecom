import { afterAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, MERCHANT_1, num, one, value } from '../support/db'
import { createPlatformStaff, createStaff } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 59 (AI Marketing, Phase 1): the cost ledger, credit holds, budgets, the kill switch, the job queue, the business
// profile and the brand knowledge. Plan: docs/AI-MARKETING.md.

type Enq = { ok: boolean; existing?: boolean; reason?: string; message?: string; job?: { id: string; status: string; charge: string; credits: number; quoted: number } }
type Claimed = { id: string; kind: string; lease: string; attempt: number; payload: Record<string, unknown> }

async function enable(db: Db, merchant = MERCHANT_1): Promise<void> {
  await asSystem(db, merchant)
  await db.query(`insert into public.merchant_features (merchant_id, feature_code, enabled) values ($1, 'ai_marketing', true)
    on conflict (merchant_id, feature_code) do update set enabled = true`, [merchant])
}
const guard = async (db: Db, patch: Record<string, unknown>) => {
  await asSystem(db, null)
  await db.query(`update public.platform_settings set value = value || $1::jsonb where key = 'ai_cost_guard'`, [JSON.stringify(patch)])
}
const grant = async (db: Db, amount: number, merchant = MERCHANT_1) => {
  await asSystem(db, merchant)
  await db.query(`select public._credit_post($1, 'MARKETING', $2, 'PROMO', 'Test grant', null, 'SYSTEM', 'test', 'grant', $3)`, [merchant, amount, `grant-${randomUUID()}`])
}
const balance = async (db: Db, merchant = MERCHANT_1) => { await asSystem(db, merchant); return num(await value(db, `select public.credit_available($1, 'MARKETING')`, [merchant])) }

async function owner(db: Db, merchant = MERCHANT_1): Promise<string> {
  const id = await createStaff(db, 'OWNER', undefined, merchant)
  await asUser(db, id, 'owner@example.com', merchant)
  return id
}
async function withInputs(db: Db, user: string, merchant = MERCHANT_1): Promise<void> {
  await asUser(db, user, 'owner@example.com', merchant)
  await db.query(`select public.mkt_profile_save_inputs($1::jsonb)`, [JSON.stringify({
    business_name: 'Sonar', website: 'sonar.example', category: 'Jewellery', audience: 'Women 20 to 35 in Dhaka',
    countries: ['Bangladesh'], languages: ['Bangla', 'English'], competitors: ['Glitter BD', ' '], extra: 'dropped',
  })])
}
const generate = async (db: Db, user: string, request = randomUUID(), merchant = MERCHANT_1) => {
  await asUser(db, user, 'owner@example.com', merchant)
  return value<Enq>(db, `select public.mkt_profile_generate($1)`, [request])
}
const claim = async (db: Db, merchant = MERCHANT_1, limit = 3) => { await asService(db, merchant); return value<Claimed[]>(db, `select public.mkt_job_claim($1, 120)`, [limit]) }
const job = async (db: Db, id: string) => { await asSystem(db, null); return one<{ status: string; attempts: number; run_after: Date; error: string | null; hold_id: string }>(db, `select * from public.mkt_jobs where id = $1`, [id]) }
const hold = async (db: Db, id: string) => { await asSystem(db, null); return one<{ status: string; charge: string; held: number; settled: number | null; quoted: number }>(db, `select * from public.ai_credit_holds where id = $1`, [id]) }

describe('AI Marketing: feature, permissions and the profile', () => {
  it('is off for a store until Super Admin turns it on (early access)', () =>
    inTx(async (db) => {
      const me = await owner(db)
      await expectError(db, `select public.mkt_overview()`, [], /FEATURE_OFF|not available|not enabled|feature/i)
      await enable(db)
      await asUser(db, me)
      const o = await value<{ profile: { status: string }; credits: { charging: boolean } }>(db, `select public.mkt_overview()`)
      expect(o.profile.status).toBe('DRAFT')
      expect(o.credits.charging).toBe(false)
    }))

  it('roles: a viewer only looks, a manager generates and approves, a moderator sees nothing', () =>
    inTx(async (db) => {
      await enable(db)
      const viewer = await createStaff(db, 'VIEWER')
      await asUser(db, viewer)
      await value(db, `select public.mkt_profile_view()`)
      await expectError(db, `select public.mkt_profile_save_inputs('{"business_name":"X"}'::jsonb)`, [], /PERMISSION|permission/i)
      await expectError(db, `select public.mkt_profile_generate($1)`, [randomUUID()], /PERMISSION|permission/i)
      const manager = await createStaff(db, 'MANAGER')
      await asUser(db, manager)
      await expectError(db, `select public.mkt_knowledge_save('{"title":"a","body":"b"}'::jsonb)`, [], /PERMISSION|permission/i)
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.mkt_overview()`, [], /PERMISSION|permission/i)
    }))

  it('the owner answers, the AI writes, the owner edits and approves; every approved version is kept', () =>
    inTx(async (db) => {
      await enable(db)
      const me = await owner(db)
      await expectError(db, `select public.mkt_profile_save_inputs('{"website":"x.com"}'::jsonb)`, [], /business name/)
      await withInputs(db, me)
      const view = await value<{ inputs: Record<string, unknown>; status: string }>(db, `select public.mkt_profile_view()`)
      // Only known fields, trimmed; an empty list item dropped; the address given a scheme.
      expect(view.inputs).toMatchObject({ business_name: 'Sonar', website: 'https://sonar.example', competitors: ['Glitter BD'] })
      expect(view.inputs).not.toHaveProperty('extra')

      const request = randomUUID()
      const first = await generate(db, me, request)
      expect(first).toMatchObject({ ok: true, existing: false, job: { status: 'QUEUED', charge: 'FREE' } })
      // A double click: the same job, not a second one.
      const again = await generate(db, me, request)
      expect(again.job?.id).toBe(first.job?.id)
      expect(again.existing).toBe(true)
      // A new press while one is still writing is refused.
      await asUser(db, me)
      await expectError(db, `select public.mkt_profile_generate($1)`, [randomUUID()], /being written already/)
      expect(await value(db, `select (public.mkt_profile_view()) ->> 'status'`)).toBe('GENERATING')

      const [c] = await claim(db)
      expect(c).toMatchObject({ id: first.job?.id, kind: 'PROFILE_GENERATE', attempt: 1 })
      await asService(db)
      const ctx = await value<{ inputs: { business_name: string }; store_name: string }>(db, `select public.mkt_profile_context()`)
      expect(ctx.inputs.business_name).toBe('Sonar')
      await db.query(`select public.ai_cost_record($1::jsonb)`, [JSON.stringify({ job_id: c.id, provider: 'GEMINI', model: 'gemini-3.5-flash-lite',
        input_tokens: 10000, output_tokens: 2000, key: `job:${c.id}:call:1` })])
      // Only while the job holds its lease.
      await expectError(db, `select public.mkt_profile_store_generated($1, $2, '{"summary":"x"}'::jsonb)`, [c.id, randomUUID()], /lease/)
      await db.query(`select public.mkt_profile_store_generated($1, $2, $3::jsonb)`, [c.id, c.lease, JSON.stringify({ summary: 'Sonar sells jewellery', usps: ['Tarnish free'] })])
      expect(await value(db, `select public.mkt_job_finish($1, $2, '{"done":true}'::jsonb)`, [c.id, c.lease])).toMatchObject({ ok: true })
      // Finished once: a second finish changes nothing.
      expect(await value(db, `select public.mkt_job_finish($1, $2, null)`, [c.id, c.lease])).toMatchObject({ ok: false, reason: 'NOT_HELD' })
      const done = await job(db, c.id)
      expect(done.status).toBe('SUCCEEDED')
      // 10,000 × 0.30 / 1M + 2,000 × 2.50 / 1M = 0.008 dollars.
      expect(num(await value(db, `select cost_usd from public.mkt_jobs where id = $1`, [c.id]))).toBeCloseTo(0.008, 6)

      await asUser(db, me)
      const review = await value<{ status: string; profile: { summary: string } }>(db, `select public.mkt_profile_view()`)
      expect(review).toMatchObject({ status: 'REVIEW', profile: { summary: 'Sonar sells jewellery' } })
      // The store never sees what it cost or who wrote it.
      expect(JSON.stringify(await value(db, `select public.mkt_jobs_list(10)`))).not.toMatch(/cost|usd|gemini|GEMINI|provider/)
      await expectError(db, `select * from public.ai_cost_events`, [], /permission denied/)
      await expectError(db, `select * from public.mkt_jobs`, [], /permission denied/)

      expect(await value(db, `select (public.mkt_profile_approve()) ->> 'version'`)).toBe('1')
      await expectError(db, `select public.mkt_profile_approve()`, [], /no profile waiting/)
      await expectError(db, `select public.mkt_profile_update('{"usps":["x"]}'::jsonb)`, [], /summary/)
      await db.query(`select public.mkt_profile_update('{"summary":"Sonar: tarnish-free jewellery for Dhaka"}'::jsonb)`)
      expect(await value(db, `select (public.mkt_profile_view()) ->> 'status'`)).toBe('REVIEW')
      await db.query(`select public.mkt_profile_approve()`)
      const v = await value<{ version: number; versions: Array<{ version: number }> }>(db, `select public.mkt_profile_view()`)
      expect(v.version).toBe(2)
      expect(v.versions.map((x) => x.version)).toEqual([2, 1])
      await asSystem(db)
      expect(await value(db, `select profile ->> 'summary' from public.mkt_profile_versions where merchant_id = $1 and version = 1`, [MERCHANT_1])).toBe('Sonar sells jewellery')
    }))

  it('website import stores each page as brand knowledge; knowledge can be searched, edited and archived', () =>
    inTx(async (db) => {
      await enable(db)
      const me = await owner(db)
      await withInputs(db, me)
      const r = await value<Enq>(db, `select public.mkt_website_import($1)`, [randomUUID()])
      expect(r).toMatchObject({ ok: true, job: { charge: 'FREE', quoted: 0 } })
      const [c] = await claim(db)
      expect(c.payload).toMatchObject({ url: 'https://sonar.example' })
      await asService(db)
      await db.query(`select public.mkt_website_store($1, $2, $3::jsonb)`, [c.id, c.lease, JSON.stringify({ url: 'https://sonar.example', pages: [
        { url: 'https://sonar.example/', title: 'Sonar', description: 'Jewellery', text: 'Tarnish free rings and bracelets.' },
        { url: 'https://sonar.example/about', title: 'About', text: 'Made for everyday wear.' },
        { url: 'https://sonar.example/empty', title: 'Empty', text: '  ' },
      ] })])
      await db.query(`select public.mkt_job_finish($1, $2, null)`, [c.id, c.lease])
      await asUser(db, me)
      const pages = await value<Array<{ kind: string; title: string }>>(db, `select public.mkt_knowledge_list(null, 'WEBSITE_PAGE')`)
      expect(pages.map((p) => p.title).sort()).toEqual(['About', 'Sonar'])
      expect(await value(db, `select (public.mkt_profile_view()) -> 'website' ->> 'status'`)).toBe('DONE')

      await expectError(db, `select public.mkt_knowledge_save('{"kind":"WEBSITE_PAGE","title":"x","body":"y"}'::jsonb)`, [], /kind/)
      const note = await value<{ id: string }>(db, `select public.mkt_knowledge_save('{"kind":"PREFERENCE","title":"Tone","body":"Warm, never pushy"}'::jsonb)`)
      expect((await value<unknown[]>(db, `select public.mkt_knowledge_list('pushy')`)).length).toBe(1)
      await db.query(`select public.mkt_knowledge_archive($1, true)`, [note.id])
      expect((await value<unknown[]>(db, `select public.mkt_knowledge_list('pushy')`)).length).toBe(0)
      expect((await value<unknown[]>(db, `select public.mkt_knowledge_list('pushy', null, 'ARCHIVED')`)).length).toBe(1)
    }))

  it('one store never sees or works another store\'s profile, knowledge or jobs', () =>
    inTx(async (db) => {
      await enable(db)
      const me = await owner(db)
      await withInputs(db, me)
      const mine = await generate(db, me)
      const other = await createMerchant(db)
      await enable(db, other)
      const them = await owner(db, other)
      await asUser(db, them, 'owner@example.com', other)
      expect(await value(db, `select (public.mkt_profile_view()) ->> 'status'`)).toBe('DRAFT')
      expect(await value<unknown[]>(db, `select public.mkt_jobs_list(50)`)).toEqual([])
      await expectError(db, `select public.mkt_job_cancel($1)`, [mine.job?.id], /NOT_FOUND|no such job/)
      // The other store's server call cannot claim or finish this store's job.
      expect(await claim(db, other)).toEqual([])
      const [c] = await claim(db)
      await asService(db, other)
      expect(await value(db, `select public.mkt_job_finish($1, $2, null)`, [c.id, c.lease])).toMatchObject({ ok: false, reason: 'NOT_HELD' })
      await expectError(db, `select public.mkt_profile_store_generated($1, $2, '{"summary":"x"}'::jsonb)`, [c.id, c.lease], /lease/)
    }))
})

describe('AI Marketing: credits', () => {
  it('charging off: nothing is taken, but what it would cost is shown; the Owner plan is never charged', () =>
    inTx(async (db) => {
      await enable(db)
      await guard(db, { charging: false })
      await asSystem(db, null)
      await db.query(`update public.ai_credit_rules set free_monthly = 0 where operation = 'marketing.profile_generate'`)
      const me = await owner(db)
      await withInputs(db, me)
      const r = await generate(db, me)
      expect(r.job).toMatchObject({ charge: 'OFF', credits: 0 })
      expect(r.job?.quoted).toBeGreaterThan(0)
      expect(await balance(db)).toBe(0)
      await asSystem(db, null)
      await db.query(`update public.merchants set ai_unlimited = true where id = $1`, [MERCHANT_1])
      await guard(db, { charging: true })
      await asSystem(db)
      const h = await one<{ charge: string }>(db, `select * from public._ai_hold($1, 'marketing.profile_generate', null, null, 'k-unl', null, null)`, [MERCHANT_1])
      expect(h.charge).toBe('UNLIMITED')
    }))

  it('charging on: the free uses first, then credits; no credits is a refusal with nothing left behind', () =>
    inTx(async (db) => {
      await enable(db)
      await guard(db, { charging: true })
      await asSystem(db, null)
      await db.query(`update public.ai_credit_rules set free_monthly = 1, mode = 'FIXED', credits = 4 where operation = 'marketing.profile_generate'`)
      expect(await value(db, `select used_by from public.credit_types where code = 'MARKETING'`)).toBeNull()
      const me = await owner(db)
      await withInputs(db, me)
      const free = await generate(db, me)
      expect(free.job).toMatchObject({ charge: 'FREE', credits: 0 })
      await asUser(db, me)
      await db.query(`select public.mkt_job_cancel($1)`, [free.job?.id])
      // A cancelled free use is not counted again… it was released, so the next one is free too.
      expect((await generate(db, me)).job?.charge).toBe('FREE')
      await asSystem(db, null)
      await db.query(`update public.mkt_jobs set status = 'CANCELLED' where merchant_id = $1`, [MERCHANT_1])
      await db.query(`update public.mkt_profiles set status = 'DRAFT' where merchant_id = $1`, [MERCHANT_1])
      // The free use is now spent (held, not released): the next one needs credits.
      const refused = await generate(db, me)
      expect(refused).toMatchObject({ ok: false, reason: 'NO_CREDITS' })
      expect(refused.message).toMatch(/needs 4 AI marketing credits and 0 are left/)
      await asSystem(db, null)
      expect(num(await value(db, `select count(*) from public.mkt_jobs where merchant_id = $1 and status = 'QUEUED'`, [MERCHANT_1]))).toBe(0)
      expect(await value(db, `select status from public.mkt_profiles where merchant_id = $1`, [MERCHANT_1])).toBe('DRAFT')
      await grant(db, 10)
      const paid = await generate(db, me)
      expect(paid.job).toMatchObject({ charge: 'CREDITS', credits: 4 })
      expect(await balance(db)).toBe(6)
    }))

  it('a hold settles at the real cost once, and a failed job gives every credit back once', () =>
    inTx(async (db) => {
      await enable(db)
      await guard(db, { charging: true, usd_bdt: 100 })
      await asSystem(db, null)
      await db.query(`update public.ai_credit_rules set free_monthly = 0, mode = 'COST_PLUS', markup = 3, est_usd = 0.02, min_credits = 1, max_credits = 30
        where operation = 'marketing.profile_generate'`)
      await grant(db, 50)
      const me = await owner(db)
      await withInputs(db, me)
      // 0.02 × 100 × 3 = 6 credits held.
      const r = await generate(db, me)
      expect(r.job).toMatchObject({ charge: 'CREDITS', credits: 6 })
      expect(await balance(db)).toBe(44)
      const [c] = await claim(db)
      await asService(db)
      // The real cost: 0.008 dollars → ceil(0.008 × 100 × 3) = 3 credits.
      await db.query(`select public.ai_cost_record($1::jsonb)`, [JSON.stringify({ job_id: c.id, model: 'gemini-3.5-flash-lite', input_tokens: 10000, output_tokens: 2000, key: 'c1' })])
      await db.query(`select public.ai_cost_record($1::jsonb)`, [JSON.stringify({ job_id: c.id, model: 'gemini-3.5-flash-lite', input_tokens: 10000, output_tokens: 2000, key: 'c1' })])
      await db.query(`select public.mkt_job_finish($1, $2, null)`, [c.id, c.lease])
      const h = await hold(db, (await job(db, c.id)).hold_id)
      expect(h).toMatchObject({ status: 'SETTLED', charge: 'CREDITS', held: 6, settled: 3 })
      expect(await balance(db)).toBe(47)
      await asSystem(db)
      await db.query(`select public._ai_settle($1, null, 1)`, [(await job(db, c.id)).hold_id])
      expect(await balance(db)).toBe(47)

      // A job that fails for good (not worth trying again): all its credits back, once.
      await asSystem(db, null)
      await db.query(`update public.mkt_profiles set status = 'REVIEW', profile = '{"summary":"Earlier"}' where merchant_id = $1`, [MERCHANT_1])
      const r2 = await generate(db, me)
      expect(await balance(db)).toBe(41)
      const [c2] = await claim(db)
      await asService(db)
      expect(await value(db, `select public.mkt_job_fail($1, $2, 'The model refused', false)`, [c2.id, c2.lease])).toMatchObject({ status: 'FAILED' })
      await db.query(`select public.mkt_profile_generate_failed($1)`, [c2.id])
      expect(await balance(db)).toBe(47)
      await asSystem(db)
      await db.query(`select public._ai_release($1, 'again')`, [(await job(db, r2.job!.id)).hold_id])
      expect(await balance(db)).toBe(47)
      expect(await value(db, `select status from public.mkt_profiles where merchant_id = $1`, [MERCHANT_1])).toBe('REVIEW')
    }))
})

describe('AI Marketing: the job queue', () => {
  it('a try that fails waits longer each time, then the job is dead-lettered with its credits back', () =>
    inTx(async (db) => {
      await enable(db)
      const me = await owner(db)
      await withInputs(db, me)
      const r = await generate(db, me)
      const id = r.job!.id
      let [c] = await claim(db)
      await asService(db)
      // Not the holder: refused.
      expect(await value(db, `select public.mkt_job_fail($1, $2, 'x')`, [id, randomUUID()])).toMatchObject({ ok: false })
      const f1 = await value<{ status: string; retry_in_seconds: number }>(db, `select public.mkt_job_fail($1, $2, 'Timeout')`, [id, c.lease])
      expect(f1).toMatchObject({ status: 'QUEUED', retry_in_seconds: 30 })
      // Not handed out again before its time.
      expect(await claim(db)).toEqual([])
      await asSystem(db, null)
      await db.query(`update public.mkt_jobs set run_after = now() - interval '1 second' where id = $1`, [id])
      ;[c] = await claim(db)
      expect(c.attempt).toBe(2)
      await asService(db)
      expect(await value(db, `select public.mkt_job_fail($1, $2, 'Timeout')`, [id, c.lease])).toMatchObject({ status: 'QUEUED', retry_in_seconds: 120 })
      await asSystem(db, null)
      await db.query(`update public.mkt_jobs set run_after = now() - interval '1 second' where id = $1`, [id])
      ;[c] = await claim(db)
      await asService(db)
      expect(await value(db, `select public.mkt_job_fail($1, $2, 'Timeout')`, [id, c.lease])).toMatchObject({ status: 'DEAD' })
      expect((await hold(db, (await job(db, id)).hold_id)).status).toBe('RELEASED')
    }))

  it('a job whose server stopped mid-way is picked up again when its lease runs out, dead when out of tries', () =>
    inTx(async (db) => {
      await enable(db)
      const me = await owner(db)
      await withInputs(db, me)
      const id = (await generate(db, me)).job!.id
      const [c] = await claim(db)
      expect(await claim(db)).toEqual([])
      await asSystem(db, null)
      await db.query(`update public.mkt_jobs set lease_until = now() - interval '1 second' where id = $1`, [id])
      expect(await value(db, `select public.platform_mkt_jobs_due()`)).toBe(true)
      const [again] = await claim(db)
      expect(again).toMatchObject({ id, attempt: 2 })
      expect(again.lease).not.toBe(c.lease)
      // The first holder's late answer is not taken.
      await asService(db)
      expect(await value(db, `select public.mkt_job_finish($1, $2, null)`, [id, c.lease])).toMatchObject({ ok: false })
      await asSystem(db, null)
      await db.query(`update public.mkt_jobs set attempts = max_attempts, lease_until = now() - interval '1 second' where id = $1`, [id])
      expect(await claim(db)).toEqual([])
      expect((await job(db, id)).status).toBe('DEAD')
    }))

  it('the kill switch, a paused queue and the cap on jobs at once hold jobs back without losing them', () =>
    inTx(async (db) => {
      await enable(db)
      const me = await owner(db)
      await withInputs(db, me)
      const id = (await generate(db, me)).job!.id
      await guard(db, { kill_switch: true })
      expect(await value(db, `select public.platform_mkt_jobs_due()`)).toBe(false)
      expect(await claim(db)).toEqual([])
      await asUser(db, me)
      const refused = await value<Enq>(db, `select public.mkt_website_import($1)`, [randomUUID()])
      expect(refused).toMatchObject({ ok: false, reason: 'KILL_SWITCH' })
      expect((await value<{ paused: boolean }>(db, `select public.mkt_overview()`)).paused).toBe(true)
      await guard(db, { kill_switch: false, paused_queues: ['ai'] })
      expect(await claim(db)).toEqual([])
      await guard(db, { paused_queues: [], max_running_jobs: 0 })
      expect(await claim(db)).toEqual([])
      await guard(db, { max_running_jobs: 10 })
      expect((await claim(db))[0]?.id).toBe(id)
    }))

  it('only the server claims and finishes jobs', () =>
    inTx(async (db) => {
      await enable(db)
      const me = await owner(db)
      await asUser(db, me)
      for (const sql of [`select public.mkt_job_claim(1, 60)`, `select public.platform_mkt_due_stores(5)`, `select public.mkt_profile_context()`,
        `select public.ai_cost_record('{"key":"x","operation":"marketing.profile_generate"}'::jsonb)`]) {
        await expectError(db, sql, [], /permission denied|PERMISSION_DENIED/)
      }
    }))
})

describe('AI Marketing: costs, budgets and Super Admin', () => {
  it('every AI Messaging answer is recorded with its cost, once; an unknown model is recorded unpriced', () =>
    inTx(async (db) => {
      await asService(db)
      await db.query(`insert into public.ai_runs (status, model, input_tokens, output_tokens) values ('REPLIED', 'gemini-3.5-flash-lite', 1000000, 100000),
        ('REPLIED', 'some-new-model', 500, 50), ('REPLIED', 'gemini-3.5-flash-lite', 0, 0)`)
      await asSystem(db)
      const rows = await db.query(`select operation, provider, model, est_usd, source from public.ai_cost_events where merchant_id = $1 order by est_usd nulls last`, [MERCHANT_1])
      expect(rows.rows).toHaveLength(2)
      expect(rows.rows[0]).toMatchObject({ operation: 'ai_messaging.reply', provider: 'GEMINI', source: 'AI_RUN' })
      // 1M × 0.30 + 100K × 2.50 / 1M = 0.55 dollars.
      expect(num(rows.rows[0].est_usd)).toBeCloseTo(0.55, 6)
      expect(rows.rows[1].est_usd).toBeNull()
    }))

  it('a budget that is reached stops AI Marketing jobs in its scope and tells Super Admin; customer chats go on', () =>
    inTx(async (db) => {
      await enable(db)
      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asService(db)
      await db.query(`insert into public.ai_runs (status, model, input_tokens, output_tokens) values ('REPLIED', 'gemini-3.5-flash-lite', 1000000, 0)`)
      await asSystem(db, null)
      await db.query(`insert into public.ai_budgets (scope, scope_key, period, limit_usd, action) values ('STORE', $1, 'DAY', 0.25, 'BLOCK')`, [MERCHANT_1])
      const me = await owner(db)
      await withInputs(db, me)
      const r = await generate(db, me)
      expect(r).toMatchObject({ ok: false, reason: 'BUDGET_REACHED' })
      await asSystem(db, null)
      expect(num(await value(db, `select count(*) from public.platform_notifications where user_id = $1 and kind = 'ai.budget_reached'`, [admin]))).toBe(1)
      // An AI Messaging answer is still recorded (and not stopped).
      await asService(db)
      await db.query(`insert into public.ai_runs (status, model, input_tokens, output_tokens) values ('REPLIED', 'gemini-3.5-flash-lite', 1000, 0)`)
      await asSystem(db, null)
      expect(num(await value(db, `select count(*) from public.ai_cost_events where merchant_id = $1`, [MERCHANT_1]))).toBe(2)
      // A warning budget only warns.
      await db.query(`update public.ai_budgets set action = 'WARN'`)
      expect((await generate(db, me)).ok).toBe(true)
      await asSystem(db, null)
      expect(num(await value(db, `select count(*) from public.platform_notifications where user_id = $1 and kind = 'ai.budget_warning'`, [admin]))).toBe(1)
    }))

  it('Super Admin: costs per store and model, scoped staff see their stores only, the switches need a reason and all stores', () =>
    inTx(async (db) => {
      const other = await createMerchant(db)
      await asService(db)
      await db.query(`insert into public.ai_runs (status, model, input_tokens, output_tokens) values ('REPLIED', 'claude-haiku-5-5', 1000000, 1000000)`)
      await asService(db, other)
      await db.query(`insert into public.ai_runs (status, model, input_tokens, output_tokens) values ('REPLIED', 'gemini-3.5-flash-lite', 1000000, 0)`)

      const me = await owner(db)
      await expectError(db, `select public.platform_ai_costs(null, null)`, [], /PERMISSION|permission|not allowed/i)

      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'staff@platform.example', null)
      const all = await value<{ total: { usd: number; calls: number }; by_model: Array<{ model: string; usd: number }>; by_store: unknown[] }>(db, `select public.platform_ai_costs(null, null)`)
      // Haiku: 0.10 + 0.50 = 0.60; Gemini: 0.30.
      expect(num(all.total.usd)).toBeCloseTo(0.9, 4)
      expect(all.by_model.find((m) => m.model === 'claude-haiku-5-5')?.usd).toBeCloseTo(0.6, 4)
      expect(all.by_store).toHaveLength(2)

      const scoped = await createPlatformStaff(db, 'BILLING_MANAGER', { scope: 'ASSIGNED', merchants: [other] })
      await asUser(db, scoped, 'billing@platform.example', null)
      const mine = await value<{ total: { usd: number } }>(db, `select public.platform_ai_costs(null, null)`)
      expect(num(mine.total.usd)).toBeCloseTo(0.3, 4)
      await expectError(db, `select public.platform_ai_guard_save('{"usd_bdt":120}'::jsonb)`, [], /every store|all stores|PERMISSION|permission/i)
      await expectError(db, `select public.platform_ai_price_save('{"provider":"GEMINI","model":"x","unit":"TOKEN_IN_1M","usd":1}'::jsonb)`, [], /every store|all stores|PERMISSION|permission/i)

      await asUser(db, admin, 'staff@platform.example', null)
      await expectError(db, `select public.platform_ai_guard_save('{"kill_switch":true}'::jsonb)`, [], /say why/)
      const g = await value<{ kill_switch: boolean; kill_reason: string }>(db, `select public.platform_ai_guard_save('{"kill_switch":true,"kill_reason":"Provider outage"}'::jsonb)`)
      expect(g).toMatchObject({ kill_switch: true, kill_reason: 'Provider outage' })
      await db.query(`select public.platform_ai_guard_save('{"kill_switch":false,"charging":true}'::jsonb)`)
      await asSystem(db, null)
      expect(await value(db, `select used_by from public.credit_types where code = 'MARKETING'`)).toBe('AI Marketing')
      expect(num(await value(db, `select count(*) from public.platform_audit_logs where action like 'ai_costs.kill_switch%'`))).toBe(2)

      await asUser(db, admin, 'staff@platform.example', null)
      const price = await value<{ id: string; usd: string }>(db, `select public.platform_ai_price_save('{"provider":"GEMINI","model":"some-new-model","unit":"TOKEN_IN_1M","usd":0.5,"source":"test"}'::jsonb)`)
      expect(num(price.usd)).toBe(0.5)
      const sim = await value<{ cost_bdt: number; margin_bdt: number; credits: number }>(db, `select public.platform_ai_simulate($1::jsonb)`, [JSON.stringify({
        plan_price_bdt: 1600, usage: [{ operation: 'marketing.profile_generate', count: 10 }] })])
      expect(num(sim.credits)).toBeGreaterThan(0)
      expect(num(sim.margin_bdt)).toBeGreaterThan(0)
      await asUser(db, me)
      await expectError(db, `select public.platform_ai_simulate('{}'::jsonb)`, [], /PERMISSION|permission|not allowed/i)
    }))

  it('Super Admin can retry a dead job (credits held again) or cancel one waiting', () =>
    inTx(async (db) => {
      await enable(db)
      const me = await owner(db)
      await withInputs(db, me)
      const id = (await generate(db, me)).job!.id
      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'staff@platform.example', null)
      await expectError(db, `select public.platform_ai_job_action($1, 'RETRY')`, [id], /dead or failed/)
      const jobs = await value<{ jobs: Array<{ id: string; store: string; cost_usd: number }> }>(db, `select public.platform_ai_jobs(null, 50)`)
      expect(jobs.jobs.map((j) => j.id)).toContain(id)
      expect(await value(db, `select public.platform_ai_job_action($1, 'CANCEL', 'Testing')`, [id])).toMatchObject({ status: 'CANCELLED' })
      await asSystem(db, null)
      expect(await value(db, `select status from public.mkt_profiles where merchant_id = $1`, [MERCHANT_1])).toBe('DRAFT')
      await asUser(db, admin, 'staff@platform.example', null)
      await expectError(db, `select public.platform_ai_job_action($1, 'RETRY')`, [id], /dead or failed/)
      await asSystem(db, null)
      await db.query(`update public.mkt_jobs set status = 'DEAD' where id = $1`, [id])
      await asUser(db, admin, 'staff@platform.example', null)
      expect(await value(db, `select public.platform_ai_job_action($1, 'RETRY')`, [id])).toMatchObject({ status: 'QUEUED' })
      expect((await claim(db))[0]?.id).toBe(id)
    }))
})
