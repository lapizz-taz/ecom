import { useSyncExternalStore } from 'react'
import { toUserMessage } from '@/lib/errors'
import { type OutcomeInput, type RiderResult, riderLogCall, riderRecordOutcome, uploadProofPhoto } from '@/services/own-delivery'

// What a rider records without a signal waits on the phone (IndexedDB) and goes when the signal is back. Each entry has
// its own event key, made on the phone, so sending it twice records it once (the server answers DUPLICATE).
// Each entry belongs to the sign-in that made it (owner: user and business). Another rider signed in on the same phone
// never sees, sends or uploads it; it waits until its own rider signs in again (security audit run 7, finding 147).

export interface QueuedOutcome {
  event_key: string
  /** The sign-in that recorded it: "<user id>:<business id>". Set by enqueue. */
  owner?: string
  kind: 'outcome'
  shipment_id: string
  order_number: string
  p: OutcomeInput
  /** A proof photo not uploaded yet; once uploaded its path goes into p.photo_path. */
  photo?: Blob
  created_at: number
  /** Set when the server refused it for a reason a retry will not fix (the rider sees it and can drop it). */
  error?: string
}
export interface QueuedCall {
  event_key: string
  owner?: string
  kind: 'call'
  shipment_id: string
  order_number: string
  created_at: number
  error?: string
}
export type QueuedItem = QueuedOutcome | QueuedCall

export function newEventKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

// ---------------------------------------------------------------- storage (IndexedDB, or memory when the phone has none)
const DB = 'fullfilio-rider'
const STORE = 'queue'
const memory = new Map<string, QueuedItem>()

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'event_key' })
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch { resolve(null) }
  })
}
let dbPromise: Promise<IDBDatabase | null> | null = null
const db = () => (dbPromise ??= open())

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const d = await db()
  if (!d) return undefined
  return new Promise((resolve, reject) => {
    const req = run(d.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

// ---------------------------------------------------------------- whose entries these are
let owner: string | null = null
/** "<user id>:<business id>" for the rider signed in now, or null while nobody is. */
export const ownerKey = (userId?: string | null, merchantId?: string | null) => (userId && merchantId ? `${userId}:${merchantId}` : null)
/** Entries recorded by another sign-in (or by an older app without an owner) are never shown or sent. */
export const belongsTo = (item: Pick<QueuedItem, 'owner'>, who: string | null) => who !== null && item.owner === who

async function stored(): Promise<QueuedItem[]> {
  const rows = (await tx('readonly', (s) => s.getAll() as IDBRequest<QueuedItem[]>).catch(() => undefined)) ?? [...memory.values()]
  return rows.sort((a, b) => a.created_at - b.created_at)
}
async function all(): Promise<QueuedItem[]> {
  return (await stored()).filter((i) => belongsTo(i, owner))
}
async function put(item: QueuedItem) {
  memory.set(item.event_key, item)
  await tx('readwrite', (s) => s.put(item)).catch(() => undefined)
}
async function remove(key: string) {
  memory.delete(key)
  await tx('readwrite', (s) => s.delete(key)).catch(() => undefined)
}

// ---------------------------------------------------------------- state the screens read
interface QueueState { items: QueuedItem[]; sending: boolean }
let state: QueueState = { items: [], sending: false }
const listeners = new Set<() => void>()
function set(next: Partial<QueueState>) { state = { ...state, ...next }; listeners.forEach((l) => l()) }
async function refresh() { set({ items: await all() }) }

export function useRiderQueue() {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, () => state, () => state)
}

/** True for a failure that a later try may fix: no signal, a slow server, an expired sign-in. */
export function isTransient(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  const message = String((error as { message?: string })?.message ?? error ?? '')
  return /Failed to fetch|NetworkError|Load failed|fetch failed|network|timeout|JWT expired|invalid jwt|503|502|504/i.test(message)
}

/** Keeps an outcome on the phone and tries to send it at once (resolves once that try is over). */
export async function enqueue(item: QueuedItem): Promise<void> {
  if (!owner) throw new Error('PERMISSION_DENIED: sign in again before recording a delivery')
  await put({ ...item, owner })
  await refresh()
  await flush()
}

/** Whether an entry is still waiting on the phone (not sent yet, or refused). */
export const queuedItem = (key: string) => state.items.find((i) => i.event_key === key)

export async function dropQueued(key: string) {
  await remove(key)
  await refresh()
}

/** What happened to the last outcome sent for each parcel (the screens show "sent for approval"). */
export const lastResults = new Map<string, RiderResult>()

/** Sends what waits, oldest first; stops at the first failure a retry may fix. Returns how many went. */
export async function flush(): Promise<number> {
  if (state.sending) return 0
  set({ sending: true })
  let sent = 0
  try {
    const who = owner
    for (const item of await all()) {
      if (item.error) continue
      // The sign-in changed while this run was sending: stop, the next run sends for the new rider.
      if (owner !== who || !belongsTo(item, owner)) break
      try {
        if (item.kind === 'call') {
          await riderLogCall(item.shipment_id)
        } else {
          if (item.photo && !item.p.photo_path) {
            const path = await uploadProofPhoto(item.shipment_id, item.photo)
            item.p = { ...item.p, photo_path: path }
            delete item.photo
            await put(item)
          }
          const res = await riderRecordOutcome(item.shipment_id, { ...item.p, event_key: item.event_key })
          lastResults.set(item.shipment_id, res)
        }
        await remove(item.event_key)
        sent += 1
      } catch (error) {
        if (isTransient(error)) break
        await put({ ...item, error: toUserMessage(error) })
      }
    }
  } finally {
    set({ sending: false })
    await refresh()
  }
  return sent
}

/**
 * Loads what the signed-in rider left waiting and sends it whenever the signal comes back (and every 30 seconds while
 * the app is open). `who` is ownerKey(user, business); entries of any other sign-in stay on the phone, unseen.
 */
export function startQueue(who: string, onSent?: () => void): () => void {
  owner = who
  const run = () => { void flush().then((n) => { if (n > 0) onSent?.() }) }
  void refresh().then(run)
  window.addEventListener('online', run)
  const timer = window.setInterval(run, 30_000)
  return () => {
    window.removeEventListener('online', run)
    window.clearInterval(timer)
    if (owner === who) { owner = null; set({ items: [] }) }
  }
}

/** A photo made smaller on the phone (at most 1280 px, JPEG) before it is kept or sent. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8))
    return blob ?? file
  } catch {
    return file
  }
}
