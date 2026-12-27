import { useUrlState } from '@/hooks/use-url-state'
import { cn } from '@/lib/utils'
import { ActivityTab } from '@/pages/admin/inbox-assistant'
import InboxReportsPage from '@/pages/admin/inbox-reports'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { ErrorState, LoadingState } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { rate } from '@/features/ai-messaging/parts'
import { formatDateTime, formatNumber } from '@/lib/format'
import { aiBroadcasts, BROADCAST_STATUS, pagesNotInstalled } from '@/services/ai-messaging'

/** Every broadcast with how many it reached and how many answered. */
function BroadcastReport() {
  const q = useQuery({ queryKey: ['ai-broadcasts'], queryFn: aiBroadcasts, retry: false })
  if (q.isLoading) return <LoadingState shape="table" />
  if (q.error) return pagesNotInstalled(q.error) ? <p className="text-sm text-muted-foreground">This page is not ready for your store yet. Please contact Fullfilio support.</p> : <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const sent = q.data!.broadcasts.filter((b) => b.status !== 'DRAFT')
  const sum = (k: 'audience' | 'sent' | 'replied' | 'failed' | 'skipped') => sent.reduce((n, b) => n + b.counts[k], 0)
  return (
    <div className="space-y-4">
      <StatGroup>
        <StatCard label="Broadcasts" value={formatNumber(sent.length)} hint="the latest 100" />
        <StatCard label="Chosen" value={formatNumber(sum('audience'))} hint="contacts in the audiences" />
        <StatCard label="Delivered to Meta" value={formatNumber(sum('sent'))} hint={`${rate(sum('sent'), sum('audience'), 0)} of those chosen`} />
        <StatCard label="Replied" value={formatNumber(sum('replied'))} hint={`${rate(sum('replied'), sum('sent'), 0)} of those sent, within 3 days`} />
        <StatCard label="Not sent" value={formatNumber(sum('skipped') + sum('failed'))} hint={`${formatNumber(sum('failed'))} failed, the rest outside the 24 hours or opted out`} />
      </StatGroup>
      {sent.length === 0 ? <p className="text-sm text-muted-foreground">No broadcast has been sent yet. <Link className="text-primary hover:underline" to="/admin/ai/broadcast">Broadcast</Link></p> : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground">{['Broadcast', 'Audience', 'Status', 'Chosen', 'Sent', 'Replied', 'Not sent'].map((h, i) => <th key={h} className={cn('px-3 py-2 font-normal', i > 2 && 'text-right')}>{h}</th>)}</tr></thead>
            <tbody className="divide-y">
              {sent.map((b) => (
                <tr key={b.id}>
                  <td className="px-3 py-2"><p className="font-medium">{b.name}</p><p className="text-xs text-muted-foreground">{formatDateTime(b.started_at ?? b.scheduled_at ?? b.created_at)}</p></td>
                  <td className="px-3 py-2">{b.segment_name ?? 'Every contact'}</td>
                  <td className="px-3 py-2"><StatusBadge value={b.status} map={BROADCAST_STATUS} /></td>
                  {[b.counts.audience, b.counts.sent, b.counts.replied, b.counts.skipped + b.counts.failed].map((n, i) => <td key={i} className="px-3 py-2 text-right font-mono tabular-nums">{formatNumber(n)}{i === 2 ? <span className="ml-1.5 font-sans text-xs text-muted-foreground">{rate(b.counts.replied, b.counts.sent, 0)}</span> : null}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

const VIEWS = [['reports', 'Chat reports'], ['broadcasts', 'Broadcasts'], ['activity', 'Agent activity']] as const

/** AI Messaging → Reports: the chat figures for a period, each broadcast's delivery and replies, and every answer the AI sales agent gave with what it looked up. */
export default function AiReportsPage() {
  const [s, update] = useUrlState({ view: 'reports' })
  const view = s.view === 'activity' ? 'activity' : s.view === 'broadcasts' ? 'broadcasts' : 'reports'
  return (
    <div className="space-y-4">
      <div className="-mx-1 flex gap-1 overflow-x-auto border-b px-1 no-scrollbar" role="tablist" aria-label="Reports">
        {VIEWS.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={view === value} onClick={() => update({ view: value })}
            className={cn('-mb-px shrink-0 border-b-2 border-transparent px-2.5 py-2 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground sm:px-3', view === value && 'border-primary font-medium text-foreground')}>
            {label}
          </button>
        ))}
      </div>
      {view === 'reports' ? <InboxReportsPage /> : view === 'broadcasts' ? <BroadcastReport /> : <ActivityTab />}
    </div>
  )
}
