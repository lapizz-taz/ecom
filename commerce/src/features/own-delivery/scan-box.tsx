import { Camera, ScanBarcode, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CameraScanner } from '@/features/fulfillment/camera-scanner'
import { printInFrame } from '@/features/fulfillment/print-frame'
import { formatMoney } from '@/lib/format'
import type { OwnParcel } from '@/services/own-delivery'

/** One code at a time from a USB or Bluetooth scanner (it types and presses Enter) or the phone camera. */
export function ScanBox({ onCode, disabled, placeholder = 'Scan or type a tracking code or order number' }: { onCode: (code: string) => void; disabled?: boolean; placeholder?: string }) {
  const [value, setValue] = useState('')
  const [camera, setCamera] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const send = (code: string) => { const c = code.trim(); if (c) onCode(c); setValue(''); input.current?.focus() }
  return (
    <div className="space-y-2">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(value) }}>
        <div className="relative min-w-0 flex-1">
          <ScanBarcode className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input ref={input} autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} disabled={disabled}
            className="pl-8 font-mono" autoComplete="off" autoCapitalize="characters" aria-label="Parcel code" />
        </div>
        <Button type="button" variant="outline" onClick={() => setCamera((c) => !c)} aria-label={camera ? 'Close the camera' : 'Scan with the camera'}>
          {camera ? <X /> : <Camera />}<span className="hidden sm:inline">{camera ? 'Close camera' : 'Camera'}</span>
        </Button>
      </form>
      {camera && <div className="overflow-hidden rounded-md border"><CameraScanner onScan={send} onClose={() => setCamera(false)} /></div>}
    </div>
  )
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

/** A rider's run sheet: the parcels in area order with what to collect, and a line to sign. */
export async function printRunSheet(brand: string, rider: string, parcels: OwnParcel[]) {
  const rows = [...parcels].sort((a, b) => `${a.area ?? ''}${a.district ?? ''}`.localeCompare(`${b.area ?? ''}${b.district ?? ''}`))
  const total = rows.reduce((t, p) => t + Math.max(0, Number(p.collect_amount) - Number(p.collected_amount)), 0)
  const html = `<section class="sheet">
    <header><h1>${esc(brand)} · run sheet</h1><p>${esc(rider)} · ${esc(new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }))} · ${rows.length} parcels · collect ${esc(formatMoney(total))}</p></header>
    <table><thead><tr><th>#</th><th>Code</th><th>Order</th><th>Customer</th><th>Area</th><th class="r">Collect</th><th>Outcome</th></tr></thead><tbody>
    ${rows.map((p, i) => `<tr><td>${i + 1}</td><td class="m">${esc(p.tracking_code)}</td><td>${esc(p.order_number)}</td><td>${esc(p.customer_name)}<br><span class="s">${esc(p.phone)}</span></td><td>${esc([p.area, p.district].filter(Boolean).join(', '))}</td><td class="r">${esc(formatMoney(Math.max(0, Number(p.collect_amount) - Number(p.collected_amount))))}</td><td></td></tr>`).join('')}
    </tbody></table>
    <footer><span>Handed out by ____________________</span><span>Rider ____________________</span></footer>
  </section>`
  const css = `@page { size: A4; margin: 12mm } body { font: 10pt system-ui, sans-serif; color: #111 }
    h1 { font-size: 14pt; margin: 0 } header p { margin: 2mm 0 4mm; color: #444 }
    table { width: 100%; border-collapse: collapse } th, td { border-bottom: 1px solid #ccc; padding: 2mm 1.5mm; text-align: left; vertical-align: top }
    th { font-weight: 600; font-size: 9pt } .r { text-align: right } .m { font-family: ui-monospace, monospace } .s { color: #555; font-size: 9pt }
    td:last-child { width: 28mm } footer { display: flex; justify-content: space-between; margin-top: 12mm }`
  await printInFrame(html, css, `${rider} run sheet`)
}
