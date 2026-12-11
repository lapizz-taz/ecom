import { useQuery } from '@tanstack/react-query'
import { ChevronRight, LayoutDashboard } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { DateRangeFilter } from '@/components/common/date-range-filter'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { PageHead, Panel, rate, Waiting } from '@/features/ai-messaging/parts'
import { useAuth } from '@/features/auth/auth-context'
import { PLATFORM } from '@/features/inbox/ui'
import { BarsChart } from '@/features/reports/charts'
import { type DateRange, rangeFor } from '@/lib/dates'
import { formatDate, formatMoney, formatNumber } from '@/lib/format'
import { duration } from '@/pages/admin/inbox-reports'
import { aiBusinessView } from '@/services/ai-business'
import { type AiDashboard, aiDashboard } from '@/services/ai-messaging'
import { BrandLogo } from '@/components/brand/brand-logo'

/** One line about yesterday, written from yesterday's own counts. */
export function yesterdayLine(y: AiDashboard['yesterday']): string {
  if (!y.incoming && !y.ai_replies && !y.human_replies) return 'No customer wrote yesterday.'
  const parts = [`${formatNumber(y.chats)} customer${y.chats === 1 ? '' : 's'} wrote ${formatNumber(y.incoming)} message${y.incoming === 1 ? '' : 's'}`]
  parts.push(y.ai_replies ? `the AI sent ${formatNumber(y.ai_replies)} repl${y.ai_replies === 1 ? 'y' : 'ies'}` : 'the AI sent no replies')
  if (y.human_replies) parts.push(`your team sent ${formatNumber(y.human_replies)}`)
  const tail: string[] = []
  if (y.leads) tail.push(`${formatNumber(y.leads)} new lead${y.leads === 1 ? '' : 's'}`)
  if (y.ai_orders) tail.push(`${formatNumber(y.ai_orders)} order${y.ai_orders === 1 ? '' : 's'} taken by the AI`)
  if (y.handed_over) tail.push(`${formatNumber(y.handed_over)} chat${y.handed_over === 1 ? '' : 's'} handed to your team`)
  return `Yesterday ${parts.join(', ')}.${tail.length ? ` ${tail.join(', ').replace(/^./, (c) => c.toUpperCase())}.` : ''}`
}

