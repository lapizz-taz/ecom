import { useMutation, useQuery } from '@tanstack/react-query'
import { AlertTriangle, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Field } from '@/components/common/field'
import { FormDialog } from '@/components/common/form-dialog'
import { ProductThumb } from '@/components/common/product-thumb'
import { LoadingState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { VariantPicker } from '@/features/products/variant-picker'
import { useStoreConfig } from '@/hooks/use-store-config'
import { formatMoney, toNumber } from '@/lib/format'
import { EDITABLE, ORDER_STATUS } from '@/lib/status'
import { toast } from '@/lib/toast'
import { getOrder, type OrderDetail, setOrderItems, updateOrder } from '@/services/orders'
import type { OrderStatus } from '@/types/domain'

// Edit an order from a list's ⋯ menu, in one popup: the customer and address, the products, the delivery
// charge, the extra discount and the COD to collect (set the COD and the discount follows). Once the order has
// shipped (3 Dec 2026): the customer's details and the note for anyone who edits orders; the delivery charge, the
// discount and the COD for owners and admins with a reason; the products stay (the stock has left).

interface Line { variant_id: string; label: string; sku: string; image: string | null; quantity: number; unit_price: number }

const linesOf = (o: OrderDetail): Line[] => o.order_items.map((i) => ({
  variant_id: i.variant_id, label: `${i.product_name}${i.variant_title && i.variant_title !== 'Default' ? ` · ${i.variant_title}` : ''}`,
  sku: i.sku, image: i.image_url, quantity: i.quantity, unit_price: toNumber(i.unit_price),
}))
const itemsSum = (lines: Line[]) => lines.reduce((s, l) => s + l.quantity * l.unit_price, 0)
const sameLines = (a: Line[], b: Line[]) => a.length === b.length && a.every((l, i) => l.variant_id === b[i].variant_id && l.quantity === b[i].quantity && l.unit_price === b[i].unit_price)

export function EditOrderPopup({ orderId, open, onOpenChange, onDone }: { orderId: string; open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void }) {
  const order = useQuery({ queryKey: ['order', orderId], queryFn: () => getOrder(orderId), enabled: open })
  if (!open) return null
  if (!order.data) {
    return (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Edit order</DialogTitle><DialogDescription className="sr-only">Loading the order</DialogDescription></DialogHeader>
          {order.error ? <p className="text-sm text-destructive">Could not load the order. Try again.</p> : <LoadingState />}
        </DialogContent>
      </Dialog>
    )
  }
  const o = order.data
  return <EditForm key={o.updated_at} o={o} onOpenChange={onOpenChange} onDone={() => { void order.refetch(); onDone?.() }} />
}

function EditForm({ o, onOpenChange, onDone }: { o: OrderDetail; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const { can } = useAuth()
  const { data: config } = useStoreConfig()
  // Shipped or later: the products stay; the money only for owners and admins, with a reason.
  const shipped = !EDITABLE.includes(o.status as OrderStatus)
  const prices = shipped ? can('orders.override') && can('orders.price_override') : can('orders.price_override')
  const startLines = useMemo(() => linesOf(o), [o])
  const startDelivery = toNumber(o.delivery_charge) - toNumber(o.delivery_discount)
  const startDiscount = toNumber(o.manual_discount)
  const [d, setD] = useState({
    name: o.customer_name, phone: o.customer_phone, address: o.shipping_address, district: o.shipping_district, area: o.shipping_area ?? '',
    note: o.customer_note ?? '',
  })
  const [lines, setLines] = useState<Line[]>(startLines)
  const [delivery, setDelivery] = useState(startDelivery)
  const [discount, setDiscount] = useState(startDiscount)
  const [codText, setCodText] = useState<string | null>(null)
  const [codHint, setCodHint] = useState<string | null>(null)
  const [reason, setReason] = useState('')

  // What the order will come to (the server works it out again on save: bundles, coupon, limits).
  const paid = toNumber(o.amount_paid)
  const total = toNumber(o.total_amount) + (itemsSum(lines) - itemsSum(startLines)) + (delivery - startDelivery) - (discount - startDiscount)
  const cod = Math.max(total - paid, 0)
  const ship = o.shipments.find((s) => s.is_active && (s.consignment_id || s.tracking_number))
  const courier = ship?.couriers?.name ?? 'the courier'

  // Typing the COD sets the extra discount that gives it.
  const applyCod = () => {
    if (codText === null) return
    const wanted = Number(codText)
    setCodText(null)
    if (!Number.isFinite(wanted) || wanted < 0) return
    const next = discount + (cod - wanted)
    if (next < 0) {
      setDiscount(0)
      setCodHint(`To collect more than ${formatMoney(cod + discount)}, raise the delivery charge or a price.`)
    } else {
      setDiscount(Math.round(next * 100) / 100)
      setCodHint(null)
    }
  }

  const detailsChanged = d.name !== o.customer_name || d.phone !== o.customer_phone || d.address !== o.shipping_address || d.district !== o.shipping_district
    || d.area !== (o.shipping_area ?? '') || d.note !== (o.customer_note ?? '')
  const itemsChanged = !shipped && !sameLines(lines, startLines)
  const moneyChanged = prices && (delivery !== startDelivery || discount !== startDiscount)
  const needsReason = shipped && moneyChanged && reason.trim().length < 3
  const save = useMutation({
    mutationFn: async () => {
      if (itemsChanged) await setOrderItems(o.id, lines.map((l) => ({ variant_id: l.variant_id, quantity: l.quantity, unit_price: l.unit_price })))
      if (detailsChanged || moneyChanged) {
        const changes: Record<string, unknown> = {
          customer_name: d.name, customer_phone: d.phone, shipping_address: d.address, shipping_district: d.district, shipping_area: d.area, customer_note: d.note,
        }
        if (prices && delivery !== startDelivery) changes.delivery_charge = delivery
        if (prices && discount !== startDiscount) changes.manual_discount = discount
        if (shipped && moneyChanged) changes.reason = reason.trim()
        return updateOrder(o.id, changes)
      }
      return null
    },
    onSuccess: (r) => {
      const now = r && typeof r === 'object' && 'cod_amount' in r ? toNumber((r as { cod_amount: number }).cod_amount) : cod
      toast.success(`${o.order_number} saved · COD ${formatMoney(now)}`)
      onOpenChange(false)
      onDone()
    },
  })
  const set = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setD((v) => ({ ...v, [k]: e.target.value }))
  const updateLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  return (
    <FormDialog open onOpenChange={onOpenChange} title={`Edit order ${o.order_number}`} wide submitLabel="Save changes"
      onSubmit={() => { applyCod(); save.mutate() }} busy={save.isPending}
      disabled={lines.length === 0 || needsReason || !(detailsChanged || itemsChanged || moneyChanged || codText !== null)}>
      {ship && (
        <p className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle className="mt-px size-4 shrink-0" />
          {shipped
            ? <span>{ORDER_STATUS[o.status as OrderStatus]?.label ?? o.status} with {courier} ({ship.consignment_id ?? ship.tracking_number}). A COD changed here is what the customer pays in your records; {courier}'s own amount stays as booked.</span>
            : <span>Already booked with {courier} ({ship.consignment_id ?? ship.tracking_number}). If the COD changes, change it in {courier}'s panel too.</span>}
        </p>
      )}

      <section className="grid gap-3">
        <h3 className="text-xs font-medium text-muted-foreground">Customer</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor="eo-name"><Input id="eo-name" value={d.name} onChange={set('name')} /></Field>
          <Field label="Phone" htmlFor="eo-phone"><Input id="eo-phone" inputMode="tel" value={d.phone} onChange={set('phone')} /></Field>
          <Field label="Address" htmlFor="eo-addr" className="sm:col-span-2"><Textarea id="eo-addr" rows={2} value={d.address} onChange={set('address')} /></Field>
          <Field label="District">
            <Select value={d.district} onValueChange={(v) => setD((s) => ({ ...s, district: v }))}>
              <SelectTrigger><SelectValue placeholder="Choose district" /></SelectTrigger>
              <SelectContent className="max-h-72">
                {[...new Set([d.district, ...(config?.delivery.districts ?? [])])].filter(Boolean).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Area" htmlFor="eo-area"><Input id="eo-area" value={d.area} onChange={set('area')} /></Field>
        </div>
      </section>

      <section className="grid gap-3">
        <h3 className="text-xs font-medium text-muted-foreground">Products</h3>
        <ul className="divide-y rounded-lg border">
          {lines.map((l, i) => (
            <li key={l.variant_id} className="flex flex-wrap items-center gap-2.5 p-2.5 text-sm">
              <ProductThumb src={l.image} size={40} zoom name={l.label} />
              {/* On a phone the name takes the first line and the quantity, price and total the second. */}
              <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-3.25rem)]"><p className="line-clamp-2 text-[13px] leading-tight font-medium">{l.label}</p><p className="text-xs text-muted-foreground">{l.sku}</p></div>
              {shipped ? (
                <span className="text-[13px] text-muted-foreground tabular-nums">{l.quantity} × {formatMoney(l.unit_price)}</span>
              ) : <div className="flex items-center gap-2 max-sm:w-full max-sm:justify-end">
                <Input type="number" min={1} className="h-8 w-16" value={l.quantity} aria-label={`Quantity of ${l.label}`}
                  onChange={(e) => updateLine(i, { quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} />
                <Input type="number" min={0} className="h-8 w-24" value={l.unit_price} disabled={!prices} aria-label={`Price of ${l.label}`}
                  onChange={(e) => updateLine(i, { unit_price: Math.max(0, Number(e.target.value) || 0) })} />
                <span className="w-20 text-right text-[13px] tabular-nums">{formatMoney(l.quantity * l.unit_price)}</span>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${l.label}`} disabled={lines.length === 1}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 /></Button>
              </div>}
            </li>
          ))}
        </ul>
        {shipped ? <p className="text-xs text-muted-foreground">The products can't change once the order has shipped: the stock has left.</p> : <VariantPicker placeholder="Add a product by name or SKU…" onPick={(v) => {
          if (!v.variant_id) return
          setLines((ls) => ls.some((l) => l.variant_id === v.variant_id)
            ? ls.map((l) => (l.variant_id === v.variant_id ? { ...l, quantity: l.quantity + 1 } : l))
            : [...ls, { variant_id: v.variant_id!, label: `${v.product_name}${v.variant_title && v.variant_title !== 'Default' ? ` · ${v.variant_title}` : ''}`, sku: v.sku ?? '', image: v.image_url, quantity: 1, unit_price: toNumber(v.unit_price) }])
        }} />}
      </section>

      <section className="grid gap-3">
        <h3 className="text-xs font-medium text-muted-foreground">Money</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Delivery charge" htmlFor="eo-del"><Input id="eo-del" type="number" min={0} value={delivery} disabled={!prices} onChange={(e) => setDelivery(Math.max(0, Number(e.target.value) || 0))} /></Field>
          <Field label="Extra discount" htmlFor="eo-disc"><Input id="eo-disc" type="number" min={0} value={discount} disabled={!prices} onChange={(e) => { setDiscount(Math.max(0, Number(e.target.value) || 0)); setCodHint(null) }} /></Field>
          <Field label="COD to collect" htmlFor="eo-cod" hint={prices ? 'Type the amount; the discount follows' : undefined}>
            <Input id="eo-cod" type="number" min={0} value={codText ?? String(Math.round(cod * 100) / 100)} disabled={!prices}
              onChange={(e) => setCodText(e.target.value)} onBlur={applyCod} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyCod() } }}
              className="font-semibold" />
          </Field>
        </div>
        {codHint && <p className="text-xs text-amber-700 dark:text-amber-400">{codHint}</p>}
        {!prices && <p className="text-xs text-muted-foreground">{shipped ? 'Once an order has shipped, only owners and admins can change its delivery charge, discount or COD.' : 'Changing prices, the delivery charge or the COD needs the "change prices" permission.'}</p>}
        {shipped && moneyChanged && (
          <Field label="Why does the amount change?" htmlFor="eo-reason" hint="Kept in the order's history and the audit log">
            <Input id="eo-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Customer paid ৳1,000 at the door" />
          </Field>
        )}
        <p className="flex flex-wrap justify-end gap-x-4 gap-y-1 text-[13px] text-muted-foreground tabular-nums">
          <span>Total <span className="font-medium text-foreground">{formatMoney(total)}</span></span>
          {paid > 0 && <span>Paid <span className="font-medium text-foreground">{formatMoney(paid)}</span></span>}
          <span>COD <span className="font-semibold text-foreground">{formatMoney(cod)}</span></span>
        </p>
      </section>

      <Field label="Note" htmlFor="eo-note"><Textarea id="eo-note" rows={2} value={d.note} onChange={set('note')} placeholder="Shown on the order and the courier note" /></Field>
    </FormDialog>
  )
}
