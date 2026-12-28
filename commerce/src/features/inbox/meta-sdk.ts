// WhatsApp's Embedded Signup through Meta's JavaScript SDK (FB.login in a popup), as Meta documents it.
// Only this way does the popup post its session info back to the page: the number added or picked, its
// account, the step a person left at, or an error. Connecting a WhatsApp Business app number
// (coexistence) requires that session logging; the plain redirect dialog cannot carry it.

import type { SdkLaunch, SignupSession } from '@/services/inbox'

export type { SdkLaunch, SignupSession }

export interface SignupResult { code: string; session: SignupSession | null }

/** The person closed or left the popup, or Meta reported an error in it. */
export class SignupStopped extends Error {
  constructor(message: string, readonly step: string | null = null) {
    super(message)
    this.name = 'SignupStopped'
  }
}

type FbLoginResponse = { authResponse?: { code?: string } | null; status?: string }
interface Fb {
  init(o: { appId: string; version: string; xfbml?: boolean; autoLogAppEvents?: boolean; cookie?: boolean }): void
  login(cb: (r: FbLoginResponse) => void, o: Record<string, unknown>): void
}
declare global {
  interface Window { FB?: Fb; fbAsyncInit?: () => void }
}

const SDK_URL = 'https://connect.facebook.net/en_US/sdk.js'
const ID = /^[0-9]{5,30}$/

/** True for a message from Meta's own pages (facebook.com and its subdomains), never a look-alike. */
export function fromFacebook(origin: string): boolean {
  try {
    const u = new URL(origin)
    return u.protocol === 'https:' && (u.hostname === 'facebook.com' || u.hostname.endsWith('.facebook.com'))
  } catch {
    return false
  }
}

const ids = (v: unknown): string[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const out = v.filter((x): x is string => typeof x === 'string' && ID.test(x)).slice(0, 20)
  return out.length ? out : undefined
}
const id = (v: unknown): string | undefined => (typeof v === 'string' && ID.test(v) ? v : undefined)

export type SignupMessage =
  | { kind: 'finish'; session: SignupSession }
  | { kind: 'cancel'; step: string | null }
  | { kind: 'error'; message: string }

/** Embedded Signup's message from the popup, or null when the message is something else. */
export function readSignupMessage(origin: string, raw: unknown): SignupMessage | null {
  if (!fromFacebook(origin) || typeof raw !== 'string') return null
  let msg: { type?: unknown; event?: unknown; data?: Record<string, unknown> }
  try {
    msg = JSON.parse(raw)
  } catch {
    return null
  }
  if (!msg || msg.type !== 'WA_EMBEDDED_SIGNUP') return null
  const event = typeof msg.event === 'string' ? msg.event : ''
  const d = msg.data && typeof msg.data === 'object' ? msg.data : {}
  if (event.startsWith('FINISH')) {
    return {
      kind: 'finish',
      session: {
        phone_number_id: id(d.phone_number_id), waba_id: id(d.waba_id), waba_ids: ids(d.waba_ids),
        messaging_account_ids: ids(d.messaging_account_ids),
      },
    }
  }
  if (event === 'CANCEL') {
    const step = typeof d.current_step === 'string' ? d.current_step.slice(0, 80) : null
    const error = typeof d.error_message === 'string' ? d.error_message.slice(0, 300) : null
    return error ? { kind: 'error', message: error } : { kind: 'cancel', step }
  }
  if (event === 'ERROR' || typeof d.error_message === 'string') {
    return { kind: 'error', message: typeof d.error_message === 'string' ? d.error_message.slice(0, 300) : 'Meta reported an error.' }
  }
  return null
}

let loading: Promise<Fb> | null = null
let initedFor = ''

