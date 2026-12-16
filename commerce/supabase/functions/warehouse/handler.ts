// The warehouse map's AI rack photos (SQL 34, 16 Dec 2026).
//   scan   a rack photo already saved (warehouse_photo_add) → the store's products the AI model sees on it, with the
//          shelf and a mark on the photo, for the team to check and save. inventory.adjust; counted against the
//          store's 200 scans a month, only while the store's switch and Super Admin's feature are on.
import { z } from 'zod'
import { handle, HttpError, json, readJson } from '../_shared/http.ts'
import { parse } from '../_shared/schemas.ts'
import { adminClient, requireStaff, rpc } from '../_shared/supabase.ts'
import { DEFAULT_MODEL, GeminiError } from '../_shared/ai/gemini.ts'
import { productImage } from '../_shared/ai/media.ts'
import { geminiFor } from '../_shared/ai/runner.ts'
import { type CatalogItem, scanRack } from '../_shared/warehouse/scan.ts'

const Input = z.object({ action: z.literal('scan'), photo_id: z.string().uuid() })

interface SavedPhoto { id: string; rack_id: string; image: string; rack: string; shelves: number }

export default handle(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED')
  const input = parse(Input, await readJson(req))
  const staff = await requireStaff(req, 'inventory.adjust')
  const photo = await rpc<SavedPhoto | null>(staff.client, 'warehouse_photo', { p_id: input.photo_id })
  if (!photo) throw new HttpError(404, 'That photo was not found', 'NOT_FOUND')
  // Refuses when the feature or the store's switch is off, or the month's scans are used.
  const scan = await rpc<string>(staff.client, 'warehouse_ai_begin', { p_rack: photo.rack_id })
  const finish = (found: number, error?: string) => rpc(staff.client, 'warehouse_ai_finish', { p_scan: scan, p_found: found, p_error: error ?? null }).catch(() => null)

  const g = await geminiFor(adminClient(), DEFAULT_MODEL).catch(() => null)
  if (!g) {
    await finish(0, 'No AI model')
    throw new HttpError(422, 'The AI model is not connected. Please contact Fullfilio support.', 'AI_UNAVAILABLE')
  }
  const m = /^data:(image\/jpeg);base64,(.+)$/.exec(photo.image)
  if (!m) {
    await finish(0, 'Unreadable photo')
    throw new HttpError(422, 'This photo could not be read. Take it again.', 'VALIDATION')
  }
  const catalog = await rpc<CatalogItem[]>(staff.client, 'warehouse_catalog', {})
  try {
    const result = await scanRack(g, { mime: m[1], data: m[2] }, { name: photo.rack, shelves: photo.shelves }, catalog, (url) => productImage(url))
    await finish(result.found.length)
    return json(req, { ...result, photo_id: photo.id, rack_id: photo.rack_id })
  } catch (e) {
    await finish(0, e instanceof Error ? e.message : String(e))
    if (e instanceof GeminiError) throw new HttpError(e.retryable ? 503 : 422, `The AI could not read the photo: ${e.message}`, 'AI_UNAVAILABLE')
    throw e
  }
})
