/**
 * What a signed-in person leaves in this browser that the next person must not see: recent order searches
 * (customers' phones and names) and the AI test chats (real order lookups). Removed at sign-out (#62, #149).
 */
const EXACT = ['fullfilio.order-search.recent']
const PREFIXES = ['ai-test-chat:']

export function forgetDeviceData(storage: Pick<Storage, 'length' | 'key' | 'removeItem'> | null = safeLocalStorage()): void {
  if (!storage) return
  try {
    const doomed: string[] = []
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (k && (EXACT.includes(k) || PREFIXES.some((p) => k.startsWith(p)))) doomed.push(k)
    }
    for (const k of doomed) storage.removeItem(k)
  } catch {
    // Storage blocked: nothing was kept there either.
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}
