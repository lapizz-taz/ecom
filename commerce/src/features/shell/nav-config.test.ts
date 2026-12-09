import { describe, expect, it } from 'vitest'
import { MORE_PAGES, NAV, visibleNav } from './nav-config'

const menu = (...perms: string[]) => visibleNav((p) => perms.includes(p), true).flatMap((s) => s.items)
const item = (label: string, ...perms: string[]) => menu(...perms).find((i) => i.label === label)
const pages = (label: string, ...perms: string[]) => item(label, ...perms)?.children?.map((c) => c.label)

describe('the merged menu', () => {
  it('keeps the menu short', () => {
    // 13 items, AI Messaging since 9 Dec 2026 (one row here, its own menu inside, ai-nav.tsx) and Marketing Messages
    // (SMS, Email and WhatsApp, out of Messaging the same day).
    expect(menu('dashboard.view', 'orders.view', 'inventory.view', 'settings.view', 'inbox.view', 'marketing.view', 'customers.view', 'finance.view',
      'sms.view', 'notifications.view').length).toBeLessThanOrEqual(15)
    // One entry per page: the tabs of a page are found on the page itself. The AI sales agent's six pages left
    // Messaging for the AI Messaging workspace on 9 Dec 2026 (67 before).
    expect(NAV.flatMap((s) => s.items).reduce((n, i) => n + (i.children?.length ?? 0), 0)).toBeLessThanOrEqual(61)
  })

  it('keeps Messaging for chats and comments, and puts SMS, Email and WhatsApp in Marketing Messages, each behind the permission it had', () => {
    expect(pages('Messaging', 'inbox.view', 'orders.view', 'sms.view', 'notifications.view')).toEqual(['Unified Inbox', 'Comments', 'Auto Replies', 'Channels'])
    expect(pages('Messaging', 'inbox.view', 'inbox.manage')).toEqual(['Unified Inbox', 'Comments', 'Auto Replies', 'Channels'])
    // The AI sales agent has a workspace of its own: one row in the main menu, with no pages listed under it.
    expect(item('AI Messaging', 'inbox.view', 'inbox.manage')).toMatchObject({ to: '/admin/ai' })
    expect(item('AI Messaging', 'inbox.view', 'inbox.manage')?.children).toBeUndefined()
    expect(item('AI Messaging', 'inbox.view')).toBeUndefined()
    // A chat-only moderator sees the chats, not the setup or the other channels.
    expect(pages('Messaging', 'inbox.view')).toEqual(['Unified Inbox', 'Comments'])
    expect(item('Marketing Messages', 'inbox.view')).toBeUndefined()
    // Messaging is for people who see the chats: SMS alone no longer shows it.
    expect(item('Messaging', 'sms.view')).toBeUndefined()
    expect(item('Messaging')).toBeUndefined()

    expect(pages('Marketing Messages', 'sms.view', 'notifications.view')).toEqual(['SMS', 'Email', 'WhatsApp'])
    expect(item('Marketing Messages', 'sms.view', 'notifications.view')).toMatchObject({ to: '/admin/sms' })
    // Someone with SMS only opens the SMS page; with the other permission only, Email.
    expect(pages('Marketing Messages', 'sms.view')).toEqual(['SMS'])
    expect(item('Marketing Messages', 'sms.view')).toMatchObject({ to: '/admin/sms' })
    expect(pages('Marketing Messages', 'notifications.view')).toEqual(['Email', 'WhatsApp'])
    expect(item('Marketing Messages', 'notifications.view')).toMatchObject({ to: '/admin/email' })
    expect(item('Marketing Messages')).toBeUndefined()
    // It sits in Growth, above Ads & Marketing.
    const growth = visibleNav(() => true, true).find((sec) => sec.label === 'Growth')
    expect(growth?.items.map((i) => i.label)).toEqual(['Marketing Messages', 'Ads & Marketing', 'Customers'])
  })

  it('lists Messages and AI Management under Unified Inbox while the AI assistant is on, as LazyChat does', () => {
    const inbox = item('Messaging', 'inbox.view')?.children?.find((c) => c.label === 'Unified Inbox')
    expect(inbox?.sections?.map((v) => [v.label, v.to])).toEqual([['Messages', '/admin/inbox?view=messages'], ['AI Management', '/admin/inbox?view=ai']])
    const ai = { enabled: true, ACTIVE: 4, ORDER_REQUEST: 1, UNREPLIED: 1, TICKET: 2, RESOLVED: 9 }
    const shown = (c: Parameters<NonNullable<NonNullable<typeof inbox>['badge']>>[0]) => inbox?.sections?.filter((v) => !v.when || v.when(c)).map((v) => v.label)
    expect(shown({ ai })).toEqual(['Messages', 'AI Management'])
    expect(shown({ ai: { ...ai, enabled: false } })).toEqual([])
    expect(shown({ ai: null })).toEqual([])
    expect(shown({})).toEqual([])
    // AI Management counts what waits for a person: order requests, unreplied chats and tickets.
    expect(inbox?.sections?.[1].badge?.({ ai })).toBe(4)
    expect(inbox?.sections?.[0].badge?.({ ai, inbox: { messages: 5, comments: 0 } })).toBe(5)
    // Views of one page: still one menu page, and the moderator's list of pages is unchanged.
    expect(pages('Messaging', 'inbox.view')).toEqual(['Unified Inbox', 'Comments'])
  })

  it('shows New Order to anyone who may create orders, a Moderator too', () => {
    const moderator = ['inbox.view', 'inbox.reply', 'orders.create']
    expect(pages('Web Orders', ...moderator)).toEqual(['New Order'])
    expect(item('Web Orders', ...moderator)).toMatchObject({ to: '/admin/orders/new' })
    // Their whole menu: their dashboard (to check in and out), New Order, the chats, their attendance and help.
    expect(menu(...moderator).map((i) => i.label)).toEqual(['Dashboard', 'Web Orders', 'Messaging', 'HRM', 'Support & Logs'])
    expect(pages('HRM', ...moderator)).toEqual(['Attendance', 'Leave & Requests'])
    // The lists still need orders.view; with it, Web Orders opens the list as before.
    expect(pages('Web Orders', 'orders.view')).toEqual(['Web Order List', 'Abandoned Carts', 'Auto Pick Orders', 'Auto Order Dashboard', 'Order Block List'])
    expect(item('Web Orders', 'orders.view', 'orders.create')).toMatchObject({ to: '/admin/orders/web' })
    expect(pages('Web Orders', 'orders.view', 'orders.create', 'calls.view')?.slice(0, 2)).toEqual(['New Order', 'Web Order List'])
    expect(pages('Web Orders', 'calls.view')).toBeUndefined()
    expect(item('Web Orders')).toBeUndefined()
  })

  it('gives every role a dashboard, where staff without the figures check in and out', () => {
    expect(item('Dashboard')).toMatchObject({ to: '/admin' })
    expect(item('Dashboard', 'inbox.view')).toMatchObject({ to: '/admin' })
    expect(menu()[0]).toMatchObject({ label: 'Dashboard' })
  })

  it('puts Purchase under Inventory, Coupons with the ads and Reports with Finance', () => {
    expect(pages('Inventory', 'inventory.view', 'purchases.view')?.slice(-1)).toEqual(['Purchase List'])
    expect(item('Inventory', 'purchases.view')).toMatchObject({ to: '/admin/purchases' })
    expect(item('Inventory', 'inventory.view', 'purchases.view')).toMatchObject({ to: '/admin/inventory' })
    expect(pages('Ads & Marketing', 'coupons.manage')).toEqual(['Coupons'])
    expect(item('Ads & Marketing', 'coupons.manage')).toMatchObject({ to: '/admin/coupons' })
    expect(item('Finance & Reports', 'reports.view')).toMatchObject({ to: '/admin/reports' })
    expect(pages('Finance & Reports', 'finance.view', 'reports.view')).toContain('Reports')
  })

  it('still needs the old menu\'s permission for pages that had their own as well', () => {
    // Products used to sit under Inventory (inventory.view) and needs products.view too.
    expect(pages('Inventory', 'products.view')).toBeUndefined()
    expect(pages('Inventory', 'inventory.view', 'products.view')).toContain('Products')
    expect(pages('Inventory', 'inventory.view')).not.toContain('Products')
  })

  it('keeps the tabs out of the menu but findable by their old names', () => {
    const more = new Map(MORE_PAGES.map((p) => [p.label, p]))
    for (const name of ['Stock', 'Low Stock Alerts', 'Stock Movements', 'New Purchase', 'SMS Log', 'Email Log', 'WhatsApp Setup', 'Campaign Quality',
      'Tracking Setup', 'District Map', 'Shift Management', 'Team Rhythm', 'Cash Flow', 'Refunds', 'Accounts & Bank', 'Business Profile', 'Deletion Logs']) {
      expect(more.get(name), name).toBeTruthy()
    }
    expect(more.get('Cash Flow')).toMatchObject({ parent: 'Finance & Reports', permission: 'finance.view' })
    for (const name of ['Send SMS', 'SMS Log', 'Email Log', 'WhatsApp Setup']) expect(more.get(name)).toMatchObject({ parent: 'Marketing Messages' })
    expect(item('Customers', 'customers.view')?.children).toBeUndefined()
    // Every page kept out of the menu names a menu item, which lights up while the page is open.
    const labels = new Set(NAV.flatMap((s) => s.items.map((i) => i.label)))
    expect(MORE_PAGES.filter((p) => !labels.has(p.parent)).map((p) => p.label)).toEqual([])
  })
})
