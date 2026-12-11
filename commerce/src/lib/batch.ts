/**
 * Collects calls for a short window and hands them over in one go. Realtime sends one event per
 * changed row, so a bulk approval or a courier status sync of 200 orders would otherwise refetch
 * every open order list 200 times and pop 200 toasts. The first call starts the window; later
 * calls join it; `flush` gets everything collected, in order.
 */
export function batcher<T>(flush: (items: T[]) => void, windowMs = 600) {
  let items: T[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  const run = () => {
    timer = null
    const batch = items
    items = []
    if (batch.length) flush(batch)
  }
  return {
    push(item: T) {
      items.push(item)
      timer ??= setTimeout(run, windowMs)
    },
    /** Drop anything pending (on unmount). */
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
      items = []
    },
  }
}

/**
 * Refreshes a page's data after live changes, at most once every `gapMs` (error #16103, 11 Dec 2026). A courier status
 * sync updates orders one by one for a minute or more; with a 600 ms window every open admin tab re-read its order lists,
 * counts and the dashboard about twice a second the whole time, and on the small database those reads piled up until
 * every request timed out. Now the first change refreshes soon (`firstMs`), later ones at most once per `gapMs`, and a
 * hidden tab refreshes once when it is shown again.
 */
export function refresher(flush: () => void, opts: { firstMs?: number; gapMs?: number; hidden?: () => boolean; onShow?: (fn: () => void) => () => void } = {}) {
  const firstMs = opts.firstMs ?? 600
  const gapMs = opts.gapMs ?? 15_000
  const hidden = opts.hidden ?? (() => typeof document !== 'undefined' && document.visibilityState === 'hidden')
  const onShow = opts.onShow ?? ((fn: () => void) => {
    if (typeof document === 'undefined') return () => undefined
    const listen = () => { if (document.visibilityState === 'visible') fn() }
    document.addEventListener('visibilitychange', listen)
    return () => document.removeEventListener('visibilitychange', listen)
  })
  let last = -Infinity
  let timer: ReturnType<typeof setTimeout> | null = null
  let waiting = false
  const run = () => {
    timer = null
    if (hidden()) { waiting = true; return }
    waiting = false
    last = Date.now()
    flush()
  }
  const stopShow = onShow(() => { if (waiting && !timer) timer = setTimeout(run, firstMs) })
  return {
    push() {
      if (timer) return
      timer = setTimeout(run, Math.max(firstMs, last + gapMs - Date.now()))
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
      waiting = false
      stopShow()
    },
  }
}
