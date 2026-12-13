import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, ChevronDown, RefreshCw, TriangleAlert, Wallet } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { BrandLogo, brandOf } from '@/components/brand/brand-logo'
import { LogoMark } from '@/components/brand/logo'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'
import { getWalletOverview, refreshWallet, type WalletCourier, type WalletOverview } from '@/services/cod-wallet'

// The COD wallet in the top bar: what the couriers owe, collected today and in 7 days, on the way, the next
// payouts and the last one. A dropdown on a computer, a sheet from the bottom on a phone.

/**
 * A courier's official icon (public/brand-icons). A courier added by hand that is named after one ("Carry Bee",
 * "RedX") gets that one's icon; any other courier added by hand gets a plain grey circle with its first letter.
 */
export function CourierDot({ provider, name, className, size = 20 }: { provider: string; name: string; className?: string; size?: number }) {
  // Own Delivery is Fullfilio's own: its mark, never a stand-in letter.
  if (provider === 'own') return <span aria-hidden className={cn('inline-flex shrink-0', className)} style={{ width: size, height: size }}><LogoMark className="size-full" /></span>
  const brand = brandOf(provider) ?? brandOf(name)
  if (brand) return <BrandLogo brand={brand} size={size} className={className} decorative />
  return (
    <span aria-hidden className={cn('inline-grid shrink-0 place-items-center rounded-full bg-zinc-500 text-[10px] font-medium text-white', className)}
      style={{ width: size, height: size }}>
      {name.trim().charAt(0).toUpperCase()}
    </span>
  )
}

const day = (v: string | null | undefined) => v ? new Date(v).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : null
const clock = (v: string | null | undefined) => v ? new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null
const plain = (v: number) => formatMoney(v).replace(/\.00$/, '')

function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)')
    const on = () => setPhone(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return phone
}

export function useWalletOverview(enabled = true) {
  return useQuery({ queryKey: ['cod-wallet', 'overview'], enabled, queryFn: getWalletOverview, staleTime: 60_000, refetchInterval: 5 * 60_000 })
}

export function useWalletRefresh() {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const r = await refreshWallet()
      const failed = r.couriers.filter((c) => c.error)
      if (failed.length) toast.error(`${failed[0].courier}: ${failed[0].error}`)
      else if (r.couriers.length) toast.success(`Read from ${r.couriers.map((c) => c.courier).join(', ')}`)
      await queryClient.invalidateQueries({ queryKey: ['cod-wallet'] })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not read the couriers')
    } finally {
      setBusy(false)
    }
  }
  return { run, busy }
}

