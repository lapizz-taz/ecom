import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowLeft, Ban, Check, CheckCircle2, Copy, MoreHorizontal, Phone, PhoneCall, RotateCcw, ShoppingBag, Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Field } from '@/components/common/field'
import { matchDistrict } from '@/lib/order-paste'
import { useDistrictFromAddress } from '@/hooks/use-district-from-address'
import { Money } from '@/components/common/money'
import { ProductThumb } from '@/components/common/product-thumb'
import { ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { PhoneRecordCards } from '@/features/orders/courier-record-cards'
import { copyText, PhoneMenu } from '@/features/orders/phone-menu'
import { CallButton } from '@/features/pbx/call-button'
import { VariantPicker } from '@/features/products/variant-picker'
import { waNumber } from '@/features/storefront/whatsapp-confirm'
import { useDebounce } from '@/hooks/use-debounce'
import { useOrderSources } from '@/hooks/use-order-sources'
import { useStoreConfig } from '@/hooks/use-store-config'
import { formatDateTime, formatMoney, timeAgo, toNumber } from '@/lib/format'
import { invokeFunction } from '@/lib/functions'
import { normalizePhone } from '@/lib/phone'
import { SEGMENT } from '@/lib/status'
import { toast } from '@/lib/toast'
import { abandonedCheckoutDraft, type CheckoutDraft, linkAbandonedCheckout, updateShopifyAbandoned } from '@/services/abandoned'
import { variantsByIds } from '@/services/catalog'
import { findCustomerByPhone } from '@/services/customers'
import { adminQuote, createManualOrder, phoneCustomerRecord, setOrderSource } from '@/services/orders'
import { BrandLogo, BrandLogoFor, BrandName } from '@/components/brand/brand-logo'
import { PageLoading } from '@/features/shell/page-skeletons'

// Web Orders → Incomplete (selling on Shopify or WooCommerce): a checkout opens on its own page, laid out like a web
// order's (4 Dec 2026): the call card (Call, WhatsApp, Approve; the status with "What did the customer say?"), the
// delivery record, the products, pricing and profit, notes and activity, and the customer, shipping and source.
// Statuses: Incomplete, Incomplete no response, Cancelled (Abandoned Carts → Dismissed can reopen it). Only Approve
// makes a real order (approved, the checkout counted as recovered).

interface Line { variant_id: string; label: string; sku: string; image: string | null; quantity: number; unit_price: number; available: number | null }

/** Web Orders' tab for checkouts called without an answer (orders.tsx INCOMPLETE_NR_TAB). */
const NO_RESPONSE_TAB = 'incomplete_no_response'
const CANCEL_REASONS = ['Not interested', 'Ordered somewhere else', 'Price too high', 'Wrong number', 'Phone off', 'Just looking', 'Duplicate', 'Other']
type Status = 'NONE' | 'CONTACTED' | 'DISMISSED'
const STATUS_LABEL: Record<Status, string> = { NONE: 'Incomplete', CONTACTED: 'Incomplete no response', DISMISSED: 'Cancelled' }

export default function IncompleteOrderPage() {
  const { id } = useParams()
  const draft = useQuery({ queryKey: ['abandoned-checkout-draft', id], enabled: !!id, queryFn: () => abandonedCheckoutDraft(id!) })
  if (draft.error) return <ErrorState error={draft.error} onRetry={() => draft.refetch()} />
  if (!draft.data) return <PageLoading />
  return <View key={draft.data.id} d={draft.data} />
}

function View({ d }: { d: CheckoutDraft }) {
  const { can } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { data: config } = useStoreConfig()
  const districts = useMemo(() => config?.delivery.districts ?? [], [config?.delivery.districts])
  const sources = useOrderSources()
  const priceOverride = can('orders.price_override')
  const platform = d.platform === 'WOOCOMMERCE' ? 'WooCommerce' : 'Shopify'
  const recovered = d.status === 'RECOVERED'
  const status: Status = d.follow_up === 'CONTACTED' ? 'CONTACTED' : d.follow_up === 'DISMISSED' ? 'DISMISSED' : 'NONE'
  const called = status === 'CONTACTED'
  const back = { to: `/admin/orders/web?tab=${called ? NO_RESPONSE_TAB : 'incomplete'}`, label: called ? 'Incomplete no response' : 'Incomplete' }
  const dismissed = status === 'DISMISSED' && !recovered
  const open = !recovered && !dismissed

  const [f, setF] = useState({ name: d.customer_name ?? '', phone: d.phone ?? '', address: d.address ?? '', district: d.district ?? '', area: '', note: '' })
  // The checkout's district as the store's list names it, or left for the agent to choose (never shown empty yet counted).
  useEffect(() => {
    if (!districts.length || !f.district || districts.includes(f.district)) return
    setF((x) => ({ ...x, district: matchDistrict(x.district, districts) }))
  }, [districts, f.district])
  // No district: the one the address names fills the box (5 Dec 2026).
  const districtFound = useDistrictFromAddress([f.address, f.area].join(', '), f.district, districts, (district) => setF((x) => ({ ...x, district })))
  const [lines, setLines] = useState<Line[] | null>(null)
  const [discount, setDiscount] = useState('')
  const [deliveryText, setDeliveryText] = useState('')
  const [memo, setMemo] = useState('')
  const [source, setSource] = useState('')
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
  const mobile = /^01[3-9]\d{8}$/.test(phone)
  const quoteInput = useDebounce({ lines: (lines ?? []).map((l) => ({ variant_id: l.variant_id, quantity: l.quantity, unit_price: priceOverride ? l.unit_price : undefined })), district: f.district, area: f.area }, 300)
  const quote = useQuery({
    queryKey: ['admin-quote', 'incomplete', quoteInput, phone],
    enabled: quoteInput.lines.length > 0, // no district: the default delivery zone prices it
    placeholderData: keepPreviousData, retry: false,
    queryFn: () => adminQuote(quoteInput.lines, quoteInput.district, quoteInput.area, 'standard', undefined, phone),
  })
  const q = quote.data
  const subtotal = q?.subtotal ?? (lines ?? []).reduce((s, l) => s + l.quantity * l.unit_price, 0)
  const quoted = q ? toNumber(q.delivery_charge) - toNumber(q.delivery_discount) : null
  const delivery = priceOverride && deliveryText !== '' ? Math.max(Number(deliveryText) || 0, 0) : quoted
  const off = priceOverride ? Math.max(Number(discount) || 0, 0) : 0
  const discounts = toNumber(q?.coupon_discount) + off
  const total = Math.max(subtotal - discounts + (delivery ?? 0), 0)

  // The same record the Delivery record panel reads (shared cache): this shop's own orders with the number.
  const record = useQuery({ queryKey: ['phone-record', phone], enabled: mobile, queryFn: () => phoneCustomerRecord(phone), staleTime: 5 * 60_000, retry: false })
  const ours = record.data?.record.ours
  const customer = useQuery({ queryKey: ['customer-by-phone', phone], enabled: mobile && can('customers.view'), queryFn: () => findCustomerByPhone(phone) })

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['shopify-abandoned'] })
    void queryClient.invalidateQueries({ queryKey: ['abandoned-counts'] })
    void queryClient.invalidateQueries({ queryKey: ['abandoned-checkout-draft', d.id] })
  }
  const followUp = useMutation({
    mutationFn: (v: { status: 'CONTACTED' | 'DISMISSED' | 'OPEN' | 'UNCALLED'; note: string }) => updateShopifyAbandoned(d.id, v.status, v.note),
    onSuccess: (_, v) => {
      const who = f.name || 'Checkout'
      toast.success(v.status === 'CONTACTED' ? `${who}: Incomplete no response` : v.status === 'UNCALLED' ? `${who}: back in Incomplete`
        : v.status === 'DISMISSED' ? `${who}: cancelled` : 'Saved')
      refresh()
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
        delivery_charge: priceOverride && deliveryText !== '' ? delivery : null,
        customer_note: f.note.trim() || null,
        internal_note: [`From the ${platform} checkout ${d.name ?? ''}`.trim(), memo.trim()].filter(Boolean).join('. '),
      }, true)
      if (order?.id) {
        await linkAbandonedCheckout(d.id, order.id).catch(() => toast.warning('Order approved, but the checkout could not be marked recovered'))
        if (source) await setOrderSource(order.id, source).catch(() => toast.warning('Order approved, but its source could not be saved'))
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
    lines !== null && lines.length === 0 && 'a product',
  ].filter(Boolean) as string[]
  const busy = approve.isPending || followUp.isPending
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((v) => ({ ...v, [k]: e.target.value }))
  const updateLine = (i: number, patch: Partial<Line>) => setLines((ls) => (ls ?? []).map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const history = (d.notes ?? '').split('\n').filter(Boolean).reverse()
  const lastNote = history[0]?.split(' — ')[1]
  const items = (lines ?? []).map((l) => `${l.label} ×${l.quantity}`).join(', ') || d.items.map((i) => `${i.title} ×${i.quantity}`).join(', ')
  const wa = waNumber(phone)
  const waText = `Hi${f.name ? ` ${f.name.split(' ')[0]}` : ''}, you left ${items} in your cart at ${config?.store.name ?? 'our store'}.${d.recovery_url ? ` Finish your order here: ${d.recovery_url}` : ' Shall we place the order for you?'}`
  const waHref = wa ? `https://wa.me/${wa}?text=${encodeURIComponent(waText)}` : null

  return (
    <div className="space-y-4">
      <Link to={back.to} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> {back.label}</Link>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-medium">{f.name || 'No name yet'}</h1>
            <Badge variant="outline">{recovered ? 'Ordered' : STATUS_LABEL[status]}</Badge>
            <Badge variant="neutral" className="gap-1"><BrandLogoFor value={d.platform ?? 'SHOPIFY'} size={12} />{platform} checkout{d.name ? ` ${d.name}` : ''}</Badge>
            <Badge variant="neutral">Cash on delivery</Badge>
            {(d.contact_count ?? 0) > 0 && <Badge variant="warning">Called {d.contact_count}×</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">
            {d.shop_created_at ? <>{formatDateTime(d.shop_created_at)} · left {timeAgo(d.shop_created_at)} · </> : null}
            {phone ? <PhoneMenu orderId="" phone={phone} name={f.name || 'Customer'} kind="WEB_ORDER" /> : (d.email ?? 'No phone')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {open && can('orders.update') && <Button size="sm" variant="outline" disabled={busy} onClick={() => setCancelling(true)}><Ban /> Cancel</Button>}
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon-sm" variant="outline" aria-label="More actions"><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {waHref && <DropdownMenuItem asChild><a href={waHref} target="_blank" rel="noreferrer"><BrandLogo brand="whatsapp" size={16} decorative /> Send the cart on WhatsApp</a></DropdownMenuItem>}
              {d.recovery_url && <DropdownMenuItem onSelect={() => void copyText(d.recovery_url!, 'Checkout link')}><Copy /> Copy checkout link</DropdownMenuItem>}
              <DropdownMenuItem asChild><Link to="/admin/orders/abandoned"><ShoppingBag /> Abandoned Carts</Link></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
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
          {can('orders.update') && <Button size="sm" variant="outline" className="ml-auto h-7" disabled={busy} onClick={() => followUp.mutate({ status: 'UNCALLED', note: 'Reopened' })}><RotateCcw /> Reopen</Button>}
        </p>
      )}

      {open && (
        <CallCard d={d} status={status} lastNote={lastNote} phone={phone} waHref={waHref} busy={busy}
          canApprove={can('orders.create')} canSave={can('orders.update')}
          approveBlocked={problems.length > 0 || lines === null || stockErrors.length > 0}
          problems={problems} approving={approve.isPending} saving={followUp.isPending}
          onApprove={() => approve.mutate()} onSave={(s, note) => followUp.mutate({ status: s, note })} />
      )}

      {mobile && <PhoneRecordCards phone={phone} />}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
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

          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader><CardTitle className="text-sm">Pricing</CardTitle></CardHeader>
              <CardContent className="grid gap-3 text-sm">
                {priceOverride && (
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Extra discount" htmlFor="io-disc"><Input id="io-disc" type="number" min={0} value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" /></Field>
                    <Field label="Delivery charge" htmlFor="io-del"><Input id="io-del" type="number" min={0} value={deliveryText} onChange={(e) => setDeliveryText(e.target.value)} placeholder={quoted !== null ? String(quoted) : ''} /></Field>
                  </div>
                )}
                <dl className="space-y-1.5">
                  <div className="flex justify-between"><dt className="text-muted-foreground">Products subtotal</dt><dd><Money value={subtotal} /></dd></div>
                  {discounts > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Discount</dt><dd><Money value={-discounts} /></dd></div>}
                  <div className="flex justify-between"><dt className="text-muted-foreground">Delivery{q?.delivery_zone ? ` (${q.delivery_zone.name})` : ''}</dt>
                    <dd>{delivery === null ? <span className="text-xs text-muted-foreground">…</span> : <Money value={delivery} />}</dd></div>
                  <div className="flex justify-between border-t pt-1.5 font-medium"><dt>Order total</dt><dd><Money value={total} /></dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Paid</dt><dd><Money value={0} /></dd></div>
                  <div className="flex justify-between text-base font-medium"><dt>COD to collect</dt><dd><Money value={total} /></dd></div>
                </dl>
                {d.total !== undefined && toNumber(d.total) !== total && <p className="text-xs text-muted-foreground">At the {platform} checkout: {formatMoney(toNumber(d.total))}</p>}
                {quote.error && <p className="text-xs text-destructive">{(quote.error as Error).message.replace(/^[A-Z_]+: /, '')}</p>}
              </CardContent>
            </Card>
            {can('finance.view') && (
              <Card>
                <CardHeader><CardTitle className="text-sm">Financial summary</CardTitle></CardHeader>
                <CardContent className="text-sm">
                  {q?.cost_total === undefined ? <p className="text-muted-foreground">Add products to see the profit.</p> : (
                    <dl className="space-y-1.5">
                      <div className="flex justify-between"><dt className="text-muted-foreground">Product revenue</dt><dd><Money value={subtotal - discounts} /></dd></div>
                      <div className="flex justify-between"><dt className="text-muted-foreground">Delivery income</dt><dd><Money value={delivery ?? 0} /></dd></div>
                      <div className="flex justify-between"><dt className="text-muted-foreground">Cost of goods</dt><dd><Money value={-toNumber(q.cost_total)} /></dd></div>
                      <div className="flex justify-between border-t pt-1.5 font-medium"><dt>Gross profit</dt><dd><Money value={subtotal - discounts + (delivery ?? 0) - toNumber(q.cost_total)} /></dd></div>
                      <p className="pt-1 text-xs text-muted-foreground">Before the courier's charge; counted once the order is approved.</p>
                    </dl>
                  )}
                </CardContent>
              </Card>
            )}
          </div>

          <Card>
            <CardHeader><CardTitle className="text-sm">Notes</CardTitle></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              <Field label="Note for the customer's order" htmlFor="io-note" hint="Printed on the order, e.g. for the rider"><Input id="io-note" value={f.note} onChange={set('note')} placeholder="e.g. deliver after 5 pm" /></Field>
              <Field label="Internal note" htmlFor="io-memo" hint="For your team; kept on the order when you approve"><Input id="io-memo" value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="e.g. wants the black one" /></Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">Activity</CardTitle></CardHeader>
            <CardContent>
              <ol className="relative space-y-3 border-l pl-4 text-sm">
                {history.map((h, i) => {
                  const [when, what] = h.includes(' — ') ? [h.split(' — ')[0], h.split(' — ').slice(1).join(' — ')] : ['', h]
                  return (
                    <li key={i} className="relative">
                      <span className="absolute top-1.5 -left-[21px] size-2 rounded-full bg-muted-foreground/60" aria-hidden />
                      <p>{what}</p>
                      {when && <p className="text-xs text-muted-foreground">{when}</p>}
                    </li>
                  )
                })}
                <li className="relative">
                  <span className="absolute top-1.5 -left-[21px] size-2 rounded-full bg-muted-foreground/60" aria-hidden />
                  <p>Left the {platform} checkout{d.name ? ` ${d.name}` : ''} without ordering</p>
                  {d.shop_created_at && <p className="text-xs text-muted-foreground">{formatDateTime(d.shop_created_at)}</p>}
                </li>
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Customer</CardTitle>
              {customer.data?.id && <CardAction><Button size="sm" variant="ghost" asChild><Link to={`/admin/customers/${customer.data.id}`}>View</Link></Button></CardAction>}
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="grid gap-3">
                <Field label="Name" htmlFor="io-name" required><Input id="io-name" value={f.name} onChange={set('name')} /></Field>
                <Field label="Phone" htmlFor="io-phone" required><Input id="io-phone" inputMode="tel" value={f.phone} onChange={set('phone')} /></Field>
                {d.email && <p className="text-muted-foreground">{d.email}</p>}
              </div>
              {customer.data?.segment && customer.data.segment !== 'NEW' && (
                customer.data.segment === 'HIGH_RISK'
                  ? <Badge variant="danger">High risk with your shop</Badge>
                  : <Badge variant={SEGMENT[customer.data.segment]?.variant ?? 'neutral'}>{SEGMENT[customer.data.segment]?.label ?? customer.data.segment}</Badge>
              )}
              <dl className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-md bg-muted/50 p-2"><dt className="text-xs text-muted-foreground">Orders</dt><dd className="font-medium">{ours ? ours.total : '—'}</dd></div>
                <div className="rounded-md bg-muted/50 p-2"><dt className="text-xs text-muted-foreground">Delivered</dt><dd className="font-medium">{ours ? ours.delivered : '—'}</dd></div>
                <div className="rounded-md bg-muted/50 p-2"><dt className="text-xs text-muted-foreground">Failed/ret.</dt><dd className="font-medium">{ours ? ours.returned : '—'}</dd></div>
              </dl>
              <p className="text-xs text-muted-foreground">{ours ? (ours.total ? `With your shop · cancelled ${ours.cancelled}` : 'First order with your shop') : 'Their orders with your shop'}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">Shipping</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              <Field label="Address" htmlFor="io-address" required><Input id="io-address" value={f.address} onChange={set('address')} /></Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="District" hint={districtFound ? 'Found from the address' : f.district ? undefined : 'Optional'}>
                  <Select value={f.district} onValueChange={(v) => setF((x) => ({ ...x, district: v }))}>
                    <SelectTrigger aria-label="District"><SelectValue placeholder="Choose" /></SelectTrigger>
                    <SelectContent className="max-h-72">{(config?.delivery.districts ?? []).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field label="Area" htmlFor="io-area"><Input id="io-area" value={f.area} onChange={set('area')} placeholder="Optional" /></Field>
              </div>
              <p className="text-xs text-muted-foreground">Method: Standard</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">Source</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p><BrandName value={d.platform ?? 'SHOPIFY'} className="font-medium">{platform} checkout</BrandName>{d.name ? ` ${d.name}` : ''}<span className="text-muted-foreground"> · left {d.shop_created_at ? timeAgo(d.shop_created_at) : 'earlier'}</span></p>
              {can('orders.create') && open && (
                <Field label="Where did this order come from?" htmlFor="io-source" hint="Saved on the order when you approve">
                  <Select value={source} onValueChange={setSource}>
                    <SelectTrigger id="io-source"><SelectValue placeholder="Choose…" /></SelectTrigger>
                    <SelectContent>{sources.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
              )}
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

/** Like a web order's call card: who to call and how it went, Call / WhatsApp / Approve, and the status with a note. */
function CallCard({ d, status, lastNote, phone, waHref, busy, canApprove, canSave, approveBlocked, problems, approving, saving, onApprove, onSave }: {
  d: CheckoutDraft; status: Status; lastNote?: string; phone: string; waHref: string | null; busy: boolean
  canApprove: boolean; canSave: boolean; approveBlocked: boolean; problems: string[]; approving: boolean; saving: boolean
  onApprove: () => void; onSave: (status: 'CONTACTED' | 'DISMISSED' | 'OPEN' | 'UNCALLED', note: string) => void
}) {
  const [choice, setChoice] = useState<Status>(status)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  useEffect(() => setChoice(status), [status])
  const closing = choice === 'DISMISSED'
  const dirty = choice !== status || note.trim() !== ''
  const save = () => {
    const text = closing ? [reason ? `Cancelled: ${reason}` : 'Cancelled', note.trim()].filter(Boolean).join(' — ') : note.trim()
    // Incomplete again from no response: back to the first tab, the calls so far kept. Same status: just the note.
    const next = choice === 'CONTACTED' ? 'CONTACTED' : closing ? 'DISMISSED' : status === 'CONTACTED' ? 'UNCALLED' : 'OPEN'
    onSave(next, text)
    setNote('')
    setReason('')
  }
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3 text-sm">
            <PhoneCall className="mt-0.5 size-5 text-muted-foreground" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium">Call the customer, then approve</p>
                <Badge variant={status === 'CONTACTED' ? 'warning' : 'info'}>{STATUS_LABEL[status]}</Badge>
              </div>
              <p className="text-muted-foreground">
                {(d.contact_count ?? 0) > 0 ? `${d.contact_count} call attempt${d.contact_count === 1 ? '' : 's'}` : 'Not called yet'}
                {d.last_contacted_at && ` · last ${formatDateTime(d.last_contacted_at)}`}
              </p>
              {lastNote && <p className="text-muted-foreground">“{lastNote}”</p>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {phone && <CallButton size="sm" variant="outline" phone={phone} kind="WEB_ORDER" source="incomplete"><Phone /> Call</CallButton>}
            {waHref && <Button size="sm" variant="outline" asChild><a href={waHref} target="_blank" rel="noreferrer"><BrandLogo brand="whatsapp" size={16} decorative /> WhatsApp</a></Button>}
            {canApprove && (
              <Button size="sm" onClick={onApprove} disabled={busy || approveBlocked} title={problems.length ? `To approve, add ${problems.join(', ')}` : undefined}>
                {approving ? <Spinner /> : <Check />} Approve
              </Button>
            )}
          </div>
        </div>
        {problems.length > 0 && canApprove && <p className="text-xs text-muted-foreground">To approve, add {problems.join(', ')}.</p>}
        {canSave && (
          <form className="grid gap-2 border-t pt-3 sm:grid-cols-[200px_1fr_auto] sm:items-start" onSubmit={(e) => { e.preventDefault(); save() }}>
            <div className="grid gap-2">
              <Select value={choice} onValueChange={(v) => setChoice(v as Status)}>
                <SelectTrigger size="sm" aria-label="Status"><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(STATUS_LABEL) as Status[]).map((s) => <SelectItem key={s} value={s}>{STATUS_LABEL[s]}</SelectItem>)}</SelectContent>
              </Select>
              {closing && (
                <Select value={reason} onValueChange={setReason}>
                  <SelectTrigger size="sm" aria-label="Reason"><SelectValue placeholder="Select a reason" /></SelectTrigger>
                  <SelectContent>{CANCEL_REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </div>
            <Textarea rows={1} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did the customer say?" aria-label="Call note" className="min-h-8" />
            <Button size="sm" type="submit" variant={closing ? 'destructive' : 'outline'} disabled={!dirty || (closing && !reason) || saving || approving}>
              {saving && <Spinner />} {closing ? 'Close as Cancelled' : 'Save'}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  )
}
