import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, MessageCircle, PlayCircle, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { BrandLogo } from '@/components/brand/brand-logo'
import { DashboardDemo } from '@/features/site/dashboard-demo'
import { IntegrationDemo } from '@/features/site/integration-demo'
import { SiteFooter, SiteHeader, SiteRoot, useSiteHead } from '@/features/site/site-chrome'
import { trackSite } from '@/features/site/site-pixel'
import { CourierBooking, FraudCheck, InsightsMock, OrdersBoard } from '@/features/site/mockups'
import { Cloud, Mascot } from '@/features/site/mascot'
import { ThemeEditorDemo } from '@/features/site/theme-editor-demo'
import { TourVideo } from '@/features/site/tour-video'
import { cn } from '@/lib/utils'
import { offerPeriod, signupOptions } from '@/services/onboarding'

// The Fullfilio product site, light and airy since 14 Dec 2026 (the owner's reference): a sky-blue morning over the
// headline, the app as the picture, one deep blue band with the facts, cards for what it does, a showcase with tabs,
// three steps, the plans, questions and a closing card, then the large wordmark in the footer. Every feature and figure
// shown here is true of the app; the wording and drawings are Fullfilio's own.

// Sections slide in as they scroll into view. Made as HTML at build time (src/site-prerender.tsx)
// they are simply shown, and so is a page drawn over that HTML: text is never hidden from a crawler.
const shownAtStart = typeof document === 'undefined' || !!document.getElementById('root')?.hasAttribute('data-prerendered')

function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [shown, setShown] = useState(shownAtStart)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') { setShown(true); return }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setShown(true); io.disconnect() } }, { rootMargin: '0px 0px -10% 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return { ref, className: cn('transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none', shown ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0') }
}

function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const r = useReveal<HTMLDivElement>()
  return <div ref={r.ref} className={cn(r.className, className)}>{children}</div>
}

const pill = 'inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-medium transition-[background-color,box-shadow,transform] active:scale-[0.98]'
const primary = cn(pill, 'bg-(--s-cta) text-(--s-cta-fg) shadow-[0_8px_24px_-10px_rgb(33_66_231/0.7)] hover:bg-(--s-cta-hover)')
const secondary = cn(pill, 'border border-(--s-line-strong) bg-(--s-card) text-(--s-fg) shadow-(--s-card-shadow) hover:bg-(--s-raised)')

/** A heading in two tones: what it is, then the quieter second half. */
function Title({ a, b, className, center }: { a: ReactNode; b: ReactNode; className?: string; center?: boolean }) {
  return (
    <h2 className={cn('text-[32px] leading-[1.06] font-medium tracking-[-0.03em] text-balance sm:text-[48px]', center && 'mx-auto text-center', className)}>
      {a} <span className="text-(--s-subtle)">{b}</span>
    </h2>
  )
}

function Eyebrow({ children, center }: { children: ReactNode; center?: boolean }) {
  return <p className={cn('text-[13px] font-medium text-(--s-accent)', center && 'text-center')}>{children}</p>
}

