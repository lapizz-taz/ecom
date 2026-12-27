import { useQuery } from '@tanstack/react-query'
import { Check, MessageCircle, PlayCircle } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { BrandLogo } from '@/components/brand/brand-logo'
import { AiAddonLine, AiPlanCards } from '@/features/site/ai-pricing'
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

// The Fullfilio product site. Since 18 Dec 2026 (the owner's ask): open sky. A cool white page by
// default (the black version stays on the toggle), a hero on the owner's photo of clouds from above
// with the app resting on them, centred section headings with a small label, white cards and one band
// in the logo's blue at the end. Every section, demo, price, link and pixel event is as before, and
// every feature shown here exists in the app.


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
  useSiteHead('Fullfilio', plans?.map((p) => ({ name: p.name, price: Number(p.price), interval: p.billing_interval, product: p.product })))
  useEffect(() => {
    // Arriving from another page at /#section: scroll once the section exists.
    const id = window.location.hash.slice(1)
    if (id) window.setTimeout(() => document.getElementById(id)?.scrollIntoView(), 120)
  }, [])
  return (
    <SiteRoot>
      <SiteHeader overSky />

      <main id="top">
        {/* Hero: open sky (the owner's photo of clouds from above), the headline in white on the blue,
            and the app resting on the clouds below it. The header floats over the sky. */}
        <section className="relative -mt-[65px] overflow-hidden" id="product">
          <div className="site-sky absolute inset-x-0 top-0 h-[78%] sm:h-[82%]" aria-hidden="true">
            {/* A soft blue over the top keeps the white words readable over bright clouds. */}
            <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgb(18_52_170/0.55)_0%,rgb(26_70_200/0.32)_40%,rgb(33_66_231/0.12)_62%,transparent_80%)]" />
            <div className="site-sky-fade absolute inset-x-0 bottom-0 h-[62%]" />
          </div>
          <div className="relative mx-auto max-w-6xl px-5 pt-32 text-center sm:pt-40 lg:pt-44">
            <h1 className="mx-auto max-w-[680px] text-[28px] leading-[1.1] font-medium tracking-[-0.02em] text-balance text-white [text-shadow:0_1px_24px_rgb(10_30_90/0.25)] sm:text-[44px] sm:leading-[1.06]">
              Order management for COD sellers in Bangladesh
            </h1>
            <p className="mx-auto mt-3.5 max-w-[28rem] text-[12px] leading-relaxed text-white/90 sm:text-[13px]">
              Orders, calls, couriers, fraud checks and stock for online sellers on Facebook, Shopify and WooCommerce, from the first message to a delivered parcel
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <Link to="/start" className="inline-flex h-9 items-center rounded-[10px] bg-(--s-cta) px-4 text-[13px] font-medium text-(--s-cta-fg) hover:bg-(--s-cta-hover) btn-3d btn-3d-site">Start for free</Link>
              <a href="#tour" className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-(--s-line-strong) bg-(--s-card) px-3.5 text-[13px] font-medium text-(--s-fg) hover:bg-(--s-raised) btn-3d btn-3d-site-ghost"><PlayCircle className="size-3.5 text-(--s-muted)" />Watch the tour · 0:38</a>
            </div>
            <p className="mt-5 flex flex-wrap justify-center gap-x-4 gap-y-1.5 text-[12px] text-white/90">
              <span className="inline-flex items-center gap-1.5">{(['steadfast', 'pathao', 'redx', 'carrybee'] as const).map((b) => <BrandLogo key={b} brand={b} size={16} />)}Steadfast, Pathao, RedX and Carrybee</span>
              <span className="inline-flex items-center gap-1.5"><BrandLogo brand="shopify" size={16} /><BrandLogo brand="woocommerce" size={16} />Shopify and WooCommerce</span>
            </p>
          </div>
          <div className="relative mx-auto max-w-[860px] px-5 pt-12 pb-20 lg:pt-16">
            <Reveal>
              {/* The app, in a frosted frame on the clouds. */}
              <div className="rounded-[22px] bg-white/30 p-1.5 ring-1 ring-white/60 backdrop-blur-md sm:p-2.5">
                <DashboardDemo />
              </div>
            </Reveal>
          </div>
        </section>

        {/* Statement + three pillars */}
        <section>
          <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
            <Reveal className="text-center">
              <Eyebrow>Why Fullfilio</Eyebrow>
              <p className="mx-auto mt-5 max-w-[860px] text-[26px] leading-[1.22] font-medium tracking-[-0.02em] text-balance sm:text-[36px]">
                For teams that confirm, pack and ship every day: Fullfilio turns a messy inbox of orders into a pipeline you can trust
              </p>
            </Reveal>
            <div className="mt-14 grid gap-4 md:grid-cols-3">
              {[
                { k: 'COD', t: 'Built for cash on delivery', d: 'Calls, follow-ups, advance payments and duplicate checks are part of the flow, not an afterthought.' },
                { k: 'SF · PT · RX · CB', t: 'Powered by courier data', d: 'Every phone number is checked against delivery history across couriers before you ship.' },
                { k: '100 parcels', t: 'Made for busy days', d: 'Fast lists, bulk courier booking and label printing keep the packing table moving.' },
              ].map((c) => (
                <Reveal key={c.t} className="rounded-2xl border border-(--s-line) bg-(--s-card) p-6 shadow-(--s-card-shadow)">
                  <LabelTag>{c.k}</LabelTag>
                  <p className="mt-5 text-[16px] font-medium">{c.t}</p>
                  <p className="mt-2 text-[14px] leading-relaxed text-(--s-fg2)">{c.d}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Product tour */}
        <section id="tour" className="scroll-mt-20 bg-(--s-panel)">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
            <SectionHead tag="Product tour" title="One order, start to finish, in 38 seconds" text="From the first order to a delivered parcel: sync, fraud checks, courier booking and returns." />
            <Reveal className="mt-12"><TourVideo /></Reveal>
          </div>
        </section>

        <Feature id="orders" n="01" tag="Orders" title={<>Every order<br />in one list</>}
          text="Website, Facebook, Shopify and WooCommerce orders land in one list. Call the customer, record what happened, merge duplicates and approve in a click."
          subs={['Web orders', 'Call queues', 'Duplicate merge', 'Abandoned carts']}><OrdersBoard /></Feature>
        <Feature id="couriers" n="02" tag="Couriers" tint title={<>Ship with every courier<br />from one screen</>}
          text="Book Steadfast, Pathao, RedX and Carrybee parcels in bulk, print labels, scan at the packing table and follow every delivery to the end."
          subs={['Bulk booking', 'Labels and scanning', 'Delivery tracking', 'Invoice reconciliation']}><CourierBooking /></Feature>
        <Feature id="fraud" n="03" tag="Fraud check" title={<>Stop fake orders<br />before they ship</>}
          text="See how often a customer accepts their parcels before you send another one. Ask risky orders for an advance, block repeat offenders, keep good customers moving."
          subs={['Courier success rate', 'Advance payments', 'Block list']}><FraudCheck /></Feature>
        <Feature id="store" n="04" tag="Store" tint title={<>Your store,<br />your domain</>}
          text="Launch a fast storefront with a visual theme editor, connect your own domain with HTTPS, or keep selling on Shopify and WooCommerce with two-way sync."
          subs={['Theme editor', 'Custom domains', 'Shopify and WooCommerce', 'Website and External API']}><ThemeEditorDemo /></Feature>
        <Feature id="insights" n="05" tag="Insights" title={<>See the real profit<br />of every order</>}
          text="Delivered, returned and paid, next to ad spend and courier costs. Know which products and campaigns actually make money."
          subs={['Profit and loss', 'Ads attribution', 'Inventory insights']}><InsightsMock /></Feature>

        {/* Shopify and WooCommerce */}
        <section id="integrations" className="scroll-mt-20 bg-(--s-panel)">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
            <SectionHead
              tag={<><BrandLogo brand="shopify" size={16} decorative /><BrandLogo brand="woocommerce" size={16} decorative /> Shopify · WooCommerce</>}
              title={<>Keep your store,<br />run the rest here</>}
              text="Connect Shopify or WooCommerce in a minute. Orders come in, couriers get booked, and every status, refund and restock goes back to your store, including parcels that come back. Press play to follow one order." />
            <Reveal className="mt-12"><IntegrationDemo /></Reveal>
            <p className="mt-14 text-center text-[13px] text-(--s-muted)">Also works with</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {['Steadfast', 'Pathao', 'RedX', 'Carrybee', 'bKash', 'PayStation', 'Meta Ads', 'TikTok Ads', 'Google Ads'].map((n) => (
                <span key={n} className="inline-flex h-9 items-center rounded-full border border-(--s-line) bg-(--s-card) px-4 text-[14px] font-medium text-(--s-fg2)">{n}</span>
              ))}
            </div>
          </div>
        </section>

        <Pricing />

        {/* Changelog */}
        <section id="changelog" className="bg-(--s-panel)">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
            <SectionHead tag="What's new" title="Changelog" />
            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { t: 'Store theme editor', d: 'Edit your store visually: sections, colours, fonts and a live preview, like the editors you know.', first: true },
                { t: 'External API', d: 'Connect an ERP or warehouse app with scoped keys for orders, products, stock and customers.' },
                { t: 'Custom domain status', d: 'See every DNS record, each region and HTTPS at a glance, with fixes for common problems.' },
                { t: 'Self-service sign-up', d: 'Open a business in minutes: pick a plan, add your details and start taking orders.' },
              ].map((c) => (
                <Reveal key={c.t} className="flex flex-col rounded-2xl border border-(--s-line) bg-(--s-card) p-5 shadow-(--s-card-shadow)">
                  <span className={cn('block size-2.5 rounded-full', c.first ? 'bg-(--s-accent)' : 'bg-(--s-art)')} />
                  <p className="mt-5 text-[14px] font-medium">{c.t}</p>
                  <p className="mt-2 flex-1 text-[14px] leading-relaxed text-(--s-fg2)">{c.d}</p>
                  <p className="mt-4 font-mono text-[12px] text-(--s-muted)">Oct 2026</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Final call to action: one band in the logo's blue. */}
        <section className="px-5 py-20 sm:py-24">
          <Reveal className="mx-auto max-w-6xl overflow-hidden rounded-[28px] bg-[#2142e7] px-6 py-16 text-center text-white sm:py-24">
            <h2 className="mx-auto max-w-3xl text-[34px] leading-[1.06] font-medium tracking-[-0.03em] text-balance sm:text-[52px]">From the first order to a delivered parcel</h2>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link to="/start" className="inline-flex h-11 items-center rounded-[7px] bg-white px-6 text-sm font-medium text-[#1a2b8f] transition-colors hover:bg-white/90">Start for free</Link>
              <Link to="/contact" className="inline-flex h-11 items-center gap-2 rounded-[7px] bg-white/10 px-5 text-sm font-medium text-white ring-1 ring-white/35 transition-colors hover:bg-white/20"><MessageCircle className="size-4" />Contact us</Link>
            </div>
          </Reveal>
        </section>
      </main>

      <SiteFooter />
    </SiteRoot>
  )
}

/** A small rounded label over a section's heading. */
function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-7 items-center gap-2 rounded-full border border-(--s-line) bg-(--s-card) px-3 text-[12px] font-medium text-(--s-fg2) shadow-[0_1px_2px_rgb(14_21_37/0.04)]">
      <span className="size-1.5 rounded-full bg-(--s-accent)" />{children}
    </span>
  )
}

