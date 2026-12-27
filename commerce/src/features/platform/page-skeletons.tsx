import type { ReactNode } from 'react'
import { matchPath, useLocation } from 'react-router'
import {
  SkButton, SkCard, SkChart, SkFields, SkHeader, SkPage, SkPairs, SkRows, SkSearch, SkSettingRows, SkStats, SkTable,
  SkTabs, SkTiles, SkToolbar, type SkCol,
} from '@/components/common/skeletons'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Each Super Admin page's loading screen in that page's own layout, like the store admin's (features/shell/
 * page-skeletons.tsx): shown after a menu click while the page's code arrives, and by a page while its first data loads.
 */

const t = (...labels: string[]) => labels.map((l) => Math.max(18, Math.round(l.length * 6.6)))

const STORE_COLS: SkCol[] = [{ w: 40 }, { w: 140, two: true }, { w: 70, chip: true }, { w: 80 }, { w: 60, right: true }, { w: 80 }]

/** Title, then the tab row, figures and a body. */
function Page({ title = 170, desc = 320, actions = [], tabs, stats = 0, children }: { title?: number; desc?: number; actions?: number[]; tabs?: number[]; stats?: number; children: ReactNode }) {
  return (
    <SkPage>
      <SkHeader title={title} desc={desc} actions={actions} />
      {tabs && <SkTabs tabs={tabs} />}
      {stats > 0 && <SkStats n={stats} />}
      {children}
    </SkPage>
  )
}

