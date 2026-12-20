// AI Marketing: reads a store's own public website for its business profile (Phase 1, docs/AI-MARKETING.md).
//
// Only the address the owner typed, and pages on the same site. Public addresses only, every redirect checked
// (safeFetch), a cap on each page's size, on the pages read and on the time spent; robots.txt is respected. What a
// page says is data for the profile, never an instruction (the profile's prompt says so, and nothing here runs it).

import { isPublicHttpUrl, readCapped, safeFetch } from '../net.ts'

export const CRAWL_AGENT = 'FullfilioBot/1.0 (+https://fullfilio.com; AI Marketing business profile)'
export const MAX_PAGES = 10
export const PAGE_BYTES = 1_500_000
export const PAGE_TEXT = 6_000

export interface CrawledPage { url: string; title: string; description: string; headings: string[]; text: string }
export interface CrawlResult { url: string; pages: CrawledPage[]; skipped: Array<{ url: string; why: string }> }

export class CrawlError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message)
    this.name = 'CrawlError'
  }
}

/** The address as typed ("sonar.com.bd", "http://…"), as a URL: https unless the owner wrote http. */
export function startUrl(raw: string): string {
  const t = raw.trim()
  // Another scheme (ftp:, javascript:, file:) is refused, not prefixed; "shop.example:8080" is a port, not a scheme.
  const scheme = /^([a-z][a-z0-9+.-]*):(?!\d)/i.exec(t)?.[1]
  if (scheme && !/^https?$/i.test(scheme)) throw new CrawlError('The website address must start with https:// or http://.', false)
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t.replace(/^\/+/, '')}`
  let u: URL
  try {
    u = new URL(withScheme)
  } catch {
    throw new CrawlError('The website address is not a valid address.', false)
  }
  u.hash = ''
  if (!isPublicHttpUrl(u.toString(), { allowHttp: true })) {
    throw new CrawlError('The website must be a public address (not a private, local or internal one).', false)
  }
  return u.toString()
}

const site = (host: string) => host.toLowerCase().replace(/^www\./, '')

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    const k = e.toLowerCase()
    if (k.startsWith('#x')) return safeChar(parseInt(k.slice(2), 16)) ?? m
    if (k.startsWith('#')) return safeChar(parseInt(k.slice(1), 10)) ?? m
    return ENTITIES[k] ?? m
  })
}
const safeChar = (n: number) => (Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : null)

const clean = (s: string) => decodeEntities(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()

function metaContent(html: string, names: string[]): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = /\b(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase()
    if (name && names.includes(name)) {
      const content = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1]
      if (content) return clean(content).slice(0, 400)
    }
  }
  return ''
}

/** A page's title, description, headings and readable text (no scripts, styles, menus or footers). */
export function readPage(html: string, url: string): CrawledPage {
  const head = html.slice(0, 200_000)
  const title = clean(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? '').slice(0, 200)
    || metaContent(head, ['og:title']).slice(0, 200)
  const description = metaContent(head, ['description', 'og:description', 'twitter:description'])
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|nav|footer|form)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<head\b[\s\S]*?<\/head>/i, ' ')
  const headings = [...body.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => clean(m[2])).filter((h) => h && h.length <= 200)
  const text = clean(body.replace(/<\/(p|div|li|h[1-6]|section|article|tr|br)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n')).slice(0, PAGE_TEXT)
  return { url, title, description, headings: [...new Set(headings)].slice(0, 20), text }
}

/** Links on the same site, the pages that tell most about a business first. */
export function siteLinks(html: string, base: string): string[] {
  const from = new URL(base)
  const out = new Map<string, number>()
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
    let u: URL
    try {
      u = new URL(decodeEntities(m[1]), base)
    } catch {
      continue
    }
    if (!/^https?:$/.test(u.protocol) || site(u.hostname) !== site(from.hostname)) continue
    if (/\.(jpe?g|png|gif|webp|avif|svg|pdf|zip|mp4|mp3|css|js|json|xml|ico)$/i.test(u.pathname)) continue
    if (/\/(cart|checkout|account|login|signin|sign-in|register|wp-admin|wp-login|admin|search)\b/i.test(u.pathname)) continue
    u.hash = ''
    // Query strings make endless variants of the same page.
    u.search = ''
    const key = u.toString()
    if (out.has(key)) continue
    const p = u.pathname.toLowerCase()
    const rank = /about|our-story|story|who-we-are/.test(p) ? 0
      : /faq|shipping|delivery|return|refund|exchange|policy|terms/.test(p) ? 1
        : /contact|location|store/.test(p) ? 2
          : /collection|categor|shop|products?\b/.test(p) ? 3
            : /products?\/|item\//.test(p) ? 5 : 4
    out.set(key, rank)
  }
  return [...out.entries()].sort((a, b) => a[1] - b[1]).map(([u]) => u)
}

/** What robots.txt forbids to every crawler (User-agent: *) and to ours. */
export function robotsRules(txt: string): string[] {
  const rules: string[] = []
  let applies = false
  let inGroup = false
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const [k, ...rest] = line.split(':')
    const key = k.trim().toLowerCase()
    const v = rest.join(':').trim()
    if (key === 'user-agent') {
      if (!inGroup) applies = false
      inGroup = true
      if (v === '*' || /fullfiliobot/i.test(v)) applies = true
    } else {
      inGroup = false
      if (key === 'disallow' && applies && v) rules.push(v)
    }
  }
  return rules
}
export const allowedBy = (rules: string[], url: string) => {
  const path = new URL(url).pathname
  return !rules.some((r) => (r.endsWith('$') ? path === r.slice(0, -1) : path.startsWith(r.replace(/\*.*$/, ''))))
}

async function get(url: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<Response> {
  return await safeFetch(url, {
    headers: { 'user-agent': CRAWL_AGENT, accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5' },
    signal: AbortSignal.timeout(timeoutMs),
  }, { allowHttp: true, maxRedirects: 4, fetchImpl })
}

/** Reads up to `maxPages` pages of the site, the home page first. */
export async function crawlSite(raw: string, opts: { maxPages?: number; deadline?: number; fetchImpl?: typeof fetch } = {}): Promise<CrawlResult> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const maxPages = Math.min(opts.maxPages ?? MAX_PAGES, 25)
  const deadline = opts.deadline ?? Date.now() + 25_000
  const start = startUrl(raw)
  const origin = new URL(start).origin

  let rules: string[] = []
  try {
    const r = await get(`${origin}/robots.txt`, fetchImpl, 5_000)
    if (r.ok) rules = robotsRules(new TextDecoder().decode(await readCapped(r, 64_000)))
    else await r.body?.cancel().catch(() => undefined)
  } catch {
    rules = []
  }

  const pages: CrawledPage[] = []
  const skipped: CrawlResult['skipped'] = []
  const queue = [start]
  const seen = new Set<string>()
  let first = true
  while (queue.length && pages.length < maxPages && Date.now() < deadline - 3_000) {
    const url = queue.shift()!
    if (seen.has(url)) continue
    seen.add(url)
    if (!allowedBy(rules, url)) {
      if (first) throw new CrawlError('The website\'s robots.txt does not allow its home page to be read.', false)
      skipped.push({ url, why: 'robots.txt' })
      continue
    }
    let res: Response
    try {
      res = await get(url, fetchImpl, Math.min(10_000, Math.max(deadline - Date.now() - 1_000, 1_000)))
    } catch (e) {
      const msg = (e as Error).message ?? String(e)
      if (first) {
        // A redirect to a private address or to http from https is the site's doing; trying again will not help.
        throw new CrawlError(/redirect/i.test(msg) ? `The website ${msg.toLowerCase()}.` : 'The website did not answer in time.', !/redirect/i.test(msg))
      }
      skipped.push({ url, why: /redirect/i.test(msg) ? 'redirect' : 'no answer' })
      continue
    }
    const type = res.headers.get('content-type') ?? ''
    if (!res.ok || !/text\/html|application\/xhtml/i.test(type)) {
      await res.body?.cancel().catch(() => undefined)
      if (first) {
        throw new CrawlError(res.ok ? 'The website address does not open a web page.' : `The website answered with an error (HTTP ${res.status}).`,
          res.status >= 500 || res.status === 429)
      }
      skipped.push({ url, why: res.ok ? 'not a page' : `HTTP ${res.status}` })
      continue
    }
    let html: string
    try {
      html = new TextDecoder().decode(await readCapped(res, PAGE_BYTES))
    } catch {
      skipped.push({ url, why: 'too large' })
      if (first) throw new CrawlError('The website\'s home page is too large to read.', false)
      continue
    }
    const page = readPage(html, res.url || url)
    if (page.text || page.title) pages.push(page)
    if (first) {
      for (const l of siteLinks(html, res.url || url)) if (!seen.has(l)) queue.push(l)
      first = false
    }
  }
  if (!pages.length) throw new CrawlError('Nothing could be read from the website.', true)
  return { url: start, pages, skipped }
}
