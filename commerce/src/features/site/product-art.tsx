import { cn } from '@/lib/utils'

// The sample shop's product photos in the website's demos (theme editor): one piece of jewellery on a
// soft studio tone, drawn in code so nothing is downloaded. Illustrative only, like the demo data.

export type ArtKind = 'bracelet' | 'belt' | 'ring' | 'chain'
export interface Art {
  kind: ArtKind
  /** The metal, leather or bead colour. */
  metal: string
  /** A stone or a second material. */
  accent?: string
  detail?: 'spikes' | 'stone' | 'layers' | 'studs' | 'star' | 'cross'
}

function Shape({ art }: { art: Art }) {
  const { kind, metal, accent, detail } = art
  if (kind === 'bracelet') {
    if (detail === 'layers') {
      return <g fill="none" stroke={metal} strokeWidth="1.6">{[0, 4, 8, 12, 16].map((d) => <ellipse key={d} cx="50" cy={47 + d} rx="24" ry="13" />)}</g>
    }
    return (
      <g>
        <ellipse cx="50" cy="55" rx="25" ry="16" fill="none" stroke={metal} strokeWidth="5.5" />
        {detail === 'spikes' && [-20, -12, -4, 4, 12, 20].map((x) => {
          const y = 55 - 16 * Math.sqrt(Math.max(0, 1 - (x / 25) ** 2))
          return <path key={x} d={`M${50 + x - 2.6} ${y - 1} L${50 + x} ${y - 8} L${50 + x + 2.6} ${y - 1} Z`} fill={metal} />
        })}
        {detail === 'stone' && <><circle cx="50" cy="71" r="5" fill={accent} /><circle cx="48.5" cy="69.5" r="1.4" fill="#fff" opacity="0.5" /></>}
      </g>
    )
  }
  if (kind === 'belt') {
    return (
      <g>
        <rect x="10" y="47" width="80" height="12" rx="2.5" fill={metal} />
        {detail === 'studs'
          ? [18, 25, 32, 39, 46].map((x) => <circle key={x} cx={x} cy="53" r="1.6" fill="#ece5d6" />)
          : [20, 26, 32].map((x) => <circle key={x} cx={x} cy="53" r="1.2" fill="#000" opacity="0.35" />)}
        <rect x="60" y="43" width="13" height="20" rx="2" fill="none" stroke={accent ?? '#c9b27a'} strokeWidth="2.6" />
        <rect x="65.6" y="45" width="1.8" height="16" rx="0.9" fill={accent ?? '#c9b27a'} />
      </g>
    )
  }
  if (kind === 'ring') {
    return (
      <g>
        <circle cx="50" cy="57" r="15" fill="none" stroke={metal} strokeWidth="5" />
        <path d="M44 41.5 L50 35 L56 41.5 L50 46 Z" fill={accent ?? metal} />
        <path d="M47.5 39.5 L50 37 L51.5 38.6" fill="none" stroke="#fff" strokeWidth="0.8" opacity="0.55" />
      </g>
    )
  }
  return (
    <g>
      <path d="M20 22 Q50 86 80 22" fill="none" stroke={metal} strokeWidth="1.8" strokeDasharray="2 1.4" strokeLinecap="round" />
      {detail === 'cross'
        ? <path d="M48.6 56 h2.8 v5 h4.4 v2.8 h-4.4 v9.2 h-2.8 v-9.2 h-4.4 v-2.8 h4.4 Z" fill={metal} />
        : <path d="M50 55 l2.6 5.4 5.9 0.8 -4.3 4.1 1 5.8 -5.2 -2.8 -5.2 2.8 1 -5.8 -4.3 -4.1 5.9 -0.8 Z" fill={metal} />}
    </g>
  )
}

/** Where each kind of piece rests: its contact shadow sits just under it. */
const SHADOW: Record<ArtKind, { cy: number; rx: number }> = {
  bracelet: { cy: 75, rx: 27 }, belt: { cy: 66, rx: 38 }, ring: { cy: 76, rx: 17 }, chain: { cy: 80, rx: 14 },
}

/** One product photo: the piece on its studio tone with a soft contact shadow, whole in any tile shape. */
export function ProductArt({ art, bg, className }: { art: Art; bg: string; className?: string }) {
  const shadow = SHADOW[art.kind]
  return (
    <div className={cn('size-full', className)} style={{ background: bg }}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" className="block size-full" aria-hidden="true">
        <ellipse cx="50" cy={shadow.cy} rx={shadow.rx} ry="3.5" fill="#000" opacity="0.08" />
        <Shape art={art} />
      </svg>
    </div>
  )
}
