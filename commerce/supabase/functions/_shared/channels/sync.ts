// Store sync jobs (Shopify, WooCommerce): fulfil shipped orders and keep stock in step.
// Pure logic over two ports (the database RPCs and the Shopify client) so it
// can be tested with mocked Shopify answers. Every outcome is written back to
// the database; nothing is reported as done until Shopify confirmed it.
import { ChannelError, type SeenFulfillment } from './common.ts'
import { type FulfillmentGroup, type FulfillmentState, type OpenReturn, planFulfillment, type ReturnState } from './shopify.ts'
import type { PluginOrderStatusInput, PluginOrderStatusResult } from './woocommerce.ts'

export interface Job { id: string; channel_id: string; kind: 'FULFILL' | 'INVENTORY' | 'PRICE'; ref_id: string; attempts: number; payload: Record<string, unknown> }
export type Outcome = { outcome: 'DONE' | 'RETRY' | 'FAILED'; error?: string; result?: Record<string, unknown>; delay?: number }

/** What the worker needs from Shopify (ShopifyClient implements it). */
export interface StockPort {
  available(inventoryItemId: string, locationId: string): Promise<number | null>
  setAvailable(inventoryItemId: string, locationId: string, quantity: number, from: number | null, key: string): Promise<void>
}
export interface ShopifyPort extends StockPort {
  fulfillmentState(orderId: string): Promise<FulfillmentState>
  createFulfillment(input: { groups: FulfillmentGroup[]; notifyCustomer: boolean; tracking: { company: string | null; number: string | null; url: string | null } | null }): Promise<SeenFulfillment>
  markDelivered(fulfillmentId: string, happenedAt: string | null): Promise<{ id: string; existing: boolean }>
  markEvent(fulfillmentId: string, status: string, happenedAt: string | null): Promise<{ id: string; existing: boolean }>
  orderState(orderId: string): Promise<{ cancelled: boolean; financialStatus: string | null; tags: string[]; fulfilled: boolean }>
  cancelOrder(orderId: string, staffNote: string | null, restock?: boolean, notifyCustomer?: boolean): Promise<string>
  markPaid(orderId: string): Promise<string>
  updateTags(orderId: string, add: string[], remove: string[]): Promise<void>
  returnState(orderId: string): Promise<ReturnState>
  createReturn(orderId: string, lines: Array<{ fulfillment_line_id: string; quantity: number }>, note: string): Promise<OpenReturn>
  processReturn(returnId: string, lines: Array<{ id: string; rfo_line_id: string; quantity: number; restock: number }>, locationId: string | null): Promise<void>
  refundItems(orderId: string, lines: Array<{ line_id: string; quantity: number; restock: boolean }>, locationId: string | null, note: string): Promise<string>
}
/** What the worker needs from WooCommerce (WooClient implements it). */
export interface WooPort {
  orderState(orderId: string): Promise<{ status: string; email: string | null; notes: Array<{ id: number; note: string }> }>
  addNote(orderId: string, note: string, customer: boolean): Promise<number>
  setStatus(orderId: string, status: string): Promise<string>
  /** The Fullfilio Connect plugin's order update (ChannelError NO_PLUGIN when it is not installed). */
  pluginOrderStatus(body: PluginOrderStatusInput): Promise<PluginOrderStatusResult>
}
export type Rpc = <T>(fn: string, args: Record<string, unknown>) => Promise<T>

interface SyncState {
  cancel_status: string | null; paid_status: string | null; status_tag: string | null; events: Record<string, string>
  store_status?: string | null; store_restock?: RestockLine[] | null
  /** What was recorded on Shopify as sent back, per Shopify variant: [good, damaged]. */
  store_returned?: Record<string, [number, number]> | null
}
interface RestockLine { external_variant_id: string | null; sku: string | null; name: string; quantity: number }
interface FulfillContext {
  order: { id: string; order_number: string; status: string; external_order_id: string; customer_email: string | null; delivered_at?: string | null
    own_status?: string; merged_into?: string | null; payment_method?: string | null; was_delivered?: boolean
    /** Courier receive rate from the order's fraud check (0–100), when known. */
    receive_rate?: number | string | null }
  sync?: SyncState | null
  settings?: { inventory_sync: boolean; mark_paid_on_delivery: boolean; status_tags: boolean; courier_events: boolean; status_sync?: boolean; fulfill_on_ship?: boolean
    /** The "Fullfilio" tag on every Shopify order imported here (on unless switched off). */
    import_tag?: boolean
    /** Items sent back from a partly delivered order are recorded on Shopify once received here (on unless switched off). */
    partial_returns?: boolean
    /** The Shopify location this app keeps in step. */
    location_id?: string | null }
  /** Items received back as good, per line (totals so far). */
  restock_lines?: RestockLine[]
  /** Items received back from the customer (good and damaged), per line, and whether that line counts stock here. */
  return_lines?: ReturnLine[]
  status_tag?: string | null
  merged_tag?: string | null
  fulfillment: { status: string; tracking_number: string | null; fulfillment_id?: string | null; delivered_status?: string | null } | null
  /** The Shopify fulfilment to mark Delivered: ours, or one made in Shopify. */
  delivered_target?: string | null
  shipment: { courier: string | null; provider: string | null; tracking: string | null; tracking_url: string | null; shipped_at: string | null } | null
  lines: Array<{ variant_id: string; sku: string | null; quantity: number; external_variant_id: string | null }>
}
interface ChannelOpts { notify_customer: boolean; fulfill_without_tracking: boolean; /** Shopify e-mails the customer when an order is cancelled here. */ cancel_email?: boolean }

