// Super Admin actions that need Supabase Auth's admin API (creating logins).
// Everything else in the panel calls database functions directly; those check
// platform permissions themselves. Here the caller's permission is checked
// first (as the signed-in employee), so no login is created for a request
// that would be refused.
//   invite_employee  {email, full_name, role_id, title?, merchant_scope?, merchant_ids?, password?}
//   create_merchant  {merchant: {...}, owner: {email, full_name, password?}}
//   set_owner        {merchant_id, email, full_name, password?}
// And the platform's own service accounts (credentials go to platform
// credentials in Vault; the panel only ever sees a masked hint):
//   bd_courier_connect / bd_courier_test / bd_courier_disconnect   (BD Courier Integration)
//   sms_connect / sms_disconnect / sms_balance / sms_send_test     (SMS Management)
//   gateway_connect / gateway_disconnect                           (payments merchants make to the platform)
//   billing_recheck / billing_reconcile                             (ask the gateway again about one payment, or every payment in a period)
//   billing_refund / billing_refund_check                           (send a refund through the gateway, or ask what became of one)
//   meta_app_status / meta_app_save / meta_app_clear               (the Meta app stores use for "Continue with Facebook" in Messaging)
//   ad_account_test / ad_account_save / ad_account_disconnect / ad_account_sync
//                                                                   (Fullfilio's own Meta ad accounts: daily spend into Income & Expenses)
//   ad_spend_cron                                                   (pg_cron only, no sign-in: the same sync for every active account)
//   pbx_trunk_secret / pbx_turn_secret / pbx_gateway_token          (PBX Setup: the shared VoiceDrive gateway)
//   health                                                          (System Health: this runtime, its database and auth access, settings present)
//   backups                                                         (Data Management: the project's backups from the Supabase Management API)
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { isCronRequest } from '../_shared/cron.ts'
import { env, runtimeVersion } from '../_shared/env.ts'
import { clerkEnabled, ensureClerkAccount } from '../_shared/clerk.ts'
import { clientIp, handle, HttpError, json, rateLimit, readJson } from '../_shared/http.ts'
import { COURIER_HISTORY_SERVICES, CourierHistoryProvider } from '../_shared/fraud/courier-history.ts'
import {
  COURIER_PANEL_LABELS, COURIER_PANEL_LOGIN_FIELD, COURIER_PANEL_PROVIDERS, type CourierPanelCreds,
  completeLogin, type CourierPanelProviderId, mergePanelLogin, type PanelLogin, panelAccounts, testPanelLogin,
} from '../_shared/fraud/courier-panel.ts'
import {
  courierHistoryConfig, platformCourierHistorySecret, platformPanelCreds,
  PLATFORM_BD_COURIER_SECRET, PLATFORM_COURIER_PANEL_SECRET,
} from '../_shared/fraud/service.ts'
import { META_INBOX_APP_KEY, type MetaInboxApp } from '../_shared/inbox/oauth.ts'
import { checkAnthropicKey } from '../_shared/ai/anthropic.ts'
import { AI_PROVIDERS as AI_PROVIDER_IDS, type AiProvider, checkGeminiKey } from '../_shared/ai/gemini.ts'
import { checkBaseUrl, checkChatKey, checkOpenAiKey, type KeyCheck } from '../_shared/ai/openai.ts'
import { byCost, costTier, KNOWN_MODELS, listModels } from '../_shared/ai/model-catalog.ts'
import { PROVIDERS as AI_PROVIDERS, rowKey, type SavedProvider, savedProviders } from '../_shared/ai/providers.ts'
import { practiceChat } from '../_shared/ai/provider-check.ts'
import { EMAIL_SERVICE_SECRET, sendEmailService } from '../_shared/notifications/senders.ts'
import { isEmail } from '../_shared/notifications/smtp.ts'
import { normalizeAccountId } from '../_shared/meta/graph.ts'
import {
  checkAdAccount, type PlatformAdAccount, platformAdSecretKey, platformAdSecrets, spendWindow, syncPlatformAdAccounts, syncPlatformAdSpend, tokenHint,
} from '../_shared/platform-ads.ts'
import { redactGatewayAnswer } from '../_shared/payments/redact.ts'
import type { RefundResult } from '../_shared/payments/types.ts'
import {
  billingCallbackBase, confirmBillingPayment, logBillingCheck, PLATFORM_GATEWAYS, platformGateway, platformGatewaySecret,
} from '../_shared/platform-billing.ts'
import { parse, phoneSchema } from '../_shared/schemas.ts'
import { appBase } from '../_shared/storefront.ts'
import {
  cleanSmsCredentials, SMS_PROVIDER_CODES, smsCredentialHint, SmsError, smsProviderFromCredentials,
} from '../_shared/sms/providers.ts'
import { connectedSmsProvider, smsSecretKey } from '../_shared/sms/registry.ts'
import { adminClient, optionalUser, rpc, userClient } from '../_shared/supabase.ts'
import { randomPassword, sha256Hex } from '../_shared/voicedrive.ts'

const person = {
  email: z.email().max(160).transform((e) => e.toLowerCase()),
  full_name: z.string().trim().min(2).max(100),
  password: z.string().min(10).max(72).optional(),
}

/** The identifier to show masked next to a connected panel, e.g. ra•••@shop.com or 017•••78. */
function panelHint(provider: CourierPanelProviderId, login: PanelLogin): string {
  const field = COURIER_PANEL_LOGIN_FIELD[provider]
  const value = String((field === 'email' ? login.email : field === 'phone' ? login.phone : login.user) ?? '')
  // An account with only Steadfast's API keys: the key's last four characters.
  if (!value && login.api_key) return `API key …${String(login.api_key).slice(-4)}`
  if (field === 'email') {
    const [u, domain] = value.split('@')
    return domain ? `${u.slice(0, 2)}•••@${domain}` : `${value.slice(0, 2)}•••`
  }
  return value.length > 5 ? `${value.slice(0, 3)}•••${value.slice(-2)}` : '•••'
}

const MAX_PANEL_ACCOUNTS = 10

/** The saved logins for every courier, as lists with an id each (older single logins get one). */
async function panelLogins(admin: SupabaseClient): Promise<Record<CourierPanelProviderId, PanelLogin[]>> {
  const creds = (await platformPanelCreds(admin) as CourierPanelCreds | null) ?? {}
  return Object.fromEntries(COURIER_PANEL_PROVIDERS.map((p) => [p, panelAccounts(creds, p).map((l, i) => ({ ...l, id: l.id ?? `acct${i + 1}` }))])) as Record<CourierPanelProviderId, PanelLogin[]>
}

/** Per-courier accounts with masked hints and last-test status for the Super Admin screen (no secrets). */
async function courierPanelStatus(admin: SupabaseClient) {
  const logins = await panelLogins(admin)
  const { data } = await admin.from('platform_settings').select('value').eq('key', 'courier_panel').maybeSingle()
  const status = ((data?.value as { providers?: Record<string, { accounts?: Record<string, Record<string, unknown>> }> } | null)?.providers) ?? {}
  return COURIER_PANEL_PROVIDERS.map((p) => ({
    provider: p,
    label: COURIER_PANEL_LABELS[p],
    login_field: COURIER_PANEL_LOGIN_FIELD[p],
    accounts: logins[p].map((l) => {
      const s = status[p]?.accounts?.[l.id!] ?? {}
      return {
        id: l.id!,
        hint: (s.hint as string | undefined) ?? panelHint(p, l),
        connected_at: (s.connected_at as string | undefined) ?? null,
        last_test_at: (s.last_test_at as string | undefined) ?? null,
        last_test_ok: (s.last_test_ok as boolean | undefined) ?? null,
        last_error: (s.last_error as string | undefined) ?? null,
      }
    }),
  }))
}

/** Saves the courier logins back to Vault (or clears the secret when none are left). */
async function storePanelLogins(admin: SupabaseClient, logins: Record<CourierPanelProviderId, PanelLogin[]>, actor: string) {
  const value = Object.fromEntries(Object.entries(logins).filter(([, list]) => list.length))
  const count = Object.values(value).reduce((n, list) => n + list.length, 0)
  if (count) {
    await rpc(admin, 'platform_secret_store', { p_key: PLATFORM_COURIER_PANEL_SECRET, p_value: value, p_hint: `${count} courier sign-in account${count === 1 ? '' : 's'}`, p_actor: actor })
  } else {
    await rpc(admin, 'platform_secret_clear', { p_key: PLATFORM_COURIER_PANEL_SECRET, p_actor: actor })
  }
}

const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v)
const adCredentials = {
  id: z.uuid().optional(),
  app_id: z.preprocess(blankToUndefined, z.string().trim().regex(/^[0-9]{5,32}$/, 'The App ID is a number from App settings → Basic').optional()),
  app_secret: z.preprocess(blankToUndefined, z.string().trim().regex(/^[A-Za-z0-9]{16,64}$/, 'The App Secret is a 32-character code from App settings → Basic').optional()),
  access_token: z.preprocess(blankToUndefined, z.string().trim().min(20).max(1000).regex(/^[A-Za-z0-9_|.-]+$/, 'That does not look like a Meta access token').optional()),
  ad_account_id: z.string().trim().regex(/^(act_)?[0-9]{3,32}$/, 'Enter the ad account ID (the number, without act_)').transform(normalizeAccountId),
}

/** The AI assistant's providers: each keeps its own key in Vault, is checked with the provider before it is saved,
 *  and answers in Super Admin's order (the next one steps in when one fails). */
const keyHint = (key: string) => `${key.slice(0, 4)}…${key.slice(-4)}`
/** One real check of a provider's key, model and (custom) address. `corrected`: the model saved instead of a mistyped one. */
function checkAiProvider(id: AiProvider, apiKey: string, model: string, baseUrl: string | null): Promise<KeyCheck> {
  switch (id) {
    case 'GEMINI': return checkGeminiKey(apiKey, model)
    case 'OPENAI': return checkOpenAiKey(apiKey, model)
    case 'ANTHROPIC': return checkAnthropicKey(apiKey, model)
    default: return checkChatKey(id, apiKey, model, baseUrl ?? undefined)
  }
}
/** Whether each provider has a key saved, and its first and last four characters (never the key). */
async function aiKeys(admin: SupabaseClient): Promise<Record<AiProvider, { has_key: boolean; hint: string | null }>> {
  const out = {} as Record<AiProvider, { has_key: boolean; hint: string | null }>
  await Promise.all(AI_PROVIDER_IDS.map(async (id) => {
    const key = (await rpc<{ api_key?: string } | null>(admin, 'platform_secret_get', { p_key: AI_PROVIDERS[id].secret }))?.api_key
    out[id] = { has_key: !!key, hint: key ? keyHint(key) : null }
  }))
  return out
}
/** Every provider in Super Admin's order: the saved list first, then the ones never set up (not used). */
const allProviders = (saved: SavedProvider[]): SavedProvider[] =>
  [...saved, ...AI_PROVIDER_IDS.filter((id) => !saved.some((p) => p.id === id)).map((id) => ({ id, model: null, base_url: null, on: false }))]
