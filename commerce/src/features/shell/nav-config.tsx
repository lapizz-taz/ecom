import {
  Boxes, ClipboardCheck, Globe, HelpCircle, Inbox, LayoutDashboard, Megaphone, Search, Settings, Store, UserCog, Users, Wallet,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { type Access, hasAccess, MESSAGING_SETUP } from '@/lib/access'
import type { QueueCounts } from '@/types/domain'

/** Counts shown as badges next to menu items (refreshed while the admin is open). */
export interface NavCounts {
  queue?: QueueCounts
  status?: Record<string, number>
  /** Open conversations with unread messages (direct messages and comments apart). */
  inbox?: { messages: number; comments: number }
}

const some = (n: number | undefined) => n || undefined

export interface NavChild {
  label: string
  to: string
  permission?: Access
  /** Shown as "Soon" while this platform feature is off for the business. */
  feature?: string
  /** Only for the website built here: left out while customers buy on Shopify, WooCommerce or nowhere online. */
  website?: boolean
  badge?: (c: NavCounts) => number | undefined
  /** A small heading over the pages of a menu that was merged into this one (SMS under Messaging). */
  group?: string
}

export interface NavItem {
  label: string
  icon: ReactNode
  /** Where the item itself goes; omitted for action-only items. */
  to?: string
  /** Opens a dialog or palette instead of navigating. */
  action?: 'search' | 'help' | 'contact' | 'report' | 'install'
  /** Who sees the item and every page under it. Without it, an item with pages shows while one of them does. */
  permission?: Access
  /** Who can open `to`; anyone else goes to the first page under the item they can open. */
  toPermission?: Access
  shortcut?: string
  badge?: (c: NavCounts) => number | undefined
  children?: NavChild[]
}

export interface NavSection {
  label?: string
  /** A hairline instead of the heading (the label still names the section in menu search). */
  divider?: boolean
  items: NavItem[]
}

/** Every rule has to pass. */
const all = (...rules: Access[]): Access => (can) => rules.every((rule) => hasAccess(can, rule))

/**
 * Pages that came from a menu merged into another one: each keeps the permission its old
 * menu asked for, on top of its own, under a small heading (`group`) when one is given.
 */
const under = (rule: Access, pages: NavChild[], group?: string): NavChild[] =>
  pages.map((page) => ({ ...page, group, permission: page.permission ? all(rule, page.permission) : rule }))

/**
 * The admin menu, kept short: related menus share one item (SMS, Email and WhatsApp
 * under Messaging, Purchase under Inventory, Ads with Marketing, Reports with Finance),
 * and every page is still in it. Web Orders (new orders waiting for a decision) and
 * Approved Orders (fulfilment and couriers) stay apart. Only pages that exist are
 * listed — nothing here is a placeholder.
 */
export const NAV: NavSection[] = [
  {
    items: [
      { label: 'Dashboard', to: '/admin', icon: <LayoutDashboard />, permission: 'dashboard.view', shortcut: 'G D' },
      { label: 'Search', to: '/admin/search', icon: <Search />, permission: 'orders.view', shortcut: 'G S' },
    ],
  },
  {
    label: 'Operations',
    items: [
      {
        label: 'Web Orders', to: '/admin/orders/web', icon: <Globe />, permission: 'orders.view', shortcut: 'G W',
        badge: (c) => c.queue?.web?.PROCESSING,
        children: [
          { label: 'New Order', to: '/admin/orders/new', permission: 'orders.create' },
          { label: 'Web Order List', to: '/admin/orders/web' },
          { label: 'Abandoned Carts', to: '/admin/orders/abandoned' },
          { label: 'Auto Pick Orders', to: '/admin/orders/auto-pick' },
          { label: 'Auto Order Dashboard', to: '/admin/orders/call-center', badge: (c) => c.queue?.follow_up_due },
          { label: 'Call Tracking', to: '/admin/orders/calls', permission: 'calls.view' },
          { label: 'Phone & Missed Calls', to: '/admin/settings/voicedrive-pbx?tab=missed', permission: 'pbx.call', feature: 'pbx' },
          { label: 'Order Block List', to: '/admin/orders/block-list' },
        ],
      },
      {
        label: 'Approved Orders', to: '/admin/orders/approved', icon: <ClipboardCheck />, permission: 'orders.view', shortcut: 'G A',
        badge: (c) => c.queue?.approved?.PENDING,
        children: [
          { label: 'Order List', to: '/admin/orders/approved' },
          { label: 'Orders Dashboard', to: '/admin/orders/dashboard' },
          { label: 'Preorders', to: '/admin/orders/approved?tab=PRE_ORDER', badge: (c) => c.queue?.approved?.PRE_ORDER },
          { label: 'Super Edit', to: '/admin/orders/super-edit', permission: 'orders.override' },
          { label: 'Scan To Update', to: '/admin/scan', permission: 'orders.fulfill' },
          { label: 'Exchanges', to: '/admin/orders/exchanges' },
          { label: 'Courier Invoice Upload', to: '/admin/courier-invoices', permission: 'couriers.view' },
          { label: 'Courier Management', to: '/admin/courier-management', permission: 'couriers.view' },
        ],
      },
      {
        // Stock and products, and the purchases that bring stock in.
        label: 'Inventory', to: '/admin/inventory', icon: <Boxes />, toPermission: 'inventory.view', shortcut: 'G I',
        children: [
          ...under('inventory.view', [
            { label: 'Inventory Dashboard', to: '/admin/inventory' },
            { label: 'Stock', to: '/admin/inventory?view=stock' },
            { label: 'Low Stock Alerts', to: '/admin/inventory?view=alerts' },
            { label: 'Dead Stock', to: '/admin/inventory?view=dead' },
            { label: 'ABC & Forecast', to: '/admin/inventory?view=abc' },
            { label: 'Products', to: '/admin/products', permission: 'products.view' },
            { label: 'Stock Movements', to: '/admin/inventory/movements' },
            { label: 'Adjustments', to: '/admin/inventory/adjustments' },
            { label: 'Branches', to: '/admin/inventory/branches' },
            { label: 'Production', to: '/admin/production', permission: 'production.view' },
          ]),
          ...under('purchases.view', [
            { label: 'Purchase List', to: '/admin/purchases' },
            { label: 'New Purchase', to: '/admin/purchases/new', permission: 'purchases.manage' },
          ], 'Purchase'),
        ],
      },
      {
        label: 'Store', to: '/admin/channels', icon: <Store />, permission: 'settings.view',
        children: [
          { label: 'Sales Channels', to: '/admin/channels' },
          { label: 'Channel Imports', to: '/admin/channels?imports=FAILED', permission: 'orders.view' },
          { label: 'Store Sync', to: '/admin/store/sync', permission: 'inventory.view' },
          { label: 'Website & Domains', to: '/admin/store/website' },
          { label: 'Theme', to: '/admin/store/theme', permission: 'settings.manage', website: true },
          { label: 'SEO', to: '/admin/store/seo', website: true },
        ],
      },
      {
        // Chats and comments, and the messages that go out by SMS, email and WhatsApp.
        label: 'Messaging', to: '/admin/inbox', icon: <Inbox />, toPermission: 'inbox.view',
        badge: (c) => some(c.inbox && c.inbox.messages + c.inbox.comments),
        children: [
          ...under('inbox.view', [
            { label: 'Inbox', to: '/admin/inbox', badge: (c) => some(c.inbox?.messages) },
            { label: 'Comments', to: '/admin/inbox/comments', badge: (c) => some(c.inbox?.comments) },
            { label: 'Auto Replies', to: '/admin/inbox/auto-replies', permission: MESSAGING_SETUP },
            { label: 'Channels', to: '/admin/inbox/channels', permission: MESSAGING_SETUP },
          ]),
          ...under('sms.view', [
            { label: 'Send SMS', to: '/admin/sms', feature: 'sms' },
            { label: 'SMS Log', to: '/admin/sms?tab=messages', feature: 'sms' },
          ], 'SMS'),
          ...under('notifications.view', [
            { label: 'Customer Emails', to: '/admin/email' },
            { label: 'Email Sending', to: '/admin/email?tab=sender' },
            { label: 'Email Log', to: '/admin/email?tab=activity' },
          ], 'Email'),
          ...under('notifications.view', [
            { label: 'WhatsApp Messages', to: '/admin/whatsapp' },
            { label: 'WhatsApp Setup', to: '/admin/whatsapp?tab=setup' },
            { label: 'WhatsApp Log', to: '/admin/whatsapp?tab=activity' },
          ], 'WhatsApp'),
        ],
      },
    ],
  },
  {
    label: 'Growth',
    items: [
      {
        label: 'Ads & Marketing', to: '/admin/ads', icon: <Megaphone />, toPermission: 'marketing.view',
        children: [
          ...under('marketing.view', [
            { label: 'Ads Dashboard', to: '/admin/ads' },
            { label: 'Campaign Quality', to: '/admin/ads?tab=quality' },
            { label: 'Ad Profit Analysis', to: '/admin/ads?tab=profit' },
            { label: 'Meta Ads', to: '/admin/marketing?tab=meta' },
            { label: 'TikTok Ads', to: '/admin/marketing/tiktok' },
            { label: 'Google Ads', to: '/admin/marketing/google' },
            { label: 'Ad Spend', to: '/admin/ads?tab=spend' },
            { label: 'Attribution', to: '/admin/marketing' },
            { label: 'Tracking Setup', to: '/admin/marketing?tab=tracking' },
          ]),
          ...under('coupons.manage', [
            { label: 'Coupons', to: '/admin/coupons' },
            { label: 'SMS Automations', to: '/admin/sms?tab=automations', permission: 'sms.view', feature: 'sms' },
          ], 'Marketing'),
        ],
      },
      {
        label: 'Customers', to: '/admin/customers', icon: <Users />, permission: 'customers.view', shortcut: 'G C',
        children: [
          { label: 'Customer List', to: '/admin/customers' },
          { label: 'District Map', to: '/admin/customers?tab=map' },
        ],
      },
    ],
  },
  {
    label: 'Business control',
    items: [
      {
        label: 'HRM', to: '/admin/hr', icon: <UserCog />,
        children: [
          { label: 'HR Dashboard', to: '/admin/hr', permission: 'hr.view' },
          { label: 'Attendance', to: '/admin/hr/attendance' },
          { label: 'Attendance Report', to: '/admin/hr/report', permission: 'hr.view' },
          { label: 'Leave & Requests', to: '/admin/hr/requests' },
          { label: 'Shift Management', to: '/admin/hr/shifts', permission: 'hr.view' },
          { label: 'Departments & SOP', to: '/admin/hr/departments', permission: 'hr.view' },
          { label: 'User & Role', to: '/admin/users', permission: 'users.manage' },
          { label: 'Team Rhythm', to: '/admin/hr/settings', permission: 'hr.view' },
        ],
      },
      {
        label: 'Finance & Reports', to: '/admin/finance', icon: <Wallet />, toPermission: 'finance.view',
        children: [
          ...under('finance.view', [
            { label: 'Finance Dashboard', to: '/admin/finance' },
            { label: 'COD Wallet', to: '/admin/finance/cod-wallet' },
            { label: 'Income & Expense', to: '/admin/finance/income-expense' },
            { label: 'Accounts & Bank', to: '/admin/finance/accounts' },
            { label: 'Courier Settlement', to: '/admin/couriers?tab=cod', permission: 'couriers.view' },
            { label: 'Cash Flow', to: '/admin/finance/cash-flow' },
            { label: 'Profit & Loss', to: '/admin/finance/profit-loss' },
            { label: 'Refunds', to: '/admin/finance/refunds' },
          ]),
          { label: 'Reports', to: '/admin/reports', permission: 'reports.view' },
        ],
      },
    ],
  },
  {
    label: 'System', divider: true,
    items: [
      {
        label: 'Settings', to: '/admin/settings', icon: <Settings />, permission: 'settings.view',
        children: [
          { label: 'Business Profile', to: '/admin/settings?tab=store' },
          { label: 'Merchant Profile', to: '/admin/settings?tab=merchant' },
          { label: 'Billing & Payments', to: '/admin/settings/billing' },
          { label: 'Device Approvals', to: '/admin/settings/devices', permission: 'devices.manage' },
          { label: 'Website Integration', to: '/admin/store/website' },
          { label: 'Courier Integration', to: '/admin/couriers', permission: 'couriers.view' },
          { label: 'App Integration', to: '/admin/settings/apps' },
          { label: 'Developers & API', to: '/admin/settings/developers' },
          { label: 'Messaging Channels', to: '/admin/inbox/channels', permission: 'inbox.view' },
          { label: 'Cloud Calling', to: '/admin/settings/voicedrive-pbx', feature: 'pbx' },
          { label: 'Customer Messages', to: '/admin/settings?tab=notifications' },
          { label: 'Order Sources', to: '/admin/settings?tab=sources' },
          { label: 'Deletion Logs', to: '/admin/audit-logs?view=deletions', permission: 'audit.view' },
          { label: 'Advanced Settings', to: '/admin/settings?tab=advanced' },
        ],
      },
      {
        // Help, updates, reports and logs in one menu to keep the sidebar short.
        label: 'Support & Logs', to: '/admin/help', icon: <HelpCircle />, shortcut: '?',
        children: [
          { label: 'Help Center', to: '/admin/help' },
          { label: 'Updates', to: '/admin/updates' },
          { label: 'My Bug Reports', to: '/admin/support/bugs' },
          { label: 'My Feedback', to: '/admin/support/feedback' },
          { label: 'System Status', to: '/admin/status' },
          { label: 'Audit Log', to: '/admin/audit-logs', permission: 'audit.view' },
          { label: 'Deletion Logs', to: '/admin/audit-logs?view=deletions', permission: 'audit.view' },
          { label: 'System Log', to: '/admin/system-logs', permission: 'audit.view' },
        ],
      },
    ],
  },
]

/**
 * Pages kept out of the menu to keep it short, still found by menu search and
 * the command palette (each also has a link on its parent page).
 */
export const MORE_PAGES: (NavChild & { parent: string })[] = [
  { parent: 'Web Orders', label: 'Call-backs due', to: '/admin/orders/web?tab=FOLLOW_UP&due=1', permission: 'orders.view' },
  { parent: 'Web Orders', label: 'Incomplete Orders', to: '/admin/orders/web?tab=incomplete', permission: 'orders.view' },
  { parent: 'Web Orders', label: 'Customer Verification', to: '/admin/orders/fraud', permission: 'fraud.view' },
  { parent: 'Web Orders', label: 'All Orders', to: '/admin/orders', permission: 'orders.view' },
  { parent: 'Approved Orders', label: 'Labels to Print', to: '/admin/orders/approved?print=1', permission: 'orders.fulfill' },
  { parent: 'Approved Orders', label: 'Label & Invoice Builder', to: '/admin/label-builder', permission: 'settings.view' },
  { parent: 'Approved Orders', label: 'Return pending', to: '/admin/orders/approved?tab=RETURN_PENDING', permission: 'orders.view' },
  { parent: 'Approved Orders', label: 'Webhook Logs', to: '/admin/couriers?tab=webhooks', permission: 'couriers.view' },
  { parent: 'Settings', label: 'Payments', to: '/admin/settings?tab=payments', permission: 'settings.view' },
  { parent: 'Settings', label: 'Delivery Charges', to: '/admin/settings?tab=delivery', permission: 'settings.view' },
  { parent: 'Settings', label: 'Fraud & Advance', to: '/admin/settings?tab=fraud', permission: 'settings.view' },
  { parent: 'Settings', label: 'Order Settings', to: '/admin/settings?tab=operations', permission: 'settings.view' },
  { parent: 'Settings', label: 'Finance Categories', to: '/admin/settings?tab=finance', permission: 'finance.view' },
  { parent: 'Support & Logs', label: 'Contact Support', to: '/admin/help' },
]

/**
 * The menu one person sees: the items and pages they may open (Theme and SEO only while customers
 * buy on the website built here). An item whose own page they cannot open links to the first page
 * under it that they can, so a merged menu works for someone who has only one of its old menus.
 */
export function visibleNav(can: (permission: string) => boolean, own: boolean): NavSection[] {
  return NAV.map((section) => ({
    ...section,
    items: section.items.flatMap((item) => {
      if (!hasAccess(can, item.permission)) return []
      const children = item.children?.filter((c) => hasAccess(can, c.permission) && (own || !c.website))
      if (children && !children.length && !item.permission) return []
      const to = item.to && children?.length && !hasAccess(can, item.toPermission) ? children[0].to : item.to
      return [{ ...item, to, children }]
    }),
  })).filter((section) => section.items.length)
}

/** Two-key shortcuts ("G" then a letter) shown in the help sheet. */
export const GO_SHORTCUTS: Record<string, { to: string; label: string; permission?: string }> = {
  d: { to: '/admin', label: 'Dashboard', permission: 'dashboard.view' },
  w: { to: '/admin/orders/web', label: 'Web Orders', permission: 'orders.view' },
  a: { to: '/admin/orders/approved', label: 'Approved Orders', permission: 'orders.view' },
  n: { to: '/admin/orders/new', label: 'New Order', permission: 'orders.create' },
  s: { to: '/admin/scan', label: 'Scan To Update', permission: 'orders.fulfill' },
  i: { to: '/admin/inventory', label: 'Inventory', permission: 'inventory.view' },
  c: { to: '/admin/customers', label: 'Customers', permission: 'customers.view' },
  r: { to: '/admin/reports', label: 'Reports', permission: 'reports.view' },
}

/** True when the link (path plus any query it names) matches the current location. */
export function linkMatches(to: string, pathname: string, search: string): boolean {
  const [path, query] = to.split('?')
  if (pathname !== path) return false
  if (!query) return true
  const want = new URLSearchParams(query)
  const have = new URLSearchParams(search)
  for (const [k, v] of want) if (have.get(k) !== v) return false
  return true
}