const SHIPPED = ['SHIPPED', 'DELIVERED', 'PARTIALLY_DELIVERED']
/** The parcel reached the customer: all of it, or the part they kept. */
const DELIVERED = ['DELIVERED', 'PARTIALLY_DELIVERED']
/** Shopify knows these carriers by name (others are sent as written). */
const CARRIER: Record<string, string> = { pathao: 'Pathao', steadfast: 'Steadfast', redx: 'RedX' }

/** Errors worth trying again later (network, rate limits, Shopify hiccups). */
export function retryable(error: unknown): boolean {
  if (!(error instanceof ChannelError)) return true
  if (error.unauthorized || ['ACCESS_DENIED', 'USER_ERROR', 'NOT_FOUND', 'FROZEN'].includes(error.code ?? '')) return false
  return true
}

const worst = (outs: Outcome[]): Outcome => {
  const retry = outs.find((o) => o.outcome === 'RETRY')
  const failed = outs.find((o) => o.outcome === 'FAILED')
  const result = Object.assign({}, ...outs.map((o) => o.result ?? {}))
  if (retry) return { outcome: 'RETRY', error: retry.error, delay: retry.delay, result }
  if (failed) return { outcome: 'FAILED', error: failed.error, result }
  return { outcome: 'DONE', result }
}
/** Delivery updates Shopify shows on the fulfilment, by our order status. */
const EVENT_FOR: Record<string, string> = { FAILED_DELIVERY: 'ATTEMPTED_DELIVERY', RETURNING: 'FAILURE', RETURNED: 'FAILURE', RETURN_REQUESTED: 'FAILURE' }
/**
 * Tags this app writes on Shopify orders: "Fullfilio" on every order imported here (it stays, so Shopify's
 * "Tagged with: Fullfilio" filter shows what came in), and "Fullfilio: …" for our status (older versions
 * wrote "Status: …" / "Merged: …").
 */
export const APP_TAG = 'Fullfilio'
const ATTENTION_TAG = `${APP_TAG}: needs attention`
const isTag = (t: string) => t.startsWith(`${APP_TAG}: `) || t.startsWith('Status: ') || t.startsWith('Merged: ')

/**
 * Keeps one Shopify order in step with ours, step by step: cancel (when it was
 * cancelled here), fulfil when shipped, Delivered when delivered, courier
 * updates (attempted / returned), mark paid when a cash-on-delivery order is
 * delivered, and the tags: "Fullfilio" (imported here) and "Fullfilio: <status>".
 * Tags are written only once every other step went through ("Fullfilio: needs
 * attention" if one failed), so a "Fullfilio: <status>" tag on Shopify means the
 * order is fully in step. Every step looks at Shopify first and is recorded, so a
 * retry never does anything twice.
 */
export async function fulfillJob(job: Job, rpc: Rpc, shopify: () => ShopifyPort, opts: ChannelOpts): Promise<Outcome> {
  const ctx = await rpc<FulfillContext>('channel_fulfillment_context', { p_order_id: job.ref_id })
  const sync = ctx.sync ?? null
  const set = ctx.settings
  const ext = ctx.order.external_order_id
  const saveSync = (p: Record<string, unknown>) => rpc('channel_order_sync_update', { p_order_id: job.ref_id, p })
  let state: Awaited<ReturnType<ShopifyPort['orderState']>> | null = null
  const shopState = async () => (state ??= await shopify().orderState(ext))
  const outs: Outcome[] = []
  const step = async (name: string, errorKey: string, run: () => Promise<Outcome>) => {
    try {
      outs.push(await run())
    } catch (error) {
      const message = (error as Error).message
      if (retryable(error)) {
        await saveSync({ [errorKey]: `${message} — will try again` }).catch(() => undefined)
        outs.push({ outcome: 'RETRY', error: `${name}: ${message}` })
      } else {
        outs.push({ outcome: 'FAILED', error: `${name}: ${message}` })
        await saveSync({ ...(errorKey === 'cancel_error' ? { cancel_status: 'FAILED' } : errorKey === 'paid_error' ? { paid_status: 'FAILED' } : {}), [errorKey]: message })
          .catch(() => undefined)
      }
    }
  }

  // 1. Cancelled here → cancel on Shopify. Restock there only when this app does
  //    not set Shopify's stock (otherwise our own stock push puts it back: once).
  if (sync?.cancel_status === 'PENDING') {
    await step('Cancel', 'cancel_error', async () => {
      const st = await shopState()
      if (st.cancelled) {
        await saveSync({ cancel_status: 'CONFIRMED', cancel_error: '' })
        return { outcome: 'DONE', result: { cancel: 'already cancelled' } }
      }
      if (st.fulfilled) {
        await saveSync({ cancel_status: 'FAILED', cancel_error: 'Already fulfilled on Shopify, so Shopify will not cancel it. Cancel it in Shopify or start a return there.' })
        return { outcome: 'DONE', result: { cancel: 'fulfilled' } }
      }
      const restock = !set?.inventory_sync
      const notify = opts.cancel_email === true
      const jobId = await shopify().cancelOrder(ext, `Cancelled in ${APP_TAG} (${ctx.order.order_number})`, restock, notify)
      await saveSync({ cancel_status: 'REQUESTED', restocked_in_store: restock, cancel_error: '', customer_emailed: notify })
      return { outcome: 'DONE', result: { cancel_job: jobId } }
    })
  }

  // 2. Fulfil when shipped; Delivered when delivered.
  //    (A waiting fulfilment of a cancelled order is recorded as skipped, never sent.)
  outs.push(await fulfilStep(job, ctx, rpc, shopify, opts))

  // 3. Courier updates on the fulfilment (attempted delivery, returned).
  const event = EVENT_FOR[ctx.order.status]
  const target = ctx.delivered_target
  if (sync && set?.courier_events && event && target && !(event === 'FAILURE' && ctx.order.was_delivered) && !sync.events?.[event]) {
    await step('Delivery update', 'event_error', async () => {
      const ev = await shopify().markEvent(target, event, null)
      await saveSync({ events: { [event]: ev.id }, event_error: '' })
      return { outcome: 'DONE', result: { event, event_id: ev.id } }
    })
  }

  // 4. Partly delivered: the items the customer sent back, once received here, are recorded on Shopify
  //    (a return, or a refund of nothing without the returns permission). Shopify restocks them only when
  //    this app does not set Shopify's count for them, so stock changes once.
  if (sync && set?.partial_returns !== false && ctx.order.status === 'PARTIALLY_DELIVERED' && (ctx.return_lines?.length ?? 0) > 0
      && !outs.some((o) => o.outcome === 'RETRY')) {
    await step('Returned items', 'return_error', () => returnStep(ctx, shopify, saveSync))
  }

  // 5. Cash collected on delivery (the whole order, or the part the customer kept) → paid on Shopify.
  if (sync && set?.mark_paid_on_delivery && DELIVERED.includes(ctx.order.status) && ['COD', 'ADVANCE'].includes(ctx.order.payment_method ?? 'COD')
      && sync.paid_status !== 'MARKED' && sync.paid_status !== 'FAILED') {
    await step('Mark paid', 'paid_error', async () => {
      const st = await shopState()
      if (st.financialStatus === 'PAID') {
        await saveSync({ paid_status: 'MARKED', paid_error: '' })
        return { outcome: 'DONE', result: { paid: 'already' } }
      }
      const fin = await shopify().markPaid(ext)
      await saveSync({ paid_status: 'MARKED', paid_error: '' })
      return { outcome: 'DONE', result: { paid: fin } }
    })
  }

  // 6. Tags on the Shopify order — only when everything above went through.
  //    Still retrying → no tags yet (the next run writes them). "Fullfilio" marks an imported order and is
  //    never taken off; "Fullfilio: <status>" follows ours, or "needs attention" when a step failed.
  const retrying = outs.some((o) => o.outcome === 'RETRY')
  const failed = outs.some((o) => o.outcome === 'FAILED')
  const statusTags = !set?.status_tags ? [] : failed ? [ATTENTION_TAG] : [ctx.status_tag, ctx.merged_tag].filter((t): t is string => !!t)
  const wanted = [...(set?.import_tag === false ? [] : [APP_TAG]), ...statusTags]
  const key = wanted.join(' | ')
  if (!retrying && sync && wanted.length && sync.status_tag !== key) {
    await step('Status tag', 'tag_error', async () => {
      const st = await shopState()
      // With status tags switched off, the ones already on the order stay as they are.
      const remove = set?.status_tags ? st.tags.filter((t) => isTag(t) && !wanted.includes(t)) : []
      const add = wanted.filter((t) => !st.tags.includes(t))
      if (add.length || remove.length) await shopify().updateTags(ext, add, remove)
      await saveSync({ status_tag: key, tag_error: '' })
      return { outcome: 'DONE', result: { tag: key } }
    })
  }
  return worst(outs)
}

