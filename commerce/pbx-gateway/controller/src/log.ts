// One JSON line per event; never logs passwords or tokens.
export interface Problem { t: string; level: 'warn' | 'error'; msg: string; error?: string }

// The last warnings and errors, for Super Admin's server health. Long digit runs (phone numbers) are hidden.
const problems: Problem[] = []
const KEEP = 40

const clean = (v: unknown): string | undefined => {
  if (v == null) return undefined
  return String(v).replace(/\+?\d[\d\s-]{6,}\d/g, '•••').slice(0, 160)
}

export function log(level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra })
  if (level === 'error') console.error(line)
  else console.log(line)
  if (level !== 'info') {
    problems.push({ t: new Date().toISOString(), level, msg: msg.slice(0, 120), ...(extra.error != null ? { error: clean(extra.error) } : {}) })
    if (problems.length > KEEP) problems.splice(0, problems.length - KEEP)
  }
}

/** The warnings and errors logged since `sinceMs` (epoch ms), newest last. */
export function recentProblems(sinceMs: number): Problem[] {
  return problems.filter((p) => Date.parse(p.t) >= sinceMs)
}
