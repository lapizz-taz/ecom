import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CircleCheck, Power, Trash2, Truck } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { LogoMark } from '@/components/brand/logo'
import { Field } from '@/components/common/field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/features/auth/auth-context'
import { formatMoney } from '@/lib/format'
import { toast } from '@/lib/toast'
import { listDeliveryZones } from '@/services/settings'
import {
  type ApprovalKind, type FeeOutcome, type OwnDeliverySettings, saveFeeRules, saveOwnDeliverySettings, setOwnDeliveryEnabled,
} from '@/services/own-delivery'
import { APPROVAL_KINDS, FEE_OUTCOMES } from './labels'
import { OD, useOwnDelivery } from './od-page'
import { FULLFILIO_DELIVERY, useTurnOnOwnDelivery } from './turn-on'

const KEY = ['own-delivery', 'settings']

function useSwitch() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ on, brand }: { on: boolean; brand?: string }) => setOwnDeliveryEnabled(on, brand),
    onSuccess: (s) => {
      qc.setQueryData(KEY, s)
      void qc.invalidateQueries({ queryKey: ['couriers'] })
      toast.success(s.enabled ? `${s.brand_name} is on` : 'Own Delivery is off. Parcels already out can still be finished.')
    },
  })
}

/** Asks the brand name before Own Delivery is switched on (it names the courier everywhere). */
function BrandDialog({ open, onClose, onSave, saving, initial }: { open: boolean; onClose: () => void; onSave: (name: string) => void; saving: boolean; initial: string }) {
  const [name, setName] = useState(initial)
  useEffect(() => { if (open) setName(initial) }, [open, initial])
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Name your delivery service</DialogTitle>
          <DialogDescription>Customers see this name on the label and the tracking page, and your store's fulfilment shows it as the courier.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2) onSave(name.trim()) }} className="space-y-4">
          <Field label="Brand name" htmlFor="od-brand" hint="2 to 60 characters. You can change it later.">
            <Input id="od-brand" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Deluxe Delivery" maxLength={60} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={saving || name.trim().length < 2}>Turn on</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The Own Delivery switch: on Settings → Couriers and at the top of Own Delivery → Settings. Shown only while the
 * platform has the feature on for this business.
 */
export function OwnDeliverySwitchCard({ compact }: { compact?: boolean }) {
  const { can } = useAuth()
  const settings = useOwnDelivery()
  const toggle = useSwitch()
  const [asking, setAsking] = useState(false)
  const s = settings.data
  if (!s?.feature) return null
  const manage = can('own_delivery.manage')
  return (
    <Card className="gap-3 p-5">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"><Truck className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">Own Delivery <Badge variant="neutral">Beta</Badge></p>
          <p className="text-[13px] text-muted-foreground">
            {s.enabled
              ? <>Your own riders deliver as <b className="font-medium text-foreground">{s.brand_name}</b>. Book it like any courier.</>
              : 'Deliver with your own riders under your own brand: rider app, scan to update, approvals, cash and a tracking page.'}
          </p>
          {compact && s.enabled && <Link to={OD} className="mt-1 inline-block text-[13px] text-brand hover:underline">Open Own Delivery</Link>}
        </div>
        <Switch checked={s.enabled} disabled={!manage || toggle.isPending} aria-label="Own Delivery"
          onCheckedChange={(on) => { if (on) setAsking(true); else toggle.mutate({ on: false }) }} />
      </div>
      <BrandDialog open={asking} onClose={() => setAsking(false)} saving={toggle.isPending} initial={s.brand_name ?? FULLFILIO_DELIVERY}
        onSave={(brand) => toggle.mutate({ on: true, brand }, { onSuccess: () => setAsking(false) })} />
    </Card>
  )
}

/**
 * Fullfilio Delivery on Settings → Courier Integration, beside Steadfast, Pathao and RedX: one click turns Own Delivery
 * on with everything set up (the courier, the brand name, tracking codes starting FF, the default rider fees and the
 * Delivery man role), then the next step is adding a rider. Shown only while the platform has the feature on.
 */
export function OwnDeliveryIntegrationCard() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const settings = useOwnDelivery()
  const s = settings.data
  const on = useTurnOnOwnDelivery()
  const off = useMutation({
    mutationFn: () => setOwnDeliveryEnabled(false),
    onSuccess: (next) => {
      qc.setQueryData(KEY, next)
      void qc.invalidateQueries({ queryKey: ['couriers'] })
      toast.success('Turned off. Parcels already out can still be finished.')
    },
  })
  if (!s?.feature) return null
  const manage = can('own_delivery.manage')
  const name = s.enabled ? s.brand_name || FULLFILIO_DELIVERY : FULLFILIO_DELIVERY
  return (
    <Card className="gap-3 p-5">
      <div className="flex items-center gap-3">
        <LogoMark className="size-10" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{name}</p>
          {s.enabled
            ? <p className="flex items-center gap-1 text-xs text-emerald-700"><CircleCheck className="size-3.5" /> On · your own riders</p>
            : <p className="text-xs text-muted-foreground">Not turned on · Beta</p>}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        {s.enabled
          ? 'Book it like any courier. Riders use the rider app; customers follow the parcel on its tracking page.'
          : 'Deliver with your own riders. Rider app, scan to update, cash and a tracking page, set up in one click.'}
      </p>
      {manage && (
        <div className="mt-auto flex flex-wrap gap-2">
          {s.enabled ? (
            <>
              <Button size="sm" variant="outline" asChild><Link to={OD}><ArrowRight /> Open</Link></Button>
              <Button size="sm" variant="ghost" onClick={() => off.mutate()} disabled={off.isPending}><Power /> Turn off</Button>
            </>
          ) : (
            <Button size="sm" onClick={() => on.mutate(s)} disabled={on.isPending}><Power /> {on.isPending ? 'Turning on…' : 'Turn on'}</Button>
          )}
        </div>
      )}
      {s.enabled && !manage && <Link to={OD} className="inline-flex items-center gap-1 text-[13px] text-brand hover:underline">Open Own Delivery <ArrowRight className="size-3.5" /></Link>}
    </Card>
  )
}

