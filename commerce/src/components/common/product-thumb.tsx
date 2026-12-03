import { Package } from 'lucide-react'
import { useState } from 'react'
import { thumbUrl } from '@/lib/image'
import { cn } from '@/lib/utils'

/** A product's picture in a list (search results, order lines); a plain tile when it has none or it fails to load. */
export function ProductThumb({ src, size = 40, className }: { src: string | null | undefined; size?: number; className?: string }) {
  const [broken, setBroken] = useState(false)
  const box = cn('shrink-0 overflow-hidden rounded-md border bg-muted', className)
  if (!src || broken) {
    return <span aria-hidden className={cn(box, 'grid place-items-center text-muted-foreground/60')} style={{ width: size, height: size }}><Package className="size-[45%]" /></span>
  }
  return <img src={thumbUrl(src, size)} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setBroken(true)}
    className={cn(box, 'object-cover')} style={{ width: size, height: size }} />
}
