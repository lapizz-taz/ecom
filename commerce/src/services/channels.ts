import { invokeFunction } from '@/lib/functions'
import type { StoreMode } from '@/types/domain'
import { asJson, fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'

export type ChannelPlatform = 'SHOPIFY' | 'WOOCOMMERCE'
export type ChannelStatus = 'PENDING' | 'CONNECTED' | 'ERROR' | 'DISCONNECTED'
export interface ChannelCheck { key: string; label: string; status: 'ok' | 'warn' | 'fail'; detail: string }

export interface SalesChannel {
  id: string; platform: ChannelPlatform; name: string; shop_domain: string; status: ChannelStatus
  /** False when customers buy on another store ("Where do customers buy?"): nothing syncs with it. */
  in_use: boolean
  auth_mode: 'OAUTH' | 'TOKEN' | 'KEYS' | null; scopes: string[]; currency: string | null
  settings: { import_orders?: boolean; plugin?: PluginReport & { last_seen_at?: string }; plugin_pair?: { ok: boolean; at: string; detail: string | null } }; webhooks: Array<{ id: string | number; topic: string }>
  last_test: { checks: ChannelCheck[]; at: string } | null; last_tested_at: string | null; last_sync_at: string | null
  last_order_at: string | null; last_error: string | null; orders_imported: number; failed: number; today: number
  connected_at: string | null; created_at: string
}

export interface ChannelImport {
  id: string; channel_id: string; channel: string; platform: ChannelPlatform; external_id: string; external_number: string | null
  status: 'IMPORTED' | 'FAILED' | 'SKIPPED'; error: string | null; warnings: string[]; attempts: number; received_via: string
  order_id: string | null; order_number: string | null
  customer: { name: string | null; phone: string | null }
  shipping: { address: string | null; city: string | null; state: string | null; district: string | null }
  total: string | null; currency: string | null; items: number; created_at: string; updated_at: string
  /** Set when someone chose "Don't import" (SQL 64); absent before it is run. */
  dismissed_at?: string | null; dismissed_by?: string | null; dismiss_note?: string | null
}

export interface SetupResult { channel: SalesChannel; checks: ChannelCheck[]; ok: boolean }

// --- WooCommerce plugin (Fullfilio Connect) ------------------------------------------------

/** The plugin file staff download and upload to WordPress. */
export const WOO_PLUGIN_DOWNLOAD = '/downloads/fullfilio-connect.zip'

export interface PluginConfig {
  order_events: boolean; capture_leads: boolean; attribution: boolean; custom_statuses: boolean
  shield: boolean; shield_fail_open: boolean; shield_timeout: number
}
export interface PluginReport {
  plugin_version?: string; wordpress?: string; woocommerce?: string | null; php?: string; site_url?: string; currency?: string | null
  hpos?: boolean; checkout?: 'classic' | 'blocks' | 'other' | 'missing' | 'unknown'; permalinks?: 'pretty' | 'plain'; https?: boolean
  wp_cron?: boolean; action_scheduler?: boolean
  /** Plugin 1.5.2+: the advance follows Fullfilio and needs an online payment method to take it. */
  advance?: { follows_fullfilio?: boolean; own_rules?: boolean; online_gateways?: string[] }
  outbox?: { pending: number; sending: number; failed: number; sent: number; oldest_pending: string | null }
  webhooks?: Array<{ id?: number; topic?: string; status?: string; failures?: number; error?: string }>
  state?: { last_ok_at?: string; last_error?: string; last_error_at?: string; last_heartbeat_at?: string }
  log?: Array<{ at: string; level: string; message: string; context: Record<string, unknown> }>
}
export interface PluginEvent { id: number; event_id: string | null; type: string; status: 'OK' | 'DUPLICATE' | 'FAILED' | 'REJECTED'; detail: Record<string, unknown>; created_at: string }
export interface PluginOverview {
  channel: { id: string; name: string; shop_domain: string; status: ChannelStatus; last_sync_at: string | null; last_error: string | null
    webhooks: Array<{ id: string | number; topic: string }>; last_test: { checks: ChannelCheck[]; at: string } | null }
  plugin: (PluginReport & { last_seen_at?: string }) | null
  pair: { ok: boolean; at: string; detail: string | null } | null
  online: boolean
  config: PluginConfig
  events: PluginEvent[]
  counts: { events_24h: number; failed_24h: number; leads_7d: number; leads_recovered_7d: number; orders_7d: number }
}

export async function pluginOverview(channelId: string): Promise<PluginOverview> {
  const { data, error } = await supabase.rpc('channel_plugin_overview', { p_channel_id: channelId })
  if (error) throw error
  return fromJson<PluginOverview>(data)
}

export async function listChannels(): Promise<SalesChannel[]> {
  const { data, error } = await supabase.rpc('sales_channels_list')
  if (error) throw error
  return fromJson<SalesChannel[]>(data)
}

export async function listChannelImports(p: { channel_id?: string; status?: string; limit?: number; offset?: number }) {
  const { data, error } = await supabase.rpc('channel_imports_list', { p: asJson(p) })
  if (error) throw error
  return fromJson<{ total: number; items: ChannelImport[] }>(data)
}

/** "Don't import" an order that needs fixing, or put it back under Need fixing (undo). */
export async function dismissImport(importId: string, undo = false) {
  const { error } = await supabase.rpc('channel_import_dismiss' as never, { p_import_id: importId, p_undo: undo } as never)
  if (error) throw error
}

export async function saveChannelSettings(id: string, p: { name?: string; import_orders?: boolean }) {
  const { error } = await supabase.rpc('sales_channel_settings_save', { p_id: id, p: asJson(p) })
  if (error) throw error
}

const call = <T>(body: Record<string, unknown>) => invokeFunction<T>('channels', body)

/** Dev Dashboard app installed on the store: client credentials, no redirect. */
export const shopifyClientConnect = (input: { shop: string; client_id: string; client_secret?: string }) =>
  call<SetupResult>({ action: 'shopify_client', ...input })
export const shopifyConnect = (input: { shop: string; client_id: string; client_secret?: string; return_to: string; scopes?: string[] }) =>
  call<{ url: string; redirect_uri: string; channel_id: string }>({ action: 'shopify_connect', ...input })
export const shopifyToken = (input: { shop: string; access_token: string; api_secret: string }) =>
  call<SetupResult>({ action: 'shopify_token', ...input })
export const wooConnect = (input: { url: string; return_to: string }) =>
  call<{ url: string; channel_id: string }>({ action: 'woo_connect', ...input })
export const wooKeys = (input: { url: string; consumer_key: string; consumer_secret: string }) =>
  call<SetupResult>({ action: 'woo_keys', ...input })
export const testChannel = (id: string) => call<SetupResult>({ action: 'test', channel_id: id })
export const fixWebhooks = (id: string) => call<SetupResult>({ action: 'webhooks', channel_id: id })
export const disconnectChannel = (id: string) => call<{ ok: boolean }>({ action: 'disconnect', channel_id: id })
export const syncChannel = (id: string, days = 7) =>
  call<{ ok: boolean; channels: Array<{ found: number; imported: number; duplicate: number; failed: number; skipped: number }> }>({ action: 'sync', channel_id: id, days })
export const pluginPair = (id: string) => call<{ check: ChannelCheck }>({ action: 'plugin_pair', channel_id: id })
export const pluginStatus = (id: string) =>
  call<{ reachable: boolean; installed?: boolean; connected?: boolean; ms: number; report?: PluginReport; error?: string }>({ action: 'plugin_status', channel_id: id })
export const pluginCode = (id: string) => call<{ code: string }>({ action: 'plugin_code', channel_id: id })
export const savePluginConfig = (id: string, config: Partial<PluginConfig>) =>
  call<{ config: PluginConfig; delivered: boolean; detail: string }>({ action: 'plugin_config', channel_id: id, config })
export const retryImport = (importId: string, overrides: { phone?: string; name?: string; address?: string; district?: string }) =>
  call<{ status: string; order_id?: string; order_number?: string; error?: string }>({ action: 'retry_import', import_id: importId, overrides })

/**
 * Where Shopify sends staff back after approving the app (the app's allowed
 * redirect URL). It is on this admin's own domain because Shopify requires the
 * same host as the App URL; the domain forwards it to the channels function.
 */
export const shopifyRedirectUri = () => `${window.location.origin}/oauth/shopify/callback`
/** The App URL to enter in Shopify's Dev Dashboard. */
export const shopifyAppUrl = () => `${window.location.origin}/admin/channels`

export async function setStoreMode(mode: StoreMode, redirectUrl: string | null): Promise<{ mode: StoreMode; redirect_url: string | null }> {
  const { data, error } = await supabase.rpc('admin_set_store_mode', { p_mode: mode, p_redirect_url: redirectUrl ?? undefined })
  if (error) throw error
  return fromJson(data)
}

// --- Shopify sync (fulfilment + stock) ---------------------------------------------------
export type SyncStatus = 'NEW' | 'OK' | 'PENDING' | 'MISMATCH' | 'FAILED' | 'UNTRACKED'
export interface SyncItem {
  variant_id: string; external_variant_id: string; inventory_item_id: string | null; sku: string | null; product: string; variant: string
  shopify_title: string | null; on_hand: number; reserved: number; available: number; shopify: number | null; last_pushed: number | null
  status: SyncStatus; error: string | null; synced_at: string | null; track_inventory: boolean; difference: number | null
}
export interface SyncOverview {
  channel: { id: string; name: string; status: string; platform: ChannelPlatform; locations: Array<{ id: string; name: string; active: boolean }>; catalog_imported_at: string | null
    first_sync_at: string | null; catalog_items: number; shop_domain?: string; last_error?: string | null
    scopes: string[]; settings: { inventory_sync: boolean; location_id: string | null; external_changes: 'FLAG' | 'SAAS_WINS' | 'TWO_WAY'; fulfill_on_ship: boolean; notify_customer: boolean
      fulfill_without_tracking: boolean; auto_import_products: boolean; mark_delivered: boolean
      cancel_on_shopify: boolean; cancel_email?: boolean; mark_paid_on_delivery: boolean; status_tags: boolean; courier_events: boolean; update_products: boolean; status_sync?: boolean
      import_tag?: boolean
      /** Shopify: items sent back from a partly delivered order are recorded on Shopify once received here. */
      partial_returns?: boolean
      /** A price or compare-at price changed here is set on the store (on unless switched off). */
      price_sync?: boolean } }
  items: SyncItem[]
  unmapped: Array<{ external_variant_id: string; sku: string | null; title: string; status: string | null; available: number | null
    reason: 'NO_SKU' | 'DUPLICATE_SKU_SHOPIFY' | 'DUPLICATE_SKU_HERE' | 'NO_MATCH' }>
  jobs: { pending: number; processing: number; failed: number; completed: number; completed_today: number }
  recent_jobs: Array<{ id: string; kind: 'FULFILL' | 'INVENTORY' | 'PRICE'; status: string; attempts: number; last_error: string | null; updated_at: string; ref_id: string; label: string | null
    sku?: string | null; result?: Record<string, unknown> | null; payload?: Record<string, unknown> | null }>
  fulfillments: Array<{ order_id: string; order_number: string; status: string; source: string; courier: string | null; tracking_number: string | null
    tracking_url: string | null; notification_status: string | null; last_error: string | null; created_at: string; fulfilled_at: string | null
    delivered_status: DeliveredStatus | null; delivered_at: string | null; delivered_error: string | null
    cancel_status?: string | null; paid_status?: string | null; status_tag?: string | null; store_status?: string | null }>
}
export type DeliveredStatus = 'PENDING' | 'MARKED' | 'FAILED' | 'SKIPPED'

/** First sync plan (apply = false) or result: products to create, SKUs linked, stock taken from the store once. */
export interface FirstSyncPlan {
  applied: boolean; store: string; location_id: string; products: number; create: number; link: number; already_linked: number; untracked: number
  stock_changes: Array<{ variant_id: string; sku: string; title: string; ours: number; store: number; change: number }>
  items: Array<{ product_id: string; external_variant_id: string; action: 'CREATE' | 'LINK'; title: string; sku: string; price: number | null; cost: number | null; stock: number | null }>
}
export async function firstSync(channelId: string, locationId: string, autoImport: boolean, apply: boolean): Promise<FirstSyncPlan> {
  const { data, error } = await supabase.rpc('channel_first_sync', { p_channel_id: channelId, p_location_id: locationId, p_auto_import: autoImport, p_apply: apply })
  if (error) throw error
  return fromJson(data)
}

export async function syncOverview(channelId: string): Promise<SyncOverview> {
  const { data, error } = await supabase.rpc('channel_inventory_overview', { p_channel_id: channelId })
  if (error) throw error
  return fromJson(data)
}
export async function saveSyncSettings(channelId: string, p: Partial<SyncOverview['channel']['settings']>) {
  const { error } = await supabase.rpc('channel_sync_settings_save', { p_channel_id: channelId, p: asJson(p) })
  if (error) throw error
}
export async function linkVariant(channelId: string, externalVariantId: string, variantId: string | null) {
  const { error } = await supabase.rpc('channel_variant_link', { p_channel_id: channelId, p_external_variant_id: externalVariantId, p_variant_id: variantId as unknown as string })
  if (error) throw error
}
export interface ReconcilePlan { applied: boolean; plan: Array<{ variant_id: string; sku: string | null; action: 'PUSH' | 'ADOPT'; from: number | null; to: number; on_hand_change?: number }> }
export async function reconcileStock(channelId: string, items: Array<{ variant_id: string; action: 'PUSH' | 'ADOPT' }>, apply: boolean): Promise<ReconcilePlan> {
  const { data, error } = await supabase.rpc('channel_inventory_reconcile', { p_channel_id: channelId, p_items: asJson(items), p_apply: apply })
  if (error) throw error
  return fromJson(data)
}
export async function retrySyncJob(jobId: string) {
  const { error } = await supabase.rpc('channel_job_retry', { p_job_id: jobId })
  if (error) throw error
}
export const importCatalog = (id: string) => call<{ items: number; linked: number; mapped: number; imported?: number }>({ action: 'import_catalog', channel_id: id })
/** Connect again with the saved app keys (e.g. after the app was reinstalled in Shopify). */
export const reconnectChannel = (id: string) => call<SetupResult>({ action: 'reconnect', channel_id: id })
/** Runs due sync jobs now (they also run every minute on their own). */
export const runSyncJobs = () => call<{ processed: number; results: Array<{ kind: string; outcome: string; error?: string }> }>({ action: 'process_jobs' })

export interface OrderChannelInfo {
  channel: { id: string; name: string; platform: ChannelPlatform; shop_domain: string; fulfill_on_ship: boolean; notify_customer: boolean; mark_delivered?: boolean }
  external_order_id: string; external_order_number: string | null
  fulfillments: Array<{ id: string; source: 'APP' | 'SHOPIFY'; status: string; fulfillment_id: string | null; courier: string | null; tracking_number: string | null
    tracking_url: string | null; shopify_status: string | null; notification_status: 'REQUESTED' | 'NO_EMAIL' | 'DISABLED' | null; notification_note: string | null
    attempts: number; last_error: string | null; fulfilled_at: string | null; synced_at: string | null; created_at: string
    delivered_status?: DeliveredStatus | null; delivered_at?: string | null; delivered_error?: string | null }>
  merged_into?: string | null
  sync?: { cancel_status: string | null; cancel_error: string | null; cancel_requested_at: string | null; cancel_confirmed_at: string | null; restocked_in_store: boolean | null
    paid_status: string | null; paid_error: string | null; paid_at: string | null; status_tag: string | null; tag_error: string | null
    events: Record<string, string>; event_error: string | null; updated_at: string
    /** WooCommerce: the status last set on the store order, and items put back in its stock (per line, cumulative). */
    store_status?: string | null; store_status_error?: string | null; store_status_at?: string | null
    store_restock?: Array<{ external_variant_id: string | null; sku: string | null; name: string | null; quantity: number }> | null
    /** Shopify: what was recorded there as sent back from a partly delivered order (per Shopify variant: [good, damaged]). */
    store_returned?: Record<string, [number, number]> | null; returned_at?: string | null; return_error?: string | null } | null
  job: { status: string; attempts: number; next_attempt_at: string; last_error: string | null } | null
}
export async function retryOrderSync(orderId: string) {
  const { error } = await supabase.rpc('channel_order_sync_retry', { p_order_id: orderId })
  if (error) throw error
  await runSyncJobs().catch(() => undefined)
}
export async function orderChannelInfo(orderId: string): Promise<OrderChannelInfo | null> {
  const { data, error } = await supabase.rpc('order_channel_info', { p_order_id: orderId })
  if (error) throw error
  return (data ?? null) as unknown as OrderChannelInfo | null
}
export async function retryChannelFulfillment(orderId: string) {
  const { error } = await supabase.rpc('channel_fulfillment_retry', { p_order_id: orderId })
  if (error) throw error
  await runSyncJobs().catch(() => undefined)
}

// --- importing a store's products into this catalog ----------------------------------------

export interface StoreProduct {
  product_id: string; title: string; status: string | null; image_url: string | null; variants: number; linked: number
  price: number | null; cost: number | null; vendor: string | null; stock: number | null; skus: string[] | null
}
export async function storeProducts(channelId: string, search?: string): Promise<StoreProduct[]> {
  const { data, error } = await supabase.rpc('channel_catalog_products', { p_channel_id: channelId, p_search: (search?.trim() || null) as unknown as string })
  if (error) throw error
  return fromJson(data)
}
export interface CatalogSummary {
  read_at: string | null
  store_products: number; store_variants: number; by_status: Record<string, number>
  imported_products: number; imported_variants: number; products_here: number
  missing: Array<{ product_id: string; title: string; status: string; variants: number; imported: number; reason: 'FIRST_SYNC' | 'TRASH' | 'AUTO_IMPORT_OFF' | 'NEXT_REFRESH' }>
}
/** The store's product and variant totals next to what is imported here, with the reason for anything missing. */
export async function catalogSummary(channelId: string): Promise<CatalogSummary> {
  const { data, error } = await supabase.rpc('channel_catalog_summary', { p_channel_id: channelId })
  if (error) throw error
  return fromJson(data)
}
export interface AdoptPlan {
  applied: boolean; created: number; linked: number
  plan: Array<{ product_id: string; external_variant_id: string; action: 'CREATE' | 'LINK' | 'ALREADY_LINKED'; title: string; sku: string | null; price?: number | null; stock?: number | null }>
}
/** Preview (apply = false) or import store products here; with stock records the store's quantity as opening stock. */
export async function adoptStoreProducts(channelId: string, productIds: string[], withStock: boolean, apply: boolean): Promise<AdoptPlan> {
  const { data, error } = await supabase.rpc('channel_catalog_adopt', { p_channel_id: channelId, p_product_ids: productIds, p_with_stock: withStock, p_apply: apply })
  if (error) throw error
  return fromJson(data)
}

/** Staff click only: mark the order paid, or cancel it, on Shopify (never automatic). */
export const shopifyOrderAction = (orderId: string, op: 'mark_paid' | 'cancel', note?: string) =>
  call<{ ok: boolean; financial_status?: string; job_id?: string }>({ action: 'order_action', order_id: orderId, op, ...(note ? { note } : {}) })

// --- ad tracking for the merchant's own store (pixels + server events) --------------------------

export type PurchaseOn = 'placed' | 'confirmed' | 'delivered'
export type AdPlatform = 'meta' | 'tiktok' | 'google'
export interface AdTrackingConfig {
  enabled: boolean
  purchase_on: PurchaseOn
  browser_events: boolean
  server_events: boolean
  advanced_matching: boolean
  skip_duplicates: boolean
  exclude_low_rr: boolean
  meta: { pixel_id: string; test_code: string }
  tiktok: { pixel_id: string; test_code: string }
  google: { ga4_id: string; ads_id: string; ads_label: string }
}
export type AdTokenKey = 'meta_token' | 'tiktok_token' | 'ga4_secret'
export interface AdSendResult { ok: boolean; error?: string; skipped?: string }
export interface AdQueueRow {
  id: string; event: 'Purchase'; event_id: string; status: 'PENDING' | 'DONE' | 'PARTIAL' | 'FAILED' | 'SKIPPED'; attempts: number
  results: Partial<Record<AdPlatform, AdSendResult>> | null; last_error: string | null; created_at: string; done_at: string | null
  orders: { order_number: string; total_amount: number } | null
}
export interface AdTrackingStatus {
  config: AdTrackingConfig
  /** Which tokens are saved, masked (••••1234); never the token itself. */
  tokens: { meta: string | null; tiktok: string | null; ga4: string | null }
  recent: AdQueueRow[]
}

export const adTrackingGet = () => call<AdTrackingStatus>({ action: 'ad_tracking_get' })
export const adTrackingSave = (config: AdTrackingConfig, tokens: Partial<Record<AdTokenKey, string>>, clear: AdTokenKey[] = []) =>
  call<AdTrackingStatus>({ action: 'ad_tracking_save', config, tokens, clear })
export const adTrackingTest = (platform: AdPlatform) => call<{ ok: boolean; message: string; hint?: boolean }>({ action: 'ad_tracking_test', platform })
