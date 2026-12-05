import { useEffect, useRef } from 'react'
import { placeFromAddress } from '../../supabase/functions/_shared/bd-places.ts'
import { useDebounce } from '@/hooks/use-debounce'
import { matchDistrict } from '@/lib/order-paste'

/**
 * Fills the District box from the address while nobody has chosen one (5 Dec 2026): the district written in it, or
 * the one its upazila, union or city area is in ("Ashulia …" → Dhaka). A district chosen by hand, or filled in from a
 * saved customer, a checkout or Smart paste, is kept. Returns true while the district shown is the one found.
 */
export function useDistrictFromAddress(address: string, district: string, districts: readonly string[], setDistrict: (district: string) => void): boolean {
  const found = useRef('')
  const set = useRef(setDistrict)
  set.current = setDistrict
  const text = useDebounce(address, 250)
  useEffect(() => {
    if (!districts.length || (district && district !== found.current)) return
    const next = matchDistrict(placeFromAddress(text)?.district, districts)
    found.current = next
    if (next !== district) set.current(next)
  }, [text, district, districts])
  return !!district && district === found.current
}
