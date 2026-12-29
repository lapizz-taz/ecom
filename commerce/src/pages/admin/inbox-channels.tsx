import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, ExternalLink, History, KeyRound, Link2, Pencil, Plus, RefreshCw, Trash2, Unplug } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Field } from '@/components/common/field'
import { ErrorState, Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { ConnectGuide, guideSkipped } from '@/features/inbox/connect-guide'
import { listenForMetaAnswer, openMetaWindow } from '@/features/inbox/meta-popup'
import { keepSignup, launchWhatsAppSignup, loadFacebookSdk, type SdkLaunch, SignupStopped } from '@/features/inbox/meta-sdk'
import { MessagingTabs } from '@/features/inbox/messaging-tabs'
import { WebchatCard } from '@/features/inbox/webchat-card'
import { BrandLogo } from '@/components/brand/brand-logo'
import { useFreshPicture } from '@/features/inbox/fresh-picture'
import { PlatformIcon } from '@/features/inbox/ui'
import { toUserMessage } from '@/lib/errors'
import { timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import {
  deleteSavedReply, disconnectChannel, type InboxChannel, type InboxPlatform, inboxConfig, inboxOverview, type MetaConnectKind, metaConnectStart, metaSdkStart, savedReplies,
  connectWhatsAppManually, importOldChats, removeChannel, saveSavedReply, setChannelComments,
} from '@/services/inbox'
import { PageLoading } from '@/features/shell/page-skeletons'

type Filter = 'ALL' | InboxPlatform

const TITLE: Record<InboxPlatform, string> = { FACEBOOK: 'Facebook Page', INSTAGRAM: 'Instagram Account', WHATSAPP: 'WhatsApp Business Account', WEB: 'Website chat' }
const BLURB: Record<InboxPlatform, string> = {
  FACEBOOK: 'Messenger conversations, and comments on your posts and ads.',
  INSTAGRAM: 'DMs, story replies and comments on your posts and Reels.',
  WHATSAPP: 'Chats with customers on your business number.',
  WEB: 'A chat bubble on your own website.',
}
const profileUrl = (c: InboxChannel): string | null => (c.platform === 'INSTAGRAM' && c.username ? `https://www.instagram.com/${c.username}` : null)

export default function InboxChannelsPage() {
  const { can } = useAuth()
  const manage = can('inbox.manage')
  const qc = useQueryClient()
  const navigate = useNavigate()
  const overview = useQuery({ queryKey: ['inbox-overview'], queryFn: inboxOverview })
  const config = useQuery({ queryKey: ['inbox-config'], queryFn: inboxConfig })
  const [removing, setRemoving] = useState<InboxChannel | null>(null)
  const [deleting, setDeleting] = useState<InboxChannel | null>(null)
  // Old chats from Meta: only when staff ask for them.
  const [history, setHistory] = useState<InboxChannel | null>(null)
  const [guide, setGuide] = useState<MetaConnectKind | null>(null)
  const [manualWa, setManualWa] = useState(false)
  const [waOpen, setWaOpen] = useState(false)
  const [filter, setFilter] = useState<Filter>('ALL')
  const popup = useRef<Window | null>(null)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['inbox-overview'] })
    void qc.invalidateQueries({ queryKey: ['inbox-config'] })
  }
  const onError = (e: unknown) => toast.error(toUserMessage(e))

  // Meta's window hands its answer back here; the pick-your-Pages step then opens on this tab.
  useEffect(() => listenForMetaAnswer((search) => {
    popup.current = null
    navigate(`/admin/inbox/meta-callback${search}`)
  }), [navigate])

  // Meta's sign-in opens in a window over this page; without pop-ups it takes over the tab instead.
  const start = useMutation({
    mutationFn: ({ kind, inPopup, coexist }: { kind: MetaConnectKind; inPopup: boolean; coexist?: boolean }) => metaConnectStart(kind, inPopup, coexist),
    onSuccess: (r, v) => {
      const w = popup.current
      if (v.inPopup && w && !w.closed) { w.location.href = r.url; w.focus() } else window.location.assign(r.url)
    },
    onError: (e) => { popup.current?.close(); popup.current = null; onError(e) },
  })
  const connect = (kind: MetaConnectKind, coexist?: boolean) => {
    setGuide(null)
    setWaOpen(false)
    const w = openMetaWindow()
    popup.current = w
    start.mutate({ kind, inPopup: !!w, coexist })
  }
  // WhatsApp asks first whether the number stays on the WhatsApp Business app.
  const begin = (kind: MetaConnectKind) => (kind === 'WHATSAPP' ? setWaOpen(true) : guideSkipped() ? connect(kind) : setGuide(kind))
  const comments = useMutation({ mutationFn: ({ id, on }: { id: string; on: boolean }) => setChannelComments(id, on), onSuccess: refresh, onError })

  if (overview.isLoading || config.isLoading) return <PageLoading />
  if (overview.error) return <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
  const ready = !!config.data?.ready
  const business = !!config.data?.business
  const whatsapp = !!config.data?.whatsapp
  const channels = overview.data!.channels
  const busy = (k: MetaConnectKind) => start.isPending && start.variables?.kind === k
  const numbered = channels.map((c) => ({ c, n: channels.filter((o) => o.platform === c.platform && o.created_at <= c.created_at).length }))
  // The website chat has its own card (it is not a Meta connection).
  const shown = numbered.filter(({ c }) => c.platform !== 'WEB' && (filter === 'ALL' || c.platform === filter))
  const adds = (['FACEBOOK', 'INSTAGRAM', 'WHATSAPP'] as const).filter((p) => filter === 'ALL' || p === filter)

  return (
    <div className="space-y-4">
      <MessagingTabs unread={overview.data!.counts.unread} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-medium">Channels</h1>
          <p className="text-sm text-muted-foreground">Connect Facebook Pages, Instagram and WhatsApp. Messages and comments arrive in the inbox; replies go out from the same Page, account or number.</p>
        </div>
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)} className="min-w-0 max-w-full">
          {/* One row on a phone too: the four channels scroll sideways rather than wrap. */}
          <TabsList className="flex-nowrap overflow-x-auto">
            <TabsTrigger value="ALL">All</TabsTrigger>
            <TabsTrigger value="FACEBOOK"><BrandLogo brand="facebook" size={16} decorative />Facebook</TabsTrigger>
            <TabsTrigger value="INSTAGRAM"><BrandLogo brand="instagram" size={16} decorative />Instagram</TabsTrigger>
            <TabsTrigger value="WHATSAPP"><BrandLogo brand="whatsapp" size={16} decorative />WhatsApp</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      {filter === 'ALL' && <WebchatCard />}
      {!ready && (
        <p className="rounded-[10px] bg-amber-500/10 px-3 py-2.5 text-sm">Connecting with Facebook is not switched on yet. Fullfilio is finishing the setup with Meta; you can connect as soon as it is ready.</p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map(({ c, n }) => (
          <Card key={c.id} className="flex flex-col">
            <CardContent className="flex flex-1 flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <ChannelPicture channel={c} />
                <Badge variant={c.status === 'OK' ? 'success' : c.status === 'FAILED' ? 'danger' : 'neutral'}>{c.status === 'OK' ? 'Connected' : c.status === 'FAILED' ? 'Needs attention' : 'Disconnected'}</Badge>
              </div>
              <div>
                <p className="flex items-center gap-1.5 text-sm font-medium"><PlatformIcon as="page" platform={c.platform} size={14} /> {TITLE[c.platform]} {n}</p>
                <p className="text-xs text-muted-foreground">{BLURB[c.platform]}</p>
              </div>
              <div className="rounded-[10px] bg-muted/50 px-3 py-2">
                <p className="text-[11px] text-muted-foreground">{c.platform === 'WHATSAPP' ? 'Number' : c.platform === 'INSTAGRAM' ? 'Account' : 'Page name'}</p>
                <p className="flex min-w-0 items-center gap-1 text-sm font-medium">
                  <span className="truncate">{c.platform === 'WHATSAPP' ? c.display_phone ?? c.name : c.name}</span>
                  {profileUrl(c) && <a href={profileUrl(c)!} target="_blank" rel="noreferrer" aria-label={`Open ${c.name}`} className="text-muted-foreground hover:text-foreground"><ExternalLink className="size-3.5" /></a>}
                </p>
                <p className="text-[11px] text-muted-foreground">{c.last_event_at ? `Last message ${timeAgo(c.last_event_at)}` : 'No messages yet'}</p>
              </div>
              {/* Why it needs attention, and what to do: Meta's refusal in words, then Meta's own numbers for it. */}
              {c.status_error && <p className="text-xs break-words text-destructive" data-testid="channel-problem">{c.status_error}</p>}
              <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                {c.platform !== 'WHATSAPP' && c.status !== 'DISCONNECTED' && (
                  <label className="mr-auto flex items-center gap-2 text-xs text-muted-foreground">
                    <Switch checked={c.receive_comments} disabled={!manage} onCheckedChange={(on) => comments.mutate({ id: c.id, on })} /> Comments
                  </label>
                )}
                {manage && ready && c.status !== 'OK' && (
                  <Button size="sm" variant="outline" className="gap-1.5" disabled={start.isPending || (c.platform === 'WHATSAPP' && !whatsapp)}
                    onClick={() => begin(c.platform === 'WHATSAPP' ? 'WHATSAPP' : 'PAGES')}><RefreshCw /> Reconnect</Button>
                )}
                {manage && c.platform !== 'WHATSAPP' && c.status === 'OK' && (
                  <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => setHistory(c)} title="Copy this account's chats from Meta into the inbox"><History /> Bring old chats</Button>
                )}
                {manage && c.status !== 'DISCONNECTED' && (
                  <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => setRemoving(c)}><Unplug /> Disconnect</Button>
                )}
                {manage && (
                  <Button size="icon-sm" variant="ghost" className="ml-auto text-muted-foreground hover:text-destructive" title="Remove from Fullfilio"
                    aria-label={`Remove ${c.name}`} onClick={() => setDeleting(c)}><Trash2 /></Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}

        {adds.map((p) => (
          <Card key={`add-${p}`} className="flex flex-col border-dashed">
            <CardContent className="flex flex-1 flex-col gap-3 p-4">
              <PlatformIcon as="page" platform={p} size={36} />
              <div>
                <p className="text-sm font-medium">{channels.some((c) => c.platform === p) ? `Add another ${TITLE[p]}` : TITLE[p]}</p>
                <p className="text-xs text-muted-foreground">{BLURB[p]}</p>
                {p === 'INSTAGRAM' && <p className="mt-1 text-xs text-muted-foreground">Instagram connects through the Facebook Page your professional account is linked to.</p>}
                {p === 'WHATSAPP' && !whatsapp && <p className="mt-1 text-xs text-muted-foreground">Opens once Meta approves Fullfilio as a WhatsApp provider.</p>}
              </div>
              {manage ? (
                <div className="mt-auto grid gap-2 pt-1">
                  {p === 'FACEBOOK' && (
                    <>
                      <Button className="gap-2 bg-[#1877F2] text-white hover:bg-[#1877F2]/90" disabled={!ready || start.isPending} onClick={() => begin('PAGES')}>
                        {busy('PAGES') ? <Spinner /> : <Link2 />} Connect with Page access
                      </Button>
                      {business && (
                        <Button variant="outline" className="gap-2" disabled={!ready || start.isPending} onClick={() => begin('BUSINESS')}>
                          {busy('BUSINESS') ? <Spinner /> : <Building2 />} Connect using Business
                        </Button>
                      )}
                    </>
                  )}
                  {p === 'INSTAGRAM' && (
                    <Button className="gap-2" disabled={!ready || start.isPending} onClick={() => begin('PAGES')}>
                      {busy('PAGES') ? <Spinner /> : <Link2 />} Connect Instagram
                    </Button>
                  )}
                  {p === 'WHATSAPP' && (
                    <Button variant="outline" className="gap-2" disabled={!ready || !whatsapp || start.isPending} onClick={() => begin('WHATSAPP')}>
                      {busy('WHATSAPP') ? <Spinner /> : <Link2 />} Connect WhatsApp
                    </Button>
                  )}
                  {p === 'WHATSAPP' && ready && (
                    <Button variant="ghost" size="sm" className="text-xs text-muted-foreground" onClick={() => setManualWa(true)}>
                      <KeyRound /> Connect with an access token
                    </Button>
                  )}
                </div>
              ) : (
                <p className="mt-auto text-xs text-muted-foreground">Ask an admin to connect channels.</p>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <p className="text-xs text-muted-foreground">Your Facebook password never comes to Fullfilio. To take access away later, disconnect or remove the channel here, or in Facebook → Settings → Business integrations.</p>
      <SavedRepliesCard manage={manage} />

      <ConnectGuide kind={guide} onClose={() => setGuide(null)} onConnect={connect} />
      <WhatsAppTokenDialog open={manualWa} onOpenChange={setManualWa} onDone={refresh} />
      {history && <OldChatsDialog channel={history} onClose={() => setHistory(null)} onDone={() => { refresh(); void qc.invalidateQueries({ queryKey: ['inbox-list'] }); void qc.invalidateQueries({ queryKey: ['inbox-unread'] }) }} />}
      <WhatsAppConnectDialog open={waOpen} onOpenChange={setWaOpen} busy={busy('WHATSAPP')} onContinue={(coexist) => connect('WHATSAPP', coexist)}
        onSignedUp={() => { setWaOpen(false); navigate('/admin/inbox/meta-callback?via=sdk') }} />
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} destructive title={`Disconnect ${removing?.name}?`}
        description="Its access is deleted and new messages stop arriving. Conversations already in the inbox stay." confirmLabel="Disconnect"
        onConfirm={async () => {
          try { await disconnectChannel(removing!.id); toast.success('Disconnected'); refresh() } catch (e) { onError(e); throw e }
        }} />
      {deleting && <RemoveChannelDialog channel={deleting} onClose={() => setDeleting(null)} onError={onError}
        onDone={() => { refresh(); void qc.invalidateQueries({ queryKey: ['inbox-list'] }); void qc.invalidateQueries({ queryKey: ['inbox-unread'] }) }} />}
    </div>
  )
}

/**
 * Taking a channel off the store. Its chats stay unless the owner says otherwise: the connection is closed (no new
 * messages, no replies), and connecting the same Page, account or number again brings it back with its chats and its
 * AI Replies switch as they were. Deleting the chats too is the other, explicit choice. (The owner, 9 Dec 2026: a
 * Page removed and connected again came back as a new connection, without its chats and with AI Replies off.)
 */
function RemoveChannelDialog({ channel, onClose, onDone, onError }: { channel: InboxChannel; onClose: () => void; onDone: () => void; onError: (e: unknown) => void }) {
  const connected = channel.status !== 'DISCONNECTED'
  const [mode, setMode] = useState<'KEEP' | 'DELETE'>(connected ? 'KEEP' : 'DELETE')
  const go = useMutation({
    mutationFn: async () => {
      if (mode === 'KEEP') { await disconnectChannel(channel.id); return 'Disconnected. Its chats are kept.' }
      const r = await removeChannel(channel.id)
      return `Removed, with ${r.conversations} chat${r.conversations === 1 ? '' : 's'}`
    },
    onSuccess: (message) => { toast.success(message); onDone(); onClose() },
    onError,
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Remove {channel.name}?</DialogTitle>
          <DialogDescription>Nothing changes on Facebook, Instagram or WhatsApp. You can connect it again later.</DialogDescription>
        </DialogHeader>
        <RadioGroup value={mode} onValueChange={(v) => setMode(v as 'KEEP' | 'DELETE')} className="gap-2" aria-label="What happens to its chats">
          {connected && (
            <label htmlFor="rm-keep" className="flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 has-[:checked]:border-primary">
              <RadioGroupItem id="rm-keep" value="KEEP" className="mt-0.5" />
              <span><span className="block text-sm">Keep its chats</span>
                <span className="block text-xs text-muted-foreground">It is disconnected: no new messages, no replies. Connect it again and it comes back with its chats and its AI Replies switch as they were.</span></span>
            </label>
          )}
          <label htmlFor="rm-delete" className="flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 has-[:checked]:border-destructive">
            <RadioGroupItem id="rm-delete" value="DELETE" className="mt-0.5" />
            <span><span className="block text-sm">Delete its chats too</span>
              <span className="block text-xs text-muted-foreground">Its conversations and messages in the inbox are deleted and cannot be brought back from here. Connected again, it starts as a new channel: AI Replies and comment replies are off until you turn them on.</span></span>
          </label>
        </RadioGroup>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant={mode === 'DELETE' ? 'destructive' : 'default'} disabled={go.isPending} onClick={() => go.mutate()}>
            {go.isPending && <Spinner />} {mode === 'DELETE' ? 'Remove and delete chats' : 'Disconnect, keep chats'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * "Connect WhatsApp": first the owner says whether the number stays on the WhatsApp Business app
 * (coexistence: chats keep working on the phone and history is shared) or becomes an API-only number,
 * then Meta's sign-up opens to pick or add the number.
 */
function WhatsAppConnectDialog({ open, onOpenChange, onContinue, onSignedUp, busy }: {
  open: boolean; onOpenChange: (o: boolean) => void; onContinue: (coexist: boolean) => void; onSignedUp: () => void; busy: boolean
}) {
  const [mode, setMode] = useState<'COEXIST' | 'API'>('COEXIST')
  const [understood, setUnderstood] = useState(false)
  const [ready, setReady] = useState(false)
  // Meta's JavaScript SDK and what it needs, loaded at "Prepare connection" so Continue can open Meta's
  // popup straight from the click (a popup opened later is blocked). null: not loaded (the redirect is used).
  const [sdk, setSdk] = useState<{ fb: Awaited<ReturnType<typeof loadFacebookSdk>>; launch: SdkLaunch } | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [signing, setSigning] = useState(false)
  const close = (o: boolean) => { if (!o) { setReady(false); setUnderstood(false); setSdk(null) } onOpenChange(o) }
  const prepare = async () => {
    setReady(true)
    setSdk(null)
    setPreparing(true)
    try {
      const launch = await metaSdkStart(mode === 'COEXIST')
      const fb = await loadFacebookSdk(launch.app_id, launch.version)
      setSdk({ fb, launch })
    } catch {
      // Blocked by an ad blocker, or not set up: Meta's sign-up then opens as before (its redirect form).
      setSdk(null)
    } finally {
      setPreparing(false)
    }
  }
  const go = () => {
    if (!sdk) { onContinue(mode === 'COEXIST'); return }
    setSigning(true)
    launchWhatsAppSignup(sdk.fb, sdk.launch)
      .then((r) => { keepSignup({ ...r, state: sdk.launch.state }); setReady(false); setSdk(null); onSignedUp() })
      .catch((e: unknown) => {
        if (e instanceof SignupStopped && !e.message.startsWith('Meta:')) toast.info(e.message)
        else toast.error(toUserMessage(e))
      })
      .finally(() => setSigning(false))
  }
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><PlatformIcon as="page" platform="WHATSAPP" size={20} /> Connect WhatsApp</DialogTitle>
          <DialogDescription>Keep using your WhatsApp Business app and reply from Fullfilio too, or connect a number only Fullfilio uses.</DialogDescription>
        </DialogHeader>
        {!ready ? (
          <div className="space-y-3">
            <RadioGroup value={mode} onValueChange={(v) => setMode(v as 'COEXIST' | 'API')} className="gap-2">
              <label className={`flex cursor-pointer gap-3 rounded-[10px] border p-3 ${mode === 'COEXIST' ? 'border-primary bg-primary/5' : ''}`}>
                <RadioGroupItem value="COEXIST" className="mt-0.5" />
                <span className="text-sm">
                  <span className="font-medium">Keep WhatsApp Business app + Fullfilio</span>
                  <span className="block text-xs text-muted-foreground">Use WhatsApp Business app 2.24.17 or newer. Allow chat history sharing when Meta asks; keep the app open while it syncs.</span>
                </span>
              </label>
              <label className={`flex cursor-pointer gap-3 rounded-[10px] border p-3 ${mode === 'API' ? 'border-primary bg-primary/5' : ''}`}>
                <RadioGroupItem value="API" className="mt-0.5" />
                <span className="text-sm">
                  <span className="font-medium">Connect an API-only or new number</span>
                  <span className="block text-xs text-muted-foreground">The number works only through Fullfilio (no WhatsApp app on a phone).</span>
                </span>
              </label>
            </RadioGroup>
            {mode === 'API' && (
              <label className="flex items-start gap-2 text-xs">
                <Checkbox checked={understood} onCheckedChange={(v) => setUnderstood(v === true)} className="mt-0.5" />
                I understand this number will use the Cloud API without WhatsApp Business app messaging or calling.
              </label>
            )}
            <DialogFooter>
              <Button disabled={mode === 'API' && !understood} onClick={() => void prepare()}>Prepare connection</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm">Complete Meta sign-up, then select the numbers to connect.</p>
            <p className="text-xs text-muted-foreground">{mode === 'COEXIST'
              ? 'Pick your existing WhatsApp Business number when Meta asks, and scan the code with the WhatsApp Business app.'
              : 'Pick a number or add a new one; Meta sends a code by SMS or call to verify it.'}</p>
            <DialogFooter className="gap-2 sm:justify-between">
              <Button variant="ghost" onClick={() => setReady(false)}>Back</Button>
              <Button className="gap-2 bg-[#25D366] text-white hover:bg-[#25D366]/90" disabled={busy || preparing || signing} onClick={go}>
                {busy || preparing || signing ? <Spinner /> : <BrandLogo brand="meta" size={18} decorative />} Continue with Meta
              </Button>
            </DialogFooter>
            {sdk && (
              <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" disabled={busy || signing}
                onClick={() => onContinue(mode === 'COEXIST')}>
                Meta's window did not open? Continue in this tab instead
              </button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * A WhatsApp number connected with its IDs and an access token copied from Meta (WhatsApp →
 * API Setup, or a system user's token). For numbers that cannot use Embedded Signup yet,
 * such as Meta's test number. The token is kept encrypted like any other channel's.
 */
function WhatsAppTokenDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [form, setForm] = useState({ waba_id: '', phone_number_id: '', token: '' })
  const save = useMutation({
    mutationFn: () => connectWhatsAppManually(form),
    onSuccess: (r) => {
      toast.success(`Connected ${r.channels.map((c) => c.name).join(', ')}`)
      for (const w of r.warnings) toast.error(w)
      setForm({ waba_id: '', phone_number_id: '', token: '' })
      onOpenChange(false)
      onDone()
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const digits = (v: string) => v.replace(/\D/g, '')
  const valid = form.waba_id.length >= 3 && form.phone_number_id.length >= 3 && form.token.length >= 20
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Connect WhatsApp with an access token</DialogTitle>
          <DialogDescription>Copy these from Meta → your app → WhatsApp → API Setup. Use this for Meta's test number or a number you manage yourself.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate() }}>
          <Field label="WhatsApp Business Account ID" htmlFor="wa-waba">
            <Input id="wa-waba" inputMode="numeric" value={form.waba_id} onChange={(e) => setForm({ ...form, waba_id: digits(e.target.value) })} placeholder="Messaging account ID" />
          </Field>
          <Field label="Phone number ID" htmlFor="wa-phone">
            <Input id="wa-phone" inputMode="numeric" value={form.phone_number_id} onChange={(e) => setForm({ ...form, phone_number_id: digits(e.target.value) })} placeholder="Phone number ID" />
          </Field>
          <Field label="Access token" htmlFor="wa-token" hint="A token from API Setup lasts 24 hours; a system user's token keeps working. It is stored encrypted.">
            <Input id="wa-token" type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" name="wa-access-token" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value.trim() })} placeholder="EAA…" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!valid || save.isPending}>{save.isPending && <Spinner />} Connect</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function SavedRepliesCard({ manage }: { manage: boolean }) {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['inbox-saved-replies'], queryFn: savedReplies })
  const [edit, setEdit] = useState<{ id?: string; title: string; body: string } | null>(null)
  const done = () => void qc.invalidateQueries({ queryKey: ['inbox-saved-replies'] })
  const save = useMutation({ mutationFn: () => saveSavedReply(edit!), onSuccess: () => { setEdit(null); done() }, onError: (e) => toast.error(toUserMessage(e)) })
  const del = useMutation({ mutationFn: deleteSavedReply, onSuccess: done, onError: (e) => toast.error(toUserMessage(e)) })
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base">Saved replies</CardTitle>
          <CardDescription>Answers your team sends often: price, delivery charge, payment numbers.</CardDescription>
        </div>
        {manage && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEdit({ title: '', body: '' })}><Plus /> Add</Button>}
      </CardHeader>
      <CardContent>
        {!list.data?.length ? <p className="py-4 text-center text-sm text-muted-foreground">No saved replies yet.</p> : (
          <ul className="divide-y rounded-lg border">
            {list.data.map((r) => (
              <li key={r.id} className="flex items-start gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{r.title}</p>
                  <p className="line-clamp-2 text-xs whitespace-pre-wrap text-muted-foreground">{r.body}</p>
                </div>
                {manage && <>
                  <Button size="icon-sm" variant="ghost" aria-label="Edit" onClick={() => setEdit(r)}><Pencil /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label="Delete" onClick={() => del.mutate(r.id)}><Trash2 /></Button>
                </>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{edit?.id ? 'Edit saved reply' : 'New saved reply'}</DialogTitle><DialogDescription className="sr-only">Title and text</DialogDescription></DialogHeader>
          {edit && (
            <div className="space-y-3">
              <Field label="Title"><Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} maxLength={80} placeholder="Delivery charge" /></Field>
              <Field label="Text"><Textarea value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} rows={5} maxLength={2000} placeholder="Inside Dhaka ৳80, outside Dhaka ৳120. Cash on delivery." /></Field>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending || !edit?.title.trim() || !edit?.body.trim()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

const PERIODS = [{ days: 30, label: 'the last 30 days' }, { days: 90, label: 'the last 90 days' }, { days: 365, label: 'the last year' }] as const

/**
 * Brings a Page's (or Instagram account's) old chats from Meta into the inbox, a few chats per call, with a
 * running count and Stop. Nothing is sent to customers, chats already here are not doubled, and the chats
 * come in as read.
 */
function OldChatsDialog({ channel, onClose, onDone }: { channel: InboxChannel; onClose: () => void; onDone: () => void }) {
  const [days, setDays] = useState('90')
  const [running, setRunning] = useState(false)
  const [count, setCount] = useState({ chats: 0, messages: 0 })
  const stop = useRef(false)
  const where = channel.platform === 'INSTAGRAM' ? 'Instagram' : 'Facebook'
  const run = async () => {
    stop.current = false
    setRunning(true)
    const total = { chats: 0, messages: 0 }
    try {
      let after: string | undefined
      for (let i = 0; i < 100; i++) {
        const r = await importOldChats(channel.id, Number(days), after)
        total.chats += r.chats
        total.messages += r.messages
        setCount({ ...total })
        after = r.after ?? undefined
        if (!after || stop.current) break
      }
      if (total.messages) toast.success(`${total.messages} message${total.messages === 1 ? '' : 's'} brought back from ${total.chats} chat${total.chats === 1 ? '' : 's'}`)
      else toast.info(total.chats ? 'Those chats are already in the inbox.' : `${where} shared no chats from that period.`)
      onDone()
      onClose()
    } catch (e) {
      toast.error(toUserMessage(e), { duration: Infinity })
      if (total.messages) onDone()
    } finally {
      setRunning(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !running) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Bring old chats from {where}</DialogTitle>
          <DialogDescription>
            Copies {channel.name}'s chats from {where} into the inbox, with the last 25 messages of each.
            Chats already here are not doubled, nobody gets a message, and they come in as read.
          </DialogDescription>
        </DialogHeader>
        <Field label="Chats active in" htmlFor="old-chats-period">
          <Select value={days} onValueChange={setDays} disabled={running}>
            <SelectTrigger id="old-chats-period"><SelectValue /></SelectTrigger>
            <SelectContent>{PERIODS.map((p) => <SelectItem key={p.days} value={String(p.days)}>{p.label}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        {running ? (
          <p className="flex items-center gap-2 rounded-[10px] bg-muted/60 px-3 py-2.5 text-sm" role="status">
            <Spinner /> Bringing chats… <span className="font-medium tabular-nums">{count.chats} chats, {count.messages} messages</span> so far
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">Until Meta approves Fullfilio's app review, {where} may share only some chats.</p>
        )}
        <DialogFooter>
          {running
            ? <Button variant="outline" onClick={() => { stop.current = true }}>Stop</Button>
            : <Button variant="outline" onClick={onClose}>Cancel</Button>}
          <Button onClick={() => void run()} disabled={running}>{running ? <Spinner /> : <History />} Bring old chats</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The Page's or account's picture; Meta's saved link expires, so a picture that fails is asked for again, else the platform mark. */
function ChannelPicture({ channel: c }: { channel: { id: string; platform: InboxPlatform; avatar_url: string | null } }) {
  const { src, onError } = useFreshPicture(c.avatar_url, { kind: 'channel', id: c.id })
  return src
    ? <img src={src} alt="" onError={onError} referrerPolicy="no-referrer" className="size-9 rounded-full object-cover" />
    : <PlatformIcon as="page" platform={c.platform} size={36} />
}
