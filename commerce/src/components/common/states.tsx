import { AlertTriangle, Inbox, Loader2, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { type SkCol, SkFields, SkRows, SkSettingRows, SkStats, SkTable, SkTableRows, SkTiles } from './skeletons'
import { toUserMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin', className)} aria-hidden />
}

/** The shape of what is loading: a list, a table, cards, a strip of figures, a form or settings rows. */
export type LoadingShape = 'list' | 'table' | 'cards' | 'figures' | 'form' | 'settings'

/**
 * What a part of a page shows while its data loads: grey shapes like the content that comes (the owner, 24 Dec 2026:
 * "skeleton loading … smooth"; 27 Dec 2026: in the style of the place it fills, not one look everywhere). A whole page
 * shows its own skeleton instead (PageLoading in features/shell/page-skeletons). The label stays for screen readers.
 */
export function LoadingState({ label = 'Loading…', className, shape = 'list' }: { label?: string; className?: string; shape?: LoadingShape }) {
  return (
    <div className={cn('py-2', className)} role="status" aria-label={label} aria-busy="true" data-skeleton>
      <span className="sr-only">{label}</span>
      {shape === 'table' ? <SkTable cols={[{ w: 110, two: true }, { w: 'flex' }, { w: 80, chip: true }, { w: 64, right: true }]} rows={6} pager={false} />
        : shape === 'cards' ? <SkTiles n={3} cols={3} pic="none" />
          : shape === 'figures' ? <div className="space-y-4"><SkStats n={4} /><SkRows n={4} pic="none" right={70} /></div>
            : shape === 'form' ? <SkFields n={4} cols={2} />
              : shape === 'settings' ? <SkSettingRows n={5} />
                : <SkRows n={5} pic="square" right={56} />}
    </div>
  )
}

export function EmptyState({ icon, title, description, action, className }: { icon?: ReactNode; title: string; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 px-4 py-14 text-center', className)}>
      <div className="mb-1 flex items-center justify-center text-muted-foreground/70 [&_svg]:size-6 [&_svg]:stroke-[1.5]">{icon ?? <Inbox />}</div>
      <p className="font-medium tracking-[-0.01em]">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 px-4 py-12 text-center', className)} role="alert">
      <div className="mb-1 flex items-center justify-center text-red-600 dark:text-red-400"><AlertTriangle className="size-6 stroke-[1.5]" /></div>
      <p className="font-medium">Could not load this</p>
      <p className="max-w-sm text-sm text-muted-foreground">{toUserMessage(error)}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
          <RefreshCw /> Try again
        </Button>
      )}
    </div>
  )
}

/** A table loading inside its card: the heading strip and rows whose cells keep their columns. */
export function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  const shape: SkCol[] = Array.from({ length: Math.max(1, cols) }, (_, i) =>
    i === 0 ? { w: 110, two: true } : i === cols - 1 ? { w: 60, right: true } : i % 3 === 2 ? { w: 70, chip: true } : { w: 'flex' })
  return (
    <div role="status" aria-label="Loading…" aria-busy="true" className="overflow-hidden" data-skeleton>
      <span className="sr-only">Loading…</span>
      <table className="w-full">
        <thead className="bg-muted/45"><tr className="border-b">{shape.map((_, i) => <th key={i} className="h-9 px-3 first:pl-4 last:pr-4"><Skeleton className="h-2.5" style={{ width: 36 + ((i * 23) % 30) }} /></th>)}</tr></thead>
        <SkTableRows cols={shape} rows={rows} />
      </table>
    </div>
  )
}

/** Figures loading: cards like the ones that come, each with its label, its number and the line under it. */
export function CardsSkeleton({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div className={cn('grid grid-cols-2 gap-3 lg:grid-cols-4', className)} role="status" aria-label="Loading…" aria-busy="true" data-skeleton>
      <span className="sr-only">Loading…</span>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex min-h-[106px] flex-col gap-2.5 rounded-xl border bg-card px-4 py-4">
          <Skeleton className="h-3" style={{ width: 64 + ((i * 29) % 40) }} />
          <Skeleton className="h-5" style={{ width: 56 + ((i * 41) % 48) }} />
          <Skeleton className="h-2.5" style={{ width: 90 + ((i * 17) % 50) }} />
        </div>
      ))}
    </div>
  )
}
