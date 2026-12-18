// The head of a page search engines must never show (6 Dec 2026): the admin, the Super Admin,
// sign-up, and a customer's order-confirm and unsubscribe pages. Each has a normal title and
// description (the browser tab, bookmarks and link previews read them) and a noindex rule, sent
// as a <meta name="robots"> tag and as the X-Robots-Tag header. robots.txt does not block these
// addresses: a blocked page cannot show search engines its noindex rule. The Worker puts the head
// in the page it sends (worker/storefront.ts); the app keeps it in step while moving between pages
// (private-head-sync.ts). Plain data only: the Worker imports it too.

/** Kept out of search results, and their links are not followed. */
export const PRIVATE_ROBOTS = 'noindex, nofollow'

/** Admin, sign-up and Super Admin pages, a customer's order-confirm, unsubscribe and parcel-tracking pages, and the rider app: never indexed, on any address. */
export const PRIVATE_PATH = /^\/(admin|super-admin|start|order-confirm|unsubscribe|rider|t)(\/|$)/

/** The admin keeps its own tab title (the business's name, set once it loads); every other area uses the title here. */
export type PrivateArea = 'admin' | 'super-admin' | 'account' | 'customer'

export interface PrivateHead {
  area: PrivateArea
  title: string
  description: string
  robots: string
}

const SUPER_ADMIN = 'Fullfilio Super Admin'

/** Every Super Admin page: its name as in the panel's menu, and what it holds. */
export const SUPER_ADMIN_PAGES: ReadonlyArray<readonly [path: string, name: string, description: string]> = [
  ['/super-admin', 'Overview', 'The whole platform at a glance: merchants, orders, revenue and system health, with every estimate labelled.'],
  ['/super-admin/login', 'Sign in', 'Sign in to the Fullfilio Super Admin with a platform team account.'],
  ['/super-admin/merchants', 'Merchants', 'Every business on the platform: plan, status, owner and usage, and who is affected before a status changes.'],
  ['/super-admin/merchants/new', 'New merchant', 'Open a new business on Fullfilio with its owner, plan and the standard roles, statuses and settings.'],
  ['/super-admin/merchants/:id', 'Merchant', 'One business on Fullfilio: its plan and billing, stores, team, usage and history.'],
  ['/super-admin/store-health', 'Store Health', 'Stores that may leave and stores that may upgrade, with why, so the team can call them in time.'],
  ['/super-admin/ai-chats', 'AI Chats', 'Stores\' AI chats, read only, with the AI model that wrote each reply.'],
  ['/super-admin/live', 'Live & Capacity', 'People using Fullfilio right now, store visitors, today\'s order traffic and what the system sustained under load.'],
  ['/super-admin/domains', 'Domains', 'Every store\'s custom domain: where it stands, the last check and its issues.'],
  ['/super-admin/employees', 'Employees & Roles', 'The platform team, what each role may do, and which merchants each person works on.'],
  ['/super-admin/subscriptions', 'Subscriptions & Plans', 'Plans, add-ons, invoices and payments for every business on Fullfilio.'],
  ['/super-admin/billing', 'Billing & Payments', 'Every payment stores make to Fullfilio: collected, waiting, refunded and checked with the gateway.'],
  ['/super-admin/finance', 'Income & Expenses', 'Fullfilio\'s own money: merchant payments and ad spend as they come in, and salaries, servers and other costs.'],
  ['/super-admin/credits', 'Credits & Wallets', 'Prepaid credits for SMS and courier checks: prices, top-ups and every change to a balance.'],
  ['/super-admin/sms', 'SMS Management', 'The one SMS provider account for every merchant: free SMS, credits and the sending policy.'],
  ['/super-admin/bd-courier', 'BD Courier Integration', 'The courier history (fraud) check: the provider key, limits and usage.'],
  ['/super-admin/integrations', 'Other Integrations', 'Every merchant\'s stores, couriers, payment gateways and ad accounts, and the platform\'s own services.'],
  ['/super-admin/features', 'Features & Access', 'Which features exist, who gets them, and the exceptions.'],
  ['/super-admin/support', 'Support & Issues', 'Merchants\' bug reports, the team\'s own tickets and messages from the website.'],
  ['/super-admin/pbx', 'Cloud Calling', 'Cloud Calling lines for each merchant (number, SIP trunk, extensions, routing, package) and the shared gateway.'],
  ['/super-admin/usage', 'Usage & Analytics', 'SMS and courier check use by merchant, revenue and costs, and which merchants may need help.'],
  ['/super-admin/automation', 'Automation Rules', 'Rules that watch for problems and act: notify staff, escalate tickets, open incidents or message merchants.'],
  ['/super-admin/health', 'System Health', 'Each part of the platform and how it was checked; nothing unmeasured is shown as healthy.'],
  ['/super-admin/errors', 'Error Tracker', 'Every error from the admin, this panel, server functions, webhooks and scheduled tasks, one entry per error.'],
  ['/super-admin/incidents', 'Incident Management', 'Outages and problems from report to resolution: severity, affected merchants, owner and timeline.'],
  ['/super-admin/notifications', 'Notifications', 'Announcements to merchants inside their admin, with delivery and reads per merchant.'],
  ['/super-admin/audit', 'Audit Logs', 'Every action taken in this panel: who, on which merchant, what changed, why, and whether it worked.'],
  ['/super-admin/security', 'Security Center', 'Who has access and how they sign in, the platform\'s credentials, second-person approvals and refused attempts.'],
  ['/super-admin/data', 'Data Management', 'Backups, exports, retention, merchant data deletion, import errors and restore tests.'],
  ['/super-admin/settings', 'Global Settings', 'Every platform-wide setting, the release stage of features and the history of configuration changes.'],
]

