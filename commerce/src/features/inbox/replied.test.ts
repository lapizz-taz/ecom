import { describe, expect, it } from 'vitest'
import type { InboxMessage } from '@/services/inbox'
import { repliedTo } from './replied'

const at = (s: number) => new Date(Date.UTC(2026, 11, 10, 8, 0, s)).toISOString()
const msg = (id: string, direction: 'IN' | 'OUT', body: string | null, s: number, over: Partial<InboxMessage> = {}): InboxMessage => ({
  id, direction, external_id: null, body, attachments: [], reply_to: null, sender_name: null, status: 'SENT', error: null, created_at: at(s),
  hidden: false, liked: false, removed_at: null, filtered: null, auto_kind: null, private_reply: false, ...over })
const photo = { type: 'image' as const, url: 'https://cdn.example/p.jpg' }

describe('what a message was a reply to (the quote above it in the chat)', () => {
  it('the shop\'s photo of a product: the photo, named by the shop\'s words right after it', () => {
    const list = [msg('p1', 'OUT', null, 0, { attachments: [photo] }), msg('t1', 'OUT', 'Two Stone Open Ring Gold\nPrice ৳149', 2),
      msg('p2', 'OUT', null, 4, { attachments: [photo] }), msg('t2', 'OUT', 'Leaf Bracelet Gold\nPrice ৳690', 6)]
    const m = msg('c1', 'IN', 'Ata order krbo', 60, { reply_to: { id: 'p1', body: '', direction: 'OUT' } })
    expect(repliedTo(m, [...list, m])).toMatchObject({ from: 'OUT', photo: true, text: 'Photo: Two Stone Open Ring Gold', message: { id: 'p1' } })
    const n = msg('c2', 'IN', 'eta', 70, { reply_to: { id: 'p2', body: '', direction: 'OUT' } })
    expect(repliedTo(n, [...list, n])?.text).toBe('Photo: Leaf Bracelet Gold')
  })

  it('the photo\'s own record names the product; a file name is not a product name', () => {
    const named = msg('p1', 'OUT', null, 0, { attachments: [{ ...photo, name: 'Moon Ring' }] })
    const file = msg('p2', 'OUT', null, 100, { attachments: [{ ...photo, name: 'IMG_2041.jpg' }] })
    expect(repliedTo(msg('c1', 'IN', 'eta', 60, { reply_to: { id: 'p1', body: '', direction: 'OUT' } }), [named])?.text).toBe('Photo: Moon Ring')
    expect(repliedTo(msg('c2', 'IN', 'eta', 160, { reply_to: { id: 'p2', body: '', direction: 'OUT' } }), [file])?.text).toBe('Photo')
  })

  it('words, a customer\'s own photo, a voice note, and a message not loaded', () => {
    const list = [msg('t1', 'OUT', 'Delivery charge ৳80\nInside Dhaka', 0), msg('p1', 'IN', null, 5, { attachments: [photo] }), msg('v1', 'IN', null, 9, { attachments: [{ type: 'audio' }] })]
    expect(repliedTo(msg('c1', 'IN', 'ok', 60, { reply_to: { id: 't1', body: 'Delivery charge ৳80', direction: 'OUT' } }), list)).toMatchObject({ text: 'Delivery charge ৳80', photo: false })
    expect(repliedTo(msg('s1', 'OUT', 'Eta?', 60, { reply_to: { id: 'p1', body: '', direction: 'IN' } }), list)).toMatchObject({ from: 'IN', text: 'Photo', photo: true })
    expect(repliedTo(msg('s2', 'OUT', 'Ji', 60, { reply_to: { id: 'v1', body: '', direction: 'IN' } }), list)?.text).toBe('Voice note')
    expect(repliedTo(msg('c3', 'IN', 'eta', 60, { reply_to: { id: 'gone', body: 'Ager dam ৳850', direction: 'OUT' } }), list)).toMatchObject({ message: null, text: 'Ager dam ৳850' })
    expect(repliedTo(msg('c4', 'IN', 'hi', 60), list)).toBeNull()
  })
})
