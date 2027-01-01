import type { CSSProperties, ReactNode } from 'react'
import { matchPath, useLocation } from 'react-router'
import {
  SkButton, SkCard, SkChart, SkDate, SkFields, SkHeader, SkLines, SkPage, SkPairs, SkRows, SkSearch, SkSettingRows,
  SkStats, SkTable, SkTabs, SkTiles, SkToolbar, type SkCol,
} from '@/components/common/skeletons'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/features/auth/auth-context'
import { cn } from '@/lib/utils'

/**
 * Each admin page's loading screen, in that page's own layout (the owner, 27 Dec 2026: "the skeleton should be in the
 * style the page has, then the page comes; not the same one everywhere"). Shown after a menu click while the page's
 * code arrives (admin-layout) and by the page itself while its data loads (PageLoading), so the click, the code and the
 * data all show one picture, and the content takes the place of its own shape.
 *
 * The shapes copy the real parts: the title line, the tab rows (with the open tab in its place), the figure strips,
 * the tables with their columns, the cards and forms. A page with no entry of its own gets the plain list page.
 */

/** Widths of grey bars for tab and chip labels, about as long as the words. */
const t = (...labels: string[]) => labels.map((l) => Math.max(18, Math.round(l.length * 6.6)))

const FINANCE_TABS = t('Dashboard', 'COD wallet', 'Income & expense', 'Accounts & bank', 'Cash flow', 'Profit & loss', 'Refunds')
const HR_TABS = t('Dashboard', 'Attendance', 'Attendance report', 'Leave & requests', 'Shifts', 'Departments & SOP', 'Team Rhythm')
const OD_TABS = t('Overview', 'Parcels', 'Approvals', 'Dispatch', 'Runs', 'Riders', 'Returns', 'Cash', 'Reports', 'Settings')
const WEB_TABS = t('Processing 3', 'Good but no response', 'No response', 'Follow-up', 'Advance payment needed', 'Incomplete', 'Advance due', 'Cancelled', 'All')
const APPROVED_TABS = t('Pending 5', 'RTS', 'Shipped', 'Delivered', 'Partial', 'Return pending', 'Returned', 'Cancelled', 'Lost', 'All', 'Pre-order', 'Exchange')

// ---------------------------------------------------------------- shared shapes

/** The AI Messaging pages' title line (an icon, an 18 px title and a line under it, controls on the right). */
function AiHead({ title = 150, desc = 300, right = [] as ReactNode[] }: { title?: number; desc?: number; right?: ReactNode[] }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex items-center gap-2"><Skeleton className="size-5 rounded-md" /><Skeleton className="h-5" style={{ width: title }} /></div>
        <Skeleton className="h-3.5 max-w-[80vw]" style={{ width: desc }} />
      </div>
      {right}
    </div>
  )
}

/** A list page: title, tabs, a toolbar and the table. */
function ListPage({ title = 160, desc = 280, actions = [], tabs, tabKind = 'track', active = 0, stats = 0, toolbar = true, wide = false, buttons = [], date = false, cols, rows = 8, check = false, pic = false, above }: {
  title?: number
  desc?: number
  actions?: number[]
  tabs?: number[]
  tabKind?: 'track' | 'section' | 'pills'
  active?: number
  stats?: number
  toolbar?: boolean
  wide?: boolean
  buttons?: number[]
  date?: boolean
  cols: SkCol[]
  rows?: number
  check?: boolean
  pic?: boolean
  above?: ReactNode
}) {
  return (
    <SkPage>
      <SkHeader title={title} desc={desc} actions={actions} />
      {above}
      {stats > 0 && <SkStats n={stats} />}
      {tabs && <SkTabs tabs={tabs} kind={tabKind} active={active} />}
      {toolbar && <SkToolbar wide={wide} buttons={buttons} date={date} />}
      <SkTable cols={cols} rows={rows} check={check} pic={pic} />
    </SkPage>
  )
}

/** A section page (Finance, HR, Own Delivery): title, the section's tab row with this page open, then the body. */
function SectionPage({ tabs, active, title = 150, desc = 320, actions = [], children, maxW = false }: { tabs: number[]; active: number; title?: number; desc?: number; actions?: number[]; children: ReactNode; maxW?: boolean }) {
  return (
    <SkPage className={cn(maxW && 'mx-auto max-w-6xl')}>
      <SkHeader title={title} desc={desc} actions={actions} className={maxW ? 'mb-2' : undefined} />
      <SkTabs tabs={tabs} kind="section" active={active} />
      {children}
    </SkPage>
  )
}

/** Filter chips on the left, the search box on the right (exchanges and similar lists). */
function PillsAndSearch({ tabs }: { tabs: number[] }) {
  return <div className="flex flex-wrap items-center justify-between gap-2"><SkTabs kind="pills" tabs={tabs} /><SkSearch /></div>
}

/** Two columns on a computer: the main column and a narrower one beside it. */
function TwoCol({ main, side, sideW = 340 }: { main: ReactNode; side: ReactNode; sideW?: number }) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_var(--side)]" style={{ '--side': `${sideW}px` } as CSSProperties}>
      <div className="min-w-0 space-y-4">{main}</div>
      <div className="min-w-0 space-y-4">{side}</div>
    </div>
  )
}

/** A form page: cards of fields. */
function FormPage({ title = 170, desc = 260, actions = [96], cards = [5, 3], cols = 2 as 1 | 2, back = true }: { title?: number; desc?: number; actions?: number[]; cards?: number[]; cols?: 1 | 2; back?: boolean }) {
  return (
    <SkPage className="mx-auto max-w-4xl">
      <SkHeader title={title} desc={desc} actions={actions} back={back} />
      {cards.map((n, i) => <SkCard key={i} title={130}><SkFields n={n} cols={cols} area={i === 0} /></SkCard>)}
    </SkPage>
  )
}

/** A page of setting cards: each a title and rows with a switch or a box on the right. */
function SettingsCards({ title = 150, desc = 300, actions = [], tabs, cards = [4, 3] }: { title?: number; desc?: number; actions?: number[]; tabs?: number[]; cards?: number[] }) {
  return (
    <SkPage>
      <SkHeader title={title} desc={desc} actions={actions} />
      {tabs && <SkTabs tabs={tabs} />}
      {cards.map((n, i) => <SkCard key={i} title={140} sub={240}><SkSettingRows n={n} control={i % 2 ? 'box' : 'switch'} /></SkCard>)}
    </SkPage>
  )
}

/** Charts in a grid of two. */
function Charts({ n = 2, h = 200 }: { n?: number; h?: number }) {
  return <div className="grid gap-4 lg:grid-cols-2">{Array.from({ length: n }, (_, i) => <SkChart key={i} title={110 + i * 20} h={h} />)}</div>
}

// ---------------------------------------------------------------- the dashboard

const PANEL = 'rounded-2xl border border-border/80 bg-card shadow-[0_1px_2px_rgb(16_24_40/0.04)]'

/** The dashboard's four headline cards. */
export function DashKpisSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-hidden data-skeleton>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className={cn(PANEL, 'px-4 py-3.5 sm:px-5 sm:py-4')}>
          <Skeleton className="h-3 w-16" />
          <Skeleton className="mt-2.5 h-5 w-24 sm:h-6" />
          <Skeleton className="mt-2.5 h-2.5 w-28" />
        </div>
      ))}
    </div>
  )
}

/** Business overview's figures: ten small figures, five to a row. */
export function DashTilesSkeleton({ n = 10 }: { n?: number }) {
  return (
    <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-5" aria-hidden data-skeleton>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="space-y-2 p-2.5">
          <Skeleton className="h-2.5" style={{ width: 60 + ((i * 23) % 40) }} />
          <Skeleton className="h-4" style={{ width: 48 + ((i * 31) % 40) }} />
          <Skeleton className="h-2.5" style={{ width: 80 + ((i * 17) % 50) }} />
        </div>
      ))}
    </div>
  )
}

/** A dashboard card's rows (couriers, recent orders, customers). */
export function DashRowsSkeleton({ n = 3 }: { n?: number }) {
  return <div className="contents" data-skeleton><SkRows n={n} pic="none" lines={1} dense right={48} className="-my-2.5" /></div>
}

/** Needs your attention: a dot, the name and a count on each row. */
export function DashAttentionSkeleton() {
  return (
    <div className="mt-3 space-y-3.5" aria-hidden data-skeleton>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-1.5 rounded-full" />
          <Skeleton className="h-3" style={{ width: [96, 120, 84][i] }} />
          <Skeleton className="ml-auto h-3 w-5" />
        </div>
      ))}
    </div>
  )
}

/** The dashboard's cards under Orders now (Business overview, couriers, recent orders and customers) while they load. */
export function DashWidgetsSkeleton() {
  return (
    <div className="grid gap-4 lg:grid-cols-6" aria-hidden data-skeleton>
      <div className={cn(PANEL, 'space-y-3 p-4 lg:col-span-6')}><Skeleton className="h-4 w-36" /><DashTilesSkeleton /></div>
      <div className={cn(PANEL, 'space-y-4 p-4 lg:col-span-6')}><Skeleton className="h-4 w-32" /><DashRowsSkeleton /></div>
      <div className={cn(PANEL, 'space-y-4 p-4 lg:col-span-3')}><Skeleton className="h-4 w-28" /><DashRowsSkeleton /></div>
      <div className={cn(PANEL, 'space-y-4 p-4 lg:col-span-3')}><Skeleton className="h-4 w-32" /><DashRowsSkeleton /></div>
    </div>
  )
}

function OrdersNowSkeleton() {
  return (
    <div className={cn(PANEL, 'p-4 sm:p-5')}>
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-3 w-56" /></div>
        <Skeleton className="h-3 w-24" />
      </div>
      <div className="mt-4 flex gap-1">
        {[28, 18, 14, 22, 18].map((w, i) => <Skeleton key={i} className="h-2.5 rounded-full" style={{ width: `${w}%` }} />)}
      </div>
      <div className="mt-4 grid grid-cols-3 gap-x-2 gap-y-3 sm:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => <div key={i} className="space-y-2"><Skeleton className="h-3" style={{ width: 70 + ((i * 13) % 20) }} /><Skeleton className="h-5 w-6" /></div>)}
      </div>
      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t pt-3">
        {t('Return pending 0', 'Returned 0', 'Partial 0', 'Cancelled 0', 'Preorder 0', 'Lost 0').map((w, i) => <Skeleton key={i} className="h-3" style={{ width: w }} />)}
      </div>
    </div>
  )
}

