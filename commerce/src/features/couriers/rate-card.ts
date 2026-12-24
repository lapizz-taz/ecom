/**
 * A store's own charges with one courier (SQL 62, 24 Dec 2026): what the courier charges this store per delivery
 * zone, extra kilos, a discount and the return charge. Kept in couriers.config.rates; the database works out each
 * parcel's charge the same way (_courier_rate_quote), so the preview here matches what is recorded.
 */
export type DiscountType = 'NONE' | 'PERCENT' | 'FLAT'
export type ReturnType = 'NONE' | 'SAME' | 'PERCENT' | 'FLAT'
export interface ZoneRate { charge?: number | null; per_kg?: number | null }
export interface RateCard {
  on?: boolean
  zones?: Record<string, ZoneRate>
  other?: ZoneRate
  base_kg?: number | null
  discount?: { type: DiscountType; value?: number | null }
  return?: { type: ReturnType; value?: number | null }
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** A parcel's delivery and return charge by the card; null when it has no charge for the zone. */
export function quote(card: RateCard | null | undefined, zoneId: string | null, kg: number | null): { delivery: number; ret: number; extraKg: number } | null {
  if (!card) return null
  const zone = (zoneId && card.zones?.[zoneId]?.charge != null ? card.zones[zoneId] : null) ?? (card.other?.charge != null ? card.other : null)
  if (!zone || zone.charge == null) return null
  const base = card.base_kg && card.base_kg > 0 ? card.base_kg : 1
  const extraKg = Math.max(Math.ceil(Math.round(((kg ?? base) - base) * 1000) / 1000), 0)
  let delivery = Number(zone.charge) + extraKg * Number(zone.per_kg ?? 0)
  const d = card.discount
  if (d?.type === 'PERCENT') delivery *= 1 - Number(d.value ?? 0) / 100
  else if (d?.type === 'FLAT') delivery -= Number(d.value ?? 0)
  delivery = round2(Math.max(delivery, 0))
  const r = card.return
  const ret = r?.type === 'SAME' ? delivery
    : r?.type === 'PERCENT' ? delivery * Number(r.value ?? 0) / 100
      : r?.type === 'FLAT' ? Number(r.value ?? 0) : 0
  return { delivery, ret: round2(Math.max(ret, 0)), extraKg }
}

/** The card without empty rows, so the saved config stays small and the database's check passes. */
export function cleanCard(card: RateCard): RateCard {
  const zones = Object.fromEntries(Object.entries(card.zones ?? {}).filter(([, z]) => z.charge != null && !Number.isNaN(z.charge)))
  return {
    on: !!card.on,
    zones,
    other: card.other?.charge != null ? card.other : undefined,
    base_kg: card.base_kg && card.base_kg > 0 ? card.base_kg : 1,
    discount: card.discount?.type && card.discount.type !== 'NONE' ? card.discount : { type: 'NONE' },
    return: card.return?.type ? card.return : { type: 'NONE' },
  }
}

/** Pathao's own price for each delivery zone (courier function, courier_rates): its price plan for this store. */
export interface CourierPriceList {
  supported: boolean
  error?: string
  base_kg?: number
  cod_percent?: number | null
  zones?: Record<string, { charge: number; per_kg: number; price?: number; discount?: number; place?: string } | { error: string }>
}
/** What this courier charged on its invoices of the last 180 days (courier_rates_learned, SQL 62). */
export interface LearnedRates {
  parcels: number
  since?: string
  zones?: Record<string, { charge: number; parcels: number }>
  other?: { charge: number; parcels: number } | null
  cod_percent?: number | string | null
  return?: { type: ReturnType; value?: number; parcels: number } | null
}

/**
 * The card filled from what the courier itself says: Pathao's price list first (today's plan, after the store's
 * discount, so no discount is left to add), then the invoices for anything it does not give (the return charge, and
 * every figure for a courier with no price list). What neither gives stays as it was; nothing is saved here.
 */
export function fillFromCourier(card: RateCard, codPercent: number | null, list: CourierPriceList | null, learned: LearnedRates | null) {
  const next: RateCard = { ...card, on: true, zones: { ...(card.zones ?? {}) } }
  let cod = codPercent
  const from: string[] = []
  const missing: string[] = []
  let priced = 0
  if (list?.supported && list.zones) {
    for (const [key, z] of Object.entries(list.zones)) {
      if ('error' in z) { missing.push(z.error); continue }
      const rate = { charge: z.charge, per_kg: z.per_kg }
      if (key === 'other') next.other = rate
      else next.zones![key] = rate
      priced++
    }
    if (priced) {
      next.base_kg = list.base_kg ?? next.base_kg
      next.discount = { type: 'NONE' }
      from.push(`Pathao's price list (${priced} place${priced === 1 ? '' : 's'})`)
    }
    if (list.cod_percent != null) cod = list.cod_percent
  }
  if (learned && learned.parcels > 0) {
    let used = false
    if (!priced) {
      for (const [key, z] of Object.entries(learned.zones ?? {})) { next.zones![key] = { ...next.zones![key], charge: z.charge }; used = true }
      if (learned.other) { next.other = { ...next.other, charge: learned.other.charge }; used = true }
      if (used) next.discount = { type: 'NONE' }
    }
    if (list?.cod_percent == null && learned.cod_percent != null) { cod = Number(learned.cod_percent); used = true }
    if (learned.return) { next.return = { type: learned.return.type, value: learned.return.value ?? null }; used = true }
    if (used) from.push(`${learned.parcels} parcel${learned.parcels === 1 ? '' : 's'} on its invoices`)
  }
  return { card: next, cod, from, missing }
}
