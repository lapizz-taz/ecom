/**
 * The phone's status and navigation bars (meta theme-color). index.html starts with the logo's blue; full-screen pages
 * (the loading screen, the sign-in pages) give the bars their own background, then hand back the page's usual colour.
 * The first screen (index.html's boot script) keeps that usual colour in data-base before changing it.
 */
const DEFAULT = '#2142e7'
const meta = () => (typeof document === 'undefined' ? null : document.querySelector<HTMLMetaElement>('meta[name="theme-color"]'))

/** Gives the bars a colour; the function it returns hands back the one before (the first screen's own colour excepted). */
export function setBarColor(color: string): () => void {
  const m = meta()
  if (!m) return () => undefined
  if (!m.dataset.base) m.dataset.base = m.content || DEFAULT
  const before = m.dataset.boot ? m.dataset.base : m.content
  delete m.dataset.boot
  m.content = color
  return () => { m.content = before }
}

/** The same phase on every screen and every page load (wall clock), so a loading bar carries on across a swap. */
export function animationPhase(periodMs: number, now = Date.now()): string {
  return `-${now % periodMs}ms`
}
