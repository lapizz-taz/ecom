import { useCallback } from 'react'
import { useLocation, useSearchParams } from 'react-router'

/** Keeps list filters / pagination in the URL so views are shareable. */
export function useUrlState<T extends Record<string, string>>(defaults: T) {
  const [params, setParams] = useSearchParams()
  const pageState = useLocation().state as unknown
  const state = Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => [key, params.get(key) ?? fallback]),
  ) as T

  const update = useCallback(
    // push: a new history entry (the phone's back then undoes this change) instead of replacing the current one.
    (patch: Partial<T>, opts: { resetPage?: boolean; push?: boolean; state?: unknown } = { resetPage: true }) => {
      setParams((prev) => {
        const next = new URLSearchParams(prev)
        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined || value === '' || value === defaults[key]) next.delete(key)
          else next.set(key, String(value))
        }
        if (opts.resetPage && !('page' in patch)) next.delete('page')
        return next
        // A replace keeps the entry's own state unless a new one is given.
      }, { replace: !opts.push, state: opts.state !== undefined || opts.push ? opts.state : pageState })
    },
    [setParams, defaults, pageState],
  )

  return [state, update] as const
}
