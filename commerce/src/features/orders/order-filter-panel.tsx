import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Filter, X } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { DateRangePicker } from '@/components/ui/date-picker'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { FRAUD_STATUS, PAYMENT_STATUS, RISK_LEVEL } from '@/lib/status'
import { cn } from '@/lib/utils'
import { type OrderFilters, orderFilterOptions } from '@/services/orders'

/** Filter values as they live in the URL (all strings; tags comma-separated). */
const FILTER_KEYS = [
  'date_from', 'date_to', 'reference', 'web_source', 'channel', 'tags', 'employee', 'product_code', 'product_name', 'only_product',
  'qty_min', 'qty_max', 'orders_min', 'orders_max', 'rate_min', 'rate_max', 'printed', 'uploaded', 'fraud_status',
  'payment_status', 'risk_level', 'source', 'district', 'parcel', 'age_min', 'age_max',
] as const
export type FilterKey = (typeof FILTER_KEYS)[number]
export type FilterValues = Record<FilterKey, string>
export const EMPTY_FILTERS = Object.fromEntries(FILTER_KEYS.map((k) => [k, ''])) as FilterValues

const num = (v: string) => (v === '' ? undefined : Number(v))

/** URL values → the server's filter object. */
export function filtersFromValues(v: FilterValues): OrderFilters {
  return {
    date_from: v.date_from || undefined,
    date_to: v.date_to || undefined,
    reference: v.reference || undefined,
    web_source: v.web_source || undefined,
    channel: v.channel || undefined,
    tags: v.tags ? v.tags.split(',').filter(Boolean) : undefined,
    employee: v.employee || undefined,
    product_code: v.product_code || undefined,
    product_name: v.product_name || undefined,
    only_product: v.only_product === '1' || undefined,
    qty_min: num(v.qty_min), qty_max: num(v.qty_max),
    customer_orders_min: num(v.orders_min), customer_orders_max: num(v.orders_max),
    success_min: num(v.rate_min), success_max: num(v.rate_max),
    label: (v.printed || undefined) as OrderFilters['label'],
    uploaded: (v.uploaded || undefined) as OrderFilters['uploaded'],
    fraud_status: v.fraud_status || undefined,
    payment_status: v.payment_status || undefined,
    risk_level: v.risk_level || undefined,
    source: v.source || undefined,
    district: v.district || undefined,
    parcel: v.parcel ? v.parcel.split(',').filter(Boolean) : undefined,
    parcel_age_min: num(v.age_min), parcel_age_max: num(v.age_max),
  }
}

function activeFilterCount(v: FilterValues) {
  const pairs: FilterKey[][] = [['date_from', 'date_to'], ['qty_min', 'qty_max'], ['orders_min', 'orders_max'], ['rate_min', 'rate_max'], ['age_min', 'age_max']]
  const paired = new Set(pairs.flat())
  return FILTER_KEYS.filter((k) => !paired.has(k) && k !== 'only_product' && v[k]).length + pairs.filter((p) => p.some((k) => v[k])).length
}

type View = 'web' | 'approved' | 'all'

/** The parcel's stage, as the courier reports it (SQL 39's _parcel_stage). */
export const PARCEL_STAGES: Array<{ key: string; label: string }> = [
  { key: 'PENDING', label: 'Pickup pending' }, { key: 'PICKUP_FAILED', label: 'Pickup failed' }, { key: 'PICKED', label: 'Picked' },
  { key: 'IN_TRANSIT', label: 'In transit' }, { key: 'OUT_FOR_DELIVERY', label: 'Out for delivery' }, { key: 'ON_HOLD', label: 'On hold' },
  { key: 'DELIVERED', label: 'Delivered' }, { key: 'PARTIAL', label: 'Partly delivered' }, { key: 'PAID', label: 'Paid' },
  { key: 'DELIVERY_FAILED', label: 'Delivery failed' }, { key: 'RETURNING', label: 'Return marked' }, { key: 'RETURNED', label: 'Returned' },
  { key: 'CANCELLED', label: 'Cancelled' }, { key: 'LOST', label: 'Lost' },
]
const AGE_PRESETS = [
  { label: 'Today', min: '', max: '0' }, { label: '1–2 days', min: '1', max: '2' }, { label: '3–5 days', min: '3', max: '5' },
  { label: '6–10 days', min: '6', max: '10' }, { label: 'Over 10 days', min: '11', max: '' },
]

const label = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())

