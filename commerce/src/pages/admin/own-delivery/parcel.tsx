import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, Camera, CheckCircle2, CircleDot, ClipboardList, PhoneCall, ScanLine, ShieldQuestion } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Field } from '@/components/common/field'
import { ErrorState, LoadingState } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useAuth } from '@/features/auth/auth-context'
import { ATTEMPT_OUTCOMES, CASH_KINDS, PARCEL_STATUS, REASONS } from '@/features/own-delivery/labels'
import { OdPage, useOwnDelivery } from '@/features/own-delivery/od-page'
import { OutcomeDialog } from '@/features/own-delivery/outcome-dialog'
import { formatDateTime, formatMoney } from '@/lib/format'
import { toast } from '@/lib/toast'
import { correctParcel, type ParcelStatus, parcelTimeline, proofPhotoUrl, rescheduleParcel, type TimelineStep } from '@/services/own-delivery'

const ICON: Record<TimelineStep['kind'], ReactNode> = {
  ORDER: <ClipboardList />, PARCEL: <CircleDot />, ATTEMPT: <CheckCircle2 />, APPROVAL: <ShieldQuestion />, SCAN: <ScanLine />, CALL: <PhoneCall />, CASH: <Banknote />,
}

function stepText(s: TimelineStep): string {
  switch (s.kind) {
    case 'ORDER': return s.status === 'PACKING' ? 'Packed' : 'Ready to ship'
    case 'PARCEL': return s.text || PARCEL_STATUS[s.status as ParcelStatus]?.label || s.status
    case 'ATTEMPT': return [ATTEMPT_OUTCOMES[s.status] ?? s.status, s.text && (REASONS[s.text.split(' · ')[0] as keyof typeof REASONS] ?? s.text)].filter(Boolean).join(': ')
    case 'APPROVAL': return `Approval ${s.status.toLowerCase()}${s.note ? `: ${s.note}` : ''}`
    case 'SCAN': return `Scanned: ${(s.text || s.status).toLowerCase()}`
    case 'CALL': return `Call to the ${String(s.text).toLowerCase()}: ${s.status.toLowerCase().replace(/_/g, ' ')}`
    case 'CASH': return `${CASH_KINDS[s.status] ?? s.status} ${formatMoney(Math.abs(Number(s.amount ?? 0)))}`
  }
}

