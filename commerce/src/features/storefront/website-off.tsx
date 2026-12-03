import { useQuery } from '@tanstack/react-query'
import { ExternalLink, Unplug } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { ShopifyLogo, WooLogo } from '@/components/brand/platform-logos'
import { LoadingState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { useStoreConfig } from '@/hooks/use-store-config'
import { listChannels, type SalesChannel } from '@/services/channels'
import type { StoreMode } from '@/types/domain'

// The website Fullfilio builds (theme, SEO) is only seen when customers buy on it ("Where do customers buy?" in
// Sales channels = Our store). A business selling on Shopify or WooCommerce, or with no website, has it closed:
// its pages leave the menu, and opened anyway they say so and point to the store that is used instead.

/** Where customers buy. `own` stays true until the store's settings have loaded, so nothing flickers away. */
export function useWebsiteMode(): { mode: StoreMode; known: boolean; own: boolean } {
  const config = useStoreConfig()
  const mode = config.data?.storefront.mode ?? 'OWN'
  return { mode, known: config.data !== undefined, own: config.data === undefined || mode === 'OWN' }
}

type Page = 'theme' | 'seo'

const shopAdmin = (c: SalesChannel, page: Page): string => {
  const base = /^https?:\/\//.test(c.shop_domain) ? c.shop_domain.replace(/\/+$/, '') : `https://${c.shop_domain}`
  if (c.platform === 'SHOPIFY') return `${base}/admin/${page === 'theme' ? 'themes' : 'online_store/preferences'}`
  return `${base}/wp-admin/${page === 'theme' ? 'themes.php' : ''}`
}

const COPY: Record<Exclude<StoreMode, 'OWN'>, { platform: string; mark: ReactNode; theme: string; seo: string }> = {
  SHOPIFY: {
    platform: 'Shopify', mark: <ShopifyLogo className="size-6" />,
    theme: 'Customers buy on your Shopify store, so this website is closed and sends its visitors there. Nobody sees its theme. Change how your store looks in Shopify, under Online Store → Themes.',
    seo: 'Customers buy on your Shopify store, so this website is closed and Google shows your Shopify store instead. Set titles and descriptions in Shopify: each product\'s "Search engine listing", and Online Store → Preferences for the home page.',
  },
  WOOCOMMERCE: {
    platform: 'WooCommerce', mark: <WooLogo className="h-5 w-7" />,
    theme: 'Customers buy on your WordPress store, so this website is closed and sends its visitors there. Nobody sees its theme. Change how your store looks in WordPress, under Appearance → Themes.',
    seo: 'Customers buy on your WordPress store, so this website is closed and Google shows your WordPress store instead. Set titles and descriptions in WordPress (each product, or your SEO plugin).',
  },
  OFF: {
    platform: 'no website', mark: <Unplug className="size-5 text-muted-foreground" />,
    theme: 'You chose "No website" in Sales channels: orders come by phone, Facebook and walk-in, and this website is closed. Its theme is used again once you turn the website on there.',
    seo: 'You chose "No website" in Sales channels: orders come by phone, Facebook and walk-in, and this website is closed, so search engines are not shown it. Its SEO is used again once you turn the website on there.',
  },
}

/** In place of the Theme or SEO page while the website is closed. */
export function WebsiteOffNotice({ page, onShowAnyway }: { page: Page; onShowAnyway: () => void }) {
  const { mode } = useWebsiteMode()
  const config = useStoreConfig()
  const away = mode === 'SHOPIFY' || mode === 'WOOCOMMERCE'
  const channels = useQuery({ queryKey: ['sales-channels'], queryFn: listChannels, enabled: away })
  if (mode === 'OWN') return null
  const copy = COPY[mode]
  const shop = away
    ? (channels.data ?? []).filter((c) => c.platform === mode && c.status !== 'DISCONNECTED').sort((a, b) => Number(b.in_use) - Number(a.in_use))[0]
    : undefined
  const name = config.data?.store.name ?? 'This business'
  const title = mode === 'OFF' ? `${name} has no website` : `${name} sells on ${copy.platform}`

  return (
    <section className="mx-auto max-w-2xl rounded-2xl border bg-card px-5 py-7 shadow-xs sm:px-8 sm:py-9">
      <div className="flex size-11 items-center justify-center rounded-xl border bg-background shadow-xs">{copy.mark}</div>
      <h1 className="mt-4 text-lg font-semibold tracking-[-0.01em] text-balance">{title}</h1>
      <p className="mt-1.5 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">{copy[page]}</p>
      {shop && <p className="mt-3 text-[13px] text-muted-foreground">Your store: <span className="font-medium text-foreground">{shop.shop_domain.replace(/^https?:\/\//, '')}</span></p>}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {shop && (
          <Button size="sm" asChild>
            <a href={shopAdmin(shop, page)} target="_blank" rel="noreferrer">
              {page === 'theme' ? `${copy.platform} themes` : `SEO in ${copy.platform}`} <ExternalLink />
            </a>
          </Button>
        )}
        <Button size="sm" variant={shop ? 'outline' : 'default'} asChild><Link to="/admin/channels">Where customers buy</Link></Button>
        <button type="button" onClick={onShowAnyway} className="ml-1 text-[13px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
          Open the {page === 'theme' ? 'theme' : 'SEO page'} anyway
        </button>
      </div>
    </section>
  )
}

/** The page itself while customers buy on this website; otherwise the notice, with a way to open the page anyway. */
export function WebsiteGate({ page, children }: { page: Page; children: ReactNode }) {
  const { own, known } = useWebsiteMode()
  const [anyway, setAnyway] = useState(false)
  if (!known) return <LoadingState />
  if (!own && !anyway) return <WebsiteOffNotice page={page} onShowAnyway={() => setAnyway(true)} />
  return <>{children}</>
}
