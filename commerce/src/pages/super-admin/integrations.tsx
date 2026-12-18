import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Check, Copy, RotateCcw } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { PageHeader } from '@/components/common/page-header'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { CardsSkeleton, EmptyState, ErrorState, Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useUrlState } from '@/hooks/use-url-state'
import { toUserMessage } from '@/lib/errors'
import { formatNumber, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import {
  clearEmailService, clearMetaApp, emailServiceStatus, type EmailServiceInput, type IntegrationsOverview, integrationsOverview, metaAppStatus,
  retryIntegration, saveEmailService, saveMetaApp,
} from '@/services/integrations-hub'
import type { MerchantRef } from '@/services/platform'
import { aiModelAdd, aiModelsList, aiProviderSave, aiServiceClear, aiServiceSave, aiServiceStatus, type AiProviderName, type AiProviderRow } from '@/services/ai-assistant'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { brandIn, BrandLogo, BrandName } from '@/components/brand/brand-logo'

const ok = (s: string | null | undefined) => /^(CONNECTED|ACTIVE|OK|online)$/i.test(s ?? '')
function State({ value, error }: { value: string | null | undefined; error?: boolean }) {
  const v = (value ?? 'unknown').toLowerCase()
  return <Badge variant={error || /error|failed|expired|revoked/.test(v) ? 'danger' : ok(value) ? 'success' : 'neutral'}>{v.replace(/_/g, ' ')}</Badge>
}
const M = ({ m }: { m: MerchantRef }) => <Link className="hover:underline" to={`/super-admin/merchants/${m.id}?tab=stores`}>#{m.number} {m.name}</Link>

function Platform({ p }: { p: IntegrationsOverview['platform'] }) {
  // Gemini's state comes from its own card's query (the overview's "ai" entry predates it).
  const ai = useQuery({ queryKey: ['platform-ai-service'], queryFn: aiServiceStatus }).data
  const row = (name: string, status: ReactNode, detail: ReactNode, to?: string) => (
    <TableRow key={name}><TableCell className="font-medium"><BrandName brand={brandIn(name)}>{to ? <Link className="hover:underline" to={to}>{name}</Link> : name}</BrandName></TableCell><TableCell>{status}</TableCell><TableCell className="text-xs text-muted-foreground">{detail}</TableCell></TableRow>
  )
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <CardHeader className="border-b py-3"><CardTitle className="text-sm">The platform's own services</CardTitle></CardHeader>
      <Table>
        <TableBody>
          {row('SMS provider', <State value={p.sms.connected ? 'connected' : 'not connected'} error={!p.sms.connected} />,
            <>{p.sms.provider ?? '—'} · {formatNumber(p.sms.sent_24h)} sent, {formatNumber(p.sms.failed_24h)} failed in 24 h{p.sms.balance != null && ` · balance ${p.sms.balance}`}{p.sms.last_error && <> · last error: {p.sms.last_error}</>}</>, '/super-admin/sms')}
          {row('BD Courier', <State value={p.bd_courier.connected ? 'connected' : 'not connected'} error={!p.bd_courier.connected || p.bd_courier.last_test_ok === false} />,
            <>{formatNumber(p.bd_courier.succeeded_24h)} lookups, {formatNumber(p.bd_courier.failed_24h)} failed in 24 h{p.bd_courier.last_test_at && ` · last test ${timeAgo(p.bd_courier.last_test_at)} ${p.bd_courier.last_test_ok ? 'worked' : 'failed'}`}</>, '/super-admin/bd-courier')}
          {Object.entries(p.billing_gateways).map(([code, g]) => row(`Payments to the platform: ${code}`, <State value={g.connected ? (g.enabled ? 'connected' : 'switched off') : 'not connected'} />,
            <>{g.hint ?? ''}{g.sandbox ? ' · sandbox' : ''}</>, '/super-admin/subscriptions?tab=rules'))}
          {row('Cloud Calling gateway', <State value={p.pbx?.online ? 'online' : p.pbx?.last_seen_at ? 'offline' : 'never checked in'} error={!!p.pbx?.last_seen_at && !p.pbx?.online} />,
            <>{p.pbx?.version ?? ''}{p.pbx?.last_seen_at && ` · last check-in ${timeAgo(p.pbx.last_seen_at)}`}</>, '/super-admin/pbx?tab=gateway')}
          {ai ? row('AI models (AI assistant)', <State value={ai.has_key ? (ai.enabled ? 'connected' : 'switched off') : 'not connected'} />,
            ai.has_key ? <>{answering(ai.providers).map((p) => `${p.name} · ${p.model}`).join(', then ') || `${AI_PROVIDER_INFO[ai.provider ?? 'GEMINI'].name} · ${ai.model}`}</> : 'Add a key in the AI models card below')
            : row('AI services', <Badge variant="neutral">none</Badge>, p.ai.note)}
        </TableBody>
      </Table>
    </Card>
  )
}

