import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Field } from '@/components/common/field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { formatMoney } from '@/lib/format'
import { toast } from '@/lib/toast'
import { type Outcome, type OwnParcel, type Reason, recordOutcomeForRider } from '@/services/own-delivery'
import { REASONS } from './labels'

const OUTCOMES: Array<{ value: Outcome; label: string }> = [
  { value: 'DELIVERED', label: 'Delivered' },
  { value: 'FAILED', label: 'Failed attempt' },
  { value: 'ON_HOLD', label: 'Reschedule (on hold)' },
  { value: 'RETURN', label: 'Customer refused (return)' },
]

/**
 * The office records what happened at the door for the rider (on the phone with them): no approval needed.
 * A partial delivery is recorded in the rider app or with the order's "Partial delivery…".
 */
export function OutcomeDialog({ parcel, open, onClose }: { parcel: OwnParcel; open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const [outcome, setOutcome] = useState<Outcome>('DELIVERED')
  const [reason, setReason] = useState<Reason>('NOT_REACHABLE')
  const [note, setNote] = useState('')
  const [date, setDate] = useState('')
  const [returnType, setReturnType] = useState<'PAID' | 'UNPAID'>('UNPAID')
  const due = Math.max(0, Number(parcel.collect_amount) - Number(parcel.collected_amount))
  const [amount, setAmount] = useState(String(due))
  useEffect(() => { if (open) { setOutcome('DELIVERED'); setNote(''); setAmount(String(due)) } }, [open, due])
  const save = useMutation({
    mutationFn: () => recordOutcomeForRider(parcel.shipment_id, {
      outcome,
      reason: outcome === 'DELIVERED' ? undefined : outcome === 'ON_HOLD' ? 'ASKED_LATER_DATE' : outcome === 'RETURN' ? 'CUSTOMER_REFUSED' : reason,
      note: note || undefined,
      amount: outcome === 'DELIVERED' && Number(amount) !== due ? Number(amount) : undefined,
      date: outcome === 'ON_HOLD' ? date : undefined,
      return_type: outcome === 'RETURN' ? returnType : undefined,
      event_key: crypto.randomUUID(),
    }),
    onSuccess: () => {
      toast.success('Recorded')
      void qc.invalidateQueries({ queryKey: ['own-delivery'] })
      onClose()
    },
  })
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record for the rider</DialogTitle>
          <DialogDescription>Parcel {parcel.tracking_code} · {parcel.rider ?? 'no rider'} · collect {formatMoney(due)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="What happened">
            <Select value={outcome} onValueChange={(v) => setOutcome(v as Outcome)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{OUTCOMES.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {outcome === 'DELIVERED' && (
            <Field label="Collected" hint="Change it only when the customer paid a different amount.">
              <Input type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
          )}
          {outcome === 'FAILED' && (
            <Field label="Reason">
              <Select value={reason} onValueChange={(v) => setReason(v as Reason)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(REASONS) as Reason[]).filter((r) => r !== 'ASKED_LATER_DATE').map((r) => <SelectItem key={r} value={r}>{REASONS[r]}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}
          {outcome === 'ON_HOLD' && <Field label="Try again on"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
          {outcome === 'RETURN' && (
            <Field label="Refusal charge">
              <Select value={returnType} onValueChange={(v) => setReturnType(v as 'PAID' | 'UNPAID')}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="PAID">The customer paid the charge</SelectItem>
                  <SelectItem value="UNPAID">Nothing paid</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field label="Note" hint={outcome === 'FAILED' && reason === 'OTHER' ? 'Required: say what happened.' : undefined}>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || (outcome === 'ON_HOLD' && !date)}>Record</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
