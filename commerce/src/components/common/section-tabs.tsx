import { Link, useLocation } from 'react-router'
import { useAuth } from '@/features/auth/auth-context'
import { type Access, hasAccess } from '@/lib/access'
import { cn } from '@/lib/utils'

export interface SectionTab {
  label: string
  to: string
  permission?: Access
}

/**
 * The pages of one section (Finance, HR) as a row of tabs under the page title, so the menu lists only the
 * main ones. The open page is the raised step, as in the other tab rows; it swipes sideways on a phone with no
 * scrollbar line. Hidden when the person can open only one of the pages.
 */
export function SectionTabs({ tabs, label, active, className }: { tabs: SectionTab[]; label: string; active?: string; className?: string }) {
  const { can } = useAuth()
  const { pathname } = useLocation()
  const here = active ?? pathname.replace(/\/+$/, '')
  const shown = tabs.filter((t) => hasAccess(can, t.permission))
  if (shown.length < 2) return null
  return (
    <nav aria-label={label} className={cn('no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1 pb-1', className)}>
      {shown.map((t) => {
        const on = here === t.to
        return (
          <Link key={t.to} to={t.to} aria-current={on ? 'page' : undefined}
            className={cn('shrink-0 rounded-[10px] px-3.5 py-1.5 text-sm transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none',
              on ? 'bg-card font-medium text-foreground shadow-xs ring-1 ring-border dark:bg-accent' : 'text-muted-foreground hover:bg-card hover:text-foreground')}>
            {t.label}
          </Link>
        )
      })}
    </nav>
  )
}
