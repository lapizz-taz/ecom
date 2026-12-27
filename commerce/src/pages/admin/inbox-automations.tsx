import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Bot, Clock, Plus, Send, Tag, Trash2, UserRound, UsersRound, Workflow, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { EmptyState, ErrorState, Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { MessagingTabs } from '@/features/inbox/messaging-tabs'
import { PLATFORM, PlatformIcon } from '@/features/inbox/ui'
import { toUserMessage } from '@/lib/errors'
import { formatNumber, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  type ConversationStatus, type FlowConditions, type FlowStep, type FlowsView, type FlowTrigger, type FlowTriggerType, inboxFlowDelete, inboxFlows,
  inboxFlowSave, inboxFlowToggle, inboxOverview, type InboxPlatform,
} from '@/services/inbox'
import { PageLoading } from '@/features/shell/page-skeletons'

const TRIGGERS: Record<FlowTriggerType, string> = {
  NEW_CHAT: 'A new chat starts',
  KEYWORD: 'A message contains words',
  FROM_AD: 'A chat starts from an ad',
  NO_REPLY: 'A customer waits with no reply',
}
const STEP_LABEL: Record<FlowStep['type'], string> = {
  SEND: 'Send a message', LABEL: 'Add or remove a label', ASSIGN: 'Assign to', STATUS: 'Set the status', WAIT: 'Wait',
  HAND_OVER: 'Hand to the team', AI_ON: 'Let the AI assistant reply',
}
const STEP_ICON: Record<FlowStep['type'], ReactNode> = {
  SEND: <Send />, LABEL: <Tag />, ASSIGN: <UsersRound />, STATUS: <Workflow />, WAIT: <Clock />, HAND_OVER: <UserRound />, AI_ON: <Bot />,
}
const STATUS_LABEL: Record<ConversationStatus, string> = { OPEN: 'Open', FOLLOW_UP: 'Follow-up', DONE: 'Done' }
const PLATFORMS: InboxPlatform[] = ['FACEBOOK', 'INSTAGRAM', 'WHATSAPP', 'WEB']

type Draft = { id?: string; name: string; enabled: boolean; trigger: FlowTrigger; conditions: FlowConditions; steps: FlowStep[] }

/** Ready-made starting points; each opens in the editor to adjust before saving. */
const TEMPLATES: Array<{ title: string; hint: string; draft: Draft }> = [
  { title: 'Welcome new chats', hint: 'Greet every new chat at once', draft: { name: 'Welcome new chats', enabled: true, trigger: { type: 'NEW_CHAT' }, conditions: {},
    steps: [{ type: 'SEND', text: 'Hi {name}! Thanks for your message. Tell us what you are looking for and we will help you right away.' }] } },
  { title: 'After-hours message', hint: 'Night chats get a note and a label', draft: { name: 'After-hours message', enabled: true, trigger: { type: 'NEW_CHAT' },
    conditions: { hours: { from: '22:00', to: '09:00' } },
    steps: [{ type: 'SEND', text: 'Thanks for your message! Our team is back at 9 AM and will reply first thing.' }, { type: 'LABEL', label: 'After hours' }] } },
  { title: 'Nobody replied for 30 minutes', hint: 'Say sorry, mark it Follow-up', draft: { name: 'Nobody replied for 30 minutes', enabled: true, trigger: { type: 'NO_REPLY', minutes: 30 },
    conditions: {}, steps: [{ type: 'SEND', text: 'Sorry for the wait, {name}! Someone from our team will reply in a few minutes.' }, { type: 'STATUS', status: 'FOLLOW_UP' }] } },
  { title: 'Chats from ads', hint: 'Label ad chats so you can count them', draft: { name: 'Chats from ads', enabled: true, trigger: { type: 'FROM_AD' }, conditions: {},
    steps: [{ type: 'LABEL', label: 'Ad lead' }] } },
  { title: 'Customer asks for a person', hint: '"manager", "call me": the team takes over', draft: { name: 'Customer asks for a person', enabled: true,
    trigger: { type: 'KEYWORD', keywords: ['manager', 'call me', 'human', 'person', 'ফোন দিন'] }, conditions: {},
    steps: [{ type: 'HAND_OVER' }, { type: 'LABEL', label: 'Wants a person' }, { type: 'SEND', text: 'Sure, someone from our team will talk to you shortly.' }] } },
]

const blank = (): Draft => ({ name: '', enabled: true, trigger: { type: 'NEW_CHAT' }, conditions: {}, steps: [{ type: 'SEND', text: '' }] })
const minutes = (m: number) => (m % 1440 === 0 ? `${m / 1440} ${m === 1440 ? 'day' : 'days'}` : m % 60 === 0 ? `${m / 60} h` : `${m} min`)

function triggerSummary(t: FlowTrigger): string {
  if (t.type === 'KEYWORD') return `A message contains ${(t.keywords ?? []).slice(0, 3).map((k) => `"${k}"`).join(', ')}${(t.keywords?.length ?? 0) > 3 ? '…' : ''}`
  if (t.type === 'FROM_AD') return t.ad_id ? `A chat starts from ad ${t.ad_id}` : TRIGGERS.FROM_AD
  if (t.type === 'NO_REPLY') return `No reply for ${minutes(t.minutes ?? 30)}`
  return TRIGGERS[t.type]
}
function stepSummary(s: FlowStep, team: FlowsView['team']): string {
  switch (s.type) {
    case 'SEND': return 'Send a message'
    case 'LABEL': return `${s.remove ? 'Remove' : 'Add'} "${s.label}"`
    case 'ASSIGN': return s.users.length === 1 ? `Assign to ${team.find((m) => m.id === s.users[0])?.name ?? 'a team member'}` : `Assign (fewest open of ${s.users.length})`
    case 'STATUS': return STATUS_LABEL[s.status]
    case 'WAIT': return `Wait ${minutes(s.minutes)}`
    case 'HAND_OVER': return 'Hand to the team'
    case 'AI_ON': return 'AI replies again'
  }
}

/**
 * Messaging → Automations: when something happens in a chat (a new chat, words in a message, a chat from an ad,
 * no reply for a while), do these steps in order: send a message, label, assign, set the status, wait, hand the chat
 * to the team or back to the AI assistant.
 */
export default function InboxAutomationsPage() {
  const qc = useQueryClient()
  const overview = useQuery({ queryKey: ['inbox-overview'], queryFn: inboxOverview, staleTime: 60_000 })
  const q = useQuery({ queryKey: ['inbox-flows'], queryFn: inboxFlows, refetchInterval: 60_000 })
  const [editing, setEditing] = useState<Draft | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const set = (v: FlowsView) => qc.setQueryData(['inbox-flows'], v)
  const toggle = useMutation({ mutationFn: ({ id, on }: { id: string; on: boolean }) => inboxFlowToggle(id, on), onSuccess: set, onError: (e) => toast.error(toUserMessage(e)) })
  const remove = useMutation({
    mutationFn: inboxFlowDelete,
    onSuccess: (v) => { set(v); setDeleting(null); toast.success('Automation removed') },
    onError: (e) => toast.error(toUserMessage(e)),
  })

  if (q.isLoading) return <PageLoading />
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const v = q.data
  const head = (
    <>
      <MessagingTabs unread={overview.data?.counts.unread} comments={overview.data?.comments?.awaiting} />
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <h1 className="flex items-center gap-2 text-lg font-medium"><Workflow className="size-5 shrink-0" /> Auto Funnel</h1>
          <p className="text-xs text-muted-foreground">Steps that run by themselves when chats come in: send a message, label, assign, wait, hand the chat to your team.</p>
        </div>
        {v?.can_manage && (
          <Button size="sm" disabled={v.flows.length >= v.max_flows} onClick={() => setEditing(blank())}><Plus /> New automation</Button>
        )}
      </div>
    </>
  )
  if (!v) {
    return <div className="space-y-4">{head}<EmptyState icon={<Workflow />} title="This page is not ready for your store yet" description="Please contact Fullfilio support." /></div>
  }

  return (
    <div className="space-y-4">
      {head}

      {v.can_manage && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Start from a template</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {TEMPLATES.map((t) => (
              <button key={t.title} type="button" onClick={() => setEditing(structuredClone(t.draft))}
                className="rounded-lg border bg-card px-3 py-2.5 text-left transition-colors hover:border-foreground/20">
                <span className="block text-sm font-medium">{t.title}</span>
                <span className="block text-xs text-muted-foreground">{t.hint}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {v.flows.length ? (
        <div className="space-y-2">
          {v.flows.map((f) => (
            <Card key={f.id} data-testid="flow-row">
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium">{f.name}</span>
                    {!f.enabled && <Badge variant="neutral">Off</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {triggerSummary(f.trigger)}
                    {f.conditions.platforms?.length ? ` · ${f.conditions.platforms.map((p) => PLATFORM[p].label).join(', ')}` : ''}
                    {f.conditions.hours ? ` · ${f.conditions.hours.from}–${f.conditions.hours.to}` : ''}
                  </p>
                  <div className="flex flex-wrap items-center gap-1">
                    {f.steps.map((s, i) => (
                      <span key={i} className="inline-flex items-center gap-1 text-xs">
                        {i > 0 && <span className="text-muted-foreground">→</span>}
                        <span className="inline-flex items-center gap-1 rounded-[5px] bg-muted px-1.5 py-0.5 [&_svg]:size-3">{STEP_ICON[s.type]} {stepSummary(s, v.team)}</span>
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatNumber(f.runs_7d)} {f.runs_7d === 1 ? 'run' : 'runs'} in 7 days{f.waiting ? ` · ${formatNumber(f.waiting)} waiting` : ''}
                  </span>
                  {deleting === f.id ? (
                    <span className="flex items-center gap-1.5">
                      <span className="text-xs">Remove?</span>
                      <Button size="sm" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(f.id)}>Remove</Button>
                      <Button size="sm" variant="ghost" onClick={() => setDeleting(null)}>Keep</Button>
                    </span>
                  ) : (
                    <>
                      <Switch checked={f.enabled} disabled={!v.can_manage || toggle.isPending} aria-label={f.enabled ? `Turn off ${f.name}` : `Turn on ${f.name}`}
                        onCheckedChange={(on) => toggle.mutate({ id: f.id, on })} />
                      {v.can_manage && <Button size="sm" variant="outline" onClick={() => setEditing({ id: f.id, name: f.name, enabled: f.enabled, trigger: f.trigger, conditions: f.conditions, steps: f.steps })}>Edit</Button>}
                      {v.can_manage && <Button size="icon-sm" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => setDeleting(f.id)}><Trash2 /></Button>}
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : <EmptyState icon={<Workflow />} title="No automations yet" description="Start from a template above, or make your own with New automation." />}

      <Card>
        <CardHeader>
          <CardTitle>Recent runs</CardTitle>
          <CardDescription>Each time an automation ran for a chat, and what it did.</CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          {v.runs.length ? (
            <ul className="divide-y">
              {v.runs.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:gap-3">
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{r.flow_name}</span>
                    <span className="text-muted-foreground"> · </span>
                    <Link to={`/admin/inbox?c=${r.conversation_id}`} className="text-primary underline-offset-4 hover:underline">{r.customer_name ?? 'Customer'}</Link>
                  </span>
                  <span className="truncate text-xs text-muted-foreground sm:max-w-80">{r.log.at(-1)?.note ?? ''}</span>
                  <Badge variant={r.status === 'DONE' ? 'success' : r.status === 'WAITING' ? 'info' : r.status === 'FAILED' ? 'danger' : 'neutral'}>
                    {r.status === 'WAITING' && r.resume_at ? `Waiting · ${timeAgo(r.resume_at)}` : { DONE: 'Done', WAITING: 'Waiting', STOPPED: 'Stopped', FAILED: 'Failed' }[r.status]}
                  </Badge>
                  <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(r.started_at)}</span>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No runs yet" className="py-8" />}
        </CardContent>
      </Card>

      {editing && <FlowEditor draft={editing} view={v} onClose={() => setEditing(null)} onSaved={(nv) => { set(nv); setEditing(null) }} />}
    </div>
  )
}

function FlowEditor({ draft, view, onClose, onSaved }: { draft: Draft; view: FlowsView; onClose: () => void; onSaved: (v: FlowsView) => void }) {
  const [d, setD] = useState<Draft>(draft)
  const [words, setWords] = useState((draft.trigger.keywords ?? []).join(', '))
  const patch = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }))
  const setStep = (i: number, s: FlowStep) => patch({ steps: d.steps.map((x, j) => (j === i ? s : x)) })
  const move = (i: number, by: -1 | 1) => {
    const next = [...d.steps]
    const [s] = next.splice(i, 1)
    next.splice(i + by, 0, s)
    patch({ steps: next })
  }
  const add = (type: FlowStep['type']) => {
    const s: FlowStep = type === 'SEND' ? { type, text: '' } : type === 'LABEL' ? { type, label: '' } : type === 'ASSIGN' ? { type, users: [] }
      : type === 'STATUS' ? { type, status: 'FOLLOW_UP' } : type === 'WAIT' ? { type, minutes: 30, stop_on_reply: true } : { type }
    patch({ steps: [...d.steps, s] })
  }
  const save = useMutation({
    mutationFn: () => inboxFlowSave({
      ...(d.id ? { id: d.id } : {}), name: d.name, enabled: d.enabled, conditions: d.conditions, steps: d.steps,
      trigger: { ...d.trigger, ...(d.trigger.type === 'KEYWORD' ? { keywords: words.split(',').map((w) => w.trim()).filter(Boolean) } : {}) },
    }),
    onSuccess: (v) => { onSaved(v); toast.success(d.id ? 'Automation saved' : 'Automation added') },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const hours = d.conditions.hours
  const platforms = d.conditions.platforms ?? []

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{d.id ? 'Edit automation' : 'New automation'}</DialogTitle>
          <DialogDescription>When something happens in a chat, the steps run in order.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="fl-name">Name</Label>
            <Input id="fl-name" value={d.name} maxLength={80} placeholder="Welcome new chats" onChange={(e) => patch({ name: e.target.value })} />
          </div>

          <Part n={1} title="When">
            <Select value={d.trigger.type} onValueChange={(t) => patch({ trigger: { type: t as FlowTriggerType, ...(t === 'NO_REPLY' ? { minutes: d.trigger.minutes ?? 30 } : {}) } })}>
              <SelectTrigger aria-label="When"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(TRIGGERS) as FlowTriggerType[]).map((t) => <SelectItem key={t} value={t}>{TRIGGERS[t]}</SelectItem>)}</SelectContent>
            </Select>
            {d.trigger.type === 'KEYWORD' && (
              <div className="space-y-1">
                <Input value={words} placeholder="price, dam koto, manager" aria-label="Words to look for" onChange={(e) => setWords(e.target.value)} />
                <p className="text-xs text-muted-foreground">Separate them with commas. Any of them anywhere in the message starts it (English, Banglish or Bangla).</p>
              </div>
            )}
            {d.trigger.type === 'FROM_AD' && (
              <div className="space-y-1">
                <Input value={d.trigger.ad_id ?? ''} inputMode="numeric" placeholder="Any ad (or an ad id from Ads Manager)" aria-label="Ad id"
                  onChange={(e) => patch({ trigger: { type: 'FROM_AD', ...(e.target.value.trim() ? { ad_id: e.target.value.trim() } : {}) } })} />
                <p className="text-xs text-muted-foreground">Chats that start on a click-to-message ad (Messenger, Instagram, WhatsApp).</p>
              </div>
            )}
            {d.trigger.type === 'NO_REPLY' && (
              <MinutesInput value={d.trigger.minutes ?? 30} onChange={(m) => patch({ trigger: { type: 'NO_REPLY', minutes: m } })} label="No reply for" />
            )}
          </Part>

          <Part n={2} title="Only if" hint="Leave empty for every chat at any time.">
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {PLATFORMS.map((p) => (
                <label key={p} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={platforms.includes(p)}
                    onCheckedChange={(on) => patch({ conditions: { ...d.conditions, platforms: on ? [...platforms, p] : platforms.filter((x) => x !== p) } })} />
                  <PlatformIcon platform={p} size={14} /> {PLATFORM[p].label}
                </label>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={!!hours} onCheckedChange={(on) => patch({ conditions: { ...d.conditions, hours: on ? { from: '22:00', to: '09:00' } : undefined } })} />
              Only between
              <Input type="time" value={hours?.from ?? '22:00'} disabled={!hours} className="h-8 w-28" aria-label="From"
                onChange={(e) => patch({ conditions: { ...d.conditions, hours: { from: e.target.value, to: hours?.to ?? '09:00' } } })} />
              and
              <Input type="time" value={hours?.to ?? '09:00'} disabled={!hours} className="h-8 w-28" aria-label="To"
                onChange={(e) => patch({ conditions: { ...d.conditions, hours: { from: hours?.from ?? '22:00', to: e.target.value } } })} />
            </label>
          </Part>

          <Part n={3} title="Then">
            <ol className="space-y-0">
              {d.steps.map((s, i) => (
                <li key={i} className="relative pb-3 pl-7 last:pb-0">
                  {i < d.steps.length - 1 && <span className="absolute top-7 bottom-0 left-[11px] w-px bg-border" aria-hidden />}
                  <span className="absolute top-1 left-0 flex size-6 items-center justify-center rounded-full border bg-background text-[11px] font-medium tabular-nums">{i + 1}</span>
                  <div className="space-y-2 rounded-lg border p-3">
                    <div className="flex items-center gap-2">
                      <span className="flex items-center gap-1.5 text-sm font-medium [&_svg]:size-3.5 [&_svg]:text-muted-foreground">{STEP_ICON[s.type]} {STEP_LABEL[s.type]}</span>
                      <span className="ml-auto flex items-center">
                        <Button size="icon-sm" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label="Move down" disabled={i === d.steps.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label="Remove step" disabled={d.steps.length === 1} onClick={() => patch({ steps: d.steps.filter((_, j) => j !== i) })}><X /></Button>
                      </span>
                    </div>
                    <StepFields step={s} view={view} onChange={(x) => setStep(i, x)} />
                  </div>
                </li>
              ))}
            </ol>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" disabled={d.steps.length >= 20}><Plus /> Add a step</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {(Object.keys(STEP_LABEL) as Array<FlowStep['type']>).map((t) => (
                  <DropdownMenuItem key={t} onSelect={() => add(t)} className="[&_svg]:size-3.5">{STEP_ICON[t]} {STEP_LABEL[t]}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </Part>

          <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
            While the AI assistant answers a chat, automations still label, assign and set the status, but leave the messages to the assistant.
            Messenger, Instagram and WhatsApp allow a message only within 24 hours of the customer&apos;s last message.
          </p>
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-sm"><Switch checked={d.enabled} onCheckedChange={(on) => patch({ enabled: on })} /> On</label>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button disabled={save.isPending || !d.name.trim()} onClick={() => save.mutate()}>{save.isPending && <Spinner />} {d.id ? 'Save' : 'Add automation'}</Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Part({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-baseline gap-2 text-sm font-medium">
        <span className="font-mono text-xs text-muted-foreground tabular-nums">{n}</span> {title}
        {hint && <span className="text-xs font-normal text-muted-foreground">{hint}</span>}
      </h3>
      <div className="space-y-2">{children}</div>
    </section>
  )
}

function MinutesInput({ value, onChange, label }: { value: number; onChange: (m: number) => void; label: string }) {
  const unit = value % 1440 === 0 ? 1440 : value % 60 === 0 ? 60 : 1
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <Input type="number" min={1} className="h-8 w-20" value={value / unit} aria-label={label}
        onChange={(e) => onChange(Math.max(1, Math.round(Number(e.target.value) || 1)) * unit)} />
      <Select value={String(unit)} onValueChange={(u) => onChange(Math.max(1, Math.round(value / unit)) * Number(u))}>
        <SelectTrigger size="sm" className="w-28" aria-label="Unit"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="1">minutes</SelectItem>
          <SelectItem value="60">hours</SelectItem>
          <SelectItem value="1440">days</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}

function StepFields({ step: s, view, onChange }: { step: FlowStep; view: FlowsView; onChange: (s: FlowStep) => void }) {
  switch (s.type) {
    case 'SEND':
      return (
        <div className="space-y-1">
          <Textarea rows={3} value={s.text} maxLength={1000} placeholder="Hi {name}! Thanks for your message…" aria-label="Message" onChange={(e) => onChange({ ...s, text: e.target.value })} />
          <p className="text-xs text-muted-foreground">{'{name}'} is the customer&apos;s first name.</p>
        </div>
      )
    case 'LABEL':
      return (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={s.remove ? 'remove' : 'add'} onValueChange={(v) => onChange({ ...s, remove: v === 'remove' })}>
            <SelectTrigger size="sm" className="w-28" aria-label="Add or remove"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="add">Add</SelectItem><SelectItem value="remove">Remove</SelectItem></SelectContent>
          </Select>
          <Input list="flow-labels" value={s.label} maxLength={40} placeholder="Label" className="h-8 w-48" aria-label="Label" onChange={(e) => onChange({ ...s, label: e.target.value })} />
          <datalist id="flow-labels">{view.labels.map((l) => <option key={l} value={l} />)}</datalist>
        </div>
      )
    case 'ASSIGN':
      return (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {view.team.map((m) => (
              <label key={m.id} className="flex items-center gap-2 text-sm">
                <Checkbox checked={s.users.includes(m.id)} onCheckedChange={(on) => onChange({ ...s, users: on ? [...s.users, m.id] : s.users.filter((x) => x !== m.id) })} /> {m.name}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Choose several to share chats: each goes to whoever of them has the fewest open chats.</p>
        </div>
      )
    case 'STATUS':
      return (
        <Select value={s.status} onValueChange={(v) => onChange({ ...s, status: v as ConversationStatus })}>
          <SelectTrigger size="sm" className="w-40" aria-label="Status"><SelectValue /></SelectTrigger>
          <SelectContent>{(Object.keys(STATUS_LABEL) as ConversationStatus[]).map((k) => <SelectItem key={k} value={k}>{STATUS_LABEL[k]}</SelectItem>)}</SelectContent>
        </Select>
      )
    case 'WAIT':
      return (
        <div className="space-y-2">
          <MinutesInput value={s.minutes} label="Wait" onChange={(m) => onChange({ ...s, minutes: m })} />
          <label className={cn('flex items-center gap-2 text-sm')}>
            <Checkbox checked={s.stop_on_reply !== false} onCheckedChange={(on) => onChange({ ...s, stop_on_reply: !!on })} /> Stop if the customer writes during the wait
          </label>
        </div>
      )
    case 'HAND_OVER':
      return <p className="text-xs text-muted-foreground">The AI assistant stops answering this chat; your team takes it.</p>
    case 'AI_ON':
      return <p className="text-xs text-muted-foreground">The AI assistant answers this chat again (if it is on for this channel).</p>
  }
}
