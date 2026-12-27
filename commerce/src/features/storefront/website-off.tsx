import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ChevronRight, ExternalLink, MessageCircle, Phone, Store } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { LogoMark } from '@/components/brand/logo'
import { BrandLogo, BrandLogoFor } from '@/components/brand/brand-logo'

import { Button } from '@/components/ui/button'
import { useStoreConfig } from '@/hooks/use-store-config'
import { cn } from '@/lib/utils'
import { listChannels, type SalesChannel } from '@/services/channels'
import type { StoreMode } from '@/types/domain'
import { PageLoading } from '@/features/shell/page-skeletons'

// The website Fullfilio builds (theme, SEO) is only seen when customers buy on it ("Where do customers buy?" in
// Sales channels = Our store). A business selling on Shopify or WooCommerce, or with no website, has it closed:
// its pages leave the menu, and opened from a link they say so and point to where the change is made instead.

/** Where customers buy. `own` stays true until the store's settings have loaded, so nothing flickers away. */
export function useWebsiteMode(): { mode: StoreMode; known: boolean; own: boolean } {
  const config = useStoreConfig()
  const mode = config.data?.storefront.mode ?? 'OWN'
  return { mode, known: config.data !== undefined, own: config.data === undefined || mode === 'OWN' }
}

type Page = 'theme' | 'seo' | 'coupons'
type Away = Exclude<StoreMode, 'OWN'>
/** A place in the other store's admin: how to get there, and its address there (from the admin's root). */
interface Step { trail: string[]; note?: string; path?: string }

const adminBase = (c: SalesChannel) => {
  const base = /^https?:\/\//.test(c.shop_domain) ? c.shop_domain.replace(/\/+$/, '') : `https://${c.shop_domain}`
  return c.platform === 'SHOPIFY' ? `${base}/admin` : `${base}/wp-admin`
}

const COPY: Record<Away, { platform: string; text: Record<Page, string>; steps: Record<Page, Step[]>; open: Record<Page, string> }> = {
  SHOPIFY: {
    platform: 'Shopify',
    text: {
      theme: 'Customers buy on your Shopify store, so this website is closed and sends its visitors there. Nobody sees its theme: your store\'s look is set in Shopify.',
      seo: 'Customers buy on your Shopify store, so this website is closed and Google shows your Shopify store instead. Its titles and descriptions are set in Shopify.',
      coupons: 'Customers buy on your Shopify store, so codes made here are never used at its checkout. Make discount codes in Shopify.',
    },
    steps: {
      theme: [{ trail: ['Online Store', 'Themes', 'Customize'], note: 'Colours, sections, menus and the product page', path: '/themes' }],
      seo: [
        { trail: ['Online Store', 'Preferences'], note: 'The home page title and description', path: '/online_store/preferences' },
        { trail: ['Products', 'a product', 'Search engine listing'], note: 'Each product\'s title, description and address', path: '/products' },
      ],
      coupons: [{ trail: ['Discounts', 'Create discount'], note: 'Discount codes for your Shopify checkout', path: '/discounts' }],
    },
    open: { theme: 'Open Shopify themes', seo: 'Open Shopify preferences', coupons: 'Open Shopify discounts' },
  },
  WOOCOMMERCE: {
    platform: 'WooCommerce',
    text: {
      theme: 'Customers buy on your WordPress store, so this website is closed and sends its visitors there. Nobody sees its theme: your store\'s look is set in WordPress.',
      seo: 'Customers buy on your WordPress store, so this website is closed and Google shows your WordPress store instead. Its titles and descriptions are set in WordPress.',
      coupons: 'Customers buy on your WordPress store, so codes made here are never used at its checkout. Make coupons in WooCommerce.',
    },
    steps: {
      theme: [{ trail: ['Appearance', 'Themes'], note: 'Or Appearance → Editor for a block theme', path: '/themes.php' }],
      seo: [
        { trail: ['Your SEO plugin'], note: 'Yoast or Rank Math: the home page and the defaults', path: '/' },
        { trail: ['Products', 'a product'], note: 'Each product\'s title and description, in the plugin\'s box', path: '/edit.php?post_type=product' },
      ],
      coupons: [{ trail: ['Marketing', 'Coupons'], note: 'Coupon codes for your WooCommerce checkout', path: '/edit.php?post_type=shop_coupon' }],
    },
    open: { theme: 'Open WordPress themes', seo: 'Open WordPress', coupons: 'Open WooCommerce coupons' },
  },
  OFF: {
    platform: 'No website',
    text: {
      theme: 'You chose "No website": orders come by phone, Facebook and walk-in, so this website is closed and nobody sees its theme.',
      seo: 'You chose "No website": orders come by phone, Facebook and walk-in, so this website is closed and search engines are not shown it.',
      coupons: 'You chose "No website": orders come by phone, Facebook and walk-in, so this website is closed and has no checkout for codes.',
    },
    steps: {
      theme: [{ trail: ['Sales channels', 'Where do customers buy?', 'Our store'], note: 'Opens this website again, with its theme' }],
      seo: [{ trail: ['Sales channels', 'Where do customers buy?', 'Our store'], note: 'Opens this website again to search engines' }],
      coupons: [{ trail: ['Sales channels', 'Where do customers buy?', 'Our store'], note: 'Opens this website and its checkout again' }],
    },
    open: { theme: 'Open Sales channels', seo: 'Open Sales channels', coupons: 'Open Sales channels' },
  },
}

