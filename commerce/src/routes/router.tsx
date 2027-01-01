import type { ComponentType } from 'react'
import { createBrowserRouter, matchRoutes, Navigate, type RouteObject, useLocation } from 'react-router'
import { type Access, MESSAGING_SETUP } from '@/lib/access'
import { currentSite, storeBasename } from '@/lib/merchant'
import { SUPER_ADMIN_ENTRY, unlockSuperAdmin } from '@/lib/super-admin-gate'
import { RouteError } from '@/routes/route-error'

// Every page is lazy-loaded so the storefront never downloads admin code.
type Loader = () => Promise<{ default: ComponentType }>
const page = (load: Loader) => ({ lazy: async () => ({ Component: (await load()).default }) })

const admin = (path: string, load: Loader, permission?: Access): RouteObject => ({
  path,
  handle: { permission },
  ...page(load),
})

/**
 * An AI Messaging page: shown once the AI is set up; before, the workspace's turn-on page (and its setup) stands in
 * its place (AiGate, 12 Dec 2026).
 */
const ai = (path: string, load: Loader, permission?: Access): RouteObject => ({
  path,
  handle: { permission },
  lazy: async () => {
    const [{ default: Page }, { AiGate }] = await Promise.all([load(), import('@/features/ai-messaging/onboarding/gate')])
    return { Component: () => <AiGate><Page /></AiGate> }
  },
})

/**
 * A page that moved into the AI Messaging workspace: its old address opens the new one, with the rest of the address
 * kept (a chat, a filter). `tabs` sends an old page's tabs to the pages they became.
 */
function Moved({ to, tabs }: { to: string; tabs?: Record<string, string> }) {
  const { search, hash } = useLocation()
  const query = new URLSearchParams(search)
  const target = (tabs && tabs[query.get('tab') ?? '']) || to
  if (tabs) query.delete('tab')
  const [path, own] = target.split('?')
  for (const [k, v] of new URLSearchParams(own ?? '')) query.set(k, v)
  const rest = query.toString()
  return <Navigate to={`${path}${rest ? `?${rest}` : ''}${hash}`} replace />
}
const moved = (path: string, to: string, tabs?: Record<string, string>): RouteObject => ({ path, element: <Moved to={to} tabs={tabs} /> })

// Super Admin pages name their module; the layout and the database both check it.
const platform = (path: string, module: string, load: Loader): RouteObject => ({
  path,
  handle: { module },
  ...page(load),
})

// A business's store: its own domain, <name>.<root domain> or /s/<name>.
const storefront: RouteObject = {
    path: '/',
    ...page(() => import('@/layouts/storefront-layout')),
    errorElement: <RouteError />,
    children: [
      { index: true, ...page(() => import('@/pages/storefront/home')) },
      { path: 'shop', ...page(() => import('@/pages/storefront/shop')) },
      { path: 'collection/:slug', ...page(() => import('@/pages/storefront/shop')) },
      { path: 'search', ...page(() => import('@/pages/storefront/shop')) },
      { path: 'product/:slug', ...page(() => import('@/pages/storefront/product')) },
      { path: 'cart', ...page(() => import('@/pages/storefront/cart')) },
      { path: 'checkout', ...page(() => import('@/pages/storefront/checkout')) },
      { path: 'order-success', ...page(() => import('@/pages/storefront/order-success')) },
      { path: 'track-order', ...page(() => import('@/pages/storefront/track-order')) },
      { path: 'login', ...page(() => import('@/pages/storefront/login')) },
      { path: 'register', ...page(() => import('@/pages/storefront/register')) },
      { path: 'forgot-password', ...page(() => import('@/pages/storefront/forgot-password')) },
      { path: 'reset-password', ...page(() => import('@/pages/storefront/reset-password')) },
      { path: 'account', ...page(() => import('@/pages/storefront/account')) },
      { path: 'account/orders/:id', ...page(() => import('@/pages/storefront/account-order')) },
      { path: 'contact', ...page(() => import('@/pages/storefront/contact')) },
      { path: 'policies', ...page(() => import('@/pages/storefront/policies')) },
      { path: 'policies/:policy', ...page(() => import('@/pages/storefront/policies')) },
      { path: '*', ...page(() => import('@/pages/storefront/not-found')) },
    ],
  }

