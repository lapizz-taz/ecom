import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Camera, Clock, Copy, Globe, Loader2, PackageCheck, Printer, Search as SearchIcon, X } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Money } from '@/components/common/money'
import { ProductThumb } from '@/components/common/product-thumb'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, ErrorState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { CameraScanner } from '@/features/fulfillment/camera-scanner'
import { SearchCustomerPanel } from '@/features/orders/search-customer'
import { OrderRowActions } from '@/features/orders/row-actions'
import { deliveryChange, ownBookingCancellable } from '@/features/own-delivery/cancel-delivery'
import { MoreItems } from '@/features/orders/more-items'
import { itemOutcome, OutcomeTags, partialRecorded } from '@/features/orders/item-outcome'
import { copyText, PhoneMenu } from '@/features/orders/phone-menu'
import { useDebounce } from '@/hooks/use-debounce'
import { useUrlState } from '@/hooks/use-url-state'
import { formatDateTime, timeAgo } from '@/lib/format'
import { STAGE, stageOf, statusBeyondStage } from '@/lib/status'
import { cn } from '@/lib/utils'
import { isFullPhone, type OrderHit, type SearchField, searchOrders } from '@/services/order-search'
import { searchOrders as listOrders } from '@/services/orders'
import type { OrderListItem } from '@/types/domain'
import { useDirectPrint } from '@/features/fulfillment/direct-print'

const FIELDS: Array<{ key: SearchField; label: string; placeholder: string }> = [
  { key: 'all', label: 'Everything', placeholder: 'Invoice, mobile, name, tracking ID or transaction ID' },
  { key: 'invoice', label: 'Invoice', placeholder: 'Invoice number, e.g. 1036 or ISO-10054' },
  { key: 'phone', label: 'Mobile', placeholder: 'Mobile number, e.g. 01712345678' },
  { key: 'name', label: 'Name', placeholder: 'Customer name' },
  { key: 'tracking', label: 'Tracking ID', placeholder: 'Courier tracking or consignment ID' },
  { key: 'transaction', label: 'Transaction', placeholder: 'bKash / Nagad transaction ID or payment reference' },
]
type ListKey = 'all' | 'web' | 'approved'
type SortKey = 'new' | 'old' | 'amount'

const RECENT_KEY = 'fullfilio.order-search.recent'
function readRecent(): string[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]').filter((x: unknown) => typeof x === 'string').slice(0, 6) } catch { return [] }
}
function saveRecent(term: string) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([term, ...readRecent().filter((t) => t !== term)].slice(0, 6))) } catch { /* private window */ }
}

/** What a typed term looks like, to say where it will most likely match. */
function guess(term: string): string | null {
  const digits = term.replace(/\D/g, '')
  if (/^(\+?88)?01[3-9]\d{8}$/.test(term.replace(/[\s-]/g, ''))) return 'a mobile number'
  if (/^[A-Z]{2,5}-?\d{3,}$/i.test(term) || (/^\d{1,7}$/.test(term) && digits.length <= 7)) return 'an invoice number'
  if (/^[A-Z0-9]{8,}$/i.test(term) && /\d/.test(term) && /[A-Z]/i.test(term)) return 'a tracking or transaction ID'
  return null
}

