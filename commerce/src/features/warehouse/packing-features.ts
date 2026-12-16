import { useQuery } from '@tanstack/react-query'
import { getSettings } from '@/services/settings'

/**
 * Settings → Packing (16 Dec 2026, the owner): whether Packing mode and the Warehouse map are on for this store. Read from
 * the store's settings ('packing'); nothing saved, or the settings not readable, means on (both were live for every store).
 */
export function usePackingFeatures() {
  const q = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: 60_000 })
  const v = (q.data?.packing ?? {}) as { packing_mode?: unknown; warehouse_map?: unknown }
  return { loading: q.isLoading, packing: v.packing_mode !== false, warehouse: v.warehouse_map !== false }
}
