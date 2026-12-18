import { useQuery } from '@tanstack/react-query'
import { Check, MessageCircle, PlayCircle } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { BrandLogo } from '@/components/brand/brand-logo'
import { DashboardDemo } from '@/features/site/dashboard-demo'
import { IntegrationDemo } from '@/features/site/integration-demo'
import { SiteFooter, SiteHeader, SiteRoot, useSiteHead } from '@/features/site/site-chrome'
import { trackSite } from '@/features/site/site-pixel'
import { CourierBooking, FraudCheck, InsightsMock, OrdersBoard } from '@/features/site/mockups'
import { LabelTag } from '@/features/site/parcel-label'
import { ThemeEditorDemo } from '@/features/site/theme-editor-demo'
import { TourVideo } from '@/features/site/tour-video'
import { cn } from '@/lib/utils'
import { offerPeriod, signupOptions } from '@/services/onboarding'

// The Fullfilio product site, redesigned with unslop (by Damir Sokolovsky, CC BY 4.0): the packing
// table at dusk. A warm near-black by default with a warm paper white version, quiet chrome and the
// brand blue used rarely; the app itself is the picture (no parcel label since 6 Dec 2026). Every
// feature shown here exists in the app.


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
  return { ref, className: cn('transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none', shown ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0') }
}

function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const r = useReveal<HTMLDivElement>()
  return <div ref={r.ref} className={cn(r.className, className)}>{children}</div>
}

