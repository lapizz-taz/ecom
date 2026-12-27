import type { CSSProperties, ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { type SkCol, SkPhoneRows, SkTableRows } from './skeletons'
import { EmptyState, ErrorState } from './states'

export interface Column<T> {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  className?: string
  align?: 'left' | 'right' | 'center'
  /** Title line of the mobile card. */
  primary?: boolean
  /** Not shown on the mobile card. */
  hideOnMobile?: boolean
}

interface DataTableProps<T> {
  columns: Column<T>[]
  rows: T[] | undefined
  rowKey: (row: T) => string
  loading?: boolean
  error?: unknown
  onRetry?: () => void
  empty?: ReactNode
  rowHref?: (row: T) => string
  onRowClick?: (row: T) => void
  selected?: Set<string>
  onSelectedChange?: (next: Set<string>) => void
  footer?: ReactNode
  className?: string
  dense?: boolean
  /** A list row of its own for phones, instead of the label/value card built from the columns. */
  mobileRow?: (row: T) => ReactNode
  /** Rows of uneven height (several products) read better with every cell starting at the top. */
  alignTop?: boolean
}

/**
 * Compact table on desktop; stacked cards on phones so nothing important is
 * hidden behind horizontal scrolling.
 */
/**
 * A row's place for the one-after-another entrance (.row-in). Rows keep their key, so only rows that are new on screen
 * animate: a refetch of the same orders stays still, a new order or the next page comes in.
 */
const rowIn = (i: number) => ({ '--i': Math.min(i, 14) }) as CSSProperties

/** A grey bar for each column while the rows load, about as wide as what the column shows (the owner, 27 Dec 2026: a
 *  page's loading has its own shape, so the table keeps its headings and the rows keep their columns). */
function loadingCols<T>(columns: Column<T>[]): SkCol[] {
  return columns.map((c, i) => {
    const words = typeof c.header === 'string' ? c.header.length : 8
    const first = c.primary || i === 0
    return { w: first ? 120 : Math.min(110, Math.max(40, words * 7)), right: c.align === 'right', two: first }
  })
}

export function DataTable<T>({
  columns, rows, rowKey, loading, error, onRetry, empty, rowHref, onRowClick, selected, onSelectedChange, footer, className, mobileRow, alignTop,
}: DataTableProps<T>) {
  const navigate = useNavigate()
  const selectable = Boolean(selected && onSelectedChange)
  const allSelected = !!rows?.length && rows.every((r) => selected?.has(rowKey(r)))
  const someSelected = !!rows?.some((r) => selected?.has(rowKey(r)))

  const toggle = (id: string) => {
    if (!selected || !onSelectedChange) return
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onSelectedChange(next)
  }
  const toggleAll = () => {
    if (!rows || !onSelectedChange) return
    onSelectedChange(allSelected ? new Set() : new Set(rows.map(rowKey)))
  }
  const activate = (row: T) => {
    if (onRowClick) onRowClick(row)
    else if (rowHref) navigate(rowHref(row))
  }
  const clickable = Boolean(onRowClick || rowHref)
  const align = (a?: string) => (a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : '')

  let body: ReactNode
  if (error) body = <ErrorState error={error} onRetry={onRetry} />
  else if (loading && !rows) {
    body = (
      <div role="status" aria-label="Loading…" aria-busy="true" data-skeleton>
        <span className="sr-only">Loading…</span>
        <div className="hidden md:block">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {selectable && <TableHead className="w-8"><Checkbox disabled aria-hidden tabIndex={-1} /></TableHead>}
                {columns.map((c) => <TableHead key={c.key} className={cn(align(c.align), c.className)}>{c.header}</TableHead>)}
              </TableRow>
            </TableHeader>
            <SkTableRows cols={loadingCols(columns)} rows={8} tall={alignTop} />
          </Table>
        </div>
        <div className="md:hidden"><SkPhoneRows rows={6} check={selectable} /></div>
      </div>
    )
  }
  else if (!rows?.length) body = empty ?? <EmptyState title="Nothing here yet" />
  else {
    body = (
      <>
        <div className="hidden md:block">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {selectable && (
                  <TableHead className="w-8">
                    <Checkbox checked={allSelected ? true : someSelected ? 'indeterminate' : false} onCheckedChange={toggleAll} aria-label="Select all" />
                  </TableHead>
                )}
                {columns.map((c) => <TableHead key={c.key} className={cn(align(c.align), c.className)}>{c.header}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody className={cn(loading && 'opacity-60')}>
              {rows.map((row, i) => {
                const id = rowKey(row)
                return (
                  <TableRow key={id} data-state={selected?.has(id) ? 'selected' : undefined} style={rowIn(i)}
                    className={cn('group/row row-in', clickable && 'cursor-pointer')} onClick={() => clickable && activate(row)}>
                    {selectable && (
                      <TableCell onClick={(e) => e.stopPropagation()} className={cn(alignTop && 'pt-3.5 align-top')}>
                        <Checkbox checked={selected?.has(id)} onCheckedChange={() => toggle(id)} aria-label="Select row" />
                      </TableCell>
                    )}
                    {columns.map((c) => <TableCell key={c.key} className={cn(align(c.align), alignTop && 'py-3 align-top', c.className)}>{c.cell(row)}</TableCell>)}
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
        {/* Every selectable list on a phone gets one Select all line, ticking the rows on screen at once (the owner,
            23 Dec 2026: the orders pages' select box, for the whole software). */}
        {selectable && rows.length > 0 && (
          <label className="flex items-center gap-3 border-b px-3 py-2 text-xs text-muted-foreground md:hidden">
            <Checkbox checked={allSelected ? true : someSelected ? 'indeterminate' : false} onCheckedChange={() => toggleAll()} aria-label="Select all" />
            {someSelected ? `${rows.filter((r) => selected?.has(rowKey(r))).length} selected` : 'Select all'}
          </label>
        )}
        <ul className={cn('divide-y md:hidden', loading && 'opacity-60')}>
          {rows.map((row, i) => {
            const id = rowKey(row)
            const primary = columns.find((c) => c.primary) ?? columns[0]
            return (
              <li key={id} style={rowIn(i)} className={cn('row-in flex gap-3 px-3 py-3', clickable && 'active:bg-muted/60')} onClick={() => clickable && activate(row)}>
                {selectable && (
                  <div onClick={(e) => e.stopPropagation()} className="pt-0.5">
                    <Checkbox checked={selected?.has(id)} onCheckedChange={() => toggle(id)} aria-label="Select row" />
                  </div>
                )}
                {mobileRow ? <div className="min-w-0 flex-1">{mobileRow(row)}</div> : (
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="font-medium">{primary.cell(row)}</div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                    {columns.filter((c) => c !== primary && !c.hideOnMobile).map((c) => (
                      <div key={c.key} className="min-w-0">
                        <dt className="text-xs text-muted-foreground">{c.header}</dt>
                        <dd className="truncate">{c.cell(row)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                )}
              </li>
            )
          })}
        </ul>
      </>
    )
  }

  return (
    <Card className={cn('gap-0 overflow-hidden py-0', className)}>
      {body}
      {footer}
    </Card>
  )
}
