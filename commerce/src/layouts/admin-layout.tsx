import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell, ClipboardCheck, Globe, Inbox, LogOut, Menu, Monitor, MonitorSmartphone, Moon, Plus, RefreshCw, ScanBarcode, Search, ShieldAlert, Sun,
} from 'lucide-react'
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, Outlet, useLocation, useMatches, useNavigate, useNavigation } from 'react-router'
import { prefetchPage } from '@/routes/router'
import { toast } from '@/lib/toast'
import { BrandLoader, Logo, LogoMark } from '@/components/brand/logo'
import { AccountMenu, ClerkAccountMenu } from '@/layouts/account-menu'
import { clearArriving } from '@/features/auth/sign-out-mark'
import { loaderHandoff, useLoaderLabel } from '@/features/auth/signing-in'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { PhoneProvider } from '@/features/voicedrive/phone-context'
import { CodWalletButton } from '@/features/finance/cod-wallet'
import { aiOnlyPage, useMyProducts } from '@/features/billing/use-products'
import { PhoneWidget } from '@/features/voicedrive/phone-widget'
import { WorkdayLayer, WorkGate } from '@/features/hr/workday'
import { approvals as ownApprovals, ownDeliverySettings } from '@/services/own-delivery'
import { useMerchantFeatures } from '@/features/billing/use-features'
import { useAuth } from '@/features/auth/auth-context'
import { AccountRestricted, ReadOnlyBanner, RenewalBanner } from '@/features/billing/account-restricted'
import { SupportViewBanner } from '@/features/support/support-view-banner'
import { CommandPalette } from '@/features/shell/command-palette'
import { GO_SHORTCUTS, type NavCounts } from '@/features/shell/nav-config'
import { MenuPagesPanel, type ShellAction, SidebarNav } from '@/features/shell/sidebar'
import { ContactDialog, HelpDialog, ReportIssueDialog } from '@/features/shell/support-dialogs'
import { AnnouncementBanner, AnnouncementsButton } from '@/features/shell/platform-announcements'
import { MajorUpdateNotice } from '@/features/shell/major-update-notice'
import { AppOnboarding, InstallAppDialog } from '@/features/shell/install-app'
import { chingForOrders, orderSoundOn, unlockOrderSound } from '@/lib/order-sound'
import { PageSkeleton } from '@/features/shell/page-skeletons'
import { useSkeletonHandoff } from '@/lib/skeleton-handoff'
import { useDelayed } from '@/lib/use-delayed'
import { WhatsNew } from '@/features/shell/whats-new'
import { type AdminTheme, setAdminTheme, useAdminTheme, useAdminThemePreference } from '@/hooks/use-admin-theme'
import { useStoreConfig } from '@/hooks/use-store-config'
import { type Access, hasAccess } from '@/lib/access'
import { deviceLabel } from '@/lib/device'
import { batcher, refresher } from '@/lib/batch'
import { usePresence } from '@/lib/presence'
import { formatMoney, initials } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { ordersNow, queueCounts, statusCounts } from '@/services/orders'
import { aiInboxCounts } from '@/services/ai-assistant'
import { inboxUnread } from '@/services/inbox'
import { platformMe } from '@/services/platform'
import { useNoAutoKeyboard } from '@/hooks/use-no-auto-keyboard'
import { unlockSuperAdmin } from '@/lib/super-admin-gate'
import { AccessCheckFailed, NoAccessYet } from '@/features/auth/no-access'
import { setPageTitle } from '@/lib/page-title'
import { usePackingFeatures } from '@/features/warehouse/packing-features'

const COLLAPSED_KEY = 'admin-sidebar-collapsed'

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

