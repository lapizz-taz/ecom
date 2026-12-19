import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { BookCourierDialog } from '@/features/orders/book-courier-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/lib/toast'
import { cancelDelivery, cancelOwnDelivery, OWN_CANCELLABLE } from '@/services/own-delivery'

/** Is this the order's Fullfilio Delivery booking, still at the shop (so it can be cancelled from the order)? */
export function ownBookingCancellable(shipment: { provider?: string | null; status?: string | null } | null | undefined) {
  return !!shipment && shipment.provider === 'own' && OWN_CANCELLABLE.includes(shipment.status ?? '')
}

/** Orders a courier can still be booked for (the courier function's own list). */
const BOOKABLE = ['CONFIRMED', 'PROCESSING', 'PACKING', 'READY_TO_SHIP']

/**
 * Can the delivery method be changed from the order's menu? 'own' when Fullfilio Delivery has it and it is still at the
 * shop (cancelled first, then booked again), 'none' when no courier has a tracking code yet, null otherwise (a courier
 * such as Pathao or Steadfast already has the parcel: that is cancelled with the courier, not here).
 */
export function deliveryChange(status: string, shipment: { provider?: string | null; status?: string | null; tracking_number?: string | null } | null | undefined): 'own' | 'none' | null {
  if (!BOOKABLE.includes(status)) return null
  if (ownBookingCancellable(shipment)) return 'own'
  if (!shipment || !shipment.tracking_number) return 'none'
  return null
}

/**
 * Change delivery method: with Fullfilio Delivery still at the shop, it is cancelled first (one tap, the reason is
 * written for you), then the usual booking window opens for this order to pick Pathao, Steadfast or another courier.
 */
export function ChangeDeliveryDialog({ orderId, orderNumber, mode, open, onOpenChange, onDone }: {
  orderId: string
  orderNumber: string
  mode: 'own' | 'none'
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone?: () => void
}) {
  const [booking, setBooking] = useState(false)
  const cancel = useMutation({
    mutationFn: () => cancelOwnDelivery(orderId, 'Delivery method changed to another courier'),
    onSuccess: () => { onOpenChange(false); setBooking(true); onDone?.() },
  })
  const asking = open && mode === 'own'
  const bookingOpen = booking || (open && mode === 'none')
  return (
    <>
      <Dialog open={asking} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Change delivery method for {orderNumber}</DialogTitle>
            <DialogDescription>
              Fullfilio Delivery has this parcel now. It is cancelled first (taken off your riders' lists), then you choose
              the new courier. A label already printed should be thrown away; print the new one after booking.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Keep Fullfilio Delivery</Button>
            <Button disabled={cancel.isPending} onClick={() => cancel.mutate()}>Choose another courier</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <BookCourierDialog open={bookingOpen} orderIds={[orderId]} orderNumber={() => orderNumber}
        onOpenChange={(o) => { if (!o) { setBooking(false); onOpenChange(false) } }} onDone={() => onDone?.()} />
    </>
  )
}

/** Cancel Fullfilio Delivery: the parcel leaves the rider's list and the order can be booked with Pathao or another courier. */
export function CancelOwnDeliveryDialog({ orderId, orderNumber, open, onOpenChange, onDone }: {
  orderId: string
  orderNumber: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone?: () => void
}) {
  const [reason, setReason] = useState('')
  const cancel = useMutation({
    mutationFn: () => cancelOwnDelivery(orderId, reason.trim()),
    onSuccess: () => {
      toast.success(`${orderNumber}: Fullfilio Delivery cancelled. Book it with another courier now.`)
      setReason('')
      onOpenChange(false)
      onDone?.()
    },
  })
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setReason('') }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel Fullfilio Delivery for {orderNumber}?</DialogTitle>
          <DialogDescription>
            The parcel is taken off your riders' lists and its tracking code stops working. The order itself stays as it is,
            so you can book it with Pathao or another courier right after. A label already printed should be thrown away.
          </DialogDescription>
        </DialogHeader>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300}
          placeholder="e.g. Booked by mistake, sending with Pathao" aria-label="Why (kept in the order history)" autoFocus />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Keep it</Button>
          <Button variant="destructive" disabled={reason.trim().length < 3 || cancel.isPending} onClick={() => cancel.mutate()}>
            Cancel delivery
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Written in each order's history when the delivery method is changed in bulk. */
const CHANGE_REASON = 'Delivery method changed to another courier'

type BulkRow = { id: string; number: string; courier: string | null; own: boolean; result?: { ok: boolean; text: string } }

