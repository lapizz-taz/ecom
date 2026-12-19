import { env } from './env.ts'
import { functionName, logEvent } from './monitoring.ts'

export class HttpError extends Error {
  /** The underlying failure, kept for the logs and never sent to the client. */
  internal?: unknown

  constructor(
    public readonly status: number,
    message: string,
    public readonly code = 'ERROR',
    public readonly details?: unknown,
  ) {
    super(message)
  }
}

function allowedOrigin(req: Request): string {
  const configured = (env('ALLOWED_ORIGINS') ?? '*').split(',').map((o) => o.trim()).filter(Boolean)
  const origin = req.headers.get('origin') ?? ''
  if (configured.includes('*')) return '*'
  return configured.includes(origin) ? origin : configured[0] ?? ''
}

export function corsHeaders(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': allowedOrigin(req),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-idempotency-key, x-merchant-id',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  }
}

export function json(req: Request, body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json', ...extra },
  })
}

// Reads the body as bytes, refusing more than maxBytes without buffering the rest
// (a declared Content-Length is checked first; the stream is counted as it arrives).
export async function readBytes(req: Request, maxBytes = 64 * 1024): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(req.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > maxBytes) throw new HttpError(413, 'Request is too large', 'PAYLOAD_TOO_LARGE')
  if (!req.body) return new Uint8Array(0)
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      throw new HttpError(413, 'Request is too large', 'PAYLOAD_TOO_LARGE')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

export async function readText(req: Request, maxBytes = 64 * 1024): Promise<string> {
  return new TextDecoder().decode(await readBytes(req, maxBytes))
}

export async function readJson<T = unknown>(req: Request, maxBytes = 64 * 1024): Promise<T> {
  const text = await readText(req, maxBytes)
  if (!text) return {} as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON', 'INVALID_JSON')
  }
}

// Database functions raise errors as "CODE: human message". Known codes map
// to HTTP statuses and safe messages; anything else is logged and hidden.
const DB_CODES: Record<string, number> = {
  VALIDATION: 422,
  INSUFFICIENT_STOCK: 409,
  COUPON_INVALID: 422,
  ORDER_BLOCKED: 403,
  PERMISSION_DENIED: 403,
  NOT_FOUND: 404,
  DUPLICATE: 409,
  INVALID_TRANSITION: 409,
  IMMUTABLE_RECORD: 409,
  FEATURE_OFF: 403,
  LIMIT_REACHED: 402,
  ACCOUNT_RESTRICTED: 403,
  DOMAIN_REJECTED: 422,
  ALREADY_BOOKED: 409,
  BOOKING_IN_PROGRESS: 409,
  // Written for people too; before these were listed they reached the screen as "Something went wrong"
  // (a Page already connected to another store, a theme draft saved by someone else, a check-in needed…).
  CONFLICT: 409,
  RATE_LIMITED: 429,
  DISTRICT_UNKNOWN: 422,
  INSUFFICIENT_CREDITS: 402,
  CHECK_IN_REQUIRED: 403,
  // The AI assistant's rules (ai_place_order, ai_apply_order_change): a printed or shipped order, no summary the
  // customer said yes to, an order not proven theirs, a power the store switched off.
  ORDER_LOCKED: 409,
  NO_PENDING: 409,
  NOT_VERIFIED: 403,
  NOT_ALLOWED: 403,
  ON_BREAK: 403,
  // 403, not 401: a 401 makes the app renew the sign-in and send the same request again.
  REAUTH_REQUIRED: 403,
  SESSION_EXPIRED: 403,
}

export function fromDbError(error: { message?: string; code?: string; details?: string } | null | undefined): HttpError {
  const message = error?.message ?? 'Unknown database error'
  const match = /^([A-Z_]+): (.+)$/s.exec(message)
  if (match && DB_CODES[match[1]]) {
    return new HttpError(DB_CODES[match[1]], match[2], match[1])
  }
  if (error?.code === '42501' || /permission denied/i.test(message)) {
    return new HttpError(403, 'You do not have permission to do that', 'PERMISSION_DENIED')
  }
  const failure = new HttpError(500, 'Something went wrong. Please try again.', 'INTERNAL')
  failure.internal = error
  return failure
}

