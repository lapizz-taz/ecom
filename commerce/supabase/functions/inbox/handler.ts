// Messaging inbox: Facebook Messenger, Instagram DMs, WhatsApp, and Facebook /
// Instagram post and ad comments, on Fullfilio's own Meta app ("Continue with
// Facebook"; Super Admin keeps the app's credentials).
//
// Staff (POST, signed in):
//   config         whether stores can connect yet (app saved, WhatsApp signup on)   inbox.view
//   oauth_start    the Meta login address for Pages + Instagram, or WhatsApp       inbox.manage
//   oauth_sdk_start what Meta's JavaScript SDK needs to open WhatsApp sign-up      inbox.manage
//   oauth_finish   the code Meta sent back → the Pages / numbers to pick from       inbox.manage
//   oauth_connect  connect the picked Pages, Instagram accounts or numbers         inbox.manage
//   channel        turn comments on/off for a channel                              inbox.manage
//   disconnect     forget a channel's token (conversations stay)                   inbox.manage
//   send           reply in a conversation (text, file, product image); comments
//                  can be answered in public, in private or both at once         inbox.reply
//   comment_action like, hide or delete a comment                                 inbox.reply
//   post_refresh   read a post's caption, picture and counts again                inbox.view
//   pictures_refresh  fresh profile pictures for channels and chats (Meta's links expire)  inbox.view
//   media          a WhatsApp photo / voice note / file for the inbox              inbox.view
//   comment_preview  Test a comment: removal and the replies for a typed comment on a post (nothing posted)  inbox.view
//   comment_check    the same for practice comments and the Page's recent ones (Check it with the AI Trainer) inbox.manage
//   comment_posts_load  the Page's latest posts from Meta, for Post settings                                  inbox.manage
//   trainer_propose  the AI Trainer: the owner's words → one change kept until Go live                         inbox.manage
//   trainer_check    the Full check: practice chats answered by the engine (nothing sent) and graded           inbox.manage
//   builder_chat     AI Agent Builder: the owner sets the agent up by chatting; the changes come back to save   inbox.manage
//   auto_train       Auto-Train: the team's replies in 90 days → answers to approve (saved as drafts)           inbox.manage
//
// Scheduled (x-cron-secret): automation_cron sends the follow-ups that are due.
//   ai_cron: the AI assistant's answers that did not finish right after the message arrived, and product photo
//   descriptions (every minute while ai_due()).
//
// AI assistant (6 Dec 2026): a new customer message on a channel where the store turned the assistant on goes to
// it (ai_on_message) instead of the keyword auto replies; the answer is worked out after this webhook is answered.
//   ai_preview     the team's "Try it": the same engine on test messages, nothing sent or made    inbox.manage
// New customer messages are hidden (moderation) or answered (auto replies) as
// they arrive, by what inbox_automation_plan decides. Comments (Comment replies, 7 Dec 2026): a comment with a bad
// word is deleted (or hidden, as the shop chose), then the replies go out: public and private, a text the shop wrote
// or written by the AI (_shared/inbox/comments.ts). A comment the customer edits is checked for removal again.
//
// Meta (no sign-in), one address for every store: /inbox
//   GET   webhook verification (hub.verify_token must match the app's token)
//   POST  events signed with the app secret (X-Hub-Signature-256); each event
//         goes to the store its Page, Instagram account or number belongs to.
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { isCronRequest } from '../_shared/cron.ts'
import { clientIp, handle, HttpError, json, rateLimit, readJson, readText } from '../_shared/http.ts'
import { attachmentType, commentAction, type CommentOp, failureText, fetchPost, fetchRecentPosts, hint, InboxGraph, inboxChannelKey, type OutgoingFile, type PostDetails, sendFailure, sendMessage } from '../_shared/inbox/meta.ts'
import {
  type CommentAiInput, commentAiInput, type CommentDecision, type CommentFacts, type CommentRules, commentWriter, decideComment, type Removal, SAMPLE_COMMENTS,
} from '../_shared/inbox/comments.ts'
import {
  alreadyConnectedElsewhere, exchangeCode, type GrantedNumber, type GrantedPage, grantedNumbers, grantedPages, loginUrl, META_INBOX_APP_KEY, sdkLaunch,
  type SignupSession,
  type MetaInboxApp, type OAuthKind, pageFields, readState, signState,
} from '../_shared/inbox/oauth.ts'
import { type InboxEvent, insideReplyWindow, parseAccountUpdates, parseWebhook, validSignature } from '../_shared/inbox/parse.ts'
import { HISTORY_CHATS_PER_CALL, historyFields, parseHistory } from '../_shared/inbox/history.ts'
import { webhookProblem } from '../_shared/inbox/webhook-log.ts'
import { liveChatTitle, type LiveCode, liveDm, livePublic, parseLiveComment, type SavedClaim } from '../_shared/live/claims.ts'
import { MetaApiError } from '../_shared/meta/graph.ts'
import { logEvent } from '../_shared/monitoring.ts'
import { REPLY_TEXTS, WHATSAPP_BUTTONS } from '../_shared/notifications/defaults.ts'
import { parse } from '../_shared/schemas.ts'
import { appBase } from '../_shared/storefront.ts'
import { adminClient, forEachMerchant, merchantFor, optionalUser, requireStaff, rpc, storefrontMerchant } from '../_shared/supabase.ts'
import { DEFAULT_MODEL, GeminiError } from '../_shared/ai/gemini.ts'
import { AI_UNAVAILABLE_FOR_STORE } from '../_shared/ai/store-safe.ts'
import { MAX_PDF_BASE64, readPdf } from '../_shared/ai/knowledge.ts'
import { customerMedia } from '../_shared/ai/media.ts'
import { aiCronForStore, answerConversation, continueConversation, geminiFor, previewTurn } from '../_shared/ai/runner.ts'
import type { AiMessage } from '../_shared/ai/types.ts'
import { describeProductPhoto } from '../_shared/ai/vision.ts'
import { type DeliveryFacts, setupPrompt, type SetupKnowledge } from '../_shared/ai/setup.ts'
import { autoTrain, type BuilderState, builderTurn, type ChatPair } from '../_shared/ai/builder.ts'
import {
  checkScore, gradePractice, PRACTICE, type ProposedChange, proposeChange, readProposal, stagedOverrides, type TrainerState,
} from '../_shared/ai/trainer.ts'

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined
/** Work that finishes after the response (Meta wants its webhook answered fast); the scheduled run picks up anything cut short. */

/**
 * A failure in words that say what failed (11 Dec 2026: the Error Tracker had "AI assistant run failed: Something went
 * wrong. Please try again." with nothing else): the message, then the error's code, HTTP status and what it wraps.
 */
export function failureDetail(err: unknown): string {
  const e = err as { message?: string; code?: unknown; status?: unknown; detail?: unknown; cause?: unknown } | null
  const message = String(e?.message ?? err ?? 'unknown error')
  const cause = e?.cause as { message?: string; code?: unknown } | undefined
  const facts = [
    e?.code !== undefined && e?.code !== null ? `code ${String(e.code)}` : '',
    e?.status !== undefined && e?.status !== null ? `status ${String(e.status)}` : '',
    typeof e?.detail === 'string' && e.detail && e.detail !== message ? e.detail.slice(0, 200) : '',
    cause?.message && cause.message !== message ? `cause: ${cause.message.slice(0, 200)}${cause.code !== undefined ? ` (${String(cause.code)})` : ''}` : '',
  ].filter(Boolean)
  return `${message}${facts.length ? ` [${facts.join('; ')}]` : ''}`.slice(0, 600)
}

const background = (task: Promise<unknown>) => { if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(task) }

const channelKey = inboxChannelKey
/** The token from a Facebook sign-in, kept for 30 minutes while the owner picks what to connect. */
const PENDING_KEY = 'inbox.oauth'
const PENDING_MINUTES = 30
/** 10 MB of file, as base64 in the request. */
const MAX_FILE_BASE64 = 14 * 1024 * 1024

interface Pending { kind: OAuthKind; token: string; user: string; expires_at: string; coexist?: boolean; session?: SignupSession }
interface Channel {
  id: string; platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP' | 'WEB'; external_id: string; page_id: string | null
  name: string; status: string; receive_comments: boolean
}
interface SendContext {
  kind: 'MESSAGE' | 'COMMENT'; thread_key: string; customer_external_id: string | null; last_customer_message_at: string | null
  channel: { id: string; platform: Channel['platform']; external_id: string; page_id: string | null; status: string }
}
interface AutomationPlan {
  moderate?: { hide: boolean; reason: string }
  replies?: Array<{ rule_id: string; name: string; reply_text: string | null; private_text: string | null; like: boolean }>
  /** Comments (once SQL 7 is installed): the removal rules, the replies for this comment and the post. */
  comments?: CommentRules & { top: boolean; customer_name: string | null; ai: boolean; public_sent: boolean; private_sent: boolean; repeat: boolean }
}
/** ai_comment_context / inbox_comment_preview_context: the facts the AI writes from. */
type CommentContext = CommentFacts & { rules: CommentRules; comment?: CommentAiInput['comment']; thread?: CommentAiInput['thread']; samples?: string[]; ai?: boolean }
/** Messages older than this (a webhook retried late, or history synced in) are never answered by themselves. */
const AUTOMATION_MAX_AGE_MS = 30 * 60_000

