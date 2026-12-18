import { type ReactNode, useLayoutEffect } from 'react'
import { Wordmark } from '@/components/brand/logo'
import { BrandLogo, type Brand } from '@/components/brand/brand-logo'
import { cn } from '@/lib/utils'
import { setBarColor } from '@/lib/bar-color'

/** The website (sign-in also opens on a store's own domain, where these pages are not the store's). */
const SITE = 'https://fullfilio.com'

/** The couriers and stores Fullfilio works with, as on the home page (their own logos, never drawn). */
const COURIERS: Brand[] = ['steadfast', 'pathao', 'redx', 'carrybee']
const STORES: Brand[] = ['shopify', 'woocommerce']

/**
 * The sign-in pages are always the website's light sky (18 Dec 2026, the owner: "like the front end cloud"; the website
 * has no black version), whatever the admin's theme. Kept as a hook so Clerk's form and the pages ask one place.
 */
export function useDarkPage(): boolean {
  return false
}

/** The phone's status and navigation bars take the sky's blue at the top of these pages. */
const BAR_COLOR = '#2f55c8'

function useBarColor() {
  useLayoutEffect(() => setBarColor(BAR_COLOR), [])
}

/** The home page's open sky behind the whole page: the owner's photo of clouds from above, a soft blue at the top. */
function Sky() {
  return (
    <div aria-hidden className="site-sky fixed inset-0 -z-10">
      <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgb(18_52_170/0.58)_0%,rgb(26_70_200/0.34)_38%,rgb(33_66_231/0.14)_68%,rgb(251_252_254/0.25)_100%)]" />
    </div>
  )
}

/** The heading of an auth page, centred at the top of the card. */
export function AuthHeading({ title, text }: { title: ReactNode; text?: ReactNode }) {
  return (
    <header className="mb-5 text-center">
      <h1 className="text-[18px] leading-[1.25] font-medium tracking-[-0.01em] text-balance">{title}</h1>
      {text && <p className="mt-1 text-[12.5px] leading-snug text-balance text-(--s-muted)">{text}</p>}
    </header>
  )
}

const HEADLINE = {
  signin: { title: 'Your orders are where you left them', text: 'Orders, couriers, fraud checks and real profit in one place' },
  signup: { title: 'Ready to grow your cash-on-delivery business?', text: 'Built for online sellers in Bangladesh' },
}

/**
 * Sign-in, sign-up and the password screens (18 Dec 2026, the owner: "like the front end cloud"): the home page's sky
 * fills the page, the white Fullfilio logo at the top, a short white headline on the blue, and the form in one white
 * card resting on the clouds; the couriers and stores Fullfilio works with under it and the links at the foot.
 * The same on a phone and a computer (narrower, the headline smaller). The app's own components inside the card take
 * the website's light colours (.site-auth in index.css), so they behave exactly as before.
 */
export function AuthShell({ children, footer, wide, className, panel = 'signin' }: {
  children: ReactNode; footer?: ReactNode; wide?: boolean; className?: string; panel?: 'signin' | 'signup'
}) {
  useBarColor()
  const head = HEADLINE[panel]
  return (
    <div className="site site-auth relative isolate flex min-h-dvh flex-col !bg-transparent" data-site-theme="light">
      <Sky />
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 pt-[max(18px,env(safe-area-inset-top))] sm:px-8 sm:pt-6">
        <a href={`${SITE}/`} aria-label="Fullfilio home" className="rounded-lg text-white focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none">
          <Wordmark className="h-[22px] sm:h-6" />
        </a>
        <a href={`${SITE}/`} className="rounded-md text-[12.5px] text-white/85 transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none">
          fullfilio.com
        </a>
      </header>

      <main className="flex flex-1 flex-col items-center px-4 pt-8 pb-8 sm:pt-12">
        <div className="max-w-[560px] text-center">
          <h2 className="text-[22px] leading-[1.15] font-medium tracking-[-0.02em] text-balance text-white [text-shadow:0_1px_24px_rgb(10_30_90/0.25)] sm:text-[32px] sm:leading-[1.1]">
            {head.title}
          </h2>
          <p className="mt-2 text-[12.5px] text-white/90 sm:text-[13px]">{head.text}</p>
        </div>

        <div className={cn('mt-6 w-full rounded-2xl border border-white/70 bg-white/92 p-5 text-(--s-fg) shadow-[0_1px_2px_rgb(14_21_37/0.05),0_24px_60px_-24px_rgb(30_58_138/0.45)] backdrop-blur-xl sm:mt-8 sm:p-8',
          wide ? 'max-w-[640px]' : 'max-w-[420px]', className)}>
          {children}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[12px] text-white [text-shadow:0_1px_12px_rgb(10_30_90/0.35)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="flex gap-1">{COURIERS.map((b) => <BrandLogo key={b} brand={b} size={16} />)}</span>
            Steadfast, Pathao, RedX and Carrybee
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="flex gap-1">{STORES.map((b) => <BrandLogo key={b} brand={b} size={16} />)}</span>
            Shopify and WooCommerce
          </span>
        </div>
      </main>

      <footer className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 px-5 pb-[max(18px,env(safe-area-inset-bottom))] text-[12px] text-white/90 [text-shadow:0_1px_12px_rgb(10_30_90/0.4)] [&_a:hover]:text-white">
        {footer ?? (
          <>
            <span>© {new Date().getFullYear()} Fullfilio</span>
            <a href={`${SITE}/privacy`}>Privacy</a>
            <a href={`${SITE}/terms`}>Terms</a>
            <a href={`${SITE}/contact`}>Help</a>
          </>
        )}
      </footer>
    </div>
  )
}

/**
 * "Signing out…" (and other waits on these pages) on the same sky, so leaving the admin and arriving at the sign-in page
 * look like one screen.
 */
export function AuthLoader({ label }: { label: string }) {
  useBarColor()
  return (
    <div className="site site-auth relative isolate flex min-h-dvh flex-col items-center justify-center gap-4 !bg-transparent" data-site-theme="light" role="status" aria-live="polite">
      <Sky />
      <Wordmark className="h-6 text-white" />
      <span className="flex items-center gap-2 text-[13px] text-white/90">
        <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none" aria-hidden />
        {label}
      </span>
    </div>
  )
}

/**
 * A small form page (password reset and similar): the sign-in look in the admin,
 * a plain card on the storefront (which carries the store's brand).
 */
export function AuthFrame({ admin, title, description, children }: { admin: boolean; title: string; description?: ReactNode; children: ReactNode }) {
  if (admin) {
    return (
      <AuthShell>
        <h1 className="text-[22px] leading-tight font-medium tracking-[-0.02em]">{title}</h1>
        {description && <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>}
        <div className="mt-6">{children}</div>
      </AuthShell>
    )
  }
  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <div className="rounded-2xl border bg-card p-6 shadow-xs">
        <h1 className="text-lg font-semibold tracking-[-0.01em]">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        <div className="mt-5">{children}</div>
      </div>
    </div>
  )
}
