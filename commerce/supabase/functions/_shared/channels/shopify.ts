// Shopify Admin GraphQL API. Two ways in:
//   * OAuth with the store's own app (client ID + secret): staff approve on
//     Shopify, we get an offline access token;
//   * an Admin API access token from a custom app, plus its API secret (used to
//     check that webhooks really come from Shopify).
// Webhooks are signed with the app secret (X-Shopify-Hmac-Sha256); we check
// every one before reading it.
import { env } from '../env.ts'
import { pickPhone } from '../phone.ts'
import { type Check, ChannelError, clean, hmacBase64, hmacHex, money, type NormalizedOrder, safeEqual, type SeenFulfillment, touchFrom } from './common.ts'

type FetchFn = typeof fetch

export const SHOPIFY_API_VERSION = '2026-07'
/**
 * The app's Admin API access scopes (set the same list on the app version in
 * Shopify's Dev Dashboard):
 *   read/write_orders              import orders, read fulfilments, optional mark-paid / cancel
 *   read/write_draft_orders        send orders taken here (phone, Messenger) to Shopify
 *   read/write_products            import the catalog, publish products
 *   read/write_inventory           read and set quantities (+ inventory webhook)
 *   read/write_locations           choose the location to keep in step
 *   read/write_merchant_managed_fulfillment_orders   fulfil with tracking when shipped
 *   read/write_fulfillments        mark the fulfilment Delivered when the courier delivered it
 *   read/write_returns             see returns made in Shopify, record ours there
 * Customer details come with the order (protected customer data), so
 * read_customers is not needed.
 */
export const SHOPIFY_SCOPES = [
  'read_orders', 'write_orders', 'read_draft_orders', 'write_draft_orders', 'read_products', 'write_products',
  'read_inventory', 'write_inventory', 'read_locations', 'write_locations',
  'read_merchant_managed_fulfillment_orders', 'write_merchant_managed_fulfillment_orders', 'read_fulfillments', 'write_fulfillments',
  'read_returns', 'write_returns',
]
/** Needed for importing orders; the connection fails without them. */
export const SHOPIFY_TOPICS = ['ORDERS_CREATE', 'ORDERS_CANCELLED', 'ORDERS_UPDATED', 'APP_UNINSTALLED'] as const
/** Nice to have (faster fulfilment / stock / product news); a store that refuses them still works through orders/updated and the hourly check. */
export const SHOPIFY_OPTIONAL_TOPICS = [
  'FULFILLMENTS_CREATE', 'FULFILLMENTS_UPDATE', 'INVENTORY_LEVELS_UPDATE', 'INVENTORY_ITEMS_UPDATE', 'PRODUCTS_CREATE', 'PRODUCTS_UPDATE', 'PRODUCTS_DELETE',
] as const

/** "mystore", "mystore.myshopify.com" or the admin URL → "mystore.myshopify.com" (or null if it isn't one). */
export function shopDomain(input: string): string | null {
  let v = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  const admin = /^admin\.shopify\.com$/.test(v) ? /\/store\/([a-z0-9][a-z0-9-]*)/.exec(input.toLowerCase())?.[1] : null
  if (admin) v = admin
  if (/^[a-z0-9][a-z0-9-]*$/.test(v)) v = `${v}.myshopify.com`
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(v) ? v : null
}

export function shopifyAuthUrl(shop: string, clientId: string, state: string, redirectUri: string, scopes: string[] = SHOPIFY_SCOPES): string {
  const q = new URLSearchParams({ client_id: clientId, scope: scopes.join(','), redirect_uri: redirectUri, state })
  return `https://${shop}/admin/oauth/authorize?${q.toString()}`
}

/** The callback's hmac: every other query parameter, sorted, signed with the app secret. */
export async function verifyShopifyCallback(params: URLSearchParams, secret: string): Promise<boolean> {
  const given = params.get('hmac') ?? ''
  const message = [...params.entries()].filter(([k]) => k !== 'hmac' && k !== 'signature')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&')
  return given.length > 0 && safeEqual(await hmacHex(secret, message), given)
}

export async function verifyShopifyWebhook(rawBody: string, header: string | null, secret: string): Promise<boolean> {
  return !!header && safeEqual(await hmacBase64(secret, rawBody), header)
}

export async function exchangeShopifyCode(shop: string, clientId: string, clientSecret: string, code: string, fetchFn: FetchFn = fetch) {
  let res: Response
  try {
    res = await fetchFn(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }), signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new ChannelError('Could not reach Shopify to finish connecting')
  }
  const body = (await res.json().catch(() => null)) as { access_token?: string; scope?: string; error_description?: string } | null
  if (!res.ok || !body?.access_token) throw new ChannelError(`Shopify did not give an access token${body?.error_description ? `: ${body.error_description}` : ` (HTTP ${res.status})`}`, res.status)
  return { accessToken: body.access_token, scopes: (body.scope ?? '').split(',').filter(Boolean) }
}

/**
 * Client credentials grant (Dev Dashboard apps installed on a store in the same
 * organization): no redirect at all. The token lasts 24 hours and is fetched
 * again before it runs out.
 */
export async function shopifyClientToken(shop: string, clientId: string, clientSecret: string, fetchFn: FetchFn = fetch) {
  let res: Response
  try {
    res = await fetchFn(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }).toString(),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new ChannelError(`Could not reach ${shop}`)
  }
  const body = (await res.json().catch(() => null)) as { access_token?: string; scope?: string; expires_in?: number; error?: string; error_description?: string } | null
  if (!res.ok || !body?.access_token) {
    const why = `${body?.error ?? ''} ${body?.error_description ?? ''}`.trim()
    const hint = /not.?installed|installation/i.test(why)
      ? 'Install the app on this store first (Dev Dashboard → your app → Install app), then try again.'
      // Shopify's "Missing or invalid client secret": the secret is not the one of this Client ID.
      : /client.?secret/i.test(why)
        ? 'The Client secret is not the one of this Client ID. In the Dev Dashboard open the same app → Settings and copy both again: the Client ID and its Client secret (if the secret was rotated, only the new one works).'
      : /client|credential|secret|invalid/i.test(why) || res.status === 400 || res.status === 401
        ? 'Check the Client ID and Client secret (Dev Dashboard → your app → Settings). The app must belong to the same organization as the store.'
        : `HTTP ${res.status}`
    throw new ChannelError(`Shopify did not give an access token${why ? ` (${why})` : ''}. ${hint}`, res.status === 401 ? 401 : 400, 'TOKEN_REFUSED')
  }
  return {
    accessToken: body.access_token,
    scopes: (body.scope ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    expiresAt: new Date(Date.now() + Math.max((body.expires_in ?? 86_399) - 60, 300) * 1000).toISOString(),
  }
}

interface GqlError { message: string; path?: Array<string | number>; extensions?: { code?: string } }

const ORDER_FIELDS = `
  id legacyResourceId name createdAt cancelledAt test email phone note displayFinancialStatus paymentGatewayNames
  currentTotalPriceSet { shopMoney { amount currencyCode } }
  currentTotalTaxSet { shopMoney { amount } } taxesIncluded
  totalShippingPriceSet { shopMoney { amount } }
  totalDiscountsSet { shopMoney { amount } }
  totalOutstandingSet { shopMoney { amount } }
  shippingAddress { name firstName lastName phone address1 address2 city province zip }
  billingAddress { name phone address1 address2 city province zip }
  lineItems(first: 100) { nodes {
    title variantTitle quantity currentQuantity sku
    originalUnitPriceSet { shopMoney { amount } }
    image { url }
    variant { legacyResourceId sku product { legacyResourceId } }
  } }
  customerJourneySummary {
    firstVisit { landingPage referrerUrl occurredAt }
    lastVisit { landingPage referrerUrl occurredAt }
  }
  displayFulfillmentStatus
  fulfillments(first: 10) { id status displayStatus createdAt trackingInfo(first: 3) { company number url } }`

export class ShopifyClient {
  constructor(readonly shop: string, private readonly token: string, private readonly fetchFn: FetchFn = fetch) {}

  private endpoint() {
    const base = env('SHOPIFY_API_BASE')?.replace(/\/+$/, '') ?? `https://${this.shop}`
    return `${base}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`
  }

