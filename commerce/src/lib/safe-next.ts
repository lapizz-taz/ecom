// Where a sign-in page sends the person afterwards (?next=…): only a page of this site.
//
// "/\evil.example", "/<tab>/evil.example" and "/%5Cevil.example" all start with one slash, yet a browser or Clerk
// reads them as another site (a backslash counts as a slash, tabs and new lines are dropped). So a backslash, a
// control character or a second leading slash, written plainly or percent-encoded, sends the person to the
// fallback instead (N-u030, X-749fe8a892).

const UNSAFE = /[\\\u0000-\u001f\u007f]/

export function safeNext(next: string | null | undefined, fallback: string, prefix = '/'): string {
  if (!next || next.length > 2000) return fallback
  let decoded: string
  try {
    decoded = decodeURIComponent(next)
  } catch {
    return fallback
  }
  for (const s of [next, decoded]) {
    if (!s.startsWith('/') || s.startsWith('//') || UNSAFE.test(s)) return fallback
  }
  try {
    if (new URL(next, 'https://here.invalid').origin !== 'https://here.invalid') return fallback
  } catch {
    return fallback
  }
  return next.startsWith(prefix) ? next : fallback
}
