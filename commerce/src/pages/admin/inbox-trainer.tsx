import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, ChevronDown, ChevronRight, CircleDashed, GraduationCap, Play, Rocket, Send, Undo2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { describeChange } from '../../../supabase/functions/_shared/ai/trainer.ts'
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { MessagingTabs } from '@/features/inbox/messaging-tabs'
import { type PlanStage, STAGE_TITLE, trainerPlan } from '@/features/inbox/trainer-plan'
import { toUserMessage } from '@/lib/errors'
import { formatNumber, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  type PracticeResult, trainerCheck, type TrainerCheck, trainerDiscard, trainerGoLive, trainerPropose, trainerUndo, trainerView, type TrainerView,
} from '@/services/ai-trainer'
import { inboxOverview } from '@/services/inbox'
import type { TrainerChange } from '../../../supabase/functions/_shared/ai/trainer.ts'

const notInstalled = (e: unknown) => /ai_trainer_view|PGRST202|42883|does not exist|Could not find the function/i.test(toUserMessage(e))
const KIND_LABEL: Record<TrainerChange['kind'], string> = { RULE: 'Rule', ANSWER: 'Answer', SETTING: 'Setting' }

type ChatLine = { who: 'owner' | 'trainer'; text: string; change?: TrainerChange }