const file = z.object({
  name: z.string().trim().min(1).max(200),
  mime: z.string().trim().regex(/^[a-z]+\/[a-z0-9.+-]+(;.*)?$/i).max(100),
  data: z.string().min(1).max(MAX_FILE_BASE64),
})
const digits = z.string().trim().regex(/^[0-9]{3,40}$/, 'Use the number shown in Meta')
/** An id Meta gave (a number, account or business): digits only. */
const metaId = z.string().trim().regex(/^[0-9]{5,30}$/)
/** A photo or voice note in the AI preview, as base64. */
const previewMedia = z.object({ mime: z.string().trim().regex(/^(image|audio|video)\/[a-z0-9.+-]+$/i).max(100), data: z.string().min(1).max(MAX_FILE_BASE64) })

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('config') }),
  z.object({ action: z.literal('oauth_start'), kind: z.enum(['PAGES', 'BUSINESS', 'WHATSAPP']), popup: z.boolean().optional(), coexist: z.boolean().optional() }),
  z.object({ action: z.literal('oauth_sdk_start'), coexist: z.boolean().optional() }),
  z.object({
    action: z.literal('oauth_finish'), code: z.string().trim().min(10).max(2000), state: z.string().trim().min(10).max(2000),
    // A code from Meta's JavaScript SDK, with what Embedded Signup's popup reported (ids only).
    sdk: z.boolean().optional(),
    session: z.object({
      phone_number_id: metaId.optional(),
      waba_id: metaId.optional(),
      waba_ids: z.array(metaId).max(20).optional(),
      messaging_account_ids: z.array(metaId).max(20).optional(),
    }).optional(),
  }),
  z.object({
    action: z.literal('oauth_connect'),
    pages: z.array(z.object({ id: digits, facebook: z.boolean().default(true), instagram: z.boolean().default(true) })).max(50).default([]),
    comments: z.boolean().default(true),
    numbers: z.array(z.object({ id: digits, waba_id: digits })).max(20).default([]),
    pin: z.string().trim().regex(/^[0-9]{6}$/, 'The PIN is 6 digits').optional(),
  }),
  z.object({ action: z.literal('channel'), id: z.string().uuid(), receive_comments: z.boolean() }),
  z.object({ action: z.literal('disconnect'), id: z.string().uuid() }),
  z.object({ action: z.literal('remove'), id: z.string().uuid() }),
  // Old chats from Meta, a few at a time (the screen calls again with `after` until it is done).
  z.object({ action: z.literal('history_import'), id: z.string().uuid(), days: z.number().int().min(1).max(3650).optional(), after: z.string().max(1000).optional() }),
  // A WhatsApp number connected with its IDs and a token from Meta (API Setup or a system user),
  // for numbers that cannot go through Embedded Signup yet, such as Meta's test number.
  z.object({ action: z.literal('whatsapp_manual'), waba_id: digits, phone_number_id: digits, token: z.string().trim().min(20).max(2000) }),
  z.object({
    action: z.literal('send'), conversation_id: z.string().uuid(), text: z.string().max(4000).optional(),
    file: file.optional(), image_url: z.string().url().max(1000).optional(), reply_to_id: z.string().uuid().optional(),
    private_reply: z.boolean().optional(),
    // Comments: also (or only) message the person privately.
    private_text: z.string().max(4000).optional(),
    // A reply that only holds the customer ("let me check"): the question stays in Unreplied.
    holding: z.boolean().optional(),
    // The product a photo shows (Send a product), so "eta nibo" after it is understood by the assistant.
    product: z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(200) }).optional(),
  }),
  z.object({ action: z.literal('comment_action'), message_id: z.string().uuid(), op: z.enum(['like', 'unlike', 'hide', 'unhide', 'delete']) }),
  z.object({ action: z.literal('post_refresh'), channel_id: z.string().uuid(), post_id: z.string().trim().min(1).max(200) }),
  // Meta's picture links (scontent…fbcdn.net, signed with an "oe" expiry) stop working after some days; the app asks for
  // fresh ones when a picture fails to load. Few at a time: each is a call to Meta.
  z.object({ action: z.literal('pictures_refresh'), channel_ids: z.array(z.string().uuid()).max(10).default([]),
    conversation_ids: z.array(z.string().uuid()).max(12).default([]) }),
  // Comment replies: try a comment on a post (nothing is posted), practice comments, the Page's latest posts.
  z.object({ action: z.literal('comment_preview'), channel_id: z.string().uuid(), post_id: z.string().trim().min(1).max(200),
    text: z.string().trim().min(1).max(2000), name: z.string().trim().max(80).optional() }),
  z.object({ action: z.literal('comment_check'), channel_id: z.string().uuid(), post_id: z.string().trim().min(1).max(200) }),
  z.object({ action: z.literal('comment_posts_load'), channel_id: z.string().uuid() }),
  // AI Trainer: teach by chatting, and the Full check.
  z.object({ action: z.literal('trainer_propose'), instruction: z.string().trim().min(2).max(1000) }),
  z.object({ action: z.literal('trainer_check'), with_changes: z.boolean().optional() }),
  // AI Agent Builder: the setup chat (the owner's and the builder's messages so far), and Auto-Train.
  z.object({
    action: z.literal('builder_chat'),
    messages: z.array(z.object({ role: z.enum(['owner', 'builder']), text: z.string().trim().min(1).max(4000) })).min(1).max(40),
  }),
  z.object({ action: z.literal('auto_train'), days: z.number().int().min(7).max(180).optional() }),
  z.object({ action: z.literal('media'), channel_id: z.string().uuid(), media_id: digits }),
  // Train AI: a customer's photo the assistant could not recognise, linked to the product it shows (the photo from Test
  // your assistant, or a customer's photo in a chat).
  z.object({
    action: z.literal('ai_photo_link'),
    product_id: z.string().uuid(),
    variant_id: z.string().uuid().nullish(),
    notes: z.string().max(500).optional(),
    description: z.string().max(400).optional(),
    status: z.enum(['DRAFT', 'APPROVED']).optional(),
    image: previewMedia.optional(),
    conversation_id: z.string().uuid().optional(),
    message_id: z.string().uuid().optional(),
  }),
  // A PDF knowledge file, read into text by the AI model (the screen shows the text to check before saving).
  z.object({ action: z.literal('ai_knowledge_read'), file: z.object({ name: z.string().trim().min(1).max(200), mime: z.literal('application/pdf'), data: z.string().min(1).max(MAX_PDF_BASE64) }) }),
  z.object({
    action: z.literal('ai_preview'),
    platform: z.enum(['FACEBOOK', 'INSTAGRAM', 'WHATSAPP']).default('FACEBOOK'),
    // Which training answers: the draft (default), the published version or a saved version's id.
    training: z.union([z.enum(['draft', 'published']), z.string().uuid()]).optional(),
    phone: z.string().trim().max(20).nullish(),
    messages: z.array(z.object({
      role: z.enum(['customer', 'assistant']),
      text: z.string().max(4000).optional(),
      image: previewMedia.optional(),
      audio: previewMedia.optional(),
      at: z.string().max(40).optional(),
    })).min(1).max(40),
    state: z.object({
      memory: z.record(z.string(), z.unknown()).optional(),
      pending: z.record(z.string(), z.unknown()).nullish(),
      language: z.enum(['BN', 'EN', 'BANGLISH']).nullish(),
      verified_order_ids: z.array(z.string().uuid()).max(20).optional(),
    }).optional(),
    overrides: z.object({
      reply_language: z.enum(['AUTO', 'BN', 'EN', 'BANGLISH']).optional(),
      shop_notes: z.string().max(4500).optional(),
      handover_notes: z.string().max(1500).optional(),
      handoff_message: z.string().max(500).optional(),
      greeting: z.string().max(500).nullish(),
      order_after: z.enum(['PENDING', 'CONFIRM']).optional(),
      can_take_orders: z.boolean().optional(),
      can_track_orders: z.boolean().optional(),
      can_change_orders: z.boolean().optional(),
    }).optional(),
    // The AI Trainer's answers waiting for Go live, tried as approved answers.
    extra_examples: z.array(z.object({ customer: z.string().trim().min(1).max(1000), reply: z.string().trim().min(1).max(2000) })).max(20).optional(),
  }),
])

const OP_LABEL: Record<CommentOp, string> = { like: 'Liked', unlike: 'Like removed', hide: 'Hidden', unhide: 'Shown again', delete: 'Deleted' }
const OP_FLAGS: Record<CommentOp, Record<string, boolean>> = {
  like: { liked: true }, unlike: { liked: false }, hide: { hidden: true }, unhide: { hidden: false }, delete: { removed: true },
}

async function secret<T>(admin: SupabaseClient, key: string): Promise<T> {
  const { data, error } = await admin.rpc('integration_secret_get', { p_key: key })
  if (error) throw new Error(`Could not read saved credentials: ${error.message}`)
  return (data ?? {}) as T
}

/** The shared Meta app (Super Admin → Other Integrations → Meta app). */
async function metaApp(): Promise<MetaInboxApp> {
  const { data, error } = await adminClient().rpc('platform_secret_get', { p_key: META_INBOX_APP_KEY })
  if (error) throw new Error(`Could not read the Meta app settings: ${error.message}`)
  return (data ?? {}) as MetaInboxApp
}
const appReady = (app: MetaInboxApp) => !!(app.app_id && app.app_secret && app.login_config_id)

function base64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

const metaError = (e: unknown) => new HttpError(422, e instanceof Error ? e.message : String(e), 'META_REJECTED')
const redirectUri = (req: Request) => `${appBase(req)}/admin/inbox/meta-callback`

// ------------------------------------------------------------------ automation
/**
 * Sends one message nobody typed (an auto reply, a follow-up, a comment reply) and records it either way. `auto` is
 * how the message is marked; `log_kind` and `action` how it is logged (a comment reply: COMMENT_REPLY, PUBLIC or
 * PRIVATE). Sent: the person a private reply went to (their chat starts from it).
 */
async function autoSend(admin: SupabaseClient, appSecret: string, token: string | null, a: {
  conversation_id: string; text: string; private_reply?: boolean; auto: 'AUTO_REPLY' | 'FOLLOW_UP' | 'FLOW' | 'AI' | 'BROADCAST'; rule_id?: string | null; message_id?: string | null
  log_kind?: 'COMMENT_REPLY'; action?: 'PUBLIC' | 'PRIVATE'
}): Promise<false | { recipient_id: string | null }> {
  const ctx = await rpc<SendContext>(admin, 'inbox_send_context', { p_conversation: a.conversation_id })
  const log = (status: string, detail: string | null) => rpc(admin, 'inbox_automation_record', {
    p: { kind: a.log_kind ?? a.auto, status, rule_id: a.rule_id ?? null, conversation_id: a.conversation_id, message_id: a.message_id ?? null, detail, action: a.action ?? null },
  })
  const web = ctx.channel.platform === 'WEB'
  const inside = web || insideReplyWindow(ctx.last_customer_message_at)
  // An automatic message may not use the human-agent tag: outside 24 hours it waits for the customer.
  if (ctx.kind === 'MESSAGE' && !inside) {
    await log('SKIPPED', 'More than 24 hours since the customer wrote: Meta does not allow it')
    return false
  }
  const t = web ? 'website-chat' : token ?? (ctx.channel.status === 'DISCONNECTED' ? '' : (await secret<{ access_token?: string }>(admin, channelKey(ctx.channel.id))).access_token ?? '')
  if (!t) {
    await log('FAILED', 'The channel is disconnected')
    return false
  }
  const outgoing = { conversation_id: a.conversation_id, body: a.text, attachments: [], auto_kind: a.auto, private_reply: !!a.private_reply }
  try {
    const sent = await sendMessage(new InboxGraph(t, appSecret), {
      platform: ctx.channel.platform, account_id: ctx.channel.external_id, page_id: ctx.channel.page_id, kind: ctx.kind, to: ctx.thread_key, inside_window: inside,
    }, { text: a.text, private_reply: a.private_reply })
    await rpc(admin, 'inbox_record_outgoing', { p: { ...outgoing, external_id: sent.external_id }, p_actor: null })
    await log('SENT', ctx.kind === 'COMMENT' ? (a.private_reply ? 'Private message' : 'Public reply') + (a.auto === 'AI' ? ' (AI)' : '') : null)
    return { recipient_id: sent.recipient_id ?? null }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    await rpc(admin, 'inbox_record_outgoing', { p: { ...outgoing, error: message }, p_actor: null }).catch(() => undefined)
    await log('FAILED', message).catch(() => undefined)
    return false
  }
}

// ------------------------------------------------------------------ comment replies
type CommentLog = (p: Record<string, unknown>) => Promise<unknown>

/** Removes a comment as decided: deleted, or hidden; a delete Meta refuses is hidden instead (and says why). */
async function removeComment(graph: InboxGraph, platform: 'FACEBOOK' | 'INSTAGRAM', commentId: string, removal: Removal, log: CommentLog): Promise<void> {
  try {
    await commentAction(graph, platform, commentId, removal.action === 'DELETE' ? 'delete' : 'hide')
    await log({ kind: 'MODERATION', status: 'DONE', action: removal.action, detail: removal.reason })
    return
  } catch (err) {
    const why = (err as Error).message
    if (removal.action === 'DELETE') {
      try {
        await commentAction(graph, platform, commentId, 'hide')
        await log({ kind: 'MODERATION', status: 'DONE', action: 'HIDE', detail: `${removal.reason} · hidden (Meta did not let it be deleted: ${why})`.slice(0, 500) })
        return
      } catch {
        // recorded below
      }
    }
    await log({ kind: 'MODERATION', status: 'FAILED', action: removal.action, detail: `${removal.reason}: ${why}`.slice(0, 500) })
  }
}

/**
 * The replies decided for a comment: the private message first (it starts the person's chat), then the one under the
 * comment. When both go and Meta refuses the private one, the public reply must not say "check your inbox": the
 * decision's other line goes instead.
 */
async function sendCommentReplies(admin: SupabaseClient, appSecret: string, token: string, c: Channel, r: { conversation_id: string; message_id: string },
  cm: NonNullable<AutomationPlan['comments']>, decision: CommentDecision, fresh: boolean, log: CommentLog): Promise<void> {
  if (decision.ai_error) await log({ kind: 'COMMENT_REPLY', status: 'FAILED', detail: `AI: ${decision.ai_error}`.slice(0, 500) })
  if (!decision.public && !decision.private) {
    // Something meant to go did not: worth a line in the activity.
    const meant = !!cm.reply && cm.top && fresh && (cm.reply.public.on || cm.reply.private.on)
    const notes = decision.notes.filter((n) => !n.startsWith('The AI did not answer'))
    if (meant && notes.length) await log({ kind: 'COMMENT_REPLY', status: 'SKIPPED', detail: notes.join('; ').slice(0, 500) })
    return
  }
  const base = { conversation_id: r.conversation_id, message_id: r.message_id, log_kind: 'COMMENT_REPLY' as const }
  let publicText = decision.public?.text ?? ''
  if (decision.private) {
    const sent = await autoSend(admin, appSecret, token, {
      ...base, text: decision.private.text, auto: decision.private.by === 'AI' ? 'AI' : 'AUTO_REPLY', action: 'PRIVATE', private_reply: true,
    })
    // The chat this message starts knows the post it came from (the assistant reads it there).
    if (sent && sent.recipient_id && cm.post.id) {
      await rpc(admin, 'inbox_referral_save', { p: { channel_id: c.id, thread_key: sent.recipient_id, referral: { source: 'POST', post_id: cm.post.id, ref: 'comment' } } })
        .catch(() => undefined)
    }
    if (!sent && decision.public_alone) publicText = decision.public_alone
  }
  if (decision.public) {
    await autoSend(admin, appSecret, token, { ...base, text: publicText, auto: decision.public.by === 'AI' ? 'AI' : 'AUTO_REPLY', action: 'PUBLIC' })
  }
}

