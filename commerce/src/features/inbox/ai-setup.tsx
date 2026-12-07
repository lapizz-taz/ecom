import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, CircleCheck, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Field } from '@/components/common/field'
import { ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  type AiExample, aiExampleDelete, aiExamples, aiExampleSave, type AiSetupSave, aiSetupSave, aiSetupView, type AiSetupView,
  type ReplyLanguage,
} from '@/services/ai-assistant'
import { getSettings, saveDeliveryZone, updateSetting } from '@/services/settings'
import {
  ADVANCE_RULES, type Choice, OPEN_PARCEL, PAYMENT_METHODS, type SetupKnowledge, WHO_PAYS, WHO_PAYS_MIND,
} from '../../../supabase/functions/_shared/ai/setup.ts'

// The AI assistant's setup (7 Dec 2026): only what the store itself has to say before the assistant talks to
// customers, one question at a time: the store, delivery charges and times, payment, returns, the reply style, who
// handles handovers, three common questions, opening the parcel, pickup and pre-orders. Everything else (product
// details, order updates, "price koto?", sold out, the order summary, bargaining, an advance's check, damaged items,
// late parcels, sizes and care, gifts) the assistant handles with common sense (prompt.ts). Each step saves on its
// own; delivery charges and times are the store's own delivery zones and free-delivery offer.

interface ZoneDraft { id?: string; name: string; districts: string; areas: string; charge: string; days: string; return_charge: number; is_default: boolean }
interface Common { id?: string; q: string; a: string }
interface Draft {
  k: SetupKnowledge
  settings: { reply_language: ReplyLanguage; handover_notes: string }
  assignee: string | null
  zones: ZoneDraft[]
  removed: string[]
  freeOver: string
  common: Common[]
  /** The out-of-stock products open to pre-orders when not all of them are ("SOME"). */
  preorderProducts: string[]
}

interface StepDef {
  id: string
  group: 'Setup' | 'Every store'
  title: string
  question: string
  hint?: string
  required?: boolean
  keys?: Array<keyof SetupKnowledge>
  when?: (d: Draft) => boolean
  done: (d: Draft) => boolean
}

const has = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== '')

const STEPS: StepDef[] = [
  { id: 'store', group: 'Setup', title: 'Store basics', question: 'What’s your store name, and what do you sell?', required: true, keys: ['store_name', 'sells'], done: (d) => has(d.k.sells) },
  { id: 'delivery', group: 'Setup', title: 'Delivery charges', question: 'How much do you charge for delivery inside Dhaka, around Dhaka, and in the rest of Bangladesh?',
    hint: 'These are your store’s delivery charges: New Order and your website use them too. Edit the areas, the fee for each, and any free-delivery offer.', required: true, done: (d) => d.zones.some((z) => z.id) },
  { id: 'delivery_time', group: 'Setup', title: 'Delivery time', question: 'How many working days does delivery usually take in each area? Are there any locations you don’t deliver to?',
    keys: ['no_delivery'], done: (d) => d.zones.some((z) => z.days.trim()) || has(d.k.no_delivery) },
  { id: 'payment', group: 'Setup', title: 'Payment', question: 'Which payment methods do you accept, and when is an advance payment required?', required: true,
    keys: ['payment_methods', 'advance_rule', 'advance_note'], done: (d) => has(d.k.payment_methods) },
  { id: 'returns', group: 'Setup', title: 'Returns and exchanges', question: 'How many days does a customer have to request a return or exchange? What conditions apply, and who pays the delivery charge?',
    required: true, keys: ['return_days', 'return_conditions', 'return_pays_damaged', 'return_pays_wrong', 'return_pays_mind'], done: (d) => d.k.return_days !== undefined && d.k.return_days !== null },
  { id: 'style', group: 'Setup', title: 'Reply style', question: 'Should the AI reply in Bangla, English, or natural Banglish, or match each customer’s language?', keys: ['style_example'], done: (d) => has(d.k.style_example) },
  { id: 'support', group: 'Setup', title: 'Human support', question: 'When should the AI hand a chat to your team, who should receive it, and what are your support hours?',
    keys: ['support_hours'], done: (d) => has(d.k.support_hours) || has(d.settings.handover_notes) || d.assignee !== null },
  { id: 'common', group: 'Every store', title: 'Common questions', question: 'What do customers ask you most often? Add up to three common questions and the reply you usually send.',
    hint: 'Each one is saved as an approved answer: the assistant answers similar questions the same way, in any language.', done: (d) => d.common.some((c) => c.id) },
  { id: 'parcel', group: 'Every store', title: 'Opening the parcel', question: 'Can customers open the parcel before paying? If yes, what can they check while the rider is there?',
    keys: ['open_parcel', 'open_parcel_check'], done: (d) => has(d.k.open_parcel) },
  { id: 'pickup', group: 'Every store', title: 'Pickup', question: 'Can customers pick up an order? If yes, what address, opening hours, and pickup instructions should the AI share?',
    keys: ['pickup', 'pickup_address', 'pickup_hours', 'pickup_note'], done: (d) => d.k.pickup !== undefined },
  { id: 'preorders', group: 'Every store', title: 'Pre-orders', question: 'Which out-of-stock products can customers pre-order, how much advance do you take, and how long does a pre-order take?',
    hint: 'Only products that are out of stock are listed. The assistant offers a pre-order only for these, collects the customer\'s details, and the chat waits for your team in AI Management → Pre-orders.',
    keys: ['preorder', 'preorder_advance', 'preorder_days', 'preorder_note'], done: (d) => has(d.k.preorder) },
]

