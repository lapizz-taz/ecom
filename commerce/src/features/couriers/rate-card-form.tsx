import { useMutation, useQuery } from '@tanstack/react-query'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Spinner } from '@/components/common/states'
import { formatMoney } from '@/lib/format'
import { toast } from '@/lib/toast'
import { toUserMessage } from '@/lib/errors'
import { applyCourierRates, courierPriceList, courierRatesLearned, rateCardInstalled } from '@/services/courier-rates'
import { listDeliveryZones } from '@/services/settings'
import { type DiscountType, fillFromCourier, quote, type RateCard, type ReturnType, type ZoneRate } from './rate-card'

const num = (v: string) => (v === '' ? null : Math.max(Number(v), 0))

/**
 * Your charges with this courier: a delivery charge for each of your delivery zones (and one for any other place),
 * extra per kg, a discount, the return charge and the COD %. Each parcel's courier charge is worked out from them
 * until the courier's invoice gives the exact figure (24 Dec 2026, the owner: "every shop has its own deal").
 */
export function RateCardForm({ card, onChange, codPercent, onCodPercent, courierId, provider }: {
  card: RateCard
  onChange: (card: RateCard) => void
  codPercent: number | null
  onCodPercent: (v: number | null) => void
  /** A saved courier: its charges can be filled from what the courier itself says. */
  courierId?: string | null
  provider?: string | null
}) {
  // Until SQL 62 is on the database the charges would reach no parcel: only the COD % box shows, as before.
  const installed = useQuery({ queryKey: ['courier-rate-card-installed'], queryFn: rateCardInstalled, staleTime: 5 * 60_000 })
  const zones = useQuery({ queryKey: ['delivery-zones'], queryFn: listDeliveryZones, staleTime: 60_000 })
  const active = (zones.data ?? []).filter((z) => z.is_active)
  const setZone = (id: string, patch: ZoneRate) => onChange({ ...card, zones: { ...(card.zones ?? {}), [id]: { ...(card.zones?.[id] ?? {}), ...patch } } })
  const first = active[0]
  const sample = first ? quote({ ...card, on: true }, first.id, null) : quote({ ...card, on: true }, null, null)

  if (installed.data !== true) {
    return (
      <label className="block space-y-1 text-sm">
        <span className="font-medium">COD fee (%)</span>
        <Input type="number" min={0} max={10} step="0.1" value={codPercent ?? ''} disabled={installed.isLoading}
          onChange={(e) => onCodPercent(e.target.value === '' ? null : Number(e.target.value))} />
        <span className="block text-xs text-muted-foreground">Of the cash collected, e.g. 1 for Pathao. Used until a statement shows the real fee.</span>
      </label>
    )
  }

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <label className="flex items-start justify-between gap-3">
        <span>
          <span className="block text-sm font-medium">Your charges with this courier</span>
          <span className="block text-xs text-muted-foreground">Each parcel's charge is worked out from these until the courier's invoice gives the exact amount.</span>
        </span>
        <Switch checked={!!card.on} onCheckedChange={(v) => onChange({ ...card, on: v })} aria-label="Use your charges" />
      </label>

      {courierId && <FillFromCourier courierId={courierId} provider={provider ?? null} card={card} codPercent={codPercent}
        onFilled={(next, cod) => { onChange(next); onCodPercent(cod) }} />}

      {card.on && <>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr><th className="py-1 text-left font-normal">Delivery zone</th><th className="py-1 text-left font-normal">Charge (৳)</th><th className="py-1 text-left font-normal">Each extra kg (৳)</th></tr>
            </thead>
            <tbody>
              {zones.isLoading && <tr><td colSpan={3} className="py-2"><Spinner /></td></tr>}
              {active.map((z) => (
                <tr key={z.id}>
                  <td className="py-1 pr-2">{z.name}</td>
                  <td className="py-1 pr-2"><Input type="number" min={0} className="h-8 w-24" aria-label={`${z.name} charge`}
                    value={card.zones?.[z.id]?.charge ?? ''} onChange={(e) => setZone(z.id, { charge: num(e.target.value) })} /></td>
                  <td className="py-1"><Input type="number" min={0} className="h-8 w-24" aria-label={`${z.name} each extra kg`}
                    value={card.zones?.[z.id]?.per_kg ?? ''} onChange={(e) => setZone(z.id, { per_kg: num(e.target.value) })} /></td>
                </tr>
              ))}
              <tr>
                <td className="py-1 pr-2 text-muted-foreground">Any other place</td>
                <td className="py-1 pr-2"><Input type="number" min={0} className="h-8 w-24" aria-label="Other places charge"
                  value={card.other?.charge ?? ''} onChange={(e) => onChange({ ...card, other: { ...card.other, charge: num(e.target.value) } })} /></td>
                <td className="py-1"><Input type="number" min={0} className="h-8 w-24" aria-label="Other places each extra kg"
                  value={card.other?.per_kg ?? ''} onChange={(e) => onChange({ ...card, other: { ...card.other, per_kg: num(e.target.value) } })} /></td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="text-xs text-muted-foreground">The charge covers up to (kg)</span>
            <Input type="number" min={0.1} step="0.1" className="h-8" value={card.base_kg ?? 1}
              onChange={(e) => onChange({ ...card, base_kg: num(e.target.value) })} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-xs text-muted-foreground">COD charge (% of the cash collected)</span>
            <Input type="number" min={0} max={10} step="0.1" className="h-8" value={codPercent ?? ''}
              onChange={(e) => onCodPercent(e.target.value === '' ? null : Number(e.target.value))} />
          </label>
          <div className="space-y-1 text-sm">
            <span className="text-xs text-muted-foreground">Discount on the delivery charge</span>
            <div className="flex gap-2">
              <Select value={card.discount?.type ?? 'NONE'} onValueChange={(v) => onChange({ ...card, discount: { type: v as DiscountType, value: card.discount?.value ?? null } })}>
                <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">No discount</SelectItem>
                  <SelectItem value="PERCENT">% off</SelectItem>
                  <SelectItem value="FLAT">৳ off</SelectItem>
                </SelectContent>
              </Select>
              {card.discount?.type && card.discount.type !== 'NONE' && (
                <Input type="number" min={0} className="h-8 w-24" aria-label="Discount" value={card.discount.value ?? ''}
                  onChange={(e) => onChange({ ...card, discount: { type: card.discount!.type, value: num(e.target.value) } })} />
              )}
            </div>
          </div>
          <div className="space-y-1 text-sm">
            <span className="text-xs text-muted-foreground">Return charge</span>
            <div className="flex gap-2">
              <Select value={card.return?.type ?? 'NONE'} onValueChange={(v) => onChange({ ...card, return: { type: v as ReturnType, value: card.return?.value ?? null } })}>
                <SelectTrigger className="h-8 w-44"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">No return charge</SelectItem>
                  <SelectItem value="SAME">Same as delivery charge</SelectItem>
                  <SelectItem value="PERCENT">% of delivery charge</SelectItem>
                  <SelectItem value="FLAT">Fixed amount (৳)</SelectItem>
                </SelectContent>
              </Select>
              {(card.return?.type === 'PERCENT' || card.return?.type === 'FLAT') && (
                <Input type="number" min={0} className="h-8 w-24" aria-label="Return charge" value={card.return.value ?? ''}
                  onChange={(e) => onChange({ ...card, return: { type: card.return!.type, value: num(e.target.value) } })} />
              )}
            </div>
          </div>
        </div>

        {sample && (
          <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
            A parcel up to {card.base_kg ?? 1} kg{first ? ` to ${first.name}` : ''}: delivery <b className="text-foreground">{formatMoney(sample.delivery)}</b>
            {sample.ret > 0 ? <>, return <b className="text-foreground">{formatMoney(sample.ret)}</b> if it comes back</> : ', no return charge'}
            {codPercent ? <>, COD {codPercent}% of the cash collected</> : ''}.
          </p>
        )}
      </>}
    </div>
  )
}

