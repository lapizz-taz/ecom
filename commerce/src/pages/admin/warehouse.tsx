import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronRight, MapPin, Minus, Move, Package, Pencil, Plus, RotateCw, Search, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { FormDialog } from '@/components/common/form-dialog'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Expand } from '@/components/ui/expand'
import { placeLabel, rackTitle, SIDE_LABEL, SIDES, type Slot, Warehouse3D } from '@/features/warehouse/warehouse-3d'
import { ViewSwitch } from '@/features/warehouse/where-dialog'
import { ShelfTop } from '@/features/warehouse/shelf-top'
import { FeatureOff } from '@/features/warehouse/feature-off'
import { usePackingFeatures } from '@/features/warehouse/packing-features'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { deletePlace, deleteRack, type Place, placeItem, type Rack, type RackItem, rackDetail, saveRack, savePlaces, type SearchHit, searchWarehouse, type Side, warehouseView } from '@/services/warehouse'

/**
 * The warehouse map (16 Dec 2026, the owner): racks on the floor in 3D, numbered, with the products the team put on
 * each shelf. "Find the product" moves the view to its rack and marks the shelf. Places are set by hand; nothing here
 * costs anything to use.
 */
export default function WarehousePage() {
  const features = usePackingFeatures()
  if (!features.loading && !features.warehouse) {
    return <FeatureOff title="Warehouse map" what="The racks and shelves in 3D, and which rack and shelf each product is on." />
  }
  return <WarehouseScreen />
}

