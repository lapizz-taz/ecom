import { useQuery } from '@tanstack/react-query'
import { CircleCheck, CircleX, Clock, Package, Phone, RotateCcw, Truck } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useParams } from 'react-router'
import { LogoMark } from '@/components/brand/logo'
import { Spinner } from '@/components/common/states'
import { cn } from '@/lib/utils'
import { type ParcelStatus, type PublicParcel, trackParcel } from '@/services/own-delivery'

type Lang = 'bn' | 'en'

const TEXT: Record<Lang, Record<string, string>> = {
  bn: {
    loading: 'পার্সেল খোঁজা হচ্ছে…',
    notFound: 'এই কোডে কোনো পার্সেল পাওয়া যায়নি',
    notFoundText: 'কোডটি আবার দেখে নিন। সাহায্য লাগলে যে দোকান থেকে কিনেছেন সেখানে যোগাযোগ করুন।',
    offline: 'ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না। আবার চেষ্টা করুন।',
    retry: 'আবার চেষ্টা করুন',
    parcel: 'পার্সেল',
    from: '{store} থেকে',
    BOOKED: 'পার্সেল বুক হয়েছে',
    PICKED_UP: 'পার্সেল তোলা হয়েছে',
    IN_TRANSIT: 'পথে আছে',
    OUT_FOR_DELIVERY: 'ডেলিভারির জন্য বের হয়েছে',
    DELIVERED: 'ডেলিভারি হয়েছে',
    PARTIALLY_DELIVERED: 'আংশিক ডেলিভারি হয়েছে',
    FAILED: 'এবার ডেলিভারি করা যায়নি',
    ON_HOLD: 'ডেলিভারি আপাতত থেমে আছে',
    RETURNING: 'দোকানে ফেরত যাচ্ছে',
    RETURNED: 'দোকানে ফেরত গেছে',
    CANCELLED: 'পার্সেল বাতিল হয়েছে',
    PACKING: 'দোকান প্যাক করছে',
    READY_TO_SHIP: 'পাঠানোর জন্য প্রস্তুত',
    stepBooked: 'বুক হয়েছে',
    stepPicked: 'তোলা হয়েছে',
    stepTransit: 'পথে',
    stepOut: 'ডেলিভারিতে',
    stepDone: 'ডেলিভারি',
    expectedDays: 'আনুমানিক {days} দিনের মধ্যে পৌঁছাবে',
    nextTry: 'আবার চেষ্টা করা হবে {day}',
    pay: 'ডেলিভারির সময় দিতে হবে',
    paid: 'কিছু দিতে হবে না',
    rider: 'আপনার ডেলিভারি কর্মী',
    call: 'কল করুন',
    history: 'যা যা হয়েছে',
    powered: 'Fullfilio দিয়ে চালিত',
    switch: 'English',
  },
  en: {
    loading: 'Finding your parcel…',
    notFound: 'No parcel has this code',
    notFoundText: 'Check the code and try again. For help, contact the shop you bought from.',
    offline: 'No internet connection. Try again.',
    retry: 'Try again',
    parcel: 'Parcel',
    from: 'From {store}',
    BOOKED: 'Parcel booked',
    PICKED_UP: 'Parcel picked up',
    IN_TRANSIT: 'On the way',
    OUT_FOR_DELIVERY: 'Out for delivery',
    DELIVERED: 'Delivered',
    PARTIALLY_DELIVERED: 'Partly delivered',
    FAILED: 'Could not be delivered this time',
    ON_HOLD: 'Delivery is on hold',
    RETURNING: 'Going back to the shop',
    RETURNED: 'Returned to the shop',
    CANCELLED: 'Parcel cancelled',
    PACKING: 'The shop is packing it',
    READY_TO_SHIP: 'Ready to send',
    stepBooked: 'Booked',
    stepPicked: 'Picked up',
    stepTransit: 'On the way',
    stepOut: 'Out',
    stepDone: 'Delivered',
    expectedDays: 'Expected within {days} days',
    nextTry: 'Next try on {day}',
    pay: 'To pay on delivery',
    paid: 'Nothing to pay',
    rider: 'Your delivery person',
    call: 'Call',
    history: 'What has happened',
    powered: 'Powered by Fullfilio',
    switch: 'বাংলা',
  },
}

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''))
const locale = (l: Lang) => (l === 'bn' ? 'bn-BD' : 'en-GB')
const num = (l: Lang, n: number) => n.toLocaleString(locale(l), { maximumFractionDigits: 2 })
const dayText = (l: Lang, iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(locale(l), { weekday: 'long', day: 'numeric', month: 'long' })
/** The zone's delivery days ("1-2", "1-2 days", "3") as just the numbers, in the page's digits. */
const daysText = (l: Lang, raw: string) => {
  const n = /\d+(\s*[-–]\s*\d+)?/.exec(raw)?.[0].replace(/\s*[-–]\s*/, '–') ?? raw
  return l === 'bn' ? n.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : n
}
const timeText = (l: Lang, iso: string) => new Date(iso).toLocaleString(locale(l), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** The five steps of a parcel going well; a parcel off that path shows its own state above them. */
const PATH: Array<{ key: string; statuses: ParcelStatus[] }> = [
  { key: 'stepBooked', statuses: ['BOOKED'] },
  { key: 'stepPicked', statuses: ['PICKED_UP'] },
  { key: 'stepTransit', statuses: ['IN_TRANSIT', 'FAILED', 'ON_HOLD'] },
  { key: 'stepOut', statuses: ['OUT_FOR_DELIVERY'] },
  { key: 'stepDone', statuses: ['DELIVERED', 'PARTIALLY_DELIVERED'] },
]

const LANG_KEY = 'fullfilio-track-lang'
function savedLang(): Lang {
  try { return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'bn' } catch { return 'bn' }
}

/**
 * A customer follows an Own Delivery parcel by its code (/t/<code>, on the platform's address or the store's own
 * domain). No sign-in: the code is the key, and the page shows only what the customer needs. Bangla first.
 */
export default function TrackParcelPage() {
  const { code = '' } = useParams()
  const [lang, setLang] = useState<Lang>(savedLang)
  const t = TEXT[lang]
  const q = useQuery({ queryKey: ['track-parcel', code], queryFn: () => trackParcel(code), retry: 1, refetchInterval: 60_000, staleTime: 30_000 })

  const switchLang = () => {
    const next: Lang = lang === 'bn' ? 'en' : 'bn'
    setLang(next)
    try { localStorage.setItem(LANG_KEY, next) } catch { /* the choice lasts this visit only */ }
  }

  return (
    <main lang={lang} className="flex min-h-dvh flex-col items-center bg-muted/40 px-4 py-6 sm:py-12">
      <div className="w-full max-w-md space-y-4">
        <div className="flex justify-end">
          <button type="button" onClick={switchLang} className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">{t.switch}</button>
        </div>
        {q.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Spinner /> {t.loading}</p>
        ) : q.error ? (
          <Card>
            <div className="space-y-3 px-5 py-8 text-center">
              <p className="text-sm text-muted-foreground">{t.offline}</p>
              <button type="button" onClick={() => void q.refetch()} className="text-sm font-medium underline">{t.retry}</button>
            </div>
          </Card>
        ) : !q.data ? (
          <Card>
            <div className="space-y-2 px-5 py-8 text-center">
              <Package className="mx-auto size-6 text-muted-foreground" />
              <h1 className="font-semibold">{t.notFound}</h1>
              <p className="text-sm text-muted-foreground">{t.notFoundText}</p>
            </div>
          </Card>
        ) : (
          <Parcel p={q.data} lang={lang} />
        )}
        <a href="https://fullfilio.com" className="flex items-center justify-center gap-2 text-xs text-muted-foreground hover:text-foreground">
          <LogoMark className="size-4" /> {t.powered}
        </a>
      </div>
    </main>
  )
}

function Parcel({ p, lang }: { p: PublicParcel; lang: Lang }) {
  const t = TEXT[lang]
  const reached = Math.max(-1, ...PATH.map((s, i) => (p.steps.some((e) => s.statuses.includes(e.status)) || s.statuses.includes(p.status) ? i : -1)))
  const offPath = ['FAILED', 'ON_HOLD', 'RETURNING', 'RETURNED', 'CANCELLED'].includes(p.status)
  const headline = p.status === 'BOOKED' && p.order_stage ? t[p.order_stage] : t[p.status]
  const tone = p.status === 'DELIVERED' || p.status === 'PARTIALLY_DELIVERED' ? 'ok'
    : p.status === 'CANCELLED' || p.status === 'RETURNED' || p.status === 'RETURNING' ? 'muted'
    : p.status === 'FAILED' || p.status === 'ON_HOLD' ? 'warn' : 'go'
  const icon = tone === 'ok' ? <CircleCheck /> : tone === 'warn' ? <Clock /> : p.status === 'CANCELLED' ? <CircleX /> : tone === 'muted' ? <RotateCcw /> : <Truck />

  return (
    <Card>
      <header className="flex items-center gap-3 border-b px-5 py-4">
        {p.brand_logo
          ? <img src={p.brand_logo} alt="" className="size-9 rounded-md object-contain" />
          : <span className="flex size-9 items-center justify-center rounded-md bg-foreground text-sm font-semibold text-background">{p.brand_name.slice(0, 1).toUpperCase()}</span>}
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{p.brand_name}</span>
          <span className="block text-xs text-muted-foreground">{t.parcel} <span className="font-mono">{p.code}</span>{p.store_name ? ` · ${fill(t.from, { store: p.store_name })}` : ''}</span>
        </span>
      </header>

      <div className="space-y-5 px-5 py-5">
        <div className="flex items-start gap-3">
          <span className={cn('mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full [&_svg]:size-5',
            tone === 'ok' && 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
            tone === 'warn' && 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
            tone === 'muted' && 'bg-muted text-muted-foreground',
            tone === 'go' && 'bg-primary/10 text-primary')}>{icon}</span>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-balance">{headline}</h1>
            {p.expected && (
              <p className="text-sm text-muted-foreground">
                {p.status === 'FAILED' || p.status === 'ON_HOLD'
                  ? fill(t.nextTry, { day: dayText(lang, p.expected) })
                  : fill(t.expectedDays, { days: daysText(lang, p.expected) })}
              </p>
            )}
          </div>
        </div>

        {!offPath || p.status === 'FAILED' || p.status === 'ON_HOLD' ? (
          <ol className="grid grid-cols-5 gap-1" aria-label={t.history}>
            {PATH.map((s, i) => (
              <li key={s.key} className="space-y-1.5">
                <span className={cn('block h-1.5 rounded-full', i <= reached ? (tone === 'warn' && i === reached ? 'bg-amber-500' : 'bg-primary') : 'bg-muted')} />
                <span className={cn('block text-[11px] leading-tight', i <= reached ? 'text-foreground' : 'text-muted-foreground')}>{t[s.key]}</span>
              </li>
            ))}
          </ol>
        ) : null}

        {p.amount_to_pay != null && (
          <div className="flex items-baseline justify-between rounded-lg border px-4 py-3">
            <span className="text-sm text-muted-foreground">{p.amount_to_pay > 0 ? t.pay : t.paid}</span>
            {p.amount_to_pay > 0 && <span className="text-xl font-semibold tabular-nums">৳{num(lang, p.amount_to_pay)}</span>}
          </div>
        )}

        {p.rider && (
          <div className="flex items-center justify-between gap-3 rounded-lg border px-4 py-3">
            <span className="min-w-0">
              <span className="block text-xs text-muted-foreground">{t.rider}</span>
              <span className="block truncate text-sm font-medium">{p.rider.name}</span>
            </span>
            {p.rider.phone && (
              <a href={`tel:${p.rider.phone}`} className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground">
                <Phone className="size-4" /> {t.call}
              </a>
            )}
          </div>
        )}

        {p.steps.length > 0 && (
          <section>
            <h2 className="mb-2 text-xs font-medium text-muted-foreground">{t.history}</h2>
            <ul className="space-y-2">
              {[...p.steps].reverse().map((e, i) => (
                <li key={`${e.status}-${e.at}`} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className={i === 0 ? 'font-medium' : 'text-muted-foreground'}>{t[e.status]}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{timeText(lang, e.at)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Card>
  )
}

function Card({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-xl border bg-background shadow-sm">{children}</div>
}