export default function OtherIntegrationsPage() {
  const queryClient = useQueryClient()
  const [state, update] = useUrlState({ tab: 'stores' })
  const q = useQuery({ queryKey: ['platform-integrations'], queryFn: integrationsOverview, refetchInterval: 60_000 })
  const retry = useMutation({
    mutationFn: (v: { kind: 'store_jobs' | 'courier_events'; id: string }) => retryIntegration(v.kind, v.id),
    onSuccess: (r) => {
      toast.success(r.requeued != null ? `${r.requeued} job(s) queued again` : `${r.retried ?? 0} event(s) processed again`)
      void queryClient.invalidateQueries({ queryKey: ['platform-integrations'] })
    },
  })
  const d = q.data
  const storeErrors = d?.stores.filter((s) => s.status === 'ERROR' || s.failed_jobs > 0).length ?? 0
  const courierErrors = d?.couriers.filter((c) => c.failed_events_24h > 0 || /error|fail/i.test(c.api_status ?? '')).length ?? 0
  return (
    <div className="space-y-4">
      <PageHeader title="Other Integrations" description="Every merchant's stores, couriers, payment gateways and ad accounts, plus the platform's own services. Merchant credentials stay with the merchant; this shows state and errors, with safe retries." />
      {q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !d ? <CardsSkeleton count={4} /> : (
        <>
          <StatGroup>
            <StatCard label="Stores connected" value={formatNumber(d.stores.length)} hint={`${storeErrors} with errors or failed jobs`} tone={storeErrors ? 'negative' : 'default'} />
            <StatCard label="Courier accounts" value={formatNumber(d.couriers.length)} hint={`${courierErrors} with failures`} tone={courierErrors ? 'warning' : 'default'} />
            <StatCard label="Merchant payment gateways" value={formatNumber(d.payments.length)} hint={`${d.payments.filter((p) => p.errors_24h > 0).length} with errors in 24 h`} />
            <StatCard label="Ad accounts" value={formatNumber(d.ads.length)} hint={`${d.ads.filter((a) => /error/i.test(a.status)).length} with errors`} />
          </StatGroup>
          <Platform p={d.platform} />
          <MetaAppCard />
          <AiModelCard />
          <EmailServiceCard />
          <Tabs value={state.tab} onValueChange={(tab) => update({ tab })}>
            <TabsList>
              <TabsTrigger value="stores"><BrandLogo brand="shopify" size={16} decorative /><BrandLogo brand="woocommerce" size={16} decorative />Shopify & WooCommerce</TabsTrigger>
              <TabsTrigger value="couriers">Couriers</TabsTrigger>
              <TabsTrigger value="payments">Payment gateways</TabsTrigger>
              <TabsTrigger value="ads">Ads</TabsTrigger>
            </TabsList>
            <Card className="mt-3 gap-0 overflow-hidden py-0">
              <TabsContent value="stores" className="m-0">
                {d.stores.length === 0 ? <EmptyState title="No store connected" /> : (
                  <div className="overflow-x-auto"><Table>
                    <TableHeader><TableRow><TableHead>Merchant</TableHead><TableHead>Store</TableHead><TableHead>Status</TableHead><TableHead>Last sync</TableHead><TableHead>Last order</TableHead><TableHead>Problems</TableHead><TableHead /></TableRow></TableHeader>
                    <TableBody>{d.stores.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="text-sm"><M m={s.merchant} /></TableCell>
                        <TableCell className="text-xs">{s.platform.toLowerCase()} · {s.domain}</TableCell>
                        <TableCell><State value={s.status} /></TableCell>
                        <TableCell className="text-xs">{s.last_sync_at ? timeAgo(s.last_sync_at) : 'never'}</TableCell>
                        <TableCell className="text-xs">{s.last_order_at ? timeAgo(s.last_order_at) : '—'}</TableCell>
                        <TableCell className="max-w-72 text-xs">
                          {s.failed_jobs > 0 && <p className="text-red-500">{s.failed_jobs} failed sync job(s)</p>}
                          {s.overdue_jobs > 0 && <p className="text-amber-500">{s.overdue_jobs} waiting too long</p>}
                          {s.webhook_errors_24h > 0 && <p className="text-amber-500">{s.webhook_errors_24h} webhook error(s) in 24 h</p>}
                          {s.last_error && <p className="line-clamp-2 text-muted-foreground">{s.last_error}</p>}
                        </TableCell>
                        <TableCell className="text-right">{d.can.edit && s.failed_jobs > 0 && (
                          <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate({ kind: 'store_jobs', id: s.id })}><RotateCcw /> Retry jobs</Button>)}</TableCell>
                      </TableRow>))}</TableBody>
                  </Table></div>
                )}
              </TabsContent>
              <TabsContent value="couriers" className="m-0">
                {d.couriers.length === 0 ? <EmptyState title="No courier account connected" /> : (
                  <div className="overflow-x-auto"><Table>
                    <TableHeader><TableRow><TableHead>Merchant</TableHead><TableHead>Courier</TableHead><TableHead>API</TableHead><TableHead>Last update from courier</TableHead><TableHead>Problems</TableHead><TableHead /></TableRow></TableHeader>
                    <TableBody>{d.couriers.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="text-sm"><M m={c.merchant} /></TableCell>
                        <TableCell className="text-xs">{c.name}{c.provider && <span className="text-muted-foreground"> · {c.provider}</span>}</TableCell>
                        <TableCell><State value={c.api_status ?? (c.api_enabled ? 'connected' : 'off')} /></TableCell>
                        <TableCell className="text-xs">{c.last_event_at ? timeAgo(c.last_event_at) : 'none yet'}</TableCell>
                        <TableCell className="text-xs">
                          {c.failed_events_24h > 0 && <p className="text-red-500">{c.failed_events_24h} status update(s) failed in 24 h</p>}
                          {c.failed_bookings_7d > 0 && <p className="text-amber-500">{c.failed_bookings_7d} courier error(s) in 7 days</p>}
                        </TableCell>
                        <TableCell className="text-right">{d.can.edit && c.failed_events_24h > 0 && (
                          <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate({ kind: 'courier_events', id: c.id })}><RotateCcw /> Retry updates</Button>)}</TableCell>
                      </TableRow>))}</TableBody>
                  </Table></div>
                )}
              </TabsContent>
              <TabsContent value="payments" className="m-0">
                {d.payments.length === 0 ? <EmptyState title="No merchant takes online payments" description="Merchants' own bKash / PayStation accounts for customer advances appear here." /> : (
                  <Table>
                    <TableHeader><TableRow><TableHead>Merchant</TableHead><TableHead>Gateways on</TableHead><TableHead>Callbacks in 24 h</TableHead><TableHead>Last callback</TableHead><TableHead>Errors in 24 h</TableHead></TableRow></TableHeader>
                    <TableBody>{d.payments.map((p) => (
                      <TableRow key={p.merchant.id}>
                        <TableCell className="text-sm"><M m={p.merchant} /></TableCell>
                        <TableCell className="text-xs">{p.providers.join(', ')}</TableCell>
                        <TableCell className="text-xs tabular-nums">{formatNumber(p.events_24h)}</TableCell>
                        <TableCell className="text-xs">{p.last_event_at ? timeAgo(p.last_event_at) : 'none yet'}</TableCell>
                        <TableCell className={p.errors_24h ? 'text-xs text-red-500' : 'text-xs'}>{formatNumber(p.errors_24h)}</TableCell>
                      </TableRow>))}</TableBody>
                  </Table>
                )}
              </TabsContent>
              <TabsContent value="ads" className="m-0">
                {d.ads.length === 0 ? <EmptyState title="No ad account connected" /> : (
                  <Table>
                    <TableHeader><TableRow><TableHead>Merchant</TableHead><TableHead>Platform</TableHead><TableHead>Account</TableHead><TableHead>Status</TableHead><TableHead>Last error</TableHead></TableRow></TableHeader>
                    <TableBody>{d.ads.map((a, i) => (
                      <TableRow key={`${a.merchant.id}-${a.platform}-${i}`}>
                        <TableCell className="text-sm"><M m={a.merchant} /></TableCell>
                        <TableCell className="text-xs">{a.platform.toLowerCase()}</TableCell>
                        <TableCell className="text-xs">{a.name ?? '—'}</TableCell>
                        <TableCell><State value={a.status} /></TableCell>
                        <TableCell className="max-w-72 text-xs text-muted-foreground"><span className="line-clamp-2">{a.last_error ?? ''}</span></TableCell>
                      </TableRow>))}</TableBody>
                  </Table>
                )}
              </TabsContent>
            </Card>
          </Tabs>
          <p className="text-xs text-muted-foreground">
            Retries hand failed work back to the normal job queue; each job and courier update is applied once even if retried. To test a merchant's own connection, open a customer view from Support & Issues — their credentials are never used from here.
          </p>
        </>
      )}
    </div>
  )
}

