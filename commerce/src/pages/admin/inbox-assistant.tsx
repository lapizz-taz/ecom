import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, Check, ChevronDown, GraduationCap, ImageOff, ImagePlus, Mic, MicOff, Pencil, Plus, RefreshCw, RotateCcw, Save, Send, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { AiSetup } from '@/features/inbox/ai-setup'
import { KnowledgeFiles } from '@/features/inbox/knowledge-files'
import { MessagingTabs } from '@/features/inbox/messaging-tabs'
import { ShowProductsFields, showOf } from '@/features/inbox/show-products'
import { TeachDialog } from '@/features/inbox/teach-dialog'
import { TrainDialog, type TrainTarget } from '@/features/inbox/train-dialog'
import { PlatformIcon } from '@/features/inbox/ui'
import { useUrlState } from '@/hooks/use-url-state'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatNumber, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  type AiChannel, type AiExample, aiExampleApprove, aiExampleDelete, aiExamples, aiExampleSave, aiGreetingSave, aiPhotosRequest, aiPreview, aiProductsSave, type AiRun, aiRunsRecent, type AiSettings,
  aiSettingsSave, aiSettingsView, type AiSettingsView, aiSetupView, type AiStep, aiTrainMessage, aiUnanswered, DEFAULT_HANDOFF, EXAMPLE_CATEGORIES, fileToMedia, type PreviewMedia, type PreviewMessage,
  type PreviewCard, type PreviewResult, type PreviewState, type ReplyLanguage,
} from '@/services/ai-assistant'
import { importCatalog } from '@/services/channels'
import { BrandName } from '@/components/brand/brand-logo'
import { Expand } from '@/components/ui/expand'
import { PageLoading } from '@/features/shell/page-skeletons'

const TABS = [['setup', 'Setup'], ['settings', 'Settings'], ['training', 'Training'], ['try', 'Test'], ['activity', 'Activity']] as const
type Tab = (typeof TABS)[number][0]

const LANGUAGES: Array<{ value: ReplyLanguage; label: string; hint: string }> = [
  { value: 'AUTO', label: 'Auto', hint: 'Follows the customer: Bangla script, Banglish or English, and switches when they ask.' },
  { value: 'BANGLISH_EN', label: 'Banglish + English', hint: 'Follows the customer, in English letters only: English to English, Banglish to Banglish or Bangla. Never Bangla script.' },
  { value: 'BN', label: 'Bangla', hint: 'Always in Bangla script, whatever the customer writes.' },
  { value: 'EN', label: 'English', hint: 'Always in English.' },
  { value: 'BANGLISH', label: 'Banglish', hint: 'Always Bangla in English letters ("Apu, ring ta ache, dam 1,250 taka").' },
]

const PAUSES: Array<[number, string]> = [[15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [1440, '1 day'], [0, 'Until someone lets it reply']]

/** What each tool did, in the team's words. */
const STEP_LABEL: Record<string, string> = {
  search_products: 'Searched the catalog', get_product: 'Checked price and stock', match_photo: 'Matched the photo with your products',
  send_product_photos: 'Sent product photos', quote: 'Priced it with delivery', prepare_order: 'Made the order summary', place_order: 'Placed the order',
  find_orders: 'Looked up orders', prepare_order_change: 'Prepared a change', apply_order_change: 'Changed the order', hand_over: 'Handed over to the team',
  report_problem: 'Opened a ticket', approved_answers: 'Read your approved answers',
  availability: 'Showed the products', greeting: 'Sent your greeting', model: 'The AI model did not answer', reply_to: 'Read what the customer replied to',
  voice_note: 'Listened to the voice note', submit_payment_proof: 'Passed the payment to your team',
  mark_spam: 'Marked as spam', knowledge_files: 'Read your documents',
}

const BLOCK_TEXT: Record<string, string> = {
  PLATFORM_OFF: 'Waiting for the AI model to be connected', OFF: 'The assistant is off', DISCONNECTED: 'Disconnected',
  CHANNEL_OFF: 'Off on this channel', FEATURE_OFF: 'AI Messaging is switched off for your business by Fullfilio',
}

export default function InboxAssistantPage() {
  const [s, update] = useUrlState({ tab: '' })
  // On a wide screen the test chat sits beside every tab (no Test tab); on a phone or tablet it is the Test tab.
  const wide = useMedia('(min-width: 1280px)')
  const view = useQuery({ queryKey: ['ai-settings'], queryFn: aiSettingsView })
  // The setup (7 Dec 2026): the assistant is turned on only once the store has answered what it needs to know.
  const setup = useQuery({ queryKey: ['ai-setup'], queryFn: aiSetupView, retry: false })
  if (view.isLoading || setup.isLoading) return <PageLoading />
  if (view.error) return <ErrorState error={view.error} onRetry={() => view.refetch()} />
  const v = view.data!
  const setupDone = !setup.data || !!setup.data.done_at
  // Setup, Try it and Activity are for the people who set the assistant up (inbox.manage); others read the settings.
  // Before the setup's SQL is installed there is no Setup tab (and nothing to finish).
  const panel = wide && v.can_manage
  const tabs = TABS.filter(([value]) => (value !== 'setup' || (!setup.error && !!setup.data)) && (v.can_manage || (value !== 'try' && value !== 'activity' && value !== 'setup'))
    && !(panel && value === 'try'))
  const asked = s.tab === 'examples' ? 'training' : s.tab || (v.can_manage && !setupDone ? 'setup' : 'settings')
  const tab = (tabs.some(([value]) => value === asked) ? asked : 'settings') as Tab
  const live = v.channels.filter((c) => c.live).length

  return (
    <div className="space-y-4">
      <MessagingTabs />
      {/* On a computer the test chat stays beside every tab, so a change can be tried at once, as a customer would write. */}
      <div className={cn(panel && 'grid grid-cols-[minmax(0,1fr)_380px] items-start gap-4')}>
        <div className="@container min-w-0 space-y-4">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2 text-lg font-medium"><Bot className="size-5 shrink-0" /> AI assistant</h1>
            <p className="text-sm text-muted-foreground">
              Answers customers in their own Messenger, Instagram or WhatsApp chat from your store's products and the answers your team approved: questions,
              product photos and Bangla voice notes, orders after the customer confirms, tracking, and changes to orders that are still pending. Every chat shows
              in Messaging → Unified Inbox, where your team takes over.
            </p>
          </div>

          {!v.platform.ready && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">
              <b className="font-medium">The AI model is not connected yet.</b> The Fullfilio team adds its key in Super Admin → Integrations; until then you
              can set everything up here, and nothing is sent to customers.
            </div>
          )}

          {!setupDone && tab !== 'setup' && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm">
              <span className="min-w-0 flex-1"><b className="font-medium">Set up the assistant first.</b> It asks what it needs to know (delivery, payment, returns, how customers order) before it can answer customers.</span>
              {v.can_manage && <Button size="sm" onClick={() => update({ tab: 'setup' })}>Open setup</Button>}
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
                {label}
                {value === 'training' && (v.suggested > 0
                  ? <span className="ml-1.5 rounded-[4px] bg-primary px-1 font-mono text-[10px] text-primary-foreground tabular-nums" title="Suggested answers waiting for approval">{v.suggested}</span>
                  : v.examples > 0 && <span className="ml-1.5 font-mono text-xs text-muted-foreground tabular-nums">{v.examples}</span>)}
              </button>
            ))}
          </div>

          {tab === 'setup' && <AiSetup />}
          {tab === 'settings' && <SettingsTab v={v} setupDone={setupDone} onSetup={() => update({ tab: 'setup' })} />}
          {tab === 'training' && <TrainingTab v={v} />}
          {tab === 'try' && <TestChat v={v} />}
          {tab === 'activity' && <ActivityTab />}
        </div>
        {/* Shorter while Cloud Calling's phone bar floats at the bottom of the screen, so it never covers the message box. */}
        {panel && <aside className="sticky top-20 h-[calc(100dvh-6rem)] min-h-[480px] in-data-[phone-bar]:h-[calc(100dvh-11rem)]"><TestChat v={v} docked /></aside>}
      </div>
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

