import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ErrorState, LoadingState } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDate, formatDateTime, formatMoney, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ACCESS_MODE, ENTITLEMENT, LIMIT_KEYS, LIMIT_LABEL, myPlan, type MyPlan, renewNow, SUBSCRIPTION_STATUS } from '@/services/billing'
import { toast } from '@/lib/toast'
import { payInvoice } from '@/services/credits'
import { BrandLogoFor } from '@/components/brand/brand-logo'
import { GATEWAY_SHORT, PayDialog, useMyCredits } from './credits-section'

/** Why the account is limited, in the merchant's words. */
function accessExplanation(p: MyPlan): string | null {
  if (p.access_mode === 'FULL') return null
  if (p.merchant.status === 'SUSPENDED') return `Your account is suspended by the platform${p.merchant.status_reason ? `: ${p.merchant.status_reason}` : ''}.`
  if (p.merchant.status === 'CLOSED') return 'Your account is closed.'
  const s = p.subscription
  if (!s) return 'Your subscription has ended.'
  if (trialEnded(s)) {
    if (s.current_period_end) return `Your ${s.intro_trial ? `${formatMoney(s.intro_price!)} offer` : 'introductory price'} has ended. Pay your invoice to continue.`
    return `Your free trial has ended. Pay ${formatMoney(s.intro_price!)} for your first ${s.billing_interval === 'YEAR' ? 'year' : 'month'} to continue (${afterIntro(s)}).`
  }
  if (s.status === 'PAST_DUE') return `An invoice is unpaid${s.grace_until ? ` since before ${formatDate(s.grace_until)}` : ''}. Pay it to restore full access.`
  if (s.status === 'PAUSED') return 'Your subscription is paused.'
  if (s.status === 'CANCELLED') return 'Your subscription is cancelled.'
  if (s.status === 'EXPIRED') return 'Your subscription expired unpaid.'
  return null
}

/** "then a one-time ৳1,000 fee + ৳990 a month": what follows the introductory price. */
export function afterIntro(s: NonNullable<MyPlan['subscription']>): string {
  return `then ${s.setup_fee_pending ? `a one-time ${formatMoney(s.setup_fee_pending)} fee + ` : ''}${formatMoney(s.price)} a ${s.billing_interval === 'YEAR' ? 'year' : 'month'}`
}

/**
 * The new-business offer is over and the payment to continue is not made: the first invoice
 * after a free trial, or the first at the plan's price after a paid trial or introductory price.
 */
export function trialEnded(s: NonNullable<MyPlan['subscription']>): boolean {
  if (s.status !== 'PAST_DUE' || s.intro_price == null) return false
  return !s.current_period_end || (!!s.intro_until && new Date(s.current_period_end) <= new Date(s.intro_until))
}

export function usePlan() {
  return useQuery({ queryKey: ['my-plan'], queryFn: myPlan, staleTime: 60_000 })
}

type Payable = Pick<MyPlan['invoices'][number], 'id' | 'number' | 'total' | 'amount_paid'>

export function InvoicePay({ invoice, onClose }: { invoice: Payable; onClose: () => void }) {
  const credits = useMyCredits()
  if (!credits.data) return null
  return (
    <PayDialog title={`Pay ${invoice.number}`} amount={invoice.total - invoice.amount_paid} gateways={credits.data.gateways}
      onClose={onClose} start={(gateway) => payInvoice(invoice.id, gateway)} />
  )
}

const per = (s: NonNullable<MyPlan['subscription']>) => (s.billing_interval === 'YEAR' ? 'year' : 'month')

/** Why the account is limited and what to do about it; nothing while access is full. */
export function AccessNotice({ plan: p }: { plan: MyPlan }) {
  const credits = useMyCredits()
  const reason = accessExplanation(p)
  if (!reason) return null
  const canPayOnline = !!credits.data?.can_pay && (credits.data?.gateways.length ?? 0) > 0
  const open = p.invoices.some((i) => i.status === 'OPEN')
  return (
    <Card className={cn('px-4 py-3 text-sm', p.access_mode === 'BLOCKED' ? 'border-red-500/50' : 'border-amber-500/50')}>
      <p className="font-medium"><Badge variant={ACCESS_MODE[p.access_mode].variant}>{ACCESS_MODE[p.access_mode].label}</Badge> {reason}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {p.access_mode === 'READ_ONLY' ? 'You can view and export everything, but not change it. Your store keeps taking orders.' : 'The admin and new orders are paused until this is resolved.'}
        {open ? (canPayOnline ? ' Pay the open invoice under History to restore full access.' : ' To pay, e-mail help@fullfilio.com (bank or bKash); the payment is applied once it is confirmed.') : ' Contact the platform team to change this.'}
      </p>
    </Card>
  )
}

