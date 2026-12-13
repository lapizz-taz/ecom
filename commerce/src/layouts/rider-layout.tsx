import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, CloudOff, House, LogOut, RefreshCw, ScanLine, ShieldAlert } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation } from 'react-router'
import { BrandLoader } from '@/components/brand/logo'
import { LangSwitch } from '@/components/common/lang-switch'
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

/** Sends what waits on the phone whenever the signal comes back, and says whether there is a signal now. */
function useOnline() {
  const queryClient = useQueryClient()
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)
  useEffect(() => startQueue(() => void queryClient.invalidateQueries({ queryKey: ['rider'] })), [queryClient])
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [])
  return online
}

/**
 * The rider (Delivery man) app: a phone screen with today's run, a scanner and the rider's cash, Bangla first with
 * English one tap away. No admin menu and no figures beyond what the rider collects. Someone who is not a rider is told so.
 */
export default function RiderLayout() {
  const { session, loading, access, accessLoading, can, signOut, signingOut } = useAuth()
  const location = useLocation()
  const canonical = useCanonicalAddress()
  const { lang, t, fill, digits } = useRiderText()
  const queue = useRiderQueue()
  useAdminTheme()
  useRiderApp()
  const online = useOnline()
  const day = useRiderDay()

  useEffect(() => { document.documentElement.lang = lang }, [lang])

  if (canonical) return <Navigate to={canonical} replace />
  if (signingOut || loading || accessLoading) return <BrandLoader label={t.loading} />
  if (!session) return <Navigate to={`/admin/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  if (!access || !can('rider.app')) {
    return (
      <Shell>
        <Notice icon={<ShieldAlert />} title="You don't have access to this page" text="Ask an owner or admin to update your role if you need it.">
          <Button variant="outline" className="mt-6 h-11 rounded-full" onClick={() => void signOut()}><LogOut /> {t.signOut}</Button>
        </Notice>
      </Shell>
    )
  }

  const notRider = day.error && errorCode(day.error) === 'PERMISSION_DENIED'
  const waiting = queue.items.filter((i) => !i.error).length
  const failed = queue.items.filter((i) => i.error).length
  const name = day.data?.rider.name ?? ''

  return (
    <Shell>
      <header className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
        <div className="flex h-16 items-center gap-3 px-4">
          <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-base font-semibold text-primary-foreground">
            {(name || t.appName).slice(0, 1).toUpperCase()}
            <span className={cn('absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-background', online ? 'bg-emerald-500' : 'bg-amber-500')}
              aria-label={online ? t.online : t.offlineShort} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold leading-tight">{name || t.appName}</p>
            <p className="truncate text-xs text-muted-foreground">{day.data?.brand_name ?? t.appName}</p>
          </div>
          <LangSwitch value={lang} onChange={setRiderLang} />
          <button type="button" onClick={() => void signOut()} aria-label={t.signOut}
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
            <LogOut className="size-[18px]" />
          </button>
        </div>
        {(!online || waiting > 0 || failed > 0) && (
          <div className={cn('flex items-center gap-2 px-4 py-2 text-[13px]', failed > 0 ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900')}>
            <CloudOff className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">
              {!online ? t.offline : failed > 0 ? fill(t.failedToSend, { n: digits(failed) }) : fill(t.waitingToSend, { n: digits(waiting) })}
            </span>
            {online && waiting > 0 && (
              <button type="button" onClick={() => void flush()} disabled={queue.sending} className="inline-flex shrink-0 items-center gap-1 font-medium">
                <RefreshCw className={cn('size-3.5', queue.sending && 'animate-spin')} /> {queue.sending ? t.sending : t.sendNow}
              </button>
            )}
          </div>
        )}
      </header>

      <main className="flex-1 pb-28">
        {notRider ? (
          <Notice icon={<ShieldAlert />} title={t.notRider} text={t.notRiderText} />
        ) : day.error && !day.data ? (
          <Notice icon={<CloudOff />} title={toUserMessage(day.error)}>
            <Button variant="outline" className="mt-5 h-11 rounded-full" onClick={() => void day.refetch()}><RefreshCw /> {t.retry}</Button>
          </Notice>
        ) : <Outlet />}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-md border-t bg-background/95 backdrop-blur" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        <div className="grid h-16 grid-cols-3 items-center">
          <Tab to={`${RIDER}/`} end icon={<House />} label={t.today} />
          <NavLink to={`${RIDER}/scan`} aria-label={t.scan} className="flex flex-col items-center gap-1">
            {({ isActive }) => (
              <>
                <span className={cn('-mt-7 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-4 ring-background [&_svg]:size-6', isActive && 'ring-primary/20')}>
                  <ScanLine />
                </span>
                <span className={cn('text-[11px] font-medium', isActive ? 'text-primary' : 'text-muted-foreground')}>{t.scan}</span>
              </>
            )}
          </NavLink>
          <Tab to={`${RIDER}/cash`} icon={<Banknote />} label={t.cash} />
        </div>
      </nav>
    </Shell>
  )
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-muted/30 text-foreground">{children}</div>
}

function Notice({ icon, title, text, children }: { icon: ReactNode; title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="px-6 py-20 text-center">
      <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-6">{icon}</span>
      <h1 className="font-semibold">{title}</h1>
      {text && <p className="mt-1 text-sm text-muted-foreground">{text}</p>}
      {children}
    </div>
  )
}

function Tab({ to, icon, label, end }: { to: string; icon: ReactNode; label: string; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => cn('flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium [&_svg]:size-[22px]', isActive ? 'text-primary' : 'text-muted-foreground')}>
      {icon}
      {label}
    </NavLink>
  )
}
