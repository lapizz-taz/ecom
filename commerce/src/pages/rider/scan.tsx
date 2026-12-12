import { Camera, ScanLine } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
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
    <div className="space-y-4 px-4 py-4">
      <div className="text-center">
        <ScanLine className="mx-auto mb-2 size-7 text-muted-foreground" />
        <h1 className="font-medium">{t.scanTitle}</h1>
        <p className="text-sm text-muted-foreground">{t.scanHint}</p>
      </div>
      <Button className="h-12 w-full text-[15px]" onClick={() => setCamera(true)}><Camera /> {t.openCamera}</Button>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void open(code) }}>
        <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder={t.typeCode} autoCapitalize="characters" className="h-12 font-mono text-base" />
        <Button type="submit" variant="outline" className="h-12" disabled={busy || !code.trim()}>{busy ? <Spinner /> : t.open}</Button>
      </form>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {camera && <CameraScanner onScan={(v) => { setCamera(false); void open(v) }} onClose={() => setCamera(false)} />}
    </div>
  )
}
