import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// The website's one rich moment: a Steadfast parcel label stuck on a kraft box, the thing every
// order in Fullfilio ends as. Drawn in code (no image): kraft board, packing tape, thermal paper,
// a barcode made from the consignment number. Decorative, so hidden from screen readers.

const CONSIGNMENT = 'DA24A1173'

/** A Code 39-like bar pattern for a code: the same bars every time for the same code. */
function bars(code: string): { x: number; w: number }[] {
  const out: { x: number; w: number }[] = []
  let x = 0
  for (const ch of `*${code}*`) {
    const c = ch.charCodeAt(0)
    for (let i = 0; i < 9; i++) {
      const w = ((c >> (i % 7)) + i) % 3 === 0 ? 3 : 1.2
      if (i % 2 === 0) out.push({ x, w })
      x += w + (i % 2 ? 0.4 : 0.9)
    }
    x += 1.6
  }
  return out
}
const BARS = bars(CONSIGNMENT)
const BARS_WIDTH = BARS.length ? BARS[BARS.length - 1].x + BARS[BARS.length - 1].w : 0

export function ParcelLabel({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn('pointer-events-none relative h-[330px] w-[340px] rotate-[-5deg] rounded-t-[10px] select-none', className)}
      style={{ background: 'linear-gradient(160deg, var(--s-kraft-1) 0%, var(--s-kraft-2) 45%, var(--s-kraft-3) 100%)',
        boxShadow: '0 40px 70px -30px rgb(0 0 0 / 0.6), inset 0 1px 0 rgb(255 240 210 / 0.25)' }}>
      {/* Packing tape across the box */}
      <div className="absolute inset-x-0 top-12 h-11" style={{ background: 'linear-gradient(180deg, rgb(226 205 160 / 0.55), rgb(210 186 140 / 0.45))',
        boxShadow: 'inset 0 1px 0 rgb(255 248 230 / 0.4), inset 0 -1px 0 rgb(80 55 25 / 0.2)' }} />
      {/* The thermal label */}
      <div className="absolute top-6 left-[22px] w-[296px] rotate-[1.2deg] rounded-[6px] px-4 pt-3.5 pb-3"
        style={{ background: 'var(--s-paper)', color: 'var(--s-ink)', boxShadow: '0 1px 0 rgb(0 0 0 / 0.08), 0 8px 18px -8px rgb(40 25 10 / 0.5)' }}>
        <div className="flex items-baseline justify-between border-b-[1.5px] border-current pb-1.5">
          <span className="text-[15px] font-semibold">Steadfast</span>
          <span className="font-mono text-[11px] font-medium">Order 1046</span>
        </div>
        <p className="mt-2 text-[12px] leading-[1.4]"><span className="font-semibold">Rahim Uddin</span> · 01712·····58<br />House 9, Road 2, Mirpur 10, Dhaka</p>
        <div className="mt-2 flex items-center justify-between rounded-[4px] border-[1.5px] border-current px-2 py-1">
          <span className="text-[11px]">Cash on delivery</span>
          <span className="text-[18px] font-semibold tabular-nums">৳1,750</span>
        </div>
        <svg className="mt-2.5 block h-11 w-full" viewBox={`0 0 ${BARS_WIDTH.toFixed(1)} 44`} preserveAspectRatio="none">
          {BARS.map((b) => <rect key={b.x} x={b.x} y={0} width={b.w} height={44} fill="currentColor" />)}
        </svg>
        <p className="mt-1 text-center font-mono text-[12px] font-medium tracking-[0.08em]">{CONSIGNMENT}</p>
      </div>
    </div>
  )
}

/** The website's signature: a courier-label tag, a mono code with a small barcode stub. */
export function LabelTag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-6 items-center gap-2 rounded-[6px] border border-(--s-line-strong) bg-(--s-card) pr-2 pl-1.5 font-mono text-[12px] font-medium text-(--s-fg2)', className)}>
      <span className="h-3 w-[18px] opacity-70" style={{ background: 'repeating-linear-gradient(90deg, currentColor 0 1px, transparent 1px 3px, currentColor 3px 5px, transparent 5px 6px, currentColor 6px 7px, transparent 7px 9px)' }} />
      {children}
    </span>
  )
}