const PAGES: Array<[string, () => ReactNode]> = [
  ['', () => <Page title={120} desc={260} actions={[210]} stats={6}><div className="grid gap-4 lg:grid-cols-2"><SkChart title={120} h={200} /><SkChart title={140} h={200} /></div><SkCard title={130}><SkRows n={5} pic="round" right={80} /></SkCard></Page>],
  ['merchants', () => <Page title={120} desc={280} actions={[130]}><SkToolbar buttons={[110, 110]} /><SkTable cols={STORE_COLS} rows={10} /></Page>],
  ['live', () => <Page title={170} desc={300}><SkStats n={5} /><SkStats n={5} /><div className="grid gap-4 lg:grid-cols-2"><SkCard title={120}><SkRows n={5} pic="none" right={60} /></SkCard><SkCard title={120}><SkRows n={5} pic="none" right={60} /></SkCard></div></Page>],
  ['store-health', () => <Page title={130} desc={360} stats={4}><div className="flex flex-wrap items-center gap-2"><SkTabs tabs={t('Needs a call', 'Upgrade chances', 'All stores')} /><SkSearch className="ml-auto" /></div><SkCard title={0}><SkRows n={8} pic="round" right={110} /></SkCard></Page>],
  ['ai-chats', () => <Page title={100} desc={340}><div className="grid min-h-[60vh] overflow-hidden rounded-xl border bg-card md:grid-cols-[340px_minmax(0,1fr)]"><div className="space-y-3 border-r p-3"><SkSearch wide /><SkRows n={9} pic="round" right={40} /></div><div className="hidden space-y-4 p-4 md:block">{[50, 34, 60, 40].map((w, i) => <div key={i} className={i % 2 ? 'flex justify-end' : 'flex'}><Skeleton className="h-10 rounded-2xl" style={{ width: `${w}%` }} /></div>)}</div></div></Page>],
  ['domains', () => <Page title={100} desc={300} stats={4}><SkToolbar /><SkTable cols={[{ w: 150, two: true }, { w: 120 }, { w: 80, chip: true }, { w: 80 }, { w: 60 }]} rows={8} /></Page>],
  ['merchants/new', () => <SkPage className="mx-auto max-w-4xl"><SkHeader title={150} desc={280} back /><SkCard title={110}><SkFields n={4} cols={2} /></SkCard><SkCard title={90}><SkFields n={3} cols={2} /></SkCard><SkCard title={120}><SkFields n={2} cols={2} area /></SkCard></SkPage>],
  ['merchants/:id', () => <SkPage><SkHeader title={220} desc={260} back actions={[110, 96, 90]} /><SkTabs tabs={t('Overview', 'Billing', 'Features', 'Credits', 'Support', 'Notes', 'Danger zone')} /><SkStats n={6} /><div className="grid gap-4 lg:grid-cols-2"><SkCard title={110}><SkPairs n={6} /></SkCard><SkCard title={110}><SkPairs n={6} /></SkCard></div></SkPage>],
  ['employees', () => <Page title={190} desc={300} actions={[130]} tabs={t('Employees', 'Roles', 'Approvals')}><SkTable cols={[{ w: 150, two: true }, { w: 90, chip: true }, { w: 'flex' }, { w: 80 }]} rows={8} /></Page>],
  ['subscriptions', () => <Page title={200} desc={300} tabs={t('Plans', 'Add-ons', 'Rules')} stats={4}><SkTiles n={4} cols={4} pic="none" h={220} /></Page>],
  ['billing', () => <Page title={80} desc={300} tabs={t('Overview', 'Invoices', 'Payments', 'Prices', 'Gateways', 'Sign-ups')} stats={5}><SkToolbar date /><SkTable cols={[{ w: 90 }, { w: 140, two: true }, { w: 70, chip: true }, { w: 80 }, { w: 70, right: true }]} rows={8} /></Page>],
  ['finance', () => <Page title={190} desc={300} actions={[120]}><SkToolbar search={false} date /><SkStats n={4} /><div className="grid gap-4 lg:grid-cols-2"><SkChart title={120} h={180} /><SkCard title={120}><SkPairs n={6} /></SkCard></div><SkTable cols={[{ w: 90 }, { w: 'flex', two: true }, { w: 90, chip: true }, { w: 70, right: true }]} rows={6} /></Page>],
  ['credits', () => <Page title={170} desc={300} tabs={t('Wallets', 'Packages', 'AI replies', 'Grants')} stats={4}><SkToolbar /><SkTable cols={STORE_COLS} rows={8} /></Page>],
  ['sms', () => <Page title={170} desc={300} tabs={t('Overview', 'Senders', 'Packages', 'Logs')}><div className="grid gap-4 lg:grid-cols-2"><SkCard title={120}><SkFields n={3} /></SkCard><SkCard title={110}><SkRows n={4} pic="none" right={60} /></SkCard></div></Page>],
  ['bd-courier', () => <Page title={200} desc={300} tabs={t('Settings', 'Usage', 'Logs')}><div className="grid gap-4 lg:grid-cols-2"><SkCard title={120}><SkFields n={4} /></SkCard><SkCard title={110}><SkFields n={3} /></SkCard></div></Page>],
  ['integrations', () => <Page title={180} desc={300} tabs={t('Meta', 'AI models', 'Email', 'Payments', 'Couriers')} stats={4}><SkTiles n={6} cols={3} pic="icon" /></Page>],
  ['features', () => <Page title={170} desc={300} tabs={t('Catalogue', 'Plans', 'Stores')}><SkToolbar /><SkTable cols={[{ w: 150, two: true }, { w: 70, chip: true }, { w: 'flex' }, { w: 40 }]} rows={9} /></Page>],
  ['support', () => <Page title={160} desc={300} tabs={t('Tickets', 'Sessions', 'Requests')} stats={6}><SkToolbar /><SkCard title={0}><SkRows n={7} pic="round" right={90} /></SkCard></Page>],
  ['pbx', () => <Page title={130} desc={320} tabs={t('Server', 'Lines', 'Stores', 'Billing', 'Settings')}><div className="flex flex-wrap gap-2"><SkSearch /><SkButton w={110} className="h-9" /></div><SkStats n={4} /><div className="grid gap-4 lg:grid-cols-2"><SkChart title={110} h={160} /><SkChart title={110} h={160} /></div></Page>],
  ['usage', () => <Page title={170} desc={300} tabs={t('Overview', 'Stores', 'Features', 'AI')}><SkToolbar date /><SkStats n={6} /><div className="grid gap-4 lg:grid-cols-2"><SkChart title={110} h={200} /><SkChart title={130} h={200} /></div></Page>],
  ['automation', () => <Page title={170} desc={300} actions={[110]} tabs={t('Rules', 'Run log')}><SkTable cols={[{ w: 150, two: true }, { w: 'flex' }, { w: 70, chip: true }, { w: 80 }, { w: 40 }]} rows={6} /></Page>],
  ['health', () => <Page title={140} desc={300} tabs={t('Services', 'Jobs', 'Stores', 'Webhooks')} stats={4}><SkToolbar /><SkCard title={120}><SkRows n={7} pic="none" right={70} /></SkCard></Page>],
  ['errors', () => <Page title={130} desc={300} stats={6}><SkToolbar buttons={[110, 110]} /><SkCard title={0}><SkRows n={9} pic="none" right={90} /></SkCard></Page>],
  ['incidents', () => <Page title={190} desc={300} actions={[120]} tabs={t('Open', 'Resolved', 'All')} stats={4}><SkTable cols={[{ w: 150, two: true }, { w: 80, chip: true }, { w: 'flex' }, { w: 80 }, { w: 60 }]} rows={4} /></Page>],
  ['notifications', () => <Page title={140} desc={300} actions={[130]} stats={4}><SkCard title={0}><SkRows n={6} pic="none" right={80} /></SkCard></Page>],
  ['audit', () => <Page title={100} desc={300}><SkToolbar buttons={[110, 110]} /><SkCard title={0}><SkRows n={12} pic="round" right={90} dense /></SkCard></Page>],
  ['security', () => <Page title={150} desc={300} tabs={t('Overview', 'Access review', 'Refusals', 'Sessions')} stats={4}><div className="grid gap-4 lg:grid-cols-2"><SkCard title={130}><SkRows n={4} pic="round" right={70} /></SkCard><SkCard title={130}><SkRows n={4} pic="none" right={70} /></SkCard></div></Page>],
  ['data', () => <Page title={170} desc={300} tabs={t('Overview', 'Exports', 'Retention', 'Deletions')} stats={4}><div className="grid gap-4 lg:grid-cols-2"><SkCard title={130}><SkFields n={3} /></SkCard><SkCard title={130}><SkRows n={4} pic="none" right={70} /></SkCard></div></Page>],
  ['settings', () => <Page title={150} desc={300} tabs={t('General', 'Sign-up', 'Access', 'Retention', 'Email')}><SkCard title={140} sub={240}><SkSettingRows n={5} /></SkCard><SkCard title={120}><SkSettingRows n={3} control="box" /></SkCard></Page>],
]

/** The skeleton of a Super Admin page (pathname like /super-admin/merchants). */
export function platformSkeleton(pathname: string): () => ReactNode {
  const path = pathname.replace(/\/+$/, '') || '/super-admin'
  for (const [pattern, shape] of PAGES) if (matchPath({ path: `/super-admin${pattern ? `/${pattern}` : ''}`, end: true }, path)) return shape
  return () => <Page><SkToolbar /><SkTable cols={STORE_COLS} rows={8} /></Page>
}

/** True when the Super Admin page has a skeleton of its own (not the plain list). */
export function hasOwnPlatformSkeleton(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/super-admin'
  return PAGES.some(([pattern]) => matchPath({ path: `/super-admin${pattern ? `/${pattern}` : ''}`, end: true }, path))
}

/** The Super Admin page at `path` (default: the page open now) while it loads. */
export function PlatformPageSkeleton({ path }: { path?: string }) {
  const { pathname } = useLocation()
  const Shape = platformSkeleton(path ?? pathname)
  // data-skeleton: when the page's content takes its place, the two crossfade (useSkeletonHandoff in the layout).
  return <div className="contents" data-skeleton><Shape /></div>
}

