import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, Hand, Play } from 'lucide-react'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/auth-context'
import { aiConversation, aiHandBack, aiTakeOver } from '@/services/ai-assistant'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/**
 * Who answers this customer: the AI assistant, or the team. One quiet line under the conversation's header, with
 * Take over (the assistant stops here until someone lets it reply again) or Let AI reply. Shown only where the
 * assistant works (its channel is on) or once someone took the conversation over.
 */
export function AiBar({ conversationId }: { conversationId: string }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const state = useQuery({ queryKey: ['ai-conversation', conversationId], queryFn: () => aiConversation(conversationId), refetchInterval: 10_000 })
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['ai-conversation', conversationId] })
    void qc.invalidateQueries({ queryKey: ['inbox-thread', conversationId] })
    void qc.invalidateQueries({ queryKey: ['inbox-list'] })
  }
  const take = useMutation({ mutationFn: () => aiTakeOver(conversationId), onSuccess: () => { toast.success('You have this conversation; the assistant stays quiet here'); done() }, onError: (e) => toast.error(toUserMessage(e)) })
  const back = useMutation({ mutationFn: () => aiHandBack(conversationId), onSuccess: () => { toast.success('The assistant replies here again'); done() }, onError: (e) => toast.error(toUserMessage(e)) })
  const s = state.data
  if (!s || (!s.available && s.mode === 'AI')) return null

  const busy = take.isPending || back.isPending
  const human = s.mode === 'HUMAN'
  const paused = !human && !!s.paused_until
  const label = human
    ? (s.handover_by_name ? `${s.handover_by_name} took over` : 'The assistant handed over')
    : paused ? `Paused until ${time(s.paused_until!)}${s.paused_by_name ? `, ${s.paused_by_name} replied` : ''}`
    : 'The AI assistant replies here'
  const detail = human && s.handover_reason && !s.handover_by_name ? s.handover_reason
    : !human && s.pending ? (s.pending.kind === 'NEW_ORDER' ? 'Waiting for the customer to confirm an order' : `Waiting for the customer to confirm a change to ${s.pending.order_number}`)
    : !human && s.last_error ? `Last try failed: ${s.last_error}` : null

  return (
    <div className={cn('flex min-w-0 items-center gap-2 border-b px-3 py-1.5 text-xs', human ? 'bg-muted/50' : 'bg-primary/[0.04]')} role="status">
      <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-[5px]', human ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary')}>
        {human ? <Hand className="size-3" /> : <Bot className="size-3" />}
      </span>
      <p className="min-w-0 flex-1 truncate">
        <span className="font-medium">{label}</span>
        {detail && <span className="text-muted-foreground"> · {detail}</span>}
      </p>
      {can('inbox.reply') && (human || paused
        ? <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" disabled={busy} onClick={() => back.mutate()}>{back.isPending ? <Spinner /> : <Play className="size-3" />} Let AI reply</Button>
        : <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" disabled={busy} onClick={() => take.mutate()}>{take.isPending ? <Spinner /> : <Hand className="size-3" />} Take over</Button>)}
    </div>
  )
}
