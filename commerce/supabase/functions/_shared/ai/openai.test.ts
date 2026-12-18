import { describe, expect, it, vi } from 'vitest'
import { type Content, generate, GeminiError } from './gemini.ts'
import { readPdf } from './knowledge.ts'
import { checkOpenAiKey, friendlyOpenAiError, OPENAI_KEY_PATTERN, openaiGenerate, openaiTranscribe, toChatMessages, toChatTools } from './openai.ts'

// OpenAI behind the Gemini client's input and output: the conversation as Chat Completions messages (tool calls
// answered by id), tools as JSON Schema, the settings each kind of model takes, errors in plain words, voice notes
// and Super Admin's key check.

const KEY = 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789'
const ok = (message: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 3 }, ...extra }), { status: 200 })
const fail = (status: number, message: string, code = '') => new Response(JSON.stringify({ error: { message, code, type: code } }), { status })
const noSleep = async () => {}

describe('OpenAI: the conversation as Chat Completions messages', () => {
  it('system, text, photos, a tool call and its answer (by id), and no thoughts', () => {
    const contents: Content[] = [
      { role: 'user', parts: [{ text: 'eta ache?' }, { inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }] },
      { role: 'model', parts: [{ text: 'thinking', thought: true }, { functionCall: { name: 'search_products', args: { query: 'ring' }, id: 'call_a' } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'search_products', response: { products: [] }, id: 'call_a' } }] },
      { role: 'model', parts: [{ text: 'Ji apu, ache.' }] },
    ]
    expect(toChatMessages('Be kind.', contents)).toEqual([
      { role: 'system', content: 'Be kind.' },
      { role: 'user', content: [{ type: 'text', text: 'eta ache?' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'search_products', arguments: '{"query":"ring"}' } }] },
      { role: 'tool', tool_call_id: 'call_a', content: '{"products":[]}' },
      { role: 'assistant', content: 'Ji apu, ache.' },
    ])
  })

  it('a call without an id (from Gemini) gets one, the answer finds it by name, and an unanswered call is closed', () => {
    const m = toChatMessages(undefined, [
      { role: 'model', parts: [{ functionCall: { name: 'get_product', args: { product_id: 'p1' } } }, { functionCall: { name: 'quote', args: {} } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'get_product', response: { name: 'Ring' } } }] },
      { role: 'user', parts: [{ text: 'koto?' }] },
    ])
    const calls = (m[0] as { tool_calls: Array<{ id: string; function: { name: string } }> }).tool_calls
    expect(calls.map((c) => c.function.name)).toEqual(['get_product', 'quote'])
    expect(m[1]).toEqual({ role: 'tool', tool_call_id: calls[0].id, content: '{"name":"Ring"}' })
    expect(m[2]).toEqual({ role: 'tool', tool_call_id: calls[1].id, content: '{"error":"No answer"}' })
    expect(m[3]).toEqual({ role: 'user', content: 'koto?' })
  })

  it('tools as JSON Schema: lower-case types, no "nullable", a property called "type" left alone', () => {
    const [tool] = toChatTools([{ name: 'report_problem', description: 'Open a ticket', parameters: {
      type: 'OBJECT', properties: { type: { type: 'STRING', enum: ['DAMAGED', 'WRONG_ITEM'] }, note: { type: 'STRING', nullable: true } }, required: ['type'],
    } }])
    expect(tool).toEqual({ type: 'function', function: { name: 'report_problem', description: 'Open a ticket', parameters: {
      type: 'object', properties: { type: { type: 'string', enum: ['DAMAGED', 'WRONG_ITEM'] }, note: { type: 'string' } }, required: ['type'],
    } } })
    expect(toChatTools([{ name: 'hand_over', description: 'To the team' }])[0].function.parameters).toEqual({ type: 'object', properties: {} })
  })
})

