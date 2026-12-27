import type { CSSProperties, ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

/**
 * Grey shapes cut to the size of the real page parts (PageHeader, the tab rows, StatGroup, DataTable, Card, form rows),
 * so each page's loading screen has that page's own layout and the content lands where its shape was (the owner,
 * 27 Dec 2026: "each page in its own style, then the content comes"). Pages put these together in
 * features/shell/page-skeletons.tsx.
 */

/** A widths list that never repeats exactly, so rows of bars do not look like a grid of identical blocks. */
const vary = (i: number, base: number, spread = 22) => `${Math.max(18, Math.min(96, base + (((i * 37) % 7) - 3) * (spread / 3)))}%`

/** The whole page: one status for screen readers, the page's vertical rhythm. */
export function SkPage({ children, className, label = 'Loading…' }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <div className={cn('space-y-4', className)} role="status" aria-label={label} aria-busy="true">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  )
}

/** PageHeader: the title (24 px), its one-line description, the actions on the right (under the title on a phone). */
export function SkHeader({ title = 176, desc = 300, actions = [], back = false, compact = false, className }: {
  title?: number
  /** Width of the description line, 0 for none. */
  desc?: number
  /** Widths of the action buttons (small buttons, 32 px tall). */
  actions?: number[]
  back?: boolean
  /** The orders lists' phone top: the title and its buttons on one line, no description. */
  compact?: boolean
  className?: string
}) {
  return (
    <div className={cn('mb-5 flex gap-3 sm:flex-row sm:items-end sm:justify-between', compact ? 'flex-row items-center justify-between' : 'flex-col', className)}>
      <div className="min-w-0">
        {back && <Skeleton className="mb-2.5 h-3 w-24" />}
        <Skeleton className="h-6 max-w-[70vw] sm:h-7" style={{ width: title }} />
        {desc > 0 && <Skeleton className={cn('mt-2 h-3.5 max-w-[85vw]', compact && 'max-sm:hidden')} style={{ width: desc }} />}
      </div>
      {actions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {actions.map((w, i) => <SkButton key={i} w={w} solid={i === actions.length - 1} />)}
        </div>
      )}
    </div>
  )
}

/** A small button (32 px): the main one filled, the rest outlined. */
export function SkButton({ w = 96, solid = false, className }: { w?: number; solid?: boolean; className?: string }) {
  return solid
    ? <Skeleton className={cn('h-8 shrink-0 rounded-[10px]', className)} style={{ width: w }} />
    : <div className={cn('flex h-8 shrink-0 items-center rounded-[10px] border bg-card px-3', className)} style={{ width: w }}><Skeleton className="h-2.5 w-full" /></div>
}

/**
 * A tab row. `track`: the grey track with the open tab raised (TabsList, the orders' status tabs). `section`: the
 * section pages (Finance, HR), the open one raised on the page. `pills`: filter chips.
 */
export function SkTabs({ tabs, kind = 'track', active = 0, className }: { tabs: number[]; kind?: 'track' | 'section' | 'pills'; active?: number; className?: string }) {
  if (kind === 'pills') {
    return (
      <div className={cn('no-scrollbar flex gap-2 overflow-hidden', className)}>
        {tabs.map((w, i) => (
          <div key={i} className={cn('flex h-8 shrink-0 items-center rounded-full border px-3', i === active ? 'bg-muted' : 'bg-card')}>
            <Skeleton className="h-2.5" style={{ width: w }} />
          </div>
        ))}
      </div>
    )
  }
  if (kind === 'section') {
    return (
      <div className={cn('no-scrollbar -mx-1 flex gap-1 overflow-hidden px-1 pb-1', className)}>
        {tabs.map((w, i) => (
          <div key={i} className={cn('flex h-8 shrink-0 items-center rounded-[10px] px-3.5', i === active && 'bg-card shadow-xs ring-1 ring-border dark:bg-accent')}>
            <Skeleton className="h-3" style={{ width: w }} />
          </div>
        ))}
      </div>
    )
  }
  return (
    <div className={cn('no-scrollbar inline-flex min-h-9 max-w-full items-center gap-0.5 overflow-hidden rounded-xl bg-muted p-[3px]', className)}>
      {tabs.map((w, i) => (
        <div key={i} className={cn('flex h-[30px] shrink-0 items-center rounded-[9px] px-3', i === active && 'bg-card shadow-xs dark:bg-accent')}>
          <Skeleton className="h-2.5" style={{ width: w }} />
        </div>
      ))}
    </div>
  )
}