function Row({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-b py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {hint && <p className="text-[13px] text-muted-foreground">{hint}</p>}
      </div>
      <div className="shrink-0 sm:max-w-[55%]">{children}</div>
    </div>
  )
}

/** Everything a business sets for Own Delivery, saved together. */
export function OwnDeliverySettingsForm({ settings }: { settings: OwnDeliverySettings }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const manage = can('own_delivery.manage')
  const [draft, setDraft] = useState<OwnDeliverySettings>(settings)
  useEffect(() => setDraft(settings), [settings])
  const set = <K extends keyof OwnDeliverySettings>(k: K, v: OwnDeliverySettings[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const save = useMutation({
    mutationFn: () => saveOwnDeliverySettings({
      brand_name: draft.brand_name, brand_logo: draft.brand_logo || null, tracking_prefix: draft.tracking_prefix || null,
      max_attempts: draft.max_attempts, proof_required: draft.proof_required, approvals_enabled: draft.approvals_enabled,
      approval_types: draft.approval_types, dispatch_phone: draft.dispatch_phone || null, refusal_charge_source: draft.refusal_charge_source,
      refusal_charge_amount: draft.refusal_charge_amount, fee_mode: draft.fee_mode, show_rider_earnings: draft.show_rider_earnings,
      show_rider_on_tracking: draft.show_rider_on_tracking, show_store_name_on_tracking: draft.show_store_name_on_tracking,
      rider_cash_limit: draft.rider_cash_limit, extra_cost_per_parcel: draft.extra_cost_per_parcel, auto_assign_by_zone: draft.auto_assign_by_zone,
    }),
    onSuccess: (s) => { qc.setQueryData(KEY, s); void qc.invalidateQueries({ queryKey: ['couriers'] }); toast.success('Saved') },
  })
  const kind = (k: ApprovalKind, on: boolean) => set('approval_types', on ? [...new Set([...draft.approval_types, k])] : draft.approval_types.filter((x) => x !== k))

  return (
    <div className="space-y-4">
      <Card><CardContent>
        <h2 className="pt-1 text-sm font-medium text-muted-foreground">Brand</h2>
        <Row title="Brand name" hint="On labels, the tracking page and your store's fulfilment. Renaming renames the courier everywhere.">
          <Input value={draft.brand_name ?? ''} onChange={(e) => set('brand_name', e.target.value)} maxLength={60} disabled={!manage} className="sm:w-64" />
        </Row>
        <Row title="Logo" hint="An https link to your logo (square works best). Optional.">
          <Input value={draft.brand_logo ?? ''} onChange={(e) => set('brand_logo', e.target.value)} placeholder="https://…" disabled={!manage} className="sm:w-64" />
        </Row>
        <Row title="Tracking code letters" hint="2 to 4 letters in front of every tracking code, such as DD for DD7KQ3XM2A. Empty uses your brand's first letters.">
          <Input value={draft.tracking_prefix ?? ''} onChange={(e) => set('tracking_prefix', e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))} disabled={!manage} className="w-24 font-mono" />
        </Row>
        <Row title="Office phone" hint="The number riders call from the app.">
          <Input value={draft.dispatch_phone ?? ''} onChange={(e) => set('dispatch_phone', e.target.value)} placeholder="01XXXXXXXXX" inputMode="tel" disabled={!manage} className="sm:w-48" />
        </Row>
      </CardContent></Card>

      <Card><CardContent>
        <h2 className="pt-1 text-sm font-medium text-muted-foreground">Delivery</h2>
        <Row title="Delivery attempts" hint="After the last one, the next failure turns the parcel into a return (RTS).">
          <Select value={String(draft.max_attempts)} onValueChange={(v) => set('max_attempts', Number(v))} disabled={!manage}>
            <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
            <SelectContent>{[1, 2, 3, 4, 5].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
          </Select>
        </Row>
        <Row title="Photo proof" hint="Ask riders for a photo of the parcel at the door when they deliver.">
          <Switch checked={draft.proof_required === 'PHOTO'} onCheckedChange={(v) => set('proof_required', v ? 'PHOTO' : 'NONE')} disabled={!manage} />
        </Row>
        <Row title="Give parcels to riders by zone" hint="At booking, a parcel goes to an active rider who covers its delivery zone (the one with fewest parcels).">
          <Switch checked={draft.auto_assign_by_zone} onCheckedChange={(v) => set('auto_assign_by_zone', v)} disabled={!manage} />
        </Row>
        <Row title="Refusal charge" hint="What a rider collects when the customer refuses but pays the charge.">
          <div className="flex items-center gap-2">
            <Select value={draft.refusal_charge_source} onValueChange={(v) => set('refusal_charge_source', v as 'ZONE_CHARGE' | 'FIXED')} disabled={!manage}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ZONE_CHARGE">The zone's delivery charge</SelectItem>
                <SelectItem value="FIXED">A fixed amount</SelectItem>
              </SelectContent>
            </Select>
            {draft.refusal_charge_source === 'FIXED' && (
              <Input type="number" min={0} value={draft.refusal_charge_amount} onChange={(e) => set('refusal_charge_amount', Number(e.target.value))} className="w-24" disabled={!manage} />
            )}
          </div>
        </Row>
        <Row title="Extra cost per parcel" hint="Fuel, packing and the like, added to each parcel's delivery cost so profit per order stays right.">
          <Input type="number" min={0} value={draft.extra_cost_per_parcel} onChange={(e) => set('extra_cost_per_parcel', Number(e.target.value))} className="w-28" disabled={!manage} />
        </Row>
      </CardContent></Card>

      <Card><CardContent>
        <h2 className="pt-1 text-sm font-medium text-muted-foreground">Approvals</h2>
        <Row title="Riders ask the office first" hint="The chosen changes wait in Approvals; the rider sees “Waiting for approval” and can call the office.">
          <Switch checked={draft.approvals_enabled} onCheckedChange={(v) => set('approvals_enabled', v)} disabled={!manage} />
        </Row>
        {draft.approvals_enabled && (
          <div className="grid gap-2 py-3 sm:grid-cols-2">
            {(Object.keys(APPROVAL_KINDS) as ApprovalKind[]).map((k) => (
              <label key={k} className="flex items-start gap-2 rounded-md border p-2.5 text-sm">
                <Checkbox checked={draft.approval_types.includes(k)} onCheckedChange={(v) => kind(k, v === true)} disabled={!manage} className="mt-0.5" />
                <span><span className="font-medium">{APPROVAL_KINDS[k].label}</span><span className="block text-[13px] text-muted-foreground">{APPROVAL_KINDS[k].hint}</span></span>
              </label>
            ))}
          </div>
        )}
      </CardContent></Card>

      <Card><CardContent>
        <h2 className="pt-1 text-sm font-medium text-muted-foreground">Riders and cash</h2>
        <Row title="Rider fees" hint={draft.fee_mode === 'KEEP_FROM_CASH' ? 'Riders keep their unpaid fees from the cash at each handover.' : 'Fees stay payable and are paid later (for example weekly).'}>
          <Select value={draft.fee_mode} onValueChange={(v) => set('fee_mode', v as 'KEEP_FROM_CASH' | 'PAY_SEPARATELY')} disabled={!manage}>
            <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="KEEP_FROM_CASH">Kept from the cash</SelectItem>
              <SelectItem value="PAY_SEPARATELY">Paid separately</SelectItem>
            </SelectContent>
          </Select>
        </Row>
        <Row title="Cash limit per rider" hint="A rider holding this much gets no new parcels until they hand over. Empty means no limit; a rider's own limit wins.">
          <Input type="number" min={0} value={draft.rider_cash_limit ?? ''} onChange={(e) => set('rider_cash_limit', e.target.value === '' ? null : Number(e.target.value))} className="w-28" disabled={!manage} />
        </Row>
        <Row title="Show riders their earnings" hint="Off: riders see only the cash they hold.">
          <Switch checked={draft.show_rider_earnings} onCheckedChange={(v) => set('show_rider_earnings', v)} disabled={!manage} />
        </Row>
      </CardContent></Card>

      <Card><CardContent>
        <h2 className="pt-1 text-sm font-medium text-muted-foreground">Tracking page</h2>
        <Row title="Show your store's name" hint="Off: customers see only your delivery brand.">
          <Switch checked={draft.show_store_name_on_tracking} onCheckedChange={(v) => set('show_store_name_on_tracking', v)} disabled={!manage} />
        </Row>
        <Row title="Show the rider while out for delivery" hint="Their first name and phone, so the customer can call.">
          <Switch checked={draft.show_rider_on_tracking} onCheckedChange={(v) => set('show_rider_on_tracking', v)} disabled={!manage} />
        </Row>
      </CardContent></Card>

      {manage && (
        <div className="flex justify-end"><Button onClick={() => save.mutate()} disabled={save.isPending}>Save settings</Button></div>
      )}
      <FeeRules settings={settings} />
    </div>
  )
}

/** Rider fees per outcome, for all zones or one zone (the zone's own fee wins). */
function FeeRules({ settings }: { settings: OwnDeliverySettings }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const manage = can('own_delivery.manage')
  const zones = useQuery({ queryKey: ['delivery-zones'], queryFn: listDeliveryZones })
  const [adding, setAdding] = useState<{ outcome: FeeOutcome; zone_id: string; amount: string }>({ outcome: 'DELIVERED', zone_id: '', amount: '' })
  const save = useMutation({
    mutationFn: saveFeeRules,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: KEY }); toast.success('Fees saved') },
  })
  return (
    <Card><CardContent>
      <h2 className="pt-1 text-sm font-medium text-muted-foreground">Rider fees</h2>
      <p className="mb-2 text-[13px] text-muted-foreground">What a rider earns for each outcome. A rider's own fee (on the Riders page) wins over these.</p>
      <ul className="divide-y">
        {settings.fee_rules.map((r) => (
          <li key={r.id} className="flex items-center gap-3 py-2 text-sm">
            <span className="min-w-0 flex-1">{FEE_OUTCOMES[r.outcome]} <span className="text-muted-foreground">· {r.zone ?? 'All zones'}</span></span>
            <span className="font-mono tabular-nums">{formatMoney(r.amount)}</span>
            {manage && (
              <Button size="icon-sm" variant="ghost" aria-label="Remove fee" onClick={() => save.mutate([{ outcome: r.outcome, zone_id: r.zone_id, amount: r.amount, remove: true }])}>
                <Trash2 />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {manage && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault()
          if (adding.amount === '') return
          save.mutate([{ outcome: adding.outcome, zone_id: adding.zone_id || null, amount: Number(adding.amount) }], { onSuccess: () => setAdding((a) => ({ ...a, amount: '' })) })
        }}>
          <Select value={adding.outcome} onValueChange={(v) => setAdding((a) => ({ ...a, outcome: v as FeeOutcome }))}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>{(Object.keys(FEE_OUTCOMES) as FeeOutcome[]).map((o) => <SelectItem key={o} value={o}>{FEE_OUTCOMES[o]}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={adding.zone_id || 'all'} onValueChange={(v) => setAdding((a) => ({ ...a, zone_id: v === 'all' ? '' : v }))}>
            <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All zones</SelectItem>
              {(zones.data ?? []).map((z) => <SelectItem key={z.id} value={z.id}>{z.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input type="number" min={0} placeholder="৳" value={adding.amount} onChange={(e) => setAdding((a) => ({ ...a, amount: e.target.value }))} className="w-24" />
          <Button type="submit" size="sm" variant="outline" disabled={save.isPending}>Set fee</Button>
        </form>
      )}
    </CardContent></Card>
  )
}
