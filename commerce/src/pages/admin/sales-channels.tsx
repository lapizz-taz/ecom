import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LogoMark } from '@/components/brand/logo'
import { BrandLogo, BrandName } from '@/components/brand/brand-logo'
import { AlertTriangle, ArrowLeftRight, Check, ChevronDown, Copy, Download, ExternalLink, Pause, Plug, PlugZap, Radar, RefreshCw, Stethoscope, Unplug, Webhook, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { reportError } from '@/lib/monitoring'
import { toast } from '@/lib/toast'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Field } from '@/components/common/field'
import { FormDialog } from '@/components/common/form-dialog'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, ErrorState, Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/features/auth/auth-context'
import { AdTrackingDialog, adPlatformsOn, useAdTracking } from '@/features/channels/ad-tracking'
import { useStoreConfig } from '@/hooks/use-store-config'
import { formatMoney, timeAgo } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { StoreMode } from '@/types/domain'
import { useStoreAddress } from '@/hooks/use-store-address'
import {
  type ChannelCheck, type ChannelImport, type ChannelPlatform, disconnectChannel, dismissImport, fixWebhooks, listChannelImports, listChannels,
  reconnectChannel, retryImport, type SalesChannel, saveChannelSettings, setStoreMode, type SetupResult, shopifyAppUrl, shopifyClientConnect, shopifyConnect, shopifyRedirectUri, shopifyToken, saveSyncSettings, syncChannel,
  testChannel, WOO_PLUGIN_DOWNLOAD, wooConnect, wooKeys,
} from '@/services/channels'

const PLATFORM: Record<ChannelPlatform, { name: string; mark: ReactNode }> = {
  SHOPIFY: { name: 'Shopify', mark: <BrandLogo brand="shopify" size={28} decorative /> },
  WOOCOMMERCE: { name: 'WooCommerce', mark: <BrandLogo brand="woocommerce" size={28} decorative /> },
}

const STATUS: Record<SalesChannel['status'], { label: string; className: string }> = {
  CONNECTED: { label: 'Connected', className: 'bg-foreground text-background' },
  ERROR: { label: 'Needs attention', className: 'ring-1 ring-inset ring-foreground/50' },
  PENDING: { label: 'Waiting for approval', className: 'bg-muted text-muted-foreground' },
  DISCONNECTED: { label: 'Disconnected', className: 'bg-muted text-muted-foreground' },
}

