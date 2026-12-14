import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { answerConversation, clearAnswerCaches, limitedPage } from './runner.ts'
import type { AiContext, AiMessage, ProductSend } from './types.ts'
import { clearPhotoCache } from '../inbox/meta.ts'
import { beforeEach } from 'vitest'
beforeEach(() => clearPhotoCache())

// A real conversation answered end to end against a stand-in database, AI models and Meta (the owner's acceptance
// table, 9 Dec 2026): one reply per customer message whatever fails on the way, a refused send in Unreplied with
// Meta's reason and no retry storm, nothing sent after a take-over, a queued photo not sent after a correction.

const now = Date.now()
const at = (secondsAgo: number) => new Date(now - secondsAgo * 1000).toISOString()
const msg = (id: string, direction: 'IN' | 'OUT', body: string, ago: number, extra: Partial<AiMessage> = {}): AiMessage =>
  ({ id, direction, body, attachments: [], transcript: null, created_at: at(ago), auto_kind: direction === 'OUT' ? 'AI' : null, staff: false, ...extra })

const PRODUCT = { product_id: 'p-leaf', name: 'Leaf Bracelet', category: 'Bracelets', description: 'Stainless steel', option_names: ['Colour'], shipping_note: null, link: null,
  images: ['https://cdn.example.com/leaf-gold.jpg'],
  variants: [{ variant_id: 'v-gold', title: 'Gold', color: 'Gold', price: 690, in_stock: true }, { variant_id: 'v-silver', title: 'Silver', color: 'Silver', price: 650, in_stock: true }] }

/** Product p-1, p-2, …: a bracelet each, with its own photo and price. */
const numbered = (id: string) => {
  const n = Number(id.slice(2))
  return { ...PRODUCT, product_id: id, name: `Bracelet ${n}`, images: [`https://cdn.example.com/bracelet-${n}.jpg`],
    variants: [{ variant_id: `v-${n}`, title: 'Gold', color: 'Gold', price: 400 + n * 10, in_stock: true }] }
}

function context(messages: AiMessage[], channelStatus = 'OK', send?: ProductSend): AiContext {
  const lastOut = [...messages].reverse().find((m) => m.direction === 'OUT')
  return {
    conversation: { id: 'c1', thread_key: 'psid-1', customer_name: 'Nadia', customer_phone: null, customer_address: null, linked_order_id: null },
    channel: { id: 'ch1', platform: 'FACEBOOK', name: 'Sonar', external_id: '1488', page_id: null, status: channelStatus },
    shop: { name: 'Sonar' },
    settings: { reply_language: 'AUTO', can_take_orders: true, can_track_orders: true, can_change_orders: true, order_after: 'PENDING', shop_notes: '', handover_notes: '', greeting: null,
      ...(send ? { products: { send } } : {}) },
    platform: { enabled: true, model: 'gemini-3.5-flash-lite' },
    state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: lastOut?.created_at ?? null },
    messages, examples: [],
  }
}

type Call = { fn: string; args: Record<string, unknown> }
interface World {
  /** What the database was asked, in order. */
  calls: Call[]
  /** Messages recorded in the inbox (sent, or failed with their error). */
  recorded: Array<{ body: string; error?: string; auto_kind?: string; attachments?: unknown[] }>
  /** What reached Meta: each message sent (text or the id of an uploaded photo). */
  meta: Array<{ path: string; text?: string; attachment?: string; cards?: number }>
  /** The AI models asked, by provider. */
  asked: string[]
  claims: Array<Record<string, unknown>>
  maySend: Array<{ ok: boolean; newer: boolean }>
  attempts: number
  channelStatus: string
}

type ModelReply = { text?: string; calls?: Array<{ name: string; args: Record<string, unknown> }> } | { status: number }
interface Setup {
  /** What the credit check answers (charging on). Without it the SQL for credits is "not installed": no check, no charge. */
  credits?: { ok: boolean; charging: boolean }
  messages: AiMessage[]
  gemini: ModelReply[]
  openai?: ModelReply[]
  providers?: Array<{ id: string; on: boolean; model?: string }>
  /** How Meta answers a send: a Graph error body with its HTTP status, or 'timeout'. */
  metaFails?: { status: number; error: Record<string, unknown> } | 'timeout'
  maySend?: Array<{ ok: boolean; newer: boolean }>
  claims?: Array<Record<string, unknown>>
  channelStatus?: string
  attempts?: number
  /** How the store sends several products (none saved: carousel and the limit). */
  send?: ProductSend
  /** The channel's row (status, the refusal noted beside it, when). */
  channelRow?: { status: string; status_error: string | null; updated_at: string; last_hold_at?: string | null }
  /** Messages the assistant sent this customer in the last 15 minutes. */
  recent?: number
  /** What ai_hold_wait answers (SQL 26). Without it the SQL is "not installed": the chat goes to the team as before. */
  hold?: { waiting?: boolean; ended?: boolean }
  /** The database keeps the products left for the next call (SQL 10) and calls the server back. */
  unsent?: boolean
}

