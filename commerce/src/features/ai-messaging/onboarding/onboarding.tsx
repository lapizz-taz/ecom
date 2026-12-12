import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, ChevronLeft, MessageCircle, PackageCheck, Plus, Send, ShoppingBag, Trash2, Truck, X } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { BrandLogo, type Brand } from '@/components/brand/brand-logo'
import { LogoMark } from '@/components/brand/logo'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { saveDelivery } from '@/features/inbox/ai-setup'
import { toUserMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'
import {
  type AiChannel, aiGreetingSave, aiPreview, aiSettingsSave, aiSettingsView, aiSetupSave, aiSetupView, type AiSetupView, type PreviewMessage,
} from '@/services/ai-assistant'
import { type AutoTrainDraft, autoTrainApprove, autoTrainRun, autoTrainView } from '@/services/ai-builder'
import { ADVANCE_RULES, PAYMENT_METHODS, WHO_PAYS, WHO_PAYS_MIND } from '../../../../supabase/functions/_shared/ai/setup.ts'
import {
  connected, initialDraft, LANGUAGES, type OnboardDraft, resumeAt, RETURN_DAYS, started, type StepId, STEPS, stepProblem, summary,
} from './steps'

// The setup dialog of the AI onboarding (design "Set up Fullfilio AI", 12 Dec 2026): a welcome, eight steps with the
// list of steps beside them on a computer (full screen, with dashes for progress, on a phone), each saved on Continue,
// then Go live and "Fullfilio AI is live". Closing it keeps what was saved; opening it again goes on where it was left.

const LAST_KEY = (merchant: string) => `ai-onboarding-step:${merchant}`
const readLast = (merchant: string) => { try { return localStorage.getItem(LAST_KEY(merchant)) } catch { return null } }
const writeLast = (merchant: string, id: string) => { try { localStorage.setItem(LAST_KEY(merchant), id) } catch { /* storage off */ } }

const PLATFORMS: Array<{ platform: AiChannel['platform']; brand: Brand; label: string }> = [
  { platform: 'FACEBOOK', brand: 'messenger', label: 'Facebook Page · Messenger' },
  { platform: 'INSTAGRAM', brand: 'instagram', label: 'Instagram' },
  { platform: 'WHATSAPP', brand: 'whatsapp', label: 'WhatsApp' },
]

export function AiOnboarding({ view, onClose }: { view: AiSetupView; onClose: () => void }) {
  const settings = useQuery({ queryKey: ['ai-settings'], queryFn: aiSettingsView })
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent showCloseButton={false} aria-describedby={undefined} data-testid="ai-onboarding"
        className="flex flex-col gap-0 overflow-hidden p-0 max-md:inset-0 max-md:h-dvh max-md:max-h-none max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0 md:h-[min(700px,calc(100dvh-2rem))] md:max-w-[1000px]">
        {settings.data
          ? <Setup view={view} channels={settings.data.channels} chosen={settings.data.settings.channel_ids} greeting={settings.data.settings.greeting}
            platformReady={settings.data.platform.ready} onClose={onClose} />
          : (
            <div className="grid flex-1 place-items-center p-6 text-sm text-muted-foreground">
              <DialogTitle className="sr-only">Set up Fullfilio AI</DialogTitle>
              {settings.error ? <div className="grid justify-items-center gap-3"><p>{toUserMessage(settings.error)}</p><Button variant="outline" onClick={() => settings.refetch()}>Try again</Button></div> : <Spinner />}
            </div>
          )}
      </DialogContent>
    </Dialog>
  )
}