export default function SalesChannelsPage() {
  const store = useStoreAddress()
  const { can } = useAuth()
  const manage = can('settings.manage')
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const channels = useQuery({ queryKey: ['sales-channels'], queryFn: listChannels, refetchInterval: (q) => (q.state.data?.some((c) => c.status === 'PENDING') ? 5000 : false) })
  const [dialog, setDialog] = useState<ChannelPlatform | 'ADS' | null>(null)
  const ads = useAdTracking(can('settings.view'))
  const adsOn = adPlatformsOn(ads.data)

  // Back from Shopify / WooCommerce approval.
  useEffect(() => {
    const connected = params.get('connected')
    const error = params.get('error')
    if (!connected && !error && !params.get('channel')) return
    if (connected) toast.success(`${connected === 'shopify' ? 'Shopify' : 'WooCommerce'} connected — orders will arrive automatically`)
    if (error) toast.error(error)
    void queryClient.invalidateQueries({ queryKey: ['sales-channels'] })
    setParams((p) => { p.delete('connected'); p.delete('error'); p.delete('success'); p.delete('user_id'); p.delete('woo'); return p }, { replace: true })
  }, [params, setParams, queryClient])

  const config = useStoreConfig()
  const mode = config.data?.storefront.mode ?? 'OWN'
  const storeOpen = mode === 'OWN'
  const live = (channels.data ?? []).filter((c) => c.status !== 'DISCONNECTED')
  const old = (channels.data ?? []).filter((c) => c.status === 'DISCONNECTED')
  // Until the stores have loaded we don't know what is connected: show nothing rather than
  // "Not connected" + Connect, which would flip to "Add store" a moment later.
  const known = channels.data !== undefined

  return (
    <div className="space-y-5">
      <PageHeader title="Sales channels" description="Where your orders come from. Orders from a connected store land in Web Orders like any other order." />

      <StoreModeCard manage={manage} channels={live} known={known} />

      <div className="grid gap-3 md:grid-cols-3">
        <SourceCard mark={<LogoMark className="size-6" />} title="Your store" subtitle={store.url ? store.url.replace(/^https?:\/\//, '') : 'No store address'}
          status={!config.data ? null : storeOpen ? <Pill className="bg-foreground text-background">Online</Pill> : <Pill className="bg-muted text-muted-foreground">Off</Pill>}
          actions={<>
            {manage && storeOpen && <Button size="sm" asChild><Link to="/admin/store/theme">Edit theme</Link></Button>}
            {can('settings.view') && <Button size="sm" variant="outline" onClick={() => setDialog('ADS')}><Radar /> Ad tracking</Button>}
            {store.url && <Button size="sm" variant="outline" asChild><a href={store.url} target="_blank" rel="noreferrer"><ExternalLink /> View</a></Button>}
          </>}
          flow={can('settings.view') ? <AdTrackingLine on={adsOn} loading={ads.isLoading} onOpen={() => setDialog('ADS')} /> : undefined}>
          Built in. Checkout, courier booking, fraud checks and messages work out of the box.
        </SourceCard>
        {(['SHOPIFY', 'WOOCOMMERCE'] as const).map((p) => {
          const mine = live.filter((c) => c.platform === p)
          // Only the store customers buy on runs; the other one is paused.
          const paused = mine.length > 0 && mode !== p
          return (
            <SourceCard key={p} mark={PLATFORM[p].mark} title={PLATFORM[p].name}
              onOpen={manage ? () => setDialog(p) : undefined}
              flow={<SyncFlow platform={p} live={!paused && mine.some((c) => c.status === 'CONNECTED')} />}
              subtitle={!known ? 'Checking…' : mine.length ? `${mine.length} store${mine.length === 1 ? '' : 's'} connected${paused ? ' · paused' : ''}` : 'Not connected'}
              status={!known ? null : paused ? <Pill className="bg-muted text-muted-foreground">Paused</Pill>
                : mine.length ? <Pill className={STATUS[mine.some((c) => c.status !== 'CONNECTED') ? 'ERROR' : 'CONNECTED'].className}>{mine.some((c) => c.status !== 'CONNECTED') ? 'Check' : 'Connected'}</Pill> : null}
              actions={<>
                {manage && !known && <Skeleton aria-hidden className="h-8 w-[104px] rounded-[10px]" />}
                {manage && known && <Button size="sm" variant={mine.length ? 'outline' : 'default'} onClick={() => setDialog(p)}><Plug /> {mine.length ? 'Add store' : 'Connect'}</Button>}
                {p === 'WOOCOMMERCE' && <Button size="sm" variant="outline" asChild><a href={WOO_PLUGIN_DOWNLOAD} download><Download /> Plugin</a></Button>}
              </>}>
              {p === 'SHOPIFY' ? 'Orders arrive in seconds; shipping, delivery and returns go back to Shopify.'
                : 'Install our plugin, approve on your site. Orders, stock and returns stay in sync.'}
            </SourceCard>
          )
        })}
      </div>

      {channels.isLoading ? <div className="grid place-items-center py-10"><Spinner /></div>
        : channels.error ? <ErrorState error={channels.error} onRetry={() => channels.refetch()} />
          : live.map((c) => <ChannelCard key={c.id} c={c} manage={manage} />)}

      <ImportsCard channels={channels.data ?? []} />

      {old.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Disconnected — their imported orders stay. Connect again any time.</p>
          {old.map((c) => <DisconnectedRow key={c.id} c={c} manage={manage} />)}
        </div>
      )}

      {dialog === 'SHOPIFY' && <ShopifyDialog onClose={() => setDialog(null)} />}
      {dialog === 'WOOCOMMERCE' && <WooDialog onClose={() => setDialog(null)} />}
      {dialog === 'ADS' && <AdTrackingDialog manage={manage} onClose={() => setDialog(null)} />}
    </div>
  )
}

const MODES: Array<{ value: StoreMode; title: string; detail: string; mark: ReactNode }> = [
  { value: 'OWN', title: 'Our store', detail: 'Customers order on this website. Shopify and WooCommerce pause.', mark: <LogoMark className="size-5" /> },
  { value: 'SHOPIFY', title: 'Shopify', detail: 'You sell on Shopify. This website closes and sends visitors there; WooCommerce pauses.', mark: <BrandLogo brand="shopify" size={20} decorative /> },
  { value: 'WOOCOMMERCE', title: 'WooCommerce', detail: 'You sell on your WordPress store. This website closes and sends visitors there; Shopify pauses.', mark: <BrandLogo brand="woocommerce" size={20} decorative /> },
  { value: 'OFF', title: 'No website', detail: 'Phone, Facebook and walk-in orders only. This website closes and connected stores pause.', mark: <Unplug className="size-4 text-muted-foreground" /> },
]

/** Which store customers buy from. Only that one runs: anything but "Our store" closes this
 *  website (the database refuses website orders), and the other connected stores pause. */
function StoreModeCard({ manage, channels, known }: { manage: boolean; channels: SalesChannel[]; known: boolean }) {
  const queryClient = useQueryClient()
  const config = useStoreConfig()
  const saved = config.data?.storefront.mode ?? 'OWN'
  const savedUrl = config.data?.storefront.redirect_url ?? ''
  const [mode, setMode] = useState<StoreMode>(saved)
  const [url, setUrl] = useState(savedUrl)
  useEffect(() => { setMode(saved); setUrl(savedUrl) }, [saved, savedUrl])

  const platform = mode === 'SHOPIFY' || mode === 'WOOCOMMERCE' ? mode : null
  const suggested = platform ? channels.find((c) => c.platform === platform) : undefined
  const save = useMutation({
    mutationFn: () => setStoreMode(mode, platform ? (url.trim() || null) : null),
    onSuccess: (r) => {
      const name = r.mode === 'SHOPIFY' ? 'Shopify' : r.mode === 'WOOCOMMERCE' ? 'WooCommerce' : null
      toast.success(r.mode === 'OWN' ? 'Your website is taking orders. Shopify and WooCommerce are paused.'
        : name ? `${name} is in use. Your website is closed and other stores are paused.` : 'Your website is closed and connected stores are paused.')
      void queryClient.invalidateQueries({ queryKey: ['store-config'] })
      void queryClient.invalidateQueries({ queryKey: ['sales-channels'] })
      // The store just picked catches up on the orders it missed while paused.
      for (const c of channels.filter((x) => x.platform === r.mode && x.status === 'CONNECTED')) {
        syncChannel(c.id, 7).then(() => queryClient.invalidateQueries({ queryKey: ['sales-channels'] }))
          .catch((e) => reportError(e, { scope: 'store-mode-catch-up', channel: c.id }))
      }
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const dirty = mode !== saved || (platform !== null && url.trim() !== savedUrl)
  const notConnected = known && platform && !channels.some((c) => c.platform === platform && c.status === 'CONNECTED')

  return (
    <Card className="gap-3">
      <CardContent className="space-y-3">
        <div>
          <p className="font-medium">Where do customers buy?</p>
          <p className="text-sm text-muted-foreground">Pick one. Only that one runs; the others pause until you pick them. Orders already placed are not affected.</p>
        </div>
        <div role="radiogroup" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {MODES.map((m) => (
            <button key={m.value} type="button" role="radio" aria-checked={mode === m.value} disabled={!manage}
              onClick={() => { setMode(m.value); if (!url && m.value !== 'OWN' && m.value !== 'OFF') setUrl(suggested ? `https://${suggested.shop_domain}` : '') }}
              className={cn('rounded-lg border p-3 text-left transition-all duration-200 disabled:cursor-not-allowed',
                mode === m.value ? 'border-foreground bg-foreground/[0.03] shadow-sm' : 'hover:border-foreground/40')}>
              <span className="flex items-center gap-2 text-sm font-medium">
                <span className="grid h-5 w-6 shrink-0 place-items-center">{m.mark}</span>
                {m.title}
                <span className={cn('ml-auto grid size-4 place-items-center rounded-full border transition-colors', mode === m.value && 'border-foreground bg-foreground')}>
                  {mode === m.value && <Check className="size-3 text-background" />}
                </span>
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">{m.detail}</span>
            </button>
          ))}
        </div>
        {platform && (
          <div className="grid gap-2 sm:max-w-md animate-in fade-in-0 slide-in-from-top-1 duration-200">
            <Field label={`Your ${platform === 'SHOPIFY' ? 'Shopify' : 'WooCommerce'} store address`} hint="Visitors to this website are sent here.">
              <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourshop.com" disabled={!manage} />
            </Field>
            {notConnected && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><AlertTriangle className="size-3.5" />
                Connect your {platform === 'SHOPIFY' ? 'Shopify' : 'WooCommerce'} store below so its orders arrive here.</p>
            )}
          </div>
        )}
        {manage && (
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</Button>
            {dirty && <Button size="sm" variant="ghost" onClick={() => { setMode(saved); setUrl(savedUrl) }}>Cancel</Button>}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Pill({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium', className)}>{children}</span>
}

function SourceCard({ mark, title, subtitle, status, actions, children, flow, onOpen }: {
  mark: ReactNode; title: string; subtitle: string; status: ReactNode; actions: ReactNode; children: ReactNode
  /** A small live picture of what syncs. */
  flow?: ReactNode
  /** Clicking anywhere on the card (outside its buttons) opens the connect dialog. */
  onOpen?: () => void
}) {
  return (
    <Card className={cn('group gap-3 transition-[border-color,box-shadow,transform] duration-200', onOpen && 'cursor-pointer hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-sm')}
      onClick={onOpen ? (e) => { if (!(e.target as HTMLElement).closest('button, a')) onOpen() } : undefined}>
      <CardContent className="space-y-3">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg border text-sm font-medium">{mark}</span>
          <div className="min-w-0 flex-1">
            <p className="font-medium">{title}</p>
            <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
          </div>
          {status}
        </div>
        <p className="text-sm text-muted-foreground">{children}</p>
        {flow}
        <div className="flex flex-wrap gap-2">{actions}</div>
      </CardContent>
    </Card>
  )
}

/** Store ⇄ Fullfilio with what travels each way; the dots move while the connection is live. */
function SyncFlow({ platform, live }: { platform: ChannelPlatform; live: boolean }) {
  const items = [['Orders', '→'], ['Status', '←'], ['Stock', '⇄'], ['Returns', '←']] as const
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-2.5 py-2">
      <span className="grid size-4 shrink-0 place-items-center"><BrandLogo brand={platform === 'SHOPIFY' ? 'shopify' : 'woocommerce'} size={16} decorative /></span>
      <span className="relative h-px flex-1 bg-border">
        <span className={cn('absolute -top-[2px] size-[5px] rounded-full bg-foreground/70', live ? 'animate-[sync-dot_2.2s_linear_infinite]' : 'left-0 opacity-0 group-hover:animate-[sync-dot_2.2s_linear_infinite] group-hover:opacity-100')} />
        <span className={cn('absolute -top-[2px] size-[5px] rounded-full bg-foreground/40', live ? 'animate-[sync-dot-back_2.2s_linear_infinite_1.1s]' : 'opacity-0 group-hover:animate-[sync-dot-back_2.2s_linear_infinite_1.1s] group-hover:opacity-100')} />
      </span>
      <LogoMark className="size-4 shrink-0" />
      <span className="ml-1 hidden gap-1 xl:flex">
        {items.map(([l, d]) => <span key={l} className="rounded-md border bg-card px-1.5 py-px text-[10px] text-muted-foreground">{d} {l}</span>)}
      </span>
    </div>
  )
}

/** Store → ad platforms: which pixels run, with the server copy beside them. */
function AdTrackingLine({ on, loading, onOpen }: { on: string[]; loading: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-2 rounded-lg border bg-muted/30 px-2.5 py-2 text-left text-xs transition-colors hover:bg-muted/50">
      <Radar className={cn('size-4 shrink-0', on.length ? 'text-foreground' : 'text-muted-foreground')} />
      <span className="min-w-0 flex-1 truncate">
        {loading ? 'Ad tracking…' : on.length ? <>Pixel + server events: <b className="font-medium">{on.join(' · ')}</b></> : <span className="text-muted-foreground">Ad tracking off — Meta, TikTok, Google</span>}
      </span>
      {on.length > 0 && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-foreground/70" />}
    </button>
  )
}

function Checklist({ checks }: { checks: ChannelCheck[] }) {
  return (
    <ul className="grid gap-1.5 sm:grid-cols-2">
      {checks.map((c) => (
        <li key={c.key} className="flex gap-2 rounded-lg border px-3 py-2 text-sm">
          <span className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full',
            c.status === 'ok' ? 'bg-foreground text-background' : c.status === 'warn' ? 'bg-muted-foreground/30 text-foreground' : 'bg-red-600 text-white')}>
            {c.status === 'ok' ? <Check className="size-3" /> : c.status === 'warn' ? <span className="text-[10px] font-semibold">!</span> : <X className="size-3" />}
          </span>
          <span className="min-w-0"><span className="font-medium">{c.label}</span><span className="block text-xs text-muted-foreground">{c.detail}</span></span>
        </li>
      ))}
    </ul>
  )
}

function ChannelCard({ c, manage }: { c: SalesChannel; manage: boolean }) {
  const queryClient = useQueryClient()
  const [, setParams] = useSearchParams()
  const [confirm, setConfirm] = useState(false)
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['sales-channels'] })
    void queryClient.invalidateQueries({ queryKey: ['channel-imports'] })
  }
  const onSetup = (r: SetupResult) => { refresh(); toast[r.ok ? 'success' : 'error'](r.ok ? 'Everything checks out' : 'The test found a problem — see the list') }
  const test = useMutation({ mutationFn: () => testChannel(c.id), onSuccess: onSetup })
  const hooks = useMutation({ mutationFn: () => fixWebhooks(c.id), onSuccess: onSetup })
  const sync = useMutation({
    mutationFn: () => syncChannel(c.id, 7),
    onSuccess: (r) => {
      refresh()
      const x = r.channels[0]
      toast.success(`Checked ${x.found} order${x.found === 1 ? '' : 's'} from the last 7 days: ${x.imported} new${x.failed ? `, ${x.failed} need fixing` : ''}`)
    },
  })
  const toggle = useMutation({ mutationFn: (v: boolean) => saveChannelSettings(c.id, { import_orders: v }), onSuccess: refresh })
  const paused = c.in_use === false && c.status !== 'PENDING'
  const checks = paused ? [] : c.last_test?.checks ?? []
  const hookFailed = checks.some((x) => x.key === 'webhooks' && x.status === 'fail')
  const busy = test.isPending || hooks.isPending || sync.isPending

  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg border bg-card">{PLATFORM[c.platform].mark}</span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 font-medium">{c.name} {paused ? <Pill className="bg-muted text-muted-foreground">Paused</Pill> : <Pill className={STATUS[c.status].className}>{STATUS[c.status].label}</Pill>}</p>
            <p className="truncate text-xs text-muted-foreground">{PLATFORM[c.platform].name} · {c.shop_domain}{c.currency ? ` · ${c.currency}` : ''}</p>
            {c.platform === 'WOOCOMMERCE' && <PluginLine c={c} />}
          </div>
          {manage && (
            <label className="flex items-center gap-2 text-sm">Import orders
              <Switch checked={c.settings.import_orders !== false} onCheckedChange={(v) => toggle.mutate(v)} disabled={toggle.isPending} />
            </label>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Stat label="Imported" value={c.orders_imported} />
          <Stat label="Today" value={c.today} />
          <Stat label="Need fixing" value={c.failed} onClick={c.failed ? () => setParams((p) => { p.set('imports', 'FAILED'); return p }) : undefined} />
          <Stat label="Last order" value={c.last_order_at ? timeAgo(c.last_order_at) : '—'} />
          <Stat label="Last check" value={c.last_tested_at ? timeAgo(c.last_tested_at) : '—'} />
        </dl>

        {c.status === 'PENDING' && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Waiting for you to approve on {PLATFORM[c.platform].name}…</p>}
        {paused && (
          <p className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
            <Pause className="mt-0.5 size-4 shrink-0" />
            Paused: your customers buy on another store, so nothing syncs with this one (orders, stock, status). Choose {PLATFORM[c.platform].name} under “Where do customers buy?” to use it again; it then catches up on the last 7 days.
          </p>
        )}
        {checks.length > 0 && <Checklist checks={checks} />}
        {c.last_error && c.status === 'ERROR' && !checks.length && <p className="flex items-center gap-2 text-sm"><AlertTriangle className="size-4" /> {c.last_error}</p>}

        {manage && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => test.mutate()} disabled={busy}>{test.isPending ? <Spinner /> : <Stethoscope />} Test connection</Button>
            <Button size="sm" variant="outline" onClick={() => sync.mutate()} disabled={busy || c.status === 'PENDING' || paused}>{sync.isPending ? <Spinner /> : <RefreshCw />} Fetch last 7 days</Button>
            {hookFailed && <Button size="sm" onClick={() => hooks.mutate()} disabled={busy}>{hooks.isPending ? <Spinner /> : <Webhook />} Fix webhooks</Button>}
            {c.status === 'CONNECTED' && <Button size="sm" variant="outline" asChild><Link to={`/admin/store/sync?channel=${c.id}`}><ArrowLeftRight /> Stock & products</Link></Button>}
            {c.platform === 'WOOCOMMERCE' && c.status !== 'PENDING' && <Button size="sm" variant="outline" asChild><Link to={`/admin/store/sync?channel=${c.id}&tab=plugin`}><PlugZap /> Plugin</Link></Button>}
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setConfirm(true)}><Unplug /> Disconnect</Button>
          </div>
        )}
      </CardContent>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} destructive confirmLabel="Disconnect" title={`Disconnect ${c.name}?`}
        description="New orders stop arriving and the access is deleted. Orders already imported stay."
        onConfirm={async () => { await disconnectChannel(c.id); refresh(); toast.success('Disconnected') }} />
    </Card>
  )
}

