import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { toast } from '@/lib/toast'
import { Field } from '@/components/common/field'
import { matchDistrict } from '@/lib/order-paste'
import { Money } from '@/components/common/money'
import { PageHeader } from '@/components/common/page-header'
import { Reveal } from '@/components/common/reveal'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { PhoneRecordCards } from '@/features/orders/courier-record-cards'
import { SmartPaste } from '@/features/orders/smart-paste'
import { VariantPicker } from '@/features/products/variant-picker'
import { useDebounce } from '@/hooks/use-debounce'
import { useDistrictFromAddress } from '@/hooks/use-district-from-address'
import { useStoreConfig } from '@/hooks/use-store-config'
import { invokeFunction } from '@/lib/functions'
import { formatMoney, toNumber } from '@/lib/format'
import { normalizePhone } from '@/lib/phone'
import { PAYMENT_METHOD } from '@/lib/status'
import { variantsByIds } from '@/services/catalog'
import { useOrderSources } from '@/hooks/use-order-sources'
import { abandonedCheckoutDraft, getStoreCart, linkAbandonedCheckout, linkStoreCart } from '@/services/abandoned'
import { findCustomerByPhone } from '@/services/customers'
import { adminQuote, createManualOrder, getCheckoutLead, linkCheckoutLead, setOrderSource } from '@/services/orders'
import { inboxUpdate } from '@/services/inbox'
import { liveDraft, liveLink } from '@/services/live'
import type { PastedOrder } from '@/lib/order-paste'
import type { Enums } from '@/types/database'
import { ProductThumb } from '@/components/common/product-thumb'

interface Line {
  variant_id: string
  label: string
  sku: string
  quantity: number
  unit_price: number
  available: number | null
  /** The product's picture, shown next to the line. */
  image?: string | null
}

/** A chat's order draft: opened from the Inbox, filled from the conversation, linked to it when created. */
export interface ChatOrderDraft { conversation: string; name?: string; phone?: string; address?: string; text?: string }

/** What happens to a new order once it is made; `button` is the create button's label for that choice. */
const AFTER_CREATE: Array<{ value: 'confirm' | 'fraud' | 'pending'; label: string; text: string; button: string; permission?: string }> = [
  { value: 'confirm', label: 'Approve now', text: 'Confirmed on the call. It gets its order number and goes to Approved Orders.', button: 'Create and approve' },
  { value: 'fraud', label: 'Run the fraud check first', text: 'The courier check and your fraud rules decide what happens next.', button: 'Create and run the check', permission: 'fraud.review' },
  { value: 'pending', label: 'Send to Web Orders', text: 'It waits in Web Orders until someone calls the customer.', button: 'Create and send to Web Orders' },
]

