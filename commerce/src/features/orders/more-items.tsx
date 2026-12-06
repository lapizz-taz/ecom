import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { ProductThumb } from '@/components/common/product-thumb'
import { cn } from '@/lib/utils'
import { orderLines } from '@/services/orders'

/**
 * "+ N more items" under an order's first products (Approved Orders, Web Orders, Search). A click shows the order's
 * other products right there, looking exactly like the ones above them (same picture size, spacing and text), each
 * picture opening big, and Show less folds them again; the order page is not opened (5 Dec 2026). The list only
 * carries an order's first products, so the rest load on the click, or already when the pointer reaches the button.
 *
 * Since 6 Dec 2026 it moves: the row grows to the products' height, they come in one after another, the arrow turns,
 * and Show less folds them back the same way (none of it with reduced motion).
 */
export function MoreItems({ orderId, more, shown, size = 32, variant = 'detailed', skus = true, className, buttonClassName }: {
  orderId: string
  /** How many more pieces the order has than the lines shown (quantities, as item_count counts them). */
  more: number
  /** How many lines are already shown above (the rest are listed). */
  shown: number
  /** The picture size of the lines above, so these match them. */
  size?: number
  /** The look of the lines above: name with a SKU and quantity line, or one quiet line (the phone list). */
  variant?: 'detailed' | 'compact'
  /** Show the SKU under the name (the detailed lines of Web Orders show only the quantity). */
  skus?: boolean
  className?: string
  /** Lines the button up with the text of the lines above (the pictures stay in their column). */
  buttonClassName?: string
}) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  // Counts the openings, so the products come in again each time (not only the first).
  const [round, setRound] = useState(0)
  const lines = useQuery({ queryKey: ['order-lines', orderId], queryFn: () => orderLines(orderId), enabled: open, staleTime: 60_000 })
  if (more <= 0) return null
  const rest = (lines.data ?? []).slice(shown)
  const prefetch = () => void queryClient.prefetchQuery({ queryKey: ['order-lines', orderId], queryFn: () => orderLines(orderId), staleTime: 60_000 })
  const gap = size >= 40 ? 'gap-2.5' : 'gap-2'
  return (
    // Clicks here never reach the row, which would open the order.
    <div className={className} onClick={(e) => e.stopPropagation()}>
      <Grow open={open}>
        <div className={cn(variant === 'compact' ? 'space-y-1 pb-1' : size >= 40 ? 'space-y-2 pb-1.5' : 'space-y-1.5 pb-1.5')}>
          {lines.isLoading ? (
            // Placeholders the size of a product line until the products arrive.
            Array.from({ length: Math.min(more, 3) }, (_, i) => (
              <div key={i} className={cn('flex items-center', gap)} aria-hidden>
                <span className="shrink-0 animate-pulse rounded-md bg-muted" style={{ width: size, height: size }} />
                <span className="grid gap-1.5">
                  <span className="h-2.5 w-36 animate-pulse rounded bg-muted" />
                  <span className="h-2 w-24 animate-pulse rounded bg-muted/70" />
                </span>
              </div>
            ))
          ) : lines.error ? (
            <p className="text-xs text-destructive">Could not load the products. Try again.</p>
          ) : rest.map((l, i) => {
            const name = `${l.product_name}${l.variant_title && l.variant_title !== 'Default' ? ` · ${l.variant_title}` : ''}`
            return (
              <div key={`${round}-${l.id}`} style={{ animationDelay: `${Math.min(i, 8) * 45}ms` }}
                className={cn('flex items-center duration-300 ease-out animate-in fade-in-0 slide-in-from-top-1 [animation-fill-mode:backwards] motion-reduce:animate-none', gap)}>
                <ProductThumb src={l.image_url} size={size} zoom name={name} />
                {variant === 'compact' ? (
                  <span className="min-w-0 truncate text-xs text-muted-foreground" title={name}>{name}{l.quantity > 1 ? ` ×${l.quantity}` : ''}</span>
                ) : (
                  <div className="min-w-0 text-xs leading-tight">
                    <p className="truncate font-medium" title={name}>{name}</p>
                    <p className="truncate text-muted-foreground">{skus && l.sku ? <><span className="font-mono">{l.sku}</span> · </> : ''}Qty: {l.quantity}</p>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Grow>
      <button type="button" aria-expanded={open} onPointerEnter={prefetch} onFocus={prefetch}
        onClick={() => { if (!open) setRound((r) => r + 1); setOpen((v) => !v) }}
        className={cn('inline-flex items-center gap-1 rounded-md py-0.5 text-xs font-medium text-primary transition-colors hover:text-primary/80 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none', buttonClassName)}>
        <ChevronDown className={cn('size-3.5 transition-transform duration-300 ease-out motion-reduce:transition-none', open && 'rotate-180')} />
        {open ? 'Show less' : `${more} more item${more === 1 ? '' : 's'}`}
      </button>
    </div>
  )
}

/**
 * Animates its height between 0 and its content's height, and follows the content when it changes while open
 * (the placeholders turning into the products), so the row never jumps.
 */
function Grow({ open, children }: { open: boolean; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(0)
  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    const measure = () => setHeight(el.offsetHeight)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return (
    <div style={{ height: open ? height : 0 }} inert={!open}
      className={cn('overflow-hidden transition-[height,opacity] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none', open ? 'opacity-100' : 'opacity-0')}>
      <div ref={inner}>{children}</div>
    </div>
  )
}
