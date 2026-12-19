import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from '@/lib/toast'
import { Field } from '@/components/common/field'
import { FormDialog } from '@/components/common/form-dialog'
import { Money } from '@/components/common/money'
import { EmptyState, LoadingState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { BrandLogoFor } from '@/components/brand/brand-logo'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { listCouriers } from '@/services/couriers'
import { deleteDeliveryZone, type DeliveryZone, listDeliveryZones, saveDeliveryZone } from '@/services/settings'
import { NumberSetting, SettingCard, SettingRow, useSettingDraft } from './setting-form'

const splitList = (v: string) => v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean)
const titleCase = (d: string) => d.replace(/\b\p{Ll}/gu, (c) => c.toUpperCase())

/** "1" → "1 day", "1-2" → "1–2 days"; text that already says days (or anything else) stays as written. */
export function daysText(value: string) {
  const v = value.trim()
  if (/^\d+$/.test(v)) return `${v} ${v === '1' ? 'day' : 'days'}`
  if (/^\d+\s*[-–]\s*\d+$/.test(v)) return `${v.replace(/\s*[-–]\s*/, '–')} days`
  return v
}

export function DeliverySettings() {
  return (
    <div className="grid gap-4">
      <PreferredCourier />
      <DeliveryZones />
      <DeliveryOptions />
    </div>
  )
}