/** Fulfils a shipped Shopify order (once), then marks it Delivered when delivered (once). */
async function fulfilStep(job: Job, ctx: FulfillContext, rpc: Rpc, shopify: () => ShopifyPort, opts: ChannelOpts): Promise<Outcome> {
  const f = ctx.fulfillment
  const save = (p: Record<string, unknown>) => rpc('channel_fulfillment_update', { p_order_id: job.ref_id, p })
  const wantDelivered = f?.delivered_status === 'PENDING' && DELIVERED.includes(ctx.order.status)

  const deliver = async (target: string | null | undefined, result: Record<string, unknown> = {}): Promise<Outcome> => {
    if (!target) {
      await save({ delivered_status: 'SKIPPED', delivered_error: 'There is no Shopify fulfilment to mark delivered' })
      return { outcome: 'DONE', result: { ...result, delivered: 'no fulfilment' } }
    }
    try {
      const ev = await shopify().markDelivered(target, ctx.order.delivered_at ?? null)
      await save({ delivered_status: 'MARKED', delivered_event_id: ev.id, delivered_error: '' })
      return { outcome: 'DONE', result: { ...result, delivered_event: ev.id, existing: ev.existing } }
    } catch (error) {
      const message = (error as Error).message
      if (retryable(error)) {
        await save({ delivered_error: `${message} — will try again` })
        return { outcome: 'RETRY', error: message, result }
      }
      await save({ delivered_status: 'FAILED', delivered_error: message })
      return { outcome: 'FAILED', error: message, result }
    }
  }

  if (!f || !f.status) return { outcome: 'DONE', result: { skipped: 'none' } }
  if (f.status === 'FULFILLED' || f.status === 'SKIPPED') {
    if (wantDelivered) return deliver(ctx.delivered_target)
    return { outcome: 'DONE', result: { skipped: f.status } }
  }
  // Cancelled (or moved back) after it was queued: never fulfil.
  if (!SHIPPED.includes(ctx.order.status)) {
    await save({ status: 'SKIPPED', error: `Order is ${ctx.order.status.toLowerCase().replace(/_/g, ' ')} — not fulfilled on Shopify` })
    return { outcome: 'DONE', result: { skipped: ctx.order.status } }
  }
  const tracking = ctx.shipment?.tracking ?? null
  if (!tracking && !opts.fulfill_without_tracking) {
    await save({ status: 'NEEDS_TRACKING', error: 'No courier tracking number on this order. Add it (book the courier or enter it) and it is sent automatically.' })
    return { outcome: 'DONE', result: { waiting: 'tracking' } }
  }
  const company = ctx.shipment ? (CARRIER[ctx.shipment.provider ?? ''] ?? ctx.shipment.courier) : null

  try {
    const client = shopify()
    // Always look at Shopify first: a previous attempt may have succeeded
    // without us hearing back, or someone fulfilled it by hand.
    const state = await client.fulfillmentState(ctx.order.external_order_id)
    const mine = tracking ? state.fulfillments.find((x) => x.tracking_number === tracking && x.status !== 'CANCELLED') : undefined
    if (mine) {
      await save({ status: 'FULFILLED', fulfillment_id: mine.id, courier: company, tracking_number: tracking, tracking_url: ctx.shipment?.tracking_url,
        shopify_status: mine.display_status ?? mine.status, error: '' })
      return wantDelivered ? deliver(mine.id, { adopted: mine.id }) : { outcome: 'DONE', result: { adopted: mine.id } }
    }
    const plan = planFulfillment(ctx.lines, state.fulfillmentOrders)
    if (!plan.groups.length) {
      if (state.fulfillments.length) {
        await rpc('channel_fulfillments_seen', { p_channel_id: job.channel_id, p_external_order_id: ctx.order.external_order_id,
          p_fulfillments: state.fulfillments.map((x) => ({ ...x, all_fulfilled: true })) })
        await save({ status: 'SKIPPED', error: 'Already fulfilled in Shopify' })
        return wantDelivered ? deliver(state.fulfillments[0].id, { skipped: 'already fulfilled' }) : { outcome: 'DONE', result: { skipped: 'already fulfilled' } }
      }
      const why = plan.unmatched.length ? `These items are not linked to Shopify products: ${plan.unmatched.join(', ')}` : 'Shopify has nothing left to fulfil on this order'
      await save({ status: 'FAILED', error: why, attempted: true })
      return { outcome: 'FAILED', error: why }
    }

    const email = state.email ?? ctx.order.customer_email
    const notify = opts.notify_customer && !!email
    await save({ status: 'PROCESSING', attempted: true, courier: company, tracking_number: tracking, tracking_url: ctx.shipment?.tracking_url,
      fulfillment_order_ids: plan.groups.map((g) => g.fulfillmentOrderId), line_items: plan.groups, shipped_at: ctx.shipment?.shipped_at })
    const created = await client.createFulfillment({
      groups: plan.groups, notifyCustomer: notify,
      tracking: tracking ? { company, number: tracking, url: ctx.shipment?.tracking_url ?? null } : null,
    })
    await save({
      status: 'FULFILLED', fulfillment_id: created.id, shopify_status: created.display_status ?? created.status, error: '',
      notify_requested: notify,
      notification_status: !opts.notify_customer ? 'DISABLED' : email ? 'REQUESTED' : 'NO_EMAIL',
      notification_note: !opts.notify_customer ? 'Customer e-mails are turned off for this store'
        : email ? 'Shopify was asked to send its shipping confirmation (delivery is not confirmed by Shopify)'
          : 'The order has no customer e-mail, so Shopify cannot send the shipping confirmation',
    })
    const result = { fulfillment_id: created.id, partial: plan.unmatched.length > 0 }
    return wantDelivered ? deliver(created.id, result) : { outcome: 'DONE', result }
  } catch (error) {
    const message = (error as Error).message
    if (retryable(error)) {
      await save({ status: 'PENDING', error: `${message} — will try again` })
      return { outcome: 'RETRY', error: message }
    }
    await save({ status: 'FAILED', error: message })
    return { outcome: 'FAILED', error: message }
  }
}

