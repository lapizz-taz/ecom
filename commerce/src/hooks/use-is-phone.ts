import { useEffect, useState } from 'react'

const QUERY = '(max-width: 639px)'

/** True on a phone-sized screen (below the sm breakpoint), and it follows the window when it is resized. */
export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(QUERY).matches)
  useEffect(() => {
    const mq = window.matchMedia(QUERY)
    const on = () => setPhone(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return phone
}
