// Server health for Super Admin → Cloud Calling → Server: the host's CPU, memory, disk and network, the gateway's own
// services (web proxy and its certificate, TURN, Asterisk's database link), the phone lines' registrations, recordings
// waiting to upload and the last warnings. Sent inside the 30-second check-in. Never a password, token, phone number
// or database address: the files Asterisk writes for it are read here and only their meaning is sent.
import { readdir, readFile, stat, statfs } from 'node:fs/promises'
import { connect as tcpConnect } from 'node:net'
import { availableParallelism } from 'node:os'
import { connect as tlsConnect } from 'node:tls'
import { recentProblems } from './log.ts'

export interface CpuTimes { busy: number; total: number; steal: number; iowait: number }
export interface NetTotals { rx: number; tx: number }

/** The "cpu" line of /proc/stat (user nice system idle iowait irq softirq steal …), in ticks. */
export function parseCpu(text: string): CpuTimes | null {
  const line = text.split('\n').find((l) => l.startsWith('cpu '))
  if (!line) return null
  const n = line.trim().split(/\s+/).slice(1, 9).map(Number)
  if (n.length < 5 || n.some((x) => !Number.isFinite(x))) return null
  const total = n.reduce((a, b) => a + b, 0)
  const idle = n[3] + n[4]
  return { busy: total - idle, total, steal: n[7] ?? 0, iowait: n[4] }
}

/** Percentages between two /proc/stat readings. */
export function cpuBetween(a: CpuTimes, b: CpuTimes): { pct: number; stealPct: number; iowaitPct: number } | null {
  const total = b.total - a.total
  if (total <= 0) return null
  const pct = (x: number) => Math.max(0, Math.min(100, Math.round((x / total) * 1000) / 10))
  return { pct: pct(b.busy - a.busy), stealPct: pct(b.steal - a.steal), iowaitPct: pct(b.iowait - a.iowait) }
}

/** /proc/meminfo values in kB. */
export function parseMeminfo(text: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const line of text.split('\n')) {
    const m = /^(\w+):\s+(\d+)/.exec(line)
    if (m) out[m[1]] = Number(m[2])
  }
  return out
}

/** Bytes received and sent on the server's real network cards (not loopback or Docker's bridges). */
export function parseNetDev(text: string): NetTotals {
  let rx = 0
  let tx = 0
  for (const line of text.split('\n').slice(2)) {
    const m = /^\s*([^:\s]+):\s*(.*)$/.exec(line)
    if (!m || /^(lo|docker|veth|br-|virbr|tun|tap)/.test(m[1])) continue
    const f = m[2].trim().split(/\s+/).map(Number)
    if (f.length >= 9 && Number.isFinite(f[0]) && Number.isFinite(f[8])) { rx += f[0]; tx += f[8] }
  }
  return { rx, tx }
}

/** "realtime show pgsql status": connected or not, and for how long. The address and user name are not kept. */
export function parsePgsqlStatus(text: string): { connected: boolean; forSeconds: number | null } | null {
  if (!text.trim()) return null
  if (!/^\s*Connected to /m.test(text)) return { connected: false, forSeconds: null }
  const tail = /\bfor (.+?)\.?\s*$/m.exec(text)?.[1] ?? ''
  const unit: Record<string, number> = { year: 31_536_000, week: 604_800, day: 86_400, hour: 3_600, minute: 60, second: 1 }
  let s = 0
  let seen = false
  for (const m of tail.matchAll(/(\d+)\s*(year|week|day|hour|minute|second)s?/g)) { s += Number(m[1]) * unit[m[2]]; seen = true }
  return { connected: true, forSeconds: seen ? s : null }
}

/** "pjsip show registrations": each phone line's registration with its company (Registered, Rejected, …). */
export function parseRegistrations(text: string): Array<{ name: string; status: string }> {
  const out: Array<{ name: string; status: string }> = []
  for (const line of text.split('\n')) {
    const m = /^\s*(vdtrunk-[A-Za-z0-9_-]+?)(?:-reg)?\/\S+\s+\S+\s+([A-Za-z]+)/.exec(line)
    if (m && !out.some((r) => r.name === m[1])) out.push({ name: m[1], status: m[2] })
  }
  return out
}