/** The plan: name, status, price, what happens next, Renew or Pay, and the ways to pay. */
export function PlanCard({ plan: p }: { plan: MyPlan }) {
  const credits = useMyCredits()
  const [paying, setPaying] = useState<Payable | null>(null)
  const renew = useMutation({ mutationFn: renewNow, onSuccess: (inv) => setPaying(inv), onError: (e) => toast.error(e) })
  const s = p.subscription
  const gateways = credits.data?.gateways ?? []
  const canPayOnline = !!credits.data?.can_pay && gateways.length > 0
  const open = p.invoices.filter((i) => i.status === 'OPEN')
  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-3"><CardTitle className="text-sm font-normal text-muted-foreground">Your plan</CardTitle></CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4 text-sm">
        {!s ? <p className="text-muted-foreground">No active plan.</p> : <>
          <div className="space-y-1">
            <p className="flex flex-wrap items-center gap-2 text-2xl font-medium tracking-tight">{s.plan.name} <StatusBadge value={s.status} map={SUBSCRIPTION_STATUS} /></p>
            {s.plan.description && <p className="max-w-prose text-muted-foreground">{s.plan.description}</p>}
          </div>
          <p className="flex items-baseline gap-1"><span className="text-xl font-medium tabular-nums">{formatMoney(s.price)}</span><span className="text-muted-foreground">a {per(s)}</span></p>
          <div className="space-y-1 text-muted-foreground">
            {s.status === 'TRIALING' && (
              <p>Free trial until {formatDateTime(s.trial_ends_at)}{s.intro_price != null && `, then ${formatMoney(s.intro_price)} for your first ${per(s)}`}</p>
            )}
            {s.status === 'ACTIVE' && s.intro_price != null && s.intro_until && s.current_period_end && new Date(s.current_period_end) <= new Date(s.intro_until) && (
              <p>{s.intro_trial ? `${formatMoney(s.intro_price)} offer until ${formatDateTime(s.intro_until)}` : `Introductory price ${formatMoney(s.intro_price)} until ${formatDate(s.intro_until)}`}; {afterIntro(s)}</p>
            )}
            {s.status === 'ACTIVE' && s.current_period_end && <p>Renews {formatDate(s.current_period_end)}{s.cancel_at_period_end && ', set to end then'}</p>}
          </div>
          {canPayOnline && s.price > 0 && ['ACTIVE', 'TRIALING'].includes(s.status) && !s.cancel_at_period_end && open.length === 0 && (
            <div><Button size="sm" disabled={renew.isPending} onClick={() => renew.mutate()}>
              {s.status === 'TRIALING' ? `Pay ${formatMoney(s.intro_price ?? s.price)} now` : 'Renew now'}
            </Button></div>
          )}
          {open.length > 0 && canPayOnline && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-amber-700 dark:text-amber-400">{open.length === 1 ? 'One invoice is unpaid' : `${open.length} invoices are unpaid`}</span>
              <Button size="sm" onClick={() => setPaying(open[0])}>Pay {formatMoney(open[0].total - open[0].amount_paid)}</Button>
            </div>
          )}
        </>}
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3 text-xs text-muted-foreground">
          {canPayOnline ? <>
            <span>Pay with</span>
            {gateways.map((g) => (
              <span key={g} className="inline-flex items-center gap-1.5 text-foreground">
                <BrandLogoFor value={g} size={20} />{GATEWAY_SHORT[g]}
              </span>
            ))}
          </> : <span>{credits.data?.can_pay === false ? 'Only the owner or staff who manage settings can pay.' : 'Online payment is not available yet. E-mail help@fullfilio.com to pay or recharge.'}</span>}
        </div>
      </CardContent>
      {paying && <InvoicePay invoice={paying} onClose={() => setPaying(null)} />}
    </Card>
  )
}

