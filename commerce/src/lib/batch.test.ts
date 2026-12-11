import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { batcher, refresher } from './batch'

describe('batcher', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('hands over a burst of calls once, in order, after the window', () => {
    const flush = vi.fn()
    const b = batcher<number>(flush, 600)
    for (let i = 0; i < 200; i++) b.push(i)
    expect(flush).not.toHaveBeenCalled()
    vi.advanceTimersByTime(600)
    expect(flush).toHaveBeenCalledTimes(1)
    expect(flush.mock.calls[0][0]).toHaveLength(200)
    expect(flush.mock.calls[0][0][199]).toBe(199)
  })

  it('starts a new window for calls after a flush, and drops pending calls on cancel', () => {
    const flush = vi.fn()
    const b = batcher<string>(flush, 100)
    b.push('a')
    vi.advanceTimersByTime(100)
    b.push('b')
    vi.advanceTimersByTime(100)
    expect(flush.mock.calls.map((c) => c[0])).toEqual([['a'], ['b']])
    b.push('c')
    b.cancel()
    vi.advanceTimersByTime(500)
    expect(flush).toHaveBeenCalledTimes(2)
  })
})

// Error #16103 (11 Dec 2026): a courier sync updating orders one by one made every open admin tab re-read its lists,
// counts and dashboard about twice a second, and the small database timed out under the pile of reads.
describe('refresher', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('a minute of order updates, one every 200 ms, refreshes the page a handful of times, not 300', () => {
    const flush = vi.fn()
    const r = refresher(flush, { hidden: () => false, onShow: () => () => undefined })
    for (let i = 0; i < 300; i++) { r.push(); vi.advanceTimersByTime(200) }
    vi.advanceTimersByTime(20_000)
    // The first change shows within a second; after that at most once every 15 seconds.
    expect(flush.mock.calls.length).toBeLessThanOrEqual(6)
    expect(flush.mock.calls.length).toBeGreaterThanOrEqual(4)
  })

  it('one change still shows within a second', () => {
    const flush = vi.fn()
    const r = refresher(flush, { hidden: () => false, onShow: () => () => undefined })
    r.push()
    vi.advanceTimersByTime(700)
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('a hidden tab does not read anything until it is shown, then once', () => {
    const flush = vi.fn()
    let hidden = true
    let show: () => void = () => undefined
    const r = refresher(flush, { hidden: () => hidden, onShow: (fn) => { show = fn; return () => undefined } })
    for (let i = 0; i < 50; i++) { r.push(); vi.advanceTimersByTime(1_000) }
    expect(flush).not.toHaveBeenCalled()
    hidden = false
    show()
    vi.advanceTimersByTime(700)
    expect(flush).toHaveBeenCalledTimes(1)
  })
})