/** A section's centred heading: the label, the title and a line under it. */
function SectionHead({ tag, title, text }: { tag: ReactNode; title: ReactNode; text?: string }) {
  return (
    <Reveal className="text-center">
      <Eyebrow>{tag}</Eyebrow>
      <h2 className="mx-auto mt-5 max-w-3xl text-[30px] leading-[1.1] font-medium tracking-[-0.02em] text-balance sm:text-[44px]">{title}</h2>
      {text && <p className="mx-auto mt-4 max-w-[36rem] text-[16px] leading-relaxed text-(--s-fg2)">{text}</p>}
    </Reveal>
  )
}

function Feature({ id, n, tag, title, text, subs, tint, children }: { id: string; n: string; tag: string; title: ReactNode; text: string; subs: string[]; tint?: boolean; children: ReactNode }) {
  return (
    <section id={id} className={cn('scroll-mt-20', tint && 'bg-(--s-panel)')}>
      <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
        <SectionHead tag={`${n} ${tag}`} title={title} text={text} />
        <Reveal className="mt-12">{children}</Reveal>
        <ul className="mt-10 flex flex-wrap justify-center gap-2 text-[13px] text-(--s-fg2)">
          {subs.map((s) => <li key={s} className="inline-flex h-8 items-center gap-2 rounded-full border border-(--s-line) bg-(--s-card) px-3"><Check className="size-3.5 text-(--s-accent)" strokeWidth={2} />{s}</li>)}
        </ul>
      </div>
    </section>
  )
}

