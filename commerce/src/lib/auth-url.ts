// Which sign-in links in the address may sign this browser in (X-728427ea3d).
//
// Supabase's e-mailed links (confirm the address, reset the password, an invitation) land on a few pages with the
// session in the fragment. Anyone can write such a fragment with their own session, so without a check a link
// could sign a shopper in as someone else, and the shopper's orders would then go to that account. A session
// from the address is taken only:
//   * on the pages our e-mails link to,
//   * for an e-mailed link (its type says so), and
//   * when this browser is not signed in already (a link never replaces the person's own sign-in).
// An error in the address (an expired link) is always read, so the page can say what went wrong.

/** The pages Supabase's e-mails send people to (authRedirect in auth-links.ts and the callers). */
const LANDING = ['/account', '/start/finish', '/reset-password', '/admin/reset-password']
const EMAIL_TYPES = new Set(['signup', 'recovery', 'invite', 'magiclink', 'email_change', 'email'])

/** The path without a store's /s/<name> prefix. */
function pagePath(pathname: string): string {
  const path = pathname.replace(/^\/s\/[^/]+(?=\/)/, '').replace(/\/+$/, '')
  return path || '/'
}

/** True when this browser already holds a Supabase session. */
export function hasStoredSession(storage: Pick<Storage, 'length' | 'key' | 'getItem'> | null | undefined): boolean {
  if (!storage) return false
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (!key || !/^sb-.+-auth-token$/.test(key)) continue
      const raw = storage.getItem(key)
      if (raw && raw.includes('access_token')) return true
    }
  } catch {
    // Storage blocked: treat as not signed in.
  }
  return false
}

export function acceptAuthCallback(
  url: URL,
  params: Record<string, string>,
  storage: Pick<Storage, 'length' | 'key' | 'getItem'> | null | undefined = typeof window === 'undefined' ? null : safeLocalStorage(),
): boolean {
  if (!params.access_token) return Boolean(params.error || params.error_description || params.error_code)
  if (!LANDING.includes(pagePath(url.pathname))) return false
  if (!EMAIL_TYPES.has(params.type ?? '')) return false
  return !hasStoredSession(storage)
}

function safeLocalStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}
