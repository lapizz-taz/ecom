import { useQuery } from '@tanstack/react-query'
import { MessagesSquare } from 'lucide-react'
import { type Column, DataTable } from '@/components/common/data-table'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { Pagination } from '@/components/common/pagination'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { chatLink, Choice, PageHead, Waiting } from '@/features/ai-messaging/parts'
import { PlatformIcon } from '@/features/inbox/ui'
import { useUrlState } from '@/hooks/use-url-state'
import { rangeFor } from '@/lib/dates'
import { formatMoney, formatNumber, timeAgo } from '@/lib/format'
import { aiMetaAds, aiMetaConversations, bounds, type Handled, LEAD_STATUS, type MetaConversation } from '@/services/ai-messaging'

const HANDLED: Record<Handled, { label: string; variant: 'info' | 'violet' | 'success' | 'warning' }> = {
  AI: { label: 'AI', variant: 'violet' }, HUMAN: { label: 'Team', variant: 'info' }, BOTH: { label: 'AI and team', variant: 'success' }, NONE: { label: 'Not answered', variant: 'warning' },
}
const SOURCE = { AD: 'Ad', POST: 'Post or comment', DIRECT: 'Direct' } as const
const SIZE = 50

/** AI Messaging → Meta Conversation: every Messenger and Instagram chat with where it came from and who answered it. */
export default function AiMetaConversationsPage() {
  const initial = rangeFor('30d')
  const [s, update] = useUrlState({ from: initial.from, to: initial.to, platform: '', source: '', ad: '', campaign: '', handled: '', status: '', page: '1' })
  const range = { from: s.from, to: s.to }
  const page = Math.max(1, Number(s.page) || 1)
  const filter = { ...bounds(range), platform: s.platform, source: s.source, ad_id: s.ad, campaign_id: s.campaign, handled: s.handled, status: s.status, limit: SIZE, offset: (page - 1) * SIZE }
  const q = useQuery({ queryKey: ['ai-meta-conversations', filter], queryFn: () => aiMetaConversations(filter), placeholderData: (p) => p })
  const ads = useQuery({ queryKey: ['ai-meta-ads', range.from, range.to, ''], queryFn: () => aiMetaAds(range), retry: false })
  const d = q.data

  const columns: Column<MetaConversation>[] = [
    { key: 'customer', header: 'Customer', primary: true, cell: (r) => (
      <div className="flex min-w-0 items-center gap-2.5">
        <PlatformIcon platform={r.platform} className="shrink-0" size={20} />
        <div className="min-w-0">
          <p className="truncate font-medium">{r.name ?? 'Customer'}</p>
          <p className="truncate text-xs text-muted-foreground">{r.last_message ?? r.channel}</p>
        </div>
      </div>
    ) },
    { key: 'source', header: 'Came from', cell: (r) => (
      <div className="min-w-0 text-sm">
        <p>{SOURCE[r.source]}</p>
        {r.ad && <p className="truncate text-xs text-muted-foreground">{r.ad.campaign ? `${r.ad.campaign} · ` : ''}{r.ad.title ?? r.ad.ad_id}</p>}
      </div>
    ) },
    { key: 'handled', header: 'Answered by', cell: (r) => <StatusBadge value={r.handled} map={HANDLED} /> },
    { key: 'lead', header: 'Lead', hideOnMobile: true, cell: (r) => (r.lead_status ? <StatusBadge value={r.lead_status} map={LEAD_STATUS} /> : <span className="text-muted-foreground">—</span>) },
    { key: 'order', header: 'Order', cell: (r) => (r.order ? <span className="font-mono text-sm tabular-nums">{r.order.number ?? 'Web order'} · {formatMoney(r.order.total)}</span> : <span className="text-muted-foreground">—</span>) },
    { key: 'status', header: 'Chat', hideOnMobile: true, cell: (r) => <Badge variant={r.status === 'DONE' ? 'neutral' : r.status === 'FOLLOW_UP' ? 'warning' : 'outline'}>{r.status === 'DONE' ? 'Closed' : r.status === 'FOLLOW_UP' ? 'Follow-up' : 'Open'}</Badge> },
    { key: 'when', header: 'Last message', align: 'right', hideOnMobile: true, cell: (r) => <span className="text-sm text-muted-foreground">{timeAgo(r.last_message_at ?? r.created_at)}</span> },
  ]
  const filtered = !!(s.platform || s.source || s.ad || s.campaign || s.handled || s.status)

  return (
    <div className="space-y-4">
      <PageHead icon={<MessagesSquare />} title="Meta Conversation" description="Messenger and Instagram chats: where each one started, who answered it and what came of it.">
        <DateRangeFilter value={range} onChange={(r) => update({ from: r.from, to: r.to })} align="end" />
      </PageHead>
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<MessagesSquare />} /> : (
        <>
          <StatGroup>
            <StatCard label="Chats" value={formatNumber(d.totals.chats)} hint={`${formatNumber(d.totals.messenger)} Messenger · ${formatNumber(d.totals.instagram)} Instagram`} />
            <StatCard label="From ads" value={formatNumber(d.totals.from_ads)} hint={`${formatNumber(d.totals.from_posts)} from posts`} />
            <StatCard label="Answered by the AI alone" value={formatNumber(d.totals.ai_only)} />
            <StatCard label="Answered by your team" value={formatNumber(d.totals.team)} />
            <StatCard label="Not answered" value={formatNumber(d.totals.unanswered)} tone={d.totals.unanswered > 0 ? 'warning' : 'default'} />
            <StatCard label="Leads and orders" value={`${formatNumber(d.totals.leads)} · ${formatNumber(d.totals.orders)}`} hint="leads · orders" />
          </StatGroup>
          <div className="flex flex-wrap items-center gap-2" data-testid="meta-conversation-filters">
            <Choice label="Platform" value={s.platform} onChange={(v) => update({ platform: v })} options={[['FACEBOOK', 'Messenger'], ['INSTAGRAM', 'Instagram']]} />
            <Choice label="Source" value={s.source} onChange={(v) => update({ source: v })} options={[['AD', 'Ad'], ['POST', 'Post or comment'], ['DIRECT', 'Direct']]} />
            {(ads.data?.campaigns.length ?? 0) > 0 && <Choice label="Campaign" value={s.campaign} onChange={(v) => update({ campaign: v })} options={ads.data!.campaigns.map((c) => [c.id, c.name])} className="h-9 w-auto min-w-40 max-w-56" />}
            {(ads.data?.ads.length ?? 0) > 0 && <Choice label="Ad" value={s.ad} onChange={(v) => update({ ad: v })} options={ads.data!.ads.map((a) => [a.ad_id, a.ad_name ?? a.title ?? a.ad_id])} className="h-9 w-auto min-w-40 max-w-56" />}
            <Choice label="Answered by" value={s.handled} onChange={(v) => update({ handled: v })} options={[['AI', 'AI alone'], ['HUMAN', 'Team alone'], ['BOTH', 'AI and team'], ['NONE', 'Not answered']]} />
            <Choice label="Chat" value={s.status} onChange={(v) => update({ status: v })} options={[['OPEN', 'Open'], ['FOLLOW_UP', 'Follow-up'], ['DONE', 'Closed']]} />
            {filtered && <Button variant="ghost" size="sm" onClick={() => update({ platform: '', source: '', ad: '', campaign: '', handled: '', status: '' })}>Clear</Button>}
          </div>
          <DataTable columns={columns} rows={d.rows} rowKey={(r) => r.conversation_id} rowHref={(r) => chatLink(r.conversation_id)}
            empty={<EmptyState icon={<MessagesSquare />} title={filtered ? 'No chat matches these filters' : 'No Messenger or Instagram chat in this period'} />}
            footer={d.count > SIZE ? <Pagination page={page} pageSize={SIZE} total={d.count} onPage={(p) => update({ page: String(p) }, { resetPage: false })} /> : undefined} />
        </>
      )}
    </div>
  )
}
