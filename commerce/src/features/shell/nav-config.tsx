import {
  Boxes, ClipboardCheck, PackageCheck, Code2, CreditCard, Globe, HelpCircle, Inbox, LayoutDashboard, Mail, Megaphone, MessageSquareText, PhoneCall, Plug, Search, Send, Settings,
  Settings2, ShieldCheck, Sparkles, Store, Truck, UserCog, Users, Wallet, Warehouse,
} from 'lucide-react'
import { BrandLogo } from '@/components/brand/brand-logo'
import type { ReactNode } from 'react'
import { type Access, hasAccess, MESSAGING_SETUP } from '@/lib/access'
import type { AiInboxCounts } from '@/services/ai-assistant'
import type { QueueCounts } from '@/types/domain'

/** Counts shown as badges next to menu items (refreshed while the admin is open). */
export interface NavCounts {
  queue?: QueueCounts
  status?: Record<string, number>
  /** Open conversations with unread messages (direct messages and comments apart). */
  inbox?: { messages: number; comments: number }
  /** Unified Inbox (the AI assistant's lists): whether the assistant is on, and what waits in each list. */
  ai?: AiInboxCounts | null
  /** Own Delivery: on for this business (the feature and its switch), and the riders' requests waiting. */
  ownDelivery?: { active: boolean; approvals: number } | null
  /** Settings → Packing: Packing mode and the Warehouse map on or off (on until switched off). */
  packing?: { packing: boolean; warehouse: boolean }
}

const some = (n: number | null | undefined) => n || undefined
const aiOn = (c: NavCounts) => !!c.ai?.enabled

export interface NavChild {
  label: string
  to: string
  permission?: Access
  /** Shown as "Soon" while this platform feature is off for the business. */
  feature?: string
  /** Only for the website built here: left out while customers buy on Shopify, WooCommerce or nowhere online. */
  website?: boolean
  badge?: (c: NavCounts) => number | undefined
  /** A small heading over the pages of a menu that was merged into this one. */
  group?: string
  /**
   * Parts of this page listed one under the other beneath it, like separate pages. They are views of the one page,
   * so they do not count as menu pages. (No page uses them since 9 Dec 2026.)
   */
  sections?: NavChild[]
  /** Listed only while this is true (Unified Inbox: while the AI assistant is on). */
  when?: (c: NavCounts) => boolean
  icon?: ReactNode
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
  /**
   * On a computer the item's pages stand in a panel of their own beside the menu, as AI Messaging's do (11 Dec 2026, at
   * the owner's word, like LazyChat); the row itself opens its first page. On a phone they open under the row.
   */
  panel?: boolean
  /** Listed only while this is true (Own Delivery: while the business has it on). */
  when?: (c: NavCounts) => boolean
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
 * as Marketing Messages, Purchase under Inventory, Ads with Marketing, Reports with Finance),
 * and every page is still in it. Web Orders (new orders waiting for a decision) and
 * Approved Orders (fulfilment and couriers) stay apart. Only pages that exist are
 * listed — nothing here is a placeholder.
 */