/** Meta's SDK, loaded once and set up for this app. */
export function loadFacebookSdk(appId: string, version: string, timeoutMs = 15_000): Promise<Fb> {
  const ready = (fb: Fb) => {
    if (initedFor !== appId) {
      fb.init({ appId, version, xfbml: false, autoLogAppEvents: false, cookie: false })
      initedFor = appId
    }
    return fb
  }
  if (window.FB) return Promise.resolve(ready(window.FB))
  loading ??= new Promise<Fb>((resolve, reject) => {
    const timer = window.setTimeout(() => { loading = null; reject(new Error('Meta did not load. Check your connection or ad blocker, then try again.')) }, timeoutMs)
    window.fbAsyncInit = () => {
      window.clearTimeout(timer)
      if (window.FB) resolve(window.FB)
      else { loading = null; reject(new Error('Meta did not load.')) }
    }
    const s = document.createElement('script')
    s.src = SDK_URL
    s.async = true
    s.defer = true
    s.crossOrigin = 'anonymous'
    s.onerror = () => { window.clearTimeout(timer); loading = null; reject(new Error('Meta did not load. Check your connection or ad blocker, then try again.')) }
    document.head.appendChild(s)
  })
  return loading.then(ready)
}

/**
 * Opens WhatsApp's Embedded Signup. Call it straight from a click (the SDK must already be loaded), or
 * the browser blocks Meta's popup. Resolves with the code and the session info, or rejects with
 * SignupStopped when the person leaves or Meta reports an error.
 */
export function launchWhatsAppSignup(fb: Fb, launch: SdkLaunch, waitForSessionMs = 2_500): Promise<SignupResult> {
  return new Promise<SignupResult>((resolve, reject) => {
    let session: SignupSession | null = null
    let stopped: SignupMessage | null = null
    let code: string | null = null
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      window.removeEventListener('message', onMessage)
      fn()
    }
    const onMessage = (event: MessageEvent) => {
      const msg = readSignupMessage(event.origin, event.data)
      if (!msg) return
      if (msg.kind === 'finish') {
        session = msg.session
        if (code) finish(() => resolve({ code: code as string, session }))
      } else {
        stopped = msg
      }
    }
    window.addEventListener('message', onMessage)
    fb.login((r) => {
      const c = r?.authResponse?.code
      if (!c) {
        const s = stopped as SignupMessage | null
        finish(() => reject(s?.kind === 'error'
          ? new SignupStopped(`Meta: ${s.message}`)
          : new SignupStopped('WhatsApp sign-up was closed before it finished. Nothing was connected.', s?.kind === 'cancel' ? s.step : null)))
        return
      }
      code = c
      // The session info can arrive just after the code: wait a moment for it, then go on without it.
      if (session) finish(() => resolve({ code: c, session }))
      else window.setTimeout(() => finish(() => resolve({ code: c, session })), waitForSessionMs)
    }, {
      config_id: launch.config_id,
      response_type: 'code',
      override_default_response_type: true,
      extras: launch.extras,
    })
  })
}

const HANDOFF = 'fullfilio-wa-signup'

/** Keeps the SDK's answer for the callback page, which finishes the connection (one tab, 10 minutes). */
export function keepSignup(r: SignupResult & { state: string }) {
  try {
    sessionStorage.setItem(HANDOFF, JSON.stringify({ ...r, at: Date.now() }))
  } catch { /* private mode: the callback page then says the sign-in was not finished */ }
}

/** The SDK's answer kept by keepSignup (left in place until clearSignup, so a re-render reads it again). */
export function readSignup(now = Date.now()): (SignupResult & { state: string }) | null {
  try {
    const raw = sessionStorage.getItem(HANDOFF)
    if (!raw) return null
    const v = JSON.parse(raw) as SignupResult & { state: string; at: number }
    if (typeof v.code !== 'string' || typeof v.state !== 'string' || now - v.at > 10 * 60_000) return null
    return { code: v.code, state: v.state, session: v.session ?? null }
  } catch {
    return null
  }
}

/** Forgets the SDK's answer once the code has been used (it works only once). */
export function clearSignup() {
  try { sessionStorage.removeItem(HANDOFF) } catch { /* nothing kept */ }
}
