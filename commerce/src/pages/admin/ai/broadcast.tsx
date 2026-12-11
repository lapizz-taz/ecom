import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Send } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Field } from '@/components/common/field'
import { FormDialog } from '@/components/common/form-dialog'
import { EmptyState, LoadingState } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { PageHead, rate, Waiting } from '@/features/ai-messaging/parts'
import { PlatformIcon } from '@/features/inbox/ui'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatNumber } from '@/lib/format'
import {
  aiBroadcastCancel, aiBroadcastDelete, aiBroadcastGet, aiBroadcasts, aiBroadcastSave, aiBroadcastStart, type Broadcast, BROADCAST_STATUS,
  type BroadcastsView, type SegmentSize,
} from '@/services/ai-messaging'

const ALL = 'ALL'
const RECIPIENT = {
  PENDING: { label: 'Waiting', variant: 'outline' }, SENDING: { label: 'Sending', variant: 'warning' }, SENT: { label: 'Sent', variant: 'success' },
  FAILED: { label: 'Failed', variant: 'danger' }, SKIPPED: { label: 'Not sent', variant: 'neutral' },
} as const

function Editor({ open, view, draft, segment, onClose }: { open: boolean; view: BroadcastsView; draft: Broadcast | null; segment: string; onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [body, setBody] = useState('')
  const [seg, setSeg] = useState(ALL)
  const [when, setWhen] = useState('')
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    if (!open) return
    setName(draft?.name ?? ''); setBody(draft?.body ?? ''); setSeg(draft?.segment_id ?? (segment || ALL)); setWhen(''); setConfirm(false)
  }, [open, draft, segment])
  const size: SegmentSize = seg === ALL ? view.all : view.segments.find((s) => s.id === seg)?.size ?? { contacts: 0, reachable: 0, opted_out: 0 }
  const done = () => { void qc.invalidateQueries({ queryKey: ['ai-broadcasts'] }); onClose() }
  const save = useMutation({
    mutationFn: async (send: boolean) => {
      const { id } = await aiBroadcastSave({ id: draft?.id, name, body, segment_id: seg === ALL ? null : seg })
      if (send) return aiBroadcastStart(id, when ? new Date(when).toISOString() : null)
      return null
    },
    onSuccess: (r) => { toast.success(r ? (when ? 'Broadcast scheduled' : `Sending to ${formatNumber(r.audience)} contacts`) : 'Draft saved'); done() },
    onError: (e) => { toast.error(toUserMessage(e)); setConfirm(false) },
  })
  const ready = name.trim() && body.trim()
  return (
    <>
      <FormDialog open={open && !confirm} onOpenChange={(o) => !o && onClose()} title={draft ? 'Change broadcast' : 'New broadcast'} wide
        description="One message to many contacts. Nothing goes out until you press Send."
        submitLabel={when ? 'Schedule…' : 'Send…'} onSubmit={() => setConfirm(true)} busy={save.isPending} disabled={!ready || size.contacts - size.opted_out <= 0}>
        <Field label="Name" hint="Only your team sees it." required><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Eid offer" /></Field>
        <Field label="Who gets it">
          <Select value={seg} onValueChange={setSeg}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Every contact ({formatNumber(view.all.contacts)})</SelectItem>
              {view.segments.map((s) => <SelectItem key={s.id} value={s.id}>{s.name} ({formatNumber(s.size.contacts)})</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <p className="rounded-lg border px-3 py-2 text-sm" data-testid="broadcast-audience">
          <b className="font-mono font-medium tabular-nums">{formatNumber(size.reachable)}</b> of {formatNumber(size.contacts)} can get it now.
          {' '}Meta allows a message only within 24 hours of the customer's last message; the others are skipped, and {formatNumber(size.opted_out)} opted out.
        </p>
        <Field label="Message" hint={<>{'{name}'} becomes the customer's first name. {body.length}/1,000</>} required>
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} maxLength={1000} placeholder="Assalamu alaikum {name}, …" />
        </Field>
        <Field label="Send at" hint="Leave empty to send now.">
          <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="sm:w-64" />
        </Field>
        <div><Button type="button" variant="outline" size="sm" disabled={!ready || save.isPending} onClick={() => save.mutate(false)}>Save as a draft</Button></div>
      </FormDialog>
      <ConfirmDialog open={open && confirm} onOpenChange={(o) => !o && setConfirm(false)} title={when ? 'Schedule this broadcast?' : 'Send this broadcast now?'}
        confirmLabel={when ? 'Schedule' : 'Send now'}
        description={<>It goes to real customers: up to {formatNumber(size.contacts - size.opted_out)} contacts, a few each minute, each once. Contacts who did not write in the last 24 hours at that moment are skipped.</>}
        onConfirm={() => save.mutateAsync(true).catch(() => undefined)} />
    </>
  )
}

function Details({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['ai-broadcast', id], queryFn: () => aiBroadcastGet(id!), enabled: !!id, refetchInterval: (x) => (x.state.data && ['SENDING', 'SCHEDULED'].includes(x.state.data.status) ? 10_000 : false) })
  const b = q.data
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{b?.name ?? 'Broadcast'}</DialogTitle>
          <DialogDescription>{b ? `${b.segment_name ?? 'Every contact'} · ${b.started_at ? `started ${formatDateTime(b.started_at)}` : b.scheduled_at ? `scheduled for ${formatDateTime(b.scheduled_at)}` : 'not sent'}` : ''}</DialogDescription>
        </DialogHeader>
        {!b ? <LoadingState /> : (
          <div className="grid gap-4">
            <p className="whitespace-pre-wrap rounded-lg border bg-muted/40 px-3 py-2 text-sm">{b.body}</p>
            <dl className="grid grid-cols-3 gap-3 text-sm sm:grid-cols-6">
              {([['Audience', b.counts.audience], ['Sent', b.counts.sent], ['Replied', b.counts.replied], ['Not sent', b.counts.skipped], ['Failed', b.counts.failed], ['Waiting', b.counts.pending]] as Array<[string, number]>).map(([k, n]) => (
                <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-mono text-base tabular-nums">{formatNumber(n)}</dd></div>
              ))}
            </dl>
            <ul className="divide-y rounded-lg border text-sm">
              {b.recipients.map((r) => (
                <li key={r.conversation_id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <PlatformIcon platform={r.platform} className="shrink-0" size={16} />
                  <span className="min-w-0 flex-1 truncate">{r.name ?? 'Customer'}</span>
                  {r.replied && <Badge variant="info">Replied</Badge>}
                  <StatusBadge value={r.status} map={RECIPIENT} />
                  {r.detail && <span className="w-full text-xs text-muted-foreground">{r.detail}</span>}
                </li>
              ))}
              {b.recipients.length === 0 && <li className="px-3 py-4 text-muted-foreground">Nobody yet: the audience is fixed when you press Send.</li>}
            </ul>
            {b.counts.audience > b.recipients.length && <p className="text-xs text-muted-foreground">The first {formatNumber(b.recipients.length)} are listed.</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * AI Messaging → Broadcast: one message to a segment, now or at a time. It goes only to contacts Meta still allows a
 * message to (they wrote in the last 24 hours), never to one who opted out, and each gets it once.
 */
export default function AiBroadcastPage() {
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const q = useQuery({ queryKey: ['ai-broadcasts'], queryFn: aiBroadcasts, refetchInterval: (x) => (x.state.data?.broadcasts.some((b) => b.status === 'SENDING' || b.status === 'SCHEDULED') ? 15_000 : false) })
  const [open, setOpen] = useState(() => !!params.get('segment'))
  const [draft, setDraft] = useState<Broadcast | null>(null)
  const [seeing, setSeeing] = useState<string | null>(null)
  const [stopping, setStopping] = useState<Broadcast | null>(null)
  const act = useMutation({
    mutationFn: (x: { b: Broadcast; what: 'cancel' | 'delete' }) => (x.what === 'cancel' ? aiBroadcastCancel(x.b.id) : aiBroadcastDelete(x.b.id)),
    onSuccess: (_r, x) => { toast.success(x.what === 'cancel' ? 'Broadcast stopped' : 'Draft deleted'); void qc.invalidateQueries({ queryKey: ['ai-broadcasts'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const d = q.data
  return (
    <div className="space-y-4">
      <PageHead icon={<Send />} title="Broadcast" description="Send one message to many contacts, now or at a time you choose.">
        {d && <Button size="sm" onClick={() => { setDraft(null); setOpen(true) }}><Plus /> New broadcast</Button>}
      </PageHead>
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<Send />} sql="SQL 15" /> : (
        <>
          <p className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">
            Meta's rule: a business may message a customer only within 24 hours of the customer's last message. A broadcast reaches those contacts
            ({formatNumber(d.all.reachable)} of {formatNumber(d.all.contacts)} right now); the rest are skipped and told nothing. Each contact gets at most one broadcast in 20 hours.
          </p>
          {d.broadcasts.length === 0 ? <EmptyState icon={<Send />} title="No broadcasts yet" description="Write a message, choose who gets it, and send it now or schedule it." /> : (
            <ul className="grid gap-3" data-testid="broadcasts">
              {d.broadcasts.map((b) => (
                <li key={b.id} className="grid gap-3 rounded-xl border p-4 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><h2 className="truncate font-medium">{b.name}</h2><StatusBadge value={b.status} map={BROADCAST_STATUS} /></div>
                    <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{b.body}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {b.segment_name ?? 'Every contact'} · {b.status === 'SCHEDULED' && b.scheduled_at ? `goes ${formatDateTime(b.scheduled_at)}` : b.started_at ? `sent ${formatDateTime(b.started_at)}` : `made ${formatDateTime(b.created_at)}`}{b.created_by ? ` · ${b.created_by}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:justify-end">
                    {b.status !== 'DRAFT' && (
                      <dl className="flex gap-5 text-sm">
                        {([['Sent', formatNumber(b.counts.sent)], ['Replied', `${formatNumber(b.counts.replied)} · ${rate(b.counts.replied, b.counts.sent, 0)}`], ['Not sent', formatNumber(b.counts.skipped + b.counts.failed)], ['Waiting', formatNumber(b.counts.pending)]] as Array<[string, string]>).map(([k, v]) => (
                          <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-mono tabular-nums">{v}</dd></div>
                        ))}
                      </dl>
                    )}
                    <div className="flex gap-1.5">
                      {b.status === 'DRAFT' ? (
                        <>
                          <Button size="sm" variant="outline" onClick={() => { setDraft(b); setOpen(true) }}>Open</Button>
                          <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ b, what: 'delete' })}>Delete</Button>
                        </>
                      ) : <Button size="sm" variant="outline" onClick={() => setSeeing(b.id)}>Who got it</Button>}
                      {(b.status === 'SCHEDULED' || b.status === 'SENDING') && <Button size="sm" variant="ghost" onClick={() => setStopping(b)}>Stop</Button>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Editor open={open} view={d} draft={draft} segment={params.get('segment') ?? ''} onClose={() => setOpen(false)} />
        </>
      )}
      <Details id={seeing} onClose={() => setSeeing(null)} />
      <ConfirmDialog open={!!stopping} onOpenChange={(o) => !o && setStopping(null)} title={`Stop "${stopping?.name ?? ''}"?`} confirmLabel="Stop broadcast" destructive
        description="Messages that already went stay sent. The rest do not go."
        onConfirm={async () => { await act.mutateAsync({ b: stopping!, what: 'cancel' }).catch(() => undefined); setStopping(null) }} />
    </div>
  )
}