/** The search box (36 px, full width on a phone, 288 px on a computer unless `wide`). */
export function SkSearch({ wide = false, className }: { wide?: boolean; className?: string }) {
  return (
    <div className={cn('flex h-9 w-full items-center gap-2 rounded-md border bg-card px-2.5', !wide && 'sm:w-72', className)}>
      <Skeleton className="size-4 shrink-0 rounded-full" />
      <Skeleton className="h-2.5 w-40" />
    </div>
  )
}

/** A date range button (This month · Dec 1 – Dec 27). */
export function SkDate({ className }: { className?: string }) {
  return <SkButton w={210} className={cn('h-9', className)} />
}

/** A row of controls: search, then buttons or chips, then anything on the right. */
export function SkToolbar({ search = true, wide = false, date = false, buttons = [], right = [], className }: {
  search?: boolean
  wide?: boolean
  date?: boolean
  buttons?: number[]
  right?: number[]
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {search && <SkSearch wide={wide} className={wide ? 'sm:max-w-md sm:flex-1' : undefined} />}
      {date && <SkDate />}
      {buttons.map((w, i) => <SkButton key={i} w={w} className="h-9" />)}
      {right.length > 0 && <div className="ml-auto flex gap-2">{right.map((w, i) => <SkButton key={i} w={w} />)}</div>}
    </div>
  )
}

/** StatGroup: one card of figures divided by hairlines (up to six in a row, two on a phone). */
export function SkStats({ n = 4, className }: { n?: number; className?: string }) {
  const perRow = n <= 6 ? n : Math.ceil(n / 2)
  return (
    <div className={cn('flex flex-wrap overflow-hidden rounded-xl border bg-card', className)}
      style={{ '--stat-basis': `calc(${(100 / perRow).toFixed(4)}% - 1px)` } as CSSProperties}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="-mt-px -ml-px flex min-w-[min(150px,100%)] flex-[1_1_var(--stat-basis,176px)] flex-col gap-2 border-t border-l px-4 py-4">
          <div className="flex min-h-7 items-center"><Skeleton className="h-3" style={{ width: 64 + ((i * 29) % 40) }} /></div>
          <Skeleton className="h-5 sm:h-6" style={{ width: 56 + ((i * 41) % 48) }} />
        </div>
      ))}
    </div>
  )
}

/** Stat cards standing apart (the dashboard's four), `n` of them in a grid. */
export function SkStatCards({ n = 4, className }: { n?: number; className?: string }) {
  return (
    <div className={cn('grid grid-cols-2 gap-3 lg:grid-cols-4', className)}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex flex-col gap-2 rounded-2xl border bg-card px-4 py-4">
          <div className="flex min-h-7 items-center"><Skeleton className="h-3 w-20" /></div>
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-2.5 w-28" />
        </div>
      ))}
    </div>
  )
}

/** A Card: its title (and a line under it), an action on the right, then what is inside. */
export function SkCard({ title = 140, sub = 0, action = 0, children, className, bodyClassName }: {
  title?: number
  sub?: number
  action?: number
  children?: ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <div className={cn('flex flex-col gap-3.5 rounded-xl border bg-card py-4', className)}>
      {(title > 0 || action > 0) && (
        <div className="flex items-start justify-between gap-3 px-4">
          <div className="space-y-2">
            {title > 0 && <Skeleton className="h-4" style={{ width: title }} />}
            {sub > 0 && <Skeleton className="h-3 max-w-[60vw]" style={{ width: sub }} />}
          </div>
          {action > 0 && <SkButton w={action} />}
        </div>
      )}
      {children && <div className={cn('px-4', bodyClassName)}>{children}</div>}
    </div>
  )
}

/** Lines of running text. */
export function SkLines({ n = 3, base = 80, className }: { n?: number; base?: number; className?: string }) {
  return (
    <div className={cn('space-y-2.5', className)}>
      {Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-3" style={{ width: i === n - 1 ? `${base - 30}%` : vary(i, base, 18) }} />)}
    </div>
  )
}

/**
 * A list: each row a picture (square, round or none), two lines and something on the right, with hairlines between.
 * Fits chat lists, product lists, people and logs.
 */
export function SkRows({ n = 6, pic = 'square', right = 56, lines = 2, className, dense = false }: {
  n?: number
  pic?: 'square' | 'round' | 'none'
  right?: number
  lines?: 1 | 2
  className?: string
  dense?: boolean
}) {
  return (
    <div className={cn('divide-y', className)}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={cn('flex items-center gap-3', dense ? 'py-2.5' : 'py-3')}>
          {pic !== 'none' && <Skeleton className={cn('shrink-0', pic === 'round' ? 'size-9 rounded-full' : 'size-10 rounded-lg')} />}
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3" style={{ width: vary(i, 46, 24) }} />
            {lines === 2 && <Skeleton className="h-2.5" style={{ width: vary(i + 3, 30, 18) }} />}
          </div>
          {right > 0 && <Skeleton className="h-3 shrink-0" style={{ width: right }} />}
        </div>
      ))}
    </div>
  )
}

