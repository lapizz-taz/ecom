import { afterEach, describe, expect, it } from 'vitest'
import { clientIp } from './http.ts'

// X-8fb3231297: a call made straight to the Supabase address cannot choose its own visitor address.

const SECRET = 'forward-secret-0123456789'
const g = globalThis as { Deno?: unknown }

function onSupabase(vars: Record<string, string>) {
  g.Deno = { env: { get: (k: string) => vars[k] } }
}

const req = (headers: Record<string, string>) => new Request('https://x.supabase.co/functions/v1/checkout', { headers })

afterEach(() => { delete g.Deno })

describe('clientIp', () => {
  it('in the Worker: Cloudflare\'s own address first', () => {
    expect(clientIp(req({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1' }))).toBe('203.0.113.7')
  })

  it('on Supabase with the shared secret: the address the Worker vouches for', () => {
    onSupabase({ FORWARD_SECRET: SECRET })
    expect(clientIp(req({ 'x-fullfilio-forward': SECRET, 'x-fullfilio-client-ip': '203.0.113.7', 'x-forwarded-for': '203.0.113.7, 104.16.0.1' }))).toBe('203.0.113.7')
  })

  it('on Supabase, called directly: never the address the caller wrote first', () => {
    onSupabase({ FORWARD_SECRET: SECRET })
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 198.51.100.9', 'cf-connecting-ip': '1.2.3.4' }))).toBe('198.51.100.9')
    expect(clientIp(req({ 'x-fullfilio-forward': 'wrong-secret-xxxxxxxx', 'x-fullfilio-client-ip': '1.2.3.4', 'x-forwarded-for': '1.2.3.4, 198.51.100.9' }))).toBe('198.51.100.9')
    expect(clientIp(req({ 'x-fullfilio-forward': SECRET, 'x-fullfilio-client-ip': 'not an ip', 'x-forwarded-for': '198.51.100.9' }))).toBe('198.51.100.9')
  })

  it('on Supabase before the secret is set: as before', () => {
    onSupabase({})
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 198.51.100.9' }))).toBe('1.2.3.4')
  })
})
