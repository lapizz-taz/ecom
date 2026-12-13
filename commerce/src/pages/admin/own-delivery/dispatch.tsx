import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Printer, Wallet, XCircle } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Field } from '@/components/common/field'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { ErrorState, LoadingState } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PARCEL_STATUS } from '@/features/own-delivery/labels'
import { OdPage, useOwnDelivery } from '@/features/own-delivery/od-page'
import { printRunSheet, ScanBox } from '@/features/own-delivery/scan-box'
import { useUrlState } from '@/hooks/use-url-state'
import { formatMoney } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { dispatchAssign, dispatchScan, handoverPreview, type OwnParcel, ownParcels, riders, type ScanResult } from '@/services/own-delivery'

type Logged = ScanResult & { at: number; code: string }

/** Give parcels to riders: grouped by zone with bulk assign, or scan them one after another into a rider's run. */
export default function OwnDispatchPage() {
  const s = useOwnDelivery().data
  const active = !!s?.active
  const qc = useQueryClient()
  const [state, update] = useUrlState({ mode: 'list', rider: '' })
  const people = useQuery({ queryKey: ['own-delivery', 'riders'], queryFn: riders, enabled: active })
  const waiting = useQuery({
    queryKey: ['own-delivery', 'dispatch-list'],
    enabled: active,
    queryFn: async () => {
      const lists = await Promise.all(['BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'FAILED', 'ON_HOLD'].map((stage) => ownParcels({ stage, limit: 200 })))
      return lists.flatMap((l) => l.rows)
    },
  })
  const out = useQuery({
    queryKey: ['own-delivery', 'parcels', 'out', state.rider],
    enabled: active && !!state.rider,
    queryFn: () => ownParcels({ stage: 'OUT_FOR_DELIVERY', rider_id: state.rider, limit: 200 }),
  })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [log, setLog] = useState<Logged[]>([])
  const [override, setOverride] = useState<{ kind: 'scan'; code: string } | { kind: 'assign' } | null>(null)
  const [reason, setReason] = useState('')
  const refresh = () => void qc.invalidateQueries({ queryKey: ['own-delivery'] })
  const rider = people.data?.find((r) => r.id === state.rider)
  // A limit of ৳0 (or none) means no limit: riders always collect cash, so only a limit above 0 holds one back.
  const limit = Number(rider?.cash_limit || s?.rider_cash_limit || 0)
  const overLimit = !!rider && limit > 0 && Number(rider.cash_with_rider) >= limit
  // What the chosen rider holds now, has earned and hands over (the same figures as Cash → Receive).
  const money = useQuery({
    queryKey: ['own-delivery', 'handover-preview', state.rider],
    enabled: active && !!state.rider,
    queryFn: () => handoverPreview(state.rider),
  })
  const m = money.data

  const assign = useMutation({
    mutationFn: (why?: string) => dispatchAssign([...selected], state.rider, why),
    onSuccess: (r) => {
      if (r.assigned) toast.success(`${r.assigned} given to ${rider?.name}`)
      if (r.not_printed) toast.error(`${r.not_printed} not given: print ${r.not_printed === 1 ? 'its label' : 'their labels'} first`)
      else if (r.skipped) toast.info(`${r.skipped} skipped (already out or finished)`)
      setSelected(new Set()); setOverride(null); refresh()
    },
    onError: (e) => { if (String((e as Error).message).includes('over the')) setOverride({ kind: 'assign' }) },
    meta: { silent: true },
  })
  const scan = useMutation({
    mutationFn: ({ code, why }: { code: string; why?: string }) => dispatchScan(code, state.rider, 'OUT', why),
    onSuccess: (r, { code }) => {
      setLog((l) => [{ ...r, code, at: Date.now() }, ...l].slice(0, 50))
      if (r.result === 'CASH_LIMIT') setOverride({ kind: 'scan', code })
      else setOverride(null)
      if (r.result === 'OK') refresh()
    },
  })

  const byZone = useMemo(() => {
    const groups = new Map<string, OwnParcel[]>()
    for (const p of waiting.data ?? []) {
      const k = p.zone ?? 'No zone'
      groups.set(k, [...(groups.get(k) ?? []), p])
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [waiting.data])
  const toggle = (id: string, on: boolean) => setSelected((cur) => { const n = new Set(cur); if (on) n.add(id); else n.delete(id); return n })

  return (
    <OdPage title="Dispatch">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Rider" className="w-56">
          <Select value={state.rider || undefined} onValueChange={(v) => update({ rider: v })}>
            <SelectTrigger><SelectValue placeholder="Choose a rider" /></SelectTrigger>
            <SelectContent>{(people.data ?? []).filter((r) => r.is_active).map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        <div className="flex gap-1 pb-0.5">
          {[['list', 'By zone'], ['scan', 'Scan']].map(([v, label]) => (
            <button key={v} type="button" onClick={() => update({ mode: v })}
              className={cn('rounded-md px-2.5 py-1.5 text-[13px]', state.mode === v ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60')}>{label}</button>
          ))}
        </div>
        {rider && (
          <Button variant="outline" size="sm" className="ml-auto" disabled={!out.data?.rows.length}
            onClick={() => void printRunSheet(s?.brand_name ?? 'Own Delivery', rider.name, out.data?.rows ?? [])}>
            <Printer /> Run sheet ({out.data?.rows.length ?? 0})
          </Button>
        )}
      </div>
      {rider && overLimit && (
        <p className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="size-4 shrink-0" /> {rider.name} holds {formatMoney(rider.cash_with_rider)}, over the {formatMoney(limit)} cash limit. Receive a handover first, or give a reason to send them anyway.
        </p>
      )}
      {rider && m && (
        <div className="space-y-2">
          <StatGroup>
            <StatCard label={`Cash with ${rider.name}`} value={formatMoney(m.cash_with_rider)} hint="Collected, not handed over yet" />
            <StatCard label="Their earnings" value={formatMoney(m.unpaid_fees)}
              hint={m.fee_mode === 'KEEP_FROM_CASH' ? `Not paid yet · ${formatMoney(m.fees_to_keep)} kept from the cash` : 'Not paid yet · you pay these separately'} />
            <StatCard label="They hand over" value={formatMoney(m.expected)} hint={m.fee_mode === 'KEEP_FROM_CASH' ? 'Cash less their earnings' : 'All the cash they collected'} />
            <StatCard label="Parcels with them" value={String(out.data?.rows.length ?? rider.parcels_out ?? 0)} hint={m.returns.length ? `${m.returns.length} to return to you` : 'Out for delivery now'} />
          </StatGroup>
          {(m.cash_with_rider > 0 || m.returns.length > 0) && (
            <Button size="sm" variant="outline" asChild><Link to="/admin/own-delivery/cash"><Wallet /> Receive cash from {rider.name}</Link></Button>
          )}
        </div>
      )}

      {state.mode === 'scan' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card><CardContent className="space-y-3">
            <p className="pt-1 text-sm text-muted-foreground">{rider ? `Each parcel you scan goes out for delivery with ${rider.name}.` : 'Choose the rider first.'}</p>
            <ScanBox disabled={!rider || scan.isPending} onCode={(code) => scan.mutate({ code })} />
          </CardContent></Card>
          <Card><CardContent>
            <h2 className="pt-1 text-sm font-medium">Scanned</h2>
            {log.length ? (
              <ul className="mt-2 divide-y text-sm">
                {log.map((l) => (
                  <li key={l.at} className="flex items-start gap-2 py-2">
                    {l.result === 'OK' || l.result === 'ALREADY' ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-red-600" />}
                    <span className="min-w-0 flex-1"><span className="font-mono">{l.parcel?.tracking_code ?? l.code}</span> · {l.message}
                      {l.parcel && <span className="block text-xs text-muted-foreground">{l.parcel.customer_name} · {[l.parcel.area, l.parcel.district].filter(Boolean).join(', ')}</span>}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="py-3 text-[13px] text-muted-foreground">Nothing scanned yet.</p>}
          </CardContent></Card>
        </div>
      ) : waiting.isLoading ? <LoadingState /> : waiting.error ? <ErrorState error={waiting.error} onRetry={() => void waiting.refetch()} /> : (
        <div className="space-y-3">
          {selected.size > 0 && (
            <div className="sticky top-16 z-10 flex items-center gap-2 rounded-md border bg-card px-3 py-2 shadow-sm">
              <span className="flex-1 text-sm">{selected.size} selected</span>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
              <Button size="sm" disabled={!rider || assign.isPending} onClick={() => assign.mutate(undefined)}>{rider ? `Give to ${rider.name}` : 'Choose a rider'}</Button>
            </div>
          )}
          {byZone.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Every parcel is with a rider.</p>}
          {byZone.map(([zone, parcels]) => (
            <Card key={zone}><CardContent>
              <label className="flex items-center gap-2 pt-1 text-sm font-medium">
                <Checkbox checked={parcels.every((p) => selected.has(p.shipment_id))}
                  onCheckedChange={(v) => parcels.forEach((p) => toggle(p.shipment_id, v === true))} />
                {zone} <span className="font-normal text-muted-foreground">· {parcels.length}</span>
              </label>
              <ul className="mt-2 divide-y">
                {parcels.map((p) => (
                  <li key={p.shipment_id} className="flex items-center gap-3 py-2 text-sm">
                    <Checkbox checked={selected.has(p.shipment_id)} onCheckedChange={(v) => toggle(p.shipment_id, v === true)} aria-label={`Select ${p.tracking_code}`} />
                    <span className="min-w-0 flex-1"><span className="font-mono">{p.tracking_code}</span> · {p.customer_name}
                      <span className="block text-xs text-muted-foreground">{[p.area, p.district].filter(Boolean).join(', ')}{p.rider ? ` · for ${p.rider}` : ' · no rider for this area'}{p.next_attempt_on ? ` · due ${p.next_attempt_on}` : ''}</span></span>
                    {p.label_printed === false && <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800">Print first</span>}
                    <StatusBadge value={p.status} map={PARCEL_STATUS} />
                    <span className="w-20 text-right font-mono tabular-nums">{formatMoney(Math.max(0, Number(p.collect_amount) - Number(p.collected_amount)))}</span>
                  </li>
                ))}
              </ul>
            </CardContent></Card>
          ))}
        </div>
      )}

      <Dialog open={override !== null} onOpenChange={(o) => !o && setOverride(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Over the cash limit</DialogTitle>
            <DialogDescription>{rider?.name} holds {formatMoney(rider?.cash_with_rider)}, over the {formatMoney(limit)} limit. Send them anyway? Your reason is kept in the audit log.</DialogDescription>
          </DialogHeader>
          <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Last parcel on the way back" />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOverride(null)}>Cancel</Button>
            <Button disabled={reason.trim().length < 3} onClick={() => {
              if (override?.kind === 'scan') scan.mutate({ code: override.code, why: reason })
              else assign.mutate(reason)
              setReason('')
            }}>Send anyway</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </OdPage>
  )
}