export interface ReturnLine { external_variant_id: string | null; name: string; returned: number; damaged: number; tracked: boolean }
type Wanted = Record<string, { good: number; damaged: number; restock: boolean; name: string }>

/**
 * What the customer sent back, per Shopify variant (good and damaged), and whether Shopify should put the
 * good ones back in its own stock: only when this app does not set Shopify's count for them (stock sync is
 * off, or the line never counted stock here because it was sold before stock was counted). Otherwise this
 * app's own stock push changes Shopify's count, and a Shopify restock would add them a second time.
 */
export function wantedBack(lines: ReturnLine[], inventorySync: boolean): { want: Wanted; unlinked: string[] } {
  const want: Wanted = {}
  const unlinked: string[] = []
  for (const l of lines) {
    if (l.returned + l.damaged <= 0) continue
    if (!l.external_variant_id) { unlinked.push(l.name); continue }
    const w = (want[l.external_variant_id] ??= { good: 0, damaged: 0, restock: false, name: l.name })
    w.good += l.returned
    w.damaged += l.damaged
    w.restock ||= !inventorySync || !l.tracked
  }
  return { want, unlinked }
}

/**
 * Records on Shopify the items a customer sent back from a partly delivered order, once: what Shopify
 * already took off the order (a return or refund made there by hand, or by an earlier run) is not sent
 * again, and a return this app opened but did not finish is finished first.
 */