function Dashboard() {
  const { can } = useAuth()
  if (!can('dashboard.view')) return <MyDay />
  return (
    <SkPage className="space-y-6">
      <SkHeader title={130} desc={110} actions={[32, 200, 104]} />
      <DashKpisSkeleton />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <OrdersNowSkeleton />
        <div className="flex min-w-0 flex-col gap-4">
          <div className={cn(PANEL, 'flex-1 p-4')}><Skeleton className="h-4 w-40" /><DashAttentionSkeleton /></div>
          <div className={cn(PANEL, 'hidden items-center gap-3 p-3 xl:flex')}>
            <Skeleton className="size-14 rounded-xl" />
            <div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-36" /><Skeleton className="h-2.5 w-full" /><Skeleton className="h-2.5 w-2/3" /></div>
          </div>
        </div>
      </div>
      <DashWidgetsSkeleton />
    </SkPage>
  )
}

/** The day of staff without the business figures: the time card beside today's figures and their work pages. */
function MyDay() {
  return (
    <SkPage className="space-y-6">
      <SkHeader title={130} desc={300} />
      <div className="grid items-start gap-4 lg:grid-cols-[400px_minmax(0,1fr)]">
        <SkCard title={110}>
          <Skeleton className="h-10 w-40" />
          <Skeleton className="mt-3 h-3 w-48" />
          <div className="mt-5 flex gap-2"><SkButton w={110} solid /><SkButton w={120} /></div>
        </SkCard>
        <div className="grid min-w-0 gap-4">
          <SkStats n={4} />
          <SkCard title={90}><SkTiles n={4} cols={2} pic="icon" /></SkCard>
        </div>
      </div>
      <SkCard title={120}><SkRows n={4} pic="none" /></SkCard>
    </SkPage>
  )
}

// ---------------------------------------------------------------- orders

const ORDER_TOOLBAR = (actions: boolean) => (
  <div className="flex flex-wrap items-center gap-2">
    <SkSearch wide className="sm:max-w-sm sm:flex-1" />
    <Skeleton className="size-9 rounded-md" />
    <SkButton w={82} className="h-9" />
    <SkButton w={170} className="h-9 max-sm:w-[120px]" />
    {actions && <SkButton w={92} className="h-9" />}
  </div>
)

function WebOrders() {
  return (
    <SkPage>
      <SkHeader title={130} desc={260} actions={[84, 112]} compact />
      <SkTabs kind="pills" tabs={t('Call-backs due 0', 'Waiting for advance 0', 'Possible duplicates')} />
      <SkTabs tabs={WEB_TABS} className="w-full" />
      {ORDER_TOOLBAR(false)}
      <SkTable check pic tall rows={8} cols={[{ w: 90, two: true }, { w: 120, two: true }, { w: 'flex', pic: true, two: true }, { w: 60 }, { w: 64, right: true }, { w: 44 }, { w: 90, chip: true }, { w: 70, chip: true }]} />
    </SkPage>
  )
}

function ApprovedOrders() {
  return (
    <SkPage>
      <SkHeader title={170} desc={180} actions={[32]} compact />
      <SkTabs tabs={APPROVED_TABS} className="w-full" />
      {ORDER_TOOLBAR(true)}
      <SkTable check pic tall rows={8} cols={[{ w: 60, two: true }, { w: 70, two: true }, { w: 120, two: true }, { w: 70 }, { w: 'flex', pic: true, two: true }, { w: 28 }, { w: 60, right: true }, { w: 80, chip: true }, { w: 50 }]} />
    </SkPage>
  )
}

function AllOrders() {
  return (
    <SkPage>
      <SkHeader title={110} desc={240} actions={[84, 112]} />
      <SkTabs tabs={t('All', 'Web', 'Approved', 'Shipped', 'Delivered', 'Returned', 'Cancelled')} />
      {ORDER_TOOLBAR(true)}
      <SkTable check pic tall cols={[{ w: 70, two: true }, { w: 120, two: true }, { w: 'flex', pic: true, two: true }, { w: 64, right: true }, { w: 84, chip: true }, { w: 60 }]} />
    </SkPage>
  )
}

/** One order: the number and actions on top, the order's cards beside the customer's. */
function OrderDetail() {
  return (
    <SkPage>
      <div className="mb-1 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2.5"><Skeleton className="h-3 w-24" /><Skeleton className="h-7 w-48" /><Skeleton className="h-3 w-72 max-w-[80vw]" /></div>
        <div className="flex gap-2"><SkButton w={96} /><SkButton w={72} /><SkButton w={32} /></div>
      </div>
      <TwoCol
        main={<>
          <SkCard title={120} action={80}><SkRows n={2} pic="square" right={64} /></SkCard>
          <SkCard title={130}><SkRows n={3} pic="none" lines={1} right={90} dense /></SkCard>
          <SkCard title={90}><SkPairs n={4} /></SkCard>
          <SkCard title={70}><SkRows n={4} pic="round" /></SkCard>
        </>}
        side={<>
          <SkCard title={90}><div className="flex items-center gap-3"><Skeleton className="size-10 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-32" /><Skeleton className="h-3 w-24" /></div></div><SkPairs n={3} className="mt-4" /></SkCard>
          <SkCard title={80}><SkLines n={3} /></SkCard>
          <SkCard title={70}><SkPairs n={2} /></SkCard>
        </>}
      />
    </SkPage>
  )
}

function NewOrder() {
  return (
    <SkPage>
      <SkHeader title={120} desc={0} />
      <TwoCol sideW={360}
        main={<>
          <SkCard title={90}><SkFields n={4} cols={2} area /></SkCard>
          <SkCard title={80} action={110}><SkSearch wide /><SkRows n={2} pic="square" right={70} className="mt-2" /></SkCard>
        </>}
        side={<>
          <SkCard title={80}><SkPairs n={5} /><div className="mt-4 border-t pt-4"><SkPairs n={1} /></div></SkCard>
          <SkCard title={100}><SkRows n={3} pic="none" lines={1} dense right={0} /><Skeleton className="mt-3 h-9 w-full rounded-[10px]" /></SkCard>
        </>}
      />
    </SkPage>
  )
}

function OrderEdit() {
  return (
    <SkPage className="mx-auto max-w-4xl">
      <SkHeader title={160} desc={0} back actions={[80, 96]} />
      <SkCard title={90}><SkFields n={4} cols={2} /></SkCard>
      <SkCard title={80}><SkRows n={3} pic="square" right={80} /></SkCard>
      <SkCard title={70}><SkPairs n={4} /></SkCard>
    </SkPage>
  )
}

/** Orders Dashboard: its Orders / Report tabs, the filter panel, the status chips and the order list. */
function OrdersDashboard() {
  return (
    <SkPage>
      <SkHeader title={170} desc={440} />
      <SkTabs tabs={t('Orders', 'Report')} />
      <div className="rounded-xl border bg-card p-4">
        <div className="mb-4 flex justify-between"><Skeleton className="h-3.5 w-16" /><Skeleton className="h-3 w-10" /></div>
        <SkFields n={12} cols={3} className="lg:grid-cols-4" />
      </div>
      <div className="flex flex-wrap items-center gap-2"><Skeleton className="h-3.5 w-16" /><SkTabs kind="pills" tabs={t('All statuses', 'Pending', 'Processing')} /><Skeleton className="ml-auto h-3.5 w-24" /></div>
      <SkTable cols={[{ w: 60, two: true }, { w: 110, two: true }, { w: 'flex' }, { w: 70, chip: true }, { w: 80 }, { w: 60, right: true }, { w: 70 }]} rows={6} />
    </SkPage>
  )
}

function Abandoned() {
  return (
    <SkPage>
      <SkHeader title={170} desc={280} />
      <SkStats n={4} />
      <div className="rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"><Skeleton className="h-3.5 w-64" /><div className="flex gap-2"><SkButton w={96} /><SkButton w={140} /></div></div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"><SkTabs tabs={t('Not recovered', 'Recovered', 'Dismissed', 'All')} /><SkSearch /></div>
        <div className="border-t"><SkRowsTable /></div>
      </div>
    </SkPage>
  )
}

/** Rows like the abandoned carts': the customer, products with pictures, when, total, an Order button. */
function SkRowsTable() {
  return (
    <div className="divide-y">
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-3">
          <div className="w-40 space-y-2"><Skeleton className="h-3.5 w-28" /><Skeleton className="h-3 w-24" /></div>
          <div className="flex min-w-0 flex-1 items-center gap-2.5"><Skeleton className="size-9 rounded-md" /><Skeleton className="h-3" style={{ width: `${40 + ((i * 17) % 30)}%` }} /></div>
          <Skeleton className="h-3 w-20 max-md:hidden" />
          <Skeleton className="h-3 w-14" />
          <SkButton w={64} className="max-md:hidden" />
        </div>
      ))}
    </div>
  )
}

function Scan() {
  return (
    <SkPage>
      <SkHeader title={130} desc={420} actions={[28]} />
      <div className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4 rounded-xl border bg-card p-4">
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1">{[0, 1, 2, 3].map((i) => <div key={i} className={cn('flex h-9 items-center justify-center rounded-lg', i === 0 && 'bg-card shadow-xs')}><Skeleton className="h-3 w-20 max-w-[60%]" /></div>)}</div>
          <div className="flex gap-2"><div className="h-10 flex-1 rounded-md border" /><Skeleton className="h-10 w-16 rounded-md" /><SkButton w={90} className="h-10" /><SkButton w={40} className="h-10" /></div>
          <div className="flex items-center gap-3 rounded-lg bg-muted/50 p-4"><Skeleton className="size-5 rounded-full" /><div className="space-y-2"><Skeleton className="h-3.5 w-48" /><Skeleton className="h-3 w-36" /></div></div>
          <div className="grid grid-cols-3 overflow-hidden rounded-xl border">{[0, 1, 2].map((i) => <div key={i} className="space-y-2 border-l p-3 first:border-l-0"><Skeleton className="h-3 w-16" /><Skeleton className="h-5 w-6" /></div>)}</div>
        </div>
        <SkCard title={70} sub={160} action={80}><SkRows n={4} pic="none" right={60} dense /></SkCard>
      </div>
    </SkPage>
  )
}

function Packing() {
  return (
    <SkPage className="mx-auto w-full max-w-4xl">
      <SkHeader title={100} desc={420} actions={[128]} />
      <SkStats n={4} />
      <div className="flex gap-2"><SkSearch wide className="flex-1" /><SkButton w={90} className="h-9" /></div>
      <SkCard title={0}><SkRows n={6} pic="square" right={80} /></SkCard>
    </SkPage>
  )
}

