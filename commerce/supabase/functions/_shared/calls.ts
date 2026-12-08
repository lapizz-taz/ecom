// How many outgoing requests the current server call has made. Cloudflare stops a call after a fixed number of them
// (50 on Workers Free), so long work (an answer with many product photos) is cut into calls that each stay under it.
// The Worker counts them (worker/index.ts); where nobody counts, the answer is 0 and fixed batch sizes apply.
let counter: (() => number) | null = null

export const setCallCounter = (fn: (() => number) | null): void => { counter = fn }

/** Outgoing requests made so far in this server call (0 where they are not counted). */
export const callsMade = (): number => {
  try {
    return counter?.() ?? 0
  } catch {
    return 0
  }
}
