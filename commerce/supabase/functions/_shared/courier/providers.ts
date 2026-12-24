import {
  type CourierProvider,
  CourierNotSupportedError,
  type ShipmentCreated,
  type ShipmentRef,
  type ShipmentRequest,
  type ShipmentStatus,
  type ShipmentStatusResult,
  type TrackingInfo,
} from './types.ts'
import { fetchPathaoJourney, parseRedxJourney } from './journey.ts'
import { districtAliases, findNameInText, placeFromAddress, type PlaceGuess } from '../bd-places.ts'
import {
  normalizePathaoInvoice, normalizePayment, panelEmpty, panelRows, panelShape, pathaoInvoiceParcels, pathaoPending, type PendingParcel,
  type Payout, type PayoutParcel, paymentList, payoutParcels,
} from './payouts.ts'

type FetchFn = typeof fetch

function trackingUrl(template: string | null | undefined, tracking: string | null | undefined): string | null {
  return template && tracking ? template.replace('{tracking}', encodeURIComponent(tracking)) : null
}

/** Couriers without an API: tracking numbers are entered by staff. */
export class ManualCourierProvider implements CourierProvider {
  readonly code = 'manual'
  constructor(private readonly trackingTemplate: string | null = null) {}

  createShipment(): Promise<ShipmentCreated> {
    return Promise.reject(new CourierNotSupportedError('This courier has no API connection. Enter the tracking number manually.'))
  }
  cancelShipment(): Promise<void> {
    return Promise.reject(new CourierNotSupportedError('Cancel the parcel with the courier, then update the shipment here.'))
  }
  getShipmentStatus(): Promise<ShipmentStatusResult> {
    return Promise.reject(new CourierNotSupportedError('Status sync is not available for this courier.'))
  }
  getTracking(ref: ShipmentRef): Promise<TrackingInfo> {
    return Promise.resolve({ url: trackingUrl(this.trackingTemplate, ref.trackingNumber), events: [] })
  }
  getDeliveryCost(): Promise<number | null> {
    return Promise.resolve(null)
  }
  testConnection(): Promise<{ ok: boolean; message: string }> {
    return Promise.resolve({ ok: true, message: 'Manual courier — no API to test' })
  }
}

/**
 * The business's own riders (Own Delivery, docs/OWN-DELIVERY.md). There is no outside API: booking asks the
 * database, which issues the tracking code (the business's prefix and 8 letters and digits), sets the parcel BOOKED
 * and its cost (the rider's delivered fee for the zone plus the extra cost per parcel). Riders and the office move
 * the parcel from then on, so a status check has nothing to ask and a cancel is the database's own rule (only
 * before the parcel goes out for delivery).
 */
export class OwnDeliveryProvider implements CourierProvider {
  readonly code = 'own'
  constructor(private readonly trackingTemplate: string | null = null) {}

  createShipment(): Promise<ShipmentCreated> {
    return Promise.resolve({ consignmentId: null, trackingNumber: null, status: 'BOOKED', cost: null, raw: { own_delivery: true } })
  }
  cancelShipment(): Promise<void> {
    return Promise.resolve()
  }
  getShipmentStatus(): Promise<ShipmentStatusResult> {
    return Promise.resolve({ status: null, providerStatus: 'Updated by your riders', raw: null })
  }
  getTracking(ref: ShipmentRef): Promise<TrackingInfo> {
    return Promise.resolve({ url: trackingUrl(this.trackingTemplate, ref.trackingNumber), events: [] })
  }
  getDeliveryCost(): Promise<number | null> {
    return Promise.resolve(null)
  }
  testConnection(): Promise<{ ok: boolean; message: string }> {
    return Promise.resolve({ ok: true, message: 'Your own riders: nothing to connect' })
  }
}

/** Steadfast Courier (packzy) API. */
export const STEADFAST_STATUS: Record<string, ShipmentStatus | null> = {
  in_review: 'BOOKED',
  pending: 'IN_TRANSIT',
  hold: 'ON_HOLD',
  delivered_approval_pending: 'DELIVERED',
  delivered: 'DELIVERED',
  partial_delivered_approval_pending: 'PARTIALLY_DELIVERED',
  partial_delivered: 'PARTIALLY_DELIVERED',
  cancelled_approval_pending: 'RETURNING',
  cancelled: 'RETURNING',
  unknown_approval_pending: null,
  unknown: null,
}

export function mapSteadfastStatus(value: string | null | undefined): ShipmentStatus | null {
  const key = String(value ?? '').trim().toLowerCase().replace(/\s+/g, '_')
  return key in STEADFAST_STATUS ? STEADFAST_STATUS[key] : null
}

export interface SteadfastConfig {
  apiKey: string
  secretKey: string
  baseUrl?: string
  trackingTemplate?: string | null
}

