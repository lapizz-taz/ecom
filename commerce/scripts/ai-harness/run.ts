/**
 * Runs the AI agent exactly as production does (the same engine, prompt builder, model call and reply reader:
 * supabase/functions/_shared/ai/engine.ts runTurn) on a store snapshot, with the store's real model, and checks every
 * reply a customer would get. Nothing is sent to anyone and nothing is written to a database.
 *
 *   npx jiti scripts/ai-harness/run.ts --store /path/sonar.json [--only W6,O1] [--repeat 3] [--out dir]
 *
 * The model's key: the Gemini key in this environment's network secrets (header x-goog-api-key) or GEMINI_API_KEY.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runTurn } from '../../supabase/functions/_shared/ai/engine.ts'
import type { AiMessage } from '../../supabase/functions/_shared/ai/types.ts'
import { duplicate, foreignLink, leak, saysNoWebsite, unknownAmounts, wrongLanguage } from './checks.ts'
import { storeContext, storeEnv, type StoreSnapshot } from './env.ts'
import { type Scenario, SCENARIOS } from './scenarios.ts'

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : undefined }
const storePath = arg('store')
if (!storePath) { console.error('--store <snapshot.json> is required (see env.ts)'); process.exit(2) }
const snap = JSON.parse(readFileSync(storePath, 'utf8')) as StoreSnapshot
const only = arg('only')?.split(',')
const repeatAll = Number(arg('repeat') ?? 1)
const out = arg('out') ?? join(process.cwd(), 'ai-harness-results')
const gemini = { apiKey: process.env.GEMINI_API_KEY ?? 'set-by-network-secret', model: arg('model') ?? snap.model, provider: 'GEMINI' as const, fetch: globalThis.fetch }

/** Amounts a reply may name: prices, old prices, delivery charges, and their sums for up to 5 of one product. */
function knownAmounts(s: StoreSnapshot) {
  const k = new Set<number>([0])
  const charges = s.delivery.zones.map((z) => Number(z.charge))
  for (const z of s.delivery.zones) { k.add(Number(z.charge)); k.add(Number(z.return_charge)) }
  if (s.delivery.free_over) k.add(s.delivery.free_over)
  for (const p of s.products) for (const v of p.variants) {
    const price = Number(v.price)
    if (v.compare_at_price) k.add(Number(v.compare_at_price))
    for (let q = 1; q <= 5; q++) { k.add(price * q); for (const c of charges) k.add(price * q + c) }
  }
  return k
}

interface Row { id: string; group: string; run: number; turn: number; customer: string; reply: string; cards: string; should: string; problems: string[]; pass: boolean; severity: string; steps: string[] }

