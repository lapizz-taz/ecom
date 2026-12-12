import { PackageOpen } from 'lucide-react'
import { Spinner } from '@/components/common/states'
import { useRiderText } from '@/features/rider/i18n'
import { useRiderQueue } from '@/features/rider/offline-queue'
import { RiderParcelCard } from '@/features/rider/parcel-card'
import { useRiderDay } from '@/layouts/rider-layout'

/** The rider's day: how many are out, the cash they hold, and every parcel given to them. */
export default function RiderToday() {
  const { t, money, digits } = useRiderText()
  const day = useRiderDay()
  const queue = useRiderQueue()
  if (day.isLoading) return <p className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground"><Spinner /> {t.loading}</p>
  const d = day.data
  if (!d) return null
  const queued = new Set(queue.items.map((i) => i.shipment_id))
  const figures: Array<[string, string]> = [
    [t.out, digits(d.counts.out)],
    [t.deliveredToday, digits(d.counts.delivered_today)],
    [t.cashWithYou, `৳${money(d.cash_with_you)}`],
  ]
  if (d.earnings_today != null) figures.push([t.earningsToday, `৳${money(d.earnings_today)}`])

  return (
    <div className="space-y-4 px-4 py-4">
      <div className={`grid divide-x rounded-lg border bg-background ${figures.length === 4 ? 'grid-cols-4' : 'grid-cols-3'}`}>
        {figures.map(([label, value]) => (
          <div key={label} className="min-w-0 px-2 py-3 text-center">
            <p className="truncate text-lg font-medium tabular-nums">{value}</p>
            <p className="text-[11px] leading-tight text-muted-foreground">{label}</p>
          </div>
        ))}
      </div>

      {d.parcels.length === 0 ? (
        <div className="py-16 text-center">
          <PackageOpen className="mx-auto mb-3 size-7 text-muted-foreground" />
          <p className="font-medium">{t.noParcels}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t.noParcelsText}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {d.parcels.map((p) => <li key={p.shipment_id}><RiderParcelCard p={p} queued={queued.has(p.shipment_id)} /></li>)}
        </ul>
      )}
    </div>
  )
}