/** Live counts for the menu badges. */
function useNavCounts(enabled: boolean, canFraud: boolean, canInbox: boolean, canOwnDelivery: boolean, canDispatch: boolean): NavCounts {
  const queue = useQuery({ queryKey: ['orders', 'queue-counts'], queryFn: queueCounts, enabled, staleTime: 30_000, refetchInterval: 120_000 })
  const status = useQuery({ queryKey: ['orders', 'status-counts'], queryFn: statusCounts, enabled: enabled && canFraud, staleTime: 30_000, refetchInterval: 120_000 })
  const inbox = useQuery({ queryKey: ['inbox-unread'], queryFn: inboxUnread, enabled: canInbox, staleTime: 20_000, refetchInterval: 30_000 })
  // Whether the AI assistant is on (Messaging then lists Unified Inbox, its lists) and what waits for a person.
  const ai = useQuery({ queryKey: ['ai-inbox-counts'], queryFn: aiInboxCounts, enabled: canInbox, staleTime: 20_000, refetchInterval: 30_000 })
  // Own Delivery: the menu item shows while the business has it on; dispatch staff see the requests waiting.
  // Asked only once the platform has the feature on for this business, so nothing new is called while it is off.
  const features = useMerchantFeatures()
  const own = useQuery({ queryKey: ['own-delivery', 'settings'], queryFn: ownDeliverySettings, enabled: canOwnDelivery && features.isOn('own_delivery'), staleTime: 60_000 })
  const ownActive = !!own.data?.active
  const waiting = useQuery({ queryKey: ['own-delivery', 'approvals', 'PENDING'], queryFn: () => ownApprovals('PENDING'), enabled: ownActive && canDispatch, refetchInterval: 30_000 })
  // Settings → Packing: Packing and Warehouse Map leave the menu while switched off.
  const packing = usePackingFeatures()
  return {
    queue: queue.data, status: status.data, inbox: inbox.data, ai: ai.data,
    ownDelivery: own.data ? { active: ownActive, approvals: waiting.data?.pending ?? 0 } : null,
    packing: { packing: packing.packing, warehouse: packing.warehouse },
  }
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

/** Ctrl/Cmd+K search, Ctrl/Cmd+B menu, ? help, and "G then a letter" to jump. */
function useShortcuts(handlers: { search: () => void; toggleMenu: () => void; help: () => void }, can: (p: string) => boolean) {
  const navigate = useNavigate()
  const pendingG = useRef(0)
  const ref = useRef(handlers)
  ref.current = handlers
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current.search(); return }
      if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); ref.current.toggleMenu(); return }
      if (mod || e.altKey || isTyping(e.target)) return
      if (e.key === '?') { e.preventDefault(); ref.current.help(); return }
      const key = e.key.toLowerCase()
      if (key === 'g') { pendingG.current = Date.now(); return }
      if (Date.now() - pendingG.current < 1200 && GO_SHORTCUTS[key]) {
        pendingG.current = 0
        const target = GO_SHORTCUTS[key]
        if (!target.permission || can(target.permission)) { e.preventDefault(); navigate(target.to) }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, can])
}

const THEMES: Array<{ value: AdminTheme; label: string; icon: typeof Sun }> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

/** New storefront orders appear as they arrive (Supabase Realtime). A burst (a store import, a
 *  bulk approval, a courier sync) becomes one toast and one refetch instead of one per order, and
 *  one "ka-ching". Neither for the orders this person made. */