function CopyValue({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="flex items-center gap-2 rounded-[10px] border bg-muted/40 px-2.5 py-1.5">
        <code className="min-w-0 flex-1 truncate text-xs">{value}</code>
        <Button size="icon-sm" variant="ghost" className="size-6" aria-label={`Copy ${label}`}
          onClick={() => void navigator.clipboard.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }).catch(() => undefined)}>
          {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </Button>
      </div>
    </div>
  )
}

/** The one Meta app every store connects through ("Continue with Facebook" in Messaging). */
function MetaAppCard() {
  const qc = useQueryClient()
  const status = useQuery({ queryKey: ['platform-meta-app'], queryFn: metaAppStatus })
  const [form, setForm] = useState<{ app_id: string; app_secret: string; login_config_id: string; business_config_id: string; whatsapp_config_id: string } | null>(null)
  const [clearing, setClearing] = useState(false)
  const done = () => void qc.invalidateQueries({ queryKey: ['platform-meta-app'] })
  const save = useMutation({
    mutationFn: (newToken: boolean) => saveMetaApp({ ...form!, new_verify_token: newToken }),
    onSuccess: (r) => { toast.success(`Saved${r.name ? `: ${r.name}` : ''}`); setForm(null); done() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const s = status.data
  if (status.error) return <ErrorState error={status.error} onRetry={() => status.refetch()} />
  if (!s) return null
  const saved = !!(s.app_id && s.has_secret && s.login_config_id)
  const edit = () => setForm({
    app_id: s.app_id ?? '', app_secret: '', login_config_id: s.login_config_id ?? '', business_config_id: s.business_config_id ?? '', whatsapp_config_id: s.whatsapp_config_id ?? '',
  })

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-sm"><BrandName brand="meta" size={20}>Meta app (Messaging)</BrandName></CardTitle>
          <CardDescription>Stores connect Facebook Pages, Instagram and WhatsApp through this app with “Continue with Facebook”. The App Secret is kept encrypted and never shown.</CardDescription>
        </div>
        <Badge variant={saved ? 'success' : 'neutral'}>{saved ? (s.whatsapp_config_id ? 'Pages, Instagram & WhatsApp' : 'Pages & Instagram') : 'Not set up'}</Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {form ? (
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(false) }}>
            <div className="space-y-1.5"><Label htmlFor="meta-app-id">App ID</Label><Input id="meta-app-id" value={form.app_id} inputMode="numeric" onChange={(e) => setForm({ ...form, app_id: e.target.value.trim() })} placeholder="1653473169830242" /></div>
            <div className="space-y-1.5"><Label htmlFor="meta-app-secret">App Secret</Label><Input id="meta-app-secret" type="password" autoComplete="off" value={form.app_secret} onChange={(e) => setForm({ ...form, app_secret: e.target.value.trim() })} placeholder={s.has_secret ? 'Saved — paste only to change' : 'From App settings → Basic'} /></div>
            <div className="space-y-1.5"><Label htmlFor="meta-login-config">Login for Business configuration ID</Label><Input id="meta-login-config" value={form.login_config_id} inputMode="numeric" onChange={(e) => setForm({ ...form, login_config_id: e.target.value.trim() })} placeholder="911022668675556" /></div>
            <div className="space-y-1.5"><Label htmlFor="meta-business-config">Business login configuration ID (optional, “Connect using Business”)</Label><Input id="meta-business-config" value={form.business_config_id} inputMode="numeric" onChange={(e) => setForm({ ...form, business_config_id: e.target.value.trim() })} placeholder="System-user token configuration" /></div>
            <div className="space-y-1.5"><Label htmlFor="meta-wa-config">WhatsApp Embedded Signup configuration ID (optional)</Label><Input id="meta-wa-config" value={form.whatsapp_config_id} inputMode="numeric" onChange={(e) => setForm({ ...form, whatsapp_config_id: e.target.value.trim() })} placeholder="After Tech Provider approval" /></div>
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" disabled={save.isPending || !form.app_id || !form.login_config_id || (!form.app_secret && !s.has_secret)}>{save.isPending && <Spinner />} Check with Meta & save</Button>
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            <span>App ID <span className="font-mono">{s.app_id ?? '—'}</span></span>
            <span>Login configuration <span className="font-mono">{s.login_config_id ?? '—'}</span></span>
            <span>Business login <span className="font-mono">{s.business_config_id ?? 'not yet'}</span></span>
            <span>WhatsApp configuration <span className="font-mono">{s.whatsapp_config_id ?? 'not yet'}</span></span>
            {s.can_manage && (
              <span className="ml-auto flex gap-2">
                <Button size="sm" variant="outline" onClick={edit}>{saved ? 'Change' : 'Set up'}</Button>
                {saved && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setClearing(true)}>Remove</Button>}
              </span>
            )}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <CopyValue label="Valid OAuth redirect URI (Facebook Login for Business → Settings)" value={s.redirect_uri} />
          <CopyValue label="Webhook callback URL (Webhooks → Page, Instagram, WhatsApp)" value={s.webhook_url} />
          {s.verify_token && <CopyValue label="Webhook verify token" value={s.verify_token} />}
        </div>
      </CardContent>
      <ConfirmDialog open={clearing} onOpenChange={setClearing} destructive title="Remove the Meta app?"
        description="Stores can no longer connect, and messages stop arriving for every connected Page, Instagram account and WhatsApp number until it is saved again."
        confirmLabel="Remove" onConfirm={async () => { await clearMetaApp(); toast.success('Removed'); done() }} />
    </Card>
  )
}

/** Fullfilio's email service: stores without their own mailbox send customer emails through it (Resend). */
function EmailServiceCard() {
  const qc = useQueryClient()
  const status = useQuery({ queryKey: ['platform-email-service'], queryFn: emailServiceStatus })
  const [form, setForm] = useState<(EmailServiceInput & { api_key: string }) | null>(null)
  const [clearing, setClearing] = useState(false)
  const done = () => void qc.invalidateQueries({ queryKey: ['platform-email-service'] })
  const save = useMutation({
    mutationFn: (v: EmailServiceInput) => saveEmailService(v),
    onSuccess: (r) => { toast.success(r.tested ? 'Saved. A test email went to you.' : 'Saved'); setForm(null); done() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const s = status.data
  if (status.error) return <ErrorState error={status.error} onRetry={() => status.refetch()} />
  if (!s) return null
  const ready = s.enabled && s.has_key && !!s.from_email
  const toggle = (enabled: boolean) => save.mutate({ enabled, from_email: s.from_email, from_name: s.from_name, daily_limit: s.daily_limit })

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-sm">Email service (customer emails)</CardTitle>
          <CardDescription>
            Stores that do not connect their own mailbox send order emails through Fullfilio, from this address with the store's name; replies go to the store.
            Uses a Resend API key (kept encrypted, never shown) and a sending domain verified at Resend.
          </CardDescription>
        </div>
        <Badge variant={ready ? 'success' : 'neutral'}>{ready ? 'On' : s.has_key ? 'Off' : 'Not set up'}</Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {form ? (
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ ...form, send_test: true }) }}>
            <div className="space-y-1.5"><Label htmlFor="es-from">Sender address</Label><Input id="es-from" type="email" value={form.from_email} onChange={(e) => setForm({ ...form, from_email: e.target.value.trim() })} placeholder="orders@mail.fullfilio.com" /></div>
            <div className="space-y-1.5"><Label htmlFor="es-name">Fallback sender name</Label><Input id="es-name" value={form.from_name} maxLength={80} onChange={(e) => setForm({ ...form, from_name: e.target.value })} placeholder="Fullfilio" /></div>
            <div className="space-y-1.5"><Label htmlFor="es-key">Resend API key</Label><Input id="es-key" type="password" autoComplete="off" value={form.api_key} onChange={(e) => setForm({ ...form, api_key: e.target.value.trim() })} placeholder={s.has_key ? `Saved (${s.key_hint}) — paste only to change` : 're_…'} /></div>
            <div className="space-y-1.5"><Label htmlFor="es-limit">Emails per store per day</Label><Input id="es-limit" type="number" min={0} max={100000} value={form.daily_limit} onChange={(e) => setForm({ ...form, daily_limit: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })} /></div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Stores may use it</label>
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" disabled={save.isPending || !form.from_email || (!form.api_key && !s.has_key)}>{save.isPending && <Spinner />} Send a test email & save</Button>
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            <span>From <span className="font-mono">{s.from_email || '—'}</span></span>
            <span>Key <span className="font-mono">{s.key_hint ?? 'not saved'}</span></span>
            <span>{formatNumber(s.daily_limit)} emails per store per day</span>
            {s.can_manage && (
              <span className="ml-auto flex gap-2">
                {s.has_key && <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => toggle(!s.enabled)}>{s.enabled ? 'Switch off' : 'Switch on'}</Button>}
                <Button size="sm" variant="outline" onClick={() => setForm({ enabled: s.enabled || !s.has_key, from_email: s.from_email, from_name: s.from_name, daily_limit: s.daily_limit, api_key: '' })}>{s.has_key ? 'Change' : 'Set up'}</Button>
                {s.has_key && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setClearing(true)}>Remove key</Button>}
              </span>
            )}
          </div>
        )}
      </CardContent>
      <ConfirmDialog open={clearing} onOpenChange={setClearing} destructive title="Remove the email service key?"
        description="The service switches off. Stores using it stop sending customer emails until they connect their own mailbox or the key is saved again."
        confirmLabel="Remove" onConfirm={async () => { await clearEmailService(); toast.success('Removed'); done() }} />
    </Card>
  )
}

