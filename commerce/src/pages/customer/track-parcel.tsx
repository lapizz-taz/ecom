import { useQuery } from '@tanstack/react-query'
import { CalendarDays, Check, CircleX, Copy, House, Info, Package, PackageCheck, Phone, RotateCcw, Truck, Warehouse } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { LogoMark } from '@/components/brand/logo'
import { Spinner } from '@/components/common/states'
import { cn } from '@/lib/utils'
import { type ParcelStatus, type PublicParcel, trackParcel } from '@/services/own-delivery'

/** Every word on the page; English only (the owner, 13 Dec 2026: no Bangla shown by us). */
const T: Record<string, string> = {
  tracking: 'Parcel tracking',
  loading: 'Finding your parcel…',
  notFound: 'No parcel has this code',
  notFoundText: 'Check the code and try again. For help, contact the shop you bought from.',
  offline: 'No internet connection.',
  retry: 'Try again',
  parcel: 'Parcel code',
  copy: 'Copy code',
  copyShort: 'Copy',
  copied: 'Copied',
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
  expectedDays: 'Expected within {days}',
  nextTry: 'Next try on {day}',
  deliveredNote: 'Your parcel has arrived. Thank you for shopping.',
  failedNote: 'Our delivery person could not reach you. Keep your phone on; we will try again.',
  returningNote: 'The parcel is going back to the shop. Contact the shop if you have a question.',
  cancelledNote: 'The parcel was cancelled. Contact the shop if you have a question.',
  cod: 'Cash on delivery',
  pay: 'To pay on delivery',
  keepReady: 'Having the exact amount ready makes delivery quicker',
  paid: 'Nothing to pay',
  rider: 'Your delivery person',
  riderComing: 'is bringing your parcel',
  call: 'Call',
  history: 'What has happened',
  powered: 'Powered by Fullfilio',
}

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''))
const num = (n: number) => n.toLocaleString('en-GB', { maximumFractionDigits: 2 })
const dayText = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
/** The zone's delivery days ("1-2", "1-2 days", "3") as just the numbers. */
const daysText = (raw: string) => /\d+(\s*[-–]\s*\d+)?/.exec(raw)?.[0].replace(/\s*[-–]\s*/, '–') ?? raw
const timeText = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** The five steps of a parcel going well; a parcel off that path shows a note instead. */
const PATH: Array<{ key: string; icon: ReactNode; statuses: ParcelStatus[] }> = [
  { key: 'stepBooked', icon: <Package />, statuses: ['BOOKED'] },
  { key: 'stepPicked', icon: <Warehouse />, statuses: ['PICKED_UP'] },
  { key: 'stepTransit', icon: <Truck />, statuses: ['IN_TRANSIT', 'FAILED', 'ON_HOLD'] },
  { key: 'stepOut', icon: <PackageCheck />, statuses: ['OUT_FOR_DELIVERY'] },
  { key: 'stepDone', icon: <House />, statuses: ['DELIVERED', 'PARTIALLY_DELIVERED'] },
]

/**
 * A customer follows an Own Delivery parcel by its code (/t/<code>, on the platform's address or the store's own
 * domain). No sign-in: the code is the key, and the page shows only what the customer needs. English only, under the
 * Fullfilio Delivery name and the Fullfilio logo.
 */
export default function TrackParcelPage() {
  const { code = '' } = useParams()
  const t = T
  const q = useQuery({ queryKey: ['track-parcel', code], queryFn: () => trackParcel(code), retry: 1, refetchInterval: 60_000, staleTime: 30_000 })
  const p = q.data

  useEffect(() => { document.documentElement.lang = 'en' }, [])

  return (
    <main lang="en" className="track-page min-h-dvh bg-background px-4 pb-10 text-foreground">
      <div className="mx-auto w-full max-w-md">
        <header className="flex items-center gap-3 py-4">
          <LogoMark className="size-9" title="Fullfilio" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-medium leading-tight">{p?.brand_name || 'Fullfilio Delivery'}</p>
            <p className="truncate text-xs text-muted-foreground">{p?.store_name ? fill(t.from, { store: p.store_name }) : t.tracking}</p>
          </div>
        </header>

        {q.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground"><Spinner /> {t.loading}</p>
        ) : q.error ? (
          <Card className="space-y-3 px-5 py-10 text-center">
            <p className="text-[13px] text-muted-foreground">{t.offline}</p>
            <button type="button" onClick={() => void q.refetch()} className="h-10 rounded-lg bg-brand px-4 text-[13px] font-medium text-brand-foreground">{t.retry}</button>
          </Card>
        ) : !p ? (
          <Card className="space-y-2 px-6 py-12 text-center">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><Package className="size-5" /></span>
            <h1 className="pt-2 text-[17px] font-medium">{t.notFound}</h1>
            <p className="text-[13px] text-muted-foreground">{t.notFoundText}</p>
          </Card>
        ) : (
          <Parcel p={p} />
        )}

        <a href="https://fullfilio.com" className="mt-8 flex items-center justify-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground">
          <LogoMark className="size-4" /> {t.powered}
        </a>
      </div>
    </main>
  )
}

