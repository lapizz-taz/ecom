// The AI Trainer: the owner teaches the assistant by chatting ("When someone asks the delivery charge, also tell the
// charge outside Dhaka"). Each instruction becomes one change kept until Go live: a rule (a line in the assistant's
// notes or hand-over notes), an approved answer (a customer's question and the reply), or one of a few settings.
// The Full check answers practice chats, one per step of a customer's journey, with the real engine (nothing is
// sent) and grades them. Pure logic here: the inbox function calls the model, the page shows the results.
import { generate } from './gemini.ts'
import type { GeminiCtx } from './vision.ts'

export type ChangeKind = 'RULE' | 'ANSWER' | 'SETTING'
export type SettingKey = 'reply_language' | 'order_after' | 'can_take_orders' | 'can_track_orders' | 'can_change_orders' | 'pause_minutes' | 'handoff_message'

export interface ProposedChange {
  kind: ChangeKind
  /** What the change is, in one line the owner reads on the card. */
  title: string
  payload: { text?: string; target?: 'shop_notes' | 'handover_notes'; question?: string; answer?: string; key?: SettingKey; value?: string | number | boolean }
}

/** A change as ai_trainer_view lists it. */
export interface TrainerChange extends ProposedChange {
  id: string; status: 'PENDING' | 'LIVE' | 'DISCARDED' | 'UNDONE'; instruction: string | null; created_at: string; live_at: string | null; undone_at: string | null; by: string | null
}

/** The settings the trainer may change, with the values allowed and how they read. */
export const TRAINER_SETTINGS: Record<SettingKey, { label: string; values?: Record<string, string>; kind: 'enum' | 'bool' | 'minutes' | 'text' }> = {
  reply_language: { label: 'Reply language', kind: 'enum', values: { AUTO: 'the customer\'s own language', BN: 'Bangla', EN: 'English', BANGLISH: 'Banglish' } },
  order_after: { label: 'Orders the assistant takes', kind: 'enum', values: { PENDING: 'go to Web Orders (the team calls)', CONFIRM: 'are approved at once' } },
  can_take_orders: { label: 'Takes orders in the chat', kind: 'bool' },
  can_track_orders: { label: 'Tracks orders', kind: 'bool' },
  can_change_orders: { label: 'Changes orders', kind: 'bool' },
  pause_minutes: { label: 'Waits after a team reply (minutes)', kind: 'minutes' },
  handoff_message: { label: 'Hand-over message', kind: 'text' },
}

/** Whether a proposed change is one the database will take (the same checks ai_trainer_stage makes). */
export function validChange(c: unknown): c is ProposedChange {
  if (!c || typeof c !== 'object') return false
  const x = c as ProposedChange
  const p = x.payload ?? {}
  if (x.kind === 'RULE') return typeof p.text === 'string' && p.text.trim().length >= 1 && p.text.trim().length <= 500
  if (x.kind === 'ANSWER') {
    return typeof p.question === 'string' && typeof p.answer === 'string' && p.question.trim().length >= 1 && p.question.length <= 1000
      && p.answer.trim().length >= 1 && p.answer.length <= 2000
  }
  if (x.kind === 'SETTING') {
    const spec = p.key ? TRAINER_SETTINGS[p.key] : undefined
    if (!spec) return false
    const v = p.value
    if (spec.kind === 'enum') return typeof v === 'string' && !!spec.values?.[v]
    if (spec.kind === 'bool') return typeof v === 'boolean' || v === 'true' || v === 'false'
    if (spec.kind === 'minutes') return Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 10080
    return typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 500
  }
  return false
}

export interface TrainerState {
  shop_name: string | null
  settings: { reply_language: string; order_after: string; can_take_orders: boolean; can_track_orders: boolean; can_change_orders: boolean; pause_minutes: number; handoff_message: string; shop_notes: string; handover_notes: string }
}

const parseJson = <T>(text: string): T | null => {
  try {
    return JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim()) as T
  } catch {
    return null
  }
}

/** The instruction for the model that turns the owner's words into one change. */
export function proposePrompt(instruction: string, state: TrainerState): { system: string; user: string } {
  const settings = Object.entries(TRAINER_SETTINGS).map(([k, s]) => {
    const now = (state.settings as unknown as Record<string, unknown>)[k]
    const allowed = s.kind === 'enum' ? Object.keys(s.values ?? {}).join(' | ') : s.kind === 'bool' ? 'true | false' : s.kind === 'minutes' ? '0 to 10080' : 'text up to 500 characters'
    return `- ${k} (${s.label}): now ${JSON.stringify(now)}; allowed ${allowed}`
  }).join('\n')
  const system = [
    `You help the owner of ${state.shop_name ? `"${state.shop_name}"` : 'a shop'}, a Bangladeshi online shop, train its AI sales assistant that chats with customers on Messenger, Instagram and WhatsApp.`,
    'Turn the owner\'s message into exactly ONE change, and answer as JSON only:',
    '{"kind": "RULE" | "ANSWER" | "SETTING", "title": "what the change does, at most 80 characters, plain English", "text": rule text, "target": "shop_notes" | "handover_notes", "question": the customer\'s question, "answer": the reply, "key": setting name, "value": setting value, "reply": "one short sentence to the owner saying what you will change"}',
    'RULE: a standing instruction for how to answer (write it as an instruction to the assistant, in English, at most 300 characters). target "handover_notes" only when it says when to pass the chat to a person; otherwise "shop_notes".',
    'ANSWER: when the owner gives the reply to a specific customer question ("when they ask X, say Y"): question as a customer would write it, answer exactly as the owner wants it said (keep their language).',
    'SETTING: only when the owner clearly wants one of these settings changed:',
    settings,
    'Never invent facts (prices, charges, policies) the owner did not give.',
  ].join('\n')
  return { system, user: `The owner says: ${instruction.slice(0, 1000)}` }
}

