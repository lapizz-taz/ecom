import { useQueryClient } from '@tanstack/react-query'
import { Activity, FileClock, RefreshCw, Trash2 } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from '@/lib/toast'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { deviceLabel } from '@/lib/device'
import { CourierAutomation } from './courier-automation'
import { NumberSetting, SettingCard, SettingRow, TextSetting, useSettingDraft } from './setting-form'

/** When an order gets the business's number. Not saved yet means as it comes in (SQL 60). */
export function numberingMode(value: unknown): 'ARRIVAL' | 'APPROVAL' {
  return String(value ?? '').toUpperCase() === 'APPROVAL' ? 'APPROVAL' : 'ARRIVAL'
}

/** "1000, 1001, …" or "ATH-1000, ATH-1001, …" from the prefix and the first number. */
export function orderNumberSample(prefix: string, first: number): string {
  const n = Number.isInteger(first) && first >= 1 ? first : 1000
  const one = (k: number) => (prefix ? `${prefix}-${k}` : String(k))
  return `${one(n)}, ${one(n + 1)}, …`
}

export function AdvancedSettings() {
  const store = useSettingDraft('store')
  const advanced = useSettingDraft('advanced')
  const queryClient = useQueryClient()
  const idle = Number(advanced.get(['idle_logout_minutes']) ?? 0)
  const prefix = String(store.get(['order_prefix']) ?? '')
  const mode = numberingMode(store.get(['number_orders']))
  const firstRaw = store.get(['first_order_number'])
  const first = firstRaw === null || firstRaw === undefined || firstRaw === '' ? null : Number(firstRaw)
  const sample = orderNumberSample(prefix, first ?? 1000)

  return (
    <div className="grid gap-4">
      <SettingCard setting={store} title="Order numbers" description="Money is in taka (৳), times are Bangladesh time and phone numbers are Bangladesh mobile numbers for every store."
        validate={() => {
          if (!/^[A-Z0-9]{0,8}$/.test(prefix)) return 'Order prefix: up to 8 capital letters or digits, or leave it empty'
          if (first !== null && !(Number.isInteger(first) && first >= 1 && first <= 999_999_999)) return 'First order number: a whole number from 1 to 999999999'
          return null
        }}>
        <SettingRow label="Give the order number" htmlFor="set-number_orders"
          hint={mode === 'ARRIVAL'
            ? `Web orders get ${sample} as they come in and keep it when approved. A cancelled web order keeps its number too.`
            : `Web orders wait as W10501. Approved orders get ${sample}, so cancelled web orders leave no gaps.`}>
          <Select value={mode} onValueChange={(v) => store.set(['number_orders'], v)}>
            <SelectTrigger id="set-number_orders" className="w-full border-transparent bg-muted shadow-none"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ARRIVAL">When the order comes in</SelectItem>
              <SelectItem value="APPROVAL">When it is approved</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
        <NumberSetting s={store} path={['first_order_number']} label="First order number" min={1} max={999_999_999} nullable placeholder="1000"
          hint="Numbering never goes back: a number already used is skipped." />
        <TextSetting s={store} path={['order_prefix']} label="Order number prefix" mono placeholder="None"
          hint={prefix ? `Orders read ${sample}` : 'Optional, for example ATH gives ATH-1000'} />
      </SettingCard>

      <SettingCard setting={advanced} title="Session security" description="Applies to every staff member. Owners can also require approval for new devices."
        validate={() => (idle < 0 || idle > 1440 ? 'Between 0 (off) and 1440 minutes' : null)}>
        <NumberSetting s={advanced} path={['idle_logout_minutes']} label="Sign out after inactivity (minutes)" min={0} max={1440}
          hint={idle > 0 ? `Staff are signed out after ${idle} minutes without using the admin.` : '0 means staff stay signed in.'} />
        <p className="pt-3 text-[13px] text-muted-foreground">New sign-in devices: <Link to="/admin/settings/devices" className="text-brand hover:underline">Device approvals</Link></p>
      </SettingCard>

      <CourierAutomation />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">This browser</CardTitle>
          <CardDescription>{deviceLabel()} — tools for when something looks out of date.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => { void queryClient.invalidateQueries(); toast.success('Reloading all data') }}><RefreshCw /> Refresh all data</Button>
          <Button variant="outline" size="sm" onClick={() => {
            try {
              for (const k of Object.keys(localStorage)) if (k !== 'admin-device-token' && !k.startsWith('sb-')) localStorage.removeItem(k)
              sessionStorage.clear()
            } catch { /* storage blocked */ }
            location.reload()
          }}><Trash2 /> Clear saved views & reload</Button>
          <Button variant="ghost" size="sm" asChild><Link to="/admin/status"><Activity /> System status</Link></Button>
          <Button variant="ghost" size="sm" asChild><Link to="/admin/audit-logs"><FileClock /> Audit log</Link></Button>
        </CardContent>
      </Card>
    </div>
  )
}