function useNewOrderAlerts(enabled: boolean, me: string | undefined, sound: boolean) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [unseen, setUnseen] = useState(0)
  useEffect(() => {
    if (!enabled) return
    type NewOrder = { id: string; order_number: string; customer_name: string; total_amount: number; created_by?: string | null }
    // An order is saved first and its items and total right after, in the same save, so the new row
    // still reads ৳0 (every Shopify order showed ৳0). The popup reads each order as it stands now.
    const current = async (arrived: NewOrder[]) => {
      const now = new Map<string, NewOrder>()
      try {
        for (const o of await ordersNow(arrived.map((a) => a.id))) now.set(o.id, o)
      } catch {
        // Offline for a moment: the order without its money (see `complete`).
      }
      return { orders: arrived.map((o) => now.get(o.id) ?? o), complete: now.size === arrived.length }
    }
    // One popup for a run of new orders: orders that keep arriving (an import, a burst) update the same popup
    // for 20 seconds instead of adding one each. An order this person made shows no popup at all: the page they
    // made it on already said so (4 Dec 2026).
    let run: { orders: NewOrder[]; complete: boolean; at: number } = { orders: [], complete: true, at: 0 }
    const arrivals = batcher<NewOrder>((arrived) => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      const others = arrived.filter((o) => !me || o.created_by !== me)
      if (!others.length) return
      setUnseen((n) => n + others.length)
      if (sound) void chingForOrders(others.map((o) => o.id))
      void current(others).then(({ orders, complete }) => {
        if (Date.now() - run.at > 20_000) run = { orders: [], complete: true, at: 0 }
        run = { orders: [...run.orders, ...orders], complete: run.complete && complete, at: Date.now() }
        const list = run.orders
        if (list.length === 1) {
          const [order] = list
          toast.success(`New order ${order.order_number}`, {
            id: 'new-orders',
            description: run.complete ? `${order.customer_name} · ${formatMoney(order.total_amount)}` : order.customer_name,
            action: { label: 'Open', onClick: () => navigate(`/admin/orders/${order.id}`) },
          })
        } else {
          const total = run.complete ? ` · ${formatMoney(list.reduce((s, o) => s + Number(o.total_amount || 0), 0))}` : ''
          toast.success(`${list.length} new orders`, {
            id: 'new-orders',
            description: `${list.slice(-3).reverse().map((o) => o.order_number).join(', ')}${list.length > 3 ? ' and more' : ''}${total}`,
            action: { label: 'Open', onClick: () => navigate('/admin/orders') },
          })
        }
      })
    }, 1500)
    // Order updates (courier syncs change hundreds of them, one by one): every order list and count re-read at most
    // once every 15 seconds, and not at all while the tab is hidden (error #16103).
    const changes = refresher(() => { void queryClient.invalidateQueries({ queryKey: ['orders'] }) })
    const channel = supabase
      .channel('admin-new-orders')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, (payload) => arrivals.push(payload.new as NewOrder))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders' }, () => changes.push())
      .subscribe()
    return () => {
      arrivals.cancel()
      changes.cancel()
      void supabase.removeChannel(channel)
    }
  }, [enabled, me, sound, navigate, queryClient])
  return { unseen, reset: () => setUnseen(0) }
}

/**
 * The new-order sound on this page: any tap readies it (browsers allow sound only after one), and
 * the notification worker asks before it shows a notification, so it stays quiet once this page
 * has played the sound (public/push-sw.js).
 */
function useOrderSound(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const ready = () => { if (orderSoundOn()) unlockOrderSound() }
    const taps = ['click', 'touchend', 'pointerup', 'keydown'] as const
    for (const e of taps) window.addEventListener(e, ready, { passive: true })
    const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; orders?: unknown } | null
      if (data?.type !== 'fullfilio-new-orders' || !Array.isArray(data.orders)) return
      const reply = event.ports[0]
      void chingForOrders(data.orders.filter((id): id is string => typeof id === 'string'))
        .catch(() => false)
        .then((played) => reply?.postMessage({ played }))
    }
    if (sw) {
      sw.addEventListener('message', onMessage)
      sw.startMessages()
      // Devices that turned notifications on earlier pick up the latest worker.
      void sw.getRegistration('/admin/').then((reg) => reg?.update()).catch(() => undefined)
    }
    return () => {
      for (const e of taps) window.removeEventListener(e, ready)
      sw?.removeEventListener('message', onMessage)
    }
  }, [enabled])
}