/** The admin's sign-in pages, sign-up, and the pages a shop's customer opens from an e-mail. */
const OTHER_PAGES: ReadonlyArray<readonly [path: string, area: PrivateArea, title: string, description: string]> = [
  ['/admin/login', 'account', 'Sign in · Fullfilio', 'Sign in to Fullfilio to manage your orders, stock and couriers.'],
  ['/admin/forgot-password', 'account', 'Reset your password · Fullfilio', 'Get a link by e-mail to choose a new password for your Fullfilio account.'],
  ['/admin/reset-password', 'account', 'Choose a new password · Fullfilio', 'Choose a new password for your Fullfilio account.'],
  ['/start', 'account', 'Create your business · Fullfilio', 'Open your business on Fullfilio: orders, fake-order checks, courier booking, returns and stock in one place.'],
  ['/start/finish', 'account', 'Open your business · Fullfilio', 'Confirm your e-mail and sign in, and your business on Fullfilio opens right after.'],
  ['/order-confirm/:merchant/:token', 'customer', 'Confirm your order', 'Confirm or cancel your order with the shop.'],
  ['/unsubscribe/:merchant/:token', 'customer', 'Unsubscribe', 'Stop offer e-mails from this shop.'],
  ['/t/:code', 'customer', 'Track your parcel', 'Where your parcel is now and when it should reach you.'],
  ['/rider', 'account', 'Rider · Fullfilio', 'Today\'s parcels, scans and cash for a delivery rider.'],
]

/** Any other admin page: the business's name replaces this title once the admin has loaded. */
const ADMIN_TITLE = 'Fullfilio'
const ADMIN_DESCRIPTION = 'The Fullfilio admin: orders, fake-order checks, courier booking, returns, stock and profit for your shop.'
const SUPER_ADMIN_DESCRIPTION = 'The Fullfilio platform team\'s panel: merchants, plans, billing, support and system health.'

const clean = (path: string) => path.replace(/\/{2,}/g, '/').replace(/(.)\/+$/, '$1') || '/'

/** "/super-admin/merchants/:id" matches "/super-admin/merchants/7f3c…" (one segment per name). */
function matches(pattern: string, path: string): boolean {
  const want = pattern.split('/')
  const got = path.split('/')
  return want.length === got.length && want.every((seg, i) => (seg.startsWith(':') ? got[i].length > 0 : seg === got[i]))
}

/** The head of a private page, or null for a page search engines may show. */
export function privateHead(pathname: string): PrivateHead | null {
  const path = clean(pathname)
  if (!PRIVATE_PATH.test(path)) return null
  const page = SUPER_ADMIN_PAGES.find(([p]) => matches(p, path))
  if (page) return { area: 'super-admin', title: `${page[1]} · ${SUPER_ADMIN}`, description: page[2], robots: PRIVATE_ROBOTS }
  const other = OTHER_PAGES.find(([p]) => matches(p, path))
  if (other) return { area: other[1], title: other[2], description: other[3], robots: PRIVATE_ROBOTS }
  if (path.startsWith('/super-admin')) return { area: 'super-admin', title: SUPER_ADMIN, description: SUPER_ADMIN_DESCRIPTION, robots: PRIVATE_ROBOTS }
  if (path.startsWith('/admin')) return { area: 'admin', title: ADMIN_TITLE, description: ADMIN_DESCRIPTION, robots: PRIVATE_ROBOTS }
  if (path.startsWith('/rider')) return { area: 'account', title: 'Rider · Fullfilio', description: 'Today\'s parcels, scans and cash for a delivery rider.', robots: PRIVATE_ROBOTS }
  // Another address under sign-up or a customer's link: still never indexed.
  return { area: path.startsWith('/start') ? 'account' : 'customer', title: path.startsWith('/start') ? 'Fullfilio' : 'Your order', description: path.startsWith('/start') ? ADMIN_DESCRIPTION : 'Your order with the shop.', robots: PRIVATE_ROBOTS }
}