/** The secret entry address: remembers this device, then opens the Super Admin. */
function SuperAdminEntry() {
  unlockSuperAdmin()
  return <Navigate to="/super-admin" replace />
}

// Pages every address has: sign-in, sign-up, the admin and the Super Admin.
const shared: RouteObject[] = [
  ...(SUPER_ADMIN_ENTRY ? [{ path: SUPER_ADMIN_ENTRY, element: <SuperAdminEntry /> }] : []),
  { path: '/super-admin/login', errorElement: <RouteError />, ...page(() => import('@/pages/super-admin/login')) },
  {
    path: '/super-admin',
    ...page(() => import('@/layouts/super-admin-layout')),
    errorElement: <RouteError />,
    children: [
      { index: true, handle: { module: 'overview' }, ...page(() => import('@/pages/super-admin/overview')) },
      platform('merchants', 'merchants', () => import('@/pages/super-admin/merchants')),
      platform('live', 'merchants', () => import('@/pages/super-admin/live')),
      platform('store-health', 'merchants', () => import('@/pages/super-admin/store-health')),
      platform('ai-chats', 'support', () => import('@/pages/super-admin/ai-chats')),
      platform('domains', 'merchants', () => import('@/pages/super-admin/domains')),
      platform('merchants/new', 'merchants', () => import('@/pages/super-admin/merchant-new')),
      platform('merchants/:id', 'merchants', () => import('@/pages/super-admin/merchant-detail')),
      platform('employees', 'employees', () => import('@/pages/super-admin/employees')),
      platform('subscriptions', 'subscriptions', () => import('@/pages/super-admin/subscriptions')),
      platform('billing', 'subscriptions', () => import('@/pages/super-admin/billing')),
      platform('finance', 'finance', () => import('@/pages/super-admin/finance')),
      platform('credits', 'credits', () => import('@/pages/super-admin/credits')),
      platform('sms', 'sms', () => import('@/pages/super-admin/sms')),
      platform('bd-courier', 'bd_courier', () => import('@/pages/super-admin/bd-courier')),
      platform('integrations', 'integrations', () => import('@/pages/super-admin/integrations')),
      platform('features', 'features', () => import('@/pages/super-admin/features')),
      platform('support', 'support', () => import('@/pages/super-admin/support')),
      platform('pbx', 'pbx', () => import('@/pages/super-admin/pbx')),
      platform('usage', 'usage', () => import('@/pages/super-admin/usage')),
      platform('automation', 'automation', () => import('@/pages/super-admin/automation')),
      platform('health', 'health', () => import('@/pages/super-admin/health')),
      platform('errors', 'health', () => import('@/pages/super-admin/errors')),
      platform('incidents', 'incidents', () => import('@/pages/super-admin/incidents')),
      platform('notifications', 'notifications', () => import('@/pages/super-admin/notifications')),
      platform('audit', 'audit', () => import('@/pages/super-admin/audit')),
      platform('security', 'security', () => import('@/pages/super-admin/security')),
      platform('data', 'data', () => import('@/pages/super-admin/data')),
      platform('settings', 'settings', () => import('@/pages/super-admin/settings')),
      { path: '*', ...page(() => import('@/pages/storefront/not-found')) },
    ],
  },
  { path: '/start', errorElement: <RouteError />, ...page(() => import('@/pages/start/start')) },
  // A customer's "Confirm your order" from an order email (any address: the link names the store).
  { path: '/order-confirm/:merchant/:token', errorElement: <RouteError />, ...page(() => import('@/pages/customer/order-confirm')) },
  // "Unsubscribe" from a cart reminder or review request email (any address, like the confirm page).
  { path: '/unsubscribe/:merchant/:token', errorElement: <RouteError />, ...page(() => import('@/pages/customer/unsubscribe')) },
  // A customer follows an Own Delivery parcel here (any address: the platform's and the store's own domain).
  { path: '/t/:code', errorElement: <RouteError />, ...page(() => import('@/pages/customer/track-parcel')) },
  // The rider (Delivery man) app: its own layout, no admin menu.
  {
    path: '/rider',
    ...page(() => import('@/layouts/rider-layout')),
    errorElement: <RouteError />,
    children: [
      { index: true, ...page(() => import('@/pages/rider/today')) },
      { path: 'parcel/:id', ...page(() => import('@/pages/rider/parcel')) },
      { path: 'scan', ...page(() => import('@/pages/rider/scan')) },
      { path: 'cash', ...page(() => import('@/pages/rider/cash')) },
    ],
  },
  { path: '/start/finish', errorElement: <RouteError />, ...page(() => import('@/pages/start/finish')) },
  { path: '/admin/login', errorElement: <RouteError />, ...page(() => import('@/pages/admin/login')) },
  { path: '/admin/forgot-password', ...page(() => import('@/pages/storefront/forgot-password')) },
  { path: '/admin/reset-password', ...page(() => import('@/pages/storefront/reset-password')) },
  {
    path: '/admin',
    ...page(() => import('@/layouts/admin-layout')),
    errorElement: <RouteError />,
    children: [
      // Every role has a dashboard: the business figures need dashboard.view; everyone checks in and out there (6 Dec 2026).
      { index: true, ...page(() => import('@/pages/admin/dashboard')) },
      admin('search', () => import('@/pages/admin/search'), 'orders.view'),
      admin('orders', () => import('@/pages/admin/orders'), 'orders.view'),
      admin('orders/web', () => import('@/pages/admin/web-orders'), 'orders.view'),
      admin('orders/approved', () => import('@/pages/admin/approved-orders'), 'orders.view'),
      admin('orders/exchanges', () => import('@/pages/admin/exchanges'), 'orders.view'),
      admin('orders/new', () => import('@/pages/admin/order-new'), 'orders.create'),
      admin('orders/incomplete/:id', () => import('@/pages/admin/incomplete-order'), 'orders.create'),
      admin('orders/fraud', () => import('@/pages/admin/fraud-review'), 'fraud.view'),
      admin('orders/super-edit', () => import('@/pages/admin/super-edit'), 'orders.override'),
      admin('orders/block-list', () => import('@/pages/admin/block-list'), 'orders.view'),
      admin('orders/auto-pick', () => import('@/pages/admin/auto-pick'), 'orders.view'),
      admin('orders/call-center', () => import('@/pages/admin/call-center'), 'orders.view'),
      admin('orders/calls', () => import('@/pages/admin/call-tracking'), 'calls.view'),
      admin('orders/abandoned', () => import('@/pages/admin/abandoned-carts'), 'orders.view'),
      admin('orders/dashboard', () => import('@/pages/admin/orders-dashboard'), 'orders.view'),
      admin('orders/:id/edit', () => import('@/pages/admin/order-edit'), 'orders.update'),
      admin('orders/:id', () => import('@/pages/admin/order-detail'), 'orders.view'),
      admin('orders/:id/invoice', () => import('@/pages/admin/order-print'), 'orders.view'),
      admin('orders/:id/packing-slip', () => import('@/pages/admin/order-print'), 'orders.view'),
      admin('labels', () => import('@/pages/admin/labels'), 'orders.fulfill'),
      admin('orders/sheets', () => import('@/pages/admin/order-sheets'), 'orders.fulfill'),
      admin('scan', () => import('@/pages/admin/scan'), 'orders.fulfill'),
      admin('packing', () => import('@/pages/admin/packing'), (can) => can('orders.pack') || can('orders.fulfill')),
      admin('warehouse', () => import('@/pages/admin/warehouse'), (can) => can('inventory.view') || can('warehouse.view')),
      admin('products', () => import('@/pages/admin/products'), 'products.view'),
      admin('products/new', () => import('@/pages/admin/product-edit'), 'products.manage'),
      admin('products/:id', () => import('@/pages/admin/product-edit'), 'products.view'),
      admin('inventory', () => import('@/pages/admin/inventory'), 'inventory.view'),
      admin('inventory/movements', () => import('@/pages/admin/inventory-movements'), 'inventory.view'),
      admin('inventory/adjustments', () => import('@/pages/admin/inventory-adjustments'), 'inventory.view'),
      admin('inventory/branches', () => import('@/pages/admin/branches'), 'inventory.view'),
      admin('inventory/branches/setup', () => import('@/pages/admin/branch-stock-setup'), 'inventory.view'),
      admin('purchases', () => import('@/pages/admin/purchases'), 'purchases.view'),
      admin('purchases/new', () => import('@/pages/admin/purchase-edit'), 'purchases.manage'),
      admin('purchases/:id', () => import('@/pages/admin/purchase-edit'), 'purchases.view'),
      admin('production', () => import('@/pages/admin/production'), 'production.view'),
      admin('production/:id', () => import('@/pages/admin/production-detail'), 'production.view'),
      admin('customers', () => import('@/pages/admin/customers'), 'customers.view'),
      admin('customers/:id', () => import('@/pages/admin/customer-detail'), 'customers.view'),
      admin('couriers', () => import('@/pages/admin/couriers'), 'couriers.view'),
      // Own Delivery: the business's own riders under its own brand (each page says so while it is switched off).
      admin('own-delivery', () => import('@/pages/admin/own-delivery/overview'), 'own_delivery.view'),
      admin('own-delivery/parcels', () => import('@/pages/admin/own-delivery/parcels'), 'own_delivery.view'),
      admin('own-delivery/parcels/:id', () => import('@/pages/admin/own-delivery/parcel'), 'own_delivery.view'),
      admin('own-delivery/approvals', () => import('@/pages/admin/own-delivery/approvals'), 'own_delivery.view'),
      admin('own-delivery/dispatch', () => import('@/pages/admin/own-delivery/dispatch'), 'own_delivery.dispatch'),
      admin('own-delivery/runs', () => import('@/pages/admin/own-delivery/runs'), 'own_delivery.view'),
      admin('own-delivery/riders', () => import('@/pages/admin/own-delivery/riders'), 'own_delivery.view'),
      admin('own-delivery/returns', () => import('@/pages/admin/own-delivery/returns'), 'own_delivery.view'),
      admin('own-delivery/cash', () => import('@/pages/admin/own-delivery/cash'), 'own_delivery.cash'),
      admin('own-delivery/reports', () => import('@/pages/admin/own-delivery/reports'), 'own_delivery.view'),
      admin('own-delivery/settings', () => import('@/pages/admin/own-delivery/settings'), 'own_delivery.view'),
      admin('courier-management', () => import('@/pages/admin/courier-management'), 'couriers.view'),
      admin('courier-invoices', () => import('@/pages/admin/courier-invoices'), 'couriers.view'),
      admin('store/sync', () => import('@/pages/admin/shopify-sync'), 'inventory.view'),
      admin('store/website', () => import('@/pages/admin/website'), 'settings.view'),
      admin('store/shopify-sync', () => import('@/pages/admin/shopify-sync'), 'inventory.view'),
      admin('label-builder', () => import('@/pages/admin/label-builder'), 'settings.view'),
      admin('finance', () => import('@/pages/admin/finance'), 'finance.view'),
      admin('finance/income-expense', () => import('@/pages/admin/finance-ledger'), 'finance.view'),
      admin('finance/income', () => import('@/pages/admin/finance-transactions-redirect'), 'finance.view'),
      admin('finance/expenses', () => import('@/pages/admin/finance-transactions-redirect'), 'finance.view'),
      admin('finance/accounts', () => import('@/pages/admin/finance-accounts'), 'finance.view'),
      admin('finance/refunds', () => import('@/pages/admin/finance-refunds'), 'finance.view'),
      admin('finance/profit-loss', () => import('@/pages/admin/finance-pnl'), 'finance.view'),
      admin('finance/cash-flow', () => import('@/pages/admin/finance-cash-flow'), 'finance.view'),
      admin('finance/cod-wallet', () => import('@/pages/admin/finance-cod-wallet'), 'finance.view'),
      admin('reports', () => import('@/pages/admin/reports'), 'reports.view'),
      admin('ads', () => import('@/pages/admin/ads-hub'), 'marketing.view'),
      admin('channels', () => import('@/pages/admin/sales-channels'), 'settings.view'),
      admin('store/theme', () => import('@/pages/admin/store-themes'), 'settings.manage'),
      admin('store/theme/editor', () => import('@/pages/admin/store-theme'), 'settings.manage'),
      admin('store/seo', () => import('@/pages/admin/store-seo'), 'settings.view'),
      admin('marketing/tiktok', () => import('@/pages/admin/tiktok-ads'), 'marketing.view'),
      admin('marketing/google', () => import('@/pages/admin/google-ads'), 'marketing.view'),
      admin('marketing', () => import('@/pages/admin/marketing'), 'marketing.view'),
      admin('sms', () => import('@/pages/admin/sms'), 'sms.view'),
      admin('email', () => import('@/pages/admin/email'), 'notifications.view'),
      admin('email/:id', () => import('@/pages/admin/email-template'), 'notifications.view'),
      admin('whatsapp', () => import('@/pages/admin/whatsapp'), 'notifications.view'),
      admin('whatsapp/:id', () => import('@/pages/admin/whatsapp-template'), 'notifications.view'),
      admin('inbox', () => import('@/pages/admin/inbox'), 'inbox.view'),
      admin('inbox/channels', () => import('@/pages/admin/inbox-channels'), MESSAGING_SETUP),
      admin('inbox/comments', () => import('@/pages/admin/inbox-comments'), 'inbox.view'),
      // Facebook Live selling (SQL 33): codes in live comments become claims, then orders.
      admin('inbox/live', () => import('@/pages/admin/live-selling'), 'inbox.view'),
      // Tickets (SQL 70): problems customers report, with their photos, order, number and what they want.
      admin('tickets', () => import('@/pages/admin/tickets'), 'inbox.view'),
      admin('inbox/auto-replies', () => import('@/pages/admin/inbox-auto-replies'), MESSAGING_SETUP),
      // The AI sales agent's pages moved to the AI Messaging workspace (9 Dec 2026); their old addresses still open them.
      moved('inbox/assistant', '/admin/ai/trainer', {
        setup: '/admin/ai/trainer?tab=business', settings: '/admin/ai/trainer?tab=behaviour', training: '/admin/ai/knowledge', examples: '/admin/ai/knowledge',
        try: '/admin/ai/chat-reply', activity: '/admin/ai/reports?view=activity',
      }),
      moved('inbox/reports', '/admin/ai/reports'),
      moved('inbox/automations', '/admin/ai/auto-funnel'),
      moved('inbox/comment-replies', '/admin/ai/comment-reply'),
      moved('inbox/trainer', '/admin/ai/trainer'),
      moved('inbox/product-map', '/admin/ai/product-map'),
      // AI Messaging: one flat menu of its own (features/shell/ai-nav.tsx).
      ai('ai', () => import('@/pages/admin/ai/dashboard'), MESSAGING_SETUP),
      // The inbox itself inside the workspace: the AI assistant's lists, filling the page (no Messaging tab row).
      ai('ai/inbox', () => import('@/pages/admin/inbox'), MESSAGING_SETUP),
      ai('ai/tickets', () => import('@/pages/admin/ai/tickets'), 'inbox.view'),
      ai('ai/controls', () => import('@/pages/admin/ai/controls'), 'inbox.manage'),
      ai('ai/versions', () => import('@/pages/admin/ai/versions'), 'inbox.manage'),
      ai('ai/meta-ads', () => import('@/pages/admin/ai/meta-ads'), MESSAGING_SETUP),
      ai('ai/meta-conversations', () => import('@/pages/admin/ai/meta-conversations'), MESSAGING_SETUP),
      ai('ai/performance', () => import('@/pages/admin/ai/performance'), 'inbox.manage'),
      ai('ai/leads', () => import('@/pages/admin/ai/leads'), MESSAGING_SETUP),
      ai('ai/orders', () => import('@/pages/admin/ai/orders'), MESSAGING_SETUP),
      ai('ai/contacts', () => import('@/pages/admin/ai/contacts'), MESSAGING_SETUP),
      ai('ai/segments', () => import('@/pages/admin/ai/segments'), 'inbox.manage'),
      ai('ai/broadcast', () => import('@/pages/admin/ai/broadcast'), 'inbox.manage'),
      ai('ai/team', () => import('@/pages/admin/ai/team'), 'inbox.manage'),
      ai('ai/assignment', () => import('@/pages/admin/ai/assignment'), 'inbox.manage'),
      ai('ai/team-performance', () => import('@/pages/admin/ai/team-performance'), 'inbox.manage'),
      ai('ai/business', () => import('@/pages/admin/ai/business'), 'inbox.manage'),
      ai('ai/credits', () => import('@/pages/admin/ai/credits'), 'inbox.manage'),
      ai('ai/billing', () => import('@/pages/admin/ai/billing'), 'inbox.manage'),
      ai('ai/builder', () => import('@/pages/admin/ai/builder'), 'inbox.manage'),
      ai('ai/trainer', () => import('@/pages/admin/ai/trainer'), MESSAGING_SETUP),
      ai('ai/chat-reply', () => import('@/pages/admin/ai/chat-reply'), MESSAGING_SETUP),
      ai('ai/comment-reply', () => import('@/pages/admin/inbox-comment-replies'), MESSAGING_SETUP),
      ai('ai/knowledge', () => import('@/pages/admin/ai/knowledge'), MESSAGING_SETUP),
      ai('ai/product-map', () => import('@/pages/admin/inbox-product-map'), MESSAGING_SETUP),
      ai('ai/auto-funnel', () => import('@/pages/admin/inbox-automations'), MESSAGING_SETUP),
      ai('ai/reports', () => import('@/pages/admin/ai/reports'), 'inbox.manage'),
      admin('inbox/meta-callback', () => import('@/pages/admin/inbox-meta-callback'), 'inbox.manage'),
      admin('coupons', () => import('@/pages/admin/coupons'), 'coupons.manage'),
      admin('settings', () => import('@/pages/admin/settings'), 'settings.view'),
      admin('settings/devices', () => import('@/pages/admin/device-approvals'), 'devices.manage'),
      admin('settings/billing', () => import('@/pages/admin/plan-billing'), 'settings.view'),
      admin('settings/apps', () => import('@/pages/admin/app-integrations'), 'settings.view'),
      admin('settings/pbx', () => import('@/pages/admin/pbx'), 'orders.view'),
      admin('settings/voicedrive-pbx', () => import('@/pages/admin/voicedrive-pbx'), 'pbx.call'),
      admin('settings/developers', () => import('@/pages/admin/developers'), 'settings.view'),
      admin('help', () => import('@/pages/admin/help-center')),
      admin('updates', () => import('@/pages/admin/updates')),
      admin('announcements', () => import('@/pages/admin/announcements')),
      admin('support/bugs', () => import('@/pages/admin/support-tickets')),
      admin('support/feedback', () => import('@/pages/admin/support-tickets')),
      admin('status', () => import('@/pages/admin/system-status')),
      admin('users', () => import('@/pages/admin/users'), 'users.manage'),
      admin('hr', () => import('@/pages/admin/hr')),
      admin('hr/attendance', () => import('@/pages/admin/hr')),
      admin('hr/report', () => import('@/pages/admin/hr'), 'hr.view'),
      admin('hr/requests', () => import('@/pages/admin/hr')),
      admin('hr/shifts', () => import('@/pages/admin/hr'), 'hr.view'),
      admin('hr/departments', () => import('@/pages/admin/hr'), 'hr.view'),
      admin('hr/settings', () => import('@/pages/admin/hr'), 'hr.view'),
      admin('audit-logs', () => import('@/pages/admin/audit-logs'), 'audit.view'),
      admin('system-logs', () => import('@/pages/admin/system-logs'), 'audit.view'),
      admin('account', () => import('@/pages/admin/account')),
      { path: '*', ...page(() => import('@/pages/storefront/not-found')) },
    ],
  },
]

