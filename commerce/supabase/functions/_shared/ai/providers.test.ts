import { describe, expect, it, vi } from 'vitest'
import { anthropicGenerate, checkAnthropicKey, toClaudeMessages } from './anthropic.ts'
import { type Content, generate } from './gemini.ts'
import { chatBase, checkBaseUrl, checkChatKey, friendlyOpenAiError } from './openai.ts'
import { providerChain, savedProviders } from './providers.ts'

// Several AI providers at once (Super Admin's list): the order they answer in, each one's address, key and model, the
// next one stepping in when one fails, and Claude behind the same input and output as the others.

const hello: Content[] = [{ role: 'user', parts: [{ text: 'ring ache?' }] }]

/** A provider that answers like Gemini (or fails with a status). */
const geminiAnswer = (text: string) => new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 } }), { status: 200 })
const chatAnswer = (text: string) => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } }), { status: 200 })
const claudeAnswer = (content: unknown[], over: Record<string, unknown> = {}) => new Response(JSON.stringify({
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: 'end_turn', stop_sequence: null,
  usage: { input_tokens: 12, output_tokens: 4 }, ...over,
}), { status: 200, headers: { 'content-type': 'application/json' } })

describe('Super Admin\'s list of providers', () => {
  it('the saved list in order; the one-provider setting before it reads as a list of one', () => {
    expect(savedProviders({ provider: 'OPENAI', model: 'gpt-4.1-mini' })).toEqual([{ id: 'OPENAI', model: 'gpt-4.1-mini', base_url: null, on: true }])
    expect(savedProviders({})).toEqual([{ id: 'GEMINI', model: null, base_url: null, on: true }])
    expect(savedProviders({ providers: [
      { id: 'anthropic', model: '' }, { id: 'GROQ', on: false }, { id: 'NOPE' }, { id: 'ANTHROPIC', model: 'claude-haiku-5-5' }, { id: 'CUSTOM', model: 'm1', base_url: 'https://router.example.com/v1' },
    ] })).toEqual([
      { id: 'ANTHROPIC', model: null, base_url: null, on: true },
      { id: 'GROQ', model: null, base_url: null, on: false },
      { id: 'CUSTOM', model: 'm1', base_url: 'https://router.example.com/v1', on: true },
    ])
  })

  it('the calls to try: switched on, with a key, a model (its default when none is typed) and, for a custom address, the address', () => {
    const saved = savedProviders({ providers: [
      { id: 'ANTHROPIC' }, { id: 'GEMINI', on: false }, { id: 'GROQ', model: 'llama-3.1-8b-instant' }, { id: 'OPENROUTER' }, { id: 'CUSTOM', model: 'qwen' },
    ] })
    const chain = providerChain(saved, { ANTHROPIC: 'sk-ant-k', GEMINI: 'AIza-k', GROQ: 'gsk_k', CUSTOM: 'c-k' })
    // Gemini is off, OpenRouter has no key, the custom address has none typed.
    expect(chain).toEqual([
      { provider: 'ANTHROPIC', apiKey: 'sk-ant-k', model: 'claude-opus-5-5' },
      { provider: 'GROQ', apiKey: 'gsk_k', model: 'llama-3.1-8b-instant' },
    ])
  })

  it('a custom address must be https on a public host name', () => {
    expect(checkBaseUrl('https://router.example.com/v1/')).toEqual({ ok: true, url: 'https://router.example.com/v1' })
    for (const bad of ['http://router.example.com/v1', 'https://localhost:8080/v1', 'https://10.0.0.5/v1', 'https://[::1]/v1', 'https://user:pass@x.example.com', 'https://intranet/v1', 'https://x.internal/v1', 'not a url']) {
      expect(checkBaseUrl(bad).ok, bad).toBe(false)
    }
    expect(chatBase('GROQ')).toBe('https://api.groq.com/openai/v1')
    expect(chatBase('OPENROUTER')).toBe('https://openrouter.ai/api/v1')
    expect(chatBase('CUSTOM', 'https://router.example.com/v1')).toBe('https://router.example.com/v1')
    expect(() => chatBase('CUSTOM', 'http://router.example.com')).toThrow(/https/)
  })

  it('errors in words, with the provider\'s name and never its key', () => {
    expect(friendlyOpenAiError(401, 'Invalid API Key gsk_abcdefgh1234', '', 'Groq')).toBe('Groq did not accept the API key')
    expect(friendlyOpenAiError(400, 'bad key sk-or-v1-abcdef123456 here', '', 'OpenRouter')).not.toContain('abcdef123456')
    expect(friendlyOpenAiError(402, 'Insufficient credits', '', 'OpenRouter')).toBe('The OpenRouter account has no credit left')
  })
})