const aiModelName = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]{1,120}$/, 'Use the model name as the provider writes it, like gemini-3.5-flash-lite, claude-opus-5-5 or llama-3.3-70b-versatile')
const aiProviderId = z.enum(['GEMINI', 'OPENAI', 'ANTHROPIC', 'GROQ', 'OPENROUTER', 'CUSTOM'])

const schema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('invite_employee'),
    ...person,
    role_id: z.uuid(),
    title: z.string().trim().max(80).optional(),
    merchant_scope: z.enum(['ALL', 'ASSIGNED']).default('ALL'),
    merchant_ids: z.array(z.uuid()).max(500).default([]),
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal('create_merchant'),
    merchant: z.object({
      name: z.string().trim().min(2).max(120),
      slug: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,40}$/).optional(),
      phone: z.string().trim().max(30).optional(),
      business_type: z.string().trim().max(60).optional(),
      website: z.string().trim().max(200).optional(),
      address: z.string().trim().max(300).optional(),
      notes: z.string().trim().max(2000).optional(),
      is_demo: z.boolean().default(false),
      account_manager_id: z.uuid().optional(),
      plan_code: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,30}$/).optional(),
    }),
    owner: z.object(person),
  }),
  z.object({ action: z.literal('set_owner'), merchant_id: z.uuid(), ...person }),
  z.object({
    action: z.literal('bd_courier_connect'),
    service: z.enum(['bdcourier', 'llcg']).default('bdcourier'),
    api_key: z.string().trim().min(6, 'Enter the API key').max(200).regex(/^\S+$/, 'The API key has no spaces — copy it again'),
    base_url: z.union([z.url({ protocol: /^https$/, error: 'Use an https:// address' }), z.literal('')]).optional(),
    test_phone: phoneSchema,
  }),
  z.object({ action: z.literal('bd_courier_test'), test_phone: phoneSchema }),
  z.object({ action: z.literal('bd_courier_disconnect') }),
  z.object({ action: z.literal('meta_app_status') }),
  z.object({
    action: z.literal('meta_app_save'),
    app_id: z.string().trim().regex(/^[0-9]{5,30}$/, 'The App ID is the number at the top of the Meta app dashboard'),
    app_secret: z.string().trim().regex(/^[A-Za-z0-9]{16,64}$/, 'The App Secret is the 32-character code in App settings → Basic').optional(),
    login_config_id: z.string().trim().regex(/^[0-9]{5,30}$/, 'Use the Configuration ID from Facebook Login for Business'),
    whatsapp_config_id: z.union([z.string().trim().regex(/^[0-9]{5,30}$/, 'Use the Embedded Signup Configuration ID'), z.literal('')]).optional(),
    business_config_id: z.union([z.string().trim().regex(/^[0-9]{5,30}$/, 'Use the Configuration ID of the business (system-user) login'), z.literal('')]).optional(),
    new_verify_token: z.boolean().optional(),
  }),
  z.object({ action: z.literal('meta_app_clear') }),
  z.object({ action: z.literal('email_service_status') }),
  z.object({
    action: z.literal('email_service_save'),
    enabled: z.boolean(),
    from_email: z.string().trim().toLowerCase().max(200).refine(isEmail, 'Enter the sender address, like orders@mail.fullfilio.com'),
    from_name: z.string().trim().max(80).regex(/^[^<>"\r\n]*$/, 'No < > or quotes in the name'),
    daily_limit: z.number().int().min(0).max(100_000),
    // Empty: keep the saved key.
    api_key: z.string().trim().regex(/^re_[A-Za-z0-9_]{8,200}$/, 'A Resend API key starts with re_').optional(),
    send_test: z.boolean().optional(),
  }),
  z.object({ action: z.literal('email_service_clear') }),
  z.object({ action: z.literal('ai_service_status') }),
  z.object({
    action: z.literal('ai_service_save'),
    enabled: z.boolean(),
    // The providers in the order they answer, each switched on or off (7 Dec 2026; keys are saved one by one with
    // ai_provider_save). An older screen sends one provider, its model and its key instead.
    // Since 18 Dec 2026 one row per model (a provider can be in the list more than once); an older screen sends no model.
    providers: z.array(z.object({ id: aiProviderId, model: z.union([aiModelName, z.null()]).optional(), on: z.boolean() })).max(24).optional(),
    provider: z.enum(['GEMINI', 'OPENAI']).optional(),
    model: aiModelName.optional(),
    // Instagram needs no approval switch (7 Dec 2026): an older screen's instagram_approved is accepted and ignored.
    instagram_approved: z.boolean().optional(),
    // Empty: keep the saved key (each provider keeps its own).
    api_key: z.string().trim().regex(/^[A-Za-z0-9._-]{20,300}$/, 'Paste the API key as the provider shows it').optional(),
  }),
  // The models a provider's key may use, from lower to higher cost (Super Admin picks from them).
  z.object({ action: z.literal('ai_models_list'), provider: aiProviderId }),
  // One more model in the list (checked with the provider and a practice chat first).
  z.object({ action: z.literal('ai_model_add'), provider: aiProviderId, model: aiModelName }),
  z.object({
    action: z.literal('ai_provider_save'),
    provider: aiProviderId,
    // Empty: keep the saved key.
    api_key: z.string().trim().regex(/^[\x21-\x7e]{8,400}$/, 'Paste the API key as the provider shows it (no spaces)').optional(),
    // Empty: the provider's own default model.
    model: z.union([aiModelName, z.literal('')]).optional(),
    // CUSTOM only: the https address of the OpenAI-style API.
    base_url: z.string().trim().max(300).optional(),
    on: z.boolean().optional(),
  }),
  z.object({ action: z.literal('ai_service_clear'), provider: aiProviderId.optional() }),
  z.object({
    action: z.literal('courier_panel_connect'),
    provider: z.enum(COURIER_PANEL_PROVIDERS),
    // Given: replace that account's login. Missing: add a new account.
    account_id: z.string().regex(/^[a-z0-9]{4,32}$/).optional(),
    // A field left empty keeps what the account had (Change), so the API keys can be added without the password.
    login: z.object({
      email: z.string().trim().max(160).optional(),
      phone: z.string().trim().max(20).optional(),
      user: z.string().trim().max(160).optional(),
      password: z.string().max(200).optional(),
      // Steadfast only: its merchant API's keys (the sign-in page now asks for a browser check no server can pass).
      api_key: z.string().trim().max(200).regex(/^[A-Za-z0-9_-]*$/, 'That does not look like a Steadfast API key').optional(),
      secret_key: z.string().trim().max(200).regex(/^[A-Za-z0-9_-]*$/, 'That does not look like a Steadfast secret key').optional(),
    }),
    test_phone: phoneSchema,
  }),
  z.object({ action: z.literal('courier_panel_test'), provider: z.enum(COURIER_PANEL_PROVIDERS), account_id: z.string().regex(/^[a-z0-9]{4,32}$/), test_phone: phoneSchema }),
  z.object({ action: z.literal('courier_panel_disconnect'), provider: z.enum(COURIER_PANEL_PROVIDERS), account_id: z.string().regex(/^[a-z0-9]{4,32}$/) }),
  z.object({ action: z.literal('courier_panel_status') }),
  z.object({
    action: z.literal('sms_connect'),
    provider: z.enum(SMS_PROVIDER_CODES),
    credentials: z.record(z.string().regex(/^[a-z_]+$/), z.string().trim().max(1000)),
    sender_id: z.string().trim().max(20).regex(/^[A-Za-z0-9 ._+-]*$/, 'Use letters, digits, spaces, dots or dashes').optional(),
  }),
  z.object({ action: z.literal('sms_disconnect') }),
  z.object({ action: z.literal('sms_balance') }),
  z.object({ action: z.literal('sms_send_test'), to: z.string().trim().min(10).max(20), message: z.string().trim().min(1).max(500) }),
  z.object({
    action: z.literal('gateway_connect'),
    provider: z.enum(PLATFORM_GATEWAYS),
    sandbox: z.boolean().default(true),
    credentials: z.object({
      app_key: z.string().trim().min(1).max(200).optional(),
      app_secret: z.string().trim().min(1).max(200).optional(),
      username: z.string().trim().min(1).max(200).optional(),
      password: z.string().trim().min(1).max(200).optional(),
      merchant_id: z.string().trim().min(1).max(80).optional(),
      token: z.string().trim().min(1).max(200).optional(),
      base_url: z.union([z.url({ protocol: /^https?$/ }), z.literal('')]).optional(),
      store_id: z.string().trim().min(1).max(80).optional(),
      store_password: z.string().trim().min(1).max(200).optional(),
    }),
  }),
  z.object({ action: z.literal('gateway_disconnect'), provider: z.enum(PLATFORM_GATEWAYS) }),
  z.object({ action: z.literal('billing_recheck'), payment_id: z.uuid() }),
  z.object({ action: z.literal('billing_reconcile'), from: z.iso.date(), to: z.iso.date() }),
  z.object({
    action: z.literal('billing_refund'),
    payment_id: z.uuid(),
    amount: z.number().positive().max(10_000_000),
    reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(500),
    // Already returned another way (the gateway's own panel, bank): record it, do not send it.
    manual: z.boolean().default(false),
    reverse_credits: z.boolean().default(true),
  }),
  z.object({ action: z.literal('billing_refund_check'), refund_id: z.uuid() }),
  z.object({
    action: z.literal('pbx_trunk_secret'),
    merchant_id: z.uuid(),
    // Empty clears the saved password.
    password: z.string().max(200).regex(/^\S*$/, 'The trunk password has no spaces'),
  }),
  z.object({ action: z.literal('pbx_turn_secret'), secret: z.string().min(16, 'Use at least 16 characters').max(200) }),
  z.object({ action: z.literal('pbx_gateway_token') }),
  z.object({ action: z.literal('health') }),
  z.object({ action: z.literal('backups') }),
  z.object({ action: z.literal('ad_account_test'), ...adCredentials }),
  z.object({
    action: z.literal('ad_account_save'),
    ...adCredentials,
    name: z.string().trim().min(2, 'Give the account a name').max(80),
    usd_rate: z.number().positive('The rate must be more than 0').max(100000),
    is_active: z.boolean().default(true),
  }),
  z.object({ action: z.literal('ad_account_disconnect'), id: z.uuid() }),
  z.object({
    action: z.literal('ad_account_sync'), id: z.uuid().optional(), days: z.number().int().min(1).max(90).default(3),
    since: z.iso.date().optional(), until: z.iso.date().optional(),
  }),
])