function world(s: Setup): { admin: SupabaseClient; w: World } {
  const w: World = { calls: [], recorded: [], meta: [], asked: [], claims: [...(s.claims ?? [])], maySend: [...(s.maySend ?? [])], attempts: s.attempts ?? 1, channelStatus: s.channelStatus ?? 'OK' }
  const ctx = context(s.messages, w.channelStatus, s.send)
  const lastIn = [...s.messages].reverse().find((m) => m.direction === 'IN')!
  const handlers: Record<string, (a: Record<string, unknown>) => unknown> = {
    ai_claim: () => w.claims.shift() ?? { lease: 'lease-1', last_customer_at: lastIn.created_at, context: ctx },
    ai_unsent_peek: () => null,
    ...(s.credits ? { ai_credit_gate: () => s.credits, ai_credit_charge: () => ({ charged: true }) } : {}),
    ai_may_send: () => w.maySend.shift() ?? { ok: true, newer: false },
    platform_secret_get: () => ({ api_key: 'test-key' }),
    integration_secret_get: () => ({ access_token: 'PAGE-TOKEN' }),
    inbox_send_context: () => ({ kind: 'MESSAGE', thread_key: 'psid-1', last_customer_message_at: lastIn.created_at,
      channel: { id: 'ch1', platform: 'FACEBOOK', external_id: '1488', page_id: null, status: w.channelStatus } }),
    inbox_record_outgoing: (a) => { const p = a.p as World['recorded'][number]; w.recorded.push(p); return { message_id: `row-${w.recorded.length}` } },
    inbox_channel_status: (a) => { w.channelStatus = String(a.p_status); return null },
    ai_finish: () => ({ again: false }),
    ai_handover: () => null,
    ai_products: (a) => (a.p_product_ids as string[]).map((id) => (id === 'p-leaf' ? PRODUCT : /^p-\d+$/.test(id) ? numbered(id) : null)),
    ai_product: () => PRODUCT,
    ai_variant_images: () => ({ 'v-gold': 'https://cdn.example.com/leaf-gold.jpg', 'v-silver': 'https://cdn.example.com/leaf-silver.jpg' }),
    ai_save_transcript: () => null,
    ai_unsent_stop: () => null,
    ...(s.hold ? { ai_hold_wait: () => s.hold } : {}),
    ...(s.unsent ? { ai_unsent_save: () => null, ai_kick: () => true } : {}),
  }
  const table = (name: string) => {
    const row = name === 'platform_settings' ? { value: { enabled: true, providers: s.providers ?? [{ id: 'GEMINI', on: true, model: 'gemini-3.5-flash-lite' }] } }
      : name === 'ai_conversations' ? { attempts: w.attempts } : name === 'inbox_channels' ? s.channelRow ?? null : null
    const q: Record<string, unknown> = {}
    for (const k of ['select', 'eq', 'is', 'not', 'gte', 'update']) q[k] = () => q
    q.maybeSingle = async () => ({ data: row, error: null })
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null, count: name === 'inbox_messages' ? s.recent ?? 0 : null }).then(ok)
    return q
  }
  const admin = {
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      w.calls.push({ fn, args })
      const h = handlers[fn]
      if (!h) return { data: null, error: { message: `Could not find the function public.${fn}`, code: 'PGRST202' } }
      return { data: h(args), error: null }
    },
    from: table,
  } as unknown as SupabaseClient

  const geminiScript = [...s.gemini]
  const openaiScript = [...(s.openai ?? [])]
  const modelAnswer = (r: ModelReply | undefined, provider: 'GEMINI' | 'OPENAI'): Response => {
    if (!r) return new Response(JSON.stringify({ error: { message: 'no more scripted answers' } }), { status: 500 })
    if ('status' in r) return new Response(JSON.stringify({ error: { message: 'The model is overloaded', status: 'UNAVAILABLE' } }), { status: r.status })
    if (provider === 'GEMINI') {
      const parts = r.calls ? r.calls.map((c) => ({ functionCall: { name: c.name, args: c.args } })) : [{ text: r.text ?? '' }]
      return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }), { status: 200 })
    }
    const message = r.calls ? { role: 'assistant', content: null, tool_calls: r.calls.map((c, i) => ({ id: `call_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
      : { role: 'assistant', content: r.text ?? '' }
    return new Response(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 })
  }
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('generativelanguage.googleapis.com')) { w.asked.push('GEMINI'); return modelAnswer(geminiScript.shift(), 'GEMINI') }
    if (url.includes('api.openai.com')) { w.asked.push('OPENAI'); return modelAnswer(openaiScript.shift(), 'OPENAI') }
    if (url.includes('graph.facebook.com')) {
      const path = new URL(url).pathname.split('/').slice(2).join('/')
      if (path.endsWith('message_attachments')) return new Response(JSON.stringify({ attachment_id: `att-${w.meta.length + 1}` }), { status: 200 })
      if (s.metaFails === 'timeout') throw Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' })
      if (s.metaFails) return new Response(JSON.stringify({ error: s.metaFails.error }), { status: s.metaFails.status })
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) as { message?: { text?: string; attachment?: { type?: string; payload?: { attachment_id?: string; url?: string; elements?: unknown[] } } } } : {}
      const elements = body.message?.attachment?.payload?.elements
      const payload = body.message?.attachment?.payload
      // A photo goes by the id Meta gave it, or by its link (Meta fetches it: Messenger and Instagram since 14 Dec 2026).
      const photo = payload?.attachment_id ?? (body.message?.attachment?.type === 'image' && payload?.url ? `link:${payload.url}` : undefined)
      w.meta.push({ path, text: body.message?.text, attachment: photo, ...(elements ? { cards: elements.length } : {}) })
      return new Response(JSON.stringify({ recipient_id: 'psid-1', message_id: `mid.${w.meta.length}` }), { status: 200 })
    }
    // A product photo.
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } })
  }))
  return { admin, w }
}

const run = (admin: SupabaseClient) => answerConversation({ admin, merchantId: 'm1', appSecret: '', sleep: async () => undefined }, 'c1', { settleMs: 0, deadline: Date.now() + 25_000 })
const finished = (w: World) => w.calls.filter((c) => c.fn === 'ai_finish').map((c) => c.args.p as Record<string, unknown>)
const handed = (w: World) => w.calls.filter((c) => c.fn === 'ai_handover').map((c) => String(c.args.p_reason))

afterEach(() => { vi.unstubAllGlobals(); clearAnswerCaches() })

describe('AI reply credits', () => {
  it('no credits left: the model is not asked, nothing is sent, and the chat waits for the team with the reason', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'delivery charge koto?', 5)], gemini: [{ text: 'Dhakar vitore ৳60 apu.' }], credits: { ok: false, charging: true } })
    const r = await run(admin)
    expect(r).toMatchObject({ status: 'FAILED', replies: 0 })
    expect(w.asked).toEqual([])
    expect(w.meta).toEqual([])
    expect(finished(w)[0]).toMatchObject({ status: 'FAILED', final: true, error: 'No AI reply credits' })
    expect(handed(w)[0]).toMatch(/AI reply credits ran out/)
    expect(w.calls.some((c) => c.fn === 'ai_credit_charge')).toBe(false)
  })

  it('a delivered answer is charged once, named by its lease; before the credits SQL is installed nothing is checked or charged', async () => {
    const paid = world({ messages: [msg('m1', 'IN', 'delivery charge koto?', 5)], gemini: [{ text: 'Dhakar vitore ৳60 apu.' }], credits: { ok: true, charging: true } })
    expect(await run(paid.admin)).toMatchObject({ status: 'REPLIED', replies: 1 })
    expect(paid.w.calls.filter((c) => c.fn === 'ai_credit_charge').map((c) => c.args)).toEqual([{ p_conversation: 'c1', p_key: 'lease-1' }])
    const before = world({ messages: [msg('m1', 'IN', 'delivery charge koto?', 5)], gemini: [{ text: 'Dhakar vitore ৳60 apu.' }] })
    expect(await run(before.admin)).toMatchObject({ status: 'REPLIED', replies: 1 })
    expect(before.w.meta.map((m) => m.text)).toEqual(['Dhakar vitore ৳60.'])
  })

  it('an answer Meta refused is not charged', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'delivery charge koto?', 5)], gemini: [{ text: 'Dhakar vitore ৳60 apu.' }], credits: { ok: true, charging: true }, metaFails: { status: 400, error: { message: '(#10) You are temporarily restricted from sending messages.', code: 10, error_subcode: 2018300 } } })
    expect(await run(admin)).toMatchObject({ status: 'FAILED' })
    expect(w.calls.some((c) => c.fn === 'ai_credit_charge')).toBe(false)
  })
})

describe('one reply per customer message', () => {
  it('the first AI model times out and the next one answers: the customer gets one reply, from the same chat', async () => {
    const { admin, w } = world({
      messages: [msg('m1', 'IN', 'delivery charge koto?', 5)],
      providers: [{ id: 'GEMINI', on: true, model: 'gemini-3.5-flash-lite' }, { id: 'OPENAI', on: true, model: 'gpt-4.1-mini' }],
      gemini: [{ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }], openai: [{ text: 'Dhakar vitore ৳60 apu.' }],
    })
    const r = await run(admin)
    expect(r).toMatchObject({ status: 'REPLIED', replies: 1 })
    expect(w.meta.map((m) => m.text)).toEqual(['Dhakar vitore ৳60.'])
    expect(w.asked.at(-1)).toBe('OPENAI')
    // Traced: which model answered, which customer message, what was delivered.
    const steps = finished(w)[0].steps as Array<{ tool: string; note?: string; args?: Record<string, unknown> }>
    expect(steps.find((s) => s.tool === 'model')?.note).toContain('OPENAI')
    expect(steps.find((s) => s.tool === 'trace')).toMatchObject({ args: { incoming: ['m1'], delivered: 1, waiting: 0, model: expect.stringContaining('OPENAI') } })
  })

  it('Meta repeats the webhook: the second run finds the message answered and sends nothing', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'delivery charge koto?', 5)], gemini: [{ text: 'Dhakar vitore ৳60 apu.' }], claims: [] })
    expect(await run(admin)).toMatchObject({ status: 'REPLIED', replies: 1 })
    // The same message again (a duplicate webhook, a retry): the database says it is answered.
    w.claims.push({ skip: 'ANSWERED' })
    expect(await run(admin)).toMatchObject({ status: 'ANSWERED', replies: 0 })
    expect(w.meta).toHaveLength(1)
    expect(w.asked).toEqual(['GEMINI'])
  })
})

describe('Meta refuses the send', () => {
  const restricted = { status: 400, error: { message: '(#10) restricted', type: 'OAuthException', code: 10, error_subcode: 2018300, fbtrace_id: 'TraceXyz',
    error_user_msg: 'You are temporarily restricted from sending messages. Learn more about when and why we restrict messaging.' } }

  it('the live case (the Page is on hold at Meta): Unreplied at once with Meta\'s reason, no second try, the action beside the channel', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'Web link din apaner', 5)], gemini: [{ text: 'Amader website: https://example.com' }], metaFails: restricted })
    expect(await run(admin)).toMatchObject({ status: 'FAILED', replies: 0 })
    // The failed message is in the inbox with what it means and Meta's own numbers.
    expect(w.recorded).toHaveLength(1)
    expect(w.recorded[0].error).toContain('Meta has temporarily stopped this Page from sending messages')
    expect(w.recorded[0].error).toContain('[HTTP 400, code 10, subcode 2018300, trace TraceXyz]')
    // One finish, marked as a send failure that trying again cannot fix; the customer's message counts as handled for the assistant.
    const f = finished(w)
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ status: 'FAILED', kind: 'SEND_FAILED', final: true })
    expect(f[0].answered_until).toBeTruthy()
    // Handed to the team with the reason; the model was asked once only.
    expect(handed(w)).toEqual([expect.stringMatching(/^Meta send failed: Meta has temporarily stopped this Page/)])
    expect(w.asked).toEqual(['GEMINI'])
    // Beside the channel: what the owner does, with Meta's numbers. Never the token.
    const status = w.calls.find((c) => c.fn === 'inbox_channel_status')!.args
    expect(status).toMatchObject({ p_id: 'ch1', p_status: 'FAILED' })
    expect(String(status.p_error)).toContain('Page Quality')
    expect(String(status.p_error)).toContain('[HTTP 400, code 10, subcode 2018300, trace TraceXyz]')
    expect(JSON.stringify(w.calls)).not.toContain('PAGE-TOKEN')
  })

  // Error #17765 (Sonar, 9 and 11 Dec 2026: HTTP 400, code 10, subcode 1893063): Meta's hold on the Page is the store's
  // to see (Channels → Needs attention, the chat in Unreplied), not a fault in Fullfilio. Logged at any level it opened
  // the Error Tracker again with every customer message during the hold (a warning joined the same entry), so it is
  // not written to the error log at all; a model failure still is.
  it('a Page on hold at Meta is not written to the error log; a model failure still is', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const warns = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const live = { status: 400, error: { ...restricted.error, error_subcode: 1893063, fbtrace_id: 'A3XbUHLluMRkGYj9V8yze_j' } }
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'amr use kri 01301734510', 5)], gemini: [{ text: 'Dhonnobad.' }], metaFails: live })
    expect(await run(admin)).toMatchObject({ status: 'FAILED' })
    const said = (spy: typeof errors) => spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('ai-assistant'))
    expect(said(errors)).toEqual([])
    expect(said(warns)).toEqual([])
    // The store still sees it: beside the channel, and the chat waits for a person with Meta's reason.
    expect(w.channelStatus).toBe('FAILED')
    expect(handed(w)).toEqual([expect.stringMatching(/^Meta send failed: Meta has temporarily stopped this Page/)])

    errors.mockClear(); warns.mockClear()
    const failing = world({ messages: [msg('m1', 'IN', 'wholesale den?', 5)], gemini: [{ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }] })
    await run(failing.admin)
    expect(said(errors).filter((l) => l.includes('AI assistant could not answer'))).toHaveLength(1)
    errors.mockRestore(); warns.mockRestore()
  })

  it('Meta does not answer (a timeout): "Delivery unconfirmed", and the reply is not sent a second time by itself', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'price koto?', 5)], gemini: [{ text: 'Dam ৳690 apu.' }], metaFails: 'timeout' })
    expect(await run(admin)).toMatchObject({ status: 'FAILED' })
    expect(finished(w)[0]).toMatchObject({ status: 'FAILED', kind: 'UNCONFIRMED', final: true })
    expect(w.recorded[0].error).toMatch(/^Delivery unconfirmed/)
    expect(handed(w)).toEqual([expect.stringMatching(/^Delivery unconfirmed: /)])
    // Nothing about the channel: a timeout is not the Page's fault.
    expect(w.calls.some((c) => c.fn === 'inbox_channel_status')).toBe(false)
  })

  it('the AI model fails: "AI generation failed", tried again later (not handed over on the first try)', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'wholesale den?', 5)], gemini: [{ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }] })
    expect(await run(admin)).toMatchObject({ status: 'FAILED' })
    expect(finished(w)[0]).toMatchObject({ status: 'FAILED', kind: 'AI_FAILED', final: false })
    expect(finished(w)[0].answered_until).toBeUndefined()
    expect(handed(w)).toEqual([])
    expect(w.meta).toEqual([])
  })

  it('a send that works again clears what was noted beside the channel', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'price koto?', 5)], gemini: [{ text: 'Dam ৳690 apu.' }], channelStatus: 'FAILED' })
    expect(await run(admin)).toMatchObject({ status: 'REPLIED' })
    expect(w.calls.filter((c) => c.fn === 'inbox_channel_status').map((c) => c.args.p_status)).toEqual(['OK'])
  })
})

describe('what was about to be sent stops when a person or the customer steps in', () => {
  it('a person took the chat over while the answer was being made: nothing is sent', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'price koto?', 5)], gemini: [{ text: 'Dam ৳690 apu.' }], maySend: [{ ok: false, newer: false }] })
    const r = await run(admin)
    expect(r.replies).toBe(0)
    expect(w.meta).toEqual([])
    expect((finished(w)[0].steps as Array<{ tool: string; note?: string }>).find((s) => s.tool === 'delivery')?.note).toContain('A person took the chat over')
  })

  it('"gold na, silver" arrives while the gold photo is about to go: the photo is not sent, and the new message is answered next', async () => {
    const { admin, w } = world({
      messages: [msg('m1', 'IN', 'Leaf bracelet gold tar pic dao', 5)],
      gemini: [{ calls: [{ name: 'send_product_photos', args: { product_ids: ['p-leaf'], variant_id: 'v-gold', message: 'Ji apu.' } }] }],
      // Fine when the words go; by the time the photo would go, the customer has written again.
      maySend: [{ ok: true, newer: false }, { ok: true, newer: true }],
    })
    const r = await run(admin)
    // The words went; the gold photo did not (no upload was sent as a message).
    expect(w.meta.map((m) => m.text)).toEqual(['Ji.'])
    expect(w.meta.some((m) => m.attachment)).toBe(false)
    expect(r.replies).toBe(1)
    const f = finished(w)[0]
    expect((f.steps as Array<{ tool: string; note?: string }>).find((s) => s.tool === 'delivery')?.note).toContain('The customer wrote again before the photos went')
    // Nothing is left queued for later either.
    expect(w.calls.some((c) => c.fn === 'ai_unsent_save')).toBe(false)
  })

  // The owner's live chat, 12 Dec 2026: "Yee", "Yes", "Same", "E thakbe" one after another got the same answer twice,
  // and "Order ta cenl koren", "Cancel" the same cancel twice.
  it('the customer wrote again before the answer went, and it did nothing yet: nothing is sent, the next answer takes all their messages', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'Yee', 5)], gemini: [{ text: 'Order korte amader lagbe: 1. Apnar nam' }], maySend: [{ ok: true, newer: true }] })
    const r = await run(admin)
    expect(r.replies).toBe(0)
    expect(w.meta).toEqual([])
    const f = finished(w)[0]
    expect(f.status).toBe('SKIPPED')
    // Their messages are not marked answered: the next answer reads them all.
    expect(f.answered_until).toBeUndefined()
    expect((f.steps as Array<{ tool: string; note?: string }>).find((x) => x.tool === 'delivery')?.note).toContain('The customer wrote again before this answer went')
  })

  it('an answer that did something (here: handed the chat to the team) is always said, even when the customer wrote again', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'manager er sathe kotha bolbo', 5)],
      gemini: [{ calls: [{ name: 'hand_over', args: { reason: 'The customer asked for a person' } }] }, { text: 'Ji, team theke ekjon apnake janabe.' }],
      maySend: [{ ok: true, newer: true }, { ok: true, newer: true }] })
    await run(admin)
    expect(w.meta.length).toBeGreaterThan(0)
  })

  it('nobody stepped in: the silver one\'s photo goes, once', async () => {
    const { admin, w } = world({
      messages: [msg('m1', 'IN', 'Leaf bracelet silver tar pic dao', 5)],
      gemini: [{ calls: [{ name: 'send_product_photos', args: { product_ids: ['p-leaf'], variant_id: 'v-silver' } }] }],
    })
    expect(await run(admin)).toMatchObject({ status: 'REPLIED' })
    expect(w.meta.filter((m) => m.attachment)).toHaveLength(1)
    const photo = w.recorded.find((x) => (x.attachments ?? []).length)
    expect(photo?.attachments?.[0]).toMatchObject({ type: 'image', product_id: 'p-leaf', name: 'Leaf Bracelet (Silver)' })
  })
})

// Error #17765, the permanent part (12 Dec 2026): Meta put Sonar's Page on hold about an hour after each of two bursts
// to one customer, 30 and then 46 messages in 15 minutes (each product as its photo, then its words).
describe('products without a burst, and nothing tried while Meta holds the Page', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `p-${i + 1}`)
  const show = (n: number, extra: Partial<Setup> = {}) => world({
    messages: [msg('m1', 'IN', 'bracelet dekhan', 5)],
    gemini: [{ calls: [{ name: 'send_product_photos', args: { product_ids: ids(n), message: 'Ji, ache.' } }] }],
    ...extra,
  })
  // A Page Meta held 2 days ago: the safety limit is on for it (SQL 27, 20 days after a hold).
  const heldPage = { channelRow: { status: 'OK', status_error: null, updated_at: new Date().toISOString(), last_hold_at: new Date(Date.now() - 2 * 86_400_000).toISOString() } }
  const sentTexts = (w: World) => w.meta.map((m) => m.text ?? '').join('\n')
  const photos = (w: World) => w.meta.filter((m) => m.attachment).length

  it('none chosen (every store to start with): 12 bracelets go as 2 carousels (10 and 2), no photo one by one, under 6 messages', async () => {
    const { admin, w } = show(12)
    expect(await run(admin)).toMatchObject({ status: 'REPLIED' })
    expect(w.meta.filter((m) => m.cards).map((m) => m.cards)).toEqual([10, 2])
    expect(photos(w)).toBe(0)
    expect(w.meta.length).toBeLessThanOrEqual(5)
    // Each carousel is recorded with its products' photos (the inbox shows them; a reply to it is understood).
    const recorded = w.recorded.find((r) => (r.attachments ?? []).length === 10)
    expect(recorded?.attachments?.[0]).toMatchObject({ type: 'image', product_id: 'p-1', name: 'Bracelet 1' })
    expect(recorded?.body).toContain('Bracelet 10')
  })

  it('one product alone still goes as its photo, then its words', async () => {
    const { admin, w } = show(1)
    await run(admin)
    expect(photos(w)).toBe(1)
    expect(w.meta.some((m) => m.cards)).toBe(false)
  })

  // The owner's live chat, 13 Dec 2026: the first ring with its photo, then the others as text. Never again on Messenger
  // or Instagram: the ones past the first 5 go in a carousel with their photos.
  // The owner's live chat, 13 Dec 2026, One by one chosen: the first bracelet with its photo, then the others in a
  // carousel. One by one is never a carousel and never a list of names: every product as its photo and its words.
  const products = (w: World) => w.meta.filter((m) => /Bracelet \d/.test(m.text ?? ''))
  const listed = (w: World) => w.meta.some((m) => ((m.text ?? '').match(/Bracelet \d+/g) ?? []).length > 1)
  it('"One by one": the first 3 go as photo and words in this call, the other 5 wait for the next calls (one by one too): no carousel, no list', async () => {
    const { admin, w } = show(8, { send: 'ONE_BY_ONE', unsent: true })
    await run(admin)
    expect(w.meta.some((m) => m.cards)).toBe(false)
    expect(photos(w)).toBe(3)
    expect(products(w)).toHaveLength(3)
    expect(listed(w)).toBe(false)
    const saved = w.calls.find((c) => c.fn === 'ai_unsent_save')?.args.p_unsent as { cards: Array<{ title: string }>; after: string[] }
    expect(saved.cards.map((c) => c.title)).toEqual(['Bracelet 4', 'Bracelet 5', 'Bracelet 6', 'Bracelet 7', 'Bracelet 8'])
    // The question which one to order waits for the last of them.
    expect(saved.after.join(' ')).toMatch(/order korte chan/)
    expect(sentTexts(w)).not.toMatch(/order korte chan/)
  })

  it('"One by one" where the database cannot keep the rest: every product still goes as its photo and words in this call', async () => {
    const { admin, w } = show(8, { send: 'ONE_BY_ONE' })
    await run(admin)
    expect(w.meta.some((m) => m.cards)).toBe(false)
    expect(photos(w)).toBe(8)
    expect(listed(w)).toBe(false)
    for (let i = 1; i <= 8; i++) expect(sentTexts(w)).toContain(`Bracelet ${i}`)
  })

  it('the safety limit: 14 messages to this customer in the last 15 minutes, so the products go in one carousel (one message), with their photos', async () => {
    const { admin, w } = show(12, { recent: 14, ...heldPage })
    await run(admin)
    expect(photos(w)).toBe(0)
    expect(w.meta.filter((m) => m.cards).map((m) => m.cards)).toEqual([10, 2])
    expect(w.meta.some((m) => (m.text ?? '').includes('Bracelet 1\n'))).toBe(false)
    expect((finished(w)[0].steps as Array<{ tool: string; note?: string }>).some((x) => /^Safety limit: 15 messages to this customer.*carousel with their photos/.test(x.note ?? ''))).toBe(true)
  })

  // The owner, 12 Dec 2026: "the carousel also will have the safety limit, and one by one also".
  it('"Carousel" saved before: the safety limit holds too', async () => {
    const { admin, w } = show(12, { send: 'CAROUSEL', recent: 14, ...heldPage })
    await run(admin)
    expect(photos(w)).toBe(0)
    expect(w.meta.some((m) => (m.text ?? '').includes('Bracelet 1\n'))).toBe(false)
    expect((finished(w)[0].steps as Array<{ tool: string; note?: string }>).some((x) => /^Safety limit: 1[45] messages to this customer/.test(x.note ?? ''))).toBe(true)
  })

  it('"One by one" on a Page Meta held: what the limit leaves room for goes one by one now, the rest waits for room (never offered, a carousel or a list)', async () => {
    const { admin, w } = show(4, { send: 'ONE_BY_ONE', recent: 12, unsent: true, ...heldPage })
    await run(admin)
    expect(w.meta.some((m) => m.cards)).toBe(false)
    expect(listed(w)).toBe(false)
    // 3 messages of room (the yes took one of them): one product now, its photo and its words; no "Aro 3 ta ache".
    expect(photos(w)).toBe(1)
    expect(sentTexts(w)).not.toMatch(/Aro \d+ ta ache/)
    const saved = w.calls.find((c) => c.fn === 'ai_unsent_save')?.args.p_unsent as { cards: Array<{ title: string }>; after: string[] }
    expect(saved.cards.map((c) => c.title)).toEqual(['Bracelet 2', 'Bracelet 3', 'Bracelet 4'])
    expect(saved.after.at(-1)).toMatch(/order korte chan/)
    expect((finished(w)[0].steps as Array<{ tool: string; note?: string }>).some((x) => /^Safety limit: 1[23] messages to this customer.*1 of the 4 products went one by one now and the other 3 follow as the limit leaves room/.test(x.note ?? ''))).toBe(true)
  })

  // The owner's live chat, 14 Dec 2026, evening (Sonar, held, One by one): after the necklaces the limit was used up, and
  // "Chain ase?", "Aro 8 ta chain?" and "Ring er chobi dao" each got "Aro N ta ache. Dekhte chaile bolun." and no photo.
  it('"One by one" at a full safety limit: no photo now, one line that the photos follow, every product waits for room', async () => {
    const { admin, w } = show(8, { send: 'ONE_BY_ONE', recent: 15, unsent: true, ...heldPage })
    await run(admin)
    expect(photos(w)).toBe(0)
    expect(sentTexts(w)).toContain('Chobi gulo kichukkhon er moddhe pathacchi.')
    expect(sentTexts(w)).not.toMatch(/Aro \d+ ta ache|order korte chan/)
    const saved = w.calls.find((c) => c.fn === 'ai_unsent_save')?.args.p_unsent as { cards: Array<{ title: string }>; after: string[] }
    expect(saved.cards).toHaveLength(8)
    expect(saved.after.at(-1)).toMatch(/order korte chan/)
  })

  // The owner's live chat, 14 Dec 2026, "Ring dekhso" on Sonar (held, One by one): no ring photo reached the customer in
  // time, and "Aro 10 ta ache" and "Kon ring ta order korte chan?" went alone. Now the ones this call has no time for go
  // in the next calls, one by one, and the offer and the question come only after the last of them.
  it('"One by one" on a held Page: 3 now, every other one in the next calls, then the question', async () => {
    const { admin, w } = show(10, { send: 'ONE_BY_ONE', unsent: true, ...heldPage })
    await run(admin)
    expect(w.meta.some((m) => m.cards)).toBe(false)
    expect(photos(w)).toBe(3)
    expect(sentTexts(w)).not.toMatch(/Aro \d+ ta ache|order korte chan/)
    const saved = w.calls.find((c) => c.fn === 'ai_unsent_save')?.args.p_unsent as { cards: Array<{ title: string }>; after: string[] }
    // The 4 this call had no time for and the 3 the limit had no room for: all wait, one by one, then the question.
    expect(saved.cards.map((c) => c.title)).toEqual(['Bracelet 4', 'Bracelet 5', 'Bracelet 6', 'Bracelet 7', 'Bracelet 8', 'Bracelet 9', 'Bracelet 10'])
    expect(saved.after).toHaveLength(1)
    expect(saved.after.at(-1)).toMatch(/order korte chan/)
  })

  // The owner, 12 Dec 2026: "after hold only", most Pages have no limit. A Page never held, or held over 20 days ago,
  // sends as the store chose however many messages went before.
  it('a Page Meta never held (or held over 20 days ago) has no safety limit', async () => {
    for (const last_hold_at of [null, new Date(Date.now() - 21 * 86_400_000).toISOString()]) {
      const { admin, w } = show(12, { recent: 14, channelRow: { status: 'OK', status_error: null, updated_at: new Date().toISOString(), last_hold_at } })
      await run(admin)
      expect(w.meta.filter((m) => m.cards).map((m) => m.cards)).toEqual([10, 2])
      expect((finished(w)[0].steps as Array<{ tool: string; note?: string }>).some((x) => /^Safety limit/.test(x.note ?? ''))).toBe(false)
    }
  })

  it('limitedPage: on for 20 days after the last hold, off before SQL 27 is run', () => {
    expect(limitedPage(null)).toBe(false)
    expect(limitedPage({ last_hold_at: null })).toBe(false)
    expect(limitedPage({ last_hold_at: new Date(Date.now() - 19 * 86_400_000).toISOString() })).toBe(true)
    expect(limitedPage({ last_hold_at: new Date(Date.now() - 20 * 86_400_000 - 1000).toISOString() })).toBe(false)
  })

  const hold = (minutesAgo: number) => ({ status: 'FAILED', updated_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    status_error: 'Meta has temporarily stopped this Page from sending messages. Fullfilio cannot lift this. … [HTTP 400, code 10, subcode 1893063, trace A3Xb]' })

  it('Meta refused 5 minutes ago because the Page is on hold: no AI answer is made or sent, the chat waits for the team with why', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'amr use kri 01301734510', 5)], gemini: [{ text: 'Dhonnobad.' }], channelStatus: 'FAILED', channelRow: hold(5) })
    expect(await run(admin)).toMatchObject({ status: 'FAILED', replies: 0 })
    expect(w.asked).toEqual([])
    expect(w.meta).toEqual([])
    expect(finished(w)[0]).toMatchObject({ status: 'FAILED', kind: 'SEND_FAILED', final: true })
    expect(handed(w)[0]).toMatch(/^Meta send failed: Meta has temporarily stopped this Page.*20 minutes after Meta's last refusal/)
  })

  it('25 minutes after the last refusal it tries once more, and a send that goes through clears the hold', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'amr use kri 01301734510', 5)], gemini: [{ text: 'Dhonnobad.' }], channelStatus: 'FAILED', channelRow: hold(25) })
    expect(await run(admin)).toMatchObject({ status: 'REPLIED', replies: 1 })
    expect(w.meta.map((m) => m.text)).toEqual(['Dhonnobad.'])
    expect(w.channelStatus).toBe('OK')
  })

  // The owner, 12 Dec 2026: Meta's holds last 15 to 20 minutes; wait 20, try again by itself, "the reply will not go to
  // human, that will be AI managing" (SQL 26, ai_hold_wait).
  describe('with SQL 26: the assistant waits out the hold and keeps the chat', () => {
    const waitArgs = (w: World) => w.calls.filter((c) => c.fn === 'ai_hold_wait').map((c) => c.args)
    const restricted = { status: 400, error: { message: '(#10) restricted', type: 'OAuthException', code: 10, error_subcode: 2018300, fbtrace_id: 'TraceXyz',
      error_user_msg: 'You are temporarily restricted from sending messages.' } }

    it('a hold noted 5 minutes ago: nothing made or sent, due again 20 minutes after the refusal, not handed to the team', async () => {
      const { admin, w } = world({ messages: [msg('m1', 'IN', 'amr use kri 01301734510', 5)], gemini: [{ text: 'Dhonnobad.' }], channelStatus: 'FAILED', channelRow: hold(5), hold: { waiting: true } })
      const before = Date.now()
      expect(await run(admin)).toMatchObject({ status: 'WAITING', replies: 0 })
      expect(w.asked).toEqual([])
      expect(w.meta).toEqual([])
      expect(handed(w)).toEqual([])
      expect(finished(w)).toEqual([])
      const [args] = waitArgs(w)
      expect(args).toMatchObject({ p_conversation: 'c1', p_lease: 'lease-1' })
      const until = Date.parse(String((args.p as Record<string, unknown>).until))
      // 20 minutes after the refusal (5 minutes ago): about 15 minutes from now.
      expect(until - before).toBeGreaterThan(14 * 60_000)
      expect(until - before).toBeLessThan(16 * 60_000)
      expect(String((args.p as Record<string, unknown>).error)).toMatch(/tries again by itself/)
    })

    it('Meta refuses the answer (the Page is put on hold now): no hand-over, tried again in 20 minutes, the action beside the channel', async () => {
      const live = { status: 400, error: { ...restricted.error, error_subcode: 1893063, fbtrace_id: 'A3Xb' } }
      const { admin, w } = world({ messages: [msg('m1', 'IN', 'Web link din apaner', 5)], gemini: [{ text: 'Amader website: https://example.com' }], metaFails: live, hold: { waiting: true } })
      const before = Date.now()
      expect(await run(admin)).toMatchObject({ status: 'WAITING', replies: 0 })
      expect(handed(w)).toEqual([])
      expect(finished(w)).toEqual([])
      expect(w.channelStatus).toBe('FAILED')
      const p = waitArgs(w)[0].p as { until: string; steps: Array<{ tool: string; note?: string }> }
      expect(Date.parse(p.until) - before).toBeGreaterThanOrEqual(20 * 60_000 - 1_000)
      expect(Date.parse(p.until) - before).toBeLessThan(21 * 60_000)
      expect(p.steps.at(-1)).toMatchObject({ tool: 'hold' })
    })

    it('the hold outlasted Meta\'s 24 hours: then the chat waits for a person', async () => {
      const { admin, w } = world({ messages: [msg('m1', 'IN', 'price koto?', 5)], gemini: [{ text: 'Dam ৳690.' }], metaFails: restricted, hold: { ended: true } })
      expect(await run(admin)).toMatchObject({ status: 'FAILED' })
      expect(handed(w)).toEqual([expect.stringMatching(/^Meta send failed: Meta has temporarily stopped this Page/)])
    })

    it('another refusal (signed out) is not waited out: the team takes it as before', async () => {
      const token = { status: 400, error: { message: 'Error validating access token', type: 'OAuthException', code: 190 } }
      const { admin, w } = world({ messages: [msg('m1', 'IN', 'price koto?', 5)], gemini: [{ text: 'Dam ৳690.' }], metaFails: token, hold: { waiting: true } })
      expect(await run(admin)).toMatchObject({ status: 'FAILED' })
      expect(waitArgs(w)).toEqual([])
      expect(handed(w)).toHaveLength(1)
    })
  })

  it('another refusal noted beside the channel (signed out) does not pause it', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'price koto?', 5)], gemini: [{ text: 'Dam ৳690.' }], channelStatus: 'FAILED',
      channelRow: { status: 'FAILED', updated_at: new Date().toISOString(), status_error: 'The connection to this Page expired or was revoked.' } })
    await run(admin)
    expect(w.asked).toEqual(['GEMINI'])
  })
})

// 12 Dec 2026, the owner: "this chat for taking orders took long time to reply". Live, answers took 9 to 16 seconds: the
// reads before the AI model ran one after another (about half a second each), and the keys were read on every answer.
describe('answering fast', () => {
  /** The same stand-in database, each call taking `ms`; counts how many run at the same time. */
  const slow = (admin: SupabaseClient, ms: number) => {
    let now = 0
    const peaks: number[] = []
    const rpc = admin.rpc.bind(admin)
    return {
      admin: { ...admin, from: admin.from.bind(admin), rpc: async (fn: string, args?: Record<string, unknown>) => {
        now++
        peaks.push(now)
        await new Promise((r) => setTimeout(r, ms))
        now--
        return rpc(fn, args)
      } } as unknown as SupabaseClient,
      peak: () => Math.max(...peaks),
    }
  }

  it('the reads before the AI model run side by side, and the trace says where the time went', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'delivery charge koto?', 5)], gemini: [{ text: 'Dhakar vitore ৳60.' }], credits: { ok: true, charging: true } })
    const s = slow(admin, 30)
    expect(await run(s.admin)).toMatchObject({ status: 'REPLIED', replies: 1 })
    // The credit check, the model's key, products still to send and the channel's token: at the same time.
    expect(s.peak()).toBeGreaterThanOrEqual(4)
    const trace = (finished(w)[0].steps as Array<{ tool: string; note?: string; args?: { timing?: { model_ms: number[]; setup_ms: number; sent_ms: number } } }>).find((x) => x.tool === 'trace')!
    expect(trace.args?.timing?.model_ms).toHaveLength(1)
    expect(trace.args?.timing?.setup_ms).toBeGreaterThan(0)
    expect(trace.note).toMatch(/times: ready \d+\.\d s, AI \d+\.\d s, answer made at \d+\.\d s, sent at \d+\.\d s/)
  })

  it('the model\'s keys and the channel\'s token are read once a minute, not on every answer (each webhook has its own database client)', async () => {
    const { admin, w } = world({ messages: [msg('m1', 'IN', 'delivery charge koto?', 5)], gemini: [{ text: 'Dhakar vitore ৳60.' }, { text: 'Ji.' }] })
    await run(admin)
    await run({ ...admin, rpc: admin.rpc.bind(admin), from: admin.from.bind(admin) } as unknown as SupabaseClient)
    expect(w.calls.filter((c) => c.fn === 'platform_secret_get')).toHaveLength(1)
    expect(w.calls.filter((c) => c.fn === 'integration_secret_get')).toHaveLength(1)
    expect(w.meta.map((m) => m.text)).toEqual(['Dhakar vitore ৳60.', 'Ji.'])
  })
})

// 11 Dec 2026: while the database was stalled every comment said "No AI model key is saved", though the key was there.
describe('a key that could not be read', () => {
  it('is an error saying so, not "no key"', async () => {
    const { geminiFor } = await import('./runner.ts')
    const admin = {
      from: () => { const q: Record<string, unknown> = {}; for (const k of ['select', 'eq']) q[k] = () => q; q.maybeSingle = async () => ({ data: { value: { providers: [{ id: 'GEMINI', on: true }] } }, error: null }); return q },
      rpc: async () => ({ data: null, error: { message: 'canceling statement due to statement timeout' } }),
    } as unknown as SupabaseClient
    await expect(geminiFor(admin, 'gemini-3.5-flash-lite')).rejects.toThrow(/could not be read: canceling statement due to statement timeout/)
    // And nothing is kept: the next answer asks again.
    const ok = { ...admin, rpc: async () => ({ data: { api_key: 'k' }, error: null }) } as unknown as SupabaseClient
    expect(await geminiFor(ok, 'gemini-3.5-flash-lite')).not.toBeNull()
  })
})
