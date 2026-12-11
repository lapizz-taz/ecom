import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Contact } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { type Column, DataTable } from '@/components/common/data-table'
import { Field } from '@/components/common/field'
import { FormDialog } from '@/components/common/form-dialog'
import { Pagination } from '@/components/common/pagination'
import { SearchInput } from '@/components/common/search-input'
import { EmptyState } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { chatLink, Choice, PageHead, Waiting } from '@/features/ai-messaging/parts'
import { PlatformIcon } from '@/features/inbox/ui'
import { useUrlState } from '@/hooks/use-url-state'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney, formatNumber, timeAgo } from '@/lib/format'
import { cn } from '@/lib/utils'
import { aiLeads, aiLeadUpdate, type Lead, LEAD_STATUS, type LeadStatus } from '@/services/ai-messaging'

const SIZE = 50
const ORDER: LeadStatus[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'WON', 'LOST']
/** The value a datetime-local box takes, on this device's clock. */
const localInput = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function LeadDialog({ lead, onClose }: { lead: Lead | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [status, setStatus] = useState<LeadStatus>('NEW')
  const [note, setNote] = useState('')
  const [followAt, setFollowAt] = useState('')
  const [followNote, setFollowNote] = useState('')
  useEffect(() => {
    if (!lead) return
    setStatus(lead.status); setNote(lead.note ?? ''); setFollowAt(localInput(lead.follow_up_at)); setFollowNote(lead.follow_up_note ?? '')
  }, [lead])
  const save = useMutation({
    mutationFn: () => aiLeadUpdate(lead!.conversation_id, { status, note, follow_up_at: followAt ? new Date(followAt).toISOString() : null, follow_up_note: followNote }),
    onSuccess: () => { toast.success('Lead saved'); void qc.invalidateQueries({ queryKey: ['ai-leads'] }); void qc.invalidateQueries({ queryKey: ['ai-dashboard'] }); onClose() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <FormDialog open={!!lead} onOpenChange={(o) => !o && onClose()} title={lead?.name ?? 'Lead'} description={lead?.phone ?? undefined}
      submitLabel="Save" onSubmit={() => save.mutate()} busy={save.isPending}>
      <Field label="Status">
        <Select value={status} onValueChange={(v) => setStatus(v as LeadStatus)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{ORDER.map((s) => <SelectItem key={s} value={s}>{LEAD_STATUS[s].label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <Field label="Note" hint="Only your team sees it.">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Follow up on" hint="Leave empty for no follow-up.">
          <Input type="datetime-local" value={followAt} onChange={(e) => setFollowAt(e.target.value)} />
        </Field>
        <Field label="What to follow up about">
          <Input value={followNote} onChange={(e) => setFollowNote(e.target.value)} maxLength={300} />
        </Field>
      </div>
    </FormDialog>
  )
}

/**
 * AI Messaging → Lead Center: every chat that became a lead (the customer gave a mobile number, or an order was made in
 * it), with its status, the ad it came from and its follow-up.
 */
export default function AiLeadsPage() {
  const [s, update] = useUrlState({ status: '', platform: '', q: '', ads: '', due: '', page: '1' })
  const [editing, setEditing] = useState<Lead | null>(null)
  const page = Math.max(1, Number(s.page) || 1)
  const filter = { status: s.status, platform: s.platform, q: s.q, from_ads: s.ads === '1', follow_up_due: s.due === '1', limit: SIZE, offset: (page - 1) * SIZE }
  const q = useQuery({ queryKey: ['ai-leads', filter], queryFn: () => aiLeads(filter), placeholderData: (p) => p })
  const d = q.data
  const all = d ? ORDER.reduce((n, k) => n + (d.counts[k] ?? 0), 0) : 0

  const columns: Column<Lead>[] = [
    { key: 'customer', header: 'Customer', primary: true, cell: (r) => (
      <div className="flex min-w-0 items-center gap-2.5">
        <PlatformIcon platform={r.platform} className="shrink-0" size={20} />
        <div className="min-w-0">
          <p className="truncate font-medium">{r.name ?? 'Customer'}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">{r.phone ?? 'No number yet'}</p>
        </div>
      </div>
    ) },
    { key: 'status', header: 'Status', cell: (r) => <StatusBadge value={r.status} map={LEAD_STATUS} /> },
    { key: 'source', header: 'Came from', hideOnMobile: true, cell: (r) => (r.ad ? <span className="flex min-w-0 items-center gap-1.5 text-sm"><Badge variant="outline">Ad</Badge><span className="truncate">{r.ad.title ?? r.ad.ad_id}</span></span> : <span className="text-sm text-muted-foreground">{r.channel}</span>) },
    { key: 'last', header: 'Last message', hideOnMobile: true, cell: (r) => (
      <div className="min-w-0 max-w-64 text-sm"><p className="truncate">{r.last_message ?? '—'}</p><p className="text-xs text-muted-foreground">{timeAgo(r.last_message_at ?? r.lead_at)}</p></div>
    ) },
    { key: 'follow', header: 'Follow-up', cell: (r) => (r.follow_up_at ? (
      <div className="min-w-0 text-sm">
        <p className={cn(new Date(r.follow_up_at) <= new Date() && 'font-medium text-amber-600 dark:text-amber-400')}>{formatDateTime(r.follow_up_at)}</p>
        {r.follow_up_note && <p className="truncate text-xs text-muted-foreground">{r.follow_up_note}</p>}
      </div>
    ) : <span className="text-muted-foreground">—</span>) },
    { key: 'order', header: 'Order', cell: (r) => (r.order ? <Link to={`/admin/orders/${r.order.id}`} onClick={(e) => e.stopPropagation()} className="font-mono text-sm tabular-nums text-primary hover:underline">{r.order.number ?? 'Web order'} · {formatMoney(r.order.total)}</Link> : <span className="text-muted-foreground">—</span>) },
    { key: 'actions', header: '', align: 'right', cell: (r) => (
      <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
        {d?.can_edit && <Button size="sm" variant="outline" onClick={() => setEditing(r)}>Update</Button>}
        <Button asChild size="sm" variant="ghost"><Link to={chatLink(r.conversation_id)}>Open chat</Link></Button>
      </div>
    ) },
  ]

  return (
    <div className="space-y-4">
      <PageHead icon={<Contact />} title="Lead Center" description="A chat becomes a lead when the customer gives a mobile number or an order is made in it." />
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<Contact />} /> : (
        <>
          <div className="no-scrollbar flex gap-1 overflow-x-auto rounded-lg bg-muted p-1" role="tablist" data-testid="lead-tabs">
            {([['', 'All', all], ...ORDER.map((k) => [k, LEAD_STATUS[k].label, d.counts[k] ?? 0])] as Array<[string, string, number]>).map(([key, label, n]) => (
              <button key={key || 'all'} type="button" role="tab" aria-selected={s.status === key} onClick={() => update({ status: key })}
                className={cn('flex shrink-0 items-center gap-2 rounded-[6px] px-3 py-1.5 text-sm', s.status === key ? 'bg-background shadow-xs' : 'text-muted-foreground hover:text-foreground')}>
                {label} <span className="font-mono text-xs tabular-nums">{formatNumber(n)}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={s.q} onChange={(v) => update({ q: v })} placeholder="Name or mobile number" />
            <Choice label="Channel" value={s.platform} onChange={(v) => update({ platform: v })} options={[['FACEBOOK', 'Messenger'], ['INSTAGRAM', 'Instagram'], ['WHATSAPP', 'WhatsApp'], ['WEB', 'Website chat']]} />
            <Button size="sm" variant={s.ads === '1' ? 'secondary' : 'outline'} aria-pressed={s.ads === '1'} onClick={() => update({ ads: s.ads === '1' ? '' : '1' })}>From ads</Button>
            <Button size="sm" variant={s.due === '1' ? 'secondary' : 'outline'} aria-pressed={s.due === '1'} onClick={() => update({ due: s.due === '1' ? '' : '1' })}>
              Follow-up due <span className="font-mono text-xs tabular-nums">{formatNumber(d.follow_ups_due)}</span>
            </Button>
          </div>
          <DataTable columns={columns} rows={d.rows} rowKey={(r) => r.conversation_id} onRowClick={d.can_edit ? setEditing : undefined} rowHref={d.can_edit ? undefined : (r) => chatLink(r.conversation_id)}
            empty={<EmptyState icon={<Contact />} title={s.status || s.q || s.platform || s.ads || s.due ? 'No lead matches' : 'No leads yet'} description="Leads appear here by themselves as customers give their number in a chat." />}
            footer={d.total > SIZE ? <Pagination page={page} pageSize={SIZE} total={d.total} onPage={(p) => update({ page: String(p) }, { resetPage: false })} /> : undefined} />
        </>
      )}
      <LeadDialog lead={editing} onClose={() => setEditing(null)} />
    </div>
  )
}
