import { describe, expect, it } from 'vitest'
import { AI_LOCKED_GROUP, AI_NAV, currentAiGroup, currentAiLink, inAiWorkspace, visibleAiNav } from './ai-nav'

const can = (...have: string[]) => (p: string) => have.includes(p)

describe('the AI Messaging menu', () => {
  it('is eleven rows: the dashboard, Unified Inbox, Tickets, AI Agent Builder, AI Controls, Version Control, then five groups that open to show their pages', () => {
    expect(AI_NAV.map((g) => [g.label, g.items.map((i) => i.label)])).toEqual([
      ['Dashboard', ['Dashboard']],
      ['Unified Inbox', ['Unified Inbox']],
      ['Tickets', ['Tickets']],
      ['AI Agent Builder', ['AI Agent Builder']],
      ['AI Controls', ['AI Controls']],
      ['Version Control', ['Version Control']],
      ['AI Sales Agent', ['AI Trainer', 'Fullfilio AI', 'Comment Reply', 'Meta Ads', 'Meta Conversation', 'AI Knowledge', 'AI Product Map']],
      ['Sales Funnel', ['Performance', 'Lead Center', 'Orders', 'Auto Funnel']],
      ['Growth', ['Contacts', 'Segments', 'Broadcast', 'Reports']],
      ['My Team', ['Team Overview', 'Agent Assignment', 'Team Performance']],
      ['Settings', ['Business Settings', 'Credits', 'Billing']],
    ])
    // A group has an icon for its row; a page is a link and nothing else (one level of pages, no deeper).
    for (const group of AI_NAV) expect(group.icon).toBeTruthy()
    for (const item of AI_NAV.flatMap((g) => g.items)) expect(Object.keys(item).sort()).toEqual(expect.arrayContaining(['icon', 'label', 'to']))
    for (const item of AI_NAV.flatMap((g) => g.items)) expect('children' in item || 'sections' in item).toBe(false)
  })

  it('opens the group the open page is in', () => {
    expect(currentAiGroup('/admin/ai')).toBe('Dashboard')
    expect(currentAiGroup('/admin/ai/inbox')).toBe('Unified Inbox')
    expect(currentAiGroup('/admin/ai/builder')).toBe('AI Agent Builder')
    expect(currentAiGroup('/admin/ai/controls')).toBe('AI Controls')
    expect(currentAiGroup('/admin/ai/versions')).toBe('Version Control')
    expect(currentAiGroup('/admin/ai/meta-ads')).toBe('AI Sales Agent')
    expect(currentAiGroup('/admin/ai/leads/123')).toBe('Sales Funnel')
    expect(currentAiGroup('/admin/ai/broadcast')).toBe('Growth')
    expect(currentAiGroup('/admin/ai/assignment')).toBe('My Team')
    expect(currentAiGroup('/admin/ai/credits')).toBe('Settings')
    expect(currentAiGroup('/admin/ai/billing')).toBe('Settings')
    expect(currentAiGroup('/admin/ai/unknown')).toBeNull()
  })

  it('gives every page its own address inside the workspace', () => {
    const links = AI_NAV.flatMap((g) => g.items.map((i) => i.to))
    expect(new Set(links).size).toBe(27)
    expect(links.every((to) => inAiWorkspace(to))).toBe(true)
    expect(inAiWorkspace('/admin/inbox')).toBe(false)
    expect(inAiWorkspace('/admin/airports')).toBe(false)
  })

  it('lights up the open page, and the dashboard only on its own address', () => {
    expect(currentAiLink('/admin/ai')).toBe('/admin/ai')
    expect(currentAiLink('/admin/ai/inbox')).toBe('/admin/ai/inbox')
    expect(currentAiLink('/admin/ai/trainer')).toBe('/admin/ai/trainer')
    expect(currentAiLink('/admin/ai/leads/123')).toBe('/admin/ai/leads')
    expect(currentAiLink('/admin/ai/team-performance')).toBe('/admin/ai/team-performance')
    expect(currentAiLink('/admin/ai/unknown')).toBeNull()
  })

  it('leaves out the pages for managers when someone is not one', () => {
    const staff = visibleAiNav(can('inbox.view', 'orders.view')).flatMap((g) => g.items.map((i) => i.label))
    expect(staff).toContain('AI Trainer')
    expect(staff).not.toContain('Credits')
    expect(staff).not.toContain('Billing')
    expect(visibleAiNav(can('inbox.view', 'orders.view')).map((g) => g.label)).toEqual(['Dashboard', 'Unified Inbox', 'Tickets', 'AI Sales Agent', 'Sales Funnel', 'Growth'])
    // Growth has one page left for them (Contacts): the menu shows it as a plain link.
    expect(visibleAiNav(can('inbox.view', 'orders.view')).find((g) => g.label === 'Growth')?.items.map((i) => i.label)).toEqual(['Contacts'])
    expect(visibleAiNav(can('inbox.manage')).flatMap((g) => g.items).length).toBe(27)
    // AI Controls (on and off, how it replies, how it shows products) is a manager's page.
    expect(staff).not.toContain('AI Controls')
    // Version Control (publish, the versions, the trash) too; the versions can still be read in AI Trainer → Version history.
    expect(staff).not.toContain('Version Control')
    // The AI Agent Builder saves setup changes: a manager's page too.
    expect(staff).not.toContain('AI Agent Builder')
    expect(visibleAiNav(can('inbox.manage')).map((g) => g.label).slice(0, 6)).toEqual(['Dashboard', 'Unified Inbox', 'Tickets', 'AI Agent Builder', 'AI Controls', 'Version Control'])
  })

  it('counts beside Unified Inbox what waits for a person, as the main menu does', () => {
    const inbox = AI_NAV.flatMap((g) => g.items).find((i) => i.label === 'Unified Inbox')
    const ai = { enabled: true, ACTIVE: 4, ORDER_REQUEST: 1, UNREPLIED: 1, TICKET: 2, RESOLVED: 9, PREORDER: 1, PAYMENT: 1 }
    expect(inbox?.badge?.({ ai })).toBe(6)
    expect(inbox?.badge?.({ ai: { ...ai, ORDER_REQUEST: 0, UNREPLIED: 0, TICKET: 0, PREORDER: 0, PAYMENT: 0 } })).toBeUndefined()
    expect(inbox?.badge?.({})).toBeUndefined()
  })
})

describe('before the AI is set up', () => {
  it('the menu is one row, Fullfilio AI, opening the turn-on page', () => {
    expect(AI_LOCKED_GROUP.items.map((i) => [i.label, i.to])).toEqual([['Fullfilio AI', '/admin/ai']])
  })
})