export function SettingsTab({ v, setupDone, onSetup }: { v: AiSettingsView; setupDone: boolean; onSetup: () => void }) {
  const qc = useQueryClient()
  const manage = v.can_manage
  const [draft, setDraft] = useState<AiSettings>(v.settings)
  useEffect(() => setDraft(v.settings), [v.settings])
  const dirty = JSON.stringify(draft) !== JSON.stringify(v.settings)
  const set = (p: Partial<AiSettings>) => setDraft((d) => ({ ...d, ...p }))
  // The greeting is saved on its own (and only once its SQL is installed: the settings then carry it).
  const hasGreeting = 'greeting' in v.settings
  // So is how products are shown (once its SQL is installed).
  const hasProducts = 'products' in v.settings
  const save = useMutation({
    mutationFn: async () => {
      const { greeting, products, ...rest } = draft
      let next = await aiSettingsSave({ ...rest, handoff_message: draft.handoff_message.trim() || DEFAULT_HANDOFF })
      if (hasGreeting && (greeting ?? '').trim() !== (v.settings.greeting ?? '').trim()) next = await aiGreetingSave((greeting ?? '').trim())
      if (hasProducts && JSON.stringify(showOf(products)) !== JSON.stringify(showOf(v.settings.products))) next = await aiProductsSave(showOf(products))
      return next
    },
    onSuccess: (next) => { qc.setQueryData(['ai-settings'], next); toast.success('Saved') },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const photos = useMutation({ mutationFn: aiPhotosRequest, onSuccess: (next) => { qc.setQueryData(['ai-settings'], next); toast.success('Describing your product photos; this runs in the background') }, onError: (e) => toast.error(toUserMessage(e)) })
  const toggleChannel = (c: AiChannel, on: boolean) => set({ channel_ids: on ? [...draft.channel_ids, c.id] : draft.channel_ids.filter((x) => x !== c.id) })
  const lang = LANGUAGES.find((l) => l.value === draft.reply_language) ?? LANGUAGES[0]

  return (
    <div className="grid gap-3 @3xl:grid-cols-2">
      <Section title="General settings" className="@3xl:col-span-2">
        <Toggle label="Answer customers with the AI assistant" hint="On the channels below. Keyword auto replies stop on those channels; everywhere else they work as before."
          checked={draft.enabled} disabled={!manage || (!setupDone && !draft.enabled)} onChange={(enabled) => set({ enabled })} />
        {!setupDone && !draft.enabled && (
          <p className="text-xs text-muted-foreground">Finish the setup first, so it knows your delivery, payment and return rules. {manage && <button type="button" className="text-primary hover:underline" onClick={onSetup}>Open setup</button>}</p>
        )}
        {hasGreeting && (
          <div className="mt-2 border-t pt-3">
            <Label htmlFor="ai-greeting" className="text-sm">Greeting</Label>
            <p className="text-xs text-muted-foreground">
              Sent first, exactly as written, when someone writes to your store for the first time. When they only say hello, this is the whole answer;
              when they also ask something, the answer follows it. Leave it empty for no greeting.
            </p>
            <Textarea id="ai-greeting" rows={2} maxLength={500} disabled={!manage} className="mt-2" value={draft.greeting ?? ''}
              onChange={(e) => set({ greeting: e.target.value })} placeholder="Assalamu alaikum! Welcome to our page. How can we help you today?" />
            <div className="mt-1 flex justify-end">
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{(draft.greeting ?? '').length}/500</span>
            </div>
          </div>
        )}
        <div className="mt-2 border-t pt-3">
          <Label htmlFor="ai-handoff" className="text-sm">Handoff message</Label>
          <p className="text-xs text-muted-foreground">
            Sent once, exactly as written, when the assistant cannot answer from your store or approved answers, or opens a ticket. It then stays quiet in that
            chat, which waits in Unified Inbox until your team replies; this message does not count as an answer.
          </p>
          <Textarea id="ai-handoff" rows={2} maxLength={500} disabled={!manage} className="mt-2" value={draft.handoff_message}
            onChange={(e) => set({ handoff_message: e.target.value })} placeholder={DEFAULT_HANDOFF} />
          <div className="mt-1 flex items-center justify-between gap-2">
            {manage && draft.handoff_message.trim() !== DEFAULT_HANDOFF
              ? <button type="button" className="text-xs text-primary hover:underline" onClick={() => set({ handoff_message: DEFAULT_HANDOFF })}>Use the default</button>
              : <span />}
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{draft.handoff_message.length}/500</span>
          </div>
        </div>
      </Section>

      <Section title="Channels" hint="Turn it on for each connected Page, Instagram account or WhatsApp number.">
        {v.channels.length === 0 ? (
          <p className="text-sm text-muted-foreground">No channel is connected yet. <Link to="/admin/inbox/channels" className="text-primary hover:underline">Connect one</Link>.</p>
        ) : (
          <ul className="divide-y">
            {v.channels.map((c) => {
              const on = draft.channel_ids.includes(c.id)
              return (
                <li key={c.id} className="flex items-center gap-3 py-2.5">
                  <PlatformIcon platform={c.platform} size={20} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{c.name}{c.username && <span className="text-muted-foreground"> @{c.username}</span>}</p>
                    <p className="text-xs text-muted-foreground">
                      {c.live && on ? 'Answering' : on ? BLOCK_TEXT[c.block ?? 'OFF'] ?? 'Saved, not live yet' : 'Off'}
                    </p>
                  </div>
                  <Switch checked={on} disabled={!manage} onCheckedChange={(x) => toggleChannel(c, x)} aria-label={`AI assistant on ${c.name}`} />
                </li>
              )
            })}
          </ul>
        )}
      </Section>

      <Section title="Reply language" hint="Customers write Bangla, English and Banglish, misspelt and mixed; the assistant understands all of it.">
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

      {hasProducts && (
        <Section title="Showing products" className="@3xl:col-span-2"
          hint="The assistant decides when a customer wants to see products, from what they mean in any words. Each product goes as its photo, then its name and price. This is how they go.">
          <ShowProductsFields value={showOf(draft.products)} disabled={!manage} onChange={(products) => set({ products })} />
        </Section>
      )}

      <Section title="Your team takes over" hint="Take over in any conversation from the line above the chat; the assistant then stays quiet there.">
        <Label htmlFor="ai-pause" className="text-xs font-normal text-muted-foreground">After a team member replies in a chat, the assistant waits</Label>
        <Select value={String(draft.pause_minutes)} onValueChange={(x) => set({ pause_minutes: Number(x) })} disabled={!manage}>
          <SelectTrigger id="ai-pause" className="mt-1 w-full sm:w-72"><SelectValue /></SelectTrigger>
          <SelectContent>{PAUSES.map(([m, l]) => <SelectItem key={m} value={String(m)}>{l}</SelectItem>)}</SelectContent>
        </Select>
        <Label htmlFor="ai-handover" className="mt-4 block text-xs font-normal text-muted-foreground">It hands over when it cannot answer from your store or approved answers, or a customer asks for a person; a damaged, missing or wrong item becomes a ticket. Also when:</Label>
        <Textarea id="ai-handover" rows={2} maxLength={1000} disabled={!manage} className="mt-1" placeholder="e.g. a wholesale order, more than 5 pieces, a custom design"
          value={draft.handover_notes} onChange={(e) => set({ handover_notes: e.target.value })} />
      </Section>

      <Section title="Shop notes" hint="Facts it may tell customers. It never makes up prices or stock; those always come from the catalog." className="@3xl:col-span-2">
        <Textarea rows={6} maxLength={4000} disabled={!manage} value={draft.shop_notes} onChange={(e) => set({ shop_notes: e.target.value })}
          placeholder={'Delivery: 1-2 days inside Dhaka, 3-5 days outside.\nPayment: cash on delivery; bKash 01XXXXXXXXX for advance.\nExchange within 3 days if the size does not fit.\nRing sizes: 6 to 9. Silver is 925 sterling.'} />
        <p className="mt-1 text-right font-mono text-[11px] text-muted-foreground tabular-nums">{draft.shop_notes.length}/4,000</p>
      </Section>

      <Section title="Product photos" hint="Customers send photos and screenshots; the assistant compares them with your products' own photos." className="@3xl:col-span-2">
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 text-sm"><span className="font-mono tabular-nums">{formatNumber(v.photos.described)}</span> of <span className="font-mono tabular-nums">{formatNumber(v.photos.products)}</span> products described for photo matching
            {v.photos.working && <span className="text-muted-foreground"> · working on it</span>}</p>
          {manage && <Button size="sm" variant="outline" disabled={photos.isPending || v.photos.working} onClick={() => photos.mutate()}>{photos.isPending && <Spinner />} Describe product photos</Button>}
        </div>
      </Section>

      {manage && (
        <div className="sticky bottom-3 z-10 flex justify-end @3xl:col-span-2">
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

// ---------------------------------------------------------------- training
/** What the assistant knows: the connected store's catalog, answers the team approved (and suggested), and the
 *  questions it could not answer, to teach it from. */
export function TrainingTab({ v }: { v: AiSettingsView }) {
  return (
    <div className="space-y-3">
      <StoreKnowledge v={v} />
      <KnowledgeFiles Section={Section} />
      <Suggestions manage={v.can_manage} />
      <Unanswered />
      <ApprovedAnswers manage={v.can_manage} />
    </div>
  )
}

function StoreKnowledge({ v }: { v: AiSettingsView }) {
  const qc = useQueryClient()
  const k = v.knowledge
  const store = k.store
  const sync = useMutation({
    mutationFn: () => importCatalog(store!.id),
    onSuccess: (r) => { toast.success(`Synced ${formatNumber(r.items)} variants from ${store!.name}`); void qc.invalidateQueries({ queryKey: ['ai-settings'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const name = store?.platform === 'WOOCOMMERCE' ? 'WooCommerce' : 'Shopify'
  return (
    <Section title="Products" hint={store
      ? `The assistant answers from ${store.name} on ${name}: product names, descriptions, variants and sizes, prices and what is in stock. ${name} tells Fullfilio about every change, so it stays current.`
      : 'The assistant answers from your products in Fullfilio: names, descriptions, variants and sizes, prices and stock.'}>
      {store ? (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
            <Fact label={<BrandName value={store.platform} size={14}>In {name}</BrandName>} value={`${formatNumber(store.store_products)} ${store.store_products === 1 ? 'product' : 'products'}`} />
            <Fact label="Linked to Fullfilio" value={`${formatNumber(store.linked_products)} ${store.linked_products === 1 ? 'product' : 'products'}`} />
            <Fact label="Stock from" value={store.stock_from_store ? name : 'Fullfilio'} hint={store.stock_from_store ? `${name} keeps the stock` : `Fullfilio sends stock to ${name}`} />
            <Fact label="Last change" value={store.last_change_at ? timeAgo(store.last_change_at) : 'None yet'} hint={store.last_sync_at ? `Full sync ${timeAgo(store.last_sync_at)}` : undefined} />
          </dl>
          {store.not_linked > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-400">{formatNumber(store.not_linked)} {store.not_linked === 1 ? 'product is' : 'products are'} in {name} but not in Fullfilio yet; the assistant cannot offer {store.not_linked === 1 ? 'it' : 'them'} until the next sync brings {store.not_linked === 1 ? 'it' : 'them'} in.</p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {store.status !== 'CONNECTED' && <span className="text-xs text-destructive">{name} is {store.status.toLowerCase()}: reconnect it under Store → Sales Channels.</span>}
            {v.can_sync && <Button size="sm" variant="outline" disabled={sync.isPending} onClick={() => sync.mutate()}>{sync.isPending ? <Spinner /> : <RefreshCw />} Sync now</Button>}
          </div>
        </div>
      ) : (
        <p className="text-sm">
          <span className="font-mono tabular-nums">{formatNumber(k.products)}</span> active products, <span className="font-mono tabular-nums">{formatNumber(k.with_description)}</span> with a description.
          <span className="text-muted-foreground"> Selling on Shopify or WooCommerce? Connect it under <Link to="/admin/channels" className="text-primary hover:underline">Store → Sales Channels</Link> and the assistant follows your store.</span>
        </p>
      )}
    </Section>
  )
}

function Fact({ label, value, hint }: { label: React.ReactNode; value: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate">{value}</dd>
      {hint && <dd className="truncate text-xs text-muted-foreground">{hint}</dd>}
    </div>
  )
}

function useExamples() {
  return useQuery({ queryKey: ['ai-examples'], queryFn: aiExamples })
}

function Suggestions({ manage }: { manage: boolean }) {
  const qc = useQueryClient()
  const list = useExamples()
  const [approving, setApproving] = useState<Partial<AiExample> | null>(null)
  const remove = useMutation({ mutationFn: aiExampleDelete, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['ai-examples'] }); void qc.invalidateQueries({ queryKey: ['ai-settings'] }) }, onError: (e) => toast.error(toUserMessage(e)) })
  const items = (list.data ?? []).filter((e) => e.status === 'SUGGESTED')
  if (!items.length) return null
  return (
    <Section title="Suggested by your team" hint={manage ? 'Answers team members taught from real chats. Approve them (edit first if you like) and the assistant uses them.' : 'Waiting for a manager to approve them.'}>
      <ul className="divide-y">
        {items.map((e) => (
          <li key={e.id} className="grid gap-2 py-3 first:pt-0 sm:grid-cols-[1fr_1fr_auto] sm:gap-4">
            <QA label="Customer" text={e.customer_text} />
            <QA label={`Reply · ${e.created_by_name ?? 'Team'}`} text={e.reply_text} />
            {manage && (
              <div className="flex items-start gap-1 sm:flex-col sm:items-end">
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setApproving(e)}><Check className="size-3" /> Approve</Button>
                <Button size="icon-sm" variant="ghost" aria-label="Delete" disabled={remove.isPending} onClick={() => remove.mutate(e.id)}><Trash2 /></Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <ExampleDialog value={approving} approve onClose={() => setApproving(null)} />
    </Section>
  )
}

function Unanswered() {
  const list = useQuery({ queryKey: ['ai-unanswered'], queryFn: () => aiUnanswered(14), refetchInterval: 30_000 })
  const [teach, setTeach] = useState<{ conversation: string; question: string | null; answer: string | null } | null>(null)
  const items = list.data ?? []
  return (
    <Section title="Questions it could not answer" hint="In the last 14 days the assistant sent your handoff message here. Teach it the answer your team gave, and it answers the next customer itself.">
      {list.isLoading ? <div className="flex justify-center py-4"><Spinner /></div> : !items.length ? (
        <p className="text-sm text-muted-foreground">None. Questions it hands to your team appear here.</p>
      ) : (
        <ul className="divide-y">
          {items.map((u) => (
            <li key={`${u.conversation_id}-${u.handoff_at}`} className="grid gap-2 py-3 first:pt-0 sm:grid-cols-[1fr_1fr_auto] sm:gap-4">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><PlatformIcon platform={u.platform} size={14} />
                  <Link to={`/admin/inbox?c=${u.conversation_id}&view=ai`} className="truncate hover:underline">{u.customer_name ?? 'Customer'}</Link> · {timeAgo(u.handoff_at)}</p>
                <p className="text-sm break-words">{u.question?.text ?? '(no words)'}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{u.reply ? `Your team replied · ${u.reply.by ?? 'Team'}` : 'Nobody replied yet'}</p>
                {u.reply && <p className="line-clamp-3 text-sm break-words">{u.reply.text}</p>}
              </div>
              <div className="flex items-start sm:justify-end">
                {u.taught
                  ? <span className="inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[11px] text-muted-foreground"><Check className="size-3" /> Taught</span>
                  : <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setTeach({ conversation: u.conversation_id, question: u.question?.id ?? null, answer: u.reply?.id ?? null })}>
                    <GraduationCap className="size-3" /> Teach</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {teach && <TeachDialog conversationId={teach.conversation} open onOpenChange={(o) => !o && setTeach(null)} questionId={teach.question} answerId={teach.answer} />}
    </Section>
  )
}

function QA({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm break-words whitespace-pre-wrap">{text}</p>
    </div>
  )
}

function ApprovedAnswers({ manage }: { manage: boolean }) {
  const qc = useQueryClient()
  const list = useExamples()
  const [editing, setEditing] = useState<Partial<AiExample> | null>(null)
  const remove = useMutation({ mutationFn: aiExampleDelete, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['ai-examples'] }); void qc.invalidateQueries({ queryKey: ['ai-settings'] }) }, onError: (e) => toast.error(toUserMessage(e)) })
  const approve = useMutation({
    mutationFn: (e: AiExample) => aiTrainMessage({ id: e.id, customer_text: e.customer_text, reply_text: e.reply_text, explanation: e.explanation ?? e.note ?? undefined, category: e.category ?? undefined, status: 'APPROVED' }),
    onSuccess: () => { toast.success('Approved. It answers customers once you publish the training'); void qc.invalidateQueries({ queryKey: ['ai-examples'] }); void qc.invalidateQueries({ queryKey: ['ai-training'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  if (list.isLoading) return <LoadingState shape="list" />
  if (list.error) return <ErrorState error={list.error} onRetry={() => list.refetch()} />
  const items = (list.data ?? []).filter((e) => e.status !== 'SUGGESTED')
  return (
    <Section title="Trained answers" hint="When a customer asks the same thing, in any words or language, the AI answers this way. Train one from any chat: the cap icon on a reply, or Train this message in the chat's menu. Published: it answers customers now. Approved: it does once you publish the training. Draft: kept for later.">
      <div className="-mt-1 mb-3 flex justify-end">
        {manage && <Button size="sm" variant="outline" onClick={() => setEditing({ customer_text: '', reply_text: '' })}><Plus /> Add answer</Button>}
      </div>
      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-8 text-center text-sm text-muted-foreground">
          <GraduationCap className="size-5" />
          No approved answers yet. Add common questions (delivery time, sizes, exchange), or teach one from a chat.
        </div>
      ) : (
        <ul className="divide-y">
          {items.map((e) => (
            <li key={e.id} className={cn('grid gap-2 py-3 first:pt-0 sm:grid-cols-[1fr_1fr_auto] sm:gap-4', !e.enabled && 'opacity-60')}>
              <div className="space-y-1">
                <p className="flex flex-wrap items-center gap-1.5" data-testid="example-state">
                  <Badge variant={e.status === 'DRAFT' ? 'outline' : e.published ? 'success' : 'info'}>{e.status === 'DRAFT' ? 'Draft' : e.published ? 'Published' : 'Approved'}</Badge>
                  {e.category && <Badge variant="neutral">{EXAMPLE_CATEGORIES.find(([k]) => k === e.category)?.[1] ?? e.category}</Badge>}
                  {e.created_by_name && <span className="text-xs text-muted-foreground">{e.created_by_name} · {formatDate(e.created_at)}</span>}
                </p>
                <QA label={`Customer${e.source === 'CHAT' ? ' · from a chat' : ''}`} text={e.customer_text} />
              </div>
              <QA label={`Reply${e.note ? ` · ${e.note}` : ''}`} text={e.reply_text} />
              {manage && (
                <div className="flex items-start gap-1 sm:flex-col sm:items-end">
                  {e.status === 'DRAFT' && <Button size="sm" variant="outline" disabled={approve.isPending} onClick={() => approve.mutate(e)}>Approve</Button>}
                  <Button size="icon-sm" variant="ghost" aria-label="Edit" onClick={() => setEditing(e)}><Pencil /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Delete" disabled={remove.isPending} onClick={() => remove.mutate(e.id)}><Trash2 /></Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ExampleDialog value={editing} onClose={() => setEditing(null)} />
    </Section>
  )
}

function ExampleDialog({ value, onClose, approve }: { value: Partial<AiExample> | null; onClose: () => void; approve?: boolean }) {
  const qc = useQueryClient()
  const [e, setE] = useState<Partial<AiExample>>({})
  useEffect(() => { if (value) setE(value) }, [value])
  const save = useMutation({
    mutationFn: () => (approve && e.id
      ? aiExampleApprove(e.id, { customer_text: e.customer_text ?? '', reply_text: e.reply_text ?? '' })
      : aiExampleSave({ ...e, customer_text: e.customer_text ?? '', reply_text: e.reply_text ?? '' })),
    onSuccess: () => { toast.success(approve ? 'Approved. The assistant uses it now' : 'Answer saved'); void qc.invalidateQueries({ queryKey: ['ai-examples'] }); void qc.invalidateQueries({ queryKey: ['ai-settings'] }); onClose() },
    onError: (err) => toast.error(toUserMessage(err)),
  })
  return (
    <Dialog open={!!value} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{approve ? 'Approve answer' : e.id ? 'Edit answer' : 'New answer'}</DialogTitle>
          <DialogDescription>Write it the way customers really write, Banglish and spelling mistakes included.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div><Label htmlFor="ex-c">The customer says</Label><Textarea id="ex-c" rows={2} maxLength={1000} className="mt-1" value={e.customer_text ?? ''} onChange={(x) => setE({ ...e, customer_text: x.target.value })} placeholder="delivery charge koto dhakar baire?" /></div>
          <div><Label htmlFor="ex-r">Reply like this</Label><Textarea id="ex-r" rows={3} maxLength={2000} className="mt-1" value={e.reply_text ?? ''} onChange={(x) => setE({ ...e, reply_text: x.target.value })} placeholder="Apu, Dhakar baire delivery charge 120 taka, 3-5 diner moddhe pouche jabe." /></div>
          <div><Label htmlFor="ex-n">Note for the team <span className="text-muted-foreground">(optional)</span></Label><Input id="ex-n" maxLength={300} className="mt-1" value={e.note ?? ''} onChange={(x) => setE({ ...e, note: x.target.value })} placeholder="Outside Dhaka delivery" /></div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={save.isPending || !e.customer_text?.trim() || !e.reply_text?.trim()} onClick={() => save.mutate()}>{save.isPending && <Spinner />} {approve ? 'Approve' : 'Save answer'}</Button>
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
  /** Products as cards (photo, name, price, the store's page). */
  cards?: PreviewCard[]
  /** Corrected with Train AI. */
  trained?: boolean
  steps?: AiStep[]
  transcript?: string
  /** The store's handoff message (the chat goes to the team). */
  handoff?: boolean
  /** A photo or voice note sent earlier in a kept chat (the file itself is not kept). */
  kept?: 'photo' | 'voice'
  /** Which training wrote this reply ("Version 3", "Draft"). */
  version?: string
  at: string
}

/** Questions a customer would start with, written the way most of them write. */
const STARTERS = ['Apnader ki ki product ache?', 'Delivery charge koto?', 'Ami order korte chai', 'Return kora jabe?']
const PLATFORM_NAME = { FACEBOOK: 'Messenger', INSTAGRAM: 'Instagram', WHATSAPP: 'WhatsApp' } as const
type TestPlatform = keyof typeof PLATFORM_NAME
/** A test chat stays on this device for 7 days after its last message. */
const TEST_KEEP_MS = 7 * 86_400_000

interface SavedTest {
  at: number
  platform: TestPlatform
  phone: string
  language: ReplyLanguage | 'SAVED'
  chat: ChatItem[]
  state: PreviewState
  handedOver: string | null
  route: PreviewResult['route'] | null
}

/** The test chat, kept in this browser for this person and store. Photos and voice notes are not kept, only that one was sent. */
function useSavedTest(key: string | null) {
  const [initial] = useState<SavedTest | null>(() => {
    if (!key) return null
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as SavedTest | null
      return saved && Array.isArray(saved.chat) && Date.now() - saved.at < TEST_KEEP_MS ? saved : null
    } catch {
      return null
    }
  })
  const save = useCallback((t: Omit<SavedTest, 'at'>) => {
    if (!key) return
    try {
      if (!t.chat.length) { localStorage.removeItem(key); return }
      const chat = t.chat.map(({ image, audio, ...rest }) => ({ ...rest, kept: image ? 'photo' as const : audio ? 'voice' as const : rest.kept }))
      const last = Date.parse(t.chat[t.chat.length - 1].at)
      localStorage.setItem(key, JSON.stringify({ ...t, chat, at: Number.isFinite(last) ? last : Date.now() }))
    } catch {
      // Storage full or blocked: the chat is simply not kept.
    }
  }, [key])
  return { initial, save }
}

/** Test your assistant: the real engine on messages written as a customer, nothing sent and no order made. Docked beside
 *  the tabs on a computer; the Test tab on a phone. */
/**
 * The test chat. `training` chooses what answers: the draft being edited (the default), the published version or a
 * saved version's id; `starters` are the questions offered before the first message.
 */
export function TestChat({ v, docked = false, training: trainingVersion = 'draft', starters = STARTERS }: { v: AiSettingsView; docked?: boolean; training?: string; starters?: string[] }) {
  const { can, access } = useAuth()
  const { initial, save } = useSavedTest(access ? `ai-test-chat:${access.merchant_id}:${access.user_id}${trainingVersion === 'draft' ? '' : `:${trainingVersion}`}` : null)
  const [platform, setPlatform] = useState<TestPlatform>(initial?.platform ?? 'FACEBOOK')
  const [phone, setPhone] = useState(initial?.phone ?? '')
  const [language, setLanguage] = useState<ReplyLanguage | 'SAVED'>(initial?.language ?? 'SAVED')
  const [chat, setChat] = useState<ChatItem[]>(initial?.chat ?? [])
  const [state, setState] = useState<PreviewState>(initial?.state ?? {})
  const [text, setText] = useState('')
  const [image, setImage] = useState<(PreviewMedia & { url: string }) | null>(null)
  const [audio, setAudio] = useState<(PreviewMedia & { url: string }) | null>(null)
  const [saving, setSaving] = useState<Partial<AiExample> | null>(null)
  const [training, setTraining] = useState<(TrainTarget & { index: number; from: number }) | null>(null)
  const [handedOver, setHandedOver] = useState<string | null>(initial?.handedOver ?? null)
  const [route, setRoute] = useState<PreviewResult['route'] | null>(initial?.route ?? null)
  const [options, setOptions] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const recorder = useRecorder((m) => setAudio(m))

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }) }, [chat.length])
  useEffect(() => { save({ platform, phone, language, chat, state, handedOver, route }) }, [save, platform, phone, language, chat, state, handedOver, route])

  const send = useMutation({
    mutationFn: async (items: ChatItem[]) => {
      // Only the newest customer messages carry their photo or voice note (older ones are in the assistant's memory).
      const lastAssistant = items.map((i) => i.role).lastIndexOf('assistant')
      const messages: PreviewMessage[] = items.filter((i) => i.text || i.image || i.audio || i.role === 'assistant').map((i, n) => ({
        role: i.role, text: i.role === 'assistant' ? (i.text ?? i.caption ?? cardsText(i.cards)) : i.text, at: i.at,
        ...(n > lastAssistant && i.image ? { image: { mime: i.image.mime, data: i.image.data } } : {}),
        ...(n > lastAssistant && i.audio ? { audio: { mime: i.audio.mime, data: i.audio.data } } : {}),
      }))
      return aiPreview({ platform, phone: platform === 'WHATSAPP' ? phone : null, messages, state, overrides: language === 'SAVED' ? undefined : { reply_language: language },
        ...(trainingVersion === 'draft' ? {} : { training: trainingVersion }) })
    },
    onSuccess: (r: PreviewResult) => {
      setState(r.state)
      setHandedOver(r.state.handed_over)
      setRoute(r.route ?? null)
      const at = new Date().toISOString()
      const version = r.version ? (r.version.number ? `Version ${r.version.number}` : 'Draft') : undefined
      setChat((c) => {
        const next = [...c]
        for (const t of r.transcripts) {
          // Index in the messages sent = index of the customer item (assistant items are sent too).
          const item = next.filter((i) => i.text || i.image || i.audio || i.role === 'assistant')[t.index]
          if (item) item.transcript = t.text
        }
        r.replies.forEach((x, i) => next.push(x.kind === 'image'
          ? { role: 'assistant', imageUrl: x.url, caption: x.caption, at, steps: i === r.replies.length - 1 ? r.steps : undefined, version: i === r.replies.length - 1 ? version : undefined }
          : x.kind === 'cards' ? { role: 'assistant', cards: x.cards ?? [], at, steps: i === r.replies.length - 1 ? r.steps : undefined, version: i === r.replies.length - 1 ? version : undefined }
          : { role: 'assistant', text: x.text, at, handoff: !!x.handoff && i === r.replies.length - 1, steps: i === r.replies.length - 1 ? r.steps : undefined,
              version: i === r.replies.length - 1 ? version : undefined }))
        if (!r.replies.length) next.push({ role: 'assistant', text: '(no reply)', at, steps: r.steps, version })
        return next
      })
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })

  const post = (item: ChatItem) => {
    const items = [...chat, item]
    setChat(items)
    send.mutate(items)
  }
  const submit = () => {
    if (!text.trim() && !image && !audio) return
    post({ role: 'customer', text: text.trim() || undefined, image: image ?? undefined, audio: audio ?? undefined, at: new Date().toISOString() })
    setText('')
    setImage(null)
    setAudio(null)
  }
  const reset = () => { setChat([]); setState({}); setHandedOver(null); setRoute(null) }
  const lastCustomer = (before: number) => [...chat.slice(0, before)].reverse().find((i) => i.role === 'customer')
  // The store's own words in a reply (its greeting, its handoff message) are not the assistant's to train.
  const savedGreeting = (v.settings.greeting ?? '').trim()
  const storeWords = (m: ChatItem) => !!m.handoff || (!!savedGreeting && m.text?.trim() === savedGreeting)
  /** Train AI for one answer: its bubbles back to the customer's message, without the store's own words. */
  const trainAnswer = (i: number) => {
    let from = i
    while (from > 0 && chat[from - 1].role === 'assistant') from--
    const reply = chat.slice(from, i + 1).filter((x) => !storeWords(x)).map((x) => x.text ?? x.caption ?? cardsText(x.cards)).filter(Boolean).join('\n\n')
    const c = lastCustomer(from)
    setTraining({ index: i, from, customer: c?.text ?? c?.transcript ?? '', reply, image: c?.image ?? null })
  }
  const pending = state.pending as { kind?: string; total?: number } | null | undefined
  const languageLabel = language === 'SAVED' ? null : LANGUAGES.find((l) => l.value === language)?.label

  return (
    <section aria-label="Test your assistant" className={cn('flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card', docked ? 'h-full' : 'h-[calc(100dvh-12rem)] min-h-[520px]')}>
      <div className="flex items-center gap-1 border-b py-2 pr-2 pl-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium">Test your assistant</h2>
          <p className="truncate text-xs text-muted-foreground">Only you see this chat · {PLATFORM_NAME[platform]}{languageLabel ? ` · ${languageLabel}` : ''}</p>
        </div>
        <Button size="icon" variant="ghost" className={cn('size-8', options && 'bg-muted text-foreground')} aria-label="Channel and reply language" title="Channel and reply language"
          aria-expanded={options} onClick={() => setOptions((o) => !o)}><SlidersHorizontal /></Button>
        <Button size="icon" variant="ghost" className="size-8" aria-label="New chat" title="New chat" disabled={!chat.length || send.isPending} onClick={reset}><RotateCcw /></Button>
      </div>
      {options && (
        <div className="grid gap-3 border-b bg-muted/30 px-4 py-3 text-sm">
          <div>
            <Label className="text-xs font-normal text-muted-foreground">Customer writes on</Label>
            <Select value={platform} onValueChange={(x) => setPlatform(x as TestPlatform)}>
              <SelectTrigger className="mt-1 w-full bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(PLATFORM_NAME) as TestPlatform[]).map((p) => <SelectItem key={p} value={p}><PlatformIcon platform={p} size={16} />{PLATFORM_NAME[p]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {platform === 'WHATSAPP' && (
            <div>
              <Label htmlFor="try-phone" className="text-xs font-normal text-muted-foreground">From the number</Label>
              <Input id="try-phone" className="mt-1 bg-background font-mono" inputMode="tel" placeholder="01XXXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} />
              <p className="mt-1 text-xs text-muted-foreground">On WhatsApp the number proves which orders are the customer's.</p>
            </div>
          )}
          <div>
            <Label className="text-xs font-normal text-muted-foreground">Reply language</Label>
            <Select value={language} onValueChange={(x) => setLanguage(x as typeof language)}>
              <SelectTrigger className="mt-1 w-full bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="SAVED">As saved ({LANGUAGES.find((l) => l.value === v.settings.reply_language)?.label})</SelectItem>
                {LANGUAGES.map((l) => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {!v.platform.has_key ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-sm text-muted-foreground">
          <Bot className="size-5" />
          Testing works once the AI model is connected: the Fullfilio team adds its key in Super Admin → Integrations.
        </div>
      ) : (
        <>
          <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3" aria-live="polite">
            {!chat.length && (
              <div className="flex min-h-full flex-col items-center justify-center gap-3 px-2 py-6 text-center">
                <Bot className="size-5 text-muted-foreground" />
                <div className="space-y-1">
                  <p className="text-sm font-medium">Try it like a customer</p>
                  <p className="text-xs text-muted-foreground">
                    Ask anything a customer would, or send a product photo or a voice note. It answers from your catalog, prices and delivery
                    charges{can('orders.view') ? ', and real orders for tracking' : ''}. This chat stays on this device for 7 days; What it did under a
                    reply shows what it looked up.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-1.5">
                  {starters.map((q) => (
                    <Button key={q} size="sm" variant="outline" className="h-7 px-2.5 text-xs font-normal" disabled={send.isPending}
                      onClick={() => post({ role: 'customer', text: q, at: new Date().toISOString() })}>{q}</Button>
                  ))}
                </div>
              </div>
            )}
            {chat.map((m, i) => (
              <TryBubble key={i} m={m} onTrain={m.role === 'assistant' && !!m.steps && v.can_manage && trainingVersion === 'draft' ? () => trainAnswer(i) : undefined} />
            ))}
            {send.isPending && <div className="flex justify-end"><span className="inline-flex items-center gap-2 rounded-2xl rounded-br-md bg-muted px-3 py-2 text-sm text-muted-foreground"><Spinner /> Thinking…</span></div>}
            {(pending || handedOver || route) && (
              <p className="text-center text-xs text-muted-foreground">
                {route?.queue === 'TICKET' ? `Would go to Tickets (a ticket is opened; here it shows as ${route.ticket ?? 'PREVIEW'}) and wait for your team`
                  : route?.queue === 'PREORDER' ? 'Would go to Pre-orders and wait for your team to confirm the advance and make the order'
                  : route?.queue === 'PAYMENT' ? 'Would go to Advance payment and wait for your team to check the payment'
                  : route?.queue === 'SPAM' ? 'Would go to Spam: nothing is sent and the assistant stops answering this chat'
                  : handedOver ? `Would go to Unreplied and wait for your team: ${handedOver}`
                  : pending?.kind === 'NEW_ORDER' ? 'Active: waiting for the customer to confirm the order summary'
                  : pending ? 'Active: waiting for the customer to confirm the change'
                  : state.memory && (state.memory as { last_order?: unknown }).last_order && route?.intent === 'ORDER' ? 'Would go to Order requests'
                  : route ? 'Stays in Active' : ''}
              </p>
            )}
          </div>
          <div className="border-t p-2">
            {(image || audio) && (
              <div className="mb-2 flex flex-wrap gap-2">
                {image && <Attached label="Photo" onRemove={() => setImage(null)}><img src={image.url} alt="" className="size-8 rounded object-cover" /></Attached>}
                {audio && <Attached label="Voice note" onRemove={() => setAudio(null)}><audio src={audio.url} controls className="h-8 w-44" /></Attached>}
              </div>
            )}
            <div className="flex items-end gap-1">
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
            <p className="mt-1.5 px-1 text-center text-[11px] text-muted-foreground">Nothing is sent to anyone and no order is made: a confirmed order shows as PREVIEW.</p>
          </div>
        </>
      )}
      <ExampleDialog value={saving} onClose={() => setSaving(null)} />
      <TrainDialog value={training} onClose={() => setTraining(null)} onTrained={(reply) => {
        // The corrected reply takes the place of the answer (the store's greeting stays), so the chat carries on from it.
        if (!training || !reply) return
        const { from, index: at } = training
        setChat((c) => c.flatMap((item, n) => (n < from || n > at ? [item]
          : n === at ? [{ ...item, text: reply, cards: undefined, imageUrl: undefined, caption: undefined, handoff: false, trained: true }]
          : storeWords(item) && !item.handoff ? [item] : [])))
      }} />
    </section>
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

/** Cards in words, for the chat sent back to the assistant and for Train AI. */
const cardsText = (cards: PreviewCard[] | undefined) => (cards ?? []).map((c) => `${c.title}: ${c.subtitle}${c.feature ? ` (${c.feature})` : ''}`).join('\n')

function TryBubble({ m, onTrain }: { m: ChatItem; onTrain?: () => void }) {
  const [open, setOpen] = useState(false)
  const customer = m.role === 'customer'
  return (
    <div className={cn('flex', customer ? 'justify-start' : 'justify-end')}>
      <div className="max-w-[85%] space-y-1">
        {(m.image || m.imageUrl || m.audio || m.kept || m.text || m.caption || m.transcript) && <div className={cn('rounded-2xl px-3.5 py-2 text-sm', customer ? 'rounded-bl-md bg-muted' : 'rounded-br-md bg-primary text-primary-foreground')}>
          {m.image && <img src={m.image.url} alt="Customer photo" className="mb-1.5 max-h-48 rounded-lg" />}
          {m.imageUrl && <img src={m.imageUrl} alt={m.caption ?? 'Product photo'} className="mb-1.5 max-h-48 rounded-lg bg-background" />}
          {m.audio && <audio src={m.audio.url} controls className="mb-1.5 h-9 w-56 max-w-full" />}
          {m.kept && !m.image && !m.audio && <p className="text-xs opacity-70">{m.kept === 'photo' ? 'Photo' : 'Voice note'}</p>}
          {(m.text || m.caption) && <p className="break-words whitespace-pre-wrap">{m.text ?? m.caption}</p>}
          {m.transcript && <p className="mt-1 border-l-2 border-foreground/15 pl-2 text-[13px] text-muted-foreground">“{m.transcript}”</p>}
        </div>}
        {m.cards && m.cards.length > 0 && <ProductCards cards={m.cards} />}
        {!customer && (m.steps?.length || onTrain || m.handoff || m.trained || m.version) && (
          <div className="flex flex-wrap items-center justify-end gap-2 px-1 text-[11px] text-muted-foreground">
            {!!m.steps?.length && (
              <button type="button" className="inline-flex items-center gap-0.5 hover:text-foreground" onClick={() => setOpen(!open)} aria-expanded={open}>
                What it did <ChevronDown className={cn('size-3 transition-transform duration-300 ease-out motion-reduce:transition-none', open && 'rotate-180')} />
              </button>
            )}
            {m.version && <span data-testid="answered-by" title="The training that wrote this reply">{m.version}</span>}
            {m.handoff && <span>Handoff message</span>}
            {m.trained && <span>Trained</span>}
            {onTrain && (
              <button type="button" className="inline-flex items-center gap-1 font-medium text-primary hover:underline" onClick={onTrain}>
                <GraduationCap className="size-3" /> Train AI
              </button>
            )}
          </div>
        )}
        {m.steps && <Expand open={open}><Steps steps={m.steps} /></Expand>}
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

/** Products as the customer sees them: a row of cards with the photo, name, price and the store's page. */
function ProductCards({ cards }: { cards: PreviewCard[] }) {
  return (
    <div className="flex snap-x gap-2 overflow-x-auto pb-1 no-scrollbar" aria-label="Products">
      {cards.map((c) => (
        <div key={c.product_id} className="w-36 shrink-0 snap-start overflow-hidden rounded-[10px] border bg-card text-left">
          {c.image_url
            ? <img src={c.image_url} alt="" className="aspect-square w-full bg-muted object-cover" loading="lazy" />
            : <div className="flex aspect-square w-full items-center justify-center bg-muted text-muted-foreground"><ImageOff className="size-5" /></div>}
          <div className="space-y-0.5 p-2">
            <p className="line-clamp-2 text-xs leading-4 font-medium">{c.title}</p>
            <p className="text-xs text-muted-foreground">{c.subtitle}</p>
            {c.feature && <p className="line-clamp-2 text-[11px] leading-4 text-muted-foreground">{c.feature}</p>}
            {c.url && <a href={c.url} target="_blank" rel="noreferrer" className="block pt-0.5 text-xs text-primary hover:underline">View</a>}
          </div>
        </div>
      ))}
    </div>
  )
}

/** A file's type; voice notes saved from WhatsApp (.opus) or a phone often come without one. */
function mediaType(f: File): string | null {
  if (/^(image|audio)\//.test(f.type)) return f.type
  const ext = f.name.toLowerCase().split('.').pop() ?? ''
  const byExt: Record<string, string> = { opus: 'audio/ogg', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', mp3: 'audio/mpeg', amr: 'audio/amr', wav: 'audio/wav', aac: 'audio/aac', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
  return byExt[ext] ?? null
}

/** A recording as 16 kHz mono WAV, a format both Gemini and OpenAI read (browsers record WebM or OGG); null when it cannot be decoded. */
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
/** A pre-order is handed to the team too; its label says what kind of hand-over it was. */
const runBadge = (r: AiRun) => r.status === 'HANDED_OVER' && (r.steps ?? []).some((x) => x.tool === 'request_preorder')
  ? { label: 'Pre-order', variant: 'warning' as const } : RUN_BADGE[r.status]

export function ActivityTab() {
  const runs = useQuery({ queryKey: ['ai-runs'], queryFn: () => aiRunsRecent(50), refetchInterval: 15_000 })
  const [open, setOpen] = useState<string | null>(null)
  const items = useMemo(() => (runs.data ?? []).filter((r) => !r.preview), [runs.data])
  if (runs.isLoading) return <LoadingState shape="list" />
  if (runs.error) return <ErrorState error={runs.error} onRetry={() => runs.refetch()} />
  if (!items.length) return <div className="rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">Nothing yet. Every answer the assistant gives shows here, with what it looked up.</div>
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {items.map((r) => (
        <li key={r.id} className="p-3 sm:px-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Badge variant={runBadge(r).variant} className="px-1.5 py-0 text-[10px]">{runBadge(r).label}</Badge>
            {r.conversation_id ? <Link to={`/admin/inbox?c=${r.conversation_id}`} className="text-sm font-medium hover:underline">{r.customer_name ?? 'Customer'}</Link> : <span className="text-sm font-medium">Preview</span>}
            {r.order_id && <Link to={`/admin/orders/${r.order_id}`} className="text-xs text-primary hover:underline">Order</Link>}
            <span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums">
              {r.ms !== null && `${(r.ms / 1000).toFixed(1)} s · `}{r.input_tokens !== null && `${formatNumber((r.input_tokens ?? 0) + (r.output_tokens ?? 0))} tokens · `}{timeAgo(r.created_at)}
            </span>
          </div>
          {(r.reply || r.error) && <p className={cn('mt-1 line-clamp-2 text-sm', r.error ? 'text-destructive' : 'text-muted-foreground')}>{r.error ?? r.reply}</p>}
          {r.steps.length > 0 && (
            <button type="button" className="mt-1 inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setOpen(open === r.id ? null : r.id)}>
              {r.steps.length} step{r.steps.length === 1 ? '' : 's'} <ChevronDown className={cn('size-3 transition-transform duration-300 ease-out motion-reduce:transition-none', open === r.id && 'rotate-180')} />
            </button>
          )}
          <Expand open={open === r.id} className="mt-2"><Steps steps={r.steps} /></Expand>
        </li>
      ))}
    </ul>
  )
}

/** Whether the screen matches a media query now, following it as it changes. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches)
  useEffect(() => {
    const media = window.matchMedia?.(query)
    if (!media) return
    const changed = () => setOn(media.matches)
    changed()
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
  }, [query])
  return on
}
