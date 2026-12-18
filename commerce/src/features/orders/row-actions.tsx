import { useMutation } from '@tanstack/react-query'
import { Ban, Check, CircleCheck, Copy, ExternalLink, FileText, MoreVertical, NotebookPen, PackageMinus, PackageX, Pencil, Printer, ShieldAlert, Truck, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { useDirectPrint } from '@/features/fulfillment/direct-print'
import { EditOrderPopup } from '@/features/orders/edit-order-popup'
import { copyText } from '@/features/orders/phone-menu'
import { CancelOwnDeliveryDialog, ChangeDeliveryDialog } from '@/features/own-delivery/cancel-delivery'
import { CANCEL_VIA_COURIER, CANCELLABLE, NEEDS_REASON, NEXT_ACTIONS, ORDER_STATUS, RECEIVABLE } from '@/lib/status'
import { toast } from '@/lib/toast'
import { addOrderNote, approveOrders, transitionOrder } from '@/services/orders'
import type { OrderStatus } from '@/types/domain'

// One order's ⋯ menu in a list: open it, print, copy the tracking message, move it on (the same next steps
// as the order page), receive a return or record a partial delivery there, cancel, add a note.

export function OrderRowActions({ orderId, orderNumber, status, web, message, ownBooking, change, onChanged }: {
  orderId: string
  orderNumber: string
  status: OrderStatus
  /** Not approved yet: approved with approve_orders (fraud and limit checks), nothing to print. */
  web: boolean
  /** The tracking message for the customer, when the parcel has a tracking link or ID. */
  message?: string | null
  /** Booked with Fullfilio Delivery and still at the shop: offers Cancel Fullfilio Delivery (to book another courier). */
  ownBooking?: boolean
  /** Change delivery method: 'own' (Fullfilio Delivery still at the shop) or 'none' (no courier has it yet). */
  change?: 'own' | 'none' | null
  onChanged?: () => void
}) {
  const { can } = useAuth()
  const directPrint = useDirectPrint()
  const [asking, setAsking] = useState<OrderStatus | null>(null)
  const [noting, setNoting] = useState(false)
  const [editing, setEditing] = useState(false)
  const [dropOwn, setDropOwn] = useState(false)
  const [changing, setChanging] = useState(false)
  const [note, setNote] = useState('')
  const move = useMutation({
    mutationFn: ({ to, reason }: { to: OrderStatus; reason: string }) => transitionOrder(orderId, to, reason),
    onSuccess: (_, v) => { toast.success(`${orderNumber}: ${ORDER_STATUS[v.to]?.label ?? v.to}`); onChanged?.() },
  })
  const approve = useMutation({
    mutationFn: () => approveOrders([orderId]),
    onSuccess: (r) => { if (r.failed.length) toast.error(`${orderNumber}: ${r.failed[0].error}`); else toast.success(`${orderNumber} approved`); onChanged?.() },
  })
  const addNote = useMutation({
    mutationFn: () => addOrderNote(orderId, note.trim()),
    onSuccess: () => { toast.success(`Note added to ${orderNumber}`); setNoting(false); setNote(''); onChanged?.() },
  })

  const moves = can('orders.status') ? (NEXT_ACTIONS[status] ?? []).filter((a) => !(web && a.to === 'CONFIRMED')) : []
  const canApprove = web && can('orders.status') && ['PENDING', 'CONFIRMATION_REQUIRED'].includes(status)
  const receive = !web && can('orders.status') && RECEIVABLE.includes(status) && status !== 'PENDING_CANCEL'
  const partial = !web && can('orders.status') && ['SHIPPED', 'FAILED_DELIVERY'].includes(status)
  const cancel: OrderStatus | null = !can('orders.cancel') ? null : CANCEL_VIA_COURIER.includes(status) ? 'PENDING_CANCEL' : CANCELLABLE.includes(status) ? 'CANCELLED' : null
  const go = (to: OrderStatus) => (NEEDS_REASON.includes(to) ? setAsking(to) : move.mutate({ to, reason: '' }))
  const cancelOwn = !web && !!ownBooking && (can('orders.update') || can('own_delivery.dispatch'))
  // Booking another courier needs the booking permission; cancelling Fullfilio Delivery first needs cancelOwn's.
  const canChange = !web && !!change && can('orders.fulfill') && (change === 'none' || cancelOwn)
  const working = canApprove || moves.length > 0 || receive || partial || cancelOwn || canChange

  return (
    <>
      {directPrint.dialog}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${orderNumber}`} disabled={move.isPending || approve.isPending}><MoreVertical /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuItem asChild>
            <Link to={`/admin/orders/${orderId}`}><FileText /> Order details <ExternalLink className="ml-auto size-3.5 text-muted-foreground" /></Link>
          </DropdownMenuItem>
          {!web && can('orders.fulfill') && (
            <>
              <DropdownMenuItem disabled={directPrint.busy} onSelect={() => void directPrint.print([orderId], 'label')}><Printer /> Print sticker</DropdownMenuItem>
              <DropdownMenuItem disabled={directPrint.busy} onSelect={() => void directPrint.print([orderId], 'invoice')}><FileText /> Print invoice</DropdownMenuItem>
            </>
          )}
          {message && <DropdownMenuItem onSelect={() => void copyText(message, 'Message for the customer')}><Copy /> Copy tracking for customer</DropdownMenuItem>}
          {can('orders.update') && <DropdownMenuItem onSelect={() => setEditing(true)}><Pencil /> Edit order…</DropdownMenuItem>}

          {working && <DropdownMenuSeparator />}
          {canApprove && <DropdownMenuItem onSelect={() => approve.mutate()}><CircleCheck /> Approve order</DropdownMenuItem>}
          {moves.map((a) => <DropdownMenuItem key={a.to} onSelect={() => go(a.to)}><Check /> {a.label}</DropdownMenuItem>)}
          {partial && <DropdownMenuItem asChild><Link to={`/admin/orders/${orderId}?action=partial`}><PackageMinus /> Partial delivery…</Link></DropdownMenuItem>}
          {receive && (
            <DropdownMenuItem asChild>
              <Link to={`/admin/orders/${orderId}?action=return`}><Undo2 /> {status === 'PARTIALLY_DELIVERED' ? 'Receive items sent back…' : 'Receive return…'}</Link>
            </DropdownMenuItem>
          )}
          {canChange && <DropdownMenuItem onSelect={() => setChanging(true)}><Truck /> Change delivery method…</DropdownMenuItem>}
          {cancelOwn && <DropdownMenuItem onSelect={() => setDropOwn(true)}><PackageX /> Cancel Fullfilio Delivery…</DropdownMenuItem>}
          {cancel && (
            <DropdownMenuItem variant="destructive" onSelect={() => setAsking(cancel)}>
              <Ban /> {cancel === 'PENDING_CANCEL' ? 'Ask courier to cancel…' : 'Cancel order…'}
            </DropdownMenuItem>
          )}

          {can('orders.update') && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setNoting(true)}><NotebookPen /> Add note…</DropdownMenuItem>
            </>
          )}
          {!web && can('orders.override') && (
            <DropdownMenuItem asChild><Link to={`/admin/orders/super-edit?order=${orderId}`}><ShieldAlert /> Super Edit</Link></DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <EditOrderPopup orderId={orderId} open={editing} onOpenChange={setEditing} onDone={onChanged} />
      {canChange && change && <ChangeDeliveryDialog orderId={orderId} orderNumber={orderNumber} mode={change} open={changing} onOpenChange={setChanging} onDone={onChanged} />}
      {cancelOwn && <CancelOwnDeliveryDialog orderId={orderId} orderNumber={orderNumber} open={dropOwn} onOpenChange={setDropOwn} onDone={onChanged} />}

      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        title={asking === 'CANCELLED' ? `Cancel ${orderNumber}?` : `${ORDER_STATUS[asking ?? status]?.label ?? ''}: ${orderNumber}`}
        description={asking === 'CANCELLED' ? 'Reserved stock goes back and the customer is not charged. This cannot be undone.' : undefined}
        destructive={asking === 'CANCELLED' || asking === 'LOST'}
        reason
        reasonRequired={asking !== null && NEEDS_REASON.includes(asking)}
        reasonLabel="Reason (kept in the order history)"
        confirmLabel={asking === 'CANCELLED' ? 'Cancel order' : 'Confirm'}
        onConfirm={(reason) => move.mutateAsync({ to: asking!, reason })}
      />

      <Dialog open={noting} onOpenChange={(o) => { setNoting(o); if (!o) setNote('') }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Note on {orderNumber}</DialogTitle>
            <DialogDescription>For your team only; it shows on the order.</DialogDescription>
          </DialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} placeholder="e.g. Customer asked to deliver after 5 pm" aria-label="Note" autoFocus />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setNoting(false)}>Close</Button>
            <Button disabled={!note.trim() || addNote.isPending} onClick={() => addNote.mutate()}>Add note</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
