import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { type Column, DataTable } from '@/components/common/data-table'
import { Field } from '@/components/common/field'
import { FormDialog } from '@/components/common/form-dialog'
import { SearchInput } from '@/components/common/search-input'
import { EmptyState, Spinner } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { chatLink, Choice, PageHead, Panel, Waiting } from '@/features/ai-messaging/parts'
import { useUrlState } from '@/hooks/use-url-state'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatMoney, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
  aiBookingHistory, aiBookings, aiBookingSave, aiBookingSet, aiBusinessSave, aiBusinessView, aiServiceDelete, aiServiceSave, aiSlots,
  type Booking, BOOKING_STATUS, type Business, type BusinessType, type BusinessView, DAYS, dhaka, type Service,
} from '@/services/ai-business'

const TYPES: Array<{ key: BusinessType; title: string; text: string }> = [
  { key: 'PRODUCT', title: 'Products', text: 'You sell things and deliver them. The AI shows products, checks price and stock, and takes orders.' },
  { key: 'SERVICE', title: 'Services', text: 'You sell your time: a salon, a clinic, a studio, repairs, classes. The AI answers about services and takes bookings.' },
  { key: 'BOTH', title: 'Both', text: 'Products to deliver and services to book. The AI takes orders and bookings.' },
]
const length = (m: number) => (m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`)
/** Today in Bangladesh, "YYYY-MM-DD". */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

function Rule({ label, hint, checked, onChange, disabled }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start gap-3 py-2.5', disabled && 'opacity-60')}>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} className="mt-0.5" />
      <span className="min-w-0"><span className="block text-sm font-medium">{label}</span><span className="block text-sm text-muted-foreground">{hint}</span></span>
    </label>
  )
}

// ---------------------------------------------------------------- general
function General({ view }: { view: BusinessView }) {
  const qc = useQueryClient()
  const [b, setB] = useState<Business>(view.business)
  useEffect(() => setB(view.business), [view.business])
  const save = useMutation({
    mutationFn: () => aiBusinessSave(b),
    onSuccess: () => { toast.success('Business settings saved'); void qc.invalidateQueries({ queryKey: ['ai-business'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const set = (patch: Partial<Business>) => setB((old) => ({ ...old, ...patch }))
  const hours = (day: string, v: [string, string] | undefined) => set({ hours: { ...b.hours, [day]: v } })
  const service = b.type !== 'PRODUCT'
  const changed = JSON.stringify(b) !== JSON.stringify(view.business)
  const ro = !view.can_manage
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title="What the business sells" hint="This decides what the AI sales agent can do in a chat.">
        <div className="grid gap-2" role="radiogroup" data-testid="business-type">
          {TYPES.map((t) => (
            <button key={t.key} type="button" role="radio" aria-checked={b.type === t.key} disabled={ro}
              onClick={() => set({ type: t.key, hours: t.key !== 'PRODUCT' && Object.keys(b.hours).length === 0 ? Object.fromEntries(DAYS.filter(([d]) => d !== 'fri').map(([d]) => [d, ['10:00', '20:00']])) : b.hours })}
              className={cn('rounded-lg border px-3 py-2.5 text-left', b.type === t.key ? 'border-primary bg-primary/5' : 'hover:bg-muted/50')}>
              <span className="block text-sm font-medium">{t.title}</span><span className="block text-sm text-muted-foreground">{t.text}</span>
            </button>
          ))}
        </div>
      </Panel>
      <Panel title="About the business" hint="The AI gives these to a customer who asks how to reach you.">
        <div className="grid gap-3">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Business name</dt><dd className="truncate">{view.shop_name ?? '—'} <Link to="/admin/settings" className="ml-1 text-primary hover:underline">Change</Link></dd>
            <dt className="text-muted-foreground">Currency</dt><dd>Bangladeshi taka (৳)</dd>
            <dt className="text-muted-foreground">Time zone</dt><dd>Bangladesh time (GMT+6)</dd>
            <dt className="text-muted-foreground">AI languages</dt><dd><Link to="/admin/ai/trainer?tab=behaviour" className="text-primary hover:underline">Bangla, English, Banglish: set in AI Trainer</Link></dd>
          </dl>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Website"><Input value={b.contact.website ?? ''} disabled={ro} onChange={(e) => set({ contact: { ...b.contact, website: e.target.value } })} placeholder="https://" /></Field>
            <Field label="Phone"><Input value={b.contact.phone ?? ''} disabled={ro} onChange={(e) => set({ contact: { ...b.contact, phone: e.target.value } })} placeholder="01XXXXXXXXX" /></Field>
            <Field label="E-mail"><Input value={b.contact.email ?? ''} disabled={ro} onChange={(e) => set({ contact: { ...b.contact, email: e.target.value } })} /></Field>
            <Field label="Address"><Input value={b.contact.address ?? ''} disabled={ro} onChange={(e) => set({ contact: { ...b.contact, address: e.target.value } })} /></Field>
          </div>
        </div>
      </Panel>
      <Panel title="Business hours" hint={service ? 'Bookings are taken only inside these hours.' : 'Used for bookings. Choose Services or Both to take bookings.'} className={cn(!service && 'opacity-60')}>
        <ul className="divide-y" data-testid="business-hours">
          {DAYS.map(([key, name]) => {
            const h = b.hours[key]
            return (
              <li key={key} className="flex flex-wrap items-center gap-3 py-2">
                <label className="flex w-32 items-center gap-2.5 text-sm"><Switch checked={!!h} disabled={ro || !service} onCheckedChange={(v) => hours(key, v ? ['10:00', '20:00'] : undefined)} /> {name}</label>
                {h ? (
                  <span className="flex items-center gap-2 text-sm">
                    <Input type="time" className="w-32" value={h[0]} disabled={ro || !service} onChange={(e) => hours(key, [e.target.value, h[1]])} aria-label={`${name} opens`} /> to
                    <Input type="time" className="w-32" value={h[1]} disabled={ro || !service} onChange={(e) => hours(key, [h[0], e.target.value])} aria-label={`${name} closes`} />
                  </span>
                ) : <span className="text-sm text-muted-foreground">Closed</span>}
              </li>
            )
          })}
        </ul>
      </Panel>
      <Panel title="Booking rules" hint="What the AI may do by itself. Your team can always do more by hand." className={cn(!service && 'opacity-60')}>
        <div className="divide-y">
          <Rule label="Confirm bookings at once" hint="Off: the AI notes a booking request and your team confirms it. On: a free time is confirmed straight away." checked={b.auto_confirm} onChange={(v) => set({ auto_confirm: v })} disabled={ro || !service} />
          <Rule label="The AI may move a booking" hint="When the customer asks in the same chat, to another free time." checked={b.allow_reschedule} onChange={(v) => set({ allow_reschedule: v })} disabled={ro || !service} />
          <Rule label="The AI may cancel a booking" hint="When the customer asks in the same chat. Off: it hands the chat to your team." checked={b.allow_cancel} onChange={(v) => set({ allow_cancel: v })} disabled={ro || !service} />
          <div className="grid gap-3 py-3 sm:grid-cols-2">
            <Field label="Times offered every" hint="minutes">
              <Select value={String(b.slot_minutes)} disabled={ro || !service} onValueChange={(v) => set({ slot_minutes: Number(v) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{[15, 30, 60, 120].map((n) => <SelectItem key={n} value={String(n)}>{length(n)}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Notice needed to book" hint="minutes before the time"><Input type="number" min={0} max={10080} disabled={ro || !service} value={b.notice_minutes} onChange={(e) => set({ notice_minutes: Math.max(0, Number(e.target.value) || 0) })} /></Field>
            <Field label="Book up to" hint="days ahead"><Input type="number" min={1} max={365} disabled={ro || !service} value={b.days_ahead} onChange={(e) => set({ days_ahead: Math.max(1, Number(e.target.value) || 1) })} /></Field>
            <Field label="Notice to move or cancel" hint="hours before the booking"><Input type="number" min={0} max={720} disabled={ro || !service} value={b.change_notice_hours} onChange={(e) => set({ change_notice_hours: Math.max(0, Number(e.target.value) || 0) })} /></Field>
          </div>
          <div className="py-3">
            <Field label="Business rules for bookings" hint="In your own words: what to bring, an advance, where to come. The AI follows it.">
              <Textarea rows={3} maxLength={500} disabled={ro || !service} value={b.note ?? ''} onChange={(e) => set({ note: e.target.value })} />
            </Field>
          </div>
        </div>
      </Panel>
      {view.can_manage && (
        <div className="flex items-center gap-3 xl:col-span-2">
          <Button disabled={!changed || save.isPending} onClick={() => save.mutate()}>{save.isPending && <Spinner />} Save</Button>
          {changed && <span className="text-sm text-muted-foreground">Not saved yet.</span>}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- services
function ServiceDialog({ open, service, onClose }: { open: boolean; service: Service | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({ name: '', description: '', duration_minutes: 60, price: '', capacity: 1, active: true })
  useEffect(() => {
    if (open) setF({ name: service?.name ?? '', description: service?.description ?? '', duration_minutes: service?.duration_minutes ?? 60, price: service?.price == null ? '' : String(service.price), capacity: service?.capacity ?? 1, active: service?.active ?? true })
  }, [open, service])
  const save = useMutation({
    mutationFn: () => aiServiceSave({ id: service?.id, name: f.name, description: f.description, duration_minutes: f.duration_minutes, price: f.price === '' ? null : Number(f.price), capacity: f.capacity, active: f.active }),
    onSuccess: () => { toast.success('Service saved'); void qc.invalidateQueries({ queryKey: ['ai-business'] }); onClose() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <FormDialog open={open} onOpenChange={(o) => !o && onClose()} title={service ? 'Change service' : 'New service'} submitLabel="Save service" onSubmit={() => save.mutate()} busy={save.isPending} disabled={!f.name.trim()}>
      <Field label="Name" required><Input value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Hair cut" /></Field>
      <Field label="What it is" hint="The AI answers customers from this."><Textarea rows={3} maxLength={1000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Takes" hint="minutes" required><Input type="number" min={5} max={1440} value={f.duration_minutes} onChange={(e) => setF({ ...f, duration_minutes: Number(e.target.value) || 0 })} /></Field>
        <Field label="Price" hint="৳, empty if it varies"><Input type="number" min={0} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
        <Field label="At the same time" hint="how many customers"><Input type="number" min={1} max={500} value={f.capacity} onChange={(e) => setF({ ...f, capacity: Number(e.target.value) || 1 })} /></Field>
      </div>
      <label className="flex items-center gap-3 text-sm"><Switch checked={f.active} onCheckedChange={(v) => setF({ ...f, active: v })} /> Offered now</label>
    </FormDialog>
  )
}

function Services({ view }: { view: BusinessView }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Service | null>(null)
  const [removing, setRemoving] = useState<Service | null>(null)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">What customers can book. The AI tells customers only what is written here.</p>
        {view.can_manage && <Button size="sm" onClick={() => { setEditing(null); setOpen(true) }}><Plus /> New service</Button>}
      </div>
      {view.business.type === 'PRODUCT' && <p className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">The business is set to sell products only, so the AI does not offer these. Choose Services or Both under General.</p>}
      {view.services.length === 0 ? <EmptyState icon={<Building2 />} title="No services yet" description="Add the services customers can book, with how long each takes and its price." /> : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="services">
          {view.services.map((s) => (
            <li key={s.id} className={cn('grid content-start gap-2 rounded-xl border p-4', !s.active && 'opacity-60')}>
              <div className="flex items-start gap-2"><h2 className="min-w-0 flex-1 truncate font-medium">{s.name}</h2>{!s.active && <Badge variant="neutral">Off</Badge>}</div>
              {s.description && <p className="line-clamp-2 text-sm text-muted-foreground">{s.description}</p>}
              <p className="text-sm"><span className="font-mono tabular-nums">{s.price == null ? 'Price varies' : formatMoney(s.price)}</span> · {length(s.duration_minutes)}{s.capacity > 1 ? ` · ${s.capacity} at a time` : ''}</p>
              <p className="text-xs text-muted-foreground">{formatNumber(s.upcoming)} upcoming booking{s.upcoming === 1 ? '' : 's'}</p>
              {view.can_manage && (
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => { setEditing(s); setOpen(true) }}>Change</Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(s)}>Delete</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ServiceDialog open={open} service={editing} onClose={() => setOpen(false)} />
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Delete "${removing?.name ?? ''}"?`} destructive confirmLabel="Delete"
        description="A service that has bookings is switched off instead, so its bookings keep their record."
        onConfirm={async () => {
          try { const r = await aiServiceDelete(removing!.id); toast.success(r.deleted ? 'Service deleted' : 'It has bookings, so it was switched off'); await qc.invalidateQueries({ queryKey: ['ai-business'] }) } catch (e) { toast.error(toUserMessage(e)) }
          setRemoving(null)
        }} />
    </div>
  )
}

