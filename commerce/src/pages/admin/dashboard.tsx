import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDown, ArrowRight, ArrowUp, ChevronRight, Eye, EyeOff, GripVertical, LayoutGrid,
  PackagePlus, Plug, RefreshCw, RotateCcw, Truck, UserPlus, X,
} from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { Money } from '@/components/common/money'
import { PageHeader } from '@/components/common/page-header'
import { percentChange } from '@/components/common/stat-card'
import { StatusBadge } from '@/components/common/status-badge'
import { CardsSkeleton, ErrorState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useAuth } from '@/features/auth/auth-context'
import { useDashboardLayout } from '@/features/dashboard/use-dashboard-layout'
import { EstimatedProfitDialog } from '@/features/finance/estimated-profit'
import { DayCard, DayFigures, DayStrip, WorkLinks } from '@/features/hr/my-day'
import { MyChecklists } from '@/features/hr/requests'
import { OnlineStoreChoice } from '@/features/website/online-store-choice'
import { useStoreConfig } from '@/hooks/use-store-config'
import { BarsChart, ShareList, TrendChart } from '@/features/reports/charts'
import { useRealtimeInvalidate } from '@/hooks/use-realtime'
import { type DateRange, granularityFor, previousPeriod, rangeFor, RANGE_PRESETS } from '@/lib/dates'
import { formatMoney, formatNumber, formatPercent, timeAgo, toNumber } from '@/lib/format'
import { ORDER_STATUS, RISK_LEVEL } from '@/lib/status'
import { cn } from '@/lib/utils'
import { queueCounts, statusCounts } from '@/services/orders'
import { type CommandCenter, commandCenter, dashboardOverview, timeseries } from '@/services/reports'
import type { DashboardOverview, OrderStatus } from '@/types/domain'

interface Ctx {
  d: DashboardOverview
  c: CommandCenter | undefined
  series: Array<Record<string, unknown>> | undefined
  can: (p: string) => boolean
  /** Opens how the profit is made. */
  onProfit: () => void
}

