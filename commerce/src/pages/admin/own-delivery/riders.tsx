import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bike, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { type Column, DataTable } from '@/components/common/data-table'
import { Field } from '@/components/common/field'
import { Money } from '@/components/common/money'
import { EmptyState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { FEE_OUTCOMES, VEHICLES } from '@/features/own-delivery/labels'
import { OdPage, useOwnDelivery } from '@/features/own-delivery/od-page'
import { toast } from '@/lib/toast'
import { type FeeOutcome, type Rider, riders, saveRider, type Vehicle } from '@/services/own-delivery'
import { listDeliveryZones } from '@/services/settings'
import { listStaffUsers } from '@/services/users'

type Draft = Partial<Rider> & { name: string }
/** "Mirpur, Kazipara" or one per line → ["Mirpur", "Kazipara"]. */
const splitAreas = (text: string) => [...new Set(text.split(/[,\n]/).map((a) => a.trim()).filter(Boolean))]
const blank: Draft = { name: '', phone: '', vehicle: 'BIKE', zone_ids: [], areas: [], is_active: true, cash_limit: null, fee_overrides: {}, note: '', profile_id: null }

/** Riders and pickup men: their login (a staff user with the Delivery man role) or none, zones, fees and cash limit. */
export default function OwnRidersPage() {
  const { can } = useAuth()
  const active = !!useOwnDelivery().data?.active
  const list = useQuery({ queryKey: ['own-delivery', 'riders'], queryFn: riders, enabled: active })
  const [editing, setEditing] = useState<Draft | null>(null)
  const manage = can('own_delivery.manage')
  const zoneNames = useQuery({ queryKey: ['delivery-zones'], queryFn: listDeliveryZones, enabled: active }).data ?? []
  const columns: Column<Rider>[] = [
    { key: 'name', header: 'Rider', primary: true, cell: (r) => <span><span className="font-medium">{r.name}</span>{!r.is_active && <Badge variant="neutral" className="ml-2">off</Badge>}<span className="block font-mono text-xs text-muted-foreground">{r.phone ?? 'No phone'}</span></span> },
    { key: 'login', header: 'Login', cell: (r) => r.login ?? <span className="text-muted-foreground">No login (office records for them)</span> },
    { key: 'areas', header: 'Areas', cell: (r) => (r.areas?.length || r.zone_ids?.length)
      ? <span className="text-[13px]">{[...(r.areas ?? []), ...(zoneNames.length ? r.zone_ids.map((id) => zoneNames.find((z) => z.id === id)?.name).filter(Boolean) as string[] : [])].join(', ')}</span>
      : <span className="text-muted-foreground">Not set</span> },
    { key: 'vehicle', header: 'Vehicle', hideOnMobile: true, cell: (r) => VEHICLES[r.vehicle] },
    { key: 'out', header: 'Out now', align: 'right', cell: (r) => <span className="tabular-nums">{r.parcels_out}</span> },
    // Riders' cash needs the Cash permission (the server leaves it out otherwise).
    ...(can('own_delivery.cash') ? [{ key: 'cash', header: 'Cash with them', align: 'right' as const, cell: (r: Rider) => <Money value={r.cash_with_rider ?? 0} /> }] : []),
  ]
  return (
    <OdPage title="Riders" actions={manage && <Button size="sm" onClick={() => setEditing({ ...blank })}><Plus /> Add rider</Button>}>
      <DataTable columns={columns} rows={list.data} rowKey={(r) => r.id} loading={list.isLoading} error={list.error} onRetry={() => void list.refetch()}
        onRowClick={manage ? (r) => setEditing({ ...r }) : undefined}
        empty={<EmptyState icon={<Bike />} title="No riders yet" description="Add your delivery men and pickup men. Give them a staff login with the Delivery man role so they can use the rider app." />} />
      <RiderDialog draft={editing} onClose={() => setEditing(null)} />
    </OdPage>
  )
}

function RiderDialog({ draft, onClose }: { draft: Draft | null; onClose: () => void }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const [d, setD] = useState<Draft>(blank)
  const [areasText, setAreasText] = useState('')
  useEffect(() => { if (draft) { setD({ ...blank, ...draft }); setAreasText((draft.areas ?? []).join(', ')) } }, [draft])
  const zones = useQuery({ queryKey: ['delivery-zones'], queryFn: listDeliveryZones, enabled: !!draft })
  const staff = useQuery({ queryKey: ['staff-users'], queryFn: listStaffUsers, enabled: !!draft && can('users.manage'), retry: false })
  const deliveryMen = (staff.data ?? []).filter((u) => u.roles?.code === 'DELIVERY_MAN' && u.is_active)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }))
  const save = useMutation({
    mutationFn: () => saveRider({ ...d, areas: splitAreas(areasText), phone: d.phone || null, note: d.note || null }),
    onSuccess: () => { toast.success('Rider saved'); void qc.invalidateQueries({ queryKey: ['own-delivery'] }); onClose() },
  })
  const fee = (o: FeeOutcome, v: string) => setD((x) => {
    const next = { ...(x.fee_overrides ?? {}) }
    if (v === '') delete next[o]; else next[o] = Number(v)
    return { ...x, fee_overrides: next }
  })
  return (
    <Dialog open={draft !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{d.id ? 'Edit rider' : 'Add rider'}</DialogTitle>
          <DialogDescription>Riders see only their own parcels, the customer's name, phone and address, and the amount to collect.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required><Input value={d.name} onChange={(e) => set('name', e.target.value)} maxLength={80} /></Field>
            <Field label="Phone"><Input value={d.phone ?? ''} onChange={(e) => set('phone', e.target.value)} inputMode="tel" placeholder="01XXXXXXXXX" /></Field>
          </div>
          <Field label="Login" hint={can('users.manage') ? 'A staff user with the Delivery man role (Users & roles). Without one, the office records for this rider.' : 'Only someone who manages users can link a login.'}>
            <Select value={d.profile_id ?? 'none'} onValueChange={(v) => set('profile_id', v === 'none' ? null : v)} disabled={!can('users.manage')}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No login</SelectItem>
                {d.profile_id && !deliveryMen.some((u) => u.id === d.profile_id) && <SelectItem value={d.profile_id}>{d.login ?? 'Linked login'}</SelectItem>}
                {deliveryMen.map((u) => <SelectItem key={u.id} value={u.id}>{u.full_name || u.email}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Vehicle">
              <Select value={d.vehicle ?? 'BIKE'} onValueChange={(v) => set('vehicle', v as Vehicle)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{(Object.keys(VEHICLES) as Vehicle[]).map((v) => <SelectItem key={v} value={v}>{VEHICLES[v]}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label="Cash limit" hint="Empty uses the business's limit. 0 means no limit.">
              <Input type="number" min={0} value={d.cash_limit ?? ''} onChange={(e) => set('cash_limit', e.target.value === '' ? null : Number(e.target.value))} />
            </Field>
          </div>
          <Field label="Areas" hint="Comma separated, e.g. Mirpur, Kazipara, Shewrapara, Senpara. Orders whose area or address names one go to this rider when booked.">
            <Input value={areasText} onChange={(e) => setAreasText(e.target.value)} onBlur={() => set('areas', splitAreas(areasText))} placeholder="Mirpur, Kazipara, Shewrapara" />
          </Field>
          <Field label="Whole zones" hint="Every order in a zone you tick goes to this rider (an area match comes first).">
            <div className="grid gap-1.5 sm:grid-cols-2">
              {(zones.data ?? []).map((z) => (
                <label key={z.id} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={(d.zone_ids ?? []).includes(z.id)}
                    onCheckedChange={(v) => set('zone_ids', v === true ? [...(d.zone_ids ?? []), z.id] : (d.zone_ids ?? []).filter((x) => x !== z.id))} />
                  {z.name}
                </label>
              ))}
            </div>
          </Field>
          <Field label="This rider's own fees" hint="Empty uses the business's fees.">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(Object.keys(FEE_OUTCOMES) as FeeOutcome[]).map((o) => (
                <label key={o} className="text-xs text-muted-foreground">{FEE_OUTCOMES[o]}
                  <Input type="number" min={0} value={d.fee_overrides?.[o] ?? ''} onChange={(e) => fee(o, e.target.value)} className="mt-1 h-8" />
                </label>
              ))}
            </div>
          </Field>
          <Field label="Note"><Textarea rows={2} value={d.note ?? ''} onChange={(e) => set('note', e.target.value)} maxLength={500} /></Field>
          <label className="flex items-center justify-between gap-3 text-sm"><span>Active</span><Switch checked={d.is_active ?? true} onCheckedChange={(v) => set('is_active', v)} /></label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || d.name.trim().length < 1}>Save rider</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
