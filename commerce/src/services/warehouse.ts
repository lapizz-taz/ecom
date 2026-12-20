// Packing mode and the warehouse map (SQL 34, 16 Dec 2026).
import { fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'

const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never)
  if (error) throw error
  return fromJson<T>(data)
}

/** Where on the shelf (SQL 35); null: anywhere on it. Left and right as the rack is seen on the map. */
export type Side = 'LEFT' | 'MIDDLE' | 'RIGHT'

export interface Place {
  id: string
  rack_id: string
  rack: string
  shelf: number | null
  side?: Side | null
  /** Exactly where on the shelf (SQL 37): 0 = left end, 1 = right end; 0 = back, 1 = front. Null: not set. */
  pos_x?: number | null
  pos_y?: number | null
  shelves?: number
  note?: string | null
}

// ---------------------------------------------------------------- packing mode
export interface PackItem { id: string; name: string; variant: string | null; sku: string | null; barcode?: string | null; quantity: number; image: string | null; location: Place | null }
/** Where the order's label came in its print run (SQL 38): label 3 of 40, printed then, as listed / by SKU / by product. */
export interface PackSerial { pos: number; of: number; at: string; sort: 'LISTED' | 'INVOICE' | 'SKU' | 'PRODUCT' }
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
  serial?: PackSerial | null
}
export interface PackQueue { orders: PackOrder[]; waiting: number; label_first: boolean }

export const packingQueue = () => rpc<PackQueue>('packing_queue', { p_limit: 150 })
/** A scanned label or parcel barcode: its order and whether it can be packed now (SQL 38). */
export const packingFind = (code: string) =>
  rpc<{ result: 'PACK' | 'NOT_PACKABLE' | 'NOT_FOUND'; code: string; order_id?: string; order_number?: string; status?: string }>('packing_find', { p_code: code })
export const packingClaim = (orderId: string, force = false) =>
  rpc<{ ok: boolean; name?: string; since?: string }>('packing_claim', { p_order: orderId, p_force: force })
export const packingRelease = (orderId: string) => rpc<null>('packing_release', { p_order: orderId })
export const packingDone = (orderId: string) =>
  rpc<{ result: 'OK' | 'ALREADY'; message: string; order_number: string; status: string }>('packing_done', { p_order: orderId })

// ---------------------------------------------------------------- the warehouse map
export interface Rack { id: string; name: string; x: number; y: number; w: number; d: number; shelves: number; note: string | null; products: number }
export interface WarehouseView {
  racks: Rack[]
  placed: number
  products: number
  can_edit: boolean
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
  side?: Side | null
  pos_x?: number | null
  pos_y?: number | null
  note: string | null
  updated_by_name: string | null
  updated_at: string
}
export interface RackDetail {
  rack: Omit<Rack, 'products'>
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
export interface PlaceInput { product_id: string; variant_id?: string | null; rack_id: string; shelf?: number | null; side?: Side | null; note?: string | null }

export const warehouseView = () => rpc<WarehouseView>('warehouse_view')
export const saveRack = (r: Partial<Rack> & { name?: string }) => rpc<Rack>('warehouse_rack_save', { p: r })
export const deleteRack = (id: string) => rpc<null>('warehouse_rack_delete', { p_id: id })
export const rackDetail = (id: string) => rpc<RackDetail>('warehouse_rack_detail', { p_id: id })
export const savePlaces = (items: PlaceInput[]) => rpc<{ saved: number }>('warehouse_locations_save', { p_items: items })
/** "Shelf from above": a product dragged to its spot on the shelf; the side follows the spot (SQL 37). */
export const placeItem = (id: string, x: number, y: number) =>
  rpc<{ id: string; shelf: number | null; side: Side | null; pos_x: number; pos_y: number }>('warehouse_location_place', { p_id: id, p_x: x, p_y: y })
export const deletePlace = (id: string) => rpc<null>('warehouse_location_delete', { p_id: id })
export const searchWarehouse = (q: string) => rpc<SearchHit[]>('warehouse_search', { p_query: q, p_limit: 20 })


// ---------------------------------------------------------------- Settings → Packing (SQL 36)
/** Packing mode and the Warehouse map on or off; a store with nothing saved has both on. */
export interface PackingFeatures { packing_mode: boolean; warehouse_map: boolean }
export const savePackingFeatures = (p: Partial<PackingFeatures>) => rpc<PackingFeatures>('packing_settings_save', { p })
