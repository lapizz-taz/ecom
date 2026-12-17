import { Minus, Plus, Scan } from 'lucide-react'
import { type PointerEvent as RPointerEvent, type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import type { Side } from '@/services/warehouse'

export interface MapRack { id: string; name: string; x: number; y: number; w: number; d: number; shelves: number }

/** "Rack 3" for a rack named 3, "Rack B" for B; a name that already says rack stays as it is. */
export const rackTitle = (name: string) => (/^rack\b/i.test(name.trim()) ? name.trim() : `Rack ${name.trim()}`)

export const SIDES: Side[] = ['LEFT', 'MIDDLE', 'RIGHT']
export const SIDE_LABEL: Record<Side, string> = { LEFT: 'Left', MIDDLE: 'Middle', RIGHT: 'Right' }

/** "Rack 3 · Shelf 2 · Left" (the shelf and side when they are known). */
export function placeLabel(p: { rack: string; shelf: number | null; side?: Side | null }): string {
  return `${rackTitle(p.rack)}${p.shelf ? ` · Shelf ${p.shelf}` : ''}${p.shelf && p.side ? ` · ${SIDE_LABEL[p.side]}` : ''}`
}

/** A part of a shelf: which shelf (1 = the bottom) and which side. */
export interface Slot { shelf: number; side: Side | null }

/**
 * The warehouse in 3D, drawn in code (plain SVG, nothing to download, light on a phone): each rack as open shelving
 * with metal posts, shelf boards and cartons on them, and its number on a sign. "Find the product" moves the view to
 * its rack, colours the rack in the logo's blue and marks the shelf. "top" is the floor seen from above.
 */
export function Warehouse3D({ racks, selected, shelf, side, onSlot, onSelect, onFloor, footprint, zoom = true, view = '3d', className }: {
  racks: MapRack[]
  selected?: string | null
  /** The shelf to mark on the selected rack (1 = the bottom one). */
  shelf?: number | null
  /** The part of that shelf to mark (left, middle, right). */
  side?: Side | null
  /** Tapping a part of a shelf of the selected rack (to put a product there). */
  onSlot?: (slot: { shelf: number; side: Side }) => void
  onSelect?: (id: string) => void
  /** Tapping a floor square (its column and row); the squares light up under the pointer. */
  onFloor?: (x: number, y: number) => void
  /** The size of what a floor tap places, shown under the pointer (a rack's length and depth). */
  footprint?: { w: number; d: number }
  /** Move the view in to the selected rack (off while a rack is being placed). */
  zoom?: boolean
  view?: '3d' | 'top'
  className?: string
}) {
  // While placing, the floor keeps room past the last rack to move it further.
  const spare = onFloor ? 3 : 1
  const size = useMemo(() => ({
    cols: Math.min(60, Math.max(10, ...racks.map((r) => r.x + r.w + spare))),
    rows: Math.min(60, Math.max(8, ...racks.map((r) => r.y + r.d + spare))),
  }), [racks, spare])
  const floor = onFloor ? { onFloor, footprint: footprint ?? { w: 1, d: 1 } } : undefined
  const svg = useRef<SVGSVGElement>(null)
  const pz = usePanZoom(svg, `${view}|${selected ?? ''}`)
  return (
    <div className="relative">
      {view === 'top'
        ? <TopView svgRef={svg} pz={pz} racks={racks} cols={size.cols} rows={size.rows} selected={selected} shelf={shelf} side={side} onSlot={onSlot}
            onSelect={onSelect} floor={floor} className={className} />
        : <IsoView svgRef={svg} pz={pz} racks={racks} cols={size.cols} rows={size.rows} selected={selected} shelf={shelf} side={side} onSlot={onSlot}
            onSelect={onSelect} floor={floor} zoom={zoom} className={className} />}
      <div className="absolute bottom-1.5 left-1.5 flex overflow-hidden rounded-md border bg-background/90 backdrop-blur [&_button]:flex [&_button]:size-7 [&_button]:items-center [&_button]:justify-center [&_button]:text-muted-foreground [&_button:hover]:bg-muted [&_button:hover]:text-foreground [&_svg]:size-3.5">
        <button type="button" onClick={() => pz.zoomBy(1.4)} aria-label="Zoom in" title="Zoom in (or scroll, or pinch)"><Plus /></button>
        <button type="button" onClick={() => pz.zoomBy(1 / 1.4)} aria-label="Zoom out" title="Zoom out" className="border-l"><Minus /></button>
        <button type="button" onClick={pz.reset} aria-label="Show the whole floor" title="Show the whole floor" className="border-l"><Scan /></button>
      </div>
    </div>
  )
}

type PanZoom = ReturnType<typeof usePanZoom>

/**
 * Zoom and move the map (the owner, 16 Dec 2026): the mouse wheel or a pinch zooms where the pointer is, dragging moves
 * it, and the buttons zoom in, out and back to the whole floor. A drag never counts as a tap on a rack or the floor.
 * On a phone one finger scrolls the page until the map is zoomed in; then it moves the map.
 */
function usePanZoom(svg: RefObject<SVGSVGElement | null>, resetKey: string) {
  const [t, setT] = useState({ k: 1, x: 0, y: 0 })
  const tRef = useRef(t)
  tRef.current = t
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const drag = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean; pinch?: { d: number; k: number } } | null>(null)
  const dragged = useRef(false)
  useEffect(() => setT({ k: 1, x: 0, y: 0 }), [resetKey])

  // A point on the screen → the drawing's own units.
  const toSvg = (cx: number, cy: number) => {
    const el = svg.current
    const m = el?.getScreenCTM()
    if (!el || !m) return { x: 0, y: 0 }
    const p = new DOMPoint(cx, cy).matrixTransform(m.inverse())
    return { x: p.x, y: p.y }
  }
  const zoomAt = (factor: number, at?: { x: number; y: number }) => setT((o) => {
    const k = Math.min(6, Math.max(1, o.k * factor))
    if (k === 1) return { k: 1, x: 0, y: 0 }
    const el = svg.current
    const vb = el?.viewBox.baseVal
    const p = at ?? (vb ? { x: vb.x + vb.width / 2, y: vb.y + vb.height / 2 } : { x: 0, y: 0 })
    // Keep the point under the pointer where it is.
    return { k, x: p.x - (k / o.k) * (p.x - o.x), y: p.y - (k / o.k) * (p.y - o.y) }
  })

  useEffect(() => {
    const el = svg.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      zoomAt(Math.exp(-e.deltaY * 0.0018), toSvg(e.clientX, e.clientY))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    dragged.current = false
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      drag.current = { x: 0, y: 0, tx: tRef.current.x, ty: tRef.current.y, moved: true, pinch: { d: Math.hypot(a.x - b.x, a.y - b.y), k: tRef.current.k } }
    } else if (e.pointerType === 'mouse' || tRef.current.k > 1) {
      drag.current = { x: e.clientX, y: e.clientY, tx: tRef.current.x, ty: tRef.current.y, moved: false }
    }
  }
  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const d = drag.current
    if (!d) return
    if (d.pinch && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const mid = toSvg((a.x + b.x) / 2, (a.y + b.y) / 2)
      const target = Math.min(6, Math.max(1, d.pinch.k * (dist / Math.max(1, d.pinch.d))))
      zoomAt(target / tRef.current.k, mid)
      dragged.current = true
      return
    }
    const el = svg.current
    const vb = el?.viewBox.baseVal
    const rect = el?.getBoundingClientRect()
    if (!vb || !rect || !rect.width) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved) {
      d.moved = true
      try { el!.setPointerCapture(e.pointerId) } catch { /* the pointer may be gone */ }
    }
    dragged.current = true
    const u = vb.width / rect.width
    setT((o) => ({ ...o, x: d.tx + dx * u, y: d.ty + dy * u }))
  }
  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2 && drag.current?.pinch) drag.current = null
    if (pointers.current.size === 0) drag.current = null
  }
  return {
    k: t.k,
    transform: `translate(${t.x.toFixed(2)} ${t.y.toFixed(2)}) scale(${t.k.toFixed(4)})`,
    handlers: {
      onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp,
      // After a drag, the release is not a tap on a rack or the floor.
      onClickCapture: (e: React.MouseEvent) => { if (dragged.current) { e.stopPropagation(); e.preventDefault(); dragged.current = false } },
    },
    style: { touchAction: t.k > 1 ? 'none' : 'pan-y', cursor: undefined } as React.CSSProperties,
    zoomBy: (f: number) => zoomAt(f),
    reset: () => setT({ k: 1, x: 0, y: 0 }),
  }
}

