import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Ban, CheckCircle2, PhoneMissed, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Field } from '@/components/common/field'
import { Money } from '@/components/common/money'
import { ProductThumb } from '@/components/common/product-thumb'
import { ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useAuth } from '@/features/auth/auth-context'
import { PhoneRecordCards } from '@/features/orders/courier-record-cards'
import { PhoneMenu } from '@/features/orders/phone-menu'
import { VariantPicker } from '@/features/products/variant-picker'
import { useDebounce } from '@/hooks/use-debounce'
import { useStoreConfig } from '@/hooks/use-store-config'
import { formatDateTime, formatMoney, timeAgo, toNumber } from '@/lib/format'
import { invokeFunction } from '@/lib/functions'
import { normalizePhone } from '@/lib/phone'
import { toast } from '@/lib/toast'
import { abandonedCheckoutDraft, type CheckoutDraft, linkAbandonedCheckout, updateShopifyAbandoned } from '@/services/abandoned'
import { variantsByIds } from '@/services/catalog'
import { adminQuote, createManualOrder } from '@/services/orders'

// Web Orders → Incomplete (selling on Shopify or WooCommerce): a checkout opens on its own page, like a web order.
// Staff call the customer, check the details and products, and then: Approve (the order is made and approved; the
// checkout counts as recovered), No response (it moves to Incomplete no response, to try again later), or Cancel
// (not interested: dismissed, it leaves both tabs; Abandoned Carts → Dismissed can reopen it).

interface Line { variant_id: string; label: string; sku: string; image: string | null; quantity: number; unit_price: number; available: number | null }

/** Web Orders' tab for checkouts called without an answer (orders.tsx INCOMPLETE_NR_TAB). */
const NO_RESPONSE_TAB = 'incomplete_no_response'

export default function IncompleteOrderPage() {
  const { id } = useParams()
  const draft = useQuery({ queryKey: ['abandoned-checkout-draft', id], enabled: !!id, queryFn: () => abandonedCheckoutDraft(id!) })
  if (draft.error) return <ErrorState error={draft.error} onRetry={() => draft.refetch()} />
  if (!draft.data) return <LoadingState />
  return <View key={draft.data.id} d={draft.data} />
}

