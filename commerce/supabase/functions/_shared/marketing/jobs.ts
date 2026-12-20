// AI Marketing's job queue, server side (Phase 1, docs/AI-MARKETING.md). The database hands out jobs with a lease
// (mkt_job_claim), holds their credits, and settles or gives them back when the job finishes or fails; here each job
// does its work, records the cost of every AI call it makes, and checks the kill switch and budgets before each call.

import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_MODEL, type GenerateOutput, generate, GeminiError, via } from '../ai/gemini.ts'
import { geminiFor } from '../ai/runner.ts'
import type { GeminiCtx } from '../ai/vision.ts'
import { logEvent } from '../monitoring.ts'
import { adminClient, rpc } from '../supabase.ts'
import { CrawlError, crawlSite } from './crawl.ts'
import { type ProfileContext, ProfileError, profilePrompt, readProfile } from './profile.ts'

export interface ClaimedJob {
  id: string
  kind: string
  queue: string
  operation: string
  payload: Record<string, unknown>
  attempt: number
  max_attempts: number
  lease: string
}

/** An error the next try cannot fix (a bad address, a page that says no): the job ends at once. */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PermanentJobError'
  }
}

/** The kill switch or a budget said no before an AI call: the job waits and tries again later. */
export class GuardError extends Error {
  constructor(readonly reason: string, message: string) {
    super(message)
    this.name = 'GuardError'
  }
}

export interface JobDeps {
  admin: SupabaseClient
  merchantId: string
  /** The AI model for this store (null: none connected). */
  model: () => Promise<GeminiCtx | null>
  fetchImpl?: typeof fetch
  deadline: number
}

/** One billable AI call of a job: the guard first, then the call, then its cost recorded (also when it failed). */
export async function aiCall(deps: JobDeps, job: ClaimedJob, n: number, input: Omit<Parameters<typeof generate>[0], 'apiKey' | 'model'>): Promise<GenerateOutput> {
  const g = await deps.model()
  if (!g) throw new Error('No AI model is connected (Super Admin → Other Integrations → AI models).')
  const check = await rpc<{ ok: boolean; reason?: string; message?: string }>(deps.admin, 'ai_guard_check', { p_operation: job.operation, p_provider: g.provider ?? 'GEMINI', p_est_usd: null })
  if (!check.ok) throw new GuardError(check.reason ?? 'GUARD', check.message ?? 'AI Marketing is paused for now.')
  const key = `job:${job.id}:a${job.attempt}:c${n}`
  try {
    const out = await generate({ ...via(g), ...input }, g.fetch)
    await record(deps, job, key, out.provider ?? g.provider ?? 'GEMINI', out.model ?? g.model, out.usage, 'SUCCEEDED')
    return out
  } catch (e) {
    // A failed call may still have been billed for its input; recorded without tokens (we do not know them).
    await record(deps, job, key, g.provider ?? 'GEMINI', g.model, { input: 0, output: 0 }, 'FAILED')
    throw e
  }
}

async function record(deps: JobDeps, job: ClaimedJob, key: string, provider: string, model: string, usage: { input: number; output: number }, status: string) {
  await rpc(deps.admin, 'ai_cost_record', { p: {
    job_id: job.id, provider, model, input_tokens: usage.input || 0, output_tokens: usage.output || 0, status, key,
  } }).catch((e) => {
    void logEvent({ level: 'WARN', category: 'JOB', source: 'marketing', message: `AI cost not recorded: ${(e as Error).message}`, merchantId: deps.merchantId })
  })
}

// ------------------------------------------------------------------ the kinds of job
async function websiteImport(deps: JobDeps, job: ClaimedJob): Promise<Record<string, unknown>> {
  const url = String(job.payload.url ?? '')
  let site
  try {
    site = await crawlSite(url, { deadline: deps.deadline, fetchImpl: deps.fetchImpl })
  } catch (e) {
    if (e instanceof CrawlError && !e.retryable) throw new PermanentJobError(e.message)
    throw e
  }
  await rpc(deps.admin, 'mkt_website_store', { p_job: job.id, p_lease: job.lease, p_site: {
    url: site.url,
    pages: site.pages.map((p) => ({ url: p.url, title: p.title, description: p.description,
      text: [p.headings.length ? `Headings: ${p.headings.join(' | ')}` : '', p.description, p.text].filter(Boolean).join('\n') })),
  } })
  return { pages: site.pages.length, skipped: site.skipped.length }
}

async function profileGenerate(deps: JobDeps, job: ClaimedJob): Promise<Record<string, unknown>> {
  const ctx = await rpc<ProfileContext>(deps.admin, 'mkt_profile_context')
  const { system, user } = profilePrompt(ctx)
  const out = await aiCall(deps, job, 1, {
    system, contents: [{ role: 'user', parts: [{ text: user }] }], json: true, temperature: 0.4, maxOutputTokens: 4000, thinking: 0,
    timeoutMs: Math.max(5_000, Math.min(45_000, deps.deadline - Date.now() - 3_000)),
  })
  let profile
  try {
    profile = readProfile(out.text)
  } catch (e) {
    if (!(e instanceof ProfileError)) throw e
    // Once more, asking for the shape again (counted as a second call).
    const again = await aiCall(deps, job, 2, {
      system, contents: [{ role: 'user', parts: [{ text: user }] }, { role: 'model', parts: [{ text: out.text.slice(0, 4000) }] },
        { role: 'user', parts: [{ text: `That was not valid: ${e.message}. Answer again with the JSON profile only.` }] }],
      json: true, temperature: 0.2, maxOutputTokens: 4000, thinking: 0, timeoutMs: Math.max(5_000, Math.min(30_000, deps.deadline - Date.now() - 3_000)),
    })
    profile = readProfile(again.text)
  }
  await rpc(deps.admin, 'mkt_profile_store_generated', { p_job: job.id, p_lease: job.lease, p_profile: profile })
  return { parts: Object.keys(profile).length }
}