interface FloorPick { onFloor: (x: number, y: number) => void; footprint: { w: number; d: number } }

/** Every floor square, for tapping; the squares a rack would take light up under the pointer. */
function useFloorHover(cols: number, rows: number, floor?: FloorPick) {
  const [hover, setHover] = useState<[number, number] | null>(null)
  const ghost = floor && hover
    ? { x: Math.min(hover[0], cols - 1), y: Math.min(hover[1], rows - 1), w: floor.footprint.w, d: floor.footprint.d }
    : null
  return { hover, setHover, ghost }
}

const S = 24 // one floor cell, in px
const LEVEL = 0.55 // the height of one shelf, in cells
const BOARD = 0.05 // a shelf board's thickness
const COS = Math.cos(Math.PI / 6)
type P = readonly [number, number]

/** A point on the floor grid (x, y) at height z (cells) → the drawing. */
const iso = (x: number, y: number, z = 0): P => [(x - y) * S * COS, (x + y) * S * 0.5 - z * S]
const pts = (list: readonly P[]) => list.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')

// The page's own colours, so the map reads in light and dark.
const C = {
  floor: 'color-mix(in oklab, var(--foreground) 4%, var(--card))',
  grid: 'color-mix(in oklab, var(--foreground) 9%, transparent)',
  shadow: 'color-mix(in oklab, var(--foreground) 9%, transparent)',
  post: 'color-mix(in oklab, var(--foreground) 58%, var(--card))',
  boardTop: 'color-mix(in oklab, var(--foreground) 12%, var(--card))',
  boardEdge: 'color-mix(in oklab, var(--foreground) 34%, var(--card))',
  boardSide: 'color-mix(in oklab, var(--foreground) 26%, var(--card))',
  line: 'color-mix(in oklab, var(--foreground) 30%, transparent)',
  // Cartons: kraft board, a little darker in the dark theme.
  boxTop: 'color-mix(in oklab, #d8b98c 88%, var(--card))',
  boxFront: 'color-mix(in oklab, #c19a64 88%, var(--card))',
  boxSide: 'color-mix(in oklab, #a98450 88%, var(--card))',
  brand: 'var(--brand)',
  brandSoft: 'color-mix(in oklab, var(--brand) 22%, var(--card))',
}

