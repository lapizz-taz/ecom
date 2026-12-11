import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/utils'

// The official icon files of the brands Fullfilio works with, served from public/brand-icons/ (the owner's pack of
// 11 Dec 2026, README there). Every place that shows one of these brands uses this component: no drawn, generated or
// hand-coded mark, no icon-library stand-in, no letter in a circle. The files are shown as they are: their own
// colours and shape, never stretched, recoloured or cropped.

export type Brand = 'facebook' | 'instagram' | 'messenger' | 'meta' | 'tiktok' | 'shopify' | 'woocommerce' | 'meta-business-suite'
  | 'pathao' | 'steadfast' | 'carrybee' | 'redx' | 'bkash' | 'paystation' | 'sslcommerz' | 'google-ads' | 'whatsapp'
  // Fullfilio's own services, from the owner's extra-icons pack (blue tiles).
  | 'sms' | 'cloud-calling' | 'website-api' | 'courier-history'

/**
 * Vector files where the brand has one; the others are 1024 px PNGs with a transparent background. `tile`: a dark mark
 * on a transparent background (PayStation's navy), which disappears on the dark admin; there it sits on a small white
 * tile, its own colours untouched, as the other brands sit on their own app-icon squares.
 */
const FILES: Record<Brand, { name: string; file: string; tile?: boolean }> = {
  facebook: { name: 'Facebook', file: 'svg/facebook.svg' },
  instagram: { name: 'Instagram', file: 'svg/instagram.svg' },
  messenger: { name: 'Messenger', file: 'svg/messenger.svg' },
  meta: { name: 'Meta', file: 'svg/meta.svg' },
  tiktok: { name: 'TikTok', file: 'svg/tiktok.svg' },
  shopify: { name: 'Shopify', file: 'svg/shopify.svg' },
  woocommerce: { name: 'WooCommerce', file: 'svg/woocommerce.svg' },
  'meta-business-suite': { name: 'Meta Business Suite', file: 'png/meta-business-suite.png' },
  pathao: { name: 'Pathao', file: 'png/pathao.png' },
  steadfast: { name: 'Steadfast', file: 'png/steadfast.png' },
  carrybee: { name: 'Carry Bee', file: 'png/carrybee.png' },
  redx: { name: 'RedX', file: 'png/redx.png' },
  bkash: { name: 'bKash', file: 'png/bkash.png' },
  paystation: { name: 'PayStation', file: 'png/paystation.png', tile: true },
  sslcommerz: { name: 'SSLCommerz', file: 'png/sslcommerz.png' },
  'google-ads': { name: 'Google Ads', file: 'png/google-ads.png' },
  // The owner's WhatsApp Business icon (11 Dec 2026): the app icon cut from the backdrop it came on, nothing else changed.
  whatsapp: { name: 'WhatsApp', file: 'png/whatsapp-business.png' },
  sms: { name: 'SMS', file: 'svg/sms.svg' },
  'cloud-calling': { name: 'Cloud Calling', file: 'svg/cloud-calling.svg' },
  'website-api': { name: 'Website API', file: 'svg/website-api.svg' },
  'courier-history': { name: 'Courier history check', file: 'svg/courier-history.svg' },
}

export const BRANDS = Object.keys(FILES) as Brand[]

/** The file's address (served from the site's root on every domain, the admin and the stores alike). */
export const brandSrc = (brand: Brand) => `/brand-icons/${FILES[brand].file}`
export const brandName = (brand: Brand) => FILES[brand].name

/**
 * A brand key from the way the app names it: a courier provider ("pathao", "STEADFAST", "Carry Bee"), a payment
 * gateway ("bkash"), a sales channel ("SHOPIFY", "woocommerce"), an ad platform ("meta", "TIKTOK") or an inbox
 * platform ("FACEBOOK", "INSTAGRAM", "WHATSAPP"). Null for anything that is not one of these brands (Nagad, …).
 */
export function brandOf(value: string | null | undefined): Brand | null {
  const k = String(value ?? '').toLowerCase().replace(/[^a-z]/g, '')
  if (!k) return null
  if (k === 'woo' || k === 'woocommerce') return 'woocommerce'
  if (k === 'carrybee') return 'carrybee'
  if (k === 'metabusinesssuite' || k === 'businesssuite') return 'meta-business-suite'
  if (k === 'fb') return 'facebook'
  if (k === 'ig') return 'instagram'
  if (k === 'google' || k === 'googleads') return 'google-ads'
  if (k === 'whatsapp' || k === 'wa' || k === 'whatsappbusiness') return 'whatsapp'
  return (k in FILES ? k : null) as Brand | null
}

