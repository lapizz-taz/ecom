import type { ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useIsPhone } from '@/hooks/use-is-phone'
import { cn } from '@/lib/utils'

/**
 * A small panel opened from a button in the chat: a popover beside the button on a computer, a sheet that slides up
 * from the bottom on a phone (24 Dec 2026, the owner: the inbox is hard to use on a phone). The chat stays in view
 * behind it, the thumb reaches every row, and it slides back down when closed or swiped away.
 */
export function PhonePanel({ trigger, open, onOpenChange, title, children, className, align = 'start' }: {
  trigger: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: ReactNode
  className?: string
  align?: 'start' | 'center' | 'end'
}) {
  const phone = useIsPhone()
  if (!phone) {
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent className={cn('w-80 p-2', className)} align={align}>{children}</PopoverContent>
      </Popover>
    )
  }
  return (
    <>
      <span onClick={() => onOpenChange(true)} className="contents">{trigger}</span>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="max-h-[85dvh] gap-0 rounded-t-2xl px-3 pt-2 pb-[max(env(safe-area-inset-bottom),12px)] data-[state=closed]:duration-200 data-[state=open]:duration-300">
          <span aria-hidden className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30" />
          <SheetTitle className="mb-2 px-1 text-sm">{title}</SheetTitle>
          <SheetDescription className="sr-only">{title}</SheetDescription>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        </SheetContent>
      </Sheet>
    </>
  )
}