/** Opens a TCP connection and closes it: is the service listening? */
export function tcpCheck(host: string, port: number, timeoutMs = 3000): Promise<{ ok: boolean; ms: number; error?: string }> {
  const start = Date.now()
  return new Promise((resolve) => {
    const s = tcpConnect({ host, port })
    const done = (ok: boolean, error?: string) => { s.destroy(); resolve({ ok, ms: Date.now() - start, ...(error ? { error } : {}) }) }
    s.setTimeout(timeoutMs, () => done(false, 'no answer'))
    s.once('connect', () => done(true))
    s.once('error', (e: NodeJS.ErrnoException) => done(false, e.code ?? 'error'))
  })
}

/** A TLS handshake with the web proxy: is it up, and when does its certificate end? */
export function tlsCheck(host: string, port: number, servername: string | undefined, timeoutMs = 4000): Promise<{
  ok: boolean; ms: number; trusted?: boolean; certValidTo?: string; certDaysLeft?: number; error?: string
}> {
  const start = Date.now()
  return new Promise((resolve) => {
    // rejectUnauthorized off only to read the certificate on a failed check too; "trusted" says whether it passed.
    const s = tlsConnect({ host, port, servername, rejectUnauthorized: false })
    const finish = (r: Awaited<ReturnType<typeof tlsCheck>>) => { s.destroy(); resolve(r) }
    s.setTimeout(timeoutMs, () => finish({ ok: false, ms: Date.now() - start, error: 'no answer' }))
    s.once('secureConnect', () => {
      const cert = s.getPeerCertificate()
      const to = cert?.valid_to ? new Date(cert.valid_to) : null
      const valid = to && !Number.isNaN(to.getTime())
      finish({
        ok: true, ms: Date.now() - start, trusted: s.authorized,
        ...(valid ? { certValidTo: to.toISOString(), certDaysLeft: Math.floor((to.getTime() - Date.now()) / 86_400_000) } : {}),
      })
    })
    s.once('error', (e: NodeJS.ErrnoException) => finish({ ok: false, ms: Date.now() - start, error: e.code ?? 'error' }))
  })
}

export interface HealthOptions {
  recordingsDir: string
  healthDir: string
  publicHost?: string
  httpsPort: number
  turnPort: number
  proc?: string
}

let lastCpu: { at: number; t: CpuTimes } | null = null
let lastNet: { at: number; t: NetTotals } | null = null

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d
const read = (path: string) => readFile(path, 'utf8').catch(() => '')

/** A file Asterisk's check loop writes, with its age: older than 3 minutes means the loop stopped. */
async function asteriskFile(dir: string, name: string): Promise<{ text: string; ageSeconds: number } | null> {
  try {
    const [st, text] = await Promise.all([stat(`${dir}/${name}`), readFile(`${dir}/${name}`, 'utf8')])
    return { text, ageSeconds: Math.round((Date.now() - st.mtimeMs) / 1000) }
  } catch { return null }
}

