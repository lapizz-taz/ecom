import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useState } from 'react'
import { ProductThumb } from '@/components/common/product-thumb'
import { Spinner } from '@/components/common/states'
import { cn } from '@/lib/utils'
import { orderLines } from '@/services/orders'

/**
 * "+ N more items" under an order's first products (Approved Orders, Web Orders, Search). A click shows the order's
 * other products right there, looking exactly like the ones above them (same picture size, spacing and text), each
 * picture opening big, and Show less folds them again; the order page is not opened (5 Dec 2026). The list only
 * carries an order's first products, so the rest load on the click.
 */
export function MoreItems({ orderId, more, shown, size = 32, className }: {
  orderId: string
  /** How many more pieces the order has than the lines shown (quantities, as item_count counts them). */
  more: number
  /** How many lines are already shown above (the rest are listed). */
  shown: number
  /** The picture size of the lines above, so these match them. */
  size?: number
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const lines = useQuery({ queryKey: ['order-lines', orderId], queryFn: () => orderLines(orderId), enabled: open, staleTime: 60_000 })
  if (more <= 0) return null
  const rest = (lines.data ?? []).slice(shown)
  return (
    // Clicks here never reach the row, which would open the order.
    <div className={cn(size >= 40 ? 'space-y-2' : 'space-y-1.5', className)} onClick={(e) => e.stopPropagation()}>
      {open && (lines.isLoading ? <p className="flex items-center gap-2 text-xs text-muted-foreground"><Spinner /> Loading the products…</p>
        : lines.error ? <p className="text-xs text-destructive">Could not load the products. Try again.</p>
        : rest.map((l) => {
          const name = `${l.product_name}${l.variant_title && l.variant_title !== 'Default' ? ` · ${l.variant_title}` : ''}`
          return (
            <div key={l.id} className={cn('flex items-center', size >= 40 ? 'gap-2.5' : 'gap-2')}>
              <ProductThumb src={l.image_url} size={size} zoom name={name} />
              <div className="min-w-0 text-xs leading-tight">
                <p className="truncate font-medium" title={name}>{name}</p>
                <p className="truncate text-muted-foreground">{l.sku ? `${l.sku} · ` : ''}Qty: {l.quantity}</p>
              </div>
            </div>
          )
        }))}
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="inline-flex items-center gap-1 rounded-md py-0.5 text-xs font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
        {open ? <><ChevronUp className="size-3.5" /> Show less</> : <><ChevronDown className="size-3.5" /> {more} more item{more === 1 ? '' : 's'}</>}
      </button>
    </div>
  )
}
