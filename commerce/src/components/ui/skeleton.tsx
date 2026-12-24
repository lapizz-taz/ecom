import type * as React from 'react'
import { cn } from '@/lib/utils'

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="skeleton" className={cn('animate-pulse rounded-lg bg-foreground/[0.07] dark:bg-foreground/10', className)} {...props} />
}

export { Skeleton }
