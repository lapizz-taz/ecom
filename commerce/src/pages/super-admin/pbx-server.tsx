// Super Admin → Cloud Calling → Server: is the gateway running well, how loaded is it, did anything go wrong.
// Reads platform_pbx_health (SQL 66) every 15 seconds; the gateway checks in every 30.
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, CircleDashed, Copy, Info, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDateTime, formatNumber } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { type PbxHealthPoint, type PbxIssue, type PbxServerHealth, pbxServerHealth } from '@/services/pbx-setup'

export const SERVER_HEALTH_KEY = ['platform-pbx', 'server'] as const
export const useServerHealth = () =>
  useQuery({ queryKey: SERVER_HEALTH_KEY, queryFn: pbxServerHealth, refetchInterval: 15_000, refetchIntervalInBackground: false })

type Level = 'good' | 'attention' | 'down' | 'never'

/** One word for the whole server: offline, a critical problem open, a warning open, or running well. */
export function serverLevel(d: PbxServerHealth | undefined): { level: Level; open: PbxIssue[]; critical: number } {
  if (!d) return { level: 'never', open: [], critical: 0 }
  const open = d.issues.filter((i) => !i.resolved_at && i.severity !== 'info')
  const critical = open.filter((i) => i.severity === 'critical').length
  if (!d.last_seen_at) return { level: 'never', open, critical }
  if (!d.online) return { level: 'down', open, critical }
  return { level: open.length ? 'attention' : 'good', open, critical }
}

