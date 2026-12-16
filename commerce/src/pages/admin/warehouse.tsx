import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, MapPin, Minus, Package, Pencil, Plus, RotateCw, Search, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { FormDialog } from '@/components/common/form-dialog'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { placeLabel, rackTitle, Warehouse3D } from '@/features/warehouse/warehouse-3d'
import { ViewSwitch } from '@/features/warehouse/where-dialog'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { deletePlace, deleteRack, type Place, type Rack, rackDetail, saveRack, savePlaces, type SearchHit, searchWarehouse, warehouseView } from '@/services/warehouse'

/**
 * The warehouse map (16 Dec 2026, the owner): racks on the floor in 3D, numbered, with the products the team put on
 * each shelf. "Find the product" moves the view to its rack and marks the shelf. Places are set by hand; nothing here
 * costs anything to use.
 */
export default function WarehousePage() {
  const qc = useQueryClient()
  const view = useQuery({ queryKey: ['warehouse'], queryFn: warehouseView })
  const [selected, setSelected] = useState<string | null>(null)
  const [litShelf, setLitShelf] = useState<number | null>(null)
  const [found, setFound] = useState<string | null>(null)
  const [mode, setMode] = useState<'3d' | 'top'>('3d')
  const [editing, setEditing] = useState<Partial<Rack> | null>(null)
  const map = useRef<HTMLDivElement>(null)
  const racks = view.data?.racks ?? []
  const rack = racks.find((r) => r.id === selected) ?? null
  const refresh = () => qc.invalidateQueries({ queryKey: ['warehouse'] })

  const select = (id: string | null, shelf: number | null = null) => {
    setSelected(id)
    setLitShelf(shelf)
  }
  const goTo = (p: Place, name: string) => {
    select(p.rack_id, p.shelf)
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
              <Warehouse3D racks={racks} selected={selected} shelf={litShelf} view={mode}
                onSelect={(id) => { setFound(null); select(id === selected ? null : id) }}
                onFloor={view.data?.can_edit && !selected ? (x, y) => setEditing({ ...newRack(racks), x, y }) : undefined}
                footprint={{ w: 4, d: 1 }} />
              <ViewSwitch mode={mode} onChange={setMode} />
            </div>
            <p className="text-xs text-muted-foreground">
              <span className="font-mono tabular-nums">{view.data?.placed ?? 0}</span> of <span className="font-mono tabular-nums">{view.data?.products ?? 0}</span> products have a place. Tap a rack to see what is on it{view.data?.can_edit ? ', or empty floor to add a rack there' : ''}.
            </p>
          </div>
          <div className="min-w-0">
            {rack ? (
              <RackPanel key={rack.id} rack={rack} canEdit={!!view.data?.can_edit} litShelf={litShelf} onShelf={setLitShelf}
                onEdit={() => setEditing(rack)} onChanged={refresh} onDeleted={() => { select(null); setFound(null); void refresh() }} />
            ) : (
              <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">Tap a rack on the map, or find a product above.</div>
            )}
          </div>
        </div>
      )}
      {editing && <RackDialog rack={editing} others={racks.filter((r) => r.id !== editing.id)} onClose={() => setEditing(null)}
        onSaved={(r) => { setEditing(null); void refresh(); select(r.id) }} />}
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
function RackPanel({ rack, canEdit, litShelf, onShelf, onEdit, onChanged, onDeleted }: {
  rack: Rack
  canEdit: boolean
  litShelf: number | null
  onShelf: (s: number | null) => void
  onEdit: () => void
  onChanged: () => void
  onDeleted: () => void
}) {
  const qc = useQueryClient()
  const detail = useQuery({ queryKey: ['rack', rack.id], queryFn: () => rackDetail(rack.id) })
  const [adding, setAdding] = useState<number | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['rack', rack.id] })
    onChanged()
  }
  const remove = useMutation({ mutationFn: (id: string) => deletePlace(id), onSuccess: refresh, onError: (e) => toast.error(toUserMessage(e)) })
  const items = detail.data?.items ?? []
  const shelves = Array.from({ length: rack.shelves }, (_, i) => rack.shelves - i)
  const loose = items.filter((i) => !i.shelf)

  return (
    <div className="rounded-md border bg-card">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <div>
          <p className="font-medium">{rackTitle(rack.name)}</p>
          <p className="text-xs text-muted-foreground">{rack.shelves} shelves · {items.length} product{items.length === 1 ? '' : 's'}{rack.note ? ` · ${rack.note}` : ''}</p>
        </div>
        {canEdit && (
          <div className="flex gap-1">
            <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label="Edit rack"><Pencil /></Button>
            <Button variant="ghost" size="icon-sm" onClick={() => setConfirmDelete(true)} aria-label="Delete rack"><Trash2 /></Button>
          </div>
        )}
      </div>
      <div className="divide-y">
        {shelves.map((s) => {
          const on = items.filter((i) => i.shelf === s)
          return (
            <div key={s} className={cn('px-4 py-2.5 transition-colors', litShelf === s && 'bg-brand-soft')}>
              <div className="mb-1 flex items-center justify-between gap-2">
                <button type="button" onClick={() => onShelf(litShelf === s ? null : s)} className={cn('text-xs font-medium', litShelf === s ? 'text-brand' : 'text-muted-foreground hover:text-foreground')}>
                  Shelf {s}{s === 1 ? ' (bottom)' : s === rack.shelves ? ' (top)' : ''}
                </button>
                {canEdit && <button type="button" onClick={() => setAdding(s)} className="text-xs text-muted-foreground hover:text-foreground">+ Add</button>}
              </div>
              {on.length ? <ItemList items={on} canEdit={canEdit} onRemove={(id) => remove.mutate(id)} /> : <p className="text-xs text-muted-foreground/70">Empty</p>}
            </div>
          )
        })}
        {loose.length > 0 && (
          <div className="px-4 py-2.5">
            <p className="mb-1 text-xs font-medium text-muted-foreground">Any shelf</p>
            <ItemList items={loose} canEdit={canEdit} onRemove={(id) => remove.mutate(id)} />
          </div>
        )}
      </div>
      {adding !== null && <AddProductDialog rack={rack} shelf={adding} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); refresh() }} />}
      <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${rackTitle(rack.name)}?`} destructive confirmLabel="Delete"
        description="The places of the products on it are removed. The products themselves stay."
        onConfirm={async () => { await deleteRack(rack.id); onDeleted() }} />
    </div>
  )
}

function ItemList({ items, canEdit, onRemove }: { items: Array<{ id: string; name: string; variant: string | null; image: string | null }>; canEdit: boolean; onRemove: (id: string) => void }) {
  return (
    <ul className="space-y-1.5">
      {items.map((i) => (
        <li key={i.id} className="flex items-center gap-2.5">
          <Thumb src={i.image} className="size-9" />
          <span className="min-w-0 flex-1 truncate text-sm">{i.name}{i.variant ? <span className="text-muted-foreground"> · {i.variant}</span> : ''}</span>
          {canEdit && <Button variant="ghost" size="icon-sm" onClick={() => onRemove(i.id)} aria-label={`Take ${i.name} off this rack`}><X /></Button>}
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
  const [markShelf, setMarkShelf] = useState<number | null>(null)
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
      description="Tap the floor to put the rack there. One square is about one metre." busy={save.isPending}
      disabled={!f.name.trim()} onSubmit={() => save.mutate()}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="rack-name">Rack number</Label>
          <Input id="rack-name" value={f.name} maxLength={30} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="3" className="h-8" />
        </div>
        <Stepper label="Shelves" value={f.shelves} min={1} max={12} onChange={(v) => set({ shelves: v })} />
      </div>

      <div className="relative rounded-md border bg-card p-2">
        <Warehouse3D racks={preview} selected="editing" shelf={markShelf} zoom={false} view={mode}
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

      {rack.id
        ? <ShelfProducts rack={rack as Rack} unsavedShelves={f.shelves} marked={markShelf} onMark={setMarkShelf} />
        : <p className="text-xs text-muted-foreground">Once the rack is added, open it to put products on each shelf.</p>}
    </FormDialog>
  )
}

/** Edit rack → the products on each shelf, top shelf first, with + Add product per shelf; tapping a shelf marks it on the picture. */
function ShelfProducts({ rack, unsavedShelves, marked, onMark }: { rack: Rack; unsavedShelves: number; marked: number | null; onMark: (s: number | null) => void }) {
  const qc = useQueryClient()
  const detail = useQuery({ queryKey: ['rack', rack.id], queryFn: () => rackDetail(rack.id) })
  const [adding, setAdding] = useState<number | null>(null)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['rack', rack.id] })
    void qc.invalidateQueries({ queryKey: ['warehouse'] })
  }
  const remove = useMutation({ mutationFn: (id: string) => deletePlace(id), onSuccess: refresh, onError: (e) => toast.error(toUserMessage(e)) })
  const items = detail.data?.items ?? []
  const shelves = Array.from({ length: rack.shelves }, (_, i) => rack.shelves - i)
  const loose = items.filter((i) => !i.shelf)
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium">Products on each shelf</span>
        <span className="text-[11px] text-muted-foreground">{items.length} product{items.length === 1 ? '' : 's'}</span>
      </div>
      {unsavedShelves !== rack.shelves && <p className="text-[11px] text-muted-foreground">Save to use the new number of shelves here.</p>}
      <div className="divide-y rounded-md border">
        {shelves.map((s) => {
          const on = items.filter((i) => i.shelf === s)
          return (
            <div key={s} className={cn('px-3 py-2 transition-colors', marked === s && 'bg-brand-soft')}>
              <div className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => onMark(marked === s ? null : s)}
                  className={cn('text-xs font-medium', marked === s ? 'text-brand' : 'text-muted-foreground hover:text-foreground')}>
                  Shelf {s}{s === 1 ? ' (bottom)' : s === rack.shelves ? ' (top)' : ''}
                </button>
                <button type="button" onClick={() => { onMark(s); setAdding(s) }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"><Plus className="size-3" /> Add product</button>
              </div>
              {on.length > 0 && <div className="mt-1.5"><ItemList items={on} canEdit onRemove={(id) => remove.mutate(id)} /></div>}
            </div>
          )
        })}
        {loose.length > 0 && (
          <div className="px-3 py-2">
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Any shelf</p>
            <ItemList items={loose} canEdit onRemove={(id) => remove.mutate(id)} />
          </div>
        )}
      </div>
      {adding !== null && <AddProductDialog rack={rack} shelf={adding} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); refresh() }} />}
    </div>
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

function AddProductDialog({ rack, shelf: start, onClose, onSaved }: { rack: Rack; shelf: number; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState('')
  const [pick, setPick] = useState<SearchHit | null>(null)
  const [variant, setVariant] = useState('all')
  const [shelf, setShelf] = useState(String(start))
  const hits = useQuery({ queryKey: ['warehouse-search', q.trim()], queryFn: () => searchWarehouse(q.trim()), enabled: !pick })
  const save = useMutation({
    mutationFn: () => savePlaces([{ product_id: pick!.product_id, variant_id: variant === 'all' ? null : variant, rack_id: rack.id, shelf: Number(shelf) }]),
    onSuccess: () => { toast.success(`${pick!.name}: ${rackTitle(rack.name)} · Shelf ${shelf}`); onSaved() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Put a product on ${rackTitle(rack.name)}`} submitLabel="Save"
      busy={save.isPending} disabled={!pick} onSubmit={() => save.mutate()}>
      {!pick ? (
        <div className="grid gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a product or SKU" autoFocus />
          <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
            {hits.data?.map((h) => (
              <li key={h.product_id}>
                <button type="button" onClick={() => setPick(h)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-muted/60">
                  <Thumb src={h.image} className="size-9" />
                  <span className="min-w-0 flex-1 truncate text-sm">{h.name}</span>
                  {h.location && <span className="shrink-0 text-xs text-muted-foreground">{placeLabel(h.location)}</span>}
                </button>
              </li>
            ))}
            {hits.data?.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">No product matches.</li>}
          </ul>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-3 rounded-md border p-2">
            <Thumb src={pick.image} className="size-12" />
            <p className="min-w-0 flex-1 text-sm font-medium">{pick.name}</p>
            <Button type="button" variant="ghost" size="sm" onClick={() => setPick(null)}>Change</Button>
          </div>
          {pick.location && <p className="text-xs text-muted-foreground">Now on {placeLabel(pick.location)}. Saving moves it here.</p>}
          <div className="grid grid-cols-2 gap-3">
            {pick.variants.length > 1 && (
              <div className="grid gap-1.5">
                <Label>Size or colour</Label>
                <Select value={variant} onValueChange={setVariant}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All of them</SelectItem>
                    {pick.variants.map((v) => <SelectItem key={v.id} value={v.id}>{v.title}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="grid gap-1.5">
              <Label>Shelf</Label>
              <Select value={shelf} onValueChange={setShelf}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Array.from({ length: rack.shelves }, (_, i) => rack.shelves - i).map((s) => (
                    <SelectItem key={s} value={String(s)}>Shelf {s}{s === 1 ? ' (bottom)' : s === rack.shelves ? ' (top)' : ''}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </>
      )}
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
