import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Camera, Check, ChevronRight, Clock, MapPin, Minus, Navigation, PackageX, Phone, Plus, RotateCcw, StickyNote, Truck, X } from 'lucide-react'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { BrandLogo } from '@/components/brand/brand-logo'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { waNumber } from '@/features/storefront/whatsapp-confirm'
import { useRiderText } from '@/features/rider/i18n'
import { enqueue, isTransient, lastResults, newEventKey, queuedItem, shrinkPhoto, useRiderQueue } from '@/features/rider/offline-queue'
import { TONE_CLASS, toneOf } from '@/features/rider/status'
import { RIDER_DAY, useRiderDay } from '@/layouts/rider-layout'
import { isoDate } from '@/lib/dates'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { type Outcome, type OutcomeInput, type Reason, riderCancelApproval, riderParcel, riderPartialPreview, type RiderParcel, riderReceive } from '@/services/own-delivery'

type Action = 'DELIVERED' | 'PARTIAL' | 'FAILED' | 'ON_HOLD' | 'RETURN'
const FAIL_REASONS: Reason[] = ['NOT_REACHABLE', 'PHONE_OFF', 'WRONG_ADDRESS', 'NO_MONEY', 'DAMAGED', 'OTHER']
const HOLD_REASONS: Reason[] = ['ASKED_LATER_DATE', 'NOT_REACHABLE', 'NO_MONEY', 'OTHER']
const REFUSE_REASONS: Reason[] = ['CUSTOMER_REFUSED', 'DAMAGED', 'WRONG_ADDRESS', 'OTHER']

/** The rider's location for the attempt, only when the phone already allows it (never a prompt on the doorstep). */
async function quietLocation(): Promise<{ lat: number; lng: number } | null> {
  try {
    if (!navigator.geolocation || !navigator.permissions) return null
    const perm = await navigator.permissions.query({ name: 'geolocation' as PermissionName })
    if (perm.state !== 'granted') return null
    return await new Promise((resolve) => navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) }),
      () => resolve(null), { timeout: 3000, maximumAge: 60_000 }))
  } catch { return null }
}

/**
 * One parcel for the rider: what to collect first, then the customer with call, WhatsApp and map, the items without
 * prices, and a bar at the bottom with Delivered and the other outcomes. Without a signal the outcome waits on the
 * phone; with approvals on for that kind, the office decides first and the screen says so, with a way to call the
 * office or cancel the request.
 */
