import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CornerDownRight, Minus, Plus, Undo2, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { CourierDot } from '@/features/finance/cod-wallet'
import { VariantPicker } from '@/features/products/variant-picker'
import { formatMoney } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { searchVariants, type VariantSearchRow } from '@/services/catalog'
import { createExchange } from '@/services/cod-wallet'
import { listCouriers } from '@/services/couriers'
import { bookWithCourierApi } from '@/services/orders'

// Exchange (asked for on 1 Dec 2026): from a delivered order, what comes back and what goes out. It makes a
// new order numbered after this one (1046-E1) for the difference plus the delivery the customer pays, and
// books it on the courier with a note telling the rider what to give and what to take back.

interface Item {
  id: string
  product_id: string | null
  product_name: string
  variant_title: string | null
  sku: string
  quantity: number
  line_total: number
  returned_quantity: number
  damaged_quantity: number
}

interface Props {
  order: {
    id: string
    order_number: string
    customer_name: string
    customer_phone: string
    shipping_address: string
    shipping_area: string | null
    shipping_district: string | null
    delivery_charge: number
    order_items: Item[]
    shipments?: Array<{ is_active: boolean; courier_id: string | null }>
  }
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: () => void
}

const money = (v: number) => formatMoney(v).replace(/\.00$/, '')
const SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', '5XL']
/** Clothing sizes in their usual order (S, M, L, XL); anything else after them, by name and number. */
const sizeRank = (title: string | null) => { const i = SIZES.indexOf(String(title ?? '').trim().toUpperCase()); return i < 0 ? 100 : i }
const label = (name: string, title: string | null | undefined) => `${name}${title && title !== 'Default' ? ` · ${title}` : ''}`