/**
 * The light around the rack the product is on (the owner, 17 Dec 2026: "the rack with the product glows more"): a soft halo
 * in the logo's blue around its outline, and a blurred patch of the same blue on the floor under it; the shelf itself glows
 * brightest ("in which specific shelf it will glow"). SVG filters, so Safari
 * draws them too; the colour comes from the theme (flood-color as a style).
 */
function GlowDefs({ id }: { id: string }) {
  return (
    <defs>
      <filter id={`${id}-glow`} x="-40%" y="-40%" width="180%" height="180%" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceAlpha" stdDeviation="2.4" result="blur" />
        <feFlood style={{ floodColor: 'var(--brand)', floodOpacity: 0.7 }} result="colour" />
        <feComposite in="colour" in2="blur" operator="in" result="halo" />
        <feMerge><feMergeNode in="halo" /><feMergeNode in="SourceGraphic" /></feMerge>
      </filter>
      <filter id={`${id}-shelf`} x="-60%" y="-120%" width="220%" height="340%" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceAlpha" stdDeviation="4.5" result="blur" />
        <feFlood style={{ floodColor: 'var(--brand)', floodOpacity: 1 }} result="colour" />
        <feComposite in="colour" in2="blur" operator="in" result="halo" />
        <feMerge><feMergeNode in="halo" /><feMergeNode in="halo" /><feMergeNode in="halo" /><feMergeNode in="SourceGraphic" /></feMerge>
      </filter>
      <filter id={`${id}-floor`} x="-60%" y="-60%" width="220%" height="220%">
        <feGaussianBlur stdDeviation="7" />
      </filter>
    </defs>
  )
}
const DIMMED = 0.38

/** The same rack always gets the same cartons. */
function rng(seed: string) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

interface Carton { x: number; y: number; z: number; w: number; d: number; h: number }

