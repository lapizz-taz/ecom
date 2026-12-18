import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { BookCourierDialog } from '@/features/orders/book-courier-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/lib/toast'
import { cancelOwnDelivery, OWN_CANCELLABLE } from '@/services/own-delivery'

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