export const JOB_KINDS: Record<string, (deps: JobDeps, job: ClaimedJob) => Promise<Record<string, unknown>>> = {
  WEBSITE_IMPORT: websiteImport,
  PROFILE_GENERATE: profileGenerate,
}

/** Whether the next try may succeed. */
export function retryable(e: unknown): boolean {
  if (e instanceof PermanentJobError) return false
  if (e instanceof GuardError) return true
  if (e instanceof GeminiError) return e.retryable || e.status === 429 || e.status >= 500
  if (e instanceof CrawlError) return e.retryable
  return true
}

/** The store-facing words for an error (no provider, model or key). */
export function storeError(e: unknown): string {
  if (e instanceof PermanentJobError || e instanceof CrawlError || e instanceof GuardError) return e.message
  if (e instanceof ProfileError) return 'The AI\'s answer could not be read. It tries again by itself.'
  if (e instanceof GeminiError) return 'The AI could not answer this time. It tries again by itself.'
  const msg = (e as Error)?.message ?? ''
  if (/No AI model is connected/.test(msg)) return 'The AI is not connected yet. Fullfilio support connects it; your job waits.'
  if (/lease/i.test(msg)) return 'The job was taken over by another try.'
  return 'Something went wrong. It tries again by itself.'
}

/** Runs one store's due jobs (at most `limit`), each to its end or its failure. */
export async function runStoreJobs(deps: JobDeps, limit = 3): Promise<{ ran: number; ok: number; failed: number }> {
  const jobs = await rpc<ClaimedJob[]>(deps.admin, 'mkt_job_claim', { p_limit: limit, p_lease_seconds: 120 })
  let ok = 0
  let failed = 0
  for (const job of jobs ?? []) {
    if (Date.now() > deps.deadline - 4_000) {
      // No time left: let its lease run out so the next run picks it up (the try is counted).
      break
    }
    const work = JOB_KINDS[job.kind]
    try {
      if (!work) throw new PermanentJobError(`Unknown job kind ${job.kind}`)
      const result = await work(deps, job)
      const done = await rpc<{ ok: boolean } | null>(deps.admin, 'mkt_job_finish', { p_job: job.id, p_lease: job.lease, p_result: result, p_units: null })
      if (done?.ok) ok++
    } catch (e) {
      failed++
      const retry = retryable(e)
      const message = storeError(e)
      // The real error (provider, model) stays in the log for Fullfilio; the store sees `message`.
      void logEvent({ level: e instanceof GuardError ? 'WARN' : 'ERROR', category: 'JOB', source: 'marketing',
        message: `AI Marketing job ${job.kind} failed (try ${job.attempt} of ${job.max_attempts}): ${(e as Error).message}`, error: e, merchantId: deps.merchantId,
        context: { job_id: job.id, retry } })
      const r = (await rpc<{ ok: boolean; status?: string } | null>(deps.admin, 'mkt_job_fail', { p_job: job.id, p_lease: job.lease, p_error: message, p_retry: retry })
        .catch(() => null)) ?? { ok: false, status: undefined }
      if (r.ok && r.status && r.status !== 'QUEUED') {
        if (job.kind === 'PROFILE_GENERATE') await rpc(deps.admin, 'mkt_profile_generate_failed', { p_job: job.id }).catch(() => undefined)
        if (job.kind === 'WEBSITE_IMPORT') await rpc(deps.admin, 'mkt_website_failed', { p_job: job.id, p_error: message }).catch(() => undefined)
      }
    }
  }
  return { ran: (jobs ?? []).length, ok, failed }
}

/** The scheduled run: every store with a job due, each as that store, until the time is up. */
export async function processJobs(deadline: number, fetchImpl?: typeof fetch): Promise<{ stores: number; ran: number; failed: number }> {
  const system = adminClient()
  const stores = await rpc<string[]>(system, 'platform_mkt_due_stores', { p_limit: 20 })
  let ran = 0
  let failed = 0
  for (const merchantId of stores ?? []) {
    if (Date.now() > deadline - 8_000) break
    const admin = adminClient(merchantId)
    try {
      const r = await runStoreJobs({ admin, merchantId, deadline, fetchImpl, model: () => geminiFor(admin, DEFAULT_MODEL) }, 2)
      ran += r.ran
      failed += r.failed
    } catch (e) {
      void logEvent({ level: 'ERROR', category: 'JOB', source: 'marketing', message: `AI Marketing jobs could not run for a store: ${(e as Error).message}`, error: e, merchantId })
    }
  }
  return { stores: (stores ?? []).length, ran, failed }
}
