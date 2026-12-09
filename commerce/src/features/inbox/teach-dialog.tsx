import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { aiTrainMessage, EXAMPLE_CATEGORIES } from '@/services/ai-assistant'
import { type InboxMessage, inboxThread } from '@/services/inbox'

const words = (m: InboxMessage) => (m.body?.trim() || m.transcript?.trim() || '')
const wordCount = (m: InboxMessage) => words(m).split(/\s+/).filter(Boolean).length

/**
 * The customer's question behind a reply: of their messages since the last real answer before it (a handoff message
 * is not one), the one with the most words, so "Do you ship to Japan?" wins over the "hello?" sent after it.
 */
function questionFor(messages: InboxMessage[], answer: InboxMessage | undefined): InboxMessage | undefined {
  const before = answer ? messages.filter((m) => m.created_at <= answer.created_at && m.id !== answer.id) : messages
  const lastAnswer = [...before].reverse().find((m) => m.direction === 'OUT' && m.auto_kind !== 'AI_HANDOFF')
  const block = before.filter((m) => m.direction === 'IN' && (!lastAnswer || m.created_at > lastAnswer.created_at))
  const pool = block.length ? block : before.filter((m) => m.direction === 'IN').slice(-1)
  return pool.reduce<InboxMessage | undefined>((best, m) => (!best || wordCount(m) >= wordCount(best) ? m : best), undefined)
}
const time = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/**
 * Train this message: from a real conversation, pick what the customer asked and the reply the AI gave, write the
 * answer it should have given, say why and what it is about, and keep it as a Draft or approve it. An approved answer
 * joins the training draft and answers customers once that training is published; a team member who is not a manager
 * suggests one for a manager to approve. Prices and stock are never taken from an answer: the agent reads them fresh.
 */
export function TeachDialog({ conversationId, open, onOpenChange, answerId, questionId }: {
  conversationId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Start from this reply (and the customer's message before it). */
  answerId?: string | null
  questionId?: string | null
}) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const manager = can('inbox.manage')
  const thread = useQuery({ queryKey: ['inbox-thread', conversationId], queryFn: () => inboxThread(conversationId), enabled: open })
  const messages = useMemo(() => (thread.data?.messages ?? []).filter((m) => words(m) && m.status !== 'FAILED'), [thread.data])
  const questions = messages.filter((m) => m.direction === 'IN').slice(-8).reverse()
  const [qId, setQId] = useState<string | null>(null)
  const [aId, setAId] = useState<string | null>(null)
  const [question, setQuestion] = useState('')
  const [reply, setReply] = useState('')
  const [note, setNote] = useState('')
  const [category, setCategory] = useState('OTHER')

  // Start where the team member pointed: a reply and the customer's message before it, or the latest question.
  useEffect(() => {
    if (!open || !messages.length) return
    const answer = answerId ? messages.find((m) => m.id === answerId && m.direction === 'OUT') : undefined
    const q = (questionId && messages.find((m) => m.id === questionId)) || questionFor(messages, answer)
    const a = answer ?? (q ? messages.find((m) => m.direction === 'OUT' && m.created_at > q.created_at && m.auto_kind !== 'AI_HANDOFF') : undefined)
    setQId(q?.id ?? null)
    setQuestion(q ? words(q) : '')
    setAId(a?.id ?? null)
    setReply(a ? words(a) : '')
    setNote('')
    setCategory('OTHER')
  }, [open, messages, answerId, questionId])

  const qMsg = messages.find((m) => m.id === qId)
  const replies = messages.filter((m) => m.direction === 'OUT' && m.auto_kind !== 'AI_HANDOFF' && (!qMsg || m.created_at >= qMsg.created_at)).slice(0, 6)
  const ready = !!question.trim() && !!reply.trim()
  const save = useMutation({
    mutationFn: (status: 'DRAFT' | 'APPROVED') => aiTrainMessage({ conversation_id: conversationId, question_message_id: qId, answer_message_id: aId,
      customer_text: question.trim(), reply_text: reply.trim(), explanation: note.trim() || undefined, category, status }),
    onSuccess: (e) => {
      toast.success(e.status === 'DRAFT' ? 'Saved as a draft. It changes nothing until you approve it'
        : e.status === 'SUGGESTED' ? 'Suggested. A manager approves it under AI Knowledge'
        : 'Approved. It answers customers once you publish the training (AI Trainer)')
      void qc.invalidateQueries({ queryKey: ['ai-examples'] })
      void qc.invalidateQueries({ queryKey: ['ai-settings'] })
      void qc.invalidateQueries({ queryKey: ['ai-unanswered'] })
      void qc.invalidateQueries({ queryKey: ['ai-training'] })
      onOpenChange(false)
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Train this message</DialogTitle>
          <DialogDescription>
            Pick what the customer asked and the reply that went out, then write the answer the AI should give. It uses your answer as a guide for
            similar questions, and still checks prices and stock fresh each time.
            {!manager && ' A manager approves it before the AI uses it.'}
          </DialogDescription>
        </DialogHeader>
        {thread.isLoading ? (
          <div className="flex justify-center py-8"><Spinner /></div>
        ) : (
          <div className="space-y-4">
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">The customer asked</legend>
              {questions.length === 0
                ? <p className="text-sm text-muted-foreground">No customer message with words in this chat yet.</p>
                : <Picker items={questions} value={qId} onPick={(m) => { setQId(m.id); setQuestion(words(m)) }} />}
              <Textarea aria-label="Question" rows={2} maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="What the customer asks" />
            </fieldset>
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">The right answer</legend>
              {replies.length > 0 && <Picker items={replies} value={aId} onPick={(m) => { setAId(m.id); setReply(words(m)) }} />}
              <Textarea aria-label="Reply" rows={4} maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="The answer the AI should give" />
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
              <div>
                <Label htmlFor="teach-note" className="text-sm">Why this is right <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Textarea id="teach-note" rows={2} maxLength={1000} className="mt-1" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Colour questions: look at the product's variants first" />
              </div>
              <div>
                <Label className="text-sm">About</Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger className="mt-1" aria-label="Category"><SelectValue /></SelectTrigger>
                  <SelectContent>{EXAMPLE_CATEGORIES.map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button variant="outline" disabled={save.isPending || !ready} onClick={() => save.mutate('DRAFT')}>Save as a draft</Button>
              <Button disabled={save.isPending || !ready} onClick={() => save.mutate('APPROVED')}>
                {save.isPending && <Spinner />} {manager ? 'Approve' : 'Suggest'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Picker({ items, value, onPick }: { items: InboxMessage[]; value: string | null; onPick: (m: InboxMessage) => void }) {
  return (
    <ul className="max-h-40 space-y-1 overflow-y-auto" role="radiogroup">
      {items.map((m) => (
        <li key={m.id}>
          <button type="button" role="radio" aria-checked={value === m.id} onClick={() => onPick(m)}
            className={cn('flex w-full items-start gap-2 rounded-md border px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted/50', value === m.id && 'border-primary/50 bg-primary/5')}>
            <span className={cn('mt-1.5 size-2 shrink-0 rounded-full border', value === m.id ? 'border-primary bg-primary' : 'border-muted-foreground/40')} />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 break-words">{words(m)}</span>
              <span className="text-[11px] text-muted-foreground">{m.direction === 'IN' ? 'Customer' : m.sender_name ?? 'You'} · {time(m.created_at)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
