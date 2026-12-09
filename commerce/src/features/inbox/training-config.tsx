import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { type TrainingConfig, trainingConfigSave, trainingView, versionsNotInstalled } from '@/services/ai-training'

type Choice<K extends keyof TrainingConfig> = { key: K; label: string; hint: string; options: Array<[NonNullable<TrainingConfig[K]>, string, string]> }

const TONE: Choice<'tone'> = {
  key: 'tone', label: 'Reply tone', hint: 'How it sounds to your customers.',
  options: [['FRIENDLY', 'Friendly', 'Warm, like a helpful person at the shop'], ['PROFESSIONAL', 'Professional', 'Polite and clear, no slang'],
    ['PLAYFUL', 'Playful', 'Light and cheerful'], ['FORMAL', 'Formal', 'Full sentences, respectful']],
}
const LENGTH: Choice<'reply_length'> = {
  key: 'reply_length', label: 'Reply length', hint: 'Short replies read well in a chat; detailed ones suit careful buyers.',
  options: [['SHORT', 'Short', 'One or two sentences'], ['BALANCED', 'Balanced', 'A few sentences'], ['DETAILED', 'Detailed', 'Material, sizes, delivery, how to order']],
}
const SALES: Choice<'sales_style'> = {
  key: 'sales_style', label: 'Sales behaviour', hint: 'How much it asks for the order. It never invents offers or urgency.',
  options: [['SOFT', 'Soft', 'Answers, lets the customer decide'], ['BALANCED', 'Balanced', 'Asks once whether they want to order'], ['ACTIVE', 'Active', 'Says why it is a good choice and asks for the order']],
}
const RECOMMEND: Choice<'recommend'> = {
  key: 'recommend', label: 'Product recommendations', hint: 'Other products it may mention, always from your catalog and in stock.',
  options: [['WHEN_ASKED', 'Only when asked', 'Or when the product is unavailable'], ['SUGGEST', 'Suggest', 'One related product when it fits'], ['UPSELL', 'Offer an add-on', 'One product that goes with the order, before the summary']],
}

const TEXTS: Array<{ key: 'personality' | 'order_rules' | 'customer_rules' | 'never_say' | 'instructions'; label: string; hint: string; placeholder: string; max: number; rows: number }> = [
  { key: 'order_rules', label: 'Order collection rules', hint: 'What it asks for and in what order, on top of the name, mobile number and address it always collects.', placeholder: 'Ask for the ring size before the address. For more than 5 pieces, hand the chat to the team.', max: 1000, rows: 3 },
  { key: 'customer_rules', label: 'Customer handling rules', hint: 'How to treat customers in situations you care about.', placeholder: 'If a customer is upset, apologise once and hand the chat to the team. Call customers apu or bhaiya only when they do first.', max: 1000, rows: 3 },
  { key: 'never_say', label: 'Things it should never say', hint: 'One per line. It will not say or promise these, whatever the customer asks.', placeholder: 'Same-day delivery\nThat a product is real gold\nA discount', max: 1000, rows: 3 },
  { key: 'instructions', label: 'Your own instructions', hint: 'Anything else it should always follow.', placeholder: 'Mention that Eid orders close on the 25th.', max: 2000, rows: 4 },
]

