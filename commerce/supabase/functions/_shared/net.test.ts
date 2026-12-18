import { describe, expect, it } from 'vitest'
import { assertPublicHttpUrl, BodyTooLargeError, checkedBaseUrl, isPrivateIp, isPublicHttpUrl, readCapped, safeFetch } from './net.ts'

describe('isPublicHttpUrl', () => {
  it('accepts public https hosts', () => {
    expect(isPublicHttpUrl('https://api.sslcommerz.com')).toBe(true)
    expect(isPublicHttpUrl('https://portal.packzy.com/api/v1')).toBe(true)
    expect(isPublicHttpUrl('https://shop.example.com/')).toBe(true)
    expect(isPublicHttpUrl('https://8.8.8.8')).toBe(true) // a public IP literal is fine
  })

  it('rejects non-https unless http is explicitly allowed', () => {
    expect(isPublicHttpUrl('http://shop.example.com')).toBe(false)
    expect(isPublicHttpUrl('http://shop.example.com', { allowHttp: true })).toBe(true)
    expect(isPublicHttpUrl('ftp://shop.example.com')).toBe(false)
    expect(isPublicHttpUrl('file:///etc/passwd')).toBe(false)
    expect(isPublicHttpUrl('not a url')).toBe(false)
  })

  it('rejects cloud metadata, loopback, link-local and RFC1918 IPv4', () => {
    for (const h of ['https://169.254.169.254/latest/meta-data/', 'https://127.0.0.1', 'https://10.0.0.5',
      'https://172.16.0.1', 'https://172.31.255.255', 'https://192.168.1.1', 'https://0.0.0.0',
      'https://100.64.0.1']) {
      expect(isPublicHttpUrl(h)).toBe(false)
    }
    // still private even when http is allowed
    expect(isPublicHttpUrl('http://192.168.0.1', { allowHttp: true })).toBe(false)
  })

  it('rejects localhost and internal suffixes', () => {
    for (const h of ['https://localhost', 'https://db.localhost', 'https://api.local', 'https://svc.internal']) {
      expect(isPublicHttpUrl(h)).toBe(false)
    }
  })

  it('rejects literal IPv6 and embedded credentials', () => {
    expect(isPublicHttpUrl('https://[::1]')).toBe(false)
    expect(isPublicHttpUrl('https://[fd00::1]')).toBe(false)
    expect(isPublicHttpUrl('https://user:pass@evil.example.com')).toBe(false)
  })
})

describe('checkedBaseUrl', () => {
  it('returns undefined for empty input so the platform default is used', () => {
    expect(checkedBaseUrl('', 'bKash API URL')).toBeUndefined()
    expect(checkedBaseUrl(null, 'bKash API URL')).toBeUndefined()
    expect(checkedBaseUrl('   ', 'bKash API URL')).toBeUndefined()
  })

  it('passes a public override through', () => {
    expect(checkedBaseUrl('https://pay.example.com', 'bKash API URL')).toBe('https://pay.example.com')
  })

  it('throws on a private or non-https override', () => {
    expect(() => checkedBaseUrl('https://169.254.169.254', 'bKash API URL')).toThrow()
    expect(() => checkedBaseUrl('http://pay.example.com', 'bKash API URL')).toThrow()
  })
})

describe('assertPublicHttpUrl', () => {
  it('returns the url when public and throws otherwise', () => {
    expect(assertPublicHttpUrl('https://ok.example.com', 'address')).toBe('https://ok.example.com')
    expect(() => assertPublicHttpUrl('https://127.0.0.1', 'address')).toThrow()
  })
})

describe('safeFetch and readCapped (security group G)', () => {
  const redirect = (to: string, status = 302) => new Response(null, { status, headers: { location: to } })

  it('drops credentials when a redirect leaves the site, and refuses https to http', async () => {
    const seen: Array<{ url: string; auth: string | null; key: string | null }> = []
    const hops = [redirect('https://other.example.net/next'), new Response('ok')]
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const h = new Headers(init?.headers)
      seen.push({ url, auth: h.get('authorization'), key: h.get('x-api-key') })
      return hops.shift()!
    }) as typeof fetch
    await safeFetch('https://shop.example.com/a', { headers: { Authorization: 'Basic abc', 'X-Api-Key': 'k', Accept: 'application/json' } }, { fetchImpl })
    expect(seen[0]).toEqual({ url: 'https://shop.example.com/a', auth: 'Basic abc', key: 'k' })
    expect(seen[1]).toEqual({ url: 'https://other.example.net/next', auth: null, key: null })

    const down = (async () => redirect('http://shop.example.com/a')) as unknown as typeof fetch
    await expect(safeFetch('https://shop.example.com/a', {}, { allowHttp: true, fetchImpl: down })).rejects.toThrow(/https to http/)
    const posted = (async () => redirect('https://other.example.net/x', 307)) as unknown as typeof fetch
    await expect(safeFetch('https://shop.example.com/a', { method: 'POST', body: '{"secret":"s"}' }, { fetchImpl: posted })).rejects.toThrow(/body to another site/)
  })

  it('stops reading a body once it passes the limit, whatever the server says its size is', async () => {
    const big = new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1024)) } }))
    await expect(readCapped(big, 10_000)).rejects.toBeInstanceOf(BodyTooLargeError)
    const declared = new Response('x', { headers: { 'content-length': '99999999' } })
    await expect(readCapped(declared, 10_000)).rejects.toBeInstanceOf(BodyTooLargeError)
    expect(await readCapped(new Response('hello'), 10)).toEqual(new TextEncoder().encode('hello'))
  })

  it('counts documentation, multicast and NAT64 addresses as not public', () => {
    for (const ip of ['192.0.2.1', '198.51.100.7', '203.0.113.9', '198.18.0.1', '224.0.0.1', '255.255.255.255', 'ff02::1', '64:ff9b::a00:1', '2001:db8::1']) {
      expect(isPrivateIp(ip)).toBe(true)
    }
    expect(isPrivateIp('93.184.216.34')).toBe(false)
  })
})
