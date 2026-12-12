import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Inbox } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/features/auth/auth-context'
import { APPROVAL_KINDS, REASONS } from '@/features/own-delivery/labels'
import { OD, OdPage, useOwnDelivery, usePendingApprovals } from '@/features/own-delivery/od-page'
import { useUrlState } from '@/hooks/use-url-state'
import { formatDateTime, formatMoney, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { type Approval, approvals, decideApproval } from '@/services/own-delivery'

/** What a request changes, in the office's words: items kept, old and new amount, the charge. */
function Change({ a }: { a: Approval }) {
  const r = a.requested
  const lines: string[] = []
  if (a.kind === 'PARTIAL') {
    lines.push(`Coming back: ${(r.items_back ?? []).map((i) => `${i.quantity}× ${i.name}${i.variant ? ` (${i.variant})` : ''}`).join(', ') || '—'}`)
    lines.push(`Collect ${formatMoney(r.old_amount)} → ${formatMoney(r.amount ?? r.new_amount)} (items worth ${formatMoney(r.returned_value)} back)`)
  } else if (a.kind === 'AMOUNT_CHANGE') {
    lines.push(`Collect ${formatMoney(r.old_amount)} → ${formatMoney(r.amount)}`)
  } else if (a.kind === 'CHARGE_CHANGE') {
    lines.push(`Refusal charge ${formatMoney(r.default_charge)} → ${formatMoney(r.charge)}`)
  } else if (a.kind === 'REFUSAL_RETURN') {
    lines.push(`Return, ${r.return_type === 'PAID' ? `charge paid ${formatMoney(r.charge ?? r.default_charge)}` : 'nothing paid'}`)
  } else if (a.kind === 'RESCHEDULE') {
    lines.push(`Try again on ${r.date ?? '—'}`)
  }
  if (r.reason) lines.push(`Reason: ${REASONS[r.reason] ?? r.reason}`)
  if (r.note) lines.push(`Rider's note: ${r.note}`)
  return <ul className="space-y-0.5 text-sm">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
}

function Request({ a }: { a: Approval }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const decide = useMutation({
    mutationFn: (approve: boolean) => decideApproval(a.id, approve, note || undefined),
    onSuccess: (_, approve) => { toast.success(approve ? 'Approved' : 'Rejected: the parcel stays out for delivery'); void qc.invalidateQueries({ queryKey: ['own-delivery'] }) },
  })
  const pending = a.status === 'PENDING'
  return (
    <Card className="gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-medium">{APPROVAL_KINDS[a.kind].label}
            {!pending && <Badge variant={a.status === 'APPROVED' ? 'success' : a.status === 'REJECTED' ? 'danger' : 'neutral'}>{a.status.toLowerCase()}</Badge>}
          </p>
          <p className="text-[13px] text-muted-foreground">
            <Link to={`${OD}/parcels/${a.parcel.shipment_id}`} className="font-mono text-foreground hover:underline">{a.parcel.tracking_code}</Link>
            {' · '}Order {a.parcel.order_number} · {a.parcel.customer_name} · {a.rider ?? 'rider'} · {timeAgo(a.created_at)}
          </p>
        </div>
      </div>
      <Change a={a} />
      {pending && can('own_delivery.dispatch') ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the rider (optional)" className="min-w-0 flex-1 sm:max-w-sm" maxLength={500} />
          <Button size="sm" variant="outline" onClick={() => decide.mutate(false)} disabled={decide.isPending}>Reject</Button>
          <Button size="sm" onClick={() => decide.mutate(true)} disabled={decide.isPending}>Approve</Button>
        </div>
      ) : !pending && (
        <p className="text-xs text-muted-foreground">{a.decided_by ?? 'Decided'} · {formatDateTime(a.decided_at)}{a.decision_note ? ` · “${a.decision_note}”` : ''}</p>
      )}
    </Card>
  )
}

/** Riders' requests waiting for the office; refreshed every 10 seconds. */
export default function OwnApprovalsPage() {
  const active = !!useOwnDelivery().data?.active
  const [state, update] = useUrlState({ show: 'PENDING' })
  const pending = usePendingApprovals(active && state.show === 'PENDING')
  const history = useQuery({ queryKey: ['own-delivery', 'approvals', 'ALL'], queryFn: () => approvals('ALL'), enabled: active && state.show === 'ALL' })
  const q = state.show === 'PENDING' ? pending : history
  return (
    <OdPage title="Approvals">
      <div className="flex gap-1">
        {[['PENDING', `Waiting${pending.data?.pending ? ` (${pending.data.pending})` : ''}`], ['ALL', 'History']].map(([v, label]) => (
          <button key={v} type="button" onClick={() => update({ show: v })}
            className={cn('rounded-md px-2.5 py-1 text-[13px]', state.show === v ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60')}>{label}</button>
        ))}
      </div>
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        : !q.data?.items.length ? <EmptyState icon={<Inbox />} title={state.show === 'PENDING' ? 'Nothing waiting' : 'No requests yet'} description="When a rider asks before changing an amount or delivering part of a parcel, it appears here." />
        : <div className="space-y-3">{q.data.items.map((a) => <Request key={a.id} a={a} />)}</div>}
    </OdPage>
  )
}
