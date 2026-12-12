import { MessagesSquare, RotateCcw, ShieldCheck, Store, Truck, Wallet } from 'lucide-react'
import { type ReactNode, useEffect, useLayoutEffect, useState } from 'react'
import { Logo, LogoMark } from '@/components/brand/logo'
import { LabelTag } from '@/features/site/parcel-label'
import { cn } from '@/lib/utils'
import { setBarColor } from '@/lib/bar-color'
import { BrandLogo, type Brand } from '@/components/brand/brand-logo'

/** The website (sign-in also opens on a store's own domain, where these pages are not the store's). */
const SITE = 'https://fullfilio.com'

/** What Fullfilio does (sign-in). Facts only: no made-up counts. */
const TILES = [
  { icon: Truck, title: 'Steadfast · Pathao · RedX · Carrybee', text: 'Couriers booked in bulk', logos: ['steadfast', 'pathao', 'redx', 'carrybee'] as Brand[] },
  { icon: ShieldCheck, title: 'Fake-order check', text: 'Courier success rate on every order', logos: undefined as Brand[] | undefined },
  { icon: MessagesSquare, title: 'Messenger · Instagram · WhatsApp', text: 'One inbox for every chat', logos: ['messenger', 'instagram'] as Brand[] },
  { icon: Store, title: 'Shopify · WooCommerce', text: 'Orders and stock in sync', logos: ['shopify', 'woocommerce'] as Brand[] },
  { icon: Wallet, title: 'Real profit', text: 'After courier and ad costs' },
  { icon: RotateCcw, title: 'Returns and RTS', text: 'Every parcel followed home' },
]

/** What sellers come to Fullfilio for (sign-up): our own messages, so no quote marks. */
const PROMISES = [
  { icon: ShieldCheck, line: 'Stop fake COD orders before you ship', text: 'A courier history check on every order' },
  { icon: Truck, line: 'Book 100 parcels to Steadfast, Pathao or RedX in one click', text: 'Bulk booking with live progress' },
  { icon: Wallet, line: 'See the real profit of every order after courier and ad costs', text: 'On your dashboard from the day you approve' },
  { icon: MessagesSquare, line: 'Answer Messenger, Instagram and WhatsApp in one place', text: 'And create the order right from the chat' },
]

/** Follows the page's dark class (the admin theme), which can change while the page is open. */
export function useDarkPage(): boolean {
  const [dark, setDark] = useState(() => typeof document !== 'undefined' && document.documentElement.classList.contains('dark'))
  useEffect(() => {
    const root = document.documentElement
    setDark(root.classList.contains('dark'))
    const watch = new MutationObserver(() => setDark(root.classList.contains('dark')))
    watch.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => watch.disconnect()
  }, [])
  return dark
}

/**
 * The panel on the right (large screens), redesigned with unslop (by Damir Sokolovsky, CC BY 4.0) like
 * the website: the warm near-black of the packing table at dusk, a courier-label tag, the headline and
 * what Fullfilio does as a quiet list, held in the middle of the panel (no parcel picture since 6 Dec
 * 2026). One screen high; it stays in view while a long form on the left scrolls.
 */