/**
 * Approved Orders → selection → Cancel delivery: every selected order's courier booking is cancelled so it can be booked
 * again. Fullfilio Delivery is cancelled in full; for Pathao, Steadfast, RedX and the rest the person first cancels them
 * in that courier's own panel and ticks that here (their connections have no cancel). Each order says what happened.
 * Change delivery method (mode 'change', 19 Dec 2026, the owner): the same, then "Book with another courier" opens the
 * booking window for the orders that are free now (it starts on the preferred courier, e.g. Pathao). Orders with no
 * courier yet need nothing cancelled and go straight to booking.
 */
export function BulkCancelDeliveryDialog({ open, onOpenChange, orders, onDone, mode = 'cancel', onRebook }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  orders: Array<{ id: string; number: string; courier: string | null; provider: string | null }>
  onDone?: () => void
  mode?: 'cancel' | 'change'
  /** Change mode: the orders ready to book again. */
  onRebook?: (ids: string[]) => void
}) {
  const change = mode === 'change'
  const [reason, setReason] = useState(change ? CHANGE_REASON : '')
  const [confirmed, setConfirmed] = useState(false)
  const [rows, setRows] = useState<BulkRow[] | null>(null)
  const [running, setRunning] = useState(false)
  const list: BulkRow[] = rows ?? orders.map((o) => ({ id: o.id, number: o.number, courier: o.courier, own: o.provider === 'own' }))
  const others = [...new Set(list.filter((r) => r.courier && !r.own).map((r) => r.courier as string))]
  const done = rows?.every((r) => r.result) ?? false

  const close = (o: boolean) => {
    if (running) return
    onOpenChange(o)
    if (!o) { setRows(null); setReason(change ? CHANGE_REASON : ''); setConfirmed(false) }
  }
  async function run() {
    setRunning(true)
    const work = list.map((r) => ({ ...r, result: undefined }))
    setRows(work)
    for (const r of work) {
      let result: BulkRow['result']
      if (change && !r.courier && !r.own) {
        result = { ok: true, text: 'Ready to book' }
        setRows((rs) => rs?.map((x) => (x.id === r.id ? { ...x, result } : x)) ?? null)
        continue
      }
      try {
        const res = await cancelDelivery(r.id, reason.trim(), confirmed)
        result = { ok: true, text: res.kind === 'OWN' ? 'Fullfilio Delivery cancelled' : `${res.courier ?? 'Courier'} booking removed` }
      } catch (e) {
        result = { ok: false, text: (e as Error).message.replace(/^[A-Z_]+: /, '') }
      }
      setRows((rs) => rs?.map((x) => (x.id === r.id ? { ...x, result } : x)) ?? null)
    }
    setRunning(false)
    onDone?.()
  }
  const ok = rows?.filter((r) => r.result?.ok).length ?? 0

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{change ? 'Change delivery method for' : 'Cancel delivery for'} {list.length} order{list.length === 1 ? '' : 's'}</DialogTitle>
          <DialogDescription>
            {change
              ? 'Each order\'s courier booking is cancelled first, then you book them with the courier you want (Pathao, Steadfast or another). The orders keep their stage. Parcels a courier already picked up are left as they are.'
              : 'Takes each order\'s courier booking off so it can be booked again with any courier. The orders keep their stage. Parcels a courier already picked up are left as they are.'}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-md border p-2 text-sm">
          {list.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-3">
              <span className="font-mono tabular-nums">{r.number}</span>
              <span className={r.result ? (r.result.ok ? 'text-foreground' : 'text-destructive') : 'text-muted-foreground'}>
                {r.result?.text ?? (r.own ? 'Fullfilio Delivery' : r.courier ?? 'No courier yet')}
              </span>
            </div>
          ))}
        </div>
        {!rows && (
          <>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300}
              placeholder="e.g. Sending these with Pathao instead" aria-label="Why (kept in each order's history)" />
            {others.length > 0 && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 size-4" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>
                  I already cancelled the {others.join(', ')} parcels in {others.length === 1 ? 'its' : 'their'} own merchant panel.
                  <span className="block text-xs text-muted-foreground">Their connections cannot cancel a parcel, so Fullfilio only removes the booking here.</span>
                </span>
              </label>
            )}
          </>
        )}
        {done && <p className="text-sm text-muted-foreground">{ok} of {list.length} {change ? 'ready to book' : 'cancelled'}.{change ? '' : ' Book them again with Book courier.'}</p>}
        <DialogFooter>
          <Button variant="ghost" disabled={running} onClick={() => close(false)}>{done ? 'Close' : 'Keep them'}</Button>
          {!rows && (
            <Button variant={change ? 'default' : 'destructive'} disabled={reason.trim().length < 3 || running} onClick={() => void run()}>
              {change ? 'Cancel and choose courier' : 'Cancel delivery'}
            </Button>
          )}
          {done && change && ok > 0 && onRebook && (
            <Button onClick={() => { const ids = (rows ?? []).filter((r) => r.result?.ok).map((r) => r.id); close(false); onRebook(ids) }}>
              Book {ok} with another courier
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
