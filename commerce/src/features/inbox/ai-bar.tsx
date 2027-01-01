import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Bot, CircleCheck, ExternalLink, GraduationCap, Hand, ImagePlus, MoreHorizontal, Play, TicketPlus, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { toUserMessage } from '@/lib/errors'
import { formatMoney } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  aiConversation, type AiConversationView, aiHandBack, aiMarkSpam, aiResolve, aiTakeOver, inboxTicketCreate, inboxTicketUpdate, TICKET_KIND_LABEL, TICKET_STATUS_LABEL,
  type TicketKind, type TicketStatus,
} from '@/services/ai-assistant'
import { Tag } from './ai-management-list'
import { unrepliedReason } from './unreplied'
import { TeachDialog } from './teach-dialog'
import { TrainImageDialog } from './train-image'

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/**
 * Who answers this customer and where the conversation is in AI Management. The first line: the AI assistant or the
 * team, with Take over (the assistant stops here until someone lets it reply again) or Let AI reply. The second line,
 * when the conversation needs the team: Unreplied (the handoff message went), the ticket with its status, or the
 * order request, with Resolve. Shown where the assistant works or once it has worked on the conversation.
 */
export function AiBar({ conversationId }: { conversationId: string }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const [teach, setTeach] = useState(false)
  const [trainImage, setTrainImage] = useState(false)
  const [ticket, setTicket] = useState(false)
  const state = useQuery({ queryKey: ['ai-conversation', conversationId], queryFn: () => aiConversation(conversationId), refetchInterval: 10_000 })
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['ai-conversation', conversationId] })
    void qc.invalidateQueries({ queryKey: ['inbox-thread', conversationId] })
    void qc.invalidateQueries({ queryKey: ['inbox-list'] })
    void qc.invalidateQueries({ queryKey: ['ai-inbox-list'] })
    void qc.invalidateQueries({ queryKey: ['ai-inbox-counts'] })
  }
  const onError = (e: unknown) => toast.error(toUserMessage(e))
  const take = useMutation({ mutationFn: () => aiTakeOver(conversationId), onSuccess: () => { toast.success('You have this conversation; the assistant stays quiet here'); done() }, onError })
  const back = useMutation({ mutationFn: () => aiHandBack(conversationId), onSuccess: () => { toast.success('The assistant replies here again'); done() }, onError })
  const resolve = useMutation({ mutationFn: () => aiResolve(conversationId), onSuccess: () => { toast.success('Resolved. The assistant answers this customer’s next question'); done() }, onError })
  const status = useMutation({ mutationFn: (p: { id: string; status: TicketStatus }) => inboxTicketUpdate(p.id, { status: p.status }), onSuccess: done, onError })
  const spam = useMutation({
    mutationFn: (on: boolean) => aiMarkSpam(conversationId, on),
    onSuccess: (_, on) => { toast.success(on ? 'Moved to Spam. The assistant does not answer this chat' : 'Not spam. The assistant answers this chat again'); done() },
    onError,
  })
  const s = state.data
  if (!s || (!s.available && s.mode === 'AI' && !s.queue)) return null

  const reply = can('inbox.reply')
  const manage = can('inbox.manage')
  const busy = take.isPending || back.isPending || resolve.isPending || spam.isPending
  // Advance payment and Spam come with SQL 8: the view then carries their fields.
  const spamReady = 'spam_reason' in s
  const human = s.mode === 'HUMAN'
  const paused = !human && !!s.paused_until
  const label = human
    ? (s.handover_by_name ? `${s.handover_by_name} took over` : 'The assistant handed over')
    : paused ? `Paused until ${time(s.paused_until!)}${s.paused_by_name ? `, ${s.paused_by_name} replied` : ''}`
    : s.available ? 'Fullfilio AI replies here' : 'Fullfilio AI is off here'
  const detail = human && s.handover_reason && !s.handover_by_name && s.queue !== 'UNREPLIED' && s.queue !== 'PREORDER' && s.queue !== 'PAYMENT' && s.queue !== 'SPAM' && s.queue !== 'TICKET' ? s.handover_reason
    : !human && s.pending ? (s.pending.kind === 'NEW_ORDER' ? 'Waiting for the customer to confirm an order' : `Waiting for the customer to confirm a change to ${s.pending.order_number}`)
    : !human && s.last_error ? `Last try failed: ${s.last_error}` : null
  const openTicket = s.ticket && s.ticket.status !== 'RESOLVED' ? s.ticket : null

  return (
    <div className="border-b text-xs" role="status">
      <div className={cn('flex min-w-0 items-center gap-2 px-3 py-1.5', human ? 'bg-muted/50' : 'bg-primary/[0.04]')}>
        <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-[5px]', human ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary')}>
          {human ? <Hand className="size-3" /> : <Bot className="size-3" />}
        </span>
        <p className="min-w-0 flex-1 truncate">
          <span className="font-medium">{label}</span>
          {detail && <span className="text-muted-foreground"> · {detail}</span>}
        </p>
        {reply && (human || paused
          ? <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" disabled={busy || !s.available} onClick={() => back.mutate()}>{back.isPending ? <Spinner /> : <Play className="size-3" />} Let AI reply</Button>
          : s.available && <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" disabled={busy} onClick={() => take.mutate()}>{take.isPending ? <Spinner /> : <Hand className="size-3" />} Take over</Button>)}
        {reply && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" className="size-7" aria-label="More for the AI assistant"><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem onClick={() => setTeach(true)}><GraduationCap /> Train this message</DropdownMenuItem>
              {manage && <DropdownMenuItem onClick={() => setTrainImage(true)}><ImagePlus /> Train this image</DropdownMenuItem>}
              {!openTicket && <DropdownMenuItem onClick={() => setTicket(true)}><TicketPlus /> Open a ticket</DropdownMenuItem>}
              {s.queue && s.queue !== 'RESOLVED' && s.queue !== 'SPAM' && <DropdownMenuItem onClick={() => resolve.mutate()}><CircleCheck /> Resolve</DropdownMenuItem>}
              {spamReady && (s.queue === 'SPAM'
                ? <DropdownMenuItem onClick={() => spam.mutate(false)}><Undo2 /> Not spam</DropdownMenuItem>
                : <DropdownMenuItem onClick={() => spam.mutate(true)}><Ban /> Mark as spam</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <QueueLine s={s} reply={reply} busy={busy} onResolve={() => resolve.mutate()} onNotSpam={() => spam.mutate(false)}
        onStatus={(id, next) => status.mutate({ id, status: next })} statusBusy={status.isPending} />
      {teach && <TeachDialog conversationId={conversationId} open={teach} onOpenChange={setTeach} />}
      {trainImage && <TrainImageDialog conversationId={conversationId} open={trainImage} onOpenChange={setTrainImage} />}
      <TicketDialog conversationId={conversationId} open={ticket} onOpenChange={setTicket} onDone={done} />
    </div>
  )
}

/** Where the conversation is in AI Management, when that asks something of the team (or says who resolved it). */
function QueueLine({ s, reply, busy, onResolve, onNotSpam, onStatus, statusBusy }: {
  s: AiConversationView; reply: boolean; busy: boolean; onResolve: () => void; onNotSpam: () => void; onStatus: (id: string, next: TicketStatus) => void; statusBusy: boolean
}) {
  const resolveButton = reply && (
    <Button size="sm" variant="outline" className="h-7 shrink-0 gap-1 px-2 text-xs" disabled={busy} onClick={onResolve}><CircleCheck className="size-3" /> Resolve</Button>
  )
  const row = (children: React.ReactNode, actions?: React.ReactNode) => (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-t px-3 py-1.5">
      <p className="flex min-w-0 flex-1 items-center gap-2">{children}</p>
      {actions}
    </div>
  )
  if (s.queue === 'UNREPLIED') {
    // Why it waits: what happened ("Meta send failed") as a label, then the details in full on hover.
    const why = unrepliedReason(s.unreplied_reason)
    return row(<>
      <Tag tone="attention">Unreplied</Tag>
      {why.kind && <Tag title={why.hint ?? undefined}>{why.kind}</Tag>}
      <span className="min-w-0 truncate text-muted-foreground" title={why.detail || undefined}>
        {s.handoff_sent_at ? `Handoff message sent at ${time(s.handoff_sent_at)}` : 'Waiting for a person'}
        {why.detail ? ` · ${why.detail}` : ''}
      </span>
    </>, resolveButton)
  }
  if (s.queue === 'PREORDER') {
    // The request the assistant wrote down (product, name, mobile, address) is the team's work, so it is shown whole.
    const note = s.preorder_note?.replace(/^Pre-order: /, '')
    return (
      <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1 border-t px-3 py-1.5">
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-2">
            <Tag tone="attention">Pre-order</Tag>
            <span className="min-w-0 truncate text-muted-foreground">{s.queue_at ? `Passed to your team at ${time(s.queue_at)}` : 'Waiting for your team'}</span>
          </p>
          {note && <p className="mt-1 break-words leading-5 text-foreground">{note}</p>}
        </div>
        {resolveButton}
      </div>
    )
  }
  if (s.queue === 'PAYMENT') {
    // What the customer sent (method, transaction ID or last digits, amount): the team checks it against the statement.
    return (
      <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1 border-t px-3 py-1.5">
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-2">
            <Tag tone="attention">Advance payment</Tag>
            <span className="min-w-0 truncate text-muted-foreground">{s.queue_at ? `Sent to your team at ${time(s.queue_at)}` : 'Check the payment'}</span>
          </p>
          {s.payment_note && <p className="mt-1 break-words leading-5 text-foreground">{s.payment_note}</p>}
          <p className="mt-0.5 text-muted-foreground">The screenshot is in the chat below. Check it in your bKash, Nagad or Rocket statement, then reply to the customer.</p>
        </div>
        {resolveButton}
      </div>
    )
  }
  if (s.queue === 'SPAM') {
    return row(<>
      <Tag tone="done">Spam</Tag>
      <span className="min-w-0 truncate text-muted-foreground">{s.spam_reason ?? 'Not a real customer chat'} · the assistant does not answer here</span>
    </>, reply && <Button size="sm" variant="outline" className="h-7 shrink-0 gap-1 px-2 text-xs" disabled={busy} onClick={onNotSpam}><Undo2 className="size-3" /> Not spam</Button>)
  }
  if (s.queue === 'TICKET' && s.ticket) {
    const t = s.ticket
    return row(<>
      <Tag tone="attention">Ticket {t.number}</Tag>
      <span className="min-w-0 truncate text-muted-foreground">{TICKET_KIND_LABEL[t.kind]} · {t.summary}</span>
    </>, <>
      {reply && (
        <Select value={t.status} onValueChange={(v) => onStatus(t.id, v as TicketStatus)} disabled={statusBusy}>
          <SelectTrigger className="h-7 w-[8.5rem] text-xs" aria-label="Ticket status"><SelectValue /></SelectTrigger>
          {/* On hold needs a reason: it is set on the ticket's own page. */}
          <SelectContent>{(Object.keys(TICKET_STATUS_LABEL) as TicketStatus[]).filter((x) => x !== 'ON_HOLD' || t.status === 'ON_HOLD').map((x) => <SelectItem key={x} value={x} disabled={x === 'ON_HOLD'}>{TICKET_STATUS_LABEL[x]}</SelectItem>)}</SelectContent>
        </Select>
      )}
      <Button asChild size="sm" variant="outline" className="h-7 shrink-0 px-2 text-xs"><Link to={`/admin/tickets?t=${t.id}`}>Open ticket</Link></Button>
      {resolveButton}
    </>)
  }
  if (s.queue === 'ORDER_REQUEST' && s.order_request) {
    const o = s.order_request
    return row(<>
      <Tag tone="attention">Order request</Tag>
      <span className="min-w-0 truncate text-muted-foreground"><span className="font-mono text-foreground">{o.number}</span> · <span className="font-mono tabular-nums">{formatMoney(o.total)}</span> · {o.approved ? 'Approved' : 'Waiting for approval in Web Orders'}</span>
    </>, <>
      <Button asChild size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs"><Link to={`/admin/orders/${o.id}`}>Open order <ExternalLink className="size-3" /></Link></Button>
      {resolveButton}
    </>)
  }
  if (s.queue === 'RESOLVED') {
    return row(<>
      <Tag tone="done">Resolved</Tag>
      <span className="min-w-0 truncate text-muted-foreground">
        {s.resolved_by_name ? `by ${s.resolved_by_name}` : 'Answered by the assistant'}
        {s.ticket ? ` · ticket ${s.ticket.number} ${TICKET_STATUS_LABEL[s.ticket.status].toLowerCase()}` : ''}
        {s.order_request ? ` · order ${s.order_request.number}` : ''}
      </span>
    </>)
  }
  return null
}

const KINDS = Object.keys(TICKET_KIND_LABEL) as TicketKind[]

/** A team member opens a ticket for the customer's problem; the assistant stays quiet in the chat while it is open. */
function TicketDialog({ conversationId, open, onOpenChange, onDone }: { conversationId: string; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [kind, setKind] = useState<TicketKind>('DAMAGED')
  const [summary, setSummary] = useState('')
  const create = useMutation({
    mutationFn: () => inboxTicketCreate({ conversation_id: conversationId, kind, summary: summary.trim() }),
    onSuccess: (t) => { toast.success(`Ticket ${t.number} opened`); setSummary(''); onOpenChange(false); onDone() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Open a ticket</DialogTitle>
          <DialogDescription>For a problem the customer reported. The conversation moves to Tickets and the assistant stays quiet there until it is resolved.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="ticket-kind">Problem</Label>
            <Select value={kind} onValueChange={(v) => setKind(v as TicketKind)}>
              <SelectTrigger id="ticket-kind" className="mt-1 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{KINDS.map((k) => <SelectItem key={k} value={k}>{TICKET_KIND_LABEL[k]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="ticket-summary">What happened</Label>
            <Textarea id="ticket-summary" rows={3} maxLength={1000} className="mt-1" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="The ring arrived with a broken stone" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button disabled={create.isPending || !summary.trim()} onClick={() => create.mutate()}>{create.isPending && <Spinner />} Open ticket</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
