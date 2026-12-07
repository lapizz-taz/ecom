import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { type AiProductHit, aiExampleSave, aiPhotoLink } from '@/services/ai-assistant'
import { type InboxMessage, inboxThread } from '@/services/inbox'
import { ProductPicker } from './product-picker'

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
 * Teach the assistant from a real conversation: pick what the customer asked and a reply that worked, edit it, and
 * save it as an approved answer for similar questions. A manager's answer is used at once; anyone else who replies
 * to customers suggests one, and a manager approves it under AI assistant → Training.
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
  // Train AI with a photo: a customer's photo it did not recognise, and the product it shows (managers).
  const photos = useMemo(() => (thread.data?.messages ?? []).filter((m) => m.direction === 'IN' && m.attachments.some((a) => a.type === 'image')).slice(-6).reverse(), [thread.data])
  const [photoId, setPhotoId] = useState<string | null>(null)
  const [product, setProduct] = useState<AiProductHit | null>(null)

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
    setPhotoId(null)
    setProduct(null)
  }, [open, messages, answerId, questionId])

  const qMsg = messages.find((m) => m.id === qId)
  const replies = messages.filter((m) => m.direction === 'OUT' && m.auto_kind !== 'AI_HANDOFF' && (!qMsg || m.created_at >= qMsg.created_at)).slice(0, 6)
  const teachText = !!question.trim() && !!reply.trim()
  const linkPhoto = manager && !!photoId && !!product
  const save = useMutation({
    mutationFn: async () => {
      const e = teachText ? await aiExampleSave({ source: 'CHAT', conversation_id: conversationId, question_message_id: qId, answer_message_id: aId,
        customer_text: question.trim(), reply_text: reply.trim(), note: note.trim() || null }) : null
      if (linkPhoto) await aiPhotoLink({ product_id: product!.product_id, conversation_id: conversationId, message_id: photoId! })
      return e
    },
    onSuccess: (e) => {
      toast.success(!e ? `Saved. It knows this photo is ${product?.name ?? 'the product'} now`
        : e.status === 'APPROVED' ? 'Saved. The assistant answers similar questions this way now' : 'Suggested. A manager approves it under AI assistant → Training')
      void qc.invalidateQueries({ queryKey: ['ai-examples'] })
      void qc.invalidateQueries({ queryKey: ['ai-settings'] })
      void qc.invalidateQueries({ queryKey: ['ai-unanswered'] })
      onOpenChange(false)
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Teach the assistant</DialogTitle>
          <DialogDescription>
            Pick what the customer asked and a reply that worked. Edit the reply if you like; the assistant answers similar questions the same way.
            {!manager && ' A manager approves it before the assistant uses it.'}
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
              <legend className="text-sm font-medium">Answer with</legend>
              {replies.length > 0 && <Picker items={replies} value={aId} onPick={(m) => { setAId(m.id); setReply(words(m)) }} />}
              <Textarea aria-label="Reply" rows={4} maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="The reply that worked, as the assistant should send it" />
            </fieldset>
            {manager && photos.length > 0 && (
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">A photo it did not recognise <span className="font-normal text-muted-foreground">(optional)</span></legend>
                <p className="text-xs text-muted-foreground">Pick the customer's photo and the product it shows: the photo is kept with that product and compared next time.</p>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Customer photos">
                  {photos.map((m) => {
                    const a = m.attachments.find((x) => x.type === 'image')
                    return (
                      <button key={m.id} type="button" role="radio" aria-checked={photoId === m.id} onClick={() => setPhotoId(photoId === m.id ? null : m.id)}
                        className={cn('overflow-hidden rounded-md border text-[11px] text-muted-foreground', photoId === m.id && 'ring-2 ring-primary')}>
                        {a?.url ? <img src={a.url} alt="" className="size-16 object-cover" loading="lazy" /> : <span className="flex size-16 items-center justify-center">Photo</span>}
                        <span className="block px-1 py-0.5">{time(m.created_at)}</span>
                      </button>
                    )
                  })}
                </div>
                {photoId && <ProductPicker value={product} onPick={setProduct} />}
              </fieldset>
            )}
            <div>
              <Label htmlFor="teach-note" className="text-sm">Note for the team <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Input id="teach-note" maxLength={300} className="mt-1" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Shipping abroad" />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button disabled={save.isPending || (!teachText && !linkPhoto)} onClick={() => save.mutate()}>
                {save.isPending && <Spinner />} {manager ? 'Save answer' : 'Suggest answer'}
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
