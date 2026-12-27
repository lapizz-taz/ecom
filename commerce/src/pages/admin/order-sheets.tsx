import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Printer } from 'lucide-react'
import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router'
import { EmptyState, ErrorState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { useStoreConfig } from '@/hooks/use-store-config'
import { formatDateTime, formatMoney, toNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ProductThumb } from '@/components/common/product-thumb'
import { labelOrders, linePictures } from '@/services/orders'
import { PageLoading } from '@/features/shell/page-skeletons'

const MAX = 200

/**
 * Printable sheets for the selected approved orders:
 * - picking: every product to take off the shelf, added up across the orders
 * - sheet: one line per order (hand-over sheet for the courier rider)
 */
export default function OrderSheetsPage() {
  const [params, setParams] = useSearchParams()
  const kind = params.get('kind') === 'sheet' ? 'sheet' : 'picking'
  const ids = useMemo(() => (params.get('ids') ?? '').split(',').filter(Boolean), [params])
  const { data: config } = useStoreConfig()
  const orders = useQuery({ queryKey: ['label-orders', ids], enabled: ids.length > 0, queryFn: () => labelOrders(ids) })
  const allLines = useMemo(() => (orders.data ?? []).flatMap((o) => o.order_items ?? []), [orders.data])
  // Lines saved without a picture get the variant's or the product's own photo: the packer picks by sight.
  const pictures = useQuery({ queryKey: ['line-pictures', ids], enabled: allLines.some((l) => !l.image_url && l.product_id), queryFn: () => linePictures(allLines) })

  const picking = useMemo(() => {
    const lines = new Map<string, { sku: string | null; name: string; variant: string | null; image: string | null; qty: number; orders: Set<string> }>()
    for (const o of orders.data ?? []) {
      for (const i of o.order_items ?? []) {
        const key = `${i.sku ?? ''}|${i.product_name}|${i.variant_title ?? ''}`
        const image = i.image_url || (i.variant_id && pictures.data?.get(i.variant_id)) || (i.product_id && pictures.data?.get(i.product_id)) || null
        const line = lines.get(key) ?? { sku: i.sku, name: i.product_name, variant: i.variant_title, image, qty: 0, orders: new Set<string>() }
        line.image ??= image
        line.qty += i.quantity
        line.orders.add(o.order_number)
        lines.set(key, line)
      }
    }
    return [...lines.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.variant ?? '').localeCompare(b.variant ?? ''))
  }, [orders.data, pictures.data])

  if (!ids.length) return <EmptyState title="Nothing selected" description="Select orders in Approved Orders, then choose Actions → Picking or Sheet." />
  if (orders.isLoading) return <PageLoading />
  if (orders.error) return <ErrorState error={orders.error} />
  const list = orders.data ?? []
  const units = picking.reduce((s, l) => s + l.qty, 0)
  const cod = list.reduce((s, o) => s + Math.max(toNumber(o.total_amount) - toNumber(o.amount_paid), 0), 0)

  return (
    <div className="mx-auto max-w-4xl">
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link to="/admin/orders/approved" className="inline-flex items-center gap-1 text-sm text-muted-foreground"><ArrowLeft className="size-4" /> Approved orders</Link>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border p-0.5">
            {(['picking', 'sheet'] as const).map((k) => (
              <button key={k} type="button" onClick={() => setParams((p) => { p.set('kind', k); return p }, { replace: true })}
                className={cn('rounded-md px-3 py-1 text-sm', kind === k ? 'bg-card font-medium text-foreground shadow-xs ring-1 ring-border dark:bg-accent' : 'text-muted-foreground hover:text-foreground')}>
                {k === 'picking' ? 'Picking list' : 'Order sheet'}
              </button>
            ))}
          </div>
          <Button onClick={() => window.print()}><Printer /> Print</Button>
        </div>
      </div>
      {ids.length > MAX && <p className="no-print mb-3 text-sm text-amber-700">Only the first {MAX} of {ids.length} selected orders fit on one sheet. Print the rest separately.</p>}

      <div className="rounded-lg border bg-white p-4 text-sm text-black sm:p-6 print:border-0 print:p-0">
        <div className="mb-2 flex items-end justify-between gap-3 border-b border-gray-200 pb-3">
          <div className="min-w-0">
            <p className="text-base font-semibold">{kind === 'picking' ? 'Picking list' : 'Order sheet'}</p>
            <p className="text-xs text-gray-500">{[config?.store?.name, formatDateTime(new Date().toISOString())].filter(Boolean).join(' · ')}</p>
          </div>
          <p className="shrink-0 text-right text-xs text-gray-500 tabular-nums">
            {list.length} order{list.length === 1 ? '' : 's'}
            {kind === 'picking' ? ` · ${units} item${units === 1 ? '' : 's'}` : ` · COD to collect ${formatMoney(cod)}`}
          </p>
        </div>

        {kind === 'picking' ? (
          <div>
            <ul className="divide-y divide-gray-100">
              {picking.map((l) => {
                const meta = [l.variant, l.sku && `SKU ${l.sku}`, `#${[...l.orders].join(', #')}`].filter(Boolean).join(' · ')
                return (
                  <li key={`${l.sku}|${l.name}|${l.variant}`} className="flex items-center gap-3 py-2.5 break-inside-avoid">
                    <ProductThumb src={l.image} size={48} name={l.name} zoom className="rounded-md border-gray-100 bg-gray-50" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm leading-5 font-medium text-black">{l.name}</p>
                      <p className="mt-0.5 text-xs text-gray-500 tabular-nums">{meta}</p>
                    </div>
                    <span className="shrink-0 text-base font-semibold tabular-nums">
                      <span className="mr-0.5 text-xs font-normal text-gray-400">×</span>{l.qty}
                    </span>
                    <span aria-hidden className="ml-1 size-4 shrink-0 rounded-[4px] border border-gray-300" />
                  </li>
                )
              })}
            </ul>
            <div className="flex items-center justify-between border-t border-gray-200 pt-3 text-sm">
              <span className="text-gray-500">Total items</span>
              <span className="font-semibold tabular-nums">{units}</span>
            </div>
          </div>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b text-left text-gray-600 uppercase">
                <th className="py-1.5">#</th><th className="py-1.5">Order</th><th className="py-1.5">Customer</th><th className="py-1.5">Address</th>
                <th className="py-1.5">Items</th><th className="py-1.5">Courier · tracking</th><th className="py-1.5 text-right">COD</th>
              </tr>
            </thead>
            <tbody>
              {list.map((o, n) => {
                const s = o.shipments?.find((x) => x.is_active)
                return (
                  <tr key={o.id} className="border-b align-top">
                    <td className="py-1.5 pr-2 text-gray-600">{n + 1}</td>
                    <td className="py-1.5 pr-2 font-medium">{o.order_number}</td>
                    <td className="py-1.5 pr-2">{o.customer_name}<br /><span className="tabular-nums">{o.customer_phone}</span></td>
                    <td className="py-1.5 pr-2">{[o.shipping_address, o.shipping_area, o.shipping_district].filter(Boolean).join(', ')}</td>
                    <td className="py-1.5 pr-2">{(o.order_items ?? []).map((i) => `${i.product_name}${i.variant_title ? ` · ${i.variant_title}` : ''} ×${i.quantity}`).join(', ')}</td>
                    <td className="py-1.5 pr-2">{s ? `${s.couriers?.name ?? ''} ${s.consignment_id ?? s.tracking_number ?? ''}` : 'Not booked'}</td>
                    <td className="py-1.5 text-right font-medium tabular-nums">{formatMoney(Math.max(toNumber(o.total_amount) - toNumber(o.amount_paid), 0))}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot><tr><td colSpan={6} className="pt-2 text-right font-medium">Total COD</td><td className="pt-2 text-right font-semibold tabular-nums">{formatMoney(cod)}</td></tr></tfoot>
          </table>
        )}
        {kind === 'sheet' && (
          <div className="mt-10 grid grid-cols-2 gap-10 text-xs text-gray-600">
            <p className="border-t pt-1">Handed over by</p>
            <p className="border-t pt-1">Received by (courier)</p>
          </div>
        )}
      </div>
    </div>
  )
}