const LANGUAGES: Array<{ value: ReplyLanguage; label: string }> = [
  { value: 'AUTO', label: 'Match each customer' }, { value: 'BN', label: 'বাংলা' }, { value: 'EN', label: 'English' }, { value: 'BANGLISH', label: 'Banglish' },
]

/** New stores start from the three areas most Bangladeshi shops price separately. */
const PRESET_ZONES: ZoneDraft[] = [
  { name: 'Inside Dhaka', districts: 'Dhaka', areas: '', charge: '60', days: '1-2', return_charge: 0, is_default: false },
  { name: 'Around Dhaka', districts: 'Gazipur, Narayanganj, Munshiganj, Manikganj', areas: 'Savar, Keraniganj, Dhamrai, Nawabganj, Dohar', charge: '100', days: '2-3', return_charge: 0, is_default: false },
  { name: 'Rest of Bangladesh', districts: '', areas: '', charge: '130', days: '3-5', return_charge: 0, is_default: true },
]

const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase())
const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean)

function initial(v: AiSetupView, examples: AiExample[]): Draft {
  const zones = v.delivery.zones.length
    ? v.delivery.zones.map((z) => ({ id: z.id, name: z.name, districts: z.districts.map(title).join(', '), areas: z.areas.map(title).join(', '), charge: String(Number(z.charge)),
      days: z.estimated_days ?? '', return_charge: Number(z.return_charge) || 0, is_default: z.is_default }))
    : PRESET_ZONES.map((z) => ({ ...z }))
  const setupAnswers = examples.filter((e) => e.note === 'From the setup').slice(0, 3).map((e) => ({ id: e.id, q: e.customer_text, a: e.reply_text }))
  return {
    k: { store_name: v.store.name ?? undefined, ...v.knowledge },
    settings: { reply_language: v.settings.reply_language, handover_notes: v.settings.handover_notes },
    assignee: v.settings.handoff_assignee,
    zones, removed: [], freeOver: String(Number(v.delivery.free_over) || ''),
    common: [...setupAnswers, ...Array.from({ length: Math.max(0, 3 - setupAnswers.length) }, () => ({ q: '', a: '' }))],
    preorderProducts: v.preorder_products ?? [],
  }
}

export function AiSetup() {
  const view = useQuery({ queryKey: ['ai-setup'], queryFn: aiSetupView })
  const examples = useQuery({ queryKey: ['ai-examples'], queryFn: aiExamples })
  if (view.isLoading || examples.isLoading) return <LoadingState />
  if (view.error) return <ErrorState error={view.error} onRetry={() => view.refetch()} />
  if (!view.data) return <p className="text-sm text-muted-foreground">The setup is not available yet.</p>
  return <Wizard v={view.data} examples={examples.data ?? []} />
}

