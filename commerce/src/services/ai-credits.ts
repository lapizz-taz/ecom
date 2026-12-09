import { fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'
import type { LedgerKind, PlatformGateway } from '@/services/credits'

// AI Messaging → Credits and Billing. One AI reply delivered to a customer costs one credit, once Fullfilio has
// turned charging on; a failed answer, a repeated message and a test chat cost nothing.

export interface AiPackage { id: string; name: string; credits: number; price: number; currency: string; valid_days: number | null }
export interface AiCreditsView {
  /** Whether replies are charged at all (Super Admin's switch). Off: nothing is deducted and nobody is stopped. */
  charging: boolean
  /** Set by Fullfilio only: never charged, never stopped. */
  unlimited: boolean
  available: number
  expiring: Array<{ amount: number; expires_at: string }>
  replies: { today: number; d7: number; d30: number; failed_d30: number }
  used: { d7: number; d30: number }
  by_day: Array<{ day: string; replies: number }>
  packages: AiPackage[]
  ledger: Array<{ id: number; kind: LedgerKind; amount: number; balance_after: number; reason: string | null; expires_at: string | null; created_at: string }>
  purchases: Array<{ id: string; number: string; total: number; status: string; label: string | null; credits: number | null; created_at: string; paid_at: string | null }>
  can_pay: boolean
  gateways: PlatformGateway[]
}

export async function aiCreditsView(): Promise<AiCreditsView> {
  const { data, error } = await supabase.rpc('ai_credits_view' as never)
  if (error) throw error
  return fromJson<AiCreditsView>(data)
}

/** True before SQL 13 is run. */
export const creditsNotInstalled = (e: unknown) => /ai_credits_view|PGRST202|42883|does not exist|Could not find the function/i.test(e instanceof Error ? e.message : JSON.stringify(e ?? ''))
