import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Camera, Check, Clock, MapPin, Minus, PackageX, Phone, Plus, RotateCcw, Truck, X } from 'lucide-react'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useRiderText } from '@/features/rider/i18n'
import { enqueue, isTransient, queuedItem, lastResults, newEventKey, shrinkPhoto, useRiderQueue } from '@/features/rider/offline-queue'
import { RIDER_DAY, useRiderDay } from '@/layouts/rider-layout'
import { isoDate } from '@/lib/dates'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { type Outcome, type OutcomeInput, type Reason, riderCancelApproval, riderParcel, riderPartialPreview, type RiderParcel } from '@/services/own-delivery'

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
 * One parcel for the rider: the customer, the address, the items without prices and what to collect, then what
 * happened at the door. Without a signal the outcome waits on the phone; with approvals on for that kind, the office
 * decides first and the screen says so, with a way to call the office or cancel the request.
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

  const cancel = useMutation({
    mutationFn: (approvalId: string) => riderCancelApproval(approvalId),
    onSuccess: (p) => { queryClient.setQueryData(['rider', 'parcel', id], p); void queryClient.invalidateQueries({ queryKey: RIDER_DAY }); toast.success(t.cancelled) },
    onError: (e) => toast.error(isTransient(e) ? t.needsSignal : toUserMessage(e)),
  })

  const p = q.data
  if (!p) return q.isLoading ? <p className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground"><Spinner /> {t.loading}</p>
    : <p className="px-6 py-20 text-center text-sm text-muted-foreground">{q.error ? toUserMessage(q.error) : t.notYours}</p>

  const queued = queue.items.find((i) => i.shipment_id === p.shipment_id && i.kind === 'outcome')
  const waiting = p.approval?.status === 'PENDING'
  const canAct = p.status === 'OUT_FOR_DELIVERY' && !waiting && !queued
  const dispatchPhone = dayQ.data?.dispatch_phone
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([p.address, p.area, p.district].filter(Boolean).join(', '))}`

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

  return (
    <div className="space-y-4 px-4 py-4">
      <button type="button" onClick={() => navigate(-1)} className="inline-flex items-center gap-1 text-sm text-muted-foreground"><ArrowLeft className="size-4" /> {t.back}</button>

      <section className="space-y-3 rounded-lg border bg-background p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-medium">{p.customer_name}</h1>
            <p className="font-mono text-xs text-muted-foreground">{p.order_number} · {p.tracking_code}</p>
          </div>
          <span className="shrink-0 rounded-[4px] bg-muted px-1.5 py-0.5 text-[11px] font-medium">{t.status[p.status]}</span>
        </div>
        <p className="flex gap-2 text-sm"><MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><span>{p.address}{p.area ? `, ${p.area}` : ''}{p.district ? `, ${p.district}` : ''}</span></p>
        <div className="grid grid-cols-2 gap-2">
          <Button asChild variant="outline" className="h-11"><a href={`tel:${p.phone}`} onClick={() => void enqueue({ event_key: newEventKey(), kind: 'call', shipment_id: p.shipment_id, order_number: p.order_number, created_at: Date.now() })}><Phone /> {t.call}</a></Button>
          <Button asChild variant="outline" className="h-11"><a href={mapUrl} target="_blank" rel="noreferrer"><MapPin /> {t.map}</a></Button>
        </div>
        <p className="font-mono text-sm tabular-nums text-muted-foreground">{p.phone}</p>
        {p.note && <p className="rounded-md bg-muted px-3 py-2 text-sm"><span className="text-muted-foreground">{t.note}: </span>{p.note}</p>}
      </section>

      <section className="rounded-lg border bg-background">
        <h2 className="border-b px-4 py-2 text-xs font-medium text-muted-foreground">{t.items}</h2>
        <ul className="divide-y">
          {p.items.map((i) => (
            <li key={i.order_item_id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <span className="min-w-0"><span className="block truncate">{i.name}</span>{i.variant && <span className="block truncate text-xs text-muted-foreground">{i.variant}</span>}</span>
              <span className="shrink-0 tabular-nums">×{digits(i.quantity)}</span>
            </li>
          ))}
        </ul>
        <div className="flex items-baseline justify-between border-t px-4 py-3">
          <span className="text-sm text-muted-foreground">{t.attempt.replace('{n}', digits(p.attempt_count + 1)).replace('{max}', digits(p.max_attempts))}</span>
          <span className="text-xl font-medium tabular-nums">{p.collect > 0 ? `৳${money(p.collect)}` : t.nothingToCollect}</span>
        </div>
        {p.next_attempt_on && <p className="border-t px-4 py-2 text-sm text-muted-foreground">{fill(t.nextTry, { day: day(p.next_attempt_on) })}</p>}
      </section>

      {waiting && p.approval && (
        <section className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <p className="flex items-center gap-2 font-medium"><Clock className="size-4" /> {t.waitingApproval}</p>
          {p.approval.collect != null && <p className="text-sm">{t.collectNow}: ৳{money(p.approval.collect)}</p>}
          <div className="grid grid-cols-2 gap-2">
            {dispatchPhone && <Button asChild variant="outline" className="h-11 bg-background"><a href={`tel:${dispatchPhone}`}><Phone /> {t.callOffice}</a></Button>}
            <Button variant="outline" className="h-11 bg-background" disabled={cancel.isPending} onClick={() => cancel.mutate(p.approval!.id)}>{cancel.isPending ? <Spinner /> : <X />} {t.cancelRequest}</Button>
          </div>
        </section>
      )}
      {p.approval && p.approval.status !== 'PENDING' && p.approval.decided_at && (
        <p className={cn('rounded-md px-3 py-2 text-sm', p.approval.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')}>
          {p.approval.status === 'APPROVED' ? t.approved : p.approval.status === 'REJECTED' ? t.rejected : t.cancelled}{p.approval.note ? `: ${p.approval.note}` : ''}
        </p>
      )}
      {queued && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{queued.error ?? t.queued}</p>}

      {canAct && !action && (
        <section className="grid grid-cols-2 gap-2">
          <ActionButton className="col-span-2 h-14 bg-emerald-600 text-white hover:bg-emerald-700" icon={<Check />} label={t.delivered} onClick={() => setAction('DELIVERED')} />
          <ActionButton icon={<Truck />} label={t.partial} onClick={() => setAction('PARTIAL')} />
          <ActionButton icon={<PackageX />} label={t.failed} onClick={() => setAction('FAILED')} />
          <ActionButton icon={<Clock />} label={t.onHold} onClick={() => setAction('ON_HOLD')} />
          <ActionButton icon={<RotateCcw />} label={t.refused} onClick={() => setAction('RETURN')} />
        </section>
      )}
      {canAct && action && <OutcomeForm p={p} action={action} photoRequired={dayQ.data?.proof_required === 'PHOTO'} onCancel={() => setAction(null)} onSaved={saved} />}

      <Link to="/rider/" className="block py-2 text-center text-sm text-muted-foreground">{t.today}</Link>
    </div>
  )
}

function ActionButton({ icon, label, onClick, className }: { icon: ReactNode; label: string; onClick: () => void; className?: string }) {
  return <Button variant="outline" className={cn('h-12 justify-center text-[15px]', className)} onClick={onClick}>{icon} {label}</Button>
}

function OutcomeForm({ p, action, photoRequired, onCancel, onSaved }: { p: RiderParcel; action: Action; photoRequired: boolean; onCancel: () => void; onSaved: (eventKey: string) => void }) {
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
    <section className="space-y-4 rounded-lg border bg-background p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-medium">{title}</h2>
        <button type="button" onClick={onCancel} aria-label={t.back} className="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
      </div>

      {action === 'DELIVERED' && !otherAmount && <p className="text-sm">{fill(t.confirmDelivered, { amount: money(p.collect) })}</p>}

      {action === 'PARTIAL' && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{t.whatKept}</p>
          <ul className="divide-y rounded-md border">
            {p.items.map((i) => {
              const n = kept[i.order_item_id] ?? 0
              const setN = (v: number) => setKept((k) => ({ ...k, [i.order_item_id]: Math.max(0, Math.min(i.quantity, v)) }))
              return (
                <li key={i.order_item_id} className="flex items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1 text-sm"><span className="block truncate">{i.name}</span>{i.variant && <span className="block truncate text-xs text-muted-foreground">{i.variant}</span>}</span>
                  <div className="flex items-center gap-1">
                    <Button type="button" size="icon" variant="outline" className="size-9" onClick={() => setN(n - 1)} aria-label="−"><Minus /></Button>
                    <span className="w-12 text-center text-sm tabular-nums">{digits(n)}/{digits(i.quantity)}</span>
                    <Button type="button" size="icon" variant="outline" className="size-9" onClick={() => setN(n + 1)} aria-label="+"><Plus /></Button>
                  </div>
                </li>
              )
            })}
          </ul>
          {preview.data && !otherAmount && <p className="flex justify-between text-sm"><span className="text-muted-foreground">{t.collectNow}</span><span className="font-medium tabular-nums">৳{money(preview.data.collect)}</span></p>}
        </div>
      )}

      {reasons.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{t.reason}</p>
          <div className="grid grid-cols-2 gap-2">
            {reasons.map((r) => (
              <button key={r} type="button" onClick={() => setReason(r)}
                className={cn('min-h-11 rounded-md border px-3 py-2 text-left text-sm', reason === r ? 'border-primary bg-primary/5 font-medium text-primary' : 'text-foreground')}>
                {t.reasons[r]}
              </button>
            ))}
          </div>
        </div>
      )}

      {action === 'ON_HOLD' && (
        <label className="block space-y-1 text-sm"><span className="text-muted-foreground">{t.whichDay}</span>
          <Input type="date" value={date} min={isoDate(new Date())} onChange={(e) => setDate(e.target.value)} className="h-11 text-base" />
        </label>
      )}

      {action === 'RETURN' && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{t.paidCharge}</p>
          <div className="grid grid-cols-2 gap-2">
            {(['PAID', 'UNPAID'] as const).map((v) => (
              <button key={v} type="button" onClick={() => setPaid(v)}
                className={cn('min-h-11 rounded-md border px-3 py-2 text-sm', paid === v ? 'border-primary bg-primary/5 font-medium text-primary' : '')}>
                {v === 'PAID' ? t.paidYes : t.paidNo}
              </button>
            ))}
          </div>
        </div>
      )}

      {(action === 'DELIVERED' || action === 'PARTIAL' || (action === 'RETURN' && paid === 'PAID')) && (
        otherAmount ? (
          <label className="block space-y-1 text-sm"><span className="text-muted-foreground">{action === 'RETURN' ? t.chargeReceived : t.amountReceived}</span>
            <Input type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} className="h-11 text-base" autoFocus />
          </label>
        ) : action !== 'RETURN' ? (
          <button type="button" onClick={() => setOtherAmount(true)} className="text-sm text-muted-foreground underline">{t.differentAmount}</button>
        ) : (
          <button type="button" onClick={() => setOtherAmount(true)} className="text-sm text-muted-foreground underline">{t.chargeReceived}</button>
        )
      )}

      {(reasons.length > 0 || otherAmount) && (
        <label className="block space-y-1 text-sm"><span className="text-muted-foreground">{t.writeWhat}</span>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="text-base" />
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
            <div className="flex items-center gap-3">
              <img src={photo.url} alt="" className="size-16 rounded-md border object-cover" />
              <span className="flex-1 text-sm">{t.photoTaken}</span>
              <Button type="button" variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>{t.retakePhoto}</Button>
            </div>
          ) : (
            <Button type="button" variant="outline" className="h-11 w-full" onClick={() => fileRef.current?.click()}><Camera /> {t.takePhoto}</Button>
          )}
          {needsPhoto && !photo && <p className="text-xs text-muted-foreground">{t.photoNeeded}</p>}
        </div>
      )}

      <Button className="h-12 w-full text-[15px]" disabled={!valid || busy} onClick={() => void save()}>{busy ? <Spinner /> : <Check />} {t.save}</Button>
    </section>
  )
}