function Wizard({ v, examples }: { v: AiSetupView; examples: AiExample[] }) {
  const qc = useQueryClient()
  const [d, setD] = useState<Draft>(() => initial(v, examples))
  const steps = STEPS.filter((s) => !s.when || s.when(d))
  const [at, setAt] = useState(() => (v.done_at ? 0 : Math.min(v.step, steps.length - 1)))
  const step = steps[Math.min(at, steps.length - 1)]
  const index = steps.indexOf(step)
  const last = index === steps.length - 1
  const manage = v.can_manage
  const setK = (patch: SetupKnowledge) => setD((x) => ({ ...x, k: { ...x.k, ...patch } }))
  // After a step change the question comes into view (on a phone it sits below the page's header and figures),
  // not the top of the page; nothing moves when the page opens.
  const questionRef = useRef<HTMLDivElement>(null)
  const shownIndex = useRef(index)
  useEffect(() => {
    if (shownIndex.current === index) return
    shownIndex.current = index
    const el = questionRef.current
    const top = el?.getBoundingClientRect().top ?? 0
    if (el && (top < 64 || top > window.innerHeight / 2)) el.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [index])

  const save = useMutation({
    mutationFn: async (opts: { finish?: boolean }) => {
      await saveStep(step, d, v, index + 1)
      return opts.finish ? aiSetupSave({ finish: true }) : null
    },
    onSuccess: async (finished, opts) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['ai-setup'] }), qc.invalidateQueries({ queryKey: ['ai-settings'] }),
        qc.invalidateQueries({ queryKey: ['ai-examples'] }), qc.invalidateQueries({ queryKey: ['delivery-zones'] })])
      if (opts.finish && finished) {
        toast.success('Setup finished. Turn the assistant on in Settings')
        return
      }
      if (!last) setAt(index + 1)
      else toast.success('Saved')
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  // Delivery rows made from the presets have no id until saved; after a save the view gives them one.
  useEffect(() => {
    setD((x) => ({ ...x, zones: x.zones.some((z) => !z.id) && v.delivery.zones.length ? initial(v, examples).zones : x.zones, common: initial(v, examples).common }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.delivery.zones, examples])

  const groups = ['Setup', 'Every store'] as const
  const answered = steps.filter((s) => s.done(d)).length

  return (
    // The step list needs a wide column: beside the test chat on a laptop, and on a phone, the step picker above the question shows instead.
    <div className="grid gap-4 @4xl:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="hidden @4xl:block">
        <div className="sticky top-20 rounded-xl border bg-card p-3">
          <p className="px-1 text-sm font-medium">{v.done_at ? 'Setup finished' : 'Set up the assistant'}</p>
          <p className="px-1 text-xs text-muted-foreground">
            <span className="font-mono tabular-nums">{answered}</span> of <span className="font-mono tabular-nums">{steps.length}</span> answered
          </p>
          <nav className="mt-3 grid gap-3" aria-label="Setup steps">
            {groups.map((g) => {
              const inGroup = steps.filter((s) => s.group === g)
              if (!inGroup.length) return null
              return (
                <div key={g}>
                  <p className="px-1 pb-1 text-[11px] font-medium text-muted-foreground">{g}</p>
                  <ol className="grid gap-px">
                    {inGroup.map((s) => {
                      const i = steps.indexOf(s)
                      const on = i === index
                      return (
                        <li key={s.id}>
                          <button type="button" onClick={() => setAt(i)} aria-current={on ? 'step' : undefined}
                            className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground',
                              on && 'bg-muted font-medium text-foreground')}>
                            <span className={cn('grid size-4 shrink-0 place-items-center rounded-full border font-mono text-[9px]', s.done(d) ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}>
                              {s.done(d) ? <Check className="size-2.5" strokeWidth={3} /> : i + 1}
                            </span>
                            <span className="min-w-0 flex-1 truncate">{s.title}</span>
                            {s.required && !s.done(d) && <span className="text-[10px] text-muted-foreground">Needed</span>}
                          </button>
                        </li>
                      )
                    })}
                  </ol>
                </div>
              )
            })}
          </nav>
        </div>
      </aside>

      <section className="min-w-0 space-y-3">
        {v.done_at ? (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-600/30 bg-emerald-600/5 px-4 py-3 text-sm">
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <span>Setup finished. Change any answer here; the assistant uses it from its next reply. <Link to="?tab=settings" className="text-primary hover:underline">Settings</Link> turns it on.</span>
          </div>
        ) : v.missing.length > 0 && (
          <p className="text-sm text-muted-foreground">Still needed before it can be turned on: {v.missing.join(', ')}.</p>
        )}

        <div ref={questionRef} className="scroll-mt-20 space-y-3">
        {/* A narrow column: where you are, and every step to jump to. */}
        <div className="@4xl:hidden">
          <div className="mb-2 h-1 overflow-hidden rounded-full bg-muted"><div className="h-full bg-brand transition-[width]" style={{ width: `${Math.round(((index + 1) / steps.length) * 100)}%` }} /></div>
          <Select value={step.id} onValueChange={(id) => setAt(steps.findIndex((s) => s.id === id))}>
            <SelectTrigger aria-label="Go to a step" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{steps.map((s, i) => <SelectItem key={s.id} value={s.id}>{i + 1}. {s.title}{s.done(d) ? ' ✓' : ''}</SelectItem>)}</SelectContent>
          </Select>
        </div>

        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <p className="text-xs text-muted-foreground">
            <span className="font-mono tabular-nums">{index + 1}</span>/<span className="font-mono tabular-nums">{steps.length}</span> · {step.group} · {step.title}
            {!step.required && <span> · optional</span>}
          </p>
          <h2 className="mt-1 text-lg leading-snug font-medium text-balance">{step.question}</h2>
          {step.hint && <p className="mt-1 text-sm text-muted-foreground">{step.hint}</p>}
          <fieldset disabled={!manage || save.isPending} className="mt-5 grid gap-4">
            <StepBody step={step} d={d} setD={setD} setK={setK} v={v} />
          </fieldset>
          {manage && (
            <div className="mt-6 flex flex-wrap items-center gap-2 border-t pt-4">
              {index > 0 && <Button variant="ghost" onClick={() => setAt(index - 1)} disabled={save.isPending}><ArrowLeft /> Back</Button>}
              <span className="flex-1" />
              {!step.required && !last && <Button variant="outline" onClick={() => setAt(index + 1)} disabled={save.isPending}>Skip</Button>}
              {last && !v.done_at
                ? <Button onClick={() => save.mutate({ finish: true })} disabled={save.isPending}>{save.isPending && <Spinner />} Finish setup</Button>
                : <Button onClick={() => save.mutate({})} disabled={save.isPending}>{save.isPending && <Spinner />} {last ? 'Save' : 'Save and continue'}</Button>}
            </div>
          )}
        </div>
        </div>
        {manage && !v.done_at && v.missing.length === 0 && !last && (
          <p className="text-right text-xs text-muted-foreground">
            Everything needed is answered. <button type="button" className="text-primary hover:underline" disabled={save.isPending} onClick={() => save.mutate({ finish: true })}>Finish now</button>; the other questions help it answer better.
          </p>
        )}
      </section>
    </div>
  )
}

