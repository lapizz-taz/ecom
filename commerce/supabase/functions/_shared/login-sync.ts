// A staff member's sign-in follows their place on the team (6 Dec 2026): an active staff member can sign in; a
// deactivated or deleted one cannot, at the auth layer (Supabase Auth's ban) and in Clerk. admin-users calls this
// after every change of access (Add staff member, a role change, Deactivate, Reactivate, Delete). Before, only
// Reactivate lifted the bans: someone deactivated and then given access again with "Add staff member" showed as
// active on the Team page while their sign-in stayed switched off ("This sign-in is switched off"), until the owner
// pressed Deactivate and Reactivate.
//
// Clerk's webhook (clerk-webhook) follows the account as Clerk has it now (clerkUserNow), not the copy in the event:
// a "banned" event from a Deactivate that arrives after the Reactivate would otherwise switch the person off again.
//
// A login that is also Fullfilio's own staff (platform_staff, the Super Admin) keeps its sign-in when a business
// switches it off or takes it off its team (7 Dec 2026): the business is closed to them by their profile, and banning
// the login had locked the platform owner out of the Super Admin ("This sign-in is switched off").
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { BLOCKED, isBlocked } from './accounts.ts'
import { type ClerkUser, clerkEnabled, ensureClerkAccount, findClerkUserByEmail, getClerkUser, setClerkUserBanned } from './clerk.ts'
import { HttpError } from './http.ts'

/** Clerk's "no such account" (the account was deleted). */
export const clerkNotFound = (e: unknown) =>
  e instanceof HttpError && (e.details as { code?: string } | undefined)?.code === 'resource_not_found'

/** The Clerk account as Clerk has it now, or null when it no longer exists. */
export async function clerkUserNow(clerkId: string, get: (id: string) => Promise<ClerkUser> = getClerkUser): Promise<ClerkUser | null> {
  return get(clerkId).catch((e) => (clerkNotFound(e) ? null : Promise.reject(e)))
}

export interface ClerkOps {
  enabled: () => Promise<boolean>
  /** The Clerk account of a login: the one linked to it, else the one with its e-mail; null when there is none. */
  find: (clerkId: string | undefined, email: string | undefined) => Promise<Pick<ClerkUser, 'id' | 'banned'> | null>
  /** Makes sure the login has a Clerk account (it may have been deleted meanwhile). */
  ensure: (admin: SupabaseClient, who: { userId: string; email: string; fullName?: string | null }) => Promise<unknown>
  setBanned: (clerkId: string, banned: boolean) => Promise<unknown>
}

const clerkOps: ClerkOps = {
  enabled: clerkEnabled,
  find: async (clerkId, email) => (clerkId ? await clerkUserNow(clerkId) : null) ?? (email ? await findClerkUserByEmail(email) : null),
  ensure: (admin, who) => ensureClerkAccount(admin, who),
  setBanned: setClerkUserBanned,
}

/** Fullfilio's own staff sign in to the Super Admin with the same login (a platform_staff row not removed). */
export async function isPlatformStaff(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await admin.from('platform_staff').select('user_id').eq('user_id', userId).is('removed_at', null).maybeSingle()
  if (error) throw new HttpError(500, 'Could not check the sign-in', 'INTERNAL', { cause: error.message })
  return !!data
}

export interface LoginSync {
  auth: 'unchanged' | 'banned' | 'unbanned'
  clerk: 'off' | 'none' | 'unchanged' | 'banned' | 'unbanned'
}

/**
 * Lets the login follow the profile: `active` true lifts a ban (Supabase Auth and Clerk), false sets one. Only what
 * differs is changed, so a role change for someone already active writes nothing. Turning someone on fails loudly if
 * Clerk cannot be updated (the owner sees why, instead of a person who still cannot sign in); turning someone off
 * still holds at the auth layer when Clerk cannot be reached. Fullfilio's own staff are never switched off here: their
 * login also opens the Super Admin, and a ban left by the old rule is lifted.
 */
export async function syncLogin(admin: SupabaseClient, userId: string, wanted: boolean, clerk: ClerkOps = clerkOps): Promise<LoginSync> {
  const active = wanted || (await isPlatformStaff(admin, userId))
  const { data, error } = await admin.auth.admin.getUserById(userId)
  if (error || !data.user) throw new HttpError(404, 'This sign-in was not found', 'NOT_FOUND')
  const login: User = data.user
  let auth: LoginSync['auth'] = 'unchanged'
  if (active === isBlocked(login)) {
    const { error: e } = await admin.auth.admin.updateUserById(userId, { ban_duration: active ? 'none' : BLOCKED })
    if (e) throw new HttpError(500, 'Could not update the sign-in', 'INTERNAL', { cause: e.message })
    auth = active ? 'unbanned' : 'banned'
  }
  if (!(await clerk.enabled())) return { auth, clerk: 'off' }
  const email = login.email ?? undefined
  if (active && email) await clerk.ensure(admin, { userId, email, fullName: (login.user_metadata?.full_name as string | undefined) ?? null })
  const account = await clerk.find(login.app_metadata?.clerk_user_id as string | undefined, email)
  if (!account) return { auth, clerk: 'none' }
  if (Boolean(account.banned) === !active) return { auth, clerk: 'unchanged' }
  try {
    await clerk.setBanned(account.id, !active)
  } catch (e) {
    if (active) throw e
    return { auth, clerk: 'unchanged' }
  }
  return { auth, clerk: active ? 'unbanned' : 'banned' }
}