/**
 * Two products (SQL 69, 27 Dec 2026, the owner's word): Order Management, which keeps the normal inbox, and AI
 * Messaging, on its own or added to an Order Management plan. A switch shows one at a time; Order Management first.
 */
function Pricing() {
  const q = useQuery({ queryKey: ['signup-options'], queryFn: signupOptions, staleTime: 5 * 60_000 })
  const [product, setProduct] = useState<'ORDERS' | 'AI'>('ORDERS')
  const all = q.data?.plans ?? []
  const plans = all.filter((p) => (p.product ?? 'ORDERS') === 'ORDERS')
  const hasAi = all.some((p) => p.product === 'AI')
  const addons = q.data?.addons ?? []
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
    <section ref={ref} id="pricing">
      <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
        <SectionHead tag="Pricing" title={<>Two products,<br />take one or both</>}
          text="Order Management runs orders, couriers and stock, with the inbox for your chats. AI Messaging answers your customers in those chats. Prices are in Bangladeshi taka." />
        {hasAi && (
          <div className="mt-10 flex justify-center">
            <div role="tablist" aria-label="Product" className="inline-flex rounded-full border border-(--s-line) bg-(--s-panel) p-1">
              {([['ORDERS', 'Order Management'], ['AI', 'AI Messaging']] as const).map(([v, label]) => (
                <button key={v} type="button" role="tab" aria-selected={product === v} onClick={() => setProduct(v)}
                  className={cn('h-8 rounded-full px-4 text-[13px] font-medium transition-colors', product === v ? 'bg-(--s-card) text-(--s-fg) shadow-[0_1px_2px_rgb(14_21_37/0.08)]' : 'text-(--s-muted) hover:text-(--s-fg)')}>{label}</button>
              ))}
            </div>
          </div>
        )}
        {product === 'AI' ? (
          <div className="mt-8"><AiPlanCards plans={all} addons={addons} loading={q.isPending} /></div>
        ) : <>
        <div className={cn('grid gap-4', hasAi ? 'mt-8' : 'mt-12', plans.length >= 3 ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
          {q.isPending && [0, 1, 2].map((i) => <div key={i} className="h-72 rounded-2xl border border-(--s-line) bg-(--s-tint)" />)}
          {plans.map((p) => {
            const highlight = p.code === q.data?.default_plan
            return (
              <div key={p.code} className={cn('flex flex-col rounded-2xl border p-6', highlight ? 'border-(--s-accent)/60 bg-(--s-card) shadow-(--s-card-shadow) ring-1 ring-(--s-accent)/30' : 'border-(--s-line) bg-(--s-card) shadow-(--s-card-shadow)')}>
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
                  {/* Every Order Management plan has the inbox; AI Messaging is the add-on below. */}
                  {['Inbox for Messenger, Instagram and WhatsApp', ...(p.features ?? []).filter((f) => f !== 'AI Messaging')].slice(0, 8).map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-(--s-accent)" strokeWidth={1.75} />{f}</li>)}
                </ul>
                <Link to={`/start?plan=${encodeURIComponent(p.code)}`}
                  className={cn('mt-6 rounded-[7px] px-4 py-2.5 text-center text-sm font-medium btn-3d', highlight ? 'bg-(--s-cta) text-(--s-cta-fg) hover:bg-(--s-cta-hover) btn-3d-site' : 'border border-(--s-line-strong) text-(--s-fg2) hover:bg-(--s-tint) btn-3d-site-ghost')}>Choose {p.name}</Link>
              </div>
            )
          })}
          {(q.isError || (q.isSuccess && !plans.length)) && <p className="text-[13px] text-(--s-muted)">Plans are being updated. <Link to="/start" className="text-(--s-fg) underline">Contact us</Link> to get started.</p>}
        </div>
        <AiAddonLine addons={addons} plans={all} />
        {q.data?.order_fee && <p className="mt-6 text-[13px] text-(--s-muted)">Plus ৳{q.data.order_fee.fee} per approved order{q.data.order_fee.free_per_month ? ` after the first ${q.data.order_fee.free_per_month} each month` : ''}.</p>}
        </>}
      </div>
    </section>
  )
}
