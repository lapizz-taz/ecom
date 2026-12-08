// AI assistant → Settings → Showing products: how this shop's products go to a customer who wants to see them. The
// assistant decides when (from what the customer means, in any words); this decides how: all of them or a few at a
// time, and what comes under each photo.
import { ImageIcon } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import type { AiShowProducts } from '@/services/ai-assistant'

export const SHOW_DEFAULT: AiShowProducts = { show: 0, link: true, feature: true, out_of_stock: true }

/** The saved choice with the defaults for what is missing (nothing saved: every product, with its feature and link). */
export function showOf(saved: Partial<AiShowProducts> | null | undefined): AiShowProducts {
  const show = Number(saved?.show)
  return { show: [0, 3, 5, 10].includes(show) ? show : 0, link: saved?.link !== false, feature: saved?.feature !== false, out_of_stock: saved?.out_of_stock !== false }
}

const AMOUNTS: Array<{ value: number; label: string; hint: string }> = [
  { value: 0, label: 'All of them', hint: 'Every product of the kind they asked about, up to 20. The photos arrive a few at a time, one after another.' },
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
  return (
    <div className="grid gap-5 @2xl:grid-cols-[minmax(0,1fr)_15rem]">
      <div className="min-w-0">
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
          <Product name="Four Leaf Clover Bracelet" price="Price ৳690" feature={value.feature ? 'Gold plated stainless steel · Tarnish free' : undefined}
            link={value.link ? 'yourshop.com/products/four-leaf-clover' : undefined} />
          {value.out_of_stock && (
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
