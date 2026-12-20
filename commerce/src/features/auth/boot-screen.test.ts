import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

/** index.html's first screen (the inline script), run against a small stand-in page. */
const html = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8')
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
const script = scripts.find((s) => s.includes('Loading your workspace'))!
/** The installed app's jump to the dashboard (the first inline script in the body). */
const appStart = scripts.find((s) => s.includes('display-mode: standalone'))!

interface Box { cssText: string; html: string }
function boot(path: string, opts: { session?: Record<string, string>; theme?: string; hash?: string; now?: number } = {}) {
  const now = opts.now ?? 1_000_000
  const meta: Record<string, string> = { content: '#2142e7' }
  let box: Box | null = null
  const store = (o: Record<string, string> = {}) => ({ getItem: (k: string) => o[k] ?? null })
  const window = { sessionStorage: store(opts.session), localStorage: store(opts.theme ? { 'admin-theme': opts.theme } : {}), matchMedia: () => ({ matches: false }) }
  const document = {
    getElementById: () => ({ firstChild: null, appendChild: (b: { style: { cssText: string }; innerHTML: string }) => { box = { cssText: b.style.cssText, html: b.innerHTML } } }),
    querySelector: () => ({ get content() { return meta.content }, set content(v) { meta.content = v }, setAttribute: (k: string, v: string) => { meta[k] = v } }),
    createElement: () => ({ style: { cssText: '' }, innerHTML: '', setAttribute: () => undefined }),
  }
  runInNewContext(script, { window, document, location: { pathname: path, hash: opts.hash ?? '' }, Date: { now: () => now }, matchMedia: window.matchMedia })
  return { box: box as Box | null, meta }
}

describe('the first screen of the admin (index.html)', () => {
  it('shows the loading screen on the dashboard, never a blank page', () => {
    const { box, meta } = boot('/admin/orders')
    expect(box?.html).toContain('Loading your workspace')
    expect(box?.cssText).toContain('#f4f3f0')
    expect(meta.content).toBe('#f4f3f0')
    expect(meta['data-base']).toBe('#2142e7')
  })

  it('says Signing in… after a sign-in, and in the dark theme', () => {
    const { box } = boot('/admin', { session: { 'fullfilio-signing-in': String(1_000_000 - 2000) }, theme: 'dark' })
    expect(box?.html).toContain('Signing in')
    expect(box?.cssText).toContain('#0c0b0a')
  })

  it('says Signing out… on the sign-in page only, while the mark is fresh', () => {
    const fresh = { 'fullfilio-signing-out': String(1_000_000 - 3000) }
    expect(boot('/admin/login', { session: fresh }).box?.html).toContain('Signing out')
    // A sign-in made within the 20 s lands on the dashboard: never "Signing out…" there (the owner's screenshot).
    expect(boot('/admin', { session: fresh }).box?.html).not.toContain('Signing out')
    const old = { 'fullfilio-signing-out': String(1_000_000 - 25_000) }
    expect(boot('/admin/login', { session: old }).box?.html).toBe('')
  })

  it('back from Google on the sign-in page: Signing in…', () => {
    expect(boot('/admin/login', { hash: '#/sso-callback?x=1' }).box?.html).toContain('Signing in')
  })

  it('the sign-in page alone: its own background, no loader (one sign-in screen)', () => {
    const { box, meta } = boot('/admin/login', { theme: 'dark' })
    expect(box?.html).toBe('')
    expect(box?.cssText).toContain('#12110f')
    expect(meta.content).toBe('#12110f')
  })

  it('stores, the website, password pages and the Super Admin seen by a visitor are left alone', () => {
    expect(boot('/').box).toBeNull()
    expect(boot('/products/ring').box).toBeNull()
    expect(boot('/admin/forgot-password').box).toBeNull()
    expect(boot('/super-admin').box).toBeNull()
    expect(boot('/super-admin/login').box).toBeNull()
    expect(boot('/super-admin/login', { session: { 'fullfilio-signing-out': String(1_000_000 - 1000) } }).box?.html).toContain('Signing out')
  })

  it('their hashes are allowed by the content security policy (public/_headers and vercel.json)', () => {
    for (const code of [script, appStart]) {
      const hash = createHash('sha256').update(code).digest('base64')
      for (const file of ['../../../public/_headers', '../../../vercel.json']) {
        expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toContain(`'sha256-${hash}'`)
      }
    }
  })
})

/** Runs the installed app's start check against a stand-in page; returns where it went, or null. */
function start(opts: { path?: string; standalone?: boolean; cookie?: string; keys?: string[]; boot?: unknown; host?: string }) {
  let went: string | null = null
  const host = opts.host ?? 'fullfilio.com'
  const boot = opts.boot === undefined ? { host: 'fullfilio.com', site: { kind: 'platform' } } : opts.boot
  const window = {
    matchMedia: (q: string) => ({ matches: !!opts.standalone && q.includes('standalone') }),
    localStorage: Object.fromEntries((opts.keys ?? []).map((k) => [k, '1'])),
  }
  const document = {
    cookie: opts.cookie ?? '',
    getElementById: () => (boot ? { textContent: JSON.stringify(boot) } : null),
    documentElement: { style: {} as Record<string, string> },
    createElement: () => ({ textContent: '' }),
    head: { appendChild: () => undefined },
  }
  const location = { pathname: opts.path ?? '/', search: '', host, replace: (u: string) => { went = u } }
  runInNewContext(appStart, { window, document, location, navigator: {}, JSON, Object })
  return went
}

describe('the installed app opens the dashboard when signed in (index.html)', () => {
  it('leaves the home page for /admin before it is drawn, signed in with Clerk or the built-in sign-in', () => {
    expect(start({ standalone: true, cookie: '__client_uat=1734500000' })).toBe('/admin')
    expect(start({ standalone: true, keys: ['sb-abc-auth-token'] })).toBe('/admin')
  })
  it('stays on the home page signed out, in a browser tab, on other pages and on a store\'s own address', () => {
    expect(start({ standalone: true, cookie: '__client_uat=0' })).toBeNull()
    expect(start({ standalone: false, cookie: '__client_uat=1734500000' })).toBeNull()
    expect(start({ standalone: true, cookie: '__client_uat=1734500000', path: '/pricing' })).toBeNull()
    expect(start({ standalone: true, keys: ['sb-abc-auth-token'], boot: { host: 'shop.example.com', site: { kind: 'store' } }, host: 'shop.example.com' })).toBeNull()
    expect(start({ standalone: true, keys: ['sb-abc-auth-token'], boot: null })).toBeNull()
  })
})
