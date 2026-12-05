import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useRef, useState } from 'react'
import { ProductThumb } from '@/components/common/product-thumb'
import { Spinner } from '@/components/common/states'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { useDebounce } from '@/hooks/use-debounce'
import { formatMoney } from '@/lib/format'
import { searchVariants, type VariantSearchRow } from '@/services/catalog'

/**
 * Search products by name or SKU and pick a variant. The search box anchors the list rather than toggling it: as a
 * toggle, the first click opened the list on focus and closed it again on the same click (5 Dec 2026).
 */
export function VariantPicker({ onPick, placeholder = 'Add product by name or SKU…', showCost }: {
  onPick: (variant: VariantSearchRow) => void
  placeholder?: string
  showCost?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const term = useDebounce(q, 250)
  const box = useRef<HTMLDivElement>(null)
  const results = useQuery({ queryKey: ['variant-search', term], enabled: open, queryFn: () => searchVariants(term) })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div ref={box} className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
            placeholder={placeholder} className="pl-8" aria-label="Search products" aria-expanded={open} aria-haspopup="listbox" />
        </div>
      </PopoverAnchor>
      <PopoverContent align="start" className="w-(--radix-popper-anchor-width) max-w-[calc(100vw-2rem)] p-1" onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => { if (box.current?.contains(e.target as Node)) e.preventDefault() }}>
        {results.isLoading ? (
          <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Spinner /> Searching…</div>
        ) : !results.data?.length ? (
          <p className="p-3 text-sm text-muted-foreground">No products found.</p>
        ) : (
          <ul className="max-h-80 overflow-y-auto">
            {results.data.map((v) => (
              <li key={v.variant_id}>
                <button type="button" className="flex w-full items-center gap-3 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent"
                  onClick={() => { onPick(v); setQ(''); setOpen(false) }}>
                  <ProductThumb src={v.image_url} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 leading-snug font-medium">{v.product_name}{v.variant_title && v.variant_title !== 'Default' ? ` · ${v.variant_title}` : ''}</span>
                    <span className="text-xs text-muted-foreground">
                      {v.sku}{v.product_status !== 'ACTIVE' ? ` · ${v.product_status?.toLowerCase()}` : ''}
                      {showCost ? ` · cost ${formatMoney(v.unit_cost)}` : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-xs">
                    <span className="block font-medium">{formatMoney(v.unit_price)}</span>
                    <span className={v.in_stock ? 'text-muted-foreground' : 'text-destructive'}>
                      {!v.track_inventory ? 'made to order' : v.available !== null ? `${v.available} in stock` : v.in_stock ? 'in stock' : 'out of stock'}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
