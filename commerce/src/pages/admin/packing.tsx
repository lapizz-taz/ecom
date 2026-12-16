import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Camera, Check, ChevronRight, MapPin, Package, PackageCheck, Printer, ScanLine, Search, SkipForward } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Money } from '@/components/common/money'
import { ProductThumb } from '@/components/common/product-thumb'
import { PageHeader } from '@/components/common/page-header'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState, Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { CameraScanner } from '@/features/fulfillment/camera-scanner'
import { printSortLabel } from '@/features/fulfillment/print-order'
import { placeLabel, Warehouse3D } from '@/features/warehouse/warehouse-3d'
import { ShelfTop } from '@/features/warehouse/shelf-top'
import { ViewSwitch } from '@/features/warehouse/where-dialog'
import { FeatureOff } from '@/features/warehouse/feature-off'
import { usePackingFeatures } from '@/features/warehouse/packing-features'
import { toUserMessage } from '@/lib/errors'
import { timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { packingClaim, packingDone, packingFind, packingQueue, packingRelease, type PackItem, type PackOrder, warehouseView } from '@/services/warehouse'

/**
 * Packing mode (16 Dec 2026, the owner): the orders waiting to be packed, then one order at a time with each product's
 * picture, name, size or colour, how many and where it sits in the warehouse. Tick each item; when all are ticked
 * the order is Ready to ship and the next one opens. Styled like the dashboard (one figures strip, compact rows).
 */
export default function PackingPage() {
  const features = usePackingFeatures()
  if (!features.loading && !features.packing) {
    return <FeatureOff title="Packing" what="Packers take approved orders one at a time here, with each product's picture and its place in the warehouse." />
  }
  return <PackingScreen />
}

function PackingScreen() {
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

  /**
   * Scan then pack: a label (order number) or a parcel barcode (tracking number, consignment id) opens that order to
   * pack, wherever it is in the list; the order open now, if any, is let go first.
   */
  const scan = async (code: string) => {
    try {
      const r = await packingFind(code)
      if (r.result === 'NOT_FOUND') { toast.error(`No order matches ${r.code}`); return }
      if (r.result === 'NOT_PACKABLE') { toast.info(`${r.order_number} is ${(r.status ?? '').toLowerCase().replace(/_/g, ' ')}: nothing to pack`); return }
      if (r.order_id === activeId) { toast.info(`You are packing ${r.order_number}`); return }
      let o = orders.find((x) => x.id === r.order_id)
      if (!o) o = (await qc.fetchQuery({ queryKey: ['packing-queue'], queryFn: packingQueue, staleTime: 0 })).orders.find((x) => x.id === r.order_id)
      if (!o) { toast.info(`${r.order_number} is not in the first 150 orders to pack yet`); return }
      if (activeId) await packingRelease(activeId).catch(() => null)
      await open(o)
    } catch (e) {
      toast.error(toUserMessage(e))
    }
  }

  if (active) {
    return (
      <PackOrderView key={active.id} order={active} position={orders.indexOf(active) + 1} total={orders.length} labelFirst={!!queue.data?.label_first}
        onScanOrder={(code) => void scan(code)}
        onExit={() => { void packingRelease(active.id).catch(() => null); setActiveId(null) }}
        onNext={() => { void packingRelease(active.id).catch(() => null); void startNext(active.id) }}
        onDone={async () => {
          await qc.invalidateQueries({ queryKey: ['packing-queue'] })
          void startNext(active.id)
        }} />
    )
  }

  const free = orders.filter((o) => !o.packing || o.packing.mine).length
  const units = orders.reduce((a, o) => a + o.items.reduce((b, i) => b + i.quantity, 0), 0)
  const printed = orders.filter((o) => o.label_printed).length
  return (
    <div className="mx-auto w-full max-w-4xl space-y-4">
      <PageHeader title="Packing" description="Approved orders to pack, in the order their labels were printed, then the rest oldest first."
        actions={orders.length > 0 && <Button size="sm" className="h-7 px-2.5 text-xs [&_svg]:size-3.5" disabled={!free} onClick={() => void startNext()}><Package /> Start packing</Button>} />
      {queue.isLoading ? <div className="flex justify-center py-16"><Spinner /></div> : !orders.length ? (
        <div className="rounded-xl border bg-card">
          <EmptyState icon={<PackageCheck />} title="Nothing to pack" description="Approved orders show here until they are packed and ready to ship." />
        </div>
      ) : (
        <>
          <StatGroup>
            <StatCard label="Orders to pack" value={queue.data?.waiting ?? orders.length} />
            <StatCard label="Items" value={units} />
            <StatCard label="Labels printed" value={`${printed} of ${orders.length}`} />
            <StatCard label="Being packed" value={orders.length - free} hint={orders.length - free ? 'by others now' : undefined} />
          </StatGroup>
          <ScanBar onCode={(c) => void scan(c)} placeholder="Scan a label to pack that order" autoFocus />
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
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
      <button type="button" onClick={onOpen} className={cn('flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/50', taken && 'opacity-60')}>
        <div className="flex shrink-0 -space-x-2">
          {o.items.slice(0, 3).map((i) => <Thumb key={i.id} src={i.image} className="size-9 ring-2 ring-card" />)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline gap-2 text-sm">
            <span className="font-mono font-medium">{o.order_number}</span>
            {o.serial && <span className="rounded border px-1 font-mono text-[10px] text-muted-foreground tabular-nums" title={`Label ${o.serial.pos} of ${o.serial.of}, printed ${timeAgo(o.serial.at)}, ${printSortLabel(o.serial.sort).toLowerCase()}`}>#{o.serial.pos}/{o.serial.of}</span>}
            <span className="text-xs text-muted-foreground">{o.confirmed_at ? timeAgo(o.confirmed_at) : ''}</span>
          </p>
          <p className="truncate text-xs text-muted-foreground">{o.customer_name}{o.district ? ` · ${o.district}` : ''}</p>
        </div>
        <div className="hidden shrink-0 text-right text-xs sm:block">
          <p className="font-mono tabular-nums">{units} item{units === 1 ? '' : 's'}</p>
          <p className="text-muted-foreground">{taken ? `${o.packing!.name ?? 'Someone'} is packing` : o.label_printed ? 'Label printed' : 'No label yet'}</p>
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  )
}

function PackOrderView({ order, position, total, labelFirst, onScanOrder, onExit, onNext, onDone }: {
  order: PackOrder
  position: number
  total: number
  labelFirst: boolean
  /** A scanned code that is not one of this order's products: another order's label. */
  onScanOrder: (code: string) => void
  onExit: () => void
  onNext: () => void
  onDone: () => Promise<void>
}) {
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [find, setFind] = useState<PackItem | null>(null)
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
  /** A product's SKU or barcode ticks the next item of it not ticked yet; anything else is taken as another order's label. */
  const scanned = (code: string) => {
    const c = code.trim().toUpperCase()
    if (c === order.order_number.toUpperCase()) { toast.info(`You are packing ${order.order_number}`); return }
    const same = order.items.filter((i) => [i.sku, i.barcode].some((v) => v && v.trim().toUpperCase() === c))
    if (!same.length) { onScanOrder(code); return }
    const next = same.find((i) => !ticked.has(i.id))
    if (!next) { toast.info(`${same[0].name} is ticked already`); return }
    setTicked((s) => new Set(s).add(next.id))
    toast.success(`${next.name}${next.variant ? ` · ${next.variant}` : ''} ×${next.quantity} ticked`)
  }
  const toggle = (id: string) => setTicked((s) => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="mb-3 flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" className="-ml-2 h-7 text-xs" onClick={onExit}><ArrowLeft /> All orders</Button>
        <span className="text-xs text-muted-foreground tabular-nums">
          {order.serial ? `Label ${order.serial.pos} of ${order.serial.of} · ${printSortLabel(order.serial.sort)}` : `${position} of ${total}`}
        </span>
      </div>

      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h1 className="font-mono text-base font-medium">{order.order_number}</h1>
          <p className="text-xs text-muted-foreground">
            {order.customer_name}{order.district ? ` · ${order.district}` : ''}{order.courier ? ` · ${order.courier}` : ''}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">{order.cod > 0 ? <>COD <Money value={order.cod} className="font-mono text-foreground tabular-nums" /></> : 'Paid'}</p>
      </div>

      {labelFirst && !order.label_printed && (
        <p className="mb-3 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400"><Printer className="size-3.5" /> Print the label first: this store needs it before Ready to ship.</p>
      )}
      {order.note && (
        <p className="mb-3 rounded-md border border-amber-300/50 bg-amber-50 px-3 py-2 text-xs dark:border-amber-400/25 dark:bg-amber-400/5">
          <span className="font-medium">Customer's note: </span>{order.note}
        </p>
      )}

      <ScanBar onCode={scanned} placeholder="Scan a product, or another label" className="mb-2" />
      <ul className="divide-y overflow-hidden rounded-xl border bg-card">
        {order.items.map((i) => (
          <ItemRow key={i.id} item={i} ticked={ticked.has(i.id)} onToggle={() => toggle(i.id)} onFind={() => setFind(i)} />
        ))}
      </ul>

      {/* Inside the page, under the items: the progress and the two actions. */}
      <div className="sticky bottom-0 z-10 mt-2 rounded-xl border bg-card/95 py-2 pr-4 pl-11 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground"><span className="font-mono font-medium text-foreground tabular-nums">{packedUnits}</span> of <span className="font-mono tabular-nums">{units}</span> packed</p>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-brand transition-[width] duration-300 ease-out" style={{ width: `${units ? (packedUnits / units) * 100 : 0}%` }} />
            </div>
          </div>
          <Button variant="outline" size="sm" className="h-7 shrink-0 px-2.5 text-xs [&_svg]:size-3.5" onClick={onNext} aria-label="Skip to the next order"><SkipForward /> <span className="hidden sm:inline">Next</span></Button>
          <Button size="sm" className="h-7 shrink-0 px-2.5 text-xs [&_svg]:size-3.5" disabled={!all || done.isPending} onClick={() => done.mutate()}>
            {done.isPending ? <Spinner /> : <PackageCheck />} Ready to ship
          </Button>
        </div>
      </div>
      <FindDialog item={find} onClose={() => setFind(null)} />
    </div>
  )
}

/**
 * "Can't find it?": the product's picture large, its size or colour, SKU and how many, then where it sits
 * (the warehouse map moved in to its rack and shelf), or how to set its place when none is set yet.
 */
function FindDialog({ item, onClose }: { item: PackItem | null; onClose: () => void }) {
  const open = !!item
  const place = item?.location ?? null
  const view = useQuery({ queryKey: ['warehouse'], queryFn: warehouseView, enabled: open && !!place, staleTime: 60_000 })
  const [mode, setMode] = useState<'3d' | 'top'>('3d')
  const rack = view.data?.racks.find((r) => r.id === place?.rack_id)
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [item?.id])
  const meta = item ? [item.variant, item.sku && `SKU ${item.sku}`].filter(Boolean).join(' · ') : ''
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        {item && (
          <>
            <DialogHeader>
              <DialogTitle className="text-base">{item.name}</DialogTitle>
              <DialogDescription className="text-xs">
                {meta ? `${meta} · ` : ''}Pack <span className="font-mono text-foreground tabular-nums">×{item.quantity}</span>
              </DialogDescription>
            </DialogHeader>
            <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg border bg-muted">
              {item.image && !broken
                ? <img src={item.image} alt={item.name} className="size-full object-contain" onError={() => setBroken(true)} />
                : <Package className="size-12 text-muted-foreground/50" strokeWidth={1.25} />}
            </div>
            {place ? (
              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-sm font-medium"><MapPin className="size-4 text-brand" /> {placeLabel(place)}</p>
                <div className="relative rounded-md border bg-card p-2">
                  {view.data
                    ? <Warehouse3D racks={view.data.racks} selected={place.rack_id} shelf={place.shelf} side={place.side} view={mode} />
                    : <div className="aspect-[16/10] animate-pulse rounded bg-muted" />}
                  <ViewSwitch mode={mode} onChange={setMode} />
                </div>
                <p className="text-xs text-muted-foreground">{place.note ? `${place.note} · ` : ''}Shelves count from the bottom.</p>
                {place.shelf && place.pos_x != null && place.pos_y != null && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium">Shelf {place.shelf} from above</p>
                    <ShelfTop items={[{ id: item.id, name: item.name, image: item.image, side: place.side, pos_x: place.pos_x, pos_y: place.pos_y }]}
                      highlight={item.id} length={rack?.w} depth={rack?.d} />
                  </div>
                )}
              </div>
            ) : (
              <p className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
                No rack is set for this product yet. Set its place in{' '}
                <Link to="/admin/warehouse" className="font-medium text-brand hover:underline">Warehouse Map</Link>, so it shows here next time.
              </p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function ItemRow({ item, ticked, onToggle, onFind }: { item: PackItem; ticked: boolean; onToggle: () => void; onFind: () => void }) {
  return (
    <li role="checkbox" aria-checked={ticked} tabIndex={0} onClick={onToggle}
      onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onToggle() } }}
      className={cn('flex cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors outline-none hover:bg-muted/40 focus-visible:bg-muted/60',
        ticked && 'bg-muted/40')}>
      <span aria-hidden className={cn('flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
        ticked ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-border bg-background')}>
        {ticked && <Check className="size-2.5" strokeWidth={3} />}
      </span>
      {/* Tap the picture to see it large (when the packer cannot find the product); tap the row to tick it. */}
      <span className={cn('shrink-0 transition-opacity', ticked && 'opacity-50')}>
        <ProductThumb src={item.image} size={52} zoom name={[item.name, item.variant].filter(Boolean).join(' · ')} />
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn('text-[13px] leading-snug font-medium', ticked && 'text-muted-foreground line-through decoration-muted-foreground/50')}>{item.name}</p>
        {(item.variant || item.sku) && (
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{[item.variant, item.sku && `SKU ${item.sku}`].filter(Boolean).join(' · ')}</p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          {item.location && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onFind() }}
              className="inline-flex h-5 items-center gap-1 rounded border px-1.5 text-[10.5px] font-medium transition-colors hover:bg-muted">
              <MapPin className="size-3 text-brand" /> {placeLabel(item.location)}
            </button>
          )}
          {!ticked && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onFind() }}
              className="inline-flex h-5 items-center gap-1 text-[10.5px] font-medium text-brand hover:underline">
              <Search className="size-3" /> Can't find it?
            </button>
          )}
        </div>
      </div>
      <span className={cn('shrink-0 font-mono text-sm font-medium tabular-nums', item.quantity > 1 && !ticked ? 'text-brand' : ticked && 'text-muted-foreground')}>
        <span className="mr-0.5 text-[11px] text-muted-foreground">×</span>{item.quantity}
      </span>
    </li>
  )
}

function Thumb({ src, className }: { src: string | null; className?: string }) {
  const [broken, setBroken] = useState(false)
  return (
    <span className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted', className)}>
      {src && !broken
        ? <img src={src} alt="" loading="lazy" className="size-full object-cover" onError={() => setBroken(true)} />
        : <Package className="size-1/3 text-muted-foreground/60" strokeWidth={1.5} />}
    </span>
  )
}

/**
 * A barcode box: a USB or Bluetooth scanner types the code and Enter; the camera reads it on a phone. The same code
 * twice within 2 seconds counts once (the camera sees a label many times).
 */
function ScanBar({ onCode, placeholder, autoFocus, className }: { onCode: (code: string) => void; placeholder: string; autoFocus?: boolean; className?: string }) {
  const [value, setValue] = useState('')
  const [camera, setCamera] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const last = useRef<{ code: string; at: number } | null>(null)
  // Ready for a scanner on a computer; on a phone the keyboard stays down until the box is tapped.
  useEffect(() => {
    if (autoFocus && window.matchMedia?.('(pointer: fine)').matches) input.current?.focus()
  }, [autoFocus])
  const take = (raw: string) => {
    const code = raw.trim()
    if (code.length < 3) return
    const now = Date.now()
    if (last.current && last.current.code === code && now - last.current.at < 2000) return
    last.current = { code, at: now }
    onCode(code)
  }
  return (
    <div className={cn('space-y-2', className)}>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); take(value); setValue('') }}>
        <div className="relative min-w-0 flex-1">
          <ScanLine className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input ref={input} value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} aria-label={placeholder}
            autoComplete="off" autoCapitalize="characters" spellCheck={false} className="h-8 pl-8 font-mono text-xs placeholder:font-sans" />
        </div>
        <Button type="button" variant={camera ? 'secondary' : 'outline'} size="sm" className="h-8 shrink-0 px-2.5 text-xs [&_svg]:size-3.5"
          onClick={() => setCamera((c) => !c)} aria-pressed={camera}><Camera /> <span className="hidden sm:inline">Camera</span></Button>
      </form>
      {camera && <CameraScanner onScan={take} onClose={() => { setCamera(false); input.current?.focus() }} />}
    </div>
  )
}