const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`

/** AI Messaging → Dashboard. */
export default function AiDashboardPage() {
  const { user } = useAuth()
  const [range, setRange] = useState<DateRange>(() => rangeFor('7d'))
  const q = useQuery({ queryKey: ['ai-dashboard', range.from, range.to], queryFn: () => aiDashboard(range) })
  // A business that sells services: its bookings sit beside the orders (nothing before its SQL is installed).
  const business = useQuery({ queryKey: ['ai-business'], queryFn: aiBusinessView, retry: false })
  const bookings = business.data && business.data.business.type !== 'PRODUCT' ? business.data.counts : null
  const hour = new Date().getHours()
  const name = String((user?.user_metadata as { full_name?: string } | undefined)?.full_name ?? '').trim().split(/\s+/)[0]
  const greeting = `${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}${name ? `, ${name}` : ''}`
  const d = q.data

  return (
    <div className="space-y-4">
      <PageHead icon={<LayoutDashboard />} title={greeting} description={d ? yesterdayLine(d.yesterday) : 'Your AI sales agent, your leads and your chat orders.'}>
        <DateRangeFilter value={range} onChange={setRange} align="end" />
      </PageHead>
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<LayoutDashboard />} /> : (
        <>
          <StatGroup>
            <StatCard label="Total messages" value={formatNumber(d.messages.total)} hint={`${formatNumber(d.messages.incoming)} from customers`} />
            <StatCard label="AI handled" value={formatNumber(d.messages.ai_handled)} hint={`by the AI alone · ${rate(d.messages.ai_handled, d.messages.chats, 0)} of chats`} />
            <StatCard label="Human handled" value={formatNumber(d.messages.human_handled)} hint="chats your team replied in" />
            <StatCard label="AI replies" value={formatNumber(d.messages.ai_replies)} hint={`${formatNumber(d.messages.human_replies)} from your team`} />
            <StatCard label="Busiest day" value={d.messages.busiest_day ? formatDate(d.messages.busiest_day.day).replace(/ \d{4}$/, '') : '—'}
              hint={d.messages.busiest_day ? `${formatNumber(d.messages.busiest_day.incoming)} messages` : 'No messages yet'} />
            <StatCard label="Remaining credits" to="/admin/ai/credits"
              value={d.credits.unlimited ? 'Unlimited' : d.credits.charging ? formatNumber(d.credits.available) : 'Not needed'}
              hint={d.credits.unlimited ? undefined : d.credits.charging ? 'AI replies left' : 'AI replies are free for now'}
              tone={d.credits.charging && !d.credits.unlimited && d.credits.available <= 0 ? 'negative' : 'default'} />
          </StatGroup>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
            <Panel title="Messages per day" hint="From customers, from the AI and from your team.">
              {d.by_day.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">No messages in this period.</p> : (
                <BarsChart data={d.by_day} xKey="day" dateAxis stacked height={240}
                  series={[{ key: 'incoming', label: 'From customers', slot: 1 }, { key: 'ai_replies', label: 'AI replies', slot: 2 }, { key: 'human_replies', label: 'Team replies', slot: 3 }]} />
              )}
            </Panel>
            <Panel title="What to do today" hint="What waits right now.">
              <ul className="-mx-2 grid gap-px text-sm" data-testid="ai-today">
                {([
                  ['Unanswered messages', d.today.unanswered, '/admin/inbox?view=messages'],
                  ['Follow-ups due', d.today.follow_ups, '/admin/ai/leads?due=1'],
                  ['Pending leads', d.today.pending_leads, '/admin/ai/leads?status=NEW'],
                  ['Failed AI replies', d.today.failed_ai, '/admin/ai/inbox?queue=UNREPLIED'],
                  ['Chats that need a person', d.today.needs_person, '/admin/ai/inbox?queue=UNREPLIED'],
                  ['Order requests to confirm', d.today.order_requests, '/admin/ai/inbox?queue=ORDER_REQUEST'],
                  ['Open tickets', d.today.tickets, '/admin/ai/inbox?queue=TICKET'],
                  ...(bookings ? [['Bookings to confirm', bookings.pending, '/admin/ai/business?tab=bookings&status=PENDING'] as [string, number, string]] : []),
                ] as Array<[string, number, string]>).map(([label, n, to]) => (
                  <li key={label}>
                    <Link to={to} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
                      <span className="min-w-0 flex-1">{label}</span>
                      <span className={`font-mono tabular-nums ${n > 0 ? 'font-medium' : 'text-muted-foreground'}`}>{formatNumber(n)}</span>
                      <ChevronRight className="size-3.5 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>

          <Panel title="Leads" hint="A chat is a lead once the customer gives a mobile number or an order is made in it."
            action={<Link to="/admin/ai/leads" className="text-sm text-primary hover:underline">Lead Center</Link>}>
            <StatGroup>
              <StatCard label="Total leads" value={formatNumber(d.leads.total)} hint={`${formatNumber(d.leads.won)} became an order`} />
              <StatCard label="Facebook leads" icon={<BrandLogo brand="facebook" size={16} decorative />} value={formatNumber(d.leads.by_platform.FACEBOOK ?? 0)} />
              <StatCard label="Instagram leads" icon={<BrandLogo brand="instagram" size={16} decorative />} value={formatNumber(d.leads.by_platform.INSTAGRAM ?? 0)} />
              <StatCard label="WhatsApp leads" value={formatNumber(d.leads.by_platform.WHATSAPP ?? 0)} />
              <StatCard label="Most leads from" value={d.leads.best_source ? PLATFORM[d.leads.best_source]?.label ?? d.leads.best_source : '—'} />
            </StatGroup>
          </Panel>

          <Panel title="Orders from chats" hint="Orders linked to a chat, not cancelled."
            action={<Link to="/admin/ai/orders" className="text-sm text-primary hover:underline">Orders</Link>}>
            <StatGroup>
              <StatCard label="Taken by the AI" value={formatNumber(d.orders.by_ai)} hint={formatMoney(d.orders.ai_value)} />
              <StatCard label="All chat orders" value={formatNumber(d.orders.total)} hint={formatMoney(d.orders.value)} />
              <StatCard label="Messenger" icon={<BrandLogo brand="messenger" size={16} decorative />} value={formatNumber(d.orders.by_platform.FACEBOOK ?? 0)} />
              <StatCard label="Instagram" icon={<BrandLogo brand="instagram" size={16} decorative />} value={formatNumber(d.orders.by_platform.INSTAGRAM ?? 0)} />
              <StatCard label="WhatsApp" icon={<BrandLogo brand="whatsapp" size={16} decorative />} value={formatNumber(d.orders.by_platform.WHATSAPP ?? 0)} />
              <StatCard label="Chat to order" value={rate(d.orders.converted, d.orders.new_chats)} hint={`${formatNumber(d.orders.converted)} of ${formatNumber(d.orders.new_chats)} new chats`} />
            </StatGroup>
          </Panel>

          {bookings && (
            <Panel title="Bookings" hint="Appointments for your services, taken by the AI or by your team."
              action={<Link to="/admin/ai/business?tab=bookings" className="text-sm text-primary hover:underline">Bookings</Link>}>
              <StatGroup>
                <StatCard label="To confirm" value={formatNumber(bookings.pending)} tone={bookings.pending > 0 ? 'warning' : 'default'} />
                <StatCard label="Today" value={formatNumber(bookings.today)} />
                <StatCard label="Upcoming" value={formatNumber(bookings.upcoming)} />
              </StatGroup>
            </Panel>
          )}

          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Messages" hint="How fast customers get an answer, and when they write.">
              <StatGroup>
                <StatCard label="Incoming" value={formatNumber(d.messages.incoming)} />
                <StatCard label="AI replies" value={formatNumber(d.messages.ai_replies)} />
                <StatCard label="Human replies" value={formatNumber(d.messages.human_replies)} />
                <StatCard label="First reply" value={d.report ? duration(d.report.totals.first_reply_median_s) : '—'} hint={d.report ? 'median' : 'managers see this'} />
                <StatCard label="Peak hour" value={d.messages.peak_hour ? hourLabel(d.messages.peak_hour.hour) : '—'} hint={d.messages.peak_hour ? `${formatNumber(d.messages.peak_hour.incoming)} messages` : undefined} />
              </StatGroup>
              {d.by_hour.length > 0 && (
                <div className="mt-4">
                  <BarsChart data={Array.from({ length: 24 }, (_, h) => ({ hour: hourLabel(h), incoming: d.by_hour.find((x) => x.hour === h)?.incoming ?? 0 }))}
                    xKey="hour" height={160} series={[{ key: 'incoming', label: 'Messages from customers', slot: 1 }]} />
                </div>
              )}
            </Panel>
            <div className="grid content-start gap-4">
              <Panel title="Comments" hint="On your Facebook and Instagram posts."
                action={<Link to="/admin/ai/comment-reply" className="text-sm text-primary hover:underline">Comment Reply</Link>}>
                <StatGroup>
                  <StatCard label="Total comments" value={formatNumber(d.comments.total)} />
                  <StatCard label="AI replies" value={formatNumber(d.comments.ai_replies)} />
                  <StatCard label="Unanswered" value={formatNumber(d.comments.unanswered)} hint="now" />
                  <StatCard label="Moved to inbox" value={formatNumber(d.comments.to_inbox)} hint="private replies sent" />
                </StatGroup>
              </Panel>
              <Panel title="AI performance">
                <StatGroup>
                  <StatCard label="Time saved" value={duration(d.messages.ai_replies * 60)} hint="estimate, at 1 minute a reply" />
                  <StatCard label="Chats it handled alone" value={formatNumber(d.messages.ai_handled)} />
                  <StatCard label="AI handling" value={rate(d.messages.ai_handled, d.messages.ai_handled + d.messages.human_handled, 0)} hint="of answered chats" />
                  <StatCard label="Orders it took" value={formatNumber(d.orders.by_ai)} />
                  <StatCard label="Handed to your team" value={formatNumber(d.ai.handed_over)} hint={d.ai.failed ? `${formatNumber(d.ai.failed)} answers failed` : undefined} />
                </StatGroup>
              </Panel>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
