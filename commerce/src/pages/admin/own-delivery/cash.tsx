import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Wallet } from 'lucide-react'
import { useEffect, useState } from 'react'
import { type Column, DataTable } from '@/components/common/data-table'
import { Field } from '@/components/common/field'
import { Money } from '@/components/common/money'
import { EmptyState, LoadingState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { CASH_KINDS } from '@/features/own-delivery/labels'
import { OdPage, useOwnDelivery } from '@/features/own-delivery/od-page'
import { ScanBox } from '@/features/own-delivery/scan-box'
import { formatDateTime, formatMoney, timeAgo, toNumber } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  adjustRiderCash, handoverPreview, payRiderFees, receiveHandover, riderBalances, type RiderBalance, riderCashHistory,
} from '@/services/own-delivery'

/** Riders' cash: what each one holds, receiving a handover with the returns, history, adjustments and fee payments. */
export default function OwnCashPage() {
  const active = !!useOwnDelivery().data?.active
  const balances = useQuery({ queryKey: ['own-delivery', 'balances'], queryFn: riderBalances, enabled: active })
  const [handover, setHandover] = useState<RiderBalance | null>(null)
  const [history, setHistory] = useState<RiderBalance | null>(null)
  const columns: Column<RiderBalance>[] = [
    { key: 'name', header: 'Rider', primary: true, cell: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'balance', header: 'Cash with them', align: 'right', cell: (r) => <Money value={r.balance} className={toNumber(r.balance) < 0 ? 'text-emerald-700' : undefined} /> },
    { key: 'today', header: 'Collected today', align: 'right', hideOnMobile: true, cell: (r) => <Money value={r.collected_today} muted /> },
    { key: 'returns', header: 'Returns with them', align: 'right', cell: (r) => <span className="tabular-nums">{r.returns_with_rider}</span> },
    { key: 'fees', header: 'Unpaid fees', align: 'right', hideOnMobile: true, cell: (r) => <Money value={r.unpaid_fees} muted /> },
    { key: 'last', header: 'Last handover', hideOnMobile: true, cell: (r) => r.last_handover ? <span>{timeAgo(r.last_handover.at)}{toNumber(r.last_handover.difference) !== 0 && <span className={cn('block text-xs', toNumber(r.last_handover.difference) < 0 ? 'text-red-700' : 'text-emerald-700')}>{formatMoney(r.last_handover.difference, { signed: true })}</span>}</span> : <span className="text-muted-foreground">Never</span> },
    { key: 'act', header: '', align: 'right', cell: (r) => (
      <span className="flex justify-end gap-1">
        <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setHistory(r) }}>History</Button>
        <Button size="sm" onClick={(e) => { e.stopPropagation(); setHandover(r) }}>Receive</Button>
      </span>
    ) },
  ]
  return (
    <OdPage title="Cash">
      <DataTable columns={columns} rows={balances.data} rowKey={(r) => r.rider_id} loading={balances.isLoading} error={balances.error}
        onRetry={() => void balances.refetch()}
        empty={<EmptyState icon={<Wallet />} title="No riders yet" description="Riders' cash shows here once they start delivering." />} />
      {handover && <HandoverDialog rider={handover} onClose={() => setHandover(null)} />}
      {history && <HistoryDialog rider={history} onClose={() => setHistory(null)} />}
    </OdPage>
  )
}

