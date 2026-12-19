import { ChevronRight, Coffee, LogIn, LogOut } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'
import { Link } from 'react-router'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { ErrorState, Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useAuth } from '@/features/auth/auth-context'
import { netMinutes, useMyDay } from '@/features/hr/attendance'
import { clockParts, dotted, isWorkSection, useNow, useWorkdayActions } from '@/features/hr/workday'
import { visibleNav } from '@/features/shell/nav-config'
import { useWebsiteMode } from '@/features/storefront/website-off'
import { hasAccess } from '@/lib/access'
import { cn } from '@/lib/utils'
import { ATTENDANCE, minutesLabel, type MyDay, timeLabel, zonedTime } from '@/services/hr'

/** Where the person's day stands: not checked in yet, working, on a break, or checked out. */
export type DayState = 'out' | 'working' | 'break' | 'done'

export function dayState(d: MyDay): DayState {
  const r = d.record
  if (!r?.check_in_at) return 'out'
  if (r.check_out_at) return 'done'
  return d.breaks.some((b) => !b.ended_at) ? 'break' : 'working'
}

/** Minutes of breaks today, the open one up to now (the time away between a check-out and checking in again is one). */
export function breakMinutesToday(d: MyDay, now: number) {
  const ms = d.breaks.reduce((t, b) => t + ((b.ended_at ? Date.parse(b.ended_at) : now) - Date.parse(b.started_at)), 0)
  return Math.max(0, Math.floor(ms / 60_000))
}

const DOT: Record<DayState, string> = {
  out: 'bg-muted-foreground/50', working: 'bg-emerald-500', break: 'bg-amber-500', done: 'bg-muted-foreground/50',
}

/** "Checked in at 10:04 AM", "On a break since 1:12 PM", "Checked out at 6:02 PM", "Not checked in". */
function statusText(d: MyDay, state: DayState) {
  const r = d.record
  if (state === 'working') return `Checked in at ${zonedTime(r?.check_in_at, d.tz)}`
  if (state === 'break') return `On a break since ${zonedTime(d.breaks.find((b) => !b.ended_at)?.started_at, d.tz)}`
  if (state === 'done') return `Checked out at ${zonedTime(r?.check_out_at, d.tz)}`
  // A day HR has marked (leave, a holiday, absent) says so.
  return r ? ATTENDANCE[r.status].label : d.work_day ? 'Not checked in' : 'Day off'
}

/** The person's shift in two parts ("Day shift", "10:00 AM – 7:00 PM"), or why there is none. */
function shiftParts(d: MyDay) {
  return d.shift ? [d.shift.name, `${timeLabel(d.shift.start_time)} – ${timeLabel(d.shift.end_time)}`] : [d.work_day ? 'No shift set for you' : 'Not a work day for you']
}

/**
 * The day on the dashboard (6 Dec 2026): the work gate's time card with every action, so staff check in, take a break and
 * check out in one place. The store's clock in mono (or the break's minutes) with the shift, then the actions for where the
 * day stands. The only colour on it is the main button.
 */