/** The post's products when the shop named none: the product search on its caption (the AI uses one only if it clearly is the post's). */
async function guessProducts(client: SupabaseClient, ctx: CommentContext): Promise<CommentFacts['products'] | undefined> {
  if (ctx.products?.length || !ctx.rules.post.caption?.trim()) return undefined
  const q = ctx.rules.post.caption.replace(/#\S+/g, ' ').slice(0, 300)
  return rpc<CommentFacts['products']>(client, 'ai_product_search', { p_query: q, p_limit: 5 }).catch(() => undefined)
}

const aiWriter = (admin: SupabaseClient) => async (input: CommentAiInput) => {
  const g = await geminiFor(admin, DEFAULT_MODEL)
  if (!g) throw new GeminiError('No AI model key is saved (Super Admin → Integrations → AI model)', 0, false)
  return commentWriter(g)(input)
}

/** Test a comment: the same decision as for a person's first comment on the post; nothing is posted. */
async function previewComment(staff: SupabaseClient, admin: SupabaseClient, ctx: CommentContext, comment: { text: string; name: string }) {
  const started = Date.now()
  const guessed = await guessProducts(staff, ctx)
  const decision = await decideComment(comment, ctx.rules,
    { top: true, public_sent: false, private_sent: false, repeat: false, ai: !!ctx.ai, can_private: true, fresh: true },
    { write: aiWriter(admin), input: async (want) => commentAiInput(ctx, comment, want, guessed) })
  return {
    ...decision, source: ctx.rules.reply?.source ?? ctx.rules.post.source, why_not: ctx.rules.why_not,
    products: (ctx.products?.length ? ctx.products : guessed ?? []).slice(0, 5), ms: Date.now() - started,
  }
}

/** Runs `fn` over the items, `limit` at a time, keeping their order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }))
  return out
}

interface FlowSend { run_id: string; conversation_id: string; text: string; flow_name: string }
/** Sends the messages the store's automations asked for, in order; a failure is noted on the automation's run. */
async function sendFlowMessages(admin: SupabaseClient, appSecret: string, sends: FlowSend[] | undefined, messageId: string | null = null): Promise<number> {
  let sent = 0
  for (const f of sends ?? []) {
    const ok = await autoSend(admin, appSecret, null, { conversation_id: f.conversation_id, text: f.text, auto: 'FLOW', message_id: messageId })
    if (ok) sent++
    else await rpc(admin, 'inbox_flow_sent', { p_run: f.run_id, p_ok: false, p_detail: 'not sent (more than 24 hours, or the channel is disconnected)' }).catch(() => undefined)
  }
  return sent
}

/** Every minute while one is due: the follow-ups each store scheduled. */
async function automationCron(): Promise<Record<string, unknown>> {
  const app = await metaApp()
  const run = await forEachMerchant('inbox', async (admin) => {
    const due = await rpc<Array<{ conversation_id: string; text: string }>>(admin, 'inbox_follow_ups_claim', { p_limit: 50 })
    let sent = 0
    for (const d of due) {
      if (await autoSend(admin, app.app_secret ?? '', null, { conversation_id: d.conversation_id, text: d.text, auto: 'FOLLOW_UP' })) sent++
    }
    // Automations: waits that are over and chats waiting too long for a reply (none before their SQL is installed).
    const flows = await rpc<{ sends: FlowSend[] }>(admin, 'inbox_flows_tick', {}).catch(() => null)
    sent += await sendFlowMessages(admin, app.app_secret ?? '', flows?.sends)
    // Broadcasts a manager sent or scheduled: a few each minute, each contact once (none before their SQL is installed).
    const casts = await rpc<Array<{ broadcast_id: string; conversation_id: string; text: string }>>(admin, 'inbox_broadcast_claim', { p_limit: 6 }).catch(() => [])
    for (const b of casts) {
      const ok = !!(await autoSend(admin, app.app_secret ?? '', null, { conversation_id: b.conversation_id, text: b.text, auto: 'BROADCAST' }))
      await rpc(admin, 'inbox_broadcast_sent', { p_broadcast: b.broadcast_id, p_conversation: b.conversation_id, p_ok: ok, p_detail: ok ? null : 'Not sent. The chat shows the reason.' }).catch(() => undefined)
      if (ok) sent++
    }
    return { due: due.length + casts.length, sent }
  })
  const sent = run.results.reduce((n, r) => n + (r.ok ? r.result.sent : 0), 0)
  return { ok: true, merchants: run.merchants, failed: run.failed, sent }
}

/** The AI assistant's scheduled run (pg_cron every minute while ai_due()): each store with something due. */
async function aiCron(): Promise<Record<string, unknown>> {
  const app = await metaApp()
  const deadline = Date.now() + 50_000
  const run = await forEachMerchant('inbox-ai', async (admin, merchantId) => {
    if (Date.now() > deadline - 10_000) return { skipped: true }
    return aiCronForStore({ admin, merchantId, appSecret: app.app_secret ?? '' }, deadline)
  })
  return { ok: true, merchants: run.merchants, failed: run.failed }
}

// ------------------------------------------------------------------ customer replies to the order confirmation
/** The two buttons' words in every language, for a tap that came without our payload. */
const BUTTON_WORDS = new Map<string, 'confirm' | 'cancel'>(Object.values(WHATSAPP_BUTTONS).flatMap((b) => [
  [b.confirm.toLowerCase(), 'confirm'] as const, [b.cancel.toLowerCase(), 'cancel'] as const,
]))

interface ReplyResult { result: string; order_number?: string; language?: string; reply_in_chat?: boolean }

/**
 * Confirm / Cancel tapped under the order confirmation: the order changes (only when the tap comes
 * from the order's own number), then the customer gets a short answer in the chat (free: they wrote).
 */
async function customerReply(admin: SupabaseClient, appSecret: string, e: InboxEvent, conversationId: string): Promise<void> {
  const m = e.message!
  const phone = e.customer?.phone ?? e.thread_key ?? null
  const tapped = m.button_payload?.match(/^ffo:(confirm|cancel):([0-9a-f]{40})$/)
  let r: ReplyResult | null = null
  if (tapped) {
    r = await rpc<ReplyResult>(admin, 'order_reply_apply', { p_token: tapped[2], p_action: tapped[1], p_via: 'WHATSAPP', p_phone: phone })
  } else {
    const action = BUTTON_WORDS.get((m.body ?? '').trim().toLowerCase())
    if (!action || !m.reply_to_external_id || m.button_payload?.startsWith('ffo:test:')) return
    r = await rpc<ReplyResult>(admin, 'order_reply_by_message', { p_message_id: m.reply_to_external_id, p_action: action, p_phone: phone })
  }
  const key = r?.result as keyof (typeof REPLY_TEXTS)['en'] | undefined
  if (!r?.reply_in_chat || !key || !(key in REPLY_TEXTS.en)) return
  const text = REPLY_TEXTS[r.language === 'bn' ? 'bn' : 'en'][key].replace('{{order_number}}', r.order_number ?? '')
  await autoSend(admin, appSecret, null, { conversation_id: conversationId, text, auto: 'AUTO_REPLY' })
}

// ------------------------------------------------------------------ webhook
interface StoreContext { admin: SupabaseClient; channels: Map<string, Channel | null>; tokens: Map<string, string> }

async function webhook(req: Request): Promise<Response> {
  const app = await metaApp()
  const url = new URL(req.url)

  if (req.method === 'GET') {
    const mode = url.searchParams.get('hub.mode')
    const given = url.searchParams.get('hub.verify_token') ?? ''
    if (mode === 'subscribe' && app.verify_token && given === app.verify_token) {
      return new Response(url.searchParams.get('hub.challenge') ?? '', { status: 200, headers: { 'Content-Type': 'text/plain' } })
    }
    throw new HttpError(403, 'Verify token does not match', 'FORBIDDEN')
  }

  const raw = await readText(req, 1024 * 1024)
  if (!app.app_secret || !(await validSignature(raw, req.headers.get('x-hub-signature-256'), app.app_secret))) {
    // Meta signs with the app secret saved in Super Admin: a mismatch means the two differ.
    void logEvent({ level: 'WARN', category: 'WEBHOOK', source: 'inbox', message: 'Meta webhook refused: the signature does not match the saved App Secret',
      context: { bytes: raw.length, has_secret: !!app.app_secret } })
    throw new HttpError(401, 'Bad signature', 'BAD_SIGNATURE')
  }
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    throw new HttpError(400, 'Not JSON', 'INVALID_JSON')
  }

  const events = parseWebhook(body)
  // One webhook for every store: each Page / Instagram account / number belongs to one store.
  const owners = new Map<string, string | null>()
  const stores = new Map<string, StoreContext>()
  const storeFor = async (e: InboxEvent): Promise<{ merchantId: string; ctx: StoreContext } | null> => {
    const k = `${e.platform}:${e.account_id}`
    if (!owners.has(k)) owners.set(k, await merchantFor('inbox_account', k))
    const merchantId = owners.get(k)
    if (!merchantId) return null
    if (!stores.has(merchantId)) stores.set(merchantId, { admin: adminClient(merchantId), channels: new Map(), tokens: new Map() })
    return { merchantId, ctx: stores.get(merchantId)! }
  }
  const channelFor = async (ctx: StoreContext, e: InboxEvent): Promise<Channel | null> => {
    const k = `${e.platform}:${e.account_id}`
    if (!ctx.channels.has(k)) {
      const rows = await rpc<Channel[]>(ctx.admin, 'inbox_channels_for', { p_id: null, p_platform: e.platform, p_external_id: e.account_id })
      ctx.channels.set(k, rows.find((c) => c.status !== 'DISCONNECTED') ?? null)
    }
    return ctx.channels.get(k) ?? null
  }
  const tokenFor = async (ctx: StoreContext, c: Channel): Promise<string> => {
    if (!ctx.tokens.has(c.id)) ctx.tokens.set(c.id, (await secret<{ access_token?: string }>(ctx.admin, channelKey(c.id))).access_token ?? '')
    return ctx.tokens.get(c.id)!
  }

  // A post's caption and picture, read once per delivery when its first comment arrives (with what the webhook
  // already said: a live video, an ad).
  const posts = new Set<string>()
  const refreshPost = async (ctx: StoreContext, c: Channel, postId: string, hints: { is_live?: boolean; is_ad?: boolean } = {}) => {
    const k = `${c.id}:${postId}`
    if (posts.has(k) || c.platform === 'WHATSAPP' || c.platform === 'WEB') return
    posts.add(k)
    const t = await tokenFor(ctx, c)
    if (!t) return
    let details: Partial<PostDetails> = {}
    let error: string | null = null
    try {
      details = await fetchPost(new InboxGraph(t, app.app_secret), c.platform, postId)
    } catch (err) {
      error = (err as Error).message
    }
    await rpc(ctx.admin, 'inbox_post_save', { p: { channel_id: c.id, external_id: postId, ...details, error,
      is_live: !!(details.is_live || hints.is_live), is_ad: !!(details.is_ad || hints.is_ad) } })
  }
  // Moderation and auto replies for a new customer message.
  const automate = async (ctx: StoreContext, c: Channel, e: InboxEvent, r: { conversation_id: string; message_id: string }, given?: AutomationPlan) => {
    const plan = given ?? await rpc<AutomationPlan>(ctx.admin, 'inbox_automation_plan', { p_conversation: r.conversation_id, p_message: r.message_id })
    if (!plan.moderate?.hide && !plan.replies?.length) return
    const t = await tokenFor(ctx, c)
    const commentId = e.message?.external_id
    if (plan.moderate?.hide) {
      if (!commentId || c.platform === 'WHATSAPP' || c.platform === 'WEB') return
      const record = (status: string, detail: string) => rpc(ctx.admin, 'inbox_automation_record', {
        p: { kind: 'MODERATION', status, conversation_id: r.conversation_id, message_id: r.message_id, detail },
      })
      try {
        await commentAction(new InboxGraph(t, app.app_secret), c.platform, commentId, 'hide')
        await record('DONE', plan.moderate.reason)
      } catch (err) {
        await record('FAILED', `${plan.moderate.reason}: ${(err as Error).message}`)
      }
      return
    }
    for (const rule of plan.replies ?? []) {
      if (rule.like && commentId && c.platform === 'FACEBOOK') {
        await commentAction(new InboxGraph(t, app.app_secret), 'FACEBOOK', commentId, 'like')
          .then(() => rpc(ctx.admin, 'inbox_message_flags', { p_message: r.message_id, p: { liked: true, detail: `Liked by auto reply "${rule.name}"` }, p_actor: null }))
          .catch(() => undefined)
      }
      const base = { conversation_id: r.conversation_id, auto: 'AUTO_REPLY' as const, rule_id: rule.rule_id, message_id: r.message_id }
      if (rule.reply_text) await autoSend(ctx.admin, app.app_secret ?? '', t || null, { ...base, text: rule.reply_text })
      if (rule.private_text) await autoSend(ctx.admin, app.app_secret ?? '', t || null, { ...base, text: rule.private_text, private_reply: true })
    }
  }

  // A customer's comment (Comment replies): removal first, then a matching keyword auto reply, else the comment
  // replies. `fresh`: new enough to answer (a late or edited comment is only checked for removal).
  // `removalOnly`: a live claim was answered already (Live selling), so only the removal check runs.
  const automateComment = async (ctx: StoreContext, c: Channel, e: InboxEvent, r: { conversation_id: string; message_id: string }, fresh: boolean, removalOnly = false) => {
    const plan = await rpc<AutomationPlan>(ctx.admin, 'inbox_automation_plan', { p_conversation: r.conversation_id, p_message: r.message_id })
    const raw = plan.comments
    const cm = raw && removalOnly ? { ...raw, reply: null, why_not: null } : raw
    if (removalOnly) plan.replies = []
    // Before SQL 7: moderation and auto replies as before.
    if (!cm) return fresh && !removalOnly ? automate(ctx, c, e, r, plan) : undefined
    const commentId = e.message?.external_id
    if (!commentId || (c.platform !== 'FACEBOOK' && c.platform !== 'INSTAGRAM')) return
    const t = await tokenFor(ctx, c)
    if (!t) return
    const graph = new InboxGraph(t, app.app_secret)
    const log = (p: Record<string, unknown>) => rpc(ctx.admin, 'inbox_automation_record', {
      p: { conversation_id: r.conversation_id, message_id: r.message_id, ...p },
    }).catch(() => undefined)
    // A keyword auto reply that matches wins over the comment replies (removal still comes first).
    const ruleWins = fresh && (plan.replies?.length ?? 0) > 0
    const comment = { text: e.message?.body ?? null, name: cm.customer_name ?? e.message?.sender_name ?? null, photo: !!e.message?.attachments?.length }
    const decision = await decideComment(comment, ruleWins ? { ...cm, reply: null, why_not: null } : cm,
      { top: cm.top, public_sent: cm.public_sent, private_sent: cm.private_sent, repeat: cm.repeat, ai: cm.ai, can_private: true, fresh },
      { write: aiWriter(ctx.admin),
        input: async (want) => {
          const context = await rpc<CommentContext>(ctx.admin, 'ai_comment_context', { p_conversation: r.conversation_id, p_message: r.message_id })
          return commentAiInput(context, { text: comment.text ?? '', name: comment.name, photo: comment.photo }, want, await guessProducts(ctx.admin, context))
        } })
    if (decision.removal) {
      await removeComment(graph, c.platform, commentId, decision.removal, log)
      return
    }
    if (ruleWins) return automate(ctx, c, e, r, { replies: plan.replies })
    await sendCommentReplies(ctx.admin, app.app_secret ?? '', t, c, r, cm, decision, fresh, log)
  }

  /**
   * Live selling (SQL 33): a top-level comment on the live video of a running live session that names its codes
   * becomes claims, and one private message asks for the details (Meta allows one per comment). True when it was a
   * claim (the comment replies then stand aside); false for any other comment, or before SQL 33.
   */
  const liveComment = async (ctx: StoreContext, c: Channel, e: InboxEvent, r: { conversation_id: string; message_id: string }): Promise<boolean> => {
    if (c.platform !== 'FACEBOOK' && c.platform !== 'INSTAGRAM') return false
    if (!e.post?.id || !e.message?.external_id || e.message.reply_to_external_id) return false
    const target = await rpc<{ session_id: string; title: string; dm_text: string; public_text: string | null; codes: LiveCode[] } | null>(ctx.admin, 'live_target',
      { p_channel: c.id, p_post: e.post.id }).catch(() => null)
    if (!target) return false
    const items = parseLiveComment(e.message.body, target.codes)
    if (!items.length) return false
    const saved = await rpc<SavedClaim[]>(ctx.admin, 'live_claim_save', { p: {
      session_id: target.session_id, conversation_id: r.conversation_id, message_id: r.message_id, comment_external_id: e.message.external_id,
      customer_external_id: e.customer?.external_id ?? null, customer_name: e.customer?.name ?? e.message.sender_name ?? null,
      comment_text: e.message.body ?? '', items,
    } })
    const ids = saved.filter((s) => s.claim_id && !s.duplicate).map((s) => s.claim_id!)
    if (!ids.length) return true
    const name = e.customer?.name ?? e.message.sender_name ?? null
    const dm = liveDm(target.dm_text, name, saved)
    const t = await tokenFor(ctx, c)
    const base = { conversation_id: r.conversation_id, message_id: r.message_id, log_kind: 'COMMENT_REPLY' as const }
    let sent: false | { recipient_id: string | null } = false
    if (dm && t) sent = await autoSend(ctx.admin, app.app_secret ?? '', t, { ...base, text: dm, auto: 'AUTO_REPLY', action: 'PRIVATE', private_reply: true })
    await rpc(ctx.admin, 'live_claim_dm', { p_ids: ids, p_status: !dm ? 'SKIPPED' : sent ? 'SENT' : 'FAILED',
      p_error: !dm || sent ? null : t ? 'Meta did not take the private message (see the comment\'s activity)' : 'The Page is not connected',
      p_thread: sent ? sent.recipient_id : null }).catch(() => undefined)
    // The chat the message starts knows what was claimed (the team sees it; the AI assistant takes the order from it).
    if (sent && sent.recipient_id) {
      await rpc(ctx.admin, 'inbox_referral_save', { p: { channel_id: c.id, thread_key: sent.recipient_id,
        referral: { source: 'POST', post_id: e.post.id, ref: 'live', title: liveChatTitle(target.title, saved) } } }).catch(() => undefined)
    }
    const pub = livePublic(target.public_text, name, saved)
    if (pub && t) await autoSend(ctx.admin, app.app_secret ?? '', t, { ...base, text: pub, auto: 'AUTO_REPLY', action: 'PUBLIC' })
    return true
  }

  let stored = 0
  const skipped = { no_store: 0, no_channel: 0 }
  /** Conversations the assistant answers after this delivery (one run each, however many messages came). */
  const assistantRuns = new Set<string>()
  /** Chats that got messages from the WhatsApp Business app's history in this delivery (marked read after it). */
  const historyChats = new Map<string, SupabaseClient>()
  for (const e of events) {
    let merchantId: string | null = null
    try {
      const store = await storeFor(e)
      if (!store) { skipped.no_store++; continue }
      merchantId = store.merchantId
      const { admin } = store.ctx
      const channel = await channelFor(store.ctx, e)
      if (!channel) { skipped.no_channel++; continue }
      if (e.type === 'status' && e.status) {
        // Order messages (templates) too: delivered, read, or failed (then the SMS, when the store chose that).
        if (channel.platform === 'WHATSAPP' && e.status.status !== 'SENT') {
          await rpc(admin, 'notification_whatsapp_status', { p_message_id: e.status.external_id, p_status: e.status.status, p_error: e.status.error ?? null })
            .catch((err) => void logEvent({ level: 'WARN', category: 'WEBHOOK', source: 'inbox', merchantId, message: `WhatsApp receipt not recorded: ${(err as Error).message}` }))
        }
        await rpc(admin, 'inbox_message_status', { p_channel: channel.id, p_external_id: e.status.external_id, p_status: e.status.status, p_error: e.status.error ?? null })
        continue
      }
      if (e.type === 'read' && e.thread_key && e.read_until) {
        await rpc(admin, 'inbox_mark_seen_until', { p_channel: channel.id, p_thread_key: e.thread_key, p_until: e.read_until })
        continue
      }
      // Opened from an ad or link before writing: kept for the chat (its post read once, for the assistant).
      if (e.type === 'referral' && e.thread_key && e.referral) {
        await rpc(admin, 'inbox_referral_save', { p: { channel_id: channel.id, thread_key: e.thread_key, referral: e.referral } })
        if (e.referral.post_id) await refreshPost(store.ctx, channel, e.referral.post_id).catch(() => undefined)
        continue
      }
      // A comment the customer changed: its new words are checked for removal.
      if (e.type === 'edit' && e.message?.external_id) {
        if (!channel.receive_comments) continue
        const edited = await rpc<{ conversation_id: string; message_id: string } | null>(admin, 'inbox_comment_edited', {
          p: { channel_id: channel.id, external_id: e.message.external_id, body: e.message.body ?? '' },
        }).catch(() => null)
        if (edited) {
          await automateComment(store.ctx, channel, e, edited, false).catch((err) => void logEvent({ level: 'ERROR', category: 'WEBHOOK', source: 'inbox', merchantId,
            message: `Edited comment check failed: ${(err as Error).message}`, context: { conversation_id: edited.conversation_id } }))
        }
        continue
      }
      // A contact in the WhatsApp Business app: its name fills a chat with this number that has none yet.
      if (e.type === 'contact' && e.thread_key && e.customer?.name) {
        const { data: conv } = await admin.from('inbox_conversations').select('id')
          .eq('channel_id', channel.id).eq('kind', 'MESSAGE').eq('thread_key', e.thread_key).maybeSingle()
        const id = (conv as { id?: string } | null)?.id
        if (id) await rpc(admin, 'inbox_set_profile', { p_conversation: id, p_name: e.customer.name, p_avatar: null })
        continue
      }
      if (e.type !== 'message' || !e.thread_key || !e.message) continue
      if (e.kind === 'COMMENT' && !channel.receive_comments) continue
      const r = await rpc<{ conversation_id: string; message_id: string; needs_profile: boolean; needs_post: boolean; duplicate: boolean; direction: 'IN' | 'OUT' }>(admin, 'inbox_ingest', {
        p: { channel_id: channel.id, kind: e.kind ?? 'MESSAGE', thread_key: e.thread_key, customer: e.customer ?? {}, post: e.post ?? null, message: e.message },
      })
      if (!r.duplicate) stored++
      if (r.needs_post && e.post?.id) {
        await refreshPost(store.ctx, channel, e.post.id, { is_live: e.post.type === 'LIVE', is_ad: e.post.is_ad }).catch(() => undefined)
      }
      // The ad, post or link this message came from: on the message and the chat (before the assistant answers).
      if (!r.duplicate && r.direction === 'IN' && e.message.referral) {
        await rpc(admin, 'inbox_referral_save', { p: { channel_id: channel.id, thread_key: e.thread_key, referral: e.message.referral,
          message_id: r.message_id, at: e.message.created_at ?? null } })
          .catch((err) => void logEvent({ level: 'WARN', category: 'WEBHOOK', source: 'inbox', merchantId, message: `Ad details not stored: ${(err as Error).message}` }))
        if (e.message.referral.post_id) await refreshPost(store.ctx, channel, e.message.referral.post_id).catch(() => undefined)
      }
      // A message from the WhatsApp Business app's history is stored only: never answered, and its chat is not left unread.
      if (e.history) {
        if (!r.duplicate) historyChats.set(r.conversation_id, admin)
        continue
      }
      const fresh = !e.message.created_at || Date.now() - Date.parse(e.message.created_at) < AUTOMATION_MAX_AGE_MS
      if (!r.duplicate && r.direction === 'IN' && channel.platform === 'WHATSAPP' && (e.message.button_payload || e.message.reply_to_external_id)) {
        await customerReply(admin, app.app_secret ?? '', e, r.conversation_id).catch((err) => void logEvent({ level: 'ERROR', category: 'WEBHOOK', source: 'inbox', merchantId,
          message: `Order confirmation reply failed: ${(err as Error).message}`, context: { conversation_id: r.conversation_id } }))
      }
      // The store's automations for this message (labels, assignment, their messages) come first.
      let flowSent = 0
      if (!r.duplicate && r.direction === 'IN' && fresh && (e.kind ?? 'MESSAGE') === 'MESSAGE' && !e.message.button_payload) {
        const flows = await rpc<{ sends: FlowSend[] }>(admin, 'inbox_flows_on_message', { p_conversation: r.conversation_id, p_message: r.message_id }).catch(() => null)
        flowSent = await sendFlowMessages(admin, app.app_secret ?? '', flows?.sends, r.message_id)
      }
      // The AI assistant answers this customer (instead of the keyword auto replies) when the store turned it on
      // here; the answer is worked out after Meta gets its reply. A tap on an order confirmation button is not a chat.
      let byAssistant = false
      if (!r.duplicate && r.direction === 'IN' && fresh && (e.kind ?? 'MESSAGE') === 'MESSAGE' && !e.message.button_payload) {
        const ai = await rpc<{ handle: boolean }>(admin, 'ai_on_message', { p_conversation: r.conversation_id, p_message: r.message_id })
          .catch((err) => { void logEvent({ level: 'ERROR', category: 'WEBHOOK', source: 'inbox', merchantId, message: `AI assistant check failed: ${(err as Error).message}` }); return { handle: false } })
        byAssistant = ai.handle
        if (byAssistant && !assistantRuns.has(r.conversation_id)) {
          assistantRuns.add(r.conversation_id)
          background(answerConversation({ admin, merchantId, appSecret: app.app_secret ?? '' }, r.conversation_id, { settleMs: 2500, deadline: Date.now() + 27_000 })
            .catch((err) => void logEvent({ level: 'ERROR', category: 'JOB', source: 'ai-assistant', merchantId, message: `AI assistant run failed: ${failureDetail(err)}`, error: err })))
        }
      }
      // Comments: removal (a late one too), then the replies.
      if (!r.duplicate && r.direction === 'IN' && e.kind === 'COMMENT') {
        // Live selling first: a claim gets its own private message, so the comment replies stand aside.
        const claimed = fresh ? await liveComment(store.ctx, channel, e, r).catch((err) => {
          void logEvent({ level: 'ERROR', category: 'WEBHOOK', source: 'inbox', merchantId, message: `Live claim failed: ${(err as Error).message}`,
            context: { conversation_id: r.conversation_id } })
          return false
        }) : false
        await automateComment(store.ctx, channel, e, r, fresh, claimed).catch((err) => void logEvent({ level: 'ERROR', category: 'WEBHOOK', source: 'inbox', merchantId,
          message: `Comment automation failed: ${(err as Error).message}`, context: { conversation_id: r.conversation_id } }))
      }
      // An automation that already answered stands in for the keyword auto replies.
      if (!r.duplicate && r.direction === 'IN' && fresh && e.kind !== 'COMMENT' && !byAssistant && !flowSent) {
        await automate(store.ctx, channel, e, r).catch((err) => void logEvent({ level: 'ERROR', category: 'WEBHOOK', source: 'inbox', merchantId,
          message: `Auto reply / moderation failed: ${(err as Error).message}`, context: { conversation_id: r.conversation_id } }))
      }
      // Messenger and Instagram send only an id: look the name up once.
      if (r.needs_profile && channel.platform !== 'WHATSAPP' && e.customer?.external_id) {
        const t = await tokenFor(store.ctx, channel)
        if (t) {
          const g = new InboxGraph(t, app.app_secret)
          const p = await g.get<{ first_name?: string; last_name?: string; name?: string; username?: string; profile_pic?: string }>(e.customer.external_id,
            { fields: channel.platform === 'INSTAGRAM' ? 'name,username,profile_pic' : 'first_name,last_name,profile_pic' }).catch(() => null)
          const name = p ? (p.name || [p.first_name, p.last_name].filter(Boolean).join(' ') || p.username) : null
          if (name || p?.profile_pic) await rpc(admin, 'inbox_set_profile', { p_conversation: r.conversation_id, p_name: name ?? null, p_avatar: p?.profile_pic ?? null })
        }
      }
    } catch (error) {
      void logEvent({ level: 'ERROR', category: 'WEBHOOK', source: 'inbox', merchantId, message: `Inbox event not stored: ${(error as Error).message}`,
        context: { platform: e.platform, account: e.account_id, type: e.type } })
    }
  }
  // History shared from the WhatsApp Business app is old news: those chats are not left unread.
  for (const [id, admin] of historyChats) await rpc(admin, 'inbox_mark_read', { p_id: id }).catch(() => undefined)
  // A WhatsApp Business app number disconnected from Fullfilio (or another account change): told to the team's log.
  for (const u of parseAccountUpdates(body)) {
    void logEvent({ level: u.event === 'PARTNER_REMOVED' ? 'WARN' : 'INFO', category: 'WEBHOOK', source: 'inbox', merchantId: null,
      message: `WhatsApp account ${u.waba_id}: ${u.event}${u.detail ? ` (${u.detail})` : ''}` })
  }
  // One line per delivery, so "messages are not arriving" can be told apart from "Meta sends nothing".
  const root = body && typeof body === 'object' ? body as { object?: unknown; entry?: Array<{ id?: unknown }> } : {}
  // Written to the error log only when something Meta sent could not be handled (an account or channel no store has).
  // Read receipts, statuses, referrals, edits and Meta's repeats store no new message and are not errors (#1508: every
  // "seen" receipt wrote "1 event(s), 0 stored"). The function's own log still has every delivery.
  const problem = webhookProblem({ events: events.length, stored, ...skipped })
  if (problem) {
    void logEvent({ level: 'INFO', category: 'WEBHOOK', source: 'inbox', message: problem,
      context: { object: root.object ?? null, accounts: (root.entry ?? []).slice(0, 5).map((x) => String(x?.id ?? '')), types: [...new Set(events.map((e) => e.type))], ...skipped } })
  } else {
    console.warn(`[INFO] WEBHOOK/inbox: Meta webhook: ${events.length} event(s), ${stored} stored`)
  }
  return json(req, { ok: true, events: events.length, stored })
}