function BrandPanel({ kind }: { kind: 'signin' | 'signup' }) {
  return (
    <div data-site-theme="dark"
      className="site relative isolate hidden overflow-hidden rounded-[20px] border border-(--s-line) bg-(--s-bg) p-10 text-(--s-fg) lg:sticky lg:top-4 lg:order-first lg:flex lg:h-[calc(100dvh-2rem)] lg:flex-col lg:justify-between lg:self-start xl:p-12">
      <div>
        <LabelTag className="self-start">{kind === 'signin' ? 'Sign in' : 'Sign up'}</LabelTag>
        <h2 className="mt-6 max-w-md text-[30px] leading-[1.12] font-medium tracking-[-0.025em] text-balance xl:text-[36px]">
          {kind === 'signin' ? 'Your orders are where you left them' : 'Ready to grow your cash-on-delivery business?'}
        </h2>
        {kind === 'signup' && <p className="mt-3 text-[14px] text-(--s-muted)">Built for online sellers in Bangladesh</p>}
      </div>
      {kind === 'signin' ? (
        <ul className="mt-10 grid max-w-lg grid-cols-2 gap-x-8 gap-y-6 border-t border-(--s-line) pt-8">
          {TILES.map((t) => (
            <li key={t.title} className="flex gap-3">
              {t.logos ? null : <t.icon className="mt-0.5 size-4 shrink-0 text-(--s-muted)" strokeWidth={1.5} aria-hidden />}
              <span className="min-w-0">
                {t.logos && <span className="mb-1.5 flex gap-1">{t.logos.map((b) => <BrandLogo key={b} brand={b} size={18} />)}</span>}
                <span className="block text-[13px] leading-snug font-medium">{t.title}</span>
                <span className="mt-1 block text-[12px] leading-snug text-(--s-muted)">{t.text}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="mt-10 grid max-w-md gap-5 border-t border-(--s-line) pt-8">
          {PROMISES.map((p) => (
            <li key={p.line} className="flex gap-3">
              <p.icon className="mt-0.5 size-4 shrink-0 text-(--s-muted)" strokeWidth={1.5} aria-hidden />
              <span className="min-w-0">
                <span className="block text-[14px] leading-snug">{p.line}</span>
                <span className="mt-1 block text-[12px] leading-snug text-(--s-muted)">{p.text}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The page's own colour for the phone's status and navigation bars (they showed the logo's blue above and below). */
const BAR_COLOR = { dark: '#12110f', light: '#f7f4ee' }

function useBarColor(dark: boolean) {
  useLayoutEffect(() => {
    return setBarColor(dark ? BAR_COLOR.dark : BAR_COLOR.light)
  }, [dark])
}

/** Phones only: the heading of an auth page, centred under the icon (the owner's reference, 12 Dec 2026). */
export function AuthHeading({ title, text }: { title: ReactNode; text?: ReactNode }) {
  return (
    <header className="mb-6 text-center lg:hidden">
      <h1 className="text-[18px] leading-[1.25] font-medium tracking-[-0.01em] text-balance">{title}</h1>
      {text && <p className="mt-1 text-[12.5px] leading-snug text-balance text-(--s-muted)">{text}</p>}
    </header>
  )
}

/**
 * Sign-in, sign-up and the password screens. Large screens (12 Dec 2026, the owner's reference picture): the warm
 * dark panel inset on the left (its headline at the top, what Fullfilio does at the foot), the logo and the form on the
 * page on the right. Phones and tablets (12 Dec 2026, the owner's
 * reference): one calm page, the Fullfilio icon centred on top, the centred heading and form in the
 * middle, the links at the foot; the phone's bars take the page's colour. The website's look (.site-auth in index.css): light or
 * dark follows the admin's theme; the panel and the header are always the dark version.
 */
export function AuthShell({ children, footer, wide, className, panel = 'signin' }: {
  children: ReactNode; footer?: ReactNode; wide?: boolean; className?: string; panel?: 'signin' | 'signup'
}) {
  const dark = useDarkPage()
  useBarColor(dark)
  return (
    <div className="site site-auth flex min-h-dvh flex-col lg:p-4" data-site-theme={dark ? 'dark' : 'light'}>
      <div className="mx-auto grid w-full max-w-[1400px] flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="flex flex-col px-6 pt-[max(24px,env(safe-area-inset-top))] pb-[max(20px,env(safe-area-inset-bottom))] sm:px-10 lg:min-h-[calc(100dvh-2rem)] lg:py-8">
          <div className={cn('mx-auto flex w-full flex-1 flex-col justify-center max-lg:pt-8 max-lg:pb-12', wide ? 'max-w-[560px]' : 'max-w-[380px] max-lg:max-w-[340px]', className)}>
            <a href={`${SITE}/`} className="mx-auto mb-4 w-fit rounded-[8px] focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none lg:hidden" aria-label="Fullfilio home">
              <LogoMark className="size-8" />
            </a>
            <a href={`${SITE}/`} className="mb-8 hidden w-fit rounded-lg text-(--s-fg) focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none lg:block" aria-label="Fullfilio home">
              <Logo />
            </a>
            {children}
          </div>
          {footer ? (
            <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[12px] text-(--s-muted) lg:mt-10">{footer}</div>
          ) : (
            <>
              {/* Phones (the owner's reference): the links spread across the foot of the page. */}
              <div className="flex items-center justify-between gap-3 text-[11px] text-(--s-muted) lg:hidden">
                <span>Fullfilio © {new Date().getFullYear()}</span>
                <a href={`${SITE}/privacy`} className="hover:text-(--s-fg)">Privacy Policy</a>
                <a href={`${SITE}/terms`} className="hover:text-(--s-fg)">Terms</a>
                <a href={`${SITE}/contact`} className="hover:text-(--s-fg)">Help</a>
              </div>
              <div className="mt-10 hidden flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[12px] text-(--s-muted) lg:flex">
                <span>© {new Date().getFullYear()} Fullfilio</span>
                <a href={`${SITE}/privacy`} className="hover:text-(--s-fg)">Privacy</a>
                <a href={`${SITE}/terms`} className="hover:text-(--s-fg)">Terms</a>
                <a href={`${SITE}/contact`} className="hover:text-(--s-fg)">Help</a>
              </div>
            </>
          )}
        </div>
        <BrandPanel kind={panel} />
      </div>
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
        <h1 className="text-[26px] leading-tight font-medium tracking-[-0.025em] max-lg:text-center max-lg:text-[24px]">{title}</h1>
        {description && <p className="mt-2 text-sm text-muted-foreground max-lg:text-center">{description}</p>}
        <div className="mt-8">{children}</div>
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
