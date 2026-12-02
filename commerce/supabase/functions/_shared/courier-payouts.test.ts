import { describe, expect, it, vi } from 'vitest'
import { normalizePayment, paymentList, payoutParcels } from './courier/payouts.ts'
import { exchangeConsignment, mapPathaoStatus, PathaoProvider, SteadfastProvider } from './courier/providers.ts'
import { mapPathaoEvent } from './courier/webhooks.ts'

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// The shapes below are the ones Steadfast's own package and an SDK show (their README examples); the parts
// Steadfast does not document (which amount is paid, how parcels are listed) are read defensively.
describe('COD wallet: Steadfast payments', () => {
  it('finds the list of payments in the usual shapes', () => {
    const p = { payment_id: 'SFC-1', amount: 10 }
    expect(paymentList({ status: 1, payments: [p] })).toEqual([p])
    expect(paymentList([p])).toEqual([p])
    expect(paymentList({ data: [p] })).toEqual([p])
    expect(paymentList({ data: { data: [p] } })).toEqual([p])
    expect(paymentList({ payments: { data: [p] } })).toEqual([p])
    expect(paymentList({ payments: [] })).toEqual([])
    expect(paymentList(null)).toEqual([])
  })

  it('reads a ready payment (Dhaka time) and a paid one; the amount is total, else amount', () => {
    expect(normalizePayment({ payment_id: 'SFC-23618228', amount: 1, method: 'Cash', due_bills: 0, paid_bills: 0, charges: 0, total: 1,
      status_label: 'ready', created_at: '2026-02-27 16:08:24', ready_at: '2026-02-27 16:27:20', paid_at: null })).toEqual({
      external_id: 'SFC-23618228', status: 'READY', amount: 1, method: 'Cash', ready_at: '2026-02-27T10:27:20.000Z', paid_at: null,
      payload: { payment_id: 'SFC-23618228', amount: 1, method: 'Cash', due_bills: 0, paid_bills: 0, charges: 0, total: 1,
        status_label: 'ready', created_at: '2026-02-27 16:08:24', ready_at: '2026-02-27 16:27:20', paid_at: null },
    })
    const paid = normalizePayment({ payment: { payment_id: 'SFC-88213', amount: 12450, method: 'bKash', charges: 124, total: 12450, status_label: 'Paid' } })
    expect(paid).toMatchObject({ external_id: 'SFC-88213', status: 'PAID', amount: 12450, method: 'bKash', paid_at: null })
    expect(normalizePayment({ payment_id: 'X', amount: '1,520.50', paid_at: '2026-12-03 15:00:00' })).toMatchObject({
      status: 'PAID', amount: 1520.5, paid_at: '2026-12-03T09:00:00.000Z' })
    expect(normalizePayment({ payment_id: 'Y', total: 5, status_label: 'Unpaid' })?.status).toBe('READY')
    expect(normalizePayment({ amount: 5 })).toBeNull()
  })

  it('lists the parcels of a payment: its consignments, or any list naming parcels; duplicates once', () => {
    expect(payoutParcels({ payment_id: 'SFC-1', consignments: [
      { consignment_id: 1424107, invoice: '1046', cod_amount: '1,750', delivery_charge: 70, cod_charge: 17.5, status: 'delivered' },
      { consignment_id: 1424107, invoice: '1046' },
      { tracking_code: 'DA24A1290', invoice: '1051' },
    ] })).toEqual([
      { consignment_id: '1424107', order_ref: '1046', courier_status: 'delivered', cod_collected: 1750, delivery_fee: 70, return_fee: null, cod_fee: 17.5, other_fee: null, payout: null },
      { consignment_id: 'DA24A1290', order_ref: '1051', courier_status: null, cod_collected: null, delivery_fee: null, return_fee: null, cod_fee: null, other_fee: null, payout: null },
    ])
    expect(payoutParcels({ status: 200, payment: { payment_id: 'SFC-2', paid_bills: [{ cid: 'C9', invoice: '1100', collected_amount: 990 }] } }))
      .toEqual([expect.objectContaining({ consignment_id: 'C9', order_ref: '1100', cod_collected: 990 })])
    expect(payoutParcels({ payment_id: 'SFC-3', total: 9 })).toEqual([])
  })

  it('the provider reads the balance, a page of payments and one payment with its parcels', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ status: 200, current_balance: 4820 }))
      .mockResolvedValueOnce(jsonResponse({ status: 1, message: 'Fetched successfully!', payments: [{ payment_id: 'SFC-88213', total: 12450, status_label: 'Paid' }] }))
      .mockResolvedValueOnce(jsonResponse({ status: 200, payment: { payment_id: 'SFC-88213', total: 12450, status_label: 'Paid' },
        consignments: [{ consignment_id: 77, invoice: '1046', cod_amount: 1750 }] }))
    const sf = new SteadfastProvider({ apiKey: 'k', secretKey: 's' }, fetchFn)
    expect(await sf.getBalance()).toBe(4820)
    expect(await sf.listPayments(2)).toEqual([expect.objectContaining({ external_id: 'SFC-88213', status: 'PAID', amount: 12450 })])
    const one = await sf.getPayment('SFC-88213')
    expect(one).toMatchObject({ external_id: 'SFC-88213', status: 'PAID', parcels: [{ consignment_id: '77', order_ref: '1046', cod_collected: 1750 }] })
    expect(fetchFn.mock.calls.map((c) => c[0])).toEqual([
      'https://portal.packzy.com/api/v1/get_balance',
      'https://portal.packzy.com/api/v1/payments?page=2',
      'https://portal.packzy.com/api/v1/payments/SFC-88213',
    ])
    expect(fetchFn.mock.calls[0][1].headers).toMatchObject({ 'Api-Key': 'k', 'Secret-Key': 's' })
  })

  it('a refused call says so, with Steadfast named', async () => {
    const sf = new SteadfastProvider({ apiKey: 'k', secretKey: 's' }, vi.fn().mockResolvedValue(jsonResponse({ message: 'Unauthorized' }, 401)))
    await expect(sf.listPayments()).rejects.toThrow('Steadfast: Unauthorized')
  })
})

