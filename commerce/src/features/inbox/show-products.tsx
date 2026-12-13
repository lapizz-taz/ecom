// AI assistant → Settings → Showing products: how this shop's products go to a customer who wants to see them. The
// assistant decides when (from what the customer means, in any words); this decides how: as a carousel or one by one,
// all of them or a few at a time, and what comes with each photo.
import { ImageIcon } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import type { AiProductSend, AiShowProducts } from '@/services/ai-assistant'

export const SHOW_DEFAULT: AiShowProducts = { show: 0, link: true, feature: true, out_of_stock: true, send: 'CAROUSEL_LIMIT' }

/**
 * The saved choice with the defaults for what is missing (nothing saved: every product, with its feature and link, as a
 * carousel with the safety limit).
 */
export function showOf(saved: Partial<AiShowProducts> | null | undefined): AiShowProducts {
  const show = Number(saved?.show)
  // "Carousel" without the limit is gone (12 Dec 2026): the safety limit is always on, so it reads as Carousel.
  const send: AiProductSend = saved?.send === 'ONE_BY_ONE' ? 'ONE_BY_ONE' : 'CAROUSEL_LIMIT'
  return { show: [0, 3, 5, 10].includes(show) ? show : 0, link: saved?.link !== false, feature: saved?.feature !== false, out_of_stock: saved?.out_of_stock !== false, send }
}

/** Always on, whichever way is chosen (the owner, 12 Dec 2026: "so that error never comes up"). */
const LIMIT = 'Safety limit, only on a Page Meta put on hold in the last 20 days: never more than 15 messages to one customer in 15 minutes. Other Pages have no limit.'

// Never a list of names without photos (the owner, 13 Dec 2026): Carousel sends every product in carousels, One by one
// every product as its own photo and words (never a carousel). The safety limit holds for both.
const SENDS: Array<{ value: AiProductSend; label: string; hint: string }> = [
  { value: 'CAROUSEL_LIMIT', label: 'Carousel', hint: `Up to 10 products in one message the customer swipes through: each with its photo, name, price and a button to its page. One product alone goes as its photo, then its words. ${LIMIT} At the limit they still go in one carousel.` },
  { value: 'ONE_BY_ONE', label: 'One by one', hint: `Every product as its own photo, then its name and price. Never a carousel. ${LIMIT} At the limit, what fits goes one by one and the rest is offered ("Aro 3 ta ache. Dekhte chaile bolun.").` },
]

const AMOUNTS: Array<{ value: number; label: string; hint: string }> = [
  { value: 0, label: 'All of them', hint: 'Every product of the kind they asked about, up to 20.' },
  { value: 10, label: '10 at a time', hint: 'The first 10, then how many more there are. The next ones go when the customer asks for them.' },
  { value: 5, label: '5 at a time', hint: 'The first 5, then how many more there are. The next ones go when the customer asks for them.' },
  { value: 3, label: '3 at a time', hint: 'The first 3, then how many more there are. The next ones go when the customer asks for them.' },
]

function Row({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={cn('flex items-start justify-between gap-4 py-2.5', disabled && 'opacity-60')}>
      <span className="min-w-0">
        <span className="block text-sm">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} className="mt-0.5 shrink-0" />
    </label>
  )
}

/** Two products as one carousel message: each card with its photo, words and button. */
function Carousel({ feature, link }: { feature: boolean; link: boolean }) {
  const cards = [{ name: 'Four Leaf Clover Bracelet', price: '৳690', feature: 'Tarnish free' }, { name: 'Snake Chain Bracelet', price: '৳550', feature: 'Waterproof' }]
  return (
    <div className="flex max-w-full gap-2 overflow-hidden">
      {cards.map((c) => (
        <div key={c.name} className="w-36 shrink-0 overflow-hidden rounded-md border">
          <div className="grid h-16 place-items-center bg-muted text-muted-foreground" aria-hidden><ImageIcon className="size-5" strokeWidth={1.5} /></div>
          <div className="px-2 py-1.5 text-[13px] leading-snug">
            <p className="truncate font-medium">{c.name}</p>
            <p className="truncate text-muted-foreground">{c.price}{feature ? ` · ${c.feature}` : ''}</p>
          </div>
          {link && <p className="border-t py-1 text-center text-[13px] font-medium text-primary">View</p>}
        </div>
      ))}
    </div>
  )
}