// VoiceDrive gateway secrets are the platform's: one gateway serves every merchant.
const PBX_GATEWAY_KEY = 'voicedrive.gateway'
const PBX_TURN_KEY = 'voicedrive.turn'
const pbxTrunkKey = (businessId: string) => `voicedrive.trunk.${businessId.replace(/-/g, '')}`

const GATEWAY_FIELDS: Record<(typeof PLATFORM_GATEWAYS)[number], string[]> = {
  bkash: ['app_key', 'app_secret', 'username', 'password'],
  paystation: ['merchant_id', 'password'],
  sslcommerz: ['store_id', 'store_password'],
}
const GATEWAY_LABEL: Record<(typeof PLATFORM_GATEWAYS)[number], string> = { bkash: 'bKash', paystation: 'PayStation', sslcommerz: 'SSLCommerz' }

/** Finds the login for this email, or creates it (invitation e-mail, or a password the employee hands over). */
async function ensureLogin(admin: SupabaseClient, who: { email: string; full_name: string; password?: string }, redirectTo: string) {
  const clerk = await clerkEnabled()
  const existing = await rpc<string | null>(admin, 'find_auth_user_id', { p_email: who.email })
  let id = existing
  if (!id) {
    // With Clerk, Clerk does the e-mailing: no Supabase invite.
    const result = who.password || clerk
      ? await admin.auth.admin.createUser({ email: who.email, password: who.password, email_confirm: true, user_metadata: { full_name: who.full_name } })
      : await admin.auth.admin.inviteUserByEmail(who.email, { data: { full_name: who.full_name }, redirectTo })
    if (result.error || !result.data.user) throw new HttpError(422, result.error?.message ?? 'Could not create the login', 'AUTH_ERROR')
    id = result.data.user.id
  }
  // A password is set only on a login made just now; an existing login keeps its own.
  await ensureClerkAccount(admin, { userId: id, email: who.email, password: existing ? undefined : who.password, fullName: who.full_name })
  // invited: Supabase e-mailed an invitation (without Clerk, and no password given).
  return { id, created: !existing, invited: !existing && !clerk && !who.password }
}

/** Runs one check and times it; a failure is reported, never thrown. */
async function timed(name: string, fn: () => Promise<string>) {
  const started = performance.now()
  try {
    const detail = await fn()
    return { name, ok: true, ms: Math.round(performance.now() - started), detail }
  } catch (error) {
    return { name, ok: false, ms: Math.round(performance.now() - started), detail: error instanceof Error ? error.message : String(error) }
  }
}

// Settings the edge functions read; only whether each is set is reported, never its value.
// CRON_SECRET is optional: scheduled calls are also accepted with the service key or the
// database's own 'cron_secret' (Vault), which is what the database scheduler sends (_shared/cron.ts).
const REQUIRED_SETTINGS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const
const OPTIONAL_SETTINGS = ['PLATFORM_URL', 'CRON_SECRET', 'STOREFRONT_URL', 'SENTRY_DSN'] as const

interface GatewayPayment {
  payment_id: string; merchant_id: string; provider: string; reference: string; session: string | null
  status: string; amount: number; txn: string | null; method?: string; age_minutes: number
}
interface RefundInfo { refund_id: string; status: string; amount: number; provider: string; session: string; txn: string; reference: string; merchant_id: string }

const SETTLED = ['SUCCEEDED', 'REFUND_PENDING', 'REFUNDED']

/**
 * Asks the gateway about one payment and brings ours in line when the gateway
 * is the one that knows better: a payment it completed is applied (once); one
 * it never completed is closed. A payment we count as paid that the gateway
 * does not is never undone here — it is flagged for a person.
 */
async function recheckPayment(p: GatewayPayment) {
  const gateway = await platformGateway(p.provider as (typeof PLATFORM_GATEWAYS)[number], { allowDisabled: true })
  if (!gateway.reconcile || !p.session) return { reference: p.reference, before: p.status, gateway: 'unsupported', result: 'skipped' }
  const verified = await gateway.reconcile(p.session, p.reference, p.age_minutes)
  if (!verified) {
    await logBillingCheck(p.merchant_id, p.provider, p.reference, 'RECHECK', 'pending')
    return { reference: p.reference, before: p.status, gateway: 'in progress', result: 'waiting' }
  }
  const gatewayState = verified.success ? 'completed' : (verified.eventType.split('.').pop() ?? 'not completed')
  if (SETTLED.includes(p.status)) {
    const agrees = verified.success && verified.providerTransactionId === p.txn && Number(verified.amount) === Number(p.amount)
    if (!agrees) {
      const note = verified.success
        ? `The gateway reports transaction ${verified.providerTransactionId} for ${verified.amount}; we recorded ${p.txn} for ${p.amount}`
        : `We count this payment as paid but the gateway reports "${gatewayState}"`
      await rpc(adminClient(p.merchant_id), 'billing_payment_flag', {
        p_payment: p.payment_id, p_source: 'RECHECK', p_note: note, p_gateway_status: gatewayState,
        p_detail: { raw: redactGatewayAnswer(verified.raw) },
      })
      return { reference: p.reference, before: p.status, gateway: gatewayState, result: 'flagged' }
    }
    await logBillingCheck(p.merchant_id, p.provider, p.reference, 'RECHECK', 'matches')
    return { reference: p.reference, before: p.status, gateway: gatewayState, result: 'matches' }
  }
  const result = await confirmBillingPayment(p.merchant_id, p.provider, p.reference, verified, 'RECHECK')
  return { reference: p.reference, before: p.status, gateway: gatewayState, result: result.status }
}

/** Records the gateway's answer to a refund; leaves it open while the gateway is still working on it. */
async function finishRefund(info: RefundInfo, answer: RefundResult | null, error?: string) {
  if (answer && !answer.success && answer.pending) return { status: 'processing', refund_id: info.refund_id }
  if (!answer) return { status: 'processing', refund_id: info.refund_id, message: error ?? 'The gateway did not answer; check the refund again in a few minutes' }
  return rpc(adminClient(), 'billing_refund_finish', {
    p_refund: info.refund_id, p_success: answer.success, p_provider_refund_id: answer.refundTransactionId,
    p_error: answer.success ? null : (answer.reason ?? 'The gateway refused the refund'), p_payload: { raw: redactGatewayAnswer(answer.raw) },
  })
}

const maskPhone = (to: string) => (to.length > 7 ? `${to.slice(0, -7)}••••${to.slice(-3)}` : to)

async function require(client: SupabaseClient, module: string, action: string, merchant: string | null = null) {
  if (!(await rpc<boolean>(client, 'platform_can', { p_module: module, p_action: action, p_merchant: merchant }))) {
    await client.rpc('platform_report_denied', { p_action: `${module}.${action}`, p_detail: {} })
    throw new HttpError(403, `${module} ${action} is not allowed for your role`, 'PERMISSION_DENIED')
  }
}

/**
 * Platform-wide settings and secrets (Meta app, AI, e-mail, SMS, courier history, payment gateways, Cloud Calling's
 * gateway): only a Super Admin or an employee whose access covers every store may change them (#11, #47).
 */
async function requireGlobal(client: SupabaseClient, admin: SupabaseClient, userId: string, module: string, action: string) {
  await require(client, module, action)
  const { data } = await admin.from('platform_staff').select('merchant_scope, is_active, platform_roles(is_super)')
    .eq('user_id', userId).maybeSingle()
  const role = (data as { platform_roles?: { is_super?: boolean } | null } | null)?.platform_roles
  if (!data?.is_active || !(role?.is_super || data.merchant_scope === 'ALL')) {
    await client.rpc('platform_report_denied', { p_action: `${module}.${action}.global`, p_detail: {} })
    throw new HttpError(403, 'Only a Super Admin or an employee with access to every store can change this platform-wide setting', 'PERMISSION_DENIED')
  }
}