function View({ d }: { d: CheckoutDraft }) {
  const { can } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { data: config } = useStoreConfig()
  const priceOverride = can('orders.price_override')
  const platform = d.platform === 'WOOCOMMERCE' ? 'WooCommerce' : 'Shopify'
  const called = d.follow_up === 'CONTACTED'
  const back = { to: `/admin/orders/web?tab=${called ? NO_RESPONSE_TAB : 'incomplete'}`, label: called ? 'Incomplete no response' : 'Incomplete' }
  const recovered = d.status === 'RECOVERED'
  const dismissed = d.follow_up === 'DISMISSED' && !recovered

  const [f, setF] = useState({ name: d.customer_name ?? '', phone: d.phone ?? '', address: d.address ?? '', district: d.district ?? '', area: '', note: '' })
  const [lines, setLines] = useState<Line[] | null>(null)
  const [discount, setDiscount] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const missing = d.items.filter((i) => !i.variant_id)

  // The cart, matched to your products (by the store's variant link, then SKU).
  useEffect(() => {
    const matched = d.items.filter((i) => i.variant_id)
    if (!matched.length) { setLines([]); return }
    variantsByIds([...new Set(matched.map((i) => i.variant_id!))]).then((variants) => setLines(variants.map((v) => ({
      variant_id: v.variant_id!,
      label: `${v.product_name}${v.variant_title && v.variant_title !== 'Default' ? ` · ${v.variant_title}` : ''}`,
      sku: v.sku ?? '', image: v.image_url,
      quantity: Math.max(1, matched.filter((i) => i.variant_id === v.variant_id).reduce((a, i) => a + i.quantity, 0)),
      unit_price: toNumber(v.unit_price), available: v.track_inventory ? v.available : null,
    }))), () => { setLines([]); toast.warning('Could not load the products — add them by hand') })
  }, [d])

  const phone = normalizePhone(f.phone)
  const quoteInput = useDebounce({ lines: (lines ?? []).map((l) => ({ variant_id: l.variant_id, quantity: l.quantity, unit_price: priceOverride ? l.unit_price : undefined })), district: f.district, area: f.area }, 300)
  const quote = useQuery({
    queryKey: ['admin-quote', 'incomplete', quoteInput, phone],
    enabled: quoteInput.lines.length > 0 && !!quoteInput.district,
    placeholderData: keepPreviousData, retry: false,
    queryFn: () => adminQuote(quoteInput.lines, quoteInput.district, quoteInput.area, 'standard', undefined, phone),
  })
  const q = quote.data
  const subtotal = q?.subtotal ?? (lines ?? []).reduce((s, l) => s + l.quantity * l.unit_price, 0)
  const delivery = q ? toNumber(q.delivery_charge) - toNumber(q.delivery_discount) : null
  const off = priceOverride ? Math.max(Number(discount) || 0, 0) : 0
  const total = Math.max(subtotal - toNumber(q?.coupon_discount) - off + (delivery ?? 0), 0)

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['shopify-abandoned'] })
    void queryClient.invalidateQueries({ queryKey: ['abandoned-counts'] })
    void queryClient.invalidateQueries({ queryKey: ['abandoned-checkout-draft', d.id] })
  }
  const followUp = useMutation({
    mutationFn: (v: { status: 'CONTACTED' | 'DISMISSED' | 'OPEN' | 'UNCALLED'; note: string }) => updateShopifyAbandoned(d.id, v.status, v.note),
    onSuccess: (_, v) => {
      const who = f.name || 'Checkout'
      refresh()
      if (v.status === 'OPEN') { toast.success(`${who}: back in Incomplete`); return }
      toast.success(v.status === 'CONTACTED' ? `${who}: moved to Incomplete no response` : v.status === 'UNCALLED' ? `${who}: moved to Incomplete` : `${who}: cancelled`)
      navigate(back.to)
    },
  })
  const approve = useMutation({
    mutationFn: async () => {
      const order = await createManualOrder({
        customer: { full_name: f.name.trim(), phone, email: d.email || null },
        shipping: { address: f.address.trim(), district: f.district, area: f.area || null, city: d.city || null },
        items: (lines ?? []).map((l) => ({ variant_id: l.variant_id, quantity: l.quantity, unit_price: priceOverride ? l.unit_price : undefined })),
        delivery_method: 'standard',
        payment_method: 'COD',
        manual_discount: off,
        customer_note: f.note.trim() || null,
        internal_note: `From the ${platform} checkout ${d.name ?? ''}`.trim(),
      }, true)
      if (order?.id) {
        await linkAbandonedCheckout(d.id, order.id).catch(() => toast.warning('Order approved, but the checkout could not be marked recovered'))
        // The courier check made while calling goes onto the order (no second lookup).
        void invokeFunction('fraud-check', { order_id: order.id, reuse: true }).catch(() => undefined)
      }
      return order
    },
    onSuccess: (order) => {
      toast.success(`Order ${order?.order_number ?? ''} approved`)
      refresh()
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      navigate(back.to)
    },
  })

  const stockErrors = q?.stock_errors ?? []
  const problems = [
    f.name.trim().length < 2 && 'the name',
    phone.length < 11 && 'a mobile number',
    f.address.trim().length < 5 && 'the address',
    !f.district && 'the district',
    lines !== null && lines.length === 0 && 'a product',
  ].filter(Boolean) as string[]
  const busy = approve.isPending || followUp.isPending
  const open = !recovered && !dismissed
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((v) => ({ ...v, [k]: e.target.value }))
  const updateLine = (i: number, patch: Partial<Line>) => setLines((ls) => (ls ?? []).map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const history = (d.notes ?? '').split('\n').filter(Boolean).reverse()

  return (
    <div className="space-y-4">
      <Link to={back.to} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> {back.label}</Link>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold">{f.name || 'No name yet'}</h1>
            <Badge variant="outline">{recovered ? 'Ordered' : dismissed ? 'Cancelled' : called ? 'Incomplete · no response' : 'Incomplete'}</Badge>
            <Badge variant="neutral">{platform} checkout{d.name ? ` ${d.name}` : ''}</Badge>
            {(d.contact_count ?? 0) > 0 && <Badge variant="warning">Called {d.contact_count}×</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">
            {d.shop_created_at ? <>{formatDateTime(d.shop_created_at)} · left {timeAgo(d.shop_created_at)} · </> : null}
            {phone ? <PhoneMenu orderId="" phone={phone} name={f.name || 'Customer'} kind="WEB_ORDER" /> : (d.email ?? 'No phone')}
            {' · '}Cash on delivery
          </p>
        </div>
        {/* On a phone: Approve across the full width first, No response and Cancel sharing the row under it. */}
        {open && (
          <div className="flex flex-wrap items-center gap-2">
            {can('orders.create') && (
              <Button size="sm" className="max-sm:w-full" disabled={busy || problems.length > 0 || lines === null || stockErrors.length > 0} onClick={() => approve.mutate()}>
                {approve.isPending ? <Spinner /> : <CheckCircle2 />} Approve order
              </Button>
            )}
            {/* Already in Incomplete no response: what is left is Approve or Cancel. */}
            {can('orders.update') && !called && (
              <Button size="sm" variant="outline" className="max-sm:flex-1" disabled={busy} onClick={() => followUp.mutate({ status: 'CONTACTED', note: 'No response' })}>
                {followUp.isPending && followUp.variables?.status === 'CONTACTED' ? <Spinner /> : <PhoneMissed />} No response
              </Button>
            )}
            {/* Incomplete no response: back to Incomplete, to be called again (the calls so far are kept). */}
            {can('orders.update') && called && (
              <Button size="sm" variant="outline" className="max-sm:flex-1" disabled={busy} onClick={() => followUp.mutate({ status: 'UNCALLED', note: 'Moved back to Incomplete' })}>
                {followUp.isPending && followUp.variables?.status === 'UNCALLED' ? <Spinner /> : <RotateCcw />} Move to Incomplete
              </Button>
            )}
            {can('orders.update') && <Button size="sm" variant="outline" className="max-sm:flex-1" disabled={busy} onClick={() => setCancelling(true)}><Ban /> Cancel</Button>}
          </div>
        )}
      </div>

      {recovered && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <CheckCircle2 className="size-4 shrink-0" /> This checkout became an order.
          {d.order_id && <Link to={`/admin/orders/${d.order_id}`} className="font-medium underline underline-offset-2">Open the order</Link>}
        </p>
      )}
      {dismissed && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-sm">
          <Ban className="size-4 shrink-0 text-muted-foreground" /> Cancelled: not interested.
          {can('orders.update') && <Button size="sm" variant="outline" className="ml-auto h-7" disabled={busy} onClick={() => followUp.mutate({ status: 'OPEN', note: 'Reopened' })}><RotateCcw /> Reopen</Button>}
        </p>
      )}
      {open && problems.length > 0 && can('orders.create') && (
        <p className="text-xs text-muted-foreground">To approve, add {problems.join(', ')}.</p>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          {/* How this number did with couriers before, as on New order. */}
          {/^01[3-9]\d{8}$/.test(phone) && <PhoneRecordCards phone={phone} />}
          <Card>
            <CardHeader><CardTitle className="text-sm">Customer & delivery</CardTitle></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              <Field label="Name" htmlFor="io-name" required><Input id="io-name" value={f.name} onChange={set('name')} /></Field>
              <Field label="Phone" htmlFor="io-phone" required><Input id="io-phone" inputMode="tel" value={f.phone} onChange={set('phone')} /></Field>
              <Field label="Address" htmlFor="io-address" required className="sm:col-span-2"><Input id="io-address" value={f.address} onChange={set('address')} /></Field>
              <Field label="District" required>
                <Select value={f.district} onValueChange={(v) => setF((x) => ({ ...x, district: v }))}>
                  <SelectTrigger aria-label="District"><SelectValue placeholder="Choose district" /></SelectTrigger>
                  <SelectContent className="max-h-72">{(config?.delivery.districts ?? []).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Area" htmlFor="io-area"><Input id="io-area" value={f.area} onChange={set('area')} placeholder="Optional" /></Field>
              <Field label="Note for the order" htmlFor="io-note" className="sm:col-span-2"><Input id="io-note" value={f.note} onChange={set('note')} placeholder="e.g. deliver after 5 pm" /></Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">Products</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              {lines === null ? <LoadingState /> : (
                <>
                  {lines.length > 0 && (
                    <ul className="divide-y rounded-lg border">
                      {lines.map((l, i) => (
                        <li key={l.variant_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-2.5">
                          <ProductThumb src={l.image} size={48} zoom name={l.label} />
                          <div className="min-w-0 flex-1 basis-40">
                            <p className="line-clamp-2 text-sm font-medium">{l.label}</p>
                            <p className="text-xs text-muted-foreground">{l.sku}{l.available !== null ? ` · ${l.available} in stock` : ''}</p>
                          </div>
                          <Input type="number" min={1} value={l.quantity} aria-label={`Quantity of ${l.label}`} className="h-8 w-16"
                            onChange={(e) => updateLine(i, { quantity: Math.max(1, Number(e.target.value) || 1) })} />
                          {priceOverride
                            ? <Input type="number" min={0} value={l.unit_price} aria-label={`Price of ${l.label}`} className="h-8 w-24" onChange={(e) => updateLine(i, { unit_price: Number(e.target.value) || 0 })} />
                            : <span className="w-20 text-right text-xs text-muted-foreground tabular-nums">× {formatMoney(l.unit_price)}</span>}
                          <span className="w-20 text-right text-sm font-medium tabular-nums">{formatMoney(l.quantity * l.unit_price)}</span>
                          <Button variant="ghost" size="icon-sm" aria-label={`Remove ${l.label}`} onClick={() => setLines((ls) => (ls ?? []).filter((_, j) => j !== i))}><Trash2 /></Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {missing.length > 0 && (
                    <p className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      <AlertTriangle className="mt-px size-4 shrink-0" />
                      <span>Not found in your products, add it below if they want it: {missing.map((i) => `${i.title}${i.variant ? ` · ${i.variant}` : ''} ×${i.quantity}`).join(', ')}</span>
                    </p>
                  )}
                  <VariantPicker onPick={(v) => setLines((ls) => {
                    const cur = ls ?? []
                    return cur.some((l) => l.variant_id === v.variant_id)
                      ? cur.map((l) => (l.variant_id === v.variant_id ? { ...l, quantity: l.quantity + 1 } : l))
                      : [...cur, { variant_id: v.variant_id!, label: `${v.product_name}${v.variant_title && v.variant_title !== 'Default' ? ` · ${v.variant_title}` : ''}`, sku: v.sku ?? '', image: v.image_url, quantity: 1, unit_price: toNumber(v.unit_price), available: v.track_inventory ? v.available : null }]
                  })} />
                </>
              )}
              {stockErrors.map((e) => <p key={e.variant_id} className="text-xs text-destructive">{e.message}</p>)}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-sm">Summary</CardTitle></CardHeader>
            <CardContent className="grid gap-3 text-sm">
              {priceOverride && <Field label="Extra discount" htmlFor="io-disc"><Input id="io-disc" type="number" min={0} value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" /></Field>}
              <dl className="space-y-1.5">
                <div className="flex justify-between"><dt className="text-muted-foreground">Products</dt><dd><Money value={subtotal} /></dd></div>
                {toNumber(q?.coupon_discount) + off > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Discount</dt><dd><Money value={-(toNumber(q?.coupon_discount) + off)} /></dd></div>}
                <div className="flex justify-between"><dt className="text-muted-foreground">Delivery{q?.delivery_zone ? ` · ${q.delivery_zone.name}` : ''}</dt>
                  <dd>{delivery === null ? <span className="text-xs text-muted-foreground">{f.district ? '…' : 'choose district'}</span> : <Money value={delivery} />}</dd></div>
                <div className="flex justify-between border-t pt-1.5 text-base font-semibold"><dt>COD to collect</dt><dd><Money value={total} /></dd></div>
              </dl>
              {d.total !== undefined && toNumber(d.total) !== total && <p className="text-xs text-muted-foreground">At the {platform} checkout: {formatMoney(toNumber(d.total))}</p>}
              {quote.error && <p className="text-xs text-destructive">{(quote.error as Error).message.replace(/^[A-Z_]+: /, '')}</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">Calls</CardTitle></CardHeader>
            <CardContent className="text-sm">
              {history.length === 0
                ? <p className="text-muted-foreground">Not called yet. Tap the number at the top to call.</p>
                : <ul className="space-y-1.5">{history.map((h, i) => <li key={i} className="text-muted-foreground"><span className="text-foreground">{h.split(' — ')[1] ?? h}</span>{h.includes(' — ') ? ` · ${h.split(' — ')[0]}` : ''}</li>)}</ul>}
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog open={cancelling} onOpenChange={setCancelling} destructive reason reasonLabel="Why? (optional, kept with the checkout)"
        title={`Cancel ${f.name || 'this checkout'}?`}
        description="Not interested: it leaves Incomplete. You can still find it, and reopen it, under Abandoned Carts → Dismissed."
        confirmLabel="Cancel checkout"
        onConfirm={(reason) => followUp.mutateAsync({ status: 'DISMISSED', note: reason.trim() ? `Cancelled: ${reason.trim()}` : 'Cancelled' })} />
    </div>
  )
}