function Warehouse() {
  return (
    <SkPage>
      <SkHeader title={150} desc={320} actions={[96, 104]} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="relative min-h-[420px] overflow-hidden rounded-xl border bg-card">
          <div className="absolute top-3 left-3 flex gap-2"><SkSearch /><SkButton w={84} /></div>
          <div className="absolute inset-0 flex items-center justify-center gap-6">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-40 w-24 rounded-md" style={{ transform: 'skewY(-12deg)' }} />)}
          </div>
        </div>
        <SkCard title={110}><SkRows n={5} pic="square" right={0} /></SkCard>
      </div>
    </SkPage>
  )
}

function SuperEdit() {
  return (
    <SkPage>
      <SkHeader title={110} desc={460} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <SkCard title={110} sub={220}><SkSearch wide /></SkCard>
        <div className="flex min-h-[150px] flex-col items-center justify-center gap-2.5 rounded-xl border bg-card p-6"><Skeleton className="size-6 rounded-md" /><Skeleton className="h-3.5 w-28" /><Skeleton className="h-3 w-64 max-w-full" /></div>
      </div>
      <SkCard title={130}><SkRows n={4} pic="none" right={90} /></SkCard>
    </SkPage>
  )
}

function AutoPick() {
  return (
    <SkPage>
      <SkHeader title={150} desc={460} actions={[170, 120]} />
      <SkStats n={4} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <SkCard title={70} sub={200}><SkSettingRows n={1} /><SkFields n={2} className="mt-3" /><SkButton w={64} solid className="mt-4" /></SkCard>
        <SkCard title={70} sub={240}><SkTable cols={[{ w: 'flex', two: true }, 40, 60, 60, 60]} rows={3} pager={false} className="border-0" /></SkCard>
      </div>
    </SkPage>
  )
}

function CallCenter() {
  return (
    <SkPage>
      <SkHeader title={190} desc={480} actions={[120]} />
      <div className="rounded-xl border bg-card px-4"><SkSettingRows n={1} /></div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="space-y-2.5 rounded-xl border bg-card p-4">
              <div className="flex items-center gap-2"><Skeleton className="size-4 rounded" /><Skeleton className="h-3" style={{ width: 70 + ((i * 23) % 50) }} /></div>
              <Skeleton className="h-6 w-8" /><Skeleton className="h-2.5 w-32 max-w-full" />
              <Skeleton className="h-8 w-full rounded-[10px]" />
            </div>
          ))}
        </div>
        <SkCard title={100} sub={180}><div className="grid grid-cols-2 gap-2">{[0, 1, 2, 3].map((i) => <div key={i} className="space-y-2 rounded-lg border p-2.5"><Skeleton className="h-2.5 w-14" /><Skeleton className="h-5 w-6" /></div>)}</div></SkCard>
      </div>
    </SkPage>
  )
}

function CallTracking() {
  return (
    <SkPage>
      <SkHeader title={130} desc={460} actions={[150]} />
      <SkStats n={4} />
      <SkTable cols={[{ w: 120, two: true }, 50, 50, 50, 50, 60]} rows={6} pager={false} />
      <div className="grid gap-4 lg:grid-cols-2"><SkCard title={180}><SkRows n={4} pic="none" /></SkCard><SkCard title={200}><SkRows n={4} pic="none" /></SkCard></div>
    </SkPage>
  )
}

/** A printed sheet (invoice, packing slip): one white page. */
function PrintSheet() {
  return (
    <SkPage className="mx-auto max-w-3xl">
      <div className="flex justify-end gap-2"><SkButton w={80} /><SkButton w={80} solid /></div>
      <div className="space-y-6 rounded-xl border bg-card p-8">
        <div className="flex justify-between"><div className="space-y-2"><Skeleton className="h-6 w-32" /><Skeleton className="h-3 w-48" /></div><div className="space-y-2"><Skeleton className="ml-auto h-4 w-24" /><Skeleton className="h-3 w-32" /></div></div>
        <div className="grid grid-cols-2 gap-6"><SkLines n={3} /><SkLines n={3} /></div>
        <SkRows n={3} pic="none" right={70} lines={1} />
        <div className="ml-auto w-56"><SkPairs n={3} /></div>
      </div>
    </SkPage>
  )
}

/** Labels to print: sticker-sized cards in a grid. */
function Labels() {
  return (
    <SkPage>
      <div className="flex flex-wrap items-center justify-between gap-2"><Skeleton className="h-5 w-40" /><div className="flex gap-2"><SkButton w={120} /><SkButton w={90} solid /></div></div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="space-y-3 rounded-lg border bg-card p-4">
            <div className="flex justify-between"><Skeleton className="h-4 w-24" /><Skeleton className="h-4 w-16" /></div>
            <Skeleton className="h-12 w-full rounded-sm" />
            <SkLines n={3} />
            <Skeleton className="h-10 w-full rounded-sm" />
          </div>
        ))}
      </div>
    </SkPage>
  )
}

function OrderSheets() {
  return (
    <SkPage>
      <div className="flex flex-wrap items-center justify-between gap-2"><Skeleton className="h-5 w-40" /><div className="flex gap-2"><SkButton w={90} /><SkButton w={90} solid /></div></div>
      <SkTable cols={[{ w: 60 }, { w: 'flex', pic: true }, 70, 40, 60]} rows={10} pager={false} />
    </SkPage>
  )
}

function SearchPage() {
  return (
    <SkPage>
      <SkHeader title={150} desc={440} />
      <div className="flex gap-2"><SkSearch wide className="h-11 flex-1" /><SkButton w={72} className="h-11" /></div>
      <SkTabs kind="pills" tabs={t('Everything', 'Invoice', 'Mobile', 'Name', 'Tracking ID', 'Transaction')} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="space-y-2 p-2"><Skeleton className="h-3.5 w-24" /><Skeleton className="h-2.5 w-full" /><Skeleton className="h-2.5 w-2/3" /></div>)}</div>
    </SkPage>
  )
}

// ---------------------------------------------------------------- catalogue and stock

function Products() {
  return (
    <SkPage>
      <SkHeader title={110} desc={270} actions={[124]} />
      <SkStats n={4} />
      <SkTabs tabs={t('Products', 'Inactive products', 'Variations', 'Categories & brands')} />
      <SkToolbar buttons={[72, 72, 92]} />
      <SkTable check pic rows={8} cols={[{ w: 34 }, { w: 'flex', pic: true }, { w: 36 }, { w: 44, right: true }, { w: 90 }, { w: 54, right: true }, { w: 36 }, { w: 50, right: true }]} />
    </SkPage>
  )
}

function ProductEdit() {
  return (
    <SkPage>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Skeleton className="size-12 rounded-lg" />
        <div className="flex-1 space-y-2"><Skeleton className="h-3 w-20" /><Skeleton className="h-6 w-56" /><Skeleton className="h-3 w-40" /></div>
        <SkButton w={110} />
      </div>
      <TwoCol sideW={320}
        main={<>
          <SkCard title={0}><SkFields n={2} cols={2} area /></SkCard>
          <SkCard title={80}><div className="grid grid-cols-3 gap-3 sm:grid-cols-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-lg" />)}</div></SkCard>
          <SkCard title={50}><SkFields n={3} cols={3} /></SkCard>
          <SkCard title={130}><SkRows n={3} pic="none" right={90} /></SkCard>
        </>}
        side={<>
          <SkCard title={60}><SkFields n={1} /><SkSettingRows n={1} className="mt-2" /></SkCard>
          <SkCard title={70}><SkFields n={3} /></SkCard>
          <SkCard title={90}><SkSettingRows n={2} /></SkCard>
          <SkCard title={70}><SkFields n={2} cols={2} /></SkCard>
        </>}
      />
    </SkPage>
  )
}

function Inventory() {
  return (
    <SkPage>
      <SkHeader title={110} desc={420} actions={[120, 120, 110]} />
      <SkTabs tabs={t('Overview', 'Low stock alerts', 'Stock', 'Dead stock', 'ABC analysis', 'Forecast')} />
      <SkStats n={5} />
      <Skeleton className="h-3.5 w-24" />
      <SkTiles n={4} cols={4} pic="icon" />
      <SkCard title={150} action={64}><SkRows n={5} pic="square" right={70} /></SkCard>
    </SkPage>
  )
}

const MOVEMENT_COLS: SkCol[] = [{ w: 90 }, { w: 110, two: true }, { w: 70, chip: true }, { w: 36, right: true }, { w: 36, right: true }, { w: 36, right: true }, { w: 40 }, { w: 60 }, { w: 'flex' }, { w: 56 }]

function Movements() {
  return (
    <SkPage>
      <SkHeader title={170} desc={420} actions={[120]} />
      <div className="flex flex-wrap gap-2"><SkButton w={110} className="h-9" /><SkButton w={96} className="h-9" /><SkButton w={104} className="ml-auto" /></div>
      <SkTable cols={MOVEMENT_COLS} rows={10} />
    </SkPage>
  )
}

function Branches() {
  return (
    <SkPage>
      <SkHeader title={100} desc={380} actions={[110]} />
      <div className="rounded-xl border bg-card px-4"><SkSettingRows n={1} /></div>
      <SkStats n={4} />
      <SkTiles n={3} cols={3} pic="none" />
    </SkPage>
  )
}

function PurchaseEdit() {
  return (
    <SkPage>
      <SkHeader title={190} desc={200} back actions={[90, 96]} />
      <TwoCol
        main={<SkCard title={80} action={110}><SkTable cols={[{ w: 'flex', pic: true }, 50, 60, 60]} rows={3} pager={false} className="border-0" /></SkCard>}
        side={<><SkCard title={90}><SkFields n={4} /></SkCard><SkCard title={70}><SkPairs n={4} /></SkCard></>}
      />
    </SkPage>
  )
}

function Production() {
  return (
    <SkPage>
      <SkHeader title={120} desc={460} />
      <SkTabs tabs={t('Board', 'Waiting', 'In production', 'Paused', 'Quality check', 'Packing', 'Ready')} />
      <SkTiles n={6} cols={3} pic="none" />
    </SkPage>
  )
}

// ---------------------------------------------------------------- customers

function Customers() {
  return (
    <SkPage>
      <SkHeader title={120} desc={0} actions={[120]} />
      <SkTabs tabs={t('Customers', 'District map', 'Messages')} />
      <div className="flex flex-wrap items-center gap-2"><SkSearch /><SkButton w={110} className="h-9" /><SkButton w={130} className="h-9" /><SkButton w={96} className="ml-auto" /></div>
      <SkTable rows={9} cols={[{ w: 120, two: true }, { w: 40, chip: true }, { w: 30 }, { w: 80 }, { w: 60 }, { w: 60, right: true }, { w: 64 }]} />
    </SkPage>
  )
}

