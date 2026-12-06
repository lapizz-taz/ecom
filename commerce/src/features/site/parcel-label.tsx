import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// The website's courier-label tag (the parcel label picture was removed from every page on 6 Dec 2026).

/** The website's signature: a courier-label tag, a mono code with a small barcode stub. */
export function LabelTag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-6 items-center gap-2 rounded-[6px] border border-(--s-line-strong) bg-(--s-card) pr-2 pl-1.5 font-mono text-[12px] font-medium text-(--s-fg2)', className)}>
      <span className="h-3 w-[18px] opacity-70" style={{ background: 'repeating-linear-gradient(90deg, currentColor 0 1px, transparent 1px 3px, currentColor 3px 5px, transparent 5px 6px, currentColor 6px 7px, transparent 7px 9px)' }} />
      {children}
    </span>
  )
}
