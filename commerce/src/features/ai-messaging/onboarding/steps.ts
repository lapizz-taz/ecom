import type { ZoneDraft } from '@/features/inbox/ai-setup'
import type { AiChannel, AiSetupView, ReplyLanguage } from '@/services/ai-assistant'

// The AI onboarding (12 Dec 2026, at the owner's word, from the design "Set up Fullfilio AI"): AI Messaging shows nothing
// but a turn-on page until the AI is set up; turning it on opens a short setup, one question per step, like Shopify's
// Facebook and Instagram setup. Each step saves through the setup's own functions (the store's delivery zones, the
// setup answers, the AI's settings), so the AI Agent Builder, AI Trainer and AI Controls show the same answers after.

export type StepId = 'channels' | 'sells' | 'delivery' | 'payment' | 'returns' | 'voice' | 'learn' | 'live'

export interface StepDef { id: StepId; title: string; question: string; hint: string; optional?: boolean }

export const STEPS: StepDef[] = [
  { id: 'channels', title: 'Channels', question: 'Where should the AI answer customers?', hint: 'Pick the Pages and accounts it answers on. You can change this any time in AI Controls.' },
  { id: 'sells', title: 'What you sell', question: 'What is your shop called, and what do you sell?', hint: 'A sentence or two, as you would tell a new team member.' },
  { id: 'delivery', title: 'Delivery', question: 'How much is delivery, and how long does it take?', hint: 'These are your store’s delivery charges: New Order and your website use them too.' },
  { id: 'payment', title: 'Payment', question: 'How do customers pay?', hint: 'The AI tells customers this, and asks for an advance only when you say so.' },
  { id: 'returns', title: 'Returns', question: 'Can customers return or exchange?', hint: 'Counted from delivery.' },
  { id: 'voice', title: 'How it talks', question: 'How should the AI talk to your customers?', hint: 'It follows your choice in every chat.' },
  { id: 'learn', title: 'Learn from chats', question: 'Learn from how your team already answers?', hint: 'The AI reads your team’s replies of the last 90 days and suggests answers. Nothing is used until you tick it.', optional: true },
  { id: 'live', title: 'Try it and go live', question: 'Try it, then go live', hint: 'Write like a customer. Nothing here is sent to anyone.' },
]

export const LANGUAGES: Array<{ value: ReplyLanguage; label: string; hint: string }> = [
  { value: 'AUTO', label: 'Same as the customer', hint: 'Bangla, Banglish or English, whichever they write in.' },
  { value: 'BANGLISH_EN', label: 'Banglish or English', hint: 'Follows the customer in English letters. Never Bangla script.' },
  { value: 'BN', label: 'Always Bangla', hint: 'In Bangla script, whatever the customer writes.' },
  { value: 'BANGLISH', label: 'Always Banglish', hint: 'Bangla in English letters: “Ji, ring ta ache, dam 1,250 taka”.' },
  { value: 'EN', label: 'Always English', hint: 'Whatever the customer writes.' },
]

/** Return days offered as one tap; another number the store saved before shows as its own choice. */
export const RETURN_DAYS = [0, 3, 7, 14]

export interface OnboardDraft {
  channelIds: string[]
  store_name: string
  sells: string
  zones: ZoneDraft[]
  removed: string[]
  freeOn: boolean
  freeOver: string
  payment_methods: string[]
  advance_rule?: string
  advance_note: string
  return_days?: number
  return_pays_damaged?: string
  return_pays_wrong?: string
  return_pays_mind?: string
  reply_language: ReplyLanguage
  greeting: string
}

const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase())

/** A store with no delivery areas yet starts from the two most shops price separately (the owner changes them here). */
export const STARTER_ZONES: ZoneDraft[] = [
  { name: 'Inside Dhaka', districts: 'Dhaka', areas: '', charge: '60', days: '1-2', return_charge: 0, is_default: false },
  { name: 'Outside Dhaka', districts: '', areas: '', charge: '120', days: '3-5', return_charge: 0, is_default: true },
]

export const connected = (channels: AiChannel[]) => channels.filter((c) => c.status !== 'DISCONNECTED')

