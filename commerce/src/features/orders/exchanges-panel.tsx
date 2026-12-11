import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, Copy, Plus, Truck, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { type Column, DataTable } from '@/components/common/data-table'
import { Field } from '@/components/common/field'
import { Pagination } from '@/components/common/pagination'
import { SearchInput } from '@/components/common/search-input'
import { EmptyState, Spinner } from '@/components/common/states'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/features/auth/auth-context'
import { CourierDot } from '@/features/finance/cod-wallet'
import { CourierChoice, ExchangeDialog, NoteBox, PathaoExchangeChoice } from '@/features/orders/exchange-dialog'
import { copyText } from '@/features/orders/phone-menu'
import { useRealtimeInvalidate } from '@/hooks/use-realtime'
import { useUrlState } from '@/hooks/use-url-state'
import { formatDateTime, formatMoney, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { exchangeOnCourier, type ExchangeFilter, type ExchangeRow, type ExchangeState, listExchanges } from '@/services/cod-wallet'
import { listCouriers } from '@/services/couriers'
import { assignCourier, bookWithCourierApi, getOrder, searchOrders } from '@/services/orders'
import { BrandLogo } from '@/components/brand/brand-logo'

// Approved Orders → Exchanges (asked for on 1 Dec 2026, its own page in the menu): every exchange and where it
// stands, and New exchange, which finds the delivered order. A courier with an API (Steadfast, Pathao, RedX) books it with the
// rider note; a courier without one (Carrybee, any courier added by hand) gets the note to paste into its own
// panel, and its tracking number when there is one.

const STATES: Array<{ key: ExchangeFilter; label: string; hint: string }> = [
  { key: 'OPEN', label: 'Open', hint: 'Not finished: to book, on its way or coming back' },
  { key: 'TO_BOOK', label: 'To book', hint: 'Made, but not booked with a courier yet' },
  { key: 'ON_THE_WAY', label: 'On its way', hint: 'Booked: the new item is on its way to the customer' },
  { key: 'TO_RECEIVE', label: 'Coming back', hint: 'The rider swapped the items: what the customer gave back is on its way to you' },
  { key: 'RECEIVED', label: 'Received', hint: 'What came back was received and is back in stock' },
  { key: 'CANCELLED', label: 'Not done', hint: 'The exchange parcel was cancelled or came back' },
]
const STATE_BADGE: Record<ExchangeState, { label: string; variant: BadgeVariant }> = {
  TO_BOOK: { label: 'To book', variant: 'warning' },
  ON_THE_WAY: { label: 'On its way', variant: 'info' },
  TO_RECEIVE: { label: 'Coming back', variant: 'violet' },
  RECEIVED: { label: 'Received', variant: 'success' },
  CANCELLED: { label: 'Not done', variant: 'neutral' },
}
const PAGE = 25
const money = (v: number) => formatMoney(Number(v)).replace(/\.00$/, '')
const items = (list: Array<{ name: string; quantity: number }>) => list.map((i) => `${i.quantity} × ${i.name}`).join(', ')

export function ExchangesPanel({ onNew }: { onNew: () => void }) {
  const { can } = useAuth()
  const queryClient = useQueryClient()
  const [state, update] = useUrlState({ xstate: 'OPEN', xq: '', xpage: '1' })
  const page = Number(state.xpage) || 1
  const filter = (STATES.some((s) => s.key === state.xstate) ? state.xstate : 'OPEN') as ExchangeFilter
  const list = useQuery({
    queryKey: ['exchanges', 'list', filter, state.xq, page], placeholderData: keepPreviousData,
    queryFn: () => listExchanges({ state: filter, q: state.xq, limit: PAGE, offset: (page - 1) * PAGE }),
  })
  const [booking, setBooking] = useState<ExchangeRow | null>(null)
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['exchanges'] })
  // Bookings, deliveries and receipts change where an exchange stands: the list follows without a reload.
  useRealtimeInvalidate('orders', [['exchanges']])
  const counts = list.data?.counts

  const actions = (x: ExchangeRow) => (
    <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
      {x.state === 'TO_BOOK' && can('shipments.manage') && (
        <Button size="sm" variant="outline" onClick={() => setBooking(x)}>
          <Truck /> {x.courier && !x.courier.api_enabled ? 'Add tracking' : 'Book'}
        </Button>
      )}
      {x.state === 'TO_RECEIVE' && can('orders.status') && (
        <Button size="sm" variant="outline" asChild><Link to={`/admin/orders/${x.order_id}?receive=exchange`}><Undo2 /> Receive</Link></Button>
      )}
      {x.courier_note && ['TO_BOOK', 'ON_THE_WAY'].includes(x.state) && (
        <Button size="icon-sm" variant="ghost" aria-label="Copy the rider note" title="Copy the rider note" onClick={() => void copyText(x.courier_note!, 'Rider note')}><Copy /></Button>
      )}
    </div>
  )

  const columns: Column<ExchangeRow>[] = [
    { key: 'date', header: 'Date', cell: (x) => <span title={formatDateTime(x.created_at)} className="text-muted-foreground">{timeAgo(x.created_at)}</span> },
    {
      key: 'exchange', header: 'Exchange', primary: true,
      cell: (x) => (
        <div className="space-y-0.5">
          <p className="font-mono font-medium">{x.exchange_number}</p>
          <p className="text-xs text-muted-foreground">for <Link to={`/admin/orders/${x.order_id}`} onClick={(e) => e.stopPropagation()} className="font-mono underline-offset-2 hover:underline">{x.order_number}</Link></p>
        </div>
      ),
    },
    {
      key: 'customer', header: 'Customer',
      cell: (x) => (
        <div className="max-w-44 space-y-0.5">
          <p className="truncate font-medium">{x.customer_name}</p>
          <p className="text-xs text-muted-foreground tabular-nums">{x.customer_phone}{x.district ? ` · ${x.district}` : ''}</p>
        </div>
      ),
    },
    {
      key: 'swap', header: 'Give · Take back',
      cell: (x) => (
        <div className="max-w-72 space-y-0.5 text-xs">
          <p className="truncate" title={items(x.items_out)}><span className="text-muted-foreground">Give</span> {items(x.items_out)}</p>
          <p className="truncate" title={items(x.items_back)}><span className="text-muted-foreground">Take back</span> {items(x.items_back)}</p>
        </div>
      ),
    },
    {
      key: 'collect', header: 'Collect', align: 'right',
      cell: (x) => (
        <div className="space-y-0.5">
          <p className="font-medium tabular-nums">{money(x.collect)}</p>
          {Number(x.refund_due) > 0 && <p className="text-xs text-amber-700 tabular-nums" title="Pay this back to the customer yourself">Refund {money(x.refund_due)}</p>}
        </div>
      ),
    },
    {
      key: 'courier', header: 'Courier',
      cell: (x) => x.courier ? (
        <div className="flex items-center gap-2">
          <CourierDot provider={x.courier.provider} name={x.courier.name} />
          <div className="leading-tight">
            <p className="text-sm">{x.courier.name}</p>
            <p className="font-mono text-xs text-muted-foreground">{x.tracking_number ?? (x.exchange_of ? `Exchange on ${x.exchange_of}` : x.courier.api_enabled ? 'Not booked' : 'No tracking yet')}</p>
          </div>
        </div>
      ) : <span className="text-xs text-muted-foreground">Not booked</span>,
    },
    { key: 'state', header: 'Status', cell: (x) => <Badge variant={STATE_BADGE[x.state].variant}>{STATE_BADGE[x.state].label}</Badge> },
    { key: 'actions', header: '', align: 'right', cell: actions },
  ]

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="no-scrollbar -mx-1 flex min-w-0 gap-1 overflow-x-auto px-1">
          {STATES.map((s) => (
            <button key={s.key} type="button" onClick={() => update({ xstate: s.key, xpage: '' })} title={s.hint} aria-pressed={filter === s.key}
              className={cn('press flex shrink-0 items-center gap-1.5 rounded-[10px] border bg-card px-2.5 py-1 text-[13px] transition-colors hover:border-foreground/25',
                filter === s.key && 'border-foreground/40 font-medium')}>
              {s.label}
              {counts && <span className="text-xs text-muted-foreground tabular-nums">{counts[s.key]}</span>}
            </button>
          ))}
        </div>
        <SearchInput value={state.xq} onChange={(xq) => update({ xq, xpage: '' })} placeholder="Order #, phone, name, tracking" className="w-full sm:ml-auto sm:w-80" />
      </div>

      <DataTable
        columns={columns}
        rows={list.data?.items}
        rowKey={(x) => x.id}
        loading={list.isFetching}
        error={list.error}
        onRetry={() => list.refetch()}
        rowHref={(x) => `/admin/orders/${x.exchange_order_id}`}
        mobileRow={(x) => (
          <div className="space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-sm font-medium">{x.exchange_number} <span className="font-sans text-xs font-normal text-muted-foreground">for {x.order_number} · {timeAgo(x.created_at)}</span></p>
                <p className="truncate text-sm">{x.customer_name} <span className="text-xs text-muted-foreground tabular-nums">{x.customer_phone}</span></p>
              </div>
              <Badge variant={STATE_BADGE[x.state].variant} className="shrink-0">{STATE_BADGE[x.state].label}</Badge>
            </div>
            <p className="truncate text-xs"><span className="text-muted-foreground">Give</span> {items(x.items_out)}</p>
            <p className="truncate text-xs"><span className="text-muted-foreground">Take back</span> {items(x.items_back)}</p>
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                {x.courier ? <><CourierDot provider={x.courier.provider} name={x.courier.name} size={16} /><span className="truncate">{x.courier.name}{x.tracking_number ? ` · ${x.tracking_number}` : x.exchange_of ? ` · exchange on ${x.exchange_of}` : ''}</span></> : 'Not booked'}
                <span className="font-medium text-foreground tabular-nums">· Collect {money(x.collect)}</span>
              </span>
              {actions(x)}
            </div>
          </div>
        )}
        empty={
          <EmptyState icon={<ArrowLeftRight />} title={state.xq ? 'No exchange matches' : filter === 'OPEN' ? 'No open exchanges' : 'Nothing here'}
            description={state.xq ? 'Try another order number, phone or tracking number.' : 'A customer wants another size or product? Press New exchange and find their delivered order.'}
            action={!state.xq && can('orders.create') ? <Button size="sm" onClick={onNew}><Plus /> New exchange</Button> : undefined} />
        }
        footer={(list.data?.total ?? 0) > PAGE
          ? <Pagination page={page} pageSize={PAGE} total={list.data?.total ?? 0} onPage={(p) => update({ xpage: String(p) }, { resetPage: false })} />
          : undefined}
      />

      {booking && <BookExchangeDialog row={booking} open onOpenChange={(o) => !o && setBooking(null)} onDone={refresh} />}
    </div>
  )
}

