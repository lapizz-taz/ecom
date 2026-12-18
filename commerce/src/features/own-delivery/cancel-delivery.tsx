import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/lib/toast'
import { cancelOwnDelivery, OWN_CANCELLABLE } from '@/services/own-delivery'

/** Is this the order's Fullfilio Delivery booking, still at the shop (so it can be cancelled from the order)? */
export function ownBookingCancellable(shipment: { provider?: string | null; status?: string | null } | null | undefined) {
  return !!shipment && shipment.provider === 'own' && OWN_CANCELLABLE.includes(shipment.status ?? '')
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
