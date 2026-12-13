import { useQuery } from '@tanstack/react-query'
import { Check, ChevronRight, Clock, FileSpreadsheet, RefreshCw, TriangleAlert } from 'lucide-react'
import { Fragment, useState } from 'react'
import { Link } from 'react-router'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { PageHeader } from '@/components/common/page-header'
import { FinanceTabs } from '@/features/finance/finance-tabs'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState, ErrorState, Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/auth-context'
import { CourierDot, owedTitle, useWalletOverview, useWalletRefresh } from '@/features/finance/cod-wallet'
import { useDateRange } from '@/hooks/use-date-range'
import { formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'
import { listWalletPayouts, type WalletCourier, type WalletPayout, type WalletPayoutLine, walletPayoutLines } from '@/services/cod-wallet'

// Finance → COD wallet: the cash the couriers collected, what they still owe and every payout, each checked
// parcel by parcel against the orders. Steadfast's and Pathao's payouts become courier invoices by themselves;
// couriers without a payments API (RedX, Carrybee, any courier added by hand) pay by the statement uploaded
// under Courier invoices, which is listed here as their payout.

const money = (v: unknown) => formatMoney(Number(v ?? 0)).replace(/\.00$/, '')
const day = (v: string | null | undefined) => v ? new Date(v.length === 10 ? `${v}T00:00:00` : v).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '—'
const UPDATES: Record<string, string> = {
  API: 'Balance and payments read from the courier every 30 minutes',
  WEBHOOK: 'The courier\'s "paid" message, the moment it comes',
  STATEMENT: 'The statement you upload (no payments API)',
}
const updates = (c: WalletCourier) => c.provider === 'pathao' && c.updates === 'API'
  ? 'Invoices and unpaid parcels read from Pathao\'s merchant panel every 30 minutes'
  : UPDATES[c.updates]

export default function CodWalletPage() {
  const { can } = useAuth()
  const [range, setRange] = useDateRange('30d')
  const wallet = useWalletOverview()
  const refresh = useWalletRefresh()
  const payouts = useQuery({ queryKey: ['cod-wallet', 'payouts', range.from, range.to], queryFn: () => listWalletPayouts(range.from, range.to) })
  const w = wallet.data
  const p = payouts.data
  return (
    <div className="space-y-4">
      <PageHeader title="COD wallet" description="The cash your couriers collected for you, what they still owe, and every payout they made."
        actions={<>
          <DateRangeFilter value={range} onChange={setRange} align="end" />
          <Button variant="outline" onClick={refresh.run} disabled={refresh.busy}><RefreshCw className={cn(refresh.busy && 'animate-spin')} /> Refresh</Button>
        </>} />
      <FinanceTabs />

      {wallet.error ? <ErrorState error={wallet.error} onRetry={() => wallet.refetch()} /> : (
        <StatGroup>
          <StatCard label="Couriers owe you" value={w ? money(w.owed) : '…'} hint="Delivered, not paid yet" />
          <StatCard label="On the way" value={w ? money(w.on_the_way.amount) : '…'} hint={w ? `${w.on_the_way.count} parcels with couriers` : undefined} />
          <StatCard label="Paid to you" value={p ? money(p.paid_total) : '…'} hint={p ? `${p.paid_count} payout${p.paid_count === 1 ? '' : 's'} in these dates` : undefined} />
          <StatCard label="Courier fees" value={p ? money(p.fees) : '…'}
            hint={p && Number(p.collected) > 0 ? `${(100 * Number(p.fees) / Number(p.collected)).toFixed(1)}% of cash collected` : 'In these dates'} />
        </StatGroup>
      )}

      {w && w.couriers.length > 0 && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b text-left [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium [&>th]:whitespace-nowrap">
                <th>Courier</th><th className="text-right">Owe you</th><th className="text-right">On the way</th><th>Next payout</th><th>Last payout</th><th>How it updates</th>
              </tr>
            </thead>
            <tbody className="[&>tr+tr]:border-t">
              {w.couriers.map((c) => (
                <tr key={c.id} className="[&>td]:px-3 [&>td]:py-2.5 [&>td]:whitespace-nowrap">
                  <td><span className="flex items-center gap-2 font-medium"><CourierDot provider={c.provider} name={c.name} />{c.name}</span></td>
                  <td className="text-right font-medium tabular-nums" title={owedTitle(c)}>{money(c.owed)}</td>
                  <td className="text-right tabular-nums">{money(c.on_the_way)}</td>
                  <td className="tabular-nums">{c.next_payout
                    ? c.next_payout.status === 'READY' ? `${money(c.next_payout.amount)} · ${day(c.next_payout.at)}${c.next_payout.method ? ` · ${c.next_payout.method}` : ''}` : `${money(c.next_payout.amount)} · expected`
                    : '—'}</td>
                  <td className="tabular-nums">{c.last_payout ? `${money(c.last_payout.amount)} · ${day(c.last_payout.paid_at)}` : '—'}</td>
                  <td className="min-w-[16rem] !whitespace-normal text-muted-foreground">
                    {updates(c)}
                    {c.updates === 'STATEMENT' && can('couriers.manage') && <> · <Link to="/admin/courier-invoices" className="font-medium text-brand hover:underline">Upload statement</Link></>}
                    {c.sync_error && <p className="mt-0.5 flex max-w-[28rem] items-center gap-1 whitespace-normal text-xs text-amber-800"><TriangleAlert className="size-3 shrink-0" />Could not read it last time: {c.sync_error}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {w && <ToCheck couriers={w.couriers} />}

      <div className="overflow-hidden rounded-xl border">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-3">
          <h2 className="font-medium">Transactions</h2>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted-foreground">Each payout is checked parcel by parcel against your orders. RedX, Carrybee and other couriers: their uploaded statements.</p>
            {can('couriers.manage') && <Button size="sm" variant="outline" asChild><Link to="/admin/courier-invoices"><FileSpreadsheet /> Upload statement</Link></Button>}
          </div>
        </div>
        {payouts.isLoading ? <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Spinner /> Loading payouts…</div>
          : payouts.error ? <ErrorState error={payouts.error} onRetry={() => payouts.refetch()} />
            : !p?.payouts.length ? (
              <EmptyState title="No payouts in these dates"
                description="Steadfast's payments and Pathao's invoices are read every 30 minutes (or press Refresh). Other couriers: upload their statement under Courier invoices." />
            ) : <PayoutTable rows={p.payouts} canOpenInvoice={can('couriers.view')} />}
      </div>
    </div>
  )
}

/**
 * Parcels marked delivered here, not paid, and on none of the courier's own lists of what it owes (its unpaid
 * invoices, payments in review, finished parcels): marked delivered by hand, or the courier has not confirmed it.
 */
function ToCheck({ couriers }: { couriers: WalletCourier[] }) {
  const rows = couriers.flatMap((c) => (c.to_check ?? []).map((p) => ({ ...p, courier: c })))
  if (!rows.length) return null
  return (
    <div className="overflow-hidden rounded-xl border border-amber-200">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-amber-200 bg-amber-50/60 px-3.5 py-3">
        <h2 className="flex items-center gap-1.5 font-medium"><TriangleAlert className="size-4 text-amber-700" />Check these parcels</h2>
        <p className="text-xs text-muted-foreground">Delivered in Fullfilio, but not on {rows[0].courier.name}'s list of parcels it owes you for. Not counted in what it owes. Look them up in the courier's panel.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b text-left [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium [&>th]:whitespace-nowrap">
              <th>Order</th><th>Courier</th><th>Consignment</th><th>Delivered</th><th className="text-right">Cash</th><th>Why</th>
            </tr>
          </thead>
          <tbody className="[&>tr+tr]:border-t">
            {rows.map((p) => (
              <tr key={`${p.courier.id}-${p.order_id}`} className="[&>td]:px-3 [&>td]:py-2 [&>td]:whitespace-nowrap">
                <td><Link to={`/admin/orders/${p.order_id}`} className="font-medium text-brand hover:underline">{p.order_number}</Link></td>
                <td><span className="flex items-center gap-2"><CourierDot provider={p.courier.provider} name={p.courier.name} />{p.courier.name}</span></td>
                <td className="font-mono text-xs">{p.consignment ?? '—'}</td>
                <td>{day(p.delivered_at)}</td>
                <td className="text-right tabular-nums">{money(p.cash)}</td>
                <td className="text-muted-foreground">{p.by_hand ? 'Marked delivered by hand; the courier never said so' : 'The courier said delivered, but has not listed it for payment'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function CheckBadge({ r }: { r: WalletPayout }) {
  if (r.error && r.waiting) return <span title={r.error}><Badge tone="warn"><TriangleAlert className="size-3" />Could not check</Badge></span>
  if (r.waiting && !r.checked) return <Badge tone="muted"><Clock className="size-3" />Parcels arriving</Badge>
  if (r.status === 'READY' && r.checked && r.mismatched + r.unmatched === 0 && Math.abs(r.difference) < 1) return <Badge tone="brand">Ready, not paid yet</Badge>
  if (!r.checked) return <Badge tone="muted">{r.status === 'READY' ? 'Ready · parcels not listed' : 'Parcels not listed'}</Badge>
  const off = r.mismatched + r.unmatched
  // A worked-out payout (Pathao states no amount) is judged by its parcels: its total is theirs, give or take
  // the courier rounding each one; a parcel already on an earlier payout counts nothing here.
  const gap = r.stated && Math.abs(r.difference) >= 1
  if (off === 0 && !gap) return <Badge tone="ok"><Check className="size-3" />Matches</Badge>
  const parts = [gap ? `${money(Math.abs(r.difference))} ${r.difference < 0 ? 'less' : 'more'}` : null, off ? `${off} parcel${off === 1 ? '' : 's'}` : null]
  return <Badge tone="warn"><TriangleAlert className="size-3" />{parts.filter(Boolean).join(' · ')}</Badge>
}

function Badge({ tone, children }: { tone: 'ok' | 'warn' | 'brand' | 'muted'; children: React.ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap', {
      ok: 'bg-emerald-50 text-emerald-700',
      warn: 'bg-amber-50 text-amber-800',
      brand: 'bg-brand-soft text-brand',
      muted: 'bg-muted text-muted-foreground',
    }[tone])}>{children}</span>
  )
}

function PayoutTable({ rows, canOpenInvoice }: { rows: WalletPayout[]; canOpenInvoice: boolean }) {
  const [open, setOpen] = useState<string | null>(() => rows.find((r) => r.checked && (r.mismatched + r.unmatched > 0 || (r.stated && Math.abs(r.difference) >= 1)))?.id ?? null)
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b text-left [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium [&>th]:whitespace-nowrap">
            <th className="w-6" /><th>Date</th><th>Courier</th><th>Payout</th><th className="text-right">Parcels</th><th className="text-right">Cash collected</th>
            <th className="text-right">Fees</th><th className="text-right">Paid to you</th><th>Method</th><th>Check</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Fragment key={r.id}>
              <tr className={cn('cursor-pointer border-t hover:bg-muted/40 [&>td]:px-3 [&>td]:py-2.5 [&>td]:whitespace-nowrap', open === r.id && 'bg-muted/40')}
                onClick={() => setOpen(open === r.id ? null : r.id)}>
                <td className="text-muted-foreground"><ChevronRight className={cn('size-4 transition-transform duration-300 ease-out motion-reduce:transition-none', open === r.id && 'rotate-90')} /></td>
                <td className="tabular-nums">{day(r.day)}</td>
                <td><span className="flex items-center gap-2 font-medium"><CourierDot provider={r.provider} name={r.courier} />{r.courier}</span></td>
                <td className="font-mono text-xs">
                  {r.external_id}
                  {r.kind === 'STATEMENT' && <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground" title="Uploaded under Courier invoices">Statement</span>}
                </td>
                <td className="text-right tabular-nums">{r.parcels || '—'}</td>
                <td className="text-right tabular-nums">{r.checked ? money(r.cod_collected) : '—'}</td>
                <td className="text-right text-muted-foreground tabular-nums">{r.checked ? `−${money(r.fees)}` : '—'}</td>
                <td className="text-right font-medium tabular-nums" title={r.stated ? undefined : 'Worked out from the parcels: the courier does not send the amount'}>{money(r.amount)}</td>
                <td>{r.method ?? '—'}</td>
                <td><CheckBadge r={r} /></td>
              </tr>
              {open === r.id && (
                <tr className="expand-in bg-muted/40"><td colSpan={10} className="px-3 pb-3"><PayoutLines payout={r} canOpenInvoice={canOpenInvoice} /></td></tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function PayoutLines({ payout, canOpenInvoice }: { payout: WalletPayout; canOpenInvoice: boolean }) {
  const lines = useQuery({ queryKey: ['cod-wallet', 'lines', payout.id], queryFn: () => walletPayoutLines(payout.id) })
  if (lines.isLoading) return <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Spinner /> Loading parcels…</div>
  if (lines.error) return <ErrorState error={lines.error} onRetry={() => lines.refetch()} />
  const rows = lines.data ?? []
  if (!rows.length) return <p className="p-3 text-sm text-muted-foreground">{payout.provider === 'steadfast' ? 'Steadfast did not list the parcels of this payment.' : 'No parcels recorded for this payout.'}{payout.error ? ` ${payout.error}` : ''}</p>
  // On a worked-out payout a parcel already on an earlier one is expected (its return), not a problem.
  const fine = (l: WalletPayoutLine) => l.match_status === 'MATCHED' || (l.match_status === 'DUPLICATE' && !payout.stated)
  const off = rows.filter((l) => !fine(l))
  const shown = off.length ? [...off, ...rows.filter(fine).slice(0, 3)] : rows.slice(0, 8)
  const hidden = rows.length - shown.length
  return (
    <div className="overflow-x-auto rounded-lg border bg-background">
      <table className="w-full text-xs">
        <thead className="text-muted-foreground">
          <tr className="border-b text-left [&>th]:px-2.5 [&>th]:py-1.5 [&>th]:font-medium [&>th]:whitespace-nowrap">
            <th>Order</th><th>Consignment</th><th>Courier status</th><th className="text-right">Cash</th><th className="text-right">Fee</th><th className="text-right">Paid</th><th>Check</th>
          </tr>
        </thead>
        <tbody className="[&>tr+tr]:border-t">
          {shown.map((l, i) => (
            <tr key={`${l.consignment_id}-${i}`} className="[&>td]:px-2.5 [&>td]:py-1.5 [&>td]:whitespace-nowrap">
              <td>{l.order_id ? <Link to={`/admin/orders/${l.order_id}`} className="font-medium hover:underline">{l.order_number}</Link> : (l.order_number ?? '—')}</td>
              <td className="font-mono">{l.consignment_id ?? '—'}</td>
              <td>{l.courier_status ?? '—'}</td>
              <td className="text-right tabular-nums">{l.cod_collected === null ? '—' : money(l.cod_collected)}</td>
              <td className="text-right tabular-nums">{l.fee === null ? '—' : money(l.fee)}</td>
              <td className="text-right tabular-nums">{l.payout === null ? '—' : money(l.payout)}</td>
              <td>{l.match_status === 'MATCHED' ? <Badge tone="ok">Matches</Badge>
                : l.match_status === 'WAITING' ? <Badge tone="muted">Not checked yet</Badge>
                : l.match_status === 'DUPLICATE' && !payout.stated ? <Badge tone="muted">{l.issues[0]?.replace('Already billed on statement', 'Cash on payout') ?? 'On an earlier payout'}</Badge>
                  : <Badge tone="warn">{l.issues[0] ?? (l.match_status === 'UNMATCHED' ? 'Not one of your parcels' : 'Already paid on another statement')}</Badge>}</td>
            </tr>
          ))}
          {(hidden > 0 || (canOpenInvoice && rows[0]?.invoice_id)) && (
            <tr><td colSpan={7} className="px-2.5 py-1.5 text-muted-foreground">
              {hidden > 0 ? `+ ${hidden} more parcel${hidden === 1 ? '' : 's'}${off.length ? ', all matching' : ''}` : ''}
              {hidden > 0 && canOpenInvoice && rows[0]?.invoice_id ? ' · ' : ''}
              {canOpenInvoice && rows[0]?.invoice_id && <Link to={`/admin/courier-invoices?statement=${rows[0].invoice_id}`} className="font-medium text-brand hover:underline">Open as courier invoice</Link>}
            </td></tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
