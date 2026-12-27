import type { ReactNode } from 'react'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { pagesNotInstalled } from '@/services/ai-messaging'
import { brandIn, BrandName } from '@/components/brand/brand-logo'

/** A workspace page's title line, with its controls (period, filters) on the right. */
export function PageHead({ icon, title, description, children }: { icon: ReactNode; title: string; description: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1 space-y-0.5">
        <h1 className="flex items-center gap-2 text-lg font-medium [&_svg]:size-5 [&_svg]:shrink-0">{icon} {title}</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  )
}

/**
 * Loading, "not ready for your store" or the error, for a page that reads one thing from the database.
 * `sql` names the database update the page needs, for us only: shops are told to contact support.
 */
export function Waiting({ loading, error, onRetry, icon }: { loading: boolean; error: unknown; onRetry: () => void; icon: ReactNode; sql?: string }) {
  if (loading) return <LoadingState shape="figures" />
  return pagesNotInstalled(error)
    ? <EmptyState icon={icon} title="This page is not ready for your store yet" description="Please contact Fullfilio support." />
    : <ErrorState error={error} onRetry={onRetry} />
}

/** "12.5%" from two counts, or a dash when there is nothing to divide by. */
export const rate = (part: number, whole: number, decimals = 1): string => (whole > 0 ? `${((part / whole) * 100).toFixed(decimals).replace(/\.0$/, '')}%` : '—')

/** A card with a small heading and a line under it. */
export function Panel({ title, hint, children, className, action }: { title: string; hint?: string; children: ReactNode; className?: string; action?: ReactNode }) {
  return (
    <section className={`rounded-xl border p-4 sm:p-5 ${className ?? ''}`}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium">{title}</h2>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  )
}

/** A filter: one choice from a short list, "all" first. */
export function Choice({ label, value, onChange, options, className }: { label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]>; className?: string }) {
  return (
    <Select value={value || 'ALL'} onValueChange={(v) => onChange(v === 'ALL' ? '' : v)}>
      <SelectTrigger className={className ?? 'h-9 w-auto min-w-36'} aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="ALL">{label}: all</SelectItem>
        {options.map(([v, text]) => <SelectItem key={v} value={v}><BrandName brand={brandIn(text)}>{text}</BrandName></SelectItem>)}
      </SelectContent>
    </Select>
  )
}

/** The chat's address in Unified Inbox. */
export const chatLink = (conversation: string) => `/admin/inbox?c=${conversation}&status=`
