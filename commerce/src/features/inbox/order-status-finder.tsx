import { useMutation, useQuery } from '@tanstack/react-query'
import { FileText, Loader2, PackageCheck, Search } from 'lucide-react'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { useDebounce } from '@/hooks/use-debounce'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatMoney } from '@/lib/format'
import { toast } from '@/lib/toast'
import { orderMessage } from '@/services/inbox'
import { searchOrders } from '@/services/orders'
import { PhonePanel } from './phone-panel'

/** An order shown in the finder: from this chat, or found by invoice number or phone. */
interface FoundOrder { id: string; order_number: string; name: string | null; total: number; created_at: string; status: string; linked?: boolean }

const STATUS_WORD: Record<string, string> = {
  PENDING: 'Web order', FRAUD_CHECK: 'Checking', ADVANCE_REQUIRED: 'Advance due', FRAUD_REVIEW: 'Fraud review',
  CONFIRMATION_REQUIRED: 'To confirm', CONFIRMED: 'Approved', PRE_ORDER: 'Pre-order', PROCESSING: 'Processing',
  PRODUCTION: 'In production', QUALITY_CHECK: 'Quality check', PACKING: 'Packing', READY_TO_SHIP: 'Ready to ship',
  SHIPPED: 'Shipped', PENDING_CANCEL: 'Cancelling', DELIVERED: 'Delivered', PARTIALLY_DELIVERED: 'Partly delivered',
  CANCELLED: 'Cancelled', RETURN_REQUESTED: 'Return asked', RETURNING: 'Coming back', RETURNED: 'Returned',
  FAILED_DELIVERY: 'Delivery failed', LOST: 'Lost', REJECTED_FRAUD: 'Rejected',
}

/** What was typed, read as a search: a phone number pasted with +88, spaces or dashes becomes its digits. */
export function finderQuery(raw: string): string {
  const t = raw.trim()
  const digits = t.replace(/[\s()+-]/g, '')
  if (/^\d{10,15}$/.test(digits)) return digits.replace(/^(?:00)?880/, '0')
  return t
}

/**
 * Send order status (24 Dec 2026, the owner: "give the invoice number or paste the phone number and the order comes,
 * and from here share the order status"). This chat's own orders come first; typing an invoice number or pasting a
 * phone number finds any other order of the store. A tap puts the order's status (or its invoice) in the message
 * box, to check and send.
 */
export function OrderStatusFinder({ chatOrders, phone, onInsert, className, labelClass }: {
  chatOrders: Array<{ id: string; order_number: string; status: string; total_amount: number; created_at: string; linked: boolean }>
  phone: string | null
  onInsert: (text: string) => void
  className: string
  labelClass: string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const term = useDebounce(finderQuery(q), 300)
  const found = useQuery({
    queryKey: ['inbox-order-finder', term],
    queryFn: () => searchOrders({ q: term }, 'created_at', 'desc', 8, 0),
    enabled: open && term.length >= 3,
    staleTime: 20_000,
  })
  const write = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: 'STATUS' | 'INVOICE' }) => orderMessage(id, kind),
    onSuccess: (text) => { onInsert(text); setOpen(false); setQ('') },
    onError: (e) => toast.error(toUserMessage(e)),
  })

  const mine: FoundOrder[] = chatOrders.map((o) => ({ id: o.id, order_number: o.order_number, name: null, total: o.total_amount, created_at: o.created_at, status: o.status, linked: o.linked }))
  const others: FoundOrder[] = (found.data?.items ?? []).filter((o) => !mine.some((m) => m.id === o.id))
    .map((o) => ({ id: o.id, order_number: o.order_number, name: o.customer_name, total: o.total_amount, created_at: o.created_at, status: o.status }))
  const searching = term.length >= 3
  const rows = searching ? [...mine.filter((m) => m.order_number.includes(term)), ...others] : mine

  return (
    <PhonePanel open={open} onOpenChange={setOpen} title="Send order status" className="w-[22rem]"
      trigger={
        <button type="button" className={className} title="Send an order's status">
          <PackageCheck /><span className={labelClass}>Status</span>
        </button>
      }>
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Invoice number or phone number" aria-label="Invoice number or phone number"
            inputMode="search" className="h-10 pl-8 text-base sm:h-9 sm:text-sm" />
          {found.isFetching && <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />}
        </div>
        {!searching && phone && (
          <button type="button" onClick={() => setQ(phone)} className="text-xs text-primary hover:underline">Find orders on {phone}</button>
        )}
        <ul className="max-h-[50dvh] space-y-1 overflow-y-auto sm:max-h-72">
          {rows.map((o) => (
            <li key={o.id} className="flex items-center gap-2 rounded-lg border px-2.5 py-2">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-sm">
                  <span className="font-mono font-medium tabular-nums">{o.order_number}</span>
                  {o.linked && <span className="rounded bg-primary/10 px-1 text-[10px] text-primary">This chat</span>}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {STATUS_WORD[o.status] ?? o.status} · {formatMoney(o.total)} · {formatDate(o.created_at)}{o.name ? ` · ${o.name}` : ''}
                </p>
              </div>
              <button type="button" disabled={write.isPending} onClick={() => write.mutate({ id: o.id, kind: 'STATUS' })}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground transition-opacity disabled:opacity-50 sm:h-8">
                {write.isPending && write.variables?.id === o.id && write.variables.kind === 'STATUS' ? <Loader2 className="size-3.5 animate-spin" /> : <PackageCheck className="size-3.5" />} Status
              </button>
              <button type="button" disabled={write.isPending} onClick={() => write.mutate({ id: o.id, kind: 'INVOICE' })} aria-label={`Invoice of ${o.order_number}`}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50 sm:size-8">
                {write.isPending && write.variables?.id === o.id && write.variables.kind === 'INVOICE' ? <Loader2 className="size-3.5 animate-spin" /> : <FileText className="size-3.5" />}
              </button>
            </li>
          ))}
          {searching && !found.isFetching && rows.length === 0 && <li className="p-3 text-center text-xs text-muted-foreground">No order with that invoice or phone number.</li>}
          {!searching && rows.length === 0 && <li className="p-3 text-center text-xs text-muted-foreground">No order in this chat yet. Type an invoice number or paste a phone number.</li>}
        </ul>
        <p className="px-1 text-[11px] text-muted-foreground">The status goes into the message box, so you can check it before sending.</p>
      </div>
    </PhonePanel>
  )
}
