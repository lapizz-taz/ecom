import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, CornerDownRight, MessageCircle, Package, ShieldCheck, Sparkles, UserRound } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { BrandLogo } from '@/components/brand/brand-logo'
import { LogoMark } from '@/components/brand/logo'
import { AiPlanCards } from '@/features/site/ai-pricing'
import { type Art, ProductArt } from '@/features/site/product-art'
import { SiteFooter, SiteHeader, SiteRoot, useSiteHead } from '@/features/site/site-chrome'
import { trackSite } from '@/features/site/site-pixel'
import { cn } from '@/lib/utils'
import { signupOptions } from '@/services/onboarding'

// AI Messaging, the second product (27 Dec 2026, the owner's word: "a separate landing page for AI Messaging"). It is
// sold on its own, like LazyChat, or added to an Order Management plan. Same sky, type and colours as the home page;
// every feature named here exists in the app. The chat in the hero is drawn in code with the sample shop's jewellery.

const shownAtStart = typeof document === 'undefined' || !!document.getElementById('root')?.hasAttribute('data-prerendered')

function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(shownAtStart)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') { setShown(true); return }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setShown(true); io.disconnect() } }, { rootMargin: '0px 0px -10% 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <div ref={ref} className={cn('transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
      shown ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0', className)}>{children}</div>
  )
}

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-7 items-center gap-2 rounded-full border border-(--s-line) bg-(--s-card) px-3 text-[12px] font-medium text-(--s-fg2) shadow-[0_1px_2px_rgb(14_21_37/0.04)]">
      <span className="size-1.5 rounded-full bg-(--s-accent)" />{children}
    </span>
  )
}

function SectionHead({ tag, title, text }: { tag: ReactNode; title: ReactNode; text?: string }) {
  return (
    <Reveal className="text-center">
      <Eyebrow>{tag}</Eyebrow>
      <h2 className="mx-auto mt-5 max-w-3xl text-[30px] leading-[1.1] font-medium tracking-[-0.02em] text-balance sm:text-[44px]">{title}</h2>
      {text && <p className="mx-auto mt-4 max-w-[36rem] text-[16px] leading-relaxed text-(--s-fg2)">{text}</p>}
    </Reveal>
  )
}

// ---------------------------------------------------------------- the chat in the hero
const RING: Art = { kind: 'ring', metal: '#c9a55c', accent: '#7fb5d9' }
const RING_2: Art = { kind: 'ring', metal: '#b9bec7', accent: '#e7c3d0' }
const RING_3: Art = { kind: 'ring', metal: '#c9a55c', accent: '#c9a55c' }

function Bubble({ me, children, delay }: { me?: boolean; children: ReactNode; delay: number }) {
  return (
    <div className={cn('ai-chat-in flex', me ? 'justify-end' : 'justify-start')} style={{ animationDelay: `${delay}ms` }}>
      <div className={cn('max-w-[82%] rounded-[18px] px-3 py-2 text-[13px] leading-snug',
        me ? 'rounded-br-[6px] bg-[#2142e7] text-white' : 'rounded-bl-[6px] bg-[#eef0f4] text-[#111726]')}>{children}</div>
    </div>
  )
}

function ProductCard({ art, bg, name, price }: { art: Art; bg: string; name: string; price: string }) {
  return (
    <div className="w-[118px] shrink-0 overflow-hidden rounded-[14px] border border-[#e3e6ec] bg-white">
      <div className="aspect-square"><ProductArt art={art} bg={bg} /></div>
      <div className="px-2 py-1.5">
        <p className="truncate text-[12px] font-medium text-[#111726]">{name}</p>
        <p className="text-[12px] text-[#5b6476] tabular-nums">{price}</p>
      </div>
    </div>
  )
}