/** The signed-in person a request names (unverified: for the error log only, never for access). */
function callerOf(req: Request): string | undefined {
  try {
    const token = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]
    const part = token?.split('.')[1]
    if (!part) return undefined
    const claims = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')))
    return claims?.role === 'authenticated' && typeof claims.sub === 'string' ? claims.sub.slice(0, 64) : undefined
  } catch {
    return undefined
  }
}

/**
 * What the error log keeps about a failed request: an id that is also sent to the browser (so its
 * "Something went wrong" report links to this server error in the Super Admin error tracker), the
 * path, the person and the business the browser named. The last two are as the request states them.
 */
export function requestContext(req: Request, requestId: string): Record<string, unknown> {
  let path: string | undefined
  try { path = new URL(req.url).pathname.slice(0, 200) } catch { path = undefined }
  const merchant = req.headers.get('x-merchant-id') ?? ''
  return {
    request_id: requestId, method: req.method, path, user_id: callerOf(req),
    merchant_hint: /^[0-9a-f-]{36}$/i.test(merchant) ? merchant : undefined,
  }
}

export const newRequestId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12)

export function handle(handler: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
    try {
      return await handler(req)
    } catch (error) {
      const requestId = newRequestId()
      if (error instanceof HttpError) {
        if (error.status >= 500) {
          const cause = error.internal as { message?: string } | undefined
          void logEvent({
            level: 'ERROR', category: 'FUNCTION', source: functionName(req),
            message: cause?.message ?? `${error.code}: ${error.message}`, error: error.internal ?? error,
            context: { ...requestContext(req, requestId), status: error.status, code: error.code },
          })
        }
        return json(req, { error: { code: error.code, message: error.message, details: error.details, ...(error.status >= 500 ? { request_id: requestId } : {}) } }, error.status)
      }
      void logEvent({
        level: 'ERROR', category: 'FUNCTION', source: functionName(req),
        message: error instanceof Error ? error.message : 'Unhandled error', error, context: { ...requestContext(req, requestId), status: 500 },
      })
      return json(req, { error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.', request_id: requestId } }, 500)
    }
  }
}

/**
 * The visitor's address: Cloudflare's own header (a visitor cannot set it), else X-Forwarded-For (the Worker
 * sets it from Cloudflare's; Supabase's gateway sets it on direct calls). X-Real-IP is never read: anyone can
 * send it, and it would let a visitor change address at will to slip past the per-address limits (#155).
 */
export function clientIp(req: Request): string {
  // On Supabase (Deno), once FORWARD_SECRET is set there and on the Worker: the Worker vouches for the address
  // with the secret. A call made straight to the Supabase address, without it, gets the address Supabase's own
  // gateway added last, never one the caller wrote first (X-8fb3231297).
  const onSupabase = !!(globalThis as { Deno?: unknown }).Deno
  const secret = env('FORWARD_SECRET')
  if (onSupabase && secret && secret.length >= 16) {
    if (sameText(req.headers.get('x-fullfilio-forward') ?? '', secret)) {
      const ip = req.headers.get('x-fullfilio-client-ip')?.trim() ?? ''
      if (/^[0-9a-f:.]{3,45}$/i.test(ip)) return ip
    }
    const chain = (req.headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    return chain[chain.length - 1] || 'unknown'
  }
  return (
    req.headers.get('cf-connecting-ip')?.trim() ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  )
}

/** Compares two secrets in time that does not depend on where they differ. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// Best-effort, per-instance rate limiting for public endpoints. Edge instances
// are short-lived, so this deters bursts; it is not a global quota.
const buckets = new Map<string, { count: number; resetAt: number }>()
const MAX_BUCKETS = 10_000

export function rateLimit(key: string, limit: number, windowMs = 60_000): void {
  const now = Date.now()
  // Keep memory bounded on long-lived instances: drop expired buckets, then the oldest.
  if (buckets.size >= MAX_BUCKETS) {
    for (const [k, b] of buckets) if (b.resetAt < now) buckets.delete(k)
    for (const k of buckets.keys()) {
      if (buckets.size < MAX_BUCKETS) break
      buckets.delete(k)
    }
  }
  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return
  }
  bucket.count += 1
  if (bucket.count > limit) {
    throw new HttpError(429, 'Too many requests. Please wait a moment and try again.', 'RATE_LIMITED')
  }
}
