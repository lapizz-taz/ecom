import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, ChevronDown, ImagePlus, Mic, MicOff, Pencil, Plus, RotateCcw, Save, Send, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { MessagingTabs } from '@/features/inbox/messaging-tabs'
import { PlatformIcon } from '@/features/inbox/ui'
import { useUrlState } from '@/hooks/use-url-state'
import { toUserMessage } from '@/lib/errors'
import { formatNumber, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  type AiChannel, type AiExample, aiExampleDelete, aiExamples, aiExampleSave, aiPhotosRequest, aiPreview, type AiRun, aiRunsRecent, type AiSettings,
  aiSettingsSave, aiSettingsView, type AiSettingsView, type AiStep, fileToMedia, type PreviewMedia, type PreviewMessage, type PreviewResult, type PreviewState,
  type ReplyLanguage,
} from '@/services/ai-assistant'

const TABS = [['settings', 'Settings'], ['examples', 'Examples'], ['try', 'Try it'], ['activity', 'Activity']] as const
type Tab = (typeof TABS)[number][0]

const LANGUAGES: Array<{ value: ReplyLanguage; label: string; hint: string }> = [
  { value: 'AUTO', label: 'Auto', hint: 'Follows the customer: Bangla script, Banglish or English, and switches when they ask.' },
  { value: 'BN', label: 'বাংলা', hint: 'Always in Bangla script, whatever the customer writes.' },
  { value: 'EN', label: 'English', hint: 'Always in English.' },
  { value: 'BANGLISH', label: 'Banglish', hint: 'Always Bangla in English letters ("Apu, ring ta ache, dam 1,250 taka").' },
]

const PAUSES: Array<[number, string]> = [[15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [1440, '1 day'], [0, 'Until someone lets it reply']]

/** What each tool did, in the team's words. */
const STEP_LABEL: Record<string, string> = {
  search_products: 'Searched the catalog', get_product: 'Checked price and stock', match_photo: 'Matched the photo with your products',
  send_product_photos: 'Sent product photos', quote: 'Priced it with delivery', prepare_order: 'Made the order summary', place_order: 'Placed the order',
  find_orders: 'Looked up orders', prepare_order_change: 'Prepared a change', apply_order_change: 'Changed the order', hand_over: 'Handed over to the team',
}

const BLOCK_TEXT: Record<string, string> = {
  PLATFORM_OFF: 'Waiting for Gemini to be connected', OFF: 'The assistant is off', DISCONNECTED: 'Disconnected',
  CHANNEL_OFF: 'Off on this channel', INSTAGRAM_PENDING: 'Waiting for Meta to approve Instagram messages',
}

export default function InboxAssistantPage() {
  const [s, update] = useUrlState({ tab: 'settings' })
  const view = useQuery({ queryKey: ['ai-settings'], queryFn: aiSettingsView })
  if (view.isLoading) return <LoadingState />
  if (view.error) return <ErrorState error={view.error} onRetry={() => view.refetch()} />
  const v = view.data!
  // Try it and Activity are for the people who set the assistant up (inbox.manage); others read the settings.
  const tabs = TABS.filter(([value]) => v.can_manage || (value !== 'try' && value !== 'activity'))
  const tab = (tabs.some(([value]) => value === s.tab) ? s.tab : 'settings') as Tab
  const live = v.channels.filter((c) => c.live).length

  return (
    <div className="space-y-4">
      <MessagingTabs />
      <div className="space-y-1">
        <h1 className="flex items-center gap-2 text-lg font-medium"><Bot className="size-5 shrink-0" /> AI assistant</h1>
        <p className="text-sm text-muted-foreground">
          Answers customers in their own Messenger, Instagram or WhatsApp chat: questions, product photos and Bangla voice notes, orders after the customer
          confirms, tracking, and changes to orders that are still pending. Your team can take over any conversation.
        </p>
      </div>

      {!v.platform.ready && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
          <b className="font-medium">Gemini is not connected yet.</b> The Fullfilio team adds the key in Super Admin → Integrations → Gemini; until then you
          can set everything up here, and nothing is sent to customers.
        </div>
      )}

      <StatGroup>
        <StatCard label="Status" value={v.settings.enabled && v.platform.ready && live ? 'On' : 'Off'} hint={v.settings.enabled ? `${live} channel${live === 1 ? '' : 's'} live` : 'Not answering'} />
        <StatCard label="Replies in 7 days" value={formatNumber(v.activity.replies)} />
        <StatCard label="Orders taken" value={formatNumber(v.activity.orders)} hint="in 7 days" />
        <StatCard label="Handed to your team" value={formatNumber(v.activity.handovers)} hint={v.activity.with_person ? `${v.activity.with_person} waiting now` : 'in 7 days'} tone={v.activity.with_person ? 'warning' : 'default'} />
      </StatGroup>

      <div className="-mx-1 flex gap-1 overflow-x-auto border-b px-1 no-scrollbar">
        {tabs.map(([value, label]) => (
          <button key={value} type="button" onClick={() => update({ tab: value })}
            className={cn('-mb-px shrink-0 border-b-2 border-transparent px-2.5 py-2 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground sm:px-3', tab === value && 'border-primary font-medium text-foreground')}>
            {label}{value === 'examples' && v.examples > 0 && <span className="ml-1.5 font-mono text-xs text-muted-foreground tabular-nums">{v.examples}</span>}
          </button>
        ))}
      </div>

      {tab === 'settings' && <SettingsTab v={v} />}
      {tab === 'examples' && <ExamplesTab manage={v.can_manage} />}
      {tab === 'try' && <TryTab v={v} />}
      {tab === 'activity' && <ActivityTab />}
    </div>
  )
}