export async function collectHealth(o: HealthOptions): Promise<Record<string, unknown>> {
  const proc = o.proc ?? '/proc'
  const [statText, memText, loadText, upText, netText] = await Promise.all(
    ['stat', 'meminfo', 'loadavg', 'uptime', 'net/dev'].map((f) => read(`${proc}/${f}`)))

  // CPU and network are rates: compared with the reading of the check before (a short wait on the first one).
  let cpuNow = parseCpu(statText)
  if (cpuNow && !lastCpu) {
    lastCpu = { at: Date.now(), t: cpuNow }
    await new Promise((r) => setTimeout(r, 500))
    cpuNow = parseCpu(await read(`${proc}/stat`))
  }
  const cpu = cpuNow && lastCpu ? cpuBetween(lastCpu.t, cpuNow) : null
  if (cpuNow) lastCpu = { at: Date.now(), t: cpuNow }
  const netNow = parseNetDev(netText)
  const netSecs = lastNet ? (Date.now() - lastNet.at) / 1000 : 0
  const net = lastNet && netSecs > 0 && netNow.rx >= lastNet.t.rx && netNow.tx >= lastNet.t.tx
    ? { rxBps: Math.round((netNow.rx - lastNet.t.rx) / netSecs), txBps: Math.round((netNow.tx - lastNet.t.tx) / netSecs) } : null
  lastNet = { at: Date.now(), t: netNow }

  const mem = parseMeminfo(memText)
  const memTotal = mem.MemTotal ?? 0
  const memAvail = mem.MemAvailable ?? mem.MemFree ?? 0
  const swapTotal = mem.SwapTotal ?? 0
  const swapUsed = swapTotal - (mem.SwapFree ?? swapTotal)
  const load = loadText.trim().split(/\s+/).slice(0, 3).map(Number)

  let disk: Record<string, number> | null = null
  try {
    const fs = await statfs('/')
    const used = (fs.blocks - fs.bfree) * fs.bsize
    const avail = fs.bavail * fs.bsize
    disk = { totalGb: round((used + avail) / 1e9), usedGb: round(used / 1e9), usedPct: round((used / (used + avail)) * 100) }
  } catch { /* not on Linux */ }

  let recordings = { waiting: 0, bytes: 0 }
  try {
    const names = (await readdir(o.recordingsDir)).filter((n) => !n.startsWith('.'))
    const sizes = await Promise.all(names.slice(0, 500).map((n) => stat(`${o.recordingsDir}/${n}`).then((s) => (s.isFile() ? s.size : 0)).catch(() => 0)))
    recordings = { waiting: names.length, bytes: sizes.reduce((a, b) => a + b, 0) }
  } catch { /* none yet */ }

  const [proxy, turn, pg, regs] = await Promise.all([
    tlsCheck('127.0.0.1', o.httpsPort, o.publicHost),
    tcpCheck('127.0.0.1', o.turnPort),
    asteriskFile(o.healthDir, 'pgsql.txt'),
    asteriskFile(o.healthDir, 'registrations.txt'),
  ])
  const pgStatus = pg ? parsePgsqlStatus(pg.text) : null
  const since = Date.now() - 10 * 60_000
  const problems = recentProblems(since)

  return {
    v: 1,
    commit: process.env.GATEWAY_COMMIT?.slice(0, 12) || null,
    host: {
      cores: availableParallelism(),
      cpuPct: cpu?.pct ?? null, stealPct: cpu?.stealPct ?? null, iowaitPct: cpu?.iowaitPct ?? null,
      load: load.length === 3 && load.every(Number.isFinite) ? load : null,
      memTotalMb: Math.round(memTotal / 1024), memAvailableMb: Math.round(memAvail / 1024),
      memUsedPct: memTotal ? round(((memTotal - memAvail) / memTotal) * 100) : null,
      swapTotalMb: Math.round(swapTotal / 1024), swapUsedMb: Math.round(swapUsed / 1024),
      swapUsedPct: swapTotal ? round((swapUsed / swapTotal) * 100) : 0,
      disk,
      uptimeSeconds: Math.round(Number(upText.split(/\s+/)[0]) || 0) || null,
      net,
    },
    services: {
      proxy,
      turn,
      database: pg == null ? { state: 'unknown' }
        : { state: pg.ageSeconds > 180 ? 'stale' : pgStatus?.connected ? 'connected' : 'down', forSeconds: pgStatus?.forSeconds ?? null, checkedSecondsAgo: pg.ageSeconds },
    },
    lines: regs && regs.ageSeconds <= 180 ? parseRegistrations(regs.text) : null,
    recordings,
    errors: { last10m: problems.filter((p) => p.level === 'error').length, warnings10m: problems.filter((p) => p.level === 'warn').length, recent: problems.slice(-8) },
    controller: { uptimeSeconds: Math.round(process.uptime()), memMb: Math.round(process.memoryUsage().rss / 1048576) },
  }
}