/** A disconnected store. One that went away because the app was uninstalled or reinstalled in Shopify connects again with the saved keys. */
function DisconnectedRow({ c, manage }: { c: SalesChannel; manage: boolean }) {
  const queryClient = useQueryClient()
  const again = useMutation({
    meta: { silent: true },
    mutationFn: () => reconnectChannel(c.id),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['sales-channels'] })
      toast[r.ok ? 'success' : 'error'](r.ok ? `${c.name} is connected again` : 'Connected, but the test found a problem — see the list')
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const uninstalled = /uninstalled/i.test(c.last_error ?? '')
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-sm">
      <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-card opacity-70 grayscale">{PLATFORM[c.platform].mark}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{c.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{c.shop_domain}{c.last_error ? ` · ${c.last_error}` : ''}</span>
      </span>
      {manage && c.platform === 'SHOPIFY' && uninstalled && (
        <Button size="sm" variant="outline" onClick={() => again.mutate()} disabled={again.isPending}>{again.isPending ? <Spinner /> : <RefreshCw />} Reconnect</Button>
      )}
    </div>
  )
}

/** The WooCommerce plugin's state, from its last heartbeat. */
function PluginLine({ c }: { c: SalesChannel }) {
  const p = c.settings.plugin
  const seen = p?.last_seen_at ? Date.now() - Date.parse(p.last_seen_at) < 40 * 60_000 : false
  if (!p?.plugin_version) {
    return <p className="mt-0.5 text-xs text-muted-foreground">Plugin not installed · <a href={WOO_PLUGIN_DOWNLOAD} download className="underline underline-offset-2">download</a> for unfinished checkouts, attribution and the order shield</p>
  }
  return (
    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className={cn('size-1.5 rounded-full', seen ? 'bg-emerald-500' : 'bg-amber-500')} />
      Plugin {p.plugin_version} · {seen ? 'online' : 'offline'}{p.last_seen_at ? ` · last contact ${timeAgo(p.last_seen_at)}` : ''}
      {(p.outbox?.failed ?? 0) > 0 && <span className="text-red-600"> · {p.outbox!.failed} undelivered</span>}
    </p>
  )
}