/** Cartons on each shelf (shelf 1 = the bottom), along the rack's long side. */
function cartons(r: MapRack): Carton[][] {
  const rand = rng(r.id + r.name)
  const alongX = r.w >= r.d
  const len = alongX ? r.w : r.d
  const deep = alongX ? r.d : r.w
  const slots = Math.max(1, Math.floor(len / 0.62))
  const slot = len / slots
  return Array.from({ length: r.shelves }, (_, s) => {
    const z = s * LEVEL + BOARD
    const out: Carton[] = []
    for (let i = 0; i < slots; i++) {
      if (rand() < 0.28) continue
      const bw = slot * (0.62 + rand() * 0.25)
      const bd = Math.min(deep * 0.72, 0.42 + rand() * 0.3)
      const bh = LEVEL * (0.42 + rand() * 0.34)
      const a = i * slot + (slot - bw) / 2
      const b = (deep - bd) / 2
      out.push(alongX ? { x: r.x + a, y: r.y + b, z, w: bw, d: bd, h: bh } : { x: r.x + b, y: r.y + a, z, w: bd, d: bw, h: bh })
    }
    return out
  })
}

/** A box seen from the front-right: its top, the face towards the viewer on y and the face on x. */
function Cuboid({ x, y, z, w, d, h, top, front, side, stroke }: { x: number; y: number; z: number; w: number; d: number; h: number; top: string; front: string; side: string; stroke?: string }) {
  const x2 = x + w
  const y2 = y + d
  return (
    <g stroke={stroke} strokeWidth={stroke ? 0.5 : 0}>
      <polygon points={pts([iso(x, y2, z), iso(x2, y2, z), iso(x2, y2, z + h), iso(x, y2, z + h)])} fill={front} />
      <polygon points={pts([iso(x2, y, z), iso(x2, y2, z), iso(x2, y2, z + h), iso(x2, y, z + h)])} fill={side} />
      <polygon points={pts([iso(x, y, z + h), iso(x2, y, z + h), iso(x2, y2, z + h), iso(x, y2, z + h)])} fill={top} />
    </g>
  )
}

