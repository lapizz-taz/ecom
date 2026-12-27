import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { BrandLogoFor } from '@/components/brand/brand-logo'
import { FormDialog } from '@/components/common/form-dialog'
import { ErrorState, LoadingState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { formatDate, formatDateTime, formatMoney, formatNumber } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { type CreditPackage, formatCredits, isMoneyCredit, LEDGER_KIND, myCredits, payInvoice, type PlatformGateway, startRecharge } from '@/services/credits'

export const GATEWAY_NAME: Record<PlatformGateway, string> = { bkash: 'bKash', paystation: 'PayStation (card, mobile banking)', sslcommerz: 'SSLCommerz (card, mobile and internet banking)' }
export const GATEWAY_SHORT: Record<PlatformGateway, string> = { bkash: 'bKash', paystation: 'PayStation', sslcommerz: 'SSLCommerz' }
const PLATFORM_GATEWAYS: PlatformGateway[] = ['bkash', 'paystation', 'sslcommerz']

export function useMyCredits() {
  return useQuery({ queryKey: ['my-credits'], queryFn: myCredits, staleTime: 30_000 })
}

/** Choose how to pay, then go to the gateway. Nothing is credited until the gateway confirms the payment. */
export function PayDialog({ title, amount, gateways, start, onClose }: {
  title: string
  amount: number
  gateways: PlatformGateway[]
  start: (gateway: PlatformGateway) => Promise<void>
  onClose: () => void
}) {
  const [gateway, setGateway] = useState<PlatformGateway | undefined>(gateways[0])
  const pay = useMutation({ mutationFn: () => start(gateway!), onError: (e) => toast.error((e as Error).message) })
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={title} submitLabel={`Pay ${formatMoney(amount)}`} busy={pay.isPending} disabled={!gateway} onSubmit={() => pay.mutate()}
      description="You are sent to the payment page. When the payment is confirmed you come back here and it is applied automatically.">
      <RadioGroup value={gateway ?? ''} onValueChange={(v) => setGateway(v as PlatformGateway)} className="gap-2">
        {/* Every way to pay; one the platform has not connected yet is shown, not selectable. */}
        {PLATFORM_GATEWAYS.map((g) => {
          const on = gateways.includes(g)
          return (
            <label key={g} className={cn('flex items-center gap-2 rounded-md border px-3 py-2 text-sm', on ? 'cursor-pointer' : 'opacity-50')}>
              <RadioGroupItem value={g} disabled={!on} /> <BrandLogoFor value={g} size={24} /> {GATEWAY_NAME[g]}
              {!on && <span className="ml-auto text-xs text-muted-foreground">Not available yet</span>}
            </label>
          )
        })}
      </RadioGroup>
    </FormDialog>
  )
}