export default function MarketingHome() {
  useSiteHead('Fullfilio')
  useEffect(() => {
    // Arriving from another page at /#section: scroll once the section exists.
    const id = window.location.hash.slice(1)
    if (id) window.setTimeout(() => document.getElementById(id)?.scrollIntoView(), 120)
  }, [])
  return (
    <SiteRoot>
      <SiteHeader />

      <main id="top">
        {/* Hero: a morning sky, the headline in two tones, two actions, then the app itself. */}
        <section className="site-sky relative overflow-hidden" id="product">
          <Cloud className="pointer-events-none absolute top-32 left-[4%] hidden w-40 md:block" />
          <Cloud className="pointer-events-none absolute top-20 right-[8%] hidden w-32 md:block" />
          <Cloud className="pointer-events-none absolute top-[22rem] right-[2%] hidden w-24 opacity-70 lg:block" />
          <div className="relative mx-auto max-w-6xl px-5 pt-14 text-center sm:pt-20">
            <Link to="/start" className="inline-flex items-center gap-2 rounded-full bg-white/70 py-1 pr-3 pl-1 text-[12px] text-(--s-fg2) shadow-[0_1px_2px_rgb(13_20_38/0.06)] backdrop-blur hover:text-(--s-fg)">
              <span className="rounded-full bg-(--s-accent) px-2 py-0.5 text-[11px] font-medium text-white">New</span>
              Fullfilio AI answers your Messenger chats
              <ArrowRight className="size-3.5" />
            </Link>
            <h1 className="mx-auto mt-6 max-w-[760px] text-[40px] leading-[1.05] font-semibold tracking-[-0.045em] text-balance text-(--s-fg) sm:text-[64px]">
              Every COD order, <br className="hidden sm:block" />from chat to doorstep.
            </h1>
            <p className="mx-auto mt-5 max-w-[30rem] text-[15px] leading-relaxed text-(--s-fg2) sm:text-[16px]">
              Orders, calls, couriers, fraud checks and stock for cash-on-delivery sellers in Bangladesh, in one calm place.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link to="/start" className={primary}>Start for free</Link>
              <a href="#tour" className={secondary}><PlayCircle className="size-4 text-(--s-muted)" />Watch the tour · 0:38</a>
            </div>
            <p className="mt-4 text-[12px] text-(--s-muted)">Works with Steadfast, Pathao, RedX, Carrybee, Shopify and WooCommerce</p>
          </div>
          <div className="relative mx-auto max-w-5xl px-5 pt-12 pb-10 sm:pt-14">
            <Mascot className="absolute -top-4 right-2 z-10 w-20 sm:-top-10 sm:-right-6 sm:w-28" />
            <Reveal className="rounded-[18px] border border-white/80 bg-white/55 p-1.5 shadow-[0_30px_90px_-40px_rgb(33_66_231/0.45)] backdrop-blur-sm sm:p-2 dark:border-white/10 dark:bg-white/5">
              <DashboardDemo />
            </Reveal>
          </div>
          <div className="relative mx-auto max-w-6xl px-5 pb-20">
            <p className="text-center text-[13px] text-(--s-muted)">Works with the couriers and stores you already use</p>
            <ul className="mt-5 flex flex-wrap items-center justify-center gap-x-8 gap-y-4 text-[14px] font-medium text-(--s-fg2)">
              {([['steadfast', 'Steadfast'], ['pathao', 'Pathao'], ['redx', 'RedX'], ['carrybee', 'Carrybee'], ['shopify', 'Shopify'], ['woocommerce', 'WooCommerce'], ['bkash', 'bKash']] as const).map(([b, n]) => (
                <li key={b} className="inline-flex items-center gap-2"><BrandLogo brand={b} size={20} />{n}</li>
              ))}
            </ul>
          </div>
        </section>

        {/* The deep blue band: why, in one paragraph, and four facts. */}
        <section className="site-band text-white">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:py-28">
            <Reveal>
              <p className="text-[13px] font-medium text-white/60">Why Fullfilio</p>
              <p className="mt-5 max-w-[920px] text-[26px] leading-[1.25] font-medium tracking-[-0.02em] text-balance sm:text-[38px]">
                Fake orders and returned parcels eat your profit. <span className="text-white/55">Fullfilio checks every number against courier history, books a day's parcels at once and shows what each order really earned.</span>
              </p>
            </Reveal>
            <div className="mt-14 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-white/15 lg:grid-cols-4">
              {[
                ['4', 'couriers connected', 'Steadfast, Pathao, RedX and Carrybee'],
                ['2,000', 'courier checks a month', 'free on every plan'],
                ['1 click', 'to book in bulk', 'labels printed, parcels tracked'],
                ['2-way', 'store sync', 'Shopify and WooCommerce'],
              ].map(([n, t, d]) => (
                <Reveal key={t} className="bg-[#1534c9]/60 p-5 backdrop-blur sm:p-6">
                  <p className="text-[36px] leading-none font-medium tracking-[-0.03em] tabular-nums sm:text-[48px]">{n}</p>
                  <p className="mt-3 text-[14px] font-medium">{t}</p>
                  <p className="mt-1 text-[13px] text-white/60">{d}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* What it does: four cards, each with the app's own screen. */}
        <section id="features" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-5 py-24 sm:py-28">
            <Reveal>
              <Eyebrow>What it does</Eyebrow>
              <Title className="mt-3 max-w-3xl" a="Orders, couriers, fraud and profit." b="One app for all of it." />
            </Reveal>
            <div className="mt-14 grid gap-4 md:grid-cols-2">
              <FeatureCard id="orders" title="Every order in one list" text="Website, Facebook, Shopify and WooCommerce orders land together. Call, note, merge duplicates and approve in a click."><OrdersBoard /></FeatureCard>
              <FeatureCard id="couriers" title="Book every courier from one screen" text="Steadfast, Pathao, RedX and Carrybee in bulk, with labels, scanning and every delivery followed to the end."><CourierBooking /></FeatureCard>
              <FeatureCard id="fraud" title="Stop fake orders before they ship" text="See how often a customer accepts parcels before you send another. Ask risky orders for an advance."><FraudCheck /></FeatureCard>
              <FeatureCard id="insights" title="See the real profit of every order" text="Delivered, returned and paid, next to courier and ad costs. Know which products and ads make money."><InsightsMock /></FeatureCard>
            </div>
          </div>
        </section>

        <Showcase />

        {/* Three steps to the first parcel. */}
        <section className="border-t border-(--s-line)">
          <div className="mx-auto max-w-6xl px-5 py-24 sm:py-28">
            <Reveal className="grid gap-6 md:grid-cols-[1fr_1fr] md:items-end">
              <div>
                <Eyebrow>Getting started</Eyebrow>
                <Title className="mt-3" a="Open today." b="Ship tomorrow." />
              </div>
              <p className="max-w-md text-[16px] leading-relaxed text-(--s-fg2) md:justify-self-end">Our team sets your business up with you. Real people help you connect your store and couriers.</p>
            </Reveal>
            <ol className="mt-12 grid gap-4 md:grid-cols-3">
              {[
                ['Request your account', 'Send us a message on WhatsApp from the sign-up page. We open your business and send your login.'],
                ['Connect store and courier', 'Shopify, WooCommerce or your own Fullfilio store, then Steadfast, Pathao, RedX or Carrybee.'],
                ['Approve, book, ship', 'Orders come in, the fraud check runs, you approve and book the day\'s parcels in one go.'],
              ].map(([t, d], i) => (
                <Reveal key={t} className="rounded-[20px] border border-(--s-line) bg-(--s-card) p-6 shadow-(--s-card-shadow)">
                  <span className="grid size-9 place-items-center rounded-full bg-(--s-accent)/10 font-mono text-[13px] font-medium text-(--s-accent)">{i + 1}</span>
                  <p className="mt-6 text-[17px] font-medium tracking-[-0.01em]">{t}</p>
                  <p className="mt-2 text-[14px] leading-relaxed text-(--s-fg2)">{d}</p>
                </Reveal>
              ))}
            </ol>
          </div>
        </section>

        <Pricing />
        <Faq />

        {/* Closing card */}
        <section>
          <div className="mx-auto max-w-6xl px-5 pb-24">
            <Reveal className="site-cta-card relative overflow-hidden rounded-[28px] border border-(--s-line) px-6 py-16 text-center sm:py-20">
              <h2 className="relative mx-auto max-w-2xl text-[36px] leading-[1.04] font-medium tracking-[-0.03em] text-balance sm:text-[56px]">
                Ship more. <span className="text-(--s-subtle)">Return less.</span>
              </h2>
              <p className="relative mx-auto mt-5 max-w-md text-[16px] text-(--s-fg2)">From the first order to a delivered parcel, with the true profit of each one</p>
              <div className="relative mt-8 flex flex-wrap justify-center gap-3">
                <Link to="/start" className={primary}>Start for free</Link>
                <Link to="/contact" className={secondary}><MessageCircle className="size-4 text-(--s-muted)" />Talk to us</Link>
              </div>
            </Reveal>
          </div>
        </section>
      </main>

      <SiteFooter />
    </SiteRoot>
  )
}

function FeatureCard({ id, title, text, children }: { id: string; title: string; text: string; children: ReactNode }) {
  return (
    <Reveal>
      <article id={id} className="flex h-full scroll-mt-24 flex-col overflow-hidden rounded-[22px] border border-(--s-line) bg-(--s-card) shadow-(--s-card-shadow)">
        <div className="site-card-glow relative h-[280px] overflow-hidden px-5 pt-6 sm:h-[300px]" aria-hidden>
          <div className="pointer-events-none origin-top-left scale-[0.92] select-none">{children}</div>
          <span className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-(--s-card) to-transparent" />
        </div>
        <div className="p-6 pt-4">
          <h3 className="text-[19px] font-medium tracking-[-0.01em]">{title}</h3>
          <p className="mt-2 text-[14px] leading-relaxed text-(--s-fg2)">{text}</p>
        </div>
      </article>
    </Reveal>
  )
}

const SHOWCASE = [
  { id: 'tour', label: 'Product tour', title: 'One order, start to finish, in 38 seconds' },
  { id: 'integrations', label: 'Shopify & WooCommerce', title: 'Keep your store, run the rest here' },
  { id: 'store', label: 'Your own store', title: 'Build a store with a visual editor and your own domain' },
] as const
type ShowId = (typeof SHOWCASE)[number]['id']

/** More than order lists: the tour, the store sync and the store editor behind one row of tabs. */
function Showcase() {
  const [tab, setTab] = useState<ShowId>('tour')
  useEffect(() => {
    // /#integrations and /#store open their tab.
    const pick = () => {
      const h = window.location.hash.slice(1)
      if (SHOWCASE.some((s) => s.id === h)) setTab(h as ShowId)
    }
    pick()
    window.addEventListener('hashchange', pick)
    return () => window.removeEventListener('hashchange', pick)
  }, [])
  const current = SHOWCASE.find((s) => s.id === tab)!
  return (
    <section id="tour" className="scroll-mt-20 border-t border-(--s-line) bg-(--s-panel)/50">
      <span id="integrations" className="block scroll-mt-20" aria-hidden />
      <span id="store" className="block scroll-mt-20" aria-hidden />
      <div className="mx-auto max-w-6xl px-5 py-24 sm:py-28">
        <Reveal className="text-center">
          <Eyebrow center>See it work</Eyebrow>
          <Title center className="mt-3 max-w-2xl" a="More than" b="an order list." />
          <div role="tablist" aria-label="Showcase" className="mx-auto mt-8 inline-flex max-w-full gap-1 overflow-x-auto rounded-full border border-(--s-line) bg-(--s-card) p-1 shadow-(--s-card-shadow) no-scrollbar">
            {SHOWCASE.map((s) => (
              <button key={s.id} type="button" role="tab" aria-selected={tab === s.id} onClick={() => setTab(s.id)}
                className={cn('h-9 shrink-0 rounded-full px-4 text-[13px] font-medium whitespace-nowrap transition-colors',
                  tab === s.id ? 'bg-(--s-fg) text-(--s-bg)' : 'text-(--s-muted) hover:text-(--s-fg)')}>
                {s.label}
              </button>
            ))}
          </div>
          <p className="mt-5 text-[15px] text-(--s-fg2)">{current.title}</p>
        </Reveal>
        <div className="mt-10" key={tab}>
          <div className="expand-in">
            {tab === 'tour' ? <TourVideo /> : tab === 'integrations' ? <IntegrationDemo /> : <ThemeEditorDemo />}
          </div>
        </div>
      </div>
    </section>
  )
}

function Pricing() {
  const q = useQuery({ queryKey: ['signup-options'], queryFn: signupOptions, staleTime: 5 * 60_000 })
  const plans = q.data?.plans ?? []
  // A visitor who reached the prices (for "saw pricing" audiences): once per visit to the page.
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      seen.disconnect()
      trackSite('ViewContent', { content_name: 'Pricing' })
    }, { threshold: 0.3 })
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  return (
    <section ref={ref} id="pricing" className="scroll-mt-20 border-t border-(--s-line)">
      <div className="mx-auto max-w-6xl px-5 py-24 sm:py-28">
        <Reveal className="text-center">
          <Eyebrow center>Pricing</Eyebrow>
          <Title center className="mt-3 max-w-2xl" a="Plans by" b="orders a month." />
          <p className="mx-auto mt-5 max-w-md text-[16px] text-(--s-fg2)">Start on the plan that fits today and change it any time. Prices are in taka.</p>
        </Reveal>
        <div className={cn('mt-14 grid gap-4', plans.length >= 3 ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
          {q.isLoading && [0, 1, 2].map((i) => <div key={i} className="h-80 rounded-[22px] border border-(--s-line) bg-(--s-tint)" />)}
          {plans.map((p) => {
            const highlight = p.code === q.data?.default_plan
            return (
              <div key={p.code} className={cn('relative flex flex-col overflow-hidden rounded-[22px] border p-6 shadow-(--s-card-shadow)',
                highlight ? 'site-plan-on border-(--s-accent)/40' : 'border-(--s-line) bg-(--s-card)')}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[16px] font-medium">{p.name}</p>
                  {highlight ? <span className="rounded-full bg-(--s-accent) px-2.5 py-0.5 text-[11px] font-medium text-white">Recommended</span>
                    : p.trial_days && !p.offer?.trial_price ? <span className="font-mono text-[12px] text-(--s-muted)">{p.trial_days}-day trial</span> : null}
                </div>
                {p.description && <p className="mt-1 text-[13px] text-(--s-muted)">{p.description}</p>}
                <p className="mt-6"><span className="text-[44px] leading-none font-medium tracking-[-0.03em] tabular-nums">৳{Number(p.price).toLocaleString('en-IN')}</span><span className="text-[13px] text-(--s-muted)"> / {p.billing_interval === 'YEAR' ? 'year' : 'month'}</span></p>
                {p.offer && (p.offer.first_price != null || !!p.offer.trial_price) && (
                  <p className="mt-3 text-[13px] text-(--s-accent)">
                    {p.offer.trial_price
                      ? `৳${Number(p.offer.trial_price).toLocaleString('en-IN')} for ${offerPeriod(p.offer, p.trial_days)}`
                      : `${p.trial_days ? `${p.trial_days} days free, then ` : 'Start for '}৳${Number(p.offer.first_price).toLocaleString('en-IN')} for your first ${p.offer.first_periods > 1 ? `${p.offer.first_periods} months` : 'month'}`}
                    {p.offer.setup_fee ? `, then a one-time ৳${Number(p.offer.setup_fee).toLocaleString('en-IN')} fee + the plan price` : ''}
                  </p>
                )}
                <Link to={`/start?plan=${encodeURIComponent(p.code)}`} className={cn('mt-6 w-full', highlight ? primary : secondary)}>Choose {p.name}</Link>
                <ul className="mt-6 flex-1 space-y-2.5 border-t border-(--s-line) pt-6 text-[13px] text-(--s-fg2)">
                  {(p.features ?? []).slice(0, 8).map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-(--s-accent)" strokeWidth={2} />{f}</li>)}
                </ul>
              </div>
            )
          })}
          {!q.isLoading && !plans.length && <p className="text-[13px] text-(--s-muted)">Plans are being updated. <Link to="/start" className="text-(--s-fg) underline">Contact us</Link> to get started.</p>}
        </div>
        {q.data?.order_fee && <p className="mt-6 text-center text-[13px] text-(--s-muted)">Plus ৳{q.data.order_fee.fee} per approved order{q.data.order_fee.free_per_month ? ` after the first ${q.data.order_fee.free_per_month} each month` : ''}.</p>}
      </div>
    </section>
  )
}

const FAQ: Array<[string, string]> = [
  ['Which couriers work with Fullfilio?', 'Steadfast, Pathao, RedX and Carrybee: connect your account, book parcels in bulk, print labels and get every status back. Any other courier can be added by hand.'],
  ['Do I need Shopify or WooCommerce?', 'No. Fullfilio works on its own, with your own Fullfilio store if you want one. If you sell on Shopify or WooCommerce, orders, stock, prices and statuses sync both ways.'],
  ['How does the fraud check work?', 'Before you ship, Fullfilio looks up the customer\'s number across courier history and shows how often they accept their parcels. Up to 2,000 checks a month are free.'],
  ['Can my team use it?', 'Yes. Add moderators, call agents, packers and managers, and give each person only what they need. Check-in, breaks and call tracking are built in.'],
  ['Is there a phone app?', 'Fullfilio installs on your phone from the browser, opens on your dashboard and can notify you of every new order.'],
  ['How do I pay?', 'In taka, by bKash, PayStation or SSLCommerz. Change or renew your plan any time from Billing.'],
]

function Faq() {
  return (
    <section id="faq" className="scroll-mt-20 border-t border-(--s-line)">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-24 sm:py-28 md:grid-cols-[1fr_1.4fr] md:gap-16">
        <Reveal>
          <Eyebrow>Questions</Eyebrow>
          <Title className="mt-3" a="Questions," b="answered." />
          <p className="mt-5 max-w-sm text-[15px] text-(--s-fg2)">Something else? <Link to="/contact" className="text-(--s-fg) underline underline-offset-4">Ask us</Link> and a person answers.</p>
        </Reveal>
        <div className="divide-y divide-(--s-line) border-y border-(--s-line)">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group py-1">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[16px] font-medium [&::-webkit-details-marker]:hidden">
                {q}
                <Plus className="size-4 shrink-0 text-(--s-muted) transition-transform duration-300 group-open:rotate-45" />
              </summary>
              <p className="pb-5 text-[15px] leading-relaxed text-(--s-fg2)">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