export class SteadfastProvider implements CourierProvider {
  readonly code = 'steadfast'
  constructor(private readonly config: SteadfastConfig, private readonly fetchFn: FetchFn = fetch) {}

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.fetchFn(`${this.config.baseUrl ?? 'https://portal.packzy.com/api/v1'}${path}`, {
      ...init,
      headers: {
        'Api-Key': this.config.apiKey,
        'Secret-Key': this.config.secretKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    })
    const body = (await response.json().catch(() => null)) as T & { status?: number; message?: string; errors?: unknown }
    // Its panel-style answers (payments) say status 1 with "Fetched successfully!"; the others say 200.
    if (!response.ok || !body || (typeof body.status === 'number' && body.status !== 200 && body.status !== 1)) {
      const detail = body?.errors ? JSON.stringify(body.errors) : body?.message ?? `HTTP ${response.status}`
      throw new Error(`Steadfast: ${detail}`)
    }
    return body
  }

  buildOrder(request: ShipmentRequest): Record<string, unknown> {
    return {
      invoice: request.orderNumber,
      recipient_name: request.recipientName.slice(0, 100),
      recipient_phone: request.recipientPhone,
      recipient_address: [request.recipientAddress, request.area, request.district].filter(Boolean).join(', ').slice(0, 250),
      cod_amount: Math.max(0, Math.round(request.codAmount)),
      note: request.note ?? undefined,
      item_description: request.itemDescription ?? undefined,
    }
  }

  async createShipment(request: ShipmentRequest): Promise<ShipmentCreated> {
    const body = await this.call<{ consignment: { consignment_id: number; tracking_code: string; status: string } }>(
      '/create_order',
      { method: 'POST', body: JSON.stringify(this.buildOrder(request)) },
    )
    return {
      consignmentId: String(body.consignment.consignment_id),
      trackingNumber: body.consignment.tracking_code,
      status: mapSteadfastStatus(body.consignment.status) ?? 'BOOKED',
      raw: body,
    }
  }

  cancelShipment(): Promise<void> {
    return Promise.reject(new CourierNotSupportedError('Steadfast parcels are cancelled from the Steadfast portal.'))
  }

  async getShipmentStatus(ref: ShipmentRef): Promise<ShipmentStatusResult> {
    const path = ref.consignmentId
      ? `/status_by_cid/${encodeURIComponent(ref.consignmentId)}`
      : ref.trackingNumber
        ? `/status_by_trackingcode/${encodeURIComponent(ref.trackingNumber)}`
        : `/status_by_invoice/${encodeURIComponent(ref.orderNumber ?? '')}`
    const body = await this.call<{ delivery_status: string }>(path)
    return { status: mapSteadfastStatus(body.delivery_status), providerStatus: body.delivery_status, raw: body }
  }

  async getTracking(ref: ShipmentRef): Promise<TrackingInfo> {
    const status = await this.getShipmentStatus(ref)
    return {
      url: trackingUrl(this.config.trackingTemplate ?? 'https://steadfast.com.bd/t/{tracking}', ref.trackingNumber),
      events: [{ status: status.providerStatus }],
    }
  }

  getDeliveryCost(): Promise<number | null> {
    return Promise.resolve(null)
  }

  /** COD wallet: what Steadfast holds for the merchant ("current_balance"). */
  async getBalance(): Promise<number | null> {
    const body = await this.call<{ current_balance?: number | string }>('/get_balance')
    const n = Number(body.current_balance)
    return body.current_balance === undefined || body.current_balance === null || !Number.isFinite(n) ? null : n
  }

  /** COD wallet: one page of Steadfast's payments to the merchant, newest first. */
  async listPayments(page = 1): Promise<Payout[]> {
    const body = await this.call<unknown>(`/payments?page=${Math.max(1, Math.floor(page))}`)
    return paymentList(body).map(normalizePayment).filter((p): p is Payout => !!p)
  }

  /** COD wallet: one payment with the parcels it paid. */
  async getPayment(paymentId: string): Promise<Payout | null> {
    const body = await this.call<unknown>(`/payments/${encodeURIComponent(paymentId)}`)
    const payment = normalizePayment(body)
    return payment ? { ...payment, parcels: payoutParcels(body) } : null
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    try {
      const body = await this.call<{ current_balance: number }>('/get_balance')
      return { ok: true, message: `Connected. Balance: ${body.current_balance}` }
    } catch (error) {
      return { ok: false, message: (error as Error).message }
    }
  }
}

// -----------------------------------------------------------------------------
// Pathao Courier (merchant API, "aladdin")
// -----------------------------------------------------------------------------
export const PATHAO_STATUS: Record<string, ShipmentStatus | null> = {
  pending: 'BOOKED',
  pickup_requested: 'BOOKED',
  assigned_for_pickup: 'BOOKED',
  picked: 'PICKED_UP',
  pickup_failed: 'ON_HOLD',
  pickup_cancelled: 'CANCELLED',
  at_the_sorting_hub: 'IN_TRANSIT',
  in_transit: 'IN_TRANSIT',
  received_at_last_mile_hub: 'IN_TRANSIT',
  assigned_for_delivery: 'OUT_FOR_DELIVERY',
  delivered: 'DELIVERED',
  partial_delivery: 'PARTIALLY_DELIVERED',
  delivery_failed: 'FAILED',
  on_hold: 'ON_HOLD',
  return: 'RETURNING',
  paid_return: 'RETURNED',
  // Pathao lists "Exchange" with Delivered and Partial Delivery: the rider handed over the new item and took back
  // the old one. The exchange parcel is delivered; what came back is received on the original order.
  exchange: 'DELIVERED',
}