export function DayCard({ className, attendanceLink = true }: { className?: string; /** Off on the attendance page itself. */ attendanceLink?: boolean }) {
  const me = useMyDay()
  const actions = useWorkdayActions()
  const now = useNow(15_000)
  if (me.isLoading) return <Card className={cn('min-h-[300px] items-center justify-center', className)} aria-busy="true"><Spinner /></Card>
  if (!me.data) return <Card className={className}><ErrorState error={me.error} onRetry={() => void me.refetch()} /></Card>
  const d = me.data
  const r = d.record
  const state = dayState(d)
  const open = d.breaks.find((b) => !b.ended_at)
  const clock = clockParts(now, d.tz)
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: d.tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(now))
  const breaks = breakMinutesToday(d, now)
  const detail = state === 'break' ? [`breaks today ${minutesLabel(breaks)} of ${minutesLabel(d.rules.max_break_minutes)}`] : shiftParts(d)
  const busy = actions.checkIn.isPending || actions.checkOut.isPending || actions.startBreak.isPending || actions.endBreak.isPending
  const held = d.rules.require_check_in
  let note: ReactNode = null
  if (!d.self_check_in) note = 'Attendance is recorded by HR in this store.'
  else if (state === 'out' && held) note = 'Orders, messages and stock open once you check in.'
  else if (state === 'break' && held && d.rules.block_during_breaks) note = 'Work pages open again when your break ends.'
  else if (state === 'done') note = `${r?.checkout_source === 'AUTO' ? 'Checked out automatically at the end of your shift. ' : ''}Check in again and the time away counts as a break.`
  else if (state === 'working' && d.rules.auto_checkout && d.scheduled_end) {
    note = r?.keep_open_today ? 'Automatic check-out is off for today.' : (
      <>Automatic check-out at {zonedTime(d.scheduled_end, d.tz)} · <button type="button" className="underline underline-offset-2 hover:text-foreground"
        onClick={() => actions.keepWorking.mutate()} disabled={actions.keepWorking.isPending}>keep working today</button></>
    )
  }
  const pending = (m: { isPending: boolean }, icon: ReactNode) => (m.isPending ? <Spinner /> : icon)
  return (
    <Card role="region" aria-label="Your day" className={cn('gap-0 py-0', className)}>
      <div className="px-6 pt-5 pb-6">
        <div className="flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-2">
            <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', DOT[state])} />
            <span className="truncate">{statusText(d, state)}</span>
          </span>
          <span className="shrink-0">{date}</span>
        </div>
        <p className="mt-5 font-mono text-5xl leading-none font-medium tracking-tight tabular-nums">
          {/* A mono colon fills a whole cell: pulled in so the time reads 8:56, not 8 : 56. */}
          {state === 'break' && open ? Math.max(0, Math.floor((now - Date.parse(open.started_at)) / 60_000))
            : <>{clock.hour}<span className="-mx-1.5">:</span>{clock.minute}</>}
          <span className="ml-2 font-sans text-base font-normal tracking-normal text-muted-foreground">{state === 'break' ? 'min' : clock.period}</span>
        </p>
        <p className={cn('mt-3 text-[13px]', state === 'break' && breaks > d.rules.max_break_minutes ? 'text-amber-700' : 'text-muted-foreground')}>{dotted(detail)}</p>
      </div>
      <div className="border-t px-6 pt-5 pb-5">
        {d.self_check_in && (
          <div className="flex flex-wrap items-center gap-2">
            {state === 'out' && <Button onClick={() => actions.checkIn.mutate()} disabled={busy}>{pending(actions.checkIn, <LogIn />)} Check in</Button>}
            {state === 'working' && (
              <>
                <Button variant="outline" onClick={() => actions.startBreak.mutate()} disabled={busy}>{pending(actions.startBreak, <Coffee />)} Start break</Button>
                <Button variant="outline" onClick={() => actions.checkOut.mutate()} disabled={busy}>{pending(actions.checkOut, <LogOut />)} Check out</Button>
              </>
            )}
            {state === 'break' && <Button onClick={() => actions.endBreak.mutate()} disabled={busy}>{pending(actions.endBreak, <Coffee />)} End break</Button>}
            {state === 'done' && <Button variant="outline" onClick={() => actions.checkIn.mutate()} disabled={busy}>{pending(actions.checkIn, <LogIn />)} Check in again</Button>}
          </div>
        )}
        {/* What to know, and the way to the full attendance, on one quiet line under the actions. */}
        {(note || attendanceLink) && <div className={cn('flex items-baseline justify-between gap-4 text-[13px] text-muted-foreground', d.self_check_in && 'mt-4')}>
          <p className="min-w-0">{note}</p>
          {attendanceLink && <Link to="/admin/hr/attendance" className="inline-flex shrink-0 items-center gap-0.5 rounded-sm transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            My attendance <ChevronRight className="size-3.5" />
          </Link>}
        </div>}
      </div>
    </Card>
  )
}

/** Today in four figures: the check-in, the hours worked, the breaks against the day's limit and the check-out. */
export function DayFigures({ className }: { className?: string }) {
  const me = useMyDay()
  const now = useNow(30_000)
  if (!me.data) return null
  const d = me.data
  const r = d.record
  const state = dayState(d)
  const breaks = breakMinutesToday(d, now)
  const count = d.breaks.length
  const warn = (text: string) => <span className="text-amber-700">{text}</span>
  return (
    <StatGroup className={className}>
      <StatCard label="Checked in" value={r?.check_in_at ? zonedTime(r.check_in_at, d.tz) : '--:--'}
        hint={r?.late_minutes ? warn(`${minutesLabel(r.late_minutes)} late`) : r?.check_in_at ? 'On time' : d.shift ? `Shift starts ${timeLabel(d.shift.start_time)}` : 'Not yet'} />
      <StatCard label="Worked" value={minutesLabel(netMinutes(d, now) ?? 0)}
        hint={state === 'working' ? 'So far today' : state === 'break' ? 'Paused for your break' : state === 'done' ? 'Today, breaks left out' : 'Not started'} />
      <StatCard label="Breaks" value={minutesLabel(breaks)}
        hint={(count ? `${count} ${count === 1 ? 'break' : 'breaks'} · ` : '') + `limit ${minutesLabel(d.rules.max_break_minutes)}`} />
      <StatCard label="Checked out" value={r?.check_out_at ? zonedTime(r.check_out_at, d.tz) : '--:--'}
        hint={r?.check_out_at ? (r.checkout_source === 'AUTO' ? 'Automatically' : r.checkout_source === 'HR' ? 'By HR' : 'By you')
          : d.scheduled_end ? `Shift ends ${zonedTime(d.scheduled_end, d.tz)}` : d.shift ? `Shift ends ${timeLabel(d.shift.end_time)}` : 'Not yet'} />
    </StatGroup>
  )
}

