import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUp, Check, ChevronRight, Circle, CircleCheck, Pencil, RotateCcw, Sparkles, Trash2, Wand2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { LogoMark } from '@/components/brand/logo'
import { ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { applyChange, finishSetupIfReady } from '@/features/ai-messaging/builder-apply'
import { builderTopics, type BuilderTopic, LATER_PROMPTS } from '@/features/ai-messaging/builder-topics'
import { useAuth } from '@/features/auth/auth-context'
import { PublishBar } from '@/features/inbox/training-versions'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { aiExampleDelete, aiSettingsView, aiSetupView } from '@/services/ai-assistant'
import {
  autoTrainApprove, autoTrainEdit, autoTrainRun, autoTrainView, type AutoTrainDraft, type AutoTrainResult, type BuilderChange, builderChat,
} from '@/services/ai-builder'
import { describeBuilderChange } from '../../../../supabase/functions/_shared/ai/builder-changes.ts'
import { PageLoading } from '@/features/shell/page-skeletons'

/**
 * AI Messaging → AI Agent Builder (12 Dec 2026, at the owner's word): the AI sales agent set up by chatting. The builder
 * offers the questions for what is not set up yet, asks for what it needs, and turns the owner's answers into changes
 * the owner saves (each through the same functions as the setup screens, so they are part of the draft until Publish).
 * Auto-Train reads the team's own replies of the last 90 days and turns the questions customers ask most into answers
 * to approve.
 */
export default function AiBuilderPage() {
  const view = useQuery({ queryKey: ['ai-settings'], queryFn: aiSettingsView })
  const setup = useQuery({ queryKey: ['ai-setup'], queryFn: aiSetupView, retry: false })
  if (view.isLoading || setup.isLoading) return <PageLoading />
  if (view.error) return <ErrorState error={view.error} onRetry={() => view.refetch()} />
  const v = view.data!
  const topics = builderTopics(setup.data ?? null, v)
  const done = topics.filter((t) => t.done).length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h1 className="flex items-center gap-2 text-lg font-medium"><Wand2 className="size-5 shrink-0" /> AI Agent Builder</h1>
          <p className="text-sm text-muted-foreground">Set up your AI sales agent by chatting. Nothing changes until you press Save, and customers get it after you publish.</p>
        </div>
        <Badge variant={v.settings.enabled ? 'success' : 'neutral'} className="mt-1">{v.settings.enabled ? 'Live' : 'Not answering customers'}</Badge>
      </div>
      <PublishBar />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <BuilderChat topics={topics} />
        <aside className="space-y-4 lg:sticky lg:top-20">
          <section className="rounded-lg border bg-card" aria-labelledby="setup-progress">
            <div className="flex items-baseline justify-between gap-2 border-b px-4 py-3">
              <h2 id="setup-progress" className="text-sm font-medium">Your setup</h2>
              <span className="text-xs text-muted-foreground"><span className="font-mono tabular-nums">{done}</span> of <span className="font-mono tabular-nums">{topics.length}</span> done</span>
            </div>
            <ul className="py-1">
              {topics.map((t) => (
                <li key={t.id} className="flex items-center gap-2.5 px-4 py-1.5 text-sm">
                  {t.done ? <CircleCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Set up" /> : <Circle className="size-4 shrink-0 text-muted-foreground/60" aria-label="Not set up" />}
                  <span className={cn('min-w-0 flex-1', t.done && 'text-muted-foreground')}>{t.label}</span>
                  {t.required && !t.done && <span className="text-[11px] text-muted-foreground">Needed</span>}
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- the chat
type ChangeState = 'new' | 'saving' | 'saved' | 'skipped' | 'failed'
interface Item {
  role: 'owner' | 'builder'
  text: string
  at: string
  changes?: Array<{ change: BuilderChange; state: ChangeState; error?: string }>
}
interface Saved { items: Item[]; at: number }
const KEEP_MS = 7 * 24 * 60 * 60_000

/** The chat, kept in this browser for this person and store for 7 days after its last message. */
function useSavedChat(key: string | null) {
  const [initial] = useState<Item[]>(() => {
    if (!key) return []
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Saved | null
      return saved && Array.isArray(saved.items) && Date.now() - saved.at < KEEP_MS
        ? saved.items.map((i) => ({ ...i, changes: i.changes?.map((c) => (c.state === 'saving' ? { ...c, state: 'new' as const } : c)) }))
        : []
    } catch {
      return []
    }
  })
  const save = useCallback((items: Item[]) => {
    if (!key) return
    try {
      if (!items.length) localStorage.removeItem(key)
      else localStorage.setItem(key, JSON.stringify({ items, at: Date.now() }))
    } catch {
      // Storage full or blocked: the chat is simply not kept.
    }
  }, [key])
  return { initial, save }
}

/** What the model reads of each message: the builder's words with what the owner did with its changes. */
function forModel(items: Item[]) {
  return items.map((i) => {
    if (i.role === 'owner' || !i.changes?.length) return { role: i.role, text: i.text }
    const by = (s: ChangeState) => i.changes!.filter((c) => c.state === s).map((c) => describeBuilderChange(c.change).title)
    const notes = [
      by('saved').length && `The owner saved: ${by('saved').join(', ')}.`,
      by('skipped').length && `The owner did not save: ${by('skipped').join(', ')}.`,
      by('new').length && `Not saved yet: ${by('new').join(', ')}.`,
    ].filter(Boolean)
    return { role: i.role, text: notes.length ? `${i.text}\n[${notes.join(' ')}]` : i.text }
  })
}

function BuilderChat({ topics }: { topics: BuilderTopic[] }) {
  const { access } = useAuth()
  const qc = useQueryClient()
  const { initial, save } = useSavedChat(access ? `ai-builder-chat:${access.merchant_id}:${access.user_id}` : null)
  const [items, setItems] = useState<Item[]>(initial)
  const [text, setText] = useState('')
  const [autoOpen, setAutoOpen] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const open = topics.filter((t) => !t.done)

  useEffect(() => { save(items) }, [save, items])
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }) }, [items.length])

  const send = useMutation({
    mutationFn: (all: Item[]) => builderChat(forModel(all)),
    onSuccess: (r) => setItems((now) => [...now, { role: 'builder', text: r.reply, at: new Date().toISOString(), changes: r.changes.map((change) => ({ change, state: 'new' as const })) }]),
    onError: (e) => setItems((now) => [...now, { role: 'builder', text: `Something went wrong: ${toUserMessage(e)}`, at: new Date().toISOString() }]),
  })

  const ask = (words: string) => {
    const t = words.trim()
    if (!t || send.isPending) return
    const next = [...items, { role: 'owner' as const, text: t, at: new Date().toISOString() }]
    setItems(next)
    setText('')
    send.mutate(next)
  }

  const setChange = (i: number, j: number, patch: Partial<NonNullable<Item['changes']>[number]>) =>
    setItems((now) => now.map((it, x) => (x !== i ? it : { ...it, changes: it.changes?.map((c, y) => (y === j ? { ...c, ...patch } : c)) })))

  const saveOne = async (i: number, j: number) => {
    const c = items[i].changes?.[j]
    if (!c || c.state === 'saving' || c.state === 'saved') return
    setChange(i, j, { state: 'saving', error: undefined })
    try {
      // The setup as it is now: a zone saved a moment ago must be updated, not added again.
      const fresh = await qc.fetchQuery({ queryKey: ['ai-setup'], queryFn: aiSetupView, staleTime: 0 })
      await applyChange(c.change, fresh)
      await finishSetupIfReady()
      setChange(i, j, { state: 'saved' })
      for (const key of [['ai-setup'], ['ai-settings'], ['ai-training'], ['ai-examples'], ['ai-trainer']]) void qc.invalidateQueries({ queryKey: key })
    } catch (e) {
      setChange(i, j, { state: 'failed', error: toUserMessage(e) })
    }
  }

  const pick = (prompt: string) => {
    // A prompt that ends with a colon waits for the owner to paste something after it.
    if (/:\s*$/.test(prompt)) {
      setText(prompt)
      requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(prompt.length, prompt.length) })
    } else ask(prompt)
  }

  const reset = () => { setItems([]); setText('') }

  return (
    <section className="flex h-[72dvh] min-h-[480px] flex-col overflow-hidden rounded-lg border bg-card lg:h-[calc(100dvh-14rem)]" aria-label="AI Agent Builder chat">
      <button type="button" onClick={() => setAutoOpen(true)}
        className="flex items-center gap-3 border-b px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
        <Sparkles className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-sm font-medium">Auto-Train</span>
        <span className="text-xs text-muted-foreground">Past 90 days of chats</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
        <span>Editing: all Pages and channels</span>
        {items.length > 0 && <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={reset}><RotateCcw className="size-3.5" /> New chat</Button>}
      </div>

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
        <BuilderBubble>
          {open.length
            ? <>I’ll help you set up your AI sales agent. Pick one of these, or tell me in your own words: a rule, an offer, or a reply the AI got wrong.</>
            : <>Your setup is complete. Tell me anything you want to change: a rule, an offer, a charge, or a reply the AI got wrong.</>}
        </BuilderBubble>
        {!items.length && (
          <div className="flex flex-col items-start gap-2 pl-9">
            {(open.length ? open.map((t) => t.prompt) : LATER_PROMPTS).map((p) => (
              <button key={p} type="button" onClick={() => pick(p)}
                className="max-w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:border-foreground/20 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none">
                {p.replace(/:\s*$/, '…')}
              </button>
            ))}
          </div>
        )}
        {items.map((it, i) => it.role === 'owner'
          ? (
            <div key={i} className="flex justify-end">
              <p className="max-w-[85%] rounded-lg rounded-br-sm bg-brand px-3 py-2 text-sm whitespace-pre-wrap text-white">{it.text}</p>
            </div>
          )
          : (
            <div key={i} className="space-y-2">
              <BuilderBubble>{it.text}</BuilderBubble>
              {it.changes?.map((c, j) => <ChangeCard key={j} c={c} onSave={() => void saveOne(i, j)} onSkip={() => setChange(i, j, { state: 'skipped' })} />)}
              {(it.changes?.filter((c) => c.state === 'new' || c.state === 'failed').length ?? 0) > 1 && (
                <div className="pl-9">
                  <Button size="sm" variant="outline" onClick={async () => { for (const [j, c] of it.changes!.entries()) if (c.state === 'new' || c.state === 'failed') await saveOne(i, j) }}>
                    <Check /> Save all
                  </Button>
                </div>
              )}
            </div>
          ))}
        {send.isPending && <BuilderBubble><span className="inline-flex items-center gap-2 text-muted-foreground"><Spinner className="size-3.5" /> Working…</span></BuilderBubble>}
      </div>

      {items.length > 0 && open.length > 0 && !send.isPending && (
        <div className="flex gap-2 overflow-x-auto border-t px-4 py-2 no-scrollbar" aria-label="Not set up yet">
          {open.map((t) => (
            <button key={t.id} type="button" onClick={() => pick(t.prompt)}
              className="shrink-0 rounded-md border px-2.5 py-1 text-xs whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none">
              {t.label}
            </button>
          ))}
        </div>
      )}
      <form className="flex items-end gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); ask(text) }}>
        <Textarea ref={input} value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={4000}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(text) } }}
          placeholder="Tell the AI a rule, an offer, or paste a bad reply…" aria-label="Your message"
          className="max-h-40 min-h-10 flex-1 resize-none" />
        <Button type="submit" size="icon" disabled={!text.trim() || send.isPending} aria-label="Send"><ArrowUp /></Button>
      </form>
      <AutoTrainSheet open={autoOpen} onOpenChange={setAutoOpen} />
    </section>
  )
}

function BuilderBubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <LogoMark className="mt-0.5 size-6 shrink-0 rounded-md dark:ring-0" />
      <div className="max-w-[85%] rounded-lg rounded-tl-sm bg-muted px-3 py-2 text-sm whitespace-pre-wrap">{children}</div>
    </div>
  )
}

function ChangeCard({ c, onSave, onSkip }: { c: NonNullable<Item['changes']>[number]; onSave: () => void; onSkip: () => void }) {
  const d = describeBuilderChange(c.change)
  return (
    <div className={cn('ml-9 max-w-[85%] rounded-lg border bg-background', c.state === 'skipped' && 'opacity-60')}>
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <span className="text-sm font-medium">{d.title}</span>
        {c.state === 'saved' && <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400"><Check className="size-3.5" /> Saved</span>}
        {c.state === 'skipped' && <span className="text-xs text-muted-foreground">Not saved</span>}
      </div>
      <ul className="space-y-1 px-3 py-2 text-sm">
        {d.lines.map((l, k) => <li key={k} className="break-words">{l}</li>)}
      </ul>
      {c.state === 'failed' && <p className="px-3 pb-2 text-xs text-destructive">{c.error}</p>}
      {(c.state === 'new' || c.state === 'saving' || c.state === 'failed') && (
        <div className="flex gap-2 border-t px-3 py-2">
          <Button size="sm" onClick={onSave} disabled={c.state === 'saving'}>{c.state === 'saving' ? <Spinner className="size-3.5" /> : <Check />} Save</Button>
          <Button size="sm" variant="ghost" onClick={onSkip} disabled={c.state === 'saving'}><X /> Not now</Button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Auto-Train
const CATEGORY: Record<string, string> = {
  PRODUCT: 'Product', PRICE: 'Price', AVAILABILITY: 'Stock, size and colour', DELIVERY: 'Delivery', PAYMENT: 'Payment', RETURNS: 'Returns', ORDER: 'Orders', SERVICE: 'Services', OTHER: 'Other',
}

function AutoTrainSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const view = useQuery({ queryKey: ['ai-auto-train'], queryFn: autoTrainView, enabled: open })
  const [result, setResult] = useState<AutoTrainResult | null>(null)
  const run = useMutation({
    mutationFn: () => autoTrainRun(90),
    onSuccess: (r) => { setResult(r); void qc.invalidateQueries({ queryKey: ['ai-auto-train'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const refresh = () => {
    for (const key of [['ai-auto-train'], ['ai-training'], ['ai-examples'], ['ai-settings']]) void qc.invalidateQueries({ queryKey: key })
  }
  const all = useMutation({
    mutationFn: async (drafts: AutoTrainDraft[]) => { for (const d of drafts) await autoTrainApprove(d) },
    onSuccess: () => { refresh(); toast.success('Approved. Publish to use them with customers.') },
    onError: (e) => { refresh(); toast.error(toUserMessage(e)) },
  })
  const v = view.data
  const drafts = v?.drafts ?? []

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="gap-0 sm:max-w-xl">
        <SheetHeader className="border-b p-4 pr-12">
          <SheetTitle className="flex items-center gap-2"><Sparkles className="size-4" /> Auto-Train</SheetTitle>
          <SheetDescription>
            Reads what your team replied to customers in the last 90 days and turns the questions customers ask most into answers. You check each one before the AI uses it.
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {view.error ? <ErrorState error={view.error} onRetry={() => view.refetch()} /> : v === undefined ? <LoadingState /> : v === null ? (
            <p className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">Auto-Train is not ready for your store yet. Please contact Fullfilio support.</p>
          ) : (
            <>
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm">
                    {v!.last_at ? <>Last run {new Date(v!.last_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · <span className="font-mono tabular-nums">{v!.approved}</span> approved so far</> : 'Not run yet'}
                  </p>
                  <Button size="sm" onClick={() => run.mutate()} disabled={run.isPending}>
                    {run.isPending ? <Spinner className="size-3.5" /> : <Sparkles />} {v!.last_at ? 'Run again' : 'Start Auto-Train'}
                  </Button>
                </div>
                {run.isPending && <p className="text-xs text-muted-foreground">Reading your team’s replies. This takes up to a minute.</p>}
                {result && !run.isPending && (
                  <p className="text-xs text-muted-foreground">
                    {result.few ? `Your team sent ${result.replies} reply${result.replies === 1 ? '' : 'ies'} in ${result.days} days that answer a customer. That is too few to learn from yet.`
                      : `Read ${result.replies} replies from ${result.chats} chats: ${result.saved} new answer${result.saved === 1 ? '' : 's'} to check${result.skipped ? `, ${result.skipped} you already had` : ''}.`}
                  </p>
                )}
              </div>
              {drafts.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-medium"><span className="font-mono tabular-nums">{drafts.length}</span> to check</h3>
                    <Button size="sm" variant="outline" disabled={all.isPending} onClick={() => all.mutate(drafts)}>
                      {all.isPending ? <Spinner className="size-3.5" /> : <Check />} Approve all
                    </Button>
                  </div>
                  <ul className="divide-y rounded-lg border">
                    {drafts.map((d) => <DraftRow key={d.id} d={d} onChanged={refresh} />)}
                  </ul>
                  <p className="text-xs text-muted-foreground">Approved answers are part of your draft. Publish to use them with customers.</p>
                </div>
              )}
              {drafts.length === 0 && v!.last_at && !run.isPending && <p className="text-sm text-muted-foreground">Nothing waiting. Every answer Auto-Train found has been checked.</p>}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function DraftRow({ d, onChanged }: { d: AutoTrainDraft; onChanged: () => void }) {
  const [edit, setEdit] = useState(false)
  const [q, setQ] = useState(d.question)
  const [a, setA] = useState(d.answer)
  const act = useMutation({
    mutationFn: async (what: 'approve' | 'keep' | 'remove') => {
      if (what === 'remove') await aiExampleDelete(d.id)
      else if (what === 'keep') await autoTrainEdit({ ...d, question: q.trim(), answer: a.trim() })
      else await autoTrainApprove({ ...d, question: q.trim(), answer: a.trim() })
    },
    onSuccess: (_, what) => { if (what === 'keep') setEdit(false); onChanged() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <li className="space-y-2 p-3">
      <span className="text-[11px] text-muted-foreground">{CATEGORY[d.category ?? 'OTHER'] ?? 'Other'}</span>
      {edit ? (
        <div className="space-y-2">
          <Textarea value={q} onChange={(e) => setQ(e.target.value)} rows={2} maxLength={1000} aria-label="What customers ask" />
          <Textarea value={a} onChange={(e) => setA(e.target.value)} rows={3} maxLength={2000} aria-label="The answer" />
        </div>
      ) : (
        <div className="space-y-1 text-sm">
          <p className="font-medium">{d.question}</p>
          <p className="whitespace-pre-wrap text-muted-foreground">{d.answer}</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => act.mutate('approve')} disabled={act.isPending || !q.trim() || !a.trim()}><Check /> Approve</Button>
        {edit
          ? <Button size="sm" variant="outline" onClick={() => act.mutate('keep')} disabled={act.isPending || !q.trim() || !a.trim()}>Keep as draft</Button>
          : <Button size="sm" variant="ghost" onClick={() => setEdit(true)}><Pencil /> Edit</Button>}
        <Button size="sm" variant="ghost" onClick={() => act.mutate('remove')} disabled={act.isPending}><Trash2 /> Remove</Button>
      </div>
    </li>
  )
}