// ---------------------------------------------------------------- settings
function Section({ title, hint, children, className }: { title: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-xl border bg-card p-4 sm:p-5', className)}>
      <h2 className="text-sm font-medium">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={cn('flex items-start justify-between gap-4 py-2', disabled && 'opacity-60')}>
      <span className="min-w-0">
        <span className="block text-sm">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} className="mt-0.5 shrink-0" />
    </label>
  )
}

function SettingsTab({ v }: { v: AiSettingsView }) {
  const qc = useQueryClient()
  const manage = v.can_manage
  const [draft, setDraft] = useState<AiSettings>(v.settings)
  useEffect(() => setDraft(v.settings), [v.settings])
  const dirty = JSON.stringify(draft) !== JSON.stringify(v.settings)
  const set = (p: Partial<AiSettings>) => setDraft((d) => ({ ...d, ...p }))
  const save = useMutation({
    mutationFn: () => aiSettingsSave(draft),
    onSuccess: (next) => { qc.setQueryData(['ai-settings'], next); toast.success('Saved') },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const photos = useMutation({ mutationFn: aiPhotosRequest, onSuccess: (next) => { qc.setQueryData(['ai-settings'], next); toast.success('Describing your product photos; this runs in the background') }, onError: (e) => toast.error(toUserMessage(e)) })
  const toggleChannel = (c: AiChannel, on: boolean) => set({ channel_ids: on ? [...draft.channel_ids, c.id] : draft.channel_ids.filter((x) => x !== c.id) })
  const lang = LANGUAGES.find((l) => l.value === draft.reply_language) ?? LANGUAGES[0]

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Section title="Assistant" className="lg:col-span-2">
        <Toggle label="Answer customers with the AI assistant" hint="On the channels below. Keyword auto replies stop on those channels; everywhere else they work as before."
          checked={draft.enabled} disabled={!manage} onChange={(enabled) => set({ enabled })} />
      </Section>

      <Section title="Channels" hint="Turn it on for each connected Page, Instagram account or WhatsApp number.">
        {v.channels.length === 0 ? (
          <p className="text-sm text-muted-foreground">No channel is connected yet. <Link to="/admin/inbox/channels" className="text-primary hover:underline">Connect one</Link>.</p>
        ) : (
          <ul className="divide-y">
            {v.channels.map((c) => {
              const on = draft.channel_ids.includes(c.id)
              const waiting = c.platform === 'INSTAGRAM' && c.waiting_approval
              return (
                <li key={c.id} className="flex items-center gap-3 py-2.5">
                  <PlatformIcon platform={c.platform} className="size-5" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{c.name}{c.username && <span className="text-muted-foreground"> @{c.username}</span>}</p>
                    <p className={cn('text-xs', waiting ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground')}>
                      {waiting ? 'Waiting for Meta to approve Instagram messages. Replies stay off until then.'
                        : c.live && on ? 'Answering' : on ? BLOCK_TEXT[c.block ?? 'OFF'] ?? 'Saved, not live yet' : 'Off'}
                    </p>
                  </div>
                  <Switch checked={on && !waiting} disabled={!manage || (waiting && !on)} onCheckedChange={(x) => toggleChannel(c, x)} aria-label={`AI assistant on ${c.name}`} />
                </li>
              )
            })}
          </ul>
        )}
      </Section>

      <Section title="Reply language" hint="Customers write বাংলা, English and Banglish, misspelt and mixed; the assistant understands all of it.">
        <div className="inline-flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label="Reply language">
          {LANGUAGES.map((l) => (
            <button key={l.value} type="button" role="radio" aria-checked={draft.reply_language === l.value} disabled={!manage}
              onClick={() => set({ reply_language: l.value })}
              className={cn('rounded-md px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60', draft.reply_language === l.value && 'bg-background font-medium text-foreground shadow-xs')}>
              {l.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{lang.hint}</p>
      </Section>

      <Section title="What it may do" hint="It always answers questions with prices, variants and stock from your catalog.">
        <div className="divide-y">
          <Toggle label="Take orders" hint="Collects product, size, quantity, name, mobile and address, shows the itemized total, and places the order only after the customer says yes."
            checked={draft.can_take_orders} disabled={!manage} onChange={(can_take_orders) => set({ can_take_orders })} />
          {draft.can_take_orders && (
            <div className="py-2.5">
              <p className="mb-1.5 text-xs text-muted-foreground">An order it takes</p>
              <RadioGroup value={draft.order_after} onValueChange={(x) => set({ order_after: x as AiSettings['order_after'] })} disabled={!manage} className="gap-1.5">
                <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="PENDING" /> Goes to Web Orders, for your team to call and confirm</label>
                <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="CONFIRM" /> Is approved right away</label>
              </RadioGroup>
            </div>
          )}
          <Toggle label="Track orders" hint="Only the customer's own orders: proven by their WhatsApp number, or by the order number and the mobile used on it."
            checked={draft.can_track_orders} disabled={!manage} onChange={(can_track_orders) => set({ can_track_orders })} />
          <Toggle label="Change orders" hint="Only while the order is pending and its label was never printed. A printed order is locked even if it still shows Pending; shipped orders too."
            checked={draft.can_change_orders} disabled={!manage} onChange={(can_change_orders) => set({ can_change_orders })} />
        </div>
      </Section>

      <Section title="Your team takes over" hint="Take over in any conversation from the line above the chat; the assistant then stays quiet there.">
        <Label htmlFor="ai-pause" className="text-xs font-normal text-muted-foreground">After a team member replies in a chat, the assistant waits</Label>
        <Select value={String(draft.pause_minutes)} onValueChange={(x) => set({ pause_minutes: Number(x) })} disabled={!manage}>
          <SelectTrigger id="ai-pause" className="mt-1 w-full sm:w-72"><SelectValue /></SelectTrigger>
          <SelectContent>{PAUSES.map(([m, l]) => <SelectItem key={m} value={String(m)}>{l}</SelectItem>)}</SelectContent>
        </Select>
        <Label htmlFor="ai-handover" className="mt-4 block text-xs font-normal text-muted-foreground">It hands over when a customer asks for a person, complains, or asks about refunds, returns or damaged items. Also when:</Label>
        <Textarea id="ai-handover" rows={2} maxLength={1000} disabled={!manage} className="mt-1" placeholder="e.g. a wholesale order, more than 5 pieces, a custom design"
          value={draft.handover_notes} onChange={(e) => set({ handover_notes: e.target.value })} />
      </Section>

      <Section title="Shop notes" hint="Facts it may tell customers. It never makes up prices or stock; those always come from the catalog." className="lg:col-span-2">
        <Textarea rows={6} maxLength={4000} disabled={!manage} value={draft.shop_notes} onChange={(e) => set({ shop_notes: e.target.value })}
          placeholder={'Delivery: 1-2 days inside Dhaka, 3-5 days outside.\nPayment: cash on delivery; bKash 01XXXXXXXXX for advance.\nExchange within 3 days if the size does not fit.\nRing sizes: 6 to 9. Silver is 925 sterling.'} />
        <p className="mt-1 text-right font-mono text-[11px] text-muted-foreground tabular-nums">{draft.shop_notes.length}/4,000</p>
      </Section>

      <Section title="Product photos" hint="Customers send photos and screenshots; the assistant compares them with your products' own photos." className="lg:col-span-2">
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 text-sm"><span className="font-mono tabular-nums">{formatNumber(v.photos.described)}</span> of <span className="font-mono tabular-nums">{formatNumber(v.photos.products)}</span> products described for photo matching
            {v.photos.working && <span className="text-muted-foreground"> · working on it</span>}</p>
          {manage && <Button size="sm" variant="outline" disabled={photos.isPending || v.photos.working} onClick={() => photos.mutate()}>{photos.isPending && <Spinner />} Describe product photos</Button>}
        </div>
      </Section>

      {manage && (
        <div className="sticky bottom-3 z-10 flex justify-end lg:col-span-2">
          <div className={cn('flex items-center gap-2 rounded-xl border bg-card/95 px-3 py-2 shadow-sm backdrop-blur transition-opacity', !dirty && 'pointer-events-none opacity-0')}>
            <span className="text-sm text-muted-foreground">Unsaved changes</span>
            <Button size="sm" variant="ghost" onClick={() => setDraft(v.settings)}>Discard</Button>
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? <Spinner /> : <Save />} Save</Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- examples
function ExamplesTab({ manage }: { manage: boolean }) {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['ai-examples'], queryFn: aiExamples })
  const [editing, setEditing] = useState<Partial<AiExample> | null>(null)
  const remove = useMutation({ mutationFn: aiExampleDelete, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['ai-examples'] }); void qc.invalidateQueries({ queryKey: ['ai-settings'] }) }, onError: (e) => toast.error(toUserMessage(e)) })
  if (list.isLoading) return <LoadingState />
  if (list.error) return <ErrorState error={list.error} onRetry={() => list.refetch()} />
  const items = list.data ?? []
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-sm text-muted-foreground">Real questions your customers ask and how your best agent would answer. The assistant copies their facts and tone.</p>
        {manage && <Button size="sm" onClick={() => setEditing({ customer_text: '', reply_text: '' })}><Plus /> Add example</Button>}
      </div>
      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
          <Bot className="size-5" />
          No examples yet. Add a few common questions (price, delivery time, sizes), or save a good reply from Try it.
        </div>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {items.map((e) => (
            <li key={e.id} className={cn('grid gap-2 p-3 sm:grid-cols-[1fr_1fr_auto] sm:gap-4 sm:p-4', !e.enabled && 'opacity-60')}>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Customer</p>
                <p className="text-sm break-words whitespace-pre-wrap">{e.customer_text}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Reply{e.note ? ` · ${e.note}` : ''}</p>
                <p className="text-sm break-words whitespace-pre-wrap">{e.reply_text}</p>
              </div>
              {manage && (
                <div className="flex items-start gap-1 sm:flex-col sm:items-end">
                  <Button size="icon-sm" variant="ghost" aria-label="Edit" onClick={() => setEditing(e)}><Pencil /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Delete" disabled={remove.isPending} onClick={() => remove.mutate(e.id)}><Trash2 /></Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ExampleDialog value={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

function ExampleDialog({ value, onClose }: { value: Partial<AiExample> | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [e, setE] = useState<Partial<AiExample>>({})
  useEffect(() => { if (value) setE(value) }, [value])
  const save = useMutation({
    mutationFn: () => aiExampleSave({ ...e, customer_text: e.customer_text ?? '', reply_text: e.reply_text ?? '' }),
    onSuccess: () => { toast.success('Example saved'); void qc.invalidateQueries({ queryKey: ['ai-examples'] }); void qc.invalidateQueries({ queryKey: ['ai-settings'] }); onClose() },
    onError: (err) => toast.error(toUserMessage(err)),
  })
  return (
    <Dialog open={!!value} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{e.id ? 'Edit example' : 'New example'}</DialogTitle>
          <DialogDescription>Write it the way customers really write, Banglish and spelling mistakes included.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div><Label htmlFor="ex-c">The customer says</Label><Textarea id="ex-c" rows={2} maxLength={1000} className="mt-1" value={e.customer_text ?? ''} onChange={(x) => setE({ ...e, customer_text: x.target.value })} placeholder="delivery charge koto dhakar baire?" /></div>
          <div><Label htmlFor="ex-r">Reply like this</Label><Textarea id="ex-r" rows={3} maxLength={2000} className="mt-1" value={e.reply_text ?? ''} onChange={(x) => setE({ ...e, reply_text: x.target.value })} placeholder="Apu, Dhakar baire delivery charge 120 taka, 3-5 diner moddhe pouche jabe." /></div>
          <div><Label htmlFor="ex-n">Note for the team <span className="text-muted-foreground">(optional)</span></Label><Input id="ex-n" maxLength={300} className="mt-1" value={e.note ?? ''} onChange={(x) => setE({ ...e, note: x.target.value })} placeholder="Outside Dhaka delivery" /></div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={save.isPending || !e.customer_text?.trim() || !e.reply_text?.trim()} onClick={() => save.mutate()}>{save.isPending && <Spinner />} Save example</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- try it
interface ChatItem {
  role: 'customer' | 'assistant'
  text?: string
  image?: PreviewMedia & { url: string }
  audio?: PreviewMedia & { url: string }
  imageUrl?: string
  caption?: string
  steps?: AiStep[]
  transcript?: string
  at: string
}

function TryTab({ v }: { v: AiSettingsView }) {
  const { can } = useAuth()
  const [platform, setPlatform] = useState<'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP'>('FACEBOOK')
  const [phone, setPhone] = useState('')
  const [language, setLanguage] = useState<ReplyLanguage | 'SAVED'>('SAVED')
  const [chat, setChat] = useState<ChatItem[]>([])
  const [state, setState] = useState<PreviewState>({})
  const [text, setText] = useState('')
  const [image, setImage] = useState<(PreviewMedia & { url: string }) | null>(null)
  const [audio, setAudio] = useState<(PreviewMedia & { url: string }) | null>(null)
  const [saving, setSaving] = useState<Partial<AiExample> | null>(null)
  const [handedOver, setHandedOver] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const recorder = useRecorder((m) => setAudio(m))

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }) }, [chat.length])

  const send = useMutation({
    mutationFn: async (items: ChatItem[]) => {
      // Only the newest customer messages carry their photo or voice note (older ones are in the assistant's memory).
      const lastAssistant = items.map((i) => i.role).lastIndexOf('assistant')
      const messages: PreviewMessage[] = items.filter((i) => i.text || i.image || i.audio || i.role === 'assistant').map((i, n) => ({
        role: i.role, text: i.role === 'assistant' ? (i.text ?? i.caption ?? '') : i.text, at: i.at,
        ...(n > lastAssistant && i.image ? { image: { mime: i.image.mime, data: i.image.data } } : {}),
        ...(n > lastAssistant && i.audio ? { audio: { mime: i.audio.mime, data: i.audio.data } } : {}),
      }))
      return aiPreview({ platform, phone: platform === 'WHATSAPP' ? phone : null, messages, state, overrides: language === 'SAVED' ? undefined : { reply_language: language } })
    },
    onSuccess: (r: PreviewResult) => {
      setState(r.state)
      setHandedOver(r.state.handed_over)
      const at = new Date().toISOString()
      setChat((c) => {
        const next = [...c]
        for (const t of r.transcripts) {
          // Index in the messages sent = index of the customer item (assistant items are sent too).
          const item = next.filter((i) => i.text || i.image || i.audio || i.role === 'assistant')[t.index]
          if (item) item.transcript = t.text
        }
        r.replies.forEach((x, i) => next.push(x.kind === 'image'
          ? { role: 'assistant', imageUrl: x.url, caption: x.caption, at, steps: i === r.replies.length - 1 ? r.steps : undefined }
          : { role: 'assistant', text: x.text, at, steps: i === r.replies.length - 1 ? r.steps : undefined }))
        if (!r.replies.length) next.push({ role: 'assistant', text: '(no reply)', at, steps: r.steps })
        return next
      })
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })

  const submit = () => {
    if (!text.trim() && !image && !audio) return
    const item: ChatItem = { role: 'customer', text: text.trim() || undefined, image: image ?? undefined, audio: audio ?? undefined, at: new Date().toISOString() }
    const items = [...chat, item]
    setChat(items)
    setText('')
    setImage(null)
    setAudio(null)
    send.mutate(items)
  }
  const reset = () => { setChat([]); setState({}); setHandedOver(null) }
  const lastCustomer = (before: number) => [...chat.slice(0, before)].reverse().find((i) => i.role === 'customer')
  const pending = state.pending as { kind?: string; total?: number } | null | undefined

  if (!v.platform.has_key) {
    return <div className="rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">Try it works once Gemini is connected (Super Admin → Integrations → Gemini).</div>
  }

  return (
    <div className="grid gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="space-y-4 rounded-xl border bg-card p-4 text-sm lg:self-start">
        <div>
          <Label className="text-xs font-normal text-muted-foreground">Customer writes on</Label>
          <Select value={platform} onValueChange={(x) => setPlatform(x as typeof platform)}>
            <SelectTrigger className="mt-1 w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="FACEBOOK">Messenger</SelectItem>
              <SelectItem value="INSTAGRAM">Instagram</SelectItem>
              <SelectItem value="WHATSAPP">WhatsApp</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {platform === 'WHATSAPP' && (
          <div>
            <Label htmlFor="try-phone" className="text-xs font-normal text-muted-foreground">From the number</Label>
            <Input id="try-phone" className="mt-1 font-mono" inputMode="tel" placeholder="01XXXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <p className="mt-1 text-xs text-muted-foreground">On WhatsApp the number proves which orders are the customer's.</p>
          </div>
        )}
        <div>
          <Label className="text-xs font-normal text-muted-foreground">Reply language</Label>
          <Select value={language} onValueChange={(x) => setLanguage(x as typeof language)}>
            <SelectTrigger className="mt-1 w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="SAVED">As saved ({LANGUAGES.find((l) => l.value === v.settings.reply_language)?.label})</SelectItem>
              {LANGUAGES.map((l) => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <p className="text-xs text-muted-foreground">
          Uses your real catalog, prices and delivery charges{can('orders.view') ? ', and real orders for tracking' : ''}. Nothing is sent to anyone and no order is made:
          a confirmed order shows as PREVIEW.
        </p>
        <Button size="sm" variant="outline" className="w-full" onClick={reset} disabled={!chat.length}><RotateCcw /> Start over</Button>
      </aside>

      <div className="flex min-h-[560px] flex-col overflow-hidden rounded-xl border bg-card">
        <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto p-3 sm:p-4" aria-live="polite">
          {!chat.length && (
            <div className="flex h-full min-h-72 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
              <Bot className="size-5" />
              Write as a customer would: "etar price koto?", a product photo, or a voice note.
            </div>
          )}
          {chat.map((m, i) => (
            <TryBubble key={i} m={m} onSave={m.role === 'assistant' && m.text && v.can_manage
              ? () => setSaving({ customer_text: lastCustomer(i)?.text ?? lastCustomer(i)?.transcript ?? '', reply_text: m.text, source: 'PREVIEW' }) : undefined} />
          ))}
          {send.isPending && <div className="flex justify-end"><span className="inline-flex items-center gap-2 rounded-2xl rounded-br-md bg-muted px-3 py-2 text-sm text-muted-foreground"><Spinner /> Thinking…</span></div>}
          {(pending || handedOver) && (
            <p className="text-center text-xs text-muted-foreground">
              {handedOver ? `Handed over to the team: ${handedOver}` : pending?.kind === 'NEW_ORDER' ? 'Waiting for the customer to confirm the order summary' : 'Waiting for the customer to confirm the change'}
            </p>
          )}
        </div>
        <div className="border-t p-2 sm:p-3">
          {(image || audio) && (
            <div className="mb-2 flex flex-wrap gap-2">
              {image && <Attached label="Photo" onRemove={() => setImage(null)}><img src={image.url} alt="" className="size-8 rounded object-cover" /></Attached>}
              {audio && <Attached label="Voice note" onRemove={() => setAudio(null)}><audio src={audio.url} controls className="h-8 w-44" /></Attached>}
            </div>
          )}
          <div className="flex items-end gap-1.5">
            <label className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Add a photo or a voice note file" title="Add a photo or a voice note file">
              <ImagePlus className="size-4" />
              <input type="file" accept="image/*,audio/*,.opus,.ogg,.m4a,.amr" className="hidden" onChange={async (e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                const mime = mediaType(f)
                if (!mime) { toast.error('Choose a photo or a voice note'); return }
                const media = { ...(await fileToMedia(f)), mime, url: URL.createObjectURL(f) }
                if (mime.startsWith('image/')) setImage(media)
                else setAudio(media)
              }} />
            </label>
            <Button size="icon" variant="ghost" className={cn('size-9 shrink-0', recorder.recording && 'text-destructive')} aria-label={recorder.recording ? 'Stop recording' : 'Record a voice note'}
              onClick={() => (recorder.recording ? recorder.stop() : recorder.start())}>
              {recorder.recording ? <MicOff /> : <Mic />}
            </Button>
            <Textarea rows={1} className="max-h-32 min-h-9 flex-1 resize-none" placeholder={recorder.recording ? 'Recording… press the microphone to stop' : 'Message as the customer'}
              value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} />
            <Button size="icon" className="size-9 shrink-0" aria-label="Send" disabled={send.isPending || (!text.trim() && !image && !audio)} onClick={submit}><Send /></Button>
          </div>
        </div>
      </div>
      <ExampleDialog value={saving} onClose={() => setSaving(null)} />
    </div>
  )
}

function Attached({ label, onRemove, children }: { label: string; onRemove: () => void; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-lg border bg-muted/40 py-1 pr-1 pl-1.5 text-xs">
      {children}<span className="text-muted-foreground">{label}</span>
      <Button size="icon-sm" variant="ghost" className="size-6" aria-label={`Remove ${label.toLowerCase()}`} onClick={onRemove}><X className="size-3.5" /></Button>
    </span>
  )
}

function TryBubble({ m, onSave }: { m: ChatItem; onSave?: () => void }) {
  const [open, setOpen] = useState(false)
  const customer = m.role === 'customer'
  return (
    <div className={cn('flex', customer ? 'justify-start' : 'justify-end')}>
      <div className="max-w-[85%] space-y-1 sm:max-w-[70%]">
        <div className={cn('rounded-2xl px-3.5 py-2 text-sm', customer ? 'rounded-bl-md bg-muted' : 'rounded-br-md bg-primary text-primary-foreground')}>
          {m.image && <img src={m.image.url} alt="Customer photo" className="mb-1.5 max-h-48 rounded-lg" />}
          {m.imageUrl && <img src={m.imageUrl} alt={m.caption ?? 'Product photo'} className="mb-1.5 max-h-48 rounded-lg bg-background" />}
          {m.audio && <audio src={m.audio.url} controls className="mb-1.5 h-9 w-56 max-w-full" />}
          {(m.text || m.caption) && <p className="break-words whitespace-pre-wrap">{m.text ?? m.caption}</p>}
          {m.transcript && <p className="mt-1 border-l-2 border-foreground/15 pl-2 text-[13px] text-muted-foreground">“{m.transcript}”</p>}
        </div>
        {!customer && (m.steps?.length || onSave) && (
          <div className="flex flex-wrap items-center justify-end gap-2 px-1 text-[11px] text-muted-foreground">
            {!!m.steps?.length && (
              <button type="button" className="inline-flex items-center gap-0.5 hover:text-foreground" onClick={() => setOpen(!open)} aria-expanded={open}>
                What it did <ChevronDown className={cn('size-3 transition-transform', open && 'rotate-180')} />
              </button>
            )}
            {onSave && <button type="button" className="hover:text-foreground" onClick={onSave}>Save as example</button>}
          </div>
        )}
        {open && m.steps && <Steps steps={m.steps} />}
      </div>
    </div>
  )
}

function Steps({ steps }: { steps: AiStep[] }) {
  return (
    <ol className="space-y-1 rounded-lg border bg-muted/30 p-2 text-[11px]">
      {steps.map((s, i) => (
        <li key={i} className="min-w-0">
          <span className={cn('font-medium', s.error && 'text-destructive')}>{STEP_LABEL[s.tool] ?? s.tool}</span>
          {s.ms !== undefined && <span className="font-mono text-muted-foreground"> · {s.ms} ms</span>}
          {s.error ? <p className="line-clamp-3 break-words text-destructive">{s.error}</p>
            : s.note ? <p className="line-clamp-3 break-words text-muted-foreground">{s.note}</p>
            : s.result ? <p className="line-clamp-3 font-mono break-all text-muted-foreground">{s.result}</p> : null}
        </li>
      ))}
    </ol>
  )
}

/** A file's type; voice notes saved from WhatsApp (.opus) or a phone often come without one. */
function mediaType(f: File): string | null {
  if (/^(image|audio)\//.test(f.type)) return f.type
  const ext = f.name.toLowerCase().split('.').pop() ?? ''
  const byExt: Record<string, string> = { opus: 'audio/ogg', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', mp3: 'audio/mpeg', amr: 'audio/amr', wav: 'audio/wav', aac: 'audio/aac', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
  return byExt[ext] ?? null
}

/** A recording as 16 kHz mono WAV, a format Gemini reads (browsers record WebM or OGG); null when it cannot be decoded. */
async function toWav(blob: Blob): Promise<Blob | null> {
  try {
    const decoded = await new AudioContext().decodeAudioData(await blob.arrayBuffer())
    const rate = 16000
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate)
    const src = offline.createBufferSource()
    src.buffer = decoded
    src.connect(offline.destination)
    src.start()
    const pcm = (await offline.startRendering()).getChannelData(0)
    const out = new DataView(new ArrayBuffer(44 + pcm.length * 2))
    const text = (at: number, t: string) => { for (let i = 0; i < t.length; i++) out.setUint8(at + i, t.charCodeAt(i)) }
    text(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); text(8, 'WAVE'); text(12, 'fmt ')
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, rate, true)
    out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); text(36, 'data'); out.setUint32(40, pcm.length * 2, true)
    pcm.forEach((v, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true))
    return new Blob([out.buffer], { type: 'audio/wav' })
  } catch {
    return null
  }
}

/** A voice note from the microphone, sent as WAV (the recording itself when it cannot be converted). */
function useRecorder(onDone: (m: PreviewMedia & { url: string }) => void) {
  const [recording, setRecording] = useState(false)
  const rec = useRef<MediaRecorder | null>(null)
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const type = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t))
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
      const chunks: Blob[] = []
      r.ondataavailable = (e) => chunks.push(e.data)
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        const recorded = new Blob(chunks, { type: (r.mimeType || 'audio/webm').split(';')[0] })
        const blob = (await toWav(recorded)) ?? recorded
        onDone({ ...(await fileToMedia(blob)), url: URL.createObjectURL(recorded) })
        setRecording(false)
      }
      r.start()
      rec.current = r
      setRecording(true)
    } catch {
      toast.error('The browser did not allow the microphone')
    }
  }
  return { recording, start: () => void start(), stop: () => rec.current?.stop() }
}

// ---------------------------------------------------------------- activity
const RUN_BADGE: Record<AiRun['status'], { label: string; variant: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  REPLIED: { label: 'Replied', variant: 'success' }, HANDED_OVER: { label: 'Handed over', variant: 'warning' },
  FAILED: { label: 'Failed', variant: 'danger' }, SKIPPED: { label: 'No reply', variant: 'neutral' },
}

function ActivityTab() {
  const runs = useQuery({ queryKey: ['ai-runs'], queryFn: () => aiRunsRecent(50), refetchInterval: 15_000 })
  const [open, setOpen] = useState<string | null>(null)
  const items = useMemo(() => (runs.data ?? []).filter((r) => !r.preview), [runs.data])
  if (runs.isLoading) return <LoadingState />
  if (runs.error) return <ErrorState error={runs.error} onRetry={() => runs.refetch()} />
  if (!items.length) return <div className="rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">Nothing yet. Every answer the assistant gives shows here, with what it looked up.</div>
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {items.map((r) => (
        <li key={r.id} className="p-3 sm:px-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Badge variant={RUN_BADGE[r.status].variant} className="px-1.5 py-0 text-[10px]">{RUN_BADGE[r.status].label}</Badge>
            {r.conversation_id ? <Link to={`/admin/inbox?c=${r.conversation_id}`} className="text-sm font-medium hover:underline">{r.customer_name ?? 'Customer'}</Link> : <span className="text-sm font-medium">Preview</span>}
            {r.order_id && <Link to={`/admin/orders/${r.order_id}`} className="text-xs text-primary hover:underline">Order</Link>}
            <span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums">
              {r.ms !== null && `${(r.ms / 1000).toFixed(1)} s · `}{r.input_tokens !== null && `${formatNumber((r.input_tokens ?? 0) + (r.output_tokens ?? 0))} tokens · `}{timeAgo(r.created_at)}
            </span>
          </div>
          {(r.reply || r.error) && <p className={cn('mt-1 line-clamp-2 text-sm', r.error ? 'text-destructive' : 'text-muted-foreground')}>{r.error ?? r.reply}</p>}
          {r.steps.length > 0 && (
            <button type="button" className="mt-1 inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setOpen(open === r.id ? null : r.id)}>
              {r.steps.length} step{r.steps.length === 1 ? '' : 's'} <ChevronDown className={cn('size-3 transition-transform', open === r.id && 'rotate-180')} />
            </button>
          )}
          {open === r.id && <div className="mt-2"><Steps steps={r.steps} /></div>}
        </li>
      ))}
    </ul>
  )
}
