import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, CloudOff, House, LogOut, RefreshCw, ScanLine, ShieldAlert, Truck } from 'lucide-react'
import { useEffect } from 'react'
import { Navigate, NavLink, Outlet, useLocation } from 'react-router'
import { BrandLoader } from '@/components/brand/logo'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/auth-context'
import { setRiderLang, useRiderText } from '@/features/rider/i18n'
import { flush, startQueue, useRiderQueue } from '@/features/rider/offline-queue'
import { useAdminTheme } from '@/hooks/use-admin-theme'
import { errorCode, toUserMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'
import { riderMyDay } from '@/services/own-delivery'

export const RIDER = '/rider'
export const RIDER_DAY = ['rider', 'day'] as const

/** Today's parcels for the signed-in rider, shared by every rider screen. */
export function useRiderDay() {
  return useQuery({ queryKey: RIDER_DAY, queryFn: riderMyDay, refetchInterval: 30_000, retry: (n, e) => n < 2 && errorCode(e) !== 'PERMISSION_DENIED', networkMode: 'always' })
}

/** The app's address ends in "/" so the rider service worker (scope /rider/) looks after it. */
function useCanonicalAddress() {
  const { pathname, search } = useLocation()
  return pathname === RIDER ? `${RIDER}/${search}` : null
}

/** Installs as its own app (rider.webmanifest) and keeps working without a signal (rider-sw.js, /rider/ only). */
function useRiderApp() {
  useEffect(() => {
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="manifest"]')
    const before = link?.getAttribute('href') ?? null
    link?.setAttribute('href', '/rider.webmanifest')
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/rider-sw.js', { scope: `${RIDER}/` }).catch(() => undefined)
    return () => { if (link && before) link.setAttribute('href', before) }
  }, [])
}

function useOnline() {
  const queryClient = useQueryClient()
  useEffect(() => startQueue(() => void queryClient.invalidateQueries({ queryKey: ['rider'] })), [queryClient])
}

/**
 * The rider (Delivery man) app: a phone screen with today's parcels, a scanner and the rider's cash, Bangla first.
 * No admin menu and no figures beyond what the rider collects. Someone who is not a rider is told so.
 */
export default function RiderLayout() {
  const { session, loading, access, accessLoading, can, signOut, signingOut } = useAuth()
  const location = useLocation()
  const canonical = useCanonicalAddress()
  const { lang, t, fill, digits } = useRiderText()
  const queue = useRiderQueue()
  useAdminTheme()
  useRiderApp()
  useOnline()
  const day = useRiderDay()

  useEffect(() => { document.documentElement.lang = lang }, [lang])

  if (canonical) return <Navigate to={canonical} replace />
  if (signingOut || loading || accessLoading) return <BrandLoader label={t.loading} />
  if (!session) return <Navigate to={`/admin/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  if (!access || !can('rider.app')) {
    return (
      <Shell>
        <div className="px-6 py-20 text-center">
          <ShieldAlert className="mx-auto mb-3 size-8 text-muted-foreground" />
          <h1 className="font-medium">You don't have access to this page</h1>
          <p className="mt-1 text-sm text-muted-foreground">Ask an owner or admin to update your role if you need it.</p>
          <Button variant="outline" className="mt-6" onClick={() => void signOut()}><LogOut /> {t.signOut}</Button>
        </div>
      </Shell>
    )
  }

  const notRider = day.error && errorCode(day.error) === 'PERMISSION_DENIED'
  const waiting = queue.items.filter((i) => !i.error).length
  const failed = queue.items.filter((i) => i.error).length
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false

  return (
    <Shell>
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
        <Truck className="size-5 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium leading-tight">{day.data?.brand_name ?? t.appName}</p>
          {day.data?.rider.name && <p className="truncate text-xs text-muted-foreground">{day.data.rider.name}</p>}
        </div>
        <button type="button" onClick={() => setRiderLang(lang === 'bn' ? 'en' : 'bn')} className="h-9 rounded-md px-3 text-sm text-muted-foreground hover:bg-muted">{t.switchLang}</button>
        <button type="button" onClick={() => void signOut()} aria-label={t.signOut} className="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><LogOut className="size-4" /></button>
      </header>

      {(offline || waiting > 0 || failed > 0) && (
        <div className={cn('flex items-center gap-2 border-b px-4 py-2 text-sm', failed > 0 ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900')}>
          <CloudOff className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {offline ? t.offline : failed > 0 ? fill(t.failedToSend, { n: digits(failed) }) : fill(t.waitingToSend, { n: digits(waiting) })}
          </span>
          {!offline && waiting > 0 && (
            <button type="button" onClick={() => void flush()} disabled={queue.sending} className="inline-flex items-center gap-1 font-medium">
              <RefreshCw className={cn('size-3.5', queue.sending && 'animate-spin')} /> {queue.sending ? t.sending : t.sendNow}
            </button>
          )}
        </div>
      )}

      <main className="flex-1 pb-24">
        {notRider ? (
          <div className="px-6 py-20 text-center">
            <ShieldAlert className="mx-auto mb-3 size-8 text-muted-foreground" />
            <h1 className="font-medium">{t.notRider}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t.notRiderText}</p>
          </div>
        ) : day.error && !day.data ? (
          <div className="px-6 py-20 text-center text-sm text-muted-foreground">
            <p>{toUserMessage(day.error)}</p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => void day.refetch()}><RefreshCw /> {t.retry}</Button>
          </div>
        ) : <Outlet />}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-20 mx-auto grid max-w-md grid-cols-3 border-t bg-background" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        <Tab to={`${RIDER}/`} end icon={<House />} label={t.today} />
        <Tab to={`${RIDER}/scan`} icon={<ScanLine />} label={t.scan} />
        <Tab to={`${RIDER}/cash`} icon={<Banknote />} label={t.cash} />
      </nav>
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-background text-foreground">{children}</div>
}

function Tab({ to, icon, label, end }: { to: string; icon: React.ReactNode; label: string; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => cn('flex h-16 flex-col items-center justify-center gap-1 text-xs [&_svg]:size-5', isActive ? 'text-primary' : 'text-muted-foreground')}>
      {icon}
      {label}
    </NavLink>
  )
}