export function mapPathaoStatus(value: string | null | undefined): ShipmentStatus | null {
  const key = String(value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  return key in PATHAO_STATUS ? PATHAO_STATUS[key] : null
}

/** Picks the entry whose name best matches the text (exact, then contains). */
export function matchByName<T>(rows: T[], name: (row: T) => string, wanted: string | null | undefined): T | undefined {
  const w = String(wanted ?? '').trim().toLowerCase()
  if (!w) return undefined
  return rows.find((r) => name(r).trim().toLowerCase() === w)
    ?? rows.find((r) => { const n = name(r).trim().toLowerCase(); return n.includes(w) || w.includes(n) })
}

/**
 * Where a parcel goes: the order's district, or the one its address names when none was chosen (bd-places), and the
 * address with the area and district added, plus the upazila we found when the address does not say it already.
 */
export function shipmentPlace(request: Pick<ShipmentRequest, 'district' | 'area' | 'recipientAddress'>): { district: string; guess: PlaceGuess | null; address: string } {
  const chosen = (request.district ?? '').trim()
  const guess = chosen ? null : placeFromAddress([request.recipientAddress, request.area].filter(Boolean).join(', '))
  const district = chosen || guess?.district || ''
  const text = [request.recipientAddress, request.area].filter(Boolean).join(', ')
  const upazila = guess?.place && !request.area && !findNameInText([guess.place], (p) => p, text) ? guess.place : null
  const written = (name: string) => !!findNameInText([name], (p) => p, text)
  return { district, guess, address: [request.recipientAddress, request.area, upazila, guess && written(district) ? null : district].filter(Boolean).join(', ') }
}

export interface PathaoConfig {
  clientId: string
  clientSecret: string
  username: string
  password: string
  /** Default pickup store (a parcel can name another one). */
  storeId: string
  sandbox?: boolean
  trackingTemplate?: string | null
  /** 1 = document, 2 = parcel (default). */
  itemType?: 1 | 2
  /** Book without city/zone when the address can't be matched; Pathao then reads the address itself. */
  allowWithoutZone?: boolean
  /** Send the real weight (default); off sends Pathao's minimum, 0.5 kg. */
  sendWeight?: boolean
}

export interface PathaoStore { id: string; name: string; address: string | null; active: boolean }

/** Raised when an address can't be matched to a Pathao city or zone. */
class PathaoLocationError extends Error {}

const pathaoTokens = new Map<string, { token: string; expiresAt: number }>()
/** Pathao's merchant panel (its own sign-in, separate from the merchant API's). */
const PATHAO_PANEL = 'https://merchant.pathao.com'
const PANEL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36'
const panelTokens = new Map<string, { token: string; expiresAt: number }>()

/** A cache key from every sign-in field (secrets included, hashed): another store with the same username never reuses a session (#41). */
async function credentialKey(parts: Array<string | undefined>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.map((p) => p ?? '').join('\u0000')))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The exchange parcel's own consignment id in Pathao's answer, if it gives one (not the original's). */
export function exchangeConsignment(body: unknown, original: string): string | null {
  const seen = new Set<unknown>()
  const walk = (v: unknown, depth: number): string | null => {
    if (!v || typeof v !== 'object' || depth > 4 || seen.has(v)) return null
    seen.add(v)
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (/consignment/i.test(k) && (typeof x === 'string' || typeof x === 'number')) {
        const id = String(x).trim()
        if (id && id.toUpperCase() !== original.trim().toUpperCase()) return id
      }
    }
    for (const x of Object.values(v as Record<string, unknown>)) {
      const found = walk(x, depth + 1)
      if (found) return found
    }
    return null
  }
  return walk(body, 0)
}

/** A Pathao error answer as one line: its field errors, else its message. */
function pathaoProblem(body: Record<string, unknown> | null, status: number): string {
  const errors = body?.errors
  if (errors && typeof errors === 'object') {
    const lines = Object.values(errors as Record<string, unknown>).flat().map((x) => String(x)).filter(Boolean)
    if (lines.length) return lines.join(' ')
  }
  return typeof body?.message === 'string' && body.message ? body.message : `HTTP ${status}`
}

/**
 * The rider's note for Pathao's exchange, written the way Pathao's own Exchange form sends it. That form keeps only
 * English and Bangla in the special instruction (it removes everything else as you type), and Pathao's server
 * answered "Something went wrong! Please try again." to a note with "1 × Hoodie" (6 Dec 2026). So × becomes x,
 * accented letters lose the accent, curly quotes, long dashes, dots and wide spaces become plain ones, and anything
 * still outside English and Bangla (emoji, other scripts) is left out.
 */