function HandoverDialog({ rider, onClose }: { rider: RiderBalance; onClose: () => void }) {
  const qc = useQueryClient()
  const preview = useQuery({ queryKey: ['own-delivery', 'handover-preview', rider.rider_id], queryFn: () => handoverPreview(rider.rider_id) })
  const [received, setReceived] = useState('')
  const [note, setNote] = useState('')
  const [codes, setCodes] = useState<string[]>([])
  useEffect(() => { if (preview.data) setReceived(String(Math.max(0, toNumber(preview.data.expected)))) }, [preview.data])
  const p = preview.data
  const diff = p ? toNumber(received) - toNumber(p.expected) : 0
  const save = useMutation({
    mutationFn: () => receiveHandover(rider.rider_id, toNumber(received), codes, note || undefined),
    onSuccess: (r) => {
      toast.success(toNumber(r.difference) === 0 ? 'Handover received' : `Received · ${formatMoney(Math.abs(toNumber(r.difference)))} ${toNumber(r.difference) < 0 ? 'short, kept on the balance' : 'over'}`)
      void qc.invalidateQueries({ queryKey: ['own-delivery'] })
      onClose()
    },
  })
  const scanned = (code: string) => {
    const c = code.toUpperCase().replace(/\s/g, '')
    if (!p?.returns.some((r) => r.tracking_code === c)) { toast.error(`${c} is not one of ${rider.name}'s returns`); return }
    setCodes((x) => [...new Set([...x, c])])
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Receive handover from {rider.name}</DialogTitle>
          <DialogDescription>Count the cash and scan the returns. A difference stays on the rider's balance.</DialogDescription>
        </DialogHeader>
        {!p ? <LoadingState /> : (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-2 rounded-md border p-3 text-sm">
              <dt className="text-muted-foreground">Cash with the rider</dt><dd className="text-right font-mono">{formatMoney(p.cash_with_rider)}</dd>
              {p.fee_mode === 'KEEP_FROM_CASH' && <><dt className="text-muted-foreground">Fees they keep</dt><dd className="text-right font-mono">−{formatMoney(p.fees_to_keep)}</dd></>}
              <dt className="font-medium">Expected</dt><dd className="text-right font-mono font-medium">{formatMoney(p.expected)}</dd>
              {p.fee_mode === 'PAY_SEPARATELY' && <><dt className="text-muted-foreground">Fees payable to them</dt><dd className="text-right font-mono">{formatMoney(p.unpaid_fees)}</dd></>}
            </dl>
            <Field label="Cash received">
              <Input type="number" min={0} value={received} onChange={(e) => setReceived(e.target.value)} className="text-lg" />
            </Field>
            {diff !== 0 && <p className={cn('text-sm', diff < 0 ? 'text-red-700' : 'text-emerald-700')}>{formatMoney(Math.abs(diff))} {diff < 0 ? 'short: stays on the rider\'s balance' : 'over: the rider is owed this'}</p>}
            <div className="space-y-2">
              <p className="text-sm font-medium">Returns to bring back <span className="font-normal text-muted-foreground">· {codes.length} of {p.returns.length}</span></p>
              {p.returns.length > 0 && <ScanBox onCode={scanned} placeholder="Scan each returned parcel" />}
              <ul className="divide-y text-sm">
                {p.returns.map((r) => (
                  <li key={r.shipment_id} className="flex items-center gap-2 py-1.5">
                    <span className={cn('size-2 rounded-full', codes.includes(r.tracking_code) ? 'bg-emerald-500' : 'bg-muted-foreground/40')} />
                    <span className="font-mono">{r.tracking_code}</span><span className="text-muted-foreground">{r.customer_name}</span>
                  </li>
                ))}
              </ul>
              {p.returns.length > codes.length && <p className="text-xs text-muted-foreground">Missing returns stay with the rider and are listed on the Returns page.</p>}
            </div>
            <Field label="Note"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!p || received === '' || save.isPending} onClick={() => save.mutate()}>Receive {received !== '' ? formatMoney(toNumber(received)) : ''}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function HistoryDialog({ rider, onClose }: { rider: RiderBalance; onClose: () => void }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const data = useQuery({ queryKey: ['own-delivery', 'cash-history', rider.rider_id], queryFn: () => riderCashHistory(rider.rider_id) })
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [fee, setFee] = useState('')
  const done = () => { void qc.invalidateQueries({ queryKey: ['own-delivery'] }); setAmount(''); setReason(''); setFee('') }
  const adjust = useMutation({ mutationFn: () => adjustRiderCash(rider.rider_id, toNumber(amount), reason), onSuccess: () => { toast.success('Adjusted'); done() } })
  const pay = useMutation({ mutationFn: () => payRiderFees(rider.rider_id, toNumber(fee)), onSuccess: () => { toast.success('Fees paid'); done() } })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{rider.name}: cash history</DialogTitle><DialogDescription>Every amount collected, handed over, kept as fees or adjusted.</DialogDescription></DialogHeader>
        {!data.data ? <LoadingState /> : (
          <div className="space-y-4">
            <Card><CardContent>
              <ul className="divide-y text-sm">
                {data.data.ledger.map((l) => (
                  <li key={l.id} className="flex items-center gap-3 py-1.5">
                    <span className="w-28 shrink-0 text-xs text-muted-foreground">{formatDateTime(l.at)}</span>
                    <span className="min-w-0 flex-1 truncate">{CASH_KINDS[l.kind]}{l.order_number ? ` · ${l.order_number}` : ''}{l.note && l.kind === 'ADJUSTMENT' ? ` · ${l.note}` : ''}</span>
                    <span className={cn('font-mono tabular-nums', toNumber(l.amount) < 0 && 'text-muted-foreground')}>{formatMoney(l.amount, { signed: true })}</span>
                  </li>
                ))}
                {!data.data.ledger.length && <li className="py-2 text-muted-foreground">Nothing yet.</li>}
              </ul>
            </CardContent></Card>
            {can('finance.manage') && (
              <div className="grid gap-3 sm:grid-cols-2">
                <form className="space-y-2 rounded-md border p-3" onSubmit={(e) => { e.preventDefault(); adjust.mutate() }}>
                  <p className="text-sm font-medium">Adjust the balance</p>
                  <Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="−90 when the rest was paid by bKash" />
                  <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" />
                  <Button type="submit" size="sm" variant="outline" disabled={!amount || reason.trim().length < 3 || adjust.isPending}>Adjust</Button>
                </form>
                <form className="space-y-2 rounded-md border p-3" onSubmit={(e) => { e.preventDefault(); pay.mutate() }}>
                  <p className="text-sm font-medium">Pay fees <span className="font-normal text-muted-foreground">· unpaid {formatMoney(data.data.unpaid_fees)}</span></p>
                  <Input type="number" min={0} value={fee} onChange={(e) => setFee(e.target.value)} placeholder="Amount" />
                  <Button type="submit" size="sm" variant="outline" disabled={!fee || pay.isPending}>Record payment</Button>
                </form>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
