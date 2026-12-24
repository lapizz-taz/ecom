import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useMemo } from 'react'
import { LoadingState } from '@/components/common/states'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useIsPhone } from '@/hooks/use-is-phone'
import { inboxThread } from '@/services/inbox'

const NewOrderPage = lazy(() => import('@/pages/admin/order-new'))

/**
 * "Open Order Draft": the New Order form over the chat, filled from the
 * conversation (name, number, address, and Smart paste over what the customer
 * wrote). Creating the order links it to the chat.
 */
export function OrderDraftDialog({ conversationId, open, onOpenChange }: { conversationId: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient()
  const thread = useQuery({ queryKey: ['inbox-thread', conversationId], queryFn: () => inboxThread(conversationId), enabled: open })
  const c = thread.data?.conversation
  const text = useMemo(() => (thread.data?.messages ?? []).filter((m) => m.direction === 'IN' && m.body).slice(-8).map((m) => m.body).join('\n'), [thread.data])
  const phone = useIsPhone()
  const form = open && c ? (
          <Suspense fallback={<LoadingState />}>
            <NewOrderPage key={c.id} draft={{
              conversation: c.id, name: c.customer_name ?? undefined, phone: c.customer_phone ?? undefined, address: c.customer_address ?? undefined, text,
            }} onCreated={() => {
              onOpenChange(false)
              void qc.invalidateQueries({ queryKey: ['inbox-thread', conversationId] })
              void qc.invalidateQueries({ queryKey: ['inbox-list'] })
            }} />
          </Suspense>
        ) : <LoadingState />
  // On a phone the form slides up over the lower part of the chat instead of filling the screen (24 Dec 2026, the
  // owner: "when taking an order it should not open full screen"); swipe it down or tap above it to go back.
  if (phone) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="h-[92dvh] gap-0 rounded-t-2xl p-0 data-[state=closed]:duration-200 data-[state=open]:duration-300">
          <span aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30" />
          <div className="px-4 pt-2 pb-1">
            <SheetTitle className="text-base">New order from this chat</SheetTitle>
            <SheetDescription className="text-xs">Filled from the chat. Check it and create; the order is linked to this chat.</SheetDescription>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[max(env(safe-area-inset-bottom),12px)]">{form}</div>
        </SheetContent>
      </Sheet>
    )
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[94dvh] max-h-[94dvh] max-w-[min(1200px,96vw)] rounded-2xl">
        <DialogHeader>
          <DialogTitle>Chat order draft</DialogTitle>
          <DialogDescription>Review the prefilled New Order form before submitting. The order is linked to this chat.</DialogDescription>
        </DialogHeader>
        {form}
      </DialogContent>
    </Dialog>
  )
}
