import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDate, formatMoney, formatNumber } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { buyAiAddon, type MyProducts } from '@/services/billing'
import { InvoicePay } from './plan-summary'
import { useMyProducts } from './use-products'

type Payable = { id: string; number: string; total: number; amount_paid: number }

/** What AI Messaging does, in the order a shop owner cares about. */
const AI_DOES = [
  'Answers on Messenger, Instagram and WhatsApp, in Bangla, Banglish or English',
  'Shows your products with photos and prices',
  'Takes the order in the chat and tracks parcels',
  'Hands the chat to your team when it cannot help',
]

/**
 * AI Messaging is its own product (SQL 69): an Order Management business adds it to its plan. Shown where the AI pages
 * would be, and on Billing. Buying raises an invoice for the rest of this period; nothing changes until it is paid.
 */
export function AiAddonOffer({ compact = false }: { compact?: boolean }) {
  const { data } = useMyProducts()
  const qc = useQueryClient()
  const [paying, setPaying] = useState<Payable | null>(null)
  const buy = useMutation({
    mutationFn: buyAiAddon,
    onSuccess: (inv) => { setPaying(inv); void qc.invalidateQueries({ queryKey: ['my-products'] }); void qc.invalidateQueries({ queryKey: ['my-plan'] }) },
    onError: (e) => toast.error(e),
  })
  if (!data) return null
  if (data.ai.source === 'OFF') {
    return <p className="rounded-md bg-muted px-3 py-2 text-[13px]">AI Messaging is switched off for your business. Ask Fullfilio to switch it on.</p>
  }
  const offers = data.offers.addons
  const pending = data.pending
  return (
    <div className={cn('grid w-full gap-3 text-left', compact ? '' : 'max-w-[560px]')} data-testid="ai-addon-offer">
      {!compact && (
        <ul className="grid gap-1.5 text-[13px] text-muted-foreground">
          {AI_DOES.map((line) => (
            <li key={line} className="flex items-start gap-2"><Check className="mt-0.5 size-3.5 shrink-0 text-brand" strokeWidth={2.5} />{line}</li>
          ))}
        </ul>
      )}
      {pending ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-[13px]">
          <span>{pending.name}: invoice {pending.number} is waiting for payment.</span>
          {data.can_pay && <Button size="sm" className="h-8" onClick={() => setPaying({ id: pending.invoice_id, number: pending.number, total: pending.total, amount_paid: pending.amount_paid })}>
            Pay {formatMoney(pending.total - pending.amount_paid)}
          </Button>}
        </div>
      ) : null}
      {offers.length === 0 ? (
        <p className="rounded-md bg-muted px-3 py-2 text-[13px]">Ask Fullfilio to add AI Messaging to your plan.</p>
      ) : (
        <div className={cn('grid gap-2', offers.length > 1 && 'sm:grid-cols-2')}>
          {offers.map((o) => (
            <div key={o.code} className="flex flex-col gap-2 rounded-xl border bg-card p-3.5">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-sm font-medium">{o.name}</p>
                <p className="text-sm font-medium tabular-nums">{formatMoney(o.price)}<span className="text-xs font-normal text-muted-foreground"> / month</span></p>
              </div>
              {o.replies != null && <p className="text-xs text-muted-foreground">{formatNumber(o.replies)} AI replies a month, added to {data.plan?.name ?? 'your plan'}</p>}
              {data.can_pay ? (
                <Button size="sm" variant={offers.length > 1 && o === offers[0] ? 'outline' : 'default'} className="mt-auto h-8" disabled={buy.isPending || !!pending}
                  onClick={() => buy.mutate(o.code)}>Add to my plan</Button>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {offers.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {data.can_pay ? 'You pay for the days left in this period now; after that it renews with your plan.' : 'The owner or a manager who handles billing adds it.'}
        </p>
      )}
      {paying && <InvoicePay invoice={paying} onClose={() => setPaying(null)} />}
    </div>
  )
}

const SOURCE: Record<MyProducts['ai']['source'], string> = {
  PLAN: 'Included in your plan',
  ADDON: 'Added to your plan',
  KEPT: 'Kept from before AI Messaging became its own plan',
  OFF: 'Switched off by Fullfilio',
  NONE: 'Not on your plan',
}

/** Billing → Overview: how this business has AI Messaging, or the offer to add it. */
export function AiMessagingCard() {
  const { data } = useMyProducts()
  if (!data) return null
  const ai = data.ai
  return (
    <Card data-testid="ai-messaging-card">
      <CardHeader className="pb-3"><CardTitle className="text-sm font-normal text-muted-foreground">AI Messaging</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {ai.allowed ? (
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="font-medium">{ai.addon?.name ?? (data.product === 'AI' ? data.plan?.name : 'AI Messaging')}</p>
            {ai.addon && <p className="tabular-nums">{formatMoney(ai.addon.price)}<span className="text-muted-foreground"> a month</span></p>}
            <p className="w-full text-[13px] text-muted-foreground">
              {SOURCE[ai.source]}{ai.addon ? `, since ${formatDate(ai.addon.started_at)}` : ''}{ai.replies != null ? ` · ${formatNumber(ai.replies)} AI replies a month` : ''}
            </p>
            <Button asChild size="sm" variant="outline" className="mt-1 h-8"><Link to="/admin/ai">Open AI Messaging</Link></Button>
          </div>
        ) : (
          <>
            <p className="text-[13px] text-muted-foreground">Your plan has the inbox for Messenger, Instagram and WhatsApp. AI Messaging adds an AI that answers your customers there.</p>
            <AiAddonOffer compact />
          </>
        )}
      </CardContent>
    </Card>
  )
}
