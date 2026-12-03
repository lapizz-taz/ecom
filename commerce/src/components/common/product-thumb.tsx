import { Package } from 'lucide-react'
import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { thumbUrl } from '@/lib/image'
import { cn } from '@/lib/utils'

/**
 * A product's picture in a list (search results, order lines); a plain tile when it has none or it fails to load.
 * With `zoom`, a click opens it large in a popup (and does not open the row it sits in).
 */
export function ProductThumb({ src, size = 40, className, zoom = false, name }: {
  src: string | null | undefined
  size?: number
  className?: string
  zoom?: boolean
  /** The product's name, shown under the large picture. */
  name?: string
}) {
  const [broken, setBroken] = useState(false)
  const [open, setOpen] = useState(false)
  const box = cn('shrink-0 overflow-hidden rounded-md border bg-muted', className)
  if (!src || broken) {
    return <span aria-hidden className={cn(box, 'grid place-items-center text-muted-foreground/60')} style={{ width: size, height: size }}><Package className="size-[45%]" /></span>
  }
  const img = <img src={thumbUrl(src, size)} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setBroken(true)}
    className={cn(box, 'object-cover')} style={{ width: size, height: size }} />
  if (!zoom) return img
  return (
    // Clicks (also from the popup, which React passes up through its portal) stay here: the row is not opened.
    <span className="contents" onClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label={name ? `See the picture of ${name}` : 'See the picture'}
        onClick={(e) => { e.preventDefault(); setOpen(true) }}
        className="shrink-0 cursor-zoom-in rounded-md transition-opacity outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring/50">
        {img}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-3 p-3 sm:max-w-lg">
          <DialogTitle className="sr-only">{name ?? 'Product picture'}</DialogTitle>
          <DialogDescription className="sr-only">The product's picture, large</DialogDescription>
          <img src={thumbUrl(src, 600)} alt={name ?? ''} className="max-h-[75dvh] w-full rounded-lg bg-muted object-contain" />
          {name && <p className="px-1 pb-1 text-sm font-medium">{name}</p>}
        </DialogContent>
      </Dialog>
    </span>
  )
}
