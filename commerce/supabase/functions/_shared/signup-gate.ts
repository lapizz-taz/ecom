// Who may get a new Fullfilio login from a sign-in (12 Dec 2026, the owner: "no new user; new users through WhatsApp
// and only login"). Clerk's "Continue with Google" makes a Clerk account for any Google address it has not seen,
// and the sign-in bridge (clerk-auth) then made a Fullfilio login for it, even while Super Admin had sign-up closed:
// the stranger could not open a business (merchant_self_onboard refuses), but had a login and a screen to sit on.
// Every real person's login exists before their first sign-in (staff: admin-users; owners of a business opened from
// a WhatsApp request: platform-admin), so while sign-up is closed a sign-in with no login is refused, and the Clerk
// account it just made is deleted. Super Admin → sign-up settings is the one switch for both.
import { HttpError } from './http.ts'

/** The words a person sees (the sign-in page adds the WhatsApp sign-up link). */
export const SIGNUP_CLOSED_MESSAGE = 'There is no Fullfilio account for this e-mail. New businesses join by sending a sign-up request on WhatsApp; staff are added by their business owner.'

/** Whether new logins may be opened: the platform 'signup' setting, open unless it says enabled: false (as the database reads it). */
export function signupOpen(value: unknown): boolean {
  if (!value || typeof value !== 'object') return true
  const enabled = (value as { enabled?: unknown }).enabled
  return enabled !== false && enabled !== 'false'
}

/**
 * Before a new login is opened: refuses it while sign-up is closed (or cannot be read: a new login waits until it
 * can), and then removes the Clerk account the sign-in made, so nothing of it stays behind.
 */
export async function admitNewLogin(read: () => Promise<unknown>, removeClerkAccount: () => Promise<void>): Promise<void> {
  let value: unknown
  try {
    value = await read()
  } catch {
    throw new HttpError(503, 'We could not check whether new accounts are open. Try again in a minute.', 'SIGNUP_UNKNOWN')
  }
  if (signupOpen(value)) return
  await removeClerkAccount().catch(() => undefined)
  throw new HttpError(403, SIGNUP_CLOSED_MESSAGE, 'SIGNUP_CLOSED')
}