function DeliveryZones() {
  const { can } = useAuth()
  const queryClient = useQueryClient()
  const zones = useQuery({ queryKey: ['delivery-zones'], queryFn: listDeliveryZones })
  const [editing, setEditing] = useState<Partial<DeliveryZone> | null>(null)
  const remove = useMutation({
    mutationFn: deleteDeliveryZone,
    onSuccess: () => { toast.success('Zone deleted'); void queryClient.invalidateQueries({ queryKey: ['delivery-zones'] }) },
  })
  const canEdit = can('settings.manage')
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Delivery zones</CardTitle>
        <CardDescription>Charges by district or area. The most specific match wins (area, then district, then the default zone). Return charge is used for advance calculations.</CardDescription>
        {canEdit && <CardAction><Button size="sm" onClick={() => setEditing({ is_active: true, charge: 0, return_charge: 0, sort_order: (zones.data?.length ?? 0) * 10 })}><Plus /> Add zone</Button></CardAction>}
      </CardHeader>
      <CardContent>
        {zones.isLoading ? <LoadingState /> : !zones.data?.length ? <EmptyState title="No delivery zones" description="Add at least a default zone so checkout can price delivery." /> : (
          <ul className="divide-y">
            {zones.data.map((z) => (
              <li key={z.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 py-3 text-sm">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 font-medium">
                    <span className="min-w-0 break-words">{z.name}</span>
                    {z.is_default && <Badge variant="info">Default</Badge>}
                    {!z.is_active && <Badge variant="neutral">Off</Badge>}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                    {z.districts.length ? z.districts.map(titleCase).join(', ') : z.is_default ? 'Everywhere else' : 'No districts'}
                    {z.areas.length ? ` · areas: ${z.areas.join(', ')}` : ''}
                  </p>
                </div>
                {canEdit ? (
                  <div className="flex gap-1">
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${z.name}`} onClick={() => setEditing(z)}><Pencil /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label={`Delete ${z.name}`} onClick={() => confirm(`Delete zone ${z.name}?`) && remove.mutate(z.id)}><Trash2 /></Button>
                  </div>
                ) : <span />}
                <dl className="col-span-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
                  <div className="flex gap-1.5"><dt className="text-muted-foreground">Delivery</dt><dd className="font-mono tabular-nums text-foreground"><Money value={z.charge} /></dd></div>
                  <div className="flex gap-1.5"><dt className="text-muted-foreground">Return</dt><dd className="font-mono tabular-nums text-foreground"><Money value={z.return_charge} /></dd></div>
                  {z.estimated_days && <div className="flex gap-1.5"><dt className="text-muted-foreground">Time</dt><dd className="text-foreground">{daysText(z.estimated_days)}</dd></div>}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <ZoneDialog value={editing} onClose={() => setEditing(null)} onSaved={() => void queryClient.invalidateQueries({ queryKey: ['delivery-zones'] })} />
    </Card>
  )
}

function ZoneDialog({ value, onClose, onSaved }: { value: Partial<DeliveryZone> | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: '', districts: '', areas: '', charge: '0', return_charge: '0', estimated_days: '', is_default: false, is_active: true, sort_order: '0' })
  useEffect(() => {
    if (value) setForm({
      name: value.name ?? '', districts: (value.districts ?? []).join(', '), areas: (value.areas ?? []).join(', '),
      charge: String(value.charge ?? 0), return_charge: String(value.return_charge ?? 0), estimated_days: value.estimated_days ?? '',
      is_default: value.is_default ?? false, is_active: value.is_active ?? true, sort_order: String(value.sort_order ?? 0),
    })
  }, [value])
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))
  const invalid = !form.name.trim() || !(Number(form.charge) >= 0) || !(Number(form.return_charge) >= 0) || (!form.is_default && !form.districts.trim() && !form.areas.trim())
  const save = useMutation({
    mutationFn: () => saveDeliveryZone({
      id: value?.id, name: form.name.trim(), districts: splitList(form.districts), areas: splitList(form.areas),
      charge: Number(form.charge), return_charge: Number(form.return_charge), estimated_days: form.estimated_days.trim() || null,
      is_default: form.is_default, is_active: form.is_active, sort_order: Number(form.sort_order) || 0,
    }),
    onSuccess: () => { toast.success('Zone saved'); onClose(); onSaved() },
  })
  return (
    <FormDialog open={value !== null} onOpenChange={(o) => !o && onClose()} title={value?.id ? 'Edit zone' : 'New delivery zone'} submitLabel="Save"
      busy={save.isPending} disabled={invalid} onSubmit={() => save.mutate()}>
      <Field label="Name" htmlFor="z-name" required><Input id="z-name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Inside Dhaka" /></Field>
      <Field label="Districts" htmlFor="z-districts" hint="Comma separated. Leave empty only for the default zone.">
        <Textarea id="z-districts" rows={2} value={form.districts} onChange={(e) => set({ districts: e.target.value })} />
      </Field>
      <Field label="Areas" htmlFor="z-areas" hint="Optional thana/area names for finer pricing inside a district">
        <Input id="z-areas" value={form.areas} onChange={(e) => set({ areas: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Field label="Delivery charge" htmlFor="z-charge" required><Input id="z-charge" type="number" min="0" step="1" inputMode="numeric" value={form.charge} onChange={(e) => set({ charge: e.target.value })} /></Field>
        <Field label="Return charge" htmlFor="z-return"><Input id="z-return" type="number" min="0" step="1" inputMode="numeric" value={form.return_charge} onChange={(e) => set({ return_charge: e.target.value })} /></Field>
        <Field label="Delivery time" htmlFor="z-days" hint="Days, e.g. 1-2" className="col-span-2 sm:col-span-1"><Input id="z-days" value={form.estimated_days} onChange={(e) => set({ estimated_days: e.target.value })} placeholder="1-2" /></Field>
      </div>
      <div className="flex flex-wrap items-center gap-6">
        <label className="flex items-center gap-2 text-sm"><Switch checked={form.is_default} onCheckedChange={(v) => set({ is_default: v })} /> Default zone</label>
        <label className="flex items-center gap-2 text-sm"><Switch checked={form.is_active} onCheckedChange={(v) => set({ is_active: v })} /> Active</label>
      </div>
    </FormDialog>
  )
}

interface DeliveryMethod { code: string; name: string; extra_charge: number; active: boolean }

/**
 * Two fixed methods: Standard (always on, no extra) and Express (the shop turns it on and sets its extra charge).
 * Every store uses Fullfilio's full list of 64 districts; neither the methods' codes nor the list is shown here,
 * and the server keeps both whatever is sent (admin_update_setting).
 */
export function fixedMethods(methods: DeliveryMethod[] | undefined, express: { active?: boolean; extra_charge?: number } = {}): DeliveryMethod[] {
  const old = (methods ?? []).find((m) => m.code === 'express')
  return [
    { code: 'standard', name: 'Standard delivery', extra_charge: 0, active: true },
    {
      code: 'express', name: 'Express delivery',
      extra_charge: Math.max(0, Number(express.extra_charge ?? old?.extra_charge ?? 60) || 0),
      active: express.active ?? old?.active ?? false,
    },
  ]
}

function DeliveryOptions() {
  const s = useSettingDraft('delivery')
  const express = fixedMethods(s.get(['methods']) as DeliveryMethod[] | undefined)[1]
  const setExpress = (patch: { active?: boolean; extra_charge?: number }) =>
    s.set(['methods'], fixedMethods(s.get(['methods']) as DeliveryMethod[] | undefined, { ...express, ...patch }))
  return (
    <SettingCard setting={s} title="Delivery options"
      description="Standard delivery is always offered at the zone charge. Orders can go to any of Bangladesh's 64 districts.">
      <div className="setting-row flex items-center justify-between gap-6 border-b border-separator py-3.5">
        <label htmlFor="set-express" className="min-w-0 text-sm">
          Offer express delivery
          <span className="mt-0.5 block max-w-[60ch] text-[13px] text-muted-foreground">Customers can choose it at checkout for an extra charge on top of the zone charge</span>
        </label>
        <Switch id="set-express" checked={express.active} onCheckedChange={(v) => setExpress({ active: v })} className="shrink-0" />
      </div>
      {express.active && (
        <SettingRow label="Express extra charge" hint="Added to the zone charge" htmlFor="set-express-charge">
          <Input id="set-express-charge" type="number" min="0" step="1" inputMode="numeric" value={express.extra_charge}
            onChange={(e) => setExpress({ extra_charge: Number(e.target.value) || 0 })} />
        </SettingRow>
      )}
      <NumberSetting s={s} path={['free_delivery_threshold']} label="Free delivery over" min={0} hint="Order subtotal that unlocks free delivery. 0 turns it off." />
    </SettingCard>
  )
}

/**
 * The courier the booking window starts on (19 Dec 2026, the owner: "if we select Pathao, the default option will come
 * Pathao"): settings.couriers.default_courier_id. Any connected courier, Fullfilio Delivery too; "Ask each time" clears it.
 */
function PreferredCourier() {
  const s = useSettingDraft('couriers')
  const couriers = useQuery({ queryKey: ['couriers', 'active'], queryFn: () => listCouriers(true) })
  const bookable = (couriers.data ?? []).filter((c) => c.api_enabled)
  const value = (s.get(['default_courier_id']) as string | null | undefined) ?? ''
  const gone = value !== '' && couriers.data && !bookable.some((c) => c.id === value)
  return (
    <SettingCard setting={s} title="Preferred courier"
      description="Book courier opens on this courier. You can still pick another one each time you book.">
      <SettingRow label="Book with" htmlFor="set-preferred-courier"
        hint={gone ? 'This courier is no longer connected, so the booking window starts on the first connected courier.' : 'Steadfast, Pathao, RedX, Carrybee or Fullfilio Delivery, once connected'}>
        <Select value={value || 'none'} onValueChange={(v) => s.set(['default_courier_id'], v === 'none' ? null : v)} disabled={!s.canEdit}>
          <SelectTrigger id="set-preferred-courier" className="w-full border-transparent bg-muted shadow-none"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Ask each time</SelectItem>
            {bookable.map((c) => (
              <SelectItem key={c.id} value={c.id}><span className="flex items-center gap-2"><BrandLogoFor value={c.provider} size={16} />{c.name}</span></SelectItem>
            ))}
            {gone && <SelectItem value={value}>A courier no longer connected</SelectItem>}
          </SelectContent>
        </Select>
      </SettingRow>
    </SettingCard>
  )
}
