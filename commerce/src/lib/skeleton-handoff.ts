import { useEffect } from 'react'

/**
 * Skeleton to page, smoothly (the owner, 27 Dec 2026: from the skeleton "it comes suddenly … a nice smooth animation").
 *
 * When a skeleton ([data-skeleton]) leaves and the content takes its place in the same parent, the change is a short
 * crossfade instead of a cut: a copy of the skeleton fades out where it stood while the content fades in, its sections
 * rising a few pixels one after another. One MutationObserver on the layout's main area sees it happen after React's
 * commit and before the browser paints, so no page has to do anything but mark its skeleton. With reduced motion the
 * crossfade stays and nothing moves.
 */

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)'
const OUT_MS = 280
const IN_MS = 340
const STEP_MS = 45
/** At most this many sections wait for the one before; the rest come in together with the last of them. */
const MAX_STEPS = 6
const SKELETON = '[data-skeleton]'

export interface Gone {
  el: Element
  /** Its neighbours when it left: the content takes its place between them. */
  prev: Node | null
  next: Node | null
}

export interface Handoff {
  parent: Node
  /** The skeletons that just left (a page can swap several at once in the same box, like the dashboard). */
  gone: Gone[]
  /** What took their place, in the same parent. */
  came: Element[]
}

const isElement = (n: Node): n is Element => n.nodeType === 1

/** Only a skeleton, perhaps inside plain one-child wrappers (`<div className="p-4"><TableSkeleton /></div>`, or a page
 *  that still waits and shows its own). A layout's page frame (data-page-frame) is not a wrapper: when it leaves, the
 *  next page is opening, and that has its own entrance. */
function onlySkeleton(el: Element): boolean {
  let n: Element | null = el
  for (let i = 0; n && i < 6; i++) {
    if (n.hasAttribute('data-page-frame')) return false
    if (n.matches(SKELETON)) return true
    n = n.children.length === 1 ? n.children[0] : null
  }
  return false
}

/** Which skeletons were replaced by content in these DOM changes. A skeleton replaced by another skeleton (the menu
 *  click's, then the page's own while its data loads) is no handoff: they are the same shape. */
export function handoffs(records: MutationRecord[]): Handoff[] {
  const byParent = new Map<Node, Handoff>()
  for (const r of records) {
    if (r.type !== 'childList') continue
    let h = byParent.get(r.target)
    if (!h) byParent.set(r.target, (h = { parent: r.target, gone: [], came: [] }))
    r.removedNodes.forEach((n) => { if (isElement(n) && onlySkeleton(n)) h.gone.push({ el: n, prev: r.previousSibling ?? null, next: r.nextSibling ?? null }) })
    r.addedNodes.forEach((n) => { if (isElement(n) && !n.hasAttribute('data-skeleton-ghost')) h.came.push(n) })
  }
  const out: Handoff[] = []
  for (const [parent, h] of byParent) {
    const came = h.came.filter((n) => n.isConnected)
    if (!h.gone.length || !came.length || !parent.isConnected) continue
    if (came.some(onlySkeleton)) continue
    out.push({ parent, gone: h.gone, came })
  }
  return out
}

/** The boxes an element draws (a display: contents wrapper draws its children's). */
function boxes(el: Element): Element[] {
  if (getComputedStyle(el).display !== 'contents') return [el]
  return [...el.children].flatMap(boxes)
}

function onScreen(r: DOMRect) {
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight
}

/** The part of the screen the content is drawn in: the window, cut by any scrolling or clipping box around it. */
function clipFor(el: Element): { left: number; top: number; right: number; bottom: number } {
  const c = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
    const cs = getComputedStyle(n)
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
    const r = n.getBoundingClientRect()
    c.left = Math.max(c.left, r.left); c.top = Math.max(c.top, r.top)
    c.right = Math.min(c.right, r.right); c.bottom = Math.min(c.bottom, r.bottom)
  }
  return c
}

type Sibling = Node & { nextElementSibling?: Element | null; previousElementSibling?: Element | null }

/** Where a skeleton stood: React puts its content in the same place, right after the node that was before it (or
 *  first, when it was first), or right before the node that was after it. */
function placeOf(g: Gone, h: Handoff): Element | null {
  const parent = h.parent as Element
  const after = g.prev ? (g.prev.isConnected ? (g.prev as Sibling).nextElementSibling ?? null : null) : parent.firstElementChild ?? null
  if (after && h.came.includes(after)) return after
  let before = g.next ? (g.next.isConnected ? (g.next as Sibling).previousElementSibling ?? null : null) : parent.lastElementChild ?? null
  if (before && h.came.includes(before)) {
    while (before.previousElementSibling && h.came.includes(before.previousElementSibling)) before = before.previousElementSibling
    return before
  }
  return h.gone.length === 1 ? h.came[0] : null
}