export default function RiderParcelPage() {
  const { id = '' } = useParams()
  const { t, fill, money, day, digits } = useRiderText()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const dayQ = useRiderDay()
  const queue = useRiderQueue()
  const cached = dayQ.data?.parcels.find((p) => p.shipment_id === id)
  const q = useQuery({ queryKey: ['rider', 'parcel', id], queryFn: () => riderParcel(id), initialData: cached, refetchInterval: 15_000, networkMode: 'always', retry: 1 })
  const [action, setAction] = useState<Action | null>(null)
  const [picking, setPicking] = useState(false)

  const cancel = useMutation({
    mutationFn: (approvalId: string) => riderCancelApproval(approvalId),
    onSuccess: (p) => { queryClient.setQueryData(['rider', 'parcel', id], p); void queryClient.invalidateQueries({ queryKey: RIDER_DAY }); toast.success(t.cancelled) },
    onError: (e) => toast.error(isTransient(e) ? t.needsSignal : toUserMessage(e)),
  })

  // A parcel given to this rider that has not gone out yet: "I have it" takes it out for delivery (label printed first).
  const receive = useMutation({
    mutationFn: () => riderReceive(id),
    onSuccess: (r) => { queryClient.setQueryData(['rider', 'parcel', id], r); void queryClient.invalidateQueries({ queryKey: RIDER_DAY }); toast.success(t.receivedToast) },
    onError: (e) => toast.error(isTransient(e) ? t.needsSignal : toUserMessage(e)),
  })

  const p = q.data
  if (!p) return q.isLoading ? <p className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground"><Spinner /> {t.loading}</p>
    : <p className="px-6 py-24 text-center text-[13px] text-muted-foreground">{q.error ? toUserMessage(q.error) : t.notYours}</p>

  const queued = queue.items.find((i) => i.shipment_id === p.shipment_id && i.kind === 'outcome')
  const waiting = p.approval?.status === 'PENDING'
  const canAct = p.status === 'OUT_FOR_DELIVERY' && !waiting && !queued
  const dispatchPhone = dayQ.data?.dispatch_phone
  const address = [p.address, p.area, p.district].filter(Boolean).join(', ')
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
  const wa = waNumber(p.phone)
  const tone = toneOf(p)
  const logCall = () => void enqueue({ event_key: newEventKey(), kind: 'call', shipment_id: p.shipment_id, order_number: p.order_number, created_at: Date.now() })

  const saved = (key: string) => {
    setAction(null)
    const res = lastResults.get(p.shipment_id)
    const left = queuedItem(key)
    if (left?.error) toast.error(left.error)
    else if (left) toast.success(t.queued)
    else if (res?.result === 'PENDING_APPROVAL') toast.success(t.sentForApproval)
    else toast.success(t.done)
    void queryClient.invalidateQueries({ queryKey: ['rider'] })
  }
  const choose = (a: Action) => { setPicking(false); setAction(a) }

  return (
    <div className={cn('space-y-3 px-4 py-3', canAct && 'pb-32')}>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => navigate(-1)} aria-label={t.back} className="flex size-10 items-center justify-center rounded-lg border bg-card"><ArrowLeft className="size-[18px]" /></button>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">{t.order}</p>
          <p className="truncate font-mono text-[15px] font-medium">{p.order_number} <span className="text-muted-foreground">· {p.tracking_code}</span></p>
        </div>
        <span className={cn('shrink-0 rounded-md px-2 py-0.5 text-xs font-medium', TONE_CLASS[tone])}>{waiting ? t.waitingApproval : t.status[p.status]}</span>
      </div>

      {/* What to collect: the one figure that matters at the door. */}
      <section className="rounded-xl border bg-card px-5 py-6 text-center">
        <p className="text-[13px] text-muted-foreground">{t.toCollect}</p>
        <p className="mt-1 text-[40px] leading-none font-medium tracking-tight tabular-nums">৳{money(p.collect)}</p>
        <p className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
          <Truck className="size-3.5" /> {t.attempt.replace('{n}', digits(p.attempt_count + 1)).replace('{max}', digits(p.max_attempts))}
        </p>
        {p.next_attempt_on && <p className="mt-2 text-xs text-muted-foreground">{fill(t.nextTry, { day: day(p.next_attempt_on) })}</p>}
      </section>

      {waiting && p.approval && (
        <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <p className="flex items-center gap-2 font-medium"><Clock className="size-[18px]" /> {t.waitingApproval}</p>
          {p.approval.collect != null && <p className="text-[13px]">{t.collectNow}: <span className="font-medium tabular-nums">৳{money(p.approval.collect)}</span></p>}
          <div className="grid grid-cols-2 gap-2">
            {dispatchPhone && <a href={`tel:${dispatchPhone}`} className="flex h-12 items-center justify-center gap-2 rounded-lg bg-amber-900 text-[13px] font-medium text-amber-50"><Phone className="size-4" /> {t.callOffice}</a>}
            <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate(p.approval!.id)}
              className={cn('flex h-12 items-center justify-center gap-2 rounded-lg border border-amber-300 bg-background text-[13px] font-medium', !dispatchPhone && 'col-span-2')}>
              {cancel.isPending ? <Spinner /> : <X className="size-4" />} {t.cancelRequest}
            </button>
          </div>
        </section>
      )}
      {p.approval && p.approval.status !== 'PENDING' && p.approval.decided_at && (
        <p className={cn('rounded-lg px-4 py-3 text-[13px]', p.approval.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')}>
          {p.approval.status === 'APPROVED' ? t.approved : p.approval.status === 'REJECTED' ? t.rejected : t.cancelled}{p.approval.note ? `: ${p.approval.note}` : ''}
        </p>
      )}
      {queued && <p className="rounded-lg bg-amber-50 px-4 py-3 text-[13px] text-amber-900">{queued.error ?? t.queued}</p>}

      {/* The customer: who, where, and three ways to reach them. */}
      <section className="space-y-4 rounded-xl border bg-card p-4">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-[15px] font-medium">{p.customer_name.slice(0, 1).toUpperCase()}</span>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">{t.customer}</p>
            <p className="truncate text-[17px] font-medium">{p.customer_name}</p>
          </div>
          <a href={`tel:${p.phone}`} onClick={logCall} className="shrink-0 font-mono text-[13px] tabular-nums text-muted-foreground">{p.phone}</a>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <a href={`tel:${p.phone}`} onClick={logCall} className="flex h-14 flex-col items-center justify-center gap-0.5 rounded-lg bg-muted text-xs font-medium"><Phone className="size-5" />{t.call}</a>
          {wa ? (
            <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className="flex h-14 flex-col items-center justify-center gap-0.5 rounded-lg bg-muted text-xs font-medium"><BrandLogo brand="whatsapp" size={20} decorative />{t.whatsapp}</a>
          ) : <span />}
          <a href={mapUrl} target="_blank" rel="noreferrer" className="flex h-14 flex-col items-center justify-center gap-0.5 rounded-lg bg-muted text-xs font-medium"><Navigation className="size-5" />{t.map}</a>
        </div>
        <p className="flex gap-2 text-[15px] leading-snug"><MapPin className="mt-0.5 size-[18px] shrink-0 text-muted-foreground" /><span>{address}</span></p>
        {p.note && <p className="flex gap-2 rounded-lg bg-amber-50 px-3.5 py-3 text-[13px] text-amber-900"><StickyNote className="mt-0.5 size-4 shrink-0" /><span>{p.note}</span></p>}
      </section>

      <section className="rounded-xl border bg-card">
        <h2 className="px-4 pt-4 pb-2 text-[13px] font-medium text-muted-foreground">{t.items} · {digits(p.items.reduce((n, i) => n + i.quantity, 0))}</h2>
        <ul className="divide-y">
          {p.items.map((i) => (
            <li key={i.order_item_id} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0"><span className="block truncate text-[15px]">{i.name}</span>{i.variant && <span className="block truncate text-xs text-muted-foreground">{i.variant}</span>}</span>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-[13px] font-medium tabular-nums">{digits(i.quantity)}</span>
            </li>
          ))}
        </ul>
      </section>

      {['BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'FAILED', 'ON_HOLD'].includes(p.status) && !waiting && (
        <div className="fixed inset-x-0 z-20 mx-auto max-w-md px-4" style={{ bottom: 'calc(6.25rem + env(safe-area-inset-bottom, 0px))' }}>
          <div className="rounded-xl border bg-background p-2 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            {p.label_printed === false
              ? <p className="px-2 py-3 text-center text-[13px] text-muted-foreground">{t.labelNotPrinted}</p>
              : <button type="button" disabled={receive.isPending} onClick={() => receive.mutate()}
                  className="flex h-14 w-full items-center justify-center gap-2 rounded-lg bg-brand text-[15px] font-medium text-brand-foreground active:opacity-90 disabled:opacity-60">
                  {receive.isPending ? <Spinner /> : <Truck className="size-5" />} {t.receive}
                </button>}
          </div>
        </div>
      )}

      {canAct && (
        <div className="fixed inset-x-0 z-20 mx-auto max-w-md px-4" style={{ bottom: 'calc(6.25rem + env(safe-area-inset-bottom, 0px))' }}>
          <div className="flex gap-2 rounded-xl border bg-background p-2 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
            <button type="button" className="flex h-14 flex-1 items-center justify-center gap-2 rounded-lg bg-brand text-[15px] font-medium text-brand-foreground active:opacity-90" onClick={() => setAction('DELIVERED')}><Check className="size-5" /> {t.delivered}</button>
            <button type="button" className="flex h-14 items-center justify-center rounded-lg border bg-card px-4 text-[15px] font-medium active:bg-muted" onClick={() => setPicking(true)}>{t.moreOutcomes}</button>
          </div>
        </div>
      )}

      {/* The other outcomes, one tap each. */}
      <Sheet open={picking} onOpenChange={setPicking}>
        <SheetContent side="bottom" className="mx-auto max-w-md gap-0 rounded-t-3xl pb-[max(env(safe-area-inset-bottom),1rem)]">
          <SheetHeader className="pb-2">
            <SheetTitle className="text-[17px]">{t.whatHappened}</SheetTitle>
            <SheetDescription className="sr-only">{t.moreOutcomes}</SheetDescription>
          </SheetHeader>
          <div className="space-y-2 px-4">
            <OutcomeChoice icon={<Truck />} label={t.partial} hint={t.partialHint} onClick={() => choose('PARTIAL')} />
            <OutcomeChoice icon={<PackageX />} label={t.failed} hint={t.failedHint} onClick={() => choose('FAILED')} />
            <OutcomeChoice icon={<Clock />} label={t.onHold} hint={t.onHoldHint} onClick={() => choose('ON_HOLD')} />
            <OutcomeChoice icon={<RotateCcw />} label={t.refused} hint={t.refusedHint} onClick={() => choose('RETURN')} />
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={canAct && action !== null} onOpenChange={(o) => { if (!o) setAction(null) }}>
        <SheetContent side="bottom" className="mx-auto max-h-[92dvh] max-w-md gap-0 overflow-y-auto rounded-t-3xl pb-[max(env(safe-area-inset-bottom),1rem)]">
          {action && <OutcomeForm p={p} action={action} photoRequired={dayQ.data?.proof_required === 'PHOTO'} onSaved={saved} />}
        </SheetContent>
      </Sheet>
    </div>
  )
}

