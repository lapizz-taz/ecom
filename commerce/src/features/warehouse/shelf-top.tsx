import { Package } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Side } from '@/services/warehouse'
import { cn } from '@/lib/utils'
import { SIDE_LABEL, SIDES } from './warehouse-3d'

/** A product on the shelf, as the shelf-from-above view needs it. */
export interface TopItem {
  id: string
  name: string
  variant?: string | null
  image: string | null
  side?: Side | null
  pos_x?: number | null
  pos_y?: number | null
}

type Spot = { x: number; y: number }

const TILE = 44
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/**
 * Where each product sits when nobody has dragged it yet: in its third of the shelf (or across the shelf when its side
 * is not set), spread so none covers another.
 */
export function defaultSpots(items: TopItem[]): Record<string, Spot> {
  const out: Record<string, Spot> = {}
  const groups = new Map<Side | 'ANY', TopItem[]>()
  for (const i of items) {
    if (i.pos_x != null && i.pos_y != null) { out[i.id] = { x: i.pos_x, y: i.pos_y }; continue }
    const k = i.side ?? 'ANY'
    groups.set(k, [...(groups.get(k) ?? []), i])
  }
  for (const [k, list] of groups) {
    const lo = k === 'ANY' ? 0 : SIDES.indexOf(k) / 3
    const hi = k === 'ANY' ? 1 : lo + 1 / 3
    const cols = Math.max(1, Math.ceil(Math.sqrt(list.length * (k === 'ANY' ? 3 : 1))))
    const rows = Math.ceil(list.length / cols)
    list.forEach((i, n) => {
      const c = n % cols
      const r = Math.floor(n / cols)
      out[i.id] = { x: lo + ((c + 0.5) / cols) * (hi - lo), y: rows === 1 ? 0.5 : (r + 0.5) / rows }
    })
  }
  return out
}

/** The third of the shelf a spot is in. */
export const sideAt = (x: number): Side => (x < 1 / 3 ? 'LEFT' : x < 2 / 3 ? 'MIDDLE' : 'RIGHT')

/**
 * One shelf seen from above (the owner, 16 Dec 2026): the board with its left, middle and right thirds, the back at the
 * top and the front (where you stand) at the bottom, and each product's picture at its spot. With onMove, a product is
 * dragged (or moved with the arrow keys) to exactly where it sits; its side follows the third it is dropped in.
 */