// The Fullfilio website on the platform's own address.
const marketing: RouteObject[] = [
  { path: '/', errorElement: <RouteError />, ...page(() => import('@/pages/marketing/home')) },
  { path: '/fullfilio', element: <Navigate to="/" replace /> },
  { path: '/login', element: <Navigate to="/admin/login" replace /> },
  { path: '/contact', errorElement: <RouteError />, ...page(() => import('@/pages/marketing/contact')) },
  { path: '/ai-messaging', errorElement: <RouteError />, ...page(() => import('@/pages/marketing/ai-messaging')) },
  { path: '/blog', errorElement: <RouteError />, ...page(() => import('@/pages/marketing/blog')) },
  { path: '/blog/:slug', errorElement: <RouteError />, ...page(() => import('@/pages/marketing/blog-post')) },
  ...['/privacy', '/terms', '/data-deletion'].map((path) => ({ path, errorElement: <RouteError />, ...page(() => import('@/pages/marketing/legal')) })),
  { path: '*', errorElement: <RouteError />, ...page(() => import('@/pages/marketing/not-found')) },
]

// A store address that does not exist (or whose store is switched off).
const missing: RouteObject[] = [
  { path: '/', errorElement: <RouteError />, ...page(() => import('@/pages/marketing/store-missing')) },
  { path: '*', errorElement: <RouteError />, ...page(() => import('@/pages/marketing/store-missing')) },
]

