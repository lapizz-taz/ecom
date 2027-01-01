import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CornerUpLeft,  AlertCircle, ArrowLeft, Check, CheckCheck, CircleCheck, Clock, Copy, ExternalLink, FileText, GraduationCap, ImagePlus, MapPin, MoreVertical, PanelRight, Pin, PinOff, Reply,
  Mic, RotateCcw, Star, Trash2, UserRound,
} from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { friendlySendError } from './send-error'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useAuth } from '@/features/auth/auth-context'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { aiConversation } from '@/services/ai-assistant'
import { type Attachment, type ConversationStatus, inboxMarkRead, inboxStaff, type InboxMessage, type InboxThread, inboxThread, inboxUpdate, whatsappMedia } from '@/services/inbox'
import { AI_NAME } from '@/features/ai-messaging/ai-controls'
import { AdCard } from './ad-card'
import { AiBar } from './ai-bar'
import { ChatActions } from './chat-actions'
import { discard, type PendingMessage, pendingFor, retry, settle, useOutbox } from './outbox'
import { Composer } from './composer'
import { type Replied, repliedTo } from './replied'
import { TeachDialog } from './teach-dialog'
import { TrainImageDialog } from './train-image'
import { waitingMessages } from './unreplied'
import { ChatAvatar, dayLabel, PLATFORM } from './ui'
import { Expand } from '@/components/ui/expand'

const STATUS_LABEL: Record<ConversationStatus, string> = { OPEN: 'Open', FOLLOW_UP: 'Follow-up', DONE: 'Done' }

// Move to Done when I reply (24 Dec 2026, the owner: "when I reply it goes to Done by itself, and when the customer
// writes again it comes back to the inbox"). A customer message already reopens a Done chat (the database does it);
// this is the other half. On by default, one choice per device, in the chat's ⋯ menu.
const DONE_AFTER_REPLY = 'inbox-done-after-reply'
export function doneAfterReply(): boolean {
  try { return localStorage.getItem(DONE_AFTER_REPLY) !== '0' } catch { return true }
}
function setDoneAfterReply(on: boolean) {
  try { localStorage.setItem(DONE_AFTER_REPLY, on ? '1' : '0') } catch { /* the choice is only for this device */ }
}

