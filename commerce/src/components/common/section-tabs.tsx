import { useLayoutEffect, useRef } from 'react'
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
  // On a phone the row is wider than the screen: the open tab is brought into view (the row slides, not the page).
  const row = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const nav = row.current
    const open = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (nav && open && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, open.offsetLeft - (nav.clientWidth - open.offsetWidth) / 2)
  }, [here])
  if (shown.length < 2) return null
  return (
    <nav ref={row} aria-label={label} className={cn('no-scrollbar relative -mx-1 flex gap-1 overflow-x-auto px-1 pb-1', className)}>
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