function IsoView({ svgRef, pz, racks, cols, rows, selected, shelf, side, onSlot, onSelect, floor, zoom, className }: {
  svgRef: RefObject<SVGSVGElement | null>; pz: PanZoom
  racks: MapRack[]; cols: number; rows: number; selected?: string | null; shelf?: number | null; side?: Side | null
  onSlot?: (slot: { shelf: number; side: Side }) => void; onSelect?: (id: string) => void
  floor?: FloorPick; zoom: boolean; className?: string
}) {
  const { setHover, ghost } = useFloorHover(cols, rows, floor)
  const glow = useId().replace(/:/g, '')
  const tallest = Math.max(3, ...racks.map((r) => r.shelves)) * LEVEL + 0.4
  const minX = iso(0, rows)[0] - 10
  const maxX = iso(cols, 0)[0] + 10
  const minY = iso(0, 0, tallest)[1] - 30
  const maxY = iso(cols, rows)[1] + 10
  const vw = maxX - minX
  const vh = maxY - minY
  // Far racks first, so nearer ones are drawn over them.
  const order = useMemo(() => [...racks].sort((a, b) => (a.x + a.y) - (b.x + b.y) || a.x - b.x), [racks])
  const boxes = useMemo(() => new Map(racks.map((r) => [r.id, cartons(r)])), [racks])

  // "Find the product": the view moves in to the rack (it stays where it is with reduced motion, only lit).
  const target = racks.find((r) => r.id === selected)
  let transform = 'translate(0px, 0px) scale(1)'
  if (target && zoom) {
    const [cx, cy] = iso(target.x + target.w / 2, target.y + target.d / 2, (target.shelves * LEVEL) / 2)
    const span = (target.w + target.d) * S * COS + 80
    const z = Math.max(1, Math.min(2.2, vw / (span * 1.9)))
    const vcx = minX + vw / 2
    const vcy = minY + vh / 2
    transform = `translate(${(vcx - cx * z).toFixed(1)}px, ${(vcy - cy * z).toFixed(1)}px) scale(${z.toFixed(3)})`
  }

  return (
    <svg ref={svgRef} viewBox={`${minX} ${minY} ${vw} ${vh}`} className={cn('h-auto w-full overflow-hidden select-none', pz.k > 1 && 'cursor-grab active:cursor-grabbing', className)} role="img"
      aria-label={`Warehouse with ${racks.length} rack${racks.length === 1 ? '' : 's'}${target ? `, ${rackTitle(target.name)} marked` : ''}`}
      style={pz.style} {...pz.handlers}>
      <g transform={pz.transform}>
      <GlowDefs id={glow} />
      <g style={{ transform, transformOrigin: '0 0' }} className="motion-safe:transition-transform motion-safe:duration-700 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]">
        <polygon points={pts([iso(0, 0), iso(cols, 0), iso(cols, rows), iso(0, rows)])} fill={C.floor} />
        {Array.from({ length: cols - 1 }, (_, i) => <line key={`c${i}`} x1={iso(i + 1, 0)[0]} y1={iso(i + 1, 0)[1]} x2={iso(i + 1, rows)[0]} y2={iso(i + 1, rows)[1]} stroke={C.grid} strokeWidth={0.6} />)}
        {Array.from({ length: rows - 1 }, (_, i) => <line key={`r${i}`} x1={iso(0, i + 1)[0]} y1={iso(0, i + 1)[1]} x2={iso(cols, i + 1)[0]} y2={iso(cols, i + 1)[1]} stroke={C.grid} strokeWidth={0.6} />)}
        {floor && (
          <g className="cursor-pointer" onMouseLeave={() => setHover(null)}>
            {Array.from({ length: cols * rows }, (_, i) => {
              const x = i % cols
              const y = Math.floor(i / cols)
              return <polygon key={i} points={pts([iso(x, y), iso(x + 1, y), iso(x + 1, y + 1), iso(x, y + 1)])} fill="transparent"
                onMouseEnter={() => setHover([x, y])} onClick={() => floor.onFloor(x, y)} />
            })}
            {ghost && <polygon pointerEvents="none" points={pts([iso(ghost.x, ghost.y), iso(ghost.x + ghost.w, ghost.y), iso(ghost.x + ghost.w, ghost.y + ghost.d), iso(ghost.x, ghost.y + ghost.d)])}
              fill={C.brandSoft} stroke={C.brand} strokeWidth={1} strokeDasharray="3 2" />}
          </g>
        )}
        {target && (
          <polygon pointerEvents="none" filter={`url(#${glow}-floor)`} fill="var(--brand)" opacity={0.55}
            points={pts([iso(target.x - 0.45, target.y - 0.45), iso(target.x + target.w + 0.45, target.y - 0.45),
              iso(target.x + target.w + 0.45, target.y + target.d + 0.45), iso(target.x - 0.45, target.y + target.d + 0.45)])} />
        )}
        {order.map((r) => (
          <Rack3D key={r.id} rack={r} boxes={boxes.get(r.id)!} lit={r.id === selected} dim={!!selected && r.id !== selected}
            shelf={r.id === selected ? shelf ?? null : null} onSelect={onSelect} glow={glow} />
        ))}
        {target && shelf && shelf >= 1 && shelf <= target.shelves && <ShelfGlow rack={target} shelf={shelf} glow={glow} />}
        {target && (onSlot || (shelf && side)) && (
          <SlotLayer rack={target} mark={shelf ? { shelf, side: side ?? null } : null} onSlot={onSlot} />
        )}
        {[...order.filter((r) => r.id !== selected), ...order.filter((r) => r.id === selected)].map((r) => (
          <Sign key={`s${r.id}`} rack={r} lit={r.id === selected} dim={!!selected && r.id !== selected} shelf={r.id === selected ? shelf ?? null : null}
            side={r.id === selected ? side ?? null : null} onSelect={onSelect} />
        ))}
      </g>
      </g>
    </svg>
  )
}

