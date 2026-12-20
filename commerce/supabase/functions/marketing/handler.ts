// AI Marketing (docs/AI-MARKETING.md).
//
//   process_jobs   pg_cron / the Worker's cron, every minute while a job is due: each store's due jobs   cron secret
//   run_now        right after the owner asks for something: this store's due jobs now, not in a minute  ai_marketing.create
//
// The work itself (website import, business profile) is in _shared/marketing/jobs.ts. Store actions that only read or
// write the database (save the answers, approve, knowledge) go straight to the database functions (mkt_*).
import { z } from 'zod'
import { DEFAULT_MODEL } from '../_shared/ai/gemini.ts'
import { geminiFor } from '../_shared/ai/runner.ts'
import { isCronRequest } from '../_shared/cron.ts'
import { handle, HttpError, json, rateLimit, readJson } from '../_shared/http.ts'
import { processJobs, runStoreJobs } from '../_shared/marketing/jobs.ts'
import { parse } from '../_shared/schemas.ts'
import { adminClient, requireStaff } from '../_shared/supabase.ts'

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('process_jobs') }),
  z.object({ action: z.literal('run_now') }),
])

export default (
  handle(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED')
    const input = parse(schema, await readJson(req))
    // The Worker allows about 30 seconds a call; leave room to finish and answer.
    const deadline = Date.now() + 25_000

    if (input.action === 'process_jobs') {
      if (!(await isCronRequest(req, adminClient()))) throw new HttpError(401, 'Not allowed', 'UNAUTHORIZED')
      return json(req, { ok: true, ...(await processJobs(Date.now() + 50_000)) })
    }

    const staff = await requireStaff(req, 'ai_marketing.create')
    rateLimit(`marketing:run:${staff.merchantId}`, 10)
    const admin = staff.admin
    const r = await runStoreJobs({ admin, merchantId: staff.merchantId, deadline, model: () => geminiFor(admin, DEFAULT_MODEL) }, 2)
    return json(req, { done: r.ok, ran: r.ran, failed: r.failed })
  })
)