/**
 * Fills the charges from the courier itself instead of typing them: Pathao's price list for this store (its plan,
 * after its discount, and the COD %) and what the courier charged on its invoices (the return charge, and everything
 * for a courier with no price list). The person checks the figures and saves.
 */
function FillFromCourier({ courierId, provider, card, codPercent, onFilled }: {
  courierId: string
  provider: string | null
  card: RateCard
  codPercent: number | null
  onFilled: (card: RateCard, cod: number | null) => void
}) {
  const pathao = provider === 'pathao'
  const fill = useMutation({
    mutationFn: async () => {
      const [list, learned] = await Promise.all([
        pathao ? courierPriceList(courierId, card.base_kg ?? 1) : Promise.resolve(null),
        courierRatesLearned(courierId),
      ])
      return { list, learned, ...fillFromCourier(card, codPercent, list, learned) }
    },
    onSuccess: (r) => {
      if (!r.from.length) {
        toast.error(r.list?.error ?? r.missing[0] ?? (pathao
          ? 'Pathao gave no prices and there are no Pathao invoices yet. Check the connection and the pickup store.'
          : 'No invoices from this courier yet to read its charges from.'))
        return
      }
      onFilled(r.card, r.cod)
      toast.success(`Filled from ${r.from.join(' and ')}. Check the figures and save.${r.missing.length ? ` ${r.missing.length} place${r.missing.length === 1 ? '' : 's'} could not be priced.` : ''}`)
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-2">
      <span className="min-w-0 text-xs text-muted-foreground">
        {pathao ? 'Read your price, discount and COD % from Pathao, and the return charge from its invoices.' : 'Read your charges from this courier\'s invoices.'}
      </span>
      <Button type="button" size="sm" variant="outline" onClick={() => fill.mutate()} disabled={fill.isPending}>
        {fill.isPending && <Spinner />} {pathao ? 'Fill from Pathao' : 'Fill from invoices'}
      </Button>
    </div>
  )
}

/** Puts the card on this courier's parcels of the last 180 days that no invoice has charged yet. */
export function ApplyRatesButton({ courierId }: { courierId: string }) {
  const apply = useMutation({
    mutationFn: () => applyCourierRates(courierId),
    onSuccess: (r) => toast.success(`${r.updated} parcel${r.updated === 1 ? '' : 's'} updated${r.kept ? `; ${r.kept} already charged by the courier kept as they are` : ''}`),
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <Button size="sm" variant="outline" onClick={() => apply.mutate()} disabled={apply.isPending}>
      {apply.isPending && <Spinner />} Use for parcels already booked
    </Button>
  )
}