const LEVEL = {
  good: { label: 'Running well', dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-400' },
  attention: { label: 'Needs attention', dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400' },
  down: { label: 'Offline', dot: 'bg-red-500', text: 'text-red-700 dark:text-red-400' },
  never: { label: 'Not set up', dot: 'bg-muted-foreground/40', text: 'text-muted-foreground' },
} as const

/** "3 d 4 h", "2 h 5 min", "12 min", "40 s". */
export function duration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '—'
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`
}
export function rate(bps: number | null | undefined): string {
  if (bps == null) return '—'
  if (bps < 1000) return `${Math.round(bps)} B/s`
  if (bps < 1e6) return `${(bps / 1000).toFixed(1)} KB/s`
  return `${(bps / 1e6).toFixed(1)} MB/s`
}
const pct = (v: number | null | undefined) => (v == null ? '—' : `${formatNumber(v, v < 10 ? 1 : 0)}%`)
const sinceTime = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** Seconds since a time, ticking every second. */
function useAgo(iso: string | null | undefined): number | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  return iso ? Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000)) : null
}

/** The status shown beside Cloud Calling's title on every tab. */
export function ServerPill({ onOpen }: { onOpen: () => void }) {
  const q = useServerHealth()
  const { level, open } = serverLevel(q.data)
  if (q.isLoading || q.error) return null
  const l = LEVEL[level]
  return (
    <button type="button" onClick={onOpen}
      className="inline-flex h-8 items-center gap-2 rounded-md border bg-card px-3 text-[13px] transition-colors hover:bg-muted/50">
      <span className="relative flex size-2">
        {level === 'good' && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500/60 motion-reduce:hidden" />}
        <span className={cn('relative inline-flex size-2 rounded-full', l.dot)} />
      </span>
      <span className="text-muted-foreground">Server</span>
      <span className={cn('font-medium', l.text)}>{l.label}{level === 'attention' ? ` · ${open.length}` : ''}</span>
    </button>
  )
}

/** A 0–100% series on a fixed scale (a quiet server looks quiet), with a dashed line at the warning level. */
function PercentChart({ points, field, warnAt, label, now }: { points: PbxHealthPoint[]; field: 'cpu' | 'mem' | 'disk' | 'swap'; warnAt: number; label: string; now: string }) {
  const vals = points.map((p) => ({ t: new Date(p.t).getTime(), v: p[field] })).filter((p): p is { t: number; v: number } => typeof p.v === 'number')
  const peak = vals.length ? Math.max(...vals.map((p) => p.v)) : null
  const last = vals.at(-1)?.v ?? null
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums">{pct(last)} <span className="text-muted-foreground">· peak {pct(peak)}</span></span>
      </div>
      <Series vals={vals} max={100} warnAt={warnAt} now={now} />
    </div>
  )
}

function Series({ vals, max, warnAt, now, tone = 'brand' }: { vals: Array<{ t: number; v: number }>; max: number; warnAt?: number; now: string; tone?: 'brand' | 'muted' }) {
  const w = 240
  const h = 56
  const end = new Date(now).getTime()
  const start = end - 24 * 3600_000
  const x = (t: number) => Math.max(0, Math.min(w, ((t - start) / (end - start)) * w))
  const y = (v: number) => h - 2 - (Math.min(v, max) / (max || 1)) * (h - 4)
  const line = vals.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={cn('h-14 w-full', tone === 'brand' ? 'text-brand' : 'text-muted-foreground')} role="img"
        aria-label={vals.length ? `Last 24 hours, latest ${Math.round(vals.at(-1)!.v)}` : 'No figures yet'}>
        <rect x="0" y="0" width={w} height={h} className="fill-muted/40" rx="4" />
        {warnAt != null && <line x1="0" x2={w} y1={y(warnAt)} y2={y(warnAt)} className="stroke-amber-500/60" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
        {vals.length > 1 && <>
          <path d={`${line} L${x(vals.at(-1)!.t).toFixed(1)},${h} L${x(vals[0].t).toFixed(1)},${h} Z`} fill="currentColor" fillOpacity="0.12" />
          <path d={line} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </>}
        {vals.length === 1 && <circle cx={x(vals[0].t)} cy={y(vals[0].v)} r="2" fill="currentColor" />}
      </svg>
      <div className="mt-0.5 flex justify-between text-[11px] text-muted-foreground tabular-nums"><span>24 h ago</span><span>now</span></div>
    </div>
  )
}

function ServiceRow({ ok, name, detail }: { ok: boolean | null; name: string; detail: string }) {
  const Icon = ok == null ? CircleDashed : ok ? CheckCircle2 : XCircle
  return (
    <li className="flex items-start gap-2.5 border-b py-2.5 last:border-0">
      <Icon className={cn('mt-0.5 size-4 shrink-0', ok == null ? 'text-muted-foreground' : ok ? 'text-emerald-600' : 'text-red-600')} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm">{name}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
    </li>
  )
}

function IssueRow({ i, now }: { i: PbxIssue; now: string }) {
  const Icon = i.severity === 'critical' ? XCircle : i.severity === 'warning' ? AlertTriangle : Info
  const end = i.resolved_at ?? now
  const secs = (new Date(end).getTime() - new Date(i.opened_at).getTime()) / 1000
  return (
    <li className="flex items-start gap-2.5 border-b py-2.5 last:border-0">
      <Icon className={cn('mt-0.5 size-4 shrink-0', i.resolved_at ? 'text-muted-foreground' : i.severity === 'critical' ? 'text-red-600' : i.severity === 'warning' ? 'text-amber-600' : 'text-muted-foreground')} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm">{i.title}</p>
        <p className="text-xs text-muted-foreground">{i.detail}</p>
      </div>
      <div className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
        {i.resolved_at
          ? i.severity === 'info' ? <p>{formatDateTime(i.opened_at)}</p> : <><p>{formatDateTime(i.opened_at)}</p><p>lasted {duration(secs)}</p></>
          : <><p className={i.severity === 'critical' ? 'text-red-600' : 'text-amber-600'}>open</p><p>since {sinceTime(i.opened_at)} · {duration(secs)}</p></>}
      </div>
    </li>
  )
}

/** Plain text for a support chat or Claude: no addresses, tokens or phone numbers (none are in the data). */
export function healthReport(d: PbxServerHealth): string {
  const h = d.health
  const host = h?.host
  const s = h?.services
  const { level, open } = serverLevel(d)
  const lines = [
    `Cloud Calling gateway: ${LEVEL[level].label}`,
    `Last check-in: ${d.last_seen_at ? formatDateTime(d.last_seen_at) : 'never'} · ${d.version ?? 'unknown'}${h?.commit ? ` · code ${h.commit}` : ''}`,
    host ? `CPU ${pct(host.cpuPct)} (load ${host.load?.join(' / ') ?? '—'} on ${host.cores} core) · memory ${pct(host.memUsedPct)} of ${host.memTotalMb} MB · swap ${pct(host.swapUsedPct)} · disk ${pct(host.disk?.usedPct)} of ${host.disk?.totalGb ?? '—'} GB · up ${duration(host.uptimeSeconds)}` : 'No server figures yet',
    s ? `Asterisk ${s.asterisk?.ok ? 'up' : 'DOWN'} · web proxy ${s.proxy?.ok ? 'up' : 'DOWN'} (certificate ${s.proxy?.certDaysLeft ?? '—'} days) · TURN ${s.turn?.ok ? 'up' : 'DOWN'} · database ${s.database?.state ?? 'unknown'}` : '',
    `Phones online ${d.softphones_online ?? 0} · calls now ${d.active_calls ?? 0} · uptime 24 h ${d.uptime.pct == null ? '—' : `${d.uptime.pct}%`}`,
    `Open problems: ${open.length ? open.map((i) => `${i.title} (${i.detail})`).join('; ') : 'none'}`,
    ...(h?.errors?.recent?.length ? ['Recent gateway errors:', ...h.errors.recent.map((e) => `  ${e.t} ${e.level} ${e.msg}${e.error ? `: ${e.error}` : ''}`)] : []),
  ]
  return lines.filter(Boolean).join('\n')
}

export function ServerHealth() {
  const q = useServerHealth()
  const ago = useAgo(q.data?.last_seen_at)
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  if (!q.data) return <LoadingState shape="figures" />
  const d = q.data
  const h = d.health
  const host = h?.host
  const svc = h?.services
  const { level, open, critical } = serverLevel(d)
  const l = LEVEL[level]
  const hist = d.history
  const closed = d.issues.filter((i) => i.resolved_at).sort((a, b) => b.opened_at.localeCompare(a.opened_at)).slice(0, 25)
  const openSorted = [...open, ...d.issues.filter((i) => !i.resolved_at && i.severity === 'info')]
    .sort((a, b) => (a.severity === 'critical' ? 0 : 1) - (b.severity === 'critical' ? 0 : 1))
  const ct = d.calls_today
  const maxHour = Math.max(1, ...ct.by_hour)
  const nowHour = Number(new Date(d.server_time).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Dhaka' }))

  if (level === 'never') {
    return <Card><CardContent className="py-2"><EmptyState title="The gateway has never checked in" description="Set up the gateway server (pbx-gateway/README.md); this page fills in within a minute of its first check-in." /></CardContent></Card>
  }

  return (
    <div className="space-y-4">
      {/* The answer first: running well, needs attention, or offline. */}
      <Card className="gap-0 py-0">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-4">
          <span className="relative mt-1.5 flex size-3 shrink-0">
            {level === 'good' && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500/50 motion-reduce:hidden" />}
            <span className={cn('relative inline-flex size-3 rounded-full', l.dot)} />
          </span>
          <div className="min-w-0 flex-1">
            <p className={cn('text-base font-medium', l.text)}>
              {level === 'good' ? 'Running well' : level === 'down' ? 'Offline' : `Needs attention: ${open.length} problem${open.length === 1 ? '' : 's'}${critical ? `, ${critical} serious` : ''}`}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {d.version ?? 'Asterisk'}{h?.commit ? ` · code ${h.commit}` : ''} · last check-in {ago == null ? '—' : ago < 60 ? `${ago} s ago` : `${duration(ago)} ago`}
              {' · '}updates every 15 s
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(healthReport(d)).then(() => toast.success('Report copied'), () => toast.error('Could not copy'))}>
            <Copy /> Copy report
          </Button>
        </div>
        {openSorted.length > 0 && (
          <ul className="border-t px-4">{openSorted.map((i) => <IssueRow key={`${i.key}-${i.opened_at}`} i={i} now={d.server_time} />)}</ul>
        )}
      </Card>

      <StatGroup>
        <StatCard label="CPU" value={pct(host?.cpuPct)} hint={host?.load ? `load ${host.load[1]} on ${host.cores} core${host.cores === 1 ? '' : 's'}` : undefined}
          tone={(host?.cpuPct ?? 0) >= 90 ? 'warning' : 'default'} />
        <StatCard label="Memory" value={pct(host?.memUsedPct)} hint={host ? `${formatNumber(host.memAvailableMb)} MB free of ${formatNumber(host.memTotalMb)}` : undefined}
          tone={(host?.memUsedPct ?? 0) >= 85 ? 'warning' : 'default'} />
        <StatCard label="Disk" value={pct(host?.disk?.usedPct)} hint={host?.disk ? `${host.disk.usedGb} of ${host.disk.totalGb} GB` : undefined}
          tone={(host?.disk?.usedPct ?? 0) >= 80 ? 'warning' : 'default'} />
        <StatCard label="Uptime, 24 h" value={d.uptime.pct == null ? '—' : `${formatNumber(d.uptime.pct, d.uptime.pct < 100 ? 2 : 0)}%`}
          hint={host?.uptimeSeconds ? `server up ${duration(host.uptimeSeconds)}` : undefined} tone={d.uptime.pct != null && d.uptime.pct < 99 ? 'warning' : 'default'} />
        <StatCard label="Calls now" value={formatNumber(d.active_calls ?? 0)} hint={`${formatNumber(d.softphones_online ?? 0)} phones signed in`} />
        <StatCard label="Network" value={rate(host?.net?.rxBps)} hint={`in · ${rate(host?.net?.txBps)} out`} />
      </StatGroup>

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <Card>
          <CardHeader><CardTitle className="text-sm">Services</CardTitle><CardDescription>Checked on the server every 30 seconds.</CardDescription></CardHeader>
          <CardContent>
            <ul>
              <ServiceRow ok={svc?.asterisk?.ok ?? null} name="Asterisk (calls)"
                detail={svc?.asterisk?.ok ? `Answering${svc.asterisk.startedAt ? ` · up ${duration((Date.now() - new Date(svc.asterisk.startedAt).getTime()) / 1000)}` : ''}` : svc?.asterisk?.error ?? 'Not reported yet'} />
              <ServiceRow ok={svc?.proxy?.ok ?? null} name="Browser phone connection (port 8089)"
                detail={svc?.proxy ? (svc.proxy.ok ? `Answering in ${svc.proxy.ms} ms` : `Not answering${svc.proxy.error ? ` (${svc.proxy.error})` : ''}`) : 'Not reported yet'} />
              <ServiceRow ok={svc?.proxy?.certDaysLeft == null ? null : svc.proxy.certDaysLeft >= 14} name="Certificate"
                detail={svc?.proxy?.certValidTo ? `${svc.proxy.certDaysLeft} days left · ends ${formatDateTime(svc.proxy.certValidTo)} · renews by itself` : 'Not reported yet'} />
              <ServiceRow ok={svc?.turn?.ok ?? null} name="TURN relay (sound through strict networks)"
                detail={svc?.turn ? (svc.turn.ok ? `Listening · ${svc.turn.ms} ms` : 'Not listening') : 'Not reported yet'} />
              <ServiceRow ok={svc?.database ? (svc.database.state === 'connected' ? true : svc.database.state === 'unknown' ? null : false) : null} name="Database link (softphone sign-in)"
                detail={!svc?.database || svc.database.state === 'unknown' ? 'Not reported yet'
                  : svc.database.state === 'connected' ? `Connected${svc.database.forSeconds != null ? ` for ${duration(svc.database.forSeconds)}` : ''}`
                    : svc.database.state === 'stale' ? `Not checked for ${duration(svc.database.checkedSecondsAgo)}` : 'Disconnected'} />
              <ServiceRow ok={d.online} name="Gateway controller"
                detail={h?.controller ? `Up ${duration(h.controller.uptimeSeconds)} · ${h.controller.memMb} MB · ${h.errors?.last10m ?? 0} error${h.errors?.last10m === 1 ? '' : 's'} in 10 min` : d.online ? 'Checking in' : 'Not checking in'} />
              <ServiceRow ok={h?.recordings ? h.recordings.waiting < 20 : null} name="Recordings waiting to upload"
                detail={h?.recordings ? `${h.recordings.waiting} file${h.recordings.waiting === 1 ? '' : 's'}${h.recordings.bytes ? ` · ${(h.recordings.bytes / 1e6).toFixed(1)} MB` : ''}` : 'Not reported yet'} />
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Phone lines</CardTitle><CardDescription>Each merchant's IPTSP line as Asterisk sees it.</CardDescription></CardHeader>
          <CardContent>
            {d.lines.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No phone line yet. A line shows here once a merchant's number and SIP password are saved.</p>
            ) : (
              <ul>
                {d.lines.map((x) => {
                  const ok = x.registration ? x.registration === 'Registered' : x.state === 'online' ? true : null
                  return (
                    <li key={x.name} className="flex items-center gap-2.5 border-b py-2.5 last:border-0">
                      {ok == null ? <CircleDashed className="size-4 text-muted-foreground" /> : ok ? <CheckCircle2 className="size-4 text-emerald-600" /> : <XCircle className="size-4 text-red-600" />}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm">{x.merchant ? `#${x.merchant.number} ${x.merchant.name}` : x.name}</p>
                        <p className="truncate font-mono text-xs text-muted-foreground">{x.name}</p>
                      </div>
                      <Badge variant={ok ? 'success' : ok === false ? 'danger' : 'neutral'}>{x.registration ?? x.state ?? 'unknown'}</Badge>
                    </li>
                  )
                })}
              </ul>
            )}
            {d.trunk_sync?.error && <p className="mt-2 text-xs text-red-600">Could not fetch the lines: {d.trunk_sync.error}</p>}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-sm">Last 24 hours</CardTitle><CardDescription>One point every 5 minutes. The dashed line is where a warning starts.</CardDescription></CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <PercentChart points={hist} field="cpu" warnAt={90} label="CPU" now={d.server_time} />
          <PercentChart points={hist} field="mem" warnAt={85} label="Memory" now={d.server_time} />
          <PercentChart points={hist} field="disk" warnAt={80} label="Disk" now={d.server_time} />
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[13px]">
              <span className="text-muted-foreground">Calls at once</span>
              <span className="tabular-nums">peak {formatNumber(Math.max(0, ...hist.map((p) => p.calls ?? 0)))}</span>
            </div>
            <Series vals={hist.filter((p) => typeof p.calls === 'number').map((p) => ({ t: new Date(p.t).getTime(), v: p.calls! }))}
              max={Math.max(4, ...hist.map((p) => p.calls ?? 0))} now={d.server_time} />
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Calls today</CardTitle>
            <CardDescription>Bangladesh time{d.scope_all ? ', every merchant' : ', your merchants only'}{ct.stores ? ` · ${ct.stores} merchant${ct.stores === 1 ? '' : 's'}` : ''}.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid grid-cols-3 gap-x-4 gap-y-3 text-sm sm:grid-cols-6">
              {([['Calls', ct.total], ['Answered', ct.answered], ['Missed', ct.missed], ['Not reached', ct.not_reached], ['Failed', ct.failed], ['Minutes', ct.minutes]] as const).map(([k, v]) => (
                <div key={k} className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-medium tabular-nums">{formatNumber(v, k === 'Minutes' && v % 1 ? 1 : 0)}</dd></div>
              ))}
            </dl>
            <div>
              <div className="flex h-16 items-end gap-[3px]" role="img" aria-label="Calls by hour today">
                {ct.by_hour.map((n, hr) => (
                  <div key={hr} title={`${String(hr).padStart(2, '0')}:00 · ${n} call${n === 1 ? '' : 's'}`}
                    className={cn('flex-1 rounded-[2px]', hr > nowHour ? 'bg-muted/40' : n ? 'bg-brand' : 'bg-muted')}
                    style={{ height: `${n ? Math.max(8, (n / maxHour) * 100) : 4}%` }} />
                ))}
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-muted-foreground tabular-nums"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Recent gateway errors</CardTitle><CardDescription>The controller's last warnings in 10 minutes. Phone numbers are hidden.</CardDescription></CardHeader>
          <CardContent>
            {h?.errors?.recent?.length ? (
              <ul className="space-y-2">
                {[...h.errors.recent].reverse().map((e, n) => (
                  <li key={`${e.t}-${n}`} className="flex gap-2 text-xs">
                    <span className="shrink-0 text-muted-foreground tabular-nums">{sinceTime(e.t)}</span>
                    <span className={cn('shrink-0', e.level === 'error' ? 'text-red-600' : 'text-amber-600')}>{e.level}</span>
                    <span className="min-w-0 break-words">{e.msg}{e.error ? <span className="text-muted-foreground">: {e.error}</span> : null}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="py-6 text-center text-sm text-muted-foreground">No errors in the last 10 minutes.</p>}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-sm">History</CardTitle><CardDescription>Problems that closed, restarts, updates and missed check-ins.</CardDescription></CardHeader>
        <CardContent>
          {closed.length ? <ul>{closed.map((i) => <IssueRow key={`${i.key}-${i.opened_at}`} i={i} now={d.server_time} />)}</ul>
            : <p className="py-6 text-center text-sm text-muted-foreground">Nothing yet. Problems and restarts are listed here once they happen.</p>}
        </CardContent>
      </Card>
    </div>
  )
}
