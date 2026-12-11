import { useQuery } from '@tanstack/react-query'
import { ShoppingBag } from 'lucide-react'
import { Link } from 'react-router'
import { type Column, DataTable } from '@/components/common/data-table'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { Pagination } from '@/components/common/pagination'
import { SearchInput } from '@/components/common/search-input'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { chatLink, Choice, PageHead, rate, Waiting } from '@/features/ai-messaging/parts'
import { PlatformIcon } from '@/features/inbox/ui'
import { useUrlState } from '@/hooks/use-url-state'
import { rangeFor } from '@/lib/dates'
import { formatDateTime, formatMoney, formatNumber } from '@/lib/format'
import { ORDER_STATUS } from '@/lib/status'
import { aiOrders, bounds, type ChatOrder } from '@/services/ai-messaging'

const SIZE = 50
const statusOf = (s: string) => (ORDER_STATUS as Record<string, { label: string; variant: Parameters<typeof Badge>[0]['variant'] }>)[s]

/** AI Messaging → Orders: the orders made in chats, by the AI sales agent or by your team from a chat. */
export default function AiOrdersPage() {
  const initial = rangeFor('30d')
  const [s, update] = useUrlState({ from: initial.from, to: initial.to, by: '', status: '', q: '', page: '1' })
  const range = { from: s.from, to: s.to }
  const page = Math.max(1, Number(s.page) || 1)
  const filter = { ...bounds(range), made_by: s.by, status: s.status, q: s.q, limit: SIZE, offset: (page - 1) * SIZE }
  const q = useQuery({ queryKey: ['ai-orders', filter], queryFn: () => aiOrders(filter), placeholderData: (p) => p })
  const d = q.data

  const columns: Column<ChatOrder>[] = [
    { key: 'order', header: 'Order', primary: true, cell: (r) => (
      <div className="min-w-0">
        <p className="font-mono font-medium tabular-nums">{r.number ?? 'Web order'}</p>
        <p className="text-xs text-muted-foreground">{formatDateTime(r.created_at)}</p>
      </div>
    ) },
    { key: 'customer', header: 'Customer', cell: (r) => (
      <div className="flex min-w-0 items-center gap-2">
        <PlatformIcon platform={r.platform} className="shrink-0" size={16} />
        <div className="min-w-0"><p className="truncate">{r.customer_name ?? 'Customer'}</p><p className="truncate font-mono text-xs text-muted-foreground">{r.customer_phone ?? ''}{r.shipping_district ? ` · ${r.shipping_district}` : ''}</p></div>
      </div>
    ) },
    { key: 'products', header: 'Products', hideOnMobile: true, cell: (r) => <p className="max-w-72 truncate text-sm">{r.products ?? '—'}{r.items > 1 ? <span className="text-muted-foreground"> · {formatNumber(r.items)} items</span> : null}</p> },
    { key: 'by', header: 'Taken by', cell: (r) => <Badge variant={r.made_by === 'AI' ? 'violet' : 'info'}>{r.made_by === 'AI' ? 'AI agent' : 'Team'}</Badge> },
    { key: 'status', header: 'Status', cell: (r) => { const m = statusOf(r.status); return <Badge variant={m?.variant ?? 'outline'}>{m?.label ?? r.status}</Badge> } },
    { key: 'total', header: 'Total', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatMoney(r.total_amount)}</span> },
    { key: 'chat', header: '', align: 'right', hideOnMobile: true, cell: (r) => <Button asChild size="sm" variant="ghost" onClick={(e) => e.stopPropagation()}><Link to={chatLink(r.conversation_id)}>Open chat</Link></Button> },
  ]
  const filtered = !!(s.by || s.status || s.q)

  return (
    <div className="space-y-4">
      <PageHead icon={<ShoppingBag />} title="Orders" description="Orders made in chats. The AI's orders go to Web Orders (or approved, by your setting) like any other order.">
        <DateRangeFilter value={range} onChange={(r) => update({ from: r.from, to: r.to })} align="end" />
      </PageHead>
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<ShoppingBag />} /> : (
        <>
          <StatGroup>
            <StatCard label="Chat orders" value={formatNumber(d.totals.orders)} hint={formatMoney(d.totals.value)} />
            <StatCard label="Taken by the AI" value={formatNumber(d.totals.by_ai)} hint={`${rate(d.totals.by_ai, d.totals.orders, 0)} of chat orders`} />
            <StatCard label="Taken by your team" value={formatNumber(d.totals.by_team)} />
            <StatCard label="Delivered" value={formatNumber(d.totals.delivered)} hint={rate(d.totals.delivered, d.totals.orders, 0)} />
            <StatCard label="Cancelled" value={formatNumber(d.totals.cancelled)} hint="not in the totals" />
          </StatGroup>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={s.q} onChange={(v) => update({ q: v })} placeholder="Order number, name or mobile" />
            <Choice label="Taken by" value={s.by} onChange={(v) => update({ by: v })} options={[['AI', 'AI agent'], ['TEAM', 'Team']]} />
            <Choice label="Status" value={s.status} onChange={(v) => update({ status: v })}
              options={Object.entries(d.statuses).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, `${statusOf(k)?.label ?? k} (${formatNumber(n)})`])} />
            {filtered && <Button variant="ghost" size="sm" onClick={() => update({ by: '', status: '', q: '' })}>Clear</Button>}
          </div>
          <DataTable columns={columns} rows={d.rows} rowKey={(r) => r.id} rowHref={(r) => `/admin/orders/${r.id}`}
            empty={<EmptyState icon={<ShoppingBag />} title={filtered ? 'No order matches' : 'No order was made in a chat in this period'} />}
            footer={d.count > SIZE ? <Pagination page={page} pageSize={SIZE} total={d.count} onPage={(p) => update({ page: String(p) }, { resetPage: false })} /> : undefined} />
        </>
      )}
    </div>
  )
}