export function ShelfTop({ items, length = 4, depth = 1, highlight, onMove, className }: {
  items: TopItem[]
  /** The rack's length and depth in metres, for the board's shape. */
  length?: number
  depth?: number
  highlight?: string | null
  onMove?: (id: string, x: number, y: number) => void
  className?: string
}) {
  const board = useRef<HTMLDivElement>(null)
  const [moved, setMoved] = useState<Record<string, Spot>>({})
  const [drag, setDrag] = useState<string | null>(null)
  const base = defaultSpots(items)
  // Forget a local move once the saved spot has come back from the server.
  useEffect(() => {
    setMoved((m) => {
      const done = items.filter((i) => m[i.id] && Number(i.pos_x) === m[i.id].x && Number(i.pos_y) === m[i.id].y)
      if (!done.length) return m
      const next = { ...m }
      for (const i of done) delete next[i.id]
      return next
    })
  }, [items])
  const spot = (id: string) => moved[id] ?? base[id]
  const ratio = Math.min(3.2, Math.max(1.6, length / Math.max(depth, 0.5)))
  // The board's height follows its width (the rack's shape), never below 150 px, and never pushes the dialog wider.
  const [height, setHeight] = useState(150)
  useEffect(() => {
    const el = board.current
    if (!el) return
    const fit = () => setHeight(Math.max(150, Math.round(el.clientWidth / ratio)))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ratio])

  const fromPointer = (e: { clientX: number; clientY: number }): Spot | null => {
    const r = board.current?.getBoundingClientRect()
    if (!r) return null
    return {
      x: clamp01((e.clientX - r.left - TILE / 2) / Math.max(1, r.width - TILE)),
      y: clamp01((e.clientY - r.top - TILE / 2) / Math.max(1, r.height - TILE)),
    }
  }
  const finish = (id: string, s: Spot) => {
    const x = Math.round(s.x * 1000) / 1000
    const y = Math.round(s.y * 1000) / 1000
    setMoved((m) => ({ ...m, [id]: { x, y } }))
    onMove?.(id, x, y)
  }

  return (
    <div className={cn('min-w-0 select-none', className)}>
      <div className="mb-1 flex justify-between px-1 text-[10px] font-medium tracking-wide text-muted-foreground">
        <span>Back</span>
      </div>
      <div ref={board} style={{ height }}
        className="relative w-full overflow-hidden rounded-md border bg-[linear-gradient(to_bottom,var(--muted),var(--card))]">
        {/* The thirds: Left, Middle and Right as the rack is seen on the map. */}
        {SIDES.map((sd, n) => (
          <div key={sd} className={cn('absolute inset-y-0 flex justify-center pt-1', n > 0 && 'border-l border-dashed border-border')}
            style={{ left: `${(n * 100) / 3}%`, width: `${100 / 3}%` }}>
            <span className="text-[10px] text-muted-foreground/80">{SIDE_LABEL[sd]}</span>
          </div>
        ))}
        {items.map((i) => {
          const s = spot(i.id)
          const lit = highlight === i.id
          return (
            <div key={i.id} role={onMove ? 'button' : undefined} tabIndex={onMove ? 0 : undefined}
              aria-label={onMove ? `${i.name}: drag to where it sits on the shelf` : i.name} title={[i.name, i.variant].filter(Boolean).join(' · ')}
              style={{ left: `calc(${s.x} * (100% - ${TILE}px))`, top: `calc(${s.y} * (100% - ${TILE}px))`, width: TILE, height: TILE, touchAction: onMove ? 'none' : undefined }}
              className={cn('absolute flex items-center justify-center overflow-hidden rounded-md border bg-background shadow-sm outline-none transition-[box-shadow]',
                onMove && 'cursor-grab focus-visible:ring-2 focus-visible:ring-brand',
                drag === i.id && 'z-10 cursor-grabbing shadow-md ring-2 ring-brand',
                lit && 'z-10 ring-2 ring-brand ring-offset-2 ring-offset-background')}
              onPointerDown={onMove ? (e) => { e.preventDefault(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setDrag(i.id) } : undefined}
              onPointerMove={onMove ? (e) => {
                if (drag !== i.id) return
                const p = fromPointer(e)
                if (p) setMoved((m) => ({ ...m, [i.id]: p }))
              } : undefined}
              onPointerUp={onMove ? (e) => {
                if (drag !== i.id) return
                setDrag(null)
                const p = fromPointer(e)
                if (p) finish(i.id, p)
              } : undefined}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={onMove ? (e) => {
                const step = e.shiftKey ? 0.01 : 0.05
                const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
                if (!d) return
                e.preventDefault()
                finish(i.id, { x: clamp01(s.x + d[0]), y: clamp01(s.y + d[1]) })
              } : undefined}>
              <Pic src={i.image} />
            </div>
          )
        })}
      </div>
      <div className="mt-1 flex justify-between px-1 text-[10px] font-medium tracking-wide text-muted-foreground">
        <span>Front · where you stand</span>
      </div>
    </div>
  )
}

function Pic({ src }: { src: string | null }) {
  const [broken, setBroken] = useState(false)
  return src && !broken
    ? <img src={src} alt="" draggable={false} className="pointer-events-none size-full object-cover" onError={() => setBroken(true)} />
    : <Package className="size-1/2 text-muted-foreground/60" strokeWidth={1.5} />
}