describe('OpenAI: one call', () => {
  it('sends the model, messages, tools and the key in the header; tool calls come back with their ids', async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => ok({ content: null, tool_calls: [{ id: 'call_9', type: 'function', function: { name: 'get_product', arguments: '{"product_id":"p1"}' } }] }))
    const out = await openaiGenerate({ apiKey: KEY, model: 'gpt-4.1-mini', system: 'S', contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      tools: [{ name: 'get_product', description: 'd', parameters: { type: 'object', properties: { product_id: { type: 'string' } } } }], temperature: 0.5, maxOutputTokens: 600 }, f, noSleep)
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/chat/completions')
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`)
    expect(url).not.toContain(KEY)
    const body = JSON.parse(String(init.body))
    expect(body).toMatchObject({ model: 'gpt-4.1-mini', temperature: 0.5, max_completion_tokens: 600, tool_choice: 'auto' })
    expect(body.messages[0]).toEqual({ role: 'system', content: 'S' })
    expect(out.calls).toEqual([{ name: 'get_product', args: { product_id: 'p1' }, id: 'call_9' }])
    expect(out.parts).toEqual([{ functionCall: { name: 'get_product', args: { product_id: 'p1' }, id: 'call_9' } }])
    expect(out.usage).toEqual({ input: 12, output: 3 })
  })

  it('a model that reasons first (gpt-5, o-series): no temperature, little reasoning, room in the token limit', async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => ok({ content: 'ok' }))
    await openaiGenerate({ apiKey: KEY, model: 'gpt-5-mini', contents: [{ role: 'user', parts: [{ text: 'hi' }] }], maxOutputTokens: 400 }, f, noSleep)
    await openaiGenerate({ apiKey: KEY, model: 'o4-mini', contents: [{ role: 'user', parts: [{ text: 'hi' }] }], maxOutputTokens: 400 }, f, noSleep)
    const [gpt5, o4] = f.mock.calls.map(([, init]) => JSON.parse(String(init.body)))
    expect(gpt5.temperature).toBeUndefined()
    expect(gpt5).toMatchObject({ reasoning_effort: 'minimal', max_completion_tokens: 2048 })
    expect(o4).toMatchObject({ reasoning_effort: 'low' })
  })

  it('JSON answers ask for JSON, and the Gemini client hands an OPENAI request here', async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => ok({ content: '{"matches":[]}' }))
    const out = await generate({ provider: 'OPENAI', apiKey: KEY, model: 'gpt-4.1-mini', json: true, contents: [{ role: 'user', parts: [{ text: 'Answer as JSON' }] }] }, f, noSleep)
    expect(f.mock.calls[0][0]).toMatch(/\/chat\/completions$/)
    expect(JSON.parse(String(f.mock.calls[0][1].body)).response_format).toEqual({ type: 'json_object' })
    expect(out.text).toBe('{"matches":[]}')
  })

  it('a setting the model does not take is dropped once, and the call goes again', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(fail(400, "Unsupported value: 'temperature' does not support 0.4 with this model. Only the default (1) value is supported."))
      .mockResolvedValueOnce(ok({ content: 'fine' }))
    const out = await openaiGenerate({ apiKey: KEY, model: 'gpt-4.1-mini', contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }, f, noSleep)
    expect(out.text).toBe('fine')
    expect(JSON.parse(String(f.mock.calls[1][1].body)).temperature).toBeUndefined()
  })

  it('errors in plain words: a wrong key, no credit (not retried), busy (retried once); the key never shows', async () => {
    const wrong = vi.fn(async () => fail(401, `Incorrect API key provided: ${KEY}.`, 'invalid_api_key'))
    await expect(openaiGenerate({ apiKey: KEY, model: 'gpt-4.1-mini', contents: [] }, wrong, noSleep)).rejects.toMatchObject({ message: 'OpenAI did not accept the API key', retryable: false })
    const broke = vi.fn(async () => fail(429, 'You exceeded your current quota, please check your plan and billing details.', 'insufficient_quota'))
    await expect(openaiGenerate({ apiKey: KEY, model: 'gpt-4.1-mini', contents: [] }, broke, noSleep)).rejects.toMatchObject({ retryable: false })
    expect(broke).toHaveBeenCalledTimes(1)
    const busy = vi.fn().mockResolvedValueOnce(fail(429, 'Rate limit reached')).mockResolvedValueOnce(ok({ content: 'after a wait' }))
    expect((await openaiGenerate({ apiKey: KEY, model: 'gpt-4.1-mini', contents: [] }, busy, noSleep)).text).toBe('after a wait')
    expect(friendlyOpenAiError(400, `bad request for ${KEY}`)).not.toContain(KEY.slice(8))
    // A gateway's own key, in any format, is never shown (#151).
    expect(friendlyOpenAiError(403, 'key gw_live_Ab12Cd34Ef56 is not allowed', '', 'Custom', 'gw_live_Ab12Cd34Ef56')).not.toContain('Ab12Cd34')
    expect(friendlyOpenAiError(403, `token ${'x'.repeat(40)} refused`)).not.toContain('x'.repeat(32))
    const err = await openaiGenerate({ apiKey: KEY, model: 'gpt-4.1-mini', contents: [] }, wrong, noSleep).catch((e) => e)
    expect(err).toBeInstanceOf(GeminiError)
  })
})

describe('OpenAI: a PDF knowledge file', () => {
  it('a PDF goes as a file part; readPdf returns the text without fences', async () => {
    const m = toChatMessages(undefined, [{ role: 'user', parts: [{ inlineData: { mimeType: 'application/pdf', data: 'JVBERi0x' } }, { text: 'Copy the text' }] }])
    expect(m[0]).toEqual({ role: 'user', content: [{ type: 'file', file: { filename: 'document.pdf', file_data: 'data:application/pdf;base64,JVBERi0x' } }, { type: 'text', text: 'Copy the text' }] })
    const f = vi.fn(async (_url: string, _init: RequestInit) => ok({ content: '```\nReturns\r\nWithin 3 days.\n```' }))
    expect(await readPdf({ apiKey: KEY, model: 'gpt-4.1-mini', provider: 'OPENAI', fetch: f as unknown as typeof fetch }, 'JVBERi0x')).toBe('Returns\nWithin 3 days.')
    expect(JSON.stringify(JSON.parse(String(f.mock.calls[0][1].body)).messages)).toContain('application/pdf')
  })
})

describe('OpenAI: voice notes and the key check', () => {
  it('a voice note goes to the transcription model as a file; a format it cannot read gives no text', async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ text: ' amar order kothay? ' }), { status: 200 }))
    expect(await openaiTranscribe(KEY, { mime: 'audio/ogg; codecs=opus', data: btoa('voice') }, f)).toBe('amar order kothay?')
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions')
    const form = init.body as FormData
    expect(form.get('model')).toBe('whisper-1')
    expect((form.get('file') as File).name).toBe('voice-note.ogg')
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`)
    expect(await openaiTranscribe(KEY, { mime: 'audio/amr', data: btoa('x') }, vi.fn(async () => fail(400, 'Invalid file format')))).toBe('')
  })

  it('Super Admin\'s check: the key can use the model, or why not', async () => {
    expect(await checkOpenAiKey(KEY, 'gpt-4.1-mini', vi.fn(async () => new Response(JSON.stringify({ id: 'gpt-4.1-mini' }), { status: 200 })))).toEqual({ ok: true, name: 'gpt-4.1-mini' })
    expect(await checkOpenAiKey(KEY, 'gpt-4.1-mini', vi.fn(async () => fail(401, 'Incorrect API key provided')))).toEqual({ ok: false, error: 'OpenAI did not accept the API key' })
    expect((await checkOpenAiKey(KEY, 'gpt-9', vi.fn(async () => fail(404, 'The model `gpt-9` does not exist')))).ok).toBe(false)
    expect(OPENAI_KEY_PATTERN.test(KEY)).toBe(true)
    expect(OPENAI_KEY_PATTERN.test('AIzaSyD-not-an-openai-key-000000')).toBe(false)
  })
})