function Choices<K extends 'tone' | 'reply_length' | 'sales_style' | 'recommend'>({ choice, value, disabled, onChange }: { choice: Choice<K>; value: string | undefined; disabled: boolean; onChange: (v: string | undefined) => void }) {
  return (
    <fieldset className="grid gap-1.5" disabled={disabled}>
      <legend className="text-sm font-medium">{choice.label}</legend>
      <p className="text-xs text-muted-foreground">{choice.hint}</p>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={choice.label}>
        {choice.options.map(([id, label, hint]) => {
          const on = value === id
          return (
            // Pressing the chosen one again clears it: the agent then uses its own judgement, as before.
            <button key={id} type="button" role="radio" aria-checked={on} title={hint} onClick={() => onChange(on ? undefined : id)}
              className={cn('rounded-md border px-2.5 py-1.5 text-left text-sm transition-colors hover:border-foreground/30 disabled:opacity-60', on && 'border-primary bg-primary/5 font-medium')}>
              {label}
              <span className="block text-[11px] font-normal text-muted-foreground">{hint}</span>
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

/**
 * AI Trainer → Behaviour and rules: the agent's personality, tone, reply length, how it sells and recommends, the
 * shop's rules for orders and customers, and what it must never say. Part of the draft until it is published.
 */
export function TrainingConfigCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['ai-training'], queryFn: trainingView, retry: (n, e) => !versionsNotInstalled(e) && n < 2 })
  const [draft, setDraft] = useState<TrainingConfig>({})
  const saved = q.data?.config
  useEffect(() => { if (saved) setDraft(saved) }, [saved])
  const save = useMutation({
    mutationFn: () => trainingConfigSave({ personality: '', tone: undefined, reply_length: undefined, sales_style: undefined, recommend: undefined, order_rules: '', customer_rules: '', never_say: '', instructions: '',
      ...Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v ?? ''])) } as TrainingConfig),
    onSuccess: (v) => { qc.setQueryData(['ai-training'], v); toast.success('Saved to your draft. Publish it to use it with customers.') },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  // Before SQL 12 is run there is nothing to set here.
  if (!q.data) return null
  const manage = q.data.can_manage
  const set = (patch: Partial<TrainingConfig>) => setDraft((d) => ({ ...d, ...patch }))
  const clean = (c: TrainingConfig) => JSON.stringify(Object.fromEntries(Object.entries(c).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [k, (v as string).trim()]).sort()))
  const dirty = clean(draft) !== clean(saved ?? {})

  return (
    <section className="space-y-4 rounded-xl border p-4 sm:p-5" data-testid="training-config">
      <div className="space-y-0.5">
        <h2 className="text-sm font-medium">How your agent behaves</h2>
        <p className="text-sm text-muted-foreground">Leave anything empty and it uses its own judgement. Prices, stock and delivery charges always come from your store, whatever is written here.</p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="tc-personality">Personality</Label>
        <p className="text-xs text-muted-foreground">Who it is when it writes, in a line.</p>
        <Input id="tc-personality" value={draft.personality ?? ''} maxLength={300} disabled={!manage} onChange={(e) => set({ personality: e.target.value })}
          placeholder="Nadia from Sonar: calm, helpful, knows the jewellery well" />
      </div>
      <div className="grid gap-4 @2xl:grid-cols-2">
        <Choices choice={TONE} value={draft.tone} disabled={!manage} onChange={(v) => set({ tone: v as TrainingConfig['tone'] })} />
        <Choices choice={LENGTH} value={draft.reply_length} disabled={!manage} onChange={(v) => set({ reply_length: v as TrainingConfig['reply_length'] })} />
        <Choices choice={SALES} value={draft.sales_style} disabled={!manage} onChange={(v) => set({ sales_style: v as TrainingConfig['sales_style'] })} />
        <Choices choice={RECOMMEND} value={draft.recommend} disabled={!manage} onChange={(v) => set({ recommend: v as TrainingConfig['recommend'] })} />
      </div>
      {TEXTS.map((t) => (
        <div key={t.key} className="grid gap-1.5">
          <Label htmlFor={`tc-${t.key}`}>{t.label}</Label>
          <p className="text-xs text-muted-foreground">{t.hint}</p>
          <Textarea id={`tc-${t.key}`} value={draft[t.key] ?? ''} maxLength={t.max} rows={t.rows} disabled={!manage} placeholder={t.placeholder} onChange={(e) => set({ [t.key]: e.target.value })} />
        </div>
      ))}
      {manage && (
        <div className="flex items-center justify-end gap-2">
          {dirty && <span className="text-xs text-muted-foreground">Not saved yet</span>}
          <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{save.isPending ? <Spinner /> : <Save />} Save to draft</Button>
        </div>
      )}
    </section>
  )
}
