import { useQuery } from '@tanstack/react-query'
import { MapPin } from 'lucide-react'
import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { type Box, type Place, rackPhoto, warehouseView } from '@/services/warehouse'
import { placeLabel, Warehouse3D } from './warehouse-3d'

/** The rack's photo with the product's place marked on it (a blue frame), when it was marked. */
export function PhotoMark({ image, box, className }: { image: string; box?: Box | null; className?: string }) {
  return (
    <div className={cn('relative overflow-hidden rounded-md border bg-muted', className)}>
      <img src={image} alt="" className="block h-auto w-full" />
      {box && (
        <span aria-hidden className="absolute rounded-[4px] border-2 border-brand shadow-[0_0_0_9999px_rgb(0_0_0/0.28)] motion-safe:animate-[enter_300ms_ease-out]"
          style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />
      )}
    </div>
  )
}

/** "Where is it": the warehouse in 3D with the product's rack and shelf lit, and the rack's photo with its mark. */
export function WhereDialog({ place, product, open, onOpenChange }: {
  place: Place | null
  product?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const view = useQuery({ queryKey: ['warehouse'], queryFn: warehouseView, enabled: open, staleTime: 60_000 })
  const photo = useQuery({ queryKey: ['rack-photo', place?.photo_id], queryFn: () => rackPhoto(place!.photo_id!), enabled: open && !!place?.photo_id, staleTime: 300_000 })
  const [mode, setMode] = useState<'3d' | 'top'>('3d')
  if (!place) return null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><MapPin className="size-4 text-brand" /> {placeLabel(place)}</DialogTitle>
          <DialogDescription>{product ? `${product} is here.` : 'The product is here.'} The shelves count from the bottom.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="relative rounded-md border bg-card p-2">
            {view.data
              ? <Warehouse3D racks={view.data.racks} selected={place.rack_id} shelf={place.shelf} view={mode} />
              : <div className="aspect-[16/10] animate-pulse rounded bg-muted" />}
            <div className="absolute top-2 right-2 flex rounded-md border bg-background p-0.5 text-xs">
              {(['3d', 'top'] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)}
                  className={cn('rounded px-2 py-1 transition-colors', mode === m ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground')}>
                  {m === '3d' ? '3D' : 'From above'}
                </button>
              ))}
            </div>
          </div>
          {place.photo_id && (photo.data
            ? <PhotoMark image={photo.data.image} box={place.box} />
            : photo.isLoading ? <div className="aspect-[4/3] animate-pulse rounded-md bg-muted" /> : null)}
          {place.note && <p className="text-sm text-muted-foreground">{place.note}</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