/** A Messenger chat with the shop's AI: a question, the rings with prices, the order summary, the order placed. */
function ChatDemo() {
  return (
    <div className="mx-auto w-full max-w-[380px] overflow-hidden rounded-[26px] border border-white/70 bg-white shadow-[0_30px_80px_-30px_rgb(10_30_90/0.45)]" aria-label="An example chat with the AI" role="img">
      <div className="flex items-center gap-2.5 border-b border-[#eceef2] px-4 py-3">
        <span className="grid size-8 place-items-center rounded-full bg-[#f1ece2] text-[12px] font-medium text-[#6b5530]">NJ</span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-[13px] font-medium text-[#111726]">Nila Jewellery</p>
          <p className="text-[11px] text-[#5b6476]">Messenger · answered by Fullfilio AI</p>
        </div>
        <BrandLogo brand="messenger" size={18} />
      </div>
      <div className="grid gap-2 px-3 py-4">
        <Bubble me delay={100}>Ring ache? Dam koto?</Bubble>
        <Bubble delay={500}>Ji, ache. Amader ring gulo:</Bubble>
        <div className="ai-chat-in no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3" style={{ animationDelay: '800ms' }}>
          <ProductCard art={RING} bg="#eef3f8" name="Moon Ring" price="৳1,250" />
          <ProductCard art={RING_2} bg="#f6eef1" name="Rose Stone Ring" price="৳990" />
          <ProductCard art={RING_3} bg="#f5f0e6" name="Plain Band" price="৳690" />
        </div>
        <Bubble me delay={1200}>Moon Ring ta nibo. Mirpur 10</Bubble>
        <Bubble delay={1600}>
          <span className="block">Ji, apnar jonno confirm korchi:</span>
          <span className="mt-1 block tabular-nums">• Moon Ring × 1: ৳1,250<br />Delivery charge (Inside Dhaka): ৳60<br /><b className="font-medium">Total: ৳1,310</b> (cash on delivery)</span>
        </Bubble>
        <Bubble me delay={2000}>Ji confirm</Bubble>
        <Bubble delay={2400}>Apnar order successfully place hoyeche ✅ Order number 1046</Bubble>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- what it does
const DOES: Array<{ icon: ReactNode; title: string; text: string }> = [
  { icon: <MessageCircle />, title: 'Answers every chat', text: 'Messenger, Instagram, WhatsApp and the chat on your own website, in Bangla, Banglish or English, the way the customer writes.' },
  { icon: <Package />, title: 'Shows your products', text: 'Photos, prices, sizes and stock straight from your products or your Shopify or WooCommerce store, one by one or as a carousel.' },
  { icon: <Check />, title: 'Takes the order', text: 'Asks for the name, mobile and address, shows the total with the delivery charge, and places the order only after the customer says yes.' },
  { icon: <CornerDownRight />, title: 'Tracks and changes orders', text: 'Tells customers where their own order is, adds a note, changes or cancels it before it is printed, as you allow.' },
  { icon: <ShieldCheck />, title: 'Looks after your comments', text: 'Replies under the comment and in the inbox, sends the price where you choose, and removes abusive comments and spam.' },
  { icon: <UserRound />, title: 'Hands over to your team', text: 'When it cannot help, the chat waits for a person in the Unified Inbox with the reason, and your team takes over any chat.' },
]

const STEPS: Array<{ n: string; title: string; text: string }> = [
  { n: '1', title: 'Connect your Page', text: 'Facebook, Instagram and WhatsApp, then your products: from Shopify, WooCommerce or added by hand.' },
  { n: '2', title: 'Teach it your shop', text: 'Delivery charges, payment, returns and the way you talk, by answering a few questions or by chatting with the AI Agent Builder. It can learn from your team\'s past replies too.' },
  { n: '3', title: 'Test it, then go live', text: 'Try it in the test chat first; nothing is sent to anyone. Turn it on per Page in AI Controls, and turn it off any time.' },
]

const FAQ: Array<{ q: string; a: string }> = [
  { q: 'Do I need Order Management to use AI Messaging?', a: 'No. AI Messaging works on its own: you get the AI, the Unified Inbox, your products and the orders the AI takes. If you also run your orders on Fullfilio, add it to your Order Management plan at the add-on price.' },
  { q: 'Which languages does it reply in?', a: 'Bangla, Banglish and English. By default it answers in the language the customer writes in; you can fix one language in AI Controls.' },
  { q: 'What happens when it cannot answer?', a: 'It sends your hand-over message and the chat waits in the Unified Inbox as Unreplied, with the reason, for your team. It never makes up a price, a stock level or a delivery charge.' },
  { q: 'Can my team still reply?', a: 'Yes. A reply from your team pauses the AI in that chat, and anyone can take over or hand a chat back to the AI.' },
  { q: 'Where do the orders it takes go?', a: 'To your order list, with the chat linked to the order. With AI Messaging alone you see them under AI Messaging → Orders.' },
  { q: 'How do I start?', a: 'Send us a sign-up request: we open your account, then you connect your Page and set up the AI in a few steps.' },
]

export default function AiMessagingPage() {
  const q = useQuery({ queryKey: ['signup-options'], queryFn: signupOptions, staleTime: 5 * 60_000 })
  const plans = q.data?.plans ?? []
  const addons = q.data?.addons ?? []
  const aiPlans = plans.filter((p) => p.product === 'AI')
  useSiteHead('AI Messaging', aiPlans.map((p) => ({ name: p.name, price: Number(p.price), interval: p.billing_interval, product: 'AI' })))
  const pricing = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = pricing.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      seen.disconnect()
      trackSite('ViewContent', { content_name: 'AI Messaging pricing' })
    }, { threshold: 0.3 })
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  const start = aiPlans[0] ? `/start?plan=${encodeURIComponent(aiPlans[0].code)}` : '/start'

  return (
    <SiteRoot>
      <SiteHeader overSky />
      <main id="top">
        {/* Hero: the same open sky as the home page, the chat resting on the clouds. */}
        <section className="relative -mt-[65px] overflow-hidden">
          <div className="site-sky absolute inset-x-0 top-0 h-[78%] sm:h-[84%]" aria-hidden="true">
            <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgb(18_52_170/0.55)_0%,rgb(26_70_200/0.32)_40%,rgb(33_66_231/0.12)_62%,transparent_80%)]" />
            <div className="site-sky-fade absolute inset-x-0 bottom-0 h-[62%]" />
          </div>
          <div className="relative mx-auto max-w-6xl px-5 pt-32 text-center sm:pt-40 lg:pt-44">
            <p className="inline-flex items-center gap-2 text-[12px] font-medium text-white/90">
              <LogoMark className="size-4 rounded-[4px] ring-0" /> Fullfilio AI Messaging
            </p>
            <h1 className="mx-auto mt-3 max-w-[680px] text-[28px] leading-[1.1] font-medium tracking-[-0.02em] text-balance text-white [text-shadow:0_1px_24px_rgb(10_30_90/0.25)] sm:text-[44px] sm:leading-[1.06]">
              An AI sales agent for your Facebook page
            </h1>
            <p className="mx-auto mt-3.5 max-w-[30rem] text-[12px] leading-relaxed text-white/90 sm:text-[13px]">
              It answers customers on Messenger, Instagram and WhatsApp, shows your products with photos and prices, and takes the order in the chat
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <Link to={start} className="inline-flex h-9 items-center rounded-[10px] bg-(--s-cta) px-4 text-[13px] font-medium text-(--s-cta-fg) hover:bg-(--s-cta-hover) btn-3d btn-3d-site">Start with AI Messaging</Link>
              <a href="#pricing" className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-(--s-line-strong) bg-(--s-card) px-3.5 text-[13px] font-medium text-(--s-fg) hover:bg-(--s-raised) btn-3d btn-3d-site-ghost">See prices</a>
            </div>
            <p className="mt-5 flex flex-wrap justify-center gap-x-4 gap-y-1.5 text-[12px] text-white/90">
              <span className="inline-flex items-center gap-1.5"><BrandLogo brand="messenger" size={16} /><BrandLogo brand="instagram" size={16} /><BrandLogo brand="whatsapp" size={16} />Messenger, Instagram and WhatsApp</span>
              <span className="inline-flex items-center gap-1.5"><BrandLogo brand="shopify" size={16} /><BrandLogo brand="woocommerce" size={16} />Products from Shopify and WooCommerce</span>
            </p>
          </div>
          <div className="relative mx-auto max-w-[860px] px-5 pt-12 pb-20 lg:pt-16">
            <Reveal><ChatDemo /></Reveal>
          </div>
        </section>

        {/* What it does */}
        <section id="features" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
            <SectionHead tag="What it does" title={<>Sells in the chat,<br />the way your team does</>}
              text="It answers from your own products, prices and delivery charges, and asks your team when it does not know." />
            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {DOES.map((d) => (
                <Reveal key={d.title} className="rounded-2xl border border-(--s-line) bg-(--s-card) p-6 shadow-(--s-card-shadow)">
                  <span className="grid size-9 place-items-center rounded-[10px] bg-(--s-panel) text-(--s-accent) [&_svg]:size-4">{d.icon}</span>
                  <p className="mt-5 text-[16px] font-medium">{d.title}</p>
                  <p className="mt-2 text-[14px] leading-relaxed text-(--s-fg2)">{d.text}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* How it starts */}
        <section className="bg-(--s-panel)">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
            <SectionHead tag="How it starts" title="Live in three steps" />
            <ol className="mt-12 grid gap-4 md:grid-cols-3">
              {STEPS.map((s) => (
                <Reveal key={s.n} className="rounded-2xl border border-(--s-line) bg-(--s-card) p-6 shadow-(--s-card-shadow)">
                  <span className="font-mono text-[12px] text-(--s-muted)">Step {s.n}</span>
                  <p className="mt-3 text-[16px] font-medium">{s.title}</p>
                  <p className="mt-2 text-[14px] leading-relaxed text-(--s-fg2)">{s.text}</p>
                </Reveal>
              ))}
            </ol>
          </div>
        </section>

        {/* Your team stays in control */}
        <section>
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 sm:py-24 lg:grid-cols-2 lg:items-center">
            <Reveal>
              <Eyebrow>Unified Inbox</Eyebrow>
              <h2 className="mt-5 text-[30px] leading-[1.1] font-medium tracking-[-0.02em] text-balance sm:text-[40px]">Every chat in one place, sorted for you</h2>
              <p className="mt-4 max-w-[34rem] text-[16px] leading-relaxed text-(--s-fg2)">
                The AI files each chat where it belongs, so your team sees at once what needs a person.
              </p>
              <Link to={start} className="mt-6 inline-flex items-center gap-1.5 text-[14px] font-medium text-(--s-accent) hover:underline">Start with AI Messaging <ArrowRight className="size-4" /></Link>
            </Reveal>
            <Reveal className="rounded-2xl border border-(--s-line) bg-(--s-card) p-2 shadow-(--s-card-shadow)">
              {[
                ['Order requests', 'Orders the AI placed, waiting for you to approve'],
                ['Unreplied', 'Questions it could not answer, with the reason'],
                ['Tickets', 'A damaged, missing or wrong item, or a delivery problem'],
                ['Pre-orders', 'Products out of stock that customers still want'],
                ['Advance payment', 'A payment screenshot and transaction ID to check'],
              ].map(([t, d], i) => (
                <div key={t} className={cn('flex items-start gap-3 rounded-xl px-4 py-3', i === 0 && 'bg-(--s-panel)')}>
                  <Sparkles className="mt-0.5 size-4 shrink-0 text-(--s-accent)" />
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium">{t}</span>
                    <span className="block text-[13px] text-(--s-fg2)">{d}</span>
                  </span>
                </div>
              ))}
            </Reveal>
          </div>
        </section>

        {/* Pricing */}
        <section ref={pricing} id="pricing" className="scroll-mt-20 bg-(--s-panel)">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
            <SectionHead tag="Pricing" title={<>AI Messaging on its own,<br />or with Order Management</>}
              text="Pick a plan by how many replies your pages need. Already on an Order Management plan? Add AI Messaging to it for less. Prices are in Bangladeshi taka." />
            <div className="mt-12"><AiPlanCards plans={plans} addons={addons} loading={q.isPending} /></div>
            {(q.isError || (q.isSuccess && !aiPlans.length)) && <p className="mt-6 text-center text-[13px] text-(--s-muted)">Prices are being updated. <Link to="/contact" className="text-(--s-fg) underline">Contact us</Link> for AI Messaging.</p>}
            <p className="mt-8 text-center text-[13px] text-(--s-muted)">
              Need orders, couriers and stock too? <Link to="/#pricing" className="font-medium text-(--s-fg) underline">See Order Management</Link>
            </p>
          </div>
        </section>

        {/* Questions */}
        <section>
          <div className="mx-auto max-w-3xl px-5 py-20 sm:py-24">
            <SectionHead tag="Questions" title="Before you start" />
            <div className="mt-10 divide-y divide-(--s-line) rounded-2xl border border-(--s-line) bg-(--s-card)">
              {FAQ.map((f) => (
                <details key={f.q} className="group px-5 py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-medium">
                    {f.q}<span className="text-(--s-muted) transition-transform group-open:rotate-45">+</span>
                  </summary>
                  <p className="mt-2 text-[14px] leading-relaxed text-(--s-fg2)">{f.a}</p>
                </details>
              ))}
            </div>
            <p className="mt-6 text-center text-[13px] text-(--s-muted)">
              More in the guide: <Link to="/blog/messenger-ai-sales-agent-bangladesh" className="text-(--s-fg) underline">an AI sales agent for Messenger in Bangladesh</Link>
            </p>
          </div>
        </section>

        {/* Final call to action: one band in the logo's blue. */}
        <section className="px-5 pb-20 sm:pb-24">
          <Reveal className="mx-auto max-w-6xl overflow-hidden rounded-[28px] bg-[#2142e7] px-6 py-16 text-center text-white sm:py-24">
            <h2 className="mx-auto max-w-3xl text-[34px] leading-[1.06] font-medium tracking-[-0.03em] text-balance sm:text-[52px]">Answer every customer, even at 2 a.m.</h2>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link to={start} className="inline-flex h-11 items-center rounded-[7px] bg-white px-6 text-sm font-medium text-[#1a2b8f] transition-colors hover:bg-white/90">Start with AI Messaging</Link>
              <Link to="/contact" className="inline-flex h-11 items-center gap-2 rounded-[7px] bg-white/10 px-5 text-sm font-medium text-white ring-1 ring-white/35 transition-colors hover:bg-white/20"><MessageCircle className="size-4" />Contact us</Link>
            </div>
          </Reveal>
        </section>
      </main>
      <SiteFooter />
    </SiteRoot>
  )
}