function Stat({ label, value, onClick }: { label: string; value: ReactNode; onClick?: () => void }) {
  const inner = <><dt className="text-[10px] text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></>
  return onClick
    ? <button type="button" onClick={onClick} className="rounded-lg border px-3 py-2 text-left underline-offset-2 hover:underline">{inner}</button>
    : <div className="rounded-lg border px-3 py-2">{inner}</div>
}

// --- connecting ------------------------------------------------------------------------

function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: Array<[T, string]> }) {
  return (
    <div className="flex rounded-lg border p-0.5 text-sm" role="tablist">
      {options.map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onChange(k)}
          className={cn('flex-1 rounded-md px-3 py-1.5', value === k ? 'bg-card font-medium text-foreground shadow-xs ring-1 ring-border dark:bg-accent' : 'text-muted-foreground')}>{label}</button>
      ))}
    </div>
  )
}

const returnTo = () => `${window.location.origin}/admin/channels`

function CopyLine({ value }: { value: string }) {
  return (
    <div className="flex items-center gap-1 rounded-lg border bg-muted/40 px-2 py-1.5">
      <code className="min-w-0 flex-1 truncate text-xs">{value}</code>
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Copy" onClick={() => { void navigator.clipboard.writeText(value); toast.success('Copied') }}><Copy /></Button>
    </div>
  )
}

function ShopifyDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<'client' | 'oauth' | 'token'>('client')
  const [f, setF] = useState({ shop: '', client_id: '', client_secret: '', access_token: '', api_secret: '' })
  const [features, setFeatures] = useState<string[]>(ALL_FEATURES)
  const [result, setResult] = useState<SetupResult | null>(null)
  const run = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      const done = async (r: SetupResult) => {
        // Features not chosen are switched off right away.
        const off = settingsFor(features)
        // The store is connected either way; if this save fails, say so instead of leaving features on unnoticed.
        if (r.channel?.id && Object.keys(off).length) {
          await saveSyncSettings(r.channel.id, off).catch((e: unknown) => {
            reportError(e, { where: 'shopify_connect_features' })
            toast.warning('Connected, but the features you left out are still on', { description: 'Turn them off under Store Sync.' })
          })
        }
        return r
      }
      if (mode === 'client') return done(await shopifyClientConnect({ shop: f.shop, client_id: f.client_id, client_secret: f.client_secret || undefined }))
      if (mode === 'oauth') {
        const r = await shopifyConnect({ shop: f.shop, client_id: f.client_id, client_secret: f.client_secret || undefined, return_to: returnTo(), scopes: scopesFor(features) })
        window.location.href = r.url
        return null
      }
      return done(await shopifyToken({ shop: f.shop, access_token: f.access_token, api_secret: f.api_secret }))
    },
    onSuccess: (r) => { if (r) { setResult(r); void queryClient.invalidateQueries({ queryKey: ['sales-channels'] }) } },
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  if (result) return <ResultDialog result={result} onClose={onClose} />
  const app = mode !== 'token'
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} wide title={<BrandName brand="shopify" size={24}>Connect Shopify</BrandName>} busy={run.isPending}
      submitLabel={mode === 'oauth' ? 'Continue to Shopify' : 'Connect and test'} onSubmit={() => run.mutate()}
      disabled={!f.shop || (app ? !f.client_id || !f.client_secret : !f.access_token || !f.api_secret)}>
      <Tabs value={mode} onChange={setMode} options={[['client', 'App keys (easiest)'], ['oauth', 'Approve on Shopify'], ['token', 'Admin API token']]} />
      {app && <ShopifySteps mode={mode} features={features} onFeatures={setFeatures} />}
      <Field label="Store address" htmlFor="sh-shop" hint="Your myshopify.com address, e.g. mystore.myshopify.com">
        <Input id="sh-shop" value={f.shop} onChange={set('shop')} placeholder="mystore.myshopify.com" autoComplete="off" />
      </Field>
      {app ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Client ID" htmlFor="sh-id"><Input id="sh-id" value={f.client_id} onChange={set('client_id')} autoComplete="off" /></Field>
          <Field label="Client secret" htmlFor="sh-secret" hint="Kept encrypted on the server"><Input id="sh-secret" type="password" value={f.client_secret} onChange={set('client_secret')} autoComplete="new-password" /></Field>
        </div>
      ) : <>
        <p className="text-sm text-muted-foreground">Only for an older custom app made in the Shopify admin (Settings → Apps → Develop apps): copy its Admin API access token and API secret key.</p>
        <Field label="Admin API access token" htmlFor="sh-token"><Input id="sh-token" type="password" value={f.access_token} onChange={set('access_token')} placeholder="shpat_…" autoComplete="new-password" /></Field>
        <Field label="API secret key" htmlFor="sh-api" hint="Used to check that orders really come from Shopify"><Input id="sh-api" type="password" value={f.api_secret} onChange={set('api_secret')} autoComplete="new-password" /></Field>
      </>}
      {run.error && <p className="rounded-lg border border-red-600/40 p-3 text-sm" role="alert">{(run.error as Error).message}</p>}
    </FormDialog>
  )
}

