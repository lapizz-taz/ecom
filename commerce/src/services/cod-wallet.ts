import { invokeFunction } from '@/lib/functions'
import { supabase } from '@/lib/supabase'

// COD wallet (Finance → COD wallet and the top-bar button) and exchanges (order page).

export interface WalletPayoutBrief {
  amount: number
  at?: string | null
  paid_at?: string | null
  method?: string | null
  external_id?: string | null
  parcels: number
  status?: 'READY' | 'EXPECTED'
}

export interface WalletParcelToCheck {
  order_id: string
  order_number: string
  consignment: string | null
  delivered_at: string
  cash: number
  /** Marked delivered by hand: the courier never said so. */
  by_hand: boolean
}

export interface WalletCourier {
  id: string
  name: string
  provider: string
  owed: number
  /**
   * COURIER: the courier's own count (Steadfast's balance; Pathao's invoices not paid, payments in review and finished
   * parcels on no invoice yet). ESTIMATE: delivered parcels not paid yet, less their fees.
   */
  owed_source: 'COURIER' | 'ESTIMATE'
  owed_parcels: number
  on_the_way: number
  on_the_way_count: number
  next_payout: WalletPayoutBrief | null
  last_payout: WalletPayoutBrief | null
  /** API: read from the courier every 30 minutes. WEBHOOK: the courier's own message. STATEMENT: uploaded by hand. */
  updates: 'API' | 'WEBHOOK' | 'STATEMENT'
  /** Marked delivered here, not paid, and on none of the courier's own lists of parcels it owes for. */
  to_check?: WalletParcelToCheck[]
  /** Why the courier could not be read last time (e.g. Pathao's panel refused the sign-in). */
  sync_error?: string | null
  synced_at: string | null
}

export interface WalletOverview {
  owed: number
  on_the_way: { amount: number; count: number }
  collected_today: { amount: number; count: number }
  collected_week: { amount: number; count: number }
  fees_week: number
  couriers: WalletCourier[]
  last_payout: { courier: string; provider: string; external_id: string; paid_at: string | null; amount: number; difference: number; issues: number; checked: boolean; stated?: boolean } | null
  updated_at: string | null
}

export interface WalletPayout {
  id: string
  courier_id: string
  courier: string
  provider: string
  external_id: string
  status: 'READY' | 'PAID'
  day: string
  ready_at: string | null
  paid_at: string | null
  method: string | null
  parcels: number
  cod_collected: number
  fees: number
  amount: number
  checked: boolean
  /** The courier states the amount (Steadfast); otherwise Fullfilio works it out from the parcels (Pathao). */
  stated: boolean
  difference: number
  matched: number
  mismatched: number
  unmatched: number
  duplicates: number
  invoice_id: string | null
  /** Parcels still arriving (Pathao): checked 10 minutes after the last one. */
  waiting: boolean
  error: string | null
  /** STATEMENT: a statement uploaded by hand under Courier invoices (RedX, Carrybee: no payments API). */
  kind?: 'STATEMENT'
}

export interface WalletPayouts {
  payouts: WalletPayout[]
  paid_total: number
  paid_count: number
  fees: number
  collected: number
}

export interface WalletPayoutLine {
  order_id: string | null
  order_number: string | null
  consignment_id: string | null
  courier_status: string | null
  cod_collected: number | null
  fee: number | null
  payout: number | null
  match_status: 'MATCHED' | 'MISMATCH' | 'UNMATCHED' | 'DUPLICATE' | 'WAITING'
  issues: string[]
  invoice_id: string | null
}

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v))

export async function getWalletOverview(): Promise<WalletOverview> {
  const { data, error } = await supabase.rpc('cod_wallet_overview')
  if (error) throw error
  const w = data as unknown as WalletOverview
  return {
    ...w,
    owed: n(w.owed),
    fees_week: n(w.fees_week),
    couriers: (w.couriers ?? []).map((c) => ({ ...c, owed: n(c.owed), on_the_way: n(c.on_the_way) })),
  }
}

export async function listWalletPayouts(from: string | null, to: string | null): Promise<WalletPayouts> {
  const { data, error } = await supabase.rpc('cod_wallet_payouts', { p_from: from ?? undefined, p_to: to ?? undefined })
  if (error) throw error
  return data as unknown as WalletPayouts
}

