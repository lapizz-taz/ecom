import { adminTitle } from '@/lib/page-title'
import { superAdminUnlocked } from '@/lib/super-admin-gate'
import { type PrivateArea, type PrivateHead, privateHead } from './private-head'

// Keeps a private page's head (private-head.ts) in step as people move around the app: the Worker
// sends the first page's; after a click, the new page's title, description and noindex tag replace
// the old page's (a website page's canonical address, sharing tags and structured data included).

let lastPath: string | null = null
let lastArea: PrivateArea | null = null

/** Puts a private page's head in the document. The admin keeps its own title: the business's name, set once it loads. */
export function applyPrivateHead(head: PrivateHead, fromArea: PrivateArea | null = null): void {
  if (head.area !== 'admin') document.title = head.title
  else if (fromArea !== 'admin') document.title = adminTitle()
  document.head.querySelectorAll('[data-ff-seo], meta[name="description"], meta[name="robots"]').forEach((el) => el.remove())
  for (const [name, content] of [['description', head.description], ['robots', head.robots]] as const) {
    const el = document.createElement('meta')
    el.setAttribute('name', name)
    el.setAttribute('content', content)
    el.setAttribute('data-ff-seo', '')
    document.head.appendChild(el)
  }
}

/**
 * After a move to another address: a private page gets its head. A Super Admin page on a device that did not come in
 * through the secret address is left to the "page not found" it shows (which keeps search engines out too).
 */
export function syncPrivateHead(pathname: string): void {
  if (pathname === lastPath) return
  lastPath = pathname
  const head = privateHead(pathname)
  const from = lastArea
  lastArea = head?.area ?? null
  if (!head) return
  if (head.area === 'super-admin' && !superAdminUnlocked()) return
  applyPrivateHead(head, from)
}