function Rack3D({ rack: r, boxes, lit, dim, shelf, onSelect, glow }: {
  rack: MapRack; boxes: Carton[][]; lit: boolean; dim: boolean; shelf: number | null; onSelect?: (id: string) => void; glow: string
}) {
  const x2 = r.x + r.w
  const y2 = r.y + r.d
  const H = r.shelves * LEVEL + BOARD
  const post = lit ? C.brand : C.post
  const postW = lit ? 3 : 2.2
  // Posts at the corners and every two cells along the long sides.
  const along = (a: number, b: number) => {
    const n = Math.max(1, Math.round((b - a) / 2))
    return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n)
  }
  const postsBack: P[] = along(r.x, x2).map((x) => [x, r.y] as P).concat(along(r.y, y2).slice(1).map((y) => [r.x, y] as P))
  const postsFront: P[] = along(r.x, x2).slice(1).map((x) => [x, y2] as P).concat(along(r.y, y2).slice(0, -1).map((y) => [x2, y] as P))
  const vertical = ([px, py]: P, k: string) => {
    const [a, b] = iso(px, py, 0)
    const [, c] = iso(px, py, H + 0.08)
    return <line key={k} x1={a} y1={b} x2={a} y2={c} stroke={post} strokeWidth={postW} strokeLinecap="square" />
  }
  // A board at the bottom of each shelf, and the top one.
  const board = (k: number) => {
    const z = k * LEVEL
    const marked = shelf != null && (k === shelf - 1 || k === shelf)
    const top = marked ? C.brandSoft : C.boardTop
    const edge = marked ? C.brand : lit ? 'color-mix(in oklab, var(--brand) 80%, var(--card))' : C.boardEdge
    return (
      <g key={`b${k}`}>
        <polygon points={pts([iso(r.x, r.y, z + BOARD), iso(x2, r.y, z + BOARD), iso(x2, y2, z + BOARD), iso(r.x, y2, z + BOARD)])} fill={top} />
        <polygon points={pts([iso(r.x, y2, z), iso(x2, y2, z), iso(x2, y2, z + BOARD), iso(r.x, y2, z + BOARD)])} fill={edge} />
        <polygon points={pts([iso(x2, r.y, z), iso(x2, y2, z), iso(x2, y2, z + BOARD), iso(x2, r.y, z + BOARD)])} fill={marked ? edge : C.boardSide} />
      </g>
    )
  }
  const title = rackTitle(r.name)

  return (
    <g className={cn(onSelect && 'cursor-pointer')} opacity={dim ? DIMMED : 1} filter={lit ? `url(#${glow}-glow)` : undefined} onClick={() => onSelect?.(r.id)}>
      <title>{`${title} · ${r.shelves} shelves`}</title>
      {/* Its footprint on the floor. */}
      <polygon points={pts([iso(r.x - 0.08, r.y - 0.08), iso(x2 + 0.12, r.y - 0.08), iso(x2 + 0.12, y2 + 0.12), iso(r.x - 0.08, y2 + 0.12)])} fill={C.shadow} />
      {postsBack.map((p, i) => vertical(p, `pb${i}`))}
      {Array.from({ length: r.shelves + 1 }, (_, k) => (
        <g key={k}>
          {board(k)}
          {k < r.shelves && [...boxes[k]].sort((a, b) => (a.x + a.y) - (b.x + b.y)).map((b, i) => (
            <Cuboid key={i} {...b} top={C.boxTop} front={C.boxFront} side={C.boxSide} stroke={C.line} />
          ))}
        </g>
      ))}
      {postsFront.map((p, i) => vertical(p, `pf${i}`))}
    </g>
  )
}

/** The shelf the product is on, lit across its two visible faces with a strong glow (1 = the bottom shelf). */
function ShelfGlow({ rack: r, shelf, glow }: { rack: MapRack; shelf: number; glow: string }) {
  const x2 = r.x + r.w
  const y2 = r.y + r.d
  const z0 = (shelf - 1) * LEVEL + BOARD
  const z1 = shelf * LEVEL
  const fill = 'color-mix(in oklab, var(--brand) 42%, transparent)'
  return (
    <g pointerEvents="none" filter={`url(#${glow}-shelf)`}>
      <polygon points={pts([iso(r.x, y2, z0), iso(x2, y2, z0), iso(x2, y2, z1), iso(r.x, y2, z1)])} fill={fill} stroke={C.brand} strokeWidth={1.4} />
      <polygon points={pts([iso(x2, r.y, z0), iso(x2, y2, z0), iso(x2, y2, z1), iso(x2, r.y, z1)])} fill={fill} stroke={C.brand} strokeWidth={1.4} />
    </g>
  )
}

