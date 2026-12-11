import { useQuery } from '@tanstack/react-query'
import { LogoMark } from '@/components/brand/logo'
import { ErrorState, LoadingState } from '@/components/common/states'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useUrlState } from '@/hooks/use-url-state'
import { cn } from '@/lib/utils'
import { TestChat } from '@/pages/admin/inbox-assistant'
import { aiSettingsView } from '@/services/ai-assistant'
import { trainingView, versionsNotInstalled } from '@/services/ai-training'

/** What an owner tries before publishing: each scenario offers the questions customers ask in it. */
export const SCENARIOS: Array<{ id: string; label: string; questions: string[] }> = [
  { id: 'general', label: 'General questions', questions: ['Apnader ki ki product ache?', 'Apnader shop kothay?', 'Kokhon porjonto order neya hoy?', 'Hello'] },
  { id: 'product', label: 'A product', questions: ['Ring ache?', 'Bracelet dekhao', 'Etar material ki?', 'Do you have gift items?'] },
  { id: 'price', label: 'Price', questions: ['Price koto?', 'Ring er dam koto?', '1000 takar moddhe ki ache?', 'Discount hobe?'] },
  { id: 'stock', label: 'Availability', questions: ['Eta ki stock e ache?', 'Kobe abar stock e ashbe?', 'Is this available now?'] },
  { id: 'variant', label: 'Sizes and colours', questions: ['Silver ta ache?', 'Ki ki size ache?', 'Gold ar silver er dam ki same?', 'Size 7 hobe?'] },
  { id: 'delivery', label: 'Delivery', questions: ['Delivery charge koto?', 'Dhakar baire koto din lage?', 'Chittagong e delivery hoy?', 'Cash on delivery ache?'] },
  { id: 'returns', label: 'Returns and refunds', questions: ['Return kora jabe?', 'Product pochondo na hole ki korbo?', 'Refund kivabe pabo?', 'Exchange kora jabe?'] },
  { id: 'order', label: 'Taking an order', questions: ['Ami order korte chai', 'Eta nibo', '2 ta nibo, total koto?', 'Order confirm korun'] },
  { id: 'objection', label: 'Objections', questions: ['Dam ta ektu beshi', 'Onno page e kom dam', 'Quality kemon? Nosto hobe na to?', 'Pore janabo'] },
  { id: 'sales', label: 'A sales chat', questions: ['Gift er jonno kichu suggest korun', 'Ammur jonno ki nibo?', 'Kon ta beshi cholche?', 'Combo offer ache?'] },
  { id: 'service', label: 'Service and appointments', questions: ['Appointment nite chai', 'Kal bikel e somoy ache?', 'Booking cancel korte chai', 'Service charge koto?'] },
]

/**
 * AI Messaging → Fullfilio AI (was Chat Reply): a chat with the AI sales agent as a customer would have it, to see how it answers before
 * anything is published. Nothing is sent to anyone, no order is made and no credit is used.
 */
export default function AiChatReplyPage() {
  const [s, update] = useUrlState({ version: 'draft', scenario: 'general' })
  const view = useQuery({ queryKey: ['ai-settings'], queryFn: aiSettingsView })
  const training = useQuery({ queryKey: ['ai-training'], queryFn: trainingView, retry: (n, e) => !versionsNotInstalled(e) && n < 2 })
  if (view.isLoading) return <LoadingState />
  if (view.error) return <ErrorState error={view.error} onRetry={() => view.refetch()} />
  const v = view.data!
  const versions = training.data?.versions ?? []
  const published = training.data?.published ?? null
  // "published" in the address means whichever version is live now.
  const version = s.version === 'published' ? published?.id ?? 'draft' : s.version === 'draft' || versions.some((x) => x.id === s.version) ? s.version : 'draft'
  const scenario = SCENARIOS.find((x) => x.id === s.scenario) ?? SCENARIOS[0]
  const picked = versions.find((x) => x.id === version)

  return (
    <div className="mx-auto flex h-[calc(100dvh-7.5rem)] min-h-[520px] max-w-4xl flex-col gap-3 in-data-[phone-bar]:h-[calc(100dvh-12rem)]">
      <div className="space-y-0.5">
        <h1 className="flex items-center gap-2 text-lg font-medium"><LogoMark className="size-5 rounded-[5px]" /> Fullfilio AI</h1>
        <p className="text-sm text-muted-foreground">Write as a customer and see how your AI sales agent answers. Nothing is sent to anyone, no order is made and no credit is used.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {versions.length > 0 && (
          <div className="grid min-w-56 flex-1 gap-1.5 sm:max-w-xs">
            <Label htmlFor="cr-version">Answer with</Label>
            <Select value={version} onValueChange={(value) => update({ version: value })}>
              <SelectTrigger id="cr-version" aria-label="Training version to test"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="draft">Your draft (what you are editing)</SelectItem>
                {versions.map((x) => (
                  <SelectItem key={x.id} value={x.id}>Version {x.number} · {x.name}{x.status === 'PUBLISHED' ? ' (published)' : ''}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <p className="min-w-0 flex-1 pb-2 text-xs text-muted-foreground" data-testid="chat-reply-version">
          {version === 'draft' ? 'Answers come from your draft: what you see in AI Trainer and AI Knowledge now.'
            : picked?.status === 'PUBLISHED' ? `Answers come from Version ${picked.number}, the one your customers get.`
              : picked ? `Answers come from Version ${picked.number} (${picked.name}). Product groups are searched as in your draft.` : ''}
        </p>
      </div>
      <div className="-mx-1 flex gap-1 overflow-x-auto px-1 no-scrollbar" role="tablist" aria-label="Test scenario">
        {SCENARIOS.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={x.id === scenario.id} onClick={() => update({ scenario: x.id })}
            className={cn('shrink-0 rounded-md border px-2.5 py-1 text-xs whitespace-nowrap text-muted-foreground hover:text-foreground', x.id === scenario.id && 'border-transparent bg-muted font-medium text-foreground')}>
            {x.label}
          </button>
        ))}
      </div>
      {/* A chat per version: switching the version starts from that version's own kept chat, never mixing two trainings. */}
      <div className="min-h-0 flex-1">
        <TestChat key={version} v={v} docked training={version} starters={scenario.questions} />
      </div>
    </div>
  )
}
