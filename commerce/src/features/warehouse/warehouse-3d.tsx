import { useMemo } from 'react'
import { cn } from '@/lib/utils'

export interface MapRack { id: string; name: string; x: number; y: number; w: number; d: number; shelves: number }

/**
 * The warehouse in 3D, drawn in code (SVG, no model to download): the floor grid and each rack as a block with its
 * shelves. "Where is it" lights one rack in the logo's blue and its shelf brighter, with a pin above it. "top" is the
 * same floor seen from above, for laying racks out.
 */
export function Warehouse3D({ racks, selected, shelf, onSelect, view = '3d', className }: {
  racks: MapRack[]
  selected?: string | null
  /** The shelf to light on the selected rack (1 = the bottom one). */
  shelf?: number | null
  onSelect?: (id: string) => void
  view?: '3d' | 'top'
  className?: string
}) {
  const size = useMemo(() => {
    const cols = Math.max(10, ...racks.map((r) => r.x + r.w + 1))
    const rows = Math.max(8, ...racks.map((r) => r.y + r.d + 1))
    return { cols, rows }
  }, [racks])
  return view === 'top'
    ? <TopView racks={racks} cols={size.cols} rows={size.rows} selected={selected} onSelect={onSelect} className={className} />
    : <IsoView racks={racks} cols={size.cols} rows={size.rows} selected={selected} shelf={shelf} onSelect={onSelect} className={className} />
}

const S = 22 // one floor cell, in px
const LEVEL = 0.62 // one shelf's height, in cells
const COS = Math.cos(Math.PI / 6)

/** A point on the floor grid (x, y) at height z (cells) → the drawing. */
const iso = (x: number, y: number, z = 0) => [(x - y) * S * COS, (x + y) * S * 0.5 - z * S] as const
const pts = (list: ReadonlyArray<readonly [number, number]>) => list.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')

// Faces take the page's own colours, so the map reads in light and dark.
const FACE = {
  top: 'color-mix(in oklab, var(--foreground) 7%, var(--card))',
  left: 'color-mix(in oklab, var(--foreground) 16%, var(--card))',
  right: 'color-mix(in oklab, var(--foreground) 11%, var(--card))',
  line: 'color-mix(in oklab, var(--foreground) 28%, transparent)',
}
const LIT = {
  top: 'color-mix(in oklab, var(--brand) 30%, var(--card))',
  left: 'color-mix(in oklab, var(--brand) 55%, var(--card))',
  right: 'color-mix(in oklab, var(--brand) 42%, var(--card))',
  shelf: 'var(--brand)',
}

function IsoView({ racks, cols, rows, selected, shelf, onSelect, className }: {
  racks: MapRack[]; cols: number; rows: number; selected?: string | null; shelf?: number | null; onSelect?: (id: string) => void; className?: string
}) {
  const tallest = Math.max(3, ...racks.map((r) => r.shelves)) * LEVEL
  const minX = iso(0, rows)[0] - 8
  const maxX = iso(cols, 0)[0] + 8
  const minY = iso(0, 0, tallest)[1] - 34
  const maxY = iso(cols, rows)[1] + 8
  // Far racks first, so nearer ones are drawn over them.
  const order = [...racks].sort((a, b) => (a.x + a.y) - (b.x + b.y) || a.x - b.x)
  return (
    <svg viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} className={cn('h-auto w-full select-none', className)} role="img"
      aria-label={`Warehouse map with ${racks.length} rack${racks.length === 1 ? '' : 's'}`}>
      <polygon points={pts([iso(0, 0), iso(cols, 0), iso(cols, rows), iso(0, rows)])} fill="color-mix(in oklab, var(--foreground) 3%, var(--card))" stroke={FACE.line} strokeWidth={0.6} />
      {Array.from({ length: cols - 1 }, (_, i) => <line key={`c${i}`} x1={iso(i + 1, 0)[0]} y1={iso(i + 1, 0)[1]} x2={iso(i + 1, rows)[0]} y2={iso(i + 1, rows)[1]} stroke={FACE.line} strokeOpacity={0.35} strokeWidth={0.5} />)}
      {Array.from({ length: rows - 1 }, (_, i) => <line key={`r${i}`} x1={iso(0, i + 1)[0]} y1={iso(0, i + 1)[1]} x2={iso(cols, i + 1)[0]} y2={iso(cols, i + 1)[1]} stroke={FACE.line} strokeOpacity={0.35} strokeWidth={0.5} />)}
      {order.map((r) => <RackBlock key={r.id} rack={r} lit={r.id === selected} shelf={r.id === selected ? shelf ?? null : null} onSelect={onSelect} />)}
    </svg>
  )
}