/** Stores, staff, products and orders this month against the plan's limits. */
export function UsageCard({ plan: p }: { plan: MyPlan }) {
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-sm font-normal text-muted-foreground">Usage</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {LIMIT_KEYS.map((k) => {
          const limit = p.limits[k]
          const used = Number(p.usage[k] ?? 0)
          const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0
          return (
            <div key={k} className="space-y-1.5 text-sm">
              <div className="flex justify-between gap-3"><span>{LIMIT_LABEL[k]}</span><span className="font-mono text-xs tabular-nums text-muted-foreground"><span className="text-foreground">{formatNumber(used)}</span> / {limit != null ? formatNumber(limit) : 'no limit'}</span></div>
              {limit != null && (
                <div className="h-1 rounded-full bg-muted">
                  <div className={cn('h-full rounded-full', pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-primary')} style={{ width: `${Math.max(pct, used > 0 ? 2 : 0)}%` }} />
                </div>
              )}
              {k === 'products' && limit != null && used >= limit && <p className="text-xs text-muted-foreground">{used > limit ? 'Over the limit: ' : 'At the limit: '}products from your Shopify or WooCommerce store keep syncing, but you can't add more by hand until you upgrade.</p>}
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}

/** Every feature and whether this plan has it. */
export function FeaturesCard({ plan: p }: { plan: MyPlan }) {
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-sm font-normal text-muted-foreground">What your plan includes</CardTitle></CardHeader>
      <CardContent className="grid gap-x-8 sm:grid-cols-2">
        {/* A feature the platform has switched off for every store is the platform's own business: not listed. */}
        {Object.entries(p.features).filter(([, f]) => f.state !== 'DISABLED_GLOBALLY').map(([code, f]) => (
          <div key={code} className="flex items-center justify-between gap-2 py-1.5 text-sm">
            <span>{f.name}</span>
            <Badge variant={ENTITLEMENT[f.state].variant}>{f.state === 'CORE' ? 'Included' : ENTITLEMENT[f.state].label}</Badge>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

/** Plan invoices, with Pay on the unpaid ones. */
export function InvoicesCard({ plan: p }: { plan: MyPlan }) {
  const credits = useMyCredits()
  const [paying, setPaying] = useState<Payable | null>(null)
  const canPayOnline = !!credits.data?.can_pay && (credits.data?.gateways.length ?? 0) > 0
  const open = p.invoices.filter((i) => i.status === 'OPEN')
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-sm font-normal text-muted-foreground">Invoices{open.length > 0 && <span className="ml-2 text-amber-700 dark:text-amber-400">{open.length} unpaid</span>}</CardTitle></CardHeader>
      <CardContent>
        {p.invoices.length === 0 && <p className="text-sm text-muted-foreground">No invoices yet.</p>}
        {p.invoices.map((i) => (
          <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm last:border-0">
            <span className="min-w-0"><span className="font-mono text-xs">{i.number}</span> <span className="text-muted-foreground">· {i.period_start ? `${formatDate(i.period_start)} – ${formatDate(i.period_end)}` : i.lines.map((l) => l.label).join(', ')}</span></span>
            <span className="flex items-center gap-2">
              <span className="tabular-nums">{formatMoney(i.total)}</span>
              <Badge variant={i.status === 'PAID' ? 'success' : i.status === 'OPEN' ? (new Date(i.due_at) < new Date() ? 'danger' : 'warning') : 'neutral'}>
                {i.status === 'OPEN' ? `due ${formatDate(i.due_at)}` : i.status.toLowerCase()}
              </Badge>
              {i.status === 'OPEN' && canPayOnline && <Button size="sm" onClick={() => setPaying(i)}>Pay</Button>}
            </span>
          </div>
        ))}
      </CardContent>
      {paying && <InvoicePay invoice={paying} onClose={() => setPaying(null)} />}
    </Card>
  )
}

/** Plan, usage, features and invoices in one column: the restricted-account screen. */
export function PlanSummary({ compact }: { compact?: boolean }) {
  const plan = usePlan()
  if (plan.error) return <ErrorState error={plan.error} onRetry={() => plan.refetch()} />
  if (!plan.data) return <LoadingState shape="figures" />
  const p = plan.data
  return (
    <div className="space-y-4">
      <AccessNotice plan={p} />
      <div className="grid gap-4 lg:grid-cols-2">
        <PlanCard plan={p} />
        <UsageCard plan={p} />
      </div>
      {!compact && <FeaturesCard plan={p} />}
      <InvoicesCard plan={p} />
    </div>
  )
}