export function initialDraft(v: AiSetupView, channels: AiChannel[], chosen: string[], greeting: string | null | undefined): OnboardDraft {
  const k = v.knowledge
  const zones = v.delivery.zones.length
    ? v.delivery.zones.map((z) => ({ id: z.id, name: z.name, districts: z.districts.map(title).join(', '), areas: z.areas.map(title).join(', '),
      charge: String(Number(z.charge)), days: z.estimated_days ?? '', return_charge: Number(z.return_charge) || 0, is_default: z.is_default }))
    : STARTER_ZONES.map((z) => ({ ...z }))
  const live = connected(channels).map((c) => c.id)
  const picked = chosen.filter((id) => live.includes(id))
  const free = Number(v.delivery.free_over) || 0
  return {
    // Nothing chosen yet: every connected Page and account, so one Continue is enough.
    channelIds: picked.length ? picked : live,
    store_name: k.store_name ?? v.store.name ?? '',
    sells: k.sells ?? '',
    zones, removed: [],
    freeOn: free > 0, freeOver: free > 0 ? String(free) : '',
    payment_methods: k.payment_methods?.length ? k.payment_methods : ['COD'],
    advance_rule: k.advance_rule, advance_note: k.advance_note ?? '',
    return_days: k.return_days ?? undefined,
    return_pays_damaged: k.return_pays_damaged, return_pays_wrong: k.return_pays_wrong, return_pays_mind: k.return_pays_mind,
    reply_language: v.settings.reply_language,
    greeting: greeting ?? '',
  }
}

/** What a step needs before Continue (null: it can go on). */
export function stepProblem(id: StepId, d: OnboardDraft): string | null {
  switch (id) {
    case 'sells': return d.sells.trim() ? null : 'Write what you sell'
    case 'delivery': {
      const rows = d.zones.filter((z) => z.name.trim())
      if (!rows.length) return 'Add at least one area'
      if (rows.some((z) => z.charge === '' || !(Number(z.charge) >= 0))) return 'Give every area its charge'
      if (d.freeOn && !(Number(d.freeOver) > 0)) return 'Give the order amount for free delivery'
      return null
    }
    case 'payment': return d.payment_methods.length ? null : 'Pick at least one way to pay'
    case 'returns': return d.return_days === undefined ? 'Pick how many days' : null
    default: return null
  }
}

/** Has the store started the setup (the welcome screen shows only before)? */
export const started = (v: AiSetupView) => !!(v.knowledge.sells || v.knowledge.payment_methods?.length || (v.knowledge.return_days !== undefined && v.knowledge.return_days !== null))

/**
 * The step to open at when the setup is opened again: the first needed answer still missing on the server, else the
 * step the person was on (kept on this device), else How it talks. A store that has not started begins at the first.
 */
export function resumeAt(v: AiSetupView, last?: string | null): number {
  if (!started(v)) return 0
  const answered: Partial<Record<StepId, boolean>> = {
    sells: !!v.knowledge.sells,
    delivery: v.delivery.zones.length > 0,
    payment: !!v.knowledge.payment_methods?.length,
    returns: v.knowledge.return_days !== undefined && v.knowledge.return_days !== null,
  }
  const gap = STEPS.findIndex((s) => answered[s.id] === false)
  if (gap >= 0) return gap
  const at = STEPS.findIndex((s) => s.id === last)
  return at >= 0 ? at : STEPS.findIndex((s) => s.id === 'voice')
}

const VOICE_LINE: Record<ReplyLanguage, string> = {
  AUTO: 'Replies in the customer’s language', BANGLISH_EN: 'Replies in Banglish or English', BN: 'Always replies in Bangla',
  BANGLISH: 'Always replies in Banglish', EN: 'Always replies in English',
}

const tk = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`

/** The summary on the last step: what the AI will go live with, in plain words. */
export function summary(d: OnboardDraft, channels: AiChannel[], learnt: number): string[] {
  const lines: string[] = []
  const names = channels.filter((c) => d.channelIds.includes(c.id)).map((c) => ({ FACEBOOK: 'Messenger', INSTAGRAM: 'Instagram', WHATSAPP: 'WhatsApp' })[c.platform])
  const uniq = [...new Set(names)]
  lines.push(uniq.length ? `Answers on ${uniq.length > 1 ? `${uniq.slice(0, -1).join(', ')} and ${uniq.at(-1)}` : uniq[0]}` : 'No Page chosen yet: connect one, then choose it in AI Controls')
  const charges = d.zones.filter((z) => z.name.trim() && z.charge !== '')
    .sort((a, b) => Number(a.is_default) - Number(b.is_default)).map((z) => `${z.name.trim()} ${tk(Number(z.charge))}`)
  if (charges.length) lines.push(`Delivery: ${charges.join(', ')}`)
  if (d.payment_methods.includes('COD')) lines.push('Cash on delivery')
  if (d.freeOn && Number(d.freeOver) > 0) lines.push(`Free delivery over ${tk(Number(d.freeOver))}`)
  if (d.return_days !== undefined) lines.push(d.return_days > 0 ? `Returns within ${d.return_days} days` : 'No returns after delivery')
  lines.push(VOICE_LINE[d.reply_language] ?? VOICE_LINE.AUTO)
  if (learnt > 0) lines.push(`${learnt} answer${learnt === 1 ? '' : 's'} learnt from your chats`)
  return lines
}