export default (
  handle(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED')
    const body = await readJson(req) as { action?: string; days?: number } | null
    if (body?.action === 'ad_spend_cron') {
      // The schedule: Fullfilio's ad spend, with nobody signed in.
      if (!(await isCronRequest(req, adminClient()))) throw new HttpError(403, 'Only the scheduler may run this', 'PERMISSION_DENIED')
      const days = Number.isInteger(body.days) && body.days! >= 1 && body.days! <= 30 ? body.days! : 3
      const accounts = await syncPlatformAdAccounts(adminClient(), { days })
      return json(req, { ok: accounts.every((r) => r.ok), accounts })
    }
    const user = await optionalUser(req)
    if (!user) throw new HttpError(401, 'Please sign in', 'UNAUTHENTICATED')
    rateLimit(`platform-admin:${user.id}:${clientIp(req)}`, 30)
    const input = parse(schema, body)
    // Acts as the employee: the database checks their platform permissions.
    const client = userClient(req)
    const admin = adminClient()
    // Invite/reset links carry one-time tokens, so the base must come from
    // APP_URL/PLATFORM_URL (or an allow-listed Origin), never the raw request
    // Origin — a forged Origin could otherwise capture an employee's tokens.
    const redirectTo = `${appBase(req)}/admin/reset-password`

    switch (input.action) {
      case 'invite_employee': {
        await require(client, 'employees', 'create')
        const login = await ensureLogin(admin, input, redirectTo)
        try {
          const saved = await rpc(client, 'platform_staff_save', {
            p: { user_id: login.id, full_name: input.full_name, role_id: input.role_id, title: input.title ?? null,
              merchant_scope: input.merchant_scope, merchant_ids: input.merchant_ids, reason: input.reason ?? null },
          })
          return json(req, { employee: saved, invited: login.invited }, 201)
        } catch (error) {
          // A login made only for this refused request is removed again.
          if (login.created) await admin.auth.admin.deleteUser(login.id)
          throw error
        }
      }
      case 'create_merchant': {
        await require(client, 'merchants', 'create')
        const created = await rpc<{ id: string }>(client, 'platform_merchant_create', { p: { ...input.merchant, owner_email: input.owner.email } })
        const login = await ensureLogin(admin, input.owner, redirectTo)
        try {
          await rpc(client, 'platform_merchant_set_owner', { p_merchant: created.id, p_user: login.id, p_full_name: input.owner.full_name })
        } catch (error) {
          if (login.created) await admin.auth.admin.deleteUser(login.id)
          // The merchant stays (in onboarding) so the owner can be added again from its page.
          throw error
        }
        return json(req, { merchant_id: created.id, owner_invited: login.invited }, 201)
      }
      case 'set_owner': {
        await require(client, 'merchants', 'manage')
        const login = await ensureLogin(admin, input, redirectTo)
        try {
          await rpc(client, 'platform_merchant_set_owner', { p_merchant: input.merchant_id, p_user: login.id, p_full_name: input.full_name })
        } catch (error) {
          if (login.created) await admin.auth.admin.deleteUser(login.id)
          throw error
        }
        return json(req, { ok: true, owner_invited: login.invited })
      }

      // ------------------------------------------------- BD Courier (platform account)
      case 'bd_courier_connect': {
        await requireGlobal(client, admin, user.id, 'bd_courier', 'manage')
        const secret = { service: input.service, api_key: input.api_key, ...(input.base_url ? { base_url: input.base_url } : {}) }
        const config = courierHistoryConfig(secret, 15_000)!
        let result
        try {
          // A real lookup proves the key before it is saved. Not charged to any merchant.
          result = await new CourierHistoryProvider(config).lookup(input.test_phone)
        } catch (error) {
          throw new HttpError(422, `BD Courier refused the key: ${(error as Error).message}`, 'CONNECTION_FAILED')
        }
        const hint = `${COURIER_HISTORY_SERVICES[input.service].label} ••••${input.api_key.slice(-4)}`
        await rpc(admin, 'platform_secret_store', { p_key: PLATFORM_BD_COURIER_SECRET, p_value: secret, p_hint: hint, p_actor: user.id })
        const settings = await rpc(admin, 'platform_bd_courier_set_connection', { p_service: input.service, p_hint: hint, p_actor: user.id, p_test_ok: true, p_error: null })
        return json(req, { ok: true, hint, settings, result })
      }
      case 'bd_courier_test': {
        await require(client, 'bd_courier', 'edit')
        const config = courierHistoryConfig(await platformCourierHistorySecret(admin), 15_000)
        if (!config) throw new HttpError(422, 'Connect the BD Courier account first', 'NOT_CONNECTED')
        try {
          const result = await new CourierHistoryProvider(config).lookup(input.test_phone)
          await rpc(admin, 'platform_bd_courier_set_connection', { p_service: null, p_hint: null, p_actor: user.id, p_test_ok: true, p_error: null })
          await rpc(admin, 'platform_record_action', { p_actor: user.id, p_action: 'bd_courier.tested', p_entity_type: 'platform_credential', p_entity_id: 'bd_courier', p_result: 'SUCCESS', p_metadata: {} })
          return json(req, { ok: true, result })
        } catch (error) {
          const message = (error as Error).message
          await rpc(admin, 'platform_bd_courier_set_connection', { p_service: null, p_hint: null, p_actor: user.id, p_test_ok: false, p_error: message })
          await rpc(admin, 'platform_record_action', { p_actor: user.id, p_action: 'bd_courier.tested', p_entity_type: 'platform_credential', p_entity_id: 'bd_courier', p_result: 'FAILED', p_metadata: { error: message } })
          throw new HttpError(422, `The lookup failed: ${message}`, 'LOOKUP_FAILED')
        }
      }
      case 'bd_courier_disconnect': {
        await requireGlobal(client, admin, user.id, 'bd_courier', 'manage')
        await rpc(admin, 'platform_secret_clear', { p_key: PLATFORM_BD_COURIER_SECRET, p_actor: user.id })
        const settings = await rpc(admin, 'platform_bd_courier_set_connection', { p_service: null, p_hint: null, p_actor: user.id, p_test_ok: null, p_error: null })
        return json(req, { ok: true, settings })
      }

      // ------------------------------------- Meta app for Messaging (one app, every store)
      case 'meta_app_status': {
        await require(client, 'integrations', 'view')
        const app = await rpc<MetaInboxApp | null>(admin, 'platform_secret_get', { p_key: META_INBOX_APP_KEY }) ?? {}
        const canManage = await rpc<boolean>(client, 'platform_can', { p_module: 'integrations', p_action: 'manage', p_merchant: null })
        const base = appBase(req)
        return json(req, {
          app_id: app.app_id ?? null, login_config_id: app.login_config_id ?? null, business_config_id: app.business_config_id ?? null,
          whatsapp_config_id: app.whatsapp_config_id ?? null,
          has_secret: !!app.app_secret, verify_token: canManage ? app.verify_token ?? null : null,
          webhook_url: `${base}/functions/v1/inbox`, redirect_uri: `${base}/admin/inbox/meta-callback`, can_manage: canManage,
        })
      }
      case 'meta_app_save': {
        await requireGlobal(client, admin, user.id, 'integrations', 'manage')
        const prev = await rpc<MetaInboxApp | null>(admin, 'platform_secret_get', { p_key: META_INBOX_APP_KEY }) ?? {}
        const next: MetaInboxApp = {
          app_id: input.app_id, app_secret: input.app_secret ?? (prev.app_id === input.app_id ? prev.app_secret : undefined),
          login_config_id: input.login_config_id, business_config_id: input.business_config_id || undefined,
          whatsapp_config_id: input.whatsapp_config_id || undefined,
          verify_token: input.new_verify_token || !prev.verify_token ? randomPassword(32).replace(/[^A-Za-z0-9]/g, '') : prev.verify_token,
        }
        if (!next.app_secret) throw new HttpError(422, 'Paste the App Secret', 'VALIDATION')
        // The App ID and Secret must belong together: ask Meta for the app with its own app token.
        const check = await fetch(`https://graph.facebook.com/v23.0/${next.app_id}?fields=id,name`, {
          headers: { Authorization: `Bearer ${next.app_id}|${next.app_secret}` }, signal: AbortSignal.timeout(15_000),
        })
          .then((r) => r.json() as Promise<{ id?: string; name?: string; error?: { message?: string } }>)
          .catch((e): { id?: string; name?: string; error?: { message?: string } } => ({ error: { message: (e as Error).message } }))
        if (!check.id) throw new HttpError(422, `Meta did not accept this App ID and App Secret: ${check.error?.message ?? 'unknown error'}`, 'CONNECTION_FAILED')
        await rpc(admin, 'platform_secret_store', { p_key: META_INBOX_APP_KEY, p_value: next, p_hint: `${check.name ?? 'Meta app'} · ${next.app_id}`, p_actor: user.id })
        return json(req, { ok: true, name: check.name ?? null, verify_token: next.verify_token })
      }
      case 'meta_app_clear': {
        await requireGlobal(client, admin, user.id, 'integrations', 'manage')
        await rpc(admin, 'platform_secret_clear', { p_key: META_INBOX_APP_KEY, p_actor: user.id })
        return json(req, { ok: true })
      }

      // ------------------------------------- Fullfilio email service (Resend, for stores without their own mailbox)
      case 'email_service_status': {
        await require(client, 'integrations', 'view')
        const { data: row } = await admin.from('platform_settings').select('value').eq('key', 'email_service').maybeSingle()
        const key = await rpc<{ api_key?: string } | null>(admin, 'platform_secret_get', { p_key: EMAIL_SERVICE_SECRET })
        const canManage = await rpc<boolean>(client, 'platform_can', { p_module: 'integrations', p_action: 'manage', p_merchant: null })
        const v = (row?.value ?? {}) as Record<string, unknown>
        return json(req, {
          enabled: !!v.enabled, from_email: v.from_email ?? '', from_name: v.from_name ?? '', daily_limit: v.daily_limit ?? 300,
          has_key: !!key?.api_key, key_hint: key?.api_key ? `re_…${key.api_key.slice(-4)}` : null, can_manage: canManage,
        })
      }
      case 'email_service_save': {
        await requireGlobal(client, admin, user.id, 'integrations', 'manage')
        const prev = await rpc<{ api_key?: string } | null>(admin, 'platform_secret_get', { p_key: EMAIL_SERVICE_SECRET })
        const apiKey = input.api_key || prev?.api_key
        if (!apiKey) throw new HttpError(422, 'Paste the Resend API key', 'VALIDATION')
        if (input.send_test || input.api_key) {
          // The key and the sender domain must work: one email to the person saving it.
          if (!user.email) throw new HttpError(422, 'Your sign-in has no email address to send the test to', 'VALIDATION')
          await sendEmailService(apiKey, {
            from: { name: input.from_name || 'Fullfilio', email: input.from_email }, to: user.email, replyTo: null,
            subject: 'Fullfilio email service works', text: 'Stores can now send their customer emails through Fullfilio.',
            html: '<p>Stores can now send their customer emails through Fullfilio.</p>',
          }).catch((e) => { throw new HttpError(422, (e as Error).message, 'CONNECTION_FAILED') })
        }
        if (input.api_key) {
          await rpc(admin, 'platform_secret_store', { p_key: EMAIL_SERVICE_SECRET, p_value: { api_key: input.api_key }, p_hint: `re_…${input.api_key.slice(-4)}`, p_actor: user.id })
        }
        await rpc(client, 'platform_setting_save', {
          p_key: 'email_service', p_reason: 'Email service',
          p_value: { enabled: input.enabled, from_email: input.from_email, from_name: input.from_name, daily_limit: input.daily_limit },
        })
        return json(req, { ok: true, tested: !!(input.send_test || input.api_key) })
      }
      case 'email_service_clear': {
        await requireGlobal(client, admin, user.id, 'integrations', 'manage')
        await rpc(admin, 'platform_secret_clear', { p_key: EMAIL_SERVICE_SECRET, p_actor: user.id })
        const { data: row } = await admin.from('platform_settings').select('value').eq('key', 'email_service').maybeSingle()
        await rpc(client, 'platform_setting_save', { p_key: 'email_service', p_reason: 'Email service key removed', p_value: { ...(row?.value ?? {}), enabled: false } })
        return json(req, { ok: true })
      }

      // ------------------------------------- The AI assistant's models: Gemini (6 Dec 2026), OpenAI (7 Dec 2026),
      // and since 7 Dec 2026 Claude, Groq, OpenRouter and a custom OpenAI-style address, several at once: one key per
      // provider for every store; the first in the list with its key answers, the next ones step in when it fails.
      case 'ai_service_status': {
        await require(client, 'integrations', 'view')
        const { data: row } = await admin.from('platform_settings').select('value').eq('key', 'ai_assistant').maybeSingle()
        const keys = await aiKeys(admin)
        const canManage = await rpc<boolean>(client, 'platform_can', { p_module: 'integrations', p_action: 'manage', p_merchant: null })
        const v = (row?.value ?? {}) as Record<string, unknown>
        let position = 0
        const providers = allProviders(savedProviders(v)).map((p) => {
          const answers = p.on && keys[p.id].has_key && !!(p.model ?? AI_PROVIDERS[p.id].model) && (p.id !== 'CUSTOM' || !!p.base_url)
          return {
            id: p.id, name: AI_PROVIDERS[p.id].name, model: p.model ?? AI_PROVIDERS[p.id].model, default_model: AI_PROVIDERS[p.id].model,
            base_url: p.base_url, on: p.on, has_key: keys[p.id].has_key, key_hint: keys[p.id].hint, voice: AI_PROVIDERS[p.id].voice,
            position: answers ? ++position : null,
            // One row per model: its name in the list, where it sits in cost, and whether it is a model row (not only the
            // provider's place for its key).
            key: rowKey(p.id, p.model), tier: costTier(p.model ?? AI_PROVIDERS[p.id].model), listed: p.on || !!p.model || keys[p.id].has_key,
          }
        })
        const head = providers.find((p) => p.position === 1)
        // The first that answers; before any key is saved, the first in the list (the older screens read these).
        const first = head ?? providers[0]
        return json(req, {
          enabled: !!v.enabled, provider: first.id, model: first.model, has_key: !!head, key_hint: head?.key_hint ?? null,
          keys, providers, can_manage: canManage,
        })
      }
      case 'ai_service_save': {
        await requireGlobal(client, admin, user.id, 'integrations', 'manage')
        const { data: row } = await admin.from('platform_settings').select('value').eq('key', 'ai_assistant').maybeSingle()
        const before = (row?.value ?? {}) as Record<string, unknown>
        const saved = allProviders(savedProviders(before))
        if (input.providers) {
          // The order and the switches; each provider keeps its model and address.
          // Each row is a model already in the list (a new one comes in through ai_model_add, which checks it); a model
          // left out is taken out of the list. Each provider keeps one place for its key.
          const list: SavedProvider[] = []
          for (const p of input.providers) {
            const was = p.model === undefined ? saved.find((x) => x.id === p.id) : saved.find((x) => x.id === p.id && rowKey(x.id, x.model) === rowKey(p.id, p.model ?? null))
            if (!was) throw new HttpError(422, `${p.model ?? AI_PROVIDERS[p.id].name} is not in the list: add it with "Add a model" first`, 'VALIDATION')
            if (!list.includes(was)) list.push(was)
            list[list.indexOf(was)] = { ...was, on: p.on }
          }
          // An older screen sends one row per provider: the rows it did not send stay, switched off.
          if (input.providers.every((p) => p.model === undefined)) for (const p of saved) if (!list.some((x) => x.id === p.id && x.model === p.model)) list.push({ ...p, on: false })
          for (const id of AI_PROVIDER_IDS) {
            if (!list.some((x) => x.id === id)) list.push({ id, model: null, base_url: saved.find((x) => x.id === id && x.base_url)?.base_url ?? null, on: false })
          }
          const keys = await aiKeys(admin)
          if (input.enabled && !list.some((p) => p.on && keys[p.id].has_key)) {
            throw new HttpError(422, 'Save the key of at least one provider you use first', 'VALIDATION')
          }
          await rpc(client, 'platform_setting_save', {
            p_key: 'ai_assistant', p_reason: 'AI assistant: providers and their order',
            p_value: { ...before, enabled: input.enabled, providers: list, provider: undefined, model: undefined },
          })
          return json(req, { ok: true, tested: false })
        }
        // An older screen: one provider (Gemini or OpenAI), its model and maybe its key; it goes to the top of the list.
        const provider: AiProvider = input.provider ?? 'GEMINI'
        const p = AI_PROVIDERS[provider]
        const model = input.model ?? p.model
        if (input.api_key && (!p.key.test(input.api_key) || (provider === 'GEMINI' && input.api_key.startsWith('sk-')))) {
          throw new HttpError(422, provider === 'OPENAI' ? 'An OpenAI API key starts with sk-' : input.api_key.startsWith('sk-') ? 'This is an OpenAI key: choose OpenAI' : 'Paste the Gemini API key (it starts with AIza)', 'VALIDATION')
        }
        const prev = await rpc<{ api_key?: string } | null>(admin, 'platform_secret_get', { p_key: p.secret })
        const apiKey = input.api_key || prev?.api_key
        if (input.enabled && !apiKey) throw new HttpError(422, `Paste the ${p.name} API key first`, 'VALIDATION')
        const was = saved.find((x) => x.id === provider)!
        const test = !!(input.api_key || (was.model ?? p.model) !== model || saved[0].id !== provider)
        if (apiKey && test) {
          const check = await checkAiProvider(provider, apiKey, model, null)
          if (!check.ok) throw new HttpError(422, check.error, 'CONNECTION_FAILED')
        }
        if (input.api_key) {
          await rpc(admin, 'platform_secret_store', { p_key: p.secret, p_value: { api_key: input.api_key }, p_hint: keyHint(input.api_key), p_actor: user.id })
        }
        const list = [{ ...was, model, on: true }, ...saved.filter((x) => x.id !== provider)]
        await rpc(client, 'platform_setting_save', {
          p_key: 'ai_assistant', p_reason: 'AI assistant',
          p_value: { ...before, enabled: input.enabled, providers: list, provider: undefined, model: undefined },
        })
        return json(req, { ok: true, tested: !!apiKey && test })
      }
      case 'ai_provider_save': {
        // One provider's key, model and (custom) address: checked with the provider before anything is saved.
        await requireGlobal(client, admin, user.id, 'integrations', 'manage')
        const id = input.provider
        const info = AI_PROVIDERS[id]
        const { data: row } = await admin.from('platform_settings').select('value').eq('key', 'ai_assistant').maybeSingle()
        const before = (row?.value ?? {}) as Record<string, unknown>
        const saved = allProviders(savedProviders(before))
        const was = saved.find((x) => x.id === id)!
        if (input.api_key && !info.key.test(input.api_key)) {
          throw new HttpError(422, info.keyHint ? `A ${info.name} API key starts with ${info.keyHint}` : `Paste the ${info.name} API key as it is shown (no spaces)`, 'VALIDATION')
        }
        const model = input.model === undefined ? was.model : input.model || null
        let baseUrl = was.base_url
        if (id === 'CUSTOM' && input.base_url !== undefined) {
          const c = checkBaseUrl(input.base_url)
          if (!c.ok) throw new HttpError(422, c.error, 'VALIDATION')
          baseUrl = c.url
        }
        if (id === 'CUSTOM' && !baseUrl) throw new HttpError(422, 'Type the address of the API, like https://api.example.com/v1', 'VALIDATION')
        if (id === 'CUSTOM' && !model) throw new HttpError(422, 'Type the model name your address uses', 'VALIDATION')
        // A new Custom address never gets the saved key: it could be a server that collects it (#73).
        if (id === 'CUSTOM' && baseUrl !== was.base_url && !input.api_key) {
          throw new HttpError(422, 'Paste the API key again for the new address', 'VALIDATION')
        }
        const prev = await rpc<{ api_key?: string } | null>(admin, 'platform_secret_get', { p_key: info.secret })
        const apiKey = input.api_key || prev?.api_key
        if (!apiKey) throw new HttpError(422, `Paste the ${info.name} API key first`, 'VALIDATION')
        const useModel = model ?? info.model
        const test = !!(input.api_key || (was.model ?? info.model) !== useModel || was.base_url !== baseUrl)
        // A model name typed with a slip ("ilama-…" for "llama-…"): the provider's own name for it is saved instead.
        let savedModel = model
        let correctedFrom: string | null = null
        if (test) {
          const check = await checkAiProvider(id, apiKey, useModel, baseUrl)
          if (!check.ok) throw new HttpError(422, check.error, 'CONNECTION_FAILED')
          if (check.corrected && check.corrected !== useModel) {
            savedModel = check.corrected
            correctedFrom = useModel
          }
        }
        // A practice chat before this model answers customers: it must read a chat the team started and send the right
        // colour's photo. A model that cannot is saved but not switched on (the ones answering now stay as they are);
        // one already in use keeps its old model. "Use" switches it on anyway, as the owner's own choice.
        let held: string | null = null
        if (test && input.on !== false) {
          const practice = await practiceChat({ provider: id, apiKey, model: savedModel ?? info.model, baseUrl: baseUrl ?? undefined })
          if (!practice.ok) {
            if (was.on && !input.api_key) throw new HttpError(422, `${practice.error} ${info.name} keeps the model it had.`, 'PRACTICE_FAILED')
            held = practice.error
          }
        }
        if (input.api_key) {
          await rpc(admin, 'platform_secret_store', { p_key: info.secret, p_value: { api_key: input.api_key }, p_hint: keyHint(input.api_key), p_actor: user.id })
        }
        // A new key switches the provider on; one switched on for the first time joins the list after those in use.
        const updated: SavedProvider = { ...was, model: savedModel, base_url: id === 'CUSTOM' ? baseUrl : null, on: held ? false : input.on ?? (was.on || !!input.api_key) }
        // Only this provider's first row changes (its other models stay as they are); a custom address is the provider's.
        const same = (x: SavedProvider) => (id === 'CUSTOM' && x.id === 'CUSTOM' ? { ...x, base_url: baseUrl } : x)
        const rest = saved.filter((x) => x !== was).map(same)
        const list = was.on ? saved.map((x) => (x === was ? updated : same(x))) : [...rest.filter((x) => x.on), updated, ...rest.filter((x) => !x.on)]
        await rpc(client, 'platform_setting_save', {
          p_key: 'ai_assistant', p_reason: `AI assistant: ${info.name}`,
          p_value: { ...before, providers: list, provider: undefined, model: undefined },
        })
        return json(req, { ok: true, tested: test, model: savedModel ?? info.model, ...(correctedFrom ? { corrected_from: correctedFrom } : {}),
          ...(held ? { held: `${held} It is saved but not switched on; the models answering now stay as they are. Try another model name, or press Use to switch it on anyway.` } : {}) })
      }
      case 'ai_models_list': {
        await require(client, 'integrations', 'view')
        const id = input.provider
        const { data: row } = await admin.from('platform_settings').select('value').eq('key', 'ai_assistant').maybeSingle()
        const baseUrl = savedProviders(row?.value).find((x) => x.id === id && x.base_url)?.base_url ?? null
        const apiKey = (await rpc<{ api_key?: string } | null>(admin, 'platform_secret_get', { p_key: AI_PROVIDERS[id].secret }))?.api_key
        const ids = apiKey && (id !== 'CUSTOM' || baseUrl) ? await listModels(id, apiKey, baseUrl) : null
        return json(req, { models: byCost(ids && ids.length ? ids : KNOWN_MODELS[id]), from: ids && ids.length ? 'PROVIDER' : 'KNOWN' })
      }
      case 'ai_model_add': {
        // Another model in the list: the provider's saved key, the model checked with the provider (a slip in its name is
        // put right), then the practice chat. One that fails the practice chat is added but not switched on.
        await requireGlobal(client, admin, user.id, 'integrations', 'manage')
        const id = input.provider
        const info = AI_PROVIDERS[id]
        const { data: row } = await admin.from('platform_settings').select('value').eq('key', 'ai_assistant').maybeSingle()
        const before = (row?.value ?? {}) as Record<string, unknown>
        const saved = allProviders(savedProviders(before))
        const apiKey = (await rpc<{ api_key?: string } | null>(admin, 'platform_secret_get', { p_key: info.secret }))?.api_key
        if (!apiKey) throw new HttpError(422, `Save the ${info.name} key first`, 'VALIDATION')
        const baseUrl = saved.find((x) => x.id === id && x.base_url)?.base_url ?? null
        if (id === 'CUSTOM' && !baseUrl) throw new HttpError(422, 'Save the address of the API first', 'VALIDATION')
        const check = await checkAiProvider(id, apiKey, input.model, baseUrl)
        if (!check.ok) throw new HttpError(422, check.error, 'CONNECTION_FAILED')
        const model = check.corrected ?? input.model
        if (saved.some((x) => x.id === id && rowKey(x.id, x.model) === rowKey(id, model) && (x.model || x.on))) {
          throw new HttpError(422, `${model} is already in the list`, 'VALIDATION')
        }
        const practice = await practiceChat({ provider: id, apiKey, model, baseUrl: baseUrl ?? undefined })
        const added: SavedProvider = { id, model, base_url: id === 'CUSTOM' ? baseUrl : null, on: practice.ok }
        // The provider's empty place (no model, not used) gives way to the model; the new model answers after those in use.
        const kept = saved.filter((x) => !(x.id === id && !x.model && !x.on))
        const lastOn = kept.map((x) => x.on).lastIndexOf(true)
        const list = [...kept.slice(0, lastOn + 1), added, ...kept.slice(lastOn + 1)]
        await rpc(client, 'platform_setting_save', {
          p_key: 'ai_assistant', p_reason: `AI assistant: ${info.name} ${model} added`,
          p_value: { ...before, providers: list, provider: undefined, model: undefined },
        })
        return json(req, { ok: true, model, ...(check.corrected && check.corrected !== input.model ? { corrected_from: input.model } : {}),
          ...(practice.ok ? {} : { held: `${practice.error} It is in the list but not switched on; press Use to switch it on anyway.` }) })
      }
      case 'ai_service_clear': {
        await requireGlobal(client, admin, user.id, 'integrations', 'manage')
        const { data: row } = await admin.from('platform_settings').select('value').eq('key', 'ai_assistant').maybeSingle()
        const v = (row?.value ?? {}) as Record<string, unknown>
        const saved = savedProviders(v)
        const provider: AiProvider = input.provider ?? saved[0]?.id ?? 'GEMINI'
        await rpc(admin, 'platform_secret_clear', { p_key: AI_PROVIDERS[provider].secret, p_actor: user.id })
        // The next provider in the list answers; with no key left at all, the assistant stops in every store.
        const keys = await aiKeys(admin)
        if (!saved.some((p) => p.on && p.id !== provider && keys[p.id].has_key)) {
          await rpc(client, 'platform_setting_save', { p_key: 'ai_assistant', p_reason: `${AI_PROVIDERS[provider].name} key removed`, p_value: { ...v, enabled: false } })
        }
        return json(req, { ok: true })
      }

      // ------------------------------------- Courier sign-in accounts (platform, under BD Courier)
      case 'courier_panel_status': {
        await require(client, 'bd_courier', 'view')
        return json(req, { providers: await courierPanelStatus(admin) })
      }
      case 'courier_panel_connect': {
        await requireGlobal(client, admin, user.id, 'bd_courier', 'manage')
        const logins = await panelLogins(admin)
        const list = logins[input.provider]
        const index = input.account_id ? list.findIndex((l) => l.id === input.account_id) : -1
        if (input.account_id && index < 0) throw new HttpError(404, 'That account was removed — add it again', 'NOT_FOUND')
        if (!input.account_id && list.length >= MAX_PANEL_ACCOUNTS) {
          throw new HttpError(422, `Up to ${MAX_PANEL_ACCOUNTS} ${COURIER_PANEL_LABELS[input.provider]} accounts`, 'LIMIT_REACHED')
        }
        // Change: what was left empty keeps the saved value. API keys only for Steadfast.
        const login = mergePanelLogin(input.provider, index >= 0 ? list[index] : null, input.login, input.account_id ?? crypto.randomUUID().replace(/-/g, '').slice(0, 12))
        if (!completeLogin(login)) {
          throw new HttpError(422, input.provider === 'steadfast'
            ? 'Enter the email and password, or the API key and secret key'
            : 'Enter the login and the password', 'VALIDATION_ERROR')
        }
        // Sign in (and read the fraud page) to prove the login before saving it.
        const tested = await testPanelLogin(input.provider, login, input.test_phone)
        // Steadfast's API answering with its limit (HTTP 429) recognised the keys, and the limit passes by itself:
        // the keys are saved, with the limit shown as the last test. Any other failure saves nothing.
        const keptAtLimit = !tested.ok && !!tested.limited && input.provider === 'steadfast'
        if (!tested.ok && !keptAtLimit) throw new HttpError(422, tested.message, 'CONNECTION_FAILED')
        if (index >= 0) list[index] = login
        else list.push(login)
        await storePanelLogins(admin, logins, user.id)
        await rpc(admin, 'platform_courier_panel_set', {
          p_provider: input.provider, p_account: login.id, p_hint: panelHint(input.provider, login), p_actor: user.id, p_connected: true,
          p_test_ok: tested.ok, p_error: tested.ok ? null : tested.message,
        })
        const message = keptAtLimit
          ? `Saved. Steadfast recognised the keys but takes no more checks for now — ${tested.message.replace(/^Steadfast: /, '')}. Press Test again later.`
          : tested.message
        return json(req, { ok: true, limited: keptAtLimit, message, providers: await courierPanelStatus(admin) })
      }
      case 'courier_panel_test': {
        await require(client, 'bd_courier', 'edit')
        const login = (await panelLogins(admin))[input.provider].find((l) => l.id === input.account_id)
        if (!login) throw new HttpError(404, 'That account is not connected', 'NOT_CONNECTED')
        const tested = await testPanelLogin(input.provider, login, input.test_phone)
        await rpc(admin, 'platform_courier_panel_set', {
          p_provider: input.provider, p_account: input.account_id, p_hint: null, p_actor: user.id, p_connected: null, p_test_ok: tested.ok, p_error: tested.ok ? null : tested.message,
        })
        if (!tested.ok) throw new HttpError(422, tested.message, 'LOOKUP_FAILED')
        return json(req, { ok: true, message: tested.message, providers: await courierPanelStatus(admin) })
      }
      case 'courier_panel_disconnect': {
        await requireGlobal(client, admin, user.id, 'bd_courier', 'manage')
        const logins = await panelLogins(admin)
        logins[input.provider] = logins[input.provider].filter((l) => l.id !== input.account_id)
        await storePanelLogins(admin, logins, user.id)
        await rpc(admin, 'platform_courier_panel_set', {
          p_provider: input.provider, p_account: input.account_id, p_hint: null, p_actor: user.id, p_connected: false, p_test_ok: null, p_error: null,
        })
        return json(req, { ok: true, providers: await courierPanelStatus(admin) })
      }

      // ------------------------------------------------- SMS (platform account)
      case 'sms_connect': {
        await requireGlobal(client, admin, user.id, 'sms', 'manage')
        const creds = cleanSmsCredentials(input.provider, input.credentials)
        let balance: number | null = null
        try {
          const provider = smsProviderFromCredentials(input.provider, creds)
          if (input.provider === 'bulksmsbd' && !input.sender_id) throw new SmsError('BulkSMSBD needs a sender ID', true)
          balance = await provider.balance()
        } catch (error) {
          throw new HttpError(422, `Could not connect: ${(error as Error).message}`, 'CONNECTION_FAILED')
        }
        const { data: before } = await admin.rpc('sms_dispatch_config')
        const previous = (before as { provider?: string | null } | null)?.provider
        const hint = smsCredentialHint(input.provider, creds)
        await rpc(admin, 'platform_secret_store', { p_key: smsSecretKey(input.provider), p_value: creds, p_hint: hint, p_actor: user.id })
        if (previous && previous !== input.provider && (SMS_PROVIDER_CODES as readonly string[]).includes(previous)) {
          await rpc(admin, 'platform_secret_clear', { p_key: smsSecretKey(previous as (typeof SMS_PROVIDER_CODES)[number]), p_actor: user.id })
        }
        const settings = await rpc(admin, 'platform_sms_set_connection', {
          p_provider: input.provider, p_hint: hint, p_sender_id: input.sender_id ?? '', p_balance: balance, p_actor: user.id,
        })
        return json(req, {
          ok: true, balance, settings,
          message: balance === null ? 'Saved. This provider has no balance check, so send a test message to make sure it works.' : `Connected. Balance: ${balance}`,
        })
      }
      case 'sms_disconnect': {
        await requireGlobal(client, admin, user.id, 'sms', 'manage')
        const { data: before } = await admin.rpc('sms_dispatch_config')
        const previous = (before as { provider?: string | null } | null)?.provider
        if (previous && (SMS_PROVIDER_CODES as readonly string[]).includes(previous)) {
          await rpc(admin, 'platform_secret_clear', { p_key: smsSecretKey(previous as (typeof SMS_PROVIDER_CODES)[number]), p_actor: user.id })
        }
        const settings = await rpc(admin, 'platform_sms_set_connection', { p_provider: null, p_hint: null, p_sender_id: null, p_balance: null, p_actor: user.id })
        return json(req, { ok: true, settings })
      }
      case 'sms_balance': {
        await require(client, 'sms', 'view')
        try {
          const { provider } = await connectedSmsProvider(admin)
          const balance = await provider.balance()
          if (balance !== null) await rpc(admin, 'platform_sms_set_balance', { p_balance: balance })
          return json(req, { balance, supported: balance !== null })
        } catch (error) {
          throw new HttpError(502, `Could not get the balance: ${(error as Error).message}`, 'GATEWAY_ERROR')
        }
      }
      case 'sms_send_test': {
        await require(client, 'sms', 'edit')
        const to = input.to.replace(/\D/g, '').replace(/^0(1[3-9]\d{8})$/, '880$1')
        if (!/^8801[3-9]\d{8}$/.test(to)) throw new HttpError(422, 'Enter a Bangladesh mobile number (01XXXXXXXXX)', 'VALIDATION')
        const { provider, senderId } = await connectedSmsProvider(admin).catch((error) => {
          throw new HttpError(422, (error as Error).message, 'NOT_CONNECTED')
        })
        try {
          const sent = await provider.send({ to, body: input.message, senderId, clientRef: crypto.randomUUID() })
          await rpc(admin, 'platform_record_action', { p_actor: user.id, p_action: 'sms.test_sent', p_entity_type: 'platform_credential', p_entity_id: 'sms', p_result: 'SUCCESS',
            p_metadata: { to: maskPhone(to), provider: provider.code, message_id: sent.messageId } })
          return json(req, { ok: true, message_id: sent.messageId, delivery: sent.delivery })
        } catch (error) {
          const message = (error as Error).message
          await rpc(admin, 'platform_record_action', { p_actor: user.id, p_action: 'sms.test_sent', p_entity_type: 'platform_credential', p_entity_id: 'sms', p_result: 'FAILED',
            p_metadata: { to: maskPhone(to), provider: provider.code, error: message } })
          throw new HttpError(422, message, 'SEND_FAILED')
        }
      }

      // ------------------------------------------------- gateways for payments to the platform
      case 'gateway_connect': {
        await require(client, 'subscriptions', 'manage')
        await requireGlobal(client, admin, user.id, 'settings', 'manage')
        const missing = GATEWAY_FIELDS[input.provider].filter((k) => !input.credentials[k as keyof typeof input.credentials])
        if (missing.length) throw new HttpError(422, `Fill in: ${missing.join(', ')}`, 'VALIDATION')
        const creds = Object.fromEntries(Object.entries(input.credentials).filter(([, v]) => v)) as Record<string, string>
        let message: string
        try {
          const provider = await platformGateway(input.provider, { credentials: creds, sandbox: input.sandbox })
          message = await provider.test!(`${billingCallbackBase()}?callback=cancelled&provider=${input.provider}`)
        } catch (error) {
          throw new HttpError(422, `Could not connect: ${(error as Error).message}`, 'CONNECTION_FAILED')
        }
        const id = creds.username ?? creds.merchant_id ?? creds.store_id ?? ''
        const hint = `${GATEWAY_LABEL[input.provider]} ${id ? `${id.slice(0, 3)}••••${id.slice(-2)}` : ''}${input.sandbox ? ' (sandbox)' : ''}`.trim()
        await rpc(admin, 'platform_secret_store', { p_key: platformGatewaySecret(input.provider), p_value: creds, p_hint: hint, p_actor: user.id })
        const gateways = await rpc(admin, 'platform_billing_gateway_set', { p_provider: input.provider, p_connected: true, p_hint: hint, p_sandbox: input.sandbox, p_actor: user.id })
        return json(req, { ok: true, message, gateways })
      }
      case 'gateway_disconnect': {
        await require(client, 'subscriptions', 'manage')
        await requireGlobal(client, admin, user.id, 'settings', 'manage')
        await rpc(admin, 'platform_secret_clear', { p_key: platformGatewaySecret(input.provider), p_actor: user.id })
        const gateways = await rpc(admin, 'platform_billing_gateway_set', { p_provider: input.provider, p_connected: false, p_hint: null, p_sandbox: null, p_actor: user.id })
        return json(req, { ok: true, gateways })
      }

      // ------------------------------------------------- payments to the platform: re-check, reconcile, refund
      case 'billing_recheck': {
        const p = await rpc<GatewayPayment | null>(admin, 'billing_payment_get', { p_payment: input.payment_id })
        if (!p) throw new HttpError(404, 'Payment not found', 'NOT_FOUND')
        await require(client, 'subscriptions', 'manage', p.merchant_id)
        if (p.method !== 'GATEWAY' || !p.session) throw new HttpError(422, 'This payment was not made through a gateway', 'VALIDATION')
        try {
          return json(req, await recheckPayment(p))
        } catch (error) {
          await logBillingCheck(p.merchant_id, p.provider, p.reference, 'RECHECK', 'error', { error: (error as Error).message })
          throw new HttpError(502, `Could not ask the gateway: ${(error as Error).message}`, 'GATEWAY_ERROR')
        }
      }
      case 'billing_reconcile': {
        await require(client, 'subscriptions', 'manage')
        const days = (Date.parse(input.to) - Date.parse(input.from)) / 86_400_000
        if (!(days >= 0 && days <= 31)) throw new HttpError(422, 'Choose a period of up to 31 days', 'VALIDATION')
        // Only the stores this employee may see.
        const visible = await rpc<{ rows: Array<{ id: string }> }>(client, 'platform_billing_dashboard', {
          p: { from: input.from, to: input.to, provider: 'bkash', limit: 200 },
        })
        const allowed = new Set(visible.rows.map((r) => r.id))
        const list = (await rpc<GatewayPayment[]>(admin, 'billing_gateway_recheck_list', { p_from: input.from, p_to: input.to, p_limit: 200 }))
          .filter((p) => allowed.has(p.payment_id)).slice(0, 50)
        const rows = []
        for (const p of list) {
          try {
            rows.push(await recheckPayment(p))
          } catch (error) {
            await logBillingCheck(p.merchant_id, p.provider, p.reference, 'RECHECK', 'error', { error: (error as Error).message })
            rows.push({ reference: p.reference, before: p.status, gateway: 'unreachable', result: 'error' })
          }
        }
        const counts: Record<string, number> = {}
        for (const r of rows) counts[r.result] = (counts[r.result] ?? 0) + 1
        return json(req, { checked: rows.length, more: visible.rows.length > list.length, counts, rows })
      }
      case 'billing_refund': {
        await require(client, 'subscriptions', 'manage')
        await require(client, 'credits', 'manage')
        // The database checks the payment, the amount left and the employee's stores, and opens the refund.
        const started = await rpc<{ status: string; refund_id: string; manual: boolean; provider?: string; session?: string; txn?: string; amount?: number; reference?: string }>(
          client, 'platform_billing_refund_start', {
            p_payment: input.payment_id, p_amount: input.amount, p_reason: input.reason, p_manual: input.manual, p_reverse_credits: input.reverse_credits,
          })
        if (started.manual || started.status !== 'processing') return json(req, started)
        const p = await rpc<GatewayPayment>(admin, 'billing_payment_get', { p_payment: input.payment_id })
        const info: RefundInfo = {
          refund_id: started.refund_id, status: 'PROCESSING', amount: Number(started.amount), provider: started.provider!, session: started.session!,
          txn: started.txn!, reference: started.reference!, merchant_id: p.merchant_id,
        }
        const gateway = await platformGateway(info.provider as (typeof PLATFORM_GATEWAYS)[number], { allowDisabled: true })
        if (!gateway.refund) {
          return json(req, await rpc(admin, 'billing_refund_finish', {
            p_refund: info.refund_id, p_success: false, p_provider_refund_id: null, p_error: 'This gateway cannot refund from Fullfilio', p_payload: {},
          }))
        }
        let answer: RefundResult | null = null
        try {
          answer = await gateway.refund({ session: info.session, transactionId: info.txn, amount: info.amount, reference: info.reference, reason: input.reason })
          // A refused answer can mean "already refunded": ask for the refund's status before calling it failed.
          if (!answer.success && !answer.pending && gateway.refundStatus) {
            const status = await gateway.refundStatus(info.session, info.txn).catch(() => null)
            if (status?.success) answer = status
          }
        } catch (error) {
          return json(req, await finishRefund(info, null, `The gateway did not answer (${(error as Error).message}); check the refund again in a few minutes`))
        }
        return json(req, await finishRefund(info, answer))
      }
      case 'billing_refund_check': {
        const info = await rpc<RefundInfo | null>(admin, 'billing_refund_get', { p_refund: input.refund_id })
        if (!info) throw new HttpError(404, 'Refund not found', 'NOT_FOUND')
        await require(client, 'subscriptions', 'manage', info.merchant_id)
        if (info.status !== 'PROCESSING') return json(req, { status: info.status.toLowerCase(), refund_id: info.refund_id })
        const gateway = await platformGateway(info.provider as (typeof PLATFORM_GATEWAYS)[number], { allowDisabled: true })
        if (!gateway.refundStatus) throw new HttpError(422, 'This gateway cannot report refunds', 'VALIDATION')
        try {
          return json(req, await finishRefund(info, await gateway.refundStatus(info.session, info.txn)))
        } catch (error) {
          return json(req, await finishRefund(info, null, `The gateway did not answer (${(error as Error).message})`))
        }
      }

      // ------------------------------------------------- PBX Setup (VoiceDrive gateway)
      case 'pbx_trunk_secret': {
        await require(client, 'pbx', 'manage', input.merchant_id)
        const detail = await rpc<{ business: { id: string } | null }>(client, 'platform_pbx_merchant', { p_merchant: input.merchant_id })
        if (!detail.business) throw new HttpError(422, 'Set up the merchant\'s PBX line first', 'NOT_CONFIGURED')
        const key = pbxTrunkKey(detail.business.id)
        let hint: string | null = null
        if (input.password) {
          hint = `••${input.password.slice(-2)}`
          await rpc(admin, 'platform_secret_store', { p_key: key, p_value: { password: input.password }, p_hint: hint, p_actor: user.id })
        } else {
          await rpc(admin, 'platform_secret_clear', { p_key: key, p_actor: user.id })
        }
        // As the employee: the database checks their access again, marks the line and records it.
        const business = await rpc(client, 'platform_pbx_trunk_secret_saved', { p_merchant: input.merchant_id, p_set: Boolean(input.password), p_hint: hint })
        return json(req, { ok: true, business })
      }
      case 'pbx_turn_secret': {
        await requireGlobal(client, admin, user.id, 'pbx', 'manage')
        const hint = `••••${input.secret.slice(-3)}`
        await rpc(admin, 'platform_secret_store', { p_key: PBX_TURN_KEY, p_value: { secret: input.secret }, p_hint: hint, p_actor: user.id })
        await rpc(admin, 'platform_record_action', { p_actor: user.id, p_action: 'pbx.turn_secret_saved', p_entity_type: 'platform_credential', p_entity_id: PBX_TURN_KEY, p_result: 'SUCCESS', p_metadata: { hint } })
        return json(req, { ok: true, hint })
      }
      case 'pbx_gateway_token': {
        await requireGlobal(client, admin, user.id, 'pbx', 'manage')
        // Shown once; only its SHA-256 is kept. The running gateway keeps working until it is given the new token.
        const token = randomPassword(32)
        const hint = `vdgw_••••${token.slice(-4)}`
        await rpc(admin, 'platform_secret_store', { p_key: PBX_GATEWAY_KEY, p_value: { token_sha256: await sha256Hex(token) }, p_hint: hint, p_actor: user.id })
        await rpc(admin, 'platform_record_action', { p_actor: user.id, p_action: 'pbx.gateway_token_rotated', p_entity_type: 'platform_credential', p_entity_id: PBX_GATEWAY_KEY, p_result: 'SUCCESS', p_metadata: { hint } })
        return json(req, { token, hint }, 200, { 'Cache-Control': 'no-store' })
      }
      case 'backups': {
        await require(client, 'data', 'view')
        // Backups are made by Supabase; with a Management API token the panel can read their status.
        // (Edge function secrets cannot start with SUPABASE_, hence these names.)
        const token = env('MANAGEMENT_API_TOKEN')
        const ref = env('PROJECT_REF') ?? new URL(env('SUPABASE_URL') ?? 'http://localhost').hostname.split('.')[0]
        if (!token) return json(req, { configured: false, ref })
        const base = (env('MANAGEMENT_API_URL') ?? 'https://api.supabase.com').replace(/\/+$/, '')
        let res: Response
        try {
          res = await fetch(`${base}/v1/projects/${encodeURIComponent(ref)}/database/backups`, {
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000),
          })
        } catch (error) {
          return json(req, { configured: true, ref, ok: false, error: error instanceof Error ? error.message : 'Could not reach the Management API' })
        }
        if (!res.ok) return json(req, { configured: true, ref, ok: false, status: res.status, error: (await res.text()).slice(0, 300) })
        const body = await res.json() as { region?: string; pitr_enabled?: boolean; walg_enabled?: boolean
          backups?: Array<{ status?: string; inserted_at?: string; is_physical_backup?: boolean }> }
        const backups = (body.backups ?? []).map((b) => ({ status: b.status ?? null, inserted_at: b.inserted_at ?? null, physical: Boolean(b.is_physical_backup) }))
          .sort((a, b) => String(b.inserted_at).localeCompare(String(a.inserted_at)))
        return json(req, { configured: true, ref, ok: true, region: body.region ?? null, pitr_enabled: Boolean(body.pitr_enabled),
          last_completed: backups.find((b) => /complete/i.test(b.status ?? ''))?.inserted_at ?? null, backups: backups.slice(0, 30) })
      }
      // ------------------------------------- Fullfilio's own Meta ad accounts (Income & Expenses)
      case 'ad_account_test': {
        await require(client, 'finance', 'manage')
        // Fields left empty when editing fall back to what is saved.
        const saved = input.id ? await platformAdSecrets(admin, input.id) : {}
        const result = await checkAdAccount({ access_token: input.access_token ?? saved.access_token, app_secret: input.app_secret ?? saved.app_secret },
          input.app_id, input.ad_account_id)
        return json(req, { ok: true, account: result.account, token: result.token, warnings: result.warnings })
      }
      case 'ad_account_save': {
        await require(client, 'finance', 'manage')
        const saved = input.id ? await platformAdSecrets(admin, input.id) : {}
        const creds = { access_token: input.access_token ?? saved.access_token, app_secret: input.app_secret ?? saved.app_secret }
        if (!creds.access_token) throw new HttpError(422, 'Paste the access token', 'VALIDATION')
        const before = input.id ? (await rpc<PlatformAdAccount[]>(admin, 'platform_ad_accounts_for_sync', { p_id: input.id }))[0] : null
        if (input.id && !before) throw new HttpError(404, 'Ad account not found', 'NOT_FOUND')
        // An active account must connect; a paused one may be saved as it is.
        const result = input.is_active
          ? await checkAdAccount(creds, input.app_id, input.ad_account_id)
          : await checkAdAccount(creds, input.app_id, input.ad_account_id).catch(() => null)
        const row = await rpc<PlatformAdAccount & { status: string }>(admin, 'platform_ad_account_save', {
          p: {
            id: input.id ?? null, name: input.name, app_id: input.app_id ?? null, ad_account_id: input.ad_account_id,
            usd_rate: input.usd_rate, is_active: input.is_active,
            meta: result
              ? { name: result.account.name, currency: result.account.currency, timezone: result.account.timezone, token_hint: tokenHint(creds.access_token),
                  has_app_secret: !!creds.app_secret, token_expires_at: result.token?.expiresAt ?? null, status: 'OK', error: null }
              : { token_hint: tokenHint(creds.access_token), has_app_secret: !!creds.app_secret, status: 'FAILED', error: 'Not checked with Meta (paused)' },
          },
          p_actor: user.id,
        })
        if (input.access_token || input.app_secret) {
          try {
            await rpc(admin, 'platform_secret_store', { p_key: platformAdSecretKey(row.id), p_value: creds, p_hint: tokenHint(creds.access_token), p_actor: user.id })
          } catch (error) {
            // Never leave an account active without its credentials.
            if (!input.id) await rpc(admin, 'platform_ad_account_disconnect', { p_id: row.id, p_actor: user.id })
            throw error
          }
        }
        // New account, new token or another ad account: bring in the last 30 days, not only what the next run picks up.
        const fresh = !before || !!input.access_token || before.ad_account_id !== row.ad_account_id || !before.is_active
        const sync = row.is_active && fresh ? await syncPlatformAdSpend(admin, row, creds, spendWindow(30, row.timezone ?? 'Asia/Dhaka')) : null
        return json(req, { ok: true, account: row, warnings: result?.warnings ?? [], sync })
      }
      case 'ad_account_disconnect': {
        await require(client, 'finance', 'manage')
        await rpc(admin, 'platform_secret_clear', { p_key: platformAdSecretKey(input.id), p_actor: user.id })
        return json(req, { ok: true, account: await rpc(admin, 'platform_ad_account_disconnect', { p_id: input.id, p_actor: user.id }) })
      }
      case 'ad_account_sync': {
        await require(client, 'finance', 'manage')
        let range: { since: string; until: string } | undefined
        if (input.since || input.until) {
          const since = input.since ?? input.until!
          const until = input.until ?? input.since!
          const days = (Date.parse(until) - Date.parse(since)) / 86_400_000 + 1
          if (days < 1) throw new HttpError(422, 'The start date is after the end date', 'VALIDATION')
          if (days > 90) throw new HttpError(422, 'Pick at most 90 days at a time', 'VALIDATION')
          if (until > spendWindow(1).until) throw new HttpError(422, 'The range cannot end after today', 'VALIDATION')
          range = { since, until }
        }
        const results = await syncPlatformAdAccounts(admin, { id: input.id, days: input.days, range })
        if (!results.length) throw new HttpError(422, 'Connect a Meta ad account first', 'NOT_CONNECTED')
        const failed = results.filter((r) => !r.ok)
        if (input.id && failed.length) throw new HttpError(502, failed[0].error ?? 'The ad spend sync failed', failed[0].status ?? 'FAILED')
        return json(req, { ok: failed.length === 0, accounts: results, amount: results.reduce((s, r) => s + (r.amount ?? 0), 0) })
      }
      case 'health': {
        await require(client, 'health', 'view')
        const checks = await Promise.all([
          timed('database', async () => {
            const { count, error } = await admin.from('merchants').select('id', { head: true, count: 'exact' })
            if (error) throw new Error(error.message)
            return `Answered with the service key (${count ?? 0} merchants)`
          }),
          timed('auth', async () => {
            const { error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1 })
            if (error) throw new Error(error.message)
            return 'The admin API answered'
          }),
        ])
        const has = (names: readonly string[]) => Object.fromEntries(names.map((name) => [name, Boolean(env(name))]))
        return json(req, { at: new Date().toISOString(), runtime: { ok: true, version: runtimeVersion() }, checks,
          settings: { required: has(REQUIRED_SETTINGS), optional: has(OPTIONAL_SETTINGS) } }, 200, { 'Cache-Control': 'no-store' })
      }
    }
  })
)
