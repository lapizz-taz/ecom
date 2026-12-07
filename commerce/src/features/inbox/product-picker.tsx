import { useQuery } from '@tanstack/react-query'
import { ImageOff, Search } from 'lucide-react'
import { useState } from 'react'
import { Spinner } from '@/components/common/states'
import { Input } from '@/components/ui/input'
import { useDebounce } from '@/hooks/use-debounce'
import { formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'
import { type AiProductHit, aiProductSearch } from '@/services/ai-assistant'

/** Train AI: find the product a customer's photo shows, by name (the assistant's own catalog search). */
export function ProductPicker({ value, onPick }: { value: AiProductHit | null; onPick: (p: AiProductHit | null) => void }) {
  const [q, setQ] = useState('')
  const search = useDebounce(q.trim(), 250)
  const found = useQuery({ queryKey: ['ai-product-search', search], queryFn: () => aiProductSearch(search), enabled: search.length >= 2, staleTime: 30_000 })
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Find the product" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find the product by name" />
        {found.isFetching && <Spinner className="absolute top-1/2 right-2.5 -translate-y-1/2" />}
      </div>
      {value && (
        <p className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">This photo shows</span>
          <span className="font-medium">{value.name}</span>
          <button type="button" className="text-primary hover:underline" onClick={() => onPick(null)}>Change</button>
        </p>
      )}
      {!value && search.length >= 2 && found.data && (
        found.data.length === 0
          ? <p className="text-xs text-muted-foreground">No product with that name.</p>
          : (
            <ul className="max-h-48 space-y-1 overflow-y-auto" role="listbox" aria-label="Products">
              {found.data.map((p) => (
                <li key={p.product_id}>
                  <button type="button" role="option" aria-selected={false} onClick={() => onPick(p)}
                    className={cn('flex w-full items-center gap-2.5 rounded-md border px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted/50')}>
                    {p.image_url
                      ? <img src={p.image_url} alt="" className="size-9 shrink-0 rounded object-cover" loading="lazy" />
                      : <span className="flex size-9 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground"><ImageOff className="size-4" /></span>}
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatMoney(p.price_min)}{p.price_max > p.price_min ? ` to ${formatMoney(p.price_max)}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
      )}
    </div>
  )
}

/** A photo made smaller in the browser (longest side 900 px, JPEG), so it can be kept with the product. */
export async function smallerPhoto(media: { mime: string; data: string }): Promise<{ mime: string; data: string }> {
  try {
    const bytes = Uint8Array.from(atob(media.data), (c) => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: media.mime }))
    const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return media
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL('image/jpeg', 0.85)
    return { mime: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) }
  } catch {
    return media
  }
}