/** One product as the customer gets it: the photo, then its words. */
function Product({ name, price, feature, link, muted }: { name: string; price: string; feature?: string; link?: string; muted?: boolean }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] justify-items-start gap-1">
      <div className={cn('grid size-20 place-items-center rounded-md bg-muted text-muted-foreground', muted && 'opacity-60')} aria-hidden>
        <ImageIcon className="size-5" strokeWidth={1.5} />
      </div>
      <div className="max-w-full min-w-0 rounded-md bg-muted px-2.5 py-1.5 text-[13px] leading-snug">
        <p>{name}</p>
        <p className={cn(muted && 'text-muted-foreground')}>{price}</p>
        {feature && <p>{feature}</p>}
        {link && <p className="truncate text-primary">{link}</p>}
      </div>
    </div>
  )
}

export function ShowProductsFields({ value, onChange, disabled }: { value: AiShowProducts; onChange: (next: AiShowProducts) => void; disabled?: boolean }) {
  const set = (p: Partial<AiShowProducts>) => onChange({ ...value, ...p })
  const amount = AMOUNTS.find((a) => a.value === value.show) ?? AMOUNTS[0]
  const send = SENDS.find((x) => x.value === value.send) ?? SENDS[0]
  const carousel = value.send !== 'ONE_BY_ONE'
  return (
    <div className="grid gap-5 @2xl:grid-cols-[minmax(0,1fr)_15rem]">
      <div className="min-w-0">
        <p className="mb-1.5 text-xs text-muted-foreground">How they are sent on Messenger and Instagram</p>
        <div className="inline-flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label="How products are sent">
          {SENDS.map((x) => (
            <button key={x.value} type="button" role="radio" aria-checked={value.send === x.value} disabled={disabled} onClick={() => set({ send: x.value })}
              className={cn('rounded-md px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60', value.send === x.value && 'bg-background font-medium text-foreground shadow-xs')}>
              {x.label}
            </button>
          ))}
        </div>
        <p className="mt-2 mb-4 text-xs text-muted-foreground">{send.hint}</p>
        <p className="mb-1.5 text-xs text-muted-foreground">How many at once</p>
        <div className="inline-flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label="How many products at once">
          {AMOUNTS.map((a) => (
            <button key={a.value} type="button" role="radio" aria-checked={value.show === a.value} disabled={disabled} onClick={() => set({ show: a.value })}
              className={cn('rounded-md px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60', value.show === a.value && 'bg-background font-medium text-foreground shadow-xs')}>
              {a.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{amount.hint}</p>
        <div className="mt-3 divide-y border-t">
          <Row label="Main feature" hint={'One line from the product\'s own description, like "Gold plated stainless steel · Tarnish free". Nothing is made up: a product that says none gets none.'}
            checked={value.feature} disabled={disabled} onChange={(feature) => set({ feature })} />
          <Row label="Product link" hint="The product's page on the website where your customers buy, under each product. Off: no link goes with the products."
            checked={value.link} disabled={disabled} onChange={(link) => set({ link })} />
          <Row label="Products out of stock" hint={'After the ones in stock, marked "Currently out of stock". Off: only products in stock are shown.'}
            checked={value.out_of_stock} disabled={disabled} onChange={(out_of_stock) => set({ out_of_stock })} />
        </div>
      </div>
      <div className="min-w-0">
        <p className="mb-1.5 text-xs text-muted-foreground">What the customer gets</p>
        <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3 rounded-lg border p-3">
          {carousel && <Carousel feature={value.feature} link={value.link} />}
          {!carousel && <Product name="Four Leaf Clover Bracelet" price="Price ৳690" feature={value.feature ? 'Gold plated stainless steel · Tarnish free' : undefined}
            link={value.link ? 'yourshop.com/products/four-leaf-clover' : undefined} />}
          {!carousel && value.out_of_stock && (
            <Product name="Snake Chain Bracelet" price="Currently out of stock" feature={value.feature ? 'Stainless steel · Waterproof' : undefined}
              link={value.link ? 'yourshop.com/products/snake-chain' : undefined} muted />
          )}
          <div className="max-w-full rounded-md bg-muted px-2.5 py-1.5 text-[13px] leading-snug">
            {value.show > 0 && <p className="mb-1">There are 6 more. Just say if you would like to see them.</p>}
            <p>Which bracelet would you like to order?</p>
          </div>
        </div>
      </div>
    </div>
  )
}
