// AI Agent Builder: the changes the builder may propose, how each is checked, and how each reads on the card the
// owner saves. Pure (no AI client), so the admin's page uses the same words.
import { ADVANCE_RULES, type Choice, OPEN_PARCEL, PAYMENT_METHODS, type SetupKnowledge, WHO_PAYS, WHO_PAYS_MIND } from './setup.ts'

export type BuilderLanguage = 'AUTO' | 'BN' | 'EN' | 'BANGLISH' | 'BANGLISH_EN'
export interface BuilderZone { name: string; charge: number; days?: string; districts?: string[]; everywhere_else?: boolean }

export type BuilderChange =
  | { type: 'delivery'; zones: BuilderZone[]; free_over?: number }
  | { type: 'knowledge'; values: Partial<SetupKnowledge> }
  | { type: 'language'; value: BuilderLanguage }
  | { type: 'answer'; question: string; answer: string }
  | { type: 'rule'; text: string; target: 'shop_notes' | 'handover_notes' }
  | { type: 'greeting'; text: string }
  | { type: 'handoff_message'; text: string }

export interface BuilderTurn { role: 'owner' | 'builder'; text: string }

/** What the builder knows about the store's setup now (from ai_setup_view and ai_settings_view). */
export interface BuilderState {
  shop_name: string | null
  knowledge: SetupKnowledge
  zones: Array<{ name: string; charge: number; estimated_days: string | null; is_default: boolean; districts: string[] }>
  free_over: number
  can_edit_delivery: boolean
  reply_language: string
  greeting: string | null
  handoff_message: string
  shop_notes: string
  handover_notes: string
  approved_answers: number
}

export const LANGUAGES: Record<BuilderLanguage, string> = {
  AUTO: 'match each customer', BN: 'Bangla', EN: 'English', BANGLISH: 'Banglish', BANGLISH_EN: 'Banglish and English (never Bangla script)',
}

