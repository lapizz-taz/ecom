import { describe, expect, it } from 'vitest'
import { loaderHandoff, pickLoaderLabel } from './signing-in'

describe('one loading screen with the same words (26 Dec 2026)', () => {
  it("the page's own words when nobody is signing in", () => {
    expect(pickLoaderLabel('Loading the Super Admin…', null, false)).toBe('Loading the Super Admin…')
  })
  it('"Signing in…" while this tab is signing in', () => {
    expect(pickLoaderLabel('Loading the Super Admin…', null, true)).toBe('Signing in…')
    expect(pickLoaderLabel('Loading your workspace…', undefined, true)).toBe('Signing in…')
  })
  it('the words handed on by the admin win (platform staff sent to the Super Admin)', () => {
    expect(pickLoaderLabel('Loading the Super Admin…', loaderHandoff('Loading your workspace…'), false)).toBe('Loading your workspace…')
    expect(pickLoaderLabel('Loading the Super Admin…', loaderHandoff('Signing in…'), false)).toBe('Signing in…')
  })
  it('anything else in the router state is ignored', () => {
    expect(pickLoaderLabel('Loading the Super Admin…', { loader: '<b>Hacked</b>' }, false)).toBe('Loading the Super Admin…')
    expect(pickLoaderLabel('Loading the Super Admin…', { loader: 42 }, false)).toBe('Loading the Super Admin…')
    expect(pickLoaderLabel('Loading the Super Admin…', 'Signing in…', false)).toBe('Loading the Super Admin…')
  })
})
