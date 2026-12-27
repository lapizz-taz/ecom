import { ArrowLeft, ChevronDown, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react'
import { Fragment, type ReactNode, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAuth } from '@/features/auth/auth-context'
import { useMerchantFeatures } from '@/features/billing/use-features'
import { useMyProducts } from '@/features/billing/use-products'
import { useWebsiteMode } from '@/features/storefront/website-off'
import { hasAccess } from '@/lib/access'
import { cn } from '@/lib/utils'
import { useAiSetupState } from '@/features/ai-messaging/onboarding/gate'
import { AI_HOME, AI_LOCKED_GROUP, AI_ONLY_GROUP, AI_WORKSPACE as AI_WORKSPACE_ACCESS, currentAiGroup, currentAiLink, inAiWorkspace, visibleAiNav } from './ai-nav'
import { linkMatches, MORE_PAGES, NAV, type NavCounts, type NavItem, visibleNav } from './nav-config'

export type ShellAction = NonNullable<NavItem['action']>

/**
 * Picks the one link that is current, across the whole menu: the longest
 * link matching the address (query included) wins; for pages without their
 * own link (an order, a product) the closest parent path is used. A page kept
 * out of the menu (a tab such as Cash Flow) gives `#` and its item's label:
 * that item lights up, none of its pages.
 */
function useCurrentLink(): string | null {
  const { pathname, search } = useLocation()
  return useMemo(() => {
    const links = NAV.flatMap((s) => s.items.flatMap((i) => [i.to, ...(i.children ?? []).flatMap((c) => [c.to, ...(c.sections ?? []).map((v) => v.to)])]))
      .filter((t): t is string => !!t)
    const exact = links.filter((to) => linkMatches(to, pathname, search)).sort((a, b) => b.length - a.length)[0]
    if (exact) return exact
    // Pages left out of the menu light up the section they belong to.
    const more = MORE_PAGES.filter((p) => linkMatches(p.to, pathname, search)).sort((a, b) => b.to.length - a.to.length)[0]
    if (more) return `#${more.parent}`
    const parent = links
      .filter((to) => !to.includes('?') && to !== '/admin' && pathname.startsWith(`${to}/`))
      .sort((a, b) => b.length - a.length)[0]
    return parent ?? null
  }, [pathname, search])
}

function Badge({ value, className }: { value?: number; className?: string }) {
  if (!value) return null
  return (
    <span className={cn('ml-auto min-w-5 rounded-[5px] bg-brand-soft px-1.5 text-center font-mono text-[11px] leading-[18px] font-medium text-brand tabular-nums', className)}>
      {value > 999 ? '999+' : value}
    </span>
  )
}

interface SidebarProps {
  counts: NavCounts
  collapsed: boolean
  onToggleCollapsed?: () => void
  onNavigate?: () => void
  onAction: (action: ShellAction) => void
  /** Desktop: an AI Messaging group's pages open in their own panel beside the menu (AiPagesPanel), not under its row. */
  pagesPanel?: boolean
}

/** A plain row (menu search results, Collapse menu): its own hover surface. */
const PLAIN_ROW = 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13.5px] text-sidebar-foreground/72 transition-[color,background-color] duration-150 hover:bg-sidebar-accent hover:text-sidebar-foreground [&_svg]:size-[17px] [&_svg]:shrink-0 [&_svg]:text-sidebar-muted'

/** A page under an item, and the page that is open. */
const PAGE_ROW = 'flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-sidebar-muted hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none'
const PAGE_HERE = 'bg-sidebar-active font-medium text-sidebar-foreground shadow-xs ring-1 ring-sidebar-border hover:bg-sidebar-active'

/** Pages under an item slide in one after another when it opens (headings too). */
const reveal = (expanded: boolean, index: number) => ({
  className: cn('transition-[color,background-color,transform,opacity] duration-300 motion-reduce:transition-none', expanded ? 'translate-y-0 opacity-100' : '-translate-y-1 opacity-0'),
  style: { transitionDelay: expanded ? `${Math.min(index, 8) * 25}ms` : '0ms' },
})

/**
 * The AI Messaging workspace's own menu: the dashboard, Unified Inbox, then five groups (AI Sales Agent, Sales Funnel,
 * Growth, My Team, Settings). A group's row opens its pages under it, as an item of the main menu does; one group is open at a time, to
 * start with the one the open page is in. A group with one page left for this person is a plain link to it. The first
 * row goes back to the main menu. Folded to icons, a group's icon opens its first page.
 */
