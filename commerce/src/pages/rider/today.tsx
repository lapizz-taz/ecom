import { CheckCircle2, ChevronRight, MapPin, Navigation, PackageOpen, Phone } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Spinner } from '@/components/common/states'
import { useRiderText } from '@/features/rider/i18n'
import { enqueue, newEventKey, useRiderQueue } from '@/features/rider/offline-queue'
import { RiderParcelCard } from '@/features/rider/parcel-card'
import { inFilter, isFinished, isToDo, isWaiting, type RiderFilter } from '@/features/rider/status'
import { useRiderDay } from '@/layouts/rider-layout'
import { cn } from '@/lib/utils'
import type { RiderParcel } from '@/services/own-delivery'

const mapUrl = (p: RiderParcel) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([p.address, p.area, p.district].filter(Boolean).join(', '))}`
const logCall = (p: RiderParcel) => void enqueue({ event_key: newEventKey(), kind: 'call', shipment_id: p.shipment_id, order_number: p.order_number, created_at: Date.now() })

/** The rider's day: progress and cash at the top, the next door to go to, then every parcel with filters. */
export default function RiderToday() {
  const { t, fill, money, digits } = useRiderText()
  const day = useRiderDay()
  const queue = useRiderQueue()
  const [filter, setFilter] = useState<RiderFilter>('all')
  if (day.isLoading) return <p className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Spinner /> {t.loading}</p>
  const d = day.data
  if (!d) return null

  const queued = new Set(queue.items.map((i) => i.shipment_id))
  const parcels = d.parcels
  const total = parcels.length
  const finished = parcels.filter(isFinished).length
  const next = parcels.find((p) => isToDo(p) && !queued.has(p.shipment_id))
  const filters: Array<[RiderFilter, string, number]> = [
    ['all', t.filterAll, total],
    ['todo', t.filterToDo, parcels.filter(isToDo).length],
    ['waiting', t.filterWaiting, parcels.filter(isWaiting).length],
    ['done', t.filterDone, parcels.filter((p) => inFilter(p, 'done')).length],
    ['returns', t.filterReturns, parcels.filter((p) => inFilter(p, 'returns')).length],
  ]
  const shown = parcels.filter((p) => inFilter(p, filter))
  const pct = total ? Math.round((finished / total) * 100) : 0

  return (
    <div className="space-y-5 px-4 py-4">
      {/* The run: how far along today is, and the cash being carried. */}
      <section className="rounded-3xl bg-primary p-5 text-primary-foreground">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[13px] opacity-80">{t.run}</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums">{digits(finished)}<span className="text-lg font-normal opacity-70">/{digits(total)}</span></p>
            <p className="text-[13px] opacity-80">{fill(t.doneOf, { done: digits(finished), total: digits(total) })}</p>
          </div>
          <Link to="/rider/cash" className="min-w-0 rounded-2xl bg-primary-foreground/12 px-3.5 py-2.5 text-right">
            <p className="text-[12px] opacity-80">{t.cashWithYou}</p>
            <p className="text-xl font-semibold tabular-nums">৳{money(d.cash_with_you)}</p>
            {d.earnings_today != null && <p className="text-[11px] opacity-80">{t.earningsToday} ৳{money(d.earnings_today)}</p>}
          </Link>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-primary-foreground/20" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-primary-foreground transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
      </section>

      {/* The next door: everything needed on the street, without opening the parcel. */}
      {next ? (
        <section className="rounded-3xl border bg-card p-4">
          <p className="text-[12px] font-medium text-primary">{t.nextStop}</p>
          <Link to={`/rider/parcel/${next.shipment_id}`} className="mt-1 flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-semibold">{next.customer_name}</p>
              <p className="mt-0.5 flex items-start gap-1 text-[13px] text-muted-foreground"><MapPin className="mt-0.5 size-3.5 shrink-0" /><span className="line-clamp-2">{[next.address, next.area, next.district].filter(Boolean).join(', ')}</span></p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[11px] text-muted-foreground">{t.toCollect}</p>
              <p className="text-xl font-semibold tabular-nums">৳{money(next.collect)}</p>
            </div>
          </Link>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <a href={`tel:${next.phone}`} onClick={() => logCall(next)} className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-muted text-sm font-medium"><Phone className="size-4" /> {t.call}</a>
            <a href={mapUrl(next)} target="_blank" rel="noreferrer" className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-muted text-sm font-medium"><Navigation className="size-4" /> {t.map}</a>
            <Link to={`/rider/parcel/${next.shipment_id}`} className="flex h-12 items-center justify-center gap-1 rounded-2xl bg-primary text-sm font-medium text-primary-foreground">{t.open} <ChevronRight className="size-4" /></Link>
          </div>
        </section>
      ) : total > 0 && (
        <section className="flex items-center gap-3 rounded-3xl border bg-card p-4">
          <span className="flex size-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-700"><CheckCircle2 className="size-5" /></span>
          <p className="text-sm font-medium">{t.allDone}</p>
        </section>
      )}

      {total === 0 ? (
        <div className="py-16 text-center">
          <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground"><PackageOpen className="size-6" /></span>
          <p className="font-semibold">{t.noParcels}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t.noParcelsText}</p>
        </div>
      ) : (
        <section className="space-y-3">
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
            {filters.map(([f, label, n]) => (
              <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
                className={cn('inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium transition-colors',
                  filter === f ? 'border-foreground bg-foreground text-background' : 'bg-card text-muted-foreground')}>
                {label}
                <span className={cn('tabular-nums', filter === f ? 'opacity-70' : 'opacity-60')}>{digits(n)}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="rounded-2xl border border-dashed py-10 text-center text-sm text-muted-foreground">{t.emptyFilter}</p>
          ) : (
            <ul className="space-y-2.5">
              {shown.map((p) => <li key={p.shipment_id}><RiderParcelCard p={p} queued={queued.has(p.shipment_id)} onCall={() => logCall(p)} /></li>)}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
