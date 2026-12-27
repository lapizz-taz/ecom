import { describe, expect, it } from 'vitest'
import { handoffs } from './skeleton-handoff'

// A small stand-in for DOM elements: enough for handoffs(), which only reads the DOM changes React made.
interface Fake { nodeType: 1; isConnected: boolean; children: Fake[]; attrs: Set<string>; matches(sel: string): boolean; hasAttribute(a: string): boolean }
const el = (attrs: string[] = [], children: Fake[] = [], connected = true): Fake => ({
  nodeType: 1, isConnected: connected, children, attrs: new Set(attrs),
  matches(sel) { return sel === '[data-skeleton]' && this.attrs.has('data-skeleton') },
  hasAttribute(a) { return this.attrs.has(a) },
})
const parent = el()
const change = (target: Fake, removed: Fake[], added: Fake[]) =>
  ({ type: 'childList', target, removedNodes: removed, addedNodes: added }) as unknown as MutationRecord

describe('skeleton handoff', () => {
  it('a skeleton replaced by the page is a handoff', () => {
    const skeleton = el(['data-skeleton'], [], false)
    const page = el([], [el(), el()])
    const [h] = handoffs([change(parent, [skeleton], [page])])
    expect(h.gone.map((g) => g.el)).toEqual([skeleton])
    expect(h.came).toEqual([page])
  })

  it('the removal and the insertion may come as two changes of the same parent', () => {
    const skeleton = el(['data-skeleton'], [], false)
    const page = el()
    expect(handoffs([change(parent, [skeleton], []), change(parent, [], [page])])).toHaveLength(1)
  })

  it('a skeleton replaced by another skeleton (menu click, then the page waiting for its data) is not', () => {
    const route = el(['data-skeleton'], [], false)
    const own = el(['data-skeleton'])
    expect(handoffs([change(parent, [route], [own])])).toEqual([])
    // also inside a plain wrapper (WorkGate)
    expect(handoffs([change(parent, [route], [el([], [el([], [own])])])])).toEqual([])
  })

  it('a skeleton inside a plain wrapper counts, a page frame does not', () => {
    const wrapped = el([], [el(['data-skeleton'])], false)
    expect(handoffs([change(parent, [wrapped], [el()])])).toHaveLength(1)
    const frame = el(['data-page-frame'], [el(['data-skeleton'])], false)
    expect(handoffs([change(parent, [frame], [el(['data-page-frame'])])])).toEqual([])
  })

  it('content that still holds a loading part comes in all the same', () => {
    const page = el([], [el(), el(['data-skeleton'])])
    expect(handoffs([change(parent, [el(['data-skeleton'], [], false)], [page])])).toHaveLength(1)
  })

  it('ordinary changes, a page left for another, and its own ghost are not', () => {
    expect(handoffs([change(parent, [el([], [], false)], [el()])])).toEqual([])
    // a wrapper that held more than the skeleton is not the skeleton's place
    expect(handoffs([change(parent, [el([], [el(), el(['data-skeleton'])], false)], [el()])])).toEqual([])
    expect(handoffs([change(parent, [el(['data-skeleton'], [], false)], [el(['data-skeleton-ghost'])])])).toEqual([])
    expect(handoffs([change(el([], [], false), [el(['data-skeleton'], [], false)], [el()])])).toEqual([])
  })
})
