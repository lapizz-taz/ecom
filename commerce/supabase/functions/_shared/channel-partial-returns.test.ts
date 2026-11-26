import { describe, expect, it, vi } from 'vitest'
import { ChannelError } from './channels/common.ts'
import { openReturn, type ReturnState } from './channels/shopify.ts'
import { fulfillJob, type Job, type ReturnLine, type ShopifyPort, wantedBack } from './channels/sync.ts'

// Shopify, partly delivered (26 Nov 2026, Atheron #1066): Delivered, the items sent back recorded on Shopify
// once received here (a return, or a refund of nothing without the returns permission), paid, and stock that
// changes once.

const job: Job = { id: 'j1', channel_id: 'c1', kind: 'FULFILL', ref_id: 'o1', attempts: 1, payload: {} }
const opts = { notify_customer: true, fulfill_without_tracking: false }
const LOC = 'gid://shopify/Location/1'
const L: ReturnLine = { external_variant_id: '980', name: 'Sunset I · L', returned: 1, damaged: 0, tracked: true }
const M: ReturnLine = { external_variant_id: '948', name: 'Sunset I · M', returned: 0, damaged: 0, tracked: true }

function ctx(over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) {
  return {
    order: { id: 'o1', order_number: '1016', status: 'PARTIALLY_DELIVERED', external_order_id: '18999689969945', customer_email: null, payment_method: 'COD',
      delivered_at: '2026-11-09T09:00:00Z', was_delivered: true },
    fulfillment: { status: 'FULFILLED', tracking_number: 'DL1', fulfillment_id: 'F9', delivered_status: 'PENDING' },
    delivered_target: 'F9', shipment: null, lines: [], status_tag: null, merged_tag: null,
    sync: { cancel_status: null, paid_status: null, status_tag: 'Fullfilio', events: {}, store_returned: null },
    settings: { inventory_sync: true, mark_paid_on_delivery: true, status_tags: false, courier_events: true, import_tag: true, location_id: LOC, ...settings },
    return_lines: [M, L],
    ...over,
  }
}

const shop = (over: Partial<ReturnState> = {}): ReturnState => ({
  lines: [
    { id: 'LI-L', variant: '980', quantity: 1, current: 1, refundable: 1 },
    { id: 'LI-M', variant: '948', quantity: 1, current: 1, refundable: 1 },
  ],
  returnable: [{ id: 'FLI-L', line_id: 'LI-L', quantity: 1 }, { id: 'FLI-M', line_id: 'LI-M', quantity: 1 }],
  open: [], location_id: LOC,
  ...over,
})

function rig(c: unknown, port: Partial<ShopifyPort>) {
  const sync: Array<Record<string, unknown>> = []
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'channel_fulfillment_context') return c
    if (fn === 'channel_order_sync_update') sync.push(args.p as Record<string, unknown>)
    return null
  }) as never
  const full: Partial<ShopifyPort> = {
    markDelivered: vi.fn(async () => ({ id: 'ev1', existing: false })),
    markPaid: vi.fn(async () => 'PAID'),
    orderState: vi.fn(async () => ({ cancelled: false, financialStatus: 'PENDING', tags: ['Fullfilio'], fulfilled: true })),
    updateTags: vi.fn(async () => undefined),
    createReturn: vi.fn(async () => ({ id: 'R1', name: '#1066-R1', mine: true, lines: [{ id: 'RLI-L', line_id: 'LI-L', fli_id: 'FLI-L', unprocessed: 1, rfo_line_id: 'RFO-L' }] })),
    processReturn: vi.fn(async () => undefined),
    refundItems: vi.fn(async () => 'gid://shopify/Refund/1'),
    ...port,
  }
  return { rpc, sync, port: full, shopify: () => full as ShopifyPort, saved: () => sync.find((p) => 'store_returned' in p) }
}

describe('what the customer sent back, per Shopify variant', () => {
  it('adds lines up, keeps damaged apart, and restocks on Shopify only when this app does not set its count for that item', () => {
    expect(wantedBack([L, M], true)).toEqual({ want: { 980: { good: 1, damaged: 0, restock: false, name: 'Sunset I · L' } }, unlinked: [] })
    expect(wantedBack([L], false).want['980'].restock).toBe(true)
    expect(wantedBack([{ ...L, tracked: false }], true).want['980'].restock).toBe(true)
    expect(wantedBack([L, { ...L, returned: 0, damaged: 2 }], true).want['980']).toMatchObject({ good: 1, damaged: 2 })
    expect(wantedBack([{ ...L, external_variant_id: null }], true)).toEqual({ want: {}, unlinked: ['Sunset I · L'] })
  })
})