export function CodWalletButton() {
  const phone = usePhone()
  const [open, setOpen] = useState(false)
  const wallet = useWalletOverview()
  const owed = wallet.data?.owed
  const label = owed !== undefined ? `COD wallet: couriers owe ${plain(owed)}` : 'COD wallet'
  // A phone's top bar has no room for the amount: the icon opens the sheet, which shows it.
  const trigger = phone ? (
    <Button variant="ghost" size="icon" className="rounded-md" aria-label={label} onClick={() => setOpen(true)}><Wallet /></Button>
  ) : (
    <Button variant="outline" size="sm" className={cn('h-8 gap-1.5 rounded-md px-2.5 tabular-nums', open && 'border-brand/60 ring-3 ring-brand-soft')} aria-label={label}>
      <Wallet />
      <span>{owed === undefined ? '…' : plain(owed)}</span>
      <ChevronDown className="size-3.5 text-muted-foreground" />
    </Button>
  )
  if (phone) {
    return (
      <>
        {trigger}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="bottom" className="max-h-[88dvh] gap-0 overflow-y-auto rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)]">
            <SheetTitle className="sr-only">COD wallet</SheetTitle>
            <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-muted-foreground/25" />
            <WalletPanel data={wallet.data} loading={wallet.isLoading} onNavigate={() => setOpen(false)} inSheet />
          </SheetContent>
        </Sheet>
      </>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[380px] overflow-hidden p-0">
        <WalletPanel data={wallet.data} loading={wallet.isLoading} onNavigate={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}

function WalletPanel({ data, loading, onNavigate, inSheet }: { data?: WalletOverview; loading: boolean; onNavigate: () => void; inSheet?: boolean }) {
  const refresh = useWalletRefresh()
  if (loading || !data) return <p className="p-6 text-sm text-muted-foreground">Loading the wallet…</p>
  const next = data.couriers.filter((c) => c.next_payout)
  const last = data.last_payout
  const toCheck = data.couriers.reduce((n, c) => n + (c.to_check?.length ?? 0), 0)
  return (
    <div className="text-sm">
      <div className={cn('flex items-center justify-between px-4 pt-3.5', inSheet && 'pr-12')}>
        <span className="text-xs font-medium text-muted-foreground">COD wallet</span>
        <button type="button" onClick={refresh.run} disabled={refresh.busy} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-60"
          title="Read Steadfast's payments and Pathao's invoices now">
          <RefreshCw className={cn('size-3.5', refresh.busy && 'animate-spin')} />
          {data.updated_at ? `Updated ${clock(data.updated_at)}` : 'Refresh'}
        </button>
      </div>
      <div className="px-4 pt-1.5 pb-3.5">
        <p className="text-xs text-muted-foreground">Couriers owe you · delivered, not paid yet</p>
        <p className="mt-0.5 text-[28px] leading-tight font-medium tracking-tight tabular-nums">{plain(data.owed)}</p>
        {data.couriers.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {data.couriers.map((c) => (
              <span key={c.id} className="flex items-center gap-1.5 rounded-full bg-muted py-0.5 pr-2.5 pl-1 text-xs tabular-nums"
                title={owedTitle(c)}>
                <CourierDot provider={c.provider} name={c.name} size={18} />{c.name} {plain(c.owed)}
              </span>
            ))}
          </div>
        )}
        {toCheck > 0 && (
          <Link to="/admin/finance/cod-wallet" onClick={onNavigate}
            className="mt-2 flex items-center gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-800 hover:bg-amber-100">
            <TriangleAlert className="size-3.5 shrink-0" />
            <span>{toCheck} parcel{toCheck === 1 ? '' : 's'} marked delivered here {toCheck === 1 ? 'is' : 'are'} not on the courier's list. Check {toCheck === 1 ? 'it' : 'them'}</span>
          </Link>
        )}
      </div>
      <div className="divide-y border-t">
        <Row label="Collected today" hint={`${data.collected_today.count} order${data.collected_today.count === 1 ? '' : 's'} delivered`} value={data.collected_today.amount} />
        <Row label="Collected, last 7 days" hint={`${data.collected_week.count} order${data.collected_week.count === 1 ? '' : 's'} delivered`} value={data.collected_week.amount} />
        <Row label="On the way" hint={`COD of ${data.on_the_way.count} parcel${data.on_the_way.count === 1 ? '' : 's'} with couriers`} value={data.on_the_way.amount} />
      </div>
      {next.length > 0 && (
        <div className="border-t px-4 py-3">
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Next payouts</p>
          {next.map((c) => (
            <div key={c.id} className="flex items-center gap-2.5 py-1.5">
              <CourierDot provider={c.provider} name={c.name} size={22} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 font-medium">{c.name}
                  <span className={cn('rounded-full px-1.5 text-[11px] font-medium', c.next_payout!.status === 'READY' ? 'bg-brand-soft text-brand' : 'bg-muted text-muted-foreground')}>
                    {c.next_payout!.status === 'READY' ? 'Ready' : 'Expected'}
                  </span>
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {c.next_payout!.status === 'READY'
                    ? [day(c.next_payout!.at), c.next_payout!.method, c.next_payout!.external_id].filter(Boolean).join(' · ')
                    : c.updates === 'STATEMENT' ? 'Delivered since the last statement' : 'Delivered since the last payout'}
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p className="font-medium">{plain(Number(c.next_payout!.amount))}</p>
                {c.next_payout!.parcels > 0 && <p className="text-xs text-muted-foreground">{c.next_payout!.parcels} parcel{c.next_payout!.parcels === 1 ? '' : 's'}</p>}
              </div>
            </div>
          ))}
        </div>
      )}
      {last && (
        <div className="flex items-center gap-2 border-t px-4 py-2.5 text-xs">
          {!last.checked ? <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground">Not checked</span>
            : last.issues === 0 && (last.stated === false || Math.abs(Number(last.difference)) < 1)
              ? <span className="flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700"><Check className="size-3" />Matches</span>
              : <span className="flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700"><TriangleAlert className="size-3" />Check it</span>}
          <span className="text-muted-foreground">Last payout: {last.courier} <b className="font-medium text-foreground tabular-nums">{plain(Number(last.amount))}</b>{last.paid_at ? `, ${day(last.paid_at)}` : ''}</span>
        </div>
      )}
      <div className="flex items-center justify-between border-t bg-muted/40 px-4 py-3">
        <span className="text-xs text-muted-foreground">Fees, last 7 days <b className="font-medium text-foreground tabular-nums">{plain(data.fees_week)}</b></span>
        <Link to="/admin/finance/cod-wallet" onClick={onNavigate} className="flex items-center gap-1 font-medium text-brand hover:underline">View transactions <ArrowRight className="size-3.5" /></Link>
      </div>
    </div>
  )
}

/** What a courier's "owes you" figure is. */
export function owedTitle(c: WalletCourier): string {
  if (c.owed_source !== 'COURIER') return `Delivered parcels not paid yet, less the courier's fees (${c.owed_parcels})`
  return c.provider === 'pathao'
    ? `Pathao's own count: invoices not paid, payments in review and delivered or returned parcels on no invoice yet (${c.owed_parcels} parcel${c.owed_parcels === 1 ? '' : 's'})`
    : `${c.name}'s own balance`
}

function Row({ label, hint, value }: { label: string; hint: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 py-2.5">
      <div><p className="font-medium">{label}</p><p className="text-xs text-muted-foreground">{hint}</p></div>
      <p className="text-[15px] font-medium tabular-nums">{plain(Number(value))}</p>
    </div>
  )
}