/** One parcel: its whole story in one timeline, with the rider and any photo proof. */
export default function OwnParcelPage() {
  const { id = '' } = useParams()
  const { can } = useAuth()
  const qc = useQueryClient()
  const active = !!useOwnDelivery().data?.active
  const data = useQuery({ queryKey: ['own-delivery', 'parcel', id], queryFn: () => parcelTimeline(id), enabled: active, refetchInterval: 15_000 })
  const [recording, setRecording] = useState(false)
  const [rescheduling, setRescheduling] = useState(false)
  const [correcting, setCorrecting] = useState(false)
  const photo = useMutation({ mutationFn: (path: string) => proofPhotoUrl(path), onSuccess: (url) => window.open(url, '_blank', 'noopener') })
  const p = data.data?.parcel
  const due = p ? Math.max(0, Number(p.collect_amount) - Number(p.collected_amount)) : 0

  return (
    <OdPage title={p ? `Parcel ${p.tracking_code}` : 'Parcel'}
      actions={p && (
        <>
          <Button variant="outline" size="sm" asChild><Link to={`/admin/orders/${p.order_id}`}>Order {p.order_number}</Link></Button>
          {can('own_delivery.dispatch') && p.status === 'OUT_FOR_DELIVERY' && <Button size="sm" onClick={() => setRecording(true)}>Record for the rider</Button>}
          {can('own_delivery.dispatch') && ['OUT_FOR_DELIVERY', 'FAILED', 'ON_HOLD', 'BOOKED'].includes(p.status) && <Button size="sm" variant="outline" onClick={() => setRescheduling(true)}>Reschedule</Button>}
          {can('own_delivery.manage') && ['DELIVERED', 'PARTIALLY_DELIVERED'].includes(p.status) && <Button size="sm" variant="outline" onClick={() => setCorrecting(true)}>Correct</Button>}
        </>
      )}>
      {data.isLoading ? <LoadingState /> : data.error ? <ErrorState error={data.error} onRetry={() => void data.refetch()} /> : p && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <Card><CardContent>
            <h2 className="pt-1 text-sm font-medium">Timeline</h2>
            <ol className="mt-3 space-y-3">
              {[...(data.data?.steps ?? [])].reverse().map((s, i) => (
                <li key={i} className="flex gap-3 text-sm">
                  <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-3.5">{ICON[s.kind]}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block">{stepText(s)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {formatDateTime(s.at)}{s.rider ? ` · ${s.rider}` : ''}{s.by ? ` · ${s.by}` : ''}
                      {s.kind === 'ATTEMPT' && Number(s.amount) > 0 ? ` · collected ${formatMoney(s.amount)}` : ''}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </CardContent></Card>
          <Card><CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between pt-1"><StatusBadge value={p.status} map={PARCEL_STATUS} /><span className="font-mono">{p.tracking_code}</span></div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
              <dt className="text-muted-foreground">Customer</dt><dd>{p.customer_name}<span className="block font-mono text-xs">{p.phone}</span></dd>
              <dt className="text-muted-foreground">Address</dt><dd>{p.address}{p.area ? `, ${p.area}` : ''}{p.district ? `, ${p.district}` : ''}</dd>
              <dt className="text-muted-foreground">Zone</dt><dd>{p.zone ?? '—'}</dd>
              <dt className="text-muted-foreground">Rider</dt><dd>{p.rider ?? 'No rider yet'}</dd>
              <dt className="text-muted-foreground">Collect</dt><dd className="font-medium">{formatMoney(due)}{Number(p.collected_amount) > 0 && <span className="block text-xs font-normal text-muted-foreground">Collected {formatMoney(p.collected_amount)}</span>}</dd>
              <dt className="text-muted-foreground">Attempts</dt><dd>{p.attempt_count} of {p.max_attempts}{p.next_attempt_on ? ` · next ${p.next_attempt_on}` : ''}</dd>
              {p.last_reason && <><dt className="text-muted-foreground">Last reason</dt><dd>{REASONS[p.last_reason]}</dd></>}
            </dl>
            {p.proof_photo_path && (
              <Button size="sm" variant="outline" onClick={() => photo.mutate(p.proof_photo_path!)} disabled={photo.isPending}><Camera /> Photo proof</Button>
            )}
          </CardContent></Card>
        </div>
      )}
      {p && <OutcomeDialog parcel={p} open={recording} onClose={() => setRecording(false)} />}
      {p && <RescheduleDialog id={p.shipment_id} open={rescheduling} onClose={() => setRescheduling(false)} onDone={() => void qc.invalidateQueries({ queryKey: ['own-delivery'] })} />}
      {p && <CorrectDialog id={p.shipment_id} open={correcting} onClose={() => setCorrecting(false)} onDone={() => void qc.invalidateQueries({ queryKey: ['own-delivery'] })} />}
    </OdPage>
  )
}

function RescheduleDialog({ id, open, onClose, onDone }: { id: string; open: boolean; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState('')
  const save = useMutation({ mutationFn: () => rescheduleParcel(id, date), onSuccess: () => { toast.success('Rescheduled'); onDone(); onClose() } })
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Reschedule</DialogTitle><DialogDescription>A parcel out for delivery goes on hold until that day.</DialogDescription></DialogHeader>
        <Field label="Try again on"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!date || save.isPending} onClick={() => save.mutate()}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CorrectDialog({ id, open, onClose, onDone }: { id: string; open: boolean; onClose: () => void; onDone: () => void }) {
  const [status, setStatus] = useState<ParcelStatus>('RETURNING')
  const [reason, setReason] = useState('')
  const save = useMutation({ mutationFn: () => correctParcel(id, status, reason), onSuccess: () => { toast.success('Corrected'); onDone(); onClose() } })
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Correct a delivered parcel</DialogTitle><DialogDescription>The change and your reason are kept in the timeline and the audit log.</DialogDescription></DialogHeader>
        <Field label="New status">
          <Select value={status} onValueChange={(v) => setStatus(v as ParcelStatus)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{(['RETURNING', 'OUT_FOR_DELIVERY', 'RETURNED'] as ParcelStatus[]).map((s) => <SelectItem key={s} value={s}>{PARCEL_STATUS[s].label}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Scanned the wrong parcel" /></Field>
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>Correct</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