/** Saves one step: its answers, the settings it touches, the delivery zones or the approved answers. */
async function saveStep(step: StepDef, d: Draft, v: AiSetupView, nextStep: number) {
  const p: AiSetupSave = { step: nextStep }
  if (step.keys?.length) p.knowledge = Object.fromEntries(step.keys.map((k) => [k, has(d.k[k]) || typeof d.k[k] === 'boolean' || d.k[k] === 0 ? d.k[k] : null]))
  if (step.id === 'delivery' || step.id === 'delivery_time') await saveDelivery(d, v)
  if (step.id === 'style') p.settings = { reply_language: d.settings.reply_language }
  if (step.id === 'support') { p.settings = { handover_notes: d.settings.handover_notes }; p.handoff_assignee = d.assignee }
  if (step.id === 'common') await saveCommon(d)
  if (step.id === 'preorders') p.preorder_products = d.k.preorder === 'SOME' ? d.preorderProducts : []
  await aiSetupSave(p)
}

async function saveDelivery(d: Draft, v: AiSetupView) {
  if (!v.delivery.can_edit) return
  for (const id of d.removed) await saveDeliveryZone({ id, is_active: false } as Parameters<typeof saveDeliveryZone>[0])
  // The default ("everywhere else") last, so only one is the default at any moment.
  const rows = [...d.zones].sort((a, b) => Number(a.is_default) - Number(b.is_default))
  for (const [i, z] of rows.entries()) {
    if (!z.name.trim()) continue
    await saveDeliveryZone({
      id: z.id, name: z.name.trim(), districts: z.is_default ? [] : list(z.districts), areas: z.is_default ? [] : list(z.areas),
      charge: Math.max(0, Number(z.charge) || 0), return_charge: z.return_charge, estimated_days: z.days.trim() || null,
      is_default: z.is_default, is_active: true, sort_order: (i + 1) * 10,
    })
  }
  const all = await getSettings()
  const current = (all.delivery ?? {}) as Record<string, unknown>
  const free = Math.max(0, Number(d.freeOver) || 0)
  if (Number(current.free_delivery_threshold ?? 0) !== free) await updateSetting('delivery', { ...current, free_delivery_threshold: free })
}