/** Find any order by any field; results come back as Web orders and Approved orders, each workable in place. */
export default function SearchPage() {
  const queryClient = useQueryClient()
  const [state, update] = useUrlState({ field: 'all', q: '', list: 'all', sort: 'new' })
  const field = (FIELDS.some((f) => f.key === state.field) ? state.field : 'all') as SearchField
  const list = (['all', 'web', 'approved'].includes(state.list) ? state.list : 'all') as ListKey
  const sort = (['new', 'old', 'amount'].includes(state.sort) ? state.sort : 'new') as SortKey
  const term = useDebounce(state.q.trim(), 250)
  const input = useRef<HTMLInputElement>(null)
  const [camera, setCamera] = useState(false)
  const [recent, setRecent] = useState(readRecent)

  useEffect(() => { input.current?.focus() }, [field])
  // "/" jumps to the search box from anywhere on the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); input.current?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const results = useQuery({
    queryKey: ['order-search', field, term],
    enabled: term.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    queryFn: () => searchOrders(field, term),
  })
  useEffect(() => {
    if (results.data && results.data.length > 0 && term.length >= 2) { saveRecent(term); setRecent(readRecent()) }
  }, [results.data, term])

  // Web orders only for a customer's whole mobile number; any other search shows approved orders only.
  const fullPhone = isFullPhone(term)
  const hits = useMemo(() => {
    const rows = (results.data ?? []).filter((o) => fullPhone || o.confirmed_at)
    if (sort === 'old') rows.sort((a, b) => a.created_at.localeCompare(b.created_at))
    else if (sort === 'amount') rows.sort((a, b) => b.total_amount - a.total_amount)
    return rows
  }, [results.data, sort, fullPhone])
  // The orders found, read through the order list: items with pictures, the parcel's tracking link, who handled it, the note.
  const ids = useMemo(() => hits.map((o) => o.id).sort(), [hits])
  const rows = useQuery({
    queryKey: ['order-search-rows', ids],
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    queryFn: () => listOrders({ ids }, 'created_at', 'desc', 50).then((p) => p.items),
  })
  const details = useMemo(() => new Map((rows.data ?? []).filter((d) => ids.includes(d.id)).map((d) => [d.id, d])), [rows.data, ids])
  const web = hits.filter((o) => !o.confirmed_at)
  const approved = hits.filter((o) => o.confirmed_at)
  const onePerson = hits.length > 0 && new Set(hits.map((o) => o.customer_phone)).size === 1
  const meta = FIELDS.find((f) => f.key === field)!
  const busy = results.isFetching && term.length >= 2
  const hint = field === 'all' && state.q.trim().length >= 2 ? guess(state.q.trim()) : null
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['order-search'] }); void queryClient.invalidateQueries({ queryKey: ['order-search-rows'] }) }

  return (
    <div className="space-y-4">
      <PageHeader title="Search orders" description="Find any order by invoice, mobile, name, courier tracking ID or payment transaction, and work on it right here." />

      <section className="rounded-2xl border bg-card p-3 sm:p-4">
        <div className="flex gap-2">
          <label className="flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-xl border bg-background px-3.5 transition-shadow focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/15">
            {busy ? <Loader2 className="size-5 shrink-0 animate-spin text-muted-foreground" /> : <SearchIcon className="size-5 shrink-0 text-muted-foreground" />}
            <input ref={input} value={state.q} onChange={(e) => update({ q: e.target.value })} placeholder={meta.placeholder}
              inputMode={field === 'phone' ? 'tel' : undefined} aria-label={meta.placeholder} enterKeyHint="search"
              onKeyDown={(e) => { if (e.key === 'Escape') update({ q: '' }) }}
              className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground" />
            {state.q ? (
              <button type="button" aria-label="Clear" onClick={() => { update({ q: '' }); input.current?.focus() }}
                className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-4" /></button>
            ) : <kbd className="hidden shrink-0 rounded-md border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline">/</kbd>}
          </label>
          <Button type="button" variant="outline" className="h-12 shrink-0 px-3.5" aria-pressed={camera} onClick={() => setCamera((c) => !c)}>
            <Camera /> <span className="hidden sm:inline">Scan</span>
          </Button>
        </div>

        <div className="no-scrollbar -mx-3 mt-3 flex items-center gap-1.5 overflow-x-auto px-3 sm:mx-0 sm:flex-wrap sm:px-0" role="tablist" aria-label="Search in">
          {FIELDS.map((f) => (
            <button key={f.key} type="button" role="tab" aria-selected={field === f.key} onClick={() => update({ field: f.key })}
              className={cn('h-8 shrink-0 rounded-full border px-3 text-[13px] transition-colors',
                field === f.key ? 'border-foreground/40 bg-accent font-medium text-foreground' : 'bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground')}>
              {f.label}
            </button>
          ))}
          {hint && <span className="ml-1 shrink-0 text-xs text-muted-foreground">Looks like {hint}</span>}
        </div>

        {camera && (
          <div className="mt-3 max-w-xl">
            <CameraScanner onScan={(code) => { update({ q: code, field: 'all' }); setCamera(false) }} onClose={() => setCamera(false)} />
          </div>
        )}

        {!state.q && recent.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[13px]">
            <span className="flex items-center gap-1 text-xs text-muted-foreground"><Clock className="size-3.5" /> Recent</span>
            {recent.map((r) => (
              <button key={r} type="button" onClick={() => update({ q: r })} className="h-7 max-w-48 truncate rounded-full bg-muted px-2.5 hover:bg-muted/70">{r}</button>
            ))}
          </div>
        )}
      </section>

      {term.length < 2 ? (
        <SearchTips />
      ) : results.error ? <ErrorState error={results.error} onRetry={() => results.refetch()} />
        : results.data && hits.length === 0 ? (
          <EmptyState icon={<SearchIcon />} title="No orders found"
            description={results.data.length > 0
              ? `No approved order matches “${term}”. Web orders show when you type the customer's full mobile number.`
              : `Nothing matches “${term}”${field === 'all' ? '' : ` in ${meta.label.toLowerCase()}`}. Try another field, or fewer characters.`} />
        ) : results.data && (
          <>
            {onePerson && <SearchCustomerPanel hits={hits} />}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="no-scrollbar -mx-1 flex max-w-full gap-1.5 overflow-x-auto px-1" role="tablist" aria-label="Which list">
                <Chip on={list === 'all'} onClick={() => update({ list: 'all' })}>All <Count n={hits.length} /></Chip>
                <Chip on={list === 'approved'} onClick={() => update({ list: 'approved' })}><PackageCheck className="size-3.5" /> Approved orders <Count n={approved.length} /></Chip>
                {fullPhone && <Chip on={list === 'web'} onClick={() => update({ list: 'web' })}><Globe className="size-3.5" /> Web orders <Count n={web.length} /></Chip>}
                {!fullPhone && <span className="hidden shrink-0 self-center text-xs text-muted-foreground sm:inline">Web orders show for a full mobile number</span>}
              </div>
              <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
                Sort
                <select value={sort} onChange={(e) => update({ sort: e.target.value })} className="h-8 rounded-lg border bg-background px-2 text-[13px] text-foreground">
                  <option value="new">Newest first</option>
                  <option value="old">Oldest first</option>
                  <option value="amount">Highest amount</option>
                </select>
              </label>
            </div>
            {hits.length === 50 && <p className="text-xs text-muted-foreground">Showing the first 50 matches. Add more characters to narrow it down.</p>}

            {(list !== 'web' || !fullPhone) && (
              <OrderList title="Approved orders" description="Confirmed orders on their way through packing, courier and delivery." icon={<PackageCheck className="size-4" />} rows={approved} details={details} onChanged={refresh}
                empty="No approved order matches." to="/admin/orders/approved" />
            )}
            {list !== 'approved' && fullPhone && (
              <OrderList title="Web orders" description="Not approved yet: call, approve or cancel from here." icon={<Globe className="size-4" />} rows={web} details={details} web onChanged={refresh}
                empty="No web order matches." to="/admin/orders/web" />
            )}
          </>
        )}
    </div>
  )
}