function CustomerDetail() {
  return (
    <SkPage>
      <SkHeader title={170} desc={200} back actions={[84, 96]} />
      <SkStats n={6} />
      <TwoCol sideW={360}
        main={<SkTable cols={[{ w: 70 }, { w: 'flex', two: true }, { w: 70, chip: true }, { w: 64, right: true }]} rows={6} />}
        side={<><SkCard title={90}><SkPairs n={5} /></SkCard><SkCard title={60}><SkLines n={3} /></SkCard></>}
      />
    </SkPage>
  )
}

// ---------------------------------------------------------------- couriers and own delivery

function Couriers() {
  return (
    <SkPage>
      <SkHeader title={110} desc={420} />
      <SkTabs tabs={t('Connections', 'Performance', 'Shipments', 'Statements', 'Webhooks', 'COD receivable')} />
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-3 rounded-xl border bg-card p-4">
            <div className="flex items-center gap-3"><Skeleton className="size-9 rounded-lg" /><div className="space-y-2"><Skeleton className="h-3.5 w-24" /><Skeleton className="h-2.5 w-20" /></div></div>
            <SkLines n={2} />
            <SkButton w={84} solid />
          </div>
        ))}
      </div>
    </SkPage>
  )
}

function CourierManagement() {
  return (
    <SkPage>
      <SkHeader title={190} desc={420} actions={[120]} />
      <SkTabs tabs={t('All parcels', 'Return management', 'Return analysis', 'Courier entry', 'Courier settings')} />
      <SkTabs kind="pills" tabs={t('In transit', 'Assigned for delivery', 'Cancelled', 'Pending entry', 'Return pending', 'Returned', 'Damage & lost', 'All')} />
      <div className="flex flex-wrap gap-2"><SkButton w={180} className="h-9" /><SkButton w={180} className="h-9" /><SkSearch /><SkButton w={110} className="h-9" /><SkButton w={110} className="h-9" /></div>
      <SkTable check rows={8} cols={[{ w: 80, two: true }, { w: 110, two: true }, { w: 70 }, { w: 90, chip: true }, { w: 60, right: true }, { w: 70 }]} />
    </SkPage>
  )
}

function CourierInvoices() {
  return (
    <SkPage>
      <SkHeader title={200} desc={460} actions={[150]} />
      <div className="flex min-h-[170px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-card p-6"><Skeleton className="size-8 rounded-lg" /><Skeleton className="h-3.5 w-48" /><Skeleton className="h-3 w-72 max-w-[70vw]" /><SkButton w={110} solid /></div>
      <SkStats n={4} />
      <div className="flex gap-2"><SkButton w={140} className="h-9" /><SkButton w={140} className="h-9" /></div>
      <SkTable cols={[{ w: 110, two: true }, 70, 80, 70, { w: 70, chip: true }, { w: 60, right: true }]} rows={5} />
    </SkPage>
  )
}

function OdPage({ active, children }: { active: number; children: ReactNode }) {
  return <SectionPage tabs={OD_TABS} active={active} title={130} desc={210} maxW>{children}</SectionPage>
}

const OD_PAGES: Record<string, () => ReactNode> = {
  'own-delivery': () => <OdPage active={0}><SkStats n={6} /><SkStats n={5} /><SkCard title={180}><SkLines n={2} /></SkCard></OdPage>,
  'own-delivery/parcels': () => <OdPage active={1}><SkToolbar date /><SkTable rows={8} cols={[{ w: 90, two: true }, { w: 110, two: true }, { w: 80, chip: true }, 80, { w: 60, right: true }]} /></OdPage>,
  'own-delivery/parcels/:id': () => <OdPage active={1}><TwoCol main={<><SkCard title={110}><SkPairs n={5} /></SkCard><SkCard title={80}><SkRows n={4} pic="none" /></SkCard></>} side={<SkCard title={90}><SkFields n={3} /></SkCard>} /></OdPage>,
  'own-delivery/approvals': () => <OdPage active={2}><SkCard title={130}><SkRows n={4} pic="round" right={120} /></SkCard></OdPage>,
  'own-delivery/dispatch': () => <OdPage active={3}><SkStats n={4} /><div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]"><SkCard title={80}><SkRows n={5} pic="round" right={0} /></SkCard><SkCard title={110} action={110}><SkRows n={6} pic="none" right={80} /></SkCard></div></OdPage>,
  'own-delivery/runs': () => <OdPage active={4}><SkTiles n={6} cols={3} pic="none" /></OdPage>,
  'own-delivery/riders': () => <OdPage active={5}><div className="flex justify-end"><SkButton w={100} solid /></div><SkTable rows={6} cols={[{ w: 120, two: true }, 90, { w: 'flex' }, { w: 70, chip: true }, { w: 60, right: true }]} /></OdPage>,
  'own-delivery/returns': () => <OdPage active={6}><div className="grid gap-4 lg:grid-cols-2"><SkCard title={130}><SkRows n={4} pic="none" right={70} /></SkCard><SkCard title={130}><SkRows n={4} pic="none" right={70} /></SkCard></div></OdPage>,
  'own-delivery/cash': () => <OdPage active={7}><SkCard title={130}><SkRows n={4} pic="round" right={90} /></SkCard><SkTable rows={6} cols={[{ w: 90 }, { w: 110, two: true }, { w: 70 }, { w: 64, right: true }]} /></OdPage>,
  'own-delivery/reports': () => <OdPage active={8}><SkToolbar search={false} date /><div className="grid gap-4 lg:grid-cols-2"><SkCard title={110}><SkPairs n={5} /></SkCard><SkCard title={110}><SkPairs n={5} /></SkCard></div><SkTable rows={6} cols={[{ w: 120, two: true }, 50, 50, 50, { w: 64, right: true }]} /></OdPage>,
  'own-delivery/settings': () => <OdPage active={9}><SkCard title={120}><SkSettingRows n={5} control="box" /></SkCard></OdPage>,
}

// ---------------------------------------------------------------- finance and reports

function FinanceDashboard() {
  return (
    <SectionPage tabs={FINANCE_TABS} active={0} title={90} desc={460}>
      <div className="flex flex-wrap items-center gap-2"><SkDate /><div className="flex flex-wrap gap-2 sm:ml-auto"><SkButton w={130} /><SkButton w={104} /><SkButton w={92} /></div></div>
      <SkStats n={8} />
      <div className="grid gap-4 lg:grid-cols-2"><SkCard title={130} sub={200}><SkPairs n={7} /></SkCard><SkCard title={140}><SkPairs n={4} /></SkCard></div>
    </SectionPage>
  )
}

function FinanceLedger() {
  return (
    <SectionPage tabs={FINANCE_TABS} active={2} title={170} desc={480} actions={[120, 116, 116]}>
      <div className="flex flex-wrap items-center gap-2"><SkTabs tabs={t('Overview', 'Expense', 'Income', 'Settings')} kind="pills" /><SkDate className="ml-auto" /></div>
      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]"><SkStats n={1} /><SkChart title={0} h={150} /></div>
      <div className="flex flex-wrap gap-2"><SkButton w={130} className="h-9" /><SkButton w={130} className="h-9" /><SkButton w={130} className="h-9" /><SkSearch /></div>
      <SkTable rows={7} cols={[{ w: 80 }, { w: 'flex', two: true }, { w: 90, chip: true }, { w: 90 }, { w: 70, right: true }]} />
    </SectionPage>
  )
}

function FinanceAccounts() {
  return (
    <SectionPage tabs={FINANCE_TABS} active={3} title={180} desc={420} actions={[120]}>
      <SkTiles n={3} cols={3} pic="icon" />
      <SkCard title={140}><SkRows n={4} pic="none" right={90} /></SkCard>
    </SectionPage>
  )
}

function FinanceCashFlow() {
  return (
    <SectionPage tabs={FINANCE_TABS} active={4} title={110} desc={460} actions={[64, 104]}>
      <SkToolbar search={false} date />
      <SkStats n={3} />
      <Charts n={4} h={160} />
      <SkTable rows={6} cols={[{ w: 90 }, 70, 70, 70, { w: 80, right: true }]} />
    </SectionPage>
  )
}

function FinancePnl() {
  return (
    <SectionPage tabs={FINANCE_TABS} active={5} title={160} desc={500} actions={[100, 160, 32]}>
      <div className="flex flex-wrap items-center gap-2"><SkTabs kind="pills" tabs={t('Today', 'Yesterday', '7D', '30D', 'This month')} /><SkDate /><SkButton w={120} className="h-9" /></div>
      <SkTabs tabs={t('Summary', 'Sales', 'Expenses', 'Channel profit', 'Delivered orders', 'Profit & sales chart', 'Statement')} />
      <SkStats n={4} />
      <div className="grid gap-4 lg:grid-cols-3"><SkCard title={130} sub={160}><SkLines n={2} /></SkCard><SkCard title={150} sub={160}><SkLines n={2} /></SkCard><SkCard title={150} sub={160}><SkLines n={2} /></SkCard></div>
      <SkCard title={120}><SkTable cols={[{ w: 'flex' }, 80, 60, 140]} rows={6} pager={false} className="border-0" /></SkCard>
    </SectionPage>
  )
}

function FinanceCodWallet() {
  return (
    <SectionPage tabs={FINANCE_TABS} active={1} title={110} desc={420} actions={[220, 84]}>
      <SkStats n={4} />
      <SkCard title={100} action={130}><SkRows n={5} pic="square" right={90} /></SkCard>
    </SectionPage>
  )
}

function FinanceRefunds() {
  return (
    <SectionPage tabs={FINANCE_TABS} active={6} title={90} desc={420}>
      <SkTabs tabs={t('Refund history', 'Unmatched advances')} />
      <SkTable rows={6} cols={[{ w: 80 }, { w: 120, two: true }, { w: 80 }, { w: 70, chip: true }, { w: 64, right: true }]} />
    </SectionPage>
  )
}

