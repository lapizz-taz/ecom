import { useQuery } from '@tanstack/react-query'
import { Users } from 'lucide-react'
import { useState } from 'react'
import { type Column, DataTable } from '@/components/common/data-table'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState } from '@/components/common/states'
import { PageHead, Waiting } from '@/features/ai-messaging/parts'
import { type DateRange, rangeFor } from '@/lib/dates'
import { formatNumber } from '@/lib/format'
import { duration } from '@/pages/admin/inbox-reports'
import { aiTeam, type TeamMember } from '@/services/ai-messaging'

const num = (n: number) => <span className="font-mono tabular-nums">{formatNumber(n)}</span>

/** AI Messaging → Team Performance: what each team member did in the inbox in a period. */
export default function AiTeamPerformancePage() {
  const [range, setRange] = useState<DateRange>(() => rangeFor('7d'))
  const q = useQuery({ queryKey: ['ai-team', range.from, range.to], queryFn: () => aiTeam(range) })
  const d = q.data
  const total = (k: 'replies' | 'chats' | 'orders' | 'first_replies') => (d?.members ?? []).reduce((n, m) => n + m[k], 0)
  const fastest = [...(d?.members ?? [])].filter((m) => m.first_reply_median_s != null && m.first_replies >= 3).sort((a, b) => a.first_reply_median_s! - b.first_reply_median_s!)[0]
  const columns: Column<TeamMember>[] = [
    { key: 'name', header: 'Team member', primary: true, cell: (r) => <div className="min-w-0"><p className="truncate font-medium">{r.name}</p><p className="truncate text-xs text-muted-foreground">{r.role}</p></div> },
    { key: 'replies', header: 'Replies', align: 'right', cell: (r) => num(r.replies) },
    { key: 'chats', header: 'Chats answered', align: 'right', cell: (r) => num(r.chats) },
    { key: 'first', header: 'First replies', align: 'right', hideOnMobile: true, cell: (r) => num(r.first_replies) },
    { key: 'speed', header: 'First reply time', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{r.first_reply_median_s == null ? '—' : duration(r.first_reply_median_s)}</span> },
    { key: 'orders', header: 'Orders from chats', align: 'right', cell: (r) => num(r.orders) },
    { key: 'assigned', header: 'Chats given', align: 'right', hideOnMobile: true, cell: (r) => num(r.assigned) },
    { key: 'open', header: 'Open now', align: 'right', hideOnMobile: true, cell: (r) => num(r.open_chats) },
  ]
  return (
    <div className="space-y-4">
      <PageHead icon={<Users />} title="Team Performance" description="Replies your team typed themselves; the AI's answers and automatic messages are not counted here.">
        <DateRangeFilter value={range} onChange={setRange} align="end" />
      </PageHead>
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<Users />} sql="SQL 15" /> : (
        <>
          <StatGroup>
            <StatCard label="Replies by the team" value={formatNumber(total('replies'))} />
            <StatCard label="Chats answered" value={formatNumber(total('chats'))} hint="counted per person" />
            <StatCard label="First replies" value={formatNumber(total('first_replies'))} hint="the first answer a customer got" />
            <StatCard label="Orders made from chats" value={formatNumber(total('orders'))} />
            <StatCard label="Fastest first reply" value={fastest ? duration(fastest.first_reply_median_s!) : '—'} hint={fastest ? `${fastest.name} (median)` : 'needs 3 first replies'} />
          </StatGroup>
          <DataTable columns={columns} rows={d.members} rowKey={(r) => r.user_id}
            empty={<EmptyState icon={<Users />} title="Nobody on the team can answer chats yet" />} />
          <p className="text-xs text-muted-foreground">First reply time is the median from a customer's first message in the period to that person's answer. Orders are the ones a team member created and linked to a chat, not cancelled.</p>
        </>
      )}
    </div>
  )
}
