import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, Check, CheckCheck, CircleCheck, Flashlight, FlashlightOff, PackageCheck, PackageMinus, PackageSearch, RotateCcw, ScanBarcode, SearchX, Truck, Volume2, VolumeX, X } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Money } from '@/components/common/money'
import { PageHeader } from '@/components/common/page-header'
import { Spinner } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormDialog } from '@/components/common/form-dialog'
import { CameraScanner, type TorchState } from '@/features/fulfillment/camera-scanner'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { scanFeedback } from '@/lib/feedback'
import { formatDateTime, timeAgo } from '@/lib/format'
import { ORDER_STATUS } from '@/lib/status'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { listCouriers } from '@/services/couriers'
import { processReturn, recentScans, scanParcel } from '@/services/orders'
import type { ScanAction, ScanItem, ScanResult } from '@/types/domain'

/**
 * `does` ends the line under the scan box: "Ready — scan a label to …". `phone` is the name on a
 * phone, where "Ready to ship" took two lines beside one-line neighbours (RTS, as in the order tabs).
 */
const MODES: Array<{ value: ScanAction; label: string; phone?: string; icon: typeof Truck; hint: string; does: string }> = [
  { value: 'READY_TO_SHIP', label: 'Ready to ship', phone: 'RTS', icon: PackageCheck, hint: 'Packed, awaiting pickup', does: 'mark it ready to ship' },
  { value: 'SHIPPED', label: 'Shipped', icon: Truck, hint: 'Handed to courier', does: 'mark it shipped' },
  { value: 'RETURNED', label: 'Returned', icon: RotateCcw, hint: 'Came back, restock', does: 'mark it returned' },
  { value: 'LOOKUP', label: 'Look up', icon: PackageSearch, hint: 'No changes', does: 'look the order up' },
]

/** Scan log rows shown below the scanner before "Show all"; the side column on wide screens scrolls instead. */
const SHORT_LOG = 10

/** What a scan came to. The colour is the one thing on the page that is loud: a packer reads it from across the desk. */
const RESULT_STYLE: Record<ScanResult['result'], { tone: keyof typeof TONE; icon: typeof Check; title: string }> = {
  OK: { tone: 'ok', icon: Check, title: 'Done' },
  ALREADY: { tone: 'warn', icon: CheckCheck, title: 'Already done' },
  ERROR: { tone: 'error', icon: X, title: 'Not changed' },
  NOT_FOUND: { tone: 'error', icon: SearchX, title: 'Unknown barcode' },
  CHOOSE: { tone: 'warn', icon: PackageMinus, title: 'Partly delivered' },
}

/**
 * A tinted surface, a solid mark and the title in the same hue. Light shades only: the dark theme turns the
 * 50 and 200 into dark tints and the 700 into readable text (index.css), and leaves the 500 of the mark as it is.
 */
const TONE = {
  ok: { panel: 'border-emerald-200 bg-emerald-50', mark: 'bg-emerald-500 text-white', title: 'text-emerald-700' },
  warn: { panel: 'border-amber-200 bg-amber-50', mark: 'bg-amber-500 text-white', title: 'text-amber-700' },
  error: { panel: 'border-red-200 bg-red-50', mark: 'bg-red-500 text-white', title: 'text-red-700' },
}

const ACTION_LABEL: Record<string, string> = { READY_TO_SHIP: 'RTS', SHIPPED: 'Shipped', RETURNED: 'Returned', LOOKUP: 'Look up' }