describe('the next provider answers when one fails', () => {
  it('Claude refuses the key, Gemini fails too, Groq answers: the customer still gets a reply', async () => {
    const urls: string[] = []
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const f = vi.fn(async (url: string | URL | Request) => {
      const u = String(url instanceof Request ? url.url : url)
      urls.push(u)
      if (u.includes('anthropic')) return new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401, headers: { 'content-type': 'application/json' } })
      if (u.includes('generativelanguage')) return new Response(JSON.stringify({ error: { code: 403, message: 'API key not valid', status: 'PERMISSION_DENIED' } }), { status: 403 })
      return chatAnswer('Ji apu, ache.')
    })
    const out = await generate({
      provider: 'ANTHROPIC', apiKey: 'sk-ant-bad', model: 'claude-opus-5-5', contents: hello,
      fallbacks: [{ provider: 'GEMINI', apiKey: 'AIza-bad', model: 'gemini-3.5-flash-lite' }, { provider: 'GROQ', apiKey: 'gsk_ok', model: 'llama-3.3-70b-versatile' }],
    }, f as unknown as typeof fetch, async () => undefined)
    expect(out.text).toBe('Ji apu, ache.')
    expect(out.provider).toBe('GROQ')
    expect(out.model).toBe('llama-3.3-70b-versatile')
    expect(urls.at(-1)).toBe('https://api.groq.com/openai/v1/chat/completions')
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([
      expect.stringContaining('AI provider ANTHROPIC failed, GEMINI answers instead'),
      expect.stringContaining('AI provider GEMINI failed, GROQ answers instead'),
    ])
    warn.mockRestore()
  })

  it('the first one answering: the others are never asked', async () => {
    const f = vi.fn(async () => geminiAnswer('Ji, ache.'))
    const out = await generate({ apiKey: 'AIza-ok', model: 'gemini-3.5-flash-lite', contents: hello, fallbacks: [{ provider: 'OPENAI', apiKey: 'sk-x', model: 'gpt-4.1-mini' }] },
      f as unknown as typeof fetch, async () => undefined)
    expect(out.text).toBe('Ji, ache.')
    expect(out.provider).toBeUndefined()
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('every one failing: the last error comes back (the run is tried again later)', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), { status: 401 }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(generate({ provider: 'GROQ', apiKey: 'gsk_x', model: 'm', contents: hello, fallbacks: [{ provider: 'OPENROUTER', apiKey: 'sk-or-x', model: 'openrouter/auto' }] },
      f as unknown as typeof fetch, async () => undefined)).rejects.toThrow('OpenRouter did not accept the API key')
    warn.mockRestore()
  })

  it('Groq, OpenRouter and a custom address get OpenAI\'s request at their own address, with max_tokens', async () => {
    const seen: Array<{ url: string; body: Record<string, unknown>; auth: string | null }> = []
    const f = vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown>, auth: new Headers(init.headers).get('authorization') })
      return chatAnswer('ok')
    })
    await generate({ provider: 'CUSTOM', apiKey: 'router-key-123', model: 'qwen-2.5', baseUrl: 'https://router.example.com/v1', contents: hello, maxOutputTokens: 300 }, f as unknown as typeof fetch)
    await generate({ provider: 'OPENROUTER', apiKey: 'sk-or-v1-abc', model: 'openai/gpt-5', contents: hello }, f as unknown as typeof fetch)
    expect(seen[0]).toMatchObject({ url: 'https://router.example.com/v1/chat/completions', auth: 'Bearer router-key-123', body: { model: 'qwen-2.5', max_tokens: 300, temperature: 0.4 } })
    expect(seen[0].body.max_completion_tokens).toBeUndefined()
    // "openai/gpt-5" reasons first: no temperature, and no OpenAI-only reasoning field sent to OpenRouter.
    expect(seen[1].url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(seen[1].body.temperature).toBeUndefined()
    expect(seen[1].body.reasoning_effort).toBeUndefined()
  })

  it('Super Admin\'s check for Groq, OpenRouter and a custom address: one tiny real request', async () => {
    const f = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { model: string; max_tokens: number }
      expect(body.max_tokens).toBe(5)
      return url.includes('groq') ? chatAnswer('OK') : new Response(JSON.stringify({ error: { message: 'The model `nope` does not exist' } }), { status: 404 })
    })
    expect(await checkChatKey('GROQ', 'gsk_x', 'llama-3.3-70b-versatile', undefined, f as unknown as typeof fetch)).toEqual({ ok: true, name: 'llama-3.3-70b-versatile' })
    const bad = await checkChatKey('OPENROUTER', 'sk-or-x', 'nope', undefined, f as unknown as typeof fetch)
    expect(bad).toEqual({ ok: false, error: expect.stringContaining('This OpenRouter model is not available to the key') })
    expect(await checkChatKey('CUSTOM', 'k', 'm', 'http://x.example.com', f as unknown as typeof fetch)).toEqual({ ok: false, error: expect.stringContaining('https') })
  })
})

