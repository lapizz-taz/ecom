import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Power } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { AiControls } from '@/features/ai-messaging/ai-controls'
import { PageHead, Panel, Waiting } from '@/features/ai-messaging/parts'
import { ShowProductsFields, showOf } from '@/features/inbox/show-products'
import { Link } from 'react-router'
import { trainingView } from '@/services/ai-training'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { aiProductsSave, type AiSettings, aiSettingsSave, aiSettingsView, type ReplyLanguage } from '@/services/ai-assistant'

/** How the AI writes to customers. */
export const REPLY_LANGUAGES: Array<{ value: ReplyLanguage; label: string; hint: string }> = [
  { value: 'AUTO', label: 'Customer\'s language', hint: 'Follows the customer: Bangla script, Banglish or English, and switches when they ask.' },
  { value: 'BANGLISH_EN', label: 'Banglish + English', hint: 'Follows the customer, in English letters only: English gets English, Banglish or Bangla gets Banglish. Never Bangla script.' },
  { value: 'BN', label: 'Bangla', hint: 'Always in Bangla script, whatever the customer writes.' },
  { value: 'EN', label: 'English', hint: 'Always in English.' },
  { value: 'BANGLISH', label: 'Banglish', hint: 'Always Bangla in English letters ("Ji, ring ta ache, dam 1,250 taka").' },
]

function Row({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 py-2">
      <span className="min-w-0">
        <span className="block text-sm">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} className="shrink-0" />
    </div>
  )
}

/**
 * AI Messaging → AI Controls: everything that turns Fullfilio AI on or off and decides how it answers, on one page
 * (11 Dec 2026, at the owner's word: not on the dashboard, a page of its own in the side menu). Two switches at the
 * top, AI replies and AI comment replies, each with what it is doing now; the rest is below as advanced settings. The
 * reply language, what it may do with orders and how it shows products are part of the training, so they reach
 * customers after Publish, which lives on its own page, Version Control (the note at the bottom says when something waits).
 */
export default function AiControlsPage() {
  const qc = useQueryClient()
  const view = useQuery({ queryKey: ['ai-settings'], queryFn: aiSettingsView })
  // How many changes to the training wait to be published (the versions live on their own page, Version Control).
  const training = useQuery({ queryKey: ['ai-training'], queryFn: trainingView, retry: false })
  const waiting = training.data?.unpublished?.total ?? 0
  const v = view.data
  const done = (next: Awaited<ReturnType<typeof aiSettingsView>>) => {
    qc.setQueryData(['ai-settings'], next)
    void qc.invalidateQueries({ queryKey: ['ai-training'] })
    toast.success('Saved')
  }
  const save = useMutation({ mutationFn: (patch: Partial<AiSettings>) => aiSettingsSave(patch), onSuccess: done, onError: (e) => toast.error(toUserMessage(e)) })
  const saveProducts = useMutation({ mutationFn: aiProductsSave, onSuccess: done, onError: (e) => toast.error(toUserMessage(e)) })
  const busy = save.isPending || saveProducts.isPending

  return (
    <div className="space-y-4">
      <PageHead icon={<Power />} title="AI Controls" description="Turn Fullfilio AI on or off, and choose how it replies and how it shows your products." />
      {!v ? <Waiting loading={view.isLoading} error={view.error} onRetry={() => view.refetch()} icon={<Power />} sql="the AI assistant's SQL" /> : (
        <>
          <AiControls />
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="How it replies" hint="The language of its answers, and what it may do with orders.">
              <p className="mb-1.5 text-xs text-muted-foreground">Reply language</p>
              <div className="inline-flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label="Reply language">
                {REPLY_LANGUAGES.map((l) => (
                  <button key={l.value} type="button" role="radio" aria-checked={v.settings.reply_language === l.value} disabled={!v.can_manage || busy}
                    onClick={() => v.settings.reply_language !== l.value && save.mutate({ reply_language: l.value })}
                    className={cn('rounded-md px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60',
                      v.settings.reply_language === l.value && 'bg-background font-medium text-foreground shadow-xs')}>
                    {l.label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">{(REPLY_LANGUAGES.find((l) => l.value === v.settings.reply_language) ?? REPLY_LANGUAGES[0]).hint}</p>
              <div className="mt-3 divide-y border-t">
                <Row label="Take orders" hint="Confirms the product, asks for name, mobile number and address, shows the total, and places the order after the customer says yes."
                  checked={v.settings.can_take_orders} disabled={!v.can_manage || busy} onChange={(can_take_orders) => save.mutate({ can_take_orders })} />
                <Row label="Track orders" hint="Tells a customer the status of their own order."
                  checked={v.settings.can_track_orders} disabled={!v.can_manage || busy} onChange={(can_track_orders) => save.mutate({ can_track_orders })} />
                <Row label="Change and cancel orders" hint="Only the customer's own order, while it is pending and its label was never printed."
                  checked={v.settings.can_change_orders} disabled={!v.can_manage || busy} onChange={(can_change_orders) => save.mutate({ can_change_orders })} />
              </div>
            </Panel>
            {'products' in v.settings && (
              <Panel title="Showing products" hint="When a customer asks to see products: how many photos go at once, and what goes under each.">
                <div className="@container">
                  <ShowProductsFields value={showOf(v.settings.products)} disabled={!v.can_manage || busy} onChange={(products) => saveProducts.mutate(products)} />
                </div>
              </Panel>
            )}
          </div>
          <p className="text-xs text-muted-foreground" data-testid="controls-versions-note">
            The switches at the top work the moment you press them. How it replies and Showing products are part of your AI training: customers get a change after you publish it in{' '}
            <Link to="/admin/ai/versions" className="text-primary hover:underline">Version Control</Link>
            {waiting > 0 ? ` (${waiting} change${waiting === 1 ? '' : 's'} not published yet).` : '.'}
          </p>
        </>
      )}
    </div>
  )
}
