import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { ErrorState, LoadingState } from '@/components/common/states'
import { Card, CardContent } from '@/components/ui/card'
import { useAuth } from '@/features/auth/auth-context'
import { OwnDeliveryHowItWorks } from '@/features/own-delivery/how-it-works'
import { OD, OdPage, useOwnDelivery } from '@/features/own-delivery/od-page'
import { formatMoney, toNumber } from '@/lib/format'
import { overview, runs } from '@/services/own-delivery'

/** Own Delivery today: what waits to go out, what is out, what came of it, and the cash in the field. */
export default function OwnDeliveryOverviewPage() {
  const { can } = useAuth()
  const active = !!useOwnDelivery().data?.active
  const data = useQuery({ queryKey: ['own-delivery', 'overview'], queryFn: () => overview(), enabled: active, refetchInterval: 30_000 })
  const riders = useQuery({ queryKey: ['own-delivery', 'runs'], queryFn: () => runs(), enabled: active, refetchInterval: 30_000 })
  const o = data.data
  return (
    <OdPage title="Own Delivery">
      {data.isLoading ? <LoadingState /> : data.error ? <ErrorState error={data.error} onRetry={() => void data.refetch()} /> : o && (
        <div className="space-y-4">
          <OwnDeliveryHowItWorks />
          <StatGroup>
            <StatCard label="To dispatch" value={o.to_dispatch} hint={o.unassigned ? `${o.unassigned} without a rider` : 'All have a rider'} to={`${OD}/dispatch`} />
            <StatCard label="Out for delivery" value={o.out_for_delivery} to={`${OD}/parcels?stage=OUT_FOR_DELIVERY`} />
            <StatCard label="Delivered today" value={o.delivered + o.partial} hint={o.partial ? `${o.partial} partly` : undefined} to={`${OD}/parcels?stage=DELIVERED`} />
            <StatCard label="Failed or on hold" value={o.failed + o.on_hold} hint={o.due_today ? `${o.due_today} due again today` : undefined} to={`${OD}/parcels?stage=FAILED`} />
            <StatCard label="RTS" value={o.rts} hint="Coming back" to={`${OD}/returns`} />
            <StatCard label="Approvals waiting" value={o.approvals} to={`${OD}/approvals`} tone={o.approvals ? 'warning' : undefined} />
          </StatGroup>
          {can('own_delivery.cash') && o.cash_with_riders !== undefined && (
            <StatGroup>
              <StatCard label="Cash in the field" value={formatMoney(o.cash_with_riders)} hint="All riders' balances" to={`${OD}/cash`} />
              <StatCard label="Expected from parcels out" value={formatMoney(o.expected_out ?? 0)} />
              <StatCard label="Collected today" value={formatMoney(o.collected_today)} />
              <StatCard label="Handed over today" value={formatMoney(o.handed_over_today)} />
              <StatCard label="Short or over today" value={formatMoney(o.short_or_over_today, { signed: true })}
                tone={toNumber(o.short_or_over_today) < 0 ? 'negative' : undefined} />
            </StatGroup>
          )}
          <Card><CardContent>
            <div className="flex items-baseline justify-between pt-1">
              <h2 className="text-sm font-medium">Riders today</h2>
              <Link to={`${OD}/runs`} className="text-[13px] text-brand hover:underline">All runs</Link>
            </div>
            {riders.data?.length ? (
              <ul className="mt-2 divide-y">
                {riders.data.map((r) => (
                  <li key={r.rider_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
                    <span className="min-w-0 flex-1 font-medium">{r.name}</span>
                    <span className="text-muted-foreground tabular-nums">{r.out} out · {r.outcomes.delivered + r.outcomes.partial} delivered · {r.returns_with_rider} returns</span>
                    {r.cash_with_rider != null && <span className="font-mono tabular-nums">{formatMoney(r.cash_with_rider)}</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="py-3 text-[13px] text-muted-foreground">No riders yet. Add them on the Riders page.</p>}
          </CardContent></Card>
        </div>
      )}
    </OdPage>
  )
}