const Count = ({ n }: { n: number }) => <span className="rounded-full bg-current/10 px-1.5 text-[11px] tabular-nums">{n}</span>
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="tab" aria-selected={on} onClick={onClick}
      className={cn('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors',
        on ? 'border-foreground/40 bg-accent font-medium text-foreground' : 'bg-card text-muted-foreground hover:text-foreground')}>
      {children}
    </button>
  )
}

function OrderList({ title, description, icon, rows, details, web = false, onChanged, empty, to }: {
  title: string; description: string; icon: ReactNode; rows: OrderHit[]; details: Map<string, OrderListItem>; web?: boolean; onChanged: () => void; empty: string; to: string
}) {
  return (
    <section className="overflow-hidden rounded-2xl border bg-card" aria-label={title}>
      <header className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-medium" title={description}>{icon} {title} <span className="font-normal text-muted-foreground tabular-nums">{rows.length}</span></h2>
        <Link to={to} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">Open list <ArrowRight className="size-3.5" /></Link>
      </header>
      {rows.length === 0 ? <p className="px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p> : (
        <>
          {/* A computer: one row per order. */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[960px] text-left text-sm">
              <thead className="text-[11px] text-muted-foreground">
                <tr className="border-b">
                  <th className="px-4 py-2 font-normal">Invoice</th>
                  <th className="px-3 py-2 font-normal">Customer</th>
                  <th className="px-3 py-2 font-normal">Products</th>
                  <th className="px-3 py-2 font-normal">Note</th>
                  <th className="px-3 py-2 font-normal">Tracking</th>
                  <th className="px-3 py-2 text-right font-normal">Total</th>
                  <th className="px-3 py-2 font-normal">User</th>
                  <th className="px-4 py-2 text-right font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((o) => <OrderRow key={o.id} o={o} d={details.get(o.id)} web={web} onChanged={onChanged} />)}
              </tbody>
            </table>
          </div>
          {/* A phone: one card per order. */}
          <ul className="divide-y lg:hidden">
            {rows.map((o) => <OrderCard key={o.id} o={o} d={details.get(o.id)} web={web} onChanged={onChanged} />)}
          </ul>
        </>
      )}
    </section>
  )
}