function WarehouseScreen() {
  const qc = useQueryClient()
  const view = useQuery({ queryKey: ['warehouse'], queryFn: warehouseView })
  const [selected, setSelected] = useState<string | null>(null)
  const [litShelf, setLitShelf] = useState<number | null>(null)
  const [litSide, setLitSide] = useState<Side | null>(null)
  const [adding, setAdding] = useState<{ rack: Rack; shelf: number; side: Side | null } | null>(null)
  const [found, setFound] = useState<string | null>(null)
  const [mode, setMode] = useState<'3d' | 'top'>('3d')
  const [editing, setEditing] = useState<Partial<Rack> | null>(null)
  const map = useRef<HTMLDivElement>(null)
  const racks = view.data?.racks ?? []
  const rack = racks.find((r) => r.id === selected) ?? null
  const refresh = () => qc.invalidateQueries({ queryKey: ['warehouse'] })

  const select = (id: string | null, shelf: number | null = null, side: Side | null = null) => {
    setSelected(id)
    setLitShelf(shelf)
    setLitSide(side)
  }
  const mark = (shelf: number | null, side: Side | null = null) => {
    setLitShelf(shelf)
    setLitSide(side)
  }
  const canEdit = !!view.data?.can_edit
  const goTo = (p: Place, name: string) => {
    select(p.rack_id, p.shelf, p.side ?? null)
    setFound(`${name}: ${placeLabel(p)}`)
    map.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Warehouse map" description="Which rack and shelf every product is on. Packers see it on each item while packing."
        actions={view.data?.can_edit && <Button onClick={() => setEditing(newRack(racks))}><Plus /> Add rack</Button>} />

      <FindProduct onFound={goTo} />

      {view.isLoading ? <div className="flex justify-center py-16"><Spinner /></div> : !racks.length ? (
        <div className="rounded-md border bg-card">
          <EmptyState icon={<MapPin />} title="Draw your warehouse" description="Add each rack with its number, where it stands and how many shelves it has. Then put your products on the shelves."
            action={view.data?.can_edit && <Button onClick={() => setEditing(newRack(racks))}><Plus /> Add the first rack</Button>} />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div ref={map} className="scroll-mt-4 space-y-2">
            {found && rack && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-brand/30 bg-brand-soft px-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-1.5"><MapPin className="size-4 shrink-0 text-brand" /><span className="truncate">{found}</span></span>
                <Button variant="ghost" size="sm" className="h-7 shrink-0" onClick={() => { select(null); setFound(null) }}>Show all</Button>
              </div>
            )}
            <div className="relative overflow-hidden rounded-md border bg-card p-2 sm:p-3">
              <Warehouse3D racks={racks} selected={selected} shelf={litShelf} side={litSide} view={mode}
                onSelect={(id) => { setFound(null); select(id === selected ? null : id) }}
                onSlot={canEdit && rack ? (s) => { mark(s.shelf, s.side); setAdding({ rack, ...s }) } : undefined}
                onFloor={canEdit && !selected ? (x, y) => setEditing({ ...newRack(racks), x, y }) : undefined}
                footprint={{ w: 4, d: 1 }} />
              <ViewSwitch mode={mode} onChange={setMode} />
            </div>
            <p className="text-xs text-muted-foreground">
              <span className="font-mono tabular-nums">{view.data?.placed ?? 0}</span> of <span className="font-mono tabular-nums">{view.data?.products ?? 0}</span> products have a place. {rack && canEdit
                ? 'Tap the left, middle or right of a shelf to put a product there.'
                : `Tap a rack to see what is on it${canEdit ? ', or empty floor to add a rack there' : ''}.`} Scroll or pinch to zoom, drag to move.
            </p>
          </div>
          <div className="min-w-0">
            {rack ? (
              <RackPanel key={rack.id} rack={rack} canEdit={canEdit} mark={litShelf ? { shelf: litShelf, side: litSide } : null} onMark={mark}
                onAdd={(shelf, side) => { mark(shelf, side); setAdding({ rack, shelf, side }) }}
                onEdit={() => setEditing(rack)} onDeleted={() => { select(null); setFound(null); void refresh() }} />
            ) : (
              <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">Tap a rack on the map, or find a product above.</div>
            )}
          </div>
        </div>
      )}
      {editing && <RackDialog rack={editing} others={racks.filter((r) => r.id !== editing.id)} onClose={() => setEditing(null)}
        onSaved={(r) => { setEditing(null); void refresh(); select(r.id) }} />}
      {adding && <AddProductDialog rack={adding.rack} shelf={adding.shelf} side={adding.side} onClose={() => setAdding(null)}
        onSaved={(slot) => { setAdding(null); mark(slot.shelf, slot.side); void qc.invalidateQueries({ queryKey: ['rack', adding.rack.id] }); void refresh() }} />}
    </div>
  )
}

/** A new rack: the next number, placed beside the last one. */
function newRack(racks: Rack[]): Partial<Rack> {
  const used = new Set(racks.map((r) => r.name.trim()))
  let n = racks.length + 1
  for (let i = 1; i <= racks.length + 1; i++) if (!used.has(String(i))) { n = i; break }
  const last = racks[racks.length - 1]
  return { name: String(n), x: last ? Math.min(59, last.x) : 1, y: last ? Math.min(59, last.y + last.d + 2) : 1, w: 4, d: 1, shelves: 4 }
}

// ---------------------------------------------------------------- find the product
function FindProduct({ onFound }: { onFound: (p: Place, name: string) => void }) {
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250)
    return () => clearTimeout(t)
  }, [q])
  const hits = useQuery({ queryKey: ['warehouse-search', term], queryFn: () => searchWarehouse(term), enabled: term.length >= 2 })
  const go = (p: Place, name: string) => {
    onFound(p, name)
    setQ('')
    setTerm('')
  }
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a product by name or SKU" className="h-10 pl-9" aria-label="Find a product" />
        {q && <button type="button" onClick={() => setQ('')} className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground" aria-label="Clear"><X className="size-4" /></button>}
      </div>
      {term.length >= 2 && (
        <ul className="mt-2 divide-y rounded-md border bg-card">
          {hits.isLoading && <li className="px-4 py-3 text-sm text-muted-foreground">Searching…</li>}
          {hits.data?.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">No product matches.</li>}
          {hits.data?.slice(0, 8).map((h) => <HitRow key={h.product_id} h={h} onGo={go} />)}
        </ul>
      )}
    </div>
  )
}

