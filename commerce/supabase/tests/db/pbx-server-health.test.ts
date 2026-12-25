import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asService, asSystem, asUser, closePool, expectError, inTx, value, type Db } from '../support/db'
import { createPlatformStaff, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 66 (26 Dec 2026, the owner: "a live update that the server is running perfectly, server usage, some issue came
// or not"): Super Admin → Cloud Calling → Server. The gateway's 30-second check-in carries the server's figures; the
// database keeps 24 hours of them and an issue log.

type J = Record<string, any>
type Issue = { key: string; severity: string; title: string; detail: string; opened_at: string; resolved_at: string | null }

const healthy = (over: J = {}): J => ({
  v: 1, commit: 'abc123',
  host: { cores: 1, cpuPct: 12, stealPct: 0, load: [0.2, 0.3, 0.2], memTotalMb: 1987, memAvailableMb: 1300, memUsedPct: 34.6,
    swapTotalMb: 2047, swapUsedMb: 0, swapUsedPct: 0, disk: { totalGb: 24, usedGb: 5.3, usedPct: 22.1 }, uptimeSeconds: 5000,
    net: { rxBps: 1200, txBps: 900 }, ...(over.host ?? {}) },
  services: { asterisk: { ok: true, startedAt: '2026-12-26T10:00:00Z' }, proxy: { ok: true, ms: 4, trusted: true, certDaysLeft: 89 },
    turn: { ok: true, ms: 1 }, database: { state: 'connected', forSeconds: 600, checkedSecondsAgo: 12 }, ...(over.services ?? {}) },
  lines: over.lines ?? [],
  recordings: { waiting: 0, bytes: 0 },
  errors: { last10m: 0, warnings10m: 0, recent: [] },
  ...Object.fromEntries(Object.entries(over).filter(([k]) => !['host', 'services', 'lines'].includes(k))),
})

async function ping(db: Db, health: J | string, extra: J = {}) {
  await asService(db)
  await db.query(`select public.pbx_gw_ping('Asterisk 23.5.0', $1::jsonb)`,
    [JSON.stringify({ trunks: [], softphonesOnline: 2, activeCalls: 1, trunkSync: { at: 'x', trunks: 0 }, ...extra, health })])
}
async function row(db: Db) {
  await asSystem(db, null)
  return (await db.query(`select health_issues, health_history, history_at, last_seen_at from public.pbx_gateway_status where id`)).rows[0] as
    { health_issues: Issue[]; health_history: J[]; history_at: string | null }
}
const open = (issues: Issue[]) => issues.filter((i) => !i.resolved_at).map((i) => `${i.key}:${i.severity}`).sort()
/** Moves the clock back on the open issues and the last history point, as if the check-ins were minutes apart. */
async function age(db: Db, minutes: number) {
  await asSystem(db, null)
  await db.query(`update public.pbx_gateway_status set
      health_issues = (select coalesce(jsonb_agg(case when x ->> 'resolved_at' is null
        then x || jsonb_build_object('last_seen_at', now() - make_interval(mins => $1)) else x end), '[]') from jsonb_array_elements(health_issues) x),
      history_at = history_at - make_interval(mins => $1), last_seen_at = now() - make_interval(secs => 30) where id`, [minutes])
}
async function asPbxAdmin(db: Db, scope: 'ALL' | 'ASSIGNED' = 'ALL') {
  const id = await createPlatformStaff(db, 'PBX_ADMIN', { scope })
  await asUser(db, id, 'pbx@platform.example', null)
}

describe('Cloud Calling server health', () => {
  it('opens a problem when a check-in shows it, keeps it through one good check-in, closes it after two', () =>
    inTx(async (db) => {
      await asSystem(db, null)
      await db.query(`update public.pbx_gateway_status set health_issues = '[]', health_history = '[]', history_at = null, last_seen_at = null where id`)
      await ping(db, healthy({ host: { disk: { totalGb: 24, usedGb: 21, usedPct: 87.5 } } }))
      let r = await row(db)
      expect(open(r.health_issues)).toEqual(['disk:warning'])
      expect(r.health_issues[0]).toMatchObject({ title: 'Disk filling up', detail: '87.5% used (21 of 24 GB)' })

      // Worse: the same issue, now critical, not a second one.
      await ping(db, healthy({ host: { disk: { totalGb: 24, usedGb: 23, usedPct: 95 } } }))
      r = await row(db)
      expect(open(r.health_issues)).toEqual(['disk:critical'])
      expect(r.health_issues).toHaveLength(1)

      // One good check-in right after: still open (a figure on the limit does not flap).
      await ping(db, healthy())
      expect(open((await row(db)).health_issues)).toEqual(['disk:critical'])
      // A minute on with no sign of it: closed.
      await age(db, 2)
      await ping(db, healthy())
      r = await row(db)
      expect(open(r.health_issues)).toEqual([])
      expect(r.health_issues.find((i) => i.key === 'disk')!.resolved_at).not.toBeNull()
    }))

  it('names every kind of problem, and never breaks a check-in on odd values', () =>
    inTx(async (db) => {
      await asSystem(db, null)
      await db.query(`update public.pbx_gateway_status set health_issues = '[]', health_history = '[]', history_at = null where id`)
      await ping(db, healthy({
        host: { memUsedPct: 95, memAvailableMb: 90, swapUsedPct: 70, load: [2.1, 3.4, 2.0], stealPct: 30 },
        services: { asterisk: { ok: false, error: 'connect ECONNREFUSED 127.0.0.1:8088' }, proxy: { ok: false, error: 'ECONNREFUSED' },
          turn: { ok: false }, database: { state: 'down' } },
        lines: [{ name: 'vdtrunk-ATHERON', status: 'Rejected' }, { name: 'vdtrunk-SONAR', status: 'Registered' }],
        recordings: { waiting: 25, bytes: 1 }, errors: { last10m: 9, warnings10m: 0, recent: [] },
      }), { trunkSync: { at: 'x', trunks: 0, error: 'fetch failed' } })
      expect(open((await row(db)).health_issues)).toEqual([
        'asterisk:critical', 'cpu:critical', 'database:critical', 'errors:warning', 'line:vdtrunk-ATHERON:warning', 'memory:critical',
        'proxy:critical', 'recordings:warning', 'steal:warning', 'swap:warning', 'trunk_sync:warning', 'turn:warning'])

      // A certificate near its end, a database link nobody checked lately.
      await age(db, 2)
      await ping(db, healthy({ services: { proxy: { ok: true, certDaysLeft: 2 }, database: { state: 'stale', checkedSecondsAgo: 400 } } }))
      const issues = (await row(db)).health_issues
      expect(open(issues)).toEqual(['cert:critical', 'database:warning'])
      expect(issues.find((i) => i.key === 'database' && !i.resolved_at)!.detail).toBe('Last checked 7 minute(s) ago')

      // Text where numbers belong, a string for the lines, an error from the collector: the check-in still lands.
      await ping(db, { host: { disk: { usedPct: 'lots' }, load: 'x', cores: 0 }, services: 'down', lines: 'none', error: 'statfs failed' })
      await ping(db, 'not an object')
      await asSystem(db, null)
      expect(await value(db, `select last_seen_at > now() - interval '1 minute' from public.pbx_gateway_status where id`)).toBe(true)
    }))

  it('logs restarts, updates and missed check-ins on the timeline', () =>
    inTx(async (db) => {
      await asSystem(db, null)
      await db.query(`update public.pbx_gateway_status set health_issues = '[]', health_history = '[]', history_at = null where id`)
      await ping(db, healthy())
      await asSystem(db, null)
      await db.query(`update public.pbx_gateway_status set last_seen_at = now() - interval '10 minutes' where id`)
      await ping(db, healthy({ commit: 'def456', host: { uptimeSeconds: 40 } }))
      const issues = (await row(db)).health_issues
      expect(issues.map((i) => i.key).sort()).toEqual(['offline', 'reboot', 'update'])
      expect(issues.every((i) => i.resolved_at)).toBe(true)
      expect(issues.find((i) => i.key === 'offline')!.detail).toBe('No check-in for 10 minute(s)')
      expect(issues.find((i) => i.key === 'update')!.detail).toBe('Code def456 (was abc123)')

      await ping(db, healthy({ commit: 'def456', host: { uptimeSeconds: 70 }, services: { asterisk: { ok: true, startedAt: '2026-12-26T11:00:00Z' } } }))
      expect((await row(db)).health_issues.map((i) => i.key)).toContain('asterisk_restart')
    }))

  it('keeps one point every 5 minutes for 24 hours', () =>
    inTx(async (db) => {
      await asSystem(db, null)
      await db.query(`update public.pbx_gateway_status set health_issues = '[]', health_history = '[]', history_at = null where id`)
      await ping(db, healthy())
      await ping(db, healthy())
      let r = await row(db)
      expect(r.health_history).toHaveLength(1)
      expect(r.health_history[0]).toMatchObject({ cpu: 12, mem: 34.6, disk: 22.1, swap: 0, load: 0.3, rx: 1200, tx: 900, calls: 1, phones: 2 })
      await age(db, 6)
      await ping(db, healthy())
      expect((await row(db)).health_history).toHaveLength(2)

      await asSystem(db, null)
      await db.query(`update public.pbx_gateway_status set history_at = now() - interval '1 hour',
        health_history = (select jsonb_agg(jsonb_build_object('t', now() - make_interval(mins => 5 * g), 'cpu', g)) from generate_series(300, 1, -1) g) where id`)
      await ping(db, healthy())
      r = await row(db)
      expect(r.health_history).toHaveLength(288)
      expect(r.health_history.at(-1)).toMatchObject({ cpu: 12 })
      expect(r.health_history[0]).toMatchObject({ cpu: 287 })
    }))

  it('Super Admin reads it live: offline as an open issue, uptime, lines and today\'s calls; staff of a store cannot', () =>
    inTx(async (db) => {
      await asSystem(db, null)
      await db.query(`update public.pbx_gateway_status set health_issues = '[]', health_history = '[]', history_at = null where id`)
      await ping(db, healthy({ lines: [{ name: 'vdtrunk-NOBODY', status: 'Registered' }] }))
      await asSystem(db)
      const businessId = await value<string>(db, `select id from public.pbx_businesses where merchant_id = $1 and is_primary`, [MERCHANT_1])
      await db.query(`insert into public.pbx_call_records (business_id, merchant_id, direction, kind, status, requested_at, answered_at, billed_seconds)
        values ($1, $2, 'OUTBOUND', 'MANUAL', 'COMPLETED', now(), now(), 90),
               ($1, $2, 'INBOUND', 'INBOUND', 'NO_ANSWER', now(), null, 0),
               ($1, $2, 'OUTBOUND', 'MANUAL', 'FAILED', now(), null, 0),
               ($1, $2, 'OUTBOUND', 'MANUAL', 'COMPLETED', now() - interval '3 days', now(), 60)`, [businessId, MERCHANT_1])

      await asPbxAdmin(db)
      let h = await value<J>(db, `select public.platform_pbx_health()`)
      expect(h).toMatchObject({ online: true, active_calls: 1, softphones_online: 2, scope_all: true })
      expect(h.health.host.disk.usedPct).toBe(22.1)
      expect(h.history).toHaveLength(1)
      expect(h.lines).toEqual([{ name: 'vdtrunk-NOBODY', state: null, registration: 'Registered', merchant: null }])
      expect(h.calls_today).toMatchObject({ total: 3, answered: 1, missed: 1, not_reached: 1, failed: 1, minutes: 1.5, stores: 1 })
      expect(h.calls_today.by_hour).toHaveLength(24)

      // Ten minutes without a check-in: offline now, as an open critical issue, and it shows in the uptime.
      await asSystem(db, null)
      await db.query(`update public.pbx_gateway_status set last_seen_at = now() - interval '10 minutes',
        health_history = jsonb_build_array(jsonb_build_object('t', now() - interval '2 hours')) where id`)
      await asPbxAdmin(db)
      h = await value<J>(db, `select public.platform_pbx_health()`)
      expect(h.online).toBe(false)
      expect(open(h.issues)).toEqual(['offline:critical'])
      expect(h.uptime.pct).toBeCloseTo(91.67, 1)

      // An employee limited to some stores sees the server, but no other store's calls or lines.
      await asPbxAdmin(db, 'ASSIGNED')
      h = await value<J>(db, `select public.platform_pbx_health()`)
      expect(h.calls_today.total).toBe(0)
      expect(h.lines).toEqual([])
      expect(h.scope_all).toBe(false)

      const staff = await createStaff(db, 'OWNER')
      await asUser(db, staff)
      await expectError(db, `select public.platform_pbx_health()`, [], /permission|PERMISSION/)
      await expectError(db, `select public.pbx_gw_ping('x', '{}')`, [], /permission|PERMISSION/)
    }))
})