export function ExchangeDialog({ order, open, onOpenChange, onDone }: Props) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const items = order.order_items.filter((i) => i.quantity - i.returned_quantity - i.damaged_quantity > 0)
  const [back, setBack] = useState<Record<string, number>>({})
  const [send, setSend] = useState<Array<{ v: VariantSearchRow; qty: number }>>([])
  const [customerPays, setCustomerPays] = useState(true)
  const [delivery, setDelivery] = useState('')
  const [courierId, setCourierId] = useState('')
  const [busy, setBusy] = useState(false)

  const couriers = useQuery({ queryKey: ['couriers', 'active'], enabled: open, queryFn: () => listCouriers(true) })
  const apiCouriers = (couriers.data ?? []).filter((c) => c.api_enabled)
  // Same product, another size: the other variants of what comes back.
  const firstBack = items.find((i) => back[i.id] > 0) ?? items[0]
  const siblings = useQuery({
    queryKey: ['exchange-sizes', firstBack?.product_id], enabled: open && !!firstBack?.product_id,
    queryFn: async () => (await searchVariants(firstBack!.product_name, 50)).filter((v) => v.product_id === firstBack!.product_id)
      .sort((a, b) => sizeRank(a.variant_title) - sizeRank(b.variant_title) || String(a.variant_title).localeCompare(String(b.variant_title), undefined, { numeric: true })),
  })

  useEffect(() => {
    if (!open) return
    setBack(items.length === 1 ? { [items[0].id]: 1 } : {})
    setSend([])
    setCustomerPays(true)
    setDelivery(String(Number(order.delivery_charge) || 0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, order.id])
  useEffect(() => {
    if (!open || courierId || !apiCouriers.length) return
    const used = order.shipments?.find((s) => s.is_active)?.courier_id
    setCourierId(apiCouriers.find((c) => c.id === used)?.id ?? apiCouriers[0].id)
  }, [open, apiCouriers, courierId, order.shipments])

  const backValue = items.reduce((s, i) => s + (back[i.id] ?? 0) * (Number(i.line_total) / Math.max(i.quantity, 1)), 0)
  const sendValue = send.reduce((s, x) => s + x.qty * Number(x.v.unit_price ?? 0), 0)
  const fee = customerPays ? Math.max(0, Number(delivery) || 0) : 0
  const collect = Math.max(sendValue - backValue, 0) + fee
  const refund = Math.max(backValue - sendValue, 0)
  const courier = apiCouriers.find((c) => c.id === courierId)

  const backText = items.filter((i) => back[i.id] > 0).map((i) => `${back[i.id]} × ${label(i.product_name, i.variant_title).replace(' · ', ' ')}`).join(', ')
  const sendText = send.map((x) => `${x.qty} × ${label(x.v.product_name, x.v.variant_title).replace(' · ', ' ')}`).join(', ')
  const note = `EXCHANGE for order ${order.order_number}. Give ${sendText || '…'}. Take back ${backText || '…'}. ${collect > 0 ? `Collect Tk ${Math.round(collect)}.` : 'Collect nothing.'}`

  const addVariant = (v: VariantSearchRow) => setSend((s) => s.some((x) => x.v.variant_id === v.variant_id)
    ? s.map((x) => (x.v.variant_id === v.variant_id ? { ...x, qty: x.qty + 1 } : x)) : [...s, { v, qty: 1 }])
  const pickSize = (v: VariantSearchRow) => setSend((s) => [...s.filter((x) => x.v.product_id !== v.product_id), { v, qty: Math.max(1, back[firstBack?.id ?? ''] ?? 1) }])
  const chosenSize = useMemo(() => send.find((x) => x.v.product_id === firstBack?.product_id)?.v.variant_id, [send, firstBack])

  const ready = Object.values(back).some((q) => q > 0) && send.length > 0 && !!courier
  const submit = async () => {
    if (!courier) return
    setBusy(true)
    let made: Awaited<ReturnType<typeof createExchange>> | null = null
    try {
      made = await createExchange({
        orderId: order.id,
        back: Object.entries(back).filter(([, q]) => q > 0).map(([order_item_id, quantity]) => ({ order_item_id, quantity })),
        send: send.map((x) => ({ variant_id: x.v.variant_id, quantity: x.qty })),
        deliveryCharge: fee,
      })
      await bookWithCourierApi(made.order_id, courier.id, made.courier_note)
      toast.success(`Exchange ${made.order_number} booked on ${courier.name}`)
      onOpenChange(false)
      onDone()
      navigate(`/admin/orders/${made.order_id}`)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      if (made) {
        // The exchange order exists: it can be booked from its page.
        toast.error(`Exchange ${made.order_number} was made, but ${courier.name} did not book it: ${message}. Book it from its page.`)
        onOpenChange(false)
        onDone()
        navigate(`/admin/orders/${made.order_id}`)
      } else {
        toast.error(message)
      }
    } finally {
      setBusy(false)
      void queryClient.invalidateQueries({ queryKey: ['order', order.id] })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[94dvh] gap-0 overflow-y-auto p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-5 pt-5 pb-3.5 text-left">
          <DialogTitle>Exchange · Order {order.order_number}</DialogTitle>
          <DialogDescription>{order.customer_name} · {order.customer_phone} · {[order.shipping_address, order.shipping_area, order.shipping_district].filter(Boolean).join(', ')}</DialogDescription>
        </DialogHeader>

        <div className="grid sm:grid-cols-2">
          <section className="space-y-2 px-5 py-4">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><Undo2 className="size-3.5" /> Coming back from the customer</h3>
            {items.map((i) => {
              const max = i.quantity - i.returned_quantity - i.damaged_quantity
              const q = back[i.id] ?? 0
              return (
                <div key={i.id} className={cn('flex items-center gap-3 rounded-lg border p-2.5', !q && 'opacity-60')}>
                  <Checkbox checked={q > 0} onCheckedChange={(c) => setBack((b) => ({ ...b, [i.id]: c ? 1 : 0 }))} aria-label={`${label(i.product_name, i.variant_title)} comes back`} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{label(i.product_name, i.variant_title)}</p>
                    <p className="text-xs text-muted-foreground">{q > 0 ? `${q} of ${max} · ${money(Number(i.line_total) / Math.max(i.quantity, 1))} each` : 'Stays with the customer'}</p>
                  </div>
                  {q > 0 && max > 1 && <Stepper value={q} max={max} onChange={(v) => setBack((b) => ({ ...b, [i.id]: v }))} />}
                </div>
              )
            })}
            <p className="pt-1 text-xs leading-relaxed text-muted-foreground">It goes back into stock when it is scanned in (Scan parcels → Returned) or received on this order, as Restock or Damaged.</p>
          </section>

          <section className="space-y-2 border-t px-5 py-4 sm:border-t-0 sm:border-l">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><CornerDownRight className="size-3.5" /> Sending to the customer</h3>
            {firstBack?.product_id && (siblings.data?.length ?? 0) > 1 && (
              <div className="rounded-lg border p-2.5">
                <p className="text-sm font-medium">{firstBack.product_name}</p>
                <p className="text-xs text-muted-foreground">Same product, another size</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {siblings.data!.map((v) => {
                    const out = v.track_inventory && !v.in_stock
                    return (
                      <button key={v.variant_id} type="button" disabled={out} onClick={() => pickSize(v)}
                        title={out ? 'Out of stock' : v.available !== null ? `${v.available} in stock` : undefined}
                        className={cn('h-7 min-w-9 rounded-md border px-2 text-xs font-medium', chosenSize === v.variant_id && 'border-foreground bg-foreground text-background',
                          out && 'cursor-not-allowed line-through opacity-40')}>
                        {v.variant_title && v.variant_title !== 'Default' ? v.variant_title : v.sku}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
            {send.map((x) => (
              <div key={x.v.variant_id} className="flex items-center gap-3 rounded-lg border p-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{label(x.v.product_name, x.v.variant_title)}</p>
                  <p className="text-xs text-muted-foreground">{money(Number(x.v.unit_price ?? 0))} each{x.v.track_inventory && x.v.available !== null ? ` · ${x.v.available} in stock` : ''}</p>
                </div>
                <Stepper value={x.qty} max={99} onChange={(v) => setSend((s) => s.map((y) => (y.v.variant_id === x.v.variant_id ? { ...y, qty: v } : y)))} />
                <Button size="icon-sm" variant="ghost" aria-label="Remove" onClick={() => setSend((s) => s.filter((y) => y.v.variant_id !== x.v.variant_id))}><X /></Button>
              </div>
            ))}
            <VariantPicker onPick={addVariant} placeholder="Add another product by name or SKU…" />
          </section>
        </div>

        <div className="grid border-t sm:grid-cols-2">
          <section className="space-y-1.5 px-5 py-4 text-sm">
            <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Money</h3>
            <div className="flex justify-between"><span className="text-muted-foreground">Sending</span><span className="tabular-nums">{money(sendValue)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Coming back</span><span className="tabular-nums">−{money(backValue)}</span></div>
            <div className="flex items-center justify-between gap-3">
              <Label className="flex items-center gap-2 font-normal"><Switch checked={customerPays} onCheckedChange={setCustomerPays} /> Customer pays the delivery</Label>
              <Input type="number" min="0" inputMode="numeric" value={delivery} disabled={!customerPays} onChange={(e) => setDelivery(e.target.value)} className="h-8 w-20 text-right tabular-nums" aria-label="Delivery charge" />
            </div>
            <div className="mt-2 flex justify-between border-t pt-2.5 text-[15px] font-semibold"><span>Rider collects</span><span className="tabular-nums">{money(collect)}</span></div>
            {refund > 0 && <p className="text-xs text-amber-700">The new items cost {money(refund)} less: pay that back to the customer yourself (it is not taken off the courier's cash).</p>}
          </section>
          <section className="space-y-2.5 border-t px-5 py-4 sm:border-t-0 sm:border-l">
            <h3 className="text-xs font-semibold text-muted-foreground">Courier</h3>
            {couriers.isLoading ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Loading couriers…</p>
              : !apiCouriers.length ? <p className="text-sm text-muted-foreground">Connect Steadfast or Pathao under Couriers to book exchanges from here.</p>
                : (
                  <div className="flex gap-1 rounded-lg bg-muted p-1">
                    {apiCouriers.map((c) => (
                      <button key={c.id} type="button" onClick={() => setCourierId(c.id)}
                        className={cn('flex h-8 flex-1 items-center justify-center gap-2 rounded-md text-sm font-medium text-muted-foreground', c.id === courierId && 'bg-background text-foreground shadow-xs')}>
                        <CourierDot provider={c.provider} name={c.name} />{c.name}
                      </button>
                    ))}
                  </div>
                )}
            <div className="rounded-lg border border-dashed bg-muted/40 p-2.5 text-xs leading-relaxed">
              <span className="text-muted-foreground">Goes to {courier?.name ?? 'the courier'} as the parcel note:</span><br />
              <b className="font-semibold">EXCHANGE for order {order.order_number}.</b>{note.slice(`EXCHANGE for order ${order.order_number}.`.length)}
            </div>
          </section>
        </div>

        <div className="flex flex-col gap-3 border-t bg-muted/40 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-relaxed text-muted-foreground">Makes order <b className="font-medium text-foreground">{order.order_number}-E…</b> linked to {order.order_number} and books it on {courier?.name ?? 'the courier'}. The new item is held for it now; what comes back shows as Coming back.</p>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button className="bg-brand text-brand-foreground hover:bg-brand/90" disabled={!ready || busy} onClick={() => void submit()}>
              {busy && <Spinner />} Create exchange{courier ? ` on ${courier.name}` : ''}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Stepper({ value, max, onChange }: { value: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center rounded-md border">
      <button type="button" className="grid size-7 place-items-center text-muted-foreground disabled:opacity-40" disabled={value <= 1} onClick={() => onChange(value - 1)} aria-label="One less"><Minus className="size-3.5" /></button>
      <span className="w-6 text-center text-sm tabular-nums">{value}</span>
      <button type="button" className="grid size-7 place-items-center text-muted-foreground disabled:opacity-40" disabled={value >= max} onClick={() => onChange(value + 1)} aria-label="One more"><Plus className="size-3.5" /></button>
    </div>
  )
}
