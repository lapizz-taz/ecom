import { ArrowLeft, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { isRouteErrorResponse, Link, useLocation, useRouteError } from 'react-router'
import { LogoMark } from '@/components/brand/logo'
import { Button } from '@/components/ui/button'
import { reportError } from '@/lib/monitoring'

const RELOAD_KEY = 'app-update-reload'
const AUTO_RELOAD_MS = 2500

/**
 * Reload with fresh copies of the code files that failed (named in the error). A plain reload
 * can reuse a broken copy the browser kept; fetching with cache: 'reload' replaces it first.
 */
export async function freshReload(error: unknown) {
  const urls = String((error as Error | undefined)?.message ?? '').match(/https?:\/\/\S+?\.(?:m?js|css)\b/g) ?? []
  await Promise.all(urls.map((u) => fetch(u, { cache: 'reload' }).catch(() => null)))
  window.location.reload()
}

/** A new deployment replaced the old code: reload once on our own (never in a loop). */
function useAutoReload(enabled: boolean, error: unknown) {
  const [left, setLeft] = useState(AUTO_RELOAD_MS)
  const [auto] = useState(() => {
    if (!enabled) return false
    try {
      const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
      return Date.now() - last > 60_000
    } catch {
      return false
    }
  })
  useEffect(() => {
    if (!auto) return
    const started = Date.now()
    const tick = setInterval(() => {
      const remaining = Math.max(0, AUTO_RELOAD_MS - (Date.now() - started))
      setLeft(remaining)
      if (remaining === 0) {
        clearInterval(tick)
        try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())) } catch { /* private mode */ }
        void freshReload(error)
      }
    }, 100)
    return () => clearInterval(tick)
  }, [auto, error])
  return { auto, progress: 1 - left / AUTO_RELOAD_MS }
}

const COPY = {
  update: { title: 'Updating Fullfilio', body: 'A new version is out. Nothing you saved is lost.' },
  missing: { title: 'Page not found', body: 'This page has moved or no longer exists.' },
  crash: { title: 'Something went wrong', body: 'This page hit an error and we have been told. Reloading usually fixes it.' },
} as const

/*
 * The screen after a new deployment, a page that is not there, or a page that crashed (12 Dec 2026, the owner: redesign
 * the update loading screen). The same quiet screen as the loader (the app icon, a thin bar, one line), so an update
 * reads as the app carrying on rather than an error: no glow, no sparkles, no pulsing icon. The update fills the bar in
 * the logo's blue for the 2.5 s before it reloads by itself.
 */
export function RouteError() {
  const error = useRouteError()
  const { pathname } = useLocation()
  const notFound = isRouteErrorResponse(error) && error.status === 404
  // A new deployment can invalidate lazy chunks; a reload fetches the new ones.
  const chunkError = error instanceof Error && /dynamically imported module|Loading chunk|Importing a module script failed/i.test(error.message)
  const { auto, progress } = useAutoReload(chunkError, error)
  const home = pathname.startsWith('/admin') ? '/admin' : '/'
  useEffect(() => {
    if (!notFound && !chunkError) reportError(error, { boundary: 'route' })
  }, [error, notFound, chunkError])

  const kind = notFound ? 'missing' : chunkError ? 'update' : 'crash'
  const { title, body } = COPY[kind]
  const reload = () => (chunkError ? void freshReload(error) : window.location.reload())

  // A new version (the owner, 12 Dec 2026: "remove the button"): the loading screen itself, the icon, a thin bar
  // filling in the logo's blue and one line, no buttons; it reloads by itself. Only when it already reloaded itself in
  // the last minute (so it never loops) is the line a quiet "Tap to reload" instead.
  if (kind === 'update') {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background text-foreground" role="status" aria-live="polite">
        <LogoMark className="size-12 shadow-lg" title="Fullfilio" />
        <div className="flex flex-col items-center gap-2">
          <span className="h-0.5 w-24 overflow-hidden rounded-full bg-foreground/10">
            <span className="block h-full rounded-full bg-brand transition-[width] duration-100 ease-linear motion-reduce:transition-none"
              style={{ width: `${Math.round((auto ? progress : 1) * 100)}%` }} />
          </span>
          {auto ? (
            <span className="text-xs text-muted-foreground">Updating Fullfilio…</span>
          ) : (
            <button type="button" onClick={reload} className="rounded text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none">
              Updated. Tap to reload
            </button>
          )}
        </div>
      </main>
    )
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="flex w-full max-w-xs flex-col items-center text-center animate-in fade-in-0 slide-in-from-bottom-1 duration-300">
        <LogoMark className="size-12" title="Fullfilio" />
        <h1 className="mt-6 text-[17px] font-medium tracking-[-0.01em] text-balance">{title}</h1>
        <p className="mt-1.5 text-sm text-pretty text-muted-foreground">{body}</p>

        {kind === 'update' && (
          <div className="mt-6 w-40" role="status" aria-live="polite">
            <div className="h-0.5 overflow-hidden rounded-full bg-foreground/10">
              <div className="h-full rounded-full bg-brand transition-[width] duration-100 ease-linear motion-reduce:transition-none"
                style={{ width: `${Math.round((auto ? progress : 1) * 100)}%` }} />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {auto ? (progress < 1 ? 'Reloading by itself' : 'Reloading') : 'Ready when you are'}
            </p>
          </div>
        )}

        <div className="mt-7 flex w-full flex-col gap-2">
          {kind === 'update' ? (
            <>
              <Button className="w-full" onClick={reload}><RefreshCw /> Reload now</Button>
              <Button variant="ghost" className="w-full text-muted-foreground" asChild>
                <Link to={home}>Go to {home === '/admin' ? 'dashboard' : 'home'}</Link>
              </Button>
            </>
          ) : kind === 'missing' ? (
            <Button className="w-full" asChild>
              <Link to={home}><ArrowLeft /> Go to {home === '/admin' ? 'dashboard' : 'home'}</Link>
            </Button>
          ) : (
            <>
              <Button className="w-full" onClick={reload}><RefreshCw /> Reload page</Button>
              <Button variant="ghost" className="w-full text-muted-foreground" asChild>
                <Link to={home}>Go to {home === '/admin' ? 'dashboard' : 'home'}</Link>
              </Button>
            </>
          )}
        </div>

        {kind === 'crash' && error instanceof Error && (
          <p className="mt-4 w-full truncate font-mono text-[11px] text-muted-foreground" title={error.message}>{error.message}</p>
        )}
      </div>
    </main>
  )
}
