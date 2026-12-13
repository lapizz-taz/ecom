import type { RiderParcel } from '@/services/own-delivery'

export type RiderFilter = 'all' | 'todo' | 'waiting' | 'done' | 'returns'

const FINISHED: RiderParcel['status'][] = ['DELIVERED', 'PARTIALLY_DELIVERED', 'FAILED', 'ON_HOLD', 'RETURNING', 'RETURNED', 'CANCELLED']

export const isWaiting = (p: RiderParcel) => p.approval?.status === 'PENDING'
/** Still to be taken to the door today. */
export const isToDo = (p: RiderParcel) => p.status === 'OUT_FOR_DELIVERY' && !isWaiting(p)
export const isFinished = (p: RiderParcel) => FINISHED.includes(p.status)

export function inFilter(p: RiderParcel, f: RiderFilter): boolean {
  switch (f) {
    case 'todo': return isToDo(p)
    case 'waiting': return isWaiting(p)
    case 'done': return isFinished(p) && p.status !== 'RETURNING'
    case 'returns': return p.status === 'RETURNING'
    default: return true
  }
}

/** The tint for a parcel's status: blue to deliver, green done, amber waiting or not delivered, grey going back. */
export function toneOf(p: RiderParcel): 'go' | 'ok' | 'warn' | 'muted' {
  if (isWaiting(p) || p.status === 'FAILED' || p.status === 'ON_HOLD') return 'warn'
  if (p.status === 'DELIVERED' || p.status === 'PARTIALLY_DELIVERED') return 'ok'
  if (p.status === 'OUT_FOR_DELIVERY') return 'go'
  return 'muted'
}

export const TONE_CLASS: Record<ReturnType<typeof toneOf>, string> = {
  go: 'bg-blue-50 text-blue-700',
  ok: 'bg-emerald-50 text-emerald-700',
  warn: 'bg-amber-50 text-amber-800',
  muted: 'bg-muted text-muted-foreground',
}