/**
 * One brand's official icon at a set size (28 px unless told otherwise), contained in a square so nothing is stretched.
 * `decorative` hides it from screen readers where the brand's name is written right beside it.
 */
export function BrandLogo({ brand, size = 28, className, decorative, title }: {
  brand: Brand; size?: number; className?: string; decorative?: boolean; title?: string
}) {
  return (
    <img src={brandSrc(brand)} width={size} height={size} alt={decorative ? '' : FILES[brand].name} title={title}
      aria-hidden={decorative || undefined} loading="lazy" decoding="async" draggable={false}
      data-brand={brand} className={cn('inline-block shrink-0 select-none object-contain', FILES[brand].tile && 'dark:rounded-[22%] dark:bg-white dark:p-(--brand-tile-pad)', className)}
      // Padding in pixels from the icon's own size: a percentage would be read against the row around it.
      style={{ width: size, height: size, ...(FILES[brand].tile ? { '--brand-tile-pad': `${Math.max(1, Math.round(size * 0.1))}px` } : {}) } as CSSProperties} />
  )
}

/** The icon for a name the app uses (a courier provider, a gateway, a platform), or nothing when it is not one of the brands. */
export function BrandLogoFor({ value, size = 20, className, decorative = true }: { value: string | null | undefined; size?: number; className?: string; decorative?: boolean }) {
  const brand = brandOf(value)
  return brand ? <BrandLogo brand={brand} size={size} className={className} decorative={decorative} /> : null
}

/** The brand a label starts with ("Pathao (API)", "Meta Ads", "bKash Merchant", "Carrybee", "Google"), or null. */
const LEADING: Array<[RegExp, Brand]> = [
  [/^meta business suite/i, 'meta-business-suite'], [/^(facebook|fb)\b/i, 'facebook'], [/^instagram\b/i, 'instagram'],
  [/^messenger\b/i, 'messenger'], [/^meta\b/i, 'meta'], [/^tik ?tok\b/i, 'tiktok'], [/^shopify\b/i, 'shopify'],
  [/^woo(commerce)?\b/i, 'woocommerce'], [/^google\b/i, 'google-ads'], [/^pathao\b/i, 'pathao'], [/^steadfast\b/i, 'steadfast'],
  [/^carry ?bee\b/i, 'carrybee'], [/^red ?x\b/i, 'redx'], [/^b-?kash\b/i, 'bkash'], [/^pay ?station\b/i, 'paystation'],
  [/^sslcommerz\b/i, 'sslcommerz'], [/^website api\b/i, 'website-api'], [/^cloud calling\b/i, 'cloud-calling'],
  [/^(courier history|bd courier)\b/i, 'courier-history'], [/^sms\b/, 'sms'], [/^whats ?app\b/i, 'whatsapp'],
]
export function brandIn(label: string | null | undefined): Brand | null {
  const t = String(label ?? '').trim()
  return brandOf(t) ?? LEADING.find(([re]) => re.test(t))?.[1] ?? null
}

/**
 * A brand's name with its logo in front: `<BrandName>Shopify</BrandName>`, `<BrandName value={o.channel}>{label}</BrandName>`.
 * The brand comes from `brand`, else `value` (the app's own key), else the words themselves; with none it is just the words.
 */
export function BrandName({ brand, value, size = 16, className, children }: {
  brand?: Brand | null; value?: string | null; size?: number; className?: string; children: ReactNode
}) {
  const b = brand ?? brandOf(value) ?? (typeof children === 'string' ? brandIn(children) : null)
  if (!b) return <>{children}</>
  return <span className={cn('inline-flex min-w-0 items-center gap-1.5 align-middle', className)}><BrandLogo brand={b} size={size} decorative />{children}</span>
}

/** A brand's logo as a component that takes a className, for menus built around icon components (the Super Admin menu). */
const ICONS = new Map<Brand, (p: { className?: string }) => ReactNode>()
export function brandIcon(brand: Brand) {
  let C = ICONS.get(brand)
  if (!C) {
    C = function BrandIcon({ className }: { className?: string }) { return <BrandLogo brand={brand} size={17} decorative className={cn(className, 'object-contain')} /> }
    ICONS.set(brand, C)
  }
  return C
}
