import { useQuery } from '@tanstack/react-query'
import { Megaphone } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { type Column, DataTable } from '@/components/common/data-table'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState } from '@/components/common/states'
import { Choice, PageHead, rate, Waiting } from '@/features/ai-messaging/parts'
import { PlatformIcon } from '@/features/inbox/ui'
import { type DateRange, rangeFor } from '@/lib/dates'
import { formatMoney, formatNumber } from '@/lib/format'
import { type AdRow, aiMetaAds } from '@/services/ai-messaging'

type Sort = 'orders' | 'chats' | 'leads' | 'sales' | 'spend'
const per = (spend: number | null, n: number) => (spend != null && spend > 0 && n > 0 ? formatMoney(spend / n) : '—')

/**
 * AI Messaging → Meta Ads: what each ad brought, counted from the chats Meta said came from it. Chats, leads, orders and
 * sales are Fullfilio's own records; spend, impressions and clicks are Meta's figures, read with the ad account.
 */
export default function AiMetaAdsPage() {
  const [range, setRange] = useState<DateRange>(() => rangeFor('30d'))
  const [campaign, setCampaign] = useState('')
  const [sort, setSort] = useState<Sort>('orders')
  const q = useQuery({ queryKey: ['ai-meta-ads', range.from, range.to, campaign], queryFn: () => aiMetaAds(range, campaign) })
  const d = q.data
  const rows = useMemo(() => [...(d?.ads ?? [])].sort((a, b) => (Number(b[sort] ?? 0) - Number(a[sort] ?? 0)) || b.chats - a.chats), [d, sort])
  // The ads that lead on each count, from the ads listed (none is named where nothing was counted).
  const top = (score: (r: AdRow) => number | null, lowest = false) => (d?.ads ?? []).map((r) => ({ r, v: score(r) })).filter((x): x is { r: AdRow; v: number } => x.v != null && x.v > 0)
    .sort((a, b) => (lowest ? a.v - b.v : b.v - a.v))[0] ?? null
  const leaders: Array<[string, { r: AdRow; v: number } | null, (v: number) => string]> = [
    ['Most messages', top((r) => r.chats), (v) => `${formatNumber(v)} chats`],
    ['Most leads', top((r) => r.leads), (v) => `${formatNumber(v)} leads`],
    ['Most orders', top((r) => r.orders), (v) => `${formatNumber(v)} orders`],
    ['Best chat to order', top((r) => (r.chats >= 5 ? r.orders / r.chats : null)), (v) => `${(v * 100).toFixed(1).replace(/\.0$/, '')}% of chats (5 chats or more)`],
    ['Lowest cost per lead', top((r) => (r.spend && r.leads ? r.spend / r.leads : null), true), (v) => formatMoney(v)],
    ['Lowest cost per order', top((r) => (r.spend && r.orders ? r.spend / r.orders : null), true), (v) => formatMoney(v)],
  ]

  const columns: Column<AdRow>[] = [
    { key: 'ad', header: 'Ad', primary: true, cell: (r) => (
      <div className="flex min-w-0 items-center gap-2.5">
        {r.thumbnail_url ? <img src={r.thumbnail_url} alt="" className="size-9 shrink-0 rounded-[6px] border object-cover" loading="lazy" /> : <span className="grid size-9 shrink-0 place-items-center rounded-[6px] border text-muted-foreground"><Megaphone className="size-4" /></span>}
        <div className="min-w-0">
          <p className="truncate font-medium">{r.ad_name ?? r.title ?? 'Ad'}</p>
          <p className="flex items-center gap-1.5 truncate font-mono text-xs text-muted-foreground">{r.platforms.map((p) => <PlatformIcon key={p} platform={p} className="size-3.5" />)} {r.ad_id}</p>
        </div>
      </div>
    ) },
    { key: 'campaign', header: 'Campaign and ad set', hideOnMobile: true, cell: (r) => r.campaign_name || r.adset_name ? (
      <div className="min-w-0 text-sm"><p className="truncate">{r.campaign_name ?? '—'}</p><p className="truncate text-xs text-muted-foreground">{r.adset_name ?? ''}</p></div>
    ) : <span className="text-xs text-muted-foreground">Not in your synced ad account</span> },
    { key: 'chats', header: 'Chats', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatNumber(r.chats)}</span> },
    { key: 'leads', header: 'Leads', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatNumber(r.leads)}</span> },
    { key: 'orders', header: 'Orders', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatNumber(r.orders)}</span> },
    { key: 'rate', header: 'Chat to order', align: 'right', hideOnMobile: true, cell: (r) => <span className="font-mono tabular-nums">{rate(r.orders, r.chats)}</span> },
    { key: 'sales', header: 'Sales', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatMoney(r.sales)}</span> },
    { key: 'spend', header: 'Spend (Meta)', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{r.spend == null ? '—' : formatMoney(r.spend)}</span> },
    { key: 'cpl', header: 'Cost per lead', align: 'right', hideOnMobile: true, cell: (r) => <span className="font-mono tabular-nums">{per(r.spend, r.leads)}</span> },
    { key: 'cpo', header: 'Cost per order', align: 'right', hideOnMobile: true, cell: (r) => <span className="font-mono tabular-nums">{per(r.spend, r.orders)}</span> },
  ]

  return (
    <div className="space-y-4">
      <PageHead icon={<Megaphone />} title="Meta Ads" description="Which ads start chats, and which of those chats become leads and orders.">
        {d && d.campaigns.length > 0 && <Choice label="Campaign" value={campaign} onChange={setCampaign} options={d.campaigns.map((c) => [c.id, c.name])} className="h-9 w-auto min-w-44 max-w-64" />}
        <DateRangeFilter value={range} onChange={setRange} align="end" />
      </PageHead>
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<Megaphone />} /> : (
        <>
          <StatGroup>
            <StatCard label="Chats from ads" value={formatNumber(d.totals.from_ads)} hint={`of ${formatNumber(d.totals.chats)} new chats`} />
            <StatCard label="Not from an ad" value={formatNumber(d.totals.unattributed)} hint="Meta named no ad for these" />
            <StatCard label="Leads from ads" value={formatNumber(d.totals.leads)} hint={rate(d.totals.leads, d.totals.from_ads)} />
            <StatCard label="Orders from ads" value={formatNumber(d.totals.orders)} hint={formatMoney(d.totals.sales)} />
            <StatCard label="Spend (Meta)" value={d.spend_synced ? formatMoney(d.totals.spend) : '—'} hint={d.spend_synced ? 'on the ads listed' : 'ad account not synced'} />
            <StatCard label="Cost per order" value={d.spend_synced ? per(d.totals.spend, d.totals.orders) : '—'} hint={d.spend_synced ? `per lead ${per(d.totals.spend, d.totals.leads)}` : undefined} />
          </StatGroup>
          {!d.spend_synced && (
            <p className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">
              Spend, campaign and ad set names come from your Meta ad account. Connect it in <Link className="text-primary hover:underline" to="/admin/marketing?tab=meta">Ads & Marketing</Link> to see them here; chats, leads and orders are counted either way.
            </p>
          )}
          {leaders.some(([, x]) => x) && (
            <dl className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 xl:grid-cols-3" data-testid="best-ads">
              {leaders.map(([label, x, text]) => (
                <div key={label} className="bg-background px-4 py-3">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="truncate text-sm font-medium">{x ? x.r.ad_name ?? x.r.title ?? x.r.ad_id : '—'}</dd>
                  <dd className="font-mono text-xs tabular-nums text-muted-foreground">{x ? text(x.v) : 'Nothing counted yet'}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">An order counts for the ad its chat came from. Each chat and each order is counted once.</p>
            <Choice label="Sort" value={sort} onChange={(v) => setSort((v || 'orders') as Sort)} className="h-9 w-auto min-w-40"
              options={[['orders', 'Most orders'], ['chats', 'Most chats'], ['leads', 'Most leads'], ['sales', 'Most sales'], ['spend', 'Most spend']]} />
          </div>
          <DataTable columns={columns} rows={rows} rowKey={(r) => r.ad_id} rowHref={(r) => `/admin/ai/meta-conversations?ad=${r.ad_id}`}
            empty={<EmptyState icon={<Megaphone />} title="No chat came from an ad in this period" description="When a customer taps an ad that opens Messenger, Instagram or WhatsApp, the chat is listed here with the ad." />} />
        </>
      )}
    </div>
  )
}
