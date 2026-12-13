import { useQuery } from '@tanstack/react-query'
import { Bike } from 'lucide-react'
import { Link } from 'react-router'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { VEHICLES } from '@/features/own-delivery/labels'
import { OD, OdPage, useOwnDelivery } from '@/features/own-delivery/od-page'
import { runs } from '@/services/own-delivery'
import { formatMoney } from '@/lib/format'

/** Today's runs: one card per rider with parcels, outcomes so far, cash and returns with them. */
export default function OwnRunsPage() {
  const active = !!useOwnDelivery().data?.active
  const data = useQuery({ queryKey: ['own-delivery', 'runs'], queryFn: () => runs(), enabled: active, refetchInterval: 30_000 })
  return (
    <OdPage title="Runs">
      {data.isLoading ? <LoadingState /> : data.error ? <ErrorState error={data.error} onRetry={() => void data.refetch()} />
        : !data.data?.length ? <EmptyState icon={<Bike />} title="No runs today" description="Give parcels to riders on the Dispatch page." />
        : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {data.data.map((r) => {
              const over = Number(r.cash_limit ?? 0) > 0 && r.cash_with_rider != null && Number(r.cash_with_rider) >= Number(r.cash_limit)
              return (
                <Card key={r.rider_id} className="gap-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium">{r.name}</p>
                      <p className="text-xs text-muted-foreground">{VEHICLES[r.vehicle]}{r.phone ? ` · ${r.phone}` : ''}</p>
                    </div>
                    {r.run_open ? <Badge variant="info">On a run</Badge> : <Badge variant="neutral">No run</Badge>}
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-center">
                    <div><dt className="text-xs text-muted-foreground">Out</dt><dd className="text-lg tabular-nums">{r.out}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Delivered</dt><dd className="text-lg tabular-nums">{r.outcomes.delivered + r.outcomes.partial}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Failed</dt><dd className="text-lg tabular-nums">{r.outcomes.failed + r.outcomes.on_hold}</dd></div>
                  </dl>
                  <div className="flex items-center justify-between border-t pt-2 text-sm">
                    <Link to={`${OD}/parcels?rider=${r.rider_id}`} className="text-brand hover:underline">{r.assigned} waiting · {r.returns_with_rider} returns</Link>
                    {r.cash_with_rider != null && <span className={over ? 'font-medium text-red-700' : 'font-mono'}>{formatMoney(r.cash_with_rider)}{over ? ' · over limit' : ''}</span>}
                  </div>
                </Card>
              )
            })}
          </div>
        )}
    </OdPage>
  )
}