/**
 * The day in one line on the business dashboard, for staff who see its figures too (a manager, an admin): where the day
 * stands and the next step, without leaving the dashboard (6 Dec 2026). Nothing when HR records attendance.
 */
export function DayStrip() {
  const me = useMyDay()
  const actions = useWorkdayActions()
  const now = useNow(30_000)
  const d = me.data
  if (!d?.self_check_in) return null
  const state = dayState(d)
  const worked = minutesLabel(netMinutes(d, now) ?? 0)
  const more = state === 'working' || state === 'done' ? [`${worked} worked`]
    : state === 'break' ? [`breaks today ${minutesLabel(breakMinutesToday(d, now))} of ${minutesLabel(d.rules.max_break_minutes)}`]
      : shiftParts(d)
  const busy = actions.checkIn.isPending || actions.checkOut.isPending || actions.startBreak.isPending || actions.endBreak.isPending
  const pending = (m: { isPending: boolean }, icon: ReactNode) => (m.isPending ? <Spinner /> : icon)
  return (
    <div role="region" aria-label="Your day" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[7px] border bg-card px-4 py-2.5">
      <p className="flex min-w-0 flex-1 basis-60 items-center gap-2 text-sm">
        <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', DOT[state])} />
        <span className="min-w-0">
          {statusText(d, state)}
          {more.map((text) => <span key={text} className="text-muted-foreground"><span aria-hidden className="mx-1.5 text-muted-foreground/60">·</span>{text}</span>)}
        </span>
      </p>
      <div className="flex shrink-0 items-center gap-2">
        {state === 'out' && <Button size="sm" onClick={() => actions.checkIn.mutate()} disabled={busy}>{pending(actions.checkIn, <LogIn />)} Check in</Button>}
        {state === 'working' && (
          <>
            <Button size="sm" variant="outline" onClick={() => actions.startBreak.mutate()} disabled={busy}>{pending(actions.startBreak, <Coffee />)} Start break</Button>
            <Button size="sm" variant="outline" onClick={() => actions.checkOut.mutate()} disabled={busy}>{pending(actions.checkOut, <LogOut />)} Check out</Button>
          </>
        )}
        {state === 'break' && <Button size="sm" onClick={() => actions.endBreak.mutate()} disabled={busy}>{pending(actions.endBreak, <Coffee />)} End break</Button>}
        {state === 'done' && <Button size="sm" variant="outline" onClick={() => actions.checkIn.mutate()} disabled={busy}>{pending(actions.checkIn, <LogIn />)} Check in again</Button>}
      </div>
    </div>
  )
}

/** The pages this person works on, from the menu and their permissions: one tap from the dashboard, on a phone too. */
export function WorkLinks({ className }: { className?: string }) {
  const { can } = useAuth()
  const { own } = useWebsiteMode()
  const links = useMemo(() => visibleNav(can, own).flatMap((s) => s.items).flatMap((item) => {
    if (!item.to || !isWorkSection(item.to)) return []
    // An item that sends this person to its first page (a Moderator's Web Orders opens New Order) is named after that page.
    const label = item.children?.length && item.toPermission && !hasAccess(can, item.toPermission) ? item.children[0].label : item.label
    return [{ to: item.to, label, icon: item.icon }]
  }), [can, own])
  if (!links.length) return null
  return (
    <Card className={cn('gap-0 py-0', className)}>
      <p className="px-5 pt-4 pb-1.5 text-[13px] text-muted-foreground">Your work</p>
      <ul className="pb-2">
        {links.map((l) => (
          <li key={l.to}>
            <Link to={l.to} className="flex items-center gap-3 px-5 py-2.5 text-sm transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none [&_svg]:size-4 [&_svg]:shrink-0">
              <span className="text-muted-foreground">{l.icon}</span>
              <span className="min-w-0 flex-1 truncate">{l.label}</span>
              <ChevronRight className="text-muted-foreground/60" />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