function HitRow({ h, onGo }: { h: SearchHit; onGo: (p: Place, name: string) => void }) {
  const own = h.variants.filter((v) => v.location)
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <Thumb src={h.image} className="size-11" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{h.name}</p>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {h.location && <PlaceChip place={h.location} onClick={() => onGo(h.location!, h.name)} />}
          {own.map((v) => <PlaceChip key={v.id} place={v.location!} prefix={v.title} onClick={() => onGo(v.location!, `${h.name} · ${v.title}`)} />)}
          {!h.location && !own.length && <span className="text-xs text-muted-foreground">No place yet: open a rack and put it there</span>}
        </div>
      </div>
    </li>
  )
}

function PlaceChip({ place, prefix, onClick }: { place: Place; prefix?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors hover:bg-muted">
      <MapPin className="size-3.5 text-brand" />{prefix ? `${prefix}: ` : ''}{placeLabel(place)}
    </button>
  )
}

// ---------------------------------------------------------------- one rack
function RackPanel({ rack, canEdit, mark, onMark, onAdd, onEdit, onDeleted }: {
  rack: Rack
  canEdit: boolean
  mark: Slot | null
  onMark: (shelf: number | null, side?: Side | null) => void
  onAdd: (shelf: number, side: Side | null) => void
  onEdit: () => void
  onDeleted: () => void
}) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  return (
    <div className="rounded-md border bg-card">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <div>
          <p className="font-medium">{rackTitle(rack.name)}</p>
          <p className="text-xs text-muted-foreground">{rack.shelves} shelves{rack.note ? ` · ${rack.note}` : ''}</p>
        </div>
        {canEdit && (
          <div className="flex gap-1">
            <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label="Edit rack"><Pencil /></Button>
            <Button variant="ghost" size="icon-sm" onClick={() => setConfirmDelete(true)} aria-label="Delete rack"><Trash2 /></Button>
          </div>
        )}
      </div>
      <ShelfProducts rack={rack} canEdit={canEdit} mark={mark} onMark={onMark} onAdd={onAdd} flush />
      <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${rackTitle(rack.name)}?`} destructive confirmLabel="Delete"
        description="The places of the products on it are removed. The products themselves stay."
        onConfirm={async () => { await deleteRack(rack.id); onDeleted() }} />
    </div>
  )
}

/**
 * The products on each shelf, top shelf first. A shelf opens into Left, Middle and Right (as the rack is seen on the
 * map), each with its products, + Add and × to take one off; tapping a part marks it on the map.
 */
function ShelfProducts({ rack, canEdit, mark, onMark, onAdd, flush }: {
  rack: Rack
  canEdit: boolean
  mark: Slot | null
  onMark: (shelf: number | null, side?: Side | null) => void
  onAdd: (shelf: number, side: Side | null) => void
  /** Inside a card that already has a border. */
  flush?: boolean
}) {
  const qc = useQueryClient()
  const detail = useQuery({ queryKey: ['rack', rack.id], queryFn: () => rackDetail(rack.id) })
  const [toggled, setToggled] = useState<Record<number, boolean>>({})
  const [above, setAbove] = useState<number | null>(null)
  const remove = useMutation({
    mutationFn: (id: string) => deletePlace(id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['rack', rack.id] }); void qc.invalidateQueries({ queryKey: ['warehouse'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const items = detail.data?.items ?? []
  const shelves = Array.from({ length: rack.shelves }, (_, i) => rack.shelves - i)
  const loose = items.filter((i) => !i.shelf)
  const isOpen = (s: number, count: number) => toggled[s] ?? (count > 0 || mark?.shelf === s)

  if (detail.isLoading) return <div className="flex justify-center py-6"><Spinner /></div>
  return (
    <div className={cn('divide-y', !flush && 'rounded-md border')}>
      {shelves.map((s) => {
        const on = items.filter((i) => i.shelf === s)
        const open = isOpen(s, on.length)
        const lit = mark?.shelf === s
        return (
          <div key={s} className={cn('transition-colors', lit && 'bg-brand-soft/60')}>
            <div className="flex items-center gap-1.5 px-3 py-2">
              <button type="button" onClick={() => { setToggled((t) => ({ ...t, [s]: !open })); onMark(lit && !mark?.side ? null : s) }}
                aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-90')} />
                <span className={cn('text-xs font-medium', lit ? 'text-brand' : 'text-foreground')}>
                  Shelf {s}<span className="font-normal text-muted-foreground">{s === 1 ? ' · bottom' : s === rack.shelves ? ' · top' : ''}</span>
                </span>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{on.length || ''}</span>
              </button>
              {on.length > 0 && (
                <button type="button" onClick={() => { setAbove(s); onMark(s) }} title="See this shelf from above and move each product to where it sits"
                  aria-label={`Shelf ${s} from above`}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                  <Move className="size-3" /> Top view
                </button>
              )}
              {canEdit && (
                <button type="button" onClick={() => onAdd(s, null)} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand hover:underline">
                  <Plus className="size-3" /> Add
                </button>
              )}
            </div>
            <Expand open={open}>
              <div className="space-y-1 pb-2 pl-8 pr-3">
                {SIDES.map((side) => (
                  <SideRow key={side} label={SIDE_LABEL[side]} items={on.filter((i) => i.side === side)} canEdit={canEdit}
                    lit={lit && mark?.side === side} onMark={() => onMark(s, side)} onAdd={() => onAdd(s, side)} onRemove={(id) => remove.mutate(id)} />
                ))}
                {on.some((i) => !i.side) && (
                  <SideRow label="Anywhere on it" items={on.filter((i) => !i.side)} canEdit={canEdit} lit={false}
                    onMark={() => onMark(s, null)} onRemove={(id) => remove.mutate(id)} />
                )}
              </div>
            </Expand>
          </div>
        )
      })}
      {loose.length > 0 && (
        <div className="px-3 py-2">
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Any shelf</p>
          <ItemList items={loose} canEdit={canEdit} onRemove={(id) => remove.mutate(id)} />
        </div>
      )}
      {above !== null && (
        <ShelfAboveDialog rack={rack} shelf={above} items={items.filter((i) => i.shelf === above)} canEdit={canEdit}
          onAdd={() => onAdd(above, null)} onClose={() => setAbove(null)} />
      )}
    </div>
  )
}

/**
 * One shelf seen from above (the owner, 16 Dec 2026): every product on it at its spot; drag one to exactly where it sits
 * (its side follows). Packers see the same spot when they cannot find a product.
 */
function ShelfAboveDialog({ rack, shelf, items, canEdit, onAdd, onClose }: {
  rack: Rack; shelf: number; items: RackItem[]; canEdit: boolean; onAdd: () => void; onClose: () => void
}) {
  const qc = useQueryClient()
  const move = useMutation({
    mutationFn: ({ id, x, y }: { id: string; x: number; y: number }) => placeItem(id, x, y),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['rack', rack.id] }); void qc.invalidateQueries({ queryKey: ['warehouse'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-base">{placeLabel({ rack: rack.name, shelf })} from above</DialogTitle>
          <DialogDescription className="text-xs">
            {canEdit ? 'Drag each product to where it sits on the shelf. It is saved when you let go.' : 'Where each product sits on the shelf.'}
          </DialogDescription>
        </DialogHeader>
        {items.length
          ? <ShelfTop items={items} length={rack.w} depth={rack.d} onMove={canEdit ? (id, x, y) => move.mutate({ id, x, y }) : undefined} />
          : <p className="rounded-md border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">Nothing on this shelf yet.</p>}
        <ul className="grid gap-1 sm:grid-cols-2">
          {items.map((i) => (
            <li key={i.id} className="flex min-w-0 items-center gap-2 text-xs">
              <Thumb src={i.image} className="size-6" />
              <span className="min-w-0 flex-1 truncate">{i.name}{i.variant ? <span className="text-muted-foreground"> · {i.variant}</span> : ''}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">{i.side ? SIDE_LABEL[i.side] : 'Anywhere'}</span>
            </li>
          ))}
        </ul>
        {canEdit && (
          <div className="flex justify-end">
            <Button type="button" variant="outline" size="sm" onClick={onAdd}><Plus /> Add products</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** One part of a shelf (Left, Middle, Right) and what is on it. */
function SideRow({ label, items, canEdit, lit, onMark, onAdd, onRemove }: {
  label: string; items: RackItem[]; canEdit: boolean; lit: boolean; onMark: () => void; onAdd?: () => void; onRemove: (id: string) => void
}) {
  return (
    <div className={cn('rounded-md px-2 py-1.5 transition-colors', lit ? 'bg-brand-soft ring-1 ring-brand/40' : 'hover:bg-muted/50')}>
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={onMark} className={cn('text-[11px] font-medium', lit ? 'text-brand' : 'text-muted-foreground hover:text-foreground')}>
          {label}{!items.length && <span className="font-normal text-muted-foreground/70"> · empty</span>}
        </button>
        {canEdit && onAdd && (
          <button type="button" onClick={onAdd} aria-label={`Add a product on the ${label.toLowerCase()}`}
            className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><Plus className="size-3" /></button>
        )}
      </div>
      {items.length > 0 && <div className="mt-1"><ItemList items={items} canEdit={canEdit} onRemove={onRemove} /></div>}
    </div>
  )
}

function ItemList({ items, canEdit, onRemove }: { items: Array<{ id: string; name: string; variant: string | null; image: string | null }>; canEdit: boolean; onRemove: (id: string) => void }) {
  return (
    <ul className="space-y-1">
      {items.map((i) => (
        <li key={i.id} className="flex items-center gap-2">
          <Thumb src={i.image} className="size-7" />
          <span className="min-w-0 flex-1 truncate text-xs">{i.name}{i.variant ? <span className="text-muted-foreground"> · {i.variant}</span> : ''}</span>
          {canEdit && (
            <button type="button" onClick={() => onRemove(i.id)} aria-label={`Take ${i.name} off this shelf`}
              className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><X className="size-3.5" /></button>
          )}
        </li>
      ))}
    </ul>
  )
}

// ---------------------------------------------------------------- dialogs
/**
 * Add or change a rack by tapping (the owner, 16 Dec 2026): + and − for shelves, length and depth, tap the floor to put
 * it there, arrows to move it a square, Turn to swap length and depth. The other racks stay on the floor for reference.
 */
function RackDialog({ rack, others, onClose, onSaved }: { rack: Partial<Rack>; others: Rack[]; onClose: () => void; onSaved: (r: Rack) => void }) {
  const [f, setF] = useState({ name: rack.name ?? '', shelves: rack.shelves ?? 4, x: rack.x ?? 0, y: rack.y ?? 0, w: rack.w ?? 4, d: rack.d ?? 1, note: rack.note ?? '' })
  const [mode, setMode] = useState<'3d' | 'top'>('3d')
  const [mark, setMark] = useState<Slot | null>(null)
  const [adding, setAdding] = useState<Slot | null>(null)
  const qc = useQueryClient()
  const save = useMutation({ mutationFn: () => saveRack({ ...f, id: rack.id }), onSuccess: onSaved, onError: (e) => toast.error(toUserMessage(e)) })
  const set = (patch: Partial<typeof f>) => setF((o) => {
    const n = { ...o, ...patch }
    n.w = clamp(n.w, 1, 20)
    n.d = clamp(n.d, 1, 20)
    n.shelves = clamp(n.shelves, 1, 12)
    n.x = clamp(n.x, 0, 60 - n.w)
    n.y = clamp(n.y, 0, 60 - n.d)
    return n
  })
  const preview = useMemo(() => [...others, { id: 'editing', name: f.name || '?', x: f.x, y: f.y, w: f.w, d: f.d, shelves: f.shelves }], [others, f])
  const overlap = others.find((r) => f.x < r.x + r.w && r.x < f.x + f.w && f.y < r.y + r.d && r.y < f.y + f.d)

  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={rack.id ? `Edit ${rackTitle(rack.name ?? '')}` : 'Add a rack'} submitLabel={rack.id ? 'Save' : 'Add rack'}
      description={rack.id
        ? 'Tap the floor to move the rack, or a shelf’s left, middle or right to put a product there. One square is about one metre.'
        : 'Tap the floor to put the rack there. One square is about one metre.'} busy={save.isPending}
      disabled={!f.name.trim()} onSubmit={() => save.mutate()}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="rack-name">Rack number</Label>
          <Input id="rack-name" value={f.name} maxLength={30} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="3" className="h-8" />
        </div>
        <Stepper label="Shelves" value={f.shelves} min={1} max={12} onChange={(v) => set({ shelves: v })} />
      </div>

      <div className="relative rounded-md border bg-card p-2">
        <Warehouse3D racks={preview} selected="editing" shelf={mark?.shelf} side={mark?.side} zoom={false} view={mode}
          onSlot={rack.id && f.shelves === rack.shelves ? (sl) => { setMark(sl); setAdding(sl) } : undefined}
          onFloor={(x, y) => set({ x, y })} footprint={{ w: f.w, d: f.d }} />
        <ViewSwitch mode={mode} onChange={setMode} />
      </div>
      {overlap && <p className="-mt-1 text-xs text-amber-700 dark:text-amber-400">It stands on {rackTitle(overlap.name)}. Tap another spot or move it.</p>}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1.5">
          <span className="text-xs font-medium">Move</span>
          <div className="flex gap-1">
            <Nudge label="Move left" onClick={() => set({ x: f.x - 1 })}><ArrowLeft /></Nudge>
            <Nudge label="Move back" onClick={() => set({ y: f.y - 1 })}><ArrowUp /></Nudge>
            <Nudge label="Move forward" onClick={() => set({ y: f.y + 1 })}><ArrowDown /></Nudge>
            <Nudge label="Move right" onClick={() => set({ x: f.x + 1 })}><ArrowRight /></Nudge>
            <Nudge label="Turn" onClick={() => set({ w: f.d, d: f.w })}><RotateCw /></Nudge>
          </div>
        </div>
        <Stepper label="Length" value={f.w} min={1} max={20} unit="m" onChange={(v) => set({ w: v })} />
        <Stepper label="Depth" value={f.d} min={1} max={20} unit="m" onChange={(v) => set({ d: v })} />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="rack-note">Note (optional)</Label>
        <Input id="rack-note" value={f.note} maxLength={200} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Near the door" className="h-8" />
      </div>

      {rack.id ? (
        <div className="grid gap-1.5">
          <span className="text-xs font-medium">Products on each shelf</span>
          {f.shelves !== rack.shelves && <p className="text-[11px] text-muted-foreground">Save to use the new number of shelves here.</p>}
          <ShelfProducts rack={rack as Rack} canEdit mark={mark}
            onMark={(shelf, side) => setMark(shelf ? { shelf, side: side ?? null } : null)}
            onAdd={(shelf, side) => { setMark({ shelf, side }); setAdding({ shelf, side }) }} />
        </div>
      ) : <p className="text-xs text-muted-foreground">Once the rack is added, open it to put products on each shelf.</p>}
      {adding && rack.id && (
        <AddProductDialog rack={rack as Rack} shelf={adding.shelf} side={adding.side} onClose={() => setAdding(null)}
          onSaved={(sl) => {
            setAdding(null)
            setMark(sl)
            void qc.invalidateQueries({ queryKey: ['rack', rack.id] })
            void qc.invalidateQueries({ queryKey: ['warehouse'] })
          }} />
      )}
    </FormDialog>
  )
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** − value + : changed by tapping, no typing. */
function Stepper({ label, value, min, max, unit, onChange }: { label: string; value: number; min: number; max: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-xs font-medium">{label}</span>
      <div className="flex h-8 items-center rounded-md border">
        <button type="button" onClick={() => onChange(value - 1)} disabled={value <= min} aria-label={`Less ${label.toLowerCase()}`}
          className="flex h-full w-8 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40 [&_svg]:size-3.5"><Minus /></button>
        <span className="min-w-10 border-x px-1.5 text-center font-mono text-sm tabular-nums">{value}{unit ? <span className="text-[11px] text-muted-foreground"> {unit}</span> : ''}</span>
        <button type="button" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={`More ${label.toLowerCase()}`}
          className="flex h-full w-8 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40 [&_svg]:size-3.5"><Plus /></button>
      </div>
    </div>
  )
}

function Nudge({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      className="flex size-8 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [&_svg]:size-3.5">
      {children}
    </button>
  )
}

/**
 * Put products on a rack: tick one or several (each with all its sizes and colours, or one size or colour when only
 * one is ticked), then where: tap the shelf's left, middle or right on the rack, or choose them below. Opened from a
 * shelf, the map or Edit rack with that place already chosen.
 */
function AddProductDialog({ rack, shelf: startShelf, side: startSide, onClose, onSaved }: {
  rack: Rack; shelf: number; side: Side | null; onClose: () => void; onSaved: (slot: Slot) => void
}) {
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [picks, setPicks] = useState<SearchHit[]>([])
  const [variant, setVariant] = useState('all')
  const [slot, setSlot] = useState<Slot>({ shelf: Math.min(Math.max(1, startShelf), rack.shelves), side: startSide })
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 200)
    return () => clearTimeout(t)
  }, [q])
  const hits = useQuery({ queryKey: ['warehouse-search', term], queryFn: () => searchWarehouse(term) })
  const where = placeLabel({ rack: rack.name, shelf: slot.shelf, side: slot.side })
  const picked = new Set(picks.map((p) => p.product_id))
  const one = picks.length === 1 ? picks[0] : null
  const toggle = (h: SearchHit) => {
    setVariant('all')
    setPicks((o) => (o.some((p) => p.product_id === h.product_id) ? o.filter((p) => p.product_id !== h.product_id) : [...o, h].slice(0, 200)))
  }
  const save = useMutation({
    mutationFn: () => savePlaces(picks.map((p) => ({
      product_id: p.product_id, variant_id: one && variant !== 'all' ? variant : null, rack_id: rack.id, shelf: slot.shelf, side: slot.side,
    }))),
    onSuccess: () => {
      toast.success(one ? `${one.name}: ${where}` : `${picks.length} products on ${where}`)
      onSaved(slot)
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const rackOnly = useMemo(() => [{ id: rack.id, name: rack.name, x: 0, y: 0, w: rack.w, d: rack.d, shelves: rack.shelves }], [rack])

  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Put products on ${where}`}
      submitLabel={picks.length > 1 ? `Save ${picks.length} products` : 'Save'}
      busy={save.isPending} disabled={!picks.length} onSubmit={() => save.mutate()}>
      <div className="grid gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a product or SKU" autoFocus className="h-8" aria-label="Search a product" />
        <ul className="max-h-56 divide-y overflow-y-auto rounded-md border" aria-label="Products">
          {hits.isLoading && <li className="px-3 py-3 text-xs text-muted-foreground">Searching…</li>}
          {hits.data?.map((h) => {
            const on = picked.has(h.product_id)
            return (
              <li key={h.product_id}>
                <button type="button" onClick={() => toggle(h)} role="checkbox" aria-checked={on}
                  className={cn('flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors', on ? 'bg-brand-soft/60' : 'hover:bg-muted/60')}>
                  <span aria-hidden className={cn('flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
                    on ? 'border-brand bg-brand text-white' : 'border-border bg-background')}>
                    {on && <Check className="size-3" strokeWidth={3} />}
                  </span>
                  <Thumb src={h.image} className="size-8" />
                  <span className="min-w-0 flex-1 truncate text-sm">{h.name}</span>
                  {h.location && <span className="shrink-0 text-[11px] text-muted-foreground">{placeLabel(h.location)}</span>}
                </button>
              </li>
            )
          })}
          {hits.data?.length === 0 && <li className="px-3 py-3 text-xs text-muted-foreground">No product matches.</li>}
        </ul>
        {picks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium">{picks.length} chosen</span>
            {picks.map((p) => (
              <span key={p.product_id} className="inline-flex max-w-full items-center gap-1 rounded-md border bg-card py-0.5 pr-0.5 pl-1 text-xs">
                <Thumb src={p.image} className="size-4 rounded-sm border-0" />
                <span className="max-w-36 truncate">{p.name}</span>
                <button type="button" onClick={() => toggle(p)} aria-label={`Take ${p.name} out`}
                  className="flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-3" /></button>
              </span>
            ))}
            {picks.length > 1 && <button type="button" onClick={() => setPicks([])} className="text-xs text-muted-foreground hover:text-foreground hover:underline">Clear</button>}
          </div>
        )}
        {picks.some((p) => p.location) && (
          <p className="text-[11px] text-muted-foreground">
            {one ? `Now on ${placeLabel(one.location!)}. Saving moves it.` : 'Products that already have a place are moved here.'}
          </p>
        )}
        {one && one.variants.length > 1 && (
          <div className="grid gap-1.5">
            <Label>Size or colour</Label>
            <Select value={variant} onValueChange={setVariant}>
              <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All of them</SelectItem>
                {one.variants.map((v) => <SelectItem key={v.id} value={v.id}>{v.title}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      <div className="grid gap-1.5">
        <span className="text-xs font-medium">Where on the rack <span className="font-normal text-muted-foreground">· tap the shelf’s left, middle or right</span></span>
        <div className="rounded-md border bg-card p-1.5">
          <Warehouse3D racks={rackOnly} selected={rack.id} shelf={slot.shelf} side={slot.side} onSlot={(sl) => setSlot(sl)} />
        </div>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <Stepper label="Shelf" value={slot.shelf} min={1} max={rack.shelves} onChange={(v) => setSlot((o) => ({ ...o, shelf: v }))} />
          <div className="grid gap-1.5">
            <span className="text-xs font-medium">Side</span>
            <div className="flex h-8 overflow-hidden rounded-md border text-xs">
              {[...SIDES, null].map((sd) => (
                <button key={sd ?? 'any'} type="button" onClick={() => setSlot((o) => ({ ...o, side: sd }))} aria-pressed={slot.side === sd}
                  className={cn('px-2.5 transition-colors not-first:border-l', slot.side === sd ? 'bg-brand-soft font-medium text-brand' : 'text-muted-foreground hover:bg-muted')}>
                  {sd ? SIDE_LABEL[sd] : 'Anywhere'}
                </button>
              ))}
            </div>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">To set exactly where each one sits, use the shelf’s “Top view” after saving.</p>
      </div>
    </FormDialog>
  )
}

function Thumb({ src, className }: { src: string | null; className?: string }) {
  const [broken, setBroken] = useState(false)
  return (
    <span className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted', className)}>
      {src && !broken
        ? <img src={src} alt="" loading="lazy" className="size-full object-cover" onError={() => setBroken(true)} />
        : <Package className="size-1/2 text-muted-foreground/60" strokeWidth={1.5} />}
    </span>
  )
}
