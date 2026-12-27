import { useEffect, useState } from 'react'

/** True once `on` has held for `ms`; false at once when it stops (a loading picture that never flashes for a quick load). */
export function useDelayed(on: boolean, ms: number) {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!on) { setLate(false); return }
    const t = setTimeout(() => setLate(true), ms)
    return () => clearTimeout(t)
  }, [on, ms])
  return on && late
}