export const NAV: NavSection[] = [
  {
    items: [
      // Everyone's: staff without the business figures see their day there (check in, breaks, check out).
      { label: 'Dashboard', to: '/admin', icon: <LayoutDashboard />, shortcut: 'G D' },
      { label: 'Search', to: '/admin/search', icon: <Search />, permission: 'orders.view', shortcut: 'G S' },
    ],
  },
  {
    label: 'Operations',
    items: [
      {
        // New Order shows for anyone who may create orders, a Moderator too (who sees no order lists);
        // the lists need orders.view, as they always did.
        label: 'Web Orders', to: '/admin/orders/web', icon: <Globe />, toPermission: 'orders.view', shortcut: 'G W',
        badge: (c) => c.queue?.web?.PROCESSING,
        children: [
          { label: 'New Order', to: '/admin/orders/new', permission: 'orders.create' },
          ...under('orders.view', [
            { label: 'Web Order List', to: '/admin/orders/web' },
            { label: 'Abandoned Carts', to: '/admin/orders/abandoned' },
            { label: 'Auto Pick Orders', to: '/admin/orders/auto-pick' },
            { label: 'Auto Order Dashboard', to: '/admin/orders/call-center', badge: (c) => c.queue?.follow_up_due },
            { label: 'Call Tracking', to: '/admin/orders/calls', permission: 'calls.view' },
            { label: 'Order Block List', to: '/admin/orders/block-list' },
          ]),
        ],
      },
      {
        label: 'Approved Orders', to: '/admin/orders/approved', icon: <ClipboardCheck />, permission: 'orders.view', shortcut: 'G A',
        badge: (c) => c.queue?.approved?.PENDING,
        children: [
          { label: 'Order List', to: '/admin/orders/approved' },
          { label: 'Orders Dashboard', to: '/admin/orders/dashboard' },
          { label: 'Super Edit', to: '/admin/orders/super-edit', permission: 'orders.override' },
          { label: 'Packing', to: '/admin/packing', permission: 'orders.fulfill', when: (c) => c.packing?.packing !== false },
          { label: 'Scan To Update', to: '/admin/scan', permission: 'orders.fulfill' },
          { label: 'Exchanges', to: '/admin/orders/exchanges' },
          { label: 'Courier Invoice Upload', to: '/admin/courier-invoices', permission: 'couriers.view' },
          { label: 'Courier Management', to: '/admin/courier-management', permission: 'couriers.view' },
        ],
      },
      // The Packer (17 Dec 2026): packs and finds products on the warehouse map, without the order lists or the stock pages.
      // Two items of their own, no submenu (the owner's word). Staff who see the order lists find Packing under Approved
      // Orders and the map under Inventory instead.
      {
        label: 'Packing List', to: '/admin/packing', icon: <PackageCheck />, when: (c) => c.packing?.packing !== false,
        permission: (can) => !can('orders.view') && (can('orders.pack') || can('orders.fulfill')),
      },
      {
        label: 'Warehouse Map', to: '/admin/warehouse', icon: <Warehouse />, when: (c) => c.packing?.warehouse !== false,
        permission: (can) => !can('orders.view') && !can('inventory.view') && can('warehouse.view'),
      },
      // The business's own riders (docs/OWN-DELIVERY.md): only while the platform feature and the business's switch are on.
      {
        label: 'Own Delivery', to: '/admin/own-delivery', icon: <Truck />, permission: 'own_delivery.view',
        when: (c) => !!c.ownDelivery?.active, badge: (c) => some(c.ownDelivery?.approvals),
      },
      {
        // Stock and products, and the purchases that bring stock in. The stock views are tabs of Inventory Dashboard.
        label: 'Inventory', to: '/admin/inventory', icon: <Boxes />, toPermission: 'inventory.view', shortcut: 'G I',
        children: [
          ...under('inventory.view', [
            { label: 'Inventory Dashboard', to: '/admin/inventory' },
            { label: 'Products', to: '/admin/products', permission: 'products.view' },
            { label: 'Adjustments', to: '/admin/inventory/adjustments' },
            { label: 'Warehouse Map', to: '/admin/warehouse', when: (c) => c.packing?.warehouse !== false },
            { label: 'Branches', to: '/admin/inventory/branches' },
            { label: 'Production', to: '/admin/production', permission: 'production.view' },
          ]),
          ...under('purchases.view', [{ label: 'Purchase List', to: '/admin/purchases' }]),
        ],
      },
      {
        label: 'Store', to: '/admin/channels', icon: <Store />, permission: 'settings.view',
        children: [
          { label: 'Sales Channels', to: '/admin/channels' },
          { label: 'Store Sync', to: '/admin/store/sync', permission: 'inventory.view' },
          { label: 'Website & Domains', to: '/admin/store/website' },
          { label: 'Theme', to: '/admin/store/theme', permission: 'settings.manage', website: true },
          { label: 'SEO', to: '/admin/store/seo', website: true },
        ],
      },
      {
        // Chats and comments. The messages that go out by SMS, email and WhatsApp have an item of their own (Marketing Messages).
        label: 'Messaging', to: '/admin/inbox', icon: <Inbox />, toPermission: 'inbox.view',
        badge: (c) => some(c.inbox && c.inbox.messages + c.inbox.comments),
        children: [
          ...under('inbox.view', [
            // Two views of the one inbox page (since 9 Dec 2026, at the owner's word: no "Unified Inbox" row over them).
            // Messages is the team's own inbox. Unified Inbox (called AI Management before) is what the AI assistant is
            // doing with each chat: its lists, shown while the assistant is on.
            { label: 'Messages', to: '/admin/inbox', badge: (c) => some(c.inbox?.messages) },
            {
              label: 'Unified Inbox', to: '/admin/inbox?view=ai', when: aiOn,
              badge: (c) => some(c.ai && c.ai.ORDER_REQUEST + c.ai.UNREPLIED + (c.ai.PREORDER ?? 0) + (c.ai.PAYMENT ?? 0) + c.ai.TICKET),
            },
            // Tickets (SQL 70, 1 Jan 2027, the owner's word): under Unified Inbox, and in AI Messaging too.
            { label: 'Tickets', to: '/admin/tickets', badge: (c) => some(c.ai?.TICKET) },
            { label: 'Comments', to: '/admin/inbox/comments', badge: (c) => some(c.inbox?.comments) },
            { label: 'Live selling', to: '/admin/inbox/live' },
            { label: 'Auto Replies', to: '/admin/inbox/auto-replies', permission: MESSAGING_SETUP },
            { label: 'Channels', to: '/admin/inbox/channels', permission: MESSAGING_SETUP },
          ]),
        ],
      },
      // The AI sales agent, its training, the sales funnel, growth and the team: a workspace with its own menu
      // (ai-nav.tsx), so it is one row here and has no pages listed under it.
      { label: 'AI Messaging', to: '/admin/ai', icon: <Sparkles />, permission: MESSAGING_SETUP },
    ],
  },
  {
    label: 'Growth',
    items: [
      {
        // The messages a business sends its customers: SMS, email and WhatsApp, each one page with its tabs. They sat
        // under Messaging until 9 Dec 2026. Someone with only one of the two permissions opens the page they have.
        label: 'Marketing Messages', to: '/admin/sms', icon: <Send />, toPermission: 'sms.view', panel: true,
        children: [
          ...under('sms.view', [{ label: 'SMS', to: '/admin/sms', feature: 'sms', icon: <MessageSquareText /> }]),
          ...under('notifications.view', [
            { label: 'Email', to: '/admin/email', icon: <Mail /> },
            { label: 'WhatsApp', to: '/admin/whatsapp', icon: <BrandLogo brand="whatsapp" size={16} decorative /> },
          ]),
        ],
      },
      {
        // The ads hub's own views (quality, profit, spend) and tracking setup are tabs of its pages.
        label: 'Ads & Marketing', to: '/admin/ads', icon: <Megaphone />, toPermission: 'marketing.view',
        children: [
          ...under('marketing.view', [
            { label: 'Ads Dashboard', to: '/admin/ads' },
            { label: 'Attribution', to: '/admin/marketing' },
            { label: 'Meta Ads', to: '/admin/marketing?tab=meta' },
            { label: 'TikTok Ads', to: '/admin/marketing/tiktok' },
            { label: 'Google Ads', to: '/admin/marketing/google' },
          ]),
          ...under('coupons.manage', [{ label: 'Coupons', to: '/admin/coupons', website: true }]),
        ],
      },
      // The district map is a tab of the customer list.
      { label: 'Customers', to: '/admin/customers', icon: <Users />, permission: 'customers.view', shortcut: 'G C' },
    ],
  },
  {
    label: 'Business control',
    items: [
      {
        // The other HR pages are tabs on each HR page.
        label: 'HRM', to: '/admin/hr', icon: <UserCog />,
        children: [
          { label: 'HR Dashboard', to: '/admin/hr', permission: 'hr.view' },
          { label: 'Attendance', to: '/admin/hr/attendance' },
          { label: 'Leave & Requests', to: '/admin/hr/requests' },
          { label: 'User & Role', to: '/admin/users', permission: 'users.manage' },
        ],
      },
      {
        // Accounts, cash flow and refunds are tabs on each finance page.
        label: 'Finance & Reports', to: '/admin/finance', icon: <Wallet />, toPermission: 'finance.view',
        children: [
          ...under('finance.view', [
            { label: 'Finance Dashboard', to: '/admin/finance' },
            { label: 'COD Wallet', to: '/admin/finance/cod-wallet' },
            { label: 'Income & Expense', to: '/admin/finance/income-expense' },
            { label: 'Profit & Loss', to: '/admin/finance/profit-loss' },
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
        // Business profile, customer messages, order sources and the rest are tabs of General Settings.
        label: 'Settings', to: '/admin/settings', icon: <Settings />, permission: 'settings.view', panel: true,
        children: [
          { label: 'General Settings', to: '/admin/settings', icon: <Settings2 /> },
          { label: 'Billing & Payments', to: '/admin/settings/billing', icon: <CreditCard /> },
          { label: 'Courier Integration', to: '/admin/couriers', permission: 'couriers.view', icon: <Truck /> },
          { label: 'App Integration', to: '/admin/settings/apps', icon: <Plug /> },
          { label: 'Developers & API', to: '/admin/settings/developers', icon: <Code2 /> },
          { label: 'Device Approvals', to: '/admin/settings/devices', permission: 'devices.manage', icon: <ShieldCheck /> },
          { label: 'Cloud Calling', to: '/admin/settings/voicedrive-pbx', feature: 'pbx', icon: <PhoneCall /> },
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
          { label: 'System Log', to: '/admin/system-logs', permission: 'audit.view' },
        ],
      },
    ],
  },
]

/**
 * Pages kept out of the menu to keep it short: each is a tab or a button on a page that is in it,
 * and menu search and the command palette still find it by name.
 */
export const MORE_PAGES: (NavChild & { parent: string })[] = [
  { parent: 'Web Orders', label: 'Call-backs due', to: '/admin/orders/web?tab=FOLLOW_UP&due=1', permission: 'orders.view' },
  { parent: 'Web Orders', label: 'Incomplete Orders', to: '/admin/orders/web?tab=incomplete', permission: 'orders.view' },
  { parent: 'Web Orders', label: 'Customer Verification', to: '/admin/orders/fraud', permission: 'fraud.view' },
  { parent: 'Web Orders', label: 'All Orders', to: '/admin/orders', permission: 'orders.view' },
  { parent: 'Web Orders', label: 'Phone & Missed Calls', to: '/admin/settings/voicedrive-pbx?tab=missed', permission: all('orders.view', 'pbx.call') },
  { parent: 'Approved Orders', label: 'Preorders', to: '/admin/orders/approved?tab=PRE_ORDER', permission: 'orders.view' },
  { parent: 'Approved Orders', label: 'Labels to Print', to: '/admin/orders/approved?print=1', permission: 'orders.fulfill' },
  { parent: 'Approved Orders', label: 'Label & Invoice Builder', to: '/admin/label-builder', permission: 'settings.view' },
  { parent: 'Approved Orders', label: 'Return pending', to: '/admin/orders/approved?tab=RETURN_PENDING', permission: 'orders.view' },
  { parent: 'Approved Orders', label: 'Webhook Logs', to: '/admin/couriers?tab=webhooks', permission: 'couriers.view' },
  // Tabs and buttons of Inventory Dashboard and Purchase List.
  { parent: 'Inventory', label: 'Stock', to: '/admin/inventory?view=stock', permission: 'inventory.view' },
  { parent: 'Inventory', label: 'Low Stock Alerts', to: '/admin/inventory?view=alerts', permission: 'inventory.view' },
  { parent: 'Inventory', label: 'Dead Stock', to: '/admin/inventory?view=dead', permission: 'inventory.view' },
  { parent: 'Inventory', label: 'ABC & Forecast', to: '/admin/inventory?view=abc', permission: 'inventory.view' },
  { parent: 'Inventory', label: 'Stock Movements', to: '/admin/inventory/movements', permission: 'inventory.view' },
  { parent: 'Inventory', label: 'New Purchase', to: '/admin/purchases/new', permission: all('purchases.view', 'purchases.manage') },
  { parent: 'Store', label: 'Channel Imports', to: '/admin/channels?imports=FAILED', permission: all('settings.view', 'orders.view') },
  // Unified Inbox (the AI assistant's lists; found by its old name too) and its tabs.
  { parent: 'Messaging', label: 'AI Management', to: '/admin/inbox?view=ai', permission: 'inbox.view' },
  { parent: 'Messaging', label: 'Order Requests', to: '/admin/inbox?view=ai&queue=ORDER_REQUEST', permission: 'inbox.view' },
  { parent: 'Messaging', label: 'Unreplied Chats', to: '/admin/inbox?view=ai&queue=UNREPLIED', permission: 'inbox.view' },
  { parent: 'Messaging', label: 'Pre-order Requests', to: '/admin/inbox?view=ai&queue=PREORDER', permission: 'inbox.view' },
  { parent: 'Messaging', label: 'Advance Payments', to: '/admin/inbox?view=ai&queue=PAYMENT', permission: 'inbox.view' },
  { parent: 'Messaging', label: 'Spam Chats', to: '/admin/inbox?view=ai&queue=SPAM', permission: 'inbox.view' },
  { parent: 'Messaging', label: 'Customer Tickets', to: '/admin/inbox?view=ai&queue=TICKET', permission: 'inbox.view' },
  // Comment replies (its parts by the names people look for) and the AI Trainer's Full check.
  { parent: 'AI Messaging', label: 'Automatic Comment Removal', to: '/admin/ai/comment-reply', permission: MESSAGING_SETUP },
  { parent: 'AI Messaging', label: 'Bad Word Filter', to: '/admin/ai/comment-reply', permission: MESSAGING_SETUP },
  { parent: 'AI Messaging', label: 'Post Settings', to: '/admin/ai/comment-reply', permission: MESSAGING_SETUP },
  { parent: 'AI Messaging', label: 'Price in Comments or Inbox', to: '/admin/ai/comment-reply', permission: MESSAGING_SETUP },
  { parent: 'AI Messaging', label: 'Full Check', to: '/admin/ai/trainer', permission: MESSAGING_SETUP },
  // Tabs of the SMS, Email and WhatsApp pages, under the names they had in the menu.
  { parent: 'Marketing Messages', label: 'Send SMS', to: '/admin/sms', permission: 'sms.view' },
  { parent: 'Marketing Messages', label: 'SMS Log', to: '/admin/sms?tab=messages', permission: 'sms.view' },
  { parent: 'Marketing Messages', label: 'SMS Automations', to: '/admin/sms?tab=automations', permission: 'sms.view' },
  { parent: 'Marketing Messages', label: 'Customer Emails', to: '/admin/email', permission: 'notifications.view' },
  { parent: 'Marketing Messages', label: 'Email Sending', to: '/admin/email?tab=sender', permission: 'notifications.view' },
  { parent: 'Marketing Messages', label: 'Email Log', to: '/admin/email?tab=activity', permission: 'notifications.view' },
  { parent: 'Marketing Messages', label: 'WhatsApp Messages', to: '/admin/whatsapp', permission: 'notifications.view' },
  { parent: 'Marketing Messages', label: 'WhatsApp Setup', to: '/admin/whatsapp?tab=setup', permission: 'notifications.view' },
  { parent: 'Marketing Messages', label: 'WhatsApp Log', to: '/admin/whatsapp?tab=activity', permission: 'notifications.view' },
  // Tabs of the ads hub and of Attribution.
  { parent: 'Ads & Marketing', label: 'Campaign Quality', to: '/admin/ads?tab=quality', permission: 'marketing.view' },
  { parent: 'Ads & Marketing', label: 'Ad Profit Analysis', to: '/admin/ads?tab=profit', permission: 'marketing.view' },
  { parent: 'Ads & Marketing', label: 'Ad Spend', to: '/admin/ads?tab=spend', permission: 'marketing.view' },
  { parent: 'Ads & Marketing', label: 'Tracking Setup', to: '/admin/marketing?tab=tracking', permission: 'marketing.view' },
  { parent: 'Customers', label: 'Customer List', to: '/admin/customers', permission: 'customers.view' },
  { parent: 'Customers', label: 'District Map', to: '/admin/customers?tab=map', permission: 'customers.view' },
  // Tabs on every HR page.
  { parent: 'HRM', label: 'Attendance Report', to: '/admin/hr/report', permission: 'hr.view' },
  { parent: 'HRM', label: 'Shift Management', to: '/admin/hr/shifts', permission: 'hr.view' },
  { parent: 'HRM', label: 'Departments & SOP', to: '/admin/hr/departments', permission: 'hr.view' },
  { parent: 'HRM', label: 'Team Rhythm', to: '/admin/hr/settings', permission: 'hr.view' },
  // Tabs on every finance page; Courier Settlement is a tab of Courier Integration.
  { parent: 'Finance & Reports', label: 'Accounts & Bank', to: '/admin/finance/accounts', permission: 'finance.view' },
  { parent: 'Finance & Reports', label: 'Cash Flow', to: '/admin/finance/cash-flow', permission: 'finance.view' },
  { parent: 'Finance & Reports', label: 'Refunds', to: '/admin/finance/refunds', permission: 'finance.view' },
  { parent: 'Finance & Reports', label: 'Courier Settlement', to: '/admin/couriers?tab=cod', permission: all('finance.view', 'couriers.view') },
  // Tabs of General Settings, and pages that also sit in another menu.
  { parent: 'Settings', label: 'Business Profile', to: '/admin/settings?tab=store', permission: 'settings.view' },
  { parent: 'Settings', label: 'Merchant Profile', to: '/admin/settings?tab=merchant', permission: 'settings.view' },
  { parent: 'Settings', label: 'Payments', to: '/admin/settings?tab=payments', permission: 'settings.view' },
  { parent: 'Settings', label: 'Delivery Charges', to: '/admin/settings?tab=delivery', permission: 'settings.view' },
  { parent: 'Settings', label: 'Fraud & Advance', to: '/admin/settings?tab=fraud', permission: 'settings.view' },
  { parent: 'Settings', label: 'Order Settings', to: '/admin/settings?tab=operations', permission: 'settings.view' },
  { parent: 'Settings', label: 'Customer Messages', to: '/admin/settings?tab=notifications', permission: 'settings.view' },
  { parent: 'Settings', label: 'Order Sources', to: '/admin/settings?tab=sources', permission: 'settings.view' },
  { parent: 'Settings', label: 'Finance Categories', to: '/admin/settings?tab=finance', permission: 'finance.view' },
  { parent: 'Settings', label: 'Advanced Settings', to: '/admin/settings?tab=advanced', permission: 'settings.view' },
  { parent: 'Settings', label: 'Website Integration', to: '/admin/store/website', permission: 'settings.view' },
  { parent: 'Settings', label: 'Messaging Channels', to: '/admin/inbox/channels', permission: all('settings.view', 'inbox.view') },
  { parent: 'Support & Logs', label: 'Deletion Logs', to: '/admin/audit-logs?view=deletions', permission: 'audit.view' },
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
  d: { to: '/admin', label: 'Dashboard' },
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
