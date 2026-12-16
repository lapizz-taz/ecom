import { useQuery } from '@tanstack/react-query'
import { MapPin } from 'lucide-react'
import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { type Place, warehouseView } from '@/services/warehouse'
import { placeLabel, Warehouse3D } from './warehouse-3d'

/** "Where is it": the warehouse in 3D, moved in to the product's rack, with the rack in blue and its shelf marked. */
export function WhereDialog({ place, product, open, onOpenChange }: {
  place: Place | null
  product?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const view = useQuery({ queryKey: ['warehouse'], queryFn: warehouseView, enabled: open, staleTime: 60_000 })
  const [mode, setMode] = useState<'3d' | 'top'>('3d')
  if (!place) return null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><MapPin className="size-4 text-brand" /> {placeLabel(place)}</DialogTitle>
          <DialogDescription>{product ? `${product} is here.` : 'The product is here.'} Shelves count from the bottom.</DialogDescription>
        </DialogHeader>
        <div className="relative rounded-md border bg-card p-2">
          {view.data
            ? <Warehouse3D racks={view.data.racks} selected={place.rack_id} shelf={place.shelf} side={place.side} view={mode} />
            : <div className="aspect-[16/10] animate-pulse rounded bg-muted" />}
          <ViewSwitch mode={mode} onChange={setMode} />
        </div>
        {place.note && <p className="text-sm text-muted-foreground">{place.note}</p>}
      </DialogContent>
    </Dialog>
  )
}

/** 3D or From above, in the map's corner. */
export function ViewSwitch({ mode, onChange }: { mode: '3d' | 'top'; onChange: (m: '3d' | 'top') => void }) {
  return (
    <div className="absolute top-2 right-2 flex rounded-md border bg-background p-0.5 text-xs">
      {(['3d', 'top'] as const).map((m) => (
        <button key={m} type="button" onClick={() => onChange(m)}
          className={cn('rounded px-2 py-1 transition-colors', mode === m ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground')}>
          {m === '3d' ? '3D' : 'From above'}
        </button>
      ))}
    </div>
  )
}
