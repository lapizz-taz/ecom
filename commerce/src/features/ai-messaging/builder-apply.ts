// AI Agent Builder: saving a change the owner pressed Save on, through the same functions the setup screens and AI
// Controls use (so the setup's checks apply, and the change is part of the training draft until Publish).
import {
  aiExampleSave, aiGreetingSave, aiSettingsSave, aiSettingsView, type AiSetupView, type AiSetupZone, aiSetupSave, aiSetupView, type ReplyLanguage,
} from '@/services/ai-assistant'
import type { BuilderChange, BuilderZone } from '@/services/ai-builder'
import { getSettings, saveDeliveryZone, updateSetting } from '@/services/settings'

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9ঀ-৿]+/g, ' ').trim()
const INSIDE_DHAKA = /\b(inside|in|within)\s+dhaka\b|\bdhaka\s+(city|metro|er\s+(vitore|bhitore|moddhe))|ঢাকার\s+(ভিতরে|ভেতরে|মধ্যে)/i
const ELSEWHERE = /\b(outside|out\s+of|rest\s+of|all\s+over|baire|sara)\b|বাইরে|সারা\s*দেশ|everywhere/i

export interface ZoneSave {
  id?: string; name: string; districts: string[]; areas: string[]; charge: number; return_charge: number
  estimated_days: string | null; is_default: boolean; is_active: true; sort_order: number
}

/**
 * The delivery zones to save for the zones the owner gave: a zone with the same name is updated (its districts and
 * areas kept unless new ones were given); "everywhere else" updates the store's default zone; "Inside Dhaka" with no
 * districts covers Dhaka; "Outside Dhaka" with none is everywhere else. The default goes last, so there is only one
 * default at any moment.
 */
export function planDelivery(given: BuilderZone[], existing: AiSetupZone[]): ZoneSave[] {
  const out: ZoneSave[] = []
  const used = new Set<string>()
  let order = Math.max(0, ...existing.map((z) => z.sort_order)) + 10
  for (const z of given) {
    const elsewhere = z.everywhere_else || (!z.districts?.length && ELSEWHERE.test(z.name))
    const match = existing.find((e) => !used.has(e.id) && key(e.name) === key(z.name))
      ?? (elsewhere ? existing.find((e) => !used.has(e.id) && e.is_default) : undefined)
    if (match) used.add(match.id)
    const districts = z.districts?.length ? z.districts.map((d) => d.toLowerCase()) : match ? match.districts : INSIDE_DHAKA.test(z.name) ? ['dhaka'] : []
    out.push({
      ...(match ? { id: match.id } : {}), name: z.name, districts: elsewhere ? [] : districts, areas: elsewhere ? [] : match?.areas ?? [],
      charge: z.charge, return_charge: match ? Number(match.return_charge) || 0 : 0,
      estimated_days: z.days ?? match?.estimated_days ?? null, is_default: elsewhere || (!!match?.is_default && !districts.length),
      is_active: true, sort_order: match?.sort_order ?? (order += 10),
    })
  }
  return out.sort((a, b) => Number(a.is_default) - Number(b.is_default))
}

/** Saves one change. Throws with words the owner can read when it cannot be saved. */
export async function applyChange(c: BuilderChange, setup: AiSetupView | null): Promise<void> {
  switch (c.type) {
    case 'delivery': {
      if (setup && !setup.delivery.can_edit) throw new Error('Only someone who can change Settings can change the delivery charges.')
      for (const z of planDelivery(c.zones, setup?.delivery.zones ?? [])) await saveDeliveryZone(z)
      if (c.free_over !== undefined) {
        const all = await getSettings()
        const current = (all.delivery ?? {}) as Record<string, unknown>
        if (Number(current.free_delivery_threshold ?? 0) !== c.free_over) await updateSetting('delivery', { ...current, free_delivery_threshold: c.free_over })
      }
      return
    }
    case 'knowledge':
      await aiSetupSave({ knowledge: c.values })
      return
    case 'language':
      await aiSettingsSave({ reply_language: c.value as ReplyLanguage })
      return
    case 'answer':
      await aiExampleSave({ customer_text: c.question, reply_text: c.answer, note: 'From the AI Agent Builder', source: 'MANUAL' })
      return
    case 'rule': {
      // Read the notes now, not from the page, so a rule saved a moment ago is kept.
      const now = (await aiSettingsView()).settings
      const field = c.target === 'handover_notes' ? 'handover_notes' : 'shop_notes'
      const max = field === 'handover_notes' ? 1000 : 4000
      const next = [(now[field] ?? '').trim(), `- ${c.text}`].filter(Boolean).join('\n')
      if (next.length > max) throw new Error(`The ${field === 'handover_notes' ? 'hand-over notes are' : 'rules for the AI are'} full (${max.toLocaleString('en-US')} characters). Shorten them in AI Trainer → Behaviour and rules first.`)
      await aiSettingsSave({ [field]: next })
      return
    }
    case 'greeting':
      await aiGreetingSave(c.text)
      return
    case 'handoff_message':
      await aiSettingsSave({ handoff_message: c.text })
  }
}

/** After a save: once every required answer is in, the setup is marked finished (the AI can then be turned on). */
export async function finishSetupIfReady(): Promise<void> {
  try {
    const v = await aiSetupView()
    if (v && !v.done_at && v.missing.length === 0) await aiSetupSave({ finish: true })
  } catch {
    // Not finished yet: AI Trainer → Business information says what is missing.
  }
}