const AI_PROVIDER_INFO: Record<AiProviderName, { name: string; model: string; placeholder: string; where: string }> = {
  GEMINI: { name: 'Gemini', model: 'gemini-3.5-flash-lite', placeholder: 'AIza…', where: 'A key that starts with AIza: Google Cloud console → APIs & Services → Credentials.' },
  OPENAI: { name: 'OpenAI', model: 'gpt-4.1-mini', placeholder: 'sk-…', where: 'A key that starts with sk-: platform.openai.com → API keys (the account needs credit).' },
  ANTHROPIC: { name: 'Claude', model: 'claude-opus-5-5', placeholder: 'sk-ant-…', where: 'A key that starts with sk-ant-: platform.claude.com → API keys. claude-opus-5-5 answers best; claude-haiku-5-5 costs much less.' },
  GROQ: { name: 'Groq', model: 'llama-3.3-70b-versatile', placeholder: 'gsk_…', where: 'A key that starts with gsk_: console.groq.com → API keys. Fast; its Whisper also writes voice notes down.' },
  OPENROUTER: { name: 'OpenRouter', model: 'openrouter/auto', placeholder: 'sk-or-…', where: 'A key that starts with sk-or-: openrouter.ai → Keys. One key for many companies\' models, like openai/gpt-4.1-mini.' },
  CUSTOM: { name: 'Custom (OpenAI-style)', model: '', placeholder: 'The key your address takes', where: 'Any API that speaks OpenAI\'s Chat Completions, like an OmniRoute or LiteLLM router: its https address (ending in /v1), a key and a model name.' },
}
/** The models that answer, in their order. */
const answering = (rows: AiProviderRow[] | undefined) => (rows ?? []).filter((p) => p.position != null).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
const ORDINAL = (n: number) => (n === 1 ? 'Answers first' : `Steps in ${n}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`)
const TIER: Record<1 | 2 | 3, string> = { 1: 'Lower cost', 2: 'Mid cost', 3: 'Higher cost' }

