import { afterEach, describe, expect, it } from 'vitest'
import { ADMIN_BARS, LOADER_BARS, setBarBase, setBarColor } from './bar-color'

// The phone's bars (meta theme-color), on a stand-in page: the owner, 12 Dec 2026, "for dark it will be dark, for white
// it will be white" (a dark phone showed white bars over the loading screen, and the admin had the logo's blue).
const meta = { content: '#2142e7', dataset: {} as Record<string, string> }
;(globalThis as { document?: unknown }).document = { querySelector: () => meta }

describe('the bars follow the page', () => {
  afterEach(() => setBarBase(null))

  it('the admin gives them its top bar colour for the theme, and hands back the blue when it leaves', () => {
    setBarBase(ADMIN_BARS.dark)
    expect(meta.content).toBe('#11100f')
    setBarBase(ADMIN_BARS.light)
    expect(meta.content).toBe('#ffffff')
    setBarBase(null)
    expect(meta.content).toBe('#2142e7')
  })

  it('a loading screen above it has its own colour while shown, in either order of mounting', () => {
    const off = setBarColor(LOADER_BARS.dark)
    setBarBase(ADMIN_BARS.dark)
    expect(meta.content).toBe('#0c0b0a')
    off()
    expect(meta.content).toBe('#11100f')
  })

  it('two pages above: taking away the lower one keeps the upper one', () => {
    const lower = setBarColor('#f7f4ee')
    const upper = setBarColor('#f4f3f0')
    lower()
    expect(meta.content).toBe('#f4f3f0')
    upper()
    expect(meta.content).toBe('#2142e7')
  })
})