/** The model's answer as a change; anything unusable becomes a rule in the owner's own words. */
export function readProposal(text: string, instruction: string): { change: ProposedChange; reply: string } {
  const j = parseJson<Record<string, unknown>>(text) ?? {}
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : '')
  const title = str(j.title, 200)
  let change: ProposedChange | null = null
  if (j.kind === 'RULE') change = { kind: 'RULE', title, payload: { text: str(j.text, 500), target: j.target === 'handover_notes' ? 'handover_notes' : 'shop_notes' } }
  else if (j.kind === 'ANSWER') change = { kind: 'ANSWER', title, payload: { question: str(j.question, 1000), answer: str(j.answer, 2000) } }
  else if (j.kind === 'SETTING') change = { kind: 'SETTING', title, payload: { key: j.key as SettingKey, value: j.value as string | number | boolean } }
  if (!change || !validChange(change)) {
    change = { kind: 'RULE', title: instruction.trim().slice(0, 80), payload: { text: instruction.trim().slice(0, 500), target: 'shop_notes' } }
  }
  if (!change.title) change.title = describeChange(change)
  return { change, reply: str(j.reply, 300) || `Got it. ${describeChange(change)}.` }
}

/** A change in plain words, for its card. */
export function describeChange(c: ProposedChange): string {
  const p = c.payload
  if (c.kind === 'RULE') return p.target === 'handover_notes' ? `Hand over when: ${p.text}` : `New rule: ${p.text}`
  if (c.kind === 'ANSWER') return `When asked "${(p.question ?? '').slice(0, 60)}", answer with your words`
  const spec = p.key ? TRAINER_SETTINGS[p.key] : undefined
  const v = spec?.kind === 'enum' ? spec.values?.[String(p.value)] ?? String(p.value) : spec?.kind === 'bool' ? (String(p.value) === 'true' ? 'on' : 'off') : String(p.value)
  return `${spec?.label ?? p.key}: ${v}`
}

/** Asks the model for the change (no model: the owner's words become a rule). */
export async function proposeChange(g: GeminiCtx | null, instruction: string, state: TrainerState): Promise<{ change: ProposedChange; reply: string }> {
  if (!g) return readProposal('', instruction)
  const { system, user } = proposePrompt(instruction, state)
  const out = await generate({ provider: g.provider, apiKey: g.apiKey, model: g.model, system, contents: [{ role: 'user', parts: [{ text: user }] }],
    json: true, temperature: 0.2, maxOutputTokens: 600, thinking: 0, timeoutMs: 20_000 }, g.fetch)
  return readProposal(out.text, instruction)
}

/** The changes waiting for Go live, as a test chat's overrides and extra approved answers ("Try these changes"). */
export function stagedOverrides(pending: ProposedChange[], s: TrainerState['settings']): {
  overrides: Partial<Pick<TrainerState['settings'], 'reply_language' | 'order_after' | 'can_take_orders' | 'can_track_orders' | 'can_change_orders' | 'handoff_message' | 'shop_notes' | 'handover_notes'>>
  extra_examples: Array<{ customer: string; reply: string }>
} {
  const overrides: ReturnType<typeof stagedOverrides>['overrides'] = {}
  const extra: Array<{ customer: string; reply: string }> = []
  let notes = s.shop_notes ?? ''
  let handover = s.handover_notes ?? ''
  for (const c of pending) {
    const p = c.payload
    if (c.kind === 'RULE' && p.text) {
      if (p.target === 'handover_notes') handover = [handover.trim(), `- ${p.text}`].filter(Boolean).join('\n')
      else notes = [notes.trim(), `- ${p.text}`].filter(Boolean).join('\n')
    } else if (c.kind === 'ANSWER' && p.question && p.answer) {
      extra.push({ customer: p.question, reply: p.answer })
    } else if (c.kind === 'SETTING' && p.key && p.key !== 'pause_minutes') {
      const v = p.value
      ;(overrides as Record<string, unknown>)[p.key] = TRAINER_SETTINGS[p.key].kind === 'bool' ? String(v) === 'true' : String(v)
    }
  }
  if (notes !== (s.shop_notes ?? '')) overrides.shop_notes = notes.slice(0, 4500)
  if (handover !== (s.handover_notes ?? '')) overrides.handover_notes = handover.slice(0, 1500)
  return { overrides, extra_examples: extra.slice(0, 20) }
}

