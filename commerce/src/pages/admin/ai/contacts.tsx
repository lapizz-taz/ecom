import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Users } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { type Column, DataTable } from '@/components/common/data-table'
import { Pagination } from '@/components/common/pagination'
import { SearchInput } from '@/components/common/search-input'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { chatLink, Choice, PageHead, Waiting } from '@/features/ai-messaging/parts'
import { PlatformIcon } from '@/features/inbox/ui'
import { useUrlState } from '@/hooks/use-url-state'
import { toUserMessage } from '@/lib/errors'
import { formatNumber, timeAgo } from '@/lib/format'
import { aiContactOpt, aiContacts, type ContactRow, LEAD_STATUS } from '@/services/ai-messaging'

const SIZE = 50

/** AI Messaging → Contacts: everyone who wrote to the store, one row per chat, and who may get a broadcast. */
export default function AiContactsPage() {
  const qc = useQueryClient()
  const [s, update] = useUrlState({ q: '', segment: '', platform: '', opted: '', page: '1' })
  const page = Math.max(1, Number(s.page) || 1)
  const filter = { q: s.q, segment_id: s.segment, filter: s.segment || !s.platform ? undefined : { platforms: [s.platform as ContactRow['platform']] }, opted: s.opted, limit: SIZE, offset: (page - 1) * SIZE }
  const q = useQuery({ queryKey: ['ai-contacts', filter], queryFn: () => aiContacts(filter), placeholderData: (p) => p })
  const opt = useMutation({
    mutationFn: (r: ContactRow) => aiContactOpt(r.conversation_id, !r.opted_out),
    onSuccess: (r) => { toast.success(r.opted_out ? 'No broadcasts for this contact' : 'This contact gets broadcasts again'); void qc.invalidateQueries({ queryKey: ['ai-contacts'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const d = q.data

  const columns: Column<ContactRow>[] = [
    { key: 'contact', header: 'Contact', primary: true, cell: (r) => (
      <div className="flex min-w-0 items-center gap-2.5">
        <PlatformIcon platform={r.platform} className="shrink-0" size={20} />
        <div className="min-w-0"><p className="truncate font-medium">{r.name ?? 'Customer'}</p><p className="truncate font-mono text-xs text-muted-foreground">{r.phone ?? r.channel}</p></div>
      </div>
    ) },
    { key: 'labels', header: 'Labels', hideOnMobile: true, cell: (r) => (
      <div className="flex flex-wrap gap-1">
        {r.from_ad && <Badge variant="outline">From ad</Badge>}
        {r.labels.slice(0, 3).map((l) => <Badge key={l} variant="neutral">{l}</Badge>)}
        {r.labels.length > 3 && <span className="text-xs text-muted-foreground">+{r.labels.length - 3}</span>}
      </div>
    ) },
    { key: 'lead', header: 'Lead', cell: (r) => (r.lead_status ? <StatusBadge value={r.lead_status} map={LEAD_STATUS} /> : <span className="text-muted-foreground">—</span>) },
    { key: 'order', header: 'Order', hideOnMobile: true, cell: (r) => (r.has_order ? 'Yes' : <span className="text-muted-foreground">—</span>) },
    { key: 'last', header: 'Last wrote', cell: (r) => <span className="text-sm text-muted-foreground">{r.last_customer_message_at ? timeAgo(r.last_customer_message_at) : 'Never'}</span> },
    { key: 'broadcast', header: 'Broadcasts', cell: (r) => (r.opted_out ? <Badge variant="neutral">Opted out</Badge> : r.reachable ? <Badge variant="success">Can get one now</Badge> : <span className="text-xs text-muted-foreground">After they write again</span>) },
    { key: 'actions', header: '', align: 'right', cell: (r) => (
      <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
        {d?.can_edit && <Button size="sm" variant="outline" disabled={opt.isPending} onClick={() => opt.mutate(r)}>{r.opted_out ? 'Allow broadcasts' : 'No broadcasts'}</Button>}
        <Button asChild size="sm" variant="ghost"><Link to={chatLink(r.conversation_id)}>Open chat</Link></Button>
      </div>
    ) },
  ]

  return (
    <div className="space-y-4">
      <PageHead icon={<Users />} title="Contacts" description="Everyone who wrote to you on Messenger, Instagram, WhatsApp or the website chat." />
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<Users />} sql="SQL 15" /> : (
        <>
          <StatGroup>
            <StatCard label="Contacts" value={formatNumber(d.total)} hint={s.segment || s.q || s.platform || s.opted ? 'matching' : 'in all'} />
            <StatCard label="Can get a broadcast now" value={formatNumber(d.reachable)} hint="wrote in the last 24 hours" />
            <StatCard label="Opted out" value={formatNumber(d.opted_out)} hint="never get a broadcast" />
          </StatGroup>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={s.q} onChange={(v) => update({ q: v })} placeholder="Name or mobile number" />
            {d.segments.length > 0 && <Choice label="Segment" value={s.segment} onChange={(v) => update({ segment: v })} options={d.segments.map((x) => [x.id, x.name])} className="h-9 w-auto min-w-40 max-w-56" />}
            {!s.segment && <Choice label="Channel" value={s.platform} onChange={(v) => update({ platform: v })} options={[['FACEBOOK', 'Messenger'], ['INSTAGRAM', 'Instagram'], ['WHATSAPP', 'WhatsApp'], ['WEB', 'Website chat']]} />}
            <Choice label="Broadcasts" value={s.opted} onChange={(v) => update({ opted: v })} options={[['IN', 'Allowed'], ['OUT', 'Opted out']]} />
            <Button asChild size="sm" variant="outline" className="ml-auto"><Link to="/admin/ai/segments">Segments</Link></Button>
          </div>
          <DataTable columns={columns} rows={d.rows} rowKey={(r) => r.conversation_id} rowHref={(r) => chatLink(r.conversation_id)}
            empty={<EmptyState icon={<Users />} title="No contact matches" />}
            footer={d.total > SIZE ? <Pagination page={page} pageSize={SIZE} total={d.total} onPage={(p) => update({ page: String(p) }, { resetPage: false })} /> : undefined} />
          <p className="text-xs text-muted-foreground">Meta lets a business message a customer only within 24 hours of the customer's last message, so a broadcast reaches the contacts marked "Can get one now". The website chat has no such rule.</p>
        </>
      )}
    </div>
  )
}