export default function NewOrderPage({ draft, onCreated }: { draft?: ChatOrderDraft; onCreated?: (orderId: string) => void } = {}) {
  const navigate = useNavigate()
  const { can } = useAuth()
  const sources = useOrderSources()
  const { data: config } = useStoreConfig()
  const districts = useMemo(() => config?.delivery.districts ?? [], [config?.delivery.districts])
  const [customer, setCustomer] = useState({ full_name: '', phone: '', email: '' })
  const [shipping, setShipping] = useState({ address: '', area: '', city: '', district: '', postal_code: '' })
  const [lines, setLines] = useState<Line[]>([])
  const [method, setMethod] = useState('standard')
  const [paymentMethod, setPaymentMethod] = useState<Enums<'payment_method'>>('COD')
  const [coupon, setCoupon] = useState('')
  const [discount, setDiscount] = useState('')
  const [deliveryOverride, setDeliveryOverride] = useState('')
  const [customerNote, setCustomerNote] = useState('')
  const [internalNote, setInternalNote] = useState('')
  const [afterCreate, setAfterCreate] = useState<'confirm' | 'fraud' | 'pending'>('confirm')
  const [orderSource, setOrderSourceChoice] = useState('')
  const priceOverride = can('orders.price_override')

  // Started from an incomplete checkout: bring in what the visitor typed and their cart.
  const [params] = useSearchParams()
  const leadId = params.get('lead')
  const lead = useQuery({ queryKey: ['checkout-lead', leadId], enabled: !!leadId, queryFn: () => getCheckoutLead(leadId!) })
  // Or from an abandoned cart (Web Orders → Abandoned Carts).
  const cartId = params.get('cart')
  const cart = useQuery({ queryKey: ['store-cart', cartId], enabled: !!cartId && !leadId, queryFn: () => getStoreCart(cartId!) })
  // Or from a Shopify or WooCommerce abandoned checkout.
  const checkoutId = !leadId && !cartId ? params.get('checkout') : null
  const checkout = useQuery({ queryKey: ['abandoned-checkout-draft', checkoutId], enabled: !!checkoutId, queryFn: () => abandonedCheckoutDraft(checkoutId!) })
  // Or from a live (Live selling → Make order): the customer's claims in that live, as one order.
  const liveId = !leadId && !cartId && !checkoutId ? params.get('live') : null
  const live = useQuery({ queryKey: ['live-draft', liveId], enabled: !!liveId, queryFn: () => liveDraft(liveId!) })
  const liveFilled = useRef(false)
  useEffect(() => {
    const d = live.data
    if (!d || liveFilled.current) return
    liveFilled.current = true
    if (d.customer_name) setCustomer((v) => (v.full_name ? v : { ...v, full_name: d.customer_name! }))
    if (d.missing_size.length) toast.warning(`Choose the size on the live page first, or add it by hand: ${d.missing_size.join(', ')}`)
    if (!d.items.length) return
    void variantsByIds([...new Set(d.items.map((i) => i.variant_id))]).then((variants) => {
      setLines(variants.map((v) => ({
        variant_id: v.variant_id!,
        label: `${v.product_name}${v.variant_title && v.variant_title !== 'Default' ? ` · ${v.variant_title}` : ''}`,
        sku: v.sku ?? '',
        quantity: Math.max(1, d.items.filter((i) => i.variant_id === v.variant_id).reduce((a, i) => a + i.quantity, 0)),
        unit_price: toNumber(v.unit_price),
        available: v.track_inventory ? v.available : null,
        image: v.image_url,
      })))
    }).catch(() => toast.warning('Could not load the claimed products — add them by hand'))
  }, [live.data])
  const prefilled = useRef(false)
  useEffect(() => {
    const l = lead.data
    if (!l || prefilled.current) return
    prefilled.current = true
    setCustomer((c) => ({ ...c, full_name: l.customer_name ?? '', phone: l.phone }))
    setShipping((s) => ({ ...s, address: l.address ?? '', district: l.district ?? '', area: l.area ?? '' }))
    const items = (Array.isArray(l.items) ? l.items : []) as Array<{ variant_id?: string; quantity?: number }>
    void variantsByIds(items.flatMap((i) => (i.variant_id ? [i.variant_id] : []))).then((variants) => {
      setLines(variants.map((v) => ({
        variant_id: v.variant_id!,
        label: `${v.product_name}${v.variant_title && v.variant_title !== 'Default' ? ` · ${v.variant_title}` : ''}`,
        sku: v.sku ?? '',
        quantity: Math.max(1, items.find((i) => i.variant_id === v.variant_id)?.quantity ?? 1),
        unit_price: toNumber(v.unit_price),
        available: v.track_inventory ? v.available : null,
        image: v.image_url,
      })))
    }).catch(() => toast.warning('Could not load the cart from the checkout — add the products by hand'))
  }, [lead.data])

  // Or from a phone call (VoiceDrive → new caller): just the number.
  // From the inbox: the name, number and address the customer gave in the chat.
  const callerPhone = draft ? draft.phone ?? null : params.get('phone')
  const conversationId = draft ? draft.conversation : params.get('conversation')
  const chatName = draft ? draft.name ?? null : params.get('name')
  const chatAddress = draft ? draft.address ?? null : params.get('address')
  useEffect(() => {
    if (checkoutId) return
    if (callerPhone && !leadId && !cartId) setCustomer((v) => (v.phone ? v : { ...v, phone: callerPhone }))
    if (chatName && !leadId && !cartId) setCustomer((v) => (v.full_name ? v : { ...v, full_name: chatName }))
    if (chatAddress && !leadId && !cartId) setShipping((s) => (s.address ? s : { ...s, address: chatAddress }))
  }, [callerPhone, chatName, chatAddress, leadId, cartId, checkoutId])

  const cartFilled = useRef(false)
  useEffect(() => {
    const c = cart.data
    if (!c || cartFilled.current) return
    cartFilled.current = true
    setCustomer((v) => ({ ...v, full_name: c.customer_name ?? '', phone: c.phone ?? '' }))
    void variantsByIds(c.items.map((i) => i.variant_id)).then((variants) => {
      setLines(variants.map((v) => ({
        variant_id: v.variant_id!,
        label: `${v.product_name}${v.variant_title && v.variant_title !== 'Default' ? ` · ${v.variant_title}` : ''}`,
        sku: v.sku ?? '',
        quantity: Math.max(1, c.items.find((i) => i.variant_id === v.variant_id)?.quantity ?? 1),
        unit_price: toNumber(v.unit_price),
        available: v.track_inventory ? v.available : null,
        image: v.image_url,
      })))
    }).catch(() => toast.warning('Could not load the cart — add the products by hand'))
  }, [cart.data])

  const checkoutFilled = useRef(false)
  useEffect(() => {
    const c = checkout.data
    if (!c || checkoutFilled.current) return
    checkoutFilled.current = true
    if (c.order_id) toast.warning('This checkout already became an order. Creating another one makes a second order.')
    setCustomer((v) => ({ ...v, full_name: c.customer_name ?? '', phone: c.phone ?? '', email: c.email ?? '' }))
    setShipping((s) => ({ ...s, address: c.address ?? '', city: c.city ?? '', district: c.district ?? '' }))
    const matched = c.items.filter((i) => i.variant_id)
    const missing = c.items.filter((i) => !i.variant_id)
    if (missing.length) {
      toast.warning(`Not found in your products, add by hand: ${missing.map((i) => `${i.title}${i.variant ? ` · ${i.variant}` : ''} ×${i.quantity}`).join(', ')}`)
    }
    if (!matched.length) return
    void variantsByIds([...new Set(matched.map((i) => i.variant_id!))]).then((variants) => {
      setLines(variants.map((v) => ({
        variant_id: v.variant_id!,
        label: `${v.product_name}${v.variant_title && v.variant_title !== 'Default' ? ` · ${v.variant_title}` : ''}`,
        sku: v.sku ?? '',
        quantity: Math.max(1, matched.filter((i) => i.variant_id === v.variant_id).reduce((a, i) => a + i.quantity, 0)),
        unit_price: toNumber(v.unit_price),
        available: v.track_inventory ? v.available : null,
        image: v.image_url,
      })))
    }).catch(() => toast.warning('Could not load the checkout\'s products — add them by hand'))
  }, [checkout.data])

  // Pre-fill from an existing customer when the phone matches.
  const phone = useDebounce(normalizePhone(customer.phone), 400)
  const known = useQuery({
    queryKey: ['customer-by-phone', phone],
    enabled: phone.length >= 10 && can('customers.view'),
    queryFn: () => findCustomerByPhone(phone),
  })

  const quoteInput = useDebounce({ lines: lines.map((l) => ({ variant_id: l.variant_id, quantity: l.quantity, unit_price: priceOverride ? l.unit_price : undefined })), district: shipping.district, area: shipping.area, method, coupon }, 300)
  const quote = useQuery({
    queryKey: ['admin-quote', quoteInput],
    // Without a district the default delivery zone prices it (the district is optional, 5 Dec 2026).
    enabled: quoteInput.lines.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: () => adminQuote(quoteInput.lines, quoteInput.district, quoteInput.area, quoteInput.method, quoteInput.coupon, phone),
  })

  const create = useMutation({
    mutationFn: async () => {
      const order = await createManualOrder({
        customer: { full_name: customer.full_name, phone: normalizePhone(customer.phone), email: customer.email || null },
        shipping: { ...shipping, area: shipping.area || null, city: shipping.city || null, postal_code: shipping.postal_code || null },
        items: lines.map((l) => ({ variant_id: l.variant_id, quantity: l.quantity, unit_price: priceOverride ? l.unit_price : undefined })),
        delivery_method: method,
        payment_method: paymentMethod,
        coupon_code: coupon || null,
        manual_discount: priceOverride && discount ? Number(discount) : 0,
        delivery_charge: priceOverride && deliveryOverride !== '' ? Number(deliveryOverride) : null,
        customer_note: customerNote || null,
        internal_note: internalNote || null,
      }, afterCreate === 'confirm')
      if (order?.id && leadId) {
        await linkCheckoutLead(leadId, order.id).catch(() => toast.warning('Order created, but it could not be linked to the checkout'))
      } else if (order?.id && cartId && cart.data) {
        await linkStoreCart(cartId, order.id).catch(() => toast.warning('Order created, but it could not be linked to the cart'))
      } else if (order?.id && checkoutId && checkout.data) {
        await linkAbandonedCheckout(checkoutId, order.id).catch(() => toast.warning('Order created, but the abandoned checkout could not be marked recovered'))
        if (orderSource) await setOrderSource(order.id, orderSource).catch(() => toast.warning('Order created, but its source could not be saved'))
      } else if (order?.id && liveId && live.data) {
        // The claims become Ordered and the order's source is Facebook Live; the customer's chat is linked too.
        await liveLink(live.data.claim_ids, order.id).catch(() => toast.warning('Order created, but the live claims could not be marked ordered'))
        if (live.data.chat_id) await inboxUpdate(live.data.chat_id, { linked_order_id: order.id }).catch(() => undefined)
      } else if (order?.id && orderSource) {
        await setOrderSource(order.id, orderSource).catch(() => toast.warning('Order created, but its source could not be saved'))
      }
      // The courier check made while the phone was typed goes onto the order (no second lookup);
      // without one, fraud reviewers run a fresh check, like an imported order gets.
      if (afterCreate === 'fraud' && order?.id) {
        await invokeFunction('fraud-check', { order_id: order.id, apply: true, reuse: true }).catch(() => toast.warning('Order created, but the fraud check could not run'))
      } else if (order?.id) {
        void invokeFunction('fraud-check', { order_id: order.id, reuse: true }).catch(() => undefined)
      }
      return order
    },
    onSuccess: async (order) => {
      toast.success(`Order ${order?.order_number} created`)
      // Made from a live: back to that live's claims.
      if (liveId && live.data) {
        navigate(`/admin/inbox/live?s=${live.data.session_id}`)
        return
      }
      // Started from a chat: link the order to it and go back to the conversation.
      if (conversationId && order?.id) {
        await inboxUpdate(conversationId, { linked_order_id: order.id }).catch(() => toast.warning('Order created, but it could not be linked to the chat'))
        if (onCreated) onCreated(order.id)
        else navigate(`/admin/inbox?c=${conversationId}`)
        return
      }
      navigate(can('orders.view') ? `/admin/orders/${order?.id}` : '/admin/inbox')
    },
  })

  // A district filled in from elsewhere becomes the list's own name for it, or is left for the agent to choose.
  useEffect(() => {
    if (!districts.length || !shipping.district || districts.includes(shipping.district)) return
    setShipping((s) => ({ ...s, district: matchDistrict(s.district, districts) }))
  }, [districts, shipping.district])

  // No district chosen: the one the address names fills the box (and prices the delivery).
  const districtFound = useDistrictFromAddress([shipping.address, shipping.area, shipping.city].join(', '), shipping.district, districts,
    (district) => setShipping((s) => ({ ...s, district })))

  const applyKnown = () => {
    if (!known.data) return
    setCustomer((c) => ({ ...c, full_name: c.full_name || known.data!.full_name, email: c.email || known.data!.email || '' }))
    setShipping((s) => ({
      ...s, address: s.address || known.data!.address || '', area: s.area || known.data!.area || '',
      city: s.city || known.data!.city || '', district: s.district || known.data!.district || '',
    }))
  }

  // Smart paste: what it found replaces those fields; everything else stays.
  const fillFromPaste = (o: PastedOrder) => {
    setCustomer((c) => ({ ...c, full_name: o.name ?? c.full_name, phone: o.phone ?? c.phone, email: o.email ?? c.email }))
    setShipping((s) => ({ ...s, address: o.address ?? s.address, district: o.district ?? s.district, area: o.area ?? s.area }))
    if (o.note) setCustomerNote((n) => (n.includes(o.note!) ? n : [n, o.note].filter(Boolean).join(' · ')))
  }

  const q = quote.data
  // The district is optional (5 Dec 2026); one filled in from elsewhere becomes the list's name or is left empty (above).
  const missing = [
    customer.full_name.trim().length < 2 && 'the name',
    phone.length < 8 && 'the phone',
    shipping.address.trim().length < 5 && 'the address',
    lines.length === 0 && 'a product',
  ].filter(Boolean) as string[]
  const ready = missing.length === 0

  return (
    <div className="space-y-4">
      {!draft && <PageHeader title="New order" description="Phone, Messenger or walk-in orders. Prices, stock and delivery are checked on the server." />}
      {lead.data && (
        <div className="rounded-lg border bg-card p-3 text-sm">
          From an incomplete checkout · {lead.data.phone}{lead.data.source ? <> · came from <span className="font-medium">{lead.data.source}</span></> : ''}.
          {' '}<span className="text-muted-foreground">The order keeps the visitor's ad source.</span>
        </div>
      )}
      {live.data && (
        <div className="rounded-lg border bg-card p-3 text-sm" data-testid="live-banner">
          From the live <span className="font-medium">{live.data.title}</span>{live.data.customer_name ? ` · ${live.data.customer_name}` : ''}
          {' · '}{live.data.claim_ids.length} {live.data.claim_ids.length === 1 ? 'claim' : 'claims'}.
          {' '}<span className="text-muted-foreground">Add their phone and address from the chat; the order is marked Facebook Live.</span>
        </div>
      )}
      {cart.data && (
        <div className="rounded-lg border bg-card p-3 text-sm">
          From an abandoned cart{cart.data.phone ? ` · ${cart.data.phone}` : ''}{cart.data.source ? <> · came from <span className="font-medium">{cart.data.source}</span></> : ''}.
          {' '}<span className="text-muted-foreground">Add the address; the order keeps the visitor's ad source.</span>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Reveal open={/^01[3-9]\d{8}$/.test(phone)}><PhoneRecordCards phone={phone} /></Reveal>
          <Card>
            <CardHeader><CardTitle className="text-sm">Customer & delivery</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><SmartPaste districts={config?.delivery.districts ?? []} onFill={fillFromPaste} initial={draft?.text} /></div>
              <Field label="Phone" htmlFor="n-phone" required>
                <Input id="n-phone" value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} inputMode="tel" />
              </Field>
              <Field label="Name" htmlFor="n-name" required><Input id="n-name" value={customer.full_name} onChange={(e) => setCustomer({ ...customer, full_name: e.target.value })} /></Field>
              {known.data && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 p-2 text-sm sm:col-span-2">
                  <span>Existing customer <strong>{known.data.full_name}</strong> · {known.data.total_orders} orders, {known.data.delivered_orders} delivered{known.data.status === 'BLOCKED' ? ' · BLOCKED' : ''}</span>
                  <Button size="sm" variant="outline" onClick={applyKnown}>Use saved details</Button>
                </div>
              )}
              <Field label="Email" htmlFor="n-email"><Input id="n-email" value={customer.email} onChange={(e) => setCustomer({ ...customer, email: e.target.value })} /></Field>
              <Field label="District" hint={districtFound ? 'Found from the address. Change it if it is wrong.' : shipping.district ? undefined : 'Optional. Filled in from the address when it names a place.'}>
                <Select value={shipping.district} onValueChange={(v) => setShipping({ ...shipping, district: v })}>
                  <SelectTrigger><SelectValue placeholder="Choose district" /></SelectTrigger>
                  <SelectContent className="max-h-72">{(config?.delivery.districts ?? []).map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Address" htmlFor="n-address" required className="sm:col-span-2">
                <Textarea id="n-address" rows={2} value={shipping.address} onChange={(e) => setShipping({ ...shipping, address: e.target.value })} />
              </Field>
              <Field label="Area" htmlFor="n-area"><Input id="n-area" value={shipping.area} onChange={(e) => setShipping({ ...shipping, area: e.target.value })} /></Field>
              <Field label="City" htmlFor="n-city"><Input id="n-city" value={shipping.city} onChange={(e) => setShipping({ ...shipping, city: e.target.value })} /></Field>
              <Field label="Delivery method">
                <Select value={method} onValueChange={setMethod}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(config?.delivery.methods ?? [{ code: 'standard', name: 'Standard' }]).map((m) => <SelectItem key={m.code} value={m.code}>{m.name}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Payment method">
                <Select value={paymentMethod} onValueChange={(v) => setPaymentMethod(v as typeof paymentMethod)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(PAYMENT_METHOD).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="Customer note" htmlFor="n-cnote"><Input id="n-cnote" value={customerNote} onChange={(e) => setCustomerNote(e.target.value)} /></Field>
              <Field label="Internal note" htmlFor="n-inote"><Input id="n-inote" value={internalNote} onChange={(e) => setInternalNote(e.target.value)} /></Field>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-sm">Products</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <VariantPicker onPick={(v) => setLines((ls) => ls.some((l) => l.variant_id === v.variant_id)
                ? ls.map((l) => (l.variant_id === v.variant_id ? { ...l, quantity: l.quantity + 1 } : l))
                : [...ls, { variant_id: v.variant_id!, label: `${v.product_name}${v.variant_title && v.variant_title !== 'Default' ? ` · ${v.variant_title}` : ''}`, sku: v.sku ?? '', quantity: 1, unit_price: toNumber(v.unit_price), available: v.track_inventory ? v.available : null, image: v.image_url }])} />
              {lines.length === 0 ? <p className="text-sm text-muted-foreground">Search and add products.</p> : (
                <ul className="divide-y rounded-md border">
                  {lines.map((l, idx) => (
                    <li key={l.variant_id} className="flex flex-wrap items-center gap-2 p-2 text-sm">
                      <ProductThumb src={l.image} size={40} zoom name={l.label} />
                      <div className="min-w-40 flex-1">
                        <p className="font-medium">{l.label}</p>
                        <p className="text-xs text-muted-foreground">{l.sku}{l.available !== null ? ` · ${l.available} available` : ''}</p>
                      </div>
                      <Input type="number" min={1} className="h-8 w-20" value={l.quantity} aria-label="Quantity"
                        onChange={(e) => setLines((ls) => ls.map((x, i) => (i === idx ? { ...x, quantity: Math.max(1, Number(e.target.value)) } : x)))} />
                      <Input type="number" min={0} className="h-8 w-28" value={l.unit_price} disabled={!priceOverride} aria-label="Unit price"
                        onChange={(e) => setLines((ls) => ls.map((x, i) => (i === idx ? { ...x, unit_price: Number(e.target.value) } : x)))} />
                      <span className="w-24 text-right tabular-nums">{formatMoney(l.quantity * l.unit_price)}</span>
                      <Button variant="ghost" size="icon-sm" onClick={() => setLines((ls) => ls.filter((_, i) => i !== idx))} aria-label="Remove"><Trash2 /></Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

        </div>

        <div className="space-y-4 lg:sticky lg:top-20 lg:h-fit">
          <Card>
            <CardHeader><CardTitle className="text-sm">Summary</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Field label="Coupon" htmlFor="n-coupon"><Input id="n-coupon" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} /></Field>
              {coupon && q?.coupon && !q.coupon.valid && <p className="text-xs text-destructive">{q.coupon.message}</p>}
              {priceOverride && (
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Extra discount" htmlFor="n-disc"><Input id="n-disc" type="number" min={0} value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
                  <Field label="Delivery override" htmlFor="n-del"><Input id="n-del" type="number" min={0} value={deliveryOverride} onChange={(e) => setDeliveryOverride(e.target.value)} placeholder={q ? String(q.delivery_charge) : ''} /></Field>
                </div>
              )}
              <dl className="space-y-1.5 border-t pt-3">
                <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd><Money value={q?.subtotal ?? lines.reduce((s, l) => s + l.quantity * l.unit_price, 0)} /></dd></div>
                {toNumber(q?.coupon_discount) > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Coupon</dt><dd><Money value={-toNumber(q?.coupon_discount)} /></dd></div>}
                {Number(discount) > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Discount</dt><dd><Money value={-Number(discount)} /></dd></div>}
                <div className="flex justify-between"><dt className="text-muted-foreground">Delivery{q?.delivery_zone ? ` · ${q.delivery_zone.name}` : ''}</dt>
                  <dd><Money value={deliveryOverride !== '' ? Number(deliveryOverride) : toNumber(q?.delivery_charge) - toNumber(q?.delivery_discount)} /></dd></div>
                <div className="flex justify-between border-t pt-1.5 font-medium"><dt>Total</dt>
                  <dd><Money value={toNumber(q?.subtotal) - toNumber(q?.coupon_discount) - Number(discount || 0)
                    + (deliveryOverride !== '' ? Number(deliveryOverride) : toNumber(q?.delivery_charge) - toNumber(q?.delivery_discount))} /></dd></div>
                {can('finance.view') && q?.cost_total !== undefined && <div className="flex justify-between text-xs text-muted-foreground"><dt>Cost of goods</dt><dd><Money value={q.cost_total} /></dd></div>}
              </dl>
              {(q?.stock_errors ?? []).map((e) => <p key={e.variant_id} className="text-xs text-destructive">{e.message}</p>)}
              {quote.error && <p className="text-xs text-destructive">{(quote.error as Error).message.replace(/^[A-Z_]+: /, '')}</p>}
              {!leadId && !cartId && (
                <Field label="Where did this order come from?" htmlFor="n-source" hint="Shown in reports next to website orders.">
                  <Select value={orderSource} onValueChange={setOrderSourceChoice}>
                    <SelectTrigger id="n-source"><SelectValue placeholder="Choose…" /></SelectTrigger>
                    <SelectContent>{sources.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
              )}
              {/* One choice, not three switches: what happens to the order once it is made. The button says it again. */}
              <div className="space-y-2 border-t pt-3">
                <p id="n-after" className="text-xs font-medium text-muted-foreground">After creating</p>
                <RadioGroup aria-labelledby="n-after" value={afterCreate} onValueChange={(v) => setAfterCreate(v as typeof afterCreate)} className="gap-1.5">
                  {AFTER_CREATE.filter((o) => !o.permission || can(o.permission)).map((o) => (
                    <label key={o.value} htmlFor={`n-after-${o.value}`}
                      className="flex cursor-pointer items-start gap-3 rounded-lg border bg-card px-3 py-2.5 transition-colors hover:border-foreground/20 has-[[data-state=checked]]:border-brand/40 has-[[data-state=checked]]:bg-brand-soft dark:bg-transparent">
                      <RadioGroupItem id={`n-after-${o.value}`} value={o.value} className="mt-0.5 data-[state=checked]:border-brand [&_svg]:fill-brand [&_svg]:text-brand" />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{o.label}</span>
                        <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{o.text}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              </div>
              <Button className="w-full" size="lg" disabled={!ready || create.isPending || (q?.stock_errors.length ?? 0) > 0} onClick={() => create.mutate()}>
                {create.isPending && <Spinner />} {AFTER_CREATE.find((o) => o.value === afterCreate)?.button ?? 'Create order'}
              </Button>
              {missing.length > 0 && <p className="text-center text-xs text-muted-foreground">To create the order, add {missing.join(', ')}.</p>}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