/** Reports: the list of reports on the left, the open report (filters, figures, charts) on the right. */
function Reports() {
  return (
    <SkPage>
      <SkHeader title={100} desc={380} actions={[96]} />
      <div className="grid gap-4 lg:grid-cols-[13rem_1fr]">
        <div className="space-y-1 max-lg:hidden">{Array.from({ length: 14 }, (_, i) => <div key={i} className={cn('rounded-lg px-3 py-2', i === 0 && 'bg-muted')}><Skeleton className="h-3" style={{ width: 70 + ((i * 37) % 60) }} /></div>)}</div>
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><Skeleton className="h-5 w-36" /><SkDate /></div>
          <div className="flex flex-wrap gap-2">{[110, 110, 140, 110, 90].map((w, i) => <SkButton key={i} w={w} className="h-9" />)}</div>
          <SkStats n={8} />
          <div className="grid gap-4 xl:grid-cols-2"><SkChart title={140} h={200} /><SkChart title={60} h={200} /></div>
        </div>
      </div>
    </SkPage>
  )
}

function Ads() {
  return (
    <SkPage>
      <SkHeader title={60} desc={380} actions={[110, 120]} />
      <div className="flex flex-wrap items-center gap-2"><SkTabs kind="pills" tabs={t('Dashboard', 'Campaign quality', 'Profit analysis', 'Sales & hours', 'Ad spend')} /><div className="ml-auto flex gap-2"><SkButton w={110} className="h-9" /><SkDate /></div></div>
      <SkStats n={8} />
      <Charts n={2} h={200} />
      <SkTable rows={6} cols={[{ w: 'flex', two: true }, 60, 60, 60, 60, { w: 70, right: true }]} />
    </SkPage>
  )
}

function Marketing() {
  return (
    <SkPage>
      <SkHeader title={170} desc={480} />
      <SkTabs tabs={t('Attribution & profit', 'Meta Ads', 'Campaigns & spend', 'Tracking setup')} />
      <div className="flex flex-wrap gap-2"><SkDate /><SkButton w={110} className="h-9" /><SkButton w={110} className="h-9" /></div>
      <SkStats n={5} />
      <SkTable rows={5} pager={false} cols={[{ w: 'flex' }, 40, 40, 40, 40, 40, 50, 50, { w: 60, right: true }]} />
    </SkPage>
  )
}

function Channels() {
  return (
    <SkPage className="space-y-5">
      <SkHeader title={150} desc={480} />
      <SkCard title={170} sub={420}><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="space-y-2 rounded-lg border p-3"><div className="flex items-center gap-2"><Skeleton className="size-5 rounded-md" /><Skeleton className="h-3.5 w-20" /></div><Skeleton className="h-2.5 w-full" /><Skeleton className="h-2.5 w-2/3" /></div>)}</div><SkButton w={56} solid className="mt-3" /></SkCard>
      <div className="grid gap-3 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-3 rounded-xl border bg-card p-4">
            <div className="flex items-center gap-3"><Skeleton className="size-8 rounded-lg" /><div className="space-y-2"><Skeleton className="h-3.5 w-24" /><Skeleton className="h-2.5 w-20" /></div></div>
            <SkLines n={2} />
            <Skeleton className="h-8 w-full rounded-md" />
            <div className="flex gap-2"><SkButton w={90} solid /><SkButton w={80} /></div>
          </div>
        ))}
      </div>
    </SkPage>
  )
}

function StoreSync() {
  return (
    <SkPage>
      <SkHeader title={110} desc={360} actions={[110]} />
      <SkTabs tabs={t('Overview', 'Products', 'Orders', 'Stock', 'Log')} />
      <SkStats n={4} />
      <div className="grid gap-4 lg:grid-cols-2"><SkCard title={130}><SkSettingRows n={3} /></SkCard><SkCard title={130}><SkRows n={4} pic="none" /></SkCard></div>
    </SkPage>
  )
}

function Website() {
  return (
    <SkPage>
      <SkHeader title={170} desc={420} />
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">{[0, 1].map((i) => <div key={i} className={cn('flex h-8 items-center justify-center rounded-lg', i === 0 && 'bg-card shadow-xs')}><Skeleton className="h-3 w-28" /></div>)}</div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4"><SkCard title={110} sub={320}><div className="h-10 rounded-md border" /><SkLines n={2} className="mt-3" /></SkCard><SkCard title={130} sub={280}><SkRows n={2} pic="none" right={90} /></SkCard></div>
        <SkCard title={90}><SkLines n={8} /></SkCard>
      </div>
    </SkPage>
  )
}

function Themes() {
  return (
    <SkPage>
      <SkHeader title={90} desc={300} actions={[110]} />
      <div className="overflow-hidden rounded-xl border bg-card"><Skeleton className="aspect-[16/7] w-full rounded-none" /><div className="flex items-center justify-between p-4"><div className="space-y-2"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-48" /></div><SkButton w={100} solid /></div></div>
      <Skeleton className="h-4 w-36" />
      <SkTiles n={4} cols={4} pic="photo" />
    </SkPage>
  )
}

/** The theme editor fills the screen: sections on the left, the store preview in the middle. */
function ThemeEditor() {
  return (
    <SkPage className="space-y-0">
      <div className="flex items-center justify-between gap-3 border-b pb-3"><Skeleton className="h-5 w-40" /><div className="flex gap-2"><SkButton w={90} /><SkButton w={90} solid /></div></div>
      <div className="grid min-h-[70vh] gap-0 lg:grid-cols-[280px_minmax(0,1fr)]">
        <div className="space-y-2 border-r py-3 pr-3">{Array.from({ length: 9 }, (_, i) => <div key={i} className="flex items-center gap-2 rounded-md px-2 py-2"><Skeleton className="size-4 rounded" /><Skeleton className="h-3" style={{ width: 90 + ((i * 23) % 60) }} /></div>)}</div>
        <div className="p-4"><div className="space-y-4 rounded-xl border bg-card p-4"><Skeleton className="h-8 w-full" /><Skeleton className="aspect-[16/7] w-full" /><div className="grid grid-cols-4 gap-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="aspect-square" />)}</div></div></div>
      </div>
    </SkPage>
  )
}

function Seo() {
  return (
    <SkPage>
      <SkHeader title={60} desc={420} actions={[90]} />
      <SkTabs tabs={t('Overview', 'Products, collections & pages', 'Settings', 'Redirects')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <SkCard title={80}><Skeleton className="h-9 w-24" /><Skeleton className="mt-3 h-2 w-full rounded-full" /><SkLines n={2} className="mt-3" /></SkCard>
        <SkCard title={110}><SkRows n={5} pic="none" lines={1} right={0} dense /></SkCard>
      </div>
      <SkCard title={130} action={0}><div className="mb-3 flex flex-wrap gap-2"><SkSearch /><SkButton w={110} className="h-9" /><SkButton w={100} className="h-9" /></div><SkRows n={5} pic="none" right={40} /></SkCard>
    </SkPage>
  )
}

function LabelBuilder() {
  return (
    <SkPage>
      <SkHeader title={200} desc={340} />
      <div className="flex flex-wrap items-center gap-2"><SkTabs tabs={t('Sticker label', 'Invoice')} /><SkButton w={140} className="h-9" /><SkButton w={100} className="h-9" /><div className="ml-auto flex gap-2"><SkButton w={120} /><SkButton w={80} /><SkButton w={70} solid /></div></div>
      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_300px]">
        <SkCard title={90}><SkRows n={10} pic="none" lines={1} right={0} dense /></SkCard>
        <div className="flex justify-center rounded-xl border bg-muted/40 p-6"><div className="w-[300px] space-y-3 rounded-md bg-card p-4 shadow-sm"><div className="flex justify-between"><Skeleton className="h-4 w-20" /><Skeleton className="h-6 w-16" /></div><Skeleton className="h-14 w-full rounded-sm" /><SkLines n={4} /><Skeleton className="h-14 w-full rounded-sm" /></div></div>
        <SkCard title={0}><SkTabs tabs={t('Design', 'Layers', 'Review')} className="mb-3" /><SkFields n={5} /></SkCard>
      </div>
    </SkPage>
  )
}

// ---------------------------------------------------------------- messaging

/** The inbox: the chat list beside the open chat and the customer's panel; fills the screen's height. */
/** The Messaging pages' own tab row at the top (Messages, Comments, Auto Replies, Channels). */
const MSG_TABS = <SkTabs tabs={t('Messages', 'Comments', 'Auto Replies', 'Channels')} />

function Inbox({ tabs = true }: { tabs?: boolean }) {
  return (
    <div className="space-y-3">
    {tabs && MSG_TABS}
    <div role="status" aria-label="Loading…" aria-busy="true" className="grid h-[calc(100dvh-11rem)] min-h-[420px] overflow-hidden rounded-xl border bg-card md:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_300px]">
      <span className="sr-only">Loading…</span>
      <div className="flex min-h-0 flex-col border-r">
        <div className="space-y-3 border-b p-3"><SkTabs tabs={t('All', 'Unread', 'Mine', 'Done')} /><SkSearch wide /></div>
        <div className="min-h-0 flex-1 overflow-hidden px-3"><SkRows n={10} pic="round" right={32} /></div>
      </div>
      <div className="hidden min-h-0 flex-col md:flex">
        <div className="flex items-center gap-3 border-b px-4 py-3"><Skeleton className="size-9 rounded-full" /><div className="space-y-2"><Skeleton className="h-3.5 w-32" /><Skeleton className="h-2.5 w-20" /></div><div className="ml-auto flex gap-2"><SkButton w={80} /><SkButton w={32} /></div></div>
        <div className="flex-1 space-y-4 overflow-hidden p-4">
          {[56, 40, 64, 32, 48].map((w, i) => <div key={i} className={cn('flex', i % 2 ? 'justify-end' : 'justify-start')}><Skeleton className="h-10 rounded-2xl" style={{ width: `${w}%` }} /></div>)}
        </div>
        <div className="border-t p-3"><div className="h-20 rounded-xl border bg-card" /></div>
      </div>
      <div className="hidden space-y-4 border-l p-4 xl:block">
        <div className="flex flex-col items-center gap-2"><Skeleton className="size-14 rounded-full" /><Skeleton className="h-3.5 w-28" /><Skeleton className="h-3 w-24" /></div>
        <SkPairs n={4} />
        <SkRows n={3} pic="none" right={50} />
      </div>
    </div>
    </div>
  )
}

