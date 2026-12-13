import { ArrowRight, ScanLine } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Spinner } from '@/components/common/states'
import { Input } from '@/components/ui/input'
import { CameraScanner } from '@/features/fulfillment/camera-scanner'
import { codeFrom } from '@/features/rider/code'
import { useRiderText } from '@/features/rider/i18n'
import { isTransient } from '@/features/rider/offline-queue'
import { useRiderDay } from '@/layouts/rider-layout'
import { riderParcel } from '@/services/own-delivery'

/** Scan a label (camera or a typed code) to open that parcel; without a signal it looks in today's list. */
export default function RiderScan() {
  const { t } = useRiderText()
  const navigate = useNavigate()
  const day = useRiderDay()
  const [code, setCode] = useState('')
  const [camera, setCamera] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const open = async (raw: string) => {
    const c = codeFrom(raw)
    if (!c) return
    setError(null)
    const local = day.data?.parcels.find((p) => p.tracking_code === c || p.order_number.toUpperCase() === c)
    setBusy(true)
    try {
      const p = await riderParcel(c)
      navigate(`/rider/parcel/${p.shipment_id}`)
    } catch (e) {
      if (local && isTransient(e)) navigate(`/rider/parcel/${local.shipment_id}`)
      else setError(isTransient(e) ? t.needsSignal : t.notYours)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5 px-4 py-6">
      <div className="text-center">
        <h1 className="text-[17px] font-medium">{t.scanTitle}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">{t.scanHint}</p>
      </div>

      <button type="button" onClick={() => setCamera(true)}
        className="relative mx-auto flex aspect-square w-full max-w-72 flex-col items-center justify-center gap-3 rounded-xl bg-card text-brand active:bg-muted">
        {/* Viewfinder corners, like the frame of a scanner. */}
        {['top-4 left-4 border-t-4 border-l-4 rounded-tl-2xl', 'top-4 right-4 border-t-4 border-r-4 rounded-tr-2xl', 'bottom-4 left-4 border-b-4 border-l-4 rounded-bl-2xl', 'right-4 bottom-4 border-r-4 border-b-4 rounded-br-2xl']
          .map((pos) => <span key={pos} className={`absolute size-10 border-brand ${pos}`} aria-hidden />)}
        <span className="flex size-20 items-center justify-center rounded-full bg-brand text-brand-foreground"><ScanLine className="size-9" /></span>
        <span className="text-[15px] font-medium text-foreground">{t.openCamera}</span>
      </button>

      <div className="flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 bg-border" />{t.scanOr}<span className="h-px flex-1 bg-border" /></div>

      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void open(code) }}>
        <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder={t.typeCode} aria-label={t.typeCode} autoCapitalize="characters"
          className="h-14 rounded-lg bg-card font-mono text-[15px] tracking-wider" />
        <button type="submit" disabled={busy || !code.trim()} aria-label={t.open}
          className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-brand text-brand-foreground disabled:opacity-40">
          {busy ? <Spinner /> : <ArrowRight className="size-5" />}
        </button>
      </form>
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-[13px] text-red-800">{error}</p>}
      {camera && <CameraScanner onScan={(v) => { setCamera(false); void open(v) }} onClose={() => setCamera(false)} />}
    </div>
  )
}
