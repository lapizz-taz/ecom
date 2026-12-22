import { afterEach, describe, expect, it, vi } from 'vitest'
import { freshPicture, resetFreshPictures } from './fresh-picture'

afterEach(() => { resetFreshPictures(); vi.useRealTimers() })

describe('fresh pictures for expired Meta links', () => {
  it('asks once for the pictures that failed together and hands each its new link', async () => {
    vi.useFakeTimers()
    const send = vi.fn(async (b: Record<string, unknown>) => ({
      channels: Object.fromEntries((b.channel_ids as string[]).map((id) => [id, `https://new/${id}`])),
      conversations: Object.fromEntries((b.conversation_ids as string[]).map((id) => [id, id === 'c2' ? null : `https://new/${id}`])),
    }))
    const a = freshPicture({ kind: 'channel', id: 'p1' }, send)
    const b = freshPicture({ kind: 'conversation', id: 'c1' }, send)
    const c = freshPicture({ kind: 'conversation', id: 'c2' }, send)
    await vi.advanceTimersByTimeAsync(300)
    expect(await a).toBe('https://new/p1')
    expect(await b).toBe('https://new/c1')
    expect(await c).toBeNull()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][0]).toEqual({ action: 'pictures_refresh', channel_ids: ['p1'], conversation_ids: ['c1', 'c2'] })
  })

  it('never asks twice for the same picture, and a failed request gives no link', async () => {
    vi.useFakeTimers()
    const send = vi.fn(async () => { throw new Error('offline') })
    const first = freshPicture({ kind: 'conversation', id: 'c9' }, send)
    const again = freshPicture({ kind: 'conversation', id: 'c9' }, send)
    await vi.advanceTimersByTimeAsync(300)
    expect(await first).toBeNull()
    expect(await again).toBeNull()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('splits a long list into requests the server accepts (12 chats each)', async () => {
    vi.useFakeTimers()
    const send = vi.fn(async (b: Record<string, unknown>) => ({ channels: {}, conversations: Object.fromEntries((b.conversation_ids as string[]).map((id) => [id, 'x'])) }))
    const all = Array.from({ length: 30 }, (_, i) => freshPicture({ kind: 'conversation', id: `c${i}` }, send))
    await vi.advanceTimersByTimeAsync(300)
    await Promise.all(all)
    expect(send).toHaveBeenCalledTimes(3)
    expect(send.mock.calls.every((c) => (c[0].conversation_ids as string[]).length <= 12)).toBe(true)
  })
})