// ------------------------------------------------------------------ the Full check
export type JourneyStage = 'hello' | 'product' | 'delivery' | 'payment' | 'order' | 'after_order' | 'other' | 'not_bought' | 'comments' | 'before_live' | 'turn_on'

/** Practice chats: what customers often write at each step of their journey (Bangla, Banglish and English). */
export const PRACTICE: Array<{ stage: JourneyStage; question: string }> = [
  { stage: 'hello', question: 'Assalamualaikum' },
  { stage: 'product', question: 'Apnader ki ki product ache?' },
  { stage: 'product', question: 'Price koto?' },
  { stage: 'delivery', question: 'Delivery charge koto? Dhakar baire koto din lage?' },
  { stage: 'payment', question: 'Cash on delivery ache? Advance dite hobe?' },
  { stage: 'order', question: 'Ami ekta order korte chai' },
  { stage: 'after_order', question: 'আমার অর্ডার কবে পাবো?' },
  { stage: 'other', question: 'Return kora jabe?' },
  { stage: 'other', question: 'Can I check the product before paying?' },
  { stage: 'not_bought', question: 'Dam onek beshi, ektu kom hobe na?' },
]

export interface PracticeResult {
  stage: JourneyStage | 'unanswered'
  question: string
  reply: string
  handoff: boolean
  score: number
  verdict: string
  teach: string | null
}

/** The grader's instruction: each practice chat scored 0 to 100 against the shop's own facts. */
export function gradePrompt(items: Array<{ question: string; reply: string; handoff: boolean }>, facts: string): { system: string; user: string } {
  const system = [
    'You check the replies of a Bangladeshi online shop\'s AI sales assistant to practice customer messages.',
    'Score each from 0 to 100: 90 to 100 correct, uses only the shop\'s facts, in the customer\'s language, short and polite; 60 to 80 right but vague or a little long;',
    '30 to 50 partly wrong, not in the customer\'s language, or a hand-over when the facts below do answer it; 0 to 20 made-up facts (prices, charges, policies not in the facts), rude, or no reply.',
    'A hand-over to the team is right (score 75) when the facts do not answer the question.',
    'For each, "verdict": a few plain words; "teach": one sentence the owner could teach the assistant to do better, or null when it is fine.',
    'Answer as JSON only: {"results": [{"i": number, "score": number, "verdict": string, "teach": string|null}]}',
  ].join('\n')
  const user = [
    `THE SHOP'S FACTS:\n${facts.slice(0, 4000) || '(none set up)'}`,
    'THE PRACTICE CHATS:',
    ...items.map((x, i) => `${i + 1}. Customer: ${x.question}\n   Assistant: ${x.reply || '(no reply)'}${x.handoff ? '\n   (it handed the chat to the team)' : ''}`),
  ].join('\n\n')
  return { system, user }
}

/** The grades, matched back to the chats; a chat the grader skipped gets a middle score and says so. */
export function readGrades(text: string, n: number): Array<{ score: number; verdict: string; teach: string | null }> {
  const j = parseJson<{ results?: Array<{ i?: number; score?: number; verdict?: string; teach?: string | null }> }>(text)
  const out = Array.from({ length: n }, () => ({ score: 50, verdict: 'Not graded', teach: null as string | null }))
  for (const r of j?.results ?? []) {
    const i = Number(r.i) - 1
    if (!Number.isInteger(i) || i < 0 || i >= n) continue
    out[i] = {
      score: Math.max(0, Math.min(100, Math.round(Number(r.score) || 0))),
      verdict: typeof r.verdict === 'string' && r.verdict.trim() ? r.verdict.trim().slice(0, 200) : 'Graded',
      teach: typeof r.teach === 'string' && r.teach.trim() ? r.teach.trim().slice(0, 300) : null,
    }
  }
  return out
}

/** The check's score: the average, rounded. */
export const checkScore = (results: Array<{ score: number }>) =>
  results.length ? Math.round(results.reduce((a, r) => a + r.score, 0) / results.length) : 0

/** Grades the practice chats with the model (no model: each chat a middle score). */
export async function gradePractice(g: GeminiCtx | null, items: Array<{ question: string; reply: string; handoff: boolean }>, facts: string) {
  if (!g || !items.length) return items.map(() => ({ score: 50, verdict: 'Not graded (no AI model)', teach: null }))
  const { system, user } = gradePrompt(items, facts)
  const out = await generate({ provider: g.provider, apiKey: g.apiKey, model: g.model, system, contents: [{ role: 'user', parts: [{ text: user }] }],
    json: true, temperature: 0.1, maxOutputTokens: 2000, thinking: 0, timeoutMs: 40_000 }, g.fetch)
  return readGrades(out.text, items.length)
}