// The first lookup for this address failed (see main.tsx): a retry, never a guess.
const unreachable: RouteObject[] = [
  { path: '*', errorElement: <RouteError />, ...page(() => import('@/pages/marketing/site-unreachable')) },
]

export type AppRouter = ReturnType<typeof createBrowserRouter>

/** Resolves once the first page's code has loaded (or after a few seconds, whatever happens). */
export function routerReady(router: AppRouter, waitMs = 4000): Promise<void> {
  return new Promise((done) => {
    if (router.state.initialized) return done()
    const timer = setTimeout(finish, waitMs)
    const stop = router.subscribe((state) => { if (state.initialized) finish() })
    function finish() { clearTimeout(timer); stop(); done() }
  })
}

let current: AppRouter | null = null
const fetched = new Set<string>()

/**
 * Loads a page's code before it is clicked (the pointer over its link, a finger on it, or a quiet moment), so the click
 * shows the page at once instead of a wait (the owner, 24 Dec 2026: "smooth the full software"). Only the code; no
 * data is read and nothing runs. Each address once; a failure is left for the real click to report.
 */
export function prefetchPage(href: string) {
  const router = current
  if (!router) return
  const path = href.split(/[?#]/)[0]
  if (!path || fetched.has(path)) return
  fetched.add(path)
  for (const m of matchRoutes(router.routes, path, storeBasename() || undefined) ?? []) {
    const lazy = (m.route as { lazy?: unknown }).lazy
    if (typeof lazy === 'function') void Promise.resolve((lazy as () => unknown)()).catch(() => fetched.delete(path))
  }
}

/** The routes for what this address shows (see currentSite()). */
export function createAppRouter(): AppRouter {
  const site = currentSite()
  const own = site.kind === 'store' ? [storefront] : site.kind === 'missing' ? missing : site.kind === 'unreachable' ? unreachable : marketing
  current = createBrowserRouter([...shared, ...own], { basename: storeBasename() || undefined })
  return current
}