function InboxComments() {
  return (
    <SkPage className="space-y-3">
      {MSG_TABS}
      <div className="flex flex-wrap items-center gap-2"><Skeleton className="h-6 w-28" /><div className="ml-auto flex gap-2"><SkButton w={32} /><SkButton w={32} /></div></div>
      <div className="flex flex-wrap items-center gap-2"><SkSearch /><SkButton w={70} className="h-9" /></div>
      <SkTabs kind="pills" tabs={t('All', 'Unreplied', 'Replied', 'Hidden', 'Deleted', 'Spam')} />
      <div className="grid min-h-[60vh] overflow-hidden rounded-xl border bg-card md:grid-cols-[260px_300px_minmax(0,1fr)]">
        <div className="space-y-3 border-r p-3"><Skeleton className="h-3.5 w-16" /><SkRows n={6} pic="square" right={0} /></div>
        <div className="hidden space-y-3 border-r p-3 md:block"><Skeleton className="h-3.5 w-28" /><SkRows n={6} pic="round" right={0} /></div>
        <div className="hidden items-center justify-center md:flex"><Skeleton className="h-3 w-40" /></div>
      </div>
    </SkPage>
  )
}

function InboxChannels() {
  return (
    <SkPage className="space-y-3">
      {MSG_TABS}
      <div className="space-y-2"><Skeleton className="h-5 w-24" /><Skeleton className="h-3.5 w-[420px] max-w-[85vw]" /></div>
      <SkTabs kind="pills" tabs={t('All', 'Facebook', 'Instagram', 'WhatsApp')} />
      <SkCard title={110} sub={360}><SkFields n={2} /></SkCard>
      <div className="grid gap-4 md:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="space-y-3 rounded-xl border bg-card p-4"><Skeleton className="size-7 rounded-lg" /><Skeleton className="h-3.5 w-28" /><SkLines n={2} /><Skeleton className="h-8 w-full rounded-[10px]" /></div>)}</div>
    </SkPage>
  )
}

function LiveSelling() {
  return (
    <SkPage>
      <SkHeader title={130} desc={380} actions={[120]} />
      <SkStats n={5} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]"><SkTable rows={6} cols={[{ w: 110, two: true }, { w: 60 }, { w: 'flex' }, { w: 80, chip: true }, { w: 70 }]} /><SkCard title={110}><SkRows n={5} pic="none" right={50} /></SkCard></div>
    </SkPage>
  )
}

/** Tickets: the title, the two tabs, then the list (chips, search, rows with a photo) beside the open ticket. */
function Tickets() {
  return (
    <SkPage>
      <SkHeader title={90} desc={420} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <SkCard title={0}><SkRows n={6} pic="square" right={30} /></SkCard>
        <div className="space-y-4 max-lg:hidden"><SkCard title={140} sub={220}><SkRows n={2} pic="none" right={0} /></SkCard><SkCard title={120}><SkRows n={3} pic="square" right={50} /></SkCard></div>
      </div>
    </SkPage>
  )
}

/** A messaging channel page's title line: its logo, the name and its controls on the right. */
function ChannelHead({ title, actions }: { title: number; actions: number[] }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-2"><div className="flex items-center gap-2"><Skeleton className="size-5 rounded-md" /><Skeleton className="h-6 sm:h-7" style={{ width: title }} /></div><Skeleton className="h-3.5 w-80 max-w-[80vw]" /></div>
      <div className="flex gap-2">{actions.map((w, i) => <SkButton key={i} w={w} solid={i === actions.length - 1} />)}</div>
    </div>
  )
}

/** Email and WhatsApp: the setup steps, the tabs, then the messages with their switches. */
function SetupSteps({ n }: { n: number }) {
  return (
    <SkCard title={160} sub={60}>
      <div className="divide-y">{Array.from({ length: n }, (_, i) => <div key={i} className="flex items-center gap-3 py-3"><Skeleton className="size-5 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3.5" style={{ width: 160 + ((i * 41) % 90) }} /><Skeleton className="h-2.5" style={{ width: 240 + ((i * 29) % 120) }} /></div><SkButton w={90 + ((i * 17) % 40)} /></div>)}</div>
    </SkCard>
  )
}

function SmsPage() {
  return (
    <SkPage>
      <ChannelHead title={60} actions={[110, 130]} />
      <SkTabs tabs={t('Overview', 'Automations', 'Messages')} />
      <SkCard title={140}><SkPairs n={2} /></SkCard>
      <SkToolbar search={false} date />
      <SkStats n={4} />
      <SkCard title={0}><SkRows n={4} pic="none" right={70} /></SkCard>
    </SkPage>
  )
}

function EmailPage() {
  return (
    <SkPage>
      <ChannelHead title={70} actions={[160]} />
      <SetupSteps n={5} />
      <SkTabs tabs={t('Notifications', 'Sending', 'Design', 'Activity')} />
      <SkCard title={110}><SkSettingRows n={6} /></SkCard>
    </SkPage>
  )
}

function WhatsAppPage() {
  return (
    <SkPage>
      <ChannelHead title={110} actions={[180]} />
      <SetupSteps n={6} />
      <SkTabs tabs={t('Messages', 'Setup', 'Activity')} />
      <SkCard title={110}><SkSettingRows n={6} /></SkCard>
    </SkPage>
  )
}

function TemplateEdit() {
  return (
    <SkPage>
      <SkHeader title={210} desc={300} back actions={[96]} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <SkCard title={90}><SkSettingRows n={2} /><SkFields n={1} className="mt-3" /><Skeleton className="mt-4 h-48 w-full rounded-md" /></SkCard>
        <SkCard title={70}><div className="space-y-3 rounded-lg border p-4"><Skeleton className="h-5 w-32" /><SkLines n={6} /><Skeleton className="h-9 w-32 rounded-md" /></div></SkCard>
      </div>
    </SkPage>
  )
}

function AutoReplies() {
  return (
    <SkPage className="space-y-3">
      {MSG_TABS}
      <ChannelHead title={130} actions={[110, 140]} />
      <SkTabs tabs={t('Auto Replies', 'Channels', 'Auto follow-up', 'Moderation', 'Activity')} />
      <Skeleton className="h-12 w-full rounded-xl" />
      <div className="grid gap-4 md:grid-cols-[300px_minmax(0,1fr)]"><SkCard title={0}><SkRows n={4} pic="none" right={30} /></SkCard><div className="flex min-h-[200px] items-center justify-center rounded-xl border bg-card"><Skeleton className="h-3 w-48" /></div></div>
    </SkPage>
  )
}

// ---------------------------------------------------------------- AI Messaging

/** An AI Messaging page of figures: its head, one or more strips and a card or table. */
function AiFigures({ strips = [6], table, date = true }: { strips?: number[]; table?: SkCol[]; date?: boolean }) {
  return (
    <SkPage>
      <AiHead right={date ? [<SkDate key="d" />] : []} />
      {strips.map((n, i) => <SkStats key={i} n={n} />)}
      {table ? <SkTable cols={table} rows={6} /> : <Charts n={2} h={180} />}
    </SkPage>
  )
}

function AiDashboard() {
  return (
    <SkPage>
      <AiHead title={120} right={[<SkDate key="d" />]} />
      <SkStats n={6} />
      <div className="grid gap-4 lg:grid-cols-2"><SkStats n={4} /><SkStats n={4} /></div>
      <div className="grid gap-4 lg:grid-cols-2"><SkStats n={4} /><SkStats n={4} /></div>
      <SkStats n={6} />
    </SkPage>
  )
}

function AiSettingsPage({ cards = [4, 3, 4] }: { cards?: number[] }) {
  return (
    <SkPage>
      <AiHead />
      {cards.map((n, i) => <SkCard key={i} title={150} sub={260}><SkSettingRows n={n} control={i === 1 ? 'box' : 'switch'} /></SkCard>)}
    </SkPage>
  )
}

/** A chat page with a column beside it (Fullfilio AI test chat, AI Agent Builder). */
function AiChat({ side = true }: { side?: boolean }) {
  return (
    <SkPage>
      <AiHead />
      <div className={cn('grid gap-4', side && 'lg:grid-cols-[minmax(0,1fr)_320px]')}>
        <div className="flex min-h-[60vh] flex-col rounded-xl border bg-card">
          <div className="flex-1 space-y-4 p-4">{[52, 36, 60, 30].map((w, i) => <div key={i} className={cn('flex', i % 2 ? 'justify-start' : 'justify-end')}><Skeleton className="h-10 rounded-2xl" style={{ width: `${w}%` }} /></div>)}</div>
          <div className="space-y-3 border-t p-3"><SkTabs kind="pills" tabs={t('Apnader ki ki product ache?', 'Delivery charge koto?', 'Ami order korte chai')} /><div className="h-11 rounded-xl border bg-card" /></div>
        </div>
        {side && <SkCard title={110}><SkRows n={7} pic="none" lines={1} right={18} dense /></SkCard>}
      </div>
    </SkPage>
  )
}

function AiList({ cols, stats = 0, search = true }: { cols: SkCol[]; stats?: number; search?: boolean }) {
  return (
    <SkPage>
      <AiHead right={search ? [<SkSearch key="s" />] : []} />
      {stats > 0 && <SkStats n={stats} />}
      <SkTable cols={cols} rows={8} />
    </SkPage>
  )
}

// ---------------------------------------------------------------- settings, team and help

/** Settings: the sections listed on the left, the open one's rows on the right (the list alone on a phone). */
function SettingsPage() {
  return (
    <SkPage>
      <SkHeader title={100} desc={280} />
      <div className="grid overflow-hidden rounded-xl border bg-card lg:grid-cols-[260px_minmax(0,1fr)]">
        <div className="space-y-1 p-2 lg:border-r">{Array.from({ length: 13 }, (_, i) => <div key={i} className={cn('flex items-center gap-3 rounded-lg px-3 py-2.5', i === 0 && 'lg:bg-muted')}><Skeleton className="size-4 rounded" /><Skeleton className="h-3" style={{ width: 80 + ((i * 29) % 60) }} /></div>)}</div>
        <div className="hidden p-5 lg:block"><Skeleton className="h-5 w-40" /><Skeleton className="mt-2 h-3 w-72" /><SkSettingRows n={6} control="box" className="mt-4" /></div>
      </div>
    </SkPage>
  )
}

function Users() {
  return (
    <SkPage>
      <SkHeader title={130} desc={420} />
      <SkTabs tabs={t('Staff', 'Roles & permissions')} />
      <div className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap gap-2"><div className="h-9 min-w-0 flex-1 rounded-md border" /><SkButton w={110} className="h-9" /><SkButton w={80} solid className="h-9" /></div>
        <Skeleton className="mt-5 h-3.5 w-36" />
        <SkRows n={6} pic="round" right={100} className="mt-2" />
        <div className="mt-2 flex items-center justify-between border-t pt-4"><SkLines n={1} className="w-60" /><SkButton w={96} /></div>
      </div>
    </SkPage>
  )
}