/** Column widths of a table: a number is a width in px for the bar, `flex` columns share the rest. */
export type SkCol = number | 'flex' | { w: number | 'flex'; pic?: boolean; two?: boolean; right?: boolean; chip?: boolean }

const colOf = (c: SkCol) => (typeof c === 'object' ? c : { w: c })

/** The body of a table while it loads: rows whose cells keep the columns' widths (used by DataTable and SkTable). */
export function SkTableRows({ cols, rows = 8, check = false, tall = false }: { cols: SkCol[]; rows?: number; check?: boolean; tall?: boolean }) {
  return (
    <tbody>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} className="border-b last:border-0">
          {check && <td className="w-8 py-2.5 pl-4"><Skeleton className="size-4 rounded-[4px]" /></td>}
          {cols.map((c0, i) => {
            const c = colOf(c0)
            const w = c.w === 'flex' ? vary(r + i, 70, 30) : Math.max(24, Math.round(c.w * (0.75 + (((r + 2 * i) * 13) % 6) / 20)))
            return (
              <td key={i} className={cn('px-3 align-middle first:pl-4 last:pr-4', tall ? 'py-3.5' : 'py-2.5')}>
                <div className={cn('flex items-center gap-2.5', c.right && 'justify-end')}>
                  {c.pic && <Skeleton className="size-9 shrink-0 rounded-md" />}
                  <div className={cn('min-w-0 space-y-1.5', c.w === 'flex' && 'flex-1')}>
                    {c.chip ? <Skeleton className="h-5 rounded-md" style={{ width: w }} /> : <Skeleton className="h-3" style={{ width: w }} />}
                    {c.two && <Skeleton className="h-2.5" style={{ width: typeof w === 'number' ? Math.round(w * 0.6) : '45%' }} />}
                  </div>
                </div>
              </td>
            )
          })}
        </tr>
      ))}
    </tbody>
  )
}

/** Phone rows of a table while it loads: a title line, a second line and a figure on the right. */
export function SkPhoneRows({ rows = 6, pic = false, check = false }: { rows?: number; pic?: boolean; check?: boolean }) {
  return (
    <ul className="divide-y">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex gap-3 px-3 py-3">
          {check && <Skeleton className="mt-0.5 size-4 shrink-0 rounded-[4px]" />}
          {pic && <Skeleton className="size-11 shrink-0 rounded-lg" />}
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Skeleton className="h-3.5" style={{ width: vary(i, 42, 20) }} />
              <Skeleton className="h-3 w-14" />
            </div>
            <Skeleton className="h-2.5" style={{ width: vary(i + 2, 64, 24) }} />
            <Skeleton className="h-2.5" style={{ width: vary(i + 5, 36, 18) }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

/**
 * A DataTable in its card: the column headings as grey bars over the rows on a computer, rows as list items on a
 * phone, and the pager line at the foot.
 */
export function SkTable({ cols, rows = 8, check = false, pic = false, tall = false, pager = true, className }: {
  cols: SkCol[]
  rows?: number
  check?: boolean
  /** The phone rows have a picture (products, orders with pictures). */
  pic?: boolean
  tall?: boolean
  pager?: boolean
  className?: string
}) {
  return (
    <div className={cn('overflow-hidden rounded-xl border bg-card', className)}>
      <div className="hidden md:block">
        <table className="w-full">
          <thead className="bg-muted/45">
            <tr className="border-b">
              {check && <th className="h-9 w-8 pl-4"><Skeleton className="size-4 rounded-[4px]" /></th>}
              {cols.map((c0, i) => {
                const c = colOf(c0)
                return (
                  <th key={i} className="h-9 px-3 first:pl-4 last:pr-4" style={c.w === 'flex' ? undefined : { width: c.w + 24 }}>
                    <div className={cn('flex', c.right && 'justify-end')}><Skeleton className="h-2.5" style={{ width: 36 + ((i * 23) % 30) }} /></div>
                  </th>
                )
              })}
            </tr>
          </thead>
          <SkTableRows cols={cols} rows={rows} check={check} tall={tall} />
        </table>
      </div>
      <div className="md:hidden"><SkPhoneRows rows={Math.min(rows, 7)} pic={pic} check={check} /></div>
      {pager && (
        <div className="flex items-center justify-between gap-3 border-t px-4 py-3">
          <Skeleton className="h-3 w-16" />
          <div className="flex gap-2"><SkButton w={84} /><SkButton w={64} /></div>
        </div>
      )}
    </div>
  )
}

/** A chart inside its card: the title, then bars rising from a baseline with faint grid lines. */
export function SkChart({ title = 120, h = 220, bars = 14, action = 0, className }: { title?: number; h?: number; bars?: number; action?: number; className?: string }) {
  const heights = Array.from({ length: bars }, (_, i) => 30 + ((i * 47 + 13) % 61))
  return (
    <SkCard title={title} action={action} className={className}>
      <div className="relative" style={{ height: h }}>
        <div className="absolute inset-0 flex flex-col justify-between">
          {[0, 1, 2, 3].map((i) => <div key={i} className="border-t border-dashed border-border/70" />)}
        </div>
        <div className="absolute inset-x-1 bottom-0 flex h-full items-end gap-[3%]">
          {heights.map((v, i) => <Skeleton key={i} className="flex-1 rounded-b-none rounded-t-md" style={{ height: `${v}%` }} />)}
        </div>
      </div>
    </SkCard>
  )
}

/** Form fields: a label over a 36 px box, in one or two columns. */
export function SkFields({ n = 4, cols = 1, area = false, className }: { n?: number; cols?: 1 | 2 | 3; area?: boolean; className?: string }) {
  return (
    <div className={cn('grid gap-4', cols === 2 && 'sm:grid-cols-2', cols === 3 && 'sm:grid-cols-3', className)}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-3" style={{ width: 70 + ((i * 31) % 50) }} />
          <div className="h-9 rounded-md border bg-card" />
        </div>
      ))}
      {area && (
        <div className={cn('space-y-2', cols > 1 && 'sm:col-span-full')}>
          <Skeleton className="h-3 w-24" />
          <div className="h-20 rounded-md border bg-card" />
        </div>
      )}
    </div>
  )
}

