import { describe, expect, it, vi } from 'vitest'
import { normalizePayment, paymentList, payoutParcels } from './courier/payouts.ts'
import { SteadfastProvider } from './courier/providers.ts'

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