/** Signs staff out after the inactivity time set in Settings → Advanced (0 = never). */
function useIdleSignOut(minutes: number, signOut: () => Promise<void>, signedInAt: string | null | undefined) {
  const navigate = useNavigate()
  useEffect(() => {
    if (!minutes || minutes <= 0) return
    const KEY = 'admin-last-activity'
    const mark = () => { try { localStorage.setItem(KEY, String(Date.now())) } catch { /* private mode */ } }
    const last = () => { try { return Number(localStorage.getItem(KEY)) || Date.now() } catch { return Date.now() } }
    const expire = () => void signOut().then(() => {
      toast.info('Signed out after inactivity', { description: 'Sign in again to continue.' })
      navigate('/admin/login')
    })
    // A tab closed and opened again later is still idle: the last activity on this device counts, unless
    // it came before this sign-in (a new sign-in starts the clock).
    const started = signedInAt ? Date.parse(signedInAt) : NaN
    const before = last()
    if ((Number.isNaN(started) || before > started) && Date.now() - before > minutes * 60_000) { expire(); return }
    mark()
    let lastMark = Date.now()
    // Activity in any tab counts; marks are throttled to once every 15 s.
    const onActivity = () => { if (Date.now() - lastMark > 15_000) { lastMark = Date.now(); mark() } }
    const events = ['pointerdown', 'keydown', 'scroll', 'visibilitychange'] as const
    for (const e of events) window.addEventListener(e, onActivity, { passive: true })
    const timer = window.setInterval(() => {
      if (Date.now() - last() > minutes * 60_000) expire()
    }, 30_000)
    return () => { for (const e of events) window.removeEventListener(e, onActivity); window.clearInterval(timer) }
  }, [minutes, signOut, navigate, signedInAt])
}

/** Shown instead of the admin while this browser waits for an admin to approve it. */
function DeviceGate({ status, email, onSignOut }: { status: string | null | undefined; email: string; onSignOut: () => void }) {
  const queryClient = useQueryClient()
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    const t = window.setInterval(() => void queryClient.invalidateQueries({ queryKey: ['my-access'] }), 20_000)
    return () => window.clearInterval(t)
  }, [queryClient])
  const blocked = status === 'REJECTED' || status === 'REVOKED'
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
      <LogoMark className="mb-4 size-10" />
      <span className="flex size-12 items-center justify-center rounded-xl border bg-card shadow-xs"><MonitorSmartphone className="size-6 text-muted-foreground" /></span>
      <h1 className="text-lg font-medium">{blocked ? 'This device is blocked' : 'Waiting for approval'}</h1>
      <p className="text-sm text-muted-foreground">
        {blocked
          ? 'An admin blocked this device for your account. Ask them to approve it again, or sign in from your approved device.'
          : <>You signed in as {email} on a new device (<span className="font-medium text-foreground">{deviceLabel()}</span>). An owner or admin needs to approve it in Settings → Device Approvals. This page opens by itself once approved.</>}
      </p>
      <div className="flex gap-2">
        <Button variant="outline" onClick={onSignOut}><LogOut /> Sign out</Button>
        <Button disabled={checking} onClick={() => { setChecking(true); void queryClient.invalidateQueries({ queryKey: ['my-access'] }).finally(() => setChecking(false)) }}>
          <RefreshCw className={cn(checking && 'animate-spin')} /> Check again
        </Button>
      </div>
    </div>
  )
}

function PermissionDenied() {
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <ShieldAlert className="mx-auto mb-3 size-8 text-muted-foreground" />
      <h2 className="font-medium">You don't have access to this page</h2>
      <p className="mt-1 text-sm text-muted-foreground">Ask an owner or admin to update your role if you need it.</p>
    </div>
  )
}

/**
 * Loads the code of admin pages before they are clicked: a link under the pointer or a finger (pointerover,
 * touchstart), and, once the app has been quiet for a moment, the menu's own pages one at a time. Code only; no data.
 */