/**
 * The AI assistant's models in Messaging: one platform key per provider (Gemini, OpenAI, Claude, Groq, OpenRouter, any
 * OpenAI-style address), and as many of each provider's models as wanted, in the order they answer: the first answers,
 * the next one steps in when it fails (18 Dec 2026, the owner: "Gemini's models from low cost to high cost, Claude too,
 * and which model first, which second"). Stores never see which model answers.
 */
function AiModelCard() {
  const qc = useQueryClient()
  const status = useQuery({ queryKey: ['platform-ai-service'], queryFn: aiServiceStatus })
  const [editing, setEditing] = useState<{ id: AiProviderName; api_key: string; model: string; base_url: string } | null>(null)
  const [clearing, setClearing] = useState<AiProviderName | null>(null)
  const [adding, setAdding] = useState<{ provider: AiProviderName; model: string } | null>(null)
  const catalog = useQuery({ queryKey: ['platform-ai-models', adding?.provider], queryFn: () => aiModelsList(adding!.provider), enabled: !!adding, staleTime: 5 * 60_000 })
  const done = () => void qc.invalidateQueries({ queryKey: ['platform-ai-service'] })
  const order = useMutation({
    mutationFn: (v: { enabled: boolean; providers: Array<{ id: AiProviderName; model: string | null; on: boolean }> }) => aiServiceSave(v),
    onSuccess: () => { toast.success('Saved'); done() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const saveProvider = useMutation({
    mutationFn: (v: { provider: AiProviderName; api_key?: string; model?: string; base_url?: string }) => aiProviderSave(v),
    onSuccess: (r, v) => {
      const name = AI_PROVIDER_INFO[v.provider].name
      // A model name typed with a slip ("ilama-…"): saved under the provider's own name for it.
      // The model failed the practice chat: saved, not switched on; the models answering now stay as they are.
      if (r.held) toast.error(r.held, { duration: 20_000 })
      else toast.success(r.corrected_from ? `${name} has no "${r.corrected_from}": saved as ${r.model}, which it answered with.` : r.tested ? `${name} answered a practice chat. Saved.` : 'Saved')
      setEditing(null)
      done()
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const addModel = useMutation({
    mutationFn: (v: { provider: AiProviderName; model: string }) => aiModelAdd(v.provider, v.model),
    onSuccess: (r) => {
      if (r.held) toast.error(r.held, { duration: 20_000 })
      else toast.success(r.corrected_from ? `Added as ${r.model} (the provider's name for "${r.corrected_from}")` : `${r.model} answered a practice chat. Added.`)
      setAdding(null)
      done()
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const s = status.data
  if (status.error) return <ErrorState error={status.error} onRetry={() => status.refetch()} />
  if (!s) return null
  // An older server sends one provider: shown as a list of one.
  const rows: AiProviderRow[] = s.providers ?? [{ id: s.provider ?? 'GEMINI', name: AI_PROVIDER_INFO[s.provider ?? 'GEMINI'].name, model: s.model, default_model: s.model, base_url: null, on: true, has_key: s.has_key, key_hint: s.key_hint, voice: true, position: s.has_key ? 1 : null }]
  const models = rows.filter((p) => p.listed ?? true)
  // One row per provider for its key (the first row of each).
  const providers = rows.filter((p, i) => rows.findIndex((x) => x.id === p.id) === i)
  const live = answering(rows)
  const ready = s.enabled && live.length > 0
  const list = (next: AiProviderRow[]) => next.map((p) => ({ id: p.id, model: p.model || null, on: p.on }))
  const move = (i: number, by: -1 | 1) => {
    const next = [...models]
    const [it] = next.splice(i, 1)
    next.splice(i + by, 0, it)
    order.mutate({ enabled: s.enabled, providers: list(next) })
  }
  const toggle = (i: number) => order.mutate({ enabled: s.enabled, providers: list(models.map((p, j) => (j === i ? { ...p, on: !p.on } : p))) })
  const remove = (i: number) => order.mutate({ enabled: s.enabled, providers: list(models.filter((_, j) => j !== i)) })
  const busy = order.isPending || saveProvider.isPending || addModel.isPending
  const withKey = providers.filter((p) => p.has_key)
  const inList = new Set(models.map((p) => `${p.id}:${p.model}`))

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-sm">AI models (AI assistant)</CardTitle>
          <CardDescription>
            Answers customers in Messenger, Instagram, WhatsApp and the website chat for stores that turn on the AI assistant. Put the models in the
            order you want: the first answers, and when it fails (a refused key, a closed model, a limit, an outage) the next one answers instead.
            Stores never see which model answers. Each key is checked with its provider before it is saved and never shown again.
          </CardDescription>
        </div>
        <Badge variant={ready ? 'success' : 'neutral'}>{ready ? 'On' : live.length ? 'Off' : 'Not set up'}</Badge>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <span>{live.length ? <>Answering: <span className="font-medium">{live.map((p) => p.model).join(', then ')}</span></> : 'No model can answer yet: save a provider key first'}</span>
          {s.can_manage && live.length > 0 && (
            <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => order.mutate({ enabled: !s.enabled, providers: list(models) })}>
              {s.enabled ? 'Switch off for every store' : 'Switch on: stores may use it'}
            </Button>
          )}
        </div>

        <section className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-medium">Models, in the order they answer</h3>
            {s.can_manage && withKey.length > 0 && !adding && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setAdding({ provider: withKey[0].id, model: '' })}>Add a model</Button>
            )}
          </div>
          {adding && (
            <form className="grid gap-3 rounded-md border p-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto]" onSubmit={(e) => { e.preventDefault(); if (adding.model) addModel.mutate(adding) }}>
              <div className="space-y-1.5">
                <Label htmlFor="ai-add-provider">Provider</Label>
                <Select value={adding.provider} onValueChange={(v) => setAdding({ provider: v as AiProviderName, model: '' })}>
                  <SelectTrigger id="ai-add-provider"><SelectValue /></SelectTrigger>
                  <SelectContent>{withKey.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="ai-add-model">Model, lower cost first</Label>
                <Select value={adding.model} onValueChange={(v) => setAdding({ ...adding, model: v })} disabled={catalog.isLoading}>
                  <SelectTrigger id="ai-add-model" className="font-mono">{catalog.isLoading ? <span className="text-muted-foreground">Reading the models…</span> : <SelectValue placeholder="Choose a model" />}</SelectTrigger>
                  <SelectContent className="max-h-80">
                    {(catalog.data?.models ?? []).map((m) => (
                      <SelectItem key={m.id} value={m.id} disabled={inList.has(`${adding.provider}:${m.id}`)}>
                        <span className="font-mono">{m.id}</span><span className="ml-2 text-xs text-muted-foreground">{TIER[m.tier]}{inList.has(`${adding.provider}:${m.id}`) ? ' · in the list' : ''}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {catalog.data?.from === 'KNOWN' ? `${AI_PROVIDER_INFO[adding.provider].name} did not send its list, so these are the models we know. ` : catalog.data ? `The models your ${AI_PROVIDER_INFO[adding.provider].name} key may use. ` : ''}
                  Cost is by model family (lite, mini and haiku cost least; pro and opus most), not a price.
                </p>
              </div>
              <div className="flex items-end gap-2">
                <Button type="submit" disabled={busy || !adding.model}>{addModel.isPending && <Spinner />} Check & add</Button>
                <Button type="button" variant="ghost" onClick={() => setAdding(null)}>Cancel</Button>
              </div>
            </form>
          )}
          {models.length ? (
            <ol className="divide-y rounded-md border">
              {models.map((p, i) => (
                <li key={p.key ?? `${p.id}:${p.model}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
                  {s.can_manage && (
                    <span className="flex flex-col">
                      <button type="button" aria-label={`Move ${p.model} up`} className="text-muted-foreground hover:text-foreground disabled:opacity-30" disabled={busy || i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></button>
                      <button type="button" aria-label={`Move ${p.model} down`} className="text-muted-foreground hover:text-foreground disabled:opacity-30" disabled={busy || i === models.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></button>
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-sm">{p.model || 'no model yet'}</span>
                    <span className="text-xs text-muted-foreground">{p.name}{p.tier ? ` · ${TIER[p.tier]}` : ''}{!p.has_key ? ' · no key' : ''}</span>
                  </span>
                  <span className="text-xs">{p.position ? <Badge variant={p.position === 1 ? 'success' : 'neutral'}>{ORDINAL(p.position)}</Badge> : <span className="text-muted-foreground">Not used</span>}</span>
                  {s.can_manage && (
                    <span className="flex gap-1">
                      {p.has_key && <Button size="sm" variant="ghost" disabled={busy} onClick={() => toggle(i)}>{p.on ? 'Don\'t use' : 'Use'}</Button>}
                      {models.filter((x) => x.id === p.id).length > 1 && <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => remove(i)}>Remove</Button>}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          ) : <p className="text-sm text-muted-foreground">No model yet. Save a provider key below, then add its models here.</p>}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Provider keys</h3>
          <ul className="divide-y rounded-md border">
            {providers.map((p) => {
              const info = AI_PROVIDER_INFO[p.id]
              const open = editing?.id === p.id
              return (
                <li key={p.id} className="space-y-3 px-3 py-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span className="min-w-36 font-medium">{p.name}</span>
                    {p.id === 'CUSTOM' && p.base_url && <span className="font-mono text-xs text-muted-foreground">{p.base_url}</span>}
                    <span className="font-mono text-xs text-muted-foreground">{p.has_key ? `key ${p.key_hint}` : 'no key'}</span>
                    {s.can_manage && (
                      <span className="ml-auto flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(open ? null : { id: p.id, api_key: '', model: p.model === p.default_model && p.id !== 'CUSTOM' ? '' : p.model, base_url: p.base_url ?? '' })}>{p.has_key ? 'Change' : 'Set up'}</Button>
                        {p.has_key && <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => setClearing(p.id)}>Remove key</Button>}
                      </span>
                    )}
                  </div>
                  {open && editing && (
                    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
                      e.preventDefault()
                      saveProvider.mutate({ provider: p.id, api_key: editing.api_key || undefined, model: editing.model, ...(p.id === 'CUSTOM' ? { base_url: editing.base_url } : {}) })
                    }}>
                      <p className="text-xs text-muted-foreground sm:col-span-2">{info.where}</p>
                      {p.id === 'CUSTOM' && (
                        <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="ai-base">Address</Label><Input id="ai-base" className="font-mono" value={editing.base_url} onChange={(e) => setEditing({ ...editing, base_url: e.target.value.trim() })} placeholder="https://your-router.example.com/v1" /></div>
                      )}
                      <div className="space-y-1.5"><Label htmlFor="ai-key">{info.name} API key</Label><Input id="ai-key" type="password" autoComplete="off" value={editing.api_key} onChange={(e) => setEditing({ ...editing, api_key: e.target.value.trim() })} placeholder={p.has_key ? `Saved (${p.key_hint}), paste only to change` : info.placeholder} /></div>
                      <div className="space-y-1.5">
                        <Label htmlFor="ai-model">First model</Label>
                        <Input id="ai-model" className="font-mono" value={editing.model} onChange={(e) => setEditing({ ...editing, model: e.target.value.trim() })} placeholder={info.model || 'The model name your address uses'}
                          autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-describedby="ai-model-help" />
                        {p.id !== 'CUSTOM' && (
                          <p id="ai-model-help" className="text-xs text-muted-foreground">
                            Leave it empty to use <button type="button" className="font-mono text-foreground underline underline-offset-2" onClick={() => setEditing({ ...editing, model: '' })}>{info.model}</button>.
                            {' '}More models of {info.name}: Add a model above, once the key is saved.
                          </p>
                        )}
                        {!p.voice && <p className="text-xs text-muted-foreground">It does not hear voice notes: Gemini, OpenAI or Groq in the list writes them down.</p>}
                      </div>
                      <div className="flex gap-2 sm:col-span-2">
                        <Button type="submit" disabled={busy || (!editing.api_key && !p.has_key) || (p.id === 'CUSTOM' && (!editing.base_url || !editing.model))}>{saveProvider.isPending && <Spinner />} Check with {info.name} & save</Button>
                        <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                      </div>
                    </form>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      </CardContent>
      <ConfirmDialog open={!!clearing} onOpenChange={(o) => !o && setClearing(null)} destructive title={`Remove the ${clearing ? AI_PROVIDER_INFO[clearing].name : ''} key?`}
        description={live.filter((p) => p.id !== clearing).length
          ? `Its models stop answering; the next in the list answers instead (${live.filter((p) => p.id !== clearing).map((p) => p.model).join(', then ')}).`
          : 'No other provider has a key: the AI assistant stops answering in every store until a key is saved again; customers\' messages wait in the inbox for the team. Stores keep their settings and examples.'}
        confirmLabel="Remove" onConfirm={async () => { if (clearing) await aiServiceClear(clearing); toast.success('Removed'); setClearing(null); done() }} />
    </Card>
  )
}
