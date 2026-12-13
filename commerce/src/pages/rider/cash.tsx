import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Info, PackageX, RotateCcw } from 'lucide-react'
import { Link } from 'react-router'
import { Spinner } from '@/components/common/states'
import { useRiderText } from '@/features/rider/i18n'
import { toUserMessage } from '@/lib/errors'
import { riderMyCash } from '@/services/own-delivery'

/** The cash the rider holds (collected less handed over), the returns to bring back, and earnings when the owner shows them. */
export default function RiderCash() {
  const { t, fill, money, digits, lang } = useRiderText()
  const q = useQuery({ queryKey: ['rider', 'cash'], queryFn: riderMyCash, refetchInterval: 30_000, networkMode: 'always' })
  if (q.isLoading) return <p className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground"><Spinner /> {t.loading}</p>
  if (!q.data) return <p className="px-6 py-24 text-center text-[13px] text-muted-foreground">{toUserMessage(q.error)}</p>
  const c = q.data
  const when = c.last_handover ? new Date(c.last_handover.at).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : null

  return (
    <div className="space-y-4 px-4 py-4">
      <section className="rounded-xl border bg-card p-4">
        <p className="text-[13px] text-muted-foreground">{t.cashWithYou}</p>
        <p className="mt-1 text-[40px] leading-none font-medium tabular-nums">৳{money(c.cash_with_you)}</p>
        {c.last_handover && when && <p className="mt-2 text-[13px] text-muted-foreground">{fill(t.lastHandover, { amount: money(c.last_handover.received), when })}</p>}
        <div className="mt-4 grid grid-cols-2 divide-x border-t pt-3">
          <Figure label={t.collectedToday} value={`৳${money(c.collected_today)}`} />
          <Figure label={t.handedOverToday} value={`৳${money(c.handed_over_today)}`} />
        </div>
      </section>

      {c.show_earnings && (
        <section className="grid grid-cols-2 divide-x rounded-xl border bg-card">
          <Plain label={t.earningsToday} value={`৳${money(c.earnings_today ?? 0)}`} />
          <Plain label={t.unpaidFees} value={`৳${money(c.unpaid_fees ?? 0)}`} />
        </section>
      )}

      <section className="rounded-xl border bg-card">
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h2 className="flex items-center gap-2 text-[15px] font-medium"><RotateCcw className="size-4 text-muted-foreground" /> {t.returnsWithYou}</h2>
          <span className="flex min-w-7 items-center justify-center rounded-md bg-muted px-2 py-0.5 font-mono text-xs tabular-nums">{digits(c.returns.length)}</span>
        </div>
        {c.returns.length === 0 ? (
          <p className="flex items-center gap-2 px-4 pb-4 text-[13px] text-muted-foreground"><PackageX className="size-4" /> {t.noReturns}</p>
        ) : (
          <ul className="divide-y">
            {c.returns.map((r) => (
              <li key={r.shipment_id}>
                <Link to={`/rider/parcel/${r.shipment_id}`} className="flex items-center gap-3 px-4 py-3.5 active:bg-muted/60">
                  <span className="min-w-0 flex-1"><span className="block truncate text-[15px]">{r.customer_name}</span><span className="font-mono text-xs text-muted-foreground">{r.order_number} · {r.tracking_code}</span></span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex gap-3 rounded-xl bg-muted/70 p-4">
        <Info className="mt-0.5 size-[18px] shrink-0 text-muted-foreground" />
        <div>
          <p className="text-[13px] font-medium">{t.handoverTitle}</p>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{t.handoverHint}</p>
        </div>
      </section>
    </div>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="pr-3 [&+&]:pl-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-[17px] font-medium tabular-nums">{value}</p>
    </div>
  )
}

function Plain({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-[17px] font-medium tabular-nums">{value}</p>
    </div>
  )
}