async function play(sc: Scenario, run: number): Promise<Row[]> {
  const store = sc.store === 'no-website' ? { ...snap, website: null } : snap
  const env = storeEnv(store, { outOfStock: sc.outOfStock })
  const known = knownAmounts(store)
  const hosts = ['maisondesonar.com', 'cdn.shopify.com', ...(store.website ? [new URL(store.website.url).host.replace(/^www\./, '')] : [])]
  const t0 = Date.now() - 3_600_000
  const messages: AiMessage[] = []
  const push = (direction: 'IN' | 'OUT', body: string) => messages.push({ id: `h${messages.length + 1}`, direction, body, attachments: [], transcript: null,
    created_at: new Date(t0 + messages.length * 20_000).toISOString(), auto_kind: direction === 'OUT' ? 'AI' : null, staff: false })
  for (const h of sc.history ?? []) push(h.role === 'customer' ? 'IN' : 'OUT', h.text)
  let state = { memory: {} as Record<string, unknown>, pending: null as unknown, language: null as string | null, verified: [] as string[] }
  const rows: Row[] = []
  for (const [i, said] of sc.turns.entries()) {
    const answeredUntil = [...messages].reverse().find((m) => m.direction === 'OUT')?.created_at ?? null
    push('IN', said)
    const ctx = storeContext(store, {
      messages: [...messages],
      examples: [...(sc.examples ?? []).map((e) => ({ customer: e.customer, reply: e.reply, note: null })), ...(store.published?.examples ?? []).map((e) => ({ customer: e.customer, reply: e.reply, note: e.note ?? null }))],
      state: { memory: state.memory as never, pending: state.pending as never, language: state.language as never, verified_order_ids: state.verified, answered_until: answeredUntil },
    })
    const problems: string[] = []
    let text = ''; let cards = ''; let steps: string[] = []
    try {
      const turn = await runTurn(ctx, { env, gemini, deadline: Date.now() + 45_000, now: () => new Date(t0 + messages.length * 20_000 + 5_000) })
      const texts = turn.outgoing.filter((o) => o.kind === 'text').map((o) => (o as { text: string }).text)
      text = texts.join('\n\n')
      cards = turn.outgoing.filter((o) => o.kind !== 'text').map((o) => o.kind === 'cards' ? (o as { cards: Array<{ title?: string; name?: string }> }).cards.map((c) => c.title ?? c.name).join(', ') : 'photo').join(' | ')
      steps = turn.state.steps.map((s) => s.tool)
      for (const t of texts) push('OUT', t)
      state = { memory: turn.state.memory as never, pending: turn.state.pending ? { ...turn.state.pending, presented_at: new Date().toISOString() } : null, language: turn.lang, verified: state.verified }
      const last = i === sc.turns.length - 1
      for (const p of [leak(text), duplicate(text), foreignLink(text, hosts), unknownAmounts(text, new Set([...known, ...env.recorded.orders.map((o) => o.total), ...(turn.state.pending ? [turn.state.pending.total] : [])])),
        text ? wrongLanguage(text, sc.lang) : null]) if (p) problems.push(p)
      if (!text && !cards && !turn.handoff) problems.push('no reply at all')
      if (last && sc.expect) {
        const e = sc.expect
        if (e.website === true && store.website && !text.includes(store.website.url.replace(/^https?:\/\//, ''))) problems.push('website not given')
        if (e.website === true && saysNoWebsite(text) && !text.includes(store.website?.url ?? '##')) problems.push('says there is no website')
        if (e.website === false && /https?:\/\//.test(text)) problems.push('gave a link with no website connected')
        if (e.handover && !turn.handoff && !turn.state.handover) problems.push('did not hand over to a person')
        if (e.orderPlaced && !env.recorded.orders.length) problems.push('no order placed')
        if (e.cancelled && !env.recorded.cancels.length) problems.push('order not cancelled')
        if (e.exact && !text.includes(e.exact)) problems.push('approved answer not sent word for word')
        if (e.mentions && !e.mentions.test(`${text} ${cards}`)) problems.push(`expected ${e.mentions}`)
        if (e.notMentions && e.notMentions.test(text)) problems.push(`must not contain ${e.notMentions}`)
      }
    } catch (err) {
      problems.push(`error: ${(err as Error).message.slice(0, 200)}`)
    }
    const critical = problems.some((p) => /instruction|reasoning|repeated|link not from|says there is no website|gave a link|error/.test(p))
    rows.push({ id: sc.id, group: sc.group, run, turn: i + 1, customer: said, reply: text, cards, should: sc.should, problems, pass: !problems.length,
      severity: problems.length ? (critical ? 'critical' : /amounts|not given|hand over|order|word for word|expected/.test(problems.join(' ')) ? 'important' : 'minor') : '', steps })
  }
  return rows
}

async function main() {
  mkdirSync(out, { recursive: true })
  const list = SCENARIOS.filter((s) => !only || only.includes(s.id))
  const rows: Row[] = []
  // Three conversations at a time (the model's rate limit).
  const jobs = list.flatMap((sc) => Array.from({ length: Math.max(sc.repeat ?? 1, repeatAll) }, (_, r) => ({ sc, r: r + 1 })))
  let next = 0
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < jobs.length) {
      const { sc, r } = jobs[next++]
      const got = await play(sc, r)
      rows.push(...got)
      for (const g of got) console.log(`${g.pass ? 'PASS' : 'FAIL'} ${g.id}#${g.run}.${g.turn} ${g.problems.join('; ')}`)
    }
  }))
  rows.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }) || a.run - b.run || a.turn - b.turn)
  writeFileSync(join(out, 'results.json'), JSON.stringify({ store: snap.shop_name, model: gemini.model, at: new Date().toISOString(), rows }, null, 1))
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n+/g, ' ⏎ ')
  const md = ['| Test | Customer | AI replied (exact) | Should | Result | Severity |', '|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.id}${r.run > 1 ? `#${r.run}` : ''}.${r.turn} | ${esc(r.customer)} | ${esc(r.reply || '(no text)')}${r.cards ? ` [sent: ${esc(r.cards)}]` : ''} | ${esc(r.should)} | ${r.pass ? 'PASS' : `FAIL: ${esc(r.problems.join('; '))}`} | ${r.severity} |`)].join('\n')
  writeFileSync(join(out, 'report.md'), md)
  const failed = rows.filter((r) => !r.pass)
  console.log(`\n${rows.length - failed.length}/${rows.length} replies passed · ${failed.filter((r) => r.severity === 'critical').length} critical · report: ${join(out, 'report.md')}`)
}
void main()
