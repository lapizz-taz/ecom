import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'
import type * as React from 'react'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] text-sm font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-150 ease-out outline-none active:not-disabled:scale-[0.98] focus-visible:ring-[3px] focus-visible:ring-ring/35 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // The primary action: the blue glow button (index.css, .btn-glow) in the app; flat in the
        // store's colour on a store and in the theme editor.
        default: 'btn-3d btn-3d-brand btn-glow bg-brand text-brand-foreground hover:bg-brand/95',
        brand: 'btn-3d btn-3d-brand btn-glow bg-brand text-brand-foreground hover:bg-brand/95',
        // The old black/ink key, kept for the rare place that wants a neutral primary.
        ink: 'btn-3d btn-3d-ink bg-primary text-primary-foreground hover:bg-primary/92',
        destructive: 'btn-3d btn-3d-danger bg-destructive text-white hover:bg-destructive/92 focus-visible:ring-destructive/25',
        outline: 'btn-3d btn-3d-paper border border-input bg-card text-foreground hover:border-foreground/15 hover:bg-accent/60',
        secondary: 'btn-3d btn-3d-paper bg-secondary text-secondary-foreground hover:bg-secondary/80 dark:hover:bg-accent',
        ghost: 'text-foreground/80 hover:bg-accent hover:text-accent-foreground',
        link: 'h-auto px-0 text-brand underline-offset-4 hover:underline has-[>svg]:px-0',
      },
      size: {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3 pointer-coarse:h-11',
        sm: 'h-8 gap-1.5 px-3 text-[13px] has-[>svg]:px-2.5 pointer-coarse:h-11',
        lg: 'h-11 px-6 text-[15px] has-[>svg]:px-4 pointer-coarse:h-12',
        icon: 'size-9 pointer-coarse:size-11',
        'icon-sm': 'size-8 hit-44',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'button'
  return <Comp data-slot="button" data-variant={variant ?? 'default'} data-size={size ?? 'default'} className={cn(buttonVariants({ variant, size, className }))} {...props} />
}

export { Button, buttonVariants }
