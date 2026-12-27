import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { plainText, postFaq, POSTS, relatedPosts } from './blog-posts'
import { siteHead } from './site-head'
import { SITE_PAGES } from './site-meta'

const blockTexts = (b: (typeof POSTS)[number]['body'][number]): string[] => {
  if ('p' in b) return [b.p]
  if ('tip' in b) return [b.tip]
  if ('list' in b) return b.list
  if ('steps' in b) return b.steps
  if ('table' in b) return b.table.rows.flat()
  if ('faq' in b) return b.faq.map((f) => f.a)
  return []
}

describe('blog posts', () => {
  it('have unique slugs, newest first, and fit in search results', () => {
    expect(new Set(POSTS.map((p) => p.slug)).size).toBe(POSTS.length)
    const dates = POSTS.map((p) => p.date)
    expect([...dates].sort().reverse()).toEqual(dates)
    for (const p of SITE_PAGES) {
      expect(p.title.length, p.path).toBeLessThanOrEqual(60)
      expect(p.description.length, p.path).toBeLessThanOrEqual(155)
    }
  })

  it('link only to pages the website has', () => {
    const pages = new Set([...SITE_PAGES.map((p) => p.path), '/#pricing', '/start'])
    for (const post of POSTS) {
      for (const text of post.body.flatMap(blockTexts)) {
        for (const [, href] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
          if (href.startsWith('/')) expect(pages.has(href), `${post.slug} → ${href}`).toBe(true)
        }
      }
    }
  })

  it('each has its sharing picture', () => {
    for (const post of POSTS) expect(existsSync(join(process.cwd(), 'public', post.image ?? '')), post.slug).toBe(true)
  })

  it('reads text without its link and bold marks', () => {
    expect(plainText('See [the guide](/blog/x) and **this**.')).toBe('See the guide and this.')
  })

  it('suggests posts on the same topic first', () => {
    const post = POSTS.find((p) => p.tag === 'Integrations')!
    expect(relatedPosts(post)[0].tag).toBe('Integrations')
    expect(relatedPosts(post).some((p) => p.slug === post.slug)).toBe(false)
  })
})

describe('the head of a post', () => {
  const post = POSTS.find((p) => postFaq(p).length)!
  const head = siteHead(`/blog/${post.slug}`, 'https://fullfilio.com')!
  const graph = (head.jsonld[0] as { '@graph': Array<Record<string, unknown>> })['@graph']

  it('shares the post’s own picture', () => {
    expect(head.og.image).toBe(`https://fullfilio.com${post.image}`)
    expect(head.twitter.image).toBe(`https://fullfilio.com${post.image}`)
  })

  it('lists its questions as an FAQ page, without link marks', () => {
    const faq = graph.find((n) => n['@type'] === 'FAQPage') as { mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }> }
    expect(faq.mainEntity.length).toBe(postFaq(post).length)
    for (const q of faq.mainEntity) expect(q.acceptedAnswer.text).not.toMatch(/\]\(/)
  })
})

describe('the home page’s plans', () => {
  const app = (offers?: Parameters<typeof siteHead>[2]) => {
    const graph = (siteHead('/', 'https://fullfilio.com', offers)!.jsonld[0] as { '@graph': Array<Record<string, unknown>> })['@graph']
    return graph.find((n) => n['@type'] === 'SoftwareApplication') as Record<string, unknown>
  }

  it('are offers in taka when known', () => {
    const offers = app([{ name: 'Starter', price: 1600, interval: 'MONTH' }, { name: 'Pro', price: 5990, interval: 'MONTH' }]).offers as Record<string, unknown>
    expect(offers).toMatchObject({ '@type': 'AggregateOffer', priceCurrency: 'BDT', lowPrice: 1600, highPrice: 5990, offerCount: 2 })
  })

  it('are left out when unknown or free', () => {
    expect(app().offers).toBeUndefined()
    expect(app([{ name: 'Founder', price: 0, interval: 'MONTH' }]).offers).toBeUndefined()
  })
})

describe('two products in the structured data', () => {
  const both = [
    { name: 'Starter', price: 1600, interval: 'MONTH', product: 'ORDERS' },
    { name: 'Pro', price: 5990, interval: 'MONTH', product: 'ORDERS' },
    { name: 'AI Messaging Starter', price: 5000, interval: 'MONTH', product: 'AI' },
    { name: 'AI Messaging Pro', price: 7000, interval: 'MONTH', product: 'AI' },
  ]
  const software = (path: string) => {
    const graph = (siteHead(path, 'https://fullfilio.com', both)!.jsonld[0] as { '@graph': Array<Record<string, unknown>> })['@graph']
    return graph.find((n) => n['@type'] === 'SoftwareApplication') as Record<string, unknown> | undefined
  }

  it('the home page lists Order Management only', () => {
    expect(software('/')?.offers).toMatchObject({ lowPrice: 1600, highPrice: 5990, offerCount: 2 })
  })

  it('the AI Messaging page lists the AI plans, priced on that page', () => {
    const app = software('/ai-messaging')!
    expect(app).toMatchObject({ name: 'Fullfilio AI Messaging', url: 'https://fullfilio.com/ai-messaging' })
    expect(app.offers).toMatchObject({ lowPrice: 5000, highPrice: 7000, offerCount: 2 })
    const first = (app.offers as { offers: Array<{ url: string }> }).offers[0]
    expect(first.url).toBe('https://fullfilio.com/ai-messaging#pricing')
  })

  it('offers from a file built before SQL 69 (no product) count as Order Management', () => {
    const old = [{ name: 'Starter', price: 1600, interval: 'MONTH' }]
    const graph = (siteHead('/ai-messaging', 'https://fullfilio.com', old)!.jsonld[0] as { '@graph': Array<Record<string, unknown>> })['@graph']
    expect((graph.find((n) => n['@type'] === 'SoftwareApplication') as Record<string, unknown>).offers).toBeUndefined()
  })
})