function usePagePrefetch() {
  useEffect(() => {
    const hrefOf = (t: EventTarget | null) => {
      const a = (t as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.origin !== window.location.origin || !a.pathname.startsWith('/admin')) return null
      return a.pathname
    }
    const onHover = (e: Event) => { const h = hrefOf(e.target); if (h) prefetchPage(h) }
    document.addEventListener('pointerover', onHover, { passive: true })
    document.addEventListener('touchstart', onHover, { passive: true })
    // The menu's pages, slowly, when nothing else is happening (not on a data saver connection).
    const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    let stop = false
    const timer = saver ? undefined : setTimeout(() => {
      const hrefs = [...new Set([...document.querySelectorAll<HTMLAnchorElement>('nav a[href^="/admin"]')].map((a) => a.pathname))]
      const next = () => {
        if (stop || !hrefs.length) return
        prefetchPage(hrefs.shift()!)
        const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback
        if (idle) idle(() => setTimeout(next, 250)); else setTimeout(next, 400)
      }
      next()
    }, 3000)
    return () => {
      stop = true
      clearTimeout(timer)
      document.removeEventListener('pointerover', onHover)
      document.removeEventListener('touchstart', onHover)
    }
  }, [])
}

export default function AdminLayout() {
  const { session, loading, access, accessLoading, accessError, can, signOut, usesClerk, signingOut } = useAuth()
  const { data: config } = useStoreConfig()
  const location = useLocation()
  const navigate = useNavigate()
  // A menu click while the next page's code is still on its way shows that page's skeleton at once (after 120 ms, so a
  // page already loaded never flashes it), instead of the old page sitting there and then jumping (24 Dec 2026).
  const navigation = useNavigation()
  const pageLoading = useDelayed(navigation.state === 'loading' && !!navigation.location
    && navigation.location.pathname !== location.pathname, 120)
  // A page's skeleton and its content crossfade instead of the content cutting in (27 Dec 2026).
  const [mainArea, setMainArea] = useState<HTMLElement | null>(null)
  useSkeletonHandoff(mainArea)
  usePagePrefetch()
  const matches = useMatches()
  const fullHeight = location.pathname.replace(/\/+$/, '') === '/admin/inbox'
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [dialog, setDialog] = useState<ShellAction | null>(null)
  // Is this person on the platform team? platform_me answers for every employee, also before the authenticator code
  // (it then says mfa_required; is_platform_staff() says no until the code, SQL 68). The Super Admin reads the same
  // answer (same key), so it opens on it at once instead of a second loading screen (26 Dec 2026).
  const platformMember = useQuery({
    queryKey: ['platform-me', session?.user.id],
    enabled: Boolean(session),
    staleTime: 60_000,
    queryFn: platformMe,
    select: (me) => me != null,
  })
  const loaderLabel = useLoaderLabel('Loading your workspace…')
  // Order Management or AI Messaging (SQL 69): an AI Messaging business has no order lists, so no order alerts.
  const products = useMyProducts(Boolean(access))
  const aiOnly = products.aiOnly
  const hearsOrders = Boolean(access && can('orders.view') && !access.support_session && !aiOnly)
  const alerts = useNewOrderAlerts(Boolean(access && can('orders.view') && !aiOnly), session?.user.id, hearsOrders)
  useOrderSound(hearsOrders)
  const counts = useNavCounts(Boolean(access && can('orders.view')), Boolean(access && can('fraud.view')), Boolean(access && can('inbox.view')),
    Boolean(access && can('own_delivery.view')), Boolean(access && can('own_delivery.dispatch')))
  const theme = useAdminThemePreference()
  useAdminTheme()
  useIdleSignOut(access?.idle_logout_minutes ?? 0, signOut, session?.user?.last_sign_in_at)
  usePresence('admin', Boolean(session && access))

  const toggleCollapsed = useCallback(() => setCollapsed((c) => {
    try { localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1') } catch { /* private mode */ }
    return !c
  }), [])
  useShortcuts({ search: () => setDialog('search'), toggleMenu: toggleCollapsed, help: () => setDialog('help') }, can)
  useNoAutoKeyboard()

  // Until the store name loads, the title remembered from the last visit stays (no "Store" flash).
  useEffect(() => {
    if (config?.store.name) setPageTitle('admin', `${config.store.name} · Fullfilio`)
  }, [config?.store.name])

  // The dashboard is on screen: a sign-in that brought this tab here is over.
  const shown = !signingOut && Boolean(session && access) && !loading && !accessLoading
  useEffect(() => { if (shown) clearArriving() }, [shown])

  if (signingOut) return <BrandLoader label="Signing out…" />
  if (loading || accessLoading || (!access && platformMember.isLoading)) return <BrandLoader label={loaderLabel} />
  if (!session) return <Navigate to={`/admin/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  // Platform team members without a business of their own work in the Super Admin panel.
  // Platform staff without a business: confirmed by the database, so their device may open the panel.
  // The same loading screen carries on there, up to the authenticator (never a second one with other words).
  if (!access && platformMember.data) { unlockSuperAdmin(); return <><BrandLoader label={loaderLabel} /><Navigate to="/super-admin" replace state={loaderHandoff(loaderLabel)} /></> }
  // Signed in but not on a team (not added yet, or switched off), or the check itself failed: never a dead end.
  // The access is checked again by itself (auth-context), so someone just given access goes on without reloading.
  if (!access) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6">
        <LogoMark className="mb-4 size-10" />
        {accessError ? <AccessCheckFailed error={accessError} /> : <NoAccessYet />}
      </div>
    )
  }

  // A Delivery man (only the rider app) works in /rider: the dashboard address takes them there, and any other admin
  // page says it is not for them, with no admin menu around it.
  if (access.role !== 'OWNER' && access.permissions.length > 0 && access.permissions.every((p) => p === 'rider.app')) {
    if (location.pathname.replace(/\/+$/, '') === '/admin') return <Navigate to="/rider/" replace />
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center p-6">
        <PermissionDenied />
        <Button asChild variant="outline" size="sm"><Link to="/rider/">Open the rider app</Link></Button>
      </div>
    )
  }

  if (access.device_blocked) {
    return <DeviceGate status={access.device?.status} email={access.email} onSignOut={() => void signOut().then(() => navigate('/admin/login'))} />
  }

  if (access.access_mode === 'BLOCKED') {
    return <AccountRestricted email={access.email} onSignOut={() => void signOut().then(() => navigate('/admin/login'))} />
  }

  const required = [...matches].reverse().map((m) => (m.handle as { permission?: Access } | undefined)?.permission).find(Boolean)
  const allowed = hasAccess(can, required)
  const onAction = (action: ShellAction) => { setMobileOpen(false); setDialog(action) }
  const ThemeIcon = THEMES.find((t) => t.value === theme)?.icon ?? Moon

  const sidebar = (rail: boolean, desktop = false) => (
    <div className="flex h-full flex-col text-sidebar-foreground">
      <div className={cn('flex h-16 shrink-0 items-center', rail ? 'justify-center px-2' : 'px-4')}>
        <Link to="/admin" onClick={() => setMobileOpen(false)} aria-label="Fullfilio — dashboard" className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none">
          {rail ? <LogoMark /> : <Logo />}
        </Link>
      </div>
      {!rail && (
        <div className="px-3 pb-1">
          <div className="flex items-center gap-2.5 rounded-xl border border-sidebar-border bg-sidebar-active px-2.5 py-2 shadow-xs">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-[11px] font-medium text-foreground">{initials(config?.store.name ?? 'S')}</span>
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-[13px] font-medium">{config?.store.name ?? 'Store'}</span>
              <span className="block truncate text-[11px] text-sidebar-muted">{access.role_name}</span>
            </span>
          </div>
        </div>
      )}
      <div className="flex-1 overflow-y-auto pb-4">
        <SidebarNav counts={counts} collapsed={rail} onAction={onAction} pagesPanel={desktop}
          onToggleCollapsed={mobileOpen ? undefined : toggleCollapsed} onNavigate={() => setMobileOpen(false)} />
      </div>
    </div>
  )

  return (
    <PhoneProvider>
    <div className="flex min-h-dvh bg-shell" style={{ '--shell-menu': collapsed ? '4.25rem' : '16rem' } as CSSProperties}>
      <aside className={cn('no-print sticky top-0 hidden h-dvh shrink-0 flex-col bg-sidebar transition-[width] duration-200 ease-out lg:flex',
        collapsed ? 'w-[4.25rem]' : 'w-64')}>
        {sidebar(collapsed, true)}
      </aside>
      <MenuPagesPanel counts={counts} />
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 max-w-[85vw] gap-0 border-0 bg-sidebar p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          {sidebar(false)}
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col lg:py-2 lg:pr-2">
        {/* Keeps the panel's top edge in place while the page scrolls under it. */}
        {!access.support_session && <div aria-hidden className="no-print fixed inset-x-0 top-0 z-30 hidden h-2 bg-shell lg:block" />}
        <div className="flex min-h-dvh min-w-0 flex-1 flex-col bg-background lg:min-h-[calc(100dvh-1rem)] lg:rounded-md lg:border lg:shadow-xs print:border-0 print:shadow-none">
        {access.support_session && <SupportViewBanner access={access} />}
        <header className={cn('no-print sticky z-30 flex h-14 items-center gap-1 border-b bg-background/85 px-2 backdrop-blur-md sm:gap-1.5 sm:px-4 lg:rounded-t-md',
          access.support_session ? 'top-10' : 'top-0 lg:top-2')}>
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu /></Button>
          <Button variant="ghost" size="sm" className="text-muted-foreground lg:hidden" onClick={() => setDialog('search')} aria-label="Quick search (Ctrl K)">
            <Search /> <span className="hidden sm:inline">Search</span>
          </Button>
          {/* From the width of a laptop; on tablets the shortcuts ran past the screen edge (the menu and Search cover them). */}
          {aiOnly ? (
            <nav className="hidden items-center gap-0.5 lg:flex [&_[data-slot=button]]:text-foreground/75 [&_[data-slot=button]:hover]:text-foreground" aria-label="Shortcuts">
              <Button variant="ghost" size="sm" asChild><Link to="/admin/ai/inbox"><Inbox /> Unified Inbox</Link></Button>
            </nav>
          ) : (
          <nav className="hidden items-center gap-0.5 lg:flex [&_[data-slot=button]]:text-foreground/75 [&_[data-slot=button]:hover]:text-foreground" aria-label="Shortcuts">
            {can('orders.view') && <Button variant="ghost" size="sm" asChild><Link to="/admin/search"><Search /> Search</Link></Button>}
            {can('orders.create') && <Button variant="ghost" size="sm" asChild><Link to="/admin/orders/new"><Plus /> New Order</Link></Button>}
            {can('orders.view') && <Button variant="ghost" size="sm" asChild><Link to="/admin/orders/web"><Globe /> Web Order List</Link></Button>}
            {can('orders.view') && <Button variant="ghost" size="sm" asChild><Link to="/admin/orders/approved"><ClipboardCheck /> Order List</Link></Button>}
            {can('orders.fulfill') && <Button variant="ghost" size="sm" asChild className="hidden xl:inline-flex"><Link to="/admin/scan"><ScanBarcode /> Scan</Link></Button>}
          </nav>
          )}
          <div className="ml-auto flex items-center gap-0.5 [&>[data-slot=button][data-size=icon]]:rounded-md">
            {can('orders.create') && !aiOnly && (
              <Button size="icon" variant="ghost" asChild className="lg:hidden" aria-label="New order"><Link to="/admin/orders/new"><Plus /></Link></Button>
            )}
            {can('finance.view') && !aiOnly && <CodWalletButton />}
            <AnnouncementsButton />
            <WhatsNew />
            <MajorUpdateNotice />
            {can('orders.view') && !aiOnly && (
              <Button variant="ghost" size="icon" className="relative" aria-label={alerts.unseen ? `${alerts.unseen} new orders` : 'New orders'}
                onClick={() => { alerts.reset(); navigate('/admin/orders/web') }}>
                <Bell />
                {alerts.unseen > 0 && (
                  <span className="absolute top-1 right-1 min-w-4 rounded-[5px] bg-red-500 px-1 text-center font-mono text-[10px] leading-4 font-medium text-white tabular-nums">{alerts.unseen > 9 ? '9+' : alerts.unseen}</span>
                )}
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={`Colour mode: ${theme}`}><ThemeIcon /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Colour mode</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setAdminTheme(v as AdminTheme)}>
                  {THEMES.map((t) => <DropdownMenuRadioItem key={t.value} value={t.value}><t.icon /> {t.label}</DropdownMenuRadioItem>)}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {usesClerk
              ? <ClerkAccountMenu showLowStock={can('inventory.view')} showSettings={can('settings.view')} onInstall={() => setDialog('install')} onHelp={() => setDialog('help')} />
              : <AccountMenu showLowStock={can('inventory.view')} showSettings={can('settings.view')} onInstall={() => setDialog('install')} onHelp={() => setDialog('help')} />}
          </div>
        </header>
        <AnnouncementBanner />
        {/* The inbox fills the screen to its bottom edge (unless the phone floats there); other pages keep room for the floating bars. */}
        <main ref={setMainArea} className={cn('print-area w-full min-w-0 flex-1 p-3 sm:px-6 sm:py-6',
          fullHeight ? 'pb-3 sm:pb-6 in-data-[phone-bar]:pb-24 sm:in-data-[phone-bar]:pb-24' : 'pb-24 sm:pb-24')}>
          {/* Each page fades in when you move between menu items. */}
          {/* Keyed by the page being opened, so its skeleton and then the page itself fade in once, not twice. */}
          <div key={pageLoading ? navigation.location?.pathname : location.pathname} data-page-frame className="animate-in fade-in-0 slide-in-from-bottom-1 duration-300 ease-out motion-reduce:animate-none">
            {access.access_mode === 'READ_ONLY' && <ReadOnlyBanner demo={access.view_only} />}
            {location.pathname.replace(/\/+$/, '') === '/admin' && !access.view_only && <RenewalBanner />}
            {/* An AI Messaging business opens only its workspace and the pages it sets itself up with (SQL 69). */}
            {aiOnly && !aiOnlyPage(location.pathname) ? <Navigate to="/admin/ai" replace />
              : pageLoading ? <PageSkeleton path={navigation.location?.pathname} /> : allowed ? <WorkGate><Outlet /></WorkGate> : <PermissionDenied />}
          </div>
        </main>
        </div>
      </div>

      <CommandPalette open={dialog === 'search'} onOpenChange={(o) => setDialog(o ? 'search' : null)} />
      <HelpDialog open={dialog === 'help'} onOpenChange={(o) => setDialog(o ? 'help' : null)} />
      <ContactDialog open={dialog === 'contact'} onOpenChange={(o) => setDialog(o ? 'contact' : null)} />
      <ReportIssueDialog open={dialog === 'report'} onOpenChange={(o) => setDialog(o ? 'report' : null)} />
      <InstallAppDialog open={dialog === 'install'} onOpenChange={(o) => setDialog(o ? 'install' : null)} showNotifications={can('orders.view')} />
      {!access.support_session && !access.view_only && <AppOnboarding canSeeOrders={can('orders.view')} />}
      {can('pbx.call') && <PhoneWidget />}
      <WorkdayLayer />
    </div>
    </PhoneProvider>
  )
}