/** Finds the delivered order, then opens the exchange form for it. */
export function NewExchangeDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: () => void }) {
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const results = useQuery({
    queryKey: ['exchanges', 'find-order', q], placeholderData: keepPreviousData,
    queryFn: () => searchOrders({ q: q.trim() || undefined, queue: 'approved', statuses: ['DELIVERED'] }, 'created_at', 'desc', 8, 0),
  })
  const order = useQuery({ queryKey: ['order', picked], enabled: !!picked, queryFn: () => getOrder(picked!) })
  // One exchange at a time: an order (or its exchange order) with one not finished cannot start another.
  const open_ = useQuery({ queryKey: ['exchanges', 'list', 'OPEN', '', 'all'], queryFn: () => listExchanges({ state: 'OPEN', limit: 200 }) })
  const busyWith = new Map<string, string>()
  for (const x of open_.data?.items ?? []) { busyWith.set(x.order_id, x.exchange_number); busyWith.set(x.exchange_order_id, x.exchange_number) }

  if (picked && order.data) {
    return <ExchangeDialog order={order.data} open onOpenChange={(o) => { if (!o) setPicked(null) }} onDone={onDone} />
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New exchange</DialogTitle>
          <DialogDescription>Find the delivered order the customer wants to change.</DialogDescription>
        </DialogHeader>
        <SearchInput value={q} onChange={setQ} placeholder="Order #, phone or name" autoFocus />
        <div className="max-h-[50dvh] divide-y overflow-y-auto rounded-lg border">
          {results.isLoading ? <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Spinner /> Looking…</p>
            : !results.data?.items.length ? <p className="p-4 text-sm text-muted-foreground">{q ? 'No delivered order matches.' : 'No delivered orders yet.'}</p>
              : results.data.items.map((o) => (
                <button key={o.id} type="button" disabled={!!picked || busyWith.has(o.id)} onClick={() => setPicked(o.id)}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/60 disabled:cursor-not-allowed disabled:hover:bg-transparent">
                  <div className={cn('min-w-0 flex-1', busyWith.has(o.id) && 'opacity-60')}>
                    <p className="text-sm"><span className="font-mono font-medium">{o.order_number}</span> · {o.customer_name} <span className="text-xs text-muted-foreground tabular-nums">{o.customer_phone}</span></p>
                    {busyWith.has(o.id)
                      ? <p className="truncate text-xs text-amber-700">Exchange {busyWith.get(o.id)} is not finished yet</p>
                      : <p className="truncate text-xs text-muted-foreground">{o.items_preview ?? `${o.item_count} item(s)`} · ordered {timeAgo(o.created_at)}</p>}
                  </div>
                  {picked === o.id && order.isLoading ? <Spinner /> : <span className="text-sm font-medium tabular-nums">{money(o.total_amount)}</span>}
                </button>
              ))}
        </div>
        {order.error && <p className="text-sm text-destructive">{(order.error as Error).message}</p>}
      </DialogContent>
    </Dialog>
  )
}