/** What each balance holds now and how it is used: order fees, SMS and courier checks, free use left, what expires. */
export function CreditBalances() {
  const data = useMyCredits()
  if (data.error) return <ErrorState error={data.error} onRetry={() => data.refetch()} />
  if (!data.data) return <LoadingState shape="cards" />
  const d = data.data
  const usage = { SMS: d.usage.sms, COURIER: d.usage.bd_courier }
  if (d.balances.length === 0) return null
  return (
    <Card>
      <CardHeader className="pb-1"><CardTitle className="text-sm font-normal text-muted-foreground">Balances and credits</CardTitle></CardHeader>
      <CardContent className="divide-y">
        {d.balances.map((b) => {
          const u = usage[b.code as 'SMS' | 'COURIER']
          return (
            <div key={b.code} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-6">
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium">{b.name}</p>
                <p className="text-xs text-muted-foreground">{isMoneyCredit(b.code) ? 'Pays the fee for each order you approve.' : b.description}</p>
                {isMoneyCredit(b.code) && d.order_fee && (
                  !d.order_fee.enabled ? <p className="text-muted-foreground">No order fee is charged at the moment.</p>
                    : d.order_fee.exempt || d.order_fee.unmetered ? <p>Your store is not charged for approved orders.</p> : (
                      <>
                        <p>{formatMoney(d.order_fee.fee)} per approved order{d.order_fee.orders_left != null && <span className="text-muted-foreground"> · enough for {formatNumber(d.order_fee.orders_left)} more</span>}</p>
                        {d.order_fee.free_per_month > 0 && <p className="text-muted-foreground">{formatNumber(Math.max(d.order_fee.free_per_month - d.order_fee.free_used, 0))} free approvals left this month</p>}
                        <p className="text-muted-foreground">This month: {formatNumber(d.order_fee.month.charged)} charged ({formatMoney(d.order_fee.month.amount_tk)}){d.order_fee.month.unpaid > 0 && `, ${formatNumber(d.order_fee.month.unpaid)} unpaid`}</p>
                        {d.order_fee.low_balance && (
                          <p className="text-amber-700 dark:text-amber-400">{d.order_fee.on_empty === 'BLOCK' ? 'Low balance: when it runs out, orders cannot be approved until you recharge.' : 'Low balance: recharge to keep approvals paid.'}</p>
                        )}
                      </>
                    )
                )}
                {u && !u.unmetered && (
                  <p>
                    {u.free.eligible ? `${formatNumber(u.free.remaining)} free ${b.unit}s left${u.free.period === 'MONTH' ? ' this month' : ''}` : 'No free allowance on your current plan or status'}
                    {u.monthly_cap != null && <span className="text-muted-foreground"> · {formatNumber(u.month_used)} of {formatNumber(u.monthly_cap)} used this month</span>}
                  </p>
                )}
                {b.expiring.map((x, i) => <p key={i} className="text-xs text-amber-700 dark:text-amber-400">{formatNumber(x.amount)} expire on {formatDate(x.expires_at)}</p>)}
              </div>
              <p className="shrink-0 text-base font-medium tabular-nums sm:text-right">{u?.unmetered ? 'Included in your plan' : formatCredits(b.code, b.available)}</p>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}

/** How SMS and courier checks are charged. */
export function CreditPolicy() {
  const data = useMyCredits()
  if (!data.data) return null
  const d = data.data
  return (
    <p className="max-w-4xl text-xs leading-relaxed text-muted-foreground">
      SMS: charged when the provider accepts a message; rejected messages are refunded{d.sms_policy.refund_undelivered ? ', and so are messages reported undelivered' : ''}; retries are never charged twice; without credits, messages wait up to {d.sms_policy.hold_hours} hours.
      Courier checks: one lookup is one check; checking the same number again soon after reuses the result; failed lookups are not counted.
    </p>
  )
}

/** Packages of one kind of credit, each with Buy. */
export function CreditPackages({ type }: { type: CreditPackage['credit_type'] }) {
  const data = useMyCredits()
  const [buying, setBuying] = useState<CreditPackage | null>(null)
  if (!data.data) return null
  const d = data.data
  const packages = d.packages.filter((k) => k.credit_type === type)
  if (packages.length === 0) return null
  const canBuy = d.can_pay && d.gateways.length > 0
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">Or a package</p>
      <div className="grid gap-2">
        {packages.map((k) => (
          <div key={k.id} className="flex items-center justify-between gap-2 rounded-[10px] border px-3 py-2 text-sm">
            <span className="min-w-0"><span className="font-medium">{k.name}</span><span className="block text-xs text-muted-foreground tabular-nums">{formatCredits(k.credit_type, k.credits)}{k.bonus_credits > 0 && ` + ${formatCredits(k.credit_type, k.bonus_credits)} bonus`} · {formatMoney(k.price)}</span></span>
            <Button size="sm" variant="outline" disabled={!canBuy} onClick={() => setBuying(k)}>Buy</Button>
          </div>
        ))}
      </div>
      {buying && (
        <PayDialog title={`Buy ${buying.name}`} amount={buying.price} gateways={d.gateways} onClose={() => setBuying(null)}
          start={async (gateway) => {
            const invoice = await startRecharge(buying.id)
            await payInvoice(invoice.id, gateway)
          }} />
      )}
    </div>
  )
}

/** Recharges paid or started, and every change to a balance. */
export function CreditActivity() {
  const data = useMyCredits()
  if (data.error) return <ErrorState error={data.error} onRetry={() => data.refetch()} />
  if (!data.data) return <LoadingState shape="table" />
  const d = data.data
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm font-normal text-muted-foreground">Recharges</CardTitle></CardHeader>
        <CardContent>
          {d.recharges.length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
          {d.recharges.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 border-b py-2 text-sm last:border-0">
              <span className="min-w-0">{r.lines.map((l) => l.label).join(', ')} <span className="text-xs text-muted-foreground">· <span className="font-mono">{r.number}</span> · {formatDateTime(r.created_at)}</span></span>
              <span className="flex shrink-0 items-center gap-2"><span className="tabular-nums">{formatMoney(r.total)}</span><Badge variant={r.status === 'PAID' ? 'success' : 'neutral'}>{r.status === 'PAID' ? 'paid' : 'not paid'}</Badge></span>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm font-normal text-muted-foreground">Credit history</CardTitle></CardHeader>
        <CardContent className="max-h-96 overflow-y-auto">
          {d.ledger.length === 0 && <p className="text-sm text-muted-foreground">No credit changes yet.</p>}
          {d.ledger.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-2 border-b py-2 text-sm last:border-0">
              <span className="min-w-0 truncate"><Badge variant={LEDGER_KIND[e.kind].variant}>{LEDGER_KIND[e.kind].label}</Badge> <span className="text-xs text-muted-foreground">{e.credit_type.toLowerCase()} · {e.reason} · {formatDateTime(e.created_at)}</span></span>
              <span className={cn('shrink-0 tabular-nums', e.amount > 0 && 'text-emerald-700 dark:text-emerald-400')}>{e.amount > 0 ? '+' : ''}{formatCredits(e.credit_type, e.amount)} → {formatCredits(e.credit_type, e.balance_after)}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
