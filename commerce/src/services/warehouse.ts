// Packing mode, the warehouse map and AI rack photos (SQL 34, 16 Dec 2026).
import { invokeFunction } from '@/lib/functions'
import { fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'

const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never)
  if (error) throw error
  return fromJson<T>(data)
}

export interface Box { x: number; y: number; w: number; h: number }

export interface Place {
  id: string
  rack_id: string
  rack: string
  shelf: number | null
  shelves?: number
  note?: string | null
  photo_id?: string | null
  box?: Box | null
}

// ---------------------------------------------------------------- packing mode
export interface PackItem { id: string; name: string; variant: string | null; sku: string | null; quantity: number; image: string | null; location: Place | null }
export interface PackOrder {
  id: string
  order_number: string
  status: string
  customer_name: string
  district: string | null
  total: number
  cod: number
  note: string | null
  confirmed_at: string | null
  label_printed: boolean
  courier: string | null
  packing: { user_id: string | null; name: string | null; mine: boolean; since: string } | null
  items: PackItem[]
}
export interface PackQueue { orders: PackOrder[]; waiting: number; label_first: boolean }

export const packingQueue = () => rpc<PackQueue>('packing_queue', { p_limit: 60 })
export const packingClaim = (orderId: string, force = false) =>
  rpc<{ ok: boolean; name?: string; since?: string }>('packing_claim', { p_order: orderId, p_force: force })
export const packingRelease = (orderId: string) => rpc<null>('packing_release', { p_order: orderId })
export const packingDone = (orderId: string) =>
  rpc<{ result: 'OK' | 'ALREADY'; message: string; order_number: string; status: string }>('packing_done', { p_order: orderId })

// ---------------------------------------------------------------- the warehouse map
export interface Rack { id: string; name: string; x: number; y: number; w: number; d: number; shelves: number; note: string | null; products: number; photo_id: string | null }
export interface WarehouseView {
  racks: Rack[]
  placed: number
  products: number
  ai: { feature: boolean; on: boolean; used: number; limit: number }
  can_edit: boolean
  can_switch: boolean
}
export interface RackItem {
  id: string
  product_id: string
  variant_id: string | null
  name: string
  variant: string | null
  sku: string | null
  image: string | null
  shelf: number | null
  note: string | null
  photo_id: string | null
  box: Box | null
  source: 'STAFF' | 'AI'
  updated_by_name: string | null
  updated_at: string
}
export interface RackDetail {
  rack: Omit<Rack, 'products' | 'photo_id'>
  photo: { id: string; image: string; width: number; height: number; created_at: string } | null
  photos: number
  items: RackItem[]
}
export interface SearchHit {
  product_id: string
  name: string
  sku: string | null
  image: string | null
  location: Place | null
  variants: Array<{ id: string; title: string; sku: string | null; location: Place | null }>
}
export interface PlaceInput { product_id: string; variant_id?: string | null; rack_id: string; shelf?: number | null; note?: string | null; photo_id?: string | null; box?: Box | null; source?: 'STAFF' | 'AI'; confidence?: number }

export const warehouseView = () => rpc<WarehouseView>('warehouse_view')
export const saveRack = (r: Partial<Rack> & { name?: string }) => rpc<Rack>('warehouse_rack_save', { p: r })
export const deleteRack = (id: string) => rpc<null>('warehouse_rack_delete', { p_id: id })
export const rackDetail = (id: string) => rpc<RackDetail>('warehouse_rack_detail', { p_id: id })
export const addRackPhoto = (rackId: string, image: string, width: number, height: number) =>
  rpc<{ id: string }>('warehouse_photo_add', { p_rack: rackId, p_image: image, p_width: width, p_height: height })
export const savePlaces = (items: PlaceInput[]) => rpc<{ saved: number }>('warehouse_locations_save', { p_items: items })
export const deletePlace = (id: string) => rpc<null>('warehouse_location_delete', { p_id: id })
export const searchWarehouse = (q: string) => rpc<SearchHit[]>('warehouse_search', { p_query: q, p_limit: 20 })
export const setWarehouseAi = (on: boolean) => rpc<{ on: boolean }>('warehouse_ai_save', { p_on: on })

export interface AiFind {
  product_id: string
  variant_id: string | null
  name: string
  variant: string | null
  image: string | null
  shelf: number | null
  box: Box | null
  confidence: number
  checked: boolean
}
export const scanRackPhoto = (photoId: string) =>
  invokeFunction<{ description: string; found: AiFind[]; photo_id: string; rack_id: string }>('warehouse', { action: 'scan', photo_id: photoId })

/**
 * A photo from the camera made small enough to keep (longest side 1600 px, JPEG): the data URL and its size.
 * The database keeps up to about 650 KB; a photo still larger is made smaller again.
 */
export async function shrinkPhoto(file: Blob): Promise<{ image: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(file)
  let side = 1600
  for (let i = 0; i < 4; i++) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(50, Math.round(bitmap.width * scale))
    const height = Math.max(50, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
    const image = canvas.toDataURL('image/jpeg', 0.8)
    if (image.length <= 880_000) return { image, width, height }
    side = Math.round(side * 0.75)
  }
  throw new Error('This photo is too large. Take it again a little further away.')
}

/** One saved rack photo (to show where a product was marked on it). */
export const rackPhoto = (id: string) =>
  rpc<{ id: string; rack_id: string; image: string; width: number; height: number; rack: string; shelves: number } | null>('warehouse_photo', { p_id: id })
