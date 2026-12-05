import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { Children, type CSSProperties, createContext, Fragment, isValidElement, type ReactNode, useContext } from 'react'
import { Link } from 'react-router'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { Sparkline } from './sparkline'

const InGroup = createContext(false)

/**
 * Several StatCards as one strip, like the dashboard's headline numbers: one card with the figures
 * divided by hairlines, wrapping to two per row on a phone. Each figure keeps its link or action.
 */
export function StatGroup({ children, className }: { children: ReactNode; className?: string }) {
  // Up to six figures share one row; seven or more split into two even rows (eight = four and four).
  const n = countFigures(children)
  const perRow = n <= 6 ? Math.max(1, n) : Math.ceil(n / 2)
  return (
    <InGroup.Provider value={true}>
      <div className={cn('flex flex-wrap overflow-hidden rounded-xl border bg-card', className)}
        style={{ '--stat-basis': `calc(${(100 / perRow).toFixed(4)}% - 1px)` } as CSSProperties}>{children}</div>
    </InGroup.Provider>
  )
}

/** The figures in a group, counting through fragments (a group of cards shown only with a permission). */
function countFigures(children: ReactNode): number {
  let n = 0
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return
    n += c.type === Fragment ? countFigures((c.props as { children?: ReactNode }).children) : 1
  })
  return n
}

/** One figure in a StatGroup: its share of the row, never narrower than 150px (two to a row on a phone);
 *  the hairlines come from its top and left edges (the outer ones are clipped). */
const CELL = '-mt-px -ml-px min-w-[min(150px,100%)] flex-[1_1_var(--stat-basis,176px)] border-t border-l'

/**
 * KPI card: label, value, an optional change against the previous period and
 * an optional sparkline of the recent trend. Inside a StatGroup it is one figure of the strip.
 */
export function StatCard({ label, value, hint, icon, to, onClick, tone, className, trend, delta, invertDelta }: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  to?: string
  /** Opens something in place (a dialog) instead of a page. */
  onClick?: () => void
  tone?: 'default' | 'positive' | 'negative' | 'warning'
  className?: string
  /** Recent values, oldest first, drawn as a small line. */
  trend?: number[]
  /** Percentage change against the previous period. */
  delta?: number | null
  /** A rise is bad (returns, cancellations): show it red. */
  invertDelta?: boolean
}) {
  const good = delta == null ? null : invertDelta ? delta <= 0 : delta >= 0
  const grouped = useContext(InGroup)
  const Shell = grouped ? 'div' : Card
  const body = (
    <Shell className={cn(grouped ? 'flex h-full flex-col gap-2 px-4 py-4' : 'h-full gap-2 px-4 py-4 transition-[border-color,box-shadow]',
      !grouped && (to || onClick) && 'hover:border-foreground/15 hover:shadow-sm', className)}>
      {/* min-h keeps the value on the same line in cards with and without an icon */}
      <div className="flex min-h-7 items-center justify-between gap-2">
        <span className="truncate text-[13px] text-muted-foreground">{label}</span>
        {icon && <span className="flex shrink-0 items-center text-muted-foreground/80 [&_svg]:size-4">{icon}</span>}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-3">
        <div className="min-w-0">
          <div className={cn('truncate text-xl leading-none font-medium tracking-[-0.02em] tabular-nums sm:text-[24px]',
            tone === 'positive' && 'text-emerald-600', tone === 'negative' && 'text-red-600', tone === 'warning' && 'text-amber-600')}>
            {value}
          </div>
          {(delta != null || hint) && (
            <div className="mt-2 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {delta != null && Number.isFinite(delta) && (
                <span className={cn('inline-flex shrink-0 items-center gap-0.5 font-medium tabular-nums',
                  good ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400')}>
                  {delta >= 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                  {Math.abs(delta) >= 1000 ? '999+' : Math.abs(delta).toFixed(Math.abs(delta) < 10 ? 1 : 0)}%
                </span>
              )}
              {hint && <span className="truncate">{hint}</span>}
            </div>
          )}
        </div>
        {trend && trend.length > 1 && (
          <Sparkline values={trend} className="h-7 w-full shrink-0 sm:h-8 sm:w-24" tone={good === false ? 'negative' : 'brand'} />
        )}
      </div>
    </Shell>
  )
  if (grouped) {
    if (to) return <Link to={to} className={cn(CELL, 'block transition-colors hover:bg-muted/40')}>{body}</Link>
    if (onClick) return <button type="button" onClick={onClick} className={cn(CELL, 'block text-left transition-colors hover:bg-muted/40')}>{body}</button>
    return <div className={CELL}>{body}</div>
  }
  if (to) return <Link to={to} className="block h-full">{body}</Link>
  return onClick ? <button type="button" onClick={onClick} className="block h-full w-full rounded-xl text-left">{body}</button> : body
}

/** Percentage change from `previous` to `current` (null when there is nothing to compare with). */
export function percentChange(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null
  return ((current - previous) / Math.abs(previous)) * 100
}