async function saveCommon(d: Draft) {
  for (const c of d.common) {
    if (c.q.trim() && c.a.trim()) await aiExampleSave({ ...(c.id ? { id: c.id } : {}), customer_text: c.q.trim(), reply_text: c.a.trim(), note: 'From the setup', source: 'MANUAL' })
    else if (c.id) await aiExampleDelete(c.id)
  }
}

// ---------------------------------------------------------------- the questions
function StepBody({ step, d, setD, setK, v }: { step: StepDef; d: Draft; setD: React.Dispatch<React.SetStateAction<Draft>>; setK: (p: SetupKnowledge) => void; v: AiSetupView }) {
  const k = d.k
  switch (step.id) {
    case 'store':
      return (
        <>
          <Field label="Store name customers know"><Input value={k.store_name ?? ''} maxLength={120} onChange={(e) => setK({ store_name: e.target.value })} placeholder="Sonar Jewellery" /></Field>
          <Field label="What you sell" required hint="A sentence or two, as you would tell a new team member.">
            <Textarea rows={3} maxLength={600} value={k.sells ?? ''} onChange={(e) => setK({ sells: e.target.value })} placeholder="Gold-plated rings, earrings, necklaces and bracelets for women, ৳600 to ৳3,000." />
          </Field>
        </>
      )
    case 'delivery':
      return <DeliveryZones d={d} setD={setD} v={v} mode="charges" />
    case 'delivery_time':
      return (
        <>
          <DeliveryZones d={d} setD={setD} v={v} mode="days" />
          <Field label="Places you don’t deliver to" hint="Leave empty if you deliver everywhere in Bangladesh."><Input value={k.no_delivery ?? ''} maxLength={400} onChange={(e) => setK({ no_delivery: e.target.value })} placeholder="e.g. Saint Martin's Island" /></Field>
        </>
      )
    case 'payment':
      return (
        <>
          <Chips label="Payment methods you accept" options={PAYMENT_METHODS} value={k.payment_methods ?? []} onChange={(payment_methods) => setK({ payment_methods })} />
          <Radios label="When is an advance payment required?" options={ADVANCE_RULES} value={k.advance_rule} onChange={(advance_rule) => setK({ advance_rule })} />
          {k.advance_rule && k.advance_rule !== 'NONE' && (
            <Field label="How much, and where to send it" hint="The assistant tells customers exactly this.">
              <Textarea rows={2} maxLength={400} value={k.advance_note ?? ''} onChange={(e) => setK({ advance_note: e.target.value })} placeholder="The delivery charge to bKash 01XXX-XXXXXX (Payment), with the order number as reference." />
            </Field>
          )}
        </>
      )
    case 'returns':
      return (
        <>
          <Field label="Days to ask for a return or exchange" required hint="Counted from delivery. 0 means no returns or exchanges after delivery.">
            <Input type="number" min={0} max={90} className="w-32" value={k.return_days ?? ''} onChange={(e) => setK({ return_days: e.target.value === '' ? undefined : Math.max(0, Math.min(90, Number(e.target.value))) })} />
          </Field>
          <Field label="Conditions"><Textarea rows={2} maxLength={800} value={k.return_conditions ?? ''} onChange={(e) => setK({ return_conditions: e.target.value })} placeholder="Unused, with the tag and box. An unboxing video is needed for a damaged item." /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Radios label="Damaged item: who pays delivery?" options={WHO_PAYS} value={k.return_pays_damaged} onChange={(return_pays_damaged) => setK({ return_pays_damaged })} />
            <Radios label="Wrong item: who pays delivery?" options={WHO_PAYS} value={k.return_pays_wrong} onChange={(return_pays_wrong) => setK({ return_pays_wrong })} />
            <Radios label="Changed their mind" options={WHO_PAYS_MIND} value={k.return_pays_mind} onChange={(return_pays_mind) => setK({ return_pays_mind })} />
          </div>
        </>
      )
    case 'style':
      return (
        <>
          <div className="grid gap-1.5">
            <p className="text-sm font-medium">Reply language</p>
            <div className="inline-flex w-fit flex-wrap gap-0.5 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label="Reply language">
              {LANGUAGES.map((l) => (
                <button key={l.value} type="button" role="radio" aria-checked={d.settings.reply_language === l.value}
                  onClick={() => setD((x) => ({ ...x, settings: { ...x.settings, reply_language: l.value } }))}
                  className={cn('rounded-md px-3 py-1 text-sm text-muted-foreground hover:text-foreground', d.settings.reply_language === l.value && 'bg-background font-medium text-foreground shadow-xs')}>{l.label}</button>
              ))}
            </div>
          </div>
          <Field label="One reply that sounds like your brand" hint="It copies the tone, not the words.">
            <Textarea rows={3} maxLength={600} value={k.style_example ?? ''} onChange={(e) => setK({ style_example: e.target.value })} placeholder="Ji apu, ei ring ta available 💛 Size bolle ami check kore dicchi." />
          </Field>
        </>
      )
    case 'support':
      return (
        <>
          <Field label="When should it hand a chat to your team?" hint="It always hands over when it cannot answer, the customer asks for a person, or reports a problem.">
            <Textarea rows={2} maxLength={1000} value={d.settings.handover_notes} onChange={(e) => setD((x) => ({ ...x, settings: { ...x.settings, handover_notes: e.target.value } }))} placeholder="Wholesale orders, more than 5 pieces, custom designs." />
          </Field>
          <Field label="Who receives it">
            <Select value={d.assignee ?? 'ANY'} onValueChange={(x) => setD((y) => ({ ...y, assignee: x === 'ANY' ? null : x }))}>
              <SelectTrigger className="w-full sm:w-80"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ANY">Anyone on the team (no one assigned)</SelectItem>
                {v.team.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}{m.role ? ` · ${m.role}` : ''}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Support hours"><Input value={k.support_hours ?? ''} maxLength={200} onChange={(e) => setK({ support_hours: e.target.value })} placeholder="Every day, 10 AM to 10 PM" /></Field>
        </>
      )
    case 'common':
      return (
        <div className="grid gap-4">
          {d.common.map((c, i) => (
            <div key={i} className="grid gap-2 rounded-lg border p-3">
              <Field label={`Question ${i + 1}`}><Input value={c.q} maxLength={1000} onChange={(e) => setD((x) => ({ ...x, common: x.common.map((y, j) => (j === i ? { ...y, q: e.target.value } : y)) }))} placeholder={['Delivery koto din lage?', 'Cash on delivery ache?', 'Original naki?'][i]} /></Field>
              <Field label="Your usual reply"><Textarea rows={2} maxLength={2000} value={c.a} onChange={(e) => setD((x) => ({ ...x, common: x.common.map((y, j) => (j === i ? { ...y, a: e.target.value } : y)) }))} /></Field>
            </div>
          ))}
        </div>
      )
    case 'parcel':
      return (
        <>
          <Radios label="Opening the parcel before paying" options={OPEN_PARCEL} value={k.open_parcel} onChange={(open_parcel) => setK({ open_parcel })} />
          {k.open_parcel && k.open_parcel !== 'NO' && (
            <Field label="What they can check while the rider is there"><Input value={k.open_parcel_check ?? ''} maxLength={300} onChange={(e) => setK({ open_parcel_check: e.target.value })} placeholder="The product, colour and size; not trying it on." /></Field>
          )}
        </>
      )
    case 'pickup':
      return (
        <>
          <Radios label="Pickup" options={[{ value: 'YES', label: 'Yes, customers can pick up' }, { value: 'NO', label: 'No, every order is delivered' }]}
            value={k.pickup === undefined ? undefined : k.pickup ? 'YES' : 'NO'} onChange={(x) => setK({ pickup: x === 'YES' })} />
          {k.pickup && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Address" className="sm:col-span-2"><Input value={k.pickup_address ?? ''} maxLength={300} onChange={(e) => setK({ pickup_address: e.target.value })} placeholder="Shop 12, Level 4, Bashundhara City, Dhaka" /></Field>
              <Field label="Opening hours"><Input value={k.pickup_hours ?? ''} maxLength={200} onChange={(e) => setK({ pickup_hours: e.target.value })} placeholder="11 AM to 8 PM, closed Tuesday" /></Field>
              <Field label="Pickup instructions"><Input value={k.pickup_note ?? ''} maxLength={300} onChange={(e) => setK({ pickup_note: e.target.value })} placeholder="Message us before coming" /></Field>
            </div>
          )}
        </>
      )
    case 'preorders':
      return (
        <>
          <PreorderProducts v={v} d={d} setD={setD} setK={setK} />
          {k.preorder && k.preorder !== 'NO' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Advance for a pre-order"><Input value={k.preorder_advance ?? ''} maxLength={200} onChange={(e) => setK({ preorder_advance: e.target.value })} placeholder="50% by bKash" /></Field>
              <Field label="How long a pre-order takes"><Input value={k.preorder_days ?? ''} maxLength={100} onChange={(e) => setK({ preorder_days: e.target.value })} placeholder="15 to 20 days" /></Field>
              <Field label="Anything else about pre-orders" className="sm:col-span-2"><Input value={k.preorder_note ?? ''} maxLength={300} onChange={(e) => setK({ preorder_note: e.target.value })} placeholder="The advance is not refunded once the order is placed with the supplier." /></Field>
            </div>
          )}
        </>
      )
    default:
      return null
  }
}

