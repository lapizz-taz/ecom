import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { refresher } from '@/lib/batch'
import { supabase } from '@/lib/supabase'

type Table = 'orders' | 'production_orders' | 'inventory' | 'finance_transactions'

/**
 * Invalidates queries when a table changes. Realtime is used only for tables
 * where live updates matter (see migration 1000). RLS still applies: users
 * receive changes only for rows they may read. Changes are coalesced: the first refetches soon, a stream of
 * row events (bulk actions, courier syncs) at most once every 15 seconds, and a hidden tab once it is shown again
 * (error #16103: twice a second per open tab timed the database out).
 */
export function useRealtimeInvalidate(table: Table, queryKeys: unknown[][], enabled = true) {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!enabled) return
    const changes = refresher(() => {
      for (const key of queryKeys) void queryClient.invalidateQueries({ queryKey: key })
    })
    const channel = supabase
      .channel(`rt-${table}-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table }, () => changes.push())
      .subscribe()
    return () => {
      changes.cancel()
      void supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, enabled, queryClient, JSON.stringify(queryKeys)])
}
