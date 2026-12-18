// Courier status callbacks. Every call is checked, stored in the webhook/event
// log and applied once per event (record_courier_webhook); unmatched or failed
// events are retried by the database on a schedule.
//   POST /courier-webhook?courier=<courier id>       the URL shown under Couriers
//   POST /courier-webhook?provider=pathao|steadfast  any courier of that kind
// Pathao sends the webhook secret in X-PATHAO-Signature, Steadfast as a Bearer
// token. The secret is set under Couriers (Vault), or PATHAO_WEBHOOK_SECRET /
// STEADFAST_WEBHOOK_TOKEN for provider-wide URLs.
import { env } from '../_shared/env.ts'
import { type CourierEvent, normalizePathao, normalizeSteadfast, sameSecret } from '../_shared/courier/webhooks.ts'
import { dispatchNotificationsInBackground } from '../_shared/dispatch.ts'
import { handle, HttpError, json } from '../_shared/http.ts'
import { logEvent } from '../_shared/monitoring.ts'
import { adminClient, merchantFor, rpc } from '../_shared/supabase.ts'

const PROVIDERS = ['pathao', 'steadfast'] as const
type Provider = (typeof PROVIDERS)[number]

// Pathao's merchant panel checks for this header (and HTTP 202) before it starts sending events.
// The value is the fixed one Pathao's integration expects from every merchant webhook, not a
// secret of ours: it is only sent after X-PATHAO-Signature checks out, and events are
// authenticated by that signature alone. PATHAO_WEBHOOK_INTEGRATION_SECRET overrides it
// should Pathao change it.
const PATHAO_INTEGRATION_HEADER = 'X-Pathao-Merchant-Webhook-Integration-Secret'
const pathaoIntegrationSecret = () => env('PATHAO_WEBHOOK_INTEGRATION_SECRET') ?? 'f3992ecc-59da-4cbe-a049-a13da2018d51'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function reply(req: Request, provider: Provider, body: Record<string, unknown>): Response {
  return provider === 'pathao'
    ? json(req, body, 202, { [PATHAO_INTEGRATION_HEADER]: pathaoIntegrationSecret() })
    : json(req, { status: 'success', message: 'Webhook received', ...body })
}

export default (
  handle(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED')
    const url = new URL(req.url)
    const courierId = url.searchParams.get('courier')
    let provider = url.searchParams.get('provider') as Provider | null

    // A courier's own URL names the merchant through the courier.
    let courier: { id: string; name: string; provider: string } | null = null
    let merchantId: string | null = null
    if (courierId) {
      if (!UUID.test(courierId)) throw new HttpError(400, 'Unknown courier', 'UNKNOWN_COURIER')
      merchantId = await merchantFor('courier', courierId)
      const { data } = merchantId
        ? await adminClient(merchantId).from('couriers').select('id, name, provider').eq('id', courierId).eq('merchant_id', merchantId).maybeSingle()
        : { data: null }
      if (!data) throw new HttpError(404, 'Unknown courier', 'UNKNOWN_COURIER')
      courier = data
      provider ??= data.provider as Provider
    }
    if (!provider || !PROVIDERS.includes(provider)) {
      throw new HttpError(400, 'Say which courier sends this webhook (&provider=pathao or steadfast)', 'UNKNOWN_PROVIDER')
    }

    // A courier's own address takes only that courier's own secret (set under Couriers); the platform's secret
    // is for the shared address alone, so no store can learn one secret that reaches another store (#46).
    const expected = courier
      ? await rpc<string | null>(adminClient(merchantId), 'courier_webhook_secret_get', { p_courier_id: courier.id })
      : env(provider === 'pathao' ? 'PATHAO_WEBHOOK_SECRET' : 'STEADFAST_WEBHOOK_TOKEN')
    const given = provider === 'pathao'
      ? req.headers.get('x-pathao-signature')
      : (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
    if (!sameSecret(given, expected)) {
      void logEvent({
        level: 'WARN', category: 'WEBHOOK', source: 'courier-webhook',
        message: expected ? `Rejected a ${provider} webhook with a wrong secret` : `Rejected a ${provider} webhook: no webhook secret is set`,
        context: { courier: courier?.name ?? null }, merchantId,
      })
      throw new HttpError(401, 'Invalid webhook signature', 'UNAUTHORIZED')
    }

    const raw = await req.text()
    if (raw.length > 64 * 1024) throw new HttpError(413, 'Request is too large', 'PAYLOAD_TOO_LARGE')
    let body: Record<string, unknown>
    try {
      body = JSON.parse(raw || '{}')
    } catch {
      throw new HttpError(400, 'Request body must be valid JSON', 'INVALID_JSON')
    }
    // Pathao's "test webhook" button: acknowledge only.
    if (provider === 'pathao' && String(body.event ?? '') === 'webhook_integration') {
      return reply(req, provider, { received: true })
    }

    const event: CourierEvent = provider === 'pathao' ? await normalizePathao(body, raw) : await normalizeSteadfast(body, raw)
    // A provider-wide URL (platform secret) finds the merchant through the parcel.
    merchantId ??= await merchantFor('consignment', `${provider}:${event.consignment_id ?? ''}`)
    if (!merchantId) {
      void logEvent({
        level: 'WARN', category: 'WEBHOOK', source: 'courier-webhook', message: `A ${provider} event matched no parcel of any merchant`,
        context: { consignment_id: event.consignment_id, order: event.order_ref },
      })
      return reply(req, provider, { received: true, result: 'unmatched' })
    }
    const admin = adminClient(merchantId)
    // The shared address reaches only a store whose couriers of this kind have no secret of their own: a store that
    // set one gets its events at its own address, never through the shared one (#46).
    if (!courier && await hasOwnWebhookSecret(admin, provider)) {
      void logEvent({
        level: 'WARN', category: 'WEBHOOK', source: 'courier-webhook', merchantId,
        message: `Refused a ${provider} event on the shared address for a store that uses its own webhook address`,
        context: { consignment_id: event.consignment_id },
      })
      return reply(req, provider, { received: true, result: 'refused' })
    }
    // A database error propagates (HTTP 500) so the courier sends the event again.
    const result = await rpc<{ status: string; event_id: string; error?: string }>(admin, 'record_courier_webhook', {
      p_courier_id: courier?.id ?? null, p_provider: provider, p_event: event,
    })
    if (result.status === 'failed' || result.status === 'unmatched') {
      void logEvent({
        level: 'WARN', category: 'WEBHOOK', source: 'courier-webhook',
        message: result.status === 'failed' ? `A ${provider} event could not be applied; it will be retried` : `A ${provider} event matched no parcel yet`,
        context: { event_id: result.event_id, consignment_id: event.consignment_id, order: event.order_ref, error: result.error ?? null }, merchantId,
      })
    }
    // Out for delivery, delivered, returned… may have queued a customer SMS.
    if (result.status === 'processed') dispatchNotificationsInBackground(merchantId)
    return reply(req, provider, { received: true, result: result.status })
  })
)

/** Whether any of this store's couriers of the kind has a webhook secret of its own. */
async function hasOwnWebhookSecret(admin: ReturnType<typeof adminClient>, provider: Provider): Promise<boolean> {
  const { data } = await admin.from('couriers').select('id').eq('provider', provider)
  for (const c of (data ?? []) as Array<{ id: string }>) {
    const secret = await rpc<string | null>(admin, 'courier_webhook_secret_get', { p_courier_id: c.id }).catch(() => null)
    if (secret) return true
  }
  return false
}