// ---------------------------------------------------------------- pieces
function Chips({ label, options, value, onChange, hint }: { label: string; options: Choice[]; value: string[]; onChange: (v: string[]) => void; hint?: string }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
        {options.map((o) => {
          const on = value.includes(o.value)
          return (
            <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}
              className={cn('inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm transition-colors', on ? 'border-brand/50 bg-brand-soft text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              {on && <Check className="size-3.5 text-brand" />}{o.label}
            </button>
          )
        })}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function Radios({ label, options, value, onChange, hint }: { label: string; options: Choice[]; value: string | undefined; onChange: (v: string) => void; hint?: string }) {
  return (
    <div className="grid content-start gap-1.5" role="radiogroup" aria-label={label}>
      <p className="text-sm font-medium">{label}</p>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={cn('flex items-start gap-2.5 rounded-md border px-3 py-2 text-left text-sm transition-colors', value === o.value ? 'border-brand/50 bg-brand-soft' : 'hover:bg-muted/60')}>
          <span className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border', value === o.value ? 'border-brand' : 'border-muted-foreground/40')}>
            {value === o.value && <span className="size-2 rounded-full bg-brand" />}
          </span>
          {o.label}
        </button>
      ))}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function DeliveryZones({ d, setD, v, mode }: { d: Draft; setD: React.Dispatch<React.SetStateAction<Draft>>; v: AiSetupView; mode: 'charges' | 'days' }) {
  const edit = v.delivery.can_edit
  const set = (i: number, patch: Partial<ZoneDraft>) => setD((x) => ({ ...x, zones: x.zones.map((z, j) => (j === i ? { ...z, ...patch } : z)) }))
  const remove = (i: number) => setD((x) => ({ ...x, zones: x.zones.filter((_, j) => j !== i), removed: x.zones[i].id ? [...x.removed, x.zones[i].id!] : x.removed }))
  const add = () => setD((x) => ({ ...x, zones: [...x.zones.filter((z) => !z.is_default), { name: '', districts: '', areas: '', charge: '', days: '', return_charge: 0, is_default: false }, ...x.zones.filter((z) => z.is_default)] }))
  return (
    <div className="grid gap-3">
      {!edit && <p className="rounded-md bg-muted px-3 py-2 text-sm">Delivery charges are store settings: ask the owner (or anyone with Settings) to change them here or in Settings → Delivery.</p>}
      <ul className="grid gap-2">
        {d.zones.map((z, i) => (
          <li key={z.id ?? `new-${i}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_8rem_auto]">
            <div className="col-span-2 grid min-w-0 gap-2 sm:col-span-1">
              <Input aria-label="Area name" value={z.name} disabled={!edit || mode === 'days'} onChange={(e) => set(i, { name: e.target.value })} placeholder="Area name" className="font-medium" />
              {mode === 'charges' && !z.is_default && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input aria-label={`Districts in ${z.name || 'this area'}`} value={z.districts} disabled={!edit} onChange={(e) => set(i, { districts: e.target.value })} placeholder="Districts: Gazipur, Narayanganj" />
                  <Input aria-label={`Thanas or areas in ${z.name || 'this area'}`} value={z.areas} disabled={!edit} onChange={(e) => set(i, { areas: e.target.value })} placeholder="Thanas (optional): Savar, Keraniganj" />
                </div>
              )}
              {(z.is_default || mode === 'days') && <p className="text-xs text-muted-foreground">{z.is_default ? 'Everywhere else in Bangladesh' : [z.districts, z.areas].filter(Boolean).join(' · ') || 'No places yet'}</p>}
            </div>
            {mode === 'charges' ? (
              <Field label="Fee (৳)"><Input type="number" min={0} inputMode="numeric" value={z.charge} disabled={!edit} onChange={(e) => set(i, { charge: e.target.value })} /></Field>
            ) : (
              <Field label="Working days"><Input value={z.days} disabled={!edit} maxLength={20} onChange={(e) => set(i, { days: e.target.value })} placeholder="1-2" /></Field>
            )}
            {mode === 'charges' && edit && !z.is_default
              ? <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${z.name || 'area'}`} onClick={() => remove(i)}><Trash2 /></Button>
              : <span className="hidden sm:block sm:w-8" />}
          </li>
        ))}
      </ul>
      {mode === 'charges' && edit && <Button type="button" variant="outline" size="sm" className="w-fit" onClick={add}><Plus /> Add an area</Button>}
      {mode === 'charges' && (
        <Field label="Free delivery on orders over (৳)" hint="Leave empty or 0 for no free-delivery offer. New Order and your website apply it too.">
          <Input type="number" min={0} inputMode="numeric" className="w-40" value={d.freeOver} disabled={!edit} onChange={(e) => setD((x) => ({ ...x, freeOver: e.target.value }))} placeholder="2000" />
        </Field>
      )}
    </div>
  )
}

