import { describe, expect, it } from 'vitest'
import { AI_NAV, currentAiLink, inAiWorkspace, visibleAiNav } from './ai-nav'

const can = (...have: string[]) => (p: string) => have.includes(p)

describe('the AI Messaging menu', () => {
  it('is one flat list in the owner\'s order: headings with pages under them, nothing nested', () => {
    expect(AI_NAV.map((g) => [g.label, g.items.map((i) => i.label)])).toEqual([
      ['AI Messaging', ['Dashboard', 'Credits']],
      ['AI Sales Agent', ['AI Trainer', 'Chat Reply', 'Comment Reply', 'Meta Ads', 'Meta Conversation', 'AI Knowledge', 'AI Product Map']],
      ['Sales Funnel', ['Performance', 'Lead Center', 'Orders', 'Auto Funnel']],
      ['Growth', ['Contacts', 'Segments', 'Broadcast', 'Reports']],
      ['My Team', ['Team Overview', 'Agent Assignment', 'Team Performance']],
      ['Settings', ['Billing', 'Business Settings']],
    ])
    // An item is a link and nothing else: no pages of its own, no group that opens.
    for (const item of AI_NAV.flatMap((g) => g.items)) expect(Object.keys(item).sort()).toEqual(expect.arrayContaining(['icon', 'label', 'to']))
    for (const item of AI_NAV.flatMap((g) => g.items)) expect('children' in item || 'sections' in item).toBe(false)
  })

  it('gives every page its own address inside the workspace', () => {
    const links = AI_NAV.flatMap((g) => g.items.map((i) => i.to))
    expect(new Set(links).size).toBe(22)
    expect(links.every((to) => inAiWorkspace(to))).toBe(true)
    expect(inAiWorkspace('/admin/inbox')).toBe(false)
    expect(inAiWorkspace('/admin/airports')).toBe(false)
  })

  it('lights up the open page, and the dashboard only on its own address', () => {
    expect(currentAiLink('/admin/ai')).toBe('/admin/ai')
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
    expect(visibleAiNav(can('inbox.view', 'orders.view')).map((g) => g.label)).not.toContain('My Team')
    expect(visibleAiNav(can('inbox.manage')).flatMap((g) => g.items).length).toBe(22)
  })
})
