import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { LogoMark } from '@/components/brand/logo'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/auth-context'
import { BookCourierDialog } from '@/features/orders/book-courier-dialog'
import { ownBookable } from '@/services/own-delivery'

/**
 * Approved Orders: "Book 6 orders with Fullfilio Delivery". Orders not booked yet whose area or address is one a rider
 * covers (or in a rider's zone, such as Inside Dhaka), so the office sees at once which orders its own riders can take.
 * Booking opens the usual booking window with those orders and Fullfilio Delivery chosen; each parcel goes to its
 * area's rider.
 */
export function OwnDeliveryBookableBanner({ onBooked }: { onBooked: () => void }) {
  const { can } = useAuth()
  const q = useQuery({ queryKey: ['own-delivery', 'bookable'], queryFn: ownBookable, staleTime: 15_000, refetchInterval: 60_000, retry: false })
  const [open, setOpen] = useState(false)
  const b = q.data
  if (!b?.enabled || !b.total || !b.courier_id) return null
  const who = b.riders.slice(0, 3).map((r) => `${r.name} ${r.count}`).join(' · ')
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-3 py-2.5">
      <LogoMark className="size-8" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">Book {b.total} {b.total === 1 ? 'order' : 'orders'} with {b.brand}</p>
        <p className="truncate text-xs text-muted-foreground">In your riders' areas{who ? ` · ${who}` : ''}</p>
      </div>
      {can('shipments.manage') && <Button size="sm" onClick={() => setOpen(true)}>Book {b.total}</Button>}
      <BookCourierDialog open={open} onOpenChange={setOpen} orderIds={b.orders.map((o) => o.id)} courierId={b.courier_id}
        orderNumber={(id) => b.orders.find((o) => o.id === id)?.order_number ?? id.slice(0, 8)}
        onDone={() => { void q.refetch(); onBooked() }} />
    </div>
  )
}
