import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSignup, fromFacebook, keepSignup, launchWhatsAppSignup, readSignup, readSignupMessage, type SdkLaunch, SignupStopped } from './meta-sdk'

const LAUNCH: SdkLaunch = { app_id: '1733096427752798', config_id: '555000111', version: 'v25.0', extras: { version: 'v5', setup: {} }, state: 'ST' }
const msg = (event: string, data: Record<string, unknown>) => JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data })

describe('Embedded Signup messages from the popup', () => {
  it('trusts only Meta\'s own pages', () => {
    expect(fromFacebook('https://www.facebook.com')).toBe(true)
    expect(fromFacebook('https://business.facebook.com')).toBe(true)
    expect(fromFacebook('http://www.facebook.com')).toBe(false)
    expect(fromFacebook('https://facebook.com.evil.test')).toBe(false)
    expect(fromFacebook('https://evilfacebook.com')).toBe(false)
    expect(fromFacebook('null')).toBe(false)
    expect(readSignupMessage('https://evil.test', msg('FINISH', { phone_number_id: '800000001' }))).toBeNull()
  })

  it('reads a finished sign-up (v5 and v4), keeping digit ids only', () => {
    expect(readSignupMessage('https://www.facebook.com', msg('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', {
      phone_number_id: '800000001', messaging_account_ids: ['900000002', 'x'], business_id: '700000003',
    }))).toEqual({ kind: 'finish', session: { phone_number_id: '800000001', waba_id: undefined, waba_ids: undefined, messaging_account_ids: ['900000002'] } })
    expect(readSignupMessage('https://www.facebook.com', msg('FINISH', { phone_number_id: '<b>', waba_id: '900000004' })))
      .toEqual({ kind: 'finish', session: { phone_number_id: undefined, waba_id: '900000004', waba_ids: undefined, messaging_account_ids: undefined } })
  })

  it('reads where a person left, and Meta\'s errors; ignores other messages', () => {
    expect(readSignupMessage('https://www.facebook.com', msg('CANCEL', { current_step: 'PHONE_NUMBER_SETUP' }))).toEqual({ kind: 'cancel', step: 'PHONE_NUMBER_SETUP' })
    expect(readSignupMessage('https://www.facebook.com', msg('CANCEL', { error_message: 'Number is not eligible' }))).toEqual({ kind: 'error', message: 'Number is not eligible' })
    expect(readSignupMessage('https://www.facebook.com', msg('ERROR', {}))).toEqual({ kind: 'error', message: 'Meta reported an error.' })
    expect(readSignupMessage('https://www.facebook.com', JSON.stringify({ type: 'OTHER' }))).toBeNull()
    expect(readSignupMessage('https://www.facebook.com', 'not json')).toBeNull()
    expect(readSignupMessage('https://www.facebook.com', { type: 'WA_EMBEDDED_SIGNUP' })).toBeNull()
  })
})

describe('opening the sign-up with Meta\'s SDK', () => {
  let target: EventTarget
  beforeEach(() => {
    target = new EventTarget()
    vi.stubGlobal('window', {
      addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target),
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (t: number) => clearTimeout(t),
    })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
  const post = (data: string, origin = 'https://www.facebook.com') => target.dispatchEvent(Object.assign(new Event('message'), { origin, data }))

  it('asks for a code with the WhatsApp configuration and returns it with the session info', async () => {
    const login = vi.fn((cb: (r: unknown) => void) => {
      post(msg('FINISH', { phone_number_id: '800000001', messaging_account_ids: ['900000002'] }))
      cb({ authResponse: { code: 'CODE' } })
    })
    const r = await launchWhatsAppSignup({ init: vi.fn(), login }, LAUNCH)
    expect(r).toEqual({ code: 'CODE', session: { phone_number_id: '800000001', waba_id: undefined, waba_ids: undefined, messaging_account_ids: ['900000002'] } })
    expect(login.mock.calls[0][1]).toEqual({ config_id: '555000111', response_type: 'code', override_default_response_type: true, extras: LAUNCH.extras })
  })

  it('waits a moment for session info that comes after the code, then goes on without it', async () => {
    const late = launchWhatsAppSignup({ init: vi.fn(), login: (cb) => { cb({ authResponse: { code: 'CODE' } }); post(msg('FINISH', { phone_number_id: '800000001' })) } }, LAUNCH, 50)
    expect((await late).session?.phone_number_id).toBe('800000001')
    const none = await launchWhatsAppSignup({ init: vi.fn(), login: (cb) => cb({ authResponse: { code: 'CODE' } }) }, LAUNCH, 10)
    expect(none).toEqual({ code: 'CODE', session: null })
  })

  it('says where the person left, or Meta\'s error, when no code comes back', async () => {
    const left = launchWhatsAppSignup({ init: vi.fn(), login: (cb) => { post(msg('CANCEL', { current_step: 'PHONE_NUMBER_SETUP' })); cb({ authResponse: null }) } }, LAUNCH)
    await expect(left).rejects.toBeInstanceOf(SignupStopped)
    await expect(left).rejects.toMatchObject({ step: 'PHONE_NUMBER_SETUP', message: expect.stringMatching(/Nothing was connected/) })
    const refused = launchWhatsAppSignup({ init: vi.fn(), login: (cb) => { post(msg('CANCEL', { error_message: 'Number is not eligible' })); cb({}) } }, LAUNCH)
    await expect(refused).rejects.toThrow('Meta: Number is not eligible')
  })
})

describe('handing the answer to the return page', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('keeps it for ten minutes, readable until it is cleared', () => {
    keepSignup({ code: 'CODE', state: 'ST', session: { phone_number_id: '800000001' } })
    expect(readSignup()).toEqual({ code: 'CODE', state: 'ST', session: { phone_number_id: '800000001' } })
    expect(readSignup()).not.toBeNull()
    expect(readSignup(Date.now() + 11 * 60_000)).toBeNull()
    clearSignup()
    expect(readSignup()).toBeNull()
  })
})
