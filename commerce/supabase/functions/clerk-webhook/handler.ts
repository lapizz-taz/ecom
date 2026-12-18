// Clerk → Fullfilio. Clerk calls this when an account changes:
//
//   user.updated  – the verified e-mail and name are copied to the login; a
//                   banned account blocks the login, an unbanned one frees it
//                   again (unless the business deactivated that person).
//   user.deleted  – the login is blocked; its history stays.
//   session.revoked / session.removed / session.ended – the Fullfilio sessions made from that
//                   Clerk session end too (a device signed out by name, "sign out of other
//                   devices" after a password change).
//   A password change or reset (user.updated with a newer password time) ends every
//   Fullfilio session made before it.
//
// Every call is signed by Clerk (Svix); the signing secret is the
// CLERK_WEBHOOK_SECRET edge secret or "webhook_secret" in the auth.clerk
// credential. Endpoint: <site>/functions/v1/clerk-webhook on Cloudflare (or <SUPABASE_URL>/functions/v1/clerk-webhook).
import { blockLogin, findLogin, syncLoginFromClerk, unblockLogin } from '../_shared/accounts.ts'
import { type ClerkUser, clerkWebhookSecret, verifyWebhook } from '../_shared/clerk.ts'
import { clerkUserNow } from '../_shared/login-sync.ts'
import { handle, HttpError, json, readText } from '../_shared/http.ts'
import { adminClient, rpc } from '../_shared/supabase.ts'

interface ClerkEvent { type: string; data: Partial<ClerkUser> & { id?: string; deleted?: boolean; user_id?: string } }

const SESSION_ENDED = new Set(['session.revoked', 'session.removed', 'session.ended'])

export default (
  handle(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED')
    const body = await readText(req, 256 * 1024)
    const secret = await clerkWebhookSecret()
    if (!secret) throw new HttpError(503, 'The Clerk webhook is not set up yet', 'NOT_CONFIGURED')
    if (!(await verifyWebhook(secret, req.headers, body))) throw new HttpError(401, 'Bad signature', 'INVALID_SIGNATURE')

    const event = JSON.parse(body) as ClerkEvent
    const admin = adminClient()
    const clerkId = event.data?.id
    if (!clerkId) return json(req, { ignored: true })

    if (SESSION_ENDED.has(event.type)) {
      const ended = await rpc<number>(admin, 'clerk_session_ended', { p_sid: clerkId })
      return json(req, { sessions_ended: ended })
    }

    if (event.type === 'user.deleted') {
      const userId = await rpc<string | null>(admin, 'find_auth_user_by_clerk', { p_clerk_id: clerkId })
      if (userId) await blockLogin(admin, userId)
      return json(req, { blocked: !!userId })
    }

    if (event.type === 'user.updated') {
      // The account as Clerk has it now, not the copy in the event: webhooks can arrive late or out of order, and a
      // "banned" sent by a Deactivate that lands after the Reactivate switched the person off again (login-sync.ts).
      const clerkUser: ClerkUser | null = await clerkUserNow(clerkId)
      if (!clerkUser) return json(req, { ignored: true })
      const user = await findLogin(admin, clerkUser)
      if (!user) return json(req, { ignored: true })
      const changed = await syncLoginFromClerk(admin, user, clerkUser)
      // A new password ends the sessions made before it (the one made right after the change stays).
      const passwordAt = clerkUser.password_last_updated_at
      if (typeof passwordAt === 'number' && passwordAt > 0) {
        // Never holds up the name and ban sync above (before SQL 48 the function is missing).
        const { error } = await admin.rpc('clerk_password_changed', { p_user: user.id, p_at: new Date(passwordAt).toISOString() })
        if (error) console.warn('clerk-webhook: older sessions not ended', error.code ?? '', error.message)
      }
      if (clerkUser.banned === true) await blockLogin(admin, user.id)
      else if (clerkUser.banned === false && user.banned_until) await unblockLogin(admin, user.id)
      return json(req, { updated: changed })
    }

    return json(req, { ignored: true })
  })
)