async function returnStep(ctx: FulfillContext, shopify: () => ShopifyPort, saveSync: (p: Record<string, unknown>) => Promise<unknown>): Promise<Outcome> {
  const inventorySync = !!ctx.settings?.inventory_sync
  const { want, unlinked } = wantedBack(ctx.return_lines ?? [], inventorySync)
  const key = Object.fromEntries(Object.keys(want).sort().map((v) => [v, [want[v].good, want[v].damaged]]))
  if (JSON.stringify(ctx.sync?.store_returned ?? null) === JSON.stringify(key)) return { outcome: 'DONE', result: { returned: 'already' } }
  const skipped = unlinked.length ? ` Not linked to a Shopify product, so not recorded there: ${unlinked.join(', ')}.` : ''
  if (!Object.keys(want).length) {
    await saveSync({ store_returned: key, return_error: '', return_note: skipped.trim() })
    return { outcome: 'DONE', result: { returned: 0 } }
  }

  const ext = ctx.order.external_order_id
  const st = await shopify().returnState(ext)
  const location = ctx.settings?.location_id ?? st.location_id
  // Still to take off the Shopify order, per variant. What Shopify already took off counts against the good ones first.
  const off: Record<string, number> = {}
  for (const l of st.lines) if (l.variant) off[l.variant] = (off[l.variant] ?? 0) + Math.max(l.quantity - l.current, 0)
  const need: Record<string, { n: number; restock: number }> = {}
  for (const [v, w] of Object.entries(want)) {
    const done = off[v] ?? 0
    const good = Math.max(w.good - done, 0)
    const damaged = Math.max(w.damaged - Math.max(done - w.good, 0), 0)
    if (good + damaged > 0) need[v] = { n: good + damaged, restock: w.restock && location ? good : 0 }
  }
  const sent: Record<string, { q: number; r: number }> = {}
  const take = (v: string, q: number) => {
    const r = Math.min(need[v].restock, q)
    need[v].restock -= r
    need[v].n -= q
    sent[v] = { q: (sent[v]?.q ?? 0) + q, r: (sent[v]?.r ?? 0) + r }
    return r
  }
  const variantOf = (lineId: string) => st.lines.find((l) => l.id === lineId)?.variant ?? null
  const open = (v: string | null): v is string => !!v && (need[v]?.n ?? 0) > 0
  const note = `${ctx.order.order_number}: partly delivered, sent back by the customer`
  const made: string[] = []

  if (st.returnable) {
    // A return this app opened on an earlier run but did not finish.
    for (const ret of st.open) {
      const items = ret.lines.flatMap((l) => {
        const v = variantOf(l.line_id)
        if (!open(v) || l.unprocessed <= 0 || !l.rfo_line_id) return []
        const q = Math.min(l.unprocessed, need[v].n)
        return [{ id: l.id, rfo_line_id: l.rfo_line_id, quantity: q, restock: take(v, q) }]
      })
      if (items.length) {
        await shopify().processReturn(ret.id, items, location)
        made.push(`return ${ret.name}`)
      }
    }
    // A new return for the rest.
    const lines = st.returnable.flatMap((f) => {
      const v = variantOf(f.line_id)
      if (!open(v)) return []
      const q = Math.min(f.quantity, need[v].n)
      return [{ fulfillment_line_id: f.id, quantity: q, restock: take(v, q) }]
    })
    if (lines.length) {
      const ret = await shopify().createReturn(ext, lines.map(({ fulfillment_line_id, quantity }) => ({ fulfillment_line_id, quantity })), note)
      const items = lines.map((l) => {
        const rl = ret.lines.find((x) => x.fli_id === l.fulfillment_line_id)
        if (!rl?.rfo_line_id) throw new ChannelError(`Shopify opened return ${ret.name} without its items; it is finished on the next try`)
        return { id: rl.id, rfo_line_id: rl.rfo_line_id, quantity: l.quantity, restock: l.restock }
      })
      await shopify().processReturn(ret.id, items, location)
      made.push(`return ${ret.name}`)
    }
  } else {
    // No permission for Shopify returns: take the items off the order as a refund of nothing.
    const lines = st.lines.flatMap((l) => {
      if (!open(l.variant) || l.refundable <= 0) return []
      const q = Math.min(l.refundable, need[l.variant].n)
      const r = take(l.variant, q)
      return [...(r > 0 ? [{ line_id: l.id, quantity: r, restock: true }] : []), ...(q - r > 0 ? [{ line_id: l.id, quantity: q - r, restock: false }] : [])]
    })
    if (lines.length) {
      await shopify().refundItems(ext, lines, location, note)
      made.push('a refund of 0 (no money moved; the app has no permission for Shopify returns)')
    }
  }

  const what = (rows: Array<[string, number]>) => rows.map(([v, q]) => `${q} × ${want[v].name}`).join(', ')
  const sentRows = Object.entries(sent).filter(([, x]) => x.q > 0)
  const restocked = sentRows.reduce((n, [, x]) => n + x.r, 0)
  const left = Object.entries(need).filter(([, x]) => x.n > 0)
  const parts: string[] = []
  if (sentRows.length) {
    parts.push(`Shopify: ${what(sentRows.map(([v, x]) => [v, x.q]))} recorded as sent back (${made.join(', ')}).`)
    parts.push(restocked > 0
      ? `${restocked} put back in Shopify's stock there${inventorySync ? ' (not counted here when sold, so two-way stock brings it here)' : ' (Shopify keeps its own stock)'}.`
      : inventorySync ? "Shopify's stock is set from here, so nothing is added twice." : 'Damaged items are not put back in stock.')
  } else {
    parts.push(`Shopify already has ${what(Object.entries(want).map(([v, w]) => [v, w.good + w.damaged]))} off the order (returned there by hand). Nothing sent.`)
  }
  if (left.length) parts.push(`Shopify had nothing left to return for ${what(left.map(([v, x]) => [v, x.n]))}.`)
  await saveSync({ store_returned: key, return_error: '', return_note: parts.join(' ') + skipped })
  return { outcome: 'DONE', result: { returned: sentRows.reduce((n, [, x]) => n + x.q, 0), restocked, recorded_as: made } }
}

interface InventoryContext {
  variant_id: string; inventory_item_id: string | null; location_id: string | null; policy: 'FLAG' | 'SAAS_WINS' | 'TWO_WAY'; sync_on: boolean
  desired: number; track_inventory: boolean; last_pushed_qty: number | null; shopify_available: number | null; mismatch_since: string | null; sku: string | null
}

/** Seconds to wait for a Shopify order to arrive before calling a difference "made in Shopify". */
export const GRACE_SECONDS = 60