export default function MarketingHome() {
  const plans = useQuery({ queryKey: ['signup-options'], queryFn: signupOptions, staleTime: 5 * 60_000 }).data?.plans
  useSiteHead('Fullfilio', plans?.map((p) => ({ name: p.name, price: Number(p.price), interval: p.billing_interval })))
  useEffect(() => {
    // Arriving from another page at /#section: scroll once the section exists.
    const id = window.location.hash.slice(1)
    if (id) window.setTimeout(() => document.getElementById(id)?.scrollIntoView(), 120)
  }, [])
  return (
    <SiteRoot>
      <SiteHeader />

      <main id="top">
        {/* Hero: the headline, then the app below it. */}
        <section className="relative overflow-hidden" id="product">
          <div className="relative mx-auto max-w-6xl px-5 pt-14 sm:pt-24 lg:pt-28">
            <h1 className="max-w-[720px] text-[40px] leading-[1.05] font-medium tracking-[-0.03em] text-balance sm:text-[64px] sm:leading-[1.04]">
              Order management for COD sellers in Bangladesh
            </h1>
            <p className="mt-6 max-w-[34rem] text-[17px] leading-relaxed text-(--s-fg2) sm:text-[19px]">
              Orders, calls, couriers, fraud checks and stock for online sellers on Facebook, Shopify and WooCommerce, from the first message to a delivered parcel
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/start" className="inline-flex h-11 items-center rounded-[10px] bg-(--s-cta) px-5 text-sm font-medium text-(--s-cta-fg) hover:bg-(--s-cta-hover) btn-3d btn-3d-site">Start for free</Link>
              <a href="#tour" className="inline-flex h-11 items-center gap-2 rounded-[10px] border border-(--s-line-strong) bg-(--s-card) px-5 text-sm font-medium text-(--s-fg) hover:bg-(--s-raised) btn-3d btn-3d-site-ghost"><PlayCircle className="size-4 text-(--s-muted)" />Watch the tour · 0:38</a>
            </div>
            <p className="mt-5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-(--s-muted)"><span className="inline-flex items-center gap-1.5">{(['steadfast', 'pathao', 'redx', 'carrybee'] as const).map((b) => <BrandLogo key={b} brand={b} size={18} />)}Steadfast, Pathao, RedX and Carrybee</span><span className="inline-flex items-center gap-1.5"><BrandLogo brand="shopify" size={18} /><BrandLogo brand="woocommerce" size={18} />Shopify and WooCommerce</span></p>
          </div>
          <div className="relative mx-auto max-w-6xl px-5 pt-12 pb-24 lg:pt-16">
            <Reveal>
              <DashboardDemo />
            </Reveal>
          </div>
        </section>

        {/* Product tour */}
        <section id="tour" className="scroll-mt-20 border-t border-(--s-line)">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
            <Reveal className="flex flex-wrap items-end justify-between gap-4">
              <h2 className="text-[28px] leading-tight font-medium tracking-[-0.02em] sm:text-[40px]">One order, start to finish, in 38 seconds</h2>
              <p className="max-w-sm text-[15px] text-(--s-fg2)">From the first order to a delivered parcel: sync, fraud checks, courier booking and returns.</p>
            </Reveal>
            <Reveal className="mt-10"><TourVideo /></Reveal>
          </div>
        </section>

        {/* Statement + three pillars */}
        <section className="border-t border-(--s-line)">
          <div className="mx-auto max-w-6xl px-5 py-24 sm:py-28">
            <Reveal>
              <p className="max-w-[860px] text-[26px] leading-[1.22] font-medium tracking-[-0.02em] text-balance sm:text-[36px]">
                For teams that confirm, pack and ship every day: Fullfilio turns a messy inbox of orders into a pipeline you can trust
              </p>
            </Reveal>
            <div className="mt-16 grid overflow-hidden rounded-2xl border border-(--s-line) md:grid-cols-3">
              {[
                { k: 'COD', t: 'Built for cash on delivery', d: 'Calls, follow-ups, advance payments and duplicate checks are part of the flow, not an afterthought.' },
                { k: 'SF · PT · RX · CB', t: 'Powered by courier data', d: 'Every phone number is checked against delivery history across couriers before you ship.' },
                { k: '100 parcels', t: 'Made for busy days', d: 'Fast lists, bulk courier booking and label printing keep the packing table moving.' },
              ].map((c) => (
                <Reveal key={c.t} className="border-(--s-line) p-6 not-last:border-b md:not-last:border-r md:not-last:border-b-0">
                  <LabelTag>{c.k}</LabelTag>
                  <p className="mt-5 text-[16px] font-medium">{c.t}</p>
                  <p className="mt-2 text-[14px] leading-relaxed text-(--s-fg2)">{c.d}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <Feature id="orders" n="01" tag="Orders" title={<>Every order<br />in one list</>}
          text="Website, Facebook, Shopify and WooCommerce orders land in one list. Call the customer, record what happened, merge duplicates and approve in a click."
          subs={['Web orders', 'Call queues', 'Duplicate merge', 'Abandoned carts']}><OrdersBoard /></Feature>
        <Feature id="couriers" n="02" tag="Couriers" title={<>Ship with every courier<br />from one screen</>}
          text="Book Steadfast, Pathao, RedX and Carrybee parcels in bulk, print labels, scan at the packing table and follow every delivery to the end."
          subs={['Bulk booking', 'Labels and scanning', 'Delivery tracking', 'Invoice reconciliation']}><CourierBooking /></Feature>
        <Feature id="fraud" n="03" tag="Fraud check" title={<>Stop fake orders<br />before they ship</>}
          text="See how often a customer accepts their parcels before you send another one. Ask risky orders for an advance, block repeat offenders, keep good customers moving."
          subs={['Courier success rate', 'Advance payments', 'Block list']}><FraudCheck /></Feature>
        <Feature id="store" n="04" tag="Store" title={<>Your store,<br />your domain</>}
          text="Launch a fast storefront with a visual theme editor, connect your own domain with HTTPS, or keep selling on Shopify and WooCommerce with two-way sync."
          subs={['Theme editor', 'Custom domains', 'Shopify and WooCommerce', 'Website and External API']}><ThemeEditorDemo /></Feature>
        <Feature id="insights" n="05" tag="Insights" title={<>See the real profit<br />of every order</>}
          text="Delivered, returned and paid, next to ad spend and courier costs. Know which products and campaigns actually make money."
          subs={['Profit and loss', 'Ads attribution', 'Inventory insights']}><InsightsMock /></Feature>

        {/* Shopify and WooCommerce */}
        <section id="integrations" className="scroll-mt-20 border-t border-(--s-line)">
          <div className="mx-auto max-w-6xl px-5 py-24 sm:py-28">
            <Reveal className="grid gap-6 md:grid-cols-2 md:items-end">
              <div>
                <p className="flex items-center gap-2 font-mono text-[12px] text-(--s-muted)"><BrandLogo brand="shopify" size={20} decorative /><BrandLogo brand="woocommerce" size={20} decorative /> Shopify · WooCommerce</p>
                <h2 className="mt-4 text-[32px] leading-[1.08] font-medium tracking-[-0.02em] sm:text-[44px]">Keep your store,<br />run the rest here</h2>
              </div>
              <p className="text-[15px] leading-relaxed text-(--s-fg2)">Connect Shopify or WooCommerce in a minute. Orders come in, couriers get booked, and every status, refund and restock goes back to your store, including parcels that come back. Press play to follow one order.</p>
            </Reveal>
            <Reveal className="mt-10"><IntegrationDemo /></Reveal>
            <p className="mt-12 text-center text-[13px] text-(--s-muted)">Also works with</p>
            <div className="mt-5 flex flex-wrap justify-center gap-x-10 gap-y-4 text-[15px] font-medium text-(--s-subtle)">
              {['Steadfast', 'Pathao', 'RedX', 'Carrybee', 'bKash', 'PayStation', 'Meta Ads', 'TikTok Ads', 'Google Ads'].map((n) => <span key={n}>{n}</span>)}
            </div>
          </div>
        </section>

        <Pricing />

        {/* Changelog */}
        <section id="changelog" className="border-t border-(--s-line)">
          <div className="mx-auto max-w-6xl px-5 py-24">
            <h2 className="text-[32px] font-medium tracking-[-0.02em] sm:text-[40px]">Changelog</h2>
            <div className="relative mt-12 grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
              <div className="absolute top-[5px] right-0 left-0 hidden h-px bg-(--s-tint-strong) lg:block" />
              {[
                { t: 'Store theme editor', d: 'Edit your store visually: sections, colours, fonts and a live preview, like the editors you know.', first: true },
                { t: 'External API', d: 'Connect an ERP or warehouse app with scoped keys for orders, products, stock and customers.' },
                { t: 'Custom domain status', d: 'See every DNS record, each region and HTTPS at a glance, with fixes for common problems.' },
                { t: 'Self-service sign-up', d: 'Open a business in minutes: pick a plan, add your details and start taking orders.' },
              ].map((c) => (
                <Reveal key={c.t} className="relative">
                  <span className={cn('relative z-10 block size-2.5 rounded-full border-2 border-(--s-bg)', c.first ? 'bg-(--s-accent)' : 'bg-(--s-art)')} />
                  <p className="mt-6 text-[14px] font-medium">{c.t}</p>
                  <p className="mt-2 text-[14px] leading-relaxed text-(--s-fg2)">{c.d}</p>
                  <p className="mt-3 font-mono text-[12px] text-(--s-muted)">Oct 2026</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Final call to action */}
        <section className="border-t border-(--s-line) [background:var(--s-cta-band)]">
          <div className="mx-auto max-w-6xl px-5 py-28 text-center sm:py-36">
            <Reveal>
              <h2 className="mx-auto max-w-3xl text-[36px] leading-[1.06] font-medium tracking-[-0.03em] text-balance sm:text-[56px]">From the first order to a delivered parcel</h2>
              <div className="mt-8 flex justify-center gap-3">
                <Link to="/start" className="inline-flex h-11 items-center rounded-[10px] bg-(--s-cta) px-5 text-sm font-medium text-(--s-cta-fg) hover:bg-(--s-cta-hover) btn-3d btn-3d-site">Start for free</Link>
                <Link to="/contact" className="inline-flex h-11 items-center gap-2 rounded-[10px] border border-(--s-line-strong) bg-(--s-card) px-5 text-sm font-medium text-(--s-fg) hover:bg-(--s-raised) btn-3d btn-3d-site-ghost"><MessageCircle className="size-4 text-(--s-muted)" />Contact us</Link>
              </div>
            </Reveal>
          </div>
        </section>
      </main>

      <SiteFooter />
    </SiteRoot>
  )
}

function Feature({ id, n, tag, title, text, subs, children }: { id: string; n: string; tag: string; title: ReactNode; text: string; subs: string[]; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 border-t border-(--s-line)">
      <div className="mx-auto max-w-6xl px-5 py-24 sm:py-28">
        <Reveal className="grid gap-6 md:grid-cols-2 md:items-end md:gap-16">
          <div>
            <LabelTag>{n} {tag}</LabelTag>
            <h2 className="mt-4 text-[30px] leading-[1.1] font-medium tracking-[-0.02em] sm:text-[44px]">{title}</h2>
          </div>
          <p className="max-w-[32rem] text-[16px] leading-relaxed text-(--s-fg2)">{text}</p>
        </Reveal>
        <Reveal className="mt-12">{children}</Reveal>
        <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-[14px] text-(--s-muted)">
          {subs.map((s) => <li key={s} className="before:mr-2 before:text-(--s-art) before:content-['—']">{s}</li>)}
        </ul>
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
    <section ref={ref} id="pricing" className="border-t border-(--s-line)">
      <div className="mx-auto max-w-6xl px-5 py-24">
        <div className="grid gap-6 md:grid-cols-2 md:gap-16">
          <h2 className="text-[30px] leading-[1.1] font-medium tracking-[-0.02em] sm:text-[44px]">Plans by orders<br />a month</h2>
          <p className="text-[16px] leading-relaxed text-(--s-fg2)">Start on a plan that fits today and change it any time from Plan &amp; Billing. Prices are in Bangladeshi taka.</p>
        </div>
        <div className={cn('mt-14 grid gap-3', plans.length >= 3 ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
          {q.isPending && [0, 1, 2].map((i) => <div key={i} className="h-72 rounded-2xl border border-(--s-line) bg-(--s-tint)" />)}
          {plans.map((p) => {
            const highlight = p.code === q.data?.default_plan
            return (
              <div key={p.code} className={cn('flex flex-col rounded-2xl border p-6', highlight ? 'border-(--s-accent)/50 bg-(--s-card) shadow-(--s-card-shadow)' : 'border-(--s-line) bg-(--s-card) shadow-(--s-card-shadow)')}>
                <div className="flex items-center justify-between">
                  <p className="text-[15px] font-medium">{p.name}</p>
                  {p.trial_days && !p.offer?.trial_price ? <span className="font-mono text-[12px] text-(--s-muted)">{p.trial_days}-day trial</span> : null}
                </div>
                <p className="mt-4"><span className="text-[36px] font-medium tracking-tight tabular-nums">৳{Number(p.price).toLocaleString('en-IN')}</span><span className="text-[13px] text-(--s-muted)"> / {p.billing_interval === 'YEAR' ? 'year' : 'month'}</span></p>
                {p.offer && (p.offer.first_price != null || !!p.offer.trial_price) && (
                  <p className="mt-2 text-[13px] text-(--s-accent)">
                    {p.offer.trial_price
                      ? `৳${Number(p.offer.trial_price).toLocaleString('en-IN')} for ${offerPeriod(p.offer, p.trial_days)}`
                      : `${p.trial_days ? `${p.trial_days} days free, then ` : 'Start for '}৳${Number(p.offer.first_price).toLocaleString('en-IN')} for your first ${p.offer.first_periods > 1 ? `${p.offer.first_periods} months` : 'month'}`}
                    {p.offer.setup_fee ? `, then a one-time ৳${Number(p.offer.setup_fee).toLocaleString('en-IN')} fee + the plan price` : ''}
                  </p>
                )}
                {p.description && <p className="mt-2 text-[13px] text-(--s-muted)">{p.description}</p>}
                <ul className="mt-6 flex-1 space-y-2 text-[13px] text-(--s-fg2)">
                  {(p.features ?? []).slice(0, 8).map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-(--s-muted)" strokeWidth={1.5} />{f}</li>)}
                </ul>
                <Link to={`/start?plan=${encodeURIComponent(p.code)}`}
                  className={cn('mt-6 rounded-[10px] px-4 py-2.5 text-center text-sm font-medium btn-3d', highlight ? 'bg-(--s-cta) text-(--s-cta-fg) hover:bg-(--s-cta-hover) btn-3d-site' : 'border border-(--s-line-strong) text-(--s-fg2) hover:bg-(--s-tint) btn-3d-site-ghost')}>Choose {p.name}</Link>
              </div>
            )
          })}
          {(q.isError || (q.isSuccess && !plans.length)) && <p className="text-[13px] text-(--s-muted)">Plans are being updated. <Link to="/start" className="text-(--s-fg) underline">Contact us</Link> to get started.</p>}
        </div>
        {q.data?.order_fee && <p className="mt-6 text-[13px] text-(--s-muted)">Plus ৳{q.data.order_fee.fee} per approved order{q.data.order_fee.free_per_month ? ` after the first ${q.data.order_fee.free_per_month} each month` : ''}.</p>}
      </div>
    </section>
  )
}