// ------------------------------------------------------------------ staff
interface Connected { channels: Channel[]; warnings: string[] }

/** Saves a channel and its token; a Page already connected to another store becomes a warning. */
async function saveChannel(admin: SupabaseClient, actor: string, row: Record<string, unknown>, token: string, out: Connected) {
  try {
    const saved = await rpc<Channel>(admin, 'inbox_channel_save', { p: { ...row, status: 'OK', status_error: null, token_hint: hint(token) }, p_actor: actor })
    await rpc(admin, 'integration_secret_store', { p_key: channelKey(saved.id), p_value: { access_token: token }, p_hint: hint(token), p_actor: actor })
    out.channels.push(saved)
  } catch (e) {
    out.warnings.push(e instanceof HttpError && e.code === 'CONFLICT' ? alreadyConnectedElsewhere(row) : (e as Error).message.replace(/^[A-Z_]+: /, ''))
  }
}

/** A Page (and its Instagram account): subscribe it to the app's webhooks, then save. */
async function connectPage(admin: SupabaseClient, appSecret: string, actor: string, page: GrantedPage, facebook: boolean, instagram: boolean, comments: boolean, out: Connected) {
  const g = new InboxGraph(page.token, appSecret)
  try {
    await g.post(`${page.id}/subscribed_apps`, {}, { subscribed_fields: pageFields(comments) })
  } catch (e) {
    out.warnings.push(`${page.name}: Meta did not let Fullfilio receive this Page's messages (${(e as Error).message}). Connect it again; if it keeps failing, check the Page's permissions in Meta Business Settings.`)
    return
  }
  if (facebook) {
    await saveChannel(admin, actor, { platform: 'FACEBOOK', external_id: page.id, name: page.name, avatar_url: page.picture, receive_comments: comments }, page.token, out)
  }
  if (instagram && page.instagram) {
    const ig = page.instagram
    await saveChannel(admin, actor, {
      platform: 'INSTAGRAM', external_id: ig.id, name: ig.username ? `@${ig.username}` : page.name, username: ig.username,
      avatar_url: ig.picture, page_id: page.id, receive_comments: comments,
    }, page.token, out)
  } else if (instagram) {
    out.warnings.push(`${page.name}: no Instagram professional account is linked to this Page. Link it in Meta Business Settings, then connect again.`)
  }
}

