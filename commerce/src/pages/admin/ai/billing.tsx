import { useQuery } from '@tanstack/react-query'
import { Check, Receipt } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PaymentResultBanner } from '@/features/billing/billing-payments'
import { PayDialog } from '@/features/billing/credits-section'
import { useUrlState } from '@/hooks/use-url-state'
import { formatDate, formatMoney, formatNumber } from '@/lib/format'
import { type AiPackage, aiCreditsView, creditsNotInstalled } from '@/services/ai-credits'
import { payInvoice, startRecharge } from '@/services/credits'

const INVOICE: Record<string, { label: string; variant: 'success' | 'warning' | 'neutral' }> = {
  PAID: { label: 'Paid', variant: 'success' }, OPEN: { label: 'Not paid', variant: 'warning' }, PARTIAL: { label: 'Part paid', variant: 'warning' },
}

/**
 * AI Messaging → Billing: the AI reply plans (credit packages Fullfilio sets), buying one with the store's usual
 * payment methods, and what was bought before.
 */
export default function AiBillingPage() {
  const [state, update] = useUrlState({ payment: '', invoice: '' })
  const q = useQuery({ queryKey: ['ai-credits'], queryFn: aiCreditsView, retry: (n, e) => !creditsNotInstalled(e) && n < 2 })
  const [buying, setBuying] = useState<AiPackage | null>(null)
  const head = (
    <div className="space-y-0.5">
      <h1 className="flex items-center gap-2 text-lg font-medium"><Receipt className="size-5 shrink-0" /> Billing</h1>
      <p className="text-sm text-muted-foreground">Plans for AI replies. One credit is one AI reply delivered to a customer.</p>
    </div>
  )
  if (q.isLoading) return <div className="space-y-4">{head}<LoadingState /></div>
  if (q.error || !q.data) {
    return (
      <div className="space-y-4">{head}
        {creditsNotInstalled(q.error) ? <EmptyState icon={<Receipt />} title="Billing is not installed yet" description="Run the latest SQL in Supabase (SQL 13), then reload this page." />
          : <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      </div>
    )
  }
  const v = q.data
  const canBuy = v.can_pay && v.gateways.length > 0

  return (
    <div className="space-y-4">
      {head}
      {state.payment && <PaymentResultBanner outcome={state.payment} invoiceId={state.invoice} onDismiss={() => update({ payment: '', invoice: '' })} />}
      {v.unlimited ? (
        <p className="rounded-lg border px-3 py-2 text-sm" data-testid="billing-state"><b className="font-medium">This store has unlimited AI replies.</b> There is nothing to buy.</p>
      ) : !v.charging ? (
        <p className="rounded-lg border px-3 py-2 text-sm" data-testid="billing-state"><b className="font-medium">AI replies are free for now.</b> These are the plans that will apply once Fullfilio starts charging; you do not need one yet.</p>
      ) : (
        <p className="rounded-lg border px-3 py-2 text-sm" data-testid="billing-state">You have <b className="font-medium">{formatNumber(v.available)} credits</b> left.
          {v.expiring[0] ? ` ${formatNumber(v.expiring[0].amount)} of them run out on ${formatDate(v.expiring[0].expires_at)}.` : ''}</p>
      )}

      <div className="grid gap-3 sm:grid-cols-2" data-testid="ai-plans">
        {v.packages.map((p) => (
          <section key={p.id} className="flex flex-col gap-3 rounded-xl border p-4 sm:p-5">
            <div>
              <h2 className="text-sm font-medium">{p.name.replace(/^AI Messaging\s+/i, '')}</h2>
              <p className="mt-1 font-mono text-2xl tabular-nums">{formatMoney(p.price)}<span className="font-sans text-sm text-muted-foreground"> {p.valid_days === 30 ? '/ month' : p.valid_days ? `/ ${p.valid_days} days` : ''}</span></p>
            </div>
            <ul className="grid gap-1.5 text-sm">
              <li className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> {formatNumber(p.credits)} credits</li>
              <li className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> {formatNumber(p.credits)} AI replies</li>
              {p.valid_days && <li className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> Valid for {p.valid_days} days from the day you buy</li>}
            </ul>
            <Button className="mt-auto" variant={v.charging && !v.unlimited ? 'default' : 'outline'} disabled={!canBuy || v.unlimited} onClick={() => setBuying(p)}
              title={!v.can_pay ? 'Only the owner or staff who manage settings can buy' : !v.gateways.length ? 'No payment method is available yet' : undefined}>
              Buy {p.name.replace(/^AI Messaging\s+/i, '')}
            </Button>
          </section>
        ))}
        {v.packages.length === 0 && <p className="text-sm text-muted-foreground">No plans are on sale right now.</p>}
      </div>
      {!v.can_pay && <p className="text-xs text-muted-foreground">Only the owner or staff who manage settings can buy a plan.</p>}

      <section className="rounded-xl border p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 flex-1 text-sm font-medium">What you bought</h2>
          <Button asChild variant="ghost" size="sm"><Link to="/admin/settings/billing">All payments</Link></Button>
        </div>
        {v.purchases.length === 0 ? <p className="py-4 text-sm text-muted-foreground">No AI reply plan bought yet.</p> : (
          <ul className="mt-2 divide-y text-sm" data-testid="ai-purchases">
            {v.purchases.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="font-mono text-xs text-muted-foreground">{i.number}</span>
                <span className="min-w-0 flex-1 break-words">{i.label ?? 'AI replies'}{i.credits ? ` · ${formatNumber(i.credits)} credits` : ''}</span>
                <Badge variant={INVOICE[i.status]?.variant ?? 'neutral'}>{INVOICE[i.status]?.label ?? i.status}</Badge>
                <span className="font-mono tabular-nums">{formatMoney(i.total)}</span>
                <span className="w-full text-xs text-muted-foreground sm:w-auto">{formatDate(i.paid_at ?? i.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {buying && (
        <PayDialog title={`Buy ${buying.name}`} amount={buying.price} gateways={v.gateways} onClose={() => setBuying(null)}
          start={async (gateway) => {
            const invoice = await startRecharge(buying.id)
            await payInvoice(invoice.id, gateway)
          }} />
      )}
    </div>
  )
}