describe('Claude behind the same input and output', () => {
  it('the conversation as Messages API turns: tool calls answered by their results, photos as base64, the customer first and last', () => {
    const contents: Content[] = [
      { role: 'model', parts: [{ text: 'Hello! How can we help?' }] },
      { role: 'user', parts: [{ text: 'ei ring ta ache?' }, { inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }] },
      { role: 'model', parts: [{ functionCall: { name: 'match_photo', args: { message: 'm1' }, id: 'toolu_1' } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'match_photo', response: { matches: [] }, id: 'toolu_1' } }, { text: 'r silver ta?' }] },
      { role: 'model', parts: [{ functionCall: { name: 'search_products', args: { query: 'silver ring' } } }] },
    ]
    const m = toClaudeMessages(contents)
    expect(m[0]).toEqual({ role: 'user', content: [{ type: 'text', text: '(the conversation so far)' }] })
    expect(m[1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'Hello! How can we help?' }] })
    expect(m[2]).toEqual({ role: 'user', content: [{ type: 'text', text: 'ei ring ta ache?' }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } }] })
    expect(m[3]).toEqual({ role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'match_photo', input: { message: 'm1' } }] })
    expect(m[4]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{"matches":[]}' }, { type: 'text', text: 'r silver ta?' }] })
    // The last call has no answer yet: it gets an error result, and the conversation ends with the customer.
    expect(m[5]).toEqual({ role: 'assistant', content: [{ type: 'tool_use', id: 'call_1', name: 'search_products', input: { query: 'silver ring' } }] })
    expect(m[6]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '{"error":"No answer"}', is_error: true }] })
  })

  it('a reply with thinking and a tool call: the blocks come back unchanged next time, the call is read', async () => {
    const thinking = { type: 'thinking', thinking: 'The customer wants rings.', signature: 'sig-abc' }
    const toolUse = { type: 'tool_use', id: 'toolu_9', name: 'search_products', input: { query: 'ring' } }
    const bodies: Array<Record<string, unknown>> = []
    const heads: Headers[] = []
    const f = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      heads.push(new Headers(init?.headers))
      return bodies.length === 1 ? claudeAnswer([thinking, toolUse], { stop_reason: 'tool_use' }) : claudeAnswer([{ type: 'text', text: 'Ji, ache.' }])
    })
    const first = await anthropicGenerate({
      provider: 'ANTHROPIC', apiKey: 'sk-ant-test', model: 'claude-opus-5-5', system: 'You are the shop assistant.', contents: hello, thinking: 512,
      tools: [{ name: 'search_products', description: 'Search the catalog', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }],
    }, f as unknown as typeof fetch)
    expect(first.calls).toEqual([{ name: 'search_products', args: { query: 'ring' }, id: 'toolu_9' }])
    expect(first.usage).toEqual({ input: 12, output: 4 })
    // What went to Claude: the system prompt, tools with input_schema, low effort, and the server-side fallback.
    expect(bodies[0]).toMatchObject({ model: 'claude-opus-5-5', system: 'You are the shop assistant.', output_config: { effort: 'low' }, fallbacks: 'default' })
    expect(bodies[0].tools).toEqual([{ name: 'search_products', description: 'Search the catalog', input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }])
    expect(bodies[0].temperature).toBeUndefined()
    // The key goes in a header, never in the address (this SDK sends it as a bearer token).
    expect(heads[0].get('x-api-key') ?? heads[0].get('authorization')).toMatch(/^(Bearer )?sk-ant-test$/)
    expect(heads[0].get('anthropic-beta')).toContain('server-side-fallback-2026-07-01')

    const second = await anthropicGenerate({
      provider: 'ANTHROPIC', apiKey: 'sk-ant-test', model: 'claude-opus-5-5', contents: [...hello,
        { role: 'model', parts: first.parts },
        { role: 'user', parts: [{ functionResponse: { name: 'search_products', response: { products: [] }, id: 'toolu_9' } }] }],
    }, f as unknown as typeof fetch)
    expect(second.text).toBe('Ji, ache.')
    const sent = bodies[1].messages as Array<{ role: string; content: unknown[] }>
    expect(sent[1]).toEqual({ role: 'assistant', content: [thinking, toolUse] })
    expect(sent[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_9', content: '{"products":[]}' }] })
  })

  it('a model without effort or server-side fallback gets neither; JSON is asked for in words', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const f = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return claudeAnswer([{ type: 'text', text: '{"ok":true}' }], { model: 'claude-3-5-haiku-latest' })
    })
    const out = await anthropicGenerate({ apiKey: 'sk-ant-test', model: 'claude-3-5-haiku-latest', contents: hello, json: true, thinking: 0 }, f as unknown as typeof fetch)
    expect(out.text).toBe('{"ok":true}')
    expect(bodies[0].output_config).toBeUndefined()
    expect(bodies[0].fallbacks).toBeUndefined()
    expect(bodies[0].system).toBe('Reply with the JSON only, with no other text.')
  })

  it('a refusal or a refused key is an error in words, so the next provider answers', async () => {
    const refused = vi.fn(async () => claudeAnswer([], { stop_reason: 'refusal' }))
    await expect(anthropicGenerate({ apiKey: 'sk-ant-test', model: 'claude-opus-5-5', contents: hello }, refused as unknown as typeof fetch)).rejects.toThrow('Anthropic declined to answer')
    const badKey = vi.fn(async () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401, headers: { 'content-type': 'application/json' } }))
    await expect(anthropicGenerate({ apiKey: 'sk-ant-bad', model: 'claude-opus-5-5', contents: hello }, badKey as unknown as typeof fetch)).rejects.toThrow('Anthropic did not accept the API key')
  })

  it('Super Admin\'s check looks the model up with the key (no tokens spent)', async () => {
    const f = vi.fn(async (url: string | URL | Request) => String(url).endsWith('/v1/models/claude-opus-5-5')
      ? new Response(JSON.stringify({ type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' }), { status: 200, headers: { 'content-type': 'application/json' } })
      : new Response(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'model: nope' } }), { status: 404, headers: { 'content-type': 'application/json' } }))
    expect(await checkAnthropicKey('sk-ant-test', 'claude-opus-5-5', f as unknown as typeof fetch)).toEqual({ ok: true, name: 'Claude Opus 5.5' })
    expect(await checkAnthropicKey('sk-ant-test', 'nope', f as unknown as typeof fetch)).toEqual({ ok: false, error: expect.stringContaining('Anthropic has no model called nope') })
  })
})
