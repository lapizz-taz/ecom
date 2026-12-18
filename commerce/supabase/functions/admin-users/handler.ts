// Staff account management. Creating auth users needs the service role, but
// every role change goes through admin_set_user_role() as the caller, so the
// database enforces who may grant what (no privilege escalation). After every
// change of access the sign-in follows the profile (login-sync.ts): active can
// sign in, deactivated or deleted cannot, here and in Clerk.
import { z } from 'zod'
import { clerkEnabled, ensureClerkAccount } from '../_shared/clerk.ts'
import { syncLogin } from '../_shared/login-sync.ts'
import { handle, HttpError, json, readJson } from '../_shared/http.ts'
import { parse } from '../_shared/schemas.ts'
import { appBase } from '../_shared/storefront.ts'
import { requireStaff, rpc } from '../_shared/supabase.ts'

const roleSchema = z.string().regex(/^[A-Z][A-Z0-9_]*$/)

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({
    action: z.literal('create'),
    email: z.email().max(160),
    full_name: z.string().trim().min(2).max(100),
    role: roleSchema,
    password: z.string().min(10).max(72).optional(),
  }),
  z.object({ action: z.literal('set_role'), user_id: z.uuid(), role: roleSchema, is_active: z.boolean().default(true) }),
  z.object({ action: z.literal('deactivate'), user_id: z.uuid() }),
  z.object({ action: z.literal('reactivate'), user_id: z.uuid() }),
  z.object({ action: z.literal('delete'), user_id: z.uuid() }),
])

export default (
  handle(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED')
    const input = parse(schema, await readJson(req))
    const staff = await requireStaff(req, 'users.manage', { read: input.action === 'list' })
    const admin = staff.admin

    switch (input.action) {
      case 'list': {
        const { data: profiles, error } = await staff.client
          .from('profiles')
          .select('id, email, full_name, phone, is_active, last_seen_at, created_at, roles(code, name)')
          .is('removed_at', null)
          .order('created_at')
        if (error) throw new HttpError(500, 'Could not load staff', 'INTERNAL')
        const lastSignIn: Record<string, string | null> = {}
        for (const p of profiles ?? []) {
          const { data } = await admin.auth.admin.getUserById(p.id)
          lastSignIn[p.id] = data.user?.last_sign_in_at ?? null
        }
        return json(req, { users: (profiles ?? []).map((p) => ({ ...p, last_sign_in_at: lastSignIn[p.id] })) })
      }

      case 'create': {
        const existingId = await rpc<string | null>(admin, 'find_auth_user_id', { p_email: input.email })
        let userId = existingId
        let created = false
        const clerk = await clerkEnabled()
        if (existingId) {
          // Only someone who already works (or worked) for this business is added by e-mail alone. A Fullfilio
          // team login, or a sign-in that belongs to no business here (a customer, someone who signed up on
          // their own), is never taken over: the password typed here is not set on it either.
          const { data: platform } = await admin.from('platform_staff').select('user_id').eq('user_id', existingId)
            .is('removed_at', null).maybeSingle()
          const home = await rpc<string | null>(admin, '_staff_merchant', { p_user_id: existingId })
          if (platform || home !== staff.merchantId) {
            throw new HttpError(409, 'This e-mail already has its own Fullfilio sign-in, so it cannot be added here. Use another e-mail, or ask Fullfilio support.', 'ACCOUNT_EXISTS')
          }
        }
        if (!userId) {
          const redirectTo = `${appBase(req)}/admin/reset-password`
          // With Clerk, Clerk does the e-mailing: no Supabase invite.
          const result = input.password || clerk
            ? await admin.auth.admin.createUser({
                email: input.email, password: input.password, email_confirm: true, user_metadata: { full_name: input.full_name },
              })
            : await admin.auth.admin.inviteUserByEmail(input.email, { data: { full_name: input.full_name }, redirectTo })
          if (result.error || !result.data.user) {
            throw new HttpError(422, result.error?.message ?? 'Could not create the user', 'AUTH_ERROR')
          }
          userId = result.data.user.id
          created = true
        }
        try {
          const profile = await rpc(staff.client, 'admin_set_user_role', { p_user_id: userId, p_role_code: input.role, p_is_active: true })
          // Their Clerk account: they sign in with the password given, an e-mail code, or "Forgot password".
          // The password is set only on a login made just now; an existing one keeps its own.
          await ensureClerkAccount(admin, { userId: userId!, email: input.email, password: created ? input.password : undefined, fullName: input.full_name })
          // Someone given access again (deactivated or deleted before) can sign in straight away: an old ban is lifted.
          await syncLogin(admin, userId!, true)
          return json(req, { profile, invited: created && !input.password && !clerk, clerk }, 201)
        } catch (error) {
          if (created) await admin.auth.admin.deleteUser(userId!)
          throw error
        }
      }

      case 'set_role': {
        const profile = await rpc(staff.client, 'admin_set_user_role', {
          p_user_id: input.user_id, p_role_code: input.role, p_is_active: input.is_active,
        })
        await syncLogin(admin, input.user_id, input.is_active)
        return json(req, { profile })
      }

      case 'deactivate':
      case 'reactivate': {
        const active = input.action === 'reactivate'
        const { data: current } = await staff.client.from('profiles').select('roles(code)').eq('id', input.user_id).maybeSingle()
        const role = (current?.roles as unknown as { code: string } | null)?.code
        if (!role) throw new HttpError(404, 'Staff member not found', 'NOT_FOUND')
        const profile = await rpc(staff.client, 'admin_set_user_role', { p_user_id: input.user_id, p_role_code: role, p_is_active: active })
        // Also block sign-in at the auth layer while deactivated, and in Clerk (its account made again if it was deleted).
        await syncLogin(admin, input.user_id, active)
        return json(req, { profile })
      }

      case 'delete': {
        // The database checks who may delete whom (deactivated first, never yourself, rank rules).
        await rpc(staff.client, 'admin_staff_remove', { p_user_id: input.user_id })
        await syncLogin(admin, input.user_id, false)
        return json(req, { ok: true })
      }
    }
  })
)
