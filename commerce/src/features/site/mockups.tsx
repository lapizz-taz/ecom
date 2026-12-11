import { Check, Circle, Truck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { brandIn, BrandName } from '@/components/brand/brand-logo'

// Product mock-ups for the marketing page, drawn in HTML so they stay sharp
// and match the real app. The data shown is illustrative sample data.

const win = 'rounded-xl border border-(--d-line) bg-(--d-panel) text-(--d-fg2) shadow-(--d-shadow)'
const muted = 'text-(--d-muted)'

function Dot({ c }: { c: string }) {
  return <span className="size-2 shrink-0 rounded-full" style={{ background: c }} />
}

const STATUS = { new: 'var(--d-muted)', call: 'var(--d-warn)', ok: 'var(--d-ok)', ship: 'var(--d-info)', risk: 'var(--d-bad)' }

/** 01 Orders: queue board. */
export function OrdersBoard() {
  // Each order its own number; a tag only where the order needs one.
  const cols: Array<{ t: string; n: number; c: string; items: Array<{ id: string; name: string; tag?: string; warn?: boolean }> }> = [
    { t: 'Processing', n: 24, c: STATUS.new, items: [{ id: 'ISO-10482', name: 'Black spike bracelet', tag: 'Duplicate?', warn: true }, { id: 'ISO-10481', name: 'Star chain ×2' }, { id: 'ISO-10480', name: 'Rhinestone belt' }] },
    { t: 'Follow up', n: 7, c: STATUS.call, items: [{ id: 'ISO-10476', name: 'Cross necklace', tag: 'No answer ×2' }, { id: 'ISO-10473', name: 'Diesel belt' }] },
    { t: 'Approved', n: 11, c: STATUS.ok, items: [{ id: 'ISO-10471', name: 'Ancient ring', tag: 'Steadfast' }, { id: 'ISO-10469', name: 'Venom bracelet' }, { id: 'ISO-10467', name: '5 layer bracelet' }] },
  ]
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {cols.map((c) => (
        <div key={c.t} className={cn(win, 'p-3 text-[11px]')}>
          <div className="mb-3 flex items-center gap-2 text-(--d-fg)"><Dot c={c.c} />{c.t}<span className={cn('ml-auto', muted)}>{c.n}</span></div>
          <div className="space-y-2">
            {c.items.map((it) => (
              <div key={it.id} className="rounded-lg border border-(--d-line-2) bg-(--d-tint-1) p-2.5">
                <p className={cn('font-mono text-[10px]', muted)}>{it.id}</p>
                <p className="mt-0.5 text-(--d-fg)">{it.name}</p>
                <div className="mt-2 flex gap-1.5">
                  <span className="rounded border border-(--d-line-strong) px-1.5 text-[10px]">COD</span>
                  {it.tag && <span className={cn('rounded border px-1.5 text-[10px]', it.warn ? 'border-(--d-warn)/40 text-(--d-warn)' : 'border-(--d-line-strong) text-(--d-fg2)')}><BrandName brand={brandIn(it.tag)} size={12}>{it.tag}</BrandName></span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** 02 Couriers: bulk booking progress. */
export function CourierBooking() {
  const rows = [
    ['ISO-10466', 'Steadfast', 'SF-88213', 'done'], ['ISO-10465', 'Pathao', 'DA2610XK', 'done'], ['ISO-10464', 'RedX', '24A1173', 'done'],
    ['ISO-10463', 'Steadfast', '', 'busy'], ['ISO-10462', 'Carrybee', '', 'wait'],
  ] as const
  return (
    <div className={cn(win, 'mx-auto max-w-2xl p-4 text-[11px]')}>
      <div className="flex items-center gap-2 text-(--d-fg)"><Truck className="size-4" /> Booking 5 parcels<span className={cn('ml-auto', muted)}>3 of 5</span></div>
      <div className="mt-3 h-1 overflow-hidden rounded-full bg-(--d-tint-4)"><div className="h-full w-3/5 rounded-full bg-(--d-bar-on)" /></div>
      <div className="mt-4 divide-y divide-(--d-line-3)">
        {rows.map(([o, c, t, s]) => (
          <div key={o} className="flex items-center gap-3 py-2.5">
            <span className={cn('w-16 font-mono', muted)}>{o}</span>
            <BrandName brand={brandIn(c)} size={14} className="w-20 text-(--d-fg)">{c}</BrandName>
            <span className="flex-1 font-mono">{t || <span className={muted}>—</span>}</span>
            {s === 'done' ? <Check className="size-3.5 text-(--d-ok)" /> : s === 'busy' ? <span className="size-3.5 animate-spin rounded-full border-2 border-(--d-line-x) border-t-(--d-strong) motion-reduce:animate-none" /> : <Circle className={cn('size-3.5', muted)} />}
          </div>
        ))}
      </div>
    </div>
  )
}

/** 03 Fraud check: delivery success per courier for a phone number. */
export function FraudCheck() {
  return (
    <div className="grid gap-3 md:grid-cols-[1fr_1.3fr]">
      <div className={cn(win, 'p-4 text-[11px]')}>
        <p className={muted}>Customer</p>
        <p className="mt-1 text-[13px] text-(--d-strong)">017•• ••• 315</p>
        <div className="mt-4 flex items-end gap-2"><span className="text-3xl font-medium text-(--d-strong) tabular-nums">38%</span><span className="pb-1 text-(--d-bad)">High risk</span></div>
        <p className={cn('mt-1', muted)}>13 parcels · 5 delivered · 8 returned</p>
        <div className="mt-4 rounded-lg border border-(--d-bad)/30 bg-(--d-bad)/[0.06] p-2.5 text-(--d-fg)">Ask for a ৳55 advance before shipping</div>
      </div>
      <div className={cn(win, 'p-4 text-[11px]')}>
        <p className="mb-3 text-(--d-fg)">Delivered vs returned, by courier</p>
        {[['Steadfast', 6, 4], ['Pathao', 4, 3], ['RedX', 2, 1], ['Carrybee', 1, 0]].map(([c, a, b]) => (
          <div key={c as string} className="mb-3 flex items-center gap-3">
            <BrandName brand={brandIn(c as string)} size={14} className="w-16">{c}</BrandName>
            <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-(--d-tint-3)">
              <span className="bg-(--d-ok)" style={{ width: `${((a as number) - (b as number)) / 6 * 100}%` }} />
              <span className="bg-(--d-bad)" style={{ width: `${(b as number) / 6 * 100}%` }} />
            </div>
            <span className={cn('w-10 text-right tabular-nums', muted)}>{(a as number) - (b as number)}/{a}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** 05 Insights: profit by day. */
export function InsightsMock() {
  const bars = [42, 55, 38, 61, 70, 52, 66, 74, 58, 81, 77, 90, 72, 85]
  return (
    <div className="grid gap-3 md:grid-cols-[1fr_1.5fr]">
      <div className={cn(win, 'space-y-3 p-4 text-[11px]')}>
        <p className="text-(--d-fg)">This week</p>
        {[['Delivered', '৳2,48,900', 'var(--d-ok)'], ['Returned', '৳18,400', 'var(--d-bad)'], ['Ad spend', '৳41,200', 'var(--d-fg2)'], ['Net profit', '৳63,750', 'var(--d-fg)']].map(([l, v, c]) => (
          <div key={l} className="flex items-center justify-between border-b border-(--d-line-3) pb-2 last:border-0"><span className={muted}>{l}</span><span className="tabular-nums" style={{ color: c }}>{v}</span></div>
        ))}
      </div>
      <div className={cn(win, 'p-4 text-[11px]')}>
        <p className="mb-4 text-(--d-fg)">Profit per day</p>
        <div className="flex h-36 items-end gap-1.5">
          {bars.map((b, i) => <div key={i} className={cn('flex-1 rounded-t-sm', i === bars.length - 1 ? 'bg-(--d-bar-on)' : 'bg-(--d-bar)')} style={{ height: `${b}%` }} />)}
        </div>
      </div>
    </div>
  )
}
