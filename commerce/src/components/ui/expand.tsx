import { type ReactNode, useState } from 'react'
import { cn } from '@/lib/utils'

/**
 * A part of the page that folds open and shut, the way "How Fullfilio Delivery works" does: the height grows on an
 * ease-out curve and what is inside comes in (each child one after another with `stagger`). Nothing moves with reduced
 * motion. What is inside is first drawn when it first opens (so nothing loads before that) and stays drawn after,
 * so it can fold shut smoothly and keeps what was typed in it. Inert while shut, so the keyboard skips it.
 */
export function Expand({ open, children, className, id, stagger = false }: {
  open: boolean
  children: ReactNode
  /** Classes for the inner block (padding, spacing, a grid). */
  className?: string
  id?: string
  /** Bring each direct child in one after another instead of the block as one. */
  stagger?: boolean
}) {
  const [seen, setSeen] = useState(open)
  if (open && !seen) setSeen(true)
  return (
    <div id={id} inert={!open} data-open={open || undefined}
      className={cn('grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none',
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}>
      <div className="min-h-0 overflow-hidden">
        {(open || seen) && <div className={cn(open && (stagger ? 'expand-stagger' : 'expand-in'), className)}>{children}</div>}
      </div>
    </div>
  )
}