/**
 * The parts of each shelf of one rack, on its front: left, middle and right (as the rack is seen here). Tapping one
 * puts a product there; the marked one is filled in the logo's blue.
 */
function SlotLayer({ rack: r, mark, onSlot }: { rack: MapRack; mark: Slot | null; onSlot?: (slot: { shelf: number; side: Side }) => void }) {
  const [hover, setHover] = useState<string | null>(null)
  const alongX = r.w >= r.d
  const x2 = r.x + r.w
  const y2 = r.y + r.d
  const parts: ReactNode[] = []
  for (let s = 1; s <= r.shelves; s++) {
    const z0 = (s - 1) * LEVEL + BOARD
    const z1 = s * LEVEL
    SIDES.forEach((side, i) => {
      let poly: P[]
      if (alongX) {
        // Seen from the front (y2): left is the low x end.
        const a = r.x + (r.w * i) / 3
        const b = r.x + (r.w * (i + 1)) / 3
        poly = [iso(a, y2, z0), iso(b, y2, z0), iso(b, y2, z1), iso(a, y2, z1)]
      } else {
        // Seen from the right-hand front (x2): left is the high y end.
        const a = y2 - (r.d * i) / 3
        const b = y2 - (r.d * (i + 1)) / 3
        poly = [iso(x2, a, z0), iso(x2, b, z0), iso(x2, b, z1), iso(x2, a, z1)]
      }
      const key = `${s}${side}`
      const on = mark?.shelf === s && (mark.side === side || mark.side == null)
      const hot = hover === key && !!onSlot
      parts.push(
        <polygon key={key} points={pts(poly)}
          fill={on ? 'color-mix(in oklab, var(--brand) 45%, transparent)' : hot ? 'color-mix(in oklab, var(--brand) 25%, transparent)' : 'transparent'}
          stroke={on || hot ? C.brand : 'none'} strokeWidth={1}
          className={cn(onSlot && 'cursor-pointer')}
          onMouseEnter={() => setHover(key)} onMouseLeave={() => setHover(null)}
          onClick={onSlot ? (e) => { e.stopPropagation(); onSlot({ shelf: s, side }) } : undefined}>
          <title>{`Shelf ${s} · ${SIDE_LABEL[side]}`}</title>
        </polygon>,
      )
    })
  }
  return <g>{parts}</g>
}

/** The rack's number on a sign above it; the found rack's sign also names the shelf and is drawn over the others. */
function Sign({ rack: r, lit, shelf, side, dim, onSelect }: { rack: MapRack; lit: boolean; shelf: number | null; side?: Side | null; dim: boolean; onSelect?: (id: string) => void }) {
  const [sx, sy] = iso(r.x + r.w / 2, r.y + r.d, r.shelves * LEVEL + BOARD + 0.08)
  const text = lit && shelf && shelf >= 1 && shelf <= r.shelves ? placeLabel({ rack: r.name, shelf, side }) : rackTitle(r.name)
  const w = Math.max(40, text.length * 6.3 + 16)
  return (
    <g transform={`translate(${sx.toFixed(1)} ${(sy - 14).toFixed(1)})`} opacity={dim ? DIMMED : 1}
      className={cn(onSelect && 'cursor-pointer', lit && 'motion-safe:animate-[pin-drop_420ms_cubic-bezier(0.22,1,0.36,1)]')} onClick={() => onSelect?.(r.id)}>
      {lit && <line x1={0} y1={9} x2={0} y2={14} stroke={C.brand} strokeWidth={1.4} />}
      <rect x={-w / 2} y={-9} width={w} height={18} rx={4} fill={lit ? C.brand : 'var(--card)'} stroke={lit ? C.brand : C.line} strokeWidth={0.8} />
      <text y={4} textAnchor="middle" fontSize={10.5} fontWeight={500} fill={lit ? 'var(--brand-foreground, #fff)' : 'var(--foreground)'}>{text}</text>
    </g>
  )
}