/** AI assistant → AI Trainer: the setup plan by the customer's journey, teaching by chatting, adding what was taught to the training draft, the Full check. */
export default function InboxTrainerPage({ embedded = false }: { embedded?: boolean }) {
  const qc = useQueryClient()
  const overview = useQuery({ queryKey: ['inbox-overview'], queryFn: inboxOverview, staleTime: 60_000 })
  const q = useQuery({ queryKey: ['ai-trainer'], queryFn: trainerView, retry: (n, e) => !notInstalled(e) && n < 2 })
  const teachRef = useRef<HTMLTextAreaElement>(null)
  const [teach, setTeach] = useState('')
  // Inside the AI Trainer page (AI Messaging) the page's own heading stands above the tabs.
  const head = embedded ? null : (
    <>
      <MessagingTabs unread={overview.data?.counts.unread} comments={overview.data?.comments?.awaiting} />
      <div className="space-y-0.5">
        <h1 className="flex items-center gap-2 text-lg font-medium"><GraduationCap className="size-5 shrink-0" /> AI Trainer</h1>
        <p className="text-xs text-muted-foreground">Get your AI sales agent ready step by step, and teach it by chatting. What you teach joins the training draft; customers get it once you publish (Versions).</p>
      </div>
    </>
  )
  if (q.isLoading) return <div className="space-y-4">{head}<LoadingState /></div>
  if (q.error || !q.data) {
    return (
      <div className="space-y-4">
        {head}
        {notInstalled(q.error) ? <EmptyState icon={<GraduationCap />} title="The trainer is not installed yet" description="Run the latest SQL in Supabase (SQL 7), then reload this page." />
          : <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      </div>
    )
  }
  const v = q.data
  const refresh = () => qc.invalidateQueries({ queryKey: ['ai-trainer'] })
  const teachThis = (text: string) => { setTeach(text); teachRef.current?.focus(); teachRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }

  return (
    <div className="space-y-4">
      {head}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start">
        <div className="min-w-0 space-y-4">
          <Plan v={v} />
          <TeachByChatting v={v} text={teach} setText={setTeach} inputRef={teachRef} onChanged={refresh} />
        </div>
        <aside className="min-w-0 space-y-4 xl:sticky xl:top-4">
          <Changes v={v} onChanged={refresh} />
          <Agent v={v} />
          <FullCheck v={v} onTeach={teachThis} onChanged={refresh} />
        </aside>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ the plan
function Ring({ value }: { value: number }) {
  const r = 26
  const c = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 64 64" className="size-16 shrink-0" role="img" aria-label={`${value}% ready`}>
      <circle cx="32" cy="32" r={r} fill="none" stroke="currentColor" strokeWidth="6" className="text-muted" />
      <circle cx="32" cy="32" r={r} fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" className="text-primary"
        strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} transform="rotate(-90 32 32)" />
      <text x="32" y="36.5" textAnchor="middle" className="fill-foreground font-mono text-[13px] font-medium">{value}%</text>
    </svg>
  )
}

function Plan({ v }: { v: TrainerView }) {
  const plan = trainerPlan(v.facts)
  const [open, setOpen] = useState<string | null>(() => plan.stages.find((s) => s.done < s.total)?.id ?? null)
  return (
    <Card data-testid="setup-plan">
      <CardHeader className="flex flex-row items-center gap-4">
        <Ring value={plan.readiness} />
        <div className="min-w-0 space-y-1">
          <CardTitle>Your AI is {plan.readiness}% ready</CardTitle>
          <CardDescription className="tabular-nums">{plan.done} of {plan.total} things done for each step of a customer's journey. Open a step to see what customers ask there.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="px-0">
        <ol className="divide-y border-t">
          {plan.stages.map((s, i) => <StageRow key={s.id} n={i + 1} s={s} open={open === s.id} onToggle={() => setOpen(open === s.id ? null : s.id)} />)}
        </ol>
        <div className="space-y-2 border-t px-4 pt-3">
          <p className="text-xs text-muted-foreground">More you can set up</p>
          <div className="flex flex-wrap gap-1.5">
            {[['Knowledge files', '/admin/inbox/assistant?tab=training'], ['Comment replies', '/admin/inbox/comment-replies'], ['AI Product Map', '/admin/inbox/product-map'],
              ['Automations', '/admin/inbox/automations'], ['Chat reports', '/admin/inbox/reports']].map(([label, to]) => (
              <Button key={to} asChild size="sm" variant="outline"><Link to={to}>{label}</Link></Button>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function StageRow({ n, s, open, onToggle }: { n: number; s: PlanStage; open: boolean; onToggle: () => void }) {
  const complete = s.done === s.total
  return (
    <li data-testid="plan-stage">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/40">
        <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-[11px]', complete ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground')}>
          {complete ? <Check className="size-3.5" /> : n}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{s.title}</span>
        <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{s.done}/{s.total}</span>
        {open ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
      </button>
      {open && (
        <div className="space-y-3 bg-muted/30 px-4 py-3 sm:pl-13">
          {!!s.asks.length && (
            <p className="text-xs text-muted-foreground">Customers often ask: {s.asks.map((a) => <span key={a} className="mr-1 inline-block rounded-[5px] bg-background px-1.5 py-0.5 text-foreground">{a}</span>)}</p>
          )}
          <ul className="space-y-1.5">
            {s.checks.map((c) => (
              <li key={c.id} className="flex items-center gap-2 text-sm">
                {c.done ? <Check className="size-4 shrink-0 text-emerald-600" /> : <CircleDashed className="size-4 shrink-0 text-muted-foreground" />}
                <span className={cn('min-w-0 flex-1', c.done && 'text-muted-foreground')}>
                  {c.label}{c.optional && <span className="text-xs text-muted-foreground"> · optional</span>}{c.note && <span className="text-xs text-muted-foreground"> · {c.note}</span>}
                </span>
                {!c.done && (c.to.startsWith('#')
                  ? <a href={c.to} className="shrink-0 text-xs text-primary hover:underline">Do it here</a>
                  : <Link to={c.to} className="inline-flex shrink-0 items-center gap-0.5 text-xs text-primary hover:underline">Do it here <ArrowRight className="size-3" /></Link>)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  )
}

// ------------------------------------------------------------------ teach by chatting
function TeachByChatting({ v, text, setText, inputRef, onChanged }: {
  v: TrainerView; text: string; setText: (t: string) => void; inputRef: React.RefObject<HTMLTextAreaElement | null>; onChanged: () => void
}) {
  const [lines, setLines] = useState<ChatLine[]>([])
  const send = useMutation({
    mutationFn: (t: string) => trainerPropose(t),
    onMutate: (t) => { setLines((l) => [...l, { who: 'owner', text: t }]); setText('') },
    onSuccess: (r) => { setLines((l) => [...l, { who: 'trainer', text: r.reply, change: r.change }]); onChanged() },
    onError: (e) => setLines((l) => [...l, { who: 'trainer', text: toUserMessage(e) }]),
  })
  return (
    <Card data-testid="teach-by-chatting">
      <CardHeader>
        <CardTitle>Teach it by chatting</CardTitle>
        <CardDescription>Say what it should do, in your own words. Each one becomes a change you can check before it joins the draft.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!!lines.length && (
          <div className="space-y-2" aria-live="polite">
            {lines.map((l, i) => (
              <div key={i} className={cn('flex', l.who === 'owner' ? 'justify-end' : 'justify-start')}>
                <div className={cn('max-w-[85%] space-y-2 rounded-2xl px-3 py-2 text-sm', l.who === 'owner' ? 'bg-primary text-primary-foreground' : 'bg-muted')}>
                  <p className="whitespace-pre-wrap break-words">{l.text}</p>
                  {l.change && <ChangeCard c={l.change} compact />}
                </div>
              </div>
            ))}
            {send.isPending && <div className="flex items-center gap-2 text-xs text-muted-foreground"><Spinner /> Working it out…</div>}
          </div>
        )}
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 2) send.mutate(text.trim()) }}>
          <Textarea ref={inputRef} rows={2} maxLength={1000} value={text} disabled={!v.can_manage} onChange={(e) => setText(e.target.value)}
            placeholder="e.g. When someone asks the delivery charge, also tell the charge outside Dhaka"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && text.trim().length >= 2) { e.preventDefault(); send.mutate(text.trim()) } }} />
          <div className="flex flex-wrap items-center gap-1.5">
            {['Always greet with salam', 'Reply in Banglish', 'When asked about wholesale, hand it to the team', 'Gift wrap is free: say so when asked'].map((x) => (
              <button key={x} type="button" disabled={!v.can_manage} onClick={() => setText(x)} className="rounded-[5px] bg-muted px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground">{x}</button>
            ))}
            <Button type="submit" size="sm" className="ml-auto" disabled={!v.can_manage || text.trim().length < 2 || send.isPending}><Send /> Send</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

function ChangeCard({ c, compact, action }: { c: TrainerChange; compact?: boolean; action?: React.ReactNode }) {
  return (
    <div className={cn('rounded-lg border bg-card p-2.5 text-foreground', compact && 'text-xs')} data-testid="trainer-change">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium"><Badge variant="neutral">{KIND_LABEL[c.kind]}</Badge> {c.title}</p>
          <p className="text-xs break-words text-muted-foreground">
            {c.kind === 'ANSWER' ? <>“{c.payload.question}” → “{c.payload.answer}”</> : describeChange(c)}
          </p>
        </div>
        {action}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ changes waiting, and recent ones
function Changes({ v, onChanged }: { v: TrainerView; onChanged: () => void }) {
  const live = useMutation({ mutationFn: trainerGoLive, onSuccess: (n) => { toast.success(`${n} ${n === 1 ? 'change is' : 'changes are'} live`); onChanged() }, onError: (e) => toast.error(toUserMessage(e)) })
  const discard = useMutation({ mutationFn: (id?: string) => trainerDiscard(id), onSuccess: () => onChanged(), onError: (e) => toast.error(toUserMessage(e)) })
  const undo = useMutation({ mutationFn: trainerUndo, onSuccess: () => { toast.success('Change taken back'); onChanged() }, onError: (e) => toast.error(toUserMessage(e)) })
  return (
    <Card data-testid="trainer-changes">
      <CardHeader>
        <CardTitle>{v.pending.length ? `${v.pending.length} ${v.pending.length === 1 ? 'change' : 'changes'} ready` : 'No changes waiting'}</CardTitle>
        <CardDescription>{v.pending.length ? 'Add them to the training draft, test in Fullfilio AI, then publish.' : 'Teach it by chatting; what you teach waits here.'}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {v.pending.map((c) => (
          <ChangeCard key={c.id} c={c} action={v.can_manage && (
            <Button size="icon-sm" variant="ghost" aria-label={`Drop ${c.title}`} disabled={discard.isPending} onClick={() => discard.mutate(c.id)}><X /></Button>
          )} />
        ))}
        {!!v.pending.length && v.can_manage && (
          <div className="flex gap-2">
            <Button className="flex-1" disabled={live.isPending} onClick={() => live.mutate()}>{live.isPending ? <Spinner /> : <Rocket />} Add to the draft</Button>
            <Button variant="outline" disabled={discard.isPending} onClick={() => discard.mutate(undefined)}><Undo2 /> Undo all changes</Button>
          </div>
        )}
        {!!v.recent.length && (
          <div className="space-y-1.5 border-t pt-3">
            <p className="text-xs text-muted-foreground">Recent</p>
            <ul className="space-y-1.5">
              {v.recent.slice(0, 8).map((c) => (
                <li key={c.id} className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  {c.status === 'LIVE'
                    ? v.can_manage && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={undo.isPending} onClick={() => undo.mutate(c.id)}>Undo</Button>
                    : <span className="text-xs text-muted-foreground">Undone</span>}
                  <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(c.live_at ?? c.created_at)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ------------------------------------------------------------------ the agent at a glance
function Agent({ v }: { v: TrainerView }) {
  const f = v.facts
  const lang: Record<string, string> = { AUTO: 'The customer\'s language', BN: 'Bangla', EN: 'English', BANGLISH: 'Banglish' }
  const rows: Array<[string, string, boolean, string]> = [
    ['AI sales agent', f.ai_on ? 'On' : 'Off', f.ai_on, '/admin/inbox/assistant?tab=settings'],
    ['Channels', f.ai_channels ? `${f.ai_channels} on` : 'None', f.ai_channels > 0, '/admin/inbox/assistant?tab=settings'],
    ['Reply language', lang[f.reply_language] ?? f.reply_language, true, '/admin/inbox/assistant?tab=settings'],
    ['Orders in the chat', f.can_take_orders ? (f.order_after === 'CONFIRM' ? 'Taken, approved at once' : 'Taken, to Web Orders') : 'Not taken', f.can_take_orders, '/admin/inbox/assistant?tab=settings'],
    ['Photos and voice messages', 'Understood', true, '/admin/inbox/assistant?tab=training'],
    ['Follow-ups', f.follow_up || f.no_reply_automation ? 'On' : 'Off', f.follow_up || f.no_reply_automation, '/admin/inbox/auto-replies?tab=follow-up'],
  ]
  return (
    <Card>
      <CardHeader><CardTitle>Your AI sales agent</CardTitle></CardHeader>
      <CardContent className="px-0">
        <ul className="divide-y border-t">
          {rows.map(([label, value, ok, to]) => (
            <li key={label} className="flex items-center gap-2 px-4 py-2 text-sm">
              <span className={cn('size-1.5 shrink-0 rounded-full', ok ? 'bg-emerald-500' : 'bg-muted-foreground/40')} />
              <span className="min-w-0 flex-1">{label}</span>
              <span className="text-xs text-muted-foreground">{value}</span>
              <Link to={to} className="shrink-0 text-xs text-primary hover:underline">Change</Link>
            </li>
          ))}
          <li className="flex items-center gap-2 px-4 py-2 text-sm">
            <span className={cn('size-1.5 shrink-0 rounded-full', f.unanswered_14d ? 'bg-amber-500' : 'bg-emerald-500')} />
            <span className="min-w-0 flex-1">Chats it could not answer</span>
            <span className="text-xs text-muted-foreground tabular-nums">{formatNumber(f.unanswered_14d)} in 14 days</span>
            <Link to="/admin/inbox/assistant?tab=training" className="shrink-0 text-xs text-primary hover:underline">Teach</Link>
          </li>
        </ul>
      </CardContent>
    </Card>
  )
}

// ------------------------------------------------------------------ the Full check
function FullCheck({ v, onTeach, onChanged }: { v: TrainerView; onTeach: (t: string) => void; onChanged: () => void }) {
  const qc = useQueryClient()
  const [shown, setShown] = useState<TrainerCheck | null>(null)
  const run = useMutation({
    mutationFn: (withChanges: boolean) => trainerCheck(withChanges),
    onSuccess: (r) => {
      setShown({ id: r.id, score: r.score, passed: r.passed, total: r.total, created_at: r.created_at, results: r.results, with_changes: false, by: null })
      void qc.invalidateQueries({ queryKey: ['ai-trainer'] })
      onChanged()
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const current = shown ?? v.checks[0] ?? null
  return (
    <Card id="full-check" data-testid="full-check">
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>Full check</CardTitle>
          <CardDescription>Practice chats for each step of the journey, answered by your assistant (nothing is sent) and graded.</CardDescription>
        </div>
        {current && <span className={cn('font-mono text-2xl font-medium tabular-nums', current.score >= 70 ? 'text-emerald-600' : current.score >= 50 ? 'text-amber-600' : 'text-red-600')}>{current.score}</span>}
      </CardHeader>
      <CardContent className="space-y-3">
        {v.can_manage && (
          <div className="flex gap-2">
            <Button className="flex-1" disabled={run.isPending || !v.facts.platform_ready} onClick={() => run.mutate(false)}>{run.isPending ? <Spinner /> : <Play />} Run</Button>
            {!!v.pending.length && <Button variant="outline" disabled={run.isPending || !v.facts.platform_ready} onClick={() => run.mutate(true)}>With the changes</Button>}
          </div>
        )}
        {!v.facts.platform_ready && <p className="text-xs text-muted-foreground">Needs the AI model (Fullfilio support connects it).</p>}
        {run.isPending && <p className="text-xs text-muted-foreground">About a minute: each practice chat is answered, then graded.</p>}
        {current && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground tabular-nums">{current.passed} of {current.total} passed · {timeAgo(current.created_at)}{current.with_changes ? ' · with the changes' : ''}</p>
            <ul className="space-y-2" data-testid="check-results">
              {current.results.map((r, i) => <ResultRow key={i} r={r} onTeach={v.can_manage ? onTeach : undefined} />)}
            </ul>
          </div>
        )}
        {v.checks.length > 1 && (
          <div className="space-y-1 border-t pt-3">
            <p className="text-xs text-muted-foreground">Saved checks</p>
            <ul className="space-y-1">
              {v.checks.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setShown(c)} className={cn('flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-muted', current?.id === c.id && 'bg-muted')}>
                    <span className="w-8 font-mono tabular-nums">{c.score}</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{c.passed}/{c.total} passed{c.by ? ` · ${c.by}` : ''}</span>
                    <span className="text-xs text-muted-foreground">{timeAgo(c.created_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function ResultRow({ r, onTeach }: { r: PracticeResult; onTeach?: (t: string) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="rounded-lg border p-2.5 text-sm">
      <button type="button" className="flex w-full items-start gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className={cn('w-7 shrink-0 font-mono tabular-nums', r.score >= 70 ? 'text-emerald-600' : r.score >= 50 ? 'text-amber-600' : 'text-red-600')}>{r.score}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{r.question}</span>
          <span className="block truncate text-xs text-muted-foreground">{STAGE_TITLE[r.stage] ?? r.stage} · {r.verdict}</span>
        </span>
      </button>
      {open && (
        <div className="mt-2 space-y-1.5 border-t pt-2">
          <p className="text-xs whitespace-pre-wrap break-words text-muted-foreground">{r.reply || '(no reply)'}{r.handoff ? ' · handed to the team' : ''}</p>
          {r.teach && (
            <p className="flex items-start gap-2 text-xs">
              <span className="min-w-0 flex-1">Teach: {r.teach}</span>
              {onTeach && <button type="button" className="shrink-0 text-primary hover:underline" onClick={() => onTeach(r.teach!)}>Teach this</button>}
            </p>
          )}
        </div>
      )}
    </li>
  )
}
