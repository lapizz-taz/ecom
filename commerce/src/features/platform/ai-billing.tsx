import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { ErrorState, LoadingState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { usePlatform } from '@/features/platform/platform-context'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, formatNumber } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { AdjustCreditsDialog } from '@/features/platform/services/adjust-credits-dialog'
import { formatDateTime, timeAgo } from '@/lib/format'
import { setMerchantFeature } from '@/services/billing'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { platformAiBilling, platformAiBillingSave, platformAiHealth, platformAiHolds, type PlatformAiHoldPage, platformAiUnlimited, platformAiUsage, type PlatformAiStore } from '@/services/credits'
import { BrandLogoFor } from '@/components/brand/brand-logo'
import { PLATFORM } from '@/features/inbox/ui'
import { aiServiceStatus } from '@/services/ai-assistant'
import { modelRows, StoreModelsDialog, storeModelsLabel } from '@/features/platform/store-models-dialog'

/**
 * Super Admin → Credits & Wallets → AI replies: whether stores are charged for AI replies, what was used and paid,
 * and which stores have unlimited replies (only set here).
 */
export function AiBillingPanel() {
  const { can, me } = usePlatform()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['platform-ai-billing'], queryFn: platformAiBilling })
  const [switching, setSwitching] = useState<boolean | null>(null)
  const [marking, setMarking] = useState<PlatformAiStore | null>(null)
  // AI Messaging for one store (a feature like the others), its credits by hand, and the answers that failed.
  const health = useQuery({ queryKey: ['platform-ai-health'], queryFn: () => platformAiHealth(7) })
  const [featuring, setFeaturing] = useState<{ store: PlatformAiStore; on: boolean } | null>(null)
  const [crediting, setCrediting] = useState<PlatformAiStore | null>(null)
  const [usageOf, setUsageOf] = useState<PlatformAiStore | null>(null)
  // Which AI models a store uses (all, or only some); chosen by a Super Admin.
  const [choosing, setChoosing] = useState<PlatformAiStore | null>(null)
  const isSuper = Boolean(me?.role.is_super)
  const service = useQuery({ queryKey: ['platform-ai-service'], queryFn: aiServiceStatus, enabled: isSuper })
  const rows = modelRows(service.data?.providers)
  const manage = can('credits', 'manage')
  const done = (next: Awaited<ReturnType<typeof platformAiBilling>>) => { qc.setQueryData(['platform-ai-billing'], next); void qc.invalidateQueries({ queryKey: ['platform-credits'] }) }
  const charge = useMutation({ mutationFn: (on: boolean) => platformAiBillingSave(on), onSuccess: (v) => { done(v); toast.success(v.enforce ? 'AI replies are charged now' : 'AI replies are free again') }, onError: (e) => toast.error(toUserMessage(e)) })
  const feature = useMutation({
    mutationFn: (x: { store: PlatformAiStore; on: boolean }) => setMerchantFeature(x.store.id, 'ai_messaging', x.on, x.on ? 'AI Messaging switched on for this store' : 'AI Messaging switched off for this store'),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['platform-ai-health'] }); toast.success('Saved') }, onError: (e) => toast.error(toUserMessage(e)),
  })
  const unlimited = useMutation({ mutationFn: (s: PlatformAiStore) => platformAiUnlimited(s.id, !s.unlimited), onSuccess: (v) => { done(v); toast.success('Saved') }, onError: (e) => toast.error(toUserMessage(e)) })
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  if (!q.data) return <LoadingState shape="table" />
  const v = q.data
  const h = health.data ?? null
  const allowed = (id: string) => h?.features[id] !== false

  return (
    <div className="space-y-4" data-testid="platform-ai-billing">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Charge stores for AI replies</p>
          <p className="text-sm text-muted-foreground">
            {v.enforce ? 'On: one credit per AI reply delivered. A store with no credits is not answered by the AI; its chats wait for its team in Unreplied.'
              : 'Off: every AI reply is free, nothing is deducted and no store is stopped. Turn it on once stores have been told and have bought a plan.'}
          </p>
        </div>
        <Switch checked={v.enforce} disabled={!manage || charge.isPending} onCheckedChange={(on) => setSwitching(on)} aria-label="Charge stores for AI replies" />
      </div>

      <StatGroup>
        <StatCard label="AI replies in 30 days" value={formatNumber(v.totals.replies_d30)} hint={`${formatNumber(v.totals.stores_d30)} store${v.totals.stores_d30 === 1 ? '' : 's'}`} />
        <StatCard label="Failed, not charged" value={formatNumber(v.totals.failed_d30)} hint="in 30 days" />
        <StatCard label="Credits used" value={formatNumber(v.credits_used_d30)} hint="in 30 days" />
        <StatCard label="Paid for AI plans" value={formatMoney(v.revenue_d30)} hint={`in 30 days · ${formatMoney(v.revenue_all)} in all`} />
      </StatGroup>

      <section className="rounded-xl border">
        <h2 className="border-b px-4 py-2.5 text-sm font-medium">Plans on sale</h2>
        <ul className="divide-y text-sm">
          {v.packages.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
              <span className="min-w-0 flex-1 font-medium">{p.name}</span>
              <span>{formatNumber(p.credits + p.bonus_credits)} replies</span>
              <span className="font-mono tabular-nums">{formatMoney(p.price)}</span>
              <span className="text-muted-foreground">{p.valid_days ? `${p.valid_days} days` : 'no expiry'}</span>
              {p.status !== 'ACTIVE' && <Badge variant="neutral">Not on sale</Badge>}
            </li>
          ))}
          {v.packages.length === 0 && <li className="px-4 py-3 text-muted-foreground">No AI reply plan yet. Add one under Recharge packages.</li>}
        </ul>
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">Change the names, credits, prices and validity under Recharge packages. A change applies to new purchases only.</p>
      </section>

      <section className="rounded-xl border">
        <h2 className="border-b px-4 py-2.5 text-sm font-medium">Stores</h2>
        {v.stores.length === 0 ? <p className="px-4 py-4 text-sm text-muted-foreground">No store uses the AI assistant yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Store</th><th className="px-3 py-2 text-right font-medium">Replies, 30 days</th><th className="px-3 py-2 text-right font-medium">Failed</th>
                  <th className="px-3 py-2 text-right font-medium">Credits used</th><th className="px-3 py-2 text-right font-medium">Credits left</th><th className="px-3 py-2 text-right font-medium">Paid in all</th>
                  {h && <th className="px-3 py-2 text-right font-medium">AI Messaging</th>}
                  <th className="px-3 py-2 font-medium">AI models</th>
                  <th className="px-3 py-2 text-right font-medium">Owner plan</th><th className="px-4 py-2 text-right font-medium">Credits</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {v.stores.map((s) => (
                  <tr key={s.id} data-testid="platform-ai-store">
                    <td className="px-4 py-2"><span className="font-medium">{s.name}</span> <span className="font-mono text-xs text-muted-foreground">#{s.number}</span>{!s.enabled && <span className="ml-2 text-xs text-muted-foreground">assistant off</span>}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatNumber(s.replies_d30)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatNumber(s.failed_d30)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatNumber(s.used_d30)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{s.unlimited ? 'Unlimited' : formatNumber(s.available)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(s.paid_all)}</td>
                    {h && <td className="px-3 py-2 text-right"><Switch checked={allowed(s.id)} disabled={!can('features', 'edit') || feature.isPending} onCheckedChange={(on) => setFeaturing({ store: s, on })} aria-label={`AI Messaging for ${s.name}`} /></td>}
                    <td className="max-w-[220px] px-3 py-2">
                      <span className={cn('block truncate text-xs', s.models?.length ? 'font-medium' : 'text-muted-foreground')} title={storeModelsLabel(s.models, rows)}>{storeModelsLabel(s.models, rows)}</span>
                      {isSuper && <button type="button" className="text-xs text-primary hover:underline" onClick={() => setChoosing(s)} aria-label={`Choose the AI models for ${s.name}`}>Change</button>}
                    </td>
                    <td className="px-3 py-2 text-right"><Switch checked={s.unlimited} disabled={!manage || unlimited.isPending} onCheckedChange={() => setMarking(s)} aria-label={`Owner plan (free, unlimited AI replies) for ${s.name}`} /></td>
                    <td className="px-4 py-2 text-right">{(can('credits', 'create') || manage) && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setCrediting(s)}>Add or remove</Button>}{' '}
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setUsageOf(s)}>History</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">Owner plan: free and unlimited, for your own in-house brands. Such a store is never charged and never stopped. Only people who manage credits here can set it; a store cannot. History shows a store's answers per day and every credit added or taken away. AI models: all models, or only the ones a Super Admin chose for that store (for example only a lower cost model, or only the strongest one).{h ? ' AI Messaging off: the AI answers no chat in that store, and its team\'s inbox works as before. It can also be switched per plan under Features.' : ''}</p>
      </section>

      {h && (
        <section className="rounded-xl border" data-testid="platform-ai-errors">
          <div className="flex flex-wrap items-baseline gap-x-3 border-b px-4 py-2.5">
            <h2 className="text-sm font-medium">AI answers that failed</h2>
            <p className="text-xs text-muted-foreground">Last {h.days} days, every store. The error only: no customer message is shown here.</p>
          </div>
          {h.kinds.length === 0 ? <p className="px-4 py-4 text-sm text-muted-foreground">No AI answer failed in the last {h.days} days.</p> : (
            <>
              <ul className="divide-y text-sm">
                {h.kinds.map((k) => (
                  <li key={k.error} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-4 py-2">
                    <span className="min-w-0 flex-1 break-words">{k.error}</span>
                    <span className="font-mono tabular-nums">{formatNumber(k.count)}×</span>
                    <span className="text-xs text-muted-foreground">{k.stores} store{k.stores === 1 ? '' : 's'} · last {timeAgo(k.last_at)}</span>
                  </li>
                ))}
              </ul>
              <details className="border-t">
                <summary className="cursor-pointer px-4 py-2 text-xs text-muted-foreground hover:text-foreground">The latest {h.recent.length} one by one</summary>
                <ul className="max-h-80 divide-y overflow-y-auto text-xs">
                  {h.recent.map((r) => (
                    <li key={r.id} className="flex flex-wrap gap-x-3 gap-y-0.5 px-4 py-1.5">
                      <span className="font-mono text-muted-foreground">{formatDateTime(r.at)}</span>
                      <span className="font-medium">{r.store}</span>
                      <span className="min-w-0 flex-1 break-words">{r.error || 'No error text'}</span>
                      {r.model && <span className="text-muted-foreground">{r.model}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
          {h.waiting.length > 0 && (
            <p className="border-t px-4 py-2 text-xs text-muted-foreground">
              Chats waiting for a person now: {h.waiting.map((w) => `${w.store} ${formatNumber(w.unreplied)}`).join(' · ')}
            </p>
          )}
        </section>
      )}

      {h?.slow && h.missing && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-xl border" data-testid="platform-ai-slow">
            <div className="border-b px-4 py-2.5">
              <h2 className="text-sm font-medium">Slow answers</h2>
              <p className="text-xs text-muted-foreground">Answers that took 20 seconds or more, last {h.days} days.</p>
            </div>
            {h.slow.length === 0 ? <p className="px-4 py-4 text-sm text-muted-foreground">No answer took 20 seconds or more.</p> : (
              <ul className="divide-y text-sm">
                {h.slow.map((x) => (
                  <li key={x.store_id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-4 py-2">
                    <span className="min-w-0 flex-1 font-medium">{x.store}</span>
                    <span className="font-mono tabular-nums">{formatNumber(x.slow)} of {formatNumber(x.replies)}</span>
                    <span className="text-xs text-muted-foreground">usually {seconds(x.median_ms)} · longest {seconds(x.max_ms)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="rounded-xl border" data-testid="platform-ai-missing">
            <div className="border-b px-4 py-2.5">
              <h2 className="text-sm font-medium">Missing replies</h2>
              <p className="text-xs text-muted-foreground">Chats that have waited more than 30 minutes for a person, now.</p>
            </div>
            {h.missing.length === 0 ? <p className="px-4 py-4 text-sm text-muted-foreground">No chat has waited more than 30 minutes.</p> : (
              <ul className="divide-y text-sm">
                {h.missing.map((x) => (
                  <li key={x.store_id} className="px-4 py-2">
                    <p className="flex flex-wrap items-baseline gap-x-4">
                      <span className="min-w-0 flex-1 font-medium">{x.store}</span>
                      <span className="font-mono tabular-nums">{formatNumber(x.count)}</span>
                      {x.oldest_at && <span className="text-xs text-muted-foreground">longest wait {timeAgo(x.oldest_at)}</span>}
                    </p>
                    {(x.reasons ?? []).map((r) => (
                      <p key={r.reason} className="text-xs break-words text-muted-foreground">{formatNumber(r.count)}× {r.reason}</p>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <HeldPages />

      <ConfirmDialog open={switching !== null} onOpenChange={(o) => !o && setSwitching(null)}
        title={switching ? 'Start charging for AI replies?' : 'Stop charging for AI replies?'}
        description={switching ? 'From now on each AI reply delivered costs the store one credit. A store without credits (and not marked unlimited) is no longer answered by the AI: its chats wait for its team in Unreplied.'
          : 'Every AI reply becomes free again. Credits stores already bought stay on their balance.'}
        confirmLabel={switching ? 'Start charging' : 'Stop charging'}
        onConfirm={() => { if (switching !== null) charge.mutate(switching); setSwitching(null) }} />
      <ConfirmDialog open={!!featuring} onOpenChange={(o) => !o && setFeaturing(null)}
        title={featuring?.on ? `Switch AI Messaging on for ${featuring?.store.name}?` : `Switch AI Messaging off for ${featuring?.store.name}?`}
        description={featuring?.on ? 'The store can use the AI again, with the settings and training it had.' : 'The AI stops answering this store\'s chats at once. Nothing is deleted: its training, chats and credits stay, and its team\'s inbox works as before.'}
        confirmLabel={featuring?.on ? 'Switch on' : 'Switch off'}
        onConfirm={() => { if (featuring) feature.mutate(featuring); setFeaturing(null) }} />
      {crediting && <AdjustCreditsDialog open onOpenChange={(o) => { if (!o) { setCrediting(null); void qc.invalidateQueries({ queryKey: ['platform-ai-billing'] }) } }}
        merchant={{ id: crediting.id, number: crediting.number, name: crediting.name }} type="AI" />}
      {usageOf && <UsageDialog store={usageOf} onClose={() => setUsageOf(null)} />}
      {choosing && <StoreModelsDialog store={choosing} onClose={() => setChoosing(null)} onSaved={done} />}
      <ConfirmDialog open={!!marking} onOpenChange={(o) => !o && setMarking(null)}
        title={marking?.unlimited ? `Take the Owner plan away from ${marking?.name}?` : `Put ${marking?.name} on the Owner plan?`}
        description={marking?.unlimited ? 'It will need credits like every other store while charging is on.' : 'The Owner plan is free and unlimited, for your own in-house brands: the store is never charged for AI replies and never stopped for lack of credits. The change is written to the audit log.'}
        confirmLabel={marking?.unlimited ? 'Take away' : 'Put on the Owner plan'}
        onConfirm={() => { if (marking) unlimited.mutate(marking); setMarking(null) }} />
    </div>
  )
}

const SEND: Record<string, string> = { ONE_BY_ONE: 'One by one', SMART: 'Smart', CAROUSEL: 'Carousel', CAROUSEL_LIMIT: 'Carousel' }

/** How long a hold lasted, from its first refusal to the first message that went through again. */
export function holdLength(h: { started_at: string; ended_at: string | null; ended_by: string | null }): string {
  if (!h.ended_at) return 'still paused'
  if (h.ended_by !== 'SENT') return 'end not seen'
  const mins = Math.max(1, Math.round((Date.parse(h.ended_at) - Date.parse(h.started_at)) / 60_000))
  return mins < 90 ? `${mins} min` : `${Math.round(mins / 60)} h`
}

/**
 * Super Admin: every Page Meta paused in the last 30 days, in every store the employee may see, with how often, its
 * last holds and how the store sends products (the owner, 14 Dec 2026). Counts and times only: no customer data.
 */
function HeldPages() {
  const q = useQuery({ queryKey: ['platform-ai-holds'], queryFn: () => platformAiHolds(30), refetchInterval: 120_000 })
  const v = q.data
  if (!v) return null
  return (
    <section className="rounded-xl border" data-testid="platform-ai-holds">
      <div className="flex flex-wrap items-baseline gap-x-3 border-b px-4 py-2.5">
        <h2 className="text-sm font-medium">Pages Meta paused</h2>
        <p className="text-xs text-muted-foreground">
          Last {v.days} days, every store. {v.pages.length ? `${formatNumber(v.holds)} hold${v.holds === 1 ? '' : 's'} on ${formatNumber(v.pages.length)} Page${v.pages.length === 1 ? '' : 's'} in ${formatNumber(v.stores)} store${v.stores === 1 ? '' : 's'}.` : ''}
        </p>
      </div>
      {v.pages.length === 0 ? <p className="px-4 py-4 text-sm text-muted-foreground">Meta paused no Page in the last {v.days} days.</p> : (
        <ul className="divide-y text-sm">
          {v.pages.map((p) => <HeldPage key={p.channel_id} p={p} />)}
        </ul>
      )}
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">
        A hold is Meta stopping a Page from sending for a while (code 10, subcode 1893063). Refusals within 2 hours count as one hold. Safe sending: at most 15 AI messages to one customer in 15 minutes, for 3 days after a hold. Stores sending one by one are the likeliest to be paused again; the store's owner is offered Carousel in AI Controls.
      </p>
    </section>
  )
}

function HeldPage({ p }: { p: PlatformAiHoldPage }) {
  const label = PLATFORM[p.platform as keyof typeof PLATFORM]?.label ?? p.platform
  return (
    <li className="px-4 py-2.5" data-testid="platform-ai-hold">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <BrandLogoFor value={label} size={16} />
          <span className="truncate font-medium">{p.page}</span>
          <span className="truncate text-muted-foreground">· {p.store} {p.store_number != null && <span className="font-mono text-xs">#{p.store_number}</span>}</span>
        </span>
        {p.held_now && <Badge variant="warning">Paused now</Badge>}
        <span className="font-mono tabular-nums" title="Holds in the period">{formatNumber(p.holds)}×</span>
        <span className="text-xs text-muted-foreground">{formatNumber(p.holds_7d)} in 7 days · last {timeAgo(p.last_hold_at)}</span>
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Sends products: {SEND[p.send] ?? p.send}
        {p.safe_until ? ` · safe sending until ${formatDateTime(p.safe_until)}` : ' · safe sending off'}
        {` · ${formatNumber(p.refusals)} message${p.refusals === 1 ? '' : 's'} refused`}
      </p>
      {(p.recent ?? []).length > 0 && (
        <p className="mt-0.5 flex flex-wrap gap-x-3 font-mono text-xs text-muted-foreground">
          {(p.recent ?? []).map((h) => <span key={h.started_at}>{formatDateTime(h.started_at)}: {holdLength(h)}</span>)}
        </p>
      )}
    </li>
  )
}

const seconds = (ms: number | null | undefined) => (ms == null ? 'not known' : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`)
const LEDGER: Record<string, string> = { RECHARGE: 'Bought', PROMO: 'Gift', ADJUSTMENT: 'Changed by hand', REFUND: 'Refund', EXPIRY: 'Expired', USAGE: 'Used' }

/** One store's AI usage: answers per day, and every credit added or taken away, with who and why. */
function UsageDialog({ store, onClose }: { store: PlatformAiStore; onClose: () => void }) {
  const q = useQuery({ queryKey: ['platform-ai-usage', store.id], queryFn: () => platformAiUsage(store.id, 30), retry: false })
  const u = q.data
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl" data-testid="platform-ai-usage">
        <DialogHeader>
          <DialogTitle>AI usage: {store.name}</DialogTitle>
          <DialogDescription>The last 30 days. Counts only: no customer message is shown here.</DialogDescription>
        </DialogHeader>
        {q.error ? <p className="text-sm text-muted-foreground">The history is not installed yet: run the latest SQL (SQL 19), then open this again.</p> : !u ? <LoadingState /> : (
          <div className="max-h-[70vh] space-y-4 overflow-y-auto">
            <StatGroup>
              <StatCard label="Answers" value={formatNumber(u.totals.replies)} hint={u.totals.median_ms ? `usually ${seconds(u.totals.median_ms)}` : 'in 30 days'} />
              <StatCard label="Failed" value={formatNumber(u.totals.failed)} hint={`${formatNumber(u.totals.slow)} slow`} />
              <StatCard label="Passed to the team" value={formatNumber(u.totals.handed_over)} hint="in 30 days" />
              <StatCard label="Credits" value={u.unlimited ? 'Owner plan' : formatNumber(u.balance)} hint={`${formatNumber(u.credits_used)} used`} />
            </StatGroup>
            <section>
              <h3 className="mb-1 text-sm font-medium">Per day</h3>
              {u.by_day.length === 0 ? <p className="text-sm text-muted-foreground">The AI answered nothing in this store in the last 30 days.</p> : (
                <table className="w-full text-sm">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-1.5 font-medium">Day</th><th className="py-1.5 text-right font-medium">Answers</th><th className="py-1.5 text-right font-medium">Failed</th>
                    <th className="py-1.5 text-right font-medium">To the team</th><th className="py-1.5 text-right font-medium">Credits used</th>
                  </tr></thead>
                  <tbody className="divide-y">
                    {u.by_day.map((d) => (
                      <tr key={d.day}>
                        <td className="py-1.5 font-mono text-xs">{d.day}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums">{formatNumber(d.replies)}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums">{formatNumber(d.failed)}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums">{formatNumber(d.handed_over)}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums">{formatNumber(d.credits)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            <section>
              <h3 className="mb-1 text-sm font-medium">Credits added and taken away</h3>
              {u.ledger.length === 0 ? <p className="text-sm text-muted-foreground">No AI credit was ever added to or taken from this store.</p> : (
                <ul className="divide-y text-sm">
                  {u.ledger.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5">
                      <span className={`w-16 shrink-0 text-right font-mono tabular-nums ${l.amount < 0 ? 'text-destructive' : ''}`}>{l.amount > 0 ? '+' : ''}{formatNumber(l.amount)}</span>
                      <span className="min-w-0 flex-1 break-words">{LEDGER[l.kind] ?? l.kind}{l.reason ? `: ${l.reason}` : ''}</span>
                      <span className="text-xs text-muted-foreground" title={formatDateTime(l.created_at)}>{l.by} · {timeAgo(l.created_at)} · {formatNumber(l.balance_after)} left</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