export function pathaoExchangeNote(note: string | null | undefined): string {
  return (note ?? '')
    .replace(/[\u00D7\u2715\u2716]/g, 'x')
    .replace(/[\u00C0-\u024F]/g, (c) => c.normalize('NFD').replace(/[\u0300-\u036F]/g, ''))
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00B7\u2022\u2027\u2219]/g, '-')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C-\u201F\u2033]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .replace(/[^\x00-\x7F\u0980-\u09FF]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
}

/** Pathao's price-plan answer (POST /aladdin/api/v1/merchant/price-plan): the store's own plan for one place and weight. */
export interface PathaoPricePlan {
  price?: number | string
  discount?: number | string
  promo_discount?: number | string
  plan_id?: number
  cod_enabled?: number | string | boolean
  cod_percentage?: number | string
  additional_charge?: number | string
  final_price?: number | string
}

export interface PathaoPriceList {
  base_kg: number
  /** The COD fee as a % of the cash collected; null when Pathao gave none. */
  cod_percent: number | null
  zones: Record<string, { charge: number; per_kg: number; price: number; discount: number; place: string } | { error: string }>
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const round2 = (n: number) => Math.round(n * 100) / 100

/** What Pathao charges for the parcel: its final price, else the price less both discounts plus extra charges. */
export function pathaoFinalPrice(p: PathaoPricePlan): number {
  if (p.final_price != null && Number.isFinite(Number(p.final_price))) return round2(Number(p.final_price))
  return round2(Math.max(num(p.price) - num(p.discount) - num(p.promo_discount) + num(p.additional_charge), 0))
}

/** Pathao gives the COD charge as a share (0.01 = 1%); a figure above 1 is already a %. */
export function pathaoCodPercent(v: unknown): number {
  const n = num(v)
  return round2(n > 1 ? n : n * 100)
}

export class PathaoProvider implements CourierProvider {
  readonly code = 'pathao'
  constructor(private readonly config: PathaoConfig, private readonly fetchFn: FetchFn = fetch) {}

  private get base(): string {
    return this.config.sandbox ? 'https://courier-api-sandbox.pathao.com' : 'https://api-hermes.pathao.com'
  }

  private async token(): Promise<string> {
    const key = await credentialKey([this.base, this.config.clientId, this.config.clientSecret, this.config.username, this.config.password])
    const cached = pathaoTokens.get(key)
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token
    const response = await this.fetchFn(`${this.base}/aladdin/api/v1/issue-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        username: this.config.username,
        password: this.config.password,
        grant_type: 'password',
      }),
    })
    const body = (await response.json().catch(() => null)) as { access_token?: string; expires_in?: number; message?: string } | null
    if (!response.ok || !body?.access_token) throw new Error(`Pathao: ${body?.message ?? `could not sign in (HTTP ${response.status})`}`)
    pathaoTokens.set(key, { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 })
    return body.access_token
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.fetchFn(`${this.base}/aladdin/api/v1${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await this.token()}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    })
    const body = (await response.json().catch(() => null)) as (T & { message?: string; errors?: unknown }) | null
    if (!response.ok || !body) {
      const detail = body?.errors ? JSON.stringify(body.errors) : body?.message ?? `HTTP ${response.status}`
      throw new Error(`Pathao: ${detail}`)
    }
    return body
  }

  /**
   * City and zone ids for a district: the zone named as the order's area, else the one written in the address
   * ("Mirpur 10"), else the upazila or area the address names (Ashulia → Savar), else one named like the district.
   */
  async resolveLocation(district: string, area?: string | null, address?: string | null, place?: string | null): Promise<{ cityId: number; zoneId: number }> {
    const cities = await this.call<{ data: { data: Array<{ city_id: number; city_name: string }> } }>('/city-list')
    const city = districtAliases(district).map((name) => matchByName(cities.data.data, (c) => c.city_name, name)).find(Boolean)
    if (!city) throw new PathaoLocationError(`Pathao: no city matches "${district}"`)
    const zones = await this.call<{ data: { data: Array<{ zone_id: number; zone_name: string }> } }>(`/cities/${city.city_id}/zone-list`)
    const zone = matchByName(zones.data.data, (z) => z.zone_name, area) ?? findNameInText(zones.data.data, (z) => z.zone_name, address)
      ?? matchByName(zones.data.data, (z) => z.zone_name, place) ?? matchByName(zones.data.data, (z) => z.zone_name, district)
    if (!zone) throw new PathaoLocationError(`Pathao: no zone in ${city.city_name} matches "${area ?? district}" — add the area (thana) to the order`)
    return { cityId: city.city_id, zoneId: zone.zone_id }
  }