function OutcomeChoice({ icon, label, hint, onClick }: { icon: ReactNode; label: string; hint: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 rounded-lg border bg-card p-3.5 text-left active:bg-muted">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted [&_svg]:size-5">{icon}</span>
      <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

function Choice({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={selected}
      className={cn('flex min-h-12 items-center gap-2 rounded-lg border px-3.5 py-2.5 text-left text-[13px] transition-colors',
        selected ? 'border-brand bg-brand-soft font-medium text-brand' : 'bg-card')}>
      <span className={cn('flex size-4 shrink-0 items-center justify-center rounded-full border', selected ? 'border-brand bg-brand text-brand-foreground' : 'border-muted-foreground/40')}>
        {selected && <Check className="size-3" />}
      </span>
      {children}
    </button>
  )
}

function OutcomeForm({ p, action, photoRequired, onSaved }: { p: RiderParcel; action: Action; photoRequired: boolean; onSaved: (eventKey: string) => void }) {
  const { t, fill, money, digits } = useRiderText()
  const [reason, setReason] = useState<Reason | null>(action === 'RETURN' ? 'CUSTOMER_REFUSED' : action === 'ON_HOLD' ? 'ASKED_LATER_DATE' : null)
  const [note, setNote] = useState('')
  const [date, setDate] = useState(() => { const d = new Date(); d.setDate(d.getDate() + 1); return isoDate(d) })
  const [otherAmount, setOtherAmount] = useState(false)
  const [amount, setAmount] = useState('')
  const [paid, setPaid] = useState<'PAID' | 'UNPAID' | null>(null)
  const [kept, setKept] = useState<Record<string, number>>(() => Object.fromEntries(p.items.map((i) => [i.order_item_id, i.quantity])))
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const keptList = useMemo(() => p.items.map((i) => ({ order_item_id: i.order_item_id, quantity: kept[i.order_item_id] ?? 0 })), [kept, p.items])
  const preview = useQuery({
    queryKey: ['rider', 'partial', p.shipment_id, keptList],
    queryFn: () => riderPartialPreview(p.shipment_id, keptList),
    enabled: action === 'PARTIAL' && typeof navigator !== 'undefined' && navigator.onLine !== false,
    retry: false,
  })

  const needsPhoto = photoRequired && (action === 'DELIVERED' || action === 'PARTIAL')
  const reasons = action === 'FAILED' ? FAIL_REASONS : action === 'ON_HOLD' ? HOLD_REASONS : action === 'RETURN' ? REFUSE_REASONS : []
  const unitsBack = p.items.reduce((n, i) => n + (i.quantity - (kept[i.order_item_id] ?? 0)), 0)
  const unitsAll = p.items.reduce((n, i) => n + i.quantity, 0)
  const valid = (!needsPhoto || photo)
    && (reasons.length === 0 || (reason && (reason !== 'OTHER' || note.trim())))
    && (action !== 'PARTIAL' || (unitsBack > 0 && unitsBack < unitsAll))
    && (action !== 'RETURN' || paid)
    && (!otherAmount || (amount !== '' && Number(amount) >= 0))

  const save = async () => {
    setBusy(true)
    try {
      const input: OutcomeInput = { outcome: action as Outcome }
      if (reasons.length) input.reason = reason!
      if (note.trim()) input.note = note.trim()
      if (action === 'ON_HOLD') input.date = date
      if (action === 'PARTIAL') input.kept = keptList
      if (action === 'RETURN') input.return_type = paid!
      if (otherAmount && amount !== '') {
        if (action === 'RETURN') input.charge = Number(amount)
        else input.amount = Number(amount)
      }
      const where = await quietLocation()
      if (where) Object.assign(input, where)
      const key = newEventKey()
      await enqueue({ event_key: key, kind: 'outcome', shipment_id: p.shipment_id, order_number: p.order_number, p: input, photo: photo?.blob, created_at: Date.now() })
      onSaved(key)
    } finally {
      setBusy(false)
    }
  }

  const title = { DELIVERED: t.delivered, PARTIAL: t.partial, FAILED: t.failed, ON_HOLD: t.onHold, RETURN: t.refused }[action]

  return (
    <div className="space-y-5 px-4 pt-5">
      <SheetHeader className="p-0 pr-8">
        <SheetTitle className="text-[17px]">{title}</SheetTitle>
        <SheetDescription>{p.customer_name} · <span className="font-mono">{p.order_number}</span></SheetDescription>
      </SheetHeader>

      {action === 'DELIVERED' && !otherAmount && (
        <div className="rounded-lg bg-emerald-50 px-4 py-4 text-center text-emerald-900">
          <p className="text-[13px]">{t.toCollect}</p>
          <p className="text-[28px] font-medium tabular-nums">৳{money(p.collect)}</p>
          <p className="mt-1 text-[13px]">{fill(t.confirmDelivered, { amount: money(p.collect) })}</p>
        </div>
      )}

      {action === 'PARTIAL' && (
        <div className="space-y-2">
          <p className="text-[13px] font-medium">{t.whatKept}</p>
          <ul className="divide-y rounded-lg border">
            {p.items.map((i) => {
              const n = kept[i.order_item_id] ?? 0
              const setN = (v: number) => setKept((k) => ({ ...k, [i.order_item_id]: Math.max(0, Math.min(i.quantity, v)) }))
              return (
                <li key={i.order_item_id} className="flex items-center gap-3 px-3.5 py-3">
                  <span className="min-w-0 flex-1 text-[13px]"><span className="block truncate">{i.name}</span>{i.variant && <span className="block truncate text-xs text-muted-foreground">{i.variant}</span>}</span>
                  <div className="flex items-center gap-1">
                    <Button type="button" size="icon" variant="outline" className="size-10 rounded-lg" onClick={() => setN(n - 1)} aria-label="−"><Minus /></Button>
                    <span className="w-12 text-center text-[13px] font-medium tabular-nums">{digits(n)}/{digits(i.quantity)}</span>
                    <Button type="button" size="icon" variant="outline" className="size-10 rounded-lg" onClick={() => setN(n + 1)} aria-label="+"><Plus /></Button>
                  </div>
                </li>
              )
            })}
          </ul>
          {preview.data && !otherAmount && (
            <p className="flex items-baseline justify-between rounded-lg bg-muted px-4 py-3 text-[13px]"><span className="text-muted-foreground">{t.collectNow}</span><span className="text-[17px] font-medium tabular-nums">৳{money(preview.data.collect)}</span></p>
          )}
        </div>
      )}

      {reasons.length > 0 && (
        <div className="space-y-2">
          <p className="text-[13px] font-medium">{t.reason}</p>
          <div className="grid grid-cols-2 gap-2">
            {reasons.map((r) => <Choice key={r} selected={reason === r} onClick={() => setReason(r)}>{t.reasons[r]}</Choice>)}
          </div>
        </div>
      )}

      {action === 'ON_HOLD' && (
        <label className="block space-y-1.5"><span className="text-[13px] font-medium">{t.whichDay}</span>
          <Input type="date" value={date} min={isoDate(new Date())} onChange={(e) => setDate(e.target.value)} className="h-12 rounded-lg text-[15px]" />
        </label>
      )}

      {action === 'RETURN' && (
        <div className="space-y-2">
          <p className="text-[13px] font-medium">{t.paidCharge}</p>
          <div className="grid grid-cols-2 gap-2">
            {(['PAID', 'UNPAID'] as const).map((v) => <Choice key={v} selected={paid === v} onClick={() => setPaid(v)}>{v === 'PAID' ? t.paidYes : t.paidNo}</Choice>)}
          </div>
        </div>
      )}

      {(action === 'DELIVERED' || action === 'PARTIAL' || (action === 'RETURN' && paid === 'PAID')) && (
        otherAmount ? (
          <label className="block space-y-1.5"><span className="text-[13px] font-medium">{action === 'RETURN' ? t.chargeReceived : t.amountReceived}</span>
            <Input type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} className="h-12 rounded-lg text-[17px] tabular-nums" autoFocus />
          </label>
        ) : (
          <button type="button" onClick={() => setOtherAmount(true)} className="text-[13px] font-medium underline underline-offset-4">{action === 'RETURN' ? t.chargeReceived : t.differentAmount}</button>
        )
      )}

      {(reasons.length > 0 || otherAmount) && (
        <label className="block space-y-1.5"><span className="text-[13px] font-medium">{t.writeWhat}</span>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="rounded-lg text-[15px]" />
        </label>
      )}

      {(action === 'DELIVERED' || action === 'PARTIAL') && (
        <div className="space-y-2">
          <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              const blob = await shrinkPhoto(f)
              setPhoto((old) => { if (old) URL.revokeObjectURL(old.url); return { blob, url: URL.createObjectURL(blob) } })
            }} />
          {photo ? (
            <div className="flex items-center gap-3 rounded-lg border p-2">
              <img src={photo.url} alt="" className="size-16 rounded-xl object-cover" />
              <span className="flex-1 text-[13px] font-medium">{t.photoTaken}</span>
              <Button type="button" variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>{t.retakePhoto}</Button>
            </div>
          ) : (
            <button type="button" onClick={() => fileRef.current?.click()}
              className={cn('flex h-14 w-full items-center justify-center gap-2 rounded-lg border border-dashed text-[13px] font-medium', needsPhoto ? 'border-brand text-brand' : 'text-muted-foreground')}>
              <Camera className="size-5" /> {t.takePhoto}
            </button>
          )}
          {needsPhoto && !photo && <p className="text-xs text-muted-foreground">{t.photoNeeded}</p>}
        </div>
      )}

      <div className="sticky bottom-0 -mx-4 bg-card px-4 pt-2 pb-1">
        <button type="button" disabled={!valid || busy} onClick={() => void save()}
          className={cn('flex h-14 w-full items-center justify-center gap-2 rounded-lg text-[15px] font-medium disabled:opacity-40',
            action === 'DELIVERED' ? 'bg-brand text-brand-foreground active:opacity-90' : 'bg-brand text-brand-foreground')}>
          {busy ? <Spinner /> : <Check className="size-5" />} {t.save}
        </button>
      </div>
    </div>
  )
}