export function Thread({ id, onBack, onTogglePanel, draft, onDraft, onInsert, onOrderDraft }: {
  id: string
  onBack: () => void
  onTogglePanel: () => void
  draft: string | null
  onDraft: () => void
  /** Puts text into the message box (order status, invoice). */
  onInsert: (text: string) => void
  onOrderDraft: () => void
}) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const [teachFrom, setTeachFrom] = useState<string | null>(null)
  const [trainImage, setTrainImage] = useState<string | null>(null)
  const thread = useQuery({ queryKey: ['inbox-thread', id], queryFn: () => inboxThread(id), refetchInterval: 5_000 })
  const staff = useQuery({ queryKey: ['inbox-staff'], queryFn: inboxStaff, staleTime: 5 * 60_000 })
  const [older, setOlder] = useState<InboxMessage[]>([])
  const [replyTo, setReplyTo] = useState<InboxMessage | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const pinnedToBottom = useRef(true)

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['inbox-thread', id] })
    void qc.invalidateQueries({ queryKey: ['inbox-list'] })
    void qc.invalidateQueries({ queryKey: ['inbox-overview'] })
  }
  const update = useMutation({
    mutationFn: (patch: Parameters<typeof inboxUpdate>[1]) => inboxUpdate(id, patch),
    onSuccess: refresh,
    onError: (e) => toast.error(toUserMessage(e)),
  })

  const [autoDone, setAutoDone] = useState(doneAfterReply)
  const onReplied = () => {
    const before = thread.data?.conversation.status
    if (!autoDone || !before || before === 'DONE') return
    update.mutate({ status: 'DONE' }, {
      onSuccess: () => toast.success('Moved to Done', {
        description: 'It comes back to Open when the customer writes again.',
        action: { label: 'Undo', onClick: () => update.mutate({ status: before }) },
      }),
    })
  }

  useEffect(() => {
    setOlder([])
    setReplyTo(null)
    setTeachFrom(null)
    setTrainImage(null)
    pinnedToBottom.current = true
  }, [id])
  const c = thread.data?.conversation
  // Opening a conversation marks it read.
  useEffect(() => {
    if (c && c.unread_count > 0) void inboxMarkRead(id).then(() => {
      void qc.invalidateQueries({ queryKey: ['inbox-list'] })
      void qc.invalidateQueries({ queryKey: ['inbox-overview'] })
    })
  }, [c, id, qc])

  const messages = useMemo(() => [...older, ...(thread.data?.messages ?? [])], [older, thread.data])
  // Messages the team sent that are still going (or were not sent): shown after the chat's own, until its copy arrives.
  const outbox = useOutbox()
  const serverIds = useMemo(() => new Set(messages.map((m) => m.id)), [messages])
  const pending = useMemo(() => (outbox.length ? pendingFor(id, serverIds) : []), [outbox, id, serverIds])
  useEffect(() => { settle(id, serverIds) }, [id, serverIds])
  // A chat that waits in AI Management → Unreplied: the customer messages still without an answer are marked, and a
  // reply can be sent as "still checking" (it stays in Unreplied). The same data as the bar above the chat.
  const ai = useQuery({ queryKey: ['ai-conversation', id], queryFn: () => aiConversation(id), refetchInterval: 10_000 })
  const unreplied = ai.data?.queue === 'UNREPLIED'
  const waiting = unreplied ? waitingMessages(messages) : new Set<string>()
  const last = pending.at(-1)?.localId ?? messages.at(-1)?.id
  // Sending scrolls to the new message, as in any chat app.
  const sentCount = pending.length
  useLayoutEffect(() => { if (sentCount) pinnedToBottom.current = true }, [sentCount])
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && pinnedToBottom.current) el.scrollTop = el.scrollHeight
  }, [last, id])

  const loadOlder = async () => {
    const first = messages[0]
    if (!first) return
    const el = scroller.current
    const before = el?.scrollHeight ?? 0
    const page = await inboxThread(id, first.created_at)
    setOlder((o) => [...page.messages, ...o])
    requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - before })
  }

  if (thread.isLoading || !c) return <div className="flex h-full items-center justify-center"><Spinner /></div>
  if (thread.error) return <div className="p-6 text-sm text-destructive">{toUserMessage(thread.error)}</div>

  const hasMore = older.length ? true : thread.data!.has_more
  const outsideWindow = c.kind === 'MESSAGE' && c.last_customer_message_at
    && Date.now() - Date.parse(c.last_customer_message_at) > 24 * 3600_000
  const disabled = c.channel_status === 'DISCONNECTED' ? 'This channel is disconnected. Connect it again under Messaging → Channels to reply.' : null

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <header className="flex min-w-0 items-center gap-1.5 border-b px-2 py-2 sm:gap-2 sm:px-3">
        <Button size="icon-sm" variant="ghost" className="lg:hidden" onClick={onBack} aria-label="Back to conversations"><ArrowLeft /></Button>
        <ChatAvatar name={c.customer_name} src={c.customer_avatar} conversationId={c.id} platform={c.platform} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{c.customer_name ?? c.customer_phone ?? 'Customer'}</p>
          <p className="truncate text-xs text-muted-foreground">
            {c.kind === 'COMMENT' ? 'Comment' : PLATFORM[c.platform].label} · {c.channel_name}
            {c.assigned_name && <> · <UserRound className="inline size-3" /> {c.assigned_name}</>}
          </p>
        </div>
        {c.status !== 'DONE' && (
          <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2 text-xs" onClick={() => update.mutate({ status: 'DONE' })} aria-label="Done"><CircleCheck className="size-4" /> <span className="hidden sm:inline">Done</span></Button>
        )}
        <Button size="icon-sm" variant="ghost" className="hidden sm:inline-flex" aria-label={c.starred ? 'Unstar' : 'Star'} onClick={() => update.mutate({ starred: !c.starred })}>
          <Star className={cn(c.starred && 'fill-amber-400 text-amber-400')} />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2 text-xs" aria-label={`Status: ${STATUS_LABEL[c.status]}`}>
              <span className={cn('size-2 rounded-full', c.status === 'OPEN' ? 'bg-emerald-500' : c.status === 'FOLLOW_UP' ? 'bg-amber-500' : 'bg-muted-foreground')} />
              <span className="hidden sm:inline">{STATUS_LABEL[c.status]}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup value={c.status} onValueChange={(v) => update.mutate({ status: v as ConversationStatus })}>
              {(Object.keys(STATUS_LABEL) as ConversationStatus[]).map((s) => <DropdownMenuRadioItem key={s} value={s}>{STATUS_LABEL[s]}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="More"><MoreVertical /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>Assign to</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={c.assigned_to ?? ''} onValueChange={(v) => update.mutate({ assigned_to: v || null })}>
              <DropdownMenuRadioItem value="">Nobody</DropdownMenuRadioItem>
              {staff.data?.map((s) => <DropdownMenuRadioItem key={s.id} value={s.id}>{s.full_name ?? 'Staff'}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => update.mutate({ unread: true })}>Mark as unread</DropdownMenuItem>
            {c.kind === 'MESSAGE' && (
              <DropdownMenuCheckboxItem checked={autoDone} onSelect={(e) => e.preventDefault()}
                onCheckedChange={(v) => { setAutoDone(!!v); setDoneAfterReply(!!v) }}>
                Move to Done when I reply
              </DropdownMenuCheckboxItem>
            )}
            <DropdownMenuItem className="sm:hidden" onClick={() => update.mutate({ starred: !c.starred })}>{c.starred ? 'Unstar' : 'Star'}</DropdownMenuItem>
            {c.post?.url && <DropdownMenuItem asChild><a href={c.post.url} target="_blank" rel="noreferrer">Open the post <ExternalLink className="ml-auto" /></a></DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="icon-sm" variant="ghost" aria-label="Customer details" onClick={onTogglePanel}><PanelRight /></Button>
      </header>
      {c.kind === 'MESSAGE' && <AiBar conversationId={c.id} />}
      {c.kind === 'MESSAGE' && c.ad_referral && <AdCard referral={c.ad_referral} at={c.ad_referral_at} />}

      {thread.data!.pinned && (
        <button type="button" onClick={() => document.getElementById(`msg-${thread.data!.pinned!.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2 text-left text-xs">
          <Pin className="size-3.5 shrink-0" />
          <span className="font-medium">Pinned</span>
          <span className="line-clamp-1 flex-1 text-muted-foreground">{thread.data!.pinned.body}</span>
        </button>
      )}
      {c.kind === 'COMMENT' && (
        <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2 text-xs">
          <span className="text-muted-foreground">Comment on</span>
          <span className="line-clamp-1 flex-1 font-medium">{c.post?.title || (c.post?.type === 'REELS' ? 'a Reel' : 'a post or ad')}</span>
          {c.post?.url && <a href={c.post.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">Open <ExternalLink className="size-3" /></a>}
        </div>
      )}

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
        onScroll={(e) => { const el = e.currentTarget; pinnedToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
        {hasMore && (
          <div className="mb-4 flex justify-center"><Button size="sm" variant="outline" className="h-7 text-xs" onClick={loadOlder}>Load earlier messages</Button></div>
        )}
        <div className="space-y-1.5">
          {messages.map((m, i) => {
            const waits = waiting.has(m.id)
            const newDay = i === 0 || new Date(messages[i - 1].created_at).toDateString() !== new Date(m.created_at).toDateString()
            // A turn that hands the chat over is recorded as the handoff throughout (the customer still waits); the store's
            // handoff message is its last part, and only that one is labelled (a ticket's answer above it is the assistant's).
            const next = messages[i + 1]
            const handoff = m.auto_kind === 'AI_HANDOFF' && !(next?.direction === 'OUT' && next.auto_kind === 'AI_HANDOFF')
            return (
              <Fragment key={m.id}>
                {newDay && <div className="my-4 flex justify-center"><span className="rounded-full bg-muted px-3 py-0.5 text-[11px] text-muted-foreground">{dayLabel(m.created_at)}</span></div>}
                <Bubble m={m} channelId={c.channel_id} platform={c.platform} pinned={c.pinned_message_id === m.id} customerName={c.customer_name} handoff={handoff} waiting={waits}
                  replied={repliedTo(m, messages)}
                  onReply={() => setReplyTo(m)} onPin={() => update.mutate({ pinned_message_id: c.pinned_message_id === m.id ? null : m.id })}
                  onTeach={c.kind === 'MESSAGE' && can('inbox.reply') && m.direction === 'OUT' && m.body && m.auto_kind !== 'AI_HANDOFF' ? () => setTeachFrom(m.id) : undefined}
                  onTrainImage={c.kind === 'MESSAGE' && can('inbox.manage') && m.direction === 'IN' && m.attachments.some((a) => a.type === 'image') ? () => setTrainImage(m.id) : undefined} />
              </Fragment>
            )
          })}
          {pending.map((p) => <PendingBubble key={p.localId} p={p} platform={c.platform} />)}
        </div>
      </div>

      <ChatActions data={thread.data!} onInsert={onInsert} onOrderDraft={onOrderDraft} onTogglePanel={onTogglePanel} />
      <Composer conversationId={id} kind={c.kind} unreplied={unreplied} replyTo={replyTo} onClearReply={() => setReplyTo(null)} onSent={refresh} onReplied={onReplied} draft={draft} onDraft={onDraft}
        disabled={disabled ?? (outsideWindow && c.platform === 'WHATSAPP' ? 'More than 24 hours since the customer last wrote: WhatsApp only allows approved templates now. Ask them to message again.' : null)} />
      {outsideWindow && c.platform !== 'WHATSAPP' && !disabled && (
        <p className="border-t bg-muted/40 px-4 py-1.5 text-[11px] text-muted-foreground">
          <Clock className="mr-1 inline size-3" />More than 24 hours since the customer last wrote. Replies go as a human-agent message (allowed for 7 days).
        </p>
      )}
      {teachFrom && <TeachDialog conversationId={id} open={!!teachFrom} onOpenChange={(o) => !o && setTeachFrom(null)} answerId={teachFrom} />}
      {trainImage && <TrainImageDialog conversationId={id} open={!!trainImage} onOpenChange={(o) => !o && setTrainImage(null)} messageId={trainImage} />}
    </div>
  )
}

function Bubble({ m, channelId, platform, pinned, customerName, handoff, waiting, replied, onReply, onPin, onTeach, onTrainImage }: {
  /** Which app the chat is on (Facebook, Instagram, WhatsApp), named in a failed message's explanation. */
  platform?: string
  /** The message this one was a reply to (Messenger's and WhatsApp's reply), for the quote above it. */
  replied?: Replied | null
  m: InboxMessage; channelId: string; pinned: boolean; customerName: string | null; onReply: () => void; onPin: () => void
  /** A customer message still waiting for an answer, in a chat that waits in Unreplied. */
  waiting?: boolean
  /** The store's handoff message (the last part of a turn that handed the chat to the team). */
  handoff: boolean
  /** Save this reply as an approved answer for the assistant. */
  onTeach?: () => void
  /** Link this customer photo to the product it shows. */
  onTrainImage?: () => void
}) {
  const out = m.direction === 'OUT'
  const time = new Date(m.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return (
    <div id={`msg-${m.id}`} className={cn('group flex items-end gap-2 rounded-lg transition-colors data-[found=true]:bg-primary/10', out ? 'justify-end' : 'justify-start')}>
      {out && <Actions onReply={onReply} onPin={onPin} pinned={pinned} body={m.body} onTeach={onTeach} />}
      <div className={cn('max-w-[78%] space-y-1 sm:max-w-[65%]')}>
        {replied && <RepliedQuote replied={replied} channelId={channelId} out={out} customerName={customerName} />}
        <div className={cn('rounded-2xl px-3.5 py-2 text-sm', out ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-muted',
          m.status === 'FAILED' && 'bg-destructive/10 text-foreground ring-1 ring-destructive/40', pinned && 'ring-2 ring-amber-400/60',
          waiting && !pinned && 'ring-2 ring-primary/50')} data-waiting={waiting ? 'true' : undefined}>
          {m.attachments.length > 0 && <div className={cn('space-y-1.5', m.body && 'mb-1.5')}>{m.attachments.map((a, i) => <AttachmentView key={i} a={a} channelId={channelId} out={out} />)}</div>}
          {m.body && <p className="break-words whitespace-pre-wrap">{m.body}</p>}
          {m.transcript && <p className="mt-1 border-l-2 border-foreground/15 pl-2 text-[13px] break-words text-muted-foreground" title="What the voice note says, written down by the AI assistant">“{m.transcript}”</p>}
        </div>
        <div className={cn('flex items-center gap-1 px-1 text-[10px] text-muted-foreground', out && 'justify-end')}>
          {out && m.sender_name && <span>{m.sender_name === 'AI assistant' ? AI_NAME : m.sender_name} ·</span>}
          {handoff && <span title="Sent when the assistant handed the chat to your team; the customer still waits for a person">Handoff message ·</span>}
          {!out && m.sender_name && m.sender_name !== customerName && <span>{m.sender_name} ·</span>}
          {m.ai_photo === 'UNIDENTIFIED' && (
            <span className="font-medium text-amber-600 dark:text-amber-400" data-testid="photo-unidentified" title="The AI could not match this photo to one of your products, so it said nothing about it and the chat came to your team">
              Unable to identify{onTrainImage ? <> · <button type="button" className="underline underline-offset-2" onClick={onTrainImage}>Train this image</button></> : null} ·
            </span>
          )}
          {m.ai_photo === 'TRAINED' && <span title="Your team told the AI which product this photo shows">Trained image ·</span>}
          {waiting && <span className="font-medium text-primary" title="The customer still waits for an answer to this">Waiting for an answer ·</span>}
          {out && m.holding && <span title="Sent as “still checking”: the customer’s question stays in Unreplied">Still checking ·</span>}
          <span>{time}</span>
          {out && <StatusTick status={m.status} />}
          {pinned && <Pin className="size-3" />}
        </div>
        {m.status === 'FAILED' && m.error && <SendErrorNote error={m.error} platform={platform} byAi={m.sender_name === 'AI assistant'} out={out} />}
      </div>
      {!out && <Actions onReply={onReply} onPin={onPin} pinned={pinned} body={m.body} onTrainImage={onTrainImage} />}
    </div>
  )
}

function Actions({ onReply, onPin, pinned, body, onTeach, onTrainImage }: { onReply: () => void; onPin: () => void; pinned: boolean; body: string | null; onTeach?: () => void; onTrainImage?: () => void }) {
  return (
    <div className="mb-5 flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
      {onTeach && <Button size="icon-sm" variant="ghost" className="size-6" aria-label="Train this message" title="Train this message" onClick={onTeach}><GraduationCap className="size-3.5" /></Button>}
      {onTrainImage && <Button size="icon-sm" variant="ghost" className="size-6" aria-label="Train this image" title="Train this image" onClick={onTrainImage}><ImagePlus className="size-3.5" /></Button>}
      <Button size="icon-sm" variant="ghost" className="size-6" aria-label="Reply" onClick={onReply}><Reply className="size-3.5" /></Button>
      <Button size="icon-sm" variant="ghost" className="size-6" aria-label={pinned ? 'Unpin' : 'Pin'} onClick={onPin}>{pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}</Button>
      {body && <Button size="icon-sm" variant="ghost" className="size-6" aria-label="Copy" onClick={() => { void navigator.clipboard.writeText(body).then(() => toast.success('Copied')).catch(() => undefined) }}><Copy className="size-3.5" /></Button>}
    </div>
  )
}

/** A message the team just sent: in the chat at once, a clock while it goes, "Not sent" with Retry if Meta refused it. */
export function PendingBubble({ p, platform }: { p: PendingMessage; platform?: string }) {
  const failed = p.status === 'FAILED'
  const time = new Date(p.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const v = p.preview
  return (
    <div className="group flex items-end justify-end gap-2" data-testid="pending-message" data-status={p.status}>
      <div className="max-w-[78%] space-y-1 sm:max-w-[65%]">
        {p.replyTo && (
          <div className="ml-auto max-w-full rounded-lg border-l-2 border-primary/50 bg-muted/60 px-2.5 py-1 text-xs text-muted-foreground">
            <span className="line-clamp-1">{p.replyTo.body || 'Attachment'}</span>
          </div>
        )}
        <div className={cn('rounded-2xl rounded-br-md px-3.5 py-2 text-sm', failed ? 'bg-destructive/10 text-foreground ring-1 ring-destructive/40' : 'bg-primary text-primary-foreground')}>
          {v && (
            <div className={cn(p.body && 'mb-1.5')}>
              {v.type === 'image' && v.url ? <img src={v.url} alt="" className="max-h-64 rounded-lg object-cover" />
                : v.type === 'video' && v.url ? <video src={v.url} className="max-h-64 rounded-lg" muted />
                : <span className="inline-flex items-center gap-1.5 text-xs opacity-90">{v.type === 'audio' ? <><Mic className="size-3.5" /> Voice message</> : <><FileText className="size-3.5" /> {v.name ?? 'File'}</>}</span>}
            </div>
          )}
          {p.body && <p className="break-words whitespace-pre-wrap">{p.body}</p>}
        </div>
        <div className="flex items-center justify-end gap-1 px-1 text-[10px] text-muted-foreground">
          {p.holding && <span>Still checking ·</span>}
          <span>{time}</span>
          {failed ? <AlertCircle className="size-3 text-destructive" aria-label="Not sent" />
            : p.status === 'SENT' ? <Check className="size-3.5" aria-label="Sent" />
            : <Clock className="size-3" aria-label="Sending" />}
        </div>
        {failed && (
          <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 px-1 text-[11px]">
            <span className="text-destructive">{p.error ? friendlySendError(p.error, platform, false).text : 'Not sent.'}</span>
            <button type="button" className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline" onClick={() => retry(p.localId)}>
              <RotateCcw className="size-3" /> Retry
            </button>
            <button type="button" className="inline-flex items-center gap-1 text-muted-foreground underline-offset-2 hover:underline" onClick={() => discard(p.localId)}>
              <Trash2 className="size-3" /> Delete
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function StatusTick({ status }: { status: InboxMessage['status'] }) {
  if (status === 'READ') return <CheckCheck className="size-3.5 text-sky-500" aria-label="Seen" />
  if (status === 'DELIVERED') return <CheckCheck className="size-3.5" aria-label="Delivered" />
  if (status === 'FAILED') return <AlertCircle className="size-3 text-destructive" aria-label="Not sent" />
  return <Check className="size-3.5" aria-label="Sent" />
}

// Only types the browser shows passively may open in a tab; anything else (HTML,
// SVG, scripts) is kept as a plain download so a customer's file cannot run here.
const PASSIVE_MIME = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf)$/i
const safeMime = (mime: string | undefined) => (mime && PASSIVE_MIME.test(mime.split(';')[0].trim()) ? mime.split(';')[0].trim() : 'application/octet-stream')
const safeHref = (url: string) => (/^(https:|blob:)/i.test(url) ? url : undefined)

/** WhatsApp files are fetched through the store's token when shown. */
export function useMediaUrl(a: Attachment, channelId: string) {
  const q = useQuery({
    queryKey: ['wa-media', a.media_id], enabled: !a.url && !!a.media_id, staleTime: Infinity, retry: false,
    queryFn: async () => {
      const r = await whatsappMedia(channelId, a.media_id!)
      const bytes = Uint8Array.from(atob(r.data), (ch) => ch.charCodeAt(0))
      return URL.createObjectURL(new Blob([bytes], { type: safeMime(r.mime) }))
    },
  })
  return { url: a.url ?? q.data, loading: q.isLoading && !!a.media_id && !a.url, error: q.error }
}

/**
 * The message this one answers, as a small quote above it: who wrote it, its photo (small) and its words or the
 * product the photo shows. Pressing it goes to that message in the chat and marks it for a moment.
 */
function RepliedQuote({ replied, channelId, out, customerName }: { replied: Replied; channelId: string; out: boolean; customerName: string | null }) {
  const image = replied.message?.attachments.find((a) => a.type === 'image')
  const go = () => {
    const el = replied.message ? document.getElementById(`msg-${replied.message.id}`) : null
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.setAttribute('data-found', 'true')
    window.setTimeout(() => el.removeAttribute('data-found'), 1600)
  }
  return (
    <button type="button" onClick={go} disabled={!replied.message} data-testid="replied-quote"
      aria-label={`Reply to: ${replied.text}`}
      className={cn('flex w-full max-w-full items-center gap-2 rounded-md border-l-2 px-2 py-1.5 text-left text-[11px] text-muted-foreground',
        replied.message && 'hover:bg-muted', out ? 'ml-auto border-primary/60 bg-primary/5' : 'border-muted-foreground/40 bg-muted/60')}>
      {image && <QuoteThumb a={image} channelId={channelId} />}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 font-medium text-foreground/80"><CornerUpLeft className="size-3 shrink-0" /> Reply to {replied.from === 'IN' ? (customerName ?? 'the customer') : 'your message'}</span>
        <span className="line-clamp-2 break-words">{replied.text}</span>
      </span>
    </button>
  )
}

function QuoteThumb({ a, channelId }: { a: Attachment; channelId: string }) {
  const media = useMediaUrl(a, channelId)
  const url = media.url ? safeHref(media.url) : undefined
  if (!url) return <span className="flex size-10 shrink-0 items-center justify-center rounded bg-background/60"><FileText className="size-3.5" /></span>
  return <img src={url} alt="" className="size-10 shrink-0 rounded object-cover" loading="lazy" />
}

function AttachmentView({ a, channelId, out }: { a: Attachment; channelId: string; out: boolean }) {
  const media = useMediaUrl(a, channelId)
  const { loading, error } = media
  const url = media.url ? safeHref(media.url) : undefined
  if (a.type === 'location') {
    return <a href={`https://maps.google.com/?q=${a.lat},${a.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline"><MapPin className="size-3.5" /> Location</a>
  }
  if (loading) return <div className="flex h-24 w-40 items-center justify-center rounded-lg bg-background/40"><Spinner /></div>
  if (!url) {
    return <span className="inline-flex items-center gap-1.5 text-xs opacity-80"><FileText className="size-3.5" /> {a.name ?? a.type}{error ? ' (could not load)' : ''}</span>
  }
  if (a.type === 'image' || a.type === 'sticker') {
    return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={a.name ?? ''} className={cn('max-h-64 rounded-lg object-cover', a.type === 'sticker' && 'max-h-28 bg-transparent')} loading="lazy" /></a>
  }
  if (a.type === 'audio') return <audio src={url} controls className="h-9 w-56 max-w-full" preload="none" />
  if (a.type === 'video') return <video src={url} controls className="max-h-64 rounded-lg" preload="metadata" />
  return (
    <a href={url} download={a.name ?? 'file'} target="_blank" rel="noreferrer" className={cn('flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs underline-offset-2 hover:underline', out ? 'bg-primary-foreground/10' : 'bg-background/60')}>
      <FileText className="size-4 shrink-0" /> <span className="truncate">{a.name ?? 'File'}</span>
    </a>
  )
}

export type { InboxThread }

/** Why a message did not go, in plain words; Meta's own words and numbers behind Details (for support). */
function SendErrorNote({ error, platform, byAi, out }: { error: string; platform?: string; byAi: boolean; out: boolean }) {
  const [open, setOpen] = useState(false)
  const { text, details } = friendlySendError(error, platform, byAi)
  return (
    <div className={cn('max-w-full px-1 text-[12px] leading-snug text-destructive', out && 'text-right')} data-testid="send-error">
      <p className={cn('inline-flex items-start gap-1 text-left', out && 'justify-end')}>
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
        <span>
          {text}
          {details && (
            <> <button type="button" onClick={() => setOpen((v) => !v)} className="text-muted-foreground underline underline-offset-2 hover:text-foreground" aria-expanded={open}>
              {open ? 'Hide details' : 'Details'}
            </button></>
          )}
        </span>
      </p>
      {details && <Expand open={open}><p className="mt-1 text-left font-mono text-[10.5px] break-words text-muted-foreground select-all">{details}</p></Expand>}
    </div>
  )
}