interface Widget {
  id: string
  title: string
  span: 'full' | 'half' | 'third'
  permission?: string
  render: (ctx: Ctx) => ReactNode
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>

const WIDGETS: Widget[] = [
  { id: 'business', title: 'Business overview', span: 'full', render: (x) => <BusinessOverview {...x} /> },
  { id: 'couriers', title: 'Courier overview', span: 'full', permission: 'orders.view', render: (x) => <CourierOverview c={x.c} /> },
  {
    id: 'sales', title: 'Sales', span: 'half', permission: 'reports.view',
    render: ({ d, series }) => (
      <TrendChart data={series ?? []} xKey="bucket" format="money"
        series={d.finance ? [{ key: 'revenue', label: 'Revenue', slot: 1 }, { key: 'expenses', label: 'Expenses', slot: 2 }, { key: 'profit', label: 'Profit', slot: 3 }]
          : [{ key: 'gross_sales', label: 'Gross sales', slot: 1 }]} />
    ),
  },
  {
    id: 'orders-chart', title: 'Orders', span: 'half', permission: 'reports.view',
    render: ({ series }) => (
      <BarsChart data={series ?? []} xKey="bucket" dateAxis stacked series={[{ key: 'orders', label: 'Orders', slot: 1 }, { key: 'cancelled', label: 'Cancelled', slot: 2 }]} />
    ),
  },
  {
    id: 'status', title: 'Order status', span: 'third',
    render: ({ d }) => {
      const items = Object.entries(d.status_distribution).map(([k, v]) => ({ label: ORDER_STATUS[k as OrderStatus]?.label ?? k, value: v }))
        .sort((a, b) => b.value - a.value)
      const rest = items.slice(7).reduce((t, i) => t + i.value, 0)
      return <ShareList items={rest > 0 ? [...items.slice(0, 7), { label: 'Other', value: rest }] : items} />
    },
  },
  { id: 'marketing', title: 'Marketing performance', span: 'third', permission: 'marketing.view', render: ({ c }) => <MarketingWidget c={c} /> },
  {
    id: 'rates', title: 'Delivery & risk', span: 'third',
    render: ({ d }) => (
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        {[
          ['Cancellation', d.cancellation_rate, d.cancellation_rate > 15], ['Return', d.return_rate, false],
          ['Failed delivery', d.failed_delivery_rate, d.failed_delivery_rate > 10], ['Fraud rejected', d.fraud_rejection_rate, false],
          ['COD orders', d.cod_percentage, false], ['Advance orders', d.advance_percentage, false],
        ].map(([label, v, warn]) => (
          <div key={String(label)}>
            <dt className="text-xs text-muted-foreground">{String(label)}</dt>
            <dd className={cn('text-lg font-medium tabular-nums', warn ? 'text-amber-700 dark:text-amber-400' : undefined)}>{formatPercent(Number(v))}</dd>
          </div>
        ))}
      </dl>
    ),
  },
  { id: 'recent-orders', title: 'Recent orders', span: 'half', permission: 'orders.view', render: ({ c }) => <RecentOrders c={c} /> },
  { id: 'recent-customers', title: 'Recent customers', span: 'half', permission: 'customers.view', render: ({ c }) => <RecentCustomers c={c} /> },
  {
    id: 'top-products', title: 'Top products', span: 'half',
    render: ({ d }) => d.top_products.length === 0 ? <Empty>No sales in this period.</Empty> : (
      <ul className="divide-y text-sm">
        {d.top_products.map((p) => (
          <li key={p.product_id} className="flex justify-between gap-3 py-2">
            <Link to={`/admin/products/${p.product_id}`} className="truncate hover:underline">{p.product_name}</Link>
            <span className="shrink-0 text-muted-foreground tabular-nums">{formatNumber(p.quantity)} sold · <Money value={p.revenue} /></span>
          </li>
        ))}
      </ul>
    ),
  },
  {
    id: 'low-stock', title: 'Low stock', span: 'half', permission: 'inventory.view',
    render: ({ d }) => d.low_stock.length === 0 ? <Empty>All products are well stocked.</Empty> : (
      <ul className="divide-y text-sm">
        {d.low_stock.map((s) => (
          <li key={s.variant_id} className="flex justify-between gap-2 py-2">
            <Link to={`/admin/products/${s.product_id}`} className="truncate hover:underline">{s.product_name}{s.variant_title !== 'Default' ? ` · ${s.variant_title}` : ''}</Link>
            <Badge variant={s.available <= 0 ? 'danger' : 'warning'}>{s.available} left</Badge>
          </li>
        ))}
      </ul>
    ),
  },
  {
    id: 'top-customers', title: 'Top customers', span: 'half', permission: 'customers.view',
    render: ({ d }) => d.top_customers.length === 0 ? <Empty>No orders in this period.</Empty> : (
      <ul className="divide-y text-sm">
        {d.top_customers.map((c) => (
          <li key={c.customer_id} className="flex justify-between gap-3 py-2">
            <Link to={`/admin/customers/${c.customer_id}`} className="truncate hover:underline">{c.customer_name} <span className="text-muted-foreground">{c.customer_phone}</span></Link>
            <span className="shrink-0 text-muted-foreground tabular-nums">{c.orders} order{c.orders === 1 ? '' : 's'} · <Money value={c.total} /></span>
          </li>
        ))}
      </ul>
    ),
  },
]
const DEFAULT_ORDER = WIDGETS.map((w) => w.id)
const SPAN = { full: 'lg:col-span-6', half: 'lg:col-span-3', third: 'lg:col-span-2' }

/** The period in words for the page's subtitle: "today", "the last 7 days", "1 Dec – 6 Dec 2026". */
function rangeLabel(range: DateRange) {
  const preset = RANGE_PRESETS.find((p) => { const r = rangeFor(p.key); return r.from === range.from && r.to === range.to })
  if (preset) return preset.label.toLowerCase().replace(/^last (\d)/, 'the last $1')
  const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  return range.from === range.to ? day(range.from) : `${day(range.from)} – ${day(range.to)}`
}

/** "Good evening, Taz": the part of the day in Dhaka and the person's first name (14 Dec 2026, the owner's reference). */
export function greeting(name: string | null | undefined, now = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Dhaka' }).format(now)) % 24
  const part = hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const first = (name ?? '').includes('@') ? '' : (name ?? '').trim().split(/\s+/)[0] ?? ''
  return first ? `${part}, ${first}` : part
}

/**
 * Every role has a dashboard (6 Dec 2026): the business figures for whoever may see them (dashboard.view), and for everyone
 * else their day, where they check in, take a break and check out.
 */
export default function DashboardPage() {
  const { can } = useAuth()
  return can('dashboard.view') ? <BusinessDashboard /> : <StaffDashboard />
}

/**
 * The dashboard of staff without the business figures (a Moderator, the Call role): the time card to check in, take a break
 * and check out, today's hours, the pages they work on and their checklists.
 */
function StaffDashboard() {
  const { access } = useAuth()
  const { data: config } = useStoreConfig()
  return (
    <div className="space-y-6">
      <PageHeader title={config?.store.name ?? access?.merchant?.name ?? 'Dashboard'} description="Your day: check in, take a break and check out here" />
      <div className="grid items-start gap-4 lg:grid-cols-[400px_minmax(0,1fr)]">
        <DayCard />
        <div className="grid min-w-0 gap-4">
          <DayFigures />
          <WorkLinks />
        </div>
      </div>
      <MyChecklists />
    </div>
  )
}

function BusinessDashboard() {
  const { can, user, access } = useAuth()
  // Staff who see the figures (a manager, an admin) check in and out here too; the owner is never held.
  const showDay = Boolean(access && access.role !== 'OWNER' && !access.view_only && !access.support_session)
  const { data: config } = useStoreConfig()
  const [params, setParams] = useSearchParams()
  const [range, setRange] = useState<DateRange>(() => rangeFor('today'))
  const [editing, setEditing] = useState(false)
  const [profitOpen, setProfitOpen] = useState(false)
  const [dragging, setDragging] = useState<string | null>(null)
  const queryClient = useQueryClient()
  // Every number on the dashboard, including the order pipeline counts.
  const refreshing = useIsFetching({ predicate: (q) => q.queryKey[0] === 'dashboard' || (q.queryKey[0] === 'orders' && String(q.queryKey[1]).endsWith('-counts')) }) > 0
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    queryClient.invalidateQueries({ queryKey: ['orders', 'queue-counts'] }),
    queryClient.invalidateQueries({ queryKey: ['orders', 'status-counts'] }),
  ])
  const overview = useQuery({ queryKey: ['dashboard', range], queryFn: () => dashboardOverview(range.from, range.to) })
  const center = useQuery({ queryKey: ['dashboard', 'center', range], queryFn: () => commandCenter(range.from, range.to) })
  const prev = previousPeriod(range)
  const before = useQuery({ queryKey: ['dashboard', 'center', prev], queryFn: () => commandCenter(prev.from, prev.to), staleTime: 5 * 60_000 })
  const granularity = granularityFor(range)
  const series = useQuery({
    queryKey: ['dashboard', 'series', range, granularity],
    enabled: can('reports.view'),
    queryFn: () => timeseries(range.from, range.to, granularity),
  })
  useRealtimeInvalidate('finance_transactions', [['dashboard']], can('finance.view'))
  const { layout, move, toggle, reset } = useDashboardLayout(user?.id, DEFAULT_ORDER)

  const d = overview.data
  const widgets = layout.order
    .map((id) => WIDGETS.find((w) => w.id === id)!)
    .filter((w) => w && (!w.permission || can(w.permission)))

  return (
    <div className="space-y-6">
      <PageHeader title={greeting(access?.full_name)} description={`${config?.store.name ? `${config.store.name} · ` : ''}figures for ${rangeLabel(range)}`}
        actions={(
          // One row on phones too: the dates take the room the two buttons leave.
          <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
            <Button size="icon-sm" variant="outline" className="shrink-0" onClick={() => void refresh()} disabled={refreshing} aria-label="Refresh dashboard" title="Refresh">
              <RefreshCw className={cn(refreshing && 'animate-spin')} />
            </Button>
            <DateRangeFilter value={range} onChange={setRange} className="min-w-0 flex-1 sm:flex-none" />
            <Button size="sm" variant={editing ? 'default' : 'outline'} className="shrink-0" onClick={() => setEditing((e) => !e)}>
              <LayoutGrid /> {editing ? 'Done' : 'Customize'}
            </Button>
          </div>
        )} />

      {showDay && <DayStrip />}

      <OnlineStoreChoice />

      {params.get('welcome') === '1' && <WelcomeChecklist onClose={() => { params.delete('welcome'); setParams(params, { replace: true }) }} />}

      <KpiStrip c={center.data} prev={before.data} finance={can('finance.view')} onProfit={() => setProfitOpen(true)}
        series={series.data as Array<Record<string, unknown>> | undefined} />
      <EstimatedProfitDialog open={profitOpen} onOpenChange={setProfitOpen} estimate={center.data?.finance?.estimate} />

      {/* The parcel's way leads (the widest card); what is waiting and the team's help share the column beside it. */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        {can('orders.view') && <OrdersNow />}
        {/* The column is as tall as Orders now: Needs your attention takes the room the help card leaves, so both
            cards end level with Orders now and no gap is left under them. */}
        <div className="flex min-w-0 flex-col gap-4">
          {!editing && <NeedsAttention actions={d?.action_items} loading={!d && !overview.error} />}
          <Link to="/admin/help" aria-label="Get help from the Fullfilio team"
            className="group hidden shrink-0 items-center gap-3 rounded-xl border bg-card p-3 transition-[border-color,box-shadow] hover:border-foreground/15 hover:shadow-sm xl:flex">
            {/* The whole picture, small (it is square, so nothing is cut off). */}
            <img src="/media/support-team.webp" alt="" width={640} height={640} className="size-16 shrink-0 rounded-lg object-cover" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Our team, on your side</span>
              <span className="block text-xs text-muted-foreground">Real people help you set up, connect couriers and fix any issue</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>

      {overview.error ? <ErrorState error={overview.error} onRetry={() => overview.refetch()} /> : !d ? <CardsSkeleton count={8} /> : (
        <>
          {editing && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed px-4 py-2.5 text-sm text-muted-foreground">
              Drag cards to reorder (or use the arrows), hide what you don't need. Saved for you on this device.
              <Button size="sm" variant="ghost" className="ml-auto" onClick={reset}><RotateCcw /> Reset</Button>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-6">
            {widgets.map((w, index) => {
              const hidden = layout.hidden.includes(w.id)
              if (hidden && !editing) return null
              return (
                <Card
                  key={w.id}
                  className={cn('min-w-0', SPAN[w.span], editing && 'border-dashed', hidden && 'opacity-50', dragging === w.id && 'ring-2 ring-ring')}
                  draggable={editing}
                  onDragStart={(e) => { setDragging(w.id); e.dataTransfer.effectAllowed = 'move' }}
                  onDragEnd={() => setDragging(null)}
                  onDragOver={(e) => { if (editing && dragging) e.preventDefault() }}
                  onDrop={(e) => { e.preventDefault(); if (dragging && dragging !== w.id) move(dragging, layout.order.indexOf(w.id)); setDragging(null) }}
                >
                  <CardHeader>
                    <CardTitle className="flex items-center gap-1.5 text-[15px]">
                      {editing && <GripVertical className="size-4 cursor-grab text-muted-foreground" aria-hidden />}
                      {w.title}
                    </CardTitle>
                    {editing && (
                      <CardAction className="flex gap-0.5">
                        <Button size="icon-sm" variant="ghost" aria-label={`Move ${w.title} up`} disabled={index === 0}
                          onClick={() => move(w.id, layout.order.indexOf(widgets[index - 1].id))}><ArrowUp /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label={`Move ${w.title} down`} disabled={index === widgets.length - 1}
                          onClick={() => move(w.id, layout.order.indexOf(widgets[index + 1].id))}><ArrowDown /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label={hidden ? `Show ${w.title}` : `Hide ${w.title}`} onClick={() => toggle(w.id)}>
                          {hidden ? <EyeOff /> : <Eye />}
                        </Button>
                      </CardAction>
                    )}
                  </CardHeader>
                  {!hidden && <CardContent>{w.render({ d, c: center.data, series: series.data as Array<Record<string, unknown>> | undefined, can, onProfit: () => setProfitOpen(true) })}</CardContent>}
                </Card>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Where every order is right now (all time), drawn as the parcel's way: web orders to call, then
 * packing, ready, shipped and delivered, each stage's share in one bar (delivered carries the colour).
 * Off the main way (returns, cancelled, preorders, lost) below it. Every figure opens its list.
 */
function OrdersNow() {
  const { can } = useAuth()
  const queue = useQuery({ queryKey: ['orders', 'queue-counts'], queryFn: queueCounts, staleTime: 30_000 })
  const status = useQuery({ queryKey: ['orders', 'status-counts'], queryFn: statusCounts, staleTime: 30_000 })
  const a = queue.data?.approved ?? {}
  const total = Object.values(status.data ?? {}).reduce((s, n) => s + n, 0)
  const loaded = Boolean(queue.data || status.data)
  const way = [
    { label: 'Pending (web)', n: queue.data?.web?.PROCESSING ?? 0, to: '/admin/orders/web', fill: 'bg-foreground/15' },
    { label: 'Pending', n: a.PENDING ?? 0, to: '/admin/orders/approved?tab=PENDING', fill: 'bg-foreground/25' },
    { label: 'Ready (RTS)', n: a.RTS ?? 0, to: '/admin/orders/approved?tab=RTS', fill: 'bg-foreground/40' },
    { label: 'Shipped', n: a.SHIPPED ?? 0, to: '/admin/orders/approved?tab=SHIPPED', fill: 'bg-foreground/60' },
    { label: 'Delivered', n: a.DELIVERED ?? 0, to: '/admin/orders/approved?tab=DELIVERED', fill: 'bg-emerald-600 dark:bg-emerald-500' },
  ]
  const aside = [
    { label: 'Return pending', n: a.RETURN_PENDING ?? 0, to: '/admin/orders/approved?tab=RETURN_PENDING', tone: 'text-amber-700 dark:text-amber-400' },
    { label: 'Returned', n: a.RETURNED ?? 0, to: '/admin/orders/approved?tab=RETURNED' },
    { label: 'Partial', n: a.PARTIAL ?? 0, to: '/admin/orders/approved?tab=PARTIAL' },
    { label: 'Cancelled', n: a.CANCELLED ?? 0, to: '/admin/orders/approved?tab=CANCELLED' },
    { label: 'Preorder', n: a.PRE_ORDER ?? 0, to: '/admin/orders/approved?tab=PRE_ORDER' },
    { label: 'Lost', n: a.LOST ?? 0, to: '/admin/orders/approved?tab=LOST', tone: 'text-red-700 dark:text-red-400' },
  ]
  const onTheWay = way.reduce((t, w) => t + w.n, 0)
  // The stage most active orders wait at (delivered is the end of the way, not a wait): drawn in the logo's blue, so
  // green means only Delivered (the owner, 12 Dec 2026).
  const waiting = way.slice(0, 4)
  const most = waiting.reduce((m, w) => (w.n > m.n ? w : m), { label: '', n: 0, to: '', fill: '' })
  const fill = (w: (typeof way)[number]) => (most.n > 0 && w.label === most.label ? 'bg-brand' : w.fill)
  // Once the counts are in, the next frame starts the entrance (so the bar and numbers grow from nothing).
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!loaded) return
    const f = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
    return () => cancelAnimationFrame(f)
  }, [loaded])
  if (!can('orders.view')) return null
  return (
    <section aria-label="Orders by status" className="flex min-w-0 flex-col rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[15px] font-medium">Orders now</h2>
        <Link to="/admin/orders" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <span className="font-mono text-foreground tabular-nums">{loaded ? formatNumber(total) : '—'}</span> total orders <ArrowRight className="size-3" />
        </Link>
      </div>
      {loaded && most.n > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">
          Most active orders are at <Link to={most.to} className="font-medium text-foreground underline-offset-4 hover:underline">{most.label}</Link>
          <span className="font-mono tabular-nums"> · {formatNumber(most.n)} of {formatNumber(waiting.reduce((t, w) => t + w.n, 0))}</span>
        </p>
      )}
      {/* The bar grows in from the left, one stage after another, on Apple's ease-out curve. */}
      <div className="mt-4 flex h-2.5 gap-[3px] overflow-hidden rounded-full bg-muted/60" aria-hidden>
        {loaded && onTheWay > 0
          ? way.filter((w) => w.n > 0).map((w, i) => (
            <span key={w.label} className={cn('h-full rounded-[3px] transition-[flex-grow] duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none', shown && 'min-w-1.5', fill(w))}
              style={{ flexGrow: shown ? w.n : 0, flexBasis: 0, transitionDelay: `${i * 70}ms` }} />))
          : null}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-x-2 gap-y-3 sm:grid-cols-5">
        {way.map((w, i) => (
          <Link key={w.label} to={w.to} style={{ transitionDelay: `${120 + i * 60}ms` }}
            className={cn('group min-w-0 rounded-lg py-1 transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
              shown ? 'translate-y-0 opacity-100' : 'translate-y-1.5 opacity-0')}>
            <span className="flex items-center gap-1.5 text-xs text-foreground/85 transition-colors group-hover:text-foreground">
              <span className={cn('size-2 shrink-0 rounded-[2px]', fill(w))} /><span className="truncate">{w.label}</span>
            </span>
            <span className="mt-1.5 block text-[22px] leading-none font-medium tracking-[-0.02em] tabular-nums">{loaded ? <CountUp value={w.n} run={shown} delay={120 + i * 60} /> : '—'}</span>
          </Link>
        ))}
      </div>
      <div className="mt-auto pt-4">
        <div className={cn('flex flex-wrap gap-x-5 gap-y-1.5 border-t pt-3 text-xs transition-opacity delay-500 duration-500 motion-reduce:transition-none', shown ? 'opacity-100' : 'opacity-0')}>
          {aside.map((x) => (
            <Link key={x.label} to={x.to} className="text-foreground/85 transition-colors hover:text-foreground">
              {x.label} <span className={cn('ml-0.5 font-mono text-foreground tabular-nums', x.n > 0 && x.tone)}>{loaded ? formatNumber(x.n) : '—'}</span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  )
}

/** A number that counts up from 0 on Apple's ease-out curve (shown at once when motion is reduced). */
function CountUp({ value, run, delay = 0 }: { value: number; run: boolean; delay?: number }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!run) return
    if (value === 0 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setN(value); return }
    let frame = 0
    const start = performance.now() + delay
    const tick = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / 800))
      setN(Math.round(value * (1 - Math.pow(1 - p, 3))))
      if (p < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, run, delay])
  return <>{formatNumber(n)}</>
}

/** What is waiting for someone, beside the pipeline: a dot for how urgent, the count, one tap to the list. */
function NeedsAttention({ actions, loading }: { actions: DashboardOverview['action_items'] | undefined; loading: boolean }) {
  const items = actions ? [
    { n: actions.fraud_review, label: 'Fraud review', to: '/admin/orders/fraud', dot: 'bg-red-500' },
    { n: actions.advance_pending, label: 'Awaiting advance', to: '/admin/orders/fraud?tab=advance', dot: 'bg-amber-500' },
    { n: actions.payments_to_verify, label: 'Payments to verify', to: '/admin/orders/web?tab=all', dot: 'bg-amber-500' },
    { n: actions.confirmation_required, label: 'Web orders to call', to: '/admin/orders/web', dot: 'bg-foreground/35' },
    { n: actions.ready_to_ship, label: 'Ready to ship', to: '/admin/orders/approved?tab=RTS', dot: 'bg-foreground/35' },
    { n: actions.low_stock, label: 'Low stock', to: '/admin/inventory?view=alerts', dot: 'bg-amber-500' },
    { n: actions.production_overdue, label: 'Production overdue', to: '/admin/production', dot: 'bg-red-500' },
  ].filter((x) => x.n > 0) : []
  if (!actions && !loading) return null
  return (
    <section aria-label="Needs your attention" className="min-w-0 flex-1 rounded-xl border bg-card p-4">
      <h2 className="text-[15px] font-medium">Needs your attention</h2>
      {!actions ? <CardsSkeleton count={2} /> : items.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Nothing is waiting.</p> : (
        <ul className="-mx-2 mt-2">
          {items.map((x) => (
            <li key={x.label}>
              <Link to={x.to} className="group flex items-center gap-3 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-muted/60">
                <span className={cn('size-1.5 shrink-0 rounded-full', x.dot)} aria-hidden />
                <span className="min-w-0 flex-1 truncate">{x.label}</span>
                <span className="font-mono text-[13px] tabular-nums">{formatNumber(x.n)}</span>
                <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Tile({ label, value, hint, tone, to, onClick }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'positive' | 'negative'; to?: string; onClick?: () => void }) {
  const body = (
    <>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-xl font-medium tracking-[-0.01em] tabular-nums', tone === 'positive' && 'text-emerald-700 dark:text-emerald-400', tone === 'negative' && 'text-red-700 dark:text-red-400')}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</p>}
    </>
  )
  if (to) return <Link to={to} className="rounded-xl p-2.5 transition-colors hover:bg-muted/60">{body}</Link>
  return onClick
    ? <button type="button" onClick={onClick} className="min-w-0 rounded-xl p-2.5 text-left transition-colors hover:bg-muted/60">{body}</button>
    : <div className="p-2.5">{body}</div>
}

function BusinessOverview({ d, c, can, onProfit }: Ctx) {
  if (!c) return <CardsSkeleton count={5} />
  const f = c.finance
  const est = f?.estimate
  const returning = c.period.orders > 0 ? (100 * c.period.returning_orders) / c.period.orders : null
  return (
    <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-5">
      <Tile label="Today's sales" value={formatMoney(c.today.sales)} hint={`${formatNumber(c.today.orders)} orders today · ${formatNumber(c.today.delivered)} delivered`} to="/admin/orders" />
      <Tile label="Today's orders" value={formatNumber(c.today.orders)} hint={`${formatNumber(c.today.approved)} approved today`} to="/admin/orders/web" />
      {f && (f.today_estimate
        ? <Tile label="Today's profit" value={formatMoney(f.today_estimate.profit)} tone={toNumber(f.today_estimate.profit) < 0 ? 'negative' : 'positive'} hint="approved today, after costs" onClick={onProfit} />
        : <Tile label="Today's profit" value={formatMoney(f.today_profit)} tone={toNumber(f.today_profit) < 0 ? 'negative' : 'positive'} hint="delivered today, after costs" to="/admin/finance/profit-loss" />)}
      <Tile label="COD with couriers" value={formatMoney(c.cod_in_transit)} hint={f ? `${formatMoney(f.cod_receivable)} delivered, not yet settled` : 'shipped, not yet delivered'} to={can('couriers.view') ? '/admin/couriers?tab=cod' : undefined} />
      {f && <Tile label="Courier fees" value={formatMoney(f.courier_fees)} hint="delivery, COD and return charges" to="/admin/couriers?tab=performance" />}
      {c.ad_spend !== null && <Tile label="Ad spend" value={formatMoney(c.ad_spend)} hint="Synced from your ad accounts, plus ad costs entered in Finance" to="/admin/marketing" />}
      {f && (est
        ? <Tile label="Profit" value={formatMoney(est.totals.profit)} tone={toNumber(est.totals.profit) < 0 ? 'negative' : 'positive'} hint={`${formatNumber(est.orders.approved)} approved orders, after all costs`} onClick={onProfit} />
        : <Tile label="Net profit" value={formatMoney(f.net_profit)} tone={toNumber(f.net_profit) < 0 ? 'negative' : 'positive'} hint={`gross profit ${formatMoney(f.gross_profit)}`} to="/admin/finance" />)}
      <Tile label="Conversion rate" value={c.period.conversion_rate === null ? '—' : formatPercent(c.period.conversion_rate)}
        hint={c.period.sessions ? `${formatNumber(c.period.sessions)} store visits` : 'no store visits recorded'} />
      <Tile label="Average order value" value={formatMoney(c.period.average_order_value)} hint={`${formatNumber(c.period.orders)} orders · ${formatMoney(c.period.sales)}`} />
      <Tile label="Returning customers" value={returning === null ? '—' : formatPercent(returning)} hint={`${formatNumber(c.period.returning_orders)} repeat orders`} to="/admin/customers" />
      {!f && <Tile label="Delivered in period" value={formatNumber(d.delivered)} />}
    </div>
  )
}

function CourierOverview({ c }: { c: CommandCenter | undefined }) {
  if (!c) return <CardsSkeleton count={3} />
  if (c.couriers.length === 0) return <Empty>No parcels booked in this period.</Empty>
  const total = c.couriers.reduce((s, x) => s + x.total, 0)
  const stale = c.couriers.reduce((s, x) => s + x.stale, 0)
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-1.5 pr-2 text-left font-medium">Courier</th>
              <th className="px-2 py-1.5 text-right font-medium">Parcels</th>
              <th className="px-2 py-1.5 text-right font-medium">Booked</th>
              <th className="px-2 py-1.5 text-right font-medium">In transit</th>
              <th className="px-2 py-1.5 text-right font-medium">Delivered</th>
              <th className="px-2 py-1.5 text-right font-medium">Returned</th>
              <th className="px-2 py-1.5 text-right font-medium">Failed</th>
              <th className="px-2 py-1.5 text-right font-medium" title="On the way with no courier update for 24 hours">Needs sync</th>
              <th className="py-1.5 pl-2 text-right font-medium">Success</th>
            </tr>
          </thead>
          <tbody className="divide-y tabular-nums">
            {c.couriers.map((x) => (
              <tr key={x.id}>
                <td className="py-2 pr-2"><Link to={`/admin/couriers?tab=shipments`} className="font-medium hover:underline">{x.name}</Link></td>
                <td className="px-2 text-right">{formatNumber(x.total)}<span className="block text-[11px] text-muted-foreground">{total ? formatPercent((100 * x.total) / total, 0) : ''}</span></td>
                <td className="px-2 text-right">{formatNumber(x.booked)}</td>
                <td className="px-2 text-right">{formatNumber(x.in_transit)}</td>
                <td className="px-2 text-right text-emerald-700 dark:text-emerald-400">{formatNumber(x.delivered)}</td>
                <td className="px-2 text-right">{formatNumber(x.returned)}</td>
                <td className={cn('px-2 text-right', x.failed > 0 && 'text-red-600')}>{formatNumber(x.failed)}</td>
                <td className={cn('px-2 text-right', x.stale > 0 && 'text-amber-600')}>{formatNumber(x.stale)}</td>
                <td className="pl-2 text-right">{x.success_rate === null ? '—' : formatPercent(x.success_rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {c.unshipped_approved > 0 && <Link to="/admin/orders/approved?tab=PENDING" className="hover:underline">{formatNumber(c.unshipped_approved)} approved orders not booked with a courier yet. </Link>}
        {stale > 0 && <Link to="/admin/couriers?tab=shipments" className="text-amber-600 hover:underline">{formatNumber(stale)} parcels have had no courier update for a day — check their status.</Link>}
      </p>
    </div>
  )
}

function MarketingWidget({ c }: { c: CommandCenter | undefined }) {
  if (!c?.sources) return <CardsSkeleton count={2} />
  if (c.sources.length === 0) return <Empty>No orders in this period.</Empty>
  const revenue = c.sources.reduce((s, x) => s + toNumber(x.revenue), 0)
  return (
    <div className="space-y-3 text-sm">
      <ul className="divide-y">
        {c.sources.map((s) => (
          <li key={s.source} className="flex items-center justify-between gap-2 py-1.5">
            <Link to={`/admin/marketing?source=${encodeURIComponent(s.source)}&group=campaign`} className="truncate hover:underline">{s.source}</Link>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatNumber(s.orders)} orders · <Money value={s.revenue} /></span>
          </li>
        ))}
      </ul>
      <p className="flex justify-between border-t pt-2 text-xs text-muted-foreground">
        <span>Ad spend <Money value={c.ad_spend} /></span>
        <span>ROAS {c.ad_spend ? `${formatNumber(revenue / toNumber(c.ad_spend), 2)}×` : '—'}</span>
      </p>
    </div>
  )
}

function RecentOrders({ c }: { c: CommandCenter | undefined }) {
  if (!c) return <CardsSkeleton count={3} />
  if (c.recent_orders.length === 0) return <Empty>No orders yet.</Empty>
  return (
    <ul className="divide-y text-sm">
      {c.recent_orders.map((o) => (
        <li key={o.id} className="flex items-center gap-3 py-2">
          <Link to={`/admin/orders/${o.id}`} className="min-w-0 flex-1">
            <span className="block truncate hover:underline"><span className="font-mono text-[12px] text-muted-foreground">{o.order_number}</span> <span className="font-medium">{o.customer_name}</span></span>
            <span className="block text-xs text-muted-foreground">{o.customer_phone} · {timeAgo(o.created_at)}</span>
          </Link>
          <StatusBadge value={o.status} map={ORDER_STATUS} />
          <Money value={o.total_amount} className="w-20 shrink-0 text-right" />
        </li>
      ))}
    </ul>
  )
}

function RecentCustomers({ c }: { c: CommandCenter | undefined }) {
  if (!c?.recent_customers) return <CardsSkeleton count={3} />
  if (c.recent_customers.length === 0) return <Empty>No customers yet.</Empty>
  return (
    <ul className="divide-y text-sm">
      {c.recent_customers.map((x) => (
        <li key={x.id} className="flex items-center gap-3 py-2">
          <Link to={`/admin/customers/${x.id}`} className="min-w-0 flex-1">
            <span className="block truncate font-medium hover:underline">{x.full_name}</span>
            <span className="block text-xs text-muted-foreground">{x.phone}{x.district ? ` · ${x.district}` : ''} · joined {timeAgo(x.created_at)}</span>
          </Link>
          {x.risk_level && x.risk_level !== 'LOW' && <Badge variant={RISK_LEVEL[x.risk_level].variant}>{RISK_LEVEL[x.risk_level].label}</Badge>}
          <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">{x.total_orders} order{x.total_orders === 1 ? '' : 's'}<br /><Money value={x.total_spent} /></span>
        </li>
      ))}
    </ul>
  )
}

/** The headline numbers for the period: one strip of four figures, each with its change against the period before. */
function KpiStrip({ c, prev, finance, onProfit, series }: {
  c: CommandCenter | undefined; prev: CommandCenter | undefined; finance: boolean; onProfit: () => void; series?: Array<Record<string, unknown>>
}) {
  if (!c) return <CardsSkeleton count={4} />
  const cards: Array<{ label: string; value: string; delta: number | null; fallback: string; to?: string; onClick?: () => void }> = [
    { label: 'Sales', value: formatMoney(c.period.sales), delta: prev ? percentChange(c.period.sales, prev.period.sales) : null, fallback: `${formatMoney(c.today.sales)} today`, to: '/admin/orders' },
    { label: 'Orders', value: formatNumber(c.period.orders), delta: prev ? percentChange(c.period.orders, prev.period.orders) : null, fallback: `${formatNumber(c.today.orders)} today`, to: '/admin/orders/web' },
    { label: 'Average order', value: formatMoney(c.period.average_order_value), delta: prev ? percentChange(c.period.average_order_value, prev.period.average_order_value) : null, fallback: `${formatNumber(c.period.orders)} orders` },
    finance && c.finance?.estimate
      ? { label: 'Profit', value: formatMoney(c.finance.estimate.totals.profit),
          delta: prev?.finance?.estimate ? percentChange(toNumber(c.finance.estimate.totals.profit), toNumber(prev.finance.estimate.totals.profit)) : null,
          fallback: 'approved orders, after all costs', onClick: onProfit }
      : finance && c.finance
      ? { label: 'Net profit', value: formatMoney(c.finance.net_profit), delta: prev?.finance ? percentChange(c.finance.net_profit, prev.finance.net_profit) : null, fallback: `gross ${formatMoney(c.finance.gross_profit)}`, to: '/admin/finance/profit-loss' }
      : { label: 'COD with couriers', value: formatMoney(c.cod_in_transit), delta: null, fallback: 'shipped, not yet delivered', to: '/admin/couriers?tab=cod' },
  ]
  const [sales, ...rest] = cards
  // The sales of each day (or hour, week) in the period, for the bars beside the big figure.
  const bars = (series ?? []).map((r) => toNumber((r.revenue ?? r.gross_sales) as number | string | null | undefined))
  const top = Math.max(1, ...bars)
  const wrap = (k: typeof cards[number], cls: string, body: ReactNode) =>
    k.to ? <Link key={k.label} to={k.to} className={cls}>{body}</Link>
      : k.onClick ? <button key={k.label} type="button" onClick={k.onClick} className={cls}>{body}</button>
      : <div key={k.label} className={cls}>{body}</div>
  return (
    <section aria-label="Key numbers" className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      {/* The main figure, large, on a warm glow, with the period's sales as bars beside it. */}
      {wrap(sales, cn('dash-hero group relative block min-w-0 overflow-hidden rounded-2xl border p-5 text-left sm:p-6', sales.to && 'transition-shadow hover:shadow-md'), (
        <>
          <span className="relative flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
            <span>{sales.label}</span>
            {sales.to && <ArrowRight className="size-4 opacity-0 transition-opacity group-hover:opacity-100" />}
          </span>
          <span className="relative mt-3 grid items-end gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
            <span className="min-w-0">
              <span className="block truncate text-[36px] leading-none font-medium tracking-[-0.03em] tabular-nums sm:text-[44px]">{sales.value}</span>
              <Delta k={sales} className="mt-3" />
            </span>
            {bars.length > 1 && (
              <span className="flex h-24 items-end gap-[3px]" aria-hidden>
                {bars.slice(-24).map((v, i, all) => (
                  <span key={i} className={cn('min-w-[3px] flex-1 rounded-t-[3px]', i === all.length - 1 ? 'bg-[#f06a2a]' : 'bg-[#f6a274]/55 dark:bg-[#f6a274]/35')}
                    style={{ height: `${Math.max(4, (v / top) * 100)}%` }} />
                ))}
              </span>
            )}
          </span>
        </>
      ))}
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-1">
        {rest.map((k) => wrap(k, cn('group block min-w-0 rounded-2xl border bg-card p-4 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-shadow sm:px-5', (k.to || k.onClick) && 'hover:shadow-md'), (
          <span className="flex items-end justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-[13px] text-muted-foreground">{k.label}</span>
              <span className="mt-1.5 block truncate text-[24px] leading-none font-medium tracking-[-0.02em] tabular-nums">{k.value}</span>
            </span>
            <Delta k={k} className="shrink-0 justify-end" />
          </span>
        )))}
      </div>
    </section>
  )
}

/** The change against the period before (or what the figure is, when there is nothing to compare). */
function Delta({ k, className }: { k: { delta: number | null; fallback: string }; className?: string }) {
  const shown = k.delta != null && Number.isFinite(k.delta)
  const up = (k.delta ?? 0) >= 0
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground', className)}>
      {shown && (
        <span className={cn('inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 font-medium tabular-nums',
          up ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-red-500/10 text-red-700 dark:text-red-400')}>
          {up ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
          {Math.abs(k.delta!) >= 1000 ? '999+' : Math.abs(k.delta!).toFixed(Math.abs(k.delta!) < 10 ? 1 : 0)}%
        </span>
      )}
      <span className="truncate">{shown ? 'vs before' : k.fallback}</span>
    </span>
  )
}

/** First steps for a business that has just opened its account. */
function WelcomeChecklist({ onClose }: { onClose: () => void }) {
  const { can } = useAuth()
  const steps = [
    { icon: <PackagePlus />, title: 'Add your products', text: 'Or import them from your store.', to: '/admin/products/new', permission: 'products.manage' },
    { icon: <Plug />, title: 'Connect your store', text: 'Shopify or WooCommerce orders come in by themselves.', to: '/admin/channels', permission: 'settings.view' },
    { icon: <Truck />, title: 'Connect a courier', text: 'Steadfast, Pathao, RedX and more.', to: '/admin/couriers', permission: 'couriers.view' },
    { icon: <UserPlus />, title: 'Invite your team', text: 'Give each person only what they need.', to: '/admin/users', permission: 'users.manage' },
  ].filter((x) => can(x.permission))
  return (
    <section aria-label="Get started" className="relative overflow-hidden rounded-xl border bg-card p-5 shadow-xs">
      <button type="button" onClick={onClose} className="absolute top-3 right-3 rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Hide"><X className="size-4" /></button>
      <p className="text-[15px] font-medium tracking-[-0.01em]">Your business is open</p>
      <p className="mt-1 text-sm text-muted-foreground">Four short steps and your first orders can flow in.</p>
      <ol className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((x, i) => (
          <li key={x.title}>
            <Link to={x.to} className="group flex h-full gap-3 rounded-xl border bg-background p-3 transition-colors hover:border-foreground/20">
              <span className="flex shrink-0 items-start pt-0.5 text-muted-foreground [&_svg]:size-4">{x.icon}</span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{i + 1}. {x.title}</span>
                <span className="block text-xs text-muted-foreground">{x.text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  )
}
