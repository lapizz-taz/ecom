import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@/lib/errors'

const calls: Array<{ text?: string; resolve: (v: { ok: boolean; message_id: string | null }) => void; reject: (e: unknown) => void }> = []
vi.mock('@/services/inbox', () => ({
  sendInboxMessage: (input: { text?: string }) => new Promise((resolve, reject) => { calls.push({ text: input.text, resolve, reject }) }),
  fileForSending: async () => ({ name: 'f', mime: 'image/png', data: '' }),
}))

const { discard, pendingFor, resetOutbox, retry, sendLater, settle } = await import('./outbox')
const flush = () => new Promise((r) => setTimeout(r, 0))
const none = new Set<string>()

describe('outbox: messages show at once and go in order', () => {
  beforeEach(() => { calls.length = 0; resetOutbox() })
  afterEach(() => resetOutbox())

  it('shows a message the moment it is sent, before the server answers', () => {
    const m = sendLater({ conversation_id: 'c1', text: 'Hello' }, null)
    const list = pendingFor('c1', none)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ localId: m.localId, body: 'Hello', status: 'SENDING' })
    expect(pendingFor('c2', none)).toHaveLength(0)
  })

  it('sends one conversation\'s messages one after another, in the order written', async () => {
    sendLater({ conversation_id: 'c1', text: 'one' }, null)
    sendLater({ conversation_id: 'c1', text: 'two' }, null)
    sendLater({ conversation_id: 'c1', text: 'three' }, null)
    await flush()
    expect(calls.map((c) => c.text)).toEqual(['one'])
    calls[0].resolve({ ok: true, message_id: 's1' })
    await flush(); await flush()
    expect(calls.map((c) => c.text)).toEqual(['one', 'two'])
    calls[1].resolve({ ok: true, message_id: 's2' })
    await flush(); await flush()
    expect(calls.map((c) => c.text)).toEqual(['one', 'two', 'three'])
  })

  it('does not hold one chat up for another', async () => {
    sendLater({ conversation_id: 'c1', text: 'a' }, null)
    sendLater({ conversation_id: 'c2', text: 'b' }, null)
    await flush()
    expect(calls.map((c) => c.text).sort()).toEqual(['a', 'b'])
  })

  it('a sent message gives way to the chat\'s own copy', async () => {
    const onSent = vi.fn()
    sendLater({ conversation_id: 'c1', text: 'hi' }, null, { onSent })
    await flush()
    calls[0].resolve({ ok: true, message_id: 'srv-1' })
    await flush(); await flush()
    expect(onSent).toHaveBeenCalledOnce()
    expect(pendingFor('c1', none)[0]).toMatchObject({ status: 'SENT', serverId: 'srv-1' })
    const server = new Set(['srv-1'])
    expect(pendingFor('c1', server)).toHaveLength(0)
    settle('c1', server)
    expect(pendingFor('c1', none)).toHaveLength(0)
  })

  it('a network failure stays in the chat with Retry, and the next message still goes', async () => {
    const onFailed = vi.fn()
    const m = sendLater({ conversation_id: 'c1', text: 'first' }, null, { onFailed })
    sendLater({ conversation_id: 'c1', text: 'second' }, null)
    await flush()
    calls[0].reject(new AppError('Network problem — please try again', 'NETWORK'))
    await flush(); await flush()
    expect(onFailed).toHaveBeenCalledOnce()
    expect(pendingFor('c1', none).find((p) => p.localId === m.localId)).toMatchObject({ status: 'FAILED', recorded: false })
    expect(calls.map((c) => c.text)).toEqual(['first', 'second'])
    calls[1].resolve({ ok: true, message_id: 's2' })
    await flush(); await flush()
    retry(m.localId)
    expect(pendingFor('c1', none).find((p) => p.localId === m.localId)?.status).toBe('SENDING')
    await flush(); await flush()
    expect(calls.map((c) => c.text)).toEqual(['first', 'second', 'first'])
  })

  it('marks a refusal Meta made, which the server keeps in the chat itself', async () => {
    const m = sendLater({ conversation_id: 'c1', text: 'x' }, null)
    await flush()
    calls[0].reject(new AppError('Meta refused', 'META_REJECTED'))
    await flush(); await flush()
    expect(pendingFor('c1', none)[0]).toMatchObject({ status: 'FAILED', recorded: true })
    discard(m.localId)
    expect(pendingFor('c1', none)).toHaveLength(0)
  })
})
