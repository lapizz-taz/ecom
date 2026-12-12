import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from '@/App'
import { env } from '@/lib/env'
import { currentSite, hasRememberedSite, isPreviewFrame, markUnreachable, resolveSite, type SiteInfo } from '@/lib/merchant'
import { initMonitoring, reportError } from '@/lib/monitoring'
import { captureInstallPrompt, openPlatformAsApp } from '@/lib/app-install'
import { installCursorGlow } from '@/lib/cursor-glow'
import { restorePageTitle } from '@/lib/page-title'
import { syncPrivateHead } from '@/features/site/private-head-sync'
import { supabase } from '@/lib/supabase'
import { createAppRouter, routerReady } from '@/routes/router'
import './index.css'

restorePageTitle()
installCursorGlow()
captureInstallPrompt()
void initMonitoring()

// What this address shows: the Fullfilio website, a store, or a missing store.
// A remembered answer starts the page at once; a first visit waits for it so
// the catalog never loads without a store. The theme editor's preview frame
// shows the signed-in staff's own store, whatever its mode.
const lookup = async (host: string, slug: string | null, preview: boolean): Promise<SiteInfo | null> => {
  const { data, error } = preview
    ? await supabase.rpc('storefront_resolve_preview')
    : slug
      ? await supabase.rpc('storefront_resolve_slug', { p_slug: slug })
      : await supabase.rpc('storefront_resolve', { p_host: host })
  if (error) throw error
  const found = (data as unknown as SiteInfo | null) ?? null
  // A secondary custom domain opens the same page on the primary one (staff pages stay put).
  if (found?.redirect_to && found.redirect_to !== location.hostname && !location.pathname.startsWith('/admin')) {
    // Do not carry the URL fragment across hosts: an auth link's token can sit in
    // the fragment, and the destination is a different (merchant) host.
    location.replace(`https://${found.redirect_to}${location.pathname}${location.search}`)
  }
  return found
}
// One more try after a short wait: a dropped connection should not cost the visit.
const site = resolveSite((host, slug, preview) => lookup(host, slug, preview)
  .catch(() => new Promise<void>((done) => setTimeout(done, 800)).then(() => lookup(host, slug, preview))))
  .catch((error) => {
    reportError(error, { where: 'storefront_resolve' })
    // The editor says why its preview is empty rather than showing the platform's website in it.
    if (isPreviewFrame()) {
      window.parent.postMessage({ type: 'theme-preview-error', message: (error as Error)?.message ?? String(error) }, window.location.origin)
      return { kind: 'missing' } as SiteInfo
    }
    // Never a guess (the platform's website on a store's domain, or the other way round):
    // without a remembered answer the page says the site could not be reached, with a retry.
    return hasRememberedSite() ? ({ kind: 'platform' } as SiteInfo) : markUnreachable()
  })

async function start() {
  if (!hasRememberedSite()) await site
  // On fullfilio.com the installed app is the dashboard (src/lib/app-install.ts).
  if (currentSite().kind === 'platform' && openPlatformAsApp()) return
  const root = document.getElementById('root')!
  const router = env.isConfigured ? createAppRouter() : null
  // Admin, Super Admin and sign-up pages: their own title and description and a noindex tag, page after page.
  if (router) {
    syncPrivateHead(router.state.location.pathname)
    router.subscribe((state) => syncPrivateHead(state.location.pathname))
  }
  // A website page the Worker sent as HTML (worker/site.ts), or the admin's first screen (index.html), stays on
  // screen until the page's code has loaded, so it never goes blank in between.
  if (router && (root.hasAttribute('data-prerendered') || root.firstElementChild)) await routerReady(router)
  createRoot(root).render(
    <StrictMode>
      <App router={router} />
    </StrictMode>,
  )
}

void start()