/** The time card staff check in with (the HR pages and a staff member's own day). */
function TimeCard() {
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex justify-between"><Skeleton className="h-3 w-24" /><Skeleton className="h-3 w-16" /></div>
      <Skeleton className="h-10 w-28" />
      <Skeleton className="h-3 w-36" />
      <SkButton w={92} solid className="mt-2" />
    </div>
  )
}

function Hr({ active }: { active: number }) {
  return (
    <SectionPage tabs={HR_TABS} active={active} title={170} desc={380} actions={[110]}>
      {active === 0 ? <>
        <SkCard title={0}><SkRows n={5} pic="round" right={90} dense /></SkCard>
        <Skeleton className="h-11 w-full rounded-xl" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]"><SkChart title={90} h={180} /><TimeCard /></div>
        <div className="grid gap-4 lg:grid-cols-2"><SkCard title={60} action={90}><SkRows n={3} pic="round" right={60} /></SkCard><SkCard title={100} action={90}><SkRows n={3} pic="none" right={60} /></SkCard></div>
      </> : active === 1 ? <>
        <div className="grid gap-4 lg:grid-cols-[400px_minmax(0,1fr)]"><TimeCard /><SkStats n={4} /></div>
        <SkCard title={60}><SkLines n={2} /></SkCard>
        <SkTabs kind="pills" tabs={t('All', 'Present', 'Late', 'Not in', 'Absent', 'Leave', 'Off')} />
        <SkTable rows={6} pager={false} cols={[{ w: 120, two: true }, 80, 50, 50, 50, 50, 50, { w: 60, chip: true }]} />
      </> : active === 6 ? (
        <div className="grid gap-4 lg:grid-cols-2">{[5, 4, 3, 3].map((n, i) => <SkCard key={i} title={130} sub={220}><SkSettingRows n={n} control={i === 1 ? 'box' : 'switch'} /></SkCard>)}</div>
      ) : <>
        <div className="flex flex-wrap gap-2"><SkDate /><SkTabs kind="pills" tabs={t('All', 'Present', 'Late', 'Absent', 'On leave')} /></div>
        <SkTable rows={8} cols={[{ w: 130, two: true }, 60, 60, 60, { w: 70, chip: true }, { w: 60, right: true }]} />
      </>}
    </SectionPage>
  )
}

function LogPage() {
  return (
    <SkPage>
      <SkHeader title={110} desc={420} actions={[110]} />
      <SkCard title={160} sub={360} />
      <div className="flex flex-wrap gap-2"><SkSearch /><SkButton w={120} className="h-9" /><SkButton w={110} className="h-9" /><SkButton w={90} className="h-9" /></div>
      <SkTable rows={10} cols={[{ w: 16 }, { w: 110 }, { w: 120, two: true }, { w: 130 }, { w: 'flex' }, { w: 60 }]} />
    </SkPage>
  )
}

function Account() {
  return (
    <SkPage>
      <SkHeader title={150} desc={200} actions={[90]} />
      <SkCard title={100}><div className="mb-4 flex items-center gap-4"><Skeleton className="size-14 rounded-full" /><div className="space-y-2"><Skeleton className="h-4 w-36" /><Skeleton className="h-3 w-44" /></div></div><SkFields n={2} cols={2} /></SkCard>
      <SkCard title={140}><SkSettingRows n={3} /></SkCard>
      <SkCard title={120}><SkSettingRows n={2} control="button" /></SkCard>
    </SkPage>
  )
}

function Help() {
  return (
    <SkPage>
      <SkHeader title={120} desc={420} />
      <SkSearch />
      <SkTiles n={3} cols={3} pic="icon" />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">{[4, 2, 2].map((n, i) => <div key={i} className="space-y-2"><Skeleton className="h-3 w-16" /><div className="rounded-xl border bg-card px-4"><SkRows n={n} pic="none" lines={1} right={14} /></div></div>)}</div>
        <div className="space-y-4"><SkCard title={70}><SkLines n={2} /><SkRows n={2} pic="square" right={0} lines={1} className="mt-2" /></SkCard><SkCard title={80}><SkPairs n={5} /></SkCard></div>
      </div>
    </SkPage>
  )
}

function Updates() {
  return (
    <SkPage>
      <SkHeader title={90} desc={300} />
      <div className="flex flex-wrap items-center justify-between gap-2"><SkTabs kind="pills" tabs={t('All', 'New', 'Improved', 'Fixed')} /><SkSearch /></div>
      {[0, 1, 2].map((i) => <div key={i} className="space-y-2"><Skeleton className="h-3 w-20" /><SkCard title={260} sub={90}><SkLines n={3} /></SkCard></div>)}
    </SkPage>
  )
}

function Support() {
  return (
    <SkPage>
      <SkHeader title={150} desc={320} actions={[120]} />
      <SkStats n={4} />
      <SkTabs tabs={t('Open', 'Answered', 'Closed', 'All')} />
      <SkCard title={0}><SkRows n={6} pic="none" right={80} /></SkCard>
    </SkPage>
  )
}

function Pbx() {
  return (
    <SkPage>
      <ChannelHead title={150} actions={[]} />
      <SkStats n={4} />
      <SkTabs kind="pills" tabs={t('Before calling', 'Number connected', 'Package active', 'You have an extension')} />
      <SkTabs tabs={t('Package & recharge', 'Call agents', 'Call logs', 'Recording & Tune', 'My Setup', 'Missed & Callback', 'Reports')} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]"><SkCard title={80} sub={260}><SkTable cols={[{ w: 'flex' }, 60, 50, 50, 40]} rows={5} pager={false} className="border-0" /></SkCard><SkCard title={80} sub={200}><div className="flex gap-2">{[0, 1, 2, 3].map((i) => <SkButton key={i} w={48} />)}</div><SkButton w={140} solid className="mt-4" /></SkCard></div>
    </SkPage>
  )
}

function Billing() {
  return (
    <SkPage>
      <SkHeader title={180} desc={0} />
      <SkStats n={5} />
      <SkTabs tabs={t('Overview', 'Buy credits', 'History', 'Plan & features')} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]"><SkCard title={110} sub={200} action={90}><SkPairs n={4} /></SkCard><SkCard title={90}><SkRows n={3} pic="none" right={60} /></SkCard></div>
    </SkPage>
  )
}

function Apps() {
  return (
    <SkPage>
      <SkHeader title={160} desc={420} />
      <SkStats n={3} />
      {[3, 4, 3].map((n, i) => <div key={i} className="space-y-3"><Skeleton className="h-3.5 w-24" /><SkTiles n={n} cols={3} pic="icon" /></div>)}
    </SkPage>
  )
}

// ---------------------------------------------------------------- the list

const TABLE_FALLBACK: SkCol[] = [{ w: 120, two: true }, { w: 'flex' }, { w: 80, chip: true }, { w: 64, right: true }]