const values = (list: Choice[]) => list.map((c) => c.value)
export const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : '')
export const tk = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`

/** The setup answers the builder may change, each with how it is checked. */
const KNOWLEDGE: Record<string, (v: unknown) => unknown> = {
  store_name: (v) => str(v, 120) || undefined,
  sells: (v) => str(v, 300) || undefined,
  no_delivery: (v) => str(v, 300) || undefined,
  payment_methods: (v) => {
    const list = (Array.isArray(v) ? v : []).map((x) => String(x).toUpperCase()).filter((x) => values(PAYMENT_METHODS).includes(x))
    return list.length ? [...new Set(list)] : undefined
  },
  advance_rule: (v) => (values(ADVANCE_RULES).includes(String(v)) ? String(v) : undefined),
  advance_note: (v) => str(v, 300) || undefined,
  return_days: (v) => {
    const n = Number(v)
    return Number.isInteger(n) && n >= 0 && n <= 365 && v !== '' && v !== null ? n : undefined
  },
  return_conditions: (v) => str(v, 500) || undefined,
  return_pays_damaged: (v) => (values(WHO_PAYS).includes(String(v)) ? String(v) : undefined),
  return_pays_wrong: (v) => (values(WHO_PAYS).includes(String(v)) ? String(v) : undefined),
  return_pays_mind: (v) => (values(WHO_PAYS_MIND).includes(String(v)) ? String(v) : undefined),
  style_example: (v) => str(v, 500) || undefined,
  open_parcel: (v) => (values(OPEN_PARCEL).includes(String(v)) ? String(v) : undefined),
  open_parcel_check: (v) => str(v, 300) || undefined,
  pickup: (v) => (typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : undefined),
  pickup_address: (v) => str(v, 300) || undefined,
  pickup_hours: (v) => str(v, 200) || undefined,
  pickup_note: (v) => str(v, 300) || undefined,
  // "SOME" needs the products picked on the setup screen, so the builder offers every product or none.
  preorder: (v) => (v === 'ALL' || v === 'NO' ? v : undefined),
  preorder_advance: (v) => str(v, 200) || undefined,
  preorder_days: (v) => str(v, 100) || undefined,
  preorder_note: (v) => str(v, 300) || undefined,
}

export const PHONE = /(?:\+?88)?01[3-9]\d{8}/

/** One change the model proposed, checked; null when it cannot be saved as it is. */
export function checkChange(raw: unknown): BuilderChange | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  switch (c.type) {
    case 'delivery': {
      const zones = (Array.isArray(c.zones) ? c.zones : []).slice(0, 6).map((z: Record<string, unknown>) => {
        const charge = Number(z?.charge)
        const name = str(z?.name, 60)
        if (!name || !Number.isFinite(charge) || charge < 0 || charge > 5000) return null
        const days = str(z?.days, 20).replace(/\s*(to|–|—)\s*/g, '-')
        const districts = (Array.isArray(z?.districts) ? z.districts : []).map((d) => str(d, 40)).filter(Boolean).slice(0, 30)
        return { name, charge: Math.round(charge), ...(days ? { days } : {}), ...(districts.length ? { districts } : {}), ...(z?.everywhere_else === true ? { everywhere_else: true } : {}) }
      }).filter(Boolean) as BuilderZone[]
      // One "everywhere else" at most: the last one named so wins.
      const last = zones.map((z) => !!z.everywhere_else).lastIndexOf(true)
      zones.forEach((z, i) => { if (z.everywhere_else && i !== last) delete z.everywhere_else })
      const free = c.free_over === undefined || c.free_over === null ? undefined : Number(c.free_over)
      const freeOk = free !== undefined && Number.isFinite(free) && free >= 0 && free <= 100000
      if (!zones.length && !freeOk) return null
      return { type: 'delivery', zones, ...(freeOk ? { free_over: Math.round(free!) } : {}) }
    }
    case 'knowledge': {
      const v = (c.values && typeof c.values === 'object' ? c.values : {}) as Record<string, unknown>
      const out: Record<string, unknown> = {}
      for (const [k, check] of Object.entries(KNOWLEDGE)) {
        if (!(k in v)) continue
        const x = check(v[k])
        if (x !== undefined) out[k] = x
      }
      return Object.keys(out).length ? { type: 'knowledge', values: out as Partial<SetupKnowledge> } : null
    }
    case 'language':
      return typeof c.value === 'string' && c.value in LANGUAGES ? { type: 'language', value: c.value as BuilderLanguage } : null
    case 'answer': {
      const question = str(c.question, 300)
      const answer = str(c.answer, 1000)
      // A customer's own number in the question means it was copied from one chat, not a question customers ask.
      return question && answer && !PHONE.test(question) ? { type: 'answer', question, answer } : null
    }
    case 'rule': {
      const text = str(c.text, 300).replace(/^[-•]\s*/, '')
      return text ? { type: 'rule', text, target: c.target === 'handover_notes' ? 'handover_notes' : 'shop_notes' } : null
    }
    case 'greeting': {
      const text = str(c.text, 500)
      return text ? { type: 'greeting', text } : null
    }
    case 'handoff_message': {
      const text = str(c.text, 500)
      return text ? { type: 'handoff_message', text } : null
    }
    default:
      return null
  }
}

/** A change in plain lines, for the card the owner saves. */
export function describeBuilderChange(c: BuilderChange): { title: string; lines: string[] } {
  switch (c.type) {
    case 'delivery':
      return {
        title: 'Delivery charges',
        lines: [
          ...c.zones.map((z) => `${z.name}${z.everywhere_else ? ' (everywhere else)' : z.districts?.length ? ` (${z.districts.slice(0, 4).join(', ')}${z.districts.length > 4 ? '…' : ''})` : ''}: ${tk(z.charge)}${z.days ? `, ${z.days} days` : ''}`),
          ...(c.free_over !== undefined ? [c.free_over > 0 ? `Free delivery on orders of ${tk(c.free_over)} or more` : 'No free delivery'] : []),
        ],
      }
    case 'knowledge': {
      const v = c.values
      const label = (list: Choice[], x: unknown) => list.find((o) => o.value === x)?.label ?? String(x)
      const lines: string[] = []
      if (v.store_name) lines.push(`Shop name: ${v.store_name}`)
      if (v.sells) lines.push(`Sells: ${v.sells}`)
      if (v.no_delivery) lines.push(`No delivery to: ${v.no_delivery}`)
      if (v.payment_methods) lines.push(`Payment: ${v.payment_methods.map((m) => label(PAYMENT_METHODS, m)).join(', ')}`)
      if (v.advance_rule) lines.push(`Advance: ${label(ADVANCE_RULES, v.advance_rule)}`)
      if (v.advance_note) lines.push(`Advance note: ${v.advance_note}`)
      if (v.return_days !== undefined) lines.push(v.return_days > 0 ? `Returns within ${v.return_days} day${v.return_days === 1 ? '' : 's'}` : 'No returns after delivery')
      if (v.return_conditions) lines.push(`Return conditions: ${v.return_conditions}`)
      if (v.return_pays_damaged) lines.push(`Damaged item: ${label(WHO_PAYS, v.return_pays_damaged).toLowerCase()} pays delivery`)
      if (v.return_pays_wrong) lines.push(`Wrong item: ${label(WHO_PAYS, v.return_pays_wrong).toLowerCase()} pays delivery`)
      if (v.return_pays_mind) lines.push(`Change of mind: ${v.return_pays_mind === 'NOT_ALLOWED' ? 'no return' : `${label(WHO_PAYS, v.return_pays_mind).toLowerCase()} pays delivery`}`)
      if (v.style_example) lines.push(`Example reply: "${v.style_example}"`)
      if (v.open_parcel) lines.push(`Opening the parcel: ${label(OPEN_PARCEL, v.open_parcel)}`)
      if (v.open_parcel_check) lines.push(`They can check: ${v.open_parcel_check}`)
      if (v.pickup !== undefined) lines.push(v.pickup ? 'Pickup from the shop: yes' : 'Pickup from the shop: no')
      if (v.pickup_address) lines.push(`Pickup address: ${v.pickup_address}`)
      if (v.pickup_hours) lines.push(`Pickup hours: ${v.pickup_hours}`)
      if (v.pickup_note) lines.push(`Pickup note: ${v.pickup_note}`)
      if (v.preorder) lines.push(v.preorder === 'ALL' ? 'Pre-orders: any product that is out of stock' : 'Pre-orders: not taken')
      if (v.preorder_advance) lines.push(`Pre-order advance: ${v.preorder_advance}`)
      if (v.preorder_days) lines.push(`Pre-order takes: ${v.preorder_days}`)
      if (v.preorder_note) lines.push(`Pre-order note: ${v.preorder_note}`)
      return { title: 'Your business answers', lines }
    }
    case 'language':
      return { title: 'Reply language', lines: [`Replies in ${LANGUAGES[c.value]}`] }
    case 'answer':
      return { title: 'Approved answer', lines: [`Customer: ${c.question}`, `Reply: ${c.answer}`] }
    case 'rule':
      return { title: c.target === 'handover_notes' ? 'When to pass a chat to your team' : 'Rule for the AI', lines: [c.text] }
    case 'greeting':
      return { title: 'Greeting', lines: [c.text] }
    case 'handoff_message':
      return { title: 'Hand-over message', lines: [c.text] }
  }
}
