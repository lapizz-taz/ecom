import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, MapPin, Package, PackageCheck, Printer, SkipForward } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Money } from '@/components/common/money'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { placeLabel } from '@/features/warehouse/warehouse-3d'
import { WhereDialog } from '@/features/warehouse/where-dialog'
import { toUserMessage } from '@/lib/errors'
import { timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { packingClaim, packingDone, packingQueue, packingRelease, type PackItem, type PackOrder, type Place } from '@/services/warehouse'

/**
 * Packing mode (16 Dec 2026, the owner: "the product image and name, quantity, it will show on the phone"): the orders
 * waiting to be packed, then one order at a time with each product as a big picture, its name, size or colour,
 * how many and where it sits in the warehouse. Tick each item; when all are ticked the order is Ready to ship and the
 * next one opens.
 */
export default function PackingPage() {
  const qc = useQueryClient()
  const queue = useQuery({ queryKey: ['packing-queue'], queryFn: packingQueue, refetchInterval: 20_000 })
  const [activeId, setActiveId] = useState<string | null>(null)
  const orders = queue.data?.orders ?? []
  const active = orders.find((o) => o.id === activeId) ?? null
  // An order picked up by someone else (or finished elsewhere) while open: back to the list.
  useEffect(() => {
    if (activeId && queue.data && !active) setActiveId(null)
  }, [activeId, active, queue.data])

  const open = async (o: PackOrder, force = false): Promise<boolean> => {
    try {
      const r = await packingClaim(o.id, force)
      if (!r.ok) {
        toast.info(`${r.name ?? 'Someone'} is packing ${o.order_number}`)
        return false
      }
      setActiveId(o.id)
      void qc.invalidateQueries({ queryKey: ['packing-queue'] })
      return true
    } catch (e) {
      toast.error(toUserMessage(e))
      return false
    }
  }
  /** The next order nobody else is packing, after `after` when given. */
  const startNext = async (after?: string) => {
    const from = after ? orders.findIndex((o) => o.id === after) + 1 : 0
    const free = [...orders.slice(from), ...orders.slice(0, Math.max(0, from - 1))].filter((o) => o.id !== after && (!o.packing || o.packing.mine))
    for (const o of free) if (await open(o)) return
    setActiveId(null)
    if (after) toast.success('Every order is packed or taken')
  }

  if (active) {
    return (
      <PackOrderView key={active.id} order={active} position={orders.indexOf(active) + 1} total={orders.length} labelFirst={!!queue.data?.label_first}
        onExit={() => { void packingRelease(active.id).catch(() => null); setActiveId(null) }}
        onNext={() => { void packingRelease(active.id).catch(() => null); void startNext(active.id) }}
        onDone={async () => {
          await qc.invalidateQueries({ queryKey: ['packing-queue'] })
          void startNext(active.id)
        }} />
    )
  }

  const freeCount = orders.filter((o) => !o.packing || o.packing.mine).length
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <PageHeader title="Packing" description="Approved orders waiting to be packed, oldest first. Tick each item as it goes in the parcel." />
      {queue.isLoading ? <div className="flex justify-center py-16"><Spinner /></div> : !orders.length ? (
        <EmptyState icon={<PackageCheck />} title="Nothing to pack" description="Approved orders show here until they are packed and ready to ship." />
      ) : (
        <>
          <div className="flex flex-col gap-3 rounded-md border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-mono text-2xl font-medium tabular-nums">{queue.data?.waiting ?? orders.length}</p>
              <p className="text-sm text-muted-foreground">orders to pack{freeCount < orders.length ? ` · ${orders.length - freeCount} being packed by others` : ''}</p>
            </div>
            <Button size="lg" className="h-11 w-full sm:w-auto" disabled={!freeCount} onClick={() => void startNext()}>
              <Package /> Start packing
            </Button>
          </div>
          <ul className="divide-y rounded-md border bg-card">
            {orders.map((o) => <QueueRow key={o.id} o={o} onOpen={() => void open(o)} />)}
          </ul>
        </>
      )}
    </div>
  )
}