// Pathao's own exchange (1 Dec 2026): its merchant panel's "Exchange" button on a delivered parcel sends
// POST merchant.pathao.com/api/v1/order/exchange {consignment_id, collectable_amount, special_instruction} with the
// header source: merchant_exchange, signed in to the panel (read from the panel's own code).
describe('Pathao exchange on the delivered consignment', () => {
  const cfg = { clientId: 'c', clientSecret: 's', username: 'shop@example.com', password: 'pw', storeId: '1' }

  it('signs in to the merchant panel and sends what its Exchange button sends', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'panel-token', token_type: 'Bearer' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Exchange order created', type: 'success', data: { consignment_id: 'DX021226ABC123' } }))
    const p = new PathaoProvider({ ...cfg, username: 'one@example.com' }, fetchFn)
    const made = await p.createExchange({ consignmentId: 'DI301126Z73DZ9', collectAmount: 120.4, note: 'EXCHANGE for order 1046. Collect Tk 120.' })
    expect(made.consignmentId).toBe('DX021226ABC123')
    expect(fetchFn.mock.calls[0][0]).toBe('https://merchant.pathao.com/api/v1/login')
    expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual({ username: 'one@example.com', password: 'pw' })
    const [url, init] = fetchFn.mock.calls[1]
    expect(url).toBe('https://merchant.pathao.com/api/v1/order/exchange')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer panel-token', source: 'merchant_exchange', 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({ consignment_id: 'DI301126Z73DZ9', collectable_amount: 120, special_instruction: 'EXCHANGE for order 1046. Collect Tk 120.' })
  })

  it('no instruction is left out; an answer naming only the original gives no new id; Pathao\'s refusal is said', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 't2' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'ok', data: { consignment_id: 'DI301126Z73DZ9' } }))
    const p = new PathaoProvider({ ...cfg, username: 'two@example.com' }, fetchFn)
    expect((await p.createExchange({ consignmentId: 'DI301126Z73DZ9', collectAmount: 0 })).consignmentId).toBeNull()
    expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toEqual({ consignment_id: 'DI301126Z73DZ9', collectable_amount: 0 })

    const refused = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 't3' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'The given data was invalid.', errors: { consignment_id: ['This order is not exchangeable'] } }, 422))
    await expect(new PathaoProvider({ ...cfg, username: 'three@example.com' }, refused).createExchange({ consignmentId: 'X1', collectAmount: 10 }))
      .rejects.toThrow('Pathao: This order is not exchangeable')
    const badLogin = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'Invalid credentials' }, 422))
    await expect(new PathaoProvider({ ...cfg, username: 'four@example.com' }, badLogin).createExchange({ consignmentId: 'X1', collectAmount: 10 }))
      .rejects.toThrow(/did not accept the email or password/)
    await expect(new PathaoProvider({ ...cfg, sandbox: true }, vi.fn()).createExchange({ consignmentId: 'X1', collectAmount: 10 }))
      .rejects.toThrow(/live Pathao account/)
  })

  it('a stale panel sign-in is renewed once', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'old' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Unauthenticated.' }, 401))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'new' }))
      .mockResolvedValueOnce(jsonResponse({ data: { exchange_consignment_id: 'DX9' } }))
    const p = new PathaoProvider({ ...cfg, username: 'five@example.com' }, fetchFn)
    expect((await p.createExchange({ consignmentId: 'DI1', collectAmount: 5 })).consignmentId).toBe('DX9')
    expect(fetchFn.mock.calls[3][1].headers.Authorization).toBe('Bearer new')
  })

  it('Pathao\'s "Exchange" status and event count as delivered (not returning)', () => {
    expect(mapPathaoStatus('Exchange')).toBe('DELIVERED')
    expect(mapPathaoEvent('order.exchanged')).toBe('DELIVERED')
    expect(exchangeConsignment({ data: { order: { consignment_id: 'DI1' }, new_consignment_id: 'DX2' } }, 'DI1')).toBe('DX2')
    expect(exchangeConsignment({ message: 'done' }, 'DI1')).toBeNull()
  })
})