/** Pre-orders: the products out of stock now, with "Select all" (every one, and any that runs out later). */
function PreorderProducts({ v, d, setD, setK }: { v: AiSetupView; d: Draft; setD: React.Dispatch<React.SetStateAction<Draft>>; setK: (p: SetupKnowledge) => void }) {
  const items = v.out_of_stock ?? []
  const all = d.k.preorder === 'ALL'
  const picked = new Set(d.preorderProducts)
  const choose = (ids: string[]) => {
    setD((x) => ({ ...x, preorderProducts: ids }))
    setK({ preorder: ids.length ? 'SOME' : 'NO' })
  }
  const toggle = (id: string) => {
    if (all) choose(items.map((p) => p.id).filter((x) => x !== id))
    else choose(picked.has(id) ? d.preorderProducts.filter((x) => x !== id) : [...d.preorderProducts, id])
  }
  const count = all ? 'Every product that is out of stock can be pre-ordered.' : picked.size ? `${picked.size} product${picked.size === 1 ? '' : 's'} can be pre-ordered.`
    : d.k.preorder === 'NO' ? 'No pre-orders.' : 'Tick the products customers can pre-order.'
  return (
    <div className="grid gap-2">
      <label className={cn('flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm', all && 'border-brand/50 bg-brand-soft')}>
        <Checkbox checked={all} onCheckedChange={(x) => setK({ preorder: x === true ? 'ALL' : picked.size ? 'SOME' : 'NO' })} className="mt-0.5" aria-label="Select all" />
        <span className="min-w-0">
          <span className="font-medium">Select all</span>
          <span className="block text-xs text-muted-foreground">Every product that is out of stock, and any that runs out later</span>
        </span>
      </label>
      {items.length ? (
        <ul className="divide-y rounded-lg border" aria-label="Products out of stock">
          {items.map((p) => (
            <li key={p.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                <Checkbox checked={all || picked.has(p.id)} onCheckedChange={() => toggle(p.id)} aria-label={`${p.name} can be pre-ordered`} />
                {p.image ? <img src={p.image} alt="" className="size-9 shrink-0 rounded-md border object-cover" loading="lazy" /> : <span className="size-9 shrink-0 rounded-md border bg-muted" />}
                <span className="min-w-0 flex-1"><span className="line-clamp-2 text-sm">{p.name}</span>{p.category && <span className="block text-xs text-muted-foreground">{p.category}</span>}</span>
                <span className="shrink-0 text-xs text-muted-foreground">Out of stock</span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border px-3 py-3 text-sm text-muted-foreground">Nothing is out of stock right now. With Select all on, any product that runs out can be pre-ordered.</p>
      )}
      <p className="text-xs text-muted-foreground">{count}</p>
    </div>
  )
}
