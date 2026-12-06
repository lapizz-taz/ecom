// When a staff member's access is checked again while their pages are open (6 Dec 2026). The owner can add someone,
// change a role or a role's permissions, or switch someone off at any time; the server applies it at once, and these
// rules make the open pages follow without a reload. Plain functions: auth-context.tsx and query-client.ts use them.

/**
 * How often access is checked again while the page is open and visible: every minute while the person has access
 * (a changed role or permission shows by itself), every 10 seconds while they have none yet or the check failed
 * (someone waiting for the owner, or for the network). It is also checked when the page comes back into view, when
 * the network comes back, and when the server refuses a request (refusalRecheck).
 */
export const accessRecheckMs = (known: boolean): number => (known ? 60_000 : 10_000)

/** The sign-in an access token belongs to (Supabase's session_id claim), or null. */
export function sessionIdOf(accessToken: string | null | undefined): string | null {
  try {
    const part = accessToken?.split('.')[1]
    if (!part) return null
    const claims = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { session_id?: unknown }
    return typeof claims.session_id === 'string' ? claims.session_id : null
  } catch {
    return null
  }
}

/** The server refused because of who is asking: no longer staff, a permission taken away, or switched off. */
export function isAccessRefusal(error: unknown): boolean {
  const e = error as { message?: string; code?: string } | null
  return /PERMISSION_DENIED|permission denied|staff only|MERCHANT_REQUIRED|ACCOUNT_DISABLED/i.test(`${e?.code ?? ''} ${e?.message ?? ''}`)
}

/**
 * After such a refusal, check the person's access again (at most once per `throttleMs`), so the pages show what the
 * server now allows. The access check itself never triggers it (no loop).
 */
export function refusalRecheck(invalidate: () => void, throttleMs = 5_000) {
  let last = Number.NEGATIVE_INFINITY
  return (error: unknown, queryKey?: readonly unknown[], now = Date.now()): boolean => {
    if (queryKey?.[0] === 'my-access' || !isAccessRefusal(error) || now - last < throttleMs) return false
    last = now
    invalidate()
    return true
  }
}