/** A WhatsApp number from Embedded Signup: subscribe its account, register the number, save. */
async function connectNumber(
  admin: SupabaseClient, appSecret: string, actor: string, number: GrantedNumber, token: string, pin: string | undefined, out: Connected, coexist = false,
) {
  const g = new InboxGraph(token, appSecret)
  const label = number.name ?? number.display_phone ?? number.id
  try {
    await g.post(`${number.waba_id}/subscribed_apps`, {})
  } catch (e) {
    out.warnings.push(`${label}: Meta did not let Fullfilio receive this number's messages (${(e as Error).message}).`)
    return
  }
  // A number kept on the WhatsApp Business app is already registered there; registering again would move it off the app.
  if (pin && !coexist) {
    await g.post(`${number.id}/register`, { messaging_product: 'whatsapp', pin })
      .catch((e) => out.warnings.push(`${label}: the number could not be registered for the Cloud API (${(e as Error).message}). If it already has a two-step PIN, connect again with that PIN.`))
  }
  // Meta delivers messages only to a number that is CONNECTED on the Cloud API. One picked without a PIN
  // (the WhatsApp Business app flow, or a token) and never registered stays DISCONNECTED: say so.
  if (!(pin && !coexist)) {
    const state = await g.get<{ status?: string }>(number.id, { fields: 'status' }).catch(() => null)
    if (state?.status && state.status !== 'CONNECTED') {
      out.warnings.push(`${label}: Meta says this number is ${state.status.toLowerCase()}, so no messages arrive yet. Connect it again with "Connect an API-only or new number" and enter its two-step PIN (or choose one), so Fullfilio can switch it on.`)
    }
  }
  await saveChannel(admin, actor, {
    platform: 'WHATSAPP', external_id: number.id, waba_id: number.waba_id, name: label, display_phone: number.display_phone,
  }, token, out)
  // Coexistence: ask Meta to share the app's contacts and chat history (allowed once, soon after sign-up).
  if (coexist) {
    for (const sync_type of ['smb_app_state_sync', 'history']) {
      const failed = await g.post(`${number.id}/smb_app_data`, { messaging_product: 'whatsapp', sync_type }).then(() => null, (e: Error) => e)
      if (!failed) continue
      // A number that is not on the WhatsApp Business app (a new or API number picked in the same flow)
      // has no app history to share: nothing to warn about.
      if (/only available to WhatsApp Business App/i.test(failed.message)) break
      out.warnings.push(`${label}: chat history could not be requested (${failed.message}). New messages still arrive.`)
    }
  }
}

// ------------------------------------------------------------------ website chat
// The chat bubble on the store's own website. A visitor keeps a random secret in their browser; its hash is the
// thread, so only that browser reads its chat. Messages go to Unified Inbox (channel Website) and the assistant
// answers when the store turned it on for the website.
const webchatSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), secret: z.string().regex(/^[0-9a-f]{32,128}$/), text: z.string().trim().min(1).max(1000),
    name: z.string().trim().max(80).optional(), phone: z.string().trim().max(20).optional(), page: z.string().trim().max(300).optional() }),
  z.object({ action: z.literal('poll'), secret: z.string().regex(/^[0-9a-f]{32,128}$/), after: z.string().max(40).optional() }),
])

/** Staff actions that run the platform's AI model. */
const AI_STAFF_ACTIONS = new Set(['ai_knowledge_read', 'ai_preview', 'trainer_propose', 'builder_chat', 'auto_train', 'trainer_check'])

async function webchatThreadKey(secretHex: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`fullfilio-webchat:${secretHex}`))
  return `w_${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40)}`
}

async function webchat(req: Request): Promise<Response> {
  const merchantId = storefrontMerchant(req)
  const input = parse(webchatSchema, await readJson(req, 8 * 1024))
  const admin = adminClient(merchantId)
  const thread = await webchatThreadKey(input.secret)
  const ip = clientIp(req)
  if (input.action === 'poll') {
    rateLimit(`webchat-poll:${ip}`, 120)
    return json(req, await rpc(admin, 'webchat_thread', { p_thread_key: thread, p_after: input.after ?? null }))
  }
  // One visitor cannot flood a store's inbox (and its assistant): the database counts new chats per address and per store too.
  rateLimit(`webchat:${ip}`, 20)
  const r = await rpc<{ conversation_id: string; message_id: string }>(admin, 'webchat_ingest', {
    p: { thread_key: thread, text: input.text, name: input.name ?? null, phone: input.phone ?? null, page: input.page ?? null, ip },
  })
  const app0 = await metaApp()
  // The store's automations first, then the assistant (as for Messenger), else the keyword auto replies.
  const flows = await rpc<{ sends: FlowSend[] }>(admin, 'inbox_flows_on_message', { p_conversation: r.conversation_id, p_message: r.message_id }).catch(() => null)
  const flowSent = await sendFlowMessages(admin, app0.app_secret ?? '', flows?.sends, r.message_id)
  const ai = await rpc<{ handle: boolean }>(admin, 'ai_on_message', { p_conversation: r.conversation_id, p_message: r.message_id })
    .catch((err) => { void logEvent({ level: 'ERROR', category: 'WEBHOOK', source: 'inbox', merchantId, message: `AI assistant check failed: ${(err as Error).message}` }); return { handle: false } })
  const app = app0
  if (ai.handle) {
    background(answerConversation({ admin, merchantId, appSecret: app.app_secret ?? '' }, r.conversation_id, { settleMs: 2500, deadline: Date.now() + 27_000 })
      .catch((err) => void logEvent({ level: 'ERROR', category: 'JOB', source: 'ai-assistant', merchantId, message: `AI assistant run failed: ${failureDetail(err)}`, error: err })))
  } else if (!flowSent) {
    const plan = await rpc<AutomationPlan>(admin, 'inbox_automation_plan', { p_conversation: r.conversation_id, p_message: r.message_id }).catch(() => null)
    for (const rule of plan?.replies ?? []) {
      if (rule.reply_text) await autoSend(admin, app.app_secret ?? '', null, { conversation_id: r.conversation_id, auto: 'AUTO_REPLY', rule_id: rule.rule_id, message_id: r.message_id, text: rule.reply_text })
    }
  }
  return json(req, await rpc(admin, 'webchat_thread', { p_thread_key: thread, p_after: null }))
}

async function pendingToken(admin: SupabaseClient, user: string): Promise<Pending> {
  const p = await secret<Partial<Pending>>(admin, PENDING_KEY)
  if (!p.token || p.user !== user || !p.expires_at || new Date(p.expires_at).getTime() < Date.now()) {
    throw new HttpError(422, 'Your Facebook sign-in has expired. Choose "Continue with Facebook" again.', 'OAUTH_EXPIRED')
  }
  return p as Pending
}

