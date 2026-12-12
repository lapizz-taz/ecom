import { useQuery } from '@tanstack/react-query'
import { PackageX } from 'lucide-react'
import { Link } from 'react-router'
import { Spinner } from '@/components/common/states'
import { useRiderText } from '@/features/rider/i18n'
import { toUserMessage } from '@/lib/errors'
import { riderMyCash } from '@/services/own-delivery'

/** The cash the rider holds (collected less handed over), the returns to bring back, and earnings when the owner shows them. */
export default function RiderCash() {
  const { t, fill, money, digits, lang } = useRiderText()
  const q = useQuery({ queryKey: ['rider', 'cash'], queryFn: riderMyCash, refetchInterval: 30_000, networkMode: 'always' })
  if (q.isLoading) return <p className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground"><Spinner /> {t.loading}</p>
  if (!q.data) return <p className="px-6 py-20 text-center text-sm text-muted-foreground">{toUserMessage(q.error)}</p>
  const c = q.data
  const when = c.last_handover ? new Date(c.last_handover.at).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : null

  return (
    <div className="space-y-4 px-4 py-4">
      <section className="rounded-lg border bg-background p-5 text-center">
        <p className="text-sm text-muted-foreground">{t.cashWithYou}</p>
        <p className="mt-1 text-4xl font-medium tabular-nums">৳{money(c.cash_with_you)}</p>
        {c.last_handover && when && <p className="mt-2 text-xs text-muted-foreground">{fill(t.lastHandover, { amount: money(c.last_handover.received), when })}</p>}
      </section>

      <section className="grid grid-cols-2 divide-x rounded-lg border bg-background">
        <Figure label={t.collectedToday} value={`৳${money(c.collected_today)}`} />
        <Figure label={t.handedOverToday} value={`৳${money(c.handed_over_today)}`} />
      </section>

      {c.show_earnings && (
        <section className="grid grid-cols-2 divide-x rounded-lg border bg-background">
          <Figure label={t.earningsToday} value={`৳${money(c.earnings_today ?? 0)}`} />
          <Figure label={t.unpaidFees} value={`৳${money(c.unpaid_fees ?? 0)}`} />
        </section>
      )}

      <section className="rounded-lg border bg-background">
        <h2 className="border-b px-4 py-2 text-xs font-medium text-muted-foreground">{t.returnsWithYou} · {digits(c.returns.length)}</h2>
        {c.returns.length === 0 ? (
          <p className="flex items-center gap-2 px-4 py-4 text-sm text-muted-foreground"><PackageX className="size-4" /> {t.noReturns}</p>
        ) : (
          <ul className="divide-y">
            {c.returns.map((r) => (
              <li key={r.shipment_id}>
                <Link to={`/rider/parcel/${r.shipment_id}`} className="flex items-center justify-between gap-3 px-4 py-3 text-sm active:bg-muted">
                  <span className="min-w-0 truncate">{r.customer_name}</span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{r.order_number}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="px-1 text-sm text-muted-foreground">{t.handoverHint}</p>
    </div>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3 py-3 text-center">
      <p className="text-lg font-medium tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  )
}
