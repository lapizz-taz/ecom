import { useQuery } from '@tanstack/react-query'
import { UsersRound } from 'lucide-react'
import { Link } from 'react-router'
import { type Column, DataTable } from '@/components/common/data-table'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { chatLink, PageHead, Panel, Waiting } from '@/features/ai-messaging/parts'
import { formatNumber, timeAgo } from '@/lib/format'
import { aiTeam, type TeamMember } from '@/services/ai-messaging'

const MODE = { OFF: 'Off: chats are taken by hand', ROUND_ROBIN: 'In turn', LEAST_BUSY: 'To whoever has the fewest open chats' } as const
const EVENT: Record<string, string> = { NEW_CHAT: 'a new chat', HANDOVER: 'handed over by the AI', ASSIGN_NOW: 'shared out' }

/** AI Messaging → Team Overview: who has which chats right now, and what nobody has. */
export default function AiTeamPage() {
  const q = useQuery({ queryKey: ['ai-team', 'today'], queryFn: () => aiTeam(), refetchInterval: 30_000 })
  const d = q.data
  const columns: Column<TeamMember>[] = [
    { key: 'name', header: 'Team member', primary: true, cell: (r) => (
      <div className="min-w-0"><p className="truncate font-medium">{r.name}</p><p className="truncate text-xs text-muted-foreground">{r.role}</p></div>
    ) },
    { key: 'state', header: 'Now', cell: (r) => (
      <div className="flex flex-wrap gap-1">
        {d?.attendance && (r.checked_in ? <Badge variant="success">Checked in</Badge> : <Badge variant="neutral">Not checked in</Badge>)}
        {r.in_rule && (r.paused ? <Badge variant="warning">Paused</Badge> : <Badge variant="outline">Gets chats</Badge>)}
      </div>
    ) },
    { key: 'open', header: 'Open chats', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatNumber(r.open_chats)}</span> },
    { key: 'waiting', header: 'Waiting for a reply', align: 'right', cell: (r) => (
      <span className="font-mono tabular-nums">{formatNumber(r.waiting)}{r.oldest_wait && r.waiting > 0 ? <span className="ml-1.5 font-sans text-xs text-muted-foreground">oldest {timeAgo(r.oldest_wait)}</span> : null}</span>
    ) },
    { key: 'replies', header: 'Replies today', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatNumber(r.replies)}</span> },
    { key: 'assigned', header: 'Chats given today', align: 'right', hideOnMobile: true, cell: (r) => <span className="font-mono tabular-nums">{formatNumber(r.assigned)}</span> },
    { key: 'seen', header: 'Last seen', align: 'right', hideOnMobile: true, cell: (r) => <span className="text-sm text-muted-foreground">{r.last_seen_at ? timeAgo(r.last_seen_at) : '—'}</span> },
  ]
  return (
    <div className="space-y-4">
      <PageHead icon={<UsersRound />} title="Team Overview" description="Who has which chats right now. Figures are for today.">
        <Button asChild size="sm" variant="outline"><Link to="/admin/ai/assignment">Agent Assignment</Link></Button>
      </PageHead>
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<UsersRound />} sql="SQL 15" /> : (
        <>
          <StatGroup>
            <StatCard label="Team members in the inbox" value={formatNumber(d.members.length)} hint={d.attendance ? `${formatNumber(d.members.filter((m) => m.checked_in).length)} checked in` : undefined} />
            <StatCard label="Open chats with someone" value={formatNumber(d.members.reduce((n, m) => n + m.open_chats, 0))} />
            <StatCard label="Open chats with nobody" value={formatNumber(d.unassigned.open)} tone={d.unassigned.waiting > 0 ? 'warning' : 'default'}
              hint={d.unassigned.waiting > 0 ? `${formatNumber(d.unassigned.waiting)} waiting${d.unassigned.oldest_wait ? `, oldest ${timeAgo(d.unassigned.oldest_wait)}` : ''}` : 'none waiting'} to="/admin/inbox?assigned=none" />
            <StatCard label="Given by the rule today" value={formatNumber(d.by_rule)} hint={`${formatNumber(d.by_hand)} by hand`} />
            <StatCard label="Sharing rule" value={d.assignment.mode === 'OFF' ? 'Off' : d.assignment.mode === 'ROUND_ROBIN' ? 'In turn' : 'Fewest open'} hint={MODE[d.assignment.mode]} to="/admin/ai/assignment" />
          </StatGroup>
          <DataTable columns={columns} rows={d.members} rowKey={(r) => r.user_id}
            empty={<EmptyState icon={<UsersRound />} title="Nobody on the team can answer chats yet" description="Give a role the permission to reply in the inbox (Settings → Team)." />} />
          <Panel title="Latest hand-outs" hint="Every time a chat changed hands, by the rule or by a person.">
            {d.recent.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : (
              <ul className="divide-y text-sm">
                {d.recent.map((r, i) => (
                  <li key={`${r.at}-${i}`} className="flex flex-wrap items-baseline gap-x-2 py-2">
                    <Link to={chatLink(r.conversation_id)} className="font-medium hover:underline">{r.customer ?? 'Customer'}</Link>
                    <span className="min-w-0 flex-1 text-muted-foreground">
                      {r.to ? <>to {r.to}</> : 'taken from everyone'} · {r.how === 'RULE' ? `the rule (${EVENT[r.event ?? ''] ?? 'a chat'})` : `by ${r.by ?? 'a team member'}`}
                    </span>
                    <span className="text-xs text-muted-foreground">{timeAgo(r.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </div>
  )
}
