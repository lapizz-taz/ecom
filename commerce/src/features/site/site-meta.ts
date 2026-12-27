// What each public page of the Fullfilio website says about itself: tab title, meta description,
// social sharing and structured data. One list, used by the app (the tab title and tags after a
// click), by the build (pages made as HTML, src/site-prerender.tsx) and by the Worker (the page's
// head, sitemap.xml and llms.txt on fullfilio.com, worker/site.ts). Plain data only: the Worker
// imports it too.
//
// Title parts are separated with " | ". Titles stay within about 60 characters and descriptions within about 155, which is what search
// results show.
import { POSTS } from './blog-posts'

export const SITE_NAME = 'Fullfilio'
export const SITE_ORIGIN = 'https://fullfilio.com'
/** The picture shown when a page is shared (1200 × 630). */
export const SITE_IMAGE = '/media/fullfilio-og.png'
export const SITE_TAGLINE = 'Order management for cash-on-delivery sellers in Bangladesh'
/** Where people write to Fullfilio: shown on the website, in the admin's help and in structured data. */
export const SUPPORT_EMAIL = 'help@fullfilio.com'
export const SITE_SOCIAL = ['https://www.facebook.com/fullfilio/', 'https://www.instagram.com/fullfiliohq/']
/**
 * The website's Meta pixel: the "FullFilio" dataset in the Fullfilio business's Events Manager.
 * Public: the browser sends it with every event. Empty: no pixel and no server events (site-pixel.ts).
 */
export const SITE_META_PIXEL: string = '1871039407582107'
/** The website's pixel events; two letters each in the event id, and the server takes only these. */
export type SiteEvent = 'PageView' | 'ViewContent' | 'Lead' | 'CompleteRegistration' | 'StartTrial'
export const SITE_EVENT_CODES: Record<SiteEvent, string> = { PageView: 'pv', ViewContent: 'vc', Lead: 'ld', CompleteRegistration: 'cr', StartTrial: 'st' }
/** Where the browser sends the server copy of each event (worker/site-events.ts). */
export const SITE_EVENT_PATH = '/__site/event'

export interface SitePageMeta {
  path: string
  title: string
  description: string
  /** The page's own heading, for the breadcrumb trail and structured data. */
  name: string
  kind: 'home' | 'page' | 'blog' | 'post' | 'contact' | 'legal'
  /** Posts: when written. */
  published?: string
  /** Last real change, for sitemap.xml. */
  modified?: string
  /** The page's own picture for sharing (posts), else SITE_IMAGE. */
  image?: string
}

const LEGAL_UPDATED = '2026-10-17'
/** The home page's last real change (copy, sections, pricing), for sitemap.xml. */
const HOME_UPDATED = '2026-12-27'
const CONTACT_UPDATED = '2026-12-05'

const POST_PAGES: SitePageMeta[] = POSTS.map((p) => ({
  path: `/blog/${p.slug}`,
  title: `${p.title} | Fullfilio`.length <= 60 ? `${p.title} | Fullfilio` : p.title,
  description: p.excerpt,
  name: p.title,
  kind: 'post',
  published: p.date,
  modified: p.updated ?? p.date,
  image: p.image,
}))

export const SITE_PAGES: SitePageMeta[] = [
  {
    path: '/',
    title: 'Fullfilio | Order Management for COD Sellers in Bangladesh',
    description: 'Orders, courier booking, fraud checks, stock and profit in one place, for cash-on-delivery sellers in Bangladesh. Works with Shopify and WooCommerce.',
    name: 'Fullfilio',
    kind: 'home',
    modified: HOME_UPDATED,
  },
  {
    path: '/ai-messaging',
    title: 'AI Messaging for Facebook Pages in Bangladesh | Fullfilio',
    description: 'An AI sales agent for Messenger, Instagram and WhatsApp: replies in Bangla, Banglish or English, shows products with prices, takes the order.',
    name: 'AI Messaging',
    kind: 'page',
    modified: '2026-12-27',
  },
  {
    path: '/blog',
    title: 'Fullfilio Blog | Guides for COD Sellers in Bangladesh',
    description: 'Practical guides for online sellers in Bangladesh: stop fake COD orders, book couriers in bulk, handle returns (RTS) and sync Shopify or WooCommerce.',
    name: 'Blog',
    kind: 'blog',
    modified: POSTS.map((p) => p.updated ?? p.date).sort().at(-1),
  },
  ...POST_PAGES,
  {
    path: '/contact',
    title: 'Contact Fullfilio | Plans, Setup and Support',
    description: 'Questions about plans, moving from another tool, or connecting Shopify or WooCommerce? Message the Fullfilio team and a person replies.',
    name: 'Contact',
    kind: 'contact',
    modified: CONTACT_UPDATED,
  },
  {
    path: '/privacy',
    title: 'Privacy Policy | Fullfilio',
    description: 'What Fullfilio handles for online stores in Bangladesh and their customers, how Facebook, Instagram and WhatsApp data is used, and your choices.',
    name: 'Privacy policy',
    kind: 'legal',
    modified: '2026-11-01',
  },
  {
    path: '/terms',
    title: 'Terms of Service | Fullfilio',
    description: 'The terms for every business that uses Fullfilio: your data, connected services, payment, acceptable use, availability and closing your account.',
    name: 'Terms of service',
    kind: 'legal',
    modified: LEGAL_UPDATED,
  },
  {
    path: '/data-deletion',
    title: 'Data Deletion Instructions | Fullfilio',
    description: 'How to remove what Fullfilio holds, including Facebook, Instagram and WhatsApp data: disconnect, remove the app, or ask us to delete it in 30 days.',
    name: 'Data deletion instructions',
    kind: 'legal',
    modified: LEGAL_UPDATED,
  },
]

/** The page at path ("/blog/x/" and "/blog/x" are the same page), or null when the website has none. */
export function siteMeta(path: string): SitePageMeta | null {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path
  return SITE_PAGES.find((m) => m.path === p) ?? null
}

/** Where the build keeps the page's HTML (scripts/prerender-site.mjs), read by the Worker: "/_site/blog--x.txt". */
export const siteFile = (path: string): string => `/_site/${path === '/' ? 'index' : path.replace(/^\/+/, '').replace(/\//g, '--')}.txt`
/** The first line of that file: the Worker uses the page only when it names this path. */
export const siteFileMark = (path: string): string => `<!--ff-site:${path}-->`
