import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, PackageOpen, XCircle } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Card, CardContent } from '@/components/ui/card'
import { REASONS } from '@/features/own-delivery/labels'
import { OD, OdPage, useOwnDelivery } from '@/features/own-delivery/od-page'
import { ScanBox } from '@/features/own-delivery/scan-box'
import { timeAgo } from '@/lib/format'
import { scanParcel } from '@/services/orders'
import { type OwnParcel, ownParcels } from '@/services/own-delivery'

/**
 * Parcels coming back (RTS), per rider. Scanning one here receives it with the office's usual return scan, so the stock
 * comes back exactly as for any courier. Returns older than two days are listed as missing.
 */
export default function OwnReturnsPage() {
  const active = !!useOwnDelivery().data?.active
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['own-delivery', 'parcels', 'returns'], queryFn: () => ownParcels({ stage: 'RTS', limit: 200 }), enabled: active })
  const [log, setLog] = useState<Array<{ at: number; code: string; ok: boolean; text: string }>>([])
  const receive = useMutation({
    mutationFn: (code: string) => scanParcel(code, 'RETURNED'),
    onSuccess: (r, code) => {
      const ok = !['ERROR', 'NOT_FOUND'].includes(String((r as { result?: string }).result ?? ''))
      setLog((l) => [{ at: Date.now(), code, ok, text: String((r as { message?: string }).message ?? (ok ? 'Received' : 'Not received')) }, ...l].slice(0, 30))
      void qc.invalidateQueries({ queryKey: ['own-delivery'] })
    },
  })
  const byRider = useMemo(() => {
    const m = new Map<string, OwnParcel[]>()
    for (const p of list.data?.rows ?? []) m.set(p.rider ?? 'No rider', [...(m.get(p.rider ?? 'No rider') ?? []), p])
    return [...m.entries()]
  }, [list.data])
  const missing = (p: OwnParcel) => Date.now() - new Date(p.updated_at).getTime() > 2 * 86_400_000

  return (
    <OdPage title="Returns">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-3">
          {list.isLoading ? <LoadingState /> : list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} />
            : !byRider.length ? <EmptyState icon={<PackageOpen />} title="Nothing coming back" description="Refused parcels and parcels past their last attempt show here until they are scanned back." />
            : byRider.map(([rider, parcels]) => (
              <Card key={rider}><CardContent>
                <h2 className="pt-1 text-sm font-medium">{rider} <span className="font-normal text-muted-foreground">· {parcels.length}</span></h2>
                <ul className="mt-2 divide-y">
                  {parcels.map((p) => (
                    <li key={p.shipment_id} className="flex items-center gap-3 py-2 text-sm">
                      <Link to={`${OD}/parcels/${p.shipment_id}`} className="font-mono hover:underline">{p.tracking_code}</Link>
                      <span className="min-w-0 flex-1 truncate">{p.customer_name} · {p.last_reason ? REASONS[p.last_reason] : 'Returning'}{p.return_type === 'PAID' ? ' · charge paid' : ''}</span>
                      <span className={missing(p) ? 'text-xs font-medium text-red-700' : 'text-xs text-muted-foreground'}>{missing(p) ? `Missing · ${timeAgo(p.updated_at)}` : timeAgo(p.updated_at)}</span>
                    </li>
                  ))}
                </ul>
              </CardContent></Card>
            ))}
        </div>
        <Card className="h-fit"><CardContent className="space-y-3">
          <h2 className="pt-1 text-sm font-medium">Receive by scan</h2>
          <ScanBox onCode={(c) => receive.mutate(c)} disabled={receive.isPending} />
          <ul className="divide-y text-sm">
            {log.map((l) => (
              <li key={l.at} className="flex items-start gap-2 py-2">
                {l.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-red-600" />}
                <span><span className="font-mono">{l.code}</span> · {l.text}</span>
              </li>
            ))}
          </ul>
        </CardContent></Card>
      </div>
    </OdPage>
  )
}