  /**
   * This store's own Pathao price for each place (its price plan: Pathao's price-plan call gives the price after the
   * store's discount and promo, and the COD %), at the base weight and one kilo more, so the extra per kg is the
   * difference. A place Pathao cannot find, or a price it refuses, is reported per place, not thrown.
   */
  async priceList(places: Array<{ key: string; district: string; area?: string | null }>, baseKg = 1): Promise<PathaoPriceList> {
    const storeId = this.config.storeId
    if (!storeId) throw new Error('Pathao: choose a pickup store under Couriers → Pathao')
    const kg = Math.min(Math.max(baseKg, 0.5), 9)
    const price = async (cityId: number, zoneId: number, weight: number) => {
      const body = await this.call<{ data?: PathaoPricePlan }>('/merchant/price-plan', {
        method: 'POST',
        body: JSON.stringify({ store_id: Number(storeId), item_type: 2, delivery_type: 48, item_weight: weight, recipient_city: cityId, recipient_zone: zoneId }),
      })
      if (!body.data) throw new Error('Pathao: no price in the answer')
      return body.data
    }
    const zones: PathaoPriceList['zones'] = {}
    let cod: number | null = null
    let codOn: boolean | null = null
    for (const place of places) {
      try {
        const { cityId, zoneId } = await this.resolveLocation(place.district, place.area ?? null, null, null)
          .catch(async (e) => {
            // No zone named like the district (Dhaka): any zone of the city gives the city's price.
            if (!(e instanceof PathaoLocationError)) throw e
            const cities = await this.call<{ data: { data: Array<{ city_id: number; city_name: string }> } }>('/city-list')
            const city = districtAliases(place.district).map((n) => matchByName(cities.data.data, (c) => c.city_name, n)).find(Boolean)
            if (!city) throw e
            const zones = await this.call<{ data: { data: Array<{ zone_id: number }> } }>(`/cities/${city.city_id}/zone-list`)
            if (!zones.data.data[0]) throw e
            return { cityId: city.city_id, zoneId: zones.data.data[0].zone_id }
          })
        const [base, more] = await Promise.all([price(cityId, zoneId, kg), price(cityId, zoneId, kg + 1)])
        const charge = pathaoFinalPrice(base)
        zones[place.key] = {
          charge, per_kg: Math.max(round2(pathaoFinalPrice(more) - charge), 0),
          price: num(base.price), discount: round2(num(base.discount) + num(base.promo_discount)), place: place.area ? `${place.area}, ${place.district}` : place.district,
        }
        if (cod === null && base.cod_percentage != null) {
          codOn = base.cod_enabled === undefined ? true : !!Number(base.cod_enabled)
          cod = codOn ? pathaoCodPercent(base.cod_percentage) : 0
        }
      } catch (error) {
        zones[place.key] = { error: (error as Error).message.slice(0, 200) }
      }
    }
    return { base_kg: kg, cod_percent: cod, zones }
  }

  async createShipment(request: ShipmentRequest): Promise<ShipmentCreated> {
    const storeId = request.storeId || this.config.storeId
    if (!storeId) throw new Error('Pathao: choose a pickup store under Couriers → Pathao')
    const where = shipmentPlace(request)
    let location: { cityId: number; zoneId: number } | null = null
    if (where.district) {
      try {
        location = await this.resolveLocation(where.district, request.area, request.recipientAddress, where.guess?.place)
      } catch (error) {
        // Only an unmatched address may go without a zone; a failed request never does. Nobody is asked for a district
        // (5 Dec 2026): when it was worked out from the address, an unmatched zone also goes without one.
        if (!(error instanceof PathaoLocationError) || !(this.config.allowWithoutZone || where.guess)) throw error
      }
    }
    // Without a city and zone Pathao reads the address itself, so it carries the upazila and district we found.
    const weightKg = this.config.sendWeight === false ? 0.5 : Math.max((request.weightGrams ?? 500) / 1000, 0.5)
    const body = await this.call<{ data: { consignment_id: string; order_status: string; delivery_fee?: number } }>('/orders', {
      method: 'POST',
      body: JSON.stringify({
        store_id: Number(storeId),
        merchant_order_id: request.orderNumber,
        recipient_name: request.recipientName.slice(0, 100),
        recipient_phone: request.recipientPhone,
        recipient_address: where.address.slice(0, 220),
        ...(location ? { recipient_city: location.cityId, recipient_zone: location.zoneId } : {}),
        delivery_type: 48,
        item_type: this.config.itemType ?? 2,
        item_quantity: Math.max(request.itemCount, 1),
        item_weight: Math.round(weightKg * 10) / 10,
        item_description: request.itemDescription ?? undefined,
        amount_to_collect: Math.max(0, Math.round(request.codAmount)),
        special_instruction: request.note ?? undefined,
      }),
    })
    return {
      consignmentId: String(body.data.consignment_id),
      trackingNumber: String(body.data.consignment_id),
      status: mapPathaoStatus(body.data.order_status) ?? 'BOOKED',
      cost: body.data.delivery_fee ?? null,
      raw: body,
    }
  }