/**
 * WooCommerce has no fulfilments: the order is marked Completed and the courier,
 * tracking number and (real) tracking link go in an order note, e-mailed to the
 * customer as a customer note when that is on. A note already carrying the
 * tracking number means an earlier attempt got through.
 */
export async function wooFulfillJob(job: Job, rpc: Rpc, woo: () => WooPort, opts: ChannelOpts): Promise<Outcome> {
  const ctx = await rpc<FulfillContext>('channel_fulfillment_context', { p_order_id: job.ref_id })
  const outs = [await wooFulfilStep(job, ctx, rpc, woo, opts)]
  if (ctx.sync) outs.push(await wooStatusStep(job, ctx, rpc, woo))
  return worst(outs)
}

/** The WooCommerce status for our order status (null: leave the store's status as it is). */
export const WOO_STATUS: Record<string, string> = {
  CONFIRMED: 'confirmed', PRE_ORDER: 'confirmed', PROCESSING: 'confirmed', PRODUCTION: 'confirmed', QUALITY_CHECK: 'confirmed',
  PACKING: 'confirmed', READY_TO_SHIP: 'confirmed', SHIPPED: 'shipped', DELIVERED: 'delivered', PARTIALLY_DELIVERED: 'partial-delivered',
  RETURN_REQUESTED: 'returning', RETURNING: 'returning', FAILED_DELIVERY: 'returning', RETURNED: 'returned',
  CANCELLED: 'cancelled', REJECTED_FRAUD: 'cancelled',
}
/** Without the plugin only WooCommerce's own statuses exist. */
const WOO_NATIVE: Record<string, string | null> = {
  confirmed: 'processing', shipped: 'completed', delivered: 'completed', 'partial-delivered': 'completed', completed: 'completed',
  returning: null, returned: null, cancelled: 'cancelled',
}
const WOO_FINAL = ['cancelled', 'refunded', 'failed', 'trash']

export function wooTargetStatus(ctx: Pick<FulfillContext, 'order' | 'settings'>): string | null {
  const status = ctx.order.status
  // With "fulfil on ship" the shipped order is marked Completed (with the tracking note) instead.
  if (status === 'SHIPPED' && ctx.settings?.fulfill_on_ship) return 'completed'
  return WOO_STATUS[status] ?? null
}

/** What goes back into the store's stock: only when the store keeps its own count. */
export function wooRestockLines(ctx: Pick<FulfillContext, 'settings' | 'restock_lines'>, target: string): RestockLine[] {
  if (ctx.settings?.inventory_sync || !['returned', 'partial-delivered', 'delivered', 'returning'].includes(target)) return []
  return (ctx.restock_lines ?? []).filter((l) => l.quantity > 0)
}
const sameRestock = (a: RestockLine[] | null | undefined, b: RestockLine[]) =>
  JSON.stringify((a ?? []).map((l) => [l.external_variant_id, l.sku, l.quantity])) === JSON.stringify(b.map((l) => [l.external_variant_id, l.sku, l.quantity]))

/**
 * Sets the WooCommerce order to our status through the plugin (which adds the statuses
 * WooCommerce lacks and puts returned items back in stock, once per line). Without the
 * plugin, WooCommerce's nearest own status is used and the rest is written as an order note.
 * Nothing is sent when the store already shows it; a cancelled store order is not reopened.
 */
async function wooStatusStep(job: Job, ctx: FulfillContext, rpc: Rpc, woo: () => WooPort): Promise<Outcome> {
  const save = (p: Record<string, unknown>) => rpc('channel_order_sync_update', { p_order_id: job.ref_id, p })
  const target = wooTargetStatus(ctx)
  if (!target || ctx.settings?.status_sync === false) return { outcome: 'DONE', result: { store_status: 'unchanged' } }
  const restock = wooRestockLines(ctx, target)
  if (ctx.sync?.store_status === target && sameRestock(ctx.sync.store_restock, restock)) {
    return { outcome: 'DONE', result: { store_status: target, already: true } }
  }
  const label = target.replace(/-/g, ' ')
  const note = ctx.order.merged_into ? `${label} (merged into ${ctx.order.merged_into})` : label
  try {
    // jsonb numerics can arrive as strings; send only a real 0–100 number.
    const rr = ctx.order.receive_rate == null ? NaN : Number(ctx.order.receive_rate)
    const r = await woo().pluginOrderStatus({ order_id: ctx.order.external_order_id, status: target, note, stock_sync: !!ctx.settings?.inventory_sync, restock,
      ...(Number.isFinite(rr) && rr >= 0 && rr <= 100 && { receive_rate: rr }) })
    await save({ store_status: r.status, store_status_error: '', store_restock: restock, restocked: r.restocked ?? [] })
    return { outcome: 'DONE', result: { store_status: r.status, changed: r.changed, restocked: (r.restocked ?? []).reduce((n, x) => n + (x.added ?? 0), 0) } }
  } catch (error) {
    const e = error as ChannelError
    if (e instanceof ChannelError && e.code === 'NO_PLUGIN') return wooStatusWithoutPlugin(job, ctx, target, rpc, woo)
    const message = e.message
    // The store refused for good (a cancelled order is not reopened, an unknown status): say so, do not retry.
    if (e instanceof ChannelError && (e.status === 409 || e.status === 422 || e.status === 404)) {
      await save({ store_status_error: message })
      return { outcome: 'DONE', result: { store_status: 'refused', error: message } }
    }
    if (retryable(error)) {
      await save({ store_status_error: `${message} — will try again` })
      return { outcome: 'RETRY', error: message }
    }
    await save({ store_status_error: message })
    return { outcome: 'FAILED', error: message }
  }
}

