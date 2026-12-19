import { describe, expect, it, vi } from 'vitest'
import { anthropicGenerate, checkAnthropicKey, toClaudeMessages } from './anthropic.ts'
import { type Content, generate } from './gemini.ts'
import { chatBase, checkBaseUrl, checkChatKey, checkOpenAiKey, closestModel, friendlyOpenAiError, nearestModels } from './openai.ts'
import { providerChain, type SavedProvider, savedProviders } from './providers.ts'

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
      // A provider can be in the list once per model (18 Dec 2026): Claude's default model and Haiku both stay.
      { id: 'ANTHROPIC', model: 'claude-haiku-5-5', base_url: null, on: true },
      { id: 'CUSTOM', model: 'm1', base_url: 'https://router.example.com/v1', on: true },
    ])
    // The same model twice is one row; no model and the provider's default model are the same model.
    expect(savedProviders({ providers: [
      { id: 'GEMINI', model: 'gemini-3.5-flash' }, { id: 'GEMINI', model: 'gemini-3.5-flash', on: false }, { id: 'GEMINI' }, { id: 'GEMINI', model: 'gemini-3.5-flash-lite' },
    ] })).toEqual([
      { id: 'GEMINI', model: 'gemini-3.5-flash', base_url: null, on: true },
      { id: 'GEMINI', model: null, base_url: null, on: true },
    ])
  })

  it('a chain of several models of one provider answers in Super Admin\'s order, with the one key', () => {
    const saved = savedProviders({ providers: [
      { id: 'GEMINI', model: 'gemini-3.5-flash-lite' }, { id: 'ANTHROPIC', model: 'claude-haiku-5-5' }, { id: 'GEMINI', model: 'gemini-3.5-pro' },
    ] })
    expect(providerChain(saved, { GEMINI: 'AIza-k', ANTHROPIC: 'sk-ant-k' }).map((c) => `${c.provider} ${c.model}`))
      .toEqual(['GEMINI gemini-3.5-flash-lite', 'ANTHROPIC claude-haiku-5-5', 'GEMINI gemini-3.5-pro'])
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

// Super Admin, 8 Dec 2026: Groq's key was refused with "The model `ilama-3.3-70b-versatile` does not exist": the name was
// typed with an i for the first l.
describe('a model name typed with a slip', () => {
  const groqModels = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'whisper-large-v3-turbo', 'meta-llama/llama-4-scout-17b-16e-instruct', 'openai/gpt-oss-120b']
  /** A stand-in Groq: it knows the models above, lists them for the key, and refuses any other name as the real one does. */
  const groq = () => {
    const asked: string[] = []
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/models')) return new Response(JSON.stringify({ object: 'list', data: groqModels.map((id) => ({ id, object: 'model' })) }), { status: 200 })
      const model = (JSON.parse(String(init?.body)) as { model: string }).model
      asked.push(model)
      return groqModels.includes(model) ? chatAnswer('OK')
        : new Response(JSON.stringify({ error: { message: `The model \`${model}\` does not exist or you do not have access to it. Please pass the full model_id including any prefixes.`, type: 'invalid_request_error', code: 'model_not_found' } }), { status: 404 })
    })
    return { f: f as unknown as typeof fetch, asked }
  }

  it('"ilama-3.3-70b-versatile": the key\'s own list has the model meant, which is checked and saved instead', async () => {
    const g = groq()
    expect(await checkChatKey('GROQ', 'gsk_x', 'ilama-3.3-70b-versatile', undefined, g.f)).toEqual({ ok: true, name: 'llama-3.3-70b-versatile', corrected: 'llama-3.3-70b-versatile' })
    // The name typed, then the one meant: both asked of Groq for real.
    expect(g.asked).toEqual(['ilama-3.3-70b-versatile', 'llama-3.3-70b-versatile'])
    // A capital I, a one for an l, a missing letter, a model without its prefix.
    expect(closestModel('Ilama-3.3-70b-versatile', groqModels)).toBe('llama-3.3-70b-versatile')
    expect(closestModel('1lama-3.3-70b-versatile', groqModels)).toBe('llama-3.3-70b-versatile')
    expect(closestModel('llama-3.3-70b-versatle', groqModels)).toBe('llama-3.3-70b-versatile')
    expect(closestModel('llama-4-scout-17b-16e-instruct', groqModels)).toBe('meta-llama/llama-4-scout-17b-16e-instruct')
    expect(closestModel('gpt-oss-120b', groqModels)).toBe('openai/gpt-oss-120b')
    // Nothing near, or two as near: no guess.
    expect(closestModel('mixtral-8x7b', groqModels)).toBeNull()
    expect(closestModel('gpt-4', ['gpt-4o', 'gpt-41'])).toBeNull()
  })

  it('no model near the name: the refusal, with the nearest names the key can use (none that only hears or draws)', async () => {
    const g = groq()
    const r = await checkChatKey('GROQ', 'gsk_x', 'llama-9-big', undefined, g.f)
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.error).toMatch(/^This Groq model is not available to the key \(The model `llama-9-big` does not exist.*\)\. Names this key can use: /)
    expect(r.ok ? '' : r.error).toContain('llama-3.1-8b-instant')
    expect(r.ok ? '' : r.error).not.toContain('whisper')
    expect(nearestModels('llama', groqModels)).not.toContain('whisper-large-v3-turbo')
    // A right name is asked once; a refused key is not a model question (no list is read).
    const ok = groq()
    expect(await checkChatKey('GROQ', 'gsk_x', 'llama-3.1-8b-instant', undefined, ok.f)).toEqual({ ok: true, name: 'llama-3.1-8b-instant' })
    expect(ok.asked).toHaveLength(1)
    const refused = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), { status: 401 }))
    expect(await checkChatKey('GROQ', 'gsk_x', 'ilama-3.3-70b-versatile', undefined, refused as unknown as typeof fetch)).toEqual({ ok: false, error: 'Groq did not accept the API key' })
    expect(refused).toHaveBeenCalledTimes(1)
  })

  it('OpenAI: a name it does not know is put right from the key\'s list too', async () => {
    const f = vi.fn(async (url: string) => (url.endsWith('/models')
      ? new Response(JSON.stringify({ data: [{ id: 'gpt-4.1-mini' }, { id: 'gpt-4.1' }, { id: 'whisper-1' }] }), { status: 200 })
      : url.endsWith('/models/gpt-4.1-mini') ? new Response(JSON.stringify({ id: 'gpt-4.1-mini' }), { status: 200 })
        : new Response(JSON.stringify({ error: { message: 'The model does not exist', code: 'model_not_found' } }), { status: 404 })))
    expect(await checkOpenAiKey('sk-test-0000000000000000000000', 'gpt-4.l-mini', f as unknown as typeof fetch)).toEqual({ ok: true, name: 'gpt-4.1-mini', corrected: 'gpt-4.1-mini' })
    const far = await checkOpenAiKey('sk-test-0000000000000000000000', 'gpt-9', f as unknown as typeof fetch)
    expect(far).toEqual({ ok: false, error: expect.stringMatching(/Names this key can use: gpt-4\.1/) })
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

// 11 Dec 2026: every call that turned thinking off (comment replies, photo matching, voice notes) failed on the live
// model with only "Request contains an invalid argument."; the chat answers, with thinking on, went through.
describe('a thinking setting Gemini refuses without saying so', () => {
  const refuses = (rule: (body: { generationConfig: Record<string, unknown> }) => boolean) => {
    const bodies: Array<{ generationConfig: Record<string, unknown> }> = []
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { generationConfig: Record<string, unknown> }
      bodies.push(body)
      if (rule(body)) return new Response(JSON.stringify({ error: { code: 400, message: 'Request contains an invalid argument.', status: 'INVALID_ARGUMENT' } }), { status: 400 })
      return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '{"intent":"PRICE","public_reply":"Inbox e details dilam"}' }] }, finishReason: 'STOP' }] }), { status: 200 })
    })
    return { f, bodies }
  }
  const zeroBudget = (b: { generationConfig: Record<string, unknown> }) => (b.generationConfig.thinkingConfig as { thinkingBudget?: number } | undefined)?.thinkingBudget === 0

  it('thinking off refused: asked again with the least budget the chat answers use, and the comment reply is written', async () => {
    const { f, bodies } = refuses(zeroBudget)
    const out = await generate({ apiKey: 'k', model: 'gemini-3.5-flash-lite-t1', json: true, thinking: 0, contents: [{ role: 'user', parts: [{ text: 'Price koto?' }] }] }, f as unknown as typeof fetch)
    expect(JSON.parse(out.text)).toMatchObject({ intent: 'PRICE' })
    expect(bodies).toHaveLength(2)
    expect(bodies[1].generationConfig.thinkingConfig).toEqual({ thinkingBudget: 512 })
    // Remembered: the next call goes without it at once.
    await generate({ apiKey: 'k', model: 'gemini-3.5-flash-lite-t1', thinking: 0, contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }, f as unknown as typeof fetch)
    expect(bodies).toHaveLength(3)
  })

  it('a JSON answer refused too: asked again without it', async () => {
    const { f, bodies } = refuses((b) => zeroBudget(b) || b.generationConfig.responseMimeType === 'application/json')
    const out = await generate({ apiKey: 'k', model: 'gemini-3.5-flash-lite-t2', json: true, thinking: 0, contents: [{ role: 'user', parts: [{ text: 'Price koto?' }] }] }, f as unknown as typeof fetch)
    expect(out.text).toContain('PRICE')
    expect(bodies).toHaveLength(3)
  })

  it('any other invalid argument is still an error', async () => {
    const { f } = refuses(() => true)
    await expect(generate({ apiKey: 'k', model: 'gemini-3.5-flash-lite-t3', thinking: 512, contents: [{ role: 'user', parts: [{ text: 'x' }] }] }, f as unknown as typeof fetch))
      .rejects.toThrow(/invalid argument/)
  })
})

