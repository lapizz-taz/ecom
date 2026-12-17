// Super Admin → Store health: the words for each signal the database gives (platform_store_health, SQL 43).
// Plain English, with the store's own numbers; no score, no guess.
import { formatDate, formatNumber } from '@/lib/format'
import type { StoreHealthLevel, StoreHealthOutcome, StoreHealthRow, StoreHealthSignal } from '@/services/platform'

export const LEVEL: Record<StoreHealthLevel, { label: string; variant: 'danger' | 'warning' | 'success' }> = {
  AT_RISK: { label: 'At risk', variant: 'danger' },
  WATCH: { label: 'Watch', variant: 'warning' },
  HEALTHY: { label: 'Healthy', variant: 'success' },
}

export const OUTCOMES: Array<{ value: StoreHealthOutcome; label: string }> = [
  { value: 'REACHED', label: 'Reached, all fine' },
  { value: 'WILL_UPGRADE', label: 'Will upgrade' },
  { value: 'NO_ANSWER', label: 'No answer' },
  { value: 'LEAVING', label: 'Leaving' },
  { value: 'OTHER', label: 'Other' },
]
export const outcomeLabel = (o: StoreHealthOutcome) => OUTCOMES.find((x) => x.value === o)?.label ?? o

const days = (n: number | null | undefined) => (n == null ? '' : `${formatNumber(n)} day${n === 1 ? '' : 's'}`)

/** One sentence per signal, from the store's own figures. */
export function signalText(s: StoreHealthSignal): string {
  switch (s.code) {
    case 'CANCELLING': return s.at ? `Cancelled the plan; it ends on ${formatDate(s.at)}` : 'Cancelled the plan'
    case 'PAST_DUE': return 'Plan payment is past due'
    case 'NO_ORDERS': return `No order in ${days(s.days)} (${formatNumber(s.count ?? 0)} orders before)`
    case 'NO_SIGN_IN': return s.days == null ? 'Nobody from the store has opened Fullfilio' : `Nobody signed in for ${days(s.days)}`
    case 'ORDERS_DROP': return `Orders down ${formatNumber(s.pct ?? 0)}%: ${formatNumber(s.count ?? 0)} in 30 days, ${formatNumber(s.before ?? 0)} the 30 days before`
    case 'NO_BOOKINGS': return `Stopped booking couriers ${days(s.days)} ago, ${formatNumber(s.count ?? 0)} orders since`
    case 'STORE_ERROR': return s.count === 1 ? 'Shopify or WooCommerce connection has an error' : `${formatNumber(s.count ?? 0)} store connections have errors`
    case 'SETUP': {
      const missing = [s.no_orders && 'no order yet', s.no_courier && 'no courier connected'].filter(Boolean).join(', ')
      return `Setup not finished after ${days(s.days)}: ${missing}`
    }
    case 'TRIAL_ENDING': return s.at ? `Trial ends on ${formatDate(s.at)}` : 'Trial ends soon'
    case 'ORDER_LIMIT': return (s.used ?? 0) >= (s.limit ?? 0)
      ? `Over the plan's orders: ${formatNumber(s.used ?? 0)} of ${formatNumber(s.limit ?? 0)} this month`
      : `${formatNumber(s.used ?? 0)} of ${formatNumber(s.limit ?? 0)} orders this month, on pace for ${formatNumber(s.pace ?? 0)}`
    case 'PRODUCT_LIMIT': return `${formatNumber(s.used ?? 0)} of ${formatNumber(s.limit ?? 0)} products on the plan`
    case 'STAFF_LIMIT': return `${formatNumber(s.used ?? 0)} of ${formatNumber(s.limit ?? 0)} staff on the plan`
    case 'GROWING': return `Orders up ${formatNumber(s.pct ?? 0)}%: ${formatNumber(s.count ?? 0)} in 30 days, ${formatNumber(s.before ?? 0)} before`
    default: return String((s as { code: string }).code)
  }
}

export const SIGNAL_TONE: Record<StoreHealthSignal['kind'], string> = {
  RISK: 'bg-red-500',
  WATCH: 'bg-amber-500',
  UPGRADE: 'bg-primary',
  GOOD: 'bg-emerald-500',
}

export type HealthTab = 'call' | 'upgrade' | 'all'

/** "Needs a call": at risk or watch, not resting after a call. Upgrade chances: near a limit, not resting. */
export function inTab(row: StoreHealthRow, tab: HealthTab): boolean {
  if (tab === 'all') return true
  if (row.snoozed) return false
  if (tab === 'upgrade') return row.upgrade
  return row.level !== 'HEALTHY'
}

const RANK: Record<StoreHealthLevel, number> = { AT_RISK: 0, WATCH: 1, HEALTHY: 2 }
/** Most urgent first: level, then the number of leaving signals, then the most orders (the most to lose). */
export function sortRows(rows: StoreHealthRow[]): StoreHealthRow[] {
  const risks = (r: StoreHealthRow) => r.signals.filter((s) => s.kind === 'RISK').length
  return [...rows].sort((a, b) => RANK[a.level] - RANK[b.level] || risks(b) - risks(a) || b.orders_prev_30d + b.orders_30d - (a.orders_prev_30d + a.orders_30d) || a.number - b.number)
}

/** WhatsApp link for a Bangladeshi mobile number; null when it does not look like one. */
export function whatsappLink(phone: string | null): string | null {
  const d = (phone ?? '').replace(/\D/g, '')
  const local = d.startsWith('880') ? d.slice(3) : d.startsWith('0') ? d.slice(1) : d
  return /^1[3-9]\d{8}$/.test(local) ? `https://wa.me/880${local}` : null
}