/** Books an exchange made earlier: with the courier's API, or by hand (its tracking number, now or later). */
function BookExchangeDialog({ row, open, onOpenChange, onDone }: { row: ExchangeRow; open: boolean; onOpenChange: (open: boolean) => void; onDone: () => void }) {
  const couriers = useQuery({ queryKey: ['couriers', 'active'], enabled: open, queryFn: () => listCouriers(true) })
  const [courierId, setCourierId] = useState(row.courier?.id ?? '')
  const [tracking, setTracking] = useState('')
  const [busy, setBusy] = useState(false)
  const list = couriers.data ?? []
  useEffect(() => {
    if (!courierId && list.length) setCourierId((list.find((c) => c.id === row.original_courier_id) ?? list.find((c) => c.api_enabled) ?? list[0]).id)
  }, [courierId, list, row.original_courier_id])
  // Delivered by the connected Pathao account: Pathao's own exchange on that consignment (the default).
  const original = list.find((c) => c.id === row.original_courier_id)
  const pathaoConsignment = original?.provider === 'pathao' && original.api_enabled ? row.original_consignment : null
  const [onPathao, setOnPathao] = useState(true)
  const viaPathao = !!pathaoConsignment && onPathao
  const courier = viaPathao ? original : list.find((c) => c.id === courierId)
  const byApi = !!courier?.api_enabled && !tracking.trim()

  const save = async () => {
    if (!courier) return
    setBusy(true)
    try {
      if (viaPathao) {
        await exchangeOnCourier(row.exchange_order_id)
        toast.success(`Exchange ${row.exchange_number} made on Pathao consignment ${pathaoConsignment}`)
      } else if (byApi) {
        await bookWithCourierApi(row.exchange_order_id, courier.id, row.courier_note ?? undefined)
        toast.success(`Exchange ${row.exchange_number} booked on ${courier.name}`)
      } else {
        await assignCourier({ orderId: row.exchange_order_id, courierId: courier.id, trackingNumber: tracking.trim(), note: row.courier_note ?? undefined })
        toast.success(tracking.trim() ? `Tracking saved for ${row.exchange_number}` : `${row.exchange_number} given to ${courier.name}: add its tracking number once booked`)
      }
      onOpenChange(false)
      onDone()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Book exchange {row.exchange_number}</DialogTitle>
          <DialogDescription>{row.customer_name} · rider collects {money(row.collect)}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {pathaoConsignment && <PathaoExchangeChoice consignment={pathaoConsignment} value={onPathao} onChange={setOnPathao} />}
          {viaPathao ? null : couriers.isLoading ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Loading couriers…</p> : (
            <CourierChoice couriers={list} value={courierId} onChange={setCourierId} />
          )}
          {!viaPathao && courier && !courier.api_enabled && (
            <Field label={`${courier.name} tracking or consignment ID`} htmlFor="x-tracking" hint="Book it in the courier's own panel with the note below, then type its ID. You can add it later.">
              <Input id="x-tracking" value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="Optional" />
            </Field>
          )}
          {row.courier_note && <NoteBox note={row.courier_note} label={viaPathao ? `Goes to Pathao as the exchange's special instructions, with ${money(row.collect)} to collect`
            : byApi ? `Goes to ${courier?.name ?? 'the courier'} as the parcel note` : `Paste into ${courier?.name ?? 'the courier'}'s panel as the parcel note`} />}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy || !courier} onClick={() => void save()}>{busy && <Spinner />} {viaPathao ? <><BrandLogo brand="pathao" size={16} decorative />Create exchange on Pathao</> : byApi ? `Book on ${courier?.name}` : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
