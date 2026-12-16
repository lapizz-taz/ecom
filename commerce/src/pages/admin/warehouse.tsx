import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, Check, MapPin, Package, Pencil, Plus, Search, Sparkles, Trash2, X } from 'lucide-react'
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { FormDialog } from '@/components/common/form-dialog'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { placeLabel, Warehouse3D } from '@/features/warehouse/warehouse-3d'
import { PhotoMark, WhereDialog } from '@/features/warehouse/where-dialog'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  addRackPhoto, type AiFind, deletePlace, deleteRack, type Place, type Rack, rackDetail, saveRack, savePlaces, scanRackPhoto,
  type SearchHit, searchWarehouse, setWarehouseAi, shrinkPhoto, warehouseView,
} from '@/services/warehouse'

/**
 * The warehouse map (16 Dec 2026, the owner): racks on the floor in 3D, where every product sits (rack and shelf, a
 * mark on the rack's photo), "Where is it" for any product, and AI rack photos that find the products on a rack (off
 * until a manager turns them on: each scan is an AI call).
 */
export default function WarehousePage() {
  const qc = useQueryClient()
  const view = useQuery({ queryKey: ['warehouse'], queryFn: warehouseView })
  const [selected, setSelected] = useState<string | null>(null)
  const [litShelf, setLitShelf] = useState<number | null>(null)
  const [mode, setMode] = useState<'3d' | 'top'>('3d')
  const [editing, setEditing] = useState<Partial<Rack> | null>(null)
  const racks = view.data?.racks ?? []
  const rack = racks.find((r) => r.id === selected) ?? null
  const refresh = () => qc.invalidateQueries({ queryKey: ['warehouse'] })

  const select = (id: string | null, shelf: number | null = null) => {
    setSelected(id)
    setLitShelf(shelf)
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Warehouse map" description="Where every product sits: racks, shelves and photos. Packers see it on each item."
        actions={view.data?.can_edit && <Button onClick={() => setEditing({ name: nextName(racks), x: 1, y: 1, w: 3, d: 1, shelves: 4 })}><Plus /> Add rack</Button>} />

      <WhereSearch onFound={(p) => select(p.rack_id, p.shelf)} />

      {view.isLoading ? <div className="flex justify-center py-16"><Spinner /></div> : !racks.length ? (
        <div className="rounded-md border bg-card">
          <EmptyState icon={<MapPin />} title="Draw your warehouse" description="Add each rack with its place on the floor and how many shelves it has. Then put products on the shelves, by hand or from a photo."
            action={view.data?.can_edit && <Button onClick={() => setEditing({ name: 'A', x: 1, y: 1, w: 3, d: 1, shelves: 4 })}><Plus /> Add the first rack</Button>} />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="space-y-2">
            <div className="relative rounded-md border bg-card p-2 sm:p-3">
              <Warehouse3D racks={racks} selected={selected} shelf={litShelf} view={mode} onSelect={(id) => select(id === selected ? null : id)} />
              <div className="absolute top-2 right-2 flex rounded-md border bg-background p-0.5 text-xs">
                {(['3d', 'top'] as const).map((m) => (
                  <button key={m} type="button" onClick={() => setMode(m)}
                    className={cn('rounded px-2 py-1 transition-colors', mode === m ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground')}>
                    {m === '3d' ? '3D' : 'From above'}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              <span className="font-mono tabular-nums">{view.data?.placed ?? 0}</span> of <span className="font-mono tabular-nums">{view.data?.products ?? 0}</span> products have a place. Tap a rack to see what is on it.
            </p>
          </div>
          <div className="min-w-0 space-y-4">
            {rack ? (
              <RackPanel key={rack.id} rack={rack} canEdit={!!view.data?.can_edit} ai={view.data!.ai}
                litShelf={litShelf} onShelf={setLitShelf} onEdit={() => setEditing(rack)} onChanged={refresh}
                onDeleted={() => { select(null); void refresh() }} />
            ) : (
              <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">Tap a rack on the map, or search a product above.</div>
            )}
            {view.data && <AiCard ai={view.data.ai} canSwitch={view.data.can_switch} onChanged={refresh} />}
          </div>
        </div>
      )}
      {!racks.length && view.data && <AiCard ai={view.data.ai} canSwitch={view.data.can_switch} onChanged={refresh} />}
      {editing && <RackDialog rack={editing} onClose={() => setEditing(null)} onSaved={(r) => { setEditing(null); void refresh(); select(r.id) }} />}
    </div>
  )
}

const nextName = (racks: Rack[]) => {
  for (let i = 0; i < 26; i++) {
    const n = String.fromCharCode(65 + i)
    if (!racks.some((r) => r.name === n)) return n
  }
  return `R${racks.length + 1}`
}

// ---------------------------------------------------------------- "Where is it"
function WhereSearch({ onFound }: { onFound: (p: Place) => void }) {
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [where, setWhere] = useState<{ place: Place; name: string } | null>(null)
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250)
    return () => clearTimeout(t)
  }, [q])
  const hits = useQuery({ queryKey: ['warehouse-search', term], queryFn: () => searchWarehouse(term), enabled: term.length >= 2 })
  const show = (p: Place, name: string) => {
    onFound(p)
    setWhere({ place: p, name })
  }
  return (
    <div className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Where is it? Search a product or SKU" className="h-10 pl-9" aria-label="Search a product" />
        {q && <button type="button" onClick={() => setQ('')} className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground" aria-label="Clear"><X className="size-4" /></button>}
      </div>
      {term.length >= 2 && (
        <ul className="mt-2 divide-y rounded-md border bg-card">
          {hits.isLoading && <li className="px-4 py-3 text-sm text-muted-foreground">Searching…</li>}
          {hits.data?.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">No product matches.</li>}
          {hits.data?.slice(0, 8).map((h) => <HitRow key={h.product_id} h={h} onShow={show} />)}
        </ul>
      )}
      <WhereDialog place={where?.place ?? null} product={where?.name} open={!!where} onOpenChange={(o) => !o && setWhere(null)} />
    </div>
  )
}

function HitRow({ h, onShow }: { h: SearchHit; onShow: (p: Place, name: string) => void }) {
  const own = h.variants.filter((v) => v.location)
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <Thumb src={h.image} className="size-11" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{h.name}</p>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {h.location && <PlaceChip place={h.location} onClick={() => onShow(h.location!, h.name)} />}
          {own.map((v) => <PlaceChip key={v.id} place={v.location!} prefix={v.title} onClick={() => onShow(v.location!, `${h.name} · ${v.title}`)} />)}
          {!h.location && !own.length && <span className="text-xs text-muted-foreground">No place yet</span>}
        </div>
      </div>
    </li>
  )
}

function PlaceChip({ place, prefix, onClick }: { place: Place; prefix?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs transition-colors hover:bg-muted">
      <MapPin className="size-3 text-brand" />{prefix ? `${prefix}: ` : ''}{placeLabel(place)}
    </button>
  )
}

// ---------------------------------------------------------------- one rack
function RackPanel({ rack, canEdit, ai, litShelf, onShelf, onEdit, onChanged, onDeleted }: {
  rack: Rack
  canEdit: boolean
  ai: { feature: boolean; on: boolean; used: number; limit: number }
  litShelf: number | null
  onShelf: (s: number | null) => void
  onEdit: () => void
  onChanged: () => void
  onDeleted: () => void
}) {
  const qc = useQueryClient()
  const detail = useQuery({ queryKey: ['rack', rack.id], queryFn: () => rackDetail(rack.id) })
  const file = useRef<HTMLInputElement>(null)
  const [adding, setAdding] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [review, setReview] = useState<{ photoId: string; image: string; found: AiFind[]; description: string } | null>(null)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['rack', rack.id] })
    onChanged()
  }
  const upload = useMutation({
    mutationFn: async (f: File) => {
      const small = await shrinkPhoto(f)
      const saved = await addRackPhoto(rack.id, small.image, small.width, small.height)
      return { id: saved.id, image: small.image }
    },
    onSuccess: async (p) => {
      refresh()
      if (ai.feature && ai.on) await scan.mutateAsync(p).catch(() => null)
      else toast.success('Photo saved')
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const scan = useMutation({
    mutationFn: async (p: { id: string; image: string }) => ({ ...(await scanRackPhoto(p.id)), image: p.image }),
    onSuccess: (r) => {
      onChanged()
      if (!r.found.length) toast.info('The AI found none of your products on this photo')
      setReview({ photoId: r.photo_id, image: r.image, found: r.found, description: r.description })
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const remove = useMutation({ mutationFn: (id: string) => deletePlace(id), onSuccess: refresh, onError: (e) => toast.error(toUserMessage(e)) })
  const d = detail.data
  const items = d?.items ?? []
  const shelves = Array.from({ length: rack.shelves }, (_, i) => rack.shelves - i)
  const busy = upload.isPending || scan.isPending
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) upload.mutate(f)
  }

  return (
    <div className="rounded-md border bg-card">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <div>
          <p className="font-medium">Rack <span className="font-mono">{rack.name}</span></p>
          <p className="text-xs text-muted-foreground">{rack.shelves} shelves · {items.length} product{items.length === 1 ? '' : 's'}{rack.note ? ` · ${rack.note}` : ''}</p>
        </div>
        {canEdit && (
          <div className="flex gap-1">
            <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label="Edit rack"><Pencil /></Button>
            <Button variant="ghost" size="icon-sm" onClick={() => setConfirmDelete(true)} aria-label="Delete rack"><Trash2 /></Button>
          </div>
        )}
      </div>
      <div className="space-y-3 p-4">
        {d?.photo
          ? <PhotoMark image={d.photo.image} box={null} />
          : <div className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No photo of this rack yet.</div>}
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <input ref={file} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFile} />
            <Button variant="outline" size="sm" disabled={busy} onClick={() => file.current?.click()}>
              {busy ? <Spinner /> : <Camera />} {scan.isPending ? 'The AI is looking…' : ai.feature && ai.on ? 'Photo and find products' : 'Add a photo'}
            </Button>
            {ai.feature && ai.on && d?.photo && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => scan.mutate({ id: d.photo!.id, image: d.photo!.image })}><Sparkles /> Find products with AI</Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setAdding(true)}><Plus /> Put a product here</Button>
          </div>
        )}
        <div className="divide-y rounded-md border">
          {shelves.map((s) => {
            const on = items.filter((i) => i.shelf === s)
            return (
              <div key={s} className={cn('px-3 py-2', litShelf === s && 'bg-brand-soft')}>
                <button type="button" onClick={() => onShelf(litShelf === s ? null : s)} className="mb-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                  Shelf {s}{s === 1 ? ' (bottom)' : s === rack.shelves ? ' (top)' : ''}
                </button>
                {on.length ? (
                  <ul className="space-y-1.5">
                    {on.map((i) => (
                      <li key={i.id} className="flex items-center gap-2.5">
                        <Thumb src={i.image} className="size-9" />
                        <span className="min-w-0 flex-1 truncate text-sm">{i.name}{i.variant ? <span className="text-muted-foreground"> · {i.variant}</span> : ''}</span>
                        {i.source === 'AI' && <span className="text-[11px] text-muted-foreground">AI</span>}
                        {canEdit && <Button variant="ghost" size="icon-sm" onClick={() => remove.mutate(i.id)} aria-label={`Remove ${i.name} from this rack`}><X /></Button>}
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-xs text-muted-foreground/70">Empty</p>}
              </div>
            )
          })}
          {items.some((i) => !i.shelf) && (
            <div className="px-3 py-2">
              <p className="mb-1 text-xs font-medium text-muted-foreground">Any shelf</p>
              <ul className="space-y-1.5">
                {items.filter((i) => !i.shelf).map((i) => (
                  <li key={i.id} className="flex items-center gap-2.5">
                    <Thumb src={i.image} className="size-9" />
                    <span className="min-w-0 flex-1 truncate text-sm">{i.name}</span>
                    {canEdit && <Button variant="ghost" size="icon-sm" onClick={() => remove.mutate(i.id)} aria-label={`Remove ${i.name}`}><X /></Button>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
      {adding && <AddProductDialog rack={rack} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh() }} />}
      {review && <ReviewDialog rack={rack} review={review} onClose={() => setReview(null)} onSaved={() => { setReview(null); refresh() }} />}
      <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete rack ${rack.name}?`} destructive confirmLabel="Delete"
        description="Its photos and the places of the products on it are removed. The products themselves stay."
        onConfirm={async () => { await deleteRack(rack.id); onDeleted() }} />
    </div>
  )
}

// ---------------------------------------------------------------- dialogs
function RackDialog({ rack, onClose, onSaved }: { rack: Partial<Rack>; onClose: () => void; onSaved: (r: Rack) => void }) {
  const [f, setF] = useState({ name: rack.name ?? '', shelves: rack.shelves ?? 4, x: rack.x ?? 0, y: rack.y ?? 0, w: rack.w ?? 3, d: rack.d ?? 1, note: rack.note ?? '' })
  const save = useMutation({ mutationFn: () => saveRack({ ...f, id: rack.id }), onSuccess: onSaved, onError: (e) => toast.error(toUserMessage(e)) })
  const num = (k: 'shelves' | 'x' | 'y' | 'w' | 'd', min: number, max: number, label: string) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`rack-${k}`}>{label}</Label>
      <Input id={`rack-${k}`} type="number" inputMode="numeric" min={min} max={max} value={f[k]}
        onChange={(e) => setF({ ...f, [k]: Math.min(max, Math.max(min, Number(e.target.value) || min)) })} />
    </div>
  )
  const preview = useMemo(() => [{ id: 'p', name: f.name || '?', x: f.x, y: f.y, w: f.w, d: f.d, shelves: f.shelves }], [f])
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={rack.id ? `Edit rack ${rack.name}` : 'Add a rack'} submitLabel={rack.id ? 'Save' : 'Add rack'}
      description="Its name as written on the rack, how many shelves, and where it stands (one square is about one metre)." busy={save.isPending}
      disabled={!f.name.trim()} onSubmit={() => save.mutate()}>
      <div className="grid grid-cols-2 gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="rack-name">Name</Label>
          <Input id="rack-name" value={f.name} maxLength={30} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="A, B2, Shoes" />
        </div>
        {num('shelves', 1, 12, 'Shelves')}
        {num('x', 0, 59, 'From the left')}
        {num('y', 0, 59, 'From the back')}
        {num('w', 1, 20, 'Length')}
        {num('d', 1, 20, 'Depth')}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="rack-note">Note (optional)</Label>
        <Input id="rack-note" value={f.note} maxLength={200} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Near the door" />
      </div>
      <div className="rounded-md border p-2"><Warehouse3D racks={preview} selected="p" /></div>
    </FormDialog>
  )
}

function AddProductDialog({ rack, onClose, onSaved }: { rack: Rack; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState('')
  const [pick, setPick] = useState<SearchHit | null>(null)
  const [variant, setVariant] = useState('all')
  const [shelf, setShelf] = useState(String(rack.shelves >= 2 ? 2 : 1))
  const hits = useQuery({ queryKey: ['warehouse-search', q.trim()], queryFn: () => searchWarehouse(q.trim()), enabled: !pick })
  const save = useMutation({
    mutationFn: () => savePlaces([{ product_id: pick!.product_id, variant_id: variant === 'all' ? null : variant, rack_id: rack.id, shelf: Number(shelf) }]),
    onSuccess: () => { toast.success(`${pick!.name} is on rack ${rack.name}`); onSaved() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Put a product on rack ${rack.name}`} submitLabel="Save place"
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
          {pick.location && <p className="text-xs text-muted-foreground">Now at {placeLabel(pick.location)}. Saving moves it here.</p>}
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

/** What the AI found on the photo: each with its mark, ticked when it is fairly sure; the team saves what is right. */
function ReviewDialog({ rack, review, onClose, onSaved }: {
  rack: Rack
  review: { photoId: string; image: string; found: AiFind[]; description: string }
  onClose: () => void
  onSaved: () => void
}) {
  const [rows, setRows] = useState(() => review.found.map((f) => ({ ...f, on: f.confidence >= 0.6 })))
  const [focus, setFocus] = useState<number | null>(rows.length ? 0 : null)
  const chosen = rows.filter((r) => r.on)
  const save = useMutation({
    mutationFn: () => savePlaces(chosen.map((r) => ({
      product_id: r.product_id, variant_id: r.variant_id, rack_id: rack.id, shelf: r.shelf, photo_id: review.photoId, box: r.box, source: 'AI' as const, confidence: r.confidence,
    }))),
    onSuccess: (r) => { toast.success(`${r.saved} product${r.saved === 1 ? '' : 's'} placed on rack ${rack.name}`); onSaved() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <FormDialog open wide onOpenChange={(o) => !o && onClose()} title={`What the AI found on rack ${rack.name}`} submitLabel={`Save ${chosen.length}`}
      description={review.description || 'Check each one: untick what is wrong, fix the shelf, then save.'} busy={save.isPending} disabled={!chosen.length} onSubmit={() => save.mutate()}>
      <PhotoMark image={review.image} box={focus !== null ? rows[focus]?.box : null} />
      {rows.length ? (
        <ul className="divide-y rounded-md border">
          {rows.map((r, i) => (
            <li key={r.product_id} className={cn('flex items-center gap-2.5 px-3 py-2', focus === i && 'bg-muted/60')} onMouseEnter={() => setFocus(i)} onFocus={() => setFocus(i)}>
              <button type="button" role="checkbox" aria-checked={r.on} aria-label={`Keep ${r.name}`} onClick={() => setRows(rows.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}
                className={cn('flex size-5 shrink-0 items-center justify-center rounded border transition-colors', r.on ? 'border-brand bg-brand text-brand-foreground' : 'bg-background')}>
                {r.on && <Check className="size-3.5" strokeWidth={3} />}
              </button>
              <Thumb src={r.image} className="size-10" />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setFocus(i)}>
                <p className="truncate text-sm font-medium">{r.name}{r.variant ? <span className="text-muted-foreground"> · {r.variant}</span> : ''}</p>
                <p className="text-xs text-muted-foreground">{Math.round(r.confidence * 100)}% sure{r.checked ? ' · matched with its photo' : ''}</p>
              </button>
              <Select value={r.shelf ? String(r.shelf) : 'any'} onValueChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, shelf: v === 'any' ? null : Number(v) } : x)))}>
                <SelectTrigger className="h-8 w-28 shrink-0 text-xs" aria-label="Shelf"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any shelf</SelectItem>
                  {Array.from({ length: rack.shelves }, (_, k) => rack.shelves - k).map((s) => <SelectItem key={s} value={String(s)}>Shelf {s}</SelectItem>)}
                </SelectContent>
              </Select>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">None of your products could be seen. Try a closer, brighter photo, or put products here by hand.</p>}
    </FormDialog>
  )
}

// ---------------------------------------------------------------- AI rack photos switch
function AiCard({ ai, canSwitch, onChanged }: { ai: { feature: boolean; on: boolean; used: number; limit: number }; canSwitch: boolean; onChanged: () => void }) {
  const set = useMutation({ mutationFn: (on: boolean) => setWarehouseAi(on), onSuccess: onChanged, onError: (e) => toast.error(toUserMessage(e)) })
  return (
    <div className="flex items-start justify-between gap-4 rounded-md border bg-card px-4 py-4">
      <label htmlFor="warehouse-ai" className="min-w-0 flex-1 cursor-pointer">
        <span className="flex items-center gap-1.5 text-sm font-medium"><Sparkles className="size-4 text-muted-foreground" /> AI rack photos</span>
        <span className="mt-1 block text-[13px] leading-5 text-muted-foreground">
          {!ai.feature
            ? 'Not in your plan. Please contact Fullfilio support.'
            : `Photograph a rack and the AI finds which of your products are on it and on which shelf. Each photo is one AI scan: ${ai.used} of ${ai.limit} used this month.`}
        </span>
        {!canSwitch && ai.feature && <span className="mt-1 block text-xs text-muted-foreground">An owner or manager turns this on.</span>}
      </label>
      <Switch id="warehouse-ai" className="mt-0.5 shrink-0" checked={ai.feature && ai.on} disabled={!ai.feature || !canSwitch || set.isPending} onCheckedChange={(v) => set.mutate(v)} />
    </div>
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