export default (
  handle(async (req) => {
    // Meta: verification (GET) and signed events (POST with a signature header).
    if (req.method === 'GET' || req.headers.has('x-hub-signature-256')) return webhook(req)
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED')
    // The website chat bubble: visitors, no sign-in (a small body, the store from x-merchant-id).
    if (new URL(req.url).searchParams.get('webchat') === '1') return webchat(req)

    // Who is asking comes before the body (up to a file upload's size) is read.
    const user = await optionalUser(req)
    const cron = !user && (await isCronRequest(req, adminClient()))
    if (!user && !cron) throw new HttpError(401, 'Please sign in', 'UNAUTHENTICATED')
    // Staff come before the body too: a signed-in shopper or other account is refused unread, and
    // only staff who may send replies (a file) get the upload's size; everyone else 64 KB.
    // (Security audit run 5: any account could have a 14 MB body read before the staff check.)
    const pre = user ? await requireStaff(req, 'inbox.view') : null
    const uploads = !!pre && (pre.role === 'OWNER' || pre.permissions.includes('inbox.reply'))
    const body = await readJson(req, uploads ? MAX_FILE_BASE64 + 64 * 1024 : 64 * 1024)
    if ((body as { action?: unknown } | null)?.action === 'automation_cron') {
      if (!cron) throw new HttpError(401, 'Only the scheduler may run this', 'UNAUTHORIZED')
      return json(req, await automationCron())
    }
    if ((body as { action?: unknown } | null)?.action === 'ai_cron') {
      if (!cron) throw new HttpError(401, 'Only the scheduler may run this', 'UNAUTHORIZED')
      return json(req, await aiCron())
    }
    // The rest of an answer whose products did not fit in one server call (the database calls back: ai_kick).
    if ((body as { action?: unknown } | null)?.action === 'ai_continue') {
      if (!cron) throw new HttpError(401, 'Only the scheduler may run this', 'UNAUTHORIZED')
      const b = body as { conversation_id?: unknown; merchant_id?: unknown }
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      if (typeof b.conversation_id !== 'string' || typeof b.merchant_id !== 'string' || !uuid.test(b.conversation_id) || !uuid.test(b.merchant_id)) {
        throw new HttpError(400, 'Which conversation?', 'VALIDATION')
      }
      const app = await metaApp()
      const r = await continueConversation({ admin: adminClient(b.merchant_id), merchantId: b.merchant_id, appSecret: app.app_secret ?? '' }, b.conversation_id, { deadline: Date.now() + 25_000 })
      return json(req, { ok: true, ...r })
    }
    const input = parse(schema, body)
    const permission = input.action === 'send' || input.action === 'comment_action' ? 'inbox.reply'
      : input.action === 'config' || input.action === 'media' || input.action === 'post_refresh' || input.action === 'pictures_refresh'
        || input.action === 'comment_preview' ? 'inbox.view' : 'inbox.manage'
    const staff = await requireStaff(req, permission)
    const admin = staff.admin
    // The staff tools that run the platform's AI model follow the store's AI Messaging feature, as live replies do;
    // a check that fails counts as off (#71, #72).
    if (AI_STAFF_ACTIONS.has(input.action)) {
      const access = await rpc<{ allowed?: boolean } | null>(staff.client, 'ai_access', {}).catch(() => null)
      if (!access?.allowed) throw new HttpError(403, 'Fullfilio AI is not on for this store. Ask Fullfilio support to turn it on.', 'FEATURE_OFF')
    }
    const app = await metaApp()
    const appSecret = app.app_secret ?? ''

    switch (input.action) {
      case 'config':
        return json(req, { ready: appReady(app), business: appReady(app) && !!app.business_config_id, whatsapp: appReady(app) && !!app.whatsapp_config_id })

      case 'oauth_start': {
        if (!appReady(app)) throw new HttpError(422, 'Connecting with Facebook is not switched on yet. Ask Fullfilio support.', 'NOT_CONFIGURED')
        if (input.kind === 'WHATSAPP' && !app.whatsapp_config_id) {
          throw new HttpError(422, 'WhatsApp connection opens once Meta approves Fullfilio as a WhatsApp Tech Provider.', 'NOT_CONFIGURED')
        }
        if (input.kind === 'BUSINESS' && !app.business_config_id) {
          throw new HttpError(422, 'Connecting with a business portfolio is not switched on yet. Use "Connect with Page access".', 'NOT_CONFIGURED')
        }
        const coexist = input.kind === 'WHATSAPP' && !!input.coexist
        const state = await signState(appSecret, {
          m: staff.merchantId, u: staff.user.id, k: input.kind, ...(input.popup ? { w: 1 as const } : {}), ...(coexist ? { c: 1 as const } : {}),
        })
        return json(req, { url: loginUrl(app, input.kind, redirectUri(req), state, coexist) })
      }

      case 'oauth_sdk_start': {
        if (!appReady(app)) throw new HttpError(422, 'Connecting with Facebook is not switched on yet. Ask Fullfilio support.', 'NOT_CONFIGURED')
        if (!app.whatsapp_config_id) {
          throw new HttpError(422, 'WhatsApp connection opens once Meta approves Fullfilio as a WhatsApp Tech Provider.', 'NOT_CONFIGURED')
        }
        const coexist = !!input.coexist
        const state = await signState(appSecret, { m: staff.merchantId, u: staff.user.id, k: 'WHATSAPP', ...(coexist ? { c: 1 as const } : {}) })
        return json(req, sdkLaunch(app, state, coexist))
      }

      case 'oauth_finish': {
        if (!appReady(app)) throw new HttpError(422, 'Connecting with Facebook is not switched on yet.', 'NOT_CONFIGURED')
        const state = await readState(appSecret, input.state)
        if (!state || state.m !== staff.merchantId || state.u !== staff.user.id) {
          throw new HttpError(400, 'This Facebook sign-in has expired or was started by someone else. Start again from Messaging → Channels.', 'OAUTH_STATE')
        }
        let token: string
        try {
          // A business (system-user) token from "Connect using Business" already lasts; only a person's is extended.
          // A code from Meta's JavaScript SDK is exchanged without a redirect address.
          token = await exchangeCode(app, input.code, input.sdk ? '' : redirectUri(req), state.k === 'PAGES')
        } catch (e) {
          throw metaError(e)
        }
        // The number and accounts the popup reported (v5: messaging_account_ids; v4: waba_id / waba_ids). They only
        // add accounts to look in: the business token from this sign-in decides what can be read.
        const session: SignupSession | undefined = state.k === 'WHATSAPP' && input.session ? {
          phone_number_id: input.session.phone_number_id,
          waba_ids: [...new Set([
            ...(input.session.messaging_account_ids ?? []), ...(input.session.waba_id ? [input.session.waba_id] : []), ...(input.session.waba_ids ?? []),
          ])],
        } : undefined
        await rpc(admin, 'integration_secret_store', {
          p_key: PENDING_KEY,
          p_value: {
            kind: state.k, token, user: staff.user.id, coexist: state.c === 1, ...(session ? { session } : {}),
            expires_at: new Date(Date.now() + PENDING_MINUTES * 60_000).toISOString(),
          },
          p_hint: hint(token), p_actor: staff.user.id,
        })
        const mine = await rpc<Channel[]>(admin, 'inbox_channels_for', { p_id: null, p_platform: null, p_external_id: null })
        const active = new Set(mine.filter((c) => c.status !== 'DISCONNECTED').map((c) => `${c.platform}:${c.external_id}`))
        try {
          if (state.k !== 'WHATSAPP') {
            const pages = await grantedPages(token, appSecret)
            return json(req, {
              kind: state.k,
              pages: pages.map((p) => ({
                id: p.id, name: p.name, picture: p.picture, connected: active.has(`FACEBOOK:${p.id}`),
                instagram: p.instagram ? { ...p.instagram, connected: active.has(`INSTAGRAM:${p.instagram.id}`) } : null,
              })),
            })
          }
          const numbers = await grantedNumbers(app, token, fetch, session)
          return json(req, { kind: state.k, coexist: state.c === 1, numbers: numbers.map((n) => ({ ...n, connected: active.has(`WHATSAPP:${n.id}`) })) })
        } catch (e) {
          throw metaError(e)
        }
      }

      case 'oauth_connect': {
        const pending = await pendingToken(admin, staff.user.id)
        const out: Connected = { channels: [], warnings: [] }
        try {
          if (pending.kind !== 'WHATSAPP') {
            const granted = new Map((await grantedPages(pending.token, appSecret)).map((p) => [p.id, p]))
            for (const pick of input.pages) {
              const page = granted.get(pick.id)
              if (!page) { out.warnings.push(`Page ${pick.id} was not shared with Fullfilio during sign-in.`); continue }
              await connectPage(admin, appSecret, staff.user.id, page, pick.facebook, pick.instagram, input.comments, out)
            }
          } else {
            const granted = new Map((await grantedNumbers(app, pending.token, fetch, pending.session)).map((n) => [n.id, n]))
            for (const pick of input.numbers) {
              const number = granted.get(pick.id)
              if (!number) { out.warnings.push(`Number ${pick.id} was not shared with Fullfilio during sign-up.`); continue }
              await connectNumber(admin, appSecret, staff.user.id, number, pending.token, input.pin, out, !!pending.coexist)
            }
          }
        } catch (e) {
          if (e instanceof HttpError) throw e
          throw metaError(e)
        }
        await rpc(admin, 'integration_secret_clear', { p_key: PENDING_KEY, p_actor: staff.user.id }).catch(() => undefined)
        return json(req, { ok: true, ...out })
      }

      case 'channel': {
        const [c] = await rpc<Channel[]>(admin, 'inbox_channels_for', { p_id: input.id })
        if (!c) throw new HttpError(404, 'Channel not found', 'NOT_FOUND')
        await rpc(admin, 'inbox_channel_save', { p: { ...c, receive_comments: input.receive_comments }, p_actor: staff.user.id })
        return json(req, { ok: true })
      }

      case 'disconnect': {
        const [c] = await rpc<Channel[]>(admin, 'inbox_channels_for', { p_id: input.id })
        if (!c) throw new HttpError(404, 'Channel not found', 'NOT_FOUND')
        await rpc(admin, 'integration_secret_clear', { p_key: channelKey(c.id), p_actor: staff.user.id })
        await rpc(admin, 'inbox_channel_status', { p_id: c.id, p_status: 'DISCONNECTED', p_error: null })
        return json(req, { ok: true })
      }

      case 'remove': {
        const [c] = await rpc<Channel[]>(admin, 'inbox_channels_for', { p_id: input.id })
        if (!c) throw new HttpError(404, 'Channel not found', 'NOT_FOUND')
        // Stop Meta sending this Page's events, unless the store's other channel (its Facebook
        // Page or Instagram account) still uses the same Page. Best effort: the token may be gone.
        const pageOf = (x: Channel) => (x.platform === 'FACEBOOK' ? x.external_id : x.platform === 'INSTAGRAM' ? x.page_id : null)
        const page = pageOf(c)
        if (page) {
          const others = await rpc<Channel[]>(admin, 'inbox_channels_for', {})
          const shared = others.some((o) => o.id !== c.id && o.status !== 'DISCONNECTED' && pageOf(o) === page)
          const t = shared ? '' : (await secret<{ access_token?: string }>(admin, channelKey(c.id))).access_token ?? ''
          if (t) await new InboxGraph(t, appSecret).delete(`${page}/subscribed_apps`).catch(() => null)
        }
        await rpc(admin, 'integration_secret_clear', { p_key: channelKey(c.id), p_actor: staff.user.id })
        const out = await rpc<{ removed: boolean; conversations: number }>(admin, 'inbox_channel_remove', { p_id: c.id, p_actor: staff.user.id })
        return json(req, out)
      }

      case 'history_import': {
        const [c] = await rpc<Channel[]>(admin, 'inbox_channels_for', { p_id: input.id })
        if (!c) throw new HttpError(404, 'Channel not found', 'NOT_FOUND')
        if (c.platform === 'WHATSAPP') throw new HttpError(422, 'WhatsApp does not let apps read old chats. New messages arrive as usual.', 'NOT_SUPPORTED')
        if (c.status === 'DISCONNECTED') throw new HttpError(422, 'Connect this channel again first, then bring its old chats.', 'DISCONNECTED')
        const token = (await secret<{ access_token?: string }>(admin, channelKey(c.id))).access_token
        const pageId = c.platform === 'FACEBOOK' ? c.external_id : c.page_id
        if (!token || !pageId) throw new HttpError(422, 'Connect this channel again first, then bring its old chats.', 'DISCONNECTED')
        const since = input.days ? new Date(Date.now() - input.days * 86_400_000).toISOString() : null
        let page: ReturnType<typeof parseHistory>
        try {
          const body = await new InboxGraph(token, appSecret).get(`${pageId}/conversations`, {
            platform: c.platform === 'INSTAGRAM' ? 'instagram' : 'messenger', fields: historyFields(),
            limit: String(HISTORY_CHATS_PER_CALL), ...(input.after ? { after: input.after } : {}),
          })
          page = parseHistory(body, [c.external_id, pageId], since)
        } catch (e) {
          throw metaError(e)
        }
        let messages = 0
        for (const chat of page.chats) {
          // Oldest first; a chat whose newest message came only now is history, so it is not left unread.
          let conversation: string | null = null
          let newestIsNew = false
          for (const [i, m] of chat.messages.entries()) {
            const r = await rpc<{ conversation_id: string; duplicate: boolean }>(admin, 'inbox_ingest', {
              p: { channel_id: c.id, kind: 'MESSAGE', thread_key: chat.thread_key, customer: chat.customer, post: null, message: m },
            })
            conversation = r.conversation_id
            if (!r.duplicate) messages++
            if (i === chat.messages.length - 1) newestIsNew = !r.duplicate
          }
          if (conversation && newestIsNew) await rpc(admin, 'inbox_mark_read', { p_id: conversation }).catch(() => undefined)
        }
        return json(req, { chats: page.chats.length, messages, after: page.done ? null : page.after })
      }

      case 'whatsapp_manual': {
        if (!appSecret) throw new HttpError(422, 'Connecting with Facebook is not switched on yet. Ask Fullfilio support.', 'NOT_CONFIGURED')
        const g = new InboxGraph(input.token, appSecret)
        let numbers: Array<{ id: string; display_phone_number?: string; verified_name?: string }>
        try {
          numbers = (await g.get<{ data?: typeof numbers }>(`${input.waba_id}/phone_numbers`, { fields: 'id,display_phone_number,verified_name' })).data ?? []
        } catch (e) {
          // #200 / #10: the token cannot see this WhatsApp account (the usual mistake with a system user token).
          if (e instanceof MetaApiError && (e.code === 200 || e.code === 10)) {
            throw new HttpError(422, 'This token cannot see that WhatsApp account. In Business Settings → System users, give the system user Full control of the WhatsApp account, then make a new token with whatsapp_business_management and whatsapp_business_messaging, and paste that one.', 'META_REJECTED')
          }
          throw metaError(e)
        }
        const n = numbers.find((x) => x.id === input.phone_number_id)
        if (!n) throw new HttpError(422, 'This phone number ID is not in that WhatsApp Business Account. Copy both IDs from Meta → WhatsApp → API Setup.', 'NOT_FOUND')
        const out: Connected = { channels: [], warnings: [] }
        await connectNumber(admin, appSecret, staff.user.id, { id: n.id, waba_id: input.waba_id, display_phone: n.display_phone_number ?? null, name: n.verified_name ?? null },
          input.token, undefined, out)
        if (!out.channels.length) throw new HttpError(422, out.warnings.join(' ') || 'Meta did not accept this number.', 'META_REJECTED')
        return json(req, { ok: true, ...out })
      }

      case 'ai_knowledge_read': {
        const view = await rpc<{ platform: { model: string; has_key: boolean } }>(staff.client, 'ai_settings_view', {})
        const g = view.platform.has_key ? await geminiFor(admin, view.platform.model) : null
        if (!g) throw new HttpError(422, 'Connect the AI model first (Super Admin → Integrations → AI model)', 'AI_UNAVAILABLE')
        try {
          const text = await readPdf(g, input.file.data)
          if (!text) throw new HttpError(422, 'No text could be read from this PDF. Paste the text instead.', 'NO_TEXT')
          return json(req, { text, name: input.file.name })
        } catch (e) {
          if (e instanceof GeminiError) throw new HttpError(e.retryable ? 503 : 422, AI_UNAVAILABLE_FOR_STORE, 'AI_UNAVAILABLE')
          throw e
        }
      }

      case 'ai_preview': {
        // The test chat runs the platform's AI model: a daily allowance per store (#152).
        await rpc(admin, 'ai_preview_quota', {}).catch((e: Error) => {
          if (/RATE_LIMITED/.test(e.message)) throw new HttpError(429, 'The test chat has been used a lot today. Try again tomorrow.', 'RATE_LIMITED')
        })
        try {
          return json(req, await previewTurn(staff.client, admin, {
            platform: input.platform, phone: input.phone ?? null, messages: input.messages,
            state: input.state as Parameters<typeof previewTurn>[2]['state'], overrides: input.overrides, extra_examples: input.extra_examples,
            training: input.training ?? 'draft',
          }))
        } catch (e) {
          if (e instanceof GeminiError) throw new HttpError(e.retryable ? 503 : 422, AI_UNAVAILABLE_FOR_STORE, 'AI_UNAVAILABLE')
          throw e
        }
      }

      case 'ai_photo_link': {
        let image: { mime: string; data: string } | null = input.image ? { mime: input.image.mime, data: input.image.data } : null
        if (!image && input.conversation_id && input.message_id) {
          // The message as the team member may read it (their own store's chat), then its photo from Meta.
          const { data: m } = await staff.client.from('inbox_messages').select('id, direction, attachments')
            .eq('id', input.message_id).eq('conversation_id', input.conversation_id).maybeSingle()
          const msg = m as { direction?: string; attachments?: AiMessage['attachments'] } | null
          if (!msg || msg.direction !== 'IN') throw new HttpError(404, 'That message was not found', 'NOT_FOUND')
          const ctx = await rpc<SendContext>(admin, 'inbox_send_context', { p_conversation: input.conversation_id })
          const t = ctx.channel.platform === 'WHATSAPP' ? (await secret<{ access_token?: string }>(admin, channelKey(ctx.channel.id))).access_token : null
          image = await customerMedia({ attachments: (msg.attachments ?? []).filter((a) => a.type === 'image') } as AiMessage, t ? new InboxGraph(t, appSecret) : null).catch(() => null)
        }
        if (!image || !image.mime.startsWith('image/')) throw new HttpError(422, 'Choose a photo the customer sent', 'VALIDATION')
        if (image.data.length > 600_000) throw new HttpError(422, 'This photo is too large to keep (over 450 KB). Ask the customer for a smaller one or a screenshot.', 'TOO_LARGE')
        // What the photo shows, in words, for finding the product from text first (best effort).
        const view = await rpc<{ platform: { model: string; has_key: boolean } }>(staff.client, 'ai_settings_view', {})
        const g = view.platform.has_key ? await geminiFor(admin, view.platform.model) : null
        const product = await rpc<{ name?: string } | null>(staff.client, 'ai_product', { p_product_id: input.product_id }).catch(() => null)
        // The team's own words for what the photo shows, or the AI model's (best effort).
        const description = input.description?.trim() || (g ? await describeProductPhoto(g, product?.name ?? 'the product', image).catch(() => '') : '')
        const saved = await rpc<Record<string, unknown>>(staff.client, 'ai_photo_link_save', {
          p: { product_id: input.product_id, variant_id: input.variant_id ?? null, mime: image.mime, data: image.data, description: description.slice(0, 400) || null,
            notes: input.notes?.trim() || null, status: input.status ?? 'APPROVED', conversation_id: input.conversation_id ?? null, message_id: input.message_id ?? null },
        })
        return json(req, saved)
      }

      case 'media': {
        const [c] = await rpc<Channel[]>(admin, 'inbox_channels_for', { p_id: input.channel_id })
        if (!c || c.platform !== 'WHATSAPP') throw new HttpError(404, 'Channel not found', 'NOT_FOUND')
        const t = (await secret<{ access_token?: string }>(admin, channelKey(c.id))).access_token
        if (!t) throw new HttpError(422, 'This channel is disconnected', 'NOT_CONNECTED')
        const g = new InboxGraph(t, appSecret)
        try {
          const meta = await g.get<{ url: string; mime_type?: string; file_size?: number }>(input.media_id)
          if ((meta.file_size ?? 0) > 10 * 1024 * 1024) throw new HttpError(413, 'This file is larger than 10 MB; open it in WhatsApp', 'PAYLOAD_TOO_LARGE')
          const { bytes, mime } = await g.download(meta.url)
          return json(req, { mime: meta.mime_type ?? mime, data: base64(bytes) }, 200, { 'Cache-Control': 'private, max-age=3600' })
        } catch (e) {
          if (e instanceof HttpError) throw e
          throw metaError(e)
        }
      }

      case 'comment_action': {
        const { data: m } = await admin.from('inbox_messages').select('id, external_id, conversation_id')
          .eq('id', input.message_id).eq('merchant_id', staff.merchantId).maybeSingle()
        if (!m?.external_id) throw new HttpError(404, 'Comment not found', 'NOT_FOUND')
        const ctx = await rpc<SendContext>(admin, 'inbox_send_context', { p_conversation: m.conversation_id })
        if (ctx.kind !== 'COMMENT' || ctx.channel.platform === 'WHATSAPP' || ctx.channel.platform === 'WEB') throw new HttpError(422, 'Only comments can be liked, hidden or deleted', 'VALIDATION')
        if (ctx.channel.status === 'DISCONNECTED') throw new HttpError(422, 'This channel is disconnected. Connect it again under Messaging → Channels.', 'NOT_CONNECTED')
        const t = (await secret<{ access_token?: string }>(admin, channelKey(ctx.channel.id))).access_token
        if (!t) throw new HttpError(422, 'This channel has no access token. Connect it again under Messaging → Channels.', 'NOT_CONNECTED')
        try {
          await commentAction(new InboxGraph(t, appSecret), ctx.channel.platform, m.external_id, input.op)
        } catch (e) {
          await rpc(admin, 'inbox_automation_record', { p: { kind: 'COMMENT_ACTION', status: 'FAILED', conversation_id: m.conversation_id, message_id: m.id,
            detail: `${OP_LABEL[input.op]}: ${e instanceof Error ? e.message : String(e)}`, actor: staff.user.id } }).catch(() => undefined)
          throw metaError(e)
        }
        await rpc(admin, 'inbox_message_flags', { p_message: m.id, p: { ...OP_FLAGS[input.op], detail: OP_LABEL[input.op] }, p_actor: staff.user.id })
        return json(req, { ok: true })
      }

      case 'post_refresh': {
        const [c] = await rpc<Channel[]>(admin, 'inbox_channels_for', { p_id: input.channel_id })
        if (!c || c.platform === 'WHATSAPP' || c.platform === 'WEB') throw new HttpError(404, 'Channel not found', 'NOT_FOUND')
        const t = (await secret<{ access_token?: string }>(admin, channelKey(c.id))).access_token
        if (!t) throw new HttpError(422, 'This channel is disconnected', 'NOT_CONNECTED')
        let details: PostDetails
        try {
          details = await fetchPost(new InboxGraph(t, appSecret), c.platform, input.post_id)
        } catch (e) {
          throw metaError(e)
        }
        await rpc(admin, 'inbox_post_save', { p: { channel_id: c.id, external_id: input.post_id, ...details } })
        return json(req, { ok: true, post: details })
      }

      case 'pictures_refresh': {
        // The store's own channels and chats only: the ids are checked against this store first (the lookups below do
        // not filter by store themselves).
        const ownedChannels = input.channel_ids.length
          ? new Set(((await admin.from('inbox_channels').select('id').in('id', input.channel_ids).eq('merchant_id', staff.merchantId)).data ?? []).map((r) => r.id as string))
          : new Set<string>()
        const ownedChats = input.conversation_ids.length
          ? new Set(((await admin.from('inbox_conversations').select('id').in('id', input.conversation_ids).eq('merchant_id', staff.merchantId)).data ?? []).map((r) => r.id as string))
          : new Set<string>()
        const tokens = new Map<string, string | null>()
        const tokenFor = async (channelId: string) => {
          if (!tokens.has(channelId)) {
            tokens.set(channelId, (await secret<{ access_token?: string }>(admin, channelKey(channelId)).catch(() => ({} as { access_token?: string }))).access_token ?? null)
          }
          return tokens.get(channelId) ?? null
        }
        const channels: Record<string, string | null> = {}
        for (const id of input.channel_ids) {
          channels[id] = null
          if (!ownedChannels.has(id)) continue
          const [c] = await rpc<Channel[]>(admin, 'inbox_channels_for', { p_id: id }).catch(() => [] as Channel[])
          if (!c || (c.platform !== 'FACEBOOK' && c.platform !== 'INSTAGRAM') || c.status === 'DISCONNECTED') continue
          const t = await tokenFor(c.id)
          if (!t) continue
          const g = new InboxGraph(t, appSecret)
          const url = c.platform === 'FACEBOOK'
            ? (await g.get<{ picture?: { data?: { url?: string } } }>(c.external_id, { fields: 'picture{url}' }).catch(() => null))?.picture?.data?.url
            : (await g.get<{ profile_picture_url?: string }>(c.external_id, { fields: 'profile_picture_url' }).catch(() => null))?.profile_picture_url
          if (!url) continue
          await admin.from('inbox_channels').update({ avatar_url: url.slice(0, 1000) }).eq('id', c.id).eq('merchant_id', staff.merchantId)
          channels[id] = url
        }
        const conversations: Record<string, string | null> = {}
        for (const id of input.conversation_ids) {
          conversations[id] = null
          if (!ownedChats.has(id)) continue
          const ctx = await rpc<SendContext>(admin, 'inbox_send_context', { p_conversation: id }).catch(() => null)
          const who = ctx?.customer_external_id
          if (!ctx || !who || (ctx.channel.platform !== 'FACEBOOK' && ctx.channel.platform !== 'INSTAGRAM') || ctx.channel.status === 'DISCONNECTED') continue
          const t = await tokenFor(ctx.channel.id)
          if (!t) continue
          const p = await new InboxGraph(t, appSecret).get<{ profile_pic?: string }>(who, { fields: 'profile_pic' }).catch(() => null)
          if (!p?.profile_pic) continue
          await rpc(admin, 'inbox_set_profile', { p_conversation: id, p_name: null, p_avatar: p.profile_pic })
          conversations[id] = p.profile_pic
        }
        return json(req, { channels, conversations })
      }

      case 'comment_preview': {
        const ctx = await rpc<CommentContext>(staff.client, 'inbox_comment_preview_context', { p: { channel_id: input.channel_id, post_external_id: input.post_id } })
        return json(req, await previewComment(staff.client, admin, ctx, { text: input.text, name: input.name?.trim() || 'Nadia Islam' }))
      }

      case 'comment_check': {
        const ctx = await rpc<CommentContext>(staff.client, 'inbox_comment_preview_context', { p: { channel_id: input.channel_id, post_external_id: input.post_id, samples: true } })
        const items = [
          ...SAMPLE_COMMENTS.map((x) => ({ ...x, real: false })),
          ...(ctx.samples ?? []).slice(0, 8).map((text) => ({ text, name: 'Customer', about: 'A real comment on your Page', real: true })),
        ]
        const results = await mapLimit(items, 4, async (x) => ({ ...x, result: await previewComment(staff.client, admin, ctx, { text: x.text, name: x.name }) }))
        return json(req, { results })
      }

      case 'comment_posts_load': {
        const [c] = await rpc<Channel[]>(admin, 'inbox_channels_for', { p_id: input.channel_id })
        if (!c || (c.platform !== 'FACEBOOK' && c.platform !== 'INSTAGRAM')) throw new HttpError(404, 'Channel not found', 'NOT_FOUND')
        if (c.status === 'DISCONNECTED') throw new HttpError(422, 'This channel is disconnected. Connect it again under Messaging → Channels.', 'NOT_CONNECTED')
        const t = (await secret<{ access_token?: string }>(admin, channelKey(c.id))).access_token
        if (!t) throw new HttpError(422, 'This channel has no access token. Connect it again under Messaging → Channels.', 'NOT_CONNECTED')
        let posts: Awaited<ReturnType<typeof fetchRecentPosts>>
        try {
          posts = await fetchRecentPosts(new InboxGraph(t, appSecret), c.platform, c.external_id, 50)
        } catch (e) {
          throw metaError(e)
        }
        const loaded = await rpc<number>(admin, 'inbox_posts_save', { p_channel: c.id, p_posts: posts })
        return json(req, { ok: true, loaded })
      }

      case 'trainer_propose': {
        const view = await rpc<{ settings: TrainerState['settings']; platform: { model: string; has_key: boolean }; shop_name: string | null }>(staff.client, 'ai_settings_view', {})
        const g = view.platform.has_key ? await geminiFor(admin, view.platform.model) : null
        let proposal: { change: ProposedChange; reply: string }
        try {
          proposal = await proposeChange(g, input.instruction, { shop_name: view.shop_name, settings: view.settings })
        } catch (e) {
          // The model could not answer: the owner's own words become the rule.
          if (!(e instanceof GeminiError)) throw e
          proposal = readProposal('', input.instruction)
        }
        const change = await rpc(staff.client, 'ai_trainer_stage', {
          p: { kind: proposal.change.kind, title: proposal.change.title, instruction: input.instruction, payload: proposal.change.payload },
        })
        return json(req, { change, reply: proposal.reply, ai: !!g })
      }

      case 'builder_chat': {
        if (input.messages[input.messages.length - 1].role !== 'owner') throw new HttpError(400, 'The last message must be yours', 'VALIDATION')
        const [view, setup] = await Promise.all([
          rpc<{ settings: TrainerState['settings'] & { greeting?: string | null }; platform: { model: string; has_key: boolean }; shop_name: string | null; examples: number }>(staff.client, 'ai_settings_view', {}),
          rpc<{ knowledge: SetupKnowledge; store: { name: string | null }; delivery: { zones: BuilderState['zones']; free_over: number; can_edit: boolean } } | null>(staff.client, 'ai_setup_view', {}).catch(() => null),
        ])
        const state: BuilderState = {
          shop_name: setup?.store.name ?? view.shop_name, knowledge: setup?.knowledge ?? {},
          zones: setup?.delivery.zones ?? [], free_over: Number(setup?.delivery.free_over) || 0, can_edit_delivery: !!setup?.delivery.can_edit,
          reply_language: view.settings.reply_language, greeting: view.settings.greeting ?? null, handoff_message: view.settings.handoff_message ?? '',
          shop_notes: view.settings.shop_notes ?? '', handover_notes: view.settings.handover_notes ?? '', approved_answers: view.examples ?? 0,
        }
        const g = view.platform.has_key ? await geminiFor(admin, view.platform.model) : null
        try {
          return json(req, await builderTurn(g, input.messages, state))
        } catch (e) {
          if (!(e instanceof GeminiError)) throw e
          throw new HttpError(503, 'The AI model did not answer. Try again in a moment.', 'AI_UNAVAILABLE')
        }
      }

      case 'auto_train': {
        const view = await rpc<{ platform: { model: string; has_key: boolean }; shop_name: string | null }>(staff.client, 'ai_settings_view', {})
        if (!view.platform.has_key) throw new HttpError(422, 'The AI model is not connected yet (Fullfilio support connects it)', 'AI_UNAVAILABLE')
        const days = input.days ?? 90
        const found = await rpc<{ pairs: ChatPair[]; chats: number }>(staff.client, 'ai_auto_train_pairs', { p_days: days, p_limit: 200 })
        if (found.pairs.length < 3) return json(req, { saved: 0, skipped: 0, replies: found.pairs.length, chats: found.chats, days, few: true })
        const existing = await rpc<Array<{ customer_text: string }>>(staff.client, 'ai_examples_list', {}).catch(() => [])
        const g = await geminiFor(admin, view.platform.model)
        if (!g) throw new HttpError(422, 'The AI model is not connected yet (Fullfilio support connects it)', 'AI_UNAVAILABLE')
        let items: Awaited<ReturnType<typeof autoTrain>>
        try {
          items = await autoTrain(g, found.pairs, view.shop_name, existing.map((e) => e.customer_text))
        } catch (e) {
          if (!(e instanceof GeminiError)) throw e
          throw new HttpError(503, 'The AI model did not answer. Try again in a moment.', 'AI_UNAVAILABLE')
        }
        const saved = items.length ? await rpc<{ saved: number; skipped: number }>(staff.client, 'ai_auto_train_save', { p: { items } }) : { saved: 0, skipped: 0 }
        return json(req, { ...saved, replies: found.pairs.length, chats: found.chats, days, few: false })
      }

      case 'trainer_check': {
        const settingsView = await rpc<{ settings: TrainerState['settings']; platform: { model: string; has_key: boolean } }>(staff.client, 'ai_settings_view', {})
        if (!settingsView.platform.has_key) throw new HttpError(422, 'Connect the AI model first (Super Admin → Integrations → AI model)', 'AI_UNAVAILABLE')
        const view = await rpc<{ pending: ProposedChange[] }>(staff.client, 'ai_trainer_view', {})
        const staged = input.with_changes ? stagedOverrides(view.pending, settingsView.settings) : { overrides: {}, extra_examples: [] }
        // Questions it could not answer lately (not taught yet) are practised too.
        const missed = await rpc<Array<{ question: { text: string } | null; taught: boolean }>>(staff.client, 'ai_unanswered_list', { p_days: 14 }).catch(() => [])
        const items: Array<{ stage: string; question: string }> = [
          ...PRACTICE,
          ...missed.filter((m) => m.question?.text && !m.taught).slice(0, 4).map((m) => ({ stage: 'unanswered', question: m.question!.text.slice(0, 300) })),
        ]
        const answered = await mapLimit(items, 3, async (x) => {
          try {
            const out = await previewTurn(staff.client, admin, {
              platform: 'FACEBOOK', phone: null, messages: [{ role: 'customer', text: x.question }],
              overrides: staged.overrides as Parameters<typeof previewTurn>[2]['overrides'], extra_examples: staged.extra_examples,
            })
            const reply = out.replies.map((r) => (r.kind === 'text' ? r.text : r.caption ?? '')).filter(Boolean).join('\n')
            return { ...x, reply, handoff: !!out.route.handoff, error: null as string | null }
          } catch (e) {
            return { ...x, reply: '', handoff: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) }
          }
        })
        const setup = await rpc<{ knowledge: SetupKnowledge; delivery: DeliveryFacts } | null>(staff.client, 'ai_setup_view', {}).catch(() => null)
        const facts = [setupPrompt(setup?.knowledge ?? {}, setup?.delivery), settingsView.settings.shop_notes?.trim() ? `Notes: ${settingsView.settings.shop_notes}` : '']
          .filter(Boolean).join('\n')
        const g = await geminiFor(admin, settingsView.platform.model)
        const grades = await gradePractice(g, answered.map((a) => ({ question: a.question, reply: a.reply, handoff: a.handoff })), facts)
          .catch(() => answered.map(() => ({ score: 50, verdict: 'Not graded', teach: null })))
        const results = answered.map((a, i) => (a.error
          ? { stage: a.stage, question: a.question, reply: '', handoff: false, score: 0, verdict: `No answer: ${a.error}`, teach: null }
          : { stage: a.stage, question: a.question, reply: a.reply, handoff: a.handoff, ...grades[i] }))
        const score = checkScore(results)
        const saved = await rpc<Record<string, unknown>>(staff.client, 'ai_trainer_check_save', { p: { score, results, with_changes: !!input.with_changes } })
        return json(req, { ...saved, results })
      }

      case 'send': {
        const privateText = input.private_text?.trim()
        if (!input.text?.trim() && !input.file && !input.image_url && !privateText) throw new HttpError(422, 'Write a message or attach something', 'VALIDATION')
        const ctx = await rpc<SendContext>(admin, 'inbox_send_context', { p_conversation: input.conversation_id })
        if (ctx.channel.status === 'DISCONNECTED') throw new HttpError(422, 'This channel is disconnected. Connect it again under Messaging → Channels.', 'NOT_CONNECTED')
        const t = ctx.channel.platform === 'WEB' ? 'website-chat' : (await secret<{ access_token?: string }>(admin, channelKey(ctx.channel.id))).access_token
        if (!t) throw new HttpError(422, 'This channel has no access token. Connect it again under Messaging → Channels.', 'NOT_CONNECTED')

        // WhatsApp answers a message by its id; comments answer the comment itself.
        let replyExternal: string | undefined
        if (input.reply_to_id) {
          const { data } = await admin.from('inbox_messages').select('external_id').eq('id', input.reply_to_id).eq('conversation_id', input.conversation_id).eq('merchant_id', staff.merchantId).maybeSingle()
          replyExternal = data?.external_id ?? undefined
        }
        const to = ctx.kind === 'COMMENT' ? (replyExternal ?? ctx.thread_key) : ctx.thread_key
        const g = new InboxGraph(t, appSecret)
        // A comment answered "both": the public reply first, then the private message (which carries any file).
        const parts: Array<{ text?: string; file?: OutgoingFile; image_url?: string; private_reply?: boolean }> = ctx.kind === 'COMMENT' && privateText
          ? [...(input.text?.trim() ? [{ text: input.text }] : []), { text: privateText, file: input.file as OutgoingFile | undefined, image_url: input.image_url, private_reply: true }]
          : [{ text: input.text, file: input.file as OutgoingFile | undefined, image_url: input.image_url, private_reply: input.private_reply }]
        let messageId: string | null = null
        for (const part of parts) {
          // The photo of a product keeps which product it shows.
          const shown = input.product && part.image_url ? { product_id: input.product.id, name: input.product.name } : {}
          const outgoing = {
            conversation_id: input.conversation_id, body: part.text?.trim() || null, reply_to_id: input.reply_to_id ?? null, private_reply: !!part.private_reply,
            holding: !!input.holding && ctx.kind !== 'COMMENT',
            attachments: part.file ? [{ type: attachmentType(part.file.mime), name: part.file.name, mime: part.file.mime }]
              : part.image_url ? [{ type: 'image', url: part.image_url, ...shown }] : [],
          }
          try {
            const sent = await sendMessage(g, {
              platform: ctx.channel.platform, account_id: ctx.channel.external_id, page_id: ctx.channel.page_id, kind: ctx.kind, to,
              inside_window: insideReplyWindow(ctx.last_customer_message_at),
            }, { text: part.text, file: part.file, image_url: part.image_url, reply_to_external_id: replyExternal, private_reply: part.private_reply })
            const r = await rpc<{ message_id: string | null }>(admin, 'inbox_record_outgoing', {
              p: { ...outgoing, external_id: sent.external_id,
                attachments: sent.attachments.length ? sent.attachments.map((a) => (a.type === 'image' ? { ...a, ...shown } : a)) : outgoing.attachments },
              p_actor: staff.user.id,
            })
            messageId = r.message_id
            // A refusal noted beside the channel before is over: Meta took this one.
            if (ctx.channel.status === 'FAILED') await rpc(admin, 'inbox_channel_status', { p_id: ctx.channel.id, p_status: 'OK', p_error: null }).catch(() => undefined)
          } catch (e) {
            // Meta's reason with its own numbers (HTTP status, code, subcode, trace id) on the message; what the owner
            // does about it beside the channel, when it is about the Page or its connection.
            const failure = sendFailure(e)
            const message = e instanceof MetaApiError || failure.kind === 'UNCONFIRMED' ? failureText(e) : e instanceof Error ? e.message : String(e)
            await rpc(admin, 'inbox_record_outgoing', { p: { ...outgoing, error: message }, p_actor: staff.user.id }).catch(() => undefined)
            if (failure.action) {
              const facts = [failure.status ? `HTTP ${failure.status}` : '', failure.code !== undefined ? `code ${failure.code}` : '', failure.subcode !== undefined ? `subcode ${failure.subcode}` : '', failure.trace ? `trace ${failure.trace}` : ''].filter(Boolean).join(', ')
              await rpc(admin, 'inbox_channel_status', { p_id: ctx.channel.id, p_status: 'FAILED', p_error: `${failure.action}${facts ? ` [${facts}]` : ''}`.slice(0, 500) }).catch(() => undefined)
            }
            void logEvent({ level: 'WARN', category: 'WEBHOOK', source: 'inbox', merchantId: staff.merchantId, message: `A reply could not be sent: ${message}`,
              context: { conversation_id: input.conversation_id, kind: failure.kind, meta_status: failure.status ?? null, meta_code: failure.code ?? null, meta_subcode: failure.subcode ?? null, meta_trace: failure.trace ?? null } })
            throw new HttpError(422, message, 'META_REJECTED')
          }
        }
        return json(req, { ok: true, message_id: messageId })
      }
    }
  })
)