async function wooStatusWithoutPlugin(job: Job, ctx: FulfillContext, target: string, rpc: Rpc, woo: () => WooPort): Promise<Outcome> {
  const save = (p: Record<string, unknown>) => rpc('channel_order_sync_update', { p_order_id: job.ref_id, p })
  const native = WOO_NATIVE[target] ?? null
  try {
    const client = woo()
    const state = await client.orderState(ctx.order.external_order_id)
    const text = `Fullfilio: ${target.replace(/-/g, ' ')}`
    if (WOO_FINAL.includes(state.status) && native !== 'cancelled') {
      await save({ store_status_error: `The order is ${state.status} in WooCommerce, so it was not changed` })
      return { outcome: 'DONE', result: { store_status: state.status } }
    }
    if (native && state.status !== native) await client.setStatus(ctx.order.external_order_id, native)
    if (!state.notes.some((n) => n.note === text)) await client.addNote(ctx.order.external_order_id, text, false)
    await save({ store_status: native ?? state.status, store_status_error: native === null || native !== target
      ? 'Install or update the Fullfilio Connect plugin (1.1 or later) for the exact status and returned stock put back' : '', store_restock: [] })
    return { outcome: 'DONE', result: { store_status: native ?? state.status, plugin: false } }
  } catch (error) {
    const message = (error as Error).message
    if (retryable(error)) {
      await save({ store_status_error: `${message} — will try again` })
      return { outcome: 'RETRY', error: message }
    }
    await save({ store_status_error: message })
    return { outcome: 'FAILED', error: message }
  }
}

/**
 * WooCommerce has no fulfilments: the order is marked Completed and the courier,
 * tracking number and (real) tracking link go in an order note (see wooFulfillJob).
 */
async function wooFulfilStep(job: Job, ctx: FulfillContext, rpc: Rpc, woo: () => WooPort, opts: ChannelOpts): Promise<Outcome> {
  const f = ctx.fulfillment
  const save = (p: Record<string, unknown>) => rpc('channel_fulfillment_update', { p_order_id: job.ref_id, p })
  if (!f || f.status === 'FULFILLED' || f.status === 'SKIPPED') return { outcome: 'DONE', result: { skipped: f?.status ?? 'none' } }
  if (!SHIPPED.includes(ctx.order.status)) {
    await save({ status: 'SKIPPED', error: `Order is ${ctx.order.status.toLowerCase().replace(/_/g, ' ')} — not completed in WooCommerce` })
    return { outcome: 'DONE', result: { skipped: ctx.order.status } }
  }
  const tracking = ctx.shipment?.tracking ?? null
  if (!tracking && !opts.fulfill_without_tracking) {
    await save({ status: 'NEEDS_TRACKING', error: 'No courier tracking number on this order. Add it (book the courier or enter it) and it is sent automatically.' })
    return { outcome: 'DONE', result: { waiting: 'tracking' } }
  }
  const company = ctx.shipment ? (CARRIER[ctx.shipment.provider ?? ''] ?? ctx.shipment.courier) : null
  const url = ctx.shipment?.tracking_url ?? null
  try {
    const client = woo()
    const state = await client.orderState(ctx.order.external_order_id)
    if (['cancelled', 'refunded', 'failed', 'trash'].includes(state.status)) {
      await save({ status: 'SKIPPED', error: `The order is ${state.status} in WooCommerce` })
      return { outcome: 'DONE', result: { skipped: state.status } }
    }
    const email = state.email ?? ctx.order.customer_email
    const notify = opts.notify_customer && !!email
    const earlier = tracking ? state.notes.find((n) => n.note.includes(tracking)) : undefined
    let noteId = earlier?.id ?? null
    if (!noteId) {
      await save({ status: 'PROCESSING', attempted: true, courier: company, tracking_number: tracking, tracking_url: url, shipped_at: ctx.shipment?.shipped_at })
      const text = [`Your order has been shipped${company ? ` with ${company}` : ''}.`, tracking ? `Tracking number: ${tracking}` : null, url ? `Track it here: ${url}` : null]
        .filter(Boolean).join('\n')
      noteId = await client.addNote(ctx.order.external_order_id, text, notify)
    }
    const status = state.status === 'completed' ? state.status : await client.setStatus(ctx.order.external_order_id, 'completed')
    if (status !== 'completed') throw new ChannelError(`WooCommerce left the order ${status}`, 422, 'USER_ERROR')
    await save({
      status: 'FULFILLED', fulfillment_id: `woo-note-${noteId}`, shopify_status: 'completed', error: '', courier: company, tracking_number: tracking, tracking_url: url,
      notify_requested: notify,
      notification_status: !opts.notify_customer ? 'DISABLED' : email ? 'REQUESTED' : 'NO_EMAIL',
      notification_note: !opts.notify_customer ? 'Customer e-mails are turned off for this store'
        : email ? 'WooCommerce was asked to e-mail the tracking note (delivery is not confirmed by WooCommerce)'
          : 'The order has no customer e-mail, so WooCommerce cannot send the note',
    })
    return { outcome: 'DONE', result: { note_id: noteId, adopted: !!earlier } }
  } catch (error) {
    const message = (error as Error).message
    if (retryable(error)) {
      await save({ status: 'PENDING', error: `${message} — will try again` })
      return { outcome: 'RETRY', error: message }
    }
    await save({ status: 'FAILED', error: message })
    return { outcome: 'FAILED', error: message }
  }
}

export interface PricePort {
  setPrice(target: { productId: string; variantId: string }, price: string, compareAt: string | null): Promise<{ price: string | null; compareAt: string | null }>
}
interface PriceContext {
  variant_id: string; external_variant_id: string; external_product_id: string | null; platform: string; sync_on: boolean
  price: number | string | null; compare_at: number | string | null; store_price: number | string | null; store_compare_at: number | string | null; sku: string | null
}
const amount = (v: number | string | null): string | null => (v === null || v === undefined || v === '' ? null : Number(v).toFixed(2))