/** Packing desk: scan labels to mark parcels ready to ship, shipped or returned. */
export default function ScanPage() {
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<ScanAction>(() => (sessionStorage.getItem('scan_mode') as ScanAction | null) ?? 'READY_TO_SHIP')
  const [courierId, setCourierId] = useState<string>(() => sessionStorage.getItem('scan_courier') ?? '')
  const [code, setCode] = useState('')
  const [camera, setCamera] = useState(false)
  // Flashlight: what the page asks for, and what the camera says it can do.
  const [torch, setTorch] = useState(false)
  const [torchState, setTorchState] = useState<TorchState | null>(null)
  const [askedTorch, setAskedTorch] = useState(false)
  const [sound, setSound] = useState(() => localStorage.getItem('scan_sound') !== 'off')
  const [last, setLast] = useState<ScanResult | null>(null)
  // Counts results, so each new one comes in with its own short animation (the same message twice included).
  const [shot, setShot] = useState(0)
  // A partly delivered parcel: the popup where staff choose what came back. The ref lets the scan queue see it.
  const [choosing, setChoosingState] = useState<ScanResult | null>(null)
  const choosingRef = useRef<ScanResult | null>(null)
  const setChoosing = (r: ScanResult | null) => { choosingRef.current = r; setChoosingState(r) }
  const [session, setSession] = useState({ ok: 0, already: 0, error: 0 })
  const [fullLog, setFullLog] = useState(false)
  // Reset log: this device shows only scans after the reset point. Scans are never deleted (each order's
  // history keeps them); the point is the newest scan's own time, so a phone clock that runs fast hides nothing.
  const [resetAt, setResetAt] = useState<string | null>(readResetPoint)

  const couriers = useQuery({ queryKey: ['couriers', 'active'], queryFn: () => listCouriers(true) })
  const log = useQuery({ queryKey: ['parcel-scans', resetAt], queryFn: () => recentScans(60, resetAt), refetchInterval: 30_000 })

  // Lists that depend on scans refresh once a burst of scans is over, not after every scan.
  const refreshTimer = useRef<number | undefined>(undefined)
  const refreshSoon = useCallback(() => {
    window.clearTimeout(refreshTimer.current)
    refreshTimer.current = window.setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: ['parcel-scans'] })
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['fulfillment-summary'] })
    }, 1200)
  }, [queryClient])
  useEffect(() => () => window.clearTimeout(refreshTimer.current), [])

  // Scans made on other devices show up live.
  useEffect(() => {
    const channel = supabase.channel('parcel-scans')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'parcel_scans' }, refreshSoon)
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [refreshSoon])

  // Every code is accepted at once and worked through in the order it was scanned:
  // nothing is dropped while the previous parcel is still being saved.
  const queue = useRef<string[]>([])
  const working = useRef(false)
  const settings = useRef({ mode, courierId, sound })
  settings.current = { mode, courierId, sound }
  const [waiting, setWaiting] = useState(0)
  const [busy, setBusy] = useState(false)
  // The camera reads a label again every few seconds while it is in view, and a scanner can send one twice:
  // the same code soon after is dropped, and a label whose popup just closed stays quiet for a while.
  const quiet = useRef<{ code: string; until: number }>({ code: '', until: 0 })
  const drain = useCallback(async () => {
    if (working.current) return
    working.current = true
    setBusy(true)
    // While the popup is open nothing else is scanned: the next parcels wait in the queue.
    while (queue.current.length && !choosingRef.current) {
      const value = queue.current.shift()!
      setWaiting(queue.current.length)
      const { mode: m, courierId: c, sound: s } = settings.current
      try {
        const r = await scanParcel(value, m, m === 'SHIPPED' ? c || null : null)
        setLast(r)
        setShot((n) => n + 1)
        if (r.result === 'CHOOSE' && r.order?.items?.length) setChoosing(r)
        const kind = r.result === 'OK' ? 'ok' : r.result === 'ALREADY' || r.result === 'CHOOSE' ? 'warn' : 'error'
        scanFeedback(kind, s)
        // A partly delivered parcel counts once its items are received, not when it is scanned.
        if (r.result !== 'CHOOSE') setSession((x) => ({ ok: x.ok + (kind === 'ok' ? 1 : 0), already: x.already + (kind === 'warn' ? 1 : 0), error: x.error + (kind === 'error' ? 1 : 0) }))
      } catch (e) {
        scanFeedback('error', s)
        setLast({ result: 'ERROR', message: toUserMessage(e), code: value, order: null })
        setShot((n) => n + 1)
        setSession((x) => ({ ...x, error: x.error + 1 }))
      }
    }
    working.current = false
    setBusy(false)
    setWaiting(queue.current.length)
    refreshSoon()
    // Moving focus out of an open popup closes it, so the scan box waits until the popup is done.
    if (!choosingRef.current) inputRef.current?.focus()
  }, [refreshSoon])
  const enqueue = useCallback((value: string) => {
    const key = value.toUpperCase().replace(/\s/g, '')
    const now = Date.now()
    const open = choosingRef.current
    // The parcel whose popup is open, read again (the camera still sees its label): nothing to do.
    if (open && open.code === key) return
    if (quiet.current.code === key && now < quiet.current.until) return
    quiet.current = { code: key, until: now + 3000 }
    queue.current.push(value)
    setWaiting(queue.current.length)
    void drain()
  }, [drain])
  /** The popup closed (received or cancelled): its label stays quiet a little longer, then the waiting scans go on. */
  const closeChoosing = () => {
    const code = choosingRef.current?.code
    if (code) quiet.current = { code, until: Date.now() + 8000 }
    setChoosing(null)
    window.setTimeout(() => { inputRef.current?.focus(); void drain() }, 50)
  }

  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    const value = code.trim()
    if (!value) return
    setCode('')
    enqueue(value)
  }

  useEffect(() => { inputRef.current?.focus() }, [mode])
  const current = MODES.find((m) => m.value === mode)!
  const rows = log.data ?? []

  const resetLog = () => {
    const newest = rows[0]?.created_at
    if (!newest) return
    const before = { at: resetAt, session, last }
    saveResetPoint(newest)
    setResetAt(newest)
    setSession({ ok: 0, already: 0, error: 0 })
    setLast(null)
    setFullLog(false)
    toast.success('Scan log cleared', {
      description: 'New scans show here from now on. Every order keeps its scans in its history.',
      action: { label: 'Undo', onClick: () => { saveResetPoint(before.at); setResetAt(before.at); setSession(before.session); setLast(before.last) } },
    })
    inputRef.current?.focus()
  }
  const showEarlier = () => { saveResetPoint(null); setResetAt(null) }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* The sound switch sits beside the title; as a page action it took a line of its own on phones. */}
      <div className="flex items-start gap-3">
        <PageHeader className="mb-0 min-w-0 flex-1" title="Scan parcels"
          description="Scan the barcode on each shipping label with a USB or Bluetooth scanner, or the phone camera." />
        <Button variant="ghost" size="icon" className="shrink-0 text-muted-foreground" title={sound ? 'Scan sounds on' : 'Scan sounds off'}
          onClick={() => { setSound(!sound); localStorage.setItem('scan_sound', sound ? 'off' : 'on') }} aria-label={sound ? 'Mute scan sounds' : 'Turn on scan sounds'}>
          {sound ? <Volume2 /> : <VolumeX />}
        </Button>
      </div>

      <div className="grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          {/* What a scan does: one choice on a grey track, the chosen one raised (as the order tabs). Icon over the
              name on a phone, beside it with room; "RTS" on a phone, where "Ready to ship" took two lines. */}
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1" role="radiogroup" aria-label="Scan action">
            {MODES.map((m) => {
              const on = mode === m.value
              return (
                <button key={m.value} type="button" role="radio" aria-checked={on} aria-label={m.label} title={m.hint}
                  onClick={() => { setMode(m.value); sessionStorage.setItem('scan_mode', m.value); setLast(null) }}
                  className={cn('flex min-w-0 flex-col items-center justify-center gap-1 rounded-[9px] px-1 py-2 text-[13px] text-muted-foreground transition-[color,background-color,box-shadow] duration-150 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30 focus-visible:outline-none sm:flex-row sm:gap-2 sm:py-2.5 sm:text-sm',
                    on && 'bg-card font-medium text-foreground shadow-xs ring-1 ring-border dark:bg-accent')}>
                  <m.icon className={cn('size-4 shrink-0', on && 'text-brand')} />
                  <span className="max-w-full truncate">
                    {m.phone ? <><span className="sm:hidden">{m.phone}</span><span className="hidden sm:inline">{m.label}</span></> : m.label}
                  </span>
                </button>
              )
            })}
          </div>

          <Card className="@container gap-4 p-4 sm:p-5">
            {mode === 'SHIPPED' && (
              <div className="grid gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-x-3">
                <span className="text-sm text-muted-foreground">Handing over to</span>
                <Select value={courierId || 'none'} onValueChange={(v) => { const id = v === 'none' ? '' : v; setCourierId(id); sessionStorage.setItem('scan_courier', id) }}>
                  <SelectTrigger className="w-full sm:w-64"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Keep the assigned courier</SelectItem>
                    {(couriers.data ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <span className="text-xs text-muted-foreground">Used for parcels that have no courier yet</span>
              </div>
            )}
            {/* Narrow (a phone, or the desktop column beside the log): the code gets a line of its own and
                the buttons share the next one. With room, everything sits on one line. */}
            <form onSubmit={submit} className="flex flex-col gap-2 @xl:flex-row">
              <div className="relative min-w-0 @xl:flex-1">
                <ScanBarcode className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
                <Input ref={inputRef} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCorrect="off" spellCheck={false}
                  enterKeyHint="go" placeholder="Order or tracking number"
                  className="h-14 rounded-xl pl-12 font-mono text-lg placeholder:font-sans placeholder:text-[15px]" aria-label="Barcode" />
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 @xl:flex">
                <Button type="submit" size="lg" className="h-12 rounded-xl @xl:h-14 @xl:px-8" disabled={!code.trim()}>
                  {busy ? <Spinner /> : 'Go'}
                </Button>
                <Button type="button" size="lg" variant="outline" className="h-12 rounded-xl has-[>svg]:px-3 @xl:h-14 @xl:has-[>svg]:px-5" onClick={() => { setCamera((c) => !c); setTorch(false); setTorchState(null); setAskedTorch(false) }} aria-pressed={camera}>
                  <Camera /> {camera ? 'Close camera' : 'Camera'}
                </Button>
                {/* The flashlight: opens the camera with the light on, or switches it while scanning. */}
                <Button type="button" size="icon" variant="outline" aria-pressed={torch} disabled={camera && torchState?.supported === false}
                  aria-label="Flashlight" title={camera && torchState?.supported === false ? 'This camera has no flashlight' : torch ? 'Turn the flashlight off' : 'Turn the flashlight on'}
                  className={cn('size-12 shrink-0 rounded-xl @xl:size-14 [&_svg:not([class*=size-])]:size-5', torch && 'border-amber-300 bg-amber-300 text-black hover:bg-amber-200')}
                  onClick={() => { setAskedTorch(true); if (!camera) { setCamera(true); setTorch(true) } else setTorch((t) => !t) }}>
                  {torch ? <FlashlightOff /> : <Flashlight />}
                </Button>
              </div>
            </form>
            {camera && <CameraScanner onScan={enqueue} torchOn={torch} onTorchState={(st) => { setTorchState(st); setTorch(st.on) }}
              onClose={() => { setCamera(false); setTorch(false); setTorchState(null); setAskedTorch(false); inputRef.current?.focus() }} />}
            {camera && askedTorch && torchState?.supported === false && <p className="text-xs text-muted-foreground" role="status">This camera has no flashlight the browser can switch on.</p>}
            {waiting > 0 && <p className="text-xs text-muted-foreground" role="status">{waiting} more scan{waiting === 1 ? '' : 's'} being saved…</p>}

            <ResultPanel key={last ? shot : 'ready'} last={last} mode={current} action={ACTION_LABEL[mode]} onChoose={() => last && setChoosing(last)} />
          </Card>

          {/* This session's scans: one strip with hairlines, a dot for each kind; problems turn red once there are any. */}
          <div>
            <p className="mb-1.5 px-0.5 text-xs text-muted-foreground">This session</p>
            <div className="grid grid-cols-3 overflow-hidden rounded-xl border bg-card">
              {([
                { label: 'Done', value: session.ok, dot: 'bg-emerald-500', alert: '' },
                { label: 'Already done', value: session.already, dot: 'bg-amber-500', alert: '' },
                { label: 'Problems', value: session.error, dot: 'bg-red-500', alert: 'text-red-600' },
              ]).map((x, i) => (
                <div key={x.label} className={cn('min-w-0 px-3 py-3 sm:px-4 sm:py-3.5', i > 0 && 'border-l')}>
                  <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <span className={cn('size-1.5 shrink-0 rounded-full', x.dot)} /><span className="truncate">{x.label}</span>
                  </p>
                  <p className={cn('mt-1.5 font-mono text-2xl leading-none tabular-nums', x.value > 0 && x.alert)}>{x.value}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        <Card className="min-w-0 gap-0 overflow-hidden py-0">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5 sm:py-4">
            <div className="min-w-0">
              <p className="flex items-center gap-2 font-medium">Scan log {log.isFetching && <Spinner />}</p>
              <p className="text-xs text-muted-foreground">
                {resetAt ? (
                  <>
                    Since you cleared it, {formatDateTime(resetAt)} ·{' '}
                    <button type="button" onClick={showEarlier} className="font-medium text-foreground underline-offset-2 hover:underline">Show all</button>
                  </>
                ) : 'Every scan on every device, newest first'}
              </p>
            </div>
            <Button variant="outline" size="sm" className="shrink-0 gap-1.5" onClick={resetLog} disabled={rows.length === 0}
              title="Start a fresh log on this device. The scans are kept in each order's history.">
              <RotateCcw className="size-3.5" /> Reset log
            </Button>
          </div>
          {/* Beside the scanner (wide screens) the log scrolls on its own; below it, the page scrolls and the list starts short. */}
          <ul className="divide-y xl:max-h-[640px] xl:overflow-y-auto">
            {rows.map((row, i) => (
              <li key={row.id} className={cn('flex items-start gap-3 px-4 py-3 text-sm sm:px-5', i >= SHORT_LOG && !fullLog && 'max-xl:hidden')}>
                <span className={cn('mt-[7px] size-2 shrink-0 rounded-full', row.result === 'OK' ? 'bg-emerald-500' : row.result === 'ALREADY' || row.result === 'CHOOSE' ? 'bg-amber-500' : 'bg-red-500')} />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    {row.order_id
                      ? <Link to={`/admin/orders/${row.order_id}`} className="truncate font-mono font-medium hover:underline">{row.order_number}</Link>
                      : <span className="truncate font-mono text-muted-foreground">{row.code}</span>}
                    <Badge variant="outline" className="shrink-0 text-[11px] font-normal text-muted-foreground">{ACTION_LABEL[row.action] ?? row.action}</Badge>
                  </div>
                  <p className="mt-0.5 truncate text-muted-foreground">{row.message}</p>
                </div>
                <span className="max-w-28 shrink-0 text-right text-xs text-muted-foreground" title={formatDateTime(row.created_at)}>
                  {timeAgo(row.created_at)}<span className="mt-0.5 block truncate">{row.scanned_by_name}</span>
                </span>
              </li>
            ))}
            {log.data?.length === 0 && (
              <li className="px-5 py-10 text-center text-sm text-muted-foreground">
                {resetAt ? (
                  <>
                    <p>Log cleared. New scans show up here.</p>
                    <button type="button" onClick={showEarlier} className="mt-2 text-[13px] font-medium text-foreground underline underline-offset-2 hover:opacity-80">
                      Show earlier scans
                    </button>
                  </>
                ) : 'No scans yet'}
              </li>
            )}
          </ul>
          {rows.length > SHORT_LOG && !fullLog && (
            <button type="button" onClick={() => setFullLog(true)}
              className="w-full border-t px-4 py-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground xl:hidden">
              Show all {rows.length} scans
            </button>
          )}
        </Card>
      </div>

      {choosing?.order?.items && (
        <PartialReturnDialog key={choosing.order.id + choosing.code} result={choosing}
          onClose={closeChoosing}
          onDone={(names) => {
            scanFeedback('ok', settings.current.sound)
            setSession((x) => ({ ...x, ok: x.ok + 1 }))
            setLast((l) => l && { ...l, result: 'OK', message: `Back in stock: ${names}`, order: l.order && { ...l.order, items: undefined } })
            setShot((n) => n + 1)
            refreshSoon()
            closeChoosing()
          }} />
      )}
    </div>
  )
}

/**
 * Under the scan box: what the next scan will do while nothing has been scanned, then the last scan's result,
 * loud in its colour (done, already done or partly delivered, a problem) with the order it found.
 */
function ResultPanel({ last, mode, action, onChoose }: { last: ScanResult | null; mode: (typeof MODES)[number]; action: string; onChoose: () => void }) {
  if (!last) {
    return (
      <div className="flex items-center gap-3 rounded-xl bg-muted/60 p-4 sm:gap-4 sm:p-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-card text-muted-foreground ring-1 ring-border sm:size-11 dark:bg-accent">
          <mode.icon className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[15px]">Scan a label to <span className="font-medium">{mode.does}</span></p>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{mode.hint}</p>
        </div>
      </div>
    )
  }
  const style = RESULT_STYLE[last.result]
  const tone = TONE[style.tone]
  const order = last.order
  return (
    <div className={cn('rounded-xl border p-4 duration-200 animate-in fade-in-0 slide-in-from-bottom-1 motion-reduce:animate-none sm:p-5', tone.panel)} role="status" aria-live="assertive">
      <div className="flex items-start gap-3 sm:gap-4">
        <span className={cn('grid size-10 shrink-0 place-items-center rounded-full sm:size-11', tone.mark)}>
          <style.icon className="size-5" strokeWidth={2.25} />
        </span>
        <div className="min-w-0 flex-1">
          <p className={cn('text-[13px] font-medium', tone.title)}>{style.title} · {action}</p>
          <p className="mt-0.5 text-xl leading-snug font-medium tracking-[-0.01em] break-words sm:text-2xl">{last.message}</p>
        </div>
      </div>
      {order ? (
        <div className="mt-4 grid gap-x-6 gap-y-1.5 border-t border-foreground/10 pt-3 text-sm @md:grid-cols-2">
          <p className="flex min-w-0 items-center gap-2">
            <Link to={`/admin/orders/${order.id}`} className="font-mono font-medium underline-offset-2 hover:underline">{order.order_number}</Link>
            <StatusBadge value={order.status} map={ORDER_STATUS} />
          </p>
          <p className="min-w-0 truncate">{order.customer_name} <span className="text-muted-foreground">· {order.shipping_district}</span></p>
          <p className="text-muted-foreground">{order.item_count} item{order.item_count === 1 ? '' : 's'} · COD <Money value={order.cod_amount} className="font-mono text-foreground" /></p>
          <p className="min-w-0 truncate text-muted-foreground">{order.courier_name ? <>{order.courier_name}{order.tracking_number && <> · <span className="font-mono">{order.tracking_number}</span></>}</> : 'No courier assigned'}</p>
          {!order.label_printed_at && last.result !== 'CHOOSE' && <p className="text-amber-700 @md:col-span-2">Label not printed yet</p>}
        </div>
      ) : <p className="mt-3 font-mono text-sm break-all text-muted-foreground">{last.code}</p>}
      {last.result === 'CHOOSE' && order?.items && (
        <Button className="mt-4" variant="outline" onClick={onChoose}><PackageMinus /> Choose what came back</Button>
      )}
    </div>
  )
}

const RESET_KEY = 'scan_log_reset_at'

/** Where this device's scan log starts (the newest scan when the log was last cleared), or null for the full log. */
function readResetPoint(): string | null {
  try { return localStorage.getItem(RESET_KEY) || null } catch { return null }
}
function saveResetPoint(at: string | null) {
  try {
    if (at) localStorage.setItem(RESET_KEY, at)
    else localStorage.removeItem(RESET_KEY)
  } catch { /* private window: the reset lasts until the page is reloaded */ }
}

const itemName = (i: ScanItem) => `${i.product_name}${i.variant_title ? ` · ${i.variant_title}` : ''}`

/**
 * A partly delivered parcel came back: the customer kept some items, so stock changes only for what is in
 * the parcel. It opens by itself after the scan; units recorded earlier with "Partial delivery…" are filled in.
 */
function PartialReturnDialog({ result, onClose, onDone }: { result: ScanResult; onClose: () => void; onDone: (names: string) => void }) {
  const order = result.order!
  const open = (order.items ?? []).filter((i) => i.quantity - i.returned_quantity - i.damaged_quantity > 0)
  const [rows, setRows] = useState<Record<string, { restock: number; damaged: number }>>(() =>
    Object.fromEntries(open.map((i) => [i.id, { restock: Math.min(i.expected_back, i.quantity - i.returned_quantity - i.damaged_quantity), damaged: 0 }])))
  const [saving, setSaving] = useState(false)
  const units = Object.values(rows).reduce((a, r) => a + r.restock + r.damaged, 0)
  const set = (i: ScanItem, patch: Partial<{ restock: number; damaged: number }>) => setRows((all) => {
    const max = i.quantity - i.returned_quantity - i.damaged_quantity
    const next = { ...all[i.id], ...patch }
    next.restock = Math.max(0, Math.min(next.restock, max - next.damaged))
    next.damaged = Math.max(0, Math.min(next.damaged, max - next.restock))
    return { ...all, [i.id]: next }
  })
  const save = async () => {
    setSaving(true)
    try {
      await processReturn(order.id, open.flatMap((i) => {
        const r = rows[i.id]
        return [
          ...(r.restock > 0 ? [{ order_item_id: i.id, quantity: r.restock, condition: 'RESTOCK' as const }] : []),
          ...(r.damaged > 0 ? [{ order_item_id: i.id, quantity: r.damaged, condition: 'DAMAGED' as const }] : []),
        ]
      }), 'Received at the scanner')
      onDone(open.filter((i) => rows[i.id].restock + rows[i.id].damaged > 0).map(itemName).join(', '))
    } catch (e) {
      toast.error(toUserMessage(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <FormDialog open onOpenChange={(o) => { if (!o) onClose() }} wide busy={saving} disabled={units === 0} onSubmit={save}
      title="Partly delivered: what came back?"
      submitLabel={units > 0 ? `Receive ${units} item${units === 1 ? '' : 's'}` : 'Receive items'}
      description={<>Order <span className="font-mono font-medium text-foreground">{order.order_number}</span>
        {order.courier_name ? ` · ${order.courier_name}${order.tracking_number ? ` ${order.tracking_number}` : ''}` : ''}.
        {' '}Tap the item that is in the parcel. What the customer kept stays sold.</>}>
      <ul className="divide-y overflow-hidden rounded-xl border text-sm">
        {open.map((i) => {
          const r = rows[i.id]
          const max = i.quantity - i.returned_quantity - i.damaged_quantity
          const on = r.restock + r.damaged > 0
          return (
            <li key={i.id} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 p-3 transition-colors', on && 'bg-emerald-50')}>
              <button type="button" className="flex min-w-44 flex-1 items-center gap-3 text-left" onClick={() => set(i, on ? { restock: 0, damaged: 0 } : { restock: max, damaged: 0 })}
                aria-pressed={on} title={on ? 'Not in the parcel' : 'In the parcel, back to stock'}>
                <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full border-2', on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-muted-foreground/40')}>
                  {on && <CircleCheck className="size-4" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-base font-medium">{i.product_name}{i.variant_title && <span className="text-primary"> · {i.variant_title}</span>}</span>
                  <span className="block text-xs text-muted-foreground">{i.sku ? `${i.sku} · ` : ''}shipped {i.quantity}{i.expected_back > 0 ? ` · recorded as sent back ${i.expected_back}` : ''}</span>
                </span>
              </button>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <label className="flex items-center gap-1.5 text-xs">Restock
                  <Input type="number" min="0" max={max} className="h-9 w-16" value={r.restock} onChange={(e) => set(i, { restock: Math.floor(Number(e.target.value) || 0) })} />
                </label>
                <label className="flex items-center gap-1.5 text-xs">Damaged
                  <Input type="number" min="0" max={max} className="h-9 w-16" value={r.damaged} onChange={(e) => set(i, { damaged: Math.floor(Number(e.target.value) || 0) })} />
                </label>
              </div>
            </li>
          )
        })}
      </ul>
    </FormDialog>
  )
}
