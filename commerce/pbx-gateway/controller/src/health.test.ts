import { mkdir, mkdtemp, utimes, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { collectHealth, cpuBetween, parseCpu, parseMeminfo, parseNetDev, parsePgsqlStatus, parseRegistrations, tcpCheck } from './health.ts'
import { log, recentProblems } from './log.ts'

describe('server health parsers', () => {
  it('reads CPU use between two /proc/stat readings, with steal and I/O wait', () => {
    const a = parseCpu('cpu  100 0 100 700 50 0 0 50 0 0\ncpu0 1 2 3 4\n')!
    const b = parseCpu('cpu  200 0 150 800 60 0 0 90 0 0\n')!
    expect(a).toEqual({ busy: 250, total: 1000, steal: 50, iowait: 50 })
    // 190 more ticks busy (100 user, 50 system, 40 steal; I/O wait counts as idle) of 300 more in all.
    expect(cpuBetween(a, b)).toEqual({ pct: 63.3, stealPct: 13.3, iowaitPct: 3.3 })
    expect(cpuBetween(b, b)).toBeNull()
    expect(parseCpu('nothing')).toBeNull()
  })

  it('reads memory, swap and the real network cards only', () => {
    expect(parseMeminfo('MemTotal:        2035000 kB\nMemAvailable:    1300000 kB\nSwapTotal: 2097148 kB\nSwapFree: 2097148 kB\n'))
      .toEqual({ MemTotal: 2035000, MemAvailable: 1300000, SwapTotal: 2097148, SwapFree: 2097148 })
    const dev = [
      'Inter-|   Receive                                                |  Transmit',
      ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
      '    lo: 9999 1 0 0 0 0 0 0 9999 1 0 0 0 0 0 0',
      '  ens3: 1000 10 0 0 0 0 0 0 400 5 0 0 0 0 0 0',
      'docker0: 5000 1 0 0 0 0 0 0 5000 1 0 0 0 0 0 0',
      'veth12ab: 7000 1 0 0 0 0 0 0 7000 1 0 0 0 0 0 0',
    ].join('\n')
    expect(parseNetDev(dev)).toEqual({ rx: 1000, tx: 400 })
  })

  it('keeps only whether Asterisk reaches the database, never its address or user', () => {
    const up = parsePgsqlStatus('Connected to postgres@db.example.com, port 5432 with username gw.ref for 1 hour, 2 minutes, 5 seconds.\n')
    expect(up).toEqual({ connected: true, forSeconds: 3725 })
    expect(JSON.stringify(up)).not.toContain('example')
    expect(parsePgsqlStatus('Unable to connect postgres@db.example.com, port 5432 with username gw.ref\n')).toEqual({ connected: false, forSeconds: null })
    expect(parsePgsqlStatus('')).toBeNull()
  })

  it("reads each phone line's registration", () => {
    const text = [
      ' <Registration/ServerURI..............................>  <Auth....................>  <Status.......>',
      '==========================================================================================',
      '',
      ' vdtrunk-ATHERON-reg/sip:sip.iptsp.example:5060          vdtrunk-ATHERON-auth        Registered        (exp. 3517s)',
      ' vdtrunk-7-reg/sip:10.0.0.9:5060                          vdtrunk-7-auth              Rejected',
      '',
      'Objects found: 2',
    ].join('\n')
    expect(parseRegistrations(text)).toEqual([{ name: 'vdtrunk-ATHERON', status: 'Registered' }, { name: 'vdtrunk-7', status: 'Rejected' }])
    expect(parseRegistrations('No objects found.\n')).toEqual([])
  })

  it('tells a listening port from a closed one', async () => {
    const server = createServer().listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    const port = (server.address() as { port: number }).port
    expect((await tcpCheck('127.0.0.1', port)).ok).toBe(true)
    server.close()
    await new Promise((r) => server.once('close', r))
    const closed = await tcpCheck('127.0.0.1', port, 1000)
    expect(closed.ok).toBe(false)
  })
})

describe('the last warnings', () => {
  it('keeps warnings and errors, hides phone numbers, skips info', () => {
    const start = Date.now()
    log('info', 'trunks updated', { trunks: 1 })
    log('warn', 'callback failed', { error: 'call to 01712345678 refused' })
    log('error', 'trunk sync failed', { error: 'fetch failed' })
    const got = recentProblems(start)
    expect(got.map((p) => p.msg)).toEqual(['callback failed', 'trunk sync failed'])
    expect(got[0].error).toBe('call to ••• refused')
  })
})

describe('collectHealth', () => {
  it('reports the host, the files Asterisk wrote and recordings waiting', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vd-health-'))
    const proc = join(dir, 'proc')
    await mkdir(join(proc, 'net'), { recursive: true })
    await writeFile(join(proc, 'stat'), 'cpu  100 0 100 700 50 0 0 50 0 0\n')
    await writeFile(join(proc, 'meminfo'), 'MemTotal: 2048000 kB\nMemAvailable: 512000 kB\nSwapTotal: 1024000 kB\nSwapFree: 512000 kB\n')
    await writeFile(join(proc, 'loadavg'), '0.50 0.40 0.30 1/200 1234\n')
    await writeFile(join(proc, 'uptime'), '7200.55 100.0\n')
    await writeFile(join(proc, 'net', 'dev'), 'h\nh\n  eth0: 100 0 0 0 0 0 0 0 50 0 0 0 0 0 0 0\n')
    const health = join(dir, 'health')
    await mkdir(health)
    await writeFile(join(health, 'pgsql.txt'), 'Connected to postgres@db.example.com, port 5432 with username u for 30 seconds.\n')
    await writeFile(join(health, 'registrations.txt'), ' vdtrunk-ATHERON-reg/sip:h:5060  vdtrunk-ATHERON-auth  Registered (exp. 60s)\n')
    const old = new Date(Date.now() - 10 * 60_000)
    await utimes(join(health, 'registrations.txt'), old, old)
    const rec = join(dir, 'rec')
    await mkdir(rec)
    await writeFile(join(rec, 'call-1.wav'), Buffer.alloc(2048))

    const h = await collectHealth({ recordingsDir: rec, healthDir: health, httpsPort: 1, turnPort: 1, proc }) as {
      host: Record<string, unknown>; services: Record<string, Record<string, unknown>>; lines: unknown; recordings: unknown
    }
    expect(h.host).toMatchObject({ memTotalMb: 2000, memAvailableMb: 500, memUsedPct: 75, swapUsedPct: 50, load: [0.5, 0.4, 0.3], uptimeSeconds: 7201 })
    expect(h.services.database).toMatchObject({ state: 'connected', forSeconds: 30 })
    expect(h.services.proxy.ok).toBe(false)
    expect(h.services.turn.ok).toBe(false)
    // A registrations file 10 minutes old means the loop stopped: no line status rather than an old one.
    expect(h.lines).toBeNull()
    expect(h.recordings).toEqual({ waiting: 1, bytes: 2048 })
    expect(JSON.stringify(h)).not.toContain('example.com')
  })
})