/** A price changed here: set on the store (Shopify: price and compare-at; WooCommerce: regular and sale price). */
export async function priceJob(job: Job, rpc: Rpc, store: () => PricePort, name = 'Shopify'): Promise<Outcome> {
  const ctx = await rpc<PriceContext | null>('channel_price_context', { p_channel_id: job.channel_id, p_variant_id: job.ref_id })
  const save = (p: Record<string, unknown>) => rpc('channel_price_update', { p_channel_id: job.channel_id, p_variant_id: job.ref_id, p })
  if (!ctx || !ctx.sync_on) return { outcome: 'DONE', result: { skipped: 'price sync is off' } }
  const price = amount(ctx.price)
  if (price === null) {
    await save({ status: 'OK' })
    return { outcome: 'DONE', result: { skipped: 'no price here' } }
  }
  if (!ctx.external_product_id) {
    await save({ status: 'FAILED', error: `Not linked to a ${name} product; read the catalog again` })
    return { outcome: 'FAILED', error: `not linked to a ${name} product` }
  }
  const compareAt = amount(ctx.compare_at)
  try {
    await store().setPrice({ productId: ctx.external_product_id, variantId: ctx.external_variant_id }, price, compareAt)
    await save({ status: 'OK', price, compare_at: compareAt })
    return { outcome: 'DONE', result: { price, compare_at: compareAt, was: amount(ctx.store_price), was_compare_at: amount(ctx.store_compare_at) } }
  } catch (error) {
    const message = (error as Error).message
    if (retryable(error)) {
      await save({ status: 'PENDING', error: `${message} — will try again` })
      return { outcome: 'RETRY', error: message }
    }
    await save({ status: 'FAILED', error: message })
    return { outcome: 'FAILED', error: message }
  }
}

export async function inventoryJob(job: Job, rpc: Rpc, shopify: () => StockPort, now = Date.now(), store = 'Shopify'): Promise<Outcome> {
  const ctx = await rpc<InventoryContext | null>('channel_inventory_context', { p_channel_id: job.channel_id, p_variant_id: job.ref_id })
  const save = (p: Record<string, unknown>) => rpc('channel_inventory_update', { p_channel_id: job.channel_id, p_variant_id: job.ref_id, p })
  if (!ctx || !ctx.sync_on || !ctx.location_id || !ctx.inventory_item_id) return { outcome: 'DONE', result: { skipped: 'not synced' } }
  if (!ctx.track_inventory) {
    await save({ sync_status: 'UNTRACKED', error: '' })
    return { outcome: 'DONE', result: { skipped: 'stock not counted here' } }
  }
  try {
    const client = shopify()
    const current = await client.available(ctx.inventory_item_id, ctx.location_id)
    if (current === ctx.desired) {
      await save({ shopify_available: current, last_pushed_qty: current, sync_status: 'OK', error: '' })
      return { outcome: 'DONE', result: { in_step: current } }
    }
    const external = !job.payload.force && ctx.last_pushed_qty !== null && current !== ctx.last_pushed_qty
    if (external) {
      const since = ctx.mismatch_since ? Date.parse(ctx.mismatch_since) : null
      if (since === null || now - since < GRACE_SECONDS * 1000) {
        await save({ shopify_available: current, sync_status: 'MISMATCH', error: `Changed in ${store} (${ctx.last_pushed_qty} → ${current}); checking again shortly` })
        return { outcome: 'RETRY', error: 'changed in the store — checking for about a minute so an order is not counted twice', delay: GRACE_SECONDS }
      }
      // Two-way: the store's change is applied here (as the difference), then
      // the result is sent back only if it differs (no loop).
      if (ctx.policy === 'TWO_WAY') {
        const r = await rpc<{ status: string; change?: number }>('channel_inventory_adopt_change', { p_channel_id: job.channel_id, p_variant_id: job.ref_id, p_store_qty: current })
        return { outcome: 'DONE', result: { taken_from_store: current, change: r?.change ?? 0 } }
      }
      if (ctx.policy !== 'SAAS_WINS') {
        await save({ shopify_available: current, sync_status: 'MISMATCH',
          error: `Changed in ${store} to ${current} (we last set ${ctx.last_pushed_qty}; ours is ${ctx.desired}). Review it under Reconcile.` })
        return { outcome: 'DONE', result: { flagged: current } }
      }
    }
    // Shopify remembers a key for 24 hours and answers a repeat with the old
    // result without changing anything, so the same "4 → 5" twice in a day
    // must not share a key: one key per attempt (Shopify's own HTTP retries
    // of this call still reuse it).
    const key = `inv-${job.id}-${job.attempts}-${crypto.randomUUID().slice(0, 8)}-${current ?? 'none'}-${ctx.desired}`
    await client.setAvailable(ctx.inventory_item_id, ctx.location_id, ctx.desired, current, key)
    await save({ shopify_available: ctx.desired, last_pushed_qty: ctx.desired, sync_status: 'OK', error: '' })
    return { outcome: 'DONE', result: { set: ctx.desired, from: current } }
  } catch (error) {
    const e = error as ChannelError
    if (e instanceof ChannelError && e.code === 'STALE') {
      await save({ sync_status: 'PENDING', error: `${store} changed while we were updating; trying again` })
      return { outcome: 'RETRY', error: e.message, delay: 15 }
    }
    if (retryable(error)) {
      await save({ sync_status: 'PENDING', error: `${e.message} — will try again` })
      return { outcome: 'RETRY', error: e.message }
    }
    await save({ sync_status: 'FAILED', error: e.message })
    return { outcome: 'FAILED', error: e.message }
  }
}
