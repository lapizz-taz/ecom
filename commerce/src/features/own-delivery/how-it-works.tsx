import { ChevronDown, ClipboardCheck, HandCoins, MapPin, PackageCheck, Printer, Truck, XCircle } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { cn } from '@/lib/utils'
import { OD } from './od-page'

const STEPS: Array<{ icon: ReactNode; title: string; text: ReactNode }> = [
  {
    icon: <MapPin />,
    title: 'Give each rider their areas',
    text: <>In <Link to={`${OD}/riders`} className="underline">Riders</Link>, write the areas a rider covers (Mirpur, Kazipara, Shewrapara, Senpara) or tick a whole zone such as Inside Dhaka. An order whose area or address names one of them is that rider's.</>,
  },
  {
    icon: <ClipboardCheck />,
    title: 'Book from Approved Orders',
    text: <>Approved Orders shows "Book 6 orders with Fullfilio Delivery" for orders in your riders' areas. Book them; each parcel is given to its area's rider at once, with no extra setting.</>,
  },
  {
    icon: <Printer />,
    title: 'Print the label',
    text: <>A parcel goes to a rider only after its label is printed. Dispatch marks the ones still to print with "Print first".</>,
  },
  {
    icon: <Truck />,
    title: 'Hand it to the rider',
    text: <>Mark the order Shipped, scan it out on <Link to={`${OD}/dispatch`} className="underline">Dispatch</Link>, or let the rider tap "I have it" in the rider app. It is then out for delivery with that rider.</>,
  },
  {
    icon: <PackageCheck />,
    title: 'The rider delivers',
    text: <>At the door the rider marks it Delivered (or partly delivered, failed, on hold, refused). The cash they collect is counted against them.</>,
  },
  {
    icon: <HandCoins />,
    title: 'Take the cash, pay the rider',
    text: <>Dispatch and <Link to={`${OD}/cash`} className="underline">Cash</Link> show the cash with each rider, their earnings and what they hand over. Receive it there; returns come back the same way.</>,
  },
  {
    icon: <XCircle />,
    title: 'A cancelled order leaves',
    text: <>Cancelling an order cancels its parcel while it is still at the shop, and it leaves Dispatch. A parcel already out comes back as a return.</>,
  },
]

/** The rules of Own Delivery in seven steps, on the Overview. Closed to start with; it opens with the height growing
 *  and the steps coming in one by one (no movement with reduced motion). */
export function OwnDeliveryHowItWorks() {
  const [open, setOpen] = useState(false)
  // Counts the openings, so the steps come in again each time it opens.
  const [opened, setOpened] = useState(0)
  const toggle = () => setOpen((o) => { if (!o) setOpened((n) => n + 1); return !o })
  return (
    <section className="rounded-xl border bg-card">
      <button type="button" onClick={toggle} aria-expanded={open} aria-controls="od-how-it-works"
        className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left transition-colors hover:bg-muted/40">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium">How Fullfilio Delivery works</span>
          <span className="block text-[13px] text-muted-foreground">From a booked order to the cash in your hand, in seven steps</span>
        </span>
        <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-300 ease-out motion-reduce:transition-none', open && 'rotate-180')} />
      </button>
      {/* Height animates with grid rows 0fr → 1fr; the steps are inert while closed. */}
      <div id="od-how-it-works" inert={!open}
        className={cn('grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}>
        <div className="overflow-hidden">
          <ol key={opened} className="grid gap-x-6 gap-y-4 border-t px-4 py-4 sm:grid-cols-2 lg:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className={cn('flex gap-3', open && 'record-tile')} style={open ? { animationDelay: `${80 + i * 45}ms` } : undefined}>
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4">{s.icon}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium"><span className="font-mono text-xs text-muted-foreground tabular-nums">{i + 1}</span> {s.title}</span>
                  <span className="mt-0.5 block text-[13px] leading-relaxed text-muted-foreground">{s.text}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}