/** Settings rows: the name and its line on the left, the switch or box on the right, a hairline between. */
export function SkSettingRows({ n = 5, control = 'switch', className }: { n?: number; control?: 'switch' | 'box' | 'button'; className?: string }) {
  return (
    <div className={cn('divide-y', className)}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 py-3.5">
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3.5" style={{ width: vary(i, 30, 14) }} />
            <Skeleton className="h-2.5" style={{ width: vary(i + 4, 52, 20) }} />
          </div>
          {control === 'switch' ? <Skeleton className="h-5 w-9 shrink-0 rounded-full" />
            : control === 'button' ? <SkButton w={72} />
              : <div className="h-9 w-32 shrink-0 rounded-md border bg-card sm:w-44" />}
        </div>
      ))}
    </div>
  )
}

/** Cards in a grid, each a small block: an icon or picture, a title and a line or two (integrations, plans, products). */
export function SkTiles({ n = 6, cols = 3, pic = 'icon', h, className }: { n?: number; cols?: 2 | 3 | 4; pic?: 'icon' | 'photo' | 'none'; h?: number; className?: string }) {
  return (
    <div className={cn('grid gap-3', cols === 2 && 'sm:grid-cols-2', cols === 3 && 'sm:grid-cols-2 lg:grid-cols-3', cols === 4 && 'grid-cols-2 lg:grid-cols-4', className)}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex flex-col gap-3 rounded-xl border bg-card p-4" style={h ? { minHeight: h } : undefined}>
          {pic === 'photo' ? <Skeleton className="aspect-square w-full rounded-lg" />
            : pic === 'icon' ? <Skeleton className="size-9 rounded-lg" /> : null}
          <Skeleton className="h-3.5" style={{ width: vary(i, 55, 24) }} />
          <Skeleton className="h-2.5" style={{ width: vary(i + 3, 80, 16) }} />
          {pic !== 'photo' && <Skeleton className="h-2.5" style={{ width: vary(i + 6, 60, 16) }} />}
        </div>
      ))}
    </div>
  )
}

/** Label and value pairs (a detail card): the label on the left, the value on the right. */
export function SkPairs({ n = 4, className }: { n?: number; className?: string }) {
  return (
    <div className={cn('space-y-3', className)}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center justify-between gap-4">
          <Skeleton className="h-3" style={{ width: 72 + ((i * 19) % 40) }} />
          <Skeleton className="h-3" style={{ width: 60 + ((i * 37) % 70) }} />
        </div>
      ))}
    </div>
  )
}
