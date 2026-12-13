import { Check, Clock, MapPin, Phone, RotateCcw, Truck } from 'lucide-react'
import { Link } from 'react-router'
import { cn } from '@/lib/utils'
import type { RiderParcel } from '@/services/own-delivery'
import { useRiderText } from './i18n'
import { isWaiting, TONE_CLASS, toneOf } from './status'

/** One parcel in the rider's list: who and where, what to collect, and a call button that works from the list. */
export function RiderParcelCard({ p, queued, onCall }: { p: RiderParcel; queued?: boolean; onCall?: () => void }) {
  const { t, fill, money, digits } = useRiderText()
  const tone = toneOf(p)
  const waiting = isWaiting(p)
  const icon = waiting || tone === 'warn' ? <Clock /> : tone === 'ok' ? <Check /> : tone === 'go' ? <Truck /> : <RotateCcw />
  return (
    <div className="flex items-stretch overflow-hidden rounded-2xl border bg-card">
      <Link to={`/rider/parcel/${p.shipment_id}`} className="flex min-w-0 flex-1 gap-3 p-3.5 active:bg-muted/60">
        <span className={cn('mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full [&_svg]:size-[18px]', TONE_CLASS[tone])}>{icon}</span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[15px] font-medium">{p.customer_name}</span>
            <span className="shrink-0 text-[15px] font-semibold tabular-nums">{p.collect > 0 ? `৳${money(p.collect)}` : ''}</span>
          </div>
          <p className="flex items-center gap-1 text-[13px] text-muted-foreground"><MapPin className="size-3.5 shrink-0" /><span className="truncate">{[p.address, p.area, p.district].filter(Boolean).join(', ')}</span></p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className={cn('rounded-md px-1.5 py-0.5 font-medium', TONE_CLASS[tone])}>{waiting ? t.waitingApproval : t.status[p.status]}</span>
            <span className="font-mono text-muted-foreground">{p.order_number}</span>
            {p.collect <= 0 && <span className="text-muted-foreground">{t.nothingToCollect}</span>}
            {queued && <span className="font-medium text-amber-700">{fill(t.waitingToSend, { n: digits(1) })}</span>}
          </div>
        </div>
      </Link>
      {p.status === 'OUT_FOR_DELIVERY' && (
        <a href={`tel:${p.phone}`} onClick={onCall} aria-label={`${t.call} ${p.customer_name}`}
          className="flex w-14 shrink-0 items-center justify-center border-l text-primary active:bg-muted/60">
          <Phone className="size-5" />
        </a>
      )}
    </div>
  )
}