function AiWorkspaceNav({ counts, collapsed, onToggleCollapsed, onNavigate, pagesPanel }: Pick<SidebarProps, 'counts' | 'collapsed' | 'onToggleCollapsed' | 'onNavigate' | 'pagesPanel'>) {
  const { can } = useAuth()
  const { pathname } = useLocation()
  // Before the AI is set up the menu is one row, Fullfilio AI (the turn-on page); the other pages come after the setup.
  // A business on an AI Messaging plan has no main menu: its setup pages are a group of this one (SQL 69).
  const { aiOnly } = useMyProducts()
  const setup = useAiSetupState()
  const groups = useMemo(() => {
    const store = aiOnly ? visibleAiNav(can, true).filter((g) => g.label === AI_ONLY_GROUP.label) : []
    return setup.locked ? [AI_LOCKED_GROUP, ...store] : setup.loading ? [] : visibleAiNav(can, aiOnly)
  }, [can, setup.locked, setup.loading, aiOnly])
  const current = setup.locked && !aiOnly ? AI_HOME : currentAiLink(pathname, aiOnly) ?? (setup.locked ? AI_HOME : null)
  const home = currentAiGroup(pathname, aiOnly)
  // What the person opened or closed by hand holds until they go to a page of another group.
  const [picked, setPicked] = useState<{ from: string | null; open: string | null } | null>(null)
  const openGroup = picked && picked.from === home ? picked.open : home
  const row = (active: boolean) => cn(
    'flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13.5px] transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&_svg]:size-[17px] [&_svg]:shrink-0',
    active ? 'font-medium text-sidebar-foreground [&_svg]:text-brand' : 'text-sidebar-foreground/72 group-hover/row:text-sidebar-foreground [&_svg]:text-sidebar-muted',
    collapsed && 'justify-center px-0 py-2',
  )
  const surface = (active: boolean) => cn('group/row relative flex items-center rounded-lg transition-[background-color,box-shadow] duration-150',
    active ? 'bg-sidebar-active ring-1 ring-sidebar-border' : 'hover:bg-sidebar-accent')
  return (
    <nav className={cn('grid gap-4 py-2 text-sm', collapsed ? 'px-2.5' : 'px-3')} aria-label="AI Messaging" data-testid="ai-workspace-nav">
      {aiOnly ? null : collapsed ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Link to="/admin" onClick={onNavigate} className={cn(PLAIN_ROW, 'justify-center px-0 py-2')} aria-label="Back to the main menu"><ArrowLeft /></Link>
          </TooltipTrigger>
          <TooltipContent side="right">Main menu</TooltipContent>
        </Tooltip>
      ) : (
        <Link to="/admin" onClick={onNavigate} className={cn(PLAIN_ROW, 'border border-sidebar-border')}>
          <ArrowLeft />
          <span className="flex-1">Main menu</span>
        </Link>
      )}
      <div className="grid gap-0.5">
        {!collapsed && <p className="px-2.5 pb-1 text-[11px] font-medium text-sidebar-muted">AI Messaging</p>}
        {groups.map((group) => {
          const inside = group.items.some((i) => i.to === current)
          // One page (the dashboard, or the only page of a group this person may open): a link, nothing to open. On a
          // computer every group is a link too: its pages are listed in the panel beside the menu (like LazyChat's).
          if (group.items.length === 1 || collapsed || pagesPanel) {
            const item = group.items.find((i) => i.to === current) ?? group.items[0]
            const label = group.items.length === 1 ? item.label : group.label
            const badge = group.items.length === 1 ? item.badge?.(counts) : undefined
            const link = (
              <Link to={item.to} onClick={onNavigate} className={row(inside)} aria-current={inside && group.items.length === 1 ? 'page' : undefined} aria-label={collapsed ? label : undefined}>
                {group.items.length === 1 ? item.icon : group.icon}
                {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
                {!collapsed && <Badge value={badge} />}
                {collapsed && badge ? <span className="absolute top-1 right-1 size-1.5 rounded-full bg-brand" /> : null}
              </Link>
            )
            return (
              <div key={group.label} className={surface(inside)}>
                {collapsed ? (
                  <Tooltip>
                    <TooltipTrigger asChild>{link}</TooltipTrigger>
                    <TooltipContent side="right">{label}</TooltipContent>
                  </Tooltip>
                ) : link}
              </div>
            )
          }
          const expanded = openGroup === group.label
          return (
            <div key={group.label} data-testid="ai-nav-group">
              <div className={surface(inside)}>
                <button type="button" className={row(inside)} aria-expanded={expanded}
                  onClick={() => setPicked({ from: home, open: expanded ? null : group.label })}>
                  {group.icon}
                  <span className="min-w-0 flex-1 truncate">{group.label}</span>
                  <ChevronDown className={cn('!size-3.5 !text-sidebar-muted transition-transform duration-200 ease-out', expanded && 'rotate-180')} />
                </button>
              </div>
              {/* Height animates with grid rows 0fr → 1fr; links are inert while closed. */}
              <div className={cn('grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none',
                expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')} inert={!expanded}>
                <div className="overflow-hidden">
                  <div className="my-1 ml-[19px] grid gap-px border-l border-sidebar-border pl-2.5">
                    {group.items.map((item, i) => {
                      const step = reveal(expanded, i)
                      const here = item.to === current
                      return (
                        <Link key={item.to} to={item.to} onClick={onNavigate} aria-current={here ? 'page' : undefined} style={step.style}
                          className={cn(step.className, PAGE_ROW, here && PAGE_HERE)}>
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        </Link>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
        {setup.locked && !collapsed && (
          <p className="px-2.5 pt-2 text-xs leading-relaxed text-sidebar-muted" data-testid="ai-nav-locked">Inbox, Trainer, Controls and the other pages show here once the AI is set up.</p>
        )}
      </div>
      {onToggleCollapsed && (
        <button type="button" onClick={onToggleCollapsed} className={cn(PLAIN_ROW, collapsed && 'justify-center px-0 py-2', 'mt-1')} aria-label={collapsed ? 'Expand the menu' : 'Collapse the menu'}>
          {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          {!collapsed && <span className="flex-1">Collapse menu</span>}
          {!collapsed && <kbd className="text-[10px] text-sidebar-muted/70">Ctrl B</kbd>}
        </button>
      )}
    </nav>
  )
}

const PANEL_KEY = 'ai-pages-panel-hidden'
const readHidden = () => { try { return localStorage.getItem(PANEL_KEY) === '1' } catch { return false } }

interface PanelPage { label: string; to: string; icon?: ReactNode; badge?: number; soon?: boolean }

/**
 * A menu item's pages in a panel of their own beside the menu, on a computer (11 Dec 2026, at the owner's word, from
 * LazyChat's Conversation menu): AI Messaging's groups, and the main menu's items marked `panel` (Marketing Messages,
 * Settings). Only while one of their pages is open, and only for two pages or more. The panel folds to a thin strip
 * (remembered on this device) and slides in when another item opens.
 */
export function MenuPagesPanel({ counts }: { counts: NavCounts }) {
  const { can } = useAuth()
  const { pathname } = useLocation()
  const { isOff } = useMerchantFeatures()
  const { own } = useWebsiteMode()
  const mainCurrent = useCurrentLink()
  const [hidden, setHidden] = useState(readHidden)
  const { aiOnly } = useMyProducts()
  const ai = inAiWorkspace(pathname) || aiOnly
  const setup = useAiSetupState(ai)
  const current = ai ? currentAiLink(pathname, aiOnly) : mainCurrent
  const panel = useMemo((): { title: string; pages: PanelPage[] } | null => {
    if (ai) {
      if (setup.loading || (setup.locked && !aiOnly)) return null
      const group = visibleAiNav(can, aiOnly).find((g) => g.items.some((i) => i.to === current) && (!setup.locked || g.label === AI_ONLY_GROUP.label))
      return group ? { title: group.label, pages: group.items.map((i) => ({ label: i.label, to: i.to, icon: i.icon, badge: i.badge?.(counts) })) } : null
    }
    for (const section of visibleNav(can, own)) for (const item of section.items) {
      if (!item.panel) continue
      const pages = (item.children ?? []).filter((c) => !c.when || c.when(counts))
      if (current === `#${item.label}` || pages.some((c) => c.to === current)) {
        return { title: item.label, pages: pages.map((c) => ({ label: c.label, to: c.to, icon: c.icon, badge: c.badge?.(counts), soon: !!c.feature && isOff(c.feature) })) }
      }
    }
    return null
  }, [ai, aiOnly, can, own, current, counts, isOff, setup.locked, setup.loading])
  if (!panel || panel.pages.length < 2) return null
  const toggle = () => setHidden((h) => { try { localStorage.setItem(PANEL_KEY, h ? '0' : '1') } catch { /* storage off */ } return !h })
  if (hidden) {
    return (
      <div className="no-print sticky top-0 hidden h-dvh w-11 shrink-0 flex-col items-center border-l border-sidebar-border bg-sidebar pt-4 lg:flex">
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" onClick={toggle} aria-label={`Show the ${panel.title} pages`}
              className="grid size-8 place-items-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground [&_svg]:size-4">
              <PanelLeftOpen />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">{panel.title}</TooltipContent>
        </Tooltip>
      </div>
    )
  }
  return (
    <nav aria-label={panel.title} data-testid="ai-pages-panel"
      className="no-print sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-l border-sidebar-border bg-sidebar lg:flex">
      {/* Opening another item slides its pages in (keyed by the item). */}
      <div key={panel.title} className="flex min-h-0 flex-1 flex-col animate-in fade-in-0 slide-in-from-left-1 duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:animate-none">
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
        <h2 className="truncate text-[15px] font-medium text-sidebar-foreground">{panel.title}</h2>
        <button type="button" onClick={toggle} aria-label={`Hide the ${panel.title} pages`}
          className="grid size-7 shrink-0 place-items-center rounded-md text-sidebar-muted transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground [&_svg]:size-4">
          <PanelLeftClose />
        </button>
      </div>
      <div className="grid gap-0.5 overflow-y-auto px-3 pb-4">
        {panel.pages.map((page) => {
          const here = page.to === current
          return (
            <Link key={page.to} to={page.to} aria-current={here ? 'page' : undefined}
              className={cn('flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[13.5px] transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&_svg]:size-4 [&_svg]:shrink-0',
                here ? 'bg-sidebar-active font-medium text-sidebar-foreground shadow-xs ring-1 ring-sidebar-border [&_svg]:text-brand'
                  : 'text-sidebar-foreground/72 hover:bg-sidebar-accent hover:text-sidebar-foreground [&_svg]:text-sidebar-muted')}>
              {page.icon}
              <span className="min-w-0 flex-1 truncate">{page.label}</span>
              {page.soon ? <span className="ml-auto text-[11px] text-sidebar-muted/80">Soon</span> : <Badge value={page.badge} />}
            </Link>
          )
        })}
      </div>
      </div>
    </nav>
  )
}

export function SidebarNav(props: SidebarProps) {
  const { pathname } = useLocation()
  const { aiOnly } = useMyProducts()
  return inAiWorkspace(pathname) || aiOnly ? <AiWorkspaceNav {...props} /> : <MainNav {...props} />
}

function MainNav({ counts, collapsed, onToggleCollapsed, onNavigate, onAction, pagesPanel }: SidebarProps) {
  const { can } = useAuth()
  const { isOff } = useMerchantFeatures()
  // Theme and SEO only matter while customers buy on the website built here.
  const { own } = useWebsiteMode()
  const current = useCurrentLink()
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [filter, setFilter] = useState('')

  const sections = useMemo(() => visibleNav(can, own).map((sec) => ({ ...sec, items: sec.items.filter((i) => !i.when || i.when(counts)) }))
    .filter((sec) => sec.items.length), [can, own, counts])

  // Menu search: a flat list of every page whose name matches.
  const term = filter.trim().toLowerCase()
  const results = term
    ? sections.flatMap((s) => s.items.flatMap((item) => [
      ...(item.label.toLowerCase().includes(term) ? [{ label: item.label, to: item.to, action: item.action, parent: s.label }] : []),
      ...(item.children ?? []).filter((c) => (!c.when || c.when(counts)) && c.label.toLowerCase().includes(term)).map((c) => ({ label: c.label, to: c.to, action: undefined, parent: item.label })),
    ])).concat(MORE_PAGES.filter((p) => hasAccess(can, p.permission) && p.label.toLowerCase().includes(term))
      .map((p) => ({ label: p.label, to: p.to, action: undefined, parent: p.parent })))
      .concat(visibleAiNav(can).flatMap((g) => g.items).filter((i) => hasAccess(can, AI_WORKSPACE_ACCESS) && i.label.toLowerCase().includes(term))
        .map((i) => ({ label: i.label, to: i.to, action: undefined, parent: 'AI Messaging' })))
    : []

  return (
    <nav className={cn('grid gap-5 py-2 text-sm', collapsed ? 'px-2.5' : 'px-3')} aria-label="Admin">
      {!collapsed && (
        <div className="relative px-0.5">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-sidebar-muted" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setFilter('') }}
            placeholder="Find in menu"
            aria-label="Find a page in the menu"
            className="h-8 w-full rounded-lg border border-sidebar-border bg-sidebar-active/60 pr-7 pl-8 text-[13px] text-sidebar-foreground placeholder:text-sidebar-muted focus:border-ring focus:bg-sidebar-active focus:outline-none"
          />
          {filter && (
            <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 text-sidebar-muted hover:text-sidebar-foreground" onClick={() => setFilter('')} aria-label="Clear">
              <X className="size-3.5" />
            </button>
          )}
        </div>
      )}

      {term ? (
        <div className="grid gap-0.5">
          {results.length === 0 && <p className="px-3 py-2 text-[13px] text-sidebar-muted">No page called “{filter}”</p>}
          {results.map((r) => r.to ? (
            <Link key={`${r.parent}-${r.label}`} to={r.to} onClick={() => { setFilter(''); onNavigate?.() }} className={PLAIN_ROW}>
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              {r.parent && <span className="truncate text-[11px] text-sidebar-muted/70">{r.parent}</span>}
            </Link>
          ) : (
            <button key={r.label} type="button" onClick={() => { setFilter(''); if (r.action) onAction(r.action) }} className={PLAIN_ROW}>{r.label}</button>
          ))}
        </div>
      ) : sections.map((section, i) => (
        <div key={section.label ?? i} className="grid gap-0.5">
          {/* A heading names the section; the last one (Settings, Support) sits under a hairline instead, and the folded rail shows hairlines only. */}
          {i > 0 && (collapsed || section.divider) && <div className={cn('border-t border-sidebar-border', collapsed ? 'mx-2 mb-1' : 'mx-2.5 -mt-1.5 mb-2')} />}
          {section.label && !section.divider && !collapsed && <p className="px-2.5 pb-1 text-[11px] font-medium text-sidebar-muted">{section.label}</p>}
          {section.items.map((item) => {
            const all = (item.children ?? []).filter((c) => !c.when || c.when(counts))
            // On a computer an item marked `panel` lists its pages in the panel beside the menu (MenuPagesPanel), not under its row.
            const pages = pagesPanel && item.panel ? [] : all
            const childActive = all.some((c) => c.to === current || c.sections?.some((v) => v.to === current))
            const inSection = current === `#${item.label}`
            const active = item.to === current || childActive || inSection
            const expanded = !collapsed && pages.length > 0 && (open[item.label] ?? (childActive || inSection))
            const badge = item.badge?.(counts)
            const linkClass = cn(
              'flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13.5px] transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&_svg]:size-[17px] [&_svg]:shrink-0',
              active ? 'font-medium text-sidebar-foreground [&_svg]:text-brand' : 'text-sidebar-foreground/72 group-hover/row:text-sidebar-foreground [&_svg]:text-sidebar-muted',
              collapsed && 'justify-center px-0 py-2',
            )
            const inner = (
              <>
                {item.icon}
                {!collapsed && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
                {!collapsed && <Badge value={badge} />}
                {collapsed && badge ? <span className="absolute top-1 right-1 size-1.5 rounded-full bg-brand" /> : null}
              </>
            )
            // An item whose own page is still "Soon" for this business (SMS) opens its first page that is not.
            const soon = (c: { feature?: string }) => !!c.feature && isOff(c.feature)
            const to = item.to && all.some((c) => c.to === item.to && soon(c)) ? all.find((c) => !soon(c))?.to ?? item.to : item.to
            const control = to ? (
              <Link to={to} onClick={() => { if (pages.length) setOpen((o) => ({ ...o, [item.label]: true })); onNavigate?.() }}
                className={linkClass} aria-current={item.to === current ? 'page' : undefined}>{inner}</Link>
            ) : (
              <button type="button" onClick={() => onAction(item.action!)} className={linkClass}>{inner}</button>
            )
            return (
              <div key={item.label}>
                {/* One surface per row: hover and the selected step take in the arrow that opens the item's pages. */}
                <div className={cn('group/row relative flex items-center rounded-lg transition-[background-color,box-shadow] duration-150',
                  active ? 'bg-sidebar-active ring-1 ring-sidebar-border' : 'hover:bg-sidebar-accent')}>
                  {collapsed ? (
                    <Tooltip>
                      <TooltipTrigger asChild>{control}</TooltipTrigger>
                      <TooltipContent side="right">{item.label}{badge ? ` · ${badge}` : ''}{item.shortcut ? ` (${item.shortcut})` : ''}</TooltipContent>
                    </Tooltip>
                  ) : control}
                  {!collapsed && pages.length > 0 && (
                    <button type="button"
                      className={cn('mr-1 grid size-6 shrink-0 place-items-center rounded-md transition-colors hover:bg-sidebar-border/70 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
                        expanded || active ? 'text-sidebar-muted' : 'text-sidebar-muted/55 group-hover/row:text-sidebar-muted')}
                      aria-label={`${expanded ? 'Collapse' : 'Expand'} ${item.label}`} aria-expanded={expanded}
                      onClick={() => setOpen((o) => ({ ...o, [item.label]: !expanded }))}>
                      <ChevronDown className={cn('size-3.5 transition-transform duration-200 ease-out', expanded && 'rotate-180')} />
                    </button>
                  )}
                </div>
                {!collapsed && pages.length > 0 && (
                  // Height animates with grid rows 0fr → 1fr; links are inert while closed.
                  <div className={cn('grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none',
                    expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')} inert={!expanded}>
                    <div className="overflow-hidden">
                      <div className="my-1 ml-[19px] grid gap-px border-l border-sidebar-border pl-2.5">
                        {pages.map((child, ci) => {
                          const step = reveal(expanded, ci)
                          // Pages that came from a merged menu sit under a small heading, when one is given.
                          const heading = child.group && child.group !== pages[ci - 1]?.group
                          // Parts of a page listed under it, while they apply.
                          // The page's own link opens the first one, so that one lights up then.
                          const views = (child.sections ?? []).filter((v) => !v.when || v.when(counts))
                          const viewIndex = views.findIndex((v) => v.to === current)
                          const onView = viewIndex >= 0 ? viewIndex : views.length && child.to === current ? 0 : -1
                          const here = !views.length && (child.to === current || !!child.sections?.some((v) => v.to === current))
                          return (
                            <Fragment key={child.to}>
                              {heading && (
                                <p style={step.style} className={cn(step.className, 'px-2 pb-1 text-[11px] font-medium text-sidebar-muted/75', ci > 0 && 'pt-2.5')}>{child.group}</p>
                              )}
                              <Link to={child.to} onClick={onNavigate} aria-current={here ? 'page' : undefined} style={step.style}
                                className={cn(step.className, PAGE_ROW, here && PAGE_HERE, onView >= 0 && 'font-medium text-sidebar-foreground')}>
                                <span className="min-w-0 flex-1 truncate">{child.label}</span>
                                {child.feature && isOff(child.feature)
                                  ? <span className="ml-auto text-[11px] text-sidebar-muted/80">Soon</span>
                                  : !views.length && <Badge value={child.badge?.(counts)} className="bg-sidebar-accent text-sidebar-muted" />}
                              </Link>
                              {views.length > 0 && (
                                <div style={step.style} className={cn(step.className, 'mb-0.5 ml-2 grid gap-px border-l border-sidebar-border pl-2')}>
                                  {views.map((v, vi) => (
                                    <Link key={v.to} to={v.to} onClick={onNavigate} aria-current={vi === onView ? 'page' : undefined}
                                      className={cn(PAGE_ROW, '[&_svg]:size-3.5 [&_svg]:shrink-0', vi === onView ? cn(PAGE_HERE, '[&_svg]:text-brand') : '[&_svg]:text-sidebar-muted')}>
                                      {v.icon}
                                      <span className="min-w-0 flex-1 truncate">{v.label}</span>
                                      <Badge value={v.badge?.(counts)} className="bg-sidebar-accent text-sidebar-muted" />
                                    </Link>
                                  ))}
                                </div>
                              )}
                            </Fragment>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ))}

      {onToggleCollapsed && (
        <button type="button" onClick={onToggleCollapsed} className={cn(PLAIN_ROW, collapsed && 'justify-center px-0 py-2', 'mt-1')} aria-label={collapsed ? 'Expand the menu' : 'Collapse the menu'}>
          {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          {!collapsed && <span className="flex-1">Collapse menu</span>}
          {!collapsed && <kbd className="text-[10px] text-sidebar-muted/70">Ctrl B</kbd>}
        </button>
      )}
    </nav>
  )
}
