import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sent: Array<{ shipment: string; event: string }> = []
const uploads: string[] = []
vi.mock('@/services/own-delivery', () => ({
  riderLogCall: vi.fn(async (id: string) => { sent.push({ shipment: id, event: 'call' }) }),
  riderRecordOutcome: vi.fn(async (id: string, p: { event_key: string }) => { sent.push({ shipment: id, event: p.event_key }); return { result: 'DONE' } }),
  uploadProofPhoto: vi.fn(async (id: string) => { uploads.push(id); return `m/${id}/p.jpg` }),
}))

// The module keeps its state across tests: import it once, with a stand-in window and a phone that is offline.
const listeners: Record<string, () => void> = {}
vi.stubGlobal('window', {
  addEventListener: (n: string, f: () => void) => { listeners[n] = f },
  removeEventListener: () => undefined,
  setInterval: () => 0,
  clearInterval: () => undefined,
})
vi.stubGlobal('navigator', { onLine: true })
const q = await import('./offline-queue')

const A = q.ownerKey('rider-a', 'shop-1')!
const B = q.ownerKey('rider-b', 'shop-1')!
const outcome = (key: string, shipment: string) => ({
  event_key: key, kind: 'outcome' as const, shipment_id: shipment, order_number: '1001', p: { outcome: 'DELIVERED' }, photo: new Blob(['x']), created_at: Date.now(),
})

describe('rider offline queue: one sign-in per entry', () => {
  let stop: () => void = () => undefined
  beforeEach(() => { sent.length = 0; uploads.length = 0 })
  afterEach(() => stop())

  it('needs both a user and a business for an owner', () => {
    expect(q.ownerKey('u', null)).toBeNull()
    expect(q.ownerKey(null, 'm')).toBeNull()
    expect(q.belongsTo({ owner: undefined }, A)).toBe(false)
    expect(q.belongsTo({ owner: A }, null)).toBe(false)
    expect(q.belongsTo({ owner: A }, A)).toBe(true)
  })

  it("never sends or uploads rider A's waiting outcome under rider B, and sends it when A is back", async () => {
    stop = q.startQueue(A)
    ;(globalThis.navigator as { onLine: boolean }).onLine = false
    const { riderRecordOutcome } = await import('@/services/own-delivery')
    vi.mocked(riderRecordOutcome).mockRejectedValueOnce(new Error('Failed to fetch'))
    await q.enqueue(outcome('a-1', 'ship-1'))
    expect(sent).toEqual([])
    stop()

    ;(globalThis.navigator as { onLine: boolean }).onLine = true
    stop = q.startQueue(B)
    await q.flush()
    expect(sent).toEqual([])
    expect(uploads).toEqual(['ship-1']) // A's own try before the signal dropped; nothing for B
    stop()

    stop = q.startQueue(A)
    await q.flush()
    expect(sent).toEqual([{ shipment: 'ship-1', event: 'a-1' }])
  })

  it('refuses to record anything while nobody is signed in', async () => {
    await expect(q.enqueue(outcome('x-1', 'ship-9'))).rejects.toThrow(/sign in again/)
  })
})
