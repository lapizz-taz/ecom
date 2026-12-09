import { useQuery } from '@tanstack/react-query'
import { ChartNoAxesCombined } from 'lucide-react'
import { useState } from 'react'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { PageHead, Panel, rate, Waiting } from '@/features/ai-messaging/parts'
import { PLATFORM, PlatformIcon } from '@/features/inbox/ui'
import { type DateRange, rangeFor } from '@/lib/dates'
import { formatMoney, formatNumber } from '@/lib/format'
import { duration } from '@/pages/admin/inbox-reports'
import { aiDashboard } from '@/services/ai-messaging'
import type { InboxPlatform } from '@/services/inbox'

/** One step of the funnel: its count, and how many of the step before reached it. */
function Step({ label, value, of, hint }: { label: string; value: number; of?: number; hint?: string }) {
  const width = of && of > 0 ? Math.max(4, Math.round((value / of) * 100)) : 100
  return (
    <li className="grid gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="min-w-0 flex-1 text-sm">{label}</span>
        {of !== undefined && <span className="text-xs text-muted-foreground">{rate(value, of)} of the step before</span>}
        <span className="font-mono text-lg tabular-nums">{formatNumber(value)}</span>
      </div>
      <div className="h-2 rounded-[3px] bg-muted"><div className="h-2 rounded-[3px] bg-primary/70" style={{ width: `${Math.min(100, width)}%` }} /></div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </li>
  )
}

/**
 * AI Messaging → Performance: the sales funnel of the store's chats in a period. New chats, the ones that got an
 * answer, the leads among them and the orders, with each channel beside it.
 */
export default function AiPerformancePage() {
  const [range, setRange] = useState<DateRange>(() => rangeFor('30d'))
  const q = useQuery({ queryKey: ['ai-dashboard', range.from, range.to], queryFn: () => aiDashboard(range) })
  const d = q.data
  const r = d?.report
  return (
    <div className="space-y-4">
      <PageHead icon={<ChartNoAxesCombined />} title="Performance" description="From a customer's first message to an order: how many chats move on at each step.">
        <DateRangeFilter value={range} onChange={setRange} align="end" />
      </PageHead>
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<ChartNoAxesCombined />} /> : (
        <>
          <StatGroup>
            <StatCard label="New chats" value={formatNumber(d.orders.new_chats)} />
            <StatCard label="Leads" value={formatNumber(d.leads.total)} hint={`${rate(d.leads.total, d.orders.new_chats)} of new chats`} />
            <StatCard label="Orders" value={formatNumber(d.orders.total)} hint={formatMoney(d.orders.value)} />
            <StatCard label="Chat to order" value={rate(d.orders.converted, d.orders.new_chats)} />
            <StatCard label="Lead to order" value={rate(d.leads.won, d.leads.total)} />
            <StatCard label="First reply" value={r ? duration(r.totals.first_reply_median_s) : '—'} hint="median" />
          </StatGroup>
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Sales funnel" hint="Counted for chats and leads that started in this period.">
              <ol className="grid gap-4" data-testid="ai-funnel">
                <Step label="Customers who wrote" value={d.messages.chats} hint="Chats with a customer message in the period" />
                <Step label="Answered" value={d.messages.ai_handled + d.messages.human_handled} of={d.messages.chats}
                  hint={`${formatNumber(d.messages.ai_handled)} by the AI alone, ${formatNumber(d.messages.human_handled)} with your team`} />
                <Step label="Leads" value={d.leads.total} of={d.messages.chats} hint="Gave a mobile number, or an order was made" />
                <Step label="Orders" value={d.leads.won} of={d.leads.total} hint="Leads that have an order" />
              </ol>
            </Panel>
            <Panel title="By channel" hint="Leads and chat orders in the period.">
              <ul className="divide-y text-sm">
                {(['FACEBOOK', 'INSTAGRAM', 'WHATSAPP', 'WEB'] as InboxPlatform[]).map((p) => {
                  const leads = d.leads.by_platform[p] ?? 0, orders = d.orders.by_platform[p] ?? 0
                  const channel = r?.channels.filter((c) => c.platform === p) ?? []
                  const chats = channel.reduce((n, c) => n + c.chats, 0)
                  if (!leads && !orders && !chats) return null
                  return (
                    <li key={p} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                      <span className="flex min-w-0 flex-1 items-center gap-2"><PlatformIcon platform={p} className="size-5" /> {PLATFORM[p].label}</span>
                      {r && <span className="text-muted-foreground"><span className="font-mono tabular-nums text-foreground">{formatNumber(chats)}</span> chats</span>}
                      <span className="text-muted-foreground"><span className="font-mono tabular-nums text-foreground">{formatNumber(leads)}</span> leads</span>
                      <span className="text-muted-foreground"><span className="font-mono tabular-nums text-foreground">{formatNumber(orders)}</span> orders</span>
                    </li>
                  )
                })}
              </ul>
              {d.leads.total === 0 && d.orders.total === 0 && <p className="py-4 text-sm text-muted-foreground">No leads or chat orders in this period.</p>}
            </Panel>
          </div>
          <Panel title="The AI sales agent" hint="Its answers in the period.">
            <StatGroup>
              <StatCard label="Answers" value={formatNumber(d.ai.answers)} hint={`in ${formatNumber(d.ai.chats)} chats`} />
              <StatCard label="Handed to your team" value={formatNumber(d.ai.handed_over)} hint={rate(d.ai.handed_over, d.ai.answers + d.ai.handed_over)} />
              <StatCard label="Failed" value={formatNumber(d.ai.failed)} hint="not charged" />
              <StatCard label="Orders it took" value={formatNumber(d.orders.by_ai)} hint={formatMoney(d.orders.ai_value)} />
              <StatCard label="Share of chat orders" value={rate(d.orders.by_ai, d.orders.total, 0)} />
            </StatGroup>
          </Panel>
        </>
      )}
    </div>
  )
}