  /** Raw call: data plus GraphQL errors (some errors only hide part of the data). */
  async raw<T>(query: string, variables: Record<string, unknown> = {}, attempt = 0): Promise<{ data: T | null; errors: GqlError[] }> {
    let res: Response
    try {
      res = await this.fetchFn(this.endpoint(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Shopify-Access-Token': this.token },
        body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30_000),
      })
    } catch (error) {
      throw new ChannelError((error as Error).name === 'TimeoutError' ? 'Shopify did not answer in time' : `Could not reach ${this.shop}`)
    }
    if (res.status === 401 || res.status === 403) throw new ChannelError('Shopify rejected the access token. Connect the store again.', res.status, 'UNAUTHORIZED')
    if (res.status === 404) throw new ChannelError(`${this.shop} was not found on Shopify`, 404, 'NOT_FOUND')
    if (res.status === 402) throw new ChannelError('This Shopify store is frozen (unpaid plan)', 402, 'FROZEN')
    if (res.status === 429 && attempt < 4) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt))
      return this.raw<T>(query, variables, attempt + 1)
    }
    if (res.status === 429) throw new ChannelError('Shopify is rate limiting; try again in a minute', 429, 'RATE_LIMITED')
    const body = (await res.json().catch(() => null)) as { data?: T; errors?: GqlError[] | string } | null
    if (!body) throw new ChannelError(`Shopify answered HTTP ${res.status} without a body`, res.status)
    const errors = typeof body.errors === 'string' ? [{ message: body.errors }] : body.errors ?? []
    // Query budget used up for the moment: wait and ask again (a few times).
    if (errors.some((e) => e.extensions?.code === 'THROTTLED') && attempt < 4) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt))
      return this.raw<T>(query, variables, attempt + 1)
    }
    if (errors.some((e) => e.extensions?.code === 'MAX_COST_EXCEEDED')) throw new ChannelError(`Shopify: query too large (${errors[0].message})`, 400, 'USER_ERROR')
    return { data: body.data ?? null, errors }
  }

  async gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const { data, errors } = await this.raw<T>(query, variables)
    if (errors.length && !data) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ')}`)
    if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) throw new ChannelError(`Shopify: ${errors[0].message}`, 403, 'ACCESS_DENIED')
    return data as T
  }

  async shop_(): Promise<{ name: string; currency: string; scopes: string[] }> {
    const d = await this.gql<{ shop: { name: string; currencyCode: string }; currentAppInstallation: { accessScopes: Array<{ handle: string }> } }>(
      '{ shop { name currencyCode } currentAppInstallation { accessScopes { handle } } }')
    return { name: d.shop.name, currency: d.shop.currencyCode, scopes: d.currentAppInstallation.accessScopes.map((s) => s.handle) }
  }

  async order(gid: string): Promise<NormalizedOrder | null> {
    const id = gid.startsWith('gid://') ? gid : `gid://shopify/Order/${gid}`
    const { data, errors } = await this.raw<{ order: ShopifyOrder | null }>(`query($id: ID!) { order(id: $id) { ${ORDER_FIELDS} } }`, { id })
    if (!data?.order) {
      if (errors.length) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ')}`)
      return null
    }
    return normalizeShopifyOrder(data.order)
  }

  /** Orders created since a date (newest first), up to `max`. */
  async ordersSince(sinceIso: string, max = 250): Promise<NormalizedOrder[]> {
    const out: NormalizedOrder[] = []
    let after: string | null = null
    while (out.length < max) {
      const d: { orders: { nodes: ShopifyOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await this.gql(
        `query($q: String!, $after: String) { orders(first: 50, after: $after, sortKey: CREATED_AT, reverse: true, query: $q) {
          pageInfo { hasNextPage endCursor } nodes { ${ORDER_FIELDS} } } }`,
        { q: `created_at:>=${sinceIso}`, after })
      out.push(...d.orders.nodes.map(normalizeShopifyOrder))
      if (!d.orders.pageInfo.hasNextPage) break
      after = d.orders.pageInfo.endCursor
    }
    return out.slice(0, max)
  }

  async webhooks(): Promise<Array<{ id: string; topic: string; url: string | null }>> {
    // Newer API versions call the address `uri`; older ones `endpoint.callbackUrl`.
    const modern = await this.raw<{ webhookSubscriptions: { nodes: Array<{ id: string; topic: string; uri?: string }> } }>(
      '{ webhookSubscriptions(first: 100) { nodes { id topic uri } } }')
    if (modern.data?.webhookSubscriptions && !modern.errors.length) {
      return modern.data.webhookSubscriptions.nodes.map((n) => ({ id: n.id, topic: n.topic, url: n.uri ?? null }))
    }
    const legacy = await this.gql<{ webhookSubscriptions: { nodes: Array<{ id: string; topic: string; endpoint?: { callbackUrl?: string } }> } }>(
      '{ webhookSubscriptions(first: 100) { nodes { id topic endpoint { __typename ... on WebhookHttpEndpoint { callbackUrl } } } } }')
    return legacy.webhookSubscriptions.nodes.map((n) => ({ id: n.id, topic: n.topic, url: n.endpoint?.callbackUrl ?? null }))
  }

  /** Our webhooks pointing at `url`; existing ones are reused. */
  async ensureWebhooks(url: string): Promise<Array<{ id: string; topic: string }>> {
    const existing = (await this.webhooks()).filter((w) => w.url === url)
    const out: Array<{ id: string; topic: string }> = []
    for (const topic of [...SHOPIFY_TOPICS, ...SHOPIFY_OPTIONAL_TOPICS]) {
      const have = existing.find((w) => w.topic === topic)
      if (have) { out.push({ id: have.id, topic }); continue }
      try {
        out.push({ id: await this.createWebhook(topic, url), topic })
      } catch (error) {
        if ((SHOPIFY_TOPICS as readonly string[]).includes(topic)) throw error
        // Optional: a store without that permission still works.
      }
    }
    return out
  }

  // --- fulfilment ------------------------------------------------------------------------

  /** Fulfilment orders (what can still be fulfilled) and fulfilments made so far. */
  async fulfillmentState(orderId: string): Promise<FulfillmentState> {
    const id = orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`
    type R = { order: {
      id: string; email: string | null; displayFulfillmentStatus: string | null
      fulfillmentOrders: { nodes: Array<{ id: string; status: string; lineItems: { nodes: Array<{ id: string; remainingQuantity: number; lineItem: { sku: string | null; variant: { legacyResourceId: string } | null } }> } }> }
      fulfillments: ShopifyFulfillment[]
    } | null }
    const d = await this.gql<R>(`query($id: ID!) { order(id: $id) {
      id email displayFulfillmentStatus
      fulfillmentOrders(first: 20) { nodes { id status lineItems(first: 100) { nodes { id remainingQuantity lineItem { sku variant { legacyResourceId } } } } } }
      fulfillments(first: 20) { id status displayStatus createdAt trackingInfo(first: 3) { company number url } }
    } }`, { id })
    if (!d.order) throw new ChannelError('This order no longer exists in Shopify', 404, 'NOT_FOUND')
    const all = d.order.displayFulfillmentStatus === 'FULFILLED'
    return {
      email: d.order.email,
      fulfillmentOrders: d.order.fulfillmentOrders.nodes.map((fo) => ({
        id: fo.id, status: fo.status,
        lines: fo.lineItems.nodes.map((l) => ({ id: l.id, remaining: l.remainingQuantity, variant: l.lineItem.variant?.legacyResourceId ?? null, sku: l.lineItem.sku })),
      })),
      fulfillments: d.order.fulfillments.map((f) => seenFulfillment(f, all)),
    }
  }

  /** Creates the fulfilment. Throws on any user error; returns Shopify's record. */
  async createFulfillment(input: {
    groups: FulfillmentGroup[]; notifyCustomer: boolean; tracking: { company: string | null; number: string | null; url: string | null } | null
  }): Promise<SeenFulfillment> {
    const fulfillment: Record<string, unknown> = {
      lineItemsByFulfillmentOrder: input.groups.map((g) => ({
        fulfillmentOrderId: g.fulfillmentOrderId,
        fulfillmentOrderLineItems: g.lines.map((l) => ({ id: l.id, quantity: l.quantity })),
      })),
      notifyCustomer: input.notifyCustomer,
    }
    if (input.tracking?.number) {
      fulfillment.trackingInfo = { company: input.tracking.company ?? undefined, number: input.tracking.number, ...(input.tracking.url ? { url: input.tracking.url } : {}) }
    }
    type R = { fulfillmentCreate: { fulfillment: ShopifyFulfillment | null; userErrors: Array<{ field: string[] | null; message: string }> } | null }
    const { data, errors } = await this.raw<R>(`mutation($f: FulfillmentInput!) { fulfillmentCreate(fulfillment: $f) {
      fulfillment { id status displayStatus createdAt trackingInfo(first: 3) { company number url } }
      userErrors { field message } } }`, { f: fulfillment })
    if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) {
      throw new ChannelError('Shopify refused: the app needs the fulfilment permissions (write_merchant_managed_fulfillment_orders). Update the app scopes and connect again.', 403, 'ACCESS_DENIED')
    }
    const res = data?.fulfillmentCreate
    if (!res) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
    if (!res.fulfillment) throw new ChannelError(`Shopify would not fulfil: ${res.userErrors.map((e) => e.message).join('; ')}`, 422, 'USER_ERROR')
    return seenFulfillment(res.fulfillment, false)
  }

  /**
   * Adds a delivery event to a fulfilment (DELIVERED, ATTEMPTED_DELIVERY,
   * FAILURE …). An event with that status that is already there is returned
   * instead of adding a second one.
   */
  async markEvent(fulfillmentId: string, status: string, happenedAt: string | null): Promise<{ id: string; existing: boolean }> {
    type Q = { fulfillment: { id: string; displayStatus: string | null; events: { nodes: Array<{ id: string; status: string }> } } | null }
    const seen = await this.raw<Q>(`query($id: ID!) { fulfillment(id: $id) { id displayStatus events(first: 50) { nodes { id status } } } }`, { id: fulfillmentId })
    if (seen.data && !seen.data.fulfillment && !seen.errors.length) throw new ChannelError('This fulfilment no longer exists in Shopify', 404, 'NOT_FOUND')
    const done = seen.data?.fulfillment?.events.nodes.find((e) => e.status === status)
    if (done) return { id: done.id, existing: true }
    type R = { fulfillmentEventCreate: { fulfillmentEvent: { id: string; status: string } | null; userErrors: Array<{ field: string[] | null; message: string }> } | null }
    const { data, errors } = await this.raw<R>(`mutation($e: FulfillmentEventInput!) { fulfillmentEventCreate(fulfillmentEvent: $e) {
      fulfillmentEvent { id status } userErrors { field message } } }`,
    { e: { fulfillmentId, status, ...(happenedAt ? { happenedAt } : {}) } })
    if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) {
      throw new ChannelError('Shopify refused: the app needs the write_fulfillments permission to send delivery updates. Add it to the app scopes and connect again.', 403, 'ACCESS_DENIED')
    }
    const res = data?.fulfillmentEventCreate
    if (!res) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
    if (!res.fulfillmentEvent) throw new ChannelError(`Shopify would not add the ${status.toLowerCase().replace(/_/g, ' ')} update: ${res.userErrors.map((e) => e.message).join('; ')}`, 422, 'USER_ERROR')
    return { id: res.fulfillmentEvent.id, existing: false }
  }

  /** "Delivered" on a fulfilment (the order then shows Delivered in Shopify). */
  markDelivered(fulfillmentId: string, happenedAt: string | null) {
    return this.markEvent(fulfillmentId, 'DELIVERED', happenedAt)
  }

  /** What Shopify has for an order now: cancelled, paid, tags, fulfilled. */
  async orderState(orderId: string): Promise<{ cancelled: boolean; financialStatus: string | null; tags: string[]; fulfilled: boolean }> {
    const id = orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`
    const d = await this.gql<{ order: { cancelledAt: string | null; displayFinancialStatus: string | null; tags: string[]; fulfillments: Array<{ status: string | null }> } | null }>(
      `query($id: ID!) { order(id: $id) { cancelledAt displayFinancialStatus tags fulfillments(first: 10) { status } } }`, { id })
    if (!d.order) throw new ChannelError('This order no longer exists in Shopify', 404, 'NOT_FOUND')
    return {
      cancelled: !!d.order.cancelledAt, financialStatus: d.order.displayFinancialStatus, tags: d.order.tags ?? [],
      fulfilled: d.order.fulfillments.some((f) => f.status !== 'CANCELLED' && f.status !== 'ERROR' && f.status !== 'FAILURE'),
    }
  }

  /** Adds / removes order tags (used for the "Fullfilio: …" tag). */
  async updateTags(orderId: string, add: string[], remove: string[]): Promise<void> {
    const id = orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`
    for (const [op, tags] of [['tagsRemove', remove], ['tagsAdd', add]] as const) {
      if (!tags.length) continue
      type R = Record<string, { userErrors: Array<{ message: string }> } | null>
      const { data, errors } = await this.raw<R>(`mutation($id: ID!, $tags: [String!]!) { ${op}(id: $id, tags: $tags) { userErrors { message } } }`, { id, tags })
      if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) throw new ChannelError('Shopify refused: the app needs write_orders to tag orders.', 403, 'ACCESS_DENIED')
      const res = data?.[op]
      if (!res) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
      if (res.userErrors.length) throw new ChannelError(`Shopify would not update the tags: ${res.userErrors.map((e) => e.message).join('; ')}`, 422, 'USER_ERROR')
    }
  }

  /**
   * The customer journey with Shopify's own UTM fields and marketing event.
   * Asked separately so a problem here never stops an order from importing.
   */
  async orderJourney(orderId: string): Promise<{ ready: boolean; first: Visit | null; last: Visit | null } | null> {
    const id = orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`
    const visit = 'landingPage referrerUrl occurredAt source sourceType utmParameters { source medium campaign content term } marketingEvent { type }'
    type R = { order: { customerJourneySummary: { ready: boolean; firstVisit: Visit | null; lastVisit: Visit | null } | null } | null }
    try {
      const { data, errors } = await this.raw<R>(`query($id: ID!) { order(id: $id) { customerJourneySummary { ready firstVisit { ${visit} } lastVisit { ${visit} } } } }`, { id })
      if (errors.length || !data?.order) return null
      const j = data.order.customerJourneySummary
      return j ? { ready: j.ready, first: j.firstVisit, last: j.lastVisit } : { ready: false, first: null, last: null }
    } catch {
      return null
    }
  }

  // --- order actions (only ever on a staff click) ----------------------------------------

  /** Marks the order paid on Shopify (e.g. cash collected on delivery). Returns Shopify's financial status. */
  async markPaid(orderId: string): Promise<string> {
    const id = orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`
    type R = { orderMarkAsPaid: { order: { displayFinancialStatus: string } | null; userErrors: Array<{ message: string }> } | null }
    const { data, errors } = await this.raw<R>(`mutation($input: OrderMarkAsPaidInput!) { orderMarkAsPaid(input: $input) {
      order { displayFinancialStatus } userErrors { message } } }`, { input: { id } })
    if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) throw new ChannelError('Shopify refused: the app needs write_orders.', 403, 'ACCESS_DENIED')
    const res = data?.orderMarkAsPaid
    if (!res) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
    if (!res.order) throw new ChannelError(`Shopify would not mark it paid: ${res.userErrors.map((e) => e.message).join('; ')}`, 422, 'USER_ERROR')
    return res.order.displayFinancialStatus
  }

  /**
   * Cancels the order on Shopify without refunding or restocking there: stock
   * comes back through this app's own cancel and the stock sync, so it is
   * never counted twice. Shopify finishes the cancel in the background and,
   * with notifyCustomer, sends the customer its order cancelled e-mail.
   */
  async cancelOrder(orderId: string, staffNote: string | null, restock = false, notifyCustomer = false): Promise<string> {
    const id = orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`
    type R = { orderCancel: { job: { id: string } | null; orderCancelUserErrors: Array<{ message: string; code: string | null }> } | null }
    const { data, errors } = await this.raw<R>(`mutation($id: ID!, $note: String, $restock: Boolean!, $notify: Boolean!) { orderCancel(orderId: $id, reason: OTHER, restock: $restock,
      refundMethod: { originalPaymentMethodsRefund: false }, notifyCustomer: $notify, staffNote: $note) {
      job { id } orderCancelUserErrors { message code } } }`, { id, note: staffNote?.slice(0, 255) ?? null, restock, notify: notifyCustomer })
    if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) throw new ChannelError('Shopify refused: the app needs write_orders.', 403, 'ACCESS_DENIED')
    const res = data?.orderCancel
    if (!res) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
    if (!res.job) throw new ChannelError(`Shopify would not cancel: ${res.orderCancelUserErrors.map((e) => e.message).join('; ')}`, 422, 'USER_ERROR')
    return res.job.id
  }

  // --- returned items (a partly delivered order) -------------------------------------------

  /**
   * The order's lines and, when the app may make Shopify returns (read/write_returns), what can still be
   * returned and the returns this app opened but did not finish. Without that permission `returnable` is null
   * and the items are recorded as a refund of nothing instead.
   */
  async returnState(orderId: string): Promise<ReturnState> {
    const id = orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`
    type L = { id: string; quantity: number; currentQuantity: number; refundableQuantity: number; variant: { legacyResourceId: string } | null }
    const d = await this.gql<{ order: { lineItems: { nodes: L[] }; fulfillments: Array<{ status: string; location: { id: string } | null }> } | null }>(
      `query($id: ID!) { order(id: $id) {
        lineItems(first: 100) { nodes { id quantity currentQuantity refundableQuantity variant { legacyResourceId } } }
        fulfillments(first: 20) { status location { id } } } }`, { id })
    if (!d.order) throw new ChannelError('This order no longer exists in Shopify', 404, 'NOT_FOUND')
    const state: ReturnState = {
      lines: d.order.lineItems.nodes.map((l) => ({ id: l.id, variant: l.variant?.legacyResourceId ? String(l.variant.legacyResourceId) : null,
        quantity: l.quantity, current: l.currentQuantity, refundable: l.refundableQuantity })),
      returnable: null, open: [],
      location_id: d.order.fulfillments.find((f) => f.status === 'SUCCESS' && f.location)?.location?.id ?? null,
    }
    type RR = {
      returnableFulfillments: { nodes: Array<{ returnableFulfillmentLineItems: { nodes: Array<{ quantity: number; fulfillmentLineItem: { id: string; lineItem: { id: string } } }> } }> } | null
      order: { returns: { nodes: ReturnNode[] } } | null
    }
    const r = await this.raw<RR>(`query($id: ID!) {
      returnableFulfillments(orderId: $id, first: 20) { nodes { returnableFulfillmentLineItems(first: 100) { nodes { quantity fulfillmentLineItem { id lineItem { id } } } } } }
      order(id: $id) { returns(first: 20) { nodes { ${RETURN_FIELDS} } } } }`, { id })
    if (r.errors.some((e) => e.extensions?.code === 'ACCESS_DENIED') || !r.data?.returnableFulfillments || !r.data.order) return state
    state.returnable = r.data.returnableFulfillments.nodes.flatMap((f) => f.returnableFulfillmentLineItems.nodes
      .filter((x) => x.quantity > 0).map((x) => ({ id: x.fulfillmentLineItem.id, line_id: x.fulfillmentLineItem.lineItem.id, quantity: x.quantity })))
    state.open = r.data.order.returns.nodes.filter((x) => x.status === 'OPEN').map(openReturn)
      .filter((x) => x.mine && x.lines.some((l) => l.unprocessed > 0))
    return state
  }

  /** Opens a return for these fulfilment line items (marked as this app's, so a stopped run can finish it). */
  async createReturn(orderId: string, lines: Array<{ fulfillment_line_id: string; quantity: number }>, note: string): Promise<OpenReturn> {
    const id = orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`
    type R = { returnCreate: { return: ReturnNode | null; userErrors: Array<{ message: string }> } | null }
    const { data, errors } = await this.raw<R>(`mutation($input: ReturnInput!) { returnCreate(returnInput: $input) {
      return { ${RETURN_FIELDS} } userErrors { field message } } }`, {
      input: { orderId: id, returnLineItems: lines.map((l) => ({ fulfillmentLineItemId: l.fulfillment_line_id, quantity: l.quantity, returnReasonNote: `${RETURN_MARK} ${note}`.slice(0, 255) })) },
    })
    if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) throw new ChannelError('Shopify refused: the app needs write_returns.', 403, 'ACCESS_DENIED')
    const res = data?.returnCreate
    if (!res) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
    if (!res.return) throw new ChannelError(`Shopify would not open the return: ${res.userErrors.map((e) => e.message).join('; ')}`, 422, 'USER_ERROR')
    return openReturn({ ...res.return, status: 'OPEN' })
  }

  /**
   * Finishes a return: each item put back in Shopify's stock (RESTOCKED, at the location) or not
   * (NOT_RESTOCKED). No money is refunded and the customer is not e-mailed.
   */
  async processReturn(returnId: string, lines: Array<{ id: string; rfo_line_id: string; quantity: number; restock: number }>, locationId: string | null): Promise<void> {
    type R = { returnProcess: { return: { id: string } | null; userErrors: Array<{ message: string }> } | null }
    const returnLineItems = lines.map((l) => ({
      id: l.id, quantity: l.quantity,
      dispositions: [
        ...(l.restock > 0 ? [{ reverseFulfillmentOrderLineItemId: l.rfo_line_id, quantity: l.restock, dispositionType: 'RESTOCKED', locationId }] : []),
        ...(l.quantity - l.restock > 0 ? [{ reverseFulfillmentOrderLineItemId: l.rfo_line_id, quantity: l.quantity - l.restock, dispositionType: 'NOT_RESTOCKED' }] : []),
      ],
    }))
    const { data, errors } = await this.raw<R>(`mutation($input: ReturnProcessInput!) { returnProcess(input: $input) {
      return { id } userErrors { field message } } }`, { input: { returnId, returnLineItems, notifyCustomer: false } })
    if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) throw new ChannelError('Shopify refused: the app needs write_returns.', 403, 'ACCESS_DENIED')
    const res = data?.returnProcess
    if (!res) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
    if (!res.return) throw new ChannelError(`Shopify would not finish the return: ${res.userErrors.map((e) => e.message).join('; ')}`, 422, 'USER_ERROR')
  }

  /**
   * Takes items off the order as a refund of nothing (no money moves, no e-mail), restocked in Shopify or not:
   * how returned items are recorded when the app may not make Shopify returns.
   */
  async refundItems(orderId: string, lines: Array<{ line_id: string; quantity: number; restock: boolean }>, locationId: string | null, note: string): Promise<string> {
    const id = orderId.startsWith('gid://') ? orderId : `gid://shopify/Order/${orderId}`
    type R = { refundCreate: { refund: { id: string } | null; userErrors: Array<{ message: string }> } | null }
    const { data, errors } = await this.raw<R>(`mutation($input: RefundInput!) { refundCreate(input: $input) {
      refund { id } userErrors { field message } } }`, {
      input: { orderId: id, note: `${RETURN_MARK} ${note}`.slice(0, 255), notify: false,
        refundLineItems: lines.map((l) => l.restock && locationId
          ? { lineItemId: l.line_id, quantity: l.quantity, restockType: 'RETURN', locationId }
          : { lineItemId: l.line_id, quantity: l.quantity, restockType: 'NO_RESTOCK' }) },
    })
    if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) throw new ChannelError('Shopify refused: the app needs write_orders.', 403, 'ACCESS_DENIED')
    const res = data?.refundCreate
    if (!res) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
    if (!res.refund) throw new ChannelError(`Shopify would not take the items off the order: ${res.userErrors.map((e) => e.message).join('; ')}`, 422, 'USER_ERROR')
    return res.refund.id
  }

  // --- inventory --------------------------------------------------------------------------

  async locations(): Promise<Array<{ id: string; name: string; active: boolean }>> {
    const d = await this.gql<{ locations: { nodes: Array<{ id: string; name: string; isActive: boolean }> } }>(
      '{ locations(first: 50) { nodes { id name isActive } } }')
    return d.locations.nodes.map((l) => ({ id: l.id, name: l.name, active: l.isActive }))
  }

  /**
   * Every variant with its inventory item, cost, weight and per-location
   * quantities (up to `max`), plus each product's images. Pages are kept small
   * so a query stays well under Shopify's cost limit of 1000 points.
   */
  async catalog(max = 5000): Promise<CatalogItem[]> {
    const out: CatalogItem[] = []
    let after: string | null = null
    while (out.length < max) {
      type R = { productVariants: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyVariantNode[] } }
      const d: R = await this.gql<R>(`query($after: String) { productVariants(first: 30, after: $after) {
        pageInfo { hasNextPage endCursor } nodes { ${VARIANT_FIELDS} product { ${PRODUCT_FIELDS} } } } }`, { after })
      for (const v of d.productVariants.nodes) out.push(catalogItem(v, v.product))
      if (!d.productVariants.pageInfo.hasNextPage) break
      after = d.productVariants.pageInfo.endCursor
    }
    // Images per product (a separate, cheap query).
    const images = new Map<string, string[]>()
    let pafter: string | null = null
    for (let page = 0; page < 400; page++) {
      type P = { products: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Array<{ legacyResourceId: string; media: { nodes: MediaNode[] } }> } }
      const d: P = await this.gql<P>(`query($after: String) { products(first: 40, after: $after) {
        pageInfo { hasNextPage endCursor } nodes { legacyResourceId media(first: 8) { nodes { preview { image { url } } } } } } }`, { after: pafter })
      for (const p of d.products.nodes) images.set(String(p.legacyResourceId), mediaUrls(p.media.nodes))
      if (!d.products.pageInfo.hasNextPage) break
      pafter = d.products.pageInfo.endCursor
    }
    for (const item of out) {
      const urls = images.get(item.external_product_id)
      if (urls?.length) { item.images = urls; item.image_url = urls[0] }
    }
    return out.slice(0, max)
  }

  /** One product's variants (products/create and products/update webhooks); [] when it no longer exists. */
  async product(productId: string): Promise<CatalogItem[]> {
    const id = productId.startsWith('gid://') ? productId : `gid://shopify/Product/${productId}`
    const out: CatalogItem[] = []
    let after: string | null = null
    for (let page = 0; page < 20; page++) {
      type R = { product: (ShopifyProductNode & { media: { nodes: MediaNode[] }; variants: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyVariantNode[] } }) | null }
      const d: R = await this.gql<R>(`query($id: ID!, $after: String) { product(id: $id) { ${PRODUCT_FIELDS}
        media(first: 8) { nodes { preview { image { url } } } }
        variants(first: 30, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${VARIANT_FIELDS} } } } }`, { id, after })
      if (!d.product) return []
      const urls = mediaUrls(d.product.media.nodes)
      for (const v of d.product.variants.nodes) {
        const item = catalogItem(v, d.product)
        if (urls.length) { item.images = urls; item.image_url = urls[0] }
        out.push(item)
      }
      if (!d.product.variants.pageInfo.hasNextPage) break
      after = d.product.variants.pageInfo.endCursor
    }
    return out
  }

  /** Available quantity of one item at one location (null when not stocked there). */
  async available(inventoryItemId: string, locationId: string): Promise<number | null> {
    const d = await this.gql<{ inventoryItem: { inventoryLevel: { quantities: Array<{ name: string; quantity: number }> } | null } | null }>(
      `query($id: ID!, $loc: ID!) { inventoryItem(id: $id) { inventoryLevel(locationId: $loc) { quantities(names: ["available"]) { name quantity } } } }`,
      { id: inventoryItemId, loc: locationId })
    if (!d.inventoryItem) throw new ChannelError('This inventory item no longer exists in Shopify', 404, 'NOT_FOUND')
    return d.inventoryItem.inventoryLevel?.quantities.find((q) => q.name === 'available')?.quantity ?? null
  }

  /**
   * Sets the available quantity, only if Shopify still has `from` (compare-and-set).
   * The idempotency key makes a retried request apply once.
   */
  async setAvailable(inventoryItemId: string, locationId: string, quantity: number, from: number | null, key: string): Promise<void> {
    type R = { inventorySetQuantities: { inventoryAdjustmentGroup: { id: string } | null; userErrors: Array<{ field: string[] | null; message: string; code: string | null }> } | null }
    const { data, errors } = await this.raw<R>(`mutation($input: InventorySetQuantitiesInput!, $key: String!) {
      inventorySetQuantities(input: $input) @idempotent(key: $key) { inventoryAdjustmentGroup { id } userErrors { field message code } } }`, {
      key,
      input: { name: 'available', reason: 'correction', quantities: [{ inventoryItemId, locationId, quantity, changeFromQuantity: from }] },
    })
    if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) {
      throw new ChannelError('Shopify refused: the app needs write_inventory. Update the app scopes and connect again.', 403, 'ACCESS_DENIED')
    }
    const res = data?.inventorySetQuantities
    if (!res) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
    if (res.userErrors.length) {
      const stale = res.userErrors.some((e) => /CHANGE_FROM|COMPARE|stale|does not match/i.test(`${e.code} ${e.message}`))
      throw new ChannelError(`Shopify would not set the quantity: ${res.userErrors.map((e) => e.message).join('; ')}`, 409, stale ? 'STALE' : 'USER_ERROR')
    }
  }

  /**
   * Sets one variant's price and compare-at price (none: cleared). Needs write_products. Returns what Shopify kept.
   */
  async setPrice(target: { productId: string; variantId: string }, price: string, compareAt: string | null): Promise<{ price: string | null; compareAt: string | null }> {
    const productId = target.productId.startsWith('gid://') ? target.productId : `gid://shopify/Product/${target.productId}`
    const variantId = target.variantId.startsWith('gid://') ? target.variantId : `gid://shopify/ProductVariant/${target.variantId}`
    type R = { productVariantsBulkUpdate: { productVariants: Array<{ id: string; price: string | null; compareAtPrice: string | null }> | null
      userErrors: Array<{ field: string[] | null; message: string }> } | null }
    const { data, errors } = await this.raw<R>(`mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) { productVariants { id price compareAtPrice } userErrors { field message } } }`,
    { productId, variants: [{ id: variantId, price, compareAtPrice: compareAt }] })
    if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) {
      throw new ChannelError('Shopify refused: the app needs write_products to change prices. Update the app scopes and connect again.', 403, 'ACCESS_DENIED')
    }
    const res = data?.productVariantsBulkUpdate
    if (!res) throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
    if (res.userErrors.length) {
      const gone = res.userErrors.some((e) => /not exist|not found/i.test(e.message))
      throw new ChannelError(`Shopify would not set the price: ${res.userErrors.map((e) => e.message).join('; ')}`, gone ? 404 : 422, gone ? 'NOT_FOUND' : 'USER_ERROR')
    }
    const v = res.productVariants?.find((x) => x.id === variantId) ?? res.productVariants?.[0]
    return { price: v?.price ?? null, compareAt: v?.compareAtPrice ?? null }
  }

  private async createWebhook(topic: string, url: string): Promise<string> {
    const mutation = `mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
      webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id } userErrors { field message } } }`
    type R = { webhookSubscriptionCreate: { webhookSubscription: { id: string } | null; userErrors: Array<{ message: string }> } }
    let r = await this.raw<R>(mutation, { topic, sub: { uri: url, format: 'JSON' } })
    if (!r.data?.webhookSubscriptionCreate && r.errors.some((e) => /uri/i.test(e.message))) {
      r = await this.raw<R>(mutation, { topic, sub: { callbackUrl: url, format: 'JSON' } })
    }
    const res = r.data?.webhookSubscriptionCreate
    if (!res) throw new ChannelError(`Shopify would not add the ${topic} webhook: ${r.errors.map((e) => e.message).join('; ') || 'no answer'}`)
    if (!res.webhookSubscription) throw new ChannelError(`Shopify would not add the ${topic} webhook: ${res.userErrors.map((e) => e.message).join('; ')}`)
    return res.webhookSubscription.id
  }

  /**
   * Abandoned checkouts, newest first. `since` limits to a date (null = the
   * whole history); `after` continues where an earlier call stopped. Stops at
   * `max` rows or the deadline and returns the cursor to continue from (null
   * when everything was read). Needs read_orders. Customer contact fields
   * moved in newer API versions, so the query falls back to older names, then
   * to the basics, when Shopify says a field doesn't exist.
   */
  async abandonedCheckouts(opts: { since?: string | null; after?: string | null; max?: number; deadline?: number } = {}): Promise<{ rows: AbandonedRow[]; cursor: string | null }> {
    const max = opts.max ?? 250
    const rows: AbandonedRow[] = []
    let after: string | null = opts.after ?? null
    let tier = 0
    while (rows.length < max) {
      type R = { abandonedCheckouts: { nodes: AbandonedNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }
      const { data, errors }: { data: R | null; errors: GqlError[] } = await this.raw<R>(`query($first: Int!, $after: String, $q: String) {
        abandonedCheckouts(first: $first, after: $after, query: $q, reverse: true) { nodes { ${ABANDONED_FIELDS[tier]} } pageInfo { hasNextPage endCursor } } }`,
      { first: Math.min(20, max - rows.length), after, q: opts.since ? `created_at:>=${opts.since.slice(0, 10)}` : null })
      const denied = errors.filter((e) => e.extensions?.code === 'ACCESS_DENIED')
      // The customer record needs read_customers; without it the checkout still has the
      // shipping name, phone and address, so ask again without the customer.
      if (denied.length && tier < NO_CUSTOMER_TIER && denied.every((e) => (e.path ?? []).includes('customer') || /read_customers/.test(e.message))) {
        tier = NO_CUSTOMER_TIER
        continue
      }
      if (denied.length) {
        throw new ChannelError(`Shopify refused abandoned checkouts: ${denied[0].message} The app needs read_orders, and the staff account that installed it needs the "Manage abandoned checkouts" permission.`, 403, 'ACCESS_DENIED')
      }
      if (!data?.abandonedCheckouts) {
        if (errors.some((e) => /doesn't exist|undefinedField|not exist/i.test(e.message)) && tier < ABANDONED_FIELDS.length - 1) { tier++; continue }
        throw new ChannelError(`Shopify: ${errors.map((e) => e.message).join('; ') || 'no answer'}`)
      }
      rows.push(...data.abandonedCheckouts.nodes.map(abandonedRow))
      const page = data.abandonedCheckouts.pageInfo
      if (!page.hasNextPage || !page.endCursor) return { rows, cursor: null }
      after = page.endCursor
      if (opts.deadline && Date.now() > opts.deadline) break
    }
    return { rows, cursor: after }
  }

  async removeWebhooks(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.raw('mutation($id: ID!) { webhookSubscriptionDelete(id: $id) { deletedWebhookSubscriptionId userErrors { message } } }', { id })
        .catch(() => undefined)
    }
  }

  /** The connection test staff see: every step that importing orders depends on. */
  async test(webhookUrl: string, storedWebhookIds: string[]): Promise<{ checks: Check[]; name: string | null; currency: string | null; scopes: string[] }> {
    const checks: Check[] = []
    let info: Awaited<ReturnType<ShopifyClient['shop_']>>
    try {
      info = await this.shop_()
      checks.push({ key: 'store', label: 'Store reachable', status: 'ok', detail: `${info.name} (${this.shop})` })
    } catch (error) {
      const e = error as ChannelError
      checks.push({ key: 'store', label: 'Store reachable', status: 'fail', detail: e.message })
      return { checks, name: null, currency: null, scopes: [] }
    }
    const has = (x: string) => info.scopes.includes(x) || info.scopes.includes(x.replace('read_', 'write_'))
    const missing = ['read_orders'].filter((x) => !has(x))
    const soft = ['read_products'].filter((x) => !has(x))
    const fulfil = ['write_merchant_managed_fulfillment_orders'].filter((x) => !info.scopes.includes(x))
    const delivered = info.scopes.includes('write_fulfillments')
    const stock = ['read_inventory', 'write_inventory', 'read_locations'].filter((x) => !info.scopes.includes(x))
    checks.push(fulfil.length
      ? { key: 'fulfilment', label: 'Fulfilment on Shopify', status: 'warn', detail: 'Add read/write_merchant_managed_fulfillment_orders to the app, then connect again, so shipped orders are fulfilled on Shopify with tracking' }
      : delivered
        ? { key: 'fulfilment', label: 'Fulfilment on Shopify', status: 'ok', detail: 'Shipped orders are fulfilled on Shopify with the courier tracking link, and marked Delivered when delivered' }
        : { key: 'fulfilment', label: 'Fulfilment on Shopify', status: 'warn', detail: 'Shipped orders are fulfilled with tracking. Add write_fulfillments to the app, then connect again, so delivered orders show Delivered on Shopify' })
    checks.push(stock.length
      ? { key: 'inventory', label: 'Stock sync', status: 'warn', detail: `Add ${stock.join(', ')} to the app, then connect again, to keep Shopify stock in step` }
      : { key: 'inventory', label: 'Stock sync', status: 'ok', detail: 'Stock can be kept in step (turn it on under Shopify sync)' })
    checks.push(missing.length
      ? { key: 'scopes', label: 'Permissions', status: 'fail', detail: `Missing ${missing.join(', ')} — allow it in the app's Admin API access scopes` }
      : soft.length
        ? { key: 'scopes', label: 'Permissions', status: 'warn', detail: `Orders OK; also allow ${soft.join(', ')} for product details and the catalog` }
        : { key: 'scopes', label: 'Permissions', status: 'ok', detail: 'Orders and products' })

    // Customer name, phone and address are "protected customer data" on Shopify.
    if (!missing.length) {
      const r = await this.raw<{ orders: { nodes: Array<{ name: string; shippingAddress: { phone: string | null; address1: string | null } | null }> } }>(
        '{ orders(first: 1, sortKey: CREATED_AT, reverse: true) { nodes { name shippingAddress { phone address1 } } } }')
      const denied = r.errors.find((e) => /protected customer data|not approved to access|access denied/i.test(e.message))
      const last = r.data?.orders.nodes[0]
      checks.push(denied
        ? { key: 'customer_data', label: 'Customer details', status: 'fail', detail: 'Shopify hides names, phones and addresses from this app. In the app settings, request access to protected customer data (name, phone, address).' }
        : !last
          ? { key: 'customer_data', label: 'Customer details', status: 'warn', detail: 'No orders yet to check — place a test order to confirm phone and address come through' }
          : !last.shippingAddress?.phone
            ? { key: 'customer_data', label: 'Customer details', status: 'warn', detail: `Order ${last.name} has no phone number. Make phone required at checkout (Settings → Checkout).` }
            : { key: 'customer_data', label: 'Customer details', status: 'ok', detail: `Name, phone and address come through (checked ${last.name})` })
    }

    try {
      const hooks = (await this.webhooks()).filter((w) => w.url === webhookUrl || storedWebhookIds.includes(w.id))
      const need = SHOPIFY_TOPICS.filter((t) => !hooks.some((h) => h.topic === t))
      checks.push(need.length
        ? { key: 'webhooks', label: 'Instant order updates', status: 'fail', detail: `Not set up: ${need.join(', ').toLowerCase()} — click "Fix webhooks"` }
        : { key: 'webhooks', label: 'Instant order updates', status: 'ok', detail: 'New and cancelled orders arrive within seconds' })
    } catch (error) {
      checks.push({ key: 'webhooks', label: 'Instant order updates', status: 'fail', detail: (error as Error).message })
    }
    checks.push(info.currency === 'BDT'
      ? { key: 'currency', label: 'Currency', status: 'ok', detail: 'BDT' }
      : { key: 'currency', label: 'Currency', status: 'warn', detail: `Store currency is ${info.currency}; amounts are imported as they are, not converted` })
    return { checks, name: info.name, currency: info.currency, scopes: info.scopes }
  }
}

interface Money { shopMoney: { amount: string; currencyCode?: string } }
export interface ShopifyOrder {
  id: string; legacyResourceId: string; name: string; createdAt: string; cancelledAt: string | null; test: boolean
  email: string | null; phone: string | null; note: string | null; displayFinancialStatus: string | null; paymentGatewayNames: string[] | null
  currentTotalPriceSet: Money | null; totalShippingPriceSet: Money | null; totalDiscountsSet: Money | null; totalOutstandingSet: Money | null
  currentTotalTaxSet?: Money | null; taxesIncluded?: boolean | null
  shippingAddress: Address | null; billingAddress: Address | null
  customer?: { firstName: string | null; lastName: string | null; email: string | null; phone: string | null } | null
  lineItems: { nodes: Array<{
    title: string; variantTitle: string | null; quantity: number; currentQuantity?: number | null; sku: string | null
    originalUnitPriceSet: Money | null; image: { url: string } | null
    variant: { legacyResourceId: string; sku: string | null; product: { legacyResourceId: string } | null } | null
  }> }
  customerJourneySummary?: { firstVisit: Visit | null; lastVisit: Visit | null } | null
  displayFulfillmentStatus?: string | null
  fulfillments?: ShopifyFulfillment[]
}
export interface ShopifyFulfillment {
  id: string; status: string | null; displayStatus: string | null; createdAt: string | null
  trackingInfo: Array<{ company: string | null; number: string | null; url: string | null }> | null
}
/** What Shopify has for an order's items, to record the items a customer sent back once. */
export interface ReturnState {
  /** Order lines: ordered, still on the order (returned or refunded ones are off it), and refundable now. */
  lines: Array<{ id: string; variant: string | null; quantity: number; current: number; refundable: number }>
  /** Fulfilment line items that can still be returned; null when the app may not make Shopify returns. */
  returnable: Array<{ id: string; line_id: string; quantity: number }> | null
  /** Returns this app opened and did not finish (a run that stopped half way). */
  open: OpenReturn[]
  /** Where the order was fulfilled from. */
  location_id: string | null
}
export interface OpenReturn {
  id: string; name: string; mine: boolean
  /** line_id: the order line; fli_id: the fulfilment line item it returns. */
  lines: Array<{ id: string; line_id: string; fli_id: string; unprocessed: number; rfo_line_id: string | null }>
}
/** Notes on the returns and refunds this app makes on Shopify start with this. */
export const RETURN_MARK = 'Fullfilio:'
const RETURN_FIELDS = `id name status
  returnLineItems(first: 50) { nodes { ... on ReturnLineItem { id unprocessedQuantity returnReasonNote fulfillmentLineItem { id lineItem { id } } } } }
  reverseFulfillmentOrders(first: 5) { nodes { lineItems(first: 50) { nodes { id fulfillmentLineItem { id } } } } }`
interface ReturnNode {
  id: string; name: string; status: string
  returnLineItems: { nodes: Array<{ id?: string; unprocessedQuantity?: number; returnReasonNote?: string; fulfillmentLineItem?: { id: string; lineItem: { id: string } } }> }
  reverseFulfillmentOrders: { nodes: Array<{ lineItems: { nodes: Array<{ id: string; fulfillmentLineItem: { id: string } | null }> } }> }
}
export function openReturn(r: ReturnNode): OpenReturn {
  const rfo = r.reverseFulfillmentOrders.nodes.flatMap((x) => x.lineItems.nodes)
  const lines = r.returnLineItems.nodes.filter((l) => l.id && l.fulfillmentLineItem)
  return {
    id: r.id, name: r.name,
    mine: lines.some((l) => (l.returnReasonNote ?? '').startsWith(RETURN_MARK)),
    lines: lines.map((l) => ({
      id: l.id!, line_id: l.fulfillmentLineItem!.lineItem.id, fli_id: l.fulfillmentLineItem!.id, unprocessed: l.unprocessedQuantity ?? 0,
      rfo_line_id: rfo.find((x) => x.fulfillmentLineItem?.id === l.fulfillmentLineItem!.id)?.id ?? null,
    })),
  }
}

export interface FulfillmentGroup { fulfillmentOrderId: string; lines: Array<{ id: string; quantity: number; variant: string | null }> }
export interface FulfillmentState {
  email: string | null
  fulfillmentOrders: Array<{ id: string; status: string; lines: Array<{ id: string; remaining: number; variant: string | null; sku: string | null }> }>
  fulfillments: SeenFulfillment[]
}
export interface CatalogItem {
  external_variant_id: string; external_product_id: string; inventory_item_id: string | null; sku: string | null; barcode: string | null
  product_title: string; variant_title: string; product_status: string; tracked: boolean
  levels: Array<{ location_id: string; location: string; available: number | null; on_hand: number | null }>
  /** For importing the product here. */
  price?: string | null; compare_at_price?: string | null; image_url?: string | null; options?: Record<string, string>; product_description?: string | null
  unit_cost?: string | null; images?: string[]; vendor?: string | null; product_type?: string | null; tags?: string[]; weight_grams?: number | null
  collections?: string[]
  /** The product's page on the store's website (null when it is not on the online store), for the AI assistant's links. */
  product_url?: string | null
}

const VARIANT_FIELDS = `legacyResourceId sku barcode title price compareAtPrice selectedOptions { name value }
  inventoryItem { id tracked unitCost { amount } measurement { weight { unit value } }
    inventoryLevels(first: 5) { nodes { location { id name } quantities(names: ["available", "on_hand"]) { name quantity } } } }`
const PRODUCT_FIELDS = 'legacyResourceId title status vendor productType tags onlineStoreUrl description(truncateAt: 2000) collections(first: 3) { nodes { title } }'
interface ShopifyProductNode {
  legacyResourceId: string; title: string; status: string; vendor: string | null; productType: string | null; tags: string[]; description: string | null
  collections?: { nodes: Array<{ title: string }> } | null
  /** Null when the product is not published to the Online Store. */
  onlineStoreUrl?: string | null
}
interface ShopifyVariantNode {
  legacyResourceId: string; sku: string | null; barcode: string | null; title: string; price: string | null; compareAtPrice: string | null
  selectedOptions: Array<{ name: string; value: string }>
  product: ShopifyProductNode
  inventoryItem: {
    id: string; tracked: boolean; unitCost: { amount: string } | null; measurement: { weight: { unit: string; value: number } | null } | null
    inventoryLevels: { nodes: Array<{ location: { id: string; name: string }; quantities: Array<{ name: string; quantity: number }> }> }
  } | null
}
type MediaNode = { preview: { image: { url: string } | null } | null }
const mediaUrls = (nodes: MediaNode[]) => nodes.map((m) => m.preview?.image?.url).filter((u): u is string => !!u)

/** Shopify weight → grams. */
export function grams(w: { unit: string; value: number } | null | undefined): number | null {
  if (!w || !(w.value > 0)) return null
  const factor: Record<string, number> = { GRAMS: 1, KILOGRAMS: 1000, OUNCES: 28.3495, POUNDS: 453.592 }
  return factor[w.unit] ? Math.round(w.value * factor[w.unit]) : null
}

export function catalogItem(v: Omit<ShopifyVariantNode, 'product'>, p: ShopifyProductNode): CatalogItem {
  return {
    external_variant_id: String(v.legacyResourceId), external_product_id: String(p.legacyResourceId),
    inventory_item_id: v.inventoryItem?.id ?? null, sku: clean(v.sku), barcode: clean(v.barcode),
    product_title: p.title, variant_title: v.title, product_status: p.status, tracked: v.inventoryItem?.tracked ?? false,
    levels: (v.inventoryItem?.inventoryLevels.nodes ?? []).map((l) => ({
      location_id: l.location.id, location: l.location.name,
      available: l.quantities.find((q) => q.name === 'available')?.quantity ?? null,
      on_hand: l.quantities.find((q) => q.name === 'on_hand')?.quantity ?? null,
    })),
    price: v.price, compare_at_price: v.compareAtPrice, image_url: null,
    options: Object.fromEntries(v.selectedOptions.filter((o) => !(o.name === 'Title' && o.value === 'Default Title')).map((o) => [o.name, o.value])),
    product_description: clean(p.description),
    unit_cost: v.inventoryItem?.unitCost?.amount ?? null, images: [], vendor: clean(p.vendor), product_type: clean(p.productType),
    tags: p.tags ?? [], weight_grams: grams(v.inventoryItem?.measurement?.weight),
    collections: (p.collections?.nodes ?? []).map((c) => c.title).filter(Boolean),
    product_url: p.onlineStoreUrl?.startsWith('https://') ? p.onlineStoreUrl : null,
  }
}

export function seenFulfillment(f: ShopifyFulfillment, allFulfilled: boolean): SeenFulfillment {
  const t = f.trackingInfo?.[0]
  return {
    id: f.id, status: f.status, display_status: f.displayStatus, created_at: f.createdAt,
    tracking_company: t?.company ?? null, tracking_number: t?.number ?? null, tracking_url: t?.url ?? null, all_fulfilled: allFulfilled,
  }
}

/** Fulfilments in an orders/updated or fulfillments/* webhook (REST shape). */
export function seenFromWebhook(body: Record<string, unknown>): SeenFulfillment[] {
  type Rest = { admin_graphql_api_id?: string; id?: number; status?: string; shipment_status?: string | null; created_at?: string
    tracking_company?: string | null; tracking_number?: string | null; tracking_numbers?: string[]; tracking_url?: string | null; tracking_urls?: string[] }
  const list: Rest[] = Array.isArray(body.fulfillments) ? body.fulfillments as Rest[] : body.order_id ? [body as Rest] : []
  const all = body.fulfillment_status === 'fulfilled'
  return list.filter((f) => f.admin_graphql_api_id || f.id).map((f) => ({
    id: f.admin_graphql_api_id ?? `gid://shopify/Fulfillment/${f.id}`,
    status: f.status ? f.status.toUpperCase() : null, display_status: f.shipment_status ? f.shipment_status.toUpperCase() : null,
    tracking_company: f.tracking_company ?? null, tracking_number: f.tracking_number ?? f.tracking_numbers?.[0] ?? null,
    tracking_url: f.tracking_url ?? f.tracking_urls?.[0] ?? null, created_at: f.created_at ?? null, all_fulfilled: all,
  }))
}

/**
 * Which Shopify fulfilment-order lines to fulfil for what we are shipping:
 * our quantity per Shopify variant, taken from open fulfilment orders, never
 * more than Shopify says is remaining (so a partly fulfilled order only gets
 * the rest, and quantities we removed stay unfulfilled).
 */
export function planFulfillment(
  ours: Array<{ external_variant_id: string | null; sku: string | null; quantity: number }>,
  fos: FulfillmentState['fulfillmentOrders'],
): { groups: FulfillmentGroup[]; unmatched: string[] } {
  const want = new Map<string, number>()
  const unmatched: string[] = []
  const open = fos.filter((fo) => ['OPEN', 'IN_PROGRESS', 'SCHEDULED'].includes(fo.status))
  for (const l of ours) {
    if (l.quantity <= 0) continue
    const key = l.external_variant_id
      ?? open.flatMap((fo) => fo.lines).find((x) => x.sku && l.sku && x.sku.toLowerCase() === l.sku.toLowerCase())?.variant
      ?? null
    if (!key) { unmatched.push(l.sku ?? 'item'); continue }
    want.set(key, (want.get(key) ?? 0) + l.quantity)
  }
  const groups: FulfillmentGroup[] = []
  for (const fo of open) {
    const lines: FulfillmentGroup['lines'] = []
    for (const line of fo.lines) {
      const need = line.variant ? want.get(line.variant) ?? 0 : 0
      const take = Math.min(need, line.remaining)
      if (take > 0) {
        lines.push({ id: line.id, quantity: take, variant: line.variant })
        want.set(line.variant!, need - take)
      }
    }
    if (lines.length) groups.push({ fulfillmentOrderId: fo.id, lines })
  }
  return { groups, unmatched }
}
interface Address { name?: string | null; firstName?: string | null; lastName?: string | null; phone: string | null; address1: string | null; address2: string | null; city: string | null; province: string | null; zip: string | null }
export interface Visit {
  landingPage: string | null; referrerUrl: string | null; occurredAt: string | null
  /** Only in the detailed journey query (orderJourney). */
  source?: string | null; sourceType?: string | null
  utmParameters?: { source: string | null; medium: string | null; campaign: string | null; content: string | null; term: string | null } | null
  marketingEvent?: { type: string | null } | null
}

/** Shopify's own UTM fields and marketing event, as touch parameters (never invented). */
export function visitExtras(v: Visit): Record<string, string> {
  const out: Record<string, string> = {}
  const u = v.utmParameters
  if (u?.source) out.utm_source = u.source
  if (u?.medium) out.utm_medium = u.medium
  if (u?.campaign) out.utm_campaign = u.campaign
  if (u?.content) out.utm_content = u.content
  if (u?.term) out.utm_term = u.term
  if (v.marketingEvent?.type) out.shopify_marketing_type = v.marketingEvent.type.toLowerCase()
  if (v.source) out.shopify_source = v.source
  if (v.sourceType) out.shopify_source_type = v.sourceType.toLowerCase()
  return out
}

/** A REST order (webhook body): landing_site / referring_site, for when the journey is not ready yet. */
/**
 * Items Shopify put back in stock for an order (a cancel or return with
 * "restock"), from the refunds on an order webhook. Stock here follows our
 * own order instead, so these must not be counted a second time.
 */
export type StoreRestock = { line_id: string; refund_id: string; created_at: string | null; external_variant_id: string; quantity: number; location_id: string | null }
export function restocksFromWebhook(body: Record<string, unknown>): StoreRestock[] {
  type Line = { id?: number; quantity?: number; restock_type?: string | null; location_id?: number | null; line_item?: { variant_id?: number | null } }
  type Refund = { id?: number; created_at?: string | null; refund_line_items?: Line[] }
  const refunds = Array.isArray(body.refunds) ? body.refunds as Refund[] : []
  return refunds.flatMap((r) => (r.refund_line_items ?? [])
    .filter((l) => l.id && r.id && l.line_item?.variant_id && (l.quantity ?? 0) > 0 && ['cancel', 'return', 'legacy_restock'].includes(l.restock_type ?? ''))
    .map((l) => ({
      line_id: String(l.id), refund_id: String(r.id), created_at: r.created_at ?? null, external_variant_id: String(l.line_item!.variant_id),
      quantity: l.quantity!, location_id: l.location_id ? String(l.location_id) : null,
    })))
}

export function restTouch(body: { landing_site?: string | null; referring_site?: string | null; created_at?: string | null }) {
  const t = touchFrom(body.landing_site ?? null, body.referring_site ?? null, body.created_at ?? null)
  return t ? { first_touch: t, last_touch: t } : null
}

export function normalizeShopifyOrder(o: ShopifyOrder): NormalizedOrder {
  const a = o.shippingAddress ?? o.billingAddress
  const customerName = [o.customer?.firstName, o.customer?.lastName].filter(Boolean).join(' ')
  const total = money(o.currentTotalPriceSet?.shopMoney.amount)
  const outstanding = money(o.totalOutstandingSet?.shopMoney.amount ?? total)
  const visit = (v: Visit | null | undefined) => v ? touchFrom(v.landingPage, v.referrerUrl, v.occurredAt, visitExtras(v)) : null
  const first = visit(o.customerJourneySummary?.firstVisit)
  const last = visit(o.customerJourneySummary?.lastVisit)
  return {
    external_id: String(o.legacyResourceId),
    number: o.name ?? null,
    created_at: o.createdAt ?? null,
    cancelled: !!o.cancelledAt,
    test: !!o.test,
    customer: {
      name: clean(a?.name) ?? clean([a?.firstName, a?.lastName].filter(Boolean).join(' ')) ?? clean(customerName),
      // The first field with a mobile number in it (a shipping phone of "-" must not hide a good billing one).
      phone: pickPhone(clean(a?.phone), clean(o.phone), clean(o.billingAddress?.phone), clean(o.customer?.phone)),
      email: clean(o.email) ?? clean(o.customer?.email),
    },
    shipping: {
      address: clean([a?.address1, a?.address2].filter(Boolean).join(', ')),
      area: null, city: clean(a?.city), state: clean(a?.province), postal_code: clean(a?.zip), district_hint: clean(a?.province) ?? clean(a?.city),
    },
    lines: o.lineItems.nodes.map((l) => ({
      external_variant_id: l.variant?.legacyResourceId ? String(l.variant.legacyResourceId) : null,
      external_product_id: l.variant?.product?.legacyResourceId ? String(l.variant.product.legacyResourceId) : null,
      sku: clean(l.sku) ?? clean(l.variant?.sku),
      title: l.title,
      variant_title: clean(l.variantTitle),
      quantity: l.currentQuantity ?? l.quantity,
      unit_price: money(l.originalUnitPriceSet?.shopMoney.amount),
      image_url: l.image?.url ?? null,
    })),
    shipping_price: money(o.totalShippingPriceSet?.shopMoney.amount),
    discount_total: money(o.totalDiscountsSet?.shopMoney.amount),
    total,
    paid_amount: Math.max(money(total - outstanding), 0),
    currency: o.currentTotalPriceSet?.shopMoney.currencyCode ?? null,
    gateway: clean((o.paymentGatewayNames ?? []).join(', ')),
    note: clean(o.note),
    attribution: first || last ? { first_touch: first ?? last, last_touch: last ?? first } : null,
    fulfillments: (o.fulfillments ?? []).map((f) => seenFulfillment(f, o.displayFulfillmentStatus === 'FULFILLED')),
    fulfillment_status: o.displayFulfillmentStatus ?? null,
    // Prices that already include tax: the total has nothing on top.
    tax_total: o.taxesIncluded ? 0 : money(o.currentTotalTaxSet?.shopMoney.amount),
  }
}

// --- abandoned checkouts -------------------------------------------------------------------

// 20 checkouts × 8 lines keeps each query well under Shopify's 1,000-point limit.
const ABANDONED_LINES = `lineItems(first: 8) { nodes { title variantTitle quantity sku variant { legacyResourceId } originalUnitPriceSet { shopMoney { amount } } image { url } } }`
const ABANDONED_BASE = `id name abandonedCheckoutUrl createdAt updatedAt completedAt
  totalPriceSet { shopMoney { amount currencyCode } } subtotalPriceSet { shopMoney { amount } }
  shippingAddress { name phone address1 address2 city province country }
  billingAddress { name phone country }`
/** Most complete first; each next one drops fields an older / newer API version doesn't have. */
const NO_CUSTOMER_TIER = 2
const ABANDONED_FIELDS = [
  `${ABANDONED_BASE} customer { firstName lastName defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } } ${ABANDONED_LINES}`,
  `${ABANDONED_BASE} customer { firstName lastName email phone } ${ABANDONED_LINES}`,
  // Without read_customers: the shipping address still carries name and phone.
  `${ABANDONED_BASE} ${ABANDONED_LINES}`,
  `id abandonedCheckoutUrl createdAt updatedAt completedAt totalPriceSet { shopMoney { amount currencyCode } } lineItems(first: 8) { nodes { title quantity } }`,
]

interface MoneyNode { shopMoney: { amount: string; currencyCode?: string } }
interface AddressNode { name?: string | null; phone?: string | null; address1?: string | null; address2?: string | null; city?: string | null; province?: string | null; country?: string | null }
export interface AbandonedNode {
  id: string
  name?: string | null
  abandonedCheckoutUrl?: string | null
  createdAt?: string | null
  updatedAt?: string | null
  completedAt?: string | null
  totalPriceSet?: MoneyNode | null
  subtotalPriceSet?: MoneyNode | null
  shippingAddress?: AddressNode | null
  billingAddress?: AddressNode | null
  customer?: {
    firstName?: string | null; lastName?: string | null; email?: string | null; phone?: string | null
    defaultEmailAddress?: { emailAddress?: string | null } | null; defaultPhoneNumber?: { phoneNumber?: string | null } | null
  } | null
  lineItems?: { nodes: Array<{ title?: string | null; variantTitle?: string | null; quantity?: number | null; sku?: string | null
    variant?: { legacyResourceId?: string | null } | null; originalUnitPriceSet?: MoneyNode | null; image?: { url?: string | null } | null }> } | null
}
export interface AbandonedRow {
  id: string; legacy_id: string | null; name: string | null; recovery_url: string | null; customer_name: string | null; email: string | null; phone: string | null
  address: string | null; city: string | null; province: string | null; country: string | null; items: Array<{ title: string; variant: string | null; sku: string | null; quantity: number; price: number | null; image: string | null; external_variant_id: string | null }>
  item_count: number; subtotal: number | null; total: number; currency: string | null; created_at: string | null; updated_at: string | null; completed_at: string | null
}

export function abandonedRow(n: AbandonedNode): AbandonedRow {
  const c = n.customer ?? null
  const ship = n.shippingAddress ?? null
  const name = [c?.firstName, c?.lastName].filter(Boolean).join(' ').trim() || ship?.name || n.billingAddress?.name || null
  const items = (n.lineItems?.nodes ?? []).map((l) => ({
    title: l.title ?? 'Item', variant: l.variantTitle && l.variantTitle !== 'Default Title' ? l.variantTitle : null, sku: l.sku ?? null,
    quantity: Math.max(1, Number(l.quantity ?? 1)), price: l.originalUnitPriceSet ? money(l.originalUnitPriceSet.shopMoney.amount) : null,
    image: l.image?.url ?? null, external_variant_id: l.variant?.legacyResourceId ?? null,
  }))
  return {
    id: n.id,
    legacy_id: /\/(\d+)(\?|$)/.exec(n.id)?.[1] ?? null,
    name: n.name ?? null,
    recovery_url: n.abandonedCheckoutUrl ?? null,
    customer_name: name,
    email: c?.defaultEmailAddress?.emailAddress ?? c?.email ?? null,
    phone: pickPhone(c?.defaultPhoneNumber?.phoneNumber, c?.phone, ship?.phone, n.billingAddress?.phone),
    address: [ship?.address1, ship?.address2].filter(Boolean).join(', ') || null,
    city: ship?.city ?? null,
    province: ship?.province ?? null,
    country: ship?.country ?? n.billingAddress?.country ?? null,
    items,
    item_count: items.reduce((a, i) => a + i.quantity, 0),
    subtotal: n.subtotalPriceSet ? money(n.subtotalPriceSet.shopMoney.amount) : null,
    total: n.totalPriceSet ? money(n.totalPriceSet.shopMoney.amount) : 0,
    currency: n.totalPriceSet?.shopMoney.currencyCode ?? null,
    created_at: n.createdAt ?? null,
    updated_at: n.updatedAt ?? null,
    completed_at: n.completedAt ?? null,
  }
}
