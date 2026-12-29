import { useQuery } from '@tanstack/react-query'
import { BarChart3, Bot, Megaphone } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { MessagingTabs } from '@/features/inbox/messaging-tabs'
import { PLATFORM, PlatformIcon } from '@/features/inbox/ui'
import { BarsChart } from '@/features/reports/charts'
import { type DateRange, rangeFor } from '@/lib/dates'
import { formatMoney, formatNumber } from '@/lib/format'
import { type ChatReportTotals, inboxOverview, inboxReport } from '@/services/inbox'

/** The range as times: from the first day's start to the end of the last day, on this device's clock. */
function bounds(r: DateRange) {
  const to = new Date(`${r.to}T00:00:00`)
  to.setDate(to.getDate() + 1)
  return { from: new Date(`${r.from}T00:00:00`).toISOString(), to: to.toISOString() }
}

/** 45 s, 4m 20s, 1h 05m, 2d 3h. */
export function duration(s: number | null | undefined): string {
  if (s == null) return '—'
  if (s < 60) return `${Math.round(s)}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, '0')}s`
  if (s < 86400) return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`
}

/** Change against the period before, in percent; none when there was nothing before. */
const change = (now: number | null | undefined, before: number | null | undefined) =>
  now == null || !before ? null : Math.round(((now - before) / before) * 100)
const share = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—')
const n = (v: number | null | undefined) => <span className="tabular-nums">{formatNumber(Number(v ?? 0))}</span>

/**
 * Chat reports for managers (inbox.manage): how fast chats are answered (first reply, by the team or the
 * assistant), how many were closed, what they sold, how much the assistant handled and which ads brought chats.
 */
export default function InboxReportsPage() {
  const [range, setRange] = useState<DateRange>(() => rangeFor('7d'))
  const [channel, setChannel] = useState<string>('all')
  const overview = useQuery({ queryKey: ['inbox-overview'], queryFn: inboxOverview, staleTime: 60_000 })
  const q = useQuery({
    queryKey: ['inbox-report', range, channel],
    queryFn: () => inboxReport({ ...bounds(range), channel: channel === 'all' ? null : channel }),
    refetchInterval: 120_000,
  })
  const r = q.data
  const t = r?.totals
  const p = r?.previous
  const channels = (overview.data?.channels ?? []).filter((c) => c.status !== 'DISCONNECTED')

  return (
    <div className="space-y-4">
      <MessagingTabs unread={overview.data?.counts.unread} comments={overview.data?.comments?.awaiting} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <h1 className="flex items-center gap-2 text-lg font-medium"><BarChart3 className="size-5 shrink-0" /> Chat reports</h1>
          <p className="text-xs text-muted-foreground">How fast chats are answered, what they sell and where they come from. Only managers see this page.</p>
        </div>
        <Select value={channel} onValueChange={setChannel}>
          <SelectTrigger size="sm" className="w-44" aria-label="Channel"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All channels</SelectItem>
            {channels.map((c) => <SelectItem key={c.id} value={c.id}>{PLATFORM[c.platform]?.label ?? c.platform} · {c.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <DateRangeFilter value={range} onChange={setRange} align="end" />
      </div>

      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : r && t && p && (
        <>
          <StatGroup>
            <StatCard label="Chats" value={formatNumber(t.chats)} delta={change(t.chats, p.chats)} hint={`${formatNumber(t.new_chats)} new`} />
            <StatCard label="First reply" value={duration(t.first_reply_median_s)} delta={change(t.first_reply_median_s, p.first_reply_median_s)} invertDelta
              hint="median, team or assistant" />
            <StatCard label="Answered in 15 min" value={share(t.within_15m, t.chats)} hint={`${formatNumber(t.within_1h)} within an hour`} />
            <StatCard label="Orders from chats" value={formatNumber(t.orders)} delta={change(t.orders, p.orders)} hint={formatMoney(t.sales)} />
            <StatCard label="Assistant answered" value={formatNumber(t.ai_answered)} hint={`${share(t.ai_first, t.replied)} of first replies`} />
            <StatCard label="Waiting now" value={formatNumber(r.waiting_now)} tone={r.waiting_now ? 'warning' : 'default'} to="/admin/inbox" hint="open chats with no reply" />
          </StatGroup>

          <Card>
            <CardHeader>
              <CardTitle>Chats per day</CardTitle>
              <CardDescription>Chats with a customer message, and the orders made from chats.</CardDescription>
            </CardHeader>
            <CardContent>
              <BarsChart data={r.days} xKey="day" dateAxis height={220}
                series={[{ key: 'chats', label: 'Chats', slot: 1 }, { key: 'orders', label: 'Orders', slot: 2 }]} />
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>By channel</CardTitle>
                <CardDescription>First reply is the median time to the first answer.</CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto px-0">
                {r.channels.length ? (
                  <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr className="border-b text-left [&>th]:px-4 [&>th]:py-2 [&>th]:font-normal">
                        <th>Channel</th><th className="text-right">Chats</th><th className="text-right">First reply</th>
                        <th className="text-right">In 1 hour</th><th className="text-right">Orders</th><th className="text-right">Sales</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.channels.map((c) => (
                        <tr key={c.channel_id} className="border-b last:border-0 [&>td]:px-4 [&>td]:py-2.5">
                          <td className="max-w-56"><span className="flex min-w-0 items-center gap-2"><PlatformIcon platform={c.platform} className="shrink-0" size={16} /><span className="truncate">{c.name}</span></span></td>
                          <td className="text-right">{n(c.chats)}</td>
                          <td className="text-right tabular-nums">{duration(c.first_reply_median_s)}</td>
                          <td className="text-right tabular-nums">{share(c.within_1h, c.chats)}</td>
                          <td className="text-right">{n(c.orders)}</td>
                          <td className="text-right tabular-nums">{formatMoney(c.sales)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <EmptyState title="No channels connected" description="Connect a Facebook Page, Instagram account or WhatsApp number in Channels." className="py-8" />}
              </CardContent>
            </Card>

            <AssistantCard t={t} />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>By team member</CardTitle>
              <CardDescription>Replies they sent, the chats they answered first and how fast.</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto px-0">
              {r.team.length ? (
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="border-b text-left [&>th]:px-4 [&>th]:py-2 [&>th]:font-normal">
                      <th>Team member</th><th className="text-right">Replies</th><th className="text-right">Chats</th>
                      <th className="text-right">First replies</th><th className="text-right">First reply</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.team.map((m) => (
                      <tr key={m.user_id} className="border-b last:border-0 [&>td]:px-4 [&>td]:py-2.5">
                        <td className="max-w-56 truncate">{m.name}</td>
                        <td className="text-right">{n(m.replies)}</td>
                        <td className="text-right">{n(m.chats)}</td>
                        <td className="text-right">{n(m.first_replies)}</td>
                        <td className="text-right tabular-nums">{duration(m.first_reply_median_s)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <EmptyState title="No replies from the team in this period" className="py-8" />}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Megaphone className="size-4 text-muted-foreground" /> Chats from ads</CardTitle>
              <CardDescription>
                {t.from_ads
                  ? `${formatNumber(t.from_ads)} ${t.from_ads === 1 ? 'chat' : 'chats'} started on an ad; ${formatNumber(t.ad_orders)} ${t.ad_orders === 1 ? 'became an order' : 'became orders'} (${formatMoney(t.ad_sales)}).`
                  : 'Chats that start on a click-to-message ad show here, with the orders they brought.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto px-0">
              {r.ads.length ? (
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="border-b text-left [&>th]:px-4 [&>th]:py-2 [&>th]:font-normal">
                      <th>Ad</th><th className="text-right">Chats</th><th className="text-right">Orders</th>
                      <th className="text-right">Chat to order</th><th className="text-right">Sales</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.ads.map((a) => (
                      <tr key={a.ad_id} className="border-b last:border-0 [&>td]:px-4 [&>td]:py-2.5">
                        <td className="max-w-72">
                          <span className="flex min-w-0 items-center gap-2.5">
                            {a.photo_url
                              ? <img src={a.photo_url} alt="" className="size-8 shrink-0 rounded object-cover" loading="lazy" referrerPolicy="no-referrer"
                                onError={(e) => { e.currentTarget.style.display = 'none' }} />
                              : null}
                            <span className="min-w-0">
                              <span className="block truncate">{a.title}</span>
                              <span className="block font-mono text-[11px] text-muted-foreground">Ad {a.ad_id}</span>
                            </span>
                          </span>
                        </td>
                        <td className="text-right">{n(a.chats)}</td>
                        <td className="text-right">{n(a.orders)}</td>
                        <td className="text-right tabular-nums">{share(a.orders, a.chats)}</td>
                        <td className="text-right tabular-nums">{formatMoney(a.sales)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <EmptyState icon={<Megaphone />} title="No chats from ads in this period" className="py-8" />}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}

/** What the assistant did: chats it answered, orders it took, chats it passed to the team. */
function AssistantCard({ t }: { t: ChatReportTotals }) {
  const rows: Array<[string, ReactNode]> = [
    ['Chats it answered', n(t.ai_answered)],
    ['First replies it gave', <span className="tabular-nums">{formatNumber(t.ai_first)} <span className="text-muted-foreground">of {formatNumber(t.replied)}</span></span>],
    ['Orders it took', n(t.ai_orders)],
    ['Sales from its orders', <span className="tabular-nums">{formatMoney(t.ai_sales)}</span>],
    ['Passed to the team', n(t.ai_handed_over)],
  ]
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Bot className="size-4 text-muted-foreground" /> The AI assistant</CardTitle>
        <CardDescription>Chats it could not answer are in AI assistant → Training.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-0 px-0">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between border-b px-4 py-2.5 text-sm last:border-0">
            <span className="text-muted-foreground">{label}</span>
            {value}
          </div>
        ))}
        <div className="px-4 pt-3">
          <Link to="/admin/inbox/assistant?tab=training" className="text-sm text-primary underline-offset-4 hover:underline">Questions it could not answer</Link>
        </div>
      </CardContent>
    </Card>
  )
}