export function OrderFilterButton({ view, values, onApply, incomplete, onIncomplete, countFor }: {
  view: View
  values: FilterValues
  onApply: (next: FilterValues) => void
  /** Web orders: the incomplete-checkout list is a tab; the panel can switch to it. */
  incomplete?: boolean
  onIncomplete?: (on: boolean) => void
  countFor: (values: FilterValues) => Promise<number>
}) {
  const [open, setOpen] = useState(false)
  const active = activeFilterCount(values)
  // Opens under the button like the Actions menu, not as a full-screen dialog.
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5">
          <Filter /> Filters{active > 0 && <span className="rounded-full bg-foreground px-1.5 text-[11px] text-background tabular-nums">{active}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} onOpenAutoFocus={(e) => e.preventDefault()}
        className="flex max-h-[min(var(--radix-popover-content-available-height),680px)] w-[25rem] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden p-0">
        {open && (
          <OrderFilterPanel view={view} initial={values} incomplete={incomplete} onIncomplete={onIncomplete}
            countFor={countFor} onClose={() => setOpen(false)} onApply={(v) => { onApply(v); setOpen(false) }} />
        )}
      </PopoverContent>
    </Popover>
  )
}

function OrderFilterPanel({ view, initial, onApply, onClose, incomplete, onIncomplete, countFor }: {
  view: View
  initial: FilterValues
  onApply: (next: FilterValues) => void
  onClose: () => void
  incomplete?: boolean
  onIncomplete?: (on: boolean) => void
  countFor: (values: FilterValues) => Promise<number>
}) {
  const [draft, setDraft] = useState<FilterValues>(initial)
  const [debounced, setDebounced] = useState(draft)
  useEffect(() => { const t = setTimeout(() => setDebounced(draft), 300); return () => clearTimeout(t) }, [draft])
  const set = (patch: Partial<FilterValues>) => setDraft((d) => ({ ...d, ...patch }))

  const options = useQuery({ queryKey: ['order-filter-options'], queryFn: orderFilterOptions, staleTime: 60_000 })
  const count = useQuery({ queryKey: ['orders', 'filter-count', view, debounced], queryFn: () => countFor(debounced), placeholderData: keepPreviousData })
  const tags = useMemo(() => new Set(draft.tags.split(',').filter(Boolean)), [draft.tags])
  const parcels = useMemo(() => new Set(draft.parcel.split(',').filter(Boolean)), [draft.parcel])
  const toggleParcel = (k: string) => {
    const next = new Set(parcels)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    set({ parcel: [...next].join(',') })
  }
  const toggleTag = (t: string) => {
    const next = new Set(tags)
    if (next.has(t)) next.delete(t)
    else next.add(t)
    set({ tags: [...next].join(',') })
  }
  const sources = options.data?.sources ?? []
  const channels = options.data?.channels ?? []
  const product = draft.product_code || draft.product_name

  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b px-3 py-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">Filter orders</p>
          <p className="text-[11px] text-muted-foreground">{view === 'web' ? 'Web orders' : view === 'approved' ? 'Approved orders' : 'All orders'}</p>
        </div>
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setDraft(EMPTY_FILTERS)}>Reset</Button>
          <Button variant="ghost" size="icon-sm" className="size-7" aria-label="Close" onClick={onClose}><X /></Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
          <Section title={view === 'approved' ? 'Date range' : 'Date'}>
            <DateRangePicker clearable fullWidth size="sm" placeholder="All dates"
              value={{ from: draft.date_from, to: draft.date_to }} onChange={(r) => set({ date_from: r.from, date_to: r.to })} />
          </Section>

          {view === 'web' && onIncomplete && (
            <ToggleRow title="Incomplete orders" hint="Visitors who typed a phone at checkout but did not order"
              checked={!!incomplete} onChange={(on) => { onIncomplete(on); onClose() }} />
          )}

          {view !== 'web' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Section title="Print status">
                <Chips value={draft.printed || 'any'} onChange={(v) => set({ printed: v === 'any' ? '' : v })}
                  options={[{ key: 'any', label: 'Any' }, { key: 'printed', label: 'Printed' }, { key: 'not_printed', label: 'Not printed' }]} />
              </Section>
              <Section title="Upload status">
                <Chips value={draft.uploaded || 'any'} onChange={(v) => set({ uploaded: v === 'any' ? '' : v })}
                  options={[{ key: 'any', label: 'Any' }, { key: 'yes', label: 'Uploaded' }, { key: 'no', label: 'Not uploaded' }]} />
              </Section>
            </div>
          )}

          {view !== 'web' && (
            <>
              <Section title="Parcel" hint="Where the courier says it is now">
                <div className="flex flex-wrap gap-1.5">
                  {PARCEL_STAGES.map((s) => <Pill key={s.key} on={parcels.has(s.key)} onClick={() => toggleParcel(s.key)}>{s.label}</Pill>)}
                </div>
              </Section>
              <Section title="Parcel age" hint="Days since it was booked with the courier">
                <div className="flex flex-wrap gap-1.5">
                  {AGE_PRESETS.map((a) => (
                    <Pill key={a.label} on={draft.age_min === a.min && draft.age_max === a.max}
                      onClick={() => set(draft.age_min === a.min && draft.age_max === a.max ? { age_min: '', age_max: '' } : { age_min: a.min, age_max: a.max })}>{a.label}</Pill>
                  ))}
                </div>
                <RangeField min={0} max={15} suffix=" d" value={[draft.age_min, draft.age_max]} onChange={([a, b]) => set({ age_min: a, age_max: b })} />
              </Section>
            </>
          )}

          {view === 'web' && (
            <Section title="Reference" hint="Campaign, referring site or landing page">
              <Input value={draft.reference} onChange={(e) => set({ reference: e.target.value })} placeholder="e.g. eid-sale, facebook.com" className="h-8 text-[13px]" />
            </Section>
          )}

          <Section title={view === 'web' ? 'Web source' : 'Order source'}>
            <Chips value={draft.web_source || 'any'} onChange={(v) => set({ web_source: v === 'any' ? '' : v })}
              options={[{ key: 'any', label: 'Any' }, ...sources.map((s) => ({ key: s, label: s }))]} />
          </Section>

          {view !== 'web' && channels.length > 0 && (
            <Section title="Channel">
              <Chips value={draft.channel || 'any'} onChange={(v) => set({ channel: v === 'any' ? '' : v })}
                options={[{ key: 'any', label: 'Any' }, ...channels.map((c) => ({ key: c, label: label(c) }))]} />
            </Section>
          )}

          <Section title={view === 'web' ? 'Tags' : 'Order tags'}>
            {(options.data?.tags ?? []).length === 0
              ? <p className="text-xs text-muted-foreground">No tags yet. Add tags to orders from the list.</p>
              : (
                <div className="flex flex-wrap gap-1.5">
                  {(options.data?.tags ?? []).map((t) => (
                    <Pill key={t.name} on={tags.has(t.name)} onClick={() => toggleTag(t.name)}>{t.name}</Pill>
                  ))}
                </div>
              )}
          </Section>

          {view !== 'web' && (
            <Section title="Fraud status">
              <Chips value={draft.fraud_status || 'any'} onChange={(v) => set({ fraud_status: v === 'any' ? '' : v })}
                options={[{ key: 'any', label: 'Any' }, ...Object.entries(FRAUD_STATUS).map(([k, m]) => ({ key: k, label: m.label }))]} />
            </Section>
          )}

          {view !== 'approved' && (
            <Section title="Employee" hint="Created, called, assigned or approved by">
              <Select value={draft.employee || 'any'} onValueChange={(v) => set({ employee: v === 'any' ? '' : v })}>
                <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Anyone</SelectItem>
                  {(options.data?.employees ?? []).map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Section>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Section title={view === 'web' ? 'Product code' : 'Product SKU'}>
              <Input value={draft.product_code} onChange={(e) => set({ product_code: e.target.value })} placeholder="SKU" className="h-8 font-mono text-[13px]" />
            </Section>
            <Section title="Product name">
              <Input value={draft.product_name} onChange={(e) => set({ product_name: e.target.value })} placeholder="e.g. Earring" className="h-8 text-[13px]" />
            </Section>
          </div>
          <ToggleRow title="Include other products" hint={product ? 'Off: only orders with nothing but this product' : 'Applies when a product is chosen'}
            checked={draft.only_product !== '1'} disabled={!product} onChange={(on) => set({ only_product: on ? '' : '1' })} />

          <Section title="Product quantity" hint="Items in the order">
            <RangeField min={1} max={20} value={[draft.qty_min, draft.qty_max]} onChange={([a, b]) => set({ qty_min: a, qty_max: b })} />
          </Section>

          {view === 'web' && (
            <>
              <Section title="Total orders" hint="The customer's orders with this store">
                <RangeField min={0} max={50} value={[draft.orders_min, draft.orders_max]} onChange={([a, b]) => set({ orders_min: a, orders_max: b })} />
              </Section>
              <Section title="Success orders (rating)" hint="Delivery success rate from the courier check">
                <RangeField min={0} max={100} step={5} suffix="%" value={[draft.rate_min, draft.rate_max]} onChange={([a, b]) => set({ rate_min: a, rate_max: b })} />
              </Section>
            </>
          )}

          <details className="group rounded-lg border px-2.5 py-1.5">
            <summary className="cursor-pointer text-sm font-medium">More filters</summary>
            <div className="mt-3 grid gap-4 pb-1">
              <Section title="Payment">
                <Chips value={draft.payment_status || 'any'} onChange={(v) => set({ payment_status: v === 'any' ? '' : v })}
                  options={[{ key: 'any', label: 'Any' }, ...Object.entries(PAYMENT_STATUS).map(([k, m]) => ({ key: k, label: m.label }))]} />
              </Section>
              <Section title="Risk level">
                <Chips value={draft.risk_level || 'any'} onChange={(v) => set({ risk_level: v === 'any' ? '' : v })}
                  options={[{ key: 'any', label: 'Any' }, ...Object.entries(RISK_LEVEL).map(([k, m]) => ({ key: k, label: m.label }))]} />
              </Section>
              <Section title="Placed by">
                <Chips value={draft.source || 'any'} onChange={(v) => set({ source: v === 'any' ? '' : v })}
                  options={[{ key: 'any', label: 'Any' }, { key: 'STOREFRONT', label: 'Website' }, { key: 'ADMIN', label: 'Staff' }]} />
              </Section>
              {view === 'approved' && (
                <Section title="Employee">
                  <Select value={draft.employee || 'any'} onValueChange={(v) => set({ employee: v === 'any' ? '' : v })}>
                    <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="any">Anyone</SelectItem>
                      {(options.data?.employees ?? []).map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Section>
              )}
              <Section title="District">
                <Input value={draft.district} onChange={(e) => set({ district: e.target.value })} placeholder="e.g. Dhaka" className="h-8 text-[13px]" />
              </Section>
            </div>
          </details>
      </div>

      <div className="flex items-center justify-between gap-2 border-t bg-muted/30 px-3 py-2">
        <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
        <Button size="sm" onClick={() => onApply(draft)} className="min-w-32">
          {count.isFetching ? <Spinner /> : null}
          Show {count.data ?? '…'} order{count.data === 1 ? '' : 's'}
        </Button>
      </div>
    </>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[11px] font-medium text-muted-foreground">{title}</h3>
        {hint && <p className="truncate text-[11px] text-muted-foreground/80">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={cn('press rounded-[6px] border px-2.5 py-0.5 text-xs transition-colors',
        on ? 'border-foreground/40 bg-accent font-medium text-foreground' : 'bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground')}>
      {children}
    </button>
  )
}

function Chips({ value, options, onChange }: { value: string; options: Array<{ key: string; label: string }>; onChange: (key: string) => void }) {
  return (
    <div className="flex flex-wrap content-start items-start gap-1.5" role="radiogroup">
      {options.map((o) => <Pill key={o.key} on={value === o.key} onClick={() => onChange(o.key)}>{o.label}</Pill>)}
    </div>
  )
}

function ToggleRow({ title, hint, checked, onChange, disabled }: { title: string; hint?: string; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn('flex items-center justify-between gap-3 rounded-lg border px-2.5 py-2', disabled && 'opacity-60')}>
      <span><span className="block text-sm font-medium">{title}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={title} />
    </label>
  )
}

/** Two-handle slider with number boxes; an end at its limit means "no limit". */
function RangeField({ min, max, step = 1, suffix = '', value, onChange }: {
  min: number; max: number; step?: number; suffix?: string
  value: [string, string]
  onChange: (next: [string, string]) => void
}) {
  const lo = value[0] === '' ? min : Math.max(min, Math.min(Number(value[0]), max))
  const hi = value[1] === '' ? max : Math.max(min, Math.min(Number(value[1]), max))
  const emit = (a: number, b: number) => onChange([a <= min ? '' : String(a), b >= max ? '' : String(b)])
  const pct = (n: number) => ((n - min) / (max - min)) * 100
  return (
    <div className="grid gap-3">
      <div className="dual-range relative h-5">
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-muted" />
        <div className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-foreground" style={{ left: `${pct(lo)}%`, right: `${100 - pct(hi)}%` }} />
        <input type="range" min={min} max={max} step={step} value={lo} aria-label="Minimum"
          onChange={(e) => emit(Math.min(Number(e.target.value), hi), hi)} />
        <input type="range" min={min} max={max} step={step} value={hi} aria-label="Maximum"
          onChange={(e) => emit(lo, Math.max(Number(e.target.value), lo))} />
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Input inputMode="numeric" className="h-8 w-20 tabular-nums" aria-label="From" value={value[0]} placeholder={`${min}${suffix}`}
          onChange={(e) => onChange([e.target.value.replace(/\D/g, ''), value[1]])} />
        <span>to</span>
        <Input inputMode="numeric" className="h-8 w-20 tabular-nums" aria-label="To" value={value[1]} placeholder={`${max}+${suffix}`}
          onChange={(e) => onChange([value[0], e.target.value.replace(/\D/g, '')])} />
        <span className="ml-auto tabular-nums">{value[0] || value[1] ? `${lo}${suffix} – ${hi}${hi >= max && !value[1] ? '+' : ''}${suffix}` : 'Any'}</span>
      </div>
    </div>
  )
}