function QueueRow({ o, onOpen }: { o: PackOrder; onOpen: () => void }) {
  const units = o.items.reduce((a, i) => a + i.quantity, 0)
  const taken = o.packing && !o.packing.mine
  return (
    <li>
      <button type="button" onClick={onOpen} className={cn('flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50', taken && 'opacity-60')}>
        <div className="flex shrink-0 -space-x-3">
          {o.items.slice(0, 3).map((i) => <Thumb key={i.id} src={i.image} size={44} className="ring-2 ring-card" />)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline gap-2">
            <span className="font-mono font-medium">{o.order_number}</span>
            <span className="text-xs text-muted-foreground">{o.confirmed_at ? timeAgo(o.confirmed_at) : ''}</span>
          </p>
          <p className="truncate text-sm text-muted-foreground">{o.customer_name}{o.district ? ` · ${o.district}` : ''}</p>
        </div>
        <div className="shrink-0 text-right text-xs">
          <p className="font-mono text-sm tabular-nums">{units} item{units === 1 ? '' : 's'}</p>
          <p className="text-muted-foreground">{taken ? `${o.packing!.name ?? 'Someone'} is packing` : o.label_printed ? 'Label printed' : 'No label yet'}</p>
        </div>
      </button>
    </li>
  )
}

function PackOrderView({ order, position, total, labelFirst, onExit, onNext, onDone }: {
  order: PackOrder
  position: number
  total: number
  labelFirst: boolean
  onExit: () => void
  onNext: () => void
  onDone: () => Promise<void>
}) {
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [where, setWhere] = useState<{ place: Place; name: string } | null>(null)
  const units = useMemo(() => order.items.reduce((a, i) => a + i.quantity, 0), [order.items])
  const packedUnits = order.items.filter((i) => ticked.has(i.id)).reduce((a, i) => a + i.quantity, 0)
  const all = order.items.length > 0 && ticked.size === order.items.length
  const done = useMutation({
    mutationFn: () => packingDone(order.id),
    onSuccess: async (r) => {
      toast.success(r.result === 'OK' ? `${r.order_number} is ready to ship` : `${r.order_number}: ${r.message}`)
      await onDone()
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const toggle = (id: string) => setTicked((s) => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  return (
    <div className="mx-auto w-full max-w-3xl pb-28">
      <div className="mb-3 flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={onExit}><ArrowLeft /> All orders</Button>
        <span className="text-xs text-muted-foreground tabular-nums">{position} of {total}</span>
      </div>
      <div className="mb-4 space-y-1">
        <h1 className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-mono text-2xl font-medium">{order.order_number}</span>
          {order.courier && <span className="text-sm text-muted-foreground">{order.courier}</span>}
        </h1>
        <p className="text-sm text-muted-foreground">
          {order.customer_name}{order.district ? ` · ${order.district}` : ''} · COD <Money value={order.cod} className="font-mono tabular-nums" />
        </p>
        {labelFirst && !order.label_printed && (
          <p className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400"><Printer className="size-4" /> Print the label first: this store needs it before Ready to ship.</p>
        )}
      </div>
      {order.note && (
        <div className="mb-4 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm dark:border-amber-400/30 dark:bg-amber-400/10">
          <span className="font-medium">Customer's note: </span>{order.note}
        </div>
      )}
      <ul className="space-y-2.5">
        {order.items.map((i) => (
          <ItemCard key={i.id} item={i} ticked={ticked.has(i.id)} onToggle={() => toggle(i.id)}
            onWhere={i.location ? () => setWhere({ place: i.location!, name: i.name }) : undefined} />
        ))}
      </ul>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm"><span className="font-mono font-medium tabular-nums">{packedUnits}</span> of <span className="font-mono tabular-nums">{units}</span> packed</p>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-brand transition-[width] duration-300 ease-out" style={{ width: `${units ? (packedUnits / units) * 100 : 0}%` }} />
            </div>
          </div>
          <Button variant="outline" size="icon" className="size-11 shrink-0" onClick={onNext} aria-label="Skip to the next order" title="Next order"><SkipForward /></Button>
          <Button className="h-11 shrink-0 px-4" disabled={!all || done.isPending} onClick={() => done.mutate()}>
            {done.isPending ? <Spinner className="size-4" /> : <PackageCheck />} Ready to ship
          </Button>
        </div>
      </div>
      <WhereDialog place={where?.place ?? null} product={where?.name} open={!!where} onOpenChange={(o) => !o && setWhere(null)} />
    </div>
  )
}

function ItemCard({ item, ticked, onToggle, onWhere }: { item: PackItem; ticked: boolean; onToggle: () => void; onWhere?: () => void }) {
  return (
    <li>
      <div role="checkbox" aria-checked={ticked} tabIndex={0} onClick={onToggle}
        onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onToggle() } }}
        className={cn('relative flex cursor-pointer gap-3 rounded-md border bg-card p-2.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-4 sm:p-3',
          ticked && 'border-emerald-500/50 bg-emerald-50/60 dark:bg-emerald-400/5')}>
        <Thumb src={item.image} size={0} className={cn('size-28 shrink-0 sm:size-36', ticked && 'opacity-60')} />
        <div className="flex min-w-0 flex-1 flex-col">
          <p className={cn('pr-7 text-base leading-snug font-medium', ticked && 'text-muted-foreground')}>{item.name}</p>
          {(item.variant || item.sku) && (
            <p className="mt-0.5 text-sm text-muted-foreground">{[item.variant, item.sku && `SKU ${item.sku}`].filter(Boolean).join(' · ')}</p>
          )}
          <div className="mt-auto flex flex-wrap items-end justify-between gap-2 pt-2">
            {onWhere && item.location ? (
              <button type="button" onClick={(e) => { e.stopPropagation(); onWhere() }}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors hover:bg-muted">
                <MapPin className="size-3.5 text-brand" /> {placeLabel(item.location)}
              </button>
            ) : <span />}
            <span className={cn('font-mono text-3xl leading-none font-medium tabular-nums', item.quantity > 1 && !ticked && 'text-brand')}>
              <span className="mr-0.5 text-lg text-muted-foreground">×</span>{item.quantity}
            </span>
          </div>
        </div>
        <span aria-hidden className={cn('absolute top-2 right-2 flex size-6 items-center justify-center rounded-full border transition-colors',
          ticked ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-border bg-background')}>
          {ticked && <Check className="size-3.5" strokeWidth={3} />}
        </span>
      </div>
    </li>
  )
}

function Thumb({ src, size, className }: { src: string | null; size: number; className?: string }) {
  const [broken, setBroken] = useState(false)
  const style = size ? { width: size, height: size } : undefined
  return (
    <span className={cn('flex items-center justify-center overflow-hidden rounded-md border bg-muted', className)} style={style}>
      {src && !broken
        ? <img src={src} alt="" loading="lazy" className="size-full object-cover" onError={() => setBroken(true)} />
        : <Package className="size-1/3 text-muted-foreground/60" strokeWidth={1.5} />}
    </span>
  )
}
