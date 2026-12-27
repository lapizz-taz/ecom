import { AppError } from '@/lib/errors'
import { invokeFunction } from '@/lib/functions'
import { supabase } from '@/lib/supabase'

/**
 * A store's own courier charges (SQL 62, 24 Dec 2026): the price list Pathao gives this store, the charges read from
 * the courier's invoices, and putting the card on parcels already booked.
 */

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
  return?: { type: 'NONE' | 'SAME' | 'PERCENT' | 'FLAT'; value?: number; parcels: number } | null
}

/** The database answered that the function is not there (SQL 62 not run yet). */
const notInstalled = (e: unknown) => {
  const err = e as { code?: string; message?: string } | null
  return err?.code === 'PGRST202' || /Could not find the function|function [\w.]+\(.*\) does not exist/i.test(err?.message ?? '')
}

const NO_COURIER = '00000000-0000-0000-0000-000000000000'

/**
 * True once SQL 62 is on the database. Until then the charges cannot reach any parcel, so the form keeps only the COD %
 * box it had before. Asked with a courier that is never there: the function then refuses it, which proves it exists.
 */
export async function rateCardInstalled(): Promise<boolean> {
  const { error } = await supabase.rpc('courier_rates_learned' as never, { p_courier_id: NO_COURIER } as never)
  return !notInstalled(error)
}

/** What the courier charged this store on its invoices (the card read from them); null when there is nothing to read. */
export async function courierRatesLearned(courierId: string): Promise<LearnedRates | null> {
  const { data, error } = await supabase.rpc('courier_rates_learned' as never, { p_courier_id: courierId } as never)
  return error ? null : (data as unknown as LearnedRates)
}

/** Pathao's price list for this store (its plan after its discount, and the COD %), by the courier function. */
export async function courierPriceList(courierId: string, baseKg: number): Promise<CourierPriceList | null> {
  try {
    return await invokeFunction<CourierPriceList>('courier', { action: 'courier_rates', courier_id: courierId, base_kg: baseKg })
  } catch (e) {
    // An older courier function does not know the action yet: say so instead of "Pathao gave no prices".
    if (e instanceof AppError && e.code === 'VALIDATION' && /^Invalid (input|discriminator|option)/i.test(e.message)) {
      return { error: 'Reading prices from Pathao is not ready yet. Fill from the invoices, or type the charges.' } as CourierPriceList
    }
    return null
  }
}

/** Puts the card on this courier's parcels of the last 180 days that no invoice has charged yet. */
export async function applyCourierRates(courierId: string): Promise<{ updated: number; kept: number }> {
  const { data, error } = await supabase.rpc('courier_rates_apply' as never, { p_courier_id: courierId } as never)
  if (error) throw error
  return data as unknown as { updated: number; kept: number }
}