export async function walletPayoutLines(payoutId: string): Promise<WalletPayoutLine[]> {
  const { data, error } = await supabase.rpc('cod_wallet_payout_lines', { p_payout_id: payoutId })
  if (error) throw error
  return (data ?? []) as unknown as WalletPayoutLine[]
}

/** Reads Steadfast's balance and payments now (otherwise every 30 minutes). */
export function refreshWallet() {
  return invokeFunction<{ couriers: Array<{ courier: string; balance: number | null; recorded: number; error?: string }> }>('courier', { action: 'wallet_sync' })
}

// ---------------------------------------------------------------- exchange

export interface ExchangeCreated {
  exchange_id: string
  order_id: string
  order_number: string
  cod_amount: number
  total_amount: number
  refund_due: number
  courier_note: string
}

export async function createExchange(input: {
  orderId: string
  back: Array<{ order_item_id: string; quantity: number }>
  send: Array<{ variant_id: string; quantity: number }>
  deliveryCharge: number
  note?: string
}): Promise<ExchangeCreated> {
  const { data, error } = await supabase.rpc('create_exchange_order', {
    p: { order_id: input.orderId, back: input.back, send: input.send, delivery_charge: input.deliveryCharge, note: input.note ?? null } as never,
  })
  if (error) throw error
  return data as unknown as ExchangeCreated
}

export interface ExchangeBack { order_item_id: string; quantity: number; name: string }

export interface OrderExchangeInfo {
  exchanges: Array<{
    id: string
    exchange_order_id: string
    exchange_number: string
    exchange_status: string
    items_back: ExchangeBack[]
    refund_due: number
    courier_note: string | null
    received_at: string | null
    received_items: Array<{ order_item_id: string; quantity: number; condition: string }> | null
    created_at: string
    booked: boolean
    coming_back: boolean
  }>
  exchange_for: {
    order_id: string
    order_number: string
    items_back: ExchangeBack[]
    courier_note: string | null
    received_at: string | null
    refund_due: number
    coming_back: boolean
  } | null
}

export async function orderExchangeInfo(orderId: string): Promise<OrderExchangeInfo> {
  const { data, error } = await supabase.rpc('order_exchange_info', { p_order_id: orderId })
  if (error) throw error
  return data as unknown as OrderExchangeInfo
}

// ---------------------------------------------------------------- Approved Orders → Exchange

/** Where an exchange stands. TO_RECEIVE: the rider swapped the items; what came back is on its way to you. */
export type ExchangeState = 'TO_BOOK' | 'ON_THE_WAY' | 'TO_RECEIVE' | 'RECEIVED' | 'CANCELLED'
export type ExchangeFilter = 'OPEN' | ExchangeState | 'ALL'

export interface ExchangeRow {
  id: string
  created_at: string
  state: ExchangeState
  order_id: string
  order_number: string
  exchange_order_id: string
  exchange_number: string
  exchange_status: string
  customer_name: string
  customer_phone: string
  district: string | null
  items_back: ExchangeBack[]
  items_out: Array<{ name: string; quantity: number }>
  collect: number
  refund_due: number
  courier_note: string | null
  courier: { id: string; name: string; provider: string; api_enabled: boolean } | null
  /** The courier that delivered the original order: the first choice to book the exchange. */
  original_courier_id: string | null
  /** The original order's consignment (Pathao's exchange is made on it). */
  original_consignment: string | null
  /** Made as Pathao's own exchange on this consignment (its own id comes with Pathao's first message). */
  exchange_of: string | null
  tracking_number: string | null
  shipment_status: string | null
  received_at: string | null
}

export interface ExchangeList {
  counts: Record<ExchangeFilter, number>
  total: number
  items: ExchangeRow[]
}

export async function listExchanges(p: { state?: ExchangeFilter; q?: string; limit?: number; offset?: number } = {}): Promise<ExchangeList> {
  const { data, error } = await supabase.rpc('list_order_exchanges', {
    p: { state: p.state ?? 'OPEN', q: p.q || null, limit: p.limit ?? 50, offset: p.offset ?? 0 } as never,
  })
  if (error) throw error
  return data as unknown as ExchangeList
}

/** Pathao's own exchange (its panel's Exchange button) on the original order's delivered consignment. */
export function exchangeOnCourier(exchangeOrderId: string) {
  return invokeFunction<{ shipment: { consignment_id: string | null; provider_payload?: { exchange_of?: string } } }>('courier', { action: 'exchange_on_courier', order_id: exchangeOrderId })
}