function RackBlock({ rack: r, lit, shelf, onSelect }: { rack: MapRack; lit: boolean; shelf: number | null; onSelect?: (id: string) => void }) {
  const h = r.shelves * LEVEL
  const c = lit ? LIT : FACE
  const x2 = r.x + r.w
  const y2 = r.y + r.d
  const top = [iso(r.x, r.y, h), iso(x2, r.y, h), iso(x2, y2, h), iso(r.x, y2, h)] as const
  // The two sides that face the viewer: along x at the near edge (y2), and along y at the near edge (x2).
  const front = [iso(r.x, y2, 0), iso(x2, y2, 0), iso(x2, y2, h), iso(r.x, y2, h)] as const
  const side = [iso(x2, r.y, 0), iso(x2, y2, 0), iso(x2, y2, h), iso(x2, r.y, h)] as const
  const [cx, cy] = iso(r.x + r.w / 2, r.y + r.d / 2, h)
  const band = (k: number, on: 'front' | 'side') => {
    const z1 = (k - 1) * LEVEL
    const z2 = k * LEVEL
    return on === 'front'
      ? [iso(r.x, y2, z1), iso(x2, y2, z1), iso(x2, y2, z2), iso(r.x, y2, z2)] as const
      : [iso(x2, r.y, z1), iso(x2, y2, z1), iso(x2, y2, z2), iso(x2, r.y, z2)] as const
  }
  return (
    <g className={cn(onSelect && 'cursor-pointer', 'transition-opacity')} onClick={() => onSelect?.(r.id)}>
      <title>{`Rack ${r.name} · ${r.shelves} shelves`}</title>
      <polygon points={pts(front)} fill={c.left} stroke={FACE.line} strokeWidth={0.6} />
      <polygon points={pts(side)} fill={c.right} stroke={FACE.line} strokeWidth={0.6} />
      {shelf && shelf >= 1 && shelf <= r.shelves && (
        <>
          <polygon points={pts(band(shelf, 'front'))} fill={LIT.shelf} opacity={0.85} />
          <polygon points={pts(band(shelf, 'side'))} fill={LIT.shelf} opacity={0.7} />
        </>
      )}
      {Array.from({ length: r.shelves - 1 }, (_, i) => {
        const z = (i + 1) * LEVEL
        const a = iso(r.x, y2, z)
        const b = iso(x2, y2, z)
        const e = iso(x2, r.y, z)
        return <polyline key={i} points={pts([a, b, e])} fill="none" stroke={FACE.line} strokeWidth={0.7} />
      })}
      <polygon points={pts(top)} fill={c.top} stroke={FACE.line} strokeWidth={0.6} />
      <text x={cx} y={cy + 4} textAnchor="middle" fontSize={11} fontWeight={500} fill={lit ? 'var(--brand)' : 'var(--foreground)'}
        style={{ fontFamily: 'var(--font-mono, ui-monospace, monospace)' }}>{r.name}</text>
      {lit && (
        <g className="motion-safe:animate-[pin-drop_420ms_cubic-bezier(0.22,1,0.36,1)]">
          <line x1={cx} y1={cy - 6} x2={cx} y2={cy - 22} stroke="var(--brand)" strokeWidth={1.5} />
          <circle cx={cx} cy={cy - 26} r={6} fill="var(--brand)" />
          <circle cx={cx} cy={cy - 26} r={2.2} fill="var(--card)" />
        </g>
      )}
    </g>
  )
}

function TopView({ racks, cols, rows, selected, onSelect, className }: {
  racks: MapRack[]; cols: number; rows: number; selected?: string | null; onSelect?: (id: string) => void; className?: string
}) {
  const C = 20
  return (
    <svg viewBox={`-2 -2 ${cols * C + 4} ${rows * C + 4}`} className={cn('h-auto w-full select-none', className)} role="img" aria-label="Warehouse floor from above">
      <rect x={0} y={0} width={cols * C} height={rows * C} fill="color-mix(in oklab, var(--foreground) 3%, var(--card))" stroke={FACE.line} strokeWidth={0.6} rx={3} />
      {Array.from({ length: cols - 1 }, (_, i) => <line key={`c${i}`} x1={(i + 1) * C} y1={0} x2={(i + 1) * C} y2={rows * C} stroke={FACE.line} strokeOpacity={0.3} strokeWidth={0.5} />)}
      {Array.from({ length: rows - 1 }, (_, i) => <line key={`r${i}`} x1={0} y1={(i + 1) * C} x2={cols * C} y2={(i + 1) * C} stroke={FACE.line} strokeOpacity={0.3} strokeWidth={0.5} />)}
      {racks.map((r) => {
        const lit = r.id === selected
        return (
          <g key={r.id} className={cn(onSelect && 'cursor-pointer')} onClick={() => onSelect?.(r.id)}>
            <rect x={r.x * C + 1} y={r.y * C + 1} width={r.w * C - 2} height={r.d * C - 2} rx={3} fill={lit ? LIT.left : FACE.left} stroke={lit ? 'var(--brand)' : FACE.line} strokeWidth={lit ? 1.5 : 0.6} />
            <text x={(r.x + r.w / 2) * C} y={(r.y + r.d / 2) * C + 4} textAnchor="middle" fontSize={11} fontWeight={500}
              fill={lit ? 'var(--brand)' : 'var(--foreground)'} style={{ fontFamily: 'var(--font-mono, ui-monospace, monospace)' }}>{r.name}</text>
          </g>
        )
      })}
    </svg>
  )
}

/** "Rack B · Shelf 3" (or "Rack B" when the shelf is not known). */
export function placeLabel(p: { rack: string; shelf: number | null }): string {
  return `Rack ${p.rack}${p.shelf ? ` · Shelf ${p.shelf}` : ''}`
}