/** A copy of the skeleton, fading out where it stood, above the content that fades in. The place is the first part of
 *  that content drawn on this screen (a table's computer layout is hidden on a phone, its phone list is next). */
function ghost(host: Element, gone: Element[], place: Element, came: Element[]) {
  let anchor: Element | undefined
  for (let n: Element | null = place; n && !anchor && came.includes(n); n = n.nextElementSibling)
    anchor = boxes(n).find((b) => b.getBoundingClientRect().width > 0)
  if (!anchor) return
  const at = anchor.getBoundingClientRect()
  const clip = clipFor(anchor)
  const frame = document.createElement('div')
  frame.setAttribute('data-skeleton-ghost', '')
  frame.setAttribute('aria-hidden', 'true')
  Object.assign(frame.style, {
    position: 'fixed', left: `${clip.left}px`, top: `${clip.top}px`,
    width: `${Math.max(0, clip.right - clip.left)}px`, height: `${Math.max(0, clip.bottom - clip.top)}px`,
    overflow: 'hidden', pointerEvents: 'none', zIndex: '1', contain: 'layout paint',
  })
  const inner = document.createElement('div')
  Object.assign(inner.style, { position: 'absolute', left: `${at.left - clip.left}px`, top: `${at.top - clip.top}px`, width: `${at.width}px` })
  for (const g of gone) {
    const copy = g.cloneNode(true) as Element
    copy.removeAttribute('role'); copy.removeAttribute('aria-busy'); copy.removeAttribute('aria-label')
    copy.removeAttribute('data-skeleton')
    // A table's real headings come back in the same place, at their own widths: two sets fading over each other read
    // as doubled words, so the copy keeps only the grey shapes (the headings' room stays).
    copy.querySelectorAll('thead').forEach((t) => { (t as HTMLElement).style.visibility = 'hidden' })
    inner.appendChild(copy)
  }
  frame.appendChild(inner)
  host.appendChild(frame)
  const fade = frame.animate([{ opacity: 1 }, { opacity: 0 }], { duration: OUT_MS, easing: EASE, fill: 'forwards' })
  const done = () => frame.remove()
  fade.onfinish = done
  fade.oncancel = done
  window.setTimeout(done, OUT_MS + 400)
}

/** The parts that come in one after another: the sections of a page, the rows of a list, or the one block. */
function parts(came: Element[]): Element[] {
  const shown = came.flatMap(boxes).filter((el) => onScreen(el.getBoundingClientRect()))
  if (shown.length !== 1) return shown
  let el = shown[0]
  for (let depth = 0; depth < 4; depth++) {
    const kids = [...el.children].flatMap(boxes).filter((k) => k.getBoundingClientRect().height > 0)
    if (kids.length === 1) { el = kids[0]; continue }
    if (kids.length >= 2 && el.getBoundingClientRect().height > 180) return kids.filter((k) => onScreen(k.getBoundingClientRect()))
    break
  }
  return shown
}

const entered = new WeakSet<Element>()

function enter(el: Element, delay: number, calm: boolean) {
  if (entered.has(el) || typeof el.animate !== 'function') return
  entered.add(el)
  // Rows that rise in by themselves (.row-in) and anything holding a fixed bar (a transform would move it) only fade.
  const still = calm || !!el.querySelector('.row-in, [class*="fixed"]') || el.matches('[class*="fixed"]')
  el.animate(still ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
    { duration: calm ? 180 : IN_MS, delay, easing: EASE, fill: 'backwards' })
}

/** Play one handoff: the skeleton's copy fades out, the content's sections come in. */
export function playHandoff(host: Element, h: Handoff) {
  const items = parts(h.came)
  if (!items.length) return
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  for (const g of h.gone) {
    const place = placeOf(g, h)
    if (place) ghost(host, [g.el], place, h.came)
  }
  items.forEach((el, i) => enter(el, calm ? 0 : Math.min(i, MAX_STEPS) * STEP_MS, calm))
}

/** Watch an area of the page (the admin's or the Super Admin's main area) and smooth every skeleton's handoff in it.
 *  Takes the element itself (from a callback ref), since the layouts render it only once signed in. */
export function useSkeletonHandoff(host: HTMLElement | null) {
  useEffect(() => {
    if (!host || typeof MutationObserver === 'undefined' || typeof Element.prototype.animate !== 'function') return
    const watch = new MutationObserver((records) => {
      for (const h of handoffs(records)) {
        try { playHandoff(host, h) } catch { /* an animation is never worth an error */ }
      }
    })
    watch.observe(host, { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [host])
}