function Setup({ view, channels, chosen, greeting, platformReady, onClose }: {
  view: AiSetupView; channels: AiChannel[]; chosen: string[]; greeting: string | null | undefined; platformReady: boolean; onClose: () => void
}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { access } = useAuth()
  const merchantId = access?.merchant_id ?? 'store'
  const [d, setD] = useState<OnboardDraft>(() => initialDraft(view, channels, chosen, greeting))
  // -1: the welcome; STEPS.length: live.
  const [at, setAt] = useState(() => (started(view) ? resumeAt(view, readLast(merchantId)) : -1))
  const [done, setDone] = useState<Set<StepId>>(() => new Set(STEPS.slice(0, Math.max(0, started(view) ? resumeAt(view, readLast(merchantId)) : 0)).map((s) => s.id)))
  const [problem, setProblem] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [learn, setLearn] = useState<{ picked: Set<string>; approved: number }>({ picked: new Set(), approved: 0 })
  const step = at >= 0 && at < STEPS.length ? STEPS[at] : null
  const set = (patch: Partial<OnboardDraft>) => { setD((x) => ({ ...x, ...patch })); setProblem(null) }
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => { bodyRef.current?.scrollTo?.({ top: 0 }); if (step) writeLast(merchantId, step.id) }, [at, step, merchantId])

  const drafts = useQuery({ queryKey: ['auto-train'], queryFn: autoTrainView, enabled: step?.id === 'learn' || step?.id === 'live' })

  const refresh = () => Promise.all(['ai-setup', 'ai-settings', 'ai-examples', 'delivery-zones', 'auto-train', 'ai-training'].map((k) => qc.invalidateQueries({ queryKey: [k] })))

  const save = useMutation({
    mutationFn: async (id: StepId) => {
      switch (id) {
        case 'channels':
          await aiSettingsSave({ channel_ids: d.channelIds })
          break
        case 'sells':
          await aiSetupSave({ knowledge: { store_name: d.store_name.trim() || null, sells: d.sells.trim() } })
          break
        case 'delivery': {
          await saveDelivery({ zones: d.zones, removed: d.removed, freeOver: d.freeOn ? d.freeOver : '0' }, view)
          // The saved areas get their ids, so a second Continue updates them instead of adding them again.
          const fresh = await aiSetupView()
          if (fresh) setD((x) => ({ ...x, removed: [], zones: initialDraft(fresh, channels, x.channelIds, x.greeting).zones }))
          break
        }
        case 'payment':
          await aiSetupSave({ knowledge: { payment_methods: d.payment_methods, advance_rule: d.advance_rule ?? null,
            advance_note: d.advance_rule && d.advance_rule !== 'NONE' && d.advance_note.trim() ? d.advance_note.trim() : null } })
          break
        case 'returns': {
          const some = (d.return_days ?? 0) > 0
          await aiSetupSave({ knowledge: { return_days: d.return_days,
            return_pays_damaged: some ? d.return_pays_damaged ?? null : null, return_pays_wrong: some ? d.return_pays_wrong ?? null : null,
            return_pays_mind: some ? d.return_pays_mind ?? null : null } })
          break
        }
        case 'voice':
          // Through the AI's settings: the setup's own save predates "Banglish or English" (SQL 18) and refuses it.
          await aiSettingsSave({ reply_language: d.reply_language })
          if ((greeting ?? '') !== d.greeting.trim()) await aiGreetingSave(d.greeting.trim()).catch((e: unknown) => {
            // Before SQL 8 a store has no greeting: the rest is saved.
            if (!/ai_greeting_save|Could not find the function/i.test(String((e as Error)?.message))) throw e
          })
          break
        case 'learn': {
          const list = (drafts.data?.drafts ?? []).filter((x) => learn.picked.has(x.id))
          for (const x of list) await autoTrainApprove(x)
          setLearn((l) => ({ ...l, approved: l.approved + list.length, picked: new Set() }))
          break
        }
        default:
          break
      }
    },
    onSuccess: async (_, id) => {
      setSavedAt(Date.now())
      setDone((s) => new Set(s).add(id))
      await refresh()
      setAt((i) => i + 1)
    },
    onError: (e) => setProblem(toUserMessage(e)),
  })

  const live = useMutation({
    mutationFn: async () => {
      await aiSetupSave({ finish: true })
      const ids = d.channelIds.length ? d.channelIds : connected(channels).map((c) => c.id)
      await aiSettingsSave({ enabled: true, channel_ids: ids })
    },
    onSuccess: async () => {
      await refresh()
      await qc.invalidateQueries({ queryKey: ['ai-inbox-counts'] })
      setAt(STEPS.length)
    },
    onError: (e) => setProblem(toUserMessage(e)),
  })

  const next = () => {
    if (!step) { setAt(0); return }
    const p = stepProblem(step.id, d)
    if (p) { setProblem(p); return }
    if (step.id === 'live') { live.mutate(); return }
    save.mutate(step.id)
  }
  const busy = save.isPending || live.isPending
  const finished = at >= STEPS.length
  const total = STEPS.length
  const missing = STEPS.filter((s) => ['sells', 'delivery', 'payment', 'returns'].includes(s.id) && !done.has(s.id))

  if (finished) return <LiveScreen onOpen={(to) => { onClose(); navigate(to) }} onClose={onClose} />

  return (
    <>
      {/* Header: the computer's (title, step count, close) and the phone's (back, title, close). */}
      <header className="flex shrink-0 items-center gap-3 border-b px-3 py-2 md:px-6 md:py-4">
        <button type="button" aria-label="Back" onClick={() => setAt((i) => Math.max(-1, i - 1))} disabled={at < 0 || busy}
          className={cn('grid size-11 place-items-center rounded-lg text-foreground hover:bg-muted md:hidden', at < 0 && 'invisible')}>
          <ChevronLeft className="size-5" />
        </button>
        <LogoMark className="hidden size-8 rounded-lg md:block" />
        <div className="min-w-0 flex-1 max-md:text-center">
          <DialogTitle className="text-[15px] font-medium md:text-base">Set up Fullfilio AI</DialogTitle>
          <DialogDescription className="hidden text-[13px] md:block">Nothing reaches customers until you go live</DialogDescription>
        </div>
        {step && <span className="hidden font-mono text-xs text-muted-foreground tabular-nums md:block">Step {at + 1} of {total}</span>}
        <button type="button" aria-label="Close" onClick={onClose} className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground md:size-9">
          <X className="size-5 md:size-[18px]" />
        </button>
      </header>
      {/* Progress: a thin bar on a computer, one dash per step on a phone. */}
      <div aria-hidden className="hidden h-[3px] shrink-0 bg-muted md:block">
        <div className="h-full bg-brand transition-[width] duration-300 ease-out motion-reduce:transition-none" style={{ width: `${Math.max(0, ((at + (step ? 1 : 0)) / total) * 100)}%` }} />
      </div>
      {step && (
        <div aria-hidden className="flex shrink-0 gap-1 px-5 pt-1 md:hidden">
          {STEPS.map((s, i) => <span key={s.id} className={cn('h-1 flex-1 rounded-full', i <= at ? 'bg-brand' : 'bg-muted')} />)}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <nav aria-label="Setup steps" className="hidden w-[260px] shrink-0 overflow-y-auto border-r bg-muted/40 p-4 md:block">
          <ol className="grid gap-0.5">
            {STEPS.map((s, i) => {
              const here = i === at
              const ok = done.has(s.id) && !here
              // A step can be opened once the ones before it are answered.
              const open = i <= at || STEPS.slice(0, i).every((x) => done.has(x.id) || x.optional)
              return (
                <li key={s.id}>
                  <button type="button" disabled={!open || busy} onClick={() => { setProblem(null); setAt(i) }} aria-current={here ? 'step' : undefined}
                    className={cn('flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors disabled:cursor-default',
                      here ? 'bg-card font-medium text-foreground shadow-xs ring-1 ring-border' : 'text-muted-foreground enabled:hover:bg-card/70 enabled:hover:text-foreground')}>
                    <span className={cn('grid size-6 shrink-0 place-items-center rounded-full border font-mono text-[11px] tabular-nums',
                      ok ? 'border-emerald-700 bg-emerald-700 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-black'
                        : here ? 'border-brand bg-brand text-white' : 'border-border bg-card')}>
                      {ok ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{s.title}</span>
                    {s.optional && <span className="text-[11px] text-muted-foreground">Optional</span>}
                  </button>
                </li>
              )
            })}
          </ol>
        </nav>

        <div ref={bodyRef} className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto grid max-w-[640px] gap-5 px-5 py-6 md:px-10 md:py-8">
            {!step ? <Welcome /> : (
              <>
                <div className="grid gap-2">
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">Step {at + 1} of {total} · {step.title}</span>
                  <h2 className="text-2xl leading-tight font-medium text-balance">{step.question}</h2>
                  <p className="text-sm text-muted-foreground">{step.hint}</p>
                </div>
                <fieldset disabled={busy} className="grid min-w-0 gap-5">
                  {step.id === 'channels' && <ChannelsStep d={d} set={set} channels={channels} />}
                  {step.id === 'sells' && <SellsStep d={d} set={set} />}
                  {step.id === 'delivery' && <DeliveryStep d={d} setD={setD} set={set} canEdit={view.delivery.can_edit} />}
                  {step.id === 'payment' && <PaymentStep d={d} set={set} />}
                  {step.id === 'returns' && <ReturnsStep d={d} set={set} />}
                  {step.id === 'voice' && <VoiceStep d={d} set={set} />}
                  {step.id === 'learn' && <LearnStep drafts={drafts.data} loading={drafts.isLoading} picked={learn.picked}
                    onPick={(picked) => setLearn((l) => ({ ...l, picked }))} onRead={() => drafts.refetch()} />}
                  {step.id === 'live' && <LiveStep d={d} channels={channels} learnt={learn.approved} missing={missing.map((s) => s.title)} platformReady={platformReady} />}
                </fieldset>
              </>
            )}
          </div>
        </div>
      </div>

      <footer className="flex shrink-0 items-center gap-3 border-t px-5 py-3 max-md:flex-col max-md:items-stretch max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6">
        {problem && <p role="alert" className="text-sm text-destructive md:order-2 md:flex-1 md:text-right">{problem}</p>}
        <Button variant="ghost" className="max-md:hidden" onClick={() => { setProblem(null); setAt((i) => i - 1) }} disabled={at < 0 || busy}>Back</Button>
        {!problem && <span className="text-center text-xs text-muted-foreground md:flex-1 md:text-left" aria-live="polite">{savedAt ? 'Saved' : step ? 'Saved as you go' : ''}</span>}
        {step?.optional && <Button variant="outline" className="max-md:order-2 max-md:h-11 md:order-3" disabled={busy} onClick={() => { setProblem(null); setAt((i) => i + 1) }}>Skip</Button>}
        <Button className="h-11 px-5 max-md:text-base md:order-4 md:h-10" disabled={busy || (step?.id === 'live' && missing.length > 0)} onClick={next}>
          {busy && <Spinner />}
          {!step ? 'Start setup' : step.id === 'live' ? 'Go live' : 'Continue'}
          {!busy && step?.id !== 'live' && <ArrowRight />}
        </Button>
      </footer>
    </>
  )
}

// ---------------------------------------------------------------- the screens

function Welcome() {
  const cards: Array<[ReactNode, string, string]> = [
    [<MessageCircle key="a" />, 'Answers chats', 'Product questions, prices and delivery, day and night.'],
    [<ShoppingBag key="b" />, 'Takes orders', 'Collects the name, number and address, then shows the total.'],
    [<Truck key="c" />, 'Tracks parcels', 'Tells customers where their order is.'],
  ]
  return (
    <div className="grid gap-6 py-2" data-testid="ai-onboarding-welcome">
      <div className="grid gap-2">
        <h2 className="text-2xl leading-tight font-medium text-balance md:text-[28px]">Let’s get your AI sales agent ready</h2>
        <p className="text-[15px] text-muted-foreground">A few questions about your shop. The AI uses your answers in every chat, and you can change them later.</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-3">
        {cards.map(([icon, t, s]) => (
          <li key={t} className="grid gap-2 rounded-xl border p-4">
            <span className="text-brand [&_svg]:size-5">{icon}</span>
            <span className="text-sm font-medium">{t}</span>
            <span className="text-[13px] text-muted-foreground">{s}</span>
          </li>
        ))}
      </ul>
      <p className="text-[13px] text-muted-foreground">About 5 minutes</p>
    </div>
  )
}

function LiveScreen({ onOpen, onClose }: { onOpen: (to: string) => void; onClose: () => void }) {
  return (
    <div className="grid flex-1 place-items-center px-6 py-10" data-testid="ai-onboarding-live">
      <DialogTitle className="sr-only">Fullfilio AI is live</DialogTitle>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute top-3 right-3 grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
        <X className="size-5" />
      </button>
      <div className="grid max-w-md justify-items-center gap-4 text-center">
        <span className="grid size-14 place-items-center rounded-2xl bg-emerald-700 text-white dark:bg-emerald-500 dark:text-black"><Check className="size-7" strokeWidth={2.5} /></span>
        <h2 className="text-2xl font-medium">Fullfilio AI is live</h2>
        <p className="text-[15px] text-muted-foreground">It answers new messages on the Pages you chose. Chats it cannot answer wait for your team in Unified Inbox.</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <Button className="h-11 px-5" onClick={() => onOpen('/admin/ai/inbox')}>Open Unified Inbox</Button>
          <Button variant="outline" className="h-11 px-5" onClick={() => onOpen('/admin/ai/controls')}>AI Controls</Button>
        </div>
      </div>
    </div>
  )
}

type Setter = (patch: Partial<OnboardDraft>) => void

function ChannelsStep({ d, set, channels }: { d: OnboardDraft; set: Setter; channels: AiChannel[] }) {
  const toggle = (id: string, on: boolean) => set({ channelIds: on ? [...new Set([...d.channelIds, id])] : d.channelIds.filter((x) => x !== id) })
  return (
    <ul className="grid gap-2" aria-label="Channels">
      {PLATFORMS.map((p) => {
        const mine = channels.filter((c) => c.platform === p.platform)
        if (!mine.length) {
          return (
            <li key={p.platform} className="flex items-center gap-3 rounded-xl border p-4">
              <BrandLogo brand={p.brand} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{p.label}</span>
                <span className="block text-[13px] text-muted-foreground">Not connected</span>
              </span>
              <Button asChild variant="outline" size="sm"><Link to="/admin/inbox/channels">Connect</Link></Button>
            </li>
          )
        }
        return mine.map((c) => {
          const off = c.status === 'DISCONNECTED'
          return (
            <li key={c.id} className="flex items-center gap-3 rounded-xl border p-4">
              <BrandLogo brand={p.brand} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{c.name}</span>
                <span className="block text-[13px] text-muted-foreground">{off ? 'Not connected: connect it again under Channels' : `${p.label.split(' · ').at(-1)} · connected`}</span>
              </span>
              {off ? <Button asChild variant="outline" size="sm"><Link to="/admin/inbox/channels">Connect</Link></Button> : (
                <label className="flex cursor-pointer items-center gap-2 text-[13px]">
                  <Checkbox checked={d.channelIds.includes(c.id)} onCheckedChange={(x) => toggle(c.id, x === true)} aria-label={`AI replies on ${c.name}`} />
                  AI replies here
                </label>
              )}
            </li>
          )
        })
      })}
      {!connected(channels).length && <p className="text-[13px] text-muted-foreground">No Page is connected yet. You can go on without one: what you answer here is saved, and the AI starts once a Page is connected and chosen in AI Controls.</p>}
    </ul>
  )
}

function Labelled({ label, hint, children, htmlFor }: { label: string; hint?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">{label}</label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function SellsStep({ d, set }: { d: OnboardDraft; set: Setter }) {
  return (
    <>
      <Labelled label="Shop name customers know" htmlFor="ob-name">
        <Input id="ob-name" className="h-11 text-base md:h-10 md:text-sm" maxLength={120} value={d.store_name} onChange={(e) => set({ store_name: e.target.value })} />
      </Labelled>
      <Labelled label="What you sell" htmlFor="ob-sells" hint="For example: gold-plated rings, earrings and bracelets for women, ৳600 to ৳3,000.">
        <Textarea id="ob-sells" rows={4} maxLength={600} className="text-base md:text-sm" value={d.sells} onChange={(e) => set({ sells: e.target.value })} />
      </Labelled>
    </>
  )
}

function DeliveryStep({ d, setD, set, canEdit }: { d: OnboardDraft; setD: React.Dispatch<React.SetStateAction<OnboardDraft>>; set: Setter; canEdit: boolean }) {
  const zone = (i: number, patch: Partial<OnboardDraft['zones'][number]>) => setD((x) => ({ ...x, zones: x.zones.map((z, j) => (j === i ? { ...z, ...patch } : z)) }))
  const remove = (i: number) => setD((x) => ({ ...x, zones: x.zones.filter((_, j) => j !== i), removed: x.zones[i].id ? [...x.removed, x.zones[i].id!] : x.removed }))
  const add = () => setD((x) => ({ ...x, zones: [...x.zones.filter((z) => !z.is_default), { name: '', districts: '', areas: '', charge: '', days: '', return_charge: 0, is_default: false }, ...x.zones.filter((z) => z.is_default)] }))
  return (
    <>
      {!canEdit && <p className="rounded-lg bg-muted px-3 py-2 text-sm">Delivery charges are store settings: the owner, or anyone allowed to change settings, can change them.</p>}
      <ul className="grid gap-3" aria-label="Delivery areas">
        {d.zones.map((z, i) => (
          <li key={z.id ?? `new-${i}`} className="grid gap-3 rounded-xl border p-4">
            <div className="flex items-start gap-2">
              <div className="grid min-w-0 flex-1 gap-1">
                <Input aria-label="Area name" value={z.name} disabled={!canEdit} placeholder="Area name" maxLength={60}
                  className="h-10 border-transparent px-0 text-[15px] font-medium shadow-none focus-visible:border-input focus-visible:px-3" onChange={(e) => zone(i, { name: e.target.value })} />
                {z.is_default
                  ? <span className="text-xs text-muted-foreground">Everywhere else in Bangladesh</span>
                  : (
                    <label className="grid gap-1 text-xs text-muted-foreground">Districts
                      <Input aria-label={`Districts in ${z.name || 'this area'}`} value={z.districts} disabled={!canEdit} placeholder="For example Dhaka, Gazipur"
                        className="h-11 text-base text-foreground md:h-10 md:text-sm" onChange={(e) => zone(i, { districts: e.target.value })} />
                    </label>
                  )}
              </div>
              {canEdit && !z.is_default && (
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${z.name || 'area'}`} onClick={() => remove(i)}><Trash2 /></Button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 text-xs text-muted-foreground">Charge (৳)
                <Input type="number" min={0} inputMode="numeric" value={z.charge} disabled={!canEdit} className="h-11 text-base text-foreground md:h-10 md:text-sm" onChange={(e) => zone(i, { charge: e.target.value })} />
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">Working days
                <Input value={z.days} maxLength={20} disabled={!canEdit} placeholder="1-2" className="h-11 text-base text-foreground md:h-10 md:text-sm" onChange={(e) => zone(i, { days: e.target.value })} />
              </label>
            </div>
          </li>
        ))}
      </ul>
      {canEdit && <Button type="button" variant="ghost" className="w-fit px-0 text-brand hover:bg-transparent hover:text-brand/80" onClick={add}><Plus /> Add an area</Button>}
      <div className="grid gap-2 rounded-xl border p-4">
        <label className="flex cursor-pointer items-center gap-3 text-sm">
          <Checkbox checked={d.freeOn} disabled={!canEdit} onCheckedChange={(x) => set({ freeOn: x === true })} />
          Free delivery on bigger orders
        </label>
        {d.freeOn && (
          <label className="ml-7 grid max-w-56 gap-1 text-xs text-muted-foreground">Orders over (৳)
            <Input type="number" min={0} inputMode="numeric" value={d.freeOver} disabled={!canEdit} className="h-11 text-base text-foreground md:h-10 md:text-sm" onChange={(e) => set({ freeOver: e.target.value })} />
          </label>
        )}
      </div>
    </>
  )
}

function Choice({ on, onClick, children, role = 'radio' }: { on: boolean; onClick: () => void; children: ReactNode; role?: 'radio' | 'checkbox' }) {
  return (
    <button type="button" role={role} aria-checked={on} onClick={onClick}
      className={cn('flex min-h-11 items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left text-sm transition-colors',
        on ? 'border-brand bg-brand-soft' : 'hover:bg-muted/60')}>
      {role === 'radio'
        ? <span className={cn('grid size-4 shrink-0 place-items-center rounded-full border', on ? 'border-brand' : 'border-muted-foreground/40')}>{on && <span className="size-2 rounded-full bg-brand" />}</span>
        : <span className={cn('grid size-4 shrink-0 place-items-center rounded-[4px] border', on ? 'border-brand bg-brand text-white' : 'border-muted-foreground/40')}>{on && <Check className="size-3" strokeWidth={3} />}</span>}
      <span className="min-w-0">{children}</span>
    </button>
  )
}

function PaymentStep({ d, set }: { d: OnboardDraft; set: Setter }) {
  const toggle = (v: string) => set({ payment_methods: d.payment_methods.includes(v) ? d.payment_methods.filter((x) => x !== v) : [...d.payment_methods, v] })
  return (
    <>
      <div className="grid gap-2" role="group" aria-label="Ways to pay">
        <p className="text-sm font-medium">Ways to pay</p>
        <div className="flex flex-wrap gap-2">
          {PAYMENT_METHODS.map((m) => <Choice key={m.value} role="checkbox" on={d.payment_methods.includes(m.value)} onClick={() => toggle(m.value)}>{m.label}</Choice>)}
        </div>
      </div>
      <div className="grid gap-2" role="radiogroup" aria-label="When is an advance needed?">
        <p className="text-sm font-medium">When is an advance needed?</p>
        {ADVANCE_RULES.map((r) => <Choice key={r.value} on={d.advance_rule === r.value} onClick={() => set({ advance_rule: r.value })}>{r.label}</Choice>)}
      </div>
      {d.advance_rule && d.advance_rule !== 'NONE' && (
        <Labelled label="How much, and where to send it" htmlFor="ob-adv" hint="The AI tells customers exactly this.">
          <Textarea id="ob-adv" rows={2} maxLength={400} className="text-base md:text-sm" value={d.advance_note} onChange={(e) => set({ advance_note: e.target.value })}
            placeholder="The delivery charge to bKash 01XXX-XXXXXX (Payment)" />
        </Labelled>
      )}
    </>
  )
}

function ReturnsStep({ d, set }: { d: OnboardDraft; set: Setter }) {
  const days = d.return_days !== undefined && !RETURN_DAYS.includes(d.return_days) ? [...RETURN_DAYS, d.return_days].sort((a, b) => a - b) : RETURN_DAYS
  const who = (label: string, key: 'return_pays_damaged' | 'return_pays_wrong' | 'return_pays_mind', options: typeof WHO_PAYS) => (
    <div className="grid gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Select value={d[key] ?? ''} onValueChange={(v) => set({ [key]: v })}>
        <SelectTrigger aria-label={label} className="h-11 w-full md:h-10"><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  )
  return (
    <>
      <div className="grid gap-2">
        <p className="text-sm font-medium" id="ob-days">Days to ask for a return or exchange</p>
        <div role="radiogroup" aria-labelledby="ob-days" className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 sm:flex">
          {days.map((n) => (
            <button key={n} type="button" role="radio" aria-checked={d.return_days === n} onClick={() => set({ return_days: n })}
              className={cn('min-h-10 flex-1 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:text-foreground',
                d.return_days === n && 'bg-card font-medium text-foreground shadow-xs')}>
              {n === 0 ? 'No returns' : `${n} days`}
            </button>
          ))}
        </div>
      </div>
      {(d.return_days ?? 0) > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          {who('Damaged item: who pays delivery?', 'return_pays_damaged', WHO_PAYS)}
          {who('Wrong item: who pays delivery?', 'return_pays_wrong', WHO_PAYS)}
          {who('Changed their mind', 'return_pays_mind', WHO_PAYS_MIND)}
        </div>
      )}
    </>
  )
}

function VoiceStep({ d, set }: { d: OnboardDraft; set: Setter }) {
  return (
    <>
      <div className="grid gap-2" role="radiogroup" aria-label="Reply language">
        <p className="text-sm font-medium">Reply language</p>
        {LANGUAGES.map((l) => (
          <Choice key={l.value} on={d.reply_language === l.value} onClick={() => set({ reply_language: l.value })}>
            <span className="block">{l.label}</span>
            <span className="block text-xs text-muted-foreground">{l.hint}</span>
          </Choice>
        ))}
      </div>
      <Labelled label="Greeting (optional)" htmlFor="ob-greet" hint="Sent first when someone writes for the first time. Leave it empty for none.">
        <Textarea id="ob-greet" rows={3} maxLength={500} className="text-base md:text-sm" value={d.greeting} onChange={(e) => set({ greeting: e.target.value })}
          placeholder="Hi! Thanks for writing to us. What are you looking for today?" />
      </Labelled>
    </>
  )
}

function LearnStep({ drafts, loading, picked, onPick, onRead }: {
  drafts: { drafts: AutoTrainDraft[] } | null | undefined; loading: boolean; picked: Set<string>; onPick: (s: Set<string>) => void; onRead: () => void
}) {
  const run = useMutation({
    mutationFn: () => autoTrainRun(90),
    onSuccess: async () => { onRead() },
  })
  const list = drafts?.drafts ?? []
  // Every new suggestion starts ticked.
  const seen = useRef(new Set<string>())
  useEffect(() => {
    const fresh = list.filter((x) => !seen.current.has(x.id))
    if (!fresh.length) return
    fresh.forEach((x) => seen.current.add(x.id))
    onPick(new Set([...picked, ...fresh.map((x) => x.id)]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list])
  if (loading) return <Spinner />
  if (drafts === null) return <p className="rounded-xl border p-4 text-sm text-muted-foreground">Learning from chats is not available yet. Skip this step; it can be done later in AI Agent Builder.</p>
  const result = run.data
  return (
    <div className="grid gap-3">
      {!list.length && (
        <div className="grid justify-items-start gap-3 rounded-xl border p-4">
          <p className="text-sm">The AI reads your team’s own replies (never the AI’s or automatic ones) and writes general answers from them, without any customer’s number, address or order.</p>
          <Button variant="outline" onClick={() => run.mutate()} disabled={run.isPending}>{run.isPending && <Spinner />} Read my team’s chats</Button>
          {run.isPending && <p className="text-xs text-muted-foreground">Reading up to 90 days of replies. This takes up to a minute.</p>}
          {run.error && <p className="text-sm text-destructive">{toUserMessage(run.error)}</p>}
          {result && (result.few || !result.saved) && (
            <p className="text-sm text-muted-foreground">{result.few ? 'Your team has not answered enough chats yet. Skip this for now and run it later in AI Agent Builder.' : 'Nothing new to learn: your answers already cover them.'}</p>
          )}
        </div>
      )}
      {list.length > 0 && (
        <>
          <p className="text-sm text-muted-foreground"><span className="font-mono tabular-nums">{picked.size}</span> of <span className="font-mono tabular-nums">{list.length}</span> ticked. Ticked answers are used once you go live.</p>
          <ul className="divide-y rounded-xl border" aria-label="Suggested answers">
            {list.map((x) => (
              <li key={x.id}>
                <label className="flex cursor-pointer gap-3 px-4 py-3">
                  <Checkbox className="mt-0.5" checked={picked.has(x.id)} aria-label={`Use the answer to ${x.question}`}
                    onCheckedChange={(on) => { const s = new Set(picked); if (on === true) s.add(x.id); else s.delete(x.id); onPick(s) }} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{x.question}</span>
                    <span className="block text-[13px] text-muted-foreground">{x.answer}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function LiveStep({ d, channels, learnt, missing, platformReady }: { d: OnboardDraft; channels: AiChannel[]; learnt: number; missing: string[]; platformReady: boolean }) {
  const lines = useMemo(() => summary(d, channels, learnt), [d, channels, learnt])
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="grid content-start gap-3">
        <ul className="grid gap-2 text-sm" aria-label="What the AI goes live with" data-testid="ai-onboarding-summary">
          {lines.map((l) => (
            <li key={l} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-500" />{l}</li>
          ))}
        </ul>
        {missing.length > 0 && <p className="rounded-lg bg-muted px-3 py-2 text-sm">Still needed: {missing.join(', ')}. Go back to answer {missing.length === 1 ? 'it' : 'them'}.</p>}
        {!platformReady && <p className="text-[13px] text-muted-foreground">Fullfilio is still connecting the AI model. It starts answering as soon as that is done.</p>}
        <p className="text-[13px] text-muted-foreground">Change any of this later in AI Agent Builder or AI Controls.</p>
      </div>
      <TestChat d={d} />
    </div>
  )
}

const STARTERS = ['Ki ki product ache?', 'Delivery charge koto?', 'Return kora jabe?']

/** A short test chat on the store's own catalog and answers: nothing is sent or ordered. */
function TestChat({ d }: { d: OnboardDraft }) {
  const [messages, setMessages] = useState<PreviewMessage[]>([])
  const [text, setText] = useState('')
  const ask = useMutation({
    mutationFn: (history: PreviewMessage[]) => aiPreview({ platform: 'FACEBOOK', messages: history, overrides: { reply_language: d.reply_language, greeting: d.greeting.trim() || null } }),
    onSuccess: (r) => setMessages((m) => [...m, ...r.replies.flatMap((x): PreviewMessage[] => {
      if (x.kind === 'cards') return [{ role: 'assistant', text: (x.cards ?? []).map((c) => `${c.title}: ${c.subtitle}`).join('\n') }]
      if (x.kind === 'image') return [{ role: 'assistant', text: x.caption ? `[photo] ${x.caption}` : '[photo]' }]
      return x.text ? [{ role: 'assistant', text: x.text }] : []
    })]),
  })
  const send = (t: string) => {
    const body = t.trim()
    if (!body || ask.isPending) return
    const history = [...messages, { role: 'customer' as const, text: body }]
    setMessages(history)
    setText('')
    ask.mutate(history)
  }
  return (
    <section aria-label="Try it" className="flex min-h-[320px] flex-col overflow-hidden rounded-xl border" data-testid="ai-onboarding-test">
      <div className="flex items-center gap-2 border-b px-4 py-2.5 text-sm font-medium"><PackageCheck className="size-4 text-muted-foreground" /> Try it as a customer</div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        {!messages.length && (
          <div className="flex flex-wrap gap-1.5">
            {STARTERS.map((s) => <button key={s} type="button" onClick={() => send(s)} className="rounded-full border px-3 py-1.5 text-[13px] hover:bg-muted">{s}</button>)}
          </div>
        )}
        {messages.map((m, i) => (
          <p key={i} className={cn('max-w-[85%] rounded-2xl px-3 py-2 text-[13px] whitespace-pre-line',
            m.role === 'customer' ? 'self-end bg-brand text-white' : 'self-start bg-muted')}>{m.text}</p>
        ))}
        {ask.isPending && <span className="self-start rounded-2xl bg-muted px-3 py-2"><Spinner /></span>}
        {ask.error && <p className="text-[13px] text-destructive">{toUserMessage(ask.error)}</p>}
      </div>
      <form className="flex gap-2 border-t p-2" onSubmit={(e) => { e.preventDefault(); send(text) }}>
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Write like a customer" aria-label="Test message" className="h-10 text-base md:text-sm" />
        <Button type="submit" size="icon" aria-label="Send" disabled={!text.trim() || ask.isPending}><Send /></Button>
      </form>
    </section>
  )
}