/** Features to choose when connecting; each asks only for the Shopify permissions it needs. */
const SHOPIFY_FEATURES: Array<{ id: string; label: string; scopes: string[]; why: string; required?: boolean; off?: Record<string, boolean> }> = [
  { id: 'orders', label: 'Import and manage orders', scopes: ['read_orders'], why: 'Read new orders, cancellations and where each order came from (ad, post, Google …).', required: true },
  { id: 'abandoned', label: 'Abandoned checkouts', scopes: ['read_orders'], why: 'Shopify gives abandoned checkouts only with read_orders: the phone, name and cart of customers who did not finish appear in Web Orders → Abandoned Carts, so you can call them back.', required: true },
  { id: 'products', label: 'Import products and variants', scopes: ['read_products'], why: 'Bring products here with SKU, prices, images and options, and new ones as they are added.', off: { auto_import_products: false, update_products: false } },
  { id: 'prices', label: 'Send price changes to Shopify', scopes: ['write_products'], why: 'A selling price or compare-at price you change here is set on the Shopify product.', off: { price_sync: false } },
  { id: 'stock', label: 'Sync stock both ways', scopes: ['read_inventory', 'write_inventory', 'read_locations'], why: 'Read and set the available quantity at your Shopify location.' },
  { id: 'cost', label: 'Import cost prices', scopes: ['read_inventory'], why: "Read each item's cost, so profit is right." },
  { id: 'tracking', label: 'Fulfil with tracking when shipped', scopes: ['read_merchant_managed_fulfillment_orders', 'write_merchant_managed_fulfillment_orders'], why: 'Mark the order fulfilled on Shopify with the courier and tracking link.', off: { fulfill_on_ship: false } },
  { id: 'delivered', label: 'Mark delivered and courier updates', scopes: ['read_fulfillments', 'write_fulfillments'], why: 'Show Delivered, failed delivery and returned on the Shopify order.', off: { mark_delivered: false, courier_events: false } },
  { id: 'status', label: 'Update order status on Shopify', scopes: ['write_orders'], why: 'Tag imported orders "Fullfilio", add a "Fullfilio: …" status tag and mark cash-on-delivery orders paid when delivered.', off: { import_tag: false, status_tags: false, mark_paid_on_delivery: false } },
  { id: 'returns', label: 'Record returned items as Shopify returns', scopes: ['read_returns', 'write_returns'], why: 'Items a customer sent back from a partly delivered order show as a return on the Shopify order. Without it they are taken off the order as a refund of ৳0 instead.' },
  { id: 'cancel', label: 'Cancel Shopify orders from here', scopes: ['write_orders'], why: 'Cancelling in Web Orders or Approved Orders cancels it on Shopify (stock never added twice).', off: { cancel_on_shopify: false } },
]
const ALL_FEATURES = SHOPIFY_FEATURES.map((x) => x.id)
const scopesFor = (features: string[]) => [...new Set(SHOPIFY_FEATURES.filter((x) => x.required || features.includes(x.id)).flatMap((x) => x.scopes))]
/** Settings to switch off for features that were not chosen. */
const settingsFor = (features: string[]) => Object.assign({}, ...SHOPIFY_FEATURES.filter((x) => !x.required && !features.includes(x.id)).map((x) => x.off ?? {}))

function FeaturePicker({ features, onChange }: { features: string[]; onChange: (f: string[]) => void }) {
  const scopes = scopesFor(features)
  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-lg border text-foreground">
        {SHOPIFY_FEATURES.map((x) => (
          <label key={x.id} className={cn('flex gap-3 border-b px-3 py-2 last:border-0', x.required ? 'opacity-80' : 'cursor-pointer hover:bg-muted/30')}>
            <input type="checkbox" className="mt-0.5 size-4 accent-current" checked={x.required || features.includes(x.id)} disabled={x.required}
              onChange={(e) => onChange(e.target.checked ? [...features, x.id] : features.filter((y) => y !== x.id))} />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{x.label}{x.required && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">always</span>}</span>
              <span className="block text-xs text-muted-foreground">{x.why}</span>
              <span className="mt-1 flex flex-wrap gap-1">{x.scopes.map((sc) => <code key={sc} className="rounded bg-muted px-1.5 py-0.5 text-[11px] break-all">{sc}</code>)}</span>
            </span>
          </label>
        ))}
        <div className="bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <b className="text-foreground">Customer details</b> are not a permission: request <b className="text-foreground">Name, Email, Phone, Address</b> under Protected customer data (step 3), or orders and abandoned checkouts arrive without the customer.
        </div>
      </div>
      <p className="text-xs">Permissions to add in Shopify ({scopes.length}) — copy all of them into the app version:</p>
      <CopyLine value={scopes.join(',')} />
    </div>
  )
}

/** The Dev Dashboard steps, with the exact values to copy. */
function ShopifySteps({ mode, features, onFeatures }: { mode: 'client' | 'oauth'; features: string[]; onFeatures: (f: string[]) => void }) {
  const step = (n: number, title: string, body: ReactNode) => (
    <li className="flex gap-3">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-foreground text-xs font-medium text-background">{n}</span>
      <div className="min-w-0 flex-1 space-y-1.5 pb-1"><p className="text-sm font-medium">{title}</p><div className="space-y-1.5 text-xs text-muted-foreground">{body}</div></div>
    </li>
  )
  return (
    <details className="group min-w-0 rounded-lg border" open>
      <summary className="flex cursor-pointer items-center justify-between px-3 py-2 text-sm font-medium">
        Set up the app in Shopify (5 minutes) <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <ol className="space-y-3 border-t px-3 py-3">
        {step(1, 'Create the app', <p>Open <a className="underline" href="https://dev.shopify.com/dashboard" target="_blank" rel="noreferrer">dev.shopify.com</a> signed in as the <b className="text-foreground">store owner</b> → Apps → Create app → name it.</p>)}
        {step(2, 'Create a version with these settings', <>
          <p>App URL</p><CopyLine value={shopifyAppUrl()} />
          {mode === 'oauth' && <><p>Redirect URL (same domain as the App URL)</p><CopyLine value={shopifyRedirectUri()} /></>}
          <p>Choose what you want to use — the permissions update below</p>
          <FeaturePicker features={features} onChange={onFeatures} />
          <p>Embed app in Shopify admin: <b className="text-foreground">off</b> · Webhooks API version: <b className="text-foreground">2026-07</b> · then <b className="text-foreground">Release</b>.</p>
        </>)}
        {step(3, 'Allow customer details', <>
          <p>API access → Protected customer data → request <b className="text-foreground">Name, Email, Phone, Address</b> (reason: order fulfilment).</p>
          <p>Make sure <code className="rounded bg-muted px-1 py-0.5 text-[11px]">read_orders</code> is in the version: without it Shopify does not share abandoned checkouts, and without customer data they arrive with no phone to call.</p>
        </>)}
        {step(4, mode === 'client' ? 'Install it on your store' : 'Copy the keys', mode === 'client'
          ? <p>In the app's overview click <b className="text-foreground">Install app</b> and choose your store.</p>
          : <p>Settings → copy the <b className="text-foreground">Client ID</b> and <b className="text-foreground">Client secret</b>.</p>)}
        {step(5, mode === 'client' ? 'Copy the keys here' : 'Approve', mode === 'client'
          ? <p>Settings → <b className="text-foreground">Client ID</b> and <b className="text-foreground">Client secret</b> below. We get the access token ourselves and renew it every day — no redirect.</p>
          : <p>Click Continue: Shopify asks you to approve, then brings you back here.</p>)}
      </ol>
    </details>
  )
}

function WooDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<'click' | 'keys'>('click')
  const [f, setF] = useState({ url: '', consumer_key: '', consumer_secret: '' })
  const [result, setResult] = useState<SetupResult | null>(null)
  const run = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      if (mode === 'click') {
        const r = await wooConnect({ url: f.url, return_to: returnTo() })
        window.location.href = r.url
        return null
      }
      return wooKeys({ url: f.url, consumer_key: f.consumer_key, consumer_secret: f.consumer_secret })
    },
    onSuccess: (r) => { if (r) { setResult(r); void queryClient.invalidateQueries({ queryKey: ['sales-channels'] }) } },
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  if (result) return <ResultDialog result={result} onClose={onClose} />
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} wide title={<BrandName brand="woocommerce" size={24}>Connect WooCommerce</BrandName>} busy={run.isPending}
      submitLabel={mode === 'click' ? 'Continue to my site' : 'Connect and test'} onSubmit={() => run.mutate()}
      disabled={!f.url || (mode === 'keys' && (!f.consumer_key || !f.consumer_secret))}>
      <ol className="space-y-3 text-sm">
        <li className="flex gap-3 rounded-lg border p-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-foreground text-xs font-medium text-background">1</span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="font-medium">Install the Fullfilio Connect plugin <span className="font-normal text-muted-foreground">(recommended)</span></p>
            <p className="text-muted-foreground">WordPress → Plugins → Add New → <b className="text-foreground">Upload Plugin</b> → choose the file → Install → <b className="text-foreground">Activate</b>. It adds unfinished checkouts, the order shield, ad attribution and instant order updates.</p>
            <Button size="sm" variant="outline" asChild><a href={WOO_PLUGIN_DOWNLOAD} download><Download /> Download plugin (.zip)</a></Button>
          </div>
        </li>
        <li className="flex gap-3 rounded-lg border p-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-foreground text-xs font-medium text-background">2</span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="font-medium">Connect and approve</p>
            <p className="text-muted-foreground">Enter the store address. WordPress asks you to approve; then the plugin is connected by itself.</p>
          </div>
        </li>
      </ol>
      <Tabs value={mode} onChange={setMode} options={[['click', 'One click (recommended)'], ['keys', 'API keys']]} />
      <Field label="Store address" htmlFor="wc-url" hint="Must start with https://"><Input id="wc-url" value={f.url} onChange={set('url')} placeholder="https://mystore.com" autoComplete="off" /></Field>
      {mode === 'click'
        ? <p className="text-sm text-muted-foreground">You'll sign in to your WordPress and click <b className="text-foreground">Approve</b>. WooCommerce then sends us Read/Write keys — nothing to copy.</p>
        : <>
          <p className="text-sm text-muted-foreground">WooCommerce → Settings → Advanced → REST API → Add key, with <b className="text-foreground">Read/Write</b> permission.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Consumer key" htmlFor="wc-ck"><Input id="wc-ck" value={f.consumer_key} onChange={set('consumer_key')} placeholder="ck_…" autoComplete="off" /></Field>
            <Field label="Consumer secret" htmlFor="wc-cs"><Input id="wc-cs" type="password" value={f.consumer_secret} onChange={set('consumer_secret')} placeholder="cs_…" autoComplete="new-password" /></Field>
          </div>
        </>}
      {run.error && <p className="rounded-lg border border-red-600/40 p-3 text-sm" role="alert">{(run.error as Error).message}</p>}
    </FormDialog>
  )
}

function ResultDialog({ result, onClose }: { result: SetupResult; onClose: () => void }) {
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} wide title={result.ok ? `${result.channel.name} is connected` : 'Connected, but something needs fixing'}
      description={result.ok ? 'New orders will arrive within seconds. Orders from the last 7 days are being fetched now.' : 'Fix the items marked ✕, then click Test connection on the channel.'}
      submitLabel="Done" onSubmit={onClose}>
      <Checklist checks={result.checks} />
    </FormDialog>
  )
}

// --- imports ---------------------------------------------------------------------------

const IMPORT_TABS: Array<[string, string]> = [['', 'All'], ['FAILED', 'Need fixing'], ['IMPORTED', 'Imported'], ['SKIPPED', 'Skipped']]

