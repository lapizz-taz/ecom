import { AlertTriangle, Inbox, Loader2, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toUserMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin', className)} aria-hidden />
}

/**
 * What a page or a part of one shows while its data loads: grey lines in the shape of the content (a skeleton), not a
 * spinner (the owner, 24 Dec 2026: "skeleton loading … smooth"). The label stays for screen readers.
 */
export function LoadingState({ label = 'Loading…', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('space-y-3 py-4', className)} role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      <Skeleton className="h-4 w-2/5" />
      {[92, 78, 86, 64].map((w, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-8 shrink-0 rounded-md" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-3.5" style={{ width: `${w}%` }} />
            <Skeleton className="h-3" style={{ width: `${w - 30}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * A whole page while its code arrives after a menu click: the title, a row of controls and a list, in the page's own
 * place, so the click answers at once instead of the old page waiting and then jumping.
 */
export function PageSkeleton() {
  return (
    <div className="space-y-5" role="status" aria-label="Loading…">
      <span className="sr-only">Loading…</span>
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-6 w-44" />
          <Skeleton className="h-3.5 w-64 max-w-[60vw]" />
        </div>
        <Skeleton className="h-8 w-24 rounded-md" />
      </div>
      <div className="flex gap-2">
        {[64, 80, 72, 88].map((w, i) => <Skeleton key={i} className="h-8 rounded-md" style={{ width: w }} />)}
      </div>
      <div className="rounded-xl border bg-card">
        <TableSkeleton rows={8} cols={5} />
      </div>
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

export function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="space-y-3 p-4">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex gap-3">
          {Array.from({ length: cols }).map((_, c) => (
            <Skeleton key={c} className={cn('h-5', c === 0 ? 'w-28' : 'flex-1')} />
          ))}
        </div>
      ))}
    </div>
  )
}

export function CardsSkeleton({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div className={cn('grid grid-cols-2 gap-3 lg:grid-cols-4', className)}>
      {Array.from({ length: count }).map((_, i) => <Skeleton key={i} className="h-[106px] rounded-xl" />)}
    </div>
  )
}
