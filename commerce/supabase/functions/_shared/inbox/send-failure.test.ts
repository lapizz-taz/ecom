import { describe, expect, it, vi } from 'vitest'
import { MetaApiError } from '../meta/graph.ts'
import { failureText, InboxGraph, sendFailure } from './meta.ts'

// What a refused or lost send means (the owner's live chat, 9 Dec 2026: "You are temporarily restricted from sending
// messages", three tries in a row, nothing beside the channel): Meta's own numbers are kept, the kind decides whether
// trying again can help, and the owner gets the action to take.

describe('a send Meta refused, or did not answer', () => {
  const meta = (message: string, code?: number, subcode?: number, status = 400, trace = 'AbCdEf123', detail?: string) => new MetaApiError(message, code, subcode, status, trace, detail ?? message)

  it('the live refusal: the Page is on hold at Meta, so no retry, and the owner is told where to look', () => {
    const e = meta('Meta refused: You are temporarily restricted from sending messages. Learn more about when and why we restrict messaging. (check the app\'s permissions and that the Page is subscribed).',
      10, 2018300, 400, 'AxYz987', 'You are temporarily restricted from sending messages. Learn more about when and why we restrict messaging.')
    const f = sendFailure(e)
    expect(f).toMatchObject({ kind: 'RESTRICTED', final: true, status: 400, code: 10, subcode: 2018300, trace: 'AxYz987' })
    expect(f.action).toContain('Meta has temporarily stopped this Page from sending messages')
    expect(f.action).toContain('Page Quality')
    // On the message and in the log: what it means, Meta's words, Meta's numbers. Never a token.
    expect(failureText(e)).toBe('Meta has temporarily stopped this Page from sending messages. Meta said: "You are temporarily restricted from sending messages. Learn more about when and why we restrict messaging." [HTTP 400, code 10, subcode 2018300, trace AxYz987]')
  })

  it('each kind: whether trying again can help, and what the owner does', () => {
    expect(sendFailure(meta('expired', 190))).toMatchObject({ kind: 'TOKEN', final: true, action: expect.stringContaining('Connect it again') })
    expect(sendFailure(meta('outside window', 10, 2018278))).toMatchObject({ kind: 'WINDOW', final: true, action: null })
    expect(sendFailure(meta('not available', 551))).toMatchObject({ kind: 'UNREACHABLE', final: true, action: null })
    expect(sendFailure(meta('permission', 200))).toMatchObject({ kind: 'PERMISSION', final: true, action: expect.stringContaining('allow every permission') })
    expect(sendFailure(meta('(#10) Application does not have permission for this action', 10))).toMatchObject({ kind: 'PERMISSION', final: true })
    expect(sendFailure(meta('The action attempted has been deemed abusive or is otherwise disallowed', 368))).toMatchObject({ kind: 'RESTRICTED', final: true })
    // Slow down: trying again later works, so it is not final.
    expect(sendFailure(meta('rate', 613))).toMatchObject({ kind: 'RATE', final: false, action: null })
    expect(sendFailure(meta('rate', 80006))).toMatchObject({ kind: 'RATE', final: false })
    expect(sendFailure(meta('something else', 100, undefined, 400))).toMatchObject({ kind: 'OTHER', final: false })
    // Meta's servers failing, or no answer at all: the message may have arrived, so it is not sent again by itself.
    expect(sendFailure(meta('An unknown error occurred', 1, undefined, 500))).toMatchObject({ kind: 'UNCONFIRMED', final: true })
    expect(sendFailure(Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' }))).toMatchObject({ kind: 'UNCONFIRMED', final: true })
    expect(sendFailure(new Error('fetch failed'))).toMatchObject({ kind: 'UNCONFIRMED', final: true })
    expect(sendFailure(new Error('The channel is disconnected'))).toMatchObject({ kind: 'OTHER', final: false })
    expect(failureText(Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' }))).toBe('Delivery unconfirmed: Meta did not answer in time, so the message may or may not have arrived')
    expect(failureText(meta('Meta: Invalid parameter', 100, 33, 400, 'T1'))).toBe('Meta: Invalid parameter [HTTP 400, code 100, subcode 33, trace T1]')
  })

  it('the Graph call keeps Meta\'s code, subcode, trace id and words, and never the token', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { message: '(#10) restricted', type: 'OAuthException', code: 10, error_subcode: 2018300,
      error_user_msg: 'You are temporarily restricted from sending messages.', fbtrace_id: 'TraceId42' } }), { status: 400 }))
    const g = new InboxGraph('SECRET-PAGE-TOKEN', '', f as unknown as typeof fetch)
    const e = await g.post('me/messages', { recipient: { id: '1' } }).catch((x: unknown) => x) as MetaApiError
    expect(e).toBeInstanceOf(MetaApiError)
    expect([e.code, e.subcode, e.status, e.trace, e.detail]).toEqual([10, 2018300, 400, 'TraceId42', 'You are temporarily restricted from sending messages.'])
    expect(failureText(e)).not.toContain('SECRET-PAGE-TOKEN')
    expect(JSON.stringify(sendFailure(e))).not.toContain('SECRET-PAGE-TOKEN')
  })

  it('a private reply Meta will not take (one per comment, within 7 days) is said plainly, with Meta\'s numbers', () => {
    const text = failureText(meta('(#100) The comment is invalid for a private reply', 100, 2534025))
    expect(text).toContain('a comment can get one private reply only, within 7 days of the comment. Reply under the comment instead')
    expect(text).toContain('[HTTP 400, code 100, subcode 2534025, trace AbCdEf123]')
  })
})