function Parcel({ p }: { p: PublicParcel }) {
  const t = T
  const reached = Math.max(-1, ...PATH.map((s, i) => (p.steps.some((e) => s.statuses.includes(e.status)) || s.statuses.includes(p.status) ? i : -1)))
  const offPath = ['RETURNING', 'RETURNED', 'CANCELLED'].includes(p.status)
  const trouble = p.status === 'FAILED' || p.status === 'ON_HOLD'
  const done = p.status === 'DELIVERED' || p.status === 'PARTIALLY_DELIVERED'
  const headline = p.status === 'BOOKED' && p.order_stage ? t[p.order_stage] : t[p.status]
  const note = done ? t.deliveredNote : p.status === 'FAILED' ? t.failedNote : p.status === 'CANCELLED' ? t.cancelledNote : offPath ? t.returningNote : null

  return (
    <div className="space-y-3">
      <Card className="p-5">
        <CodeChip code={p.code} />
        <h1 className="mt-4 text-[28px] leading-tight font-medium text-balance">{headline}</h1>
        {p.expected && !done && !offPath && (
          <p className="mt-2 flex items-center gap-2 text-[13px] text-muted-foreground">
            <CalendarDays className="size-4 shrink-0" />
            {trouble ? fill(t.nextTry, { day: dayText(p.expected) }) : fill(t.expectedDays, { days: `${daysText(p.expected)} ${daysText(p.expected) === '1' ? 'day' : 'days'}` })}
          </p>
        )}

        {!offPath && (
          <ol className="mt-6 flex items-start" aria-label={t.history}>
            {PATH.map((s, i) => {
              const state = i < reached || (i === reached && done) ? 'done' : i === reached ? (trouble ? 'warn' : 'now') : 'next'
              return (
                <li key={s.key} className="relative flex flex-1 flex-col items-center gap-2 text-center">
                  {i > 0 && <span className={cn('absolute top-4 right-1/2 h-0.5 w-full -translate-y-1/2', i <= reached ? 'bg-brand' : 'bg-border')} aria-hidden />}
                  <span className={cn('relative z-10 flex size-8 items-center justify-center rounded-full [&_svg]:size-4',
                    state === 'done' && 'bg-brand text-brand-foreground',
                    state === 'now' && 'bg-card text-brand ring-[1.5px] ring-brand',
                    state === 'warn' && 'bg-card text-amber-700 ring-[1.5px] ring-amber-600',
                    state === 'next' && 'bg-muted text-muted-foreground/70')}>
                    {state === 'done' ? <Check /> : s.icon}
                  </span>
                  <span className={cn('text-xs leading-tight', state === 'next' ? 'text-muted-foreground' : 'font-medium text-foreground')}>{t[s.key]}</span>
                </li>
              )
            })}
          </ol>
        )}

        {note && (
          <p className={cn('mt-5 flex gap-2 rounded-lg px-3 py-2.5 text-[13px]',
            done ? 'bg-green-50 text-green-800' : p.status === 'FAILED' ? 'bg-amber-50 text-amber-900' : 'bg-muted text-foreground')}>
            {done ? <Check className="mt-0.5 size-4 shrink-0" /> : p.status === 'CANCELLED' ? <CircleX className="mt-0.5 size-4 shrink-0" />
              : offPath ? <RotateCcw className="mt-0.5 size-4 shrink-0" /> : <Info className="mt-0.5 size-4 shrink-0" />}
            <span>{note}</span>
          </p>
        )}
      </Card>

      {p.amount_to_pay != null && (
        <Card className="p-5">
          {p.amount_to_pay > 0 ? (
            <>
              <p className="text-xs text-muted-foreground">{t.cod}</p>
              <div className="mt-1 flex items-baseline justify-between gap-3">
                <span className="text-[13px] text-muted-foreground">{t.pay}</span>
                <span className="text-[28px] leading-none font-medium tabular-nums">৳{num(p.amount_to_pay)}</span>
              </div>
              <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">{t.keepReady}</p>
            </>
          ) : (
            <p className="flex items-center gap-2 text-[13px] font-medium"><Check className="size-4" /> {t.paid}</p>
          )}
        </Card>
      )}

      {p.rider && (
        <Card className="flex items-center gap-3 p-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-[15px] font-medium">{p.rider.name.slice(0, 1).toUpperCase()}</span>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">{t.rider}</p>
            <p className="truncate text-[15px] font-medium">{p.rider.name}</p>
            <p className="text-xs text-muted-foreground">{t.riderComing}</p>
          </div>
          {p.rider.phone && (
            <a href={`tel:${p.rider.phone}`} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-medium text-brand-foreground transition-opacity hover:opacity-90">
              <Phone className="size-4" /> {t.call}
            </a>
          )}
        </Card>
      )}

      {p.steps.length > 0 && (
        <Card className="p-5">
          <h2 className="mb-4 text-[15px] font-medium">{t.history}</h2>
          <ol className="relative space-y-4 border-l pl-5">
            {[...p.steps].reverse().map((e, i) => (
              <li key={`${e.status}-${e.at}`} className="relative">
                <span className={cn('absolute top-1.5 -left-[25px] size-2.5 rounded-full ring-4 ring-card', i === 0 ? 'bg-brand' : 'bg-muted-foreground/40')} aria-hidden />
                <p className={cn('text-[13px]', i === 0 ? 'font-medium' : 'text-muted-foreground')}>{t[e.status]}</p>
                <p className="font-mono text-xs text-muted-foreground tabular-nums">{timeText(e.at)}</p>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  )
}

/** The parcel code like the label it is printed on, with a copy button. */
function CodeChip({ code }: { code: string }) {
  const t = T
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* the code stays on screen to copy by hand */ }
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{t.parcel}</p>
        <p className="font-mono text-[15px] font-medium tracking-[0.08em] select-all">{code}</p>
      </div>
      <button type="button" onClick={() => void copy()} aria-label={t.copy}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs text-foreground transition-colors hover:bg-muted">
        {copied ? <Check className="size-3.5 text-brand" /> : <Copy className="size-3.5" />} {copied ? t.copied : t.copyShort}
      </button>
    </div>
  )
}

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn('rounded-xl border bg-card', className)}>{children}</section>
}
