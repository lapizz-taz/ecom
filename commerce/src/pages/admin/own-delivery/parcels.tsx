import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Package } from 'lucide-react'
import { type Column, DataTable } from '@/components/common/data-table'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { Money } from '@/components/common/money'
import { Pagination } from '@/components/common/pagination'
import { SearchInput } from '@/components/common/search-input'
import { EmptyState } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PARCEL_STATUS, STAGES } from '@/features/own-delivery/labels'
import { OD, OdPage, useOwnDelivery } from '@/features/own-delivery/od-page'
import { useUrlState } from '@/hooks/use-url-state'
import { timeAgo } from '@/lib/format'
import { cn } from '@/lib/utils'
import { type OwnParcel, ownParcels, riders } from '@/services/own-delivery'
import { listDeliveryZones } from '@/services/settings'

const PAGE = 50

/** Every Own Delivery parcel with its stage, rider and zone; search by order number, tracking code or phone. */
export default function OwnParcelsPage() {
  const active = !!useOwnDelivery().data?.active
  const [state, update] = useUrlState({ stage: '', rider: '', zone: '', from: '', to: '', q: '', page: '1' })
  const page = Number(state.page) || 1
  const list = useQuery({
    queryKey: ['own-delivery', 'parcels', state],
    placeholderData: keepPreviousData,
    enabled: active,
    queryFn: () => ownParcels({
      stage: state.stage || undefined, rider_id: state.rider || undefined, zone_id: state.zone || undefined,
      from: state.from || undefined, to: state.to || undefined, q: state.q || undefined, limit: PAGE, offset: (page - 1) * PAGE,
    }),
  })
  const people = useQuery({ queryKey: ['own-delivery', 'riders'], queryFn: riders, enabled: active })
  const zones = useQuery({ queryKey: ['delivery-zones'], queryFn: listDeliveryZones, enabled: active })

  const columns: Column<OwnParcel>[] = [
    { key: 'code', header: 'Parcel', primary: true, cell: (p) => <span><span className="font-mono font-medium">{p.tracking_code}</span><span className="block text-xs text-muted-foreground">Order {p.order_number}</span></span> },
    { key: 'customer', header: 'Customer', cell: (p) => <span>{p.customer_name}<span className="block font-mono text-xs text-muted-foreground">{p.phone}</span></span> },
    { key: 'area', header: 'Area', cell: (p) => <span>{[p.area, p.district].filter(Boolean).join(', ') || '—'}{p.zone && <span className="block text-xs text-muted-foreground">{p.zone}</span>}</span> },
    { key: 'rider', header: 'Rider', cell: (p) => p.rider ?? <span className="text-muted-foreground">No rider</span> },
    { key: 'status', header: 'Status', cell: (p) => <span className="space-y-0.5"><StatusBadge value={p.status} map={PARCEL_STATUS} />{p.pending_approval_id && <span className="block text-xs text-amber-700">Waiting for approval</span>}</span> },
    { key: 'collect', header: 'Collect', align: 'right', cell: (p) => <Money value={Math.max(0, Number(p.collect_amount) - Number(p.collected_amount))} /> },
    { key: 'attempts', header: 'Attempts', align: 'right', hideOnMobile: true, cell: (p) => <span className="tabular-nums">{p.attempt_count}/{p.max_attempts}</span> },
    { key: 'updated', header: 'Updated', hideOnMobile: true, cell: (p) => <span className="text-muted-foreground">{timeAgo(p.updated_at)}</span> },
  ]

  return (
    <OdPage title="Parcels">
      <div className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1">
        {STAGES.map((s) => (
          <button key={s.value} type="button" onClick={() => update({ stage: s.value })}
            className={cn('shrink-0 rounded-md px-2.5 py-1 text-[13px]', state.stage === s.value ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/60')}>
            {s.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={state.q} onChange={(q) => update({ q })} placeholder="Order, tracking code or phone" className="w-full sm:w-72" />
        <Select value={state.rider || 'all'} onValueChange={(v) => update({ rider: v === 'all' ? '' : v })}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Every rider</SelectItem>
            <SelectItem value="none">No rider</SelectItem>
            {(people.data ?? []).map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={state.zone || 'all'} onValueChange={(v) => update({ zone: v === 'all' ? '' : v })}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Every zone</SelectItem>
            {(zones.data ?? []).map((z) => <SelectItem key={z.id} value={z.id}>{z.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <DateRangeFilter value={{ from: state.from, to: state.to }} onChange={(r) => update({ from: r.from, to: r.to })} />
      </div>
      <DataTable columns={columns} rows={list.data?.rows} rowKey={(p) => p.shipment_id} loading={list.isLoading} error={list.error}
        onRetry={() => void list.refetch()} rowHref={(p) => `${OD}/parcels/${p.shipment_id}`}
        empty={<EmptyState icon={<Package />} title="No parcels here" description="Book an order with your own delivery to see it here." />} />
      {(list.data?.total ?? 0) > PAGE && <Pagination page={page} pageSize={PAGE} total={list.data!.total} onPage={(p) => update({ page: String(p) }, { resetPage: false })} />}
    </OdPage>
  )
}