  cancelShipment(): Promise<void> {
    return Promise.reject(new CourierNotSupportedError('Cancel Pathao parcels from the Pathao merchant panel.'))
  }

  /** Signs in to the merchant panel with the account's email and password (kept for 50 minutes). */
  private async panelToken(fresh = false): Promise<string> {
    const key = await credentialKey([this.config.username.trim().toLowerCase(), this.config.password])
    const cached = panelTokens.get(key)
    if (!fresh && cached && cached.expiresAt > Date.now()) return cached.token
    const response = await this.fetchFn(`${PATHAO_PANEL}/api/v1/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': PANEL_UA },
      body: JSON.stringify({ username: this.config.username, password: this.config.password }),
    })
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null
    const token = typeof body?.access_token === 'string' ? body.access_token : null
    if (!response.ok || !token) {
      throw new Error(`Pathao: ${response.status === 401 || response.status === 422 ? 'the merchant panel did not accept the email or password' : `could not sign in to the merchant panel (${pathaoProblem(body, response.status)})`}`)
    }
    panelTokens.set(key, { token, expiresAt: Date.now() + 50 * 60_000 })
    return token
  }

  /**
   * Pathao's own exchange, as its merchant panel's "Exchange" button on a delivered parcel: an exchange delivery
   * made against the same consignment, with the amount to collect and the rider's instructions. Its merchant API
   * has no call for it, so this signs in to the panel and sends exactly what that button sends: the amount as the
   * text typed in its box ("80", not 80: the panel's amount box hands over text), the note as its form keeps it.
   */
  async createExchange(request: { consignmentId: string; collectAmount: number; note?: string | null }): Promise<{ consignmentId: string | null; raw: unknown }> {
    if (this.config.sandbox) throw new CourierNotSupportedError('Pathao exchanges need the live Pathao account: the sandbox has no merchant panel.')
    const note = pathaoExchangeNote(request.note)
    const send = async (token: string) => this.fetchFn(`${PATHAO_PANEL}/api/v1/order/exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}`,
        source: 'merchant_exchange', 'User-Agent': PANEL_UA,
      },
      body: JSON.stringify({
        consignment_id: request.consignmentId,
        collectable_amount: String(Math.max(0, Math.round(request.collectAmount))),
        ...(note ? { special_instruction: note } : {}),
      }),
    })
    let response = await send(await this.panelToken())
    if (response.status === 401) response = await send(await this.panelToken(true))
    const text = await response.text().catch(() => '')
    let body: Record<string, unknown> | null = null
    try { body = text ? JSON.parse(text) as Record<string, unknown> : null } catch { body = null }
    if (!response.ok) {
      // Pathao's answer as it came, for the function's log: its message alone ("Something went wrong!") says little.
      console.warn(`Pathao exchange refused: HTTP ${response.status} ${text.slice(0, 600)}`)
      throw new Error(`Pathao: ${pathaoProblem(body, response.status)} (HTTP ${response.status})`)
    }
    return { consignmentId: exchangeConsignment(body, request.consignmentId), raw: body }
  }

  /** A GET on the merchant panel, signed in again once if the sign-in has expired. An answer that is not data is an error. */
  private async panelGet(path: string): Promise<unknown> {
    if (this.config.sandbox) throw new CourierNotSupportedError('Pathao invoices need the live Pathao account: the sandbox has no merchant panel.')
    const send = async (token: string) => this.fetchFn(`${PATHAO_PANEL}${path}`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': PANEL_UA },
    })
    let response = await send(await this.panelToken())
    if (response.status === 401) response = await send(await this.panelToken(true))
    const text = await response.text().catch(() => '')
    let body: Record<string, unknown> | null = null
    try { body = text ? JSON.parse(text) as Record<string, unknown> : null } catch { body = null }
    if (!response.ok) throw new Error(`Pathao: ${pathaoProblem(body, response.status)}`)
    if (body === null) throw new Error(`Pathao: the merchant panel answered ${path.split('?')[0]} with a web page instead of data (HTTP ${response.status})`)
    return body
  }

  /** Pathao's payment invoices, newest first (its merchant panel's Invoices page, type "All"). */
  async listInvoices(page = 1): Promise<Payout[]> {
    const body = await this.panelGet(`/api/v1/monetary/invoices/receivable?type=all&page=${page}&limit=20`)
    const rows = panelRows(body)
    if (!rows.length && !panelEmpty(body)) throw new Error(`Pathao: the invoice list came in a shape Fullfilio does not know (${panelShape(body)})`)
    const invoices = rows.map(normalizePathaoInvoice).filter((p): p is Payout => p !== null)
    if (rows.length && !invoices.length) throw new Error(`Pathao: invoices without a number (fields: ${Object.keys(rows[0]).slice(0, 25).join(', ')})`)
    return invoices
  }

  /** The parcels of one invoice, with Pathao's own figures. */
  async getInvoiceParcels(invoiceId: string): Promise<PayoutParcel[]> {
    return pathaoInvoiceParcels(await this.panelGet(`/api/v1/monetary/invoices/${encodeURIComponent(invoiceId)}/breakdown`))
  }

  /**
   * What Pathao owes and has not paid: finished parcels on no invoice yet, parcels whose payment is in review, and
   * the parcels of its invoices not paid yet (read with the invoices, passed in).
   */
  async pendingPayout(invoiced: PayoutParcel[]): Promise<{ amount: number; parcels: PendingParcel[] }> {
    const [preparing, review] = await Promise.all([
      this.panelGet('/api/v1/monetary/preparing-for-invoice'),
      this.panelGet('/api/v1/monetary/payment-in-review').catch(() => null),
    ])
    return pathaoPending({ preparing, review, invoiced })
  }

  async getShipmentStatus(ref: ShipmentRef): Promise<ShipmentStatusResult> {
    const id = ref.consignmentId ?? ref.trackingNumber
    if (!id) throw new Error('Pathao: the shipment has no consignment id')
    const body = await this.call<{ data: { order_status: string; order_status_slug?: string } }>(`/orders/${encodeURIComponent(id)}/info`)
    const providerStatus = body.data.order_status_slug ?? body.data.order_status
    return { status: mapPathaoStatus(providerStatus), providerStatus, raw: body }
  }

  async getTracking(ref: ShipmentRef): Promise<TrackingInfo> {
    const url = trackingUrl(this.config.trackingTemplate ?? 'https://merchant.pathao.com/tracking?consignment_id={tracking}', ref.trackingNumber ?? ref.consignmentId)
    // The whole journey (hubs, the rider) is on Pathao's public tracking page; its API has only the status.
    const id = ref.consignmentId ?? ref.trackingNumber
    const journey = id && !this.config.sandbox ? await fetchPathaoJourney(id, this.fetchFn).catch(() => null) : null
    if (journey?.steps.length) return { url, events: [], journey: journey.steps, stage: journey.stage }
    const status = await this.getShipmentStatus(ref)
    return { url, events: [{ status: status.providerStatus }] }
  }

  getDeliveryCost(): Promise<number | null> {
    return Promise.resolve(null)
  }

  /** The pickup stores on this Pathao account. */
  async listStores(): Promise<PathaoStore[]> {
    const body = await this.call<{ data: { data: Array<{ store_id: number; store_name: string; store_address?: string; is_active?: number | boolean }> } }>('/stores')
    return body.data.data.map((s) => ({
      id: String(s.store_id), name: s.store_name, address: s.store_address ?? null, active: s.is_active === undefined ? true : !!s.is_active,
    }))
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    try {
      const stores = await this.listStores()
      if (!this.config.storeId) return { ok: true, message: `Signed in to Pathao — ${stores.length} pickup store${stores.length === 1 ? '' : 's'} found; choose one` }
      const store = stores.find((s) => s.id === String(this.config.storeId))
      if (!store) return { ok: false, message: `Signed in, but store ${this.config.storeId} was not found in this Pathao account` }
      return { ok: true, message: `Connected to Pathao store "${store.name}"` }
    } catch (error) {
      return { ok: false, message: (error as Error).message }
    }
  }
}

// -----------------------------------------------------------------------------
// RedX (open API)
// -----------------------------------------------------------------------------
export const REDX_STATUS: Record<string, ShipmentStatus | null> = {
  'pickup-pending': 'BOOKED',
  'pickup-processing': 'BOOKED',
  'ready-for-delivery': 'IN_TRANSIT',
  'delivery-in-progress': 'OUT_FOR_DELIVERY',
  delivered: 'DELIVERED',
  'agent-hold': 'ON_HOLD',
  'agent-returning': 'RETURNING',
  returned: 'RETURNED',
  'agent-area-change': 'IN_TRANSIT',
  cancelled: 'CANCELLED',
}

export function mapRedxStatus(value: string | null | undefined): ShipmentStatus | null {
  const key = String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
  return key in REDX_STATUS ? REDX_STATUS[key] : null
}

export interface RedxConfig {
  accessToken: string
  sandbox?: boolean
  trackingTemplate?: string | null
  /** Default pickup store (from GET /pickup/stores); RedX uses the account's default when empty. */
  storeId?: string | null
  /** When no RedX area matches the address, book with the district's first area instead of stopping. */
  allowWithoutArea?: boolean
}

export class RedxProvider implements CourierProvider {
  readonly code = 'redx'
  constructor(private readonly config: RedxConfig, private readonly fetchFn: FetchFn = fetch) {}

  private get base(): string {
    return this.config.sandbox ? 'https://sandbox.redx.com.bd/v1.0.0-beta' : 'https://openapi.redx.com.bd/v1.0.0-beta'
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = this.config.accessToken.replace(/^Bearer\s+/i, '')
    const response = await this.fetchFn(`${this.base}${path}`, {
      ...init,
      headers: { 'API-ACCESS-TOKEN': `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    })
    const body = (await response.json().catch(() => null)) as (T & { message?: string; validation_errors?: unknown }) | null
    if (!response.ok || !body) {
      const detail = body?.validation_errors ? JSON.stringify(body.validation_errors) : body?.message ?? `HTTP ${response.status}`
      throw new Error(`RedX: ${detail}`)
    }
    return body
  }

  /**
   * The RedX delivery area: the one named as the order's area, else the one written in the address, else the upazila
   * or area the address names, else one named like the district. With no district at all, every RedX area is searched
   * for the one written in the address.
   */
  async resolveArea(district: string, area?: string | null, address?: string | null, place?: string | null): Promise<{ id: number; name: string }> {
    let areas: Array<{ id: number; name: string }> = []
    if (district) {
      for (const name of districtAliases(district)) {
        areas = (await this.call<{ areas: Array<{ id: number; name: string }> }>(`/areas?district_name=${encodeURIComponent(name)}`)).areas ?? []
        if (areas.length) break
      }
    } else {
      areas = (await this.call<{ areas: Array<{ id: number; name: string }> }>('/areas')).areas ?? []
    }
    const found = matchByName(areas, (a) => a.name, area) ?? findNameInText(areas, (a) => a.name, address)
      ?? matchByName(areas, (a) => a.name, place) ?? matchByName(areas, (a) => a.name, district)
      ?? (this.config.allowWithoutArea && district ? areas[0] : undefined)
    if (!found) {
      throw new Error(areas.length
        ? `RedX: no delivery area matches "${area || place || district || address}". Fix the area on the order, or turn on "Allow parcel creation without area".`
        : `RedX: no delivery area found for "${district}"`)
    }
    return found
  }

  /** The pickup stores on this RedX account. */
  async listStores(): Promise<PathaoStore[]> {
    const body = await this.call<{ pickup_stores?: Array<{ id: number | string; name: string; address?: string | null; area_name?: string | null }> }>('/pickup/stores')
    return (body.pickup_stores ?? []).map((s) => ({
      id: String(s.id), name: s.name, address: [s.address, s.area_name].filter(Boolean).join(', ') || null, active: true,
    }))
  }

  async createShipment(request: ShipmentRequest): Promise<ShipmentCreated> {
    const where = shipmentPlace(request)
    const area = await this.resolveArea(where.district, request.area, request.recipientAddress, where.guess?.place)
    const body = await this.call<{ tracking_id: string }>('/parcel', {
      method: 'POST',
      body: JSON.stringify({
        customer_name: request.recipientName.slice(0, 100),
        customer_phone: request.recipientPhone,
        delivery_area: area.name,
        delivery_area_id: area.id,
        customer_address: where.address.slice(0, 250),
        merchant_invoice_id: request.orderNumber,
        cash_collection_amount: String(Math.max(0, Math.round(request.codAmount))),
        parcel_weight: Math.max(request.weightGrams ?? 500, 100),
        value: Math.max(0, Math.round(request.codAmount)),
        instruction: [request.note, request.itemDescription].filter(Boolean).join(' · ').slice(0, 300) || undefined,
        ...((request.storeId ?? this.config.storeId) ? { pickup_store_id: Number(request.storeId ?? this.config.storeId) } : {}),
      }),
    })
    return { consignmentId: body.tracking_id, trackingNumber: body.tracking_id, status: 'BOOKED', raw: body }
  }

  cancelShipment(): Promise<void> {
    return Promise.reject(new CourierNotSupportedError('Cancel RedX parcels from the RedX merchant panel.'))
  }

  async getShipmentStatus(ref: ShipmentRef): Promise<ShipmentStatusResult> {
    const id = ref.trackingNumber ?? ref.consignmentId
    if (!id) throw new Error('RedX: the shipment has no tracking id')
    const body = await this.call<{ parcel: { status: string } }>(`/parcel/info/${encodeURIComponent(id)}`)
    return { status: mapRedxStatus(body.parcel.status), providerStatus: body.parcel.status, raw: body }
  }

  async getTracking(ref: ShipmentRef): Promise<TrackingInfo> {
    const url = trackingUrl(this.config.trackingTemplate ?? 'https://redx.com.bd/track-parcel/?trackingId={tracking}', ref.trackingNumber)
    const id = ref.trackingNumber ?? ref.consignmentId
    const journey = id ? parseRedxJourney(await this.call<unknown>(`/parcel/track/${encodeURIComponent(id)}`).catch(() => null)) : null
    if (journey?.steps.length) return { url, events: [], journey: journey.steps, stage: journey.stage }
    const status = await this.getShipmentStatus(ref)
    return { url, events: [{ status: status.providerStatus }] }
  }

  getDeliveryCost(): Promise<number | null> {
    return Promise.resolve(null)
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    try {
      const body = await this.call<{ areas: unknown[] }>('/areas?district_name=Dhaka')
      return { ok: true, message: `Connected to RedX (${body.areas.length} Dhaka delivery areas available)` }
    } catch (error) {
      return { ok: false, message: (error as Error).message }
    }
  }
}
