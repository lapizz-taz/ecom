import { useQuery } from '@tanstack/react-query'
import { Coins } from 'lucide-react'
import { Link } from 'react-router'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatDate, formatDateTime, formatNumber } from '@/lib/format'
import { aiCreditsView, creditsNotInstalled } from '@/services/ai-credits'
import { LEDGER_KIND } from '@/services/credits'

/**
 * AI Messaging → Credits: how many AI replies the store has left, how many it used, and when bought credits run out.
 * One AI reply delivered to a customer is one credit; failed answers, repeated messages and test chats cost nothing.
 */
export default function AiCreditsPage() {
  const q = useQuery({ queryKey: ['ai-credits'], queryFn: aiCreditsView, retry: (n, e) => !creditsNotInstalled(e) && n < 2 })
  const head = (
    <div className="space-y-0.5">
      <h1 className="flex items-center gap-2 text-lg font-medium"><Coins className="size-5 shrink-0" /> Credits</h1>
      <p className="text-sm text-muted-foreground">One AI reply delivered to a customer is one credit. Failed answers, repeated messages and your own test chats cost nothing.</p>
    </div>
  )
  if (q.isLoading) return <div className="space-y-4">{head}<LoadingState /></div>
  if (q.error || !q.data) {
    return (
      <div className="space-y-4">{head}
        {creditsNotInstalled(q.error) ? <EmptyState icon={<Coins />} title="Credits are not installed yet" description="Run the latest SQL in Supabase (SQL 13), then reload this page." />
          : <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      </div>
    )
  }
  const v = q.data
  const most = Math.max(1, ...v.by_day.map((d) => d.replies))
  const soon = v.expiring[0]

  return (
    <div className="space-y-4">
      {head}
      {v.unlimited ? (
        <p className="rounded-lg border px-3 py-2 text-sm" data-testid="credits-state"><b className="font-medium">This store has unlimited AI replies.</b> Nothing is deducted and the agent never stops for lack of credits.</p>
      ) : !v.charging ? (
        <p className="rounded-lg border px-3 py-2 text-sm" data-testid="credits-state"><b className="font-medium">AI replies are not charged yet.</b> Every reply is free for now and no credits are needed. Fullfilio will tell you before charging starts.</p>
      ) : v.available <= 0 ? (
        <p className="flex flex-wrap items-center gap-3 rounded-lg border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm" data-testid="credits-state">
          <span className="min-w-0 flex-1"><b className="font-medium">No credits left.</b> The agent has stopped answering; new chats wait for your team in AI Management → Unreplied.</span>
          <Button asChild size="sm"><Link to="/admin/ai/billing">Buy credits</Link></Button>
        </p>
      ) : null}

      <StatGroup>
        <StatCard label="Credits left" value={v.unlimited ? 'Unlimited' : v.charging ? formatNumber(v.available) : 'Not needed'}
          hint={v.unlimited || !v.charging ? undefined : soon ? `${formatNumber(soon.amount)} run out on ${formatDate(soon.expires_at)}` : 'No expiry'}
          tone={v.charging && !v.unlimited && v.available <= 0 ? 'negative' : 'default'} />
        <StatCard label="AI replies today" value={formatNumber(v.replies.today)} />
        <StatCard label="In 7 days" value={formatNumber(v.replies.d7)} hint={v.charging && !v.unlimited ? `${formatNumber(v.used.d7)} credits used` : undefined} />
        <StatCard label="In 30 days" value={formatNumber(v.replies.d30)} hint={v.charging && !v.unlimited ? `${formatNumber(v.used.d30)} credits used` : undefined} />
        <StatCard label="Failed, not charged" value={formatNumber(v.replies.failed_d30)} hint="in 30 days" />
      </StatGroup>

      <section className="rounded-xl border p-4 sm:p-5">
        <h2 className="text-sm font-medium">AI replies per day</h2>
        <p className="text-xs text-muted-foreground">The last 14 days, replies that reached a customer.</p>
        {v.by_day.length === 0 ? <p className="py-6 text-sm text-muted-foreground">No AI replies in the last 14 days.</p> : (
          <ol className="mt-3 flex h-32 items-end gap-1" aria-label="AI replies per day">
            {v.by_day.map((d) => (
              <li key={d.day} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${formatDate(d.day)}: ${formatNumber(d.replies)} replies`}>
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">{d.replies}</span>
                <span className="w-full rounded-t-[3px] bg-primary/70" style={{ height: `${Math.max(4, Math.round((d.replies / most) * 88))}px` }} />
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">{d.day.slice(8)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {v.charging && !v.unlimited && v.expiring.length > 0 && (
        <section className="rounded-xl border p-4 sm:p-5">
          <h2 className="text-sm font-medium">When your credits run out</h2>
          <ul className="mt-2 grid gap-1 text-sm">
            {v.expiring.map((x) => <li key={x.expires_at} className="flex justify-between gap-3"><span>{formatNumber(x.amount)} credits</span><span className="text-muted-foreground">until {formatDate(x.expires_at)}</span></li>)}
          </ul>
        </section>
      )}

      <section className="rounded-xl border p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 flex-1 text-sm font-medium">Credits added and removed</h2>
          <Button asChild variant="outline" size="sm"><Link to="/admin/ai/billing">Plans and payments</Link></Button>
        </div>
        {v.ledger.length === 0 ? <p className="py-4 text-sm text-muted-foreground">Nothing yet. Each reply used is counted above; purchases, gifts and expiries are listed here.</p> : (
          <ul className="mt-2 divide-y text-sm" data-testid="credits-ledger">
            {v.ledger.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <Badge variant={LEDGER_KIND[l.kind]?.variant ?? 'neutral'}>{LEDGER_KIND[l.kind]?.label ?? l.kind}</Badge>
                <span className="min-w-0 flex-1 break-words">{l.reason ?? ''}</span>
                <span className="font-mono tabular-nums">{l.amount > 0 ? '+' : ''}{formatNumber(l.amount)}</span>
                <span className="w-full text-xs text-muted-foreground sm:w-auto">{formatDateTime(l.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