/** The tracking link (or ID) as a message to paste to the customer. */
function customerMessage(o: OrderHit, d: OrderListItem | undefined): string | null {
  const s = d?.shipment
  const code = s ? s.tracking_number ?? s.consignment_id : o.parcel?.tracking
  if (s?.tracking_url) return `Here is the tracking link for your order ${o.order_number}: ${s.tracking_url}`
  if (code) return `Your order ${o.order_number} is with ${s?.courier ?? o.parcel?.courier ?? 'the courier'}. Tracking ID: ${code}`
  return null
}

const DOT: Record<string, string> = {
  success: 'bg-emerald-500', info: 'bg-sky-500', warning: 'bg-amber-500', danger: 'bg-red-500', destructive: 'bg-red-500', violet: 'bg-violet-500',
}

/** The order number, where it is now (Pending, RTS, Shipped, Delivered, Return pending…) and the date. */
function InvoiceCell({ o }: { o: OrderHit }) {
  const stage = stageOf(o.status, o.confirmed_at)
  const meta = STAGE[stage]
  // The finer status only when it says more than the stage (Pending · Packing), not Shipped twice.
  const detail = o.status === 'CONFIRMED' ? null : statusBeyondStage(stage, o.status)
  return (
    <div className="min-w-0">
      <Link to={`/admin/orders/${o.id}`} className="font-medium underline-offset-2 hover:underline">{o.order_number}</Link>
      <p className="mt-0.5 flex items-center gap-1.5 text-xs whitespace-nowrap">
        <span className={cn('size-1.5 shrink-0 rounded-full', DOT[meta?.variant ?? ''] ?? 'bg-zinc-400')} />
        <span className="font-medium">{meta?.label ?? o.status}</span>
        {detail && <span className="text-muted-foreground">· {detail}</span>}
      </p>
      <p className="mt-0.5 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums" title={timeAgo(o.created_at)}>{formatDateTime(o.created_at)}</p>
    </div>
  )
}

function CustomerCell({ o }: { o: OrderHit }) {
  return (
    <div className="min-w-0 text-xs">
      <p className="truncate text-sm font-medium">{o.customer_name}</p>
      <PhoneMenu orderId={o.id} phone={o.customer_phone} name={o.customer_name} kind={o.confirmed_at ? 'APPROVED_ORDER' : 'WEB_ORDER'} className="font-normal text-muted-foreground" />
      <p className="truncate text-muted-foreground" title={o.shipping_address}>{o.shipping_address}</p>
    </div>
  )
}

/** Each item with its picture; on a partly delivered order, what the customer kept and what came back. */
function ProductsCell({ o, d }: { o: OrderHit; d: OrderListItem | undefined }) {
  if (!d) return <span className="text-xs text-muted-foreground">—</span>
  const lines = d.lines ?? []
  const partial = o.status === 'PARTIALLY_DELIVERED'
  const recorded = partialRecorded(lines)
  if (!lines.length) return <p className="text-xs text-muted-foreground">{d.items_preview ?? `${d.item_count} item(s)`}</p>
  return (
    <div className="min-w-0 space-y-2">
      {lines.map((l, i) => {
        const outcome = partial && !recorded ? null : itemOutcome(l.quantity, l.returned, l.damaged, l.expected_back, partial)
        return (
          <div key={i} className="flex items-center gap-2.5">
            <ProductThumb src={l.image_url} size={40} zoom name={`${l.name}${l.variant && l.variant !== 'Default' ? ` · ${l.variant}` : ''}`} />
            <div className="min-w-0 text-xs leading-tight">
              <p className="line-clamp-2 font-medium" title={l.name}>{l.name}{l.variant && l.variant !== 'Default' ? ` · ${l.variant}` : ''}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-muted-foreground">
                Qty {l.quantity}
                {outcome && <OutcomeTags outcome={outcome} quantity={l.quantity} />}
              </p>
            </div>
          </div>
        )
      })}
      <MoreItems orderId={o.id} more={d.item_count - lines.reduce((a, l) => a + l.quantity, 0)} shown={lines.length} size={40} buttonClassName="pl-[50px]" />
    </div>
  )
}

function noteOf(d: OrderListItem | undefined) { return d?.customer_note || d?.review_note || null }

