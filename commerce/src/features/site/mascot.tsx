import { useId } from 'react'
import { cn } from '@/lib/utils'

/**
 * Fullfilio's own mascot (14 Dec 2026): a soft blue parcel with its tape across the top, two dot eyes and a small smile, that
 * bobs gently (still with reduced motion; `.mascot-bob` in index.css). Drawn here, not taken from any template.
 */
export function Mascot({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 160 160" className={cn('mascot-bob', className)} role="img" aria-label="Fullfilio's parcel">
      <defs>
        <radialGradient id={`${id}b`} cx="35%" cy="28%" r="85%">
          <stop offset="0" stopColor="#8fd0ff" />
          <stop offset="0.45" stopColor="#3f8cff" />
          <stop offset="1" stopColor="#1d3fe0" />
        </radialGradient>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity=".55" />
          <stop offset="1" stopColor="#ffffff" stopOpacity=".2" />
        </linearGradient>
        <radialGradient id={`${id}s`} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#1d3fe0" stopOpacity=".28" />
          <stop offset="1" stopColor="#1d3fe0" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="80" cy="146" rx="46" ry="7" fill={`url(#${id}s)`} />
      <g className="mascot-body">
        {/* The parcel: a soft rounded box, slightly squashed. */}
        <path d="M34 52c0-14 9-22 23-22h46c14 0 23 8 23 22v52c0 17-10 28-27 28H61c-17 0-27-11-27-28V52Z" fill={`url(#${id}b)`} />
        {/* Its tape, across the top and down the front. */}
        <path d="M70 30h20v30c0 4-3 7-7 7h-6c-4 0-7-3-7-7V30Z" fill={`url(#${id}t)`} />
        <path d="M44 44c3-6 8-9 15-9" stroke="#fff" strokeOpacity=".55" strokeWidth="5" strokeLinecap="round" fill="none" />
        {/* The face. */}
        <ellipse cx="66" cy="88" rx="4.2" ry="5.6" fill="#0b1440" />
        <ellipse cx="94" cy="88" rx="4.2" ry="5.6" fill="#0b1440" />
        <path d="M72 101c4 4 12 4 16 0" stroke="#0b1440" strokeWidth="3.2" strokeLinecap="round" fill="none" />
        <ellipse cx="56" cy="99" rx="6" ry="3.5" fill="#ff9fc4" fillOpacity=".45" />
        <ellipse cx="104" cy="99" rx="6" ry="3.5" fill="#ff9fc4" fillOpacity=".45" />
      </g>
    </svg>
  )
}

/** A light outline cloud for the hero's sky. */
export function Cloud({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 90" className={className} aria-hidden fill="none">
      <path d="M44 78h118c16 0 28-11 28-25s-12-25-27-25c-3 0-5 0-8 1C150 15 136 6 120 6c-19 0-34 12-38 28-3-1-6-2-10-2-14 0-25 10-26 23C32 56 22 65 22 72c0 4 9 6 22 6Z"
        stroke="#fff" strokeOpacity=".85" strokeWidth="2" fill="#fff" fillOpacity=".14" />
    </svg>
  )
}