describe('Shopify: a partly delivered order', () => {
  it('Delivered, the L recorded as a Shopify return without restocking there (stock is set from here), marked paid; once', async () => {
    const r = rig(ctx(), { returnState: vi.fn(async () => shop()) })
    expect(await fulfillJob(job, r.rpc, r.shopify, opts)).toMatchObject({ outcome: 'DONE', result: { returned: 1, restocked: 0 } })
    expect(r.port.markDelivered).toHaveBeenCalledExactlyOnceWith('F9', '2026-11-09T09:00:00Z')
    expect(r.port.createReturn).toHaveBeenCalledExactlyOnceWith('18999689969945', [{ fulfillment_line_id: 'FLI-L', quantity: 1 }], expect.stringContaining('1016'))
    expect(r.port.processReturn).toHaveBeenCalledExactlyOnceWith('R1', [{ id: 'RLI-L', rfo_line_id: 'RFO-L', quantity: 1, restock: 0 }], LOC)
    expect(r.port.refundItems).not.toHaveBeenCalled()
    expect(r.port.markPaid).toHaveBeenCalledExactlyOnceWith('18999689969945')
    expect(r.saved()).toMatchObject({ store_returned: { 980: [1, 0] }, return_error: '',
      return_note: expect.stringMatching(/1 × Sunset I · L recorded as sent back \(return #1066-R1\).*nothing is added twice/) })

    // The next run (anything else changed on the order): nothing about the return is sent again.
    const again = rig(ctx({ sync: { cancel_status: null, paid_status: 'MARKED', status_tag: 'Fullfilio', events: {}, store_returned: { 980: [1, 0] } },
      fulfillment: { status: 'FULFILLED', tracking_number: 'DL1', fulfillment_id: 'F9', delivered_status: 'MARKED' } }), { returnState: vi.fn() })
    expect(await fulfillJob(job, again.rpc, again.shopify, opts)).toMatchObject({ outcome: 'DONE' })
    expect(again.port.returnState).not.toHaveBeenCalled()
    expect(again.port.createReturn).not.toHaveBeenCalled()
    expect(again.port.markPaid).not.toHaveBeenCalled()
  })

  it('already returned by hand in Shopify (like #1066): nothing is sent, and the order log says so', async () => {
    const r = rig(ctx(), { returnState: vi.fn(async () => shop({ lines: [
      { id: 'LI-L', variant: '980', quantity: 1, current: 0, refundable: 0 }, { id: 'LI-M', variant: '948', quantity: 1, current: 1, refundable: 1 }],
    returnable: [{ id: 'FLI-M', line_id: 'LI-M', quantity: 1 }] })) })
    expect(await fulfillJob(job, r.rpc, r.shopify, opts)).toMatchObject({ outcome: 'DONE', result: { returned: 0 } })
    expect(r.port.createReturn).not.toHaveBeenCalled()
    expect(r.port.processReturn).not.toHaveBeenCalled()
    expect(r.port.refundItems).not.toHaveBeenCalled()
    expect(r.saved()).toMatchObject({ store_returned: { 980: [1, 0] }, return_note: expect.stringMatching(/already has 1 × Sunset I · L off the order.*Nothing sent/) })
  })

  it('stock sync off: Shopify restocks the good ones itself (damaged ones are not), at the store location', async () => {
    const both = [M, { ...L, returned: 1, damaged: 1 }]
    const ret = { id: 'R2', name: '#1066-R2', mine: true, lines: [{ id: 'RLI-L', line_id: 'LI-L', fli_id: 'FLI-L', unprocessed: 2, rfo_line_id: 'RFO-L' }] }
    const r = rig(ctx({ return_lines: both }, { inventory_sync: false }), {
      returnState: vi.fn(async () => shop({ lines: [{ id: 'LI-L', variant: '980', quantity: 2, current: 2, refundable: 2 }], returnable: [{ id: 'FLI-L', line_id: 'LI-L', quantity: 2 }] })),
      createReturn: vi.fn(async () => ret),
    })
    expect(await fulfillJob(job, r.rpc, r.shopify, opts)).toMatchObject({ outcome: 'DONE', result: { returned: 2, restocked: 1 } })
    expect(r.port.processReturn).toHaveBeenCalledExactlyOnceWith('R2', [{ id: 'RLI-L', rfo_line_id: 'RFO-L', quantity: 2, restock: 1 }], LOC)
    expect(r.saved()).toMatchObject({ store_returned: { 980: [1, 1] }, return_note: expect.stringMatching(/1 put back in Shopify's stock there \(Shopify keeps its own stock\)/) })
  })

  it('a line that never counted stock here (sold before stock was counted): Shopify restocks it, and two-way stock brings it here', async () => {
    const r = rig(ctx({ return_lines: [{ ...L, tracked: false }] }), { returnState: vi.fn(async () => shop()) })
    await fulfillJob(job, r.rpc, r.shopify, opts)
    expect(r.port.processReturn).toHaveBeenCalledWith('R1', [{ id: 'RLI-L', rfo_line_id: 'RFO-L', quantity: 1, restock: 1 }], LOC)
    expect(r.saved()?.return_note).toMatch(/not counted here when sold, so two-way stock brings it here/)
  })

  it('no permission for Shopify returns: the L is taken off the order as a refund of nothing, not restocked there', async () => {
    const r = rig(ctx(), { returnState: vi.fn(async () => shop({ returnable: null })) })
    expect(await fulfillJob(job, r.rpc, r.shopify, opts)).toMatchObject({ outcome: 'DONE', result: { returned: 1 } })
    expect(r.port.createReturn).not.toHaveBeenCalled()
    expect(r.port.refundItems).toHaveBeenCalledExactlyOnceWith('18999689969945', [{ line_id: 'LI-L', quantity: 1, restock: false }], LOC, expect.stringContaining('1016'))
    expect(r.saved()?.return_note).toMatch(/a refund of 0 \(no money moved; the app has no permission for Shopify returns\)/)

    // Good and damaged of one line, stock sync off: one part restocked, one not.
    const two = rig(ctx({ return_lines: [{ ...L, returned: 1, damaged: 1 }] }, { inventory_sync: false }),
      { returnState: vi.fn(async () => shop({ returnable: null, lines: [{ id: 'LI-L', variant: '980', quantity: 2, current: 2, refundable: 2 }] })) })
    await fulfillJob(job, two.rpc, two.shopify, opts)
    expect(two.port.refundItems).toHaveBeenCalledWith('18999689969945', [{ line_id: 'LI-L', quantity: 1, restock: true }, { line_id: 'LI-L', quantity: 1, restock: false }], LOC, expect.any(String))
  })

  it('a return this app opened on an earlier run but did not finish is finished, not opened twice', async () => {
    const open = openReturn({ id: 'R1', name: '#1066-R1', status: 'OPEN',
      returnLineItems: { nodes: [{ id: 'RLI-L', unprocessedQuantity: 1, returnReasonNote: 'Fullfilio: 1016: partly delivered', fulfillmentLineItem: { id: 'FLI-L', lineItem: { id: 'LI-L' } } }] },
      reverseFulfillmentOrders: { nodes: [{ lineItems: { nodes: [{ id: 'RFO-L', fulfillmentLineItem: { id: 'FLI-L' } }] } }] } })
    expect(open).toMatchObject({ mine: true, lines: [{ id: 'RLI-L', line_id: 'LI-L', fli_id: 'FLI-L', unprocessed: 1, rfo_line_id: 'RFO-L' }] })
    const r = rig(ctx(), { returnState: vi.fn(async () => shop({ open: [open], returnable: [{ id: 'FLI-M', line_id: 'LI-M', quantity: 1 }] })) })
    expect(await fulfillJob(job, r.rpc, r.shopify, opts)).toMatchObject({ outcome: 'DONE', result: { returned: 1 } })
    expect(r.port.processReturn).toHaveBeenCalledExactlyOnceWith('R1', [{ id: 'RLI-L', rfo_line_id: 'RFO-L', quantity: 1, restock: 0 }], LOC)
    expect(r.port.createReturn).not.toHaveBeenCalled()
  })

  it('Shopify busy: tried again later (nothing saved as recorded, no tags yet); refused: the reason is saved and the order needs attention', async () => {
    const busy = rig(ctx(), { returnState: vi.fn(async () => { throw new ChannelError('Shopify did not answer in time') }) })
    expect(await fulfillJob(job, busy.rpc, busy.shopify, opts)).toMatchObject({ outcome: 'RETRY' })
    expect(busy.saved()).toBeUndefined()
    expect(busy.sync).toContainEqual({ return_error: 'Shopify did not answer in time — will try again' })
    expect(busy.port.updateTags).not.toHaveBeenCalled()

    const denied = rig(ctx(), { returnState: vi.fn(async () => shop()), createReturn: vi.fn(async () => { throw new ChannelError('Shopify refused: the app needs write_returns.', 403, 'ACCESS_DENIED') }) })
    expect(await fulfillJob(job, denied.rpc, denied.shopify, opts)).toMatchObject({ outcome: 'FAILED' })
    expect(denied.sync).toContainEqual({ return_error: 'Shopify refused: the app needs write_returns.' })
  })

  it('switched off, nothing received back yet, or not partly delivered: no return is sent', async () => {
    for (const c of [ctx({}, { partial_returns: false }), ctx({ return_lines: [] }),
      ctx({ order: { id: 'o1', order_number: '1016', status: 'DELIVERED', external_order_id: '1', customer_email: null, payment_method: 'COD' } })]) {
      const r = rig(c, { returnState: vi.fn(async () => shop()) })
      await fulfillJob(job, r.rpc, r.shopify, opts)
      expect(r.port.returnState).not.toHaveBeenCalled()
    }
  })

  it('an item not linked to a Shopify product is skipped and said in the log', async () => {
    const r = rig(ctx({ return_lines: [{ ...L, external_variant_id: null }] }), { returnState: vi.fn() })
    expect(await fulfillJob(job, r.rpc, r.shopify, opts)).toMatchObject({ outcome: 'DONE' })
    expect(r.port.returnState).not.toHaveBeenCalled()
    expect(r.saved()).toMatchObject({ store_returned: {}, return_note: expect.stringMatching(/Not linked to a Shopify product.*Sunset I · L/) })
  })
})
