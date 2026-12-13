import { ChevronRight, Clock, MapPin } from 'lucide-react'
import { Link } from 'react-router'
import { cn } from '@/lib/utils'
import type { RiderParcel } from '@/services/own-delivery'
import { useRiderText } from './i18n'

const TONE: Partial<Record<RiderParcel['status'], string>> = {
  OUT_FOR_DELIVERY: 'bg-blue-50 text-blue-800',
  DELIVERED: 'bg-emerald-50 text-emerald-800',
  PARTIALLY_DELIVERED: 'bg-emerald-50 text-emerald-800',
  FAILED: 'bg-amber-50 text-amber-900',
  ON_HOLD: 'bg-amber-50 text-amber-900',
  RETURNING: 'bg-muted text-muted-foreground',
}

/** One parcel in the rider's list: who, where, what to collect, and whether the office still has to approve. */
export function RiderParcelCard({ p, queued }: { p: RiderParcel; queued?: boolean }) {
  const { t, fill, money, digits } = useRiderText()
  const waiting = p.approval?.status === 'PENDING'
  return (
    <Link to={`/rider/parcel/${p.shipment_id}`} className="flex items-center gap-3 rounded-lg border bg-background px-4 py-3 active:bg-muted">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">{p.customer_name}</span>
          <span className={cn('shrink-0 rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium', TONE[p.status] ?? 'bg-muted text-muted-foreground')}>{t.status[p.status]}</span>
        </div>
        <p className="flex items-center gap-1 truncate text-sm text-muted-foreground"><MapPin className="size-3.5 shrink-0" /><span className="truncate">{[p.address, p.area, p.district].filter(Boolean).join(', ')}</span></p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-medium tabular-nums">{p.collect > 0 ? fill(t.collect, { amount: money(p.collect) }) : t.nothingToCollect}</span>
          <span className="font-mono text-xs text-muted-foreground">{p.order_number}</span>
          {waiting && <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700"><Clock className="size-3.5" />{t.waitingApproval}</span>}
          {queued && <span className="text-xs font-medium text-amber-700">{fill(t.waitingToSend, { n: digits(1) })}</span>}
        </div>
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}
