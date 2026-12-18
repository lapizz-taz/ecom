import { ChevronRight, Mail, Menu, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { cn } from '@/lib/utils'
import { Wordmark } from '@/components/brand/logo'
import { SocialLinks } from '@/components/brand/social'
import { applySeo } from '@/features/storefront/seo-head'
import { captureNavigation } from '@/lib/attribution'
import { siteHead, type SiteOffer } from './site-head'
import { trackSite } from './site-pixel'
import { SUPPORT_EMAIL } from './site-meta'

// The frame every page of the Fullfilio website shares: header, footer and
// the page background. Section links point at the home page ("/#…") so they
// work from any page.

// --- one version: the white sky (18 Dec 2026, the owner: no black version, it does not go with the sky blue) ---------
type SiteTheme = 'light'
export function useSiteTheme(): SiteTheme {
  return 'light'
}

/** The page root: website colours for the chosen version. */
/** Remembers how the visitor arrived (ad, tagged link, referral) so a later sign-up can say which campaign brought it. */
export function useTrackVisit() {
  const location = useLocation()
  useEffect(() => { captureNavigation(location) }, [location.pathname, location.search])
}

/** A Meta page view for each page of the website and the sign-up (site-pixel.ts). */
export function useSitePageView() {
  const { pathname } = useLocation()
  useEffect(() => { trackSite('PageView') }, [pathname])
}

export function SiteRoot({ children }: { children: ReactNode }) {
  const theme = useSiteTheme()
  useTrackVisit()
  useSitePageView()
  useEffect(() => {
    // The browser chrome (overscroll, mobile address bar) follows the page.
    const prev = document.body.style.backgroundColor
    document.body.style.backgroundColor = '#fbfcfe'
    return () => { document.body.style.backgroundColor = prev }
  }, [theme])
  return (
    <div className="site min-h-dvh bg-(--s-bg) text-(--s-fg) antialiased selection:bg-[#2142e7]/60 selection:text-white" data-site-theme={theme}>
      {children}
    </div>
  )
}

const NAV: Array<[string, string]> = [
  ['Product', '/#product'], ['Features', '/#orders'], ['Pricing', '/#pricing'], ['Changelog', '/#changelog'], ['Blog', '/blog'], ['Contact', '/contact'],
]

const FOOTER: Array<[string, Array<[string, string]>]> = [
  ['Product', [['Orders', '/#orders'], ['Couriers', '/#couriers'], ['Fraud check', '/#fraud'], ['Store', '/#store'], ['Pricing', '/#pricing']]],
  ['Features', [['Shopify & WooCommerce', '/#integrations'], ['Theme editor', '/#store'], ['Insights', '/#insights'], ['Changelog', '/#changelog']]],
  ['Guides', [
    ['Order management software', '/blog/best-order-management-software-bangladesh'],
    ['Shopify orders', '/blog/shopify-order-management-bangladesh'],
    ['WooCommerce orders', '/blog/woocommerce-order-management-bangladesh'],
    ['Stock management', '/blog/inventory-management-online-sellers-bangladesh'],
    ['Reduce returns (RTS)', '/blog/reduce-rts-bangladesh'],
    ['AI sales agent', '/blog/messenger-ai-sales-agent-bangladesh'],
  ]],
  ['Account', [['Sign up', '/start'], ['Log in', '/admin/login'], ['Forgot password', '/admin/forgot-password']]],
  ['Company', [['Blog', '/blog'], ['Contact us', '/contact'], ['Privacy', '/privacy'], ['Terms', '/terms'], ['Data deletion', '/data-deletion']]],
]

/** A site link: in-page anchors scroll on the home page, everything else routes. */
function SiteLink({ to, className, onClick, children }: { to: string; className?: string; onClick?: () => void; children: ReactNode }) {
  const { pathname } = useLocation()
  if (to.startsWith('/#')) {
    return <a href={pathname === '/' ? to.slice(1) : to} className={className} onClick={onClick}>{children}</a>
  }
  return <Link to={to} className={className} onClick={onClick}>{children}</Link>
}

/**
 * The site's header (18 Dec 2026, the owner: "change the design of that homepage menu"). On a computer the six links
 * sit in one frosted capsule in the middle, a soft pill under the one the pointer is on; Log in and Sign up on the
 * right. With `overSky` (the home page) it floats over the hero's sky in white glass and becomes the usual bar once the
 * page is scrolled or the menu opens. On a phone the menu opens as a full panel under the bar: big links with hairlines,
 * then Log in and Sign up as two full-width buttons; the page behind does not scroll, and Escape or a link closes it.
 */
export function SiteHeader({ overSky = false }: { overSky?: boolean }) {
  const [menu, setMenu] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => {
    if (!overSky) return
    const on = () => setScrolled(window.scrollY > 24)
    on()
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [overSky])
  // Moving to another page closes the menu.
  useEffect(() => { setMenu(false) }, [pathname])
  useEffect(() => {
    if (!menu) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey) }
  }, [menu])
  const sky = overSky && !scrolled && !menu
  return (
    <header className={cn('sticky top-0 z-50 border-b transition-[background-color,border-color] duration-300',
      // Open, the menu is a fixed panel: no blur on the bar then (a backdrop filter would hold the panel inside the bar).
      sky ? 'border-transparent bg-transparent' : menu ? 'border-(--s-line) bg-(--s-bg)' : 'border-(--s-line) bg-(--s-bg)/85 backdrop-blur-xl')}>
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-5">
        <Link to="/" aria-label="Fullfilio home" className={cn('shrink-0', sky ? 'text-white' : 'text-(--s-fg)')}><Wordmark className="h-[18px]" /></Link>
        {/* The six links need the width of a laptop; below that they live in the menu, so nothing wraps. */}
        <nav aria-label="Main"
          className={cn('absolute left-1/2 hidden -translate-x-1/2 items-center gap-0.5 rounded-full border p-1 text-[13.5px] whitespace-nowrap transition-[background-color,border-color] duration-300 lg:flex',
            sky ? 'border-white/25 bg-white/12 text-white/90 shadow-[inset_0_1px_0_rgb(255_255_255/0.2)] backdrop-blur-md' : 'border-(--s-line) bg-(--s-panel)/70 text-(--s-fg2)')}>
          {NAV.map(([l, h]) => (
            <SiteLink key={l} to={h}
              className={cn('rounded-full px-3.5 py-1.5 transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none',
                sky ? 'hover:bg-white/18 hover:text-white focus-visible:ring-white/60' : 'hover:bg-(--s-card) hover:text-(--s-fg) hover:shadow-[0_1px_2px_rgb(14_21_37/0.06)] focus-visible:ring-[#2142e7]/40')}>
              {l}
            </SiteLink>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap">
          <Link to="/admin/login" className={cn('hidden rounded-full px-3 py-1.5 text-[13.5px] transition-colors sm:inline',
            sky ? 'text-white/90 hover:bg-white/12 hover:text-white' : 'text-(--s-fg2) hover:bg-(--s-panel) hover:text-(--s-fg)')}>Log in</Link>
          <Link to="/start" className="inline-flex h-8 items-center rounded-[9px] bg-(--s-cta) px-3.5 text-[13px] font-medium text-(--s-cta-fg) transition-colors hover:bg-(--s-cta-hover) btn-3d btn-3d-site">Sign up</Link>
          <button type="button" aria-label={menu ? 'Close the menu' : 'Open the menu'} aria-expanded={menu} aria-controls="site-menu" onClick={() => setMenu(!menu)}
            className={cn('grid size-9 place-items-center rounded-full transition-colors lg:hidden', sky ? 'text-white hover:bg-white/12' : 'text-(--s-fg) hover:bg-(--s-panel)')}>
            {menu ? <X className="size-[18px]" /> : <Menu className="size-[18px]" />}
          </button>
        </div>
      </div>
      {menu && (
        <div id="site-menu" className="fixed inset-x-0 top-16 bottom-0 flex flex-col overflow-y-auto border-t border-(--s-line) bg-(--s-bg) px-5 pt-2 pb-[max(20px,env(safe-area-inset-bottom))] duration-200 animate-in fade-in-0 slide-in-from-top-1 lg:hidden">
          <nav aria-label="Main" className="flex flex-col">
            {NAV.map(([l, h]) => (
              <SiteLink key={l} to={h} onClick={() => setMenu(false)}
                className="flex items-center justify-between border-b border-(--s-line) py-4 text-[17px] font-medium tracking-[-0.01em] text-(--s-fg)">
                {l}
                <ChevronRight className="size-4 text-(--s-muted)" aria-hidden />
              </SiteLink>
            ))}
          </nav>
          <div className="mt-auto grid gap-2.5 pt-8">
            <Link to="/start" onClick={() => setMenu(false)} className="inline-flex h-11 items-center justify-center rounded-[12px] bg-(--s-cta) text-[15px] font-medium text-(--s-cta-fg) btn-3d btn-3d-site">Sign up</Link>
            <Link to="/admin/login" onClick={() => setMenu(false)} className="inline-flex h-11 items-center justify-center rounded-[12px] border border-(--s-line-strong) bg-(--s-card) text-[15px] font-medium text-(--s-fg)">Log in</Link>
          </div>
        </div>
      )}
    </header>
  )
}

export function SiteFooter() {
  return (
    <footer className="border-t border-(--s-line)">
      <div className="mx-auto grid max-w-6xl grid-cols-2 gap-10 px-5 py-14 sm:grid-cols-3 lg:grid-cols-[1fr_repeat(5,auto)] lg:gap-14">
        <div className="col-span-2 text-(--s-fg) sm:col-span-3 lg:col-span-1"><Wordmark className="h-4" /></div>
        {FOOTER.map(([h, links]) => (
          <div key={h}>
            <p className="text-[13px] font-medium">{h}</p>
            <ul className="mt-4 space-y-2.5 text-[13px] text-(--s-muted)">
              {links.map(([l, href]) => <li key={l}><SiteLink to={href} className="hover:text-(--s-fg)">{l}</SiteLink></li>)}
            </ul>
          </div>
        ))}
      </div>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 pb-10">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-(--s-subtle)">
          <span>© {new Date().getFullYear()} Fullfilio. Made in Bangladesh.</span>
          <a href={`mailto:${SUPPORT_EMAIL}`} className="inline-flex items-center gap-1.5 text-(--s-muted) hover:text-(--s-fg)"><Mail className="size-3.5" />{SUPPORT_EMAIL}</a>
        </p>
        <SocialLinks linkClassName="grid size-8 place-items-center rounded-full text-(--s-muted) hover:bg-(--s-tint-strong) hover:text-(--s-fg)" />
      </div>
    </footer>
  )
}

/**
 * The page's head (title, description, canonical address, sharing tags, structured data) after a
 * click; the first page's comes from the Worker (worker/site.ts). An address the website does
 * not have keeps search engines out.
 */
export function useSiteHead(fallbackTitle: string, offers?: SiteOffer[]) {
  const { pathname } = useLocation()
  // The plans' prices go in the home page's structured data once loaded (the Worker sends them too).
  const offerKey = JSON.stringify(offers ?? [])
  useEffect(() => {
    applySeo(siteHead(pathname, undefined, JSON.parse(offerKey) as SiteOffer[]) ?? { status: 404, title: fallbackTitle, robots: 'noindex' })
  }, [pathname, fallbackTitle, offerKey])
}

/** A website page: header, content, footer; sets the page's head. */
export function SitePage({ title, children }: { title: string; children: ReactNode }) {
  useSiteHead(title)
  return (
    <SiteRoot>
      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
    </SiteRoot>
  )
}