/** The courier and the tracking link; the copy button puts a message with the link on the clipboard. */
function TrackingCell({ o, d, web }: { o: OrderHit; d: OrderListItem | undefined; web: boolean }) {
  const s = d?.shipment
  const courier = s?.courier ?? o.parcel?.courier
  const code = s ? s.tracking_number ?? s.consignment_id : o.parcel?.tracking ?? null
  const message = customerMessage(o, d)
  if (!courier) return <span className="text-xs text-muted-foreground">{web ? '—' : 'Not booked'}</span>
  return (
    <div className="min-w-0 text-xs">
      <p className="text-muted-foreground">{courier}</p>
      {code && (
        <p className="flex items-center gap-1">
          {s?.tracking_url
            ? <a href={s.tracking_url} target="_blank" rel="noreferrer" className="truncate font-mono text-[11px] text-sky-600 underline-offset-2 hover:underline dark:text-sky-400" title={`Track on ${courier}`}>{code}</a>
            : <span className="truncate font-mono text-[11px]">{code}</span>}
          {message && (
            <button type="button" onClick={() => void copyText(message, 'Tracking message for the customer')} title={`Copy: ${message}`} aria-label="Copy tracking for the customer"
              className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><Copy className="size-3.5" /></button>
          )}
        </p>
      )}
    </div>
  )
}

function OrderRow({ o, d, web, onChanged }: { o: OrderHit; d: OrderListItem | undefined; web: boolean; onChanged: () => void }) {
  const note = noteOf(d)
  return (
    <tr className="align-top transition-colors hover:bg-muted/30">
      <td className="w-36 px-4 py-3"><InvoiceCell o={o} /></td>
      <td className="w-52 max-w-52 px-3 py-3"><CustomerCell o={o} /></td>
      <td className="min-w-64 px-3 py-3"><ProductsCell o={o} d={d} /></td>
      <td className="w-40 max-w-40 px-3 py-3">{note ? <p className="line-clamp-3 text-xs" title={note}>{note}</p> : <span className="text-xs text-muted-foreground">—</span>}</td>
      <td className="w-40 max-w-40 px-3 py-3"><TrackingCell o={o} d={d} web={web} /></td>
      <td className="w-24 px-3 py-3 text-right font-medium tabular-nums"><Money value={o.total_amount} /></td>
      <td className="w-28 px-3 py-3 text-xs whitespace-nowrap text-muted-foreground">{d?.handled_by ?? '—'}</td>
      <td className="w-20 px-4 py-2.5">
        <div className="flex items-center justify-end gap-0.5">
          {!web && <PrintButton o={o} />}
          <OrderRowActions orderId={o.id} orderNumber={o.order_number} status={o.status} web={web} message={customerMessage(o, d)} ownBooking={ownBookingCancellable(d?.shipment)} change={deliveryChange(o.status, d?.shipment)} onChanged={onChanged} />
        </div>
      </td>
    </tr>
  )
}

function PrintButton({ o }: { o: OrderHit }) {
  const directPrint = useDirectPrint()
  return (
    <>
      {directPrint.dialog}
      <Button size="icon-sm" variant="ghost" aria-label={`Print sticker for ${o.order_number}`} title="Print sticker" disabled={directPrint.busy}
        onClick={() => void directPrint.print([o.id], 'label')}><Printer /></Button>
    </>
  )
}

function OrderCard({ o, d, web, onChanged }: { o: OrderHit; d: OrderListItem | undefined; web: boolean; onChanged: () => void }) {
  const note = noteOf(d)
  return (
    <li className="space-y-3 px-4 py-3.5">
      <div className="flex items-start justify-between gap-3">
        <InvoiceCell o={o} />
        <div className="flex shrink-0 items-center gap-0.5">
          <p className="mr-1.5 font-medium tabular-nums"><Money value={o.total_amount} /></p>
          {!web && <PrintButton o={o} />}
          <OrderRowActions orderId={o.id} orderNumber={o.order_number} status={o.status} web={web} message={customerMessage(o, d)} ownBooking={ownBookingCancellable(d?.shipment)} change={deliveryChange(o.status, d?.shipment)} onChanged={onChanged} />
        </div>
      </div>
      <CustomerCell o={o} />
      <ProductsCell o={o} d={d} />
      {note && <p className="text-xs text-muted-foreground">Note: <span className="text-foreground">{note}</span></p>}
      <div className="flex items-end justify-between gap-3">
        <TrackingCell o={o} d={d} web={web} />
        {d?.handled_by && <span className="shrink-0 text-[11px] text-muted-foreground">{d.handled_by}</span>}
      </div>
    </li>
  )
}

function SearchTips() {
  const tips = [
    ['Mobile number', 'All orders of a customer, with their delivery record'],
    ['Invoice', 'The order number, from this store or Shopify / WooCommerce'],
    ['Tracking ID', 'Scan the label with the camera to find the parcel'],
    ['Transaction ID', 'bKash or Nagad payments, to match a payment to its order'],
  ]
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {tips.map(([title, text]) => (
        <div key={title} className="rounded-2xl border border-dashed p-4">
          <p className="text-sm font-medium">{title}</p>
          <p className="mt-1 text-xs text-muted-foreground">{text}</p>
        </div>
      ))}
    </div>
  )
}
