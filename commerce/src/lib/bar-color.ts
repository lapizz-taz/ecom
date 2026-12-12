/**
 * The phone's status and navigation bars (meta theme-color). index.html starts with the logo's blue (stores and the
 * website keep it). The admin gives them its top bar's colour for the theme (white in light, near-black in dark: the
 * owner, 12 Dec 2026, "for dark it will be dark, for white it will be white"), and full-screen pages above it (the
 * loading screen, the sign-in pages) their own background while they are shown, newest on top.
 */
const DEFAULT = '#2142e7'
const meta = () => (typeof document === 'undefined' ? null : document.querySelector<HTMLMetaElement>('meta[name="theme-color"]'))

let base: string | null = null
let next = 0
const layers: Array<{ id: number; color: string }> = []

function apply(): void {
  const m = meta()
  if (!m) return
  if (!m.dataset.base) m.dataset.base = m.content || DEFAULT
  m.content = layers.length ? layers[layers.length - 1].color : (base ?? m.dataset.base ?? DEFAULT)
}

/** The colour of the pages underneath (the admin's top bar for its theme); null gives back the page's own. */
export function setBarBase(color: string | null): void {
  base = color
  apply()
}

/** A full-screen page shown above: its colour while it is there (the function it returns takes it away). */
export function setBarColor(color: string): () => void {
  const layer = { id: ++next, color }
  layers.push(layer)
  apply()
  return () => {
    const i = layers.findIndex((l) => l.id === layer.id)
    if (i >= 0) layers.splice(i, 1)
    apply()
  }
}

/** The admin's colours for the bars: the top bar's background, and the loading screen's. */
export const ADMIN_BARS = { light: '#ffffff', dark: '#11100f' }
export const LOADER_BARS = { light: '#f4f3f0', dark: '#0c0b0a' }

/** The same phase on every screen and every page load (wall clock), so a loading bar carries on across a swap. */
export function animationPhase(periodMs: number, now = Date.now()): string {
  return `-${now % periodMs}ms`
}