describe('a store\'s own models (Super Admin → AI replies → AI models)', () => {
  const saved: SavedProvider[] = [
    { id: 'GEMINI', model: 'gemini-3.5-flash-lite', base_url: null, on: true },
    { id: 'ANTHROPIC', model: 'claude-haiku-5-5', base_url: null, on: true },
    { id: 'ANTHROPIC', model: 'claude-opus-5-5', base_url: null, on: false },
  ]
  const keys = { GEMINI: 'AIza-test', ANTHROPIC: 'sk-ant-test' }
  it('all models: the switched-on rows, in the platform order', () => {
    expect(providerChain(saved, keys, null).map((c) => c.model)).toEqual(['gemini-3.5-flash-lite', 'claude-haiku-5-5'])
    expect(providerChain(saved, keys, []).map((c) => c.model)).toEqual(['gemini-3.5-flash-lite', 'claude-haiku-5-5'])
  })
  it('only the chosen ones, even one switched off for the other stores', () => {
    expect(providerChain(saved, keys, ['ANTHROPIC:claude-opus-5-5']).map((c) => c.model)).toEqual(['claude-opus-5-5'])
    expect(providerChain(saved, keys, ['ANTHROPIC:claude-haiku-5-5']).map((c) => c.model)).toEqual(['claude-haiku-5-5'])
  })
  it('chosen ones keep the platform order; a choice no longer in the list or with no key answers nothing', () => {
    expect(providerChain(saved, keys, ['ANTHROPIC:claude-opus-5-5', 'GEMINI:gemini-3.5-flash-lite']).map((c) => c.model)).toEqual(['gemini-3.5-flash-lite', 'claude-opus-5-5'])
    expect(providerChain(saved, keys, ['OPENAI:gpt-4.1-mini'])).toEqual([])
    expect(providerChain(saved, { GEMINI: 'AIza-test' }, ['ANTHROPIC:claude-haiku-5-5'])).toEqual([])
  })
})