// ---------------------------------------------------------------- bookings
function BookingDialog({ open, booking, services, onClose }: { open: boolean; booking: Booking | null; services: Service[]; onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({ service_id: '', day: today(), time: '', customer_name: '', customer_phone: '', note: '' })
  useEffect(() => {
    if (open) setF({ service_id: booking?.service_id ?? services.find((s) => s.active)?.id ?? '', day: booking?.day ?? today(), time: booking?.time ?? '', customer_name: booking?.customer_name ?? '', customer_phone: booking?.customer_phone ?? '', note: booking?.note ?? '' })
  }, [open, booking, services])
  const slots = useQuery({ queryKey: ['ai-slots', f.service_id, f.day], queryFn: () => aiSlots(f.service_id, f.day), enabled: open && !!f.service_id && /^\d{4}-\d{2}-\d{2}$/.test(f.day) })
  // The booking's own time stays a choice while it is being changed.
  const free = [...new Set([...(booking && booking.day === f.day && booking.service_id === f.service_id ? [booking.time] : []), ...(slots.data?.free ?? [])])].sort()
  const save = useMutation({
    mutationFn: () => aiBookingSave({ id: booking?.id, service_id: f.service_id, starts_at: dhaka(f.day, f.time), customer_name: f.customer_name, customer_phone: f.customer_phone, note: f.note }),
    onSuccess: () => { toast.success(booking ? 'Booking changed' : 'Booking made'); void qc.invalidateQueries({ queryKey: ['ai-bookings'] }); void qc.invalidateQueries({ queryKey: ['ai-business'] }); void qc.invalidateQueries({ queryKey: ['ai-slots'] }); onClose() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <FormDialog open={open} onOpenChange={(o) => !o && onClose()} title={booking ? `Booking ${booking.number}` : 'New booking'} submitLabel={booking ? 'Save' : 'Book'} onSubmit={() => save.mutate()} busy={save.isPending}
      disabled={!f.service_id || !f.time || !f.customer_name.trim()} description="Times are Bangladesh time. A booking your team makes is confirmed.">
      <Field label="Service" required>
        <Select value={f.service_id} onValueChange={(v) => setF({ ...f, service_id: v, time: '' })}>
          <SelectTrigger><SelectValue placeholder="Choose a service" /></SelectTrigger>
          <SelectContent>{services.filter((s) => s.active || s.id === booking?.service_id).map((s) => <SelectItem key={s.id} value={s.id}>{s.name} · {length(s.duration_minutes)}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Day" required><Input type="date" min={today()} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value, time: '' })} /></Field>
        <Field label="Time" required hint={slots.isLoading ? 'Looking…' : free.length ? undefined : slots.data?.reason === 'CLOSED' ? 'Closed that day' : 'No free time that day'}>
          <Select value={f.time} onValueChange={(v) => setF({ ...f, time: v })} disabled={!free.length}>
            <SelectTrigger><SelectValue placeholder="Choose a time" /></SelectTrigger>
            <SelectContent>{free.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Customer's name" required><Input value={f.customer_name} maxLength={120} onChange={(e) => setF({ ...f, customer_name: e.target.value })} /></Field>
        <Field label="Mobile number"><Input value={f.customer_phone} maxLength={30} onChange={(e) => setF({ ...f, customer_phone: e.target.value })} /></Field>
      </div>
      <Field label="Note"><Textarea rows={2} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </FormDialog>
  )
}

function History({ booking, onClose }: { booking: Booking | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['ai-booking-history', booking?.id], queryFn: () => aiBookingHistory(booking!.id), enabled: !!booking })
  return (
    <FormDialog open={!!booking} onOpenChange={(o) => !o && onClose()} title={`Booking ${booking?.number ?? ''}: history`} submitLabel="Close" onSubmit={onClose}>
      <ul className="divide-y text-sm">
        {(q.data ?? []).map((h, i) => (
          <li key={i} className="py-2">
            <p><b className="font-medium">{h.action.charAt(0) + h.action.slice(1).toLowerCase().replace('_', ' ')}</b>{h.detail ? `: ${h.detail}` : ''}</p>
            <p className="text-xs text-muted-foreground">{h.by_ai ? 'AI agent' : h.by ?? 'Team'} · {new Date(h.at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
          </li>
        ))}
        {q.isLoading && <li className="py-2 text-muted-foreground">Loading…</li>}
      </ul>
    </FormDialog>
  )
}

function Bookings({ view }: { view: BusinessView }) {
  const qc = useQueryClient()
  const [s, update] = useUrlState({ when: 'UPCOMING', status: '', q: '', service: '' })
  const q = useQuery({ queryKey: ['ai-bookings', s], queryFn: () => aiBookings({ when: s.when as 'UPCOMING', status: s.status, q: s.q, service_id: s.service, limit: 100 }), placeholderData: (p) => p })
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Booking | null>(null)
  const [cancelling, setCancelling] = useState<Booking | null>(null)
  const [history, setHistory] = useState<Booking | null>(null)
  const set = useMutation({
    mutationFn: (x: { b: Booking; status: 'CONFIRMED' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED'; reason?: string }) => aiBookingSet(x.b.id, x.status, x.reason),
    onSuccess: (r) => { toast.success(`Booking ${r.number}: ${BOOKING_STATUS[r.status].label.toLowerCase()}`); void qc.invalidateQueries({ queryKey: ['ai-bookings'] }); void qc.invalidateQueries({ queryKey: ['ai-business'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const d = q.data
  const open_ = (b: Booking) => b.status === 'PENDING' || b.status === 'CONFIRMED'
  const columns: Column<Booking>[] = [
    { key: 'when', header: 'When', primary: true, cell: (r) => <div><p className="font-medium">{formatDate(r.day)} · <span className="font-mono tabular-nums">{r.time}</span></p><p className="font-mono text-xs text-muted-foreground">#{r.number}</p></div> },
    { key: 'service', header: 'Service', cell: (r) => r.service },
    { key: 'customer', header: 'Customer', cell: (r) => <div className="min-w-0"><p className="truncate">{r.customer_name}</p><p className="truncate font-mono text-xs text-muted-foreground">{r.customer_phone ?? ''}</p>{r.note && <p className="truncate text-xs text-muted-foreground">{r.note}</p>}</div> },
    { key: 'by', header: 'Taken by', hideOnMobile: true, cell: (r) => <Badge variant={r.source === 'AI' ? 'violet' : 'info'}>{r.source === 'AI' ? 'AI agent' : 'Team'}</Badge> },
    { key: 'status', header: 'Status', cell: (r) => <div><StatusBadge value={r.status} map={BOOKING_STATUS} />{r.cancel_reason && <p className="mt-0.5 max-w-48 truncate text-xs text-muted-foreground">{r.cancel_reason}</p>}</div> },
    { key: 'actions', header: '', align: 'right', cell: (r) => (
      <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
        {d?.can_book && r.status === 'PENDING' && <Button size="sm" disabled={set.isPending} onClick={() => set.mutate({ b: r, status: 'CONFIRMED' })}>Confirm</Button>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="sm" variant="outline" aria-label="More">More</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {d?.can_book && open_(r) && <DropdownMenuItem onSelect={() => { setEditing(r); setOpen(true) }}>Change or move…</DropdownMenuItem>}
            {d?.can_book && r.status === 'CONFIRMED' && <DropdownMenuItem onSelect={() => set.mutate({ b: r, status: 'COMPLETED' })}>Mark as done</DropdownMenuItem>}
            {d?.can_book && r.status === 'CONFIRMED' && <DropdownMenuItem onSelect={() => set.mutate({ b: r, status: 'NO_SHOW' })}>Did not come</DropdownMenuItem>}
            {d?.can_book && open_(r) && <DropdownMenuItem onSelect={() => setCancelling(r)}>Cancel…</DropdownMenuItem>}
            {d?.can_book && r.status === 'CANCELLED' && <DropdownMenuItem onSelect={() => set.mutate({ b: r, status: 'CONFIRMED' })}>Bring back</DropdownMenuItem>}
            {r.conversation_id && <DropdownMenuItem asChild><Link to={chatLink(r.conversation_id)}>Open chat</Link></DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => setHistory(r)}>History</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    ) },
  ]
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="no-scrollbar flex gap-1 overflow-x-auto rounded-lg bg-muted p-1" role="tablist">
          {([['UPCOMING', 'Upcoming'], ['TODAY', 'Today'], ['PAST', 'Past'], ['ALL', 'All']] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={s.when === k} onClick={() => update({ when: k })}
              className={cn('shrink-0 rounded-[6px] px-3 py-1.5 text-sm', s.when === k ? 'bg-background shadow-xs' : 'text-muted-foreground hover:text-foreground')}>{label}</button>
          ))}
        </div>
        <SearchInput value={s.q} onChange={(v) => update({ q: v })} placeholder="Name, mobile or booking number" />
        <Choice label="Status" value={s.status} onChange={(v) => update({ status: v })} options={Object.entries(BOOKING_STATUS).map(([k, m]) => [k, `${m.label}${d?.counts[k as Booking['status']] ? ` (${d.counts[k as Booking['status']]})` : ''}`])} />
        {view.services.length > 1 && <Choice label="Service" value={s.service} onChange={(v) => update({ service: v })} options={view.services.map((x) => [x.id, x.name])} />}
        {view.can_book && <Button size="sm" className="ml-auto" disabled={!view.services.some((x) => x.active)} onClick={() => { setEditing(null); setOpen(true) }}><Plus /> New booking</Button>}
      </div>
      <DataTable columns={columns} rows={d?.rows} loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} rowKey={(r) => r.id}
        empty={<EmptyState icon={<Building2 />} title={s.status || s.q || s.service || s.when !== 'UPCOMING' ? 'No booking matches' : 'No upcoming bookings'} description="Bookings the AI takes in a chat show here by themselves." />} />
      <BookingDialog open={open} booking={editing} services={view.services} onClose={() => setOpen(false)} />
      <History booking={history} onClose={() => setHistory(null)} />
      <ConfirmDialog open={!!cancelling} onOpenChange={(o) => !o && setCancelling(null)} title={`Cancel booking ${cancelling?.number ?? ''}?`} destructive confirmLabel="Cancel booking" reason reasonLabel="Why (kept with the booking)"
        description="Its time becomes free again. The customer is not told by itself: tell them in the chat."
        onConfirm={async (reason) => { await set.mutateAsync({ b: cancelling!, status: 'CANCELLED', reason }).catch(() => undefined); setCancelling(null) }} />
    </div>
  )
}

/**
 * AI Messaging → Business Settings: what the business sells (products, services or both), how to reach it, its
 * hours, its services and its bookings. A store that sells services gets an AI agent that takes bookings.
 */
export default function AiBusinessPage() {
  const q = useQuery({ queryKey: ['ai-business'], queryFn: aiBusinessView })
  const [s, update] = useUrlState({ tab: 'general' })
  const d = q.data
  const tabs: Array<[string, string, number?]> = [['general', 'General'], ['services', 'Services', d?.services.length], ['bookings', 'Bookings', d?.counts.pending]]
  return (
    <div className="space-y-4">
      <PageHead icon={<Building2 />} title="Business Settings" description="Tell the AI what kind of business this is. A service business gets bookings in place of delivery orders." />
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<Building2 />} sql="SQL 16" /> : (
        <>
          <div className="no-scrollbar flex gap-1 overflow-x-auto rounded-lg bg-muted p-1" role="tablist" data-testid="business-tabs">
            {tabs.map(([key, label, n]) => (
              <button key={key} type="button" role="tab" aria-selected={s.tab === key} onClick={() => update({ tab: key })}
                className={cn('flex shrink-0 items-center gap-2 rounded-[6px] px-3 py-1.5 text-sm', s.tab === key ? 'bg-background shadow-xs' : 'text-muted-foreground hover:text-foreground')}>
                {label}{n ? <span className={cn('font-mono text-xs tabular-nums', key === 'bookings' && 'text-primary')}>{formatNumber(n)}</span> : null}
              </button>
            ))}
          </div>
          {s.tab === 'services' ? <Services view={d} /> : s.tab === 'bookings' ? <Bookings view={d} /> : <General view={d} />}
        </>
      )}
    </div>
  )
}