function TopView({ svgRef, pz, racks, cols, rows, selected, shelf, side, onSlot, onSelect, floor, className }: {
  svgRef: RefObject<SVGSVGElement | null>; pz: PanZoom
  racks: MapRack[]; cols: number; rows: number; selected?: string | null; shelf?: number | null; side?: Side | null
  onSlot?: (slot: { shelf: number; side: Side }) => void; onSelect?: (id: string) => void; floor?: FloorPick; className?: string
}) {
  const G = 20
  const { setHover, ghost } = useFloorHover(cols, rows, floor)
  const glow = useId().replace(/:/g, '')
  return (
    <svg ref={svgRef} viewBox={`-2 -2 ${cols * G + 4} ${rows * G + 4}`} className={cn('h-auto w-full select-none', pz.k > 1 && 'cursor-grab active:cursor-grabbing', className)}
      role="img" aria-label="Warehouse floor from above" style={pz.style} {...pz.handlers}>
      <GlowDefs id={glow} />
      <g transform={pz.transform}>
      <rect x={0} y={0} width={cols * G} height={rows * G} fill={C.floor} rx={3} />
      {Array.from({ length: cols - 1 }, (_, i) => <line key={`c${i}`} x1={(i + 1) * G} y1={0} x2={(i + 1) * G} y2={rows * G} stroke={C.grid} strokeWidth={0.6} />)}
      {Array.from({ length: rows - 1 }, (_, i) => <line key={`r${i}`} x1={0} y1={(i + 1) * G} x2={cols * G} y2={(i + 1) * G} stroke={C.grid} strokeWidth={0.6} />)}
      {floor && (
        <g className="cursor-pointer" onMouseLeave={() => setHover(null)}>
          {Array.from({ length: cols * rows }, (_, i) => {
            const x = i % cols
            const y = Math.floor(i / cols)
            return <rect key={i} x={x * G} y={y * G} width={G} height={G} fill="transparent" onMouseEnter={() => setHover([x, y])} onClick={() => floor.onFloor(x, y)} />
          })}
          {ghost && <rect pointerEvents="none" x={ghost.x * G + 1} y={ghost.y * G + 1} width={ghost.w * G - 2} height={ghost.d * G - 2} rx={3}
            fill={C.brandSoft} stroke={C.brand} strokeWidth={1} strokeDasharray="3 2" />}
        </g>
      )}
      {racks.map((r) => {
        const lit = r.id === selected
        return (
          <g key={r.id} className={cn(onSelect && 'cursor-pointer')} onClick={() => onSelect?.(r.id)}
            opacity={selected && !lit ? DIMMED : 1} filter={lit ? `url(#${glow}-glow)` : undefined}>
            <rect x={r.x * G + 1} y={r.y * G + 1} width={r.w * G - 2} height={r.d * G - 2} rx={3} fill={lit ? C.brandSoft : C.boardTop}
              stroke={lit ? C.brand : C.post} strokeWidth={lit ? 2 : 1} />
            <text x={(r.x + r.w / 2) * G} y={(r.y + r.d / 2) * G + 4} textAnchor="middle" fontSize={10.5} fontWeight={500}
              fill={lit ? C.brand : 'var(--foreground)'}>{rackTitle(r.name)}</text>
          </g>
        )
      })}
      {(() => {
        // From above the side is a third of the rack's length (left = the low end), tappable like in 3D.
        const r = racks.find((x) => x.id === selected)
        if (!r || !(onSlot || (shelf && side))) return null
        const alongX = r.w >= r.d
        return SIDES.map((sd, i) => {
          const on = !!shelf && (side === sd || side == null)
          const [x, y, w, h] = alongX
            ? [(r.x + (r.w * i) / 3) * G + 1, r.y * G + 1, (r.w / 3) * G - 2, r.d * G - 2]
            : [r.x * G + 1, (r.y + r.d - (r.d * (i + 1)) / 3) * G + 1, r.w * G - 2, (r.d / 3) * G - 2]
          return (
            <rect key={sd} x={x} y={y} width={w} height={h} rx={2} fill={on ? 'color-mix(in oklab, var(--brand) 40%, transparent)' : 'transparent'}
              stroke={on ? C.brand : 'none'} className={cn(onSlot && 'cursor-pointer hover:fill-[color-mix(in_oklab,var(--brand)_22%,transparent)]')}
              onClick={onSlot ? (e) => { e.stopPropagation(); onSlot({ shelf: shelf ?? 1, side: sd }) } : undefined}>
              <title>{SIDE_LABEL[sd]}</title>
            </rect>
          )
        })
      })()}
      </g>
    </svg>
  )
}
