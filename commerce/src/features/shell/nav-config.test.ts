import { describe, expect, it } from 'vitest'
import { MORE_PAGES, NAV, visibleNav } from './nav-config'

const menu = (...perms: string[]) => visibleNav((p) => perms.includes(p), true).flatMap((s) => s.items)
const item = (label: string, ...perms: string[]) => menu(...perms).find((i) => i.label === label)
const pages = (label: string, ...perms: string[]) => item(label, ...perms)?.children?.map((c) => c.label)

describe('the merged menu', () => {
  it('keeps the menu short', () => {
    expect(menu('dashboard.view', 'orders.view', 'inventory.view', 'settings.view', 'inbox.view', 'marketing.view', 'customers.view', 'finance.view').length).toBeLessThanOrEqual(13)
    // One entry per page: the tabs of a page are found on the page itself.
    expect(NAV.flatMap((s) => s.items).reduce((n, i) => n + (i.children?.length ?? 0), 0)).toBeLessThanOrEqual(61)
  })

  it('puts SMS, Email and WhatsApp under Messaging, each behind the permission it had', () => {
    expect(pages('Messaging', 'inbox.view', 'orders.view', 'sms.view', 'notifications.view')).toEqual([
      'Inbox', 'Comments', 'Auto Replies', 'Channels', 'SMS', 'Email', 'WhatsApp',
    ])
    // A chat-only moderator sees the chats, not the setup or the other channels.
    expect(pages('Messaging', 'inbox.view')).toEqual(['Inbox', 'Comments'])
    // Someone with SMS only: Messaging opens the SMS page.
    expect(item('Messaging', 'sms.view')).toMatchObject({ to: '/admin/sms' })
    expect(pages('Messaging', 'sms.view')).toEqual(['SMS'])
    expect(item('Messaging')).toBeUndefined()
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
    expect(item('Customers', 'customers.view')?.children).toBeUndefined()
    // Every page kept out of the menu names a menu item, which lights up while the page is open.
    const labels = new Set(NAV.flatMap((s) => s.items.map((i) => i.label)))
    expect(MORE_PAGES.filter((p) => !labels.has(p.parent)).map((p) => p.label)).toEqual([])
  })
})