function Tile({ children, label, state, live }: { children: ReactNode; label: string; state: string; live?: boolean }) {
  // A store address breaks after its first dot on a narrow screen (getfromsonar. / myshopify.com), never mid-word.
  const dot = label.indexOf('.')
  return (
    <div className="flex w-32 flex-col items-center gap-2 sm:w-56">
      <div className={cn('grid size-16 place-items-center rounded-2xl border bg-background shadow-xs sm:size-[72px]',
        live ? 'ring-4 ring-emerald-500/10' : 'opacity-60 grayscale')}>{children}</div>
      <p className="max-w-full text-[13px] leading-snug font-medium text-balance">{dot > 0 ? <>{label.slice(0, dot + 1)}<wbr />{label.slice(dot + 1)}</> : label}</p>
      <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap',
        live ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-muted text-muted-foreground')}>
        <span className={cn('size-1.5 rounded-full', live ? 'bg-emerald-500' : 'bg-muted-foreground/50')} />{state}
      </span>
    </div>
  )
}

/** In place of the Theme or SEO page while the website is closed. */
export function WebsiteOffNotice({ page }: { page: Page }) {
  const { mode } = useWebsiteMode()
  const config = useStoreConfig()
  const away = mode === 'SHOPIFY' || mode === 'WOOCOMMERCE'
  const channels = useQuery({ queryKey: ['sales-channels'], queryFn: listChannels, enabled: away })
  if (mode === 'OWN') return null
  const copy = COPY[mode]
  const shop = away
    ? (channels.data ?? []).filter((c) => c.platform === mode && c.status !== 'DISCONNECTED').sort((a, b) => Number(b.in_use) - Number(a.in_use))[0]
    : undefined
  const domain = shop?.shop_domain.replace(/^https?:\/\//, '').replace(/\/+$/, '')
  const name = config.data?.store.name ?? 'This business'
  const steps = copy.steps[page]
  const href = (s: Step) => (shop && s.path ? `${adminBase(shop)}${s.path}` : undefined)
  const first = href(steps[0])

  return (
    <section className="relative isolate flex min-h-[calc(100dvh-10.5rem)] flex-col items-center justify-center overflow-hidden rounded-2xl border bg-card px-5 py-12 text-center sm:min-h-[calc(100dvh-11.5rem)] sm:px-10">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(var(--color-border)_1.2px,transparent_1.4px)] bg-[size:20px_20px] [mask-image:radial-gradient(ellipse_at_50%_35%,black_15%,transparent_70%)]" />

      {/* This website (closed) → where customers buy instead */}
      <div className="flex items-start justify-center gap-1 sm:gap-3">
        <Tile label="This website" state="Closed"><LogoMark className="size-9 sm:size-10" /></Tile>
        <div aria-hidden className="mt-7 flex w-10 items-center text-muted-foreground/60 sm:mt-8 sm:w-16">
          <span className="h-px flex-1 border-t border-dashed border-current" /><ArrowRight className="-ml-1 size-4" />
        </div>
        {mode === 'SHOPIFY' && <Tile label={domain ?? 'Shopify'} state="Customers buy here" live><BrandLogo brand="shopify" size={40} decorative /></Tile>}
        {mode === 'WOOCOMMERCE' && <Tile label={domain ?? 'WooCommerce'} state="Customers buy here" live><BrandLogo brand="woocommerce" size={40} decorative /></Tile>}
        {mode === 'OFF' && (
          <Tile label="Phone, Facebook, walk-in" state="Orders come here" live>
            <span className="flex items-center gap-1 text-muted-foreground [&_svg]:size-5"><Phone /><MessageCircle /><Store /></span>
          </Tile>
        )}
      </div>

      <h1 className="mt-9 text-2xl font-semibold tracking-[-0.02em] text-balance sm:text-[28px]">
        {mode === 'OFF' ? `${name} has no website` : `${name} sells on ${copy.platform}`}
      </h1>
      <p className="mt-3 max-w-[54ch] text-[15px] leading-relaxed text-pretty text-muted-foreground">{copy.text[page]}</p>

      <div className="mt-8 w-full max-w-lg overflow-hidden rounded-xl border bg-background text-left shadow-xs">
        <p className="border-b bg-muted/40 px-4 py-2.5 text-xs font-medium text-muted-foreground">
          {mode === 'OFF' ? 'To use it again' : `Where to change it in ${mode === 'SHOPIFY' ? 'Shopify' : 'WordPress'}`}
        </p>
        <ol className="divide-y">
          {steps.map((s) => {
            const to = href(s)
            const body = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-sm font-medium">
                    {s.trail.map((t, i) => (
                      <span key={t} className="inline-flex items-center gap-1">
                        {i > 0 && <ChevronRight className="size-3.5 text-muted-foreground/70" />}{t}
                      </span>
                    ))}
                  </span>
                  {s.note && <span className="mt-0.5 block text-[13px] text-muted-foreground">{s.note}</span>}
                </span>
                {to && <ExternalLink className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />}
              </>
            )
            return (
              <li key={s.trail.join('/')}>
                {to
                  ? <a href={to} target="_blank" rel="noreferrer" className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50">{body}</a>
                  : <div className="flex items-center gap-3 px-4 py-3">{body}</div>}
              </li>
            )
          })}
        </ol>
      </div>

      <div className="mt-7">
        {first
          ? <Button asChild><a href={first} target="_blank" rel="noreferrer"><BrandLogoFor value={mode} size={16} />{copy.open[page]} <ExternalLink /></a></Button>
          : <Button asChild><Link to="/admin/channels">{mode === 'OFF' ? copy.open[page] : `Connect ${copy.platform}`}</Link></Button>}
      </div>
      {mode !== 'OFF' && (
        <p className="mt-5 max-w-[54ch] text-[13px] text-pretty text-muted-foreground">
          Want customers to buy on this website instead? Choose Our store in <Link to="/admin/channels" className="font-medium text-foreground underline-offset-2 hover:underline">Sales channels</Link> and Theme and SEO come back to the menu.
        </p>
      )}
    </section>
  )
}

/** The page itself while customers buy on this website; otherwise the notice in its place. */
export function WebsiteGate({ page, children }: { page: Page; children: ReactNode }) {
  const { own, known } = useWebsiteMode()
  if (!known) return <PageLoading />
  if (!own) return <WebsiteOffNotice page={page} />
  return <>{children}</>
}
