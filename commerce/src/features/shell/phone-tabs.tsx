import { ClipboardCheck, Globe, Inbox, LayoutDashboard, Menu, PackageCheck, ScanLine } from 'lucide-react'
import { type ReactNode, useEffect } from 'react'
import { Link, useLocation } from 'react-router'
import { useAuth } from '@/features/auth/auth-context'
import { cn } from '@/lib/utils'
import type { NavCounts } from './nav-config'

/**
 * Phones: a tab bar at the foot of the main lists (18 Dec 2026, the owner: "redesign the menu of mobile"). The four
 * places a seller opens all day, by what the person may open, then Menu for everything else (the full menu in the
 * drawer, as before). Only on the list pages, never on a page with its own bar at the foot (an order being made, the
 * inbox, packing, a product being edited), so nothing sits on top of another.
 */
const TAB_PAGES = ['/admin', '/admin/orders/web', '/admin/orders/approved', '/admin/orders', '/admin/search', '/admin/scan', '/admin/customers', '/admin/inventory']

export function phoneTabsOn(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/'
  return TAB_PAGES.includes(path)
}

interface Tab { label: string; to: string; icon: ReactNode; badge?: number; allowed: boolean }

/** The four tabs for this person: the first four they may open, in this order. */
export function phoneTabs(can: (p: string) => boolean, counts: NavCounts): Array<Omit<Tab, 'allowed'>> {
  const all: Tab[] = [
    { label: 'Home', to: '/admin', icon: <LayoutDashboard />, allowed: true },
    { label: 'Web orders', to: '/admin/orders/web', icon: <Globe />, badge: counts.queue?.web?.PROCESSING, allowed: can('orders.view') },
    { label: 'Approved', to: '/admin/orders/approved', icon: <ClipboardCheck />, badge: counts.queue?.approved?.PENDING, allowed: can('orders.view') },
    { label: 'Scan', to: '/admin/scan', icon: <ScanLine />, allowed: can('orders.fulfill') },
    { label: 'Inbox', to: '/admin/inbox', icon: <Inbox />, badge: counts.inbox ? counts.inbox.messages + counts.inbox.comments : undefined, allowed: can('inbox.view') },
    { label: 'Packing', to: '/admin/packing', icon: <PackageCheck />, allowed: (can('orders.pack') || can('orders.fulfill')) && counts.packing?.packing !== false },
  ]
  return all.filter((t) => t.allowed).slice(0, 4).map(({ allowed: _allowed, ...t }) => t)
}

/** The bar's height (with the phone's home indicator), shared with what floats above it: the bulk bar, the break timer, the phone. */
const HEIGHT = 'calc(3.5rem + env(safe-area-inset-bottom, 0px))'

export function PhoneTabs({ counts, onMenu }: { counts: NavCounts; onMenu: () => void }) {
  const { can } = useAuth()
  const { pathname } = useLocation()
  const on = phoneTabsOn(pathname)
  useEffect(() => {
    if (!on) return
    const root = document.documentElement
    const wide = window.matchMedia('(min-width: 1024px)')
    const apply = () => { if (wide.matches) root.style.removeProperty('--tabbar'); else root.style.setProperty('--tabbar', HEIGHT) }
    apply()
    wide.addEventListener('change', apply)
    return () => { wide.removeEventListener('change', apply); root.style.removeProperty('--tabbar') }
  }, [on])
  if (!on) return null
  const tabs = phoneTabs(can, counts)
  const here = pathname.replace(/\/+$/, '') || '/'
  const item = 'relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl text-[10.5px] leading-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&_svg]:size-[21px] [&_svg]:stroke-[1.75]'
  return (
    <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-40 border-t bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg lg:hidden">
      <div className="mx-auto grid h-14 max-w-md px-2" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
        {tabs.map((t) => {
          const active = here === t.to
          return (
            <Link key={t.to} to={t.to} aria-current={active ? 'page' : undefined}
              className={cn(item, active ? 'font-medium text-brand' : 'text-muted-foreground hover:text-foreground')}>
              <span className="relative">
                {t.icon}
                {t.badge ? (
                  <span className="absolute -top-1.5 left-[calc(100%-6px)] min-w-4 rounded-full bg-brand px-1 text-center font-mono text-[9.5px] leading-4 font-medium text-white tabular-nums">
                    {t.badge > 99 ? '99+' : t.badge}
                  </span>
                ) : null}
              </span>
              <span className="max-w-full truncate">{t.label}</span>
            </Link>
          )
        })}
        <button type="button" onClick={onMenu} className={cn(item, 'text-muted-foreground hover:text-foreground')} aria-label="Open the full menu">
          <Menu />
          <span>Menu</span>
        </button>
      </div>
    </nav>
  )
}
