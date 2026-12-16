import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/features/auth/auth-context'
import { usePackingFeatures } from '@/features/warehouse/packing-features'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { type PackingFeatures, savePackingFeatures } from '@/services/warehouse'

/**
 * Settings → Packing (16 Dec 2026, the owner): Packing mode and the Warehouse map, each on or off for the store, saved as
 * it is switched. Off takes it out of the menu and its page says so; racks, places and everything set up stay as they are.
 */
export function PackingSettings() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const features = usePackingFeatures()
  const canEdit = can('settings.manage')
  const save = useMutation({
    mutationFn: (p: Partial<PackingFeatures>) => savePackingFeatures(p),
    onSuccess: (v) => {
      void qc.invalidateQueries({ queryKey: ['settings'] })
      toast.success(`Packing mode ${v.packing_mode ? 'on' : 'off'} · Warehouse map ${v.warehouse_map ? 'on' : 'off'}`)
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const rows = [
    {
      key: 'packing_mode' as const, on: features.packing, label: 'Packing mode', to: '/admin/packing', page: 'Approved Orders → Packing',
      hint: 'Packers take approved orders one at a time on the phone, with each product’s picture, how many and where it sits, then mark it Ready to ship.',
    },
    {
      key: 'warehouse_map' as const, on: features.warehouse, label: 'Warehouse map', to: '/admin/warehouse', page: 'Inventory → Warehouse Map',
      hint: 'Your racks and shelves in 3D, and which rack, shelf and side each product is on. Packing shows the place on each item.',
    },
  ]
  return (
    <section className="pb-5">
      <div className="px-5 pt-5 sm:px-7">
        <h2 className="text-[15px] font-medium tracking-[-0.01em]">Packing</h2>
        <p className="mt-0.5 max-w-[68ch] text-[13px] text-muted-foreground">
          Turn these on or off for your store. Turning one off hides it from the menu; nothing you set up is deleted.
        </p>
      </div>
      <div className="mt-2 px-5 sm:px-7">
        {rows.map((r) => (
          <div key={r.key} className="setting-row flex items-center justify-between gap-6 border-b border-separator py-3.5 last:border-b-0">
            <label htmlFor={`packing-${r.key}`} className="min-w-0 text-sm">
              {r.label}
              <span className="mt-0.5 block max-w-[60ch] text-[13px] text-muted-foreground">{r.hint}</span>
              {r.on && <Link to={r.to} className="mt-1 inline-block text-[13px] text-brand hover:underline">Open {r.page}</Link>}
            </label>
            <Switch id={`packing-${r.key}`} checked={r.on} disabled={!canEdit || save.isPending || features.loading}
              onCheckedChange={(v) => save.mutate({ [r.key]: v })} className="shrink-0" />
          </div>
        ))}
        {!canEdit && <p className="pt-3 text-[13px] text-muted-foreground">Only the owner or a manager can change these.</p>}
      </div>
    </section>
  )
}