function ImportsCard({ channels }: { channels: SalesChannel[] }) {
  const [params, setParams] = useSearchParams()
  const status = params.get('imports') ?? ''
  const [page, setPage] = useState(0)
  const [fixing, setFixing] = useState<ChannelImport | null>(null)
  const imports = useQuery({ queryKey: ['channel-imports', status, page], queryFn: () => listChannelImports({ status: status || undefined, limit: 20, offset: page * 20 }) })
  // "Don't import": the order moves to Skipped and stays there when the store sends it again (24 Dec 2026, the owner).
  const queryClient = useQueryClient()
  const leaveOut = useMutation({
    mutationFn: ({ id, undo }: { id: string; undo: boolean }) => dismissImport(id, undo),
    onSuccess: (_r, v) => {
      void queryClient.invalidateQueries({ queryKey: ['channel-imports'] })
      void queryClient.invalidateQueries({ queryKey: ['sales-channels'] })
      if (v.undo) toast.success('Back under Need fixing')
      else toast.success('Not imported', {
        description: 'It stays under Skipped, also when the store sends it again.',
        action: { label: 'Undo', onClick: () => leaveOut.mutate({ id: v.id, undo: true }) },
      })
    },
  })
  if (!channels.length) return null
  const items = imports.data?.items ?? []
  // The list names who left an order out only once SQL 64 is run; until then there is no "Don't import".
  const canLeaveOut = items.some((i) => 'dismissed_at' in i)
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Orders received</h2>
          <div className="flex rounded-lg border p-0.5 text-xs" role="tablist">
            {IMPORT_TABS.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={status === k} onClick={() => { setPage(0); setParams((p) => { if (k) p.set('imports', k); else p.delete('imports'); return p }) }}
                className={cn('rounded-md px-2.5 py-1', status === k ? 'bg-card font-medium text-foreground shadow-xs ring-1 ring-border dark:bg-accent' : 'text-muted-foreground')}>{label}</button>
            ))}
          </div>
        </div>
        {imports.isLoading ? <div className="grid place-items-center py-6"><Spinner /></div>
          : items.length === 0 ? <EmptyState title={status === 'FAILED' ? 'Nothing to fix' : 'No orders yet'} description={status === 'FAILED' ? 'Every order came through.' : 'Orders appear here as your stores send them.'} />
            : (
              <ul className="divide-y rounded-lg border">
                {items.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-sm">
                    <span className="w-24 shrink-0">
                      <span className="block font-medium">{i.external_number ?? i.external_id}</span>
                      <span className="text-xs text-muted-foreground">{PLATFORM[i.platform].name}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{i.customer.name ?? '—'} · {i.customer.phone ?? 'no phone'}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {i.dismissed_at ? `Not imported${i.dismissed_by ? ` by ${i.dismissed_by}` : ''}${i.error ? ` · ${i.error}` : ''}`
                          : i.status === 'FAILED' ? i.error : i.status === 'SKIPPED' ? i.error : [i.shipping.city, `${i.items} item${i.items === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
                        {i.warnings.length > 0 && ` · ${i.warnings[0]}`}
                      </span>
                    </span>
                    <span className="w-24 text-right tabular-nums">{i.total ? formatMoney(Number(i.total)) : '—'}</span>
                    <span className="w-28 text-right text-xs text-muted-foreground">{timeAgo(i.updated_at)}</span>
                    <span className="flex w-52 items-center justify-end gap-1.5">
                      {i.status === 'IMPORTED' && i.order_id
                        ? <Link to={`/admin/orders/${i.order_id}`} className="text-sm font-medium underline underline-offset-2">{i.order_number}</Link>
                        : i.status === 'FAILED'
                          ? <>
                              {canLeaveOut && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" disabled={leaveOut.isPending}
                                onClick={() => leaveOut.mutate({ id: i.id, undo: false })}>Don&apos;t import</Button>}
                              <Button size="sm" variant="outline" className="h-7" onClick={() => setFixing(i)}>Fix &amp; import</Button>
                            </>
                          : i.dismissed_at
                            ? <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={leaveOut.isPending}
                                onClick={() => leaveOut.mutate({ id: i.id, undo: true })}>Import it after all</Button>
                            : <span className="text-xs text-muted-foreground">Skipped</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
        {(imports.data?.total ?? 0) > 20 && (
          <div className="flex items-center justify-end gap-2 text-sm">
            <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <span className="text-muted-foreground">{page + 1} / {Math.ceil((imports.data?.total ?? 0) / 20)}</span>
            <Button size="sm" variant="ghost" disabled={(page + 1) * 20 >= (imports.data?.total ?? 0)} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
      </CardContent>
      {fixing && <FixDialog item={fixing} onClose={() => setFixing(null)} />}
    </Card>
  )
}

function FixDialog({ item, onClose }: { item: ChannelImport; onClose: () => void }) {
  const queryClient = useQueryClient()
  const { data: config } = useStoreConfig()
  const [f, setF] = useState({ phone: item.customer.phone ?? '', name: item.customer.name ?? '', address: item.shipping.address ?? '', district: item.shipping.district ?? '' })
  const [error, setError] = useState<string | null>(null)
  const run = useMutation({
    meta: { silent: true },
    mutationFn: () => retryImport(item.id, f),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['channel-imports'] })
      void queryClient.invalidateQueries({ queryKey: ['sales-channels'] })
      if (r.status === 'IMPORTED' || r.status === 'DUPLICATE') { toast.success(`Imported as ${r.order_number}`); onClose() } else setError(r.error ?? 'Still could not import it')
    },
    onError: (e) => setError((e as Error).message),
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Fix ${item.external_number ?? item.external_id}`}
      description={<span className="flex items-start gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{error ?? item.error}</span>}
      submitLabel="Import again" busy={run.isPending} onSubmit={() => { setError(null); run.mutate() }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Phone" htmlFor="fx-phone"><Input id="fx-phone" inputMode="tel" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Name" htmlFor="fx-name"><Input id="fx-name" value={f.name} onChange={set('name')} /></Field>
      </div>
      <Field label="Address" htmlFor="fx-address"><Input id="fx-address" value={f.address} onChange={set('address')} /></Field>
      <Field label="District" hint={item.shipping.city || item.shipping.state ? `They wrote: ${[item.shipping.city, item.shipping.state].filter(Boolean).join(', ')}` : undefined}>
        <Select value={f.district} onValueChange={(v) => setF({ ...f, district: v })}>
          <SelectTrigger className="w-full"><SelectValue placeholder="Choose district" /></SelectTrigger>
          <SelectContent className="max-h-72">{(config?.delivery.districts ?? []).map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
    </FormDialog>
  )
}
