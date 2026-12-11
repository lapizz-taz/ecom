/**
 * Replays a model answer through the real engine (everything after the model: reply reading, clean-up, checks) and
 * shows what the customer would get. For answers taken from the AI run log (ai_runs.reply), to see whether the engine
 * would stop them. No model is called.
 *
 *   npx jiti scripts/ai-harness/replay.ts --store /path/sonar.json --answer /path/answer.txt [--say "Website link ta dien"]
 */
import { readFileSync } from 'node:fs'
import { runTurn } from '../../supabase/functions/_shared/ai/engine.ts'
import { duplicate, leak } from './checks.ts'
import { storeContext, storeEnv, type StoreSnapshot } from './env.ts'

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : undefined }
const snap = JSON.parse(readFileSync(arg('store')!, 'utf8')) as StoreSnapshot
const answer = readFileSync(arg('answer')!, 'utf8')
const say = arg('say') ?? 'Website link ta dien'

// The model, answering with the logged text (as Gemini returns a plain text answer).
const fetchAnswer = (async () => new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: answer }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } }), { status: 200 })) as unknown as typeof fetch

async function main() {
  const now = new Date()
  const ctx = storeContext(snap, { messages: [{ id: 'm1', direction: 'IN', body: say, attachments: [], transcript: null, created_at: now.toISOString(), auto_kind: null, staff: false }] })
  const turn = await runTurn(ctx, { env: storeEnv(snap), gemini: { apiKey: 'replay', model: snap.model, provider: 'GEMINI', fetch: fetchAnswer }, now: () => now })
  const sent = turn.outgoing.filter((o) => o.kind === 'text').map((o) => (o as { text: string }).text)
  console.log(`Messages the customer would get: ${sent.length}`)
  sent.forEach((t, i) => console.log(`--- message ${i + 1} ---\n${t}`))
  console.log('--- checks ---')
  console.log('leak:', leak(sent.join('\n')) ?? 'none')
  console.log('duplicate:', duplicate(sent.join('\n')) ?? 'none')
  console.log('engine steps:', turn.state.steps.map((s) => s.tool).join(', '))
}
void main()
