import { useEffect, useState } from 'react'

/**
 * An order's district, or for one without a district the one its address names ("Dhaka · from the address"), in
 * place of the old "District needed" warning: nobody has to choose one, couriers are booked from the address
 * (5 Dec 2026). The place list loads only when an order has no district.
 */
export function AddressDistrict({ district, address, area, prefix = '' }: { district?: string | null; address?: string | null; area?: string | null; prefix?: string }) {
  const [found, setFound] = useState<string | null | undefined>(undefined)
  const text = [address, area].filter(Boolean).join(', ')
  useEffect(() => {
    if (district || !text) return
    let live = true
    void import('../../../supabase/functions/_shared/bd-places.ts').then((m) => { if (live) setFound(m.placeFromAddress(text)?.district ?? null) })
    return () => { live = false }
  }, [district, text])
  if (district) return <>{prefix}{district}</>
  if (!found) return null
  return <span title="Not chosen on the order; found from the address">{prefix}{found} <span className="opacity-70">· from the address</span></span>
}
