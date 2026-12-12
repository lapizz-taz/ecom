import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { useState } from 'react'
import { type Column, DataTable } from '@/components/common/data-table'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { Money } from '@/components/common/money'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useAuth } from '@/features/auth/auth-context'
import { OdPage, useOwnDelivery } from '@/features/own-delivery/od-page'
import { downloadCsv } from '@/lib/csv'
import { type DateRange, rangeFor } from '@/lib/dates'
import { formatMoney, formatShortDate } from '@/lib/format'
import { report, type ReportRider } from '@/services/own-delivery'

const pct = (v: number | null) => (v == null ? '—' : `${v}%`)

/** Per rider, per zone and per day: how deliveries went and where the cash went. */
export default function OwnReportsPage() {
  const { can } = useAuth()
  const active = !!useOwnDelivery().data?.active
  const [range, setRange] = useState<DateRange>(rangeFor('30d'))
  const data = useQuery({ queryKey: ['own-delivery', 'report', range], queryFn: () => report(range.from, range.to), enabled: active })
  const money = can('own_delivery.cash')
  const columns: Column<ReportRider>[] = [
    { key: 'name', header: 'Rider', primary: true, cell: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'assigned', header: 'Assigned', align: 'right', cell: (r) => r.assigned },
    { key: 'delivered', header: 'Delivered', align: 'right', cell: (r) => r.delivered },
    { key: 'partial', header: 'Partial', align: 'right', cell: (r) => r.partial },
    { key: 'returned', header: 'Returned', align: 'right', cell: (r) => r.returned },
    { key: 'success', header: 'Success', align: 'right', cell: (r) => pct(r.success_rate) },
    { key: 'attempts', header: 'Avg attempts', align: 'right', hideOnMobile: true, cell: (r) => r.average_attempts ?? '—' },
    ...(money ? [
      { key: 'collected', header: 'Collected', align: 'right' as const, cell: (r: ReportRider) => <Money value={r.collected} /> },
      { key: 'short', header: 'Shortages', align: 'right' as const, cell: (r: ReportRider) => <Money value={r.shortages} muted /> },
      { key: 'fees', header: 'Fees earned', align: 'right' as const, hideOnMobile: true, cell: (r: ReportRider) => <Money value={r.fees} muted /> },
    ] : []),
  ]
  const exportCsv = () => downloadCsv(`own-delivery-${range.from}-${range.to}.csv`, data.data?.riders ?? [], [
    { header: 'Rider', value: (r) => r.name }, { header: 'Assigned', value: (r) => r.assigned }, { header: 'Delivered', value: (r) => r.delivered },
    { header: 'Partial', value: (r) => r.partial }, { header: 'Failed attempts', value: (r) => r.failed }, { header: 'Returned', value: (r) => r.returned },
    { header: 'Success %', value: (r) => r.success_rate }, { header: 'Average attempts', value: (r) => r.average_attempts },
    ...(money ? [{ header: 'Collected', value: (r: ReportRider) => r.collected }, { header: 'Shortages', value: (r: ReportRider) => r.shortages }, { header: 'Fees earned', value: (r: ReportRider) => r.fees }] : []),
  ])
  return (
    <OdPage title="Reports" actions={<>
      <DateRangeFilter value={range} onChange={setRange} align="end" />
      {can('reports.export') && <Button size="sm" variant="outline" onClick={exportCsv} disabled={!data.data}><Download /> CSV</Button>}
    </>}>
      <DataTable columns={columns} rows={data.data?.riders} rowKey={(r) => r.rider_id} loading={data.isLoading} error={data.error} onRetry={() => void data.refetch()} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardContent>
          <h2 className="pt-1 text-sm font-medium">Success by zone</h2>
          <ul className="mt-2 divide-y text-sm">
            {(data.data?.zones ?? []).map((z) => (
              <li key={z.zone_id ?? 'none'} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1">{z.zone}</span>
                <span className="text-muted-foreground tabular-nums">{z.delivered} of {z.finished}</span>
                <span className="w-14 text-right tabular-nums">{pct(z.success_rate)}</span>
              </li>
            ))}
            {!data.data?.zones.length && <li className="py-2 text-muted-foreground">No finished deliveries in this period.</li>}
          </ul>
        </CardContent></Card>
        {money && (
          <Card><CardContent>
            <h2 className="pt-1 text-sm font-medium">Daily COD</h2>
            <ul className="mt-2 divide-y text-sm">
              {(data.data?.days ?? []).filter((d) => Number(d.collected) || Number(d.handed_over)).reverse().map((d) => (
                <li key={d.day} className="grid grid-cols-4 gap-2 py-2 tabular-nums">
                  <span>{formatShortDate(d.day)}</span>
                  <span className="text-right">{formatMoney(d.collected)}</span>
                  <span className="text-right">{formatMoney(d.handed_over)}</span>
                  <span className={Number(d.short_or_over) < 0 ? 'text-right text-red-700' : 'text-right text-muted-foreground'}>{formatMoney(d.short_or_over, { signed: true })}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">Collected · handed over · short or over</p>
          </CardContent></Card>
        )}
      </div>
    </OdPage>
  )
}