/** Path patterns (under /admin) and the skeleton each shows. The first that matches wins. */
const PAGES: Array<[string, () => ReactNode]> = [
  ['', () => <Dashboard />],
  ['search', () => <SearchPage />],
  ['orders', () => <AllOrders />],
  ['orders/web', () => <WebOrders />],
  ['orders/approved', () => <ApprovedOrders />],
  ['orders/exchanges', () => <ListPage title={110} desc={420} actions={[120]} toolbar={false} above={<PillsAndSearch tabs={t('Open', 'To book', 'On its way', 'Coming back', 'Received', 'Not done', 'All')} />} cols={[{ w: 80, two: true }, { w: 120, two: true }, { w: 'flex', pic: true }, { w: 80, chip: true }, { w: 70 }]} pic />],
  ['orders/new', () => <NewOrder />],
  ['orders/incomplete/:id', () => <OrderDetail />],
  ['orders/fraud', () => <ListPage title={130} desc={420} toolbar={false} above={<div className="flex flex-wrap items-center justify-between gap-2"><SkTabs tabs={t('Needs review', 'Waiting for advance', 'Rejected', 'All')} /><SkButton w={130} className="h-9" /></div>} cols={[{ w: 80, two: true }, { w: 120, two: true }, { w: 90, chip: true }, { w: 'flex' }, { w: 64, right: true }, { w: 90 }]} />],
  ['orders/super-edit', () => <SuperEdit />],
  ['orders/block-list', () => <ListPage title={170} desc={480} actions={[80]} toolbar={false} above={<div className="flex flex-wrap items-center gap-2"><SkTabs kind="pills" tabs={t('Active', 'Expired', 'Unblocked', 'All')} /><SkButton w={130} className="h-9" /><SkSearch /></div>} cols={[{ w: 120 }, { w: 'flex' }, { w: 90 }, { w: 60 }]} />],
  ['orders/auto-pick', () => <AutoPick />],
  ['orders/call-center', () => <CallCenter />],
  ['orders/calls', () => <CallTracking />],
  ['orders/abandoned', () => <Abandoned />],
  ['orders/dashboard', () => <OrdersDashboard />],
  ['orders/:id/edit', () => <OrderEdit />],
  ['orders/:id/invoice', () => <PrintSheet />],
  ['orders/:id/packing-slip', () => <PrintSheet />],
  ['orders/sheets', () => <OrderSheets />],
  ['orders/:id', () => <OrderDetail />],
  ['labels', () => <Labels />],
  ['scan', () => <Scan />],
  ['packing', () => <Packing />],
  ['warehouse', () => <Warehouse />],
  ['products', () => <Products />],
  ['products/new', () => <ProductEdit />],
  ['products/:id', () => <ProductEdit />],
  ['inventory', () => <Inventory />],
  ['inventory/movements', () => <Movements />],
  ['inventory/adjustments', () => <Movements />],
  ['inventory/branches', () => <Branches />],
  ['inventory/branches/setup', () => <ListPage title={190} desc={320} cols={[{ w: 'flex', pic: true }, { w: 60 }, { w: 60 }, { w: 60 }]} pic />],
  ['purchases', () => <ListPage title={110} desc={320} actions={[150]} tabs={t('Purchase orders', 'Suppliers')} toolbar={false} cols={[{ w: 80 }, { w: 120, two: true }, { w: 90 }, { w: 80, chip: true }, { w: 70, right: true }]} />],
  ['purchases/new', () => <PurchaseEdit />],
  ['purchases/:id', () => <PurchaseEdit />],
  ['production', () => <Production />],
  ['production/:id', () => <FormPage cards={[4, 2]} />],
  ['customers', () => <Customers />],
  ['customers/:id', () => <CustomerDetail />],
  ['couriers', () => <Couriers />],
  ...Object.entries(OD_PAGES),
  ['courier-management', () => <CourierManagement />],
  ['courier-invoices', () => <CourierInvoices />],
  ['store/sync', () => <StoreSync />],
  ['store/shopify-sync', () => <StoreSync />],
  ['store/website', () => <Website />],
  ['label-builder', () => <LabelBuilder />],
  ['finance', () => <FinanceDashboard />],
  ['finance/income-expense', () => <FinanceLedger />],
  ['finance/income', () => <FinanceLedger />],
  ['finance/expenses', () => <FinanceLedger />],
  ['finance/accounts', () => <FinanceAccounts />],
  ['finance/refunds', () => <FinanceRefunds />],
  ['finance/profit-loss', () => <FinancePnl />],
  ['finance/cash-flow', () => <FinanceCashFlow />],
  ['finance/cod-wallet', () => <FinanceCodWallet />],
  ['reports', () => <Reports />],
  ['ads', () => <Ads />],
  ['channels', () => <Channels />],
  ['store/theme', () => <Themes />],
  ['store/theme/editor', () => <ThemeEditor />],
  ['store/seo', () => <Seo />],
  ['marketing', () => <Marketing />],
  ['marketing/tiktok', () => <Marketing />],
  ['marketing/google', () => <Marketing />],
  ['sms', () => <SmsPage />],
  ['email', () => <EmailPage />],
  ['whatsapp', () => <WhatsAppPage />],
  ['email/:id', () => <TemplateEdit />],
  ['whatsapp/:id', () => <TemplateEdit />],
  ['inbox', () => <Inbox />],
  ['inbox/channels', () => <InboxChannels />],
  ['inbox/comments', () => <InboxComments />],
  ['inbox/live', () => <LiveSelling />],
  ['tickets', () => <Tickets />],
  ['inbox/auto-replies', () => <AutoReplies />],
  ['inbox/meta-callback', () => <SkPage className="mx-auto max-w-xl"><SkCard title={180} sub={260}><SkRows n={3} pic="round" right={20} /></SkCard></SkPage>],
  ['ai', () => <AiDashboard />],
  ['ai/inbox', () => <Inbox tabs={false} />],
  ['ai/tickets', () => <Tickets />],
  ['ai/controls', () => <AiSettingsPage cards={[2, 4, 4]} />],
  ['ai/versions', () => <AiList search={false} cols={[{ w: 120, two: true }, { w: 80, chip: true }, { w: 'flex' }, { w: 90 }, { w: 40 }]} />],
  ['ai/meta-ads', () => <AiFigures strips={[6]} table={[{ w: 'flex', two: true }, 50, 50, 50, { w: 64, right: true }]} />],
  ['ai/meta-conversations', () => <AiFigures strips={[6]} table={[{ w: 120, two: true }, { w: 'flex' }, 60, { w: 70, chip: true }]} />],
  ['ai/performance', () => <AiFigures strips={[6, 5]} />],
  ['ai/leads', () => <AiList cols={[{ w: 120, two: true }, { w: 80, chip: true }, { w: 'flex' }, { w: 80 }, { w: 70 }]} />],
  ['ai/orders', () => <AiFigures strips={[5]} table={[{ w: 80 }, { w: 120, two: true }, { w: 'flex' }, { w: 80, chip: true }, { w: 64, right: true }]} />],
  ['ai/contacts', () => <AiList stats={3} cols={[{ w: 130, two: true }, { w: 80 }, { w: 'flex' }, { w: 70 }]} />],
  ['ai/segments', () => <SkPage><AiHead right={[<SkButton key="b" w={120} solid />]} /><SkTiles n={6} cols={3} pic="none" /></SkPage>],
  ['ai/broadcast', () => <SkPage><AiHead right={[<SkButton key="b" w={130} solid />]} /><div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]"><SkCard title={120}><SkFields n={3} area /></SkCard><SkCard title={100}><SkRows n={5} pic="none" right={60} /></SkCard></div></SkPage>],
  ['ai/team', () => <AiFigures strips={[5]} date={false} table={[{ w: 130, two: true }, 50, 50, 50, { w: 64, right: true }]} />],
  ['ai/assignment', () => <AiSettingsPage cards={[3, 4]} />],
  ['ai/team-performance', () => <AiFigures strips={[5]} table={[{ w: 130, two: true }, 50, 50, 60, { w: 64, right: true }]} />],
  ['ai/business', () => <SkPage><AiHead /><SkTabs tabs={t('Business', 'Hours', 'Booking rules', 'Services', 'Bookings')} /><SkCard title={130}><SkFields n={6} cols={2} /></SkCard></SkPage>],
  ['ai/credits', () => <SkPage><AiHead /><SkStats n={5} /><SkTiles n={2} cols={2} pic="none" /><SkCard title={110}><SkRows n={5} pic="none" right={70} /></SkCard></SkPage>],
  ['ai/billing', () => <SkPage><AiHead /><SkTiles n={2} cols={2} pic="none" h={180} /><SkCard title={110}><SkRows n={4} pic="none" right={70} /></SkCard></SkPage>],
  ['ai/builder', () => <AiChat />],
  ['ai/trainer', () => <SkPage><AiHead /><SkCard title={150} action={40}><SkRows n={6} pic="round" right={40} /></SkCard><SkTabs tabs={t('Teach by chatting', 'Full check', 'Answers', 'Photos')} /><SkCard title={140}><SkFields n={1} area /></SkCard></SkPage>],
  ['ai/chat-reply', () => <AiChat />],
  ['ai/comment-reply', () => <SkPage><AiHead /><SkStats n={4} /><SkCard title={150} sub={260}><SkSettingRows n={4} /></SkCard><SkCard title={110}><SkRows n={4} pic="square" right={70} /></SkCard></SkPage>],
  ['ai/knowledge', () => <SkPage><AiHead /><SkTabs tabs={t('Approved answers', 'Knowledge files', 'Trained images', 'Questions it could not answer')} /><SkTable cols={[{ w: 'flex', two: true }, { w: 90, chip: true }, { w: 80 }, { w: 40 }]} rows={7} /></SkPage>],
  ['ai/product-map', () => <SkPage><AiHead right={[<SkButton key="a" w={130} />, <SkButton key="b" w={80} solid />]} /><div className="grid gap-4 lg:grid-cols-3">{[0, 1, 2].map((i) => <SkCard key={i} title={100} sub={160}><SkRows n={4} pic="square" right={0} /></SkCard>)}</div></SkPage>],
  ['ai/auto-funnel', () => <SkPage><AiHead right={[<SkButton key="b" w={140} solid />]} /><SkCard title={120}><SkSettingRows n={5} /></SkCard></SkPage>],
  ['ai/reports', () => <AiFigures strips={[5]} />],
  ['coupons', () => <ListPage title={90} desc={420} actions={[130]} toolbar={false} above={<SkButton w={130} className="h-9" />} cols={[{ w: 90 }, { w: 'flex' }, { w: 70 }, { w: 60 }, { w: 80, chip: true }, { w: 40 }]} />],
  ['settings', () => <SettingsPage />],
  ['settings/devices', () => <SkPage><SkHeader title={170} desc={360} /><SkCard title={0}><SkSettingRows n={2} /></SkCard><SkStats n={4} /><SkTabs tabs={t('Waiting', 'Approved', 'Blocked')} /><SkCard title={0}><SkRows n={5} pic="square" right={110} /></SkCard></SkPage>],
  ['settings/billing', () => <Billing />],
  ['settings/apps', () => <Apps />],
  ['settings/pbx', () => <SettingsCards cards={[4, 3, 3]} />],
  ['settings/voicedrive-pbx', () => <Pbx />],
  ['settings/developers', () => <SkPage><SkHeader title={120} desc={460} back /><div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">{[0, 1, 2].map((i) => <div key={i} className={cn('flex h-8 items-center justify-center rounded-lg', i === 0 && 'bg-card shadow-xs')}><Skeleton className="h-3 w-20" /></div>)}</div><SkCard title={70} sub={300} action={110} /><SkTable cols={[{ w: 120, two: true }, { w: 'flex' }, { w: 80 }, { w: 70, chip: true }]} rows={4} /></SkPage>],
  ['help', () => <Help />],
  ['updates', () => <Updates />],
  ['announcements', () => <SkPage><SkHeader title={220} desc={320} /><SkCard title={0}><SkRows n={3} pic="none" right={70} /></SkCard><SkCard title={110} sub={360}><SkSettingRows n={3} /></SkCard></SkPage>],
  ['support/bugs', () => <Support />],
  ['support/feedback', () => <Support />],
  ['status', () => <SkPage><SkHeader title={150} desc={360} actions={[100]} /><Skeleton className="h-14 w-full rounded-xl" /><SkCard title={70} sub={320}><SkRows n={7} pic="round" right={80} /></SkCard><SkCard title={120} sub={300}><SkRows n={3} pic="round" right={80} /></SkCard></SkPage>],
  ['users', () => <Users />],
  ['hr', () => <Hr active={0} />],
  ['hr/attendance', () => <Hr active={1} />],
  ['hr/report', () => <Hr active={2} />],
  ['hr/requests', () => <Hr active={3} />],
  ['hr/shifts', () => <Hr active={4} />],
  ['hr/departments', () => <Hr active={5} />],
  ['hr/settings', () => <Hr active={6} />],
  ['audit-logs', () => <LogPage />],
  ['system-logs', () => <LogPage />],
  ['account', () => <Account />],
]

/** The skeleton of an admin page (pathname like /admin/orders/approved); the plain list page when it has none. */
export function adminSkeleton(pathname: string): () => ReactNode {
  const path = pathname.replace(/\/+$/, '') || '/admin'
  for (const [pattern, shape] of PAGES) if (matchPath({ path: `/admin${pattern ? `/${pattern}` : ''}`, end: true }, path)) return shape
  return () => <ListPage cols={TABLE_FALLBACK} />
}

/** True when the page has a skeleton of its own (not the plain list page). */
export function hasOwnSkeleton(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/admin'
  return PAGES.some(([pattern]) => matchPath({ path: `/admin${pattern ? `/${pattern}` : ''}`, end: true }, path))
}

/** The skeleton of the page at `path` (default: the page open now). */
export function PageSkeleton({ path }: { path?: string }) {
  const { pathname } = useLocation()
  const Shape = adminSkeleton(path ?? pathname)
  // data-skeleton: when the page's content takes its place, the two crossfade (useSkeletonHandoff in the layout).
  return <div className="contents" data-skeleton><Shape /></div>
}

/**
 * What a whole page shows while its first data loads: its own skeleton, the same one the menu click showed, so the
 * page does not change shape between the click and its content.
 */
export function PageLoading() {
  return <PageSkeleton />
}
