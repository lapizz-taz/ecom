import { useEffect, useRef } from 'react'
import { PageHeader } from '@/components/common/page-header'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { ErrorState, LoadingState } from '@/components/common/states'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BuySection, PaymentHistory, PaymentResultBanner } from '@/features/billing/billing-payments'
import { CreditActivity, CreditBalances, CreditPolicy, useMyCredits } from '@/features/billing/credits-section'
import { DataDeletionCard } from '@/features/billing/data-deletion-card'
import { AccessNotice, FeaturesCard, InvoicesCard, PlanCard, UsageCard, usePlan } from '@/features/billing/plan-summary'
import { AiMessagingCard } from '@/features/billing/ai-addon'
import { useUrlState } from '@/hooks/use-url-state'
import { formatDate, formatMoney, formatNumber } from '@/lib/format'
import type { MyPlan } from '@/services/billing'
import type { MyCredits } from '@/services/credits'

const TABS = ['overview', 'buy', 'history', 'plan'] as const

/** The next money the plan asks for: an unpaid invoice first, then the first payment after a trial, then the renewal. */
function nextPayment(p: MyPlan): { value: string; hint: string; tone?: 'warning' } {
  const open = p.invoices.find((i) => i.status === 'OPEN')
  if (open) return { value: formatMoney(open.total - open.amount_paid), hint: `${open.number}, due ${formatDate(open.due_at)}`, tone: 'warning' }
  const s = p.subscription
  if (!s) return { value: 'None', hint: 'No active plan' }
  if (s.price <= 0) return { value: 'None', hint: 'Your plan has no charge' }
  if (s.status === 'TRIALING') return { value: formatMoney(s.intro_price ?? s.price), hint: `When the trial ends, ${formatDate(s.trial_ends_at)}` }
  if (s.status === 'ACTIVE' && s.current_period_end) return { value: formatMoney(s.price), hint: s.cancel_at_period_end ? `Plan ends ${formatDate(s.current_period_end)}` : `Renews ${formatDate(s.current_period_end)}` }
  return { value: 'None', hint: 'Nothing due' }
}

/** Plan, next payment and each balance: the figures the owner looks for first. */
function Figures({ plan: p, credits: c }: { plan: MyPlan; credits?: MyCredits }) {
  const s = p.subscription
  const next = nextPayment(p)
  const included = (code: string) => (code === 'SMS' ? c?.usage.sms?.unmetered : code === 'COURIER' ? c?.usage.bd_courier?.unmetered : false)
  return (
    <StatGroup>
      <StatCard label="Plan" value={s ? s.plan.name : 'None'} hint={s ? `${formatMoney(s.price)} a ${s.billing_interval === 'YEAR' ? 'year' : 'month'}` : 'No active plan'} />
      <StatCard label="Next payment" value={next.value} hint={next.hint} tone={next.tone} />
      {(c?.balances ?? []).map((b) => (
        <StatCard key={b.code} label={b.code === 'BALANCE' ? 'Account balance' : b.name}
          value={included(b.code) ? 'Included' : b.code === 'BALANCE' ? formatMoney(b.available / 100) : formatNumber(b.available)}
          hint={included(b.code) ? 'Your plan covers it' : b.code === 'BALANCE' ? 'For order fees' : b.unit ? `${b.unit}s left` : undefined} />
      ))}
    </StatGroup>
  )
}

export default function PlanBillingPage() {
  // Set by the gateway return (billing function): success, failed, cancelled, review or unknown.
  const [state, update] = useUrlState({ payment: '', invoice: '', tab: 'overview' })
  const plan = usePlan()
  const credits = useMyCredits()
  const tab = (TABS as readonly string[]).includes(state.tab) ? state.tab : 'overview'
  // Older links (Fraud settings → Buy check credits) point at #credits.
  const fromHash = useRef(false)
  useEffect(() => {
    if (fromHash.current || window.location.hash !== '#credits') return
    fromHash.current = true
    update({ tab: 'buy' })
  }, [update])
  return (
    <div className="space-y-6">
      <PageHeader title="Billing & Payments" description="Your plan, credits and balance, buying more, and every payment you made." />
      {state.payment && <PaymentResultBanner outcome={state.payment} invoiceId={state.invoice} onDismiss={() => update({ payment: '', invoice: '' })} />}
      {plan.error ? <ErrorState error={plan.error} onRetry={() => plan.refetch()} /> : !plan.data ? <LoadingState /> : (
        <>
          <AccessNotice plan={plan.data} />
          <Figures plan={plan.data} credits={credits.data} />
          <Tabs value={tab} onValueChange={(v) => update({ tab: v })} className="gap-5">
            <TabsList className="max-w-full flex-nowrap overflow-x-auto">
              <TabsTrigger value="overview" className="flex-none">Overview</TabsTrigger>
              <TabsTrigger value="buy" className="flex-none">Buy credits</TabsTrigger>
              <TabsTrigger value="history" className="flex-none">History</TabsTrigger>
              <TabsTrigger value="plan" className="flex-none">Plan & features</TabsTrigger>
            </TabsList>
            <TabsContent value="overview" className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <PlanCard plan={plan.data} />
                <UsageCard plan={plan.data} />
              </div>
              <AiMessagingCard />
              <CreditBalances />
              <CreditPolicy />
            </TabsContent>
            <TabsContent value="buy" className="space-y-4">
              <BuySection />
              <CreditPolicy />
            </TabsContent>
            <TabsContent value="history" className="space-y-4">
              <InvoicesCard plan={plan.data} />
              <PaymentHistory />
              <CreditActivity />
            </TabsContent>
            <TabsContent value="plan" className="space-y-4">
              <FeaturesCard plan={plan.data} />
              <DataDeletionCard />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  )
}
