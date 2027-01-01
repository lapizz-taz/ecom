import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft, Bot, CircleCheck, Copy, ImageOff, MessageCircle, Pause, Phone, Play, RotateCcw, Search, Ticket as TicketIcon, User,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { BrandLogo, BrandLogoFor } from '@/components/brand/brand-logo'
import { PageHeader } from '@/components/common/page-header'
import { ProductThumb } from '@/components/common/product-thumb'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { Tag } from '@/features/inbox/ai-management-list'
import { useMediaUrl } from '@/features/inbox/thread'
import { copyText } from '@/features/orders/phone-menu'
import { useUrlState } from '@/hooks/use-url-state'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  type Ticket, type TicketEvent, type TicketFilter, type TicketPatch, type TicketPhoto, type TicketPriority, type TicketRules, type TicketStatus, type TicketView,
  type TicketWants, TICKET_KIND_LABEL, TICKET_PRIORITY_LABEL, TICKET_STATUS_LABEL, TICKET_WANTS_LABEL, ticketComment, ticketRules, ticketRulesSave,
  ticketsList, ticketsMissing, ticketUpdate, ticketView,
} from '@/services/tickets'

/**
 * Tickets (SQL 70, 1 Jan 2027, the owner's module). A customer who says an item came damaged, wrong or short, that a
 * parcel is late, or who wants a return gets a ticket: the AI opens it in the chat with the customer's photos, the
 * order, their mobile number and what they want (the shop says what it must ask first, under How the AI opens
 * tickets). The team works it here: start, put on hold with why, release, mark fixed with what was done, or reopen.
 * In the main menu under Messaging, and in AI Messaging right under Unified Inbox.
 */
export default function TicketsPage({ inAi = false }: { inAi?: boolean }) {
  const { can } = useAuth()
  const [url, setUrl] = useUrlState({ t: '', status: 'ACTIVE', q: '', mine: '', tab: '' })
  const manage = can('inbox.manage')
  const tab = url.tab === 'rules' && manage ? 'rules' : 'tickets'
  return (
    <div className="space-y-4">
      <PageHeader title="Tickets"
        description="Damaged, wrong or missing items, late parcels and returns. Each ticket has the customer's photos, the order, their number and what they want." />
      {manage && (
        <div role="tablist" aria-label="Tickets" className="flex gap-1 border-b">
          {([['tickets', 'Tickets'], ['rules', 'How the AI opens tickets']] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setUrl({ tab: k === 'tickets' ? '' : k })}
              className={cn('-mb-px border-b-2 px-3 py-2 text-[13px] transition-colors', tab === k ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
              {label}
            </button>
          ))}
        </div>
      )}
      {tab === 'rules' ? <RulesCard /> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
          <div className={cn(url.t && 'max-lg:hidden')}>
            <TicketList url={url} setUrl={setUrl} />
          </div>
          <div className={cn(!url.t && 'max-lg:hidden')}>
            {url.t ? <TicketDetail id={url.t} inAi={inAi} onBack={() => setUrl({ t: '' })} /> : (
              <div className="rounded-xl border border-dashed p-10 max-lg:hidden">
                <EmptyState icon={<TicketIcon />} title="Pick a ticket" description="Its photos, order, the customer's number and what they want show here." />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

type UrlState = { t: string; status: string; q: string; mine: string; tab: string }

// ---------------------------------------------------------------- the list
const FILTERS: Array<{ key: TicketFilter; label: string }> = [
  { key: 'ACTIVE', label: 'Active' }, { key: 'OPEN', label: 'Open' }, { key: 'IN_PROGRESS', label: 'In progress' },
  { key: 'ON_HOLD', label: 'On hold' }, { key: 'RESOLVED', label: 'Fixed' }, { key: 'ALL', label: 'All' },
]

function TicketList({ url, setUrl }: { url: UrlState; setUrl: (p: Partial<UrlState>) => void }) {
  const [q, setQ] = useState(url.q)
  useEffect(() => {
    const h = window.setTimeout(() => { if (q !== url.q) setUrl({ q }) }, 300)
    return () => window.clearTimeout(h)
  }, [q, url.q, setUrl])
  const status = (FILTERS.some((f) => f.key === url.status) ? url.status : 'ACTIVE') as TicketFilter
  const list = useQuery({
    queryKey: ['tickets', status, url.q, url.mine],
    queryFn: () => ticketsList({ status, q: url.q || undefined, mine: url.mine === '1', limit: 100 }),
    refetchInterval: 20_000,
  })
  if (list.error && ticketsMissing(list.error)) {
    return <EmptyState icon={<TicketIcon />} title="Tickets are not ready for this store yet" description="Please contact Fullfilio support." />
  }
  const counts = list.data?.counts
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="space-y-2 border-b p-3">
        <div className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1">
          {FILTERS.map((f) => {
            const n = counts?.[f.key]
            return (
              <button key={f.key} type="button" onClick={() => setUrl({ status: f.key === 'ACTIVE' ? '' : f.key, t: '' })} aria-pressed={status === f.key}
                className={cn('inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors',
                  status === f.key ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground')}>
                {f.label}
                {n != null && n > 0 && <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{n}</span>}
              </button>
            )
          })}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ticket, name, phone or order" className="h-8 pl-8 text-base placeholder:text-xs sm:text-sm" aria-label="Search tickets" />
          </div>
          <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Switch checked={url.mine === '1'} onCheckedChange={(v) => setUrl({ mine: v ? '1' : '' })} aria-label="Only tickets given to me" /> Mine
          </label>
        </div>
      </div>
      {list.isLoading ? <LoadingState shape="list" className="p-3" /> : list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : list.data!.rows.length === 0 ? (
        <EmptyState className="py-10" icon={<TicketIcon />} title={url.q ? 'No ticket matches' : status === 'ACTIVE' ? 'No open tickets' : 'Nothing here'}
          description={status === 'ACTIVE' && !url.q ? 'When a customer reports a problem in a chat, the AI opens a ticket and it shows here.' : undefined} />
      ) : (
        <ul className="divide-y" data-testid="ticket-list">
          {list.data!.rows.map((t) => <TicketRow key={t.id} t={t} active={url.t === t.id} onOpen={() => setUrl({ t: t.id })} />)}
        </ul>
      )}
    </div>
  )
}

const STATUS_DOT: Record<TicketStatus, string> = { OPEN: 'bg-primary', IN_PROGRESS: 'bg-amber-500', ON_HOLD: 'bg-muted-foreground/50', RESOLVED: 'bg-emerald-600' }

function StatusLabel({ s }: { s: TicketStatus }) {
  return <span className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap"><span className={cn('size-1.5 rounded-full', STATUS_DOT[s])} />{TICKET_STATUS_LABEL[s]}</span>
}

function TicketRow({ t, active, onOpen }: { t: Ticket; active: boolean; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen} aria-current={active || undefined}
        className={cn('row-in flex w-full gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/50', active && 'bg-muted/70')}>
        {t.photo ? <PhotoThumb p={t.photo} size={44} /> : (
          <span className="grid size-11 shrink-0 place-items-center rounded-lg border bg-muted/40 text-muted-foreground"><TicketIcon className="size-4" /></span>
        )}
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground tabular-nums">#{t.number}</span>
            <span className="truncate text-[13px] font-medium">{TICKET_KIND_LABEL[t.kind]}</span>
            {(t.priority === 'URGENT' || t.priority === 'HIGH') && <Tag tone="attention">{TICKET_PRIORITY_LABEL[t.priority]}</Tag>}
            <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{timeAgo(t.created_at)}</span>
          </span>
          <span className="block truncate text-xs text-foreground/80">{t.customer_name ?? 'Customer'}{t.order_number ? ` · Order ${t.order_number}` : ''}</span>
          <span className="block truncate text-xs text-muted-foreground">{t.summary}</span>
          <span className="flex items-center gap-2 pt-0.5">
            <StatusLabel s={t.status} />
            {t.wants && <span className="truncate text-[11px] text-muted-foreground">Wants {TICKET_WANTS_LABEL[t.wants].toLowerCase()}</span>}
            {t.assigned_name && <span className="ml-auto truncate text-[11px] text-muted-foreground">{t.assigned_name}</span>}
          </span>
        </span>
      </button>
    </li>
  )
}

// ---------------------------------------------------------------- photos
function PhotoThumb({ p, size, onClick }: { p: TicketPhoto; size: number; onClick?: () => void }) {
  const media = useMediaUrl(p.attachment, p.channel_id)
  const [broken, setBroken] = useState(false)
  const inner = !media.url || broken ? (
    <span className="grid size-full place-items-center text-muted-foreground">{media.loading ? null : <ImageOff className="size-4" />}</span>
  ) : p.attachment.type === 'video' ? (
    <video src={media.url} className="size-full object-cover" muted playsInline preload="metadata" />
  ) : (
    <img src={media.url} alt="Customer photo" className="size-full object-cover" loading="lazy" onError={() => setBroken(true)} />
  )
  const cls = cn('block shrink-0 overflow-hidden rounded-lg border bg-muted/40', media.loading && 'animate-pulse')
  return onClick
    ? <button type="button" onClick={onClick} className={cn(cls, 'transition-opacity hover:opacity-90')} style={{ width: size, height: size }} aria-label="Open the photo">{inner}</button>
    : <span className={cls} style={{ width: size, height: size }}>{inner}</span>
}

function PhotoLarge({ p }: { p: TicketPhoto }) {
  const media = useMediaUrl(p.attachment, p.channel_id)
  if (!media.url) return <div className="grid h-64 place-items-center text-sm text-muted-foreground">{media.loading ? 'Loading…' : 'This photo could not be loaded'}</div>
  return p.attachment.type === 'video'
    ? <video src={media.url} controls className="max-h-[70vh] w-full rounded-lg bg-black" />
    : <img src={media.url} alt="Customer photo" className="max-h-[70vh] w-full rounded-lg object-contain" />
}

// ---------------------------------------------------------------- one ticket
function TicketDetail({ id, inAi, onBack }: { id: string; inAi: boolean; onBack: () => void }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const reply = can('inbox.reply')
  const view = useQuery({ queryKey: ['ticket', id], queryFn: () => ticketView(id), refetchInterval: 30_000 })
  const [dialog, setDialog] = useState<null | 'hold' | 'fix'>(null)
  const [photo, setPhoto] = useState<TicketPhoto | null>(null)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['ticket', id] })
    void qc.invalidateQueries({ queryKey: ['tickets'] })
    void qc.invalidateQueries({ queryKey: ['ai-inbox-counts'] })
  }
  const update = useMutation({
    mutationFn: (p: TicketPatch) => ticketUpdate(id, p),
    onSuccess: () => { refresh(); setDialog(null) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  if (view.isLoading) return <LoadingState shape="cards" />
  if (view.error) return <ErrorState error={view.error} onRetry={() => void view.refetch()} />
  const v = view.data!
  const t = v.ticket
  const set = (status: TicketStatus, done: string) => update.mutate({ status }, { onSuccess: () => toast.success(done) })
  const busy = update.isPending
  const chatLink = t.conversation_id ? (inAi ? `/admin/ai/inbox?c=${t.conversation_id}` : `/admin/inbox?view=ai&queue=TICKET&c=${t.conversation_id}`) : null

  return (
    <div className="space-y-4" data-testid="ticket-detail">
      {/* The ticket: number, kind, status and what to do next. */}
      <section className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-start gap-3">
          <Button variant="ghost" size="icon" className="-ml-1 size-8 lg:hidden" onClick={onBack} aria-label="Back to the tickets"><ArrowLeft /></Button>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-medium">Ticket <span className="font-mono tabular-nums">#{t.number}</span></h2>
              <span className="text-sm text-muted-foreground">{TICKET_KIND_LABEL[t.kind]}</span>
              <StatusLabel s={t.status} />
            </div>
            <p className="text-xs text-muted-foreground">
              {t.source === 'AI' ? <span className="inline-flex items-center gap-1"><Bot className="size-3" /> Opened by Fullfilio AI</span> : <>Opened by {t.created_by_name ?? 'the team'}</>}
              {' · '}{timeAgo(t.created_at)}
              {t.platform && <> · <span className="inline-flex translate-y-0.5"><BrandLogoFor value={t.platform} size={12} /></span></>}
            </p>
          </div>
          {reply && (
            <div className="flex flex-wrap gap-2" data-testid="ticket-actions">
              {t.status === 'OPEN' && <Button size="sm" variant="outline" disabled={busy} onClick={() => set('IN_PROGRESS', 'Working on it')}><Play /> Start working</Button>}
              {t.status === 'ON_HOLD' && <Button size="sm" variant="outline" disabled={busy} onClick={() => set('IN_PROGRESS', 'Released from hold')} data-testid="ticket-release"><Play /> Release</Button>}
              {(t.status === 'OPEN' || t.status === 'IN_PROGRESS') && <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog('hold')} data-testid="ticket-hold"><Pause /> Put on hold</Button>}
              {t.status !== 'RESOLVED' && <Button size="sm" disabled={busy} onClick={() => setDialog('fix')} data-testid="ticket-fix"><CircleCheck /> Mark fixed</Button>}
              {t.status === 'RESOLVED' && <Button size="sm" variant="outline" disabled={busy} onClick={() => set('OPEN', 'Ticket reopened')}><RotateCcw /> Reopen</Button>}
            </div>
          )}
        </div>
        {t.status === 'ON_HOLD' && t.hold_reason && (
          <p className="mt-3 rounded-lg bg-muted/60 px-3 py-2 text-[13px]"><span className="text-muted-foreground">On hold{t.held_at ? ` since ${timeAgo(t.held_at)}` : ''}: </span>{t.hold_reason}</p>
        )}
        {t.status === 'RESOLVED' && (
          <p className="mt-3 rounded-lg bg-muted/60 px-3 py-2 text-[13px]">
            <span className="text-muted-foreground">Fixed{t.resolved_by_name ? ` by ${t.resolved_by_name}` : ''}{t.resolved_at ? ` ${timeAgo(t.resolved_at)}` : ''}{t.resolution ? ': ' : ''}</span>{t.resolution}
          </p>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Meta label="Priority">
            <Select value={t.priority} disabled={!reply || busy} onValueChange={(x) => update.mutate({ priority: x as TicketPriority })}>
              <SelectTrigger className="h-8 w-full text-[13px]" aria-label="Priority"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(TICKET_PRIORITY_LABEL) as TicketPriority[]).map((x) => <SelectItem key={x} value={x}>{TICKET_PRIORITY_LABEL[x]}</SelectItem>)}</SelectContent>
            </Select>
          </Meta>
          <Meta label="Who is on it">
            <Select value={t.assigned_to ?? 'none'} disabled={!reply || busy} onValueChange={(x) => update.mutate({ assigned_to: x === 'none' ? null : x })}>
              <SelectTrigger className="h-8 w-full text-[13px]" aria-label="Who is on it"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nobody yet</SelectItem>
                {v.team.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Meta>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
        <div className="min-w-0 space-y-4">
          {/* What the customer wants, and the problem in a few words. */}
          <section className="rounded-xl border bg-card p-4" data-testid="ticket-wants">
            <h3 className="text-[13px] font-medium">What the customer wants</h3>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Select value={t.wants ?? 'none'} disabled={!reply || busy} onValueChange={(x) => update.mutate({ wants: x === 'none' ? null : x as TicketWants })}>
                <SelectTrigger className="h-8 w-48 text-[13px]" aria-label="What the customer wants"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not said yet</SelectItem>
                  {(Object.keys(TICKET_WANTS_LABEL) as TicketWants[]).map((x) => <SelectItem key={x} value={x}>{TICKET_WANTS_LABEL[x]}</SelectItem>)}
                </SelectContent>
              </Select>
              {t.wants_note && <span className="text-[13px] text-foreground/80">“{t.wants_note}”</span>}
            </div>
            <h3 className="mt-4 text-[13px] font-medium">The problem</h3>
            <p className="mt-1 text-[13px] whitespace-pre-line text-foreground/90">{t.summary}</p>
            {t.product_note && <p className="mt-2 text-xs text-muted-foreground">Product: {t.product_note}</p>}
          </section>

          {/* The customer's photos, large on a tap. */}
          <section className="rounded-xl border bg-card p-4" data-testid="ticket-photos">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[13px] font-medium">Customer's photos</h3>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{v.photos.length}</span>
            </div>
            {v.photos.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">No photo yet. {chatLink ? 'Ask for one in the chat.' : ''}</p>
            ) : (
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                {v.photos.map((p, i) => (
                  <div key={`${p.message_id}-${i}`} className="space-y-1">
                    <div className="aspect-square w-full"><PhotoThumbFill p={p} onClick={() => setPhoto(p)} /></div>
                    <p className="truncate text-[11px] text-muted-foreground">{timeAgo(p.at)}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* The order, with its products. */}
          <section className="rounded-xl border bg-card p-4" data-testid="ticket-order">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[13px] font-medium">Order</h3>
              {v.order && <Link to={`/admin/orders/${v.order.id}`} className="text-xs text-primary hover:underline">Open the order</Link>}
            </div>
            {!v.order ? (
              <p className="mt-2 text-xs text-muted-foreground">{t.order_number ? `Order ${t.order_number}` : 'No order linked yet.'}</p>
            ) : (
              <>
                <p className="mt-1 text-xs text-muted-foreground">
                  <span className="font-mono text-foreground tabular-nums">{v.order.number}</span> · {stageLabel(v.order.stage)} · {new Date(v.order.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · {formatMoney(v.order.total)}
                </p>
                <ul className="mt-3 divide-y">
                  {v.order.items.map((it) => (
                    <li key={it.id} className="flex items-center gap-3 py-2">
                      <ProductThumb src={it.image_url} size={44} zoom name={it.name} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px]">{it.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{[it.variant, `Qty ${it.quantity}`].filter(Boolean).join(' · ')}</p>
                      </div>
                      <span className="shrink-0 font-mono text-xs tabular-nums">{formatMoney(it.line_total)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <History t={t} events={v.events} canWrite={reply} onChanged={refresh} />
        </div>

        <div className="min-w-0 space-y-4">
          {/* Who: name, mobile number (call, WhatsApp, copy), the chat. */}
          <section className="rounded-xl border bg-card p-4" data-testid="ticket-customer">
            <h3 className="text-[13px] font-medium">Customer</h3>
            <p className="mt-2 flex items-center gap-2 text-[13px]"><User className="size-3.5 text-muted-foreground" />{t.customer_name ?? v.chat?.customer_name ?? 'Customer'}</p>
            {t.customer_phone ? <PhoneLine phone={t.customer_phone} /> : <p className="mt-1.5 text-xs text-muted-foreground">No mobile number yet.</p>}
            {v.order?.address && <p className="mt-2 text-xs text-muted-foreground">{v.order.address}</p>}
            {chatLink && <Button asChild size="sm" variant="outline" className="mt-3 w-full"><Link to={chatLink}><MessageCircle /> Open the chat</Link></Button>}
          </section>

          {v.chat && v.chat.messages.length > 0 && <ChatPeek chat={v.chat} />}

          <NoteCard t={t} canWrite={reply} onSave={(note) => update.mutate({ note }, { onSuccess: () => toast.success('Note saved') })} busy={busy} />
        </div>
      </div>

      <HoldDialog open={dialog === 'hold'} busy={busy} onClose={() => setDialog(null)}
        onSave={(hold_reason) => update.mutate({ status: 'ON_HOLD', hold_reason }, { onSuccess: () => toast.success('Put on hold') })} />
      <FixDialog open={dialog === 'fix'} busy={busy} onClose={() => setDialog(null)}
        onSave={(resolution) => update.mutate({ status: 'RESOLVED', resolution }, { onSuccess: () => toast.success('Marked fixed') })} />
      <Dialog open={!!photo} onOpenChange={(o) => !o && setPhoto(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>Customer's photo</DialogTitle>{photo?.caption && <DialogDescription>{photo.caption}</DialogDescription>}</DialogHeader>
          {photo && <PhotoLarge p={photo} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function PhotoThumbFill({ p, onClick }: { p: TicketPhoto; onClick: () => void }) {
  const media = useMediaUrl(p.attachment, p.channel_id)
  const [broken, setBroken] = useState(false)
  return (
    <button type="button" onClick={onClick} aria-label="Open the photo"
      className={cn('block size-full overflow-hidden rounded-lg border bg-muted/40 transition-opacity hover:opacity-90', media.loading && 'animate-pulse')}>
      {!media.url || broken ? <span className="grid size-full place-items-center text-muted-foreground">{media.loading ? null : <ImageOff className="size-4" />}</span>
        : p.attachment.type === 'video' ? <video src={media.url} className="size-full object-cover" muted playsInline preload="metadata" />
          : <img src={media.url} alt="Customer photo" className="size-full object-cover" loading="lazy" onError={() => setBroken(true)} />}
    </button>
  )
}

const stageLabel = (s: string) => ({ WEB: 'Web order', PENDING: 'Pending', RTS: 'Ready to ship', SHIPPED: 'Shipped', DELIVERED: 'Delivered', RETURNED: 'Returned', CANCELLED: 'Cancelled', PARTIAL: 'Partly delivered' } as Record<string, string>)[s] ?? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ')

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-1"><p className="text-xs text-muted-foreground">{label}</p>{children}</div>
}

function PhoneLine({ phone }: { phone: string }) {
  const wa = phone.replace(/\D/g, '').replace(/^0/, '880')
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2">
      <span className="flex items-center gap-2 text-[13px] tabular-nums"><Phone className="size-3.5 text-muted-foreground" />{phone}</span>
      <span className="ml-auto flex gap-1">
        <Button asChild size="icon" variant="ghost" className="size-7" aria-label="Call"><a href={`tel:${phone}`}><Phone className="size-3.5" /></a></Button>
        <Button asChild size="icon" variant="ghost" className="size-7" aria-label="WhatsApp"><a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer"><BrandLogo brand="whatsapp" size={14} decorative /></a></Button>
        <Button size="icon" variant="ghost" className="size-7" aria-label="Copy number" onClick={() => void copyText(phone, 'Number')}><Copy className="size-3.5" /></Button>
      </span>
    </div>
  )
}

/** The last few messages of the chat the ticket came from, so the team sees the words without leaving. */
function ChatPeek({ chat }: { chat: NonNullable<TicketView['chat']> }) {
  const last = chat.messages.slice(-6)
  return (
    <section className="rounded-xl border bg-card p-4">
      <h3 className="text-[13px] font-medium">From the chat</h3>
      <ul className="mt-2 space-y-1.5">
        {last.map((m) => (
          <li key={m.id} className={cn('flex', m.direction === 'OUT' && 'justify-end')}>
            <span className={cn('max-w-[85%] rounded-lg px-2.5 py-1.5 text-xs whitespace-pre-line', m.direction === 'OUT' ? 'bg-primary/10 text-foreground' : 'bg-muted')}>
              {m.body?.trim() || (m.attachments.length ? (m.attachments[0].type === 'image' ? 'Photo' : m.attachments[0].type === 'video' ? 'Video' : 'File') : '…')}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function NoteCard({ t, canWrite, onSave, busy }: { t: Ticket; canWrite: boolean; onSave: (note: string | null) => void; busy: boolean }) {
  const [note, setNote] = useState(t.note ?? '')
  useEffect(() => setNote(t.note ?? ''), [t.note])
  const changed = note.trim() !== (t.note ?? '').trim()
  return (
    <section className="rounded-xl border bg-card p-4">
      <Label htmlFor="ticket-note" className="text-[13px] font-medium">Team note</Label>
      <p className="mt-0.5 text-xs text-muted-foreground">Only your team sees it.</p>
      <Textarea id="ticket-note" value={note} onChange={(e) => setNote(e.target.value)} disabled={!canWrite} rows={3} maxLength={1000} className="mt-2 text-[13px]" placeholder="Courier called, new ring packed…" />
      {canWrite && changed && <Button size="sm" className="mt-2" disabled={busy} onClick={() => onSave(note.trim() || null)}>Save note</Button>}
    </section>
  )
}

// ---------------------------------------------------------------- history
function eventLine(e: TicketEvent): string {
  const s = (x: string | null) => (x && x in TICKET_STATUS_LABEL ? TICKET_STATUS_LABEL[x as TicketStatus] : x ?? '')
  switch (e.kind) {
    case 'CREATED': return e.source === 'AI' ? 'Fullfilio AI opened the ticket' : `${e.by ?? 'The team'} opened the ticket`
    case 'ADDED': return 'The customer added more'
    case 'STATUS':
      if (e.to === 'ON_HOLD') return `${e.by ?? 'The team'} put it on hold`
      if (e.from === 'ON_HOLD' && e.to === 'IN_PROGRESS') return `${e.by ?? 'The team'} released it`
      if (e.to === 'RESOLVED') return `${e.by ?? 'The team'} marked it fixed`
      if (e.from === 'RESOLVED') return `${e.by ?? 'The team'} reopened it`
      return `${e.by ?? 'The team'}: ${s(e.from)} → ${s(e.to)}`
    case 'PRIORITY': return `Priority ${(e.from ?? '').toLowerCase()} → ${(e.to ?? '').toLowerCase()}`
    case 'ASSIGNED': return e.to ? `Given to ${e.to}` : 'Taken off the person'
    case 'DETAILS': return e.source === 'AI' ? 'Fullfilio AI added the details' : 'Details changed'
    case 'NOTE': return e.by ?? 'Note'
  }
}

function History({ t, events, canWrite, onChanged }: { t: Ticket; events: TicketEvent[]; canWrite: boolean; onChanged: () => void }) {
  const [body, setBody] = useState('')
  const add = useMutation({
    mutationFn: () => ticketComment(t.id, body.trim()),
    onSuccess: () => { setBody(''); onChanged() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <section className="rounded-xl border bg-card p-4" data-testid="ticket-history">
      <h3 className="text-[13px] font-medium">History</h3>
      <ol className="mt-3 space-y-3 border-l pl-4">
        {events.map((e) => (
          <li key={e.id} className="relative">
            <span className={cn('absolute top-1.5 -left-[21px] size-2 rounded-full border-2 border-card', e.kind === 'NOTE' ? 'bg-muted-foreground/40' : e.to === 'RESOLVED' ? 'bg-emerald-600' : 'bg-primary/60')} />
            <p className="text-[13px]">{eventLine(e)} <span className="text-[11px] text-muted-foreground">· {timeAgo(e.at)}</span></p>
            {e.body && <p className="mt-0.5 text-xs whitespace-pre-line text-muted-foreground">{e.body}</p>}
          </li>
        ))}
      </ol>
      {canWrite && (
        <form className="mt-4 flex gap-2" onSubmit={(ev) => { ev.preventDefault(); if (body.trim()) add.mutate() }}>
          <Input value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add a comment for the team" maxLength={1000} className="h-8 text-base sm:text-[13px]" aria-label="Comment" />
          <Button size="sm" type="submit" variant="outline" disabled={!body.trim() || add.isPending}>Add</Button>
        </form>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- hold and fix
function HoldDialog({ open, busy, onClose, onSave }: { open: boolean; busy: boolean; onClose: () => void; onSave: (reason: string) => void }) {
  const [reason, setReason] = useState('')
  useEffect(() => { if (open) setReason('') }, [open])
  const quick = ['Waiting for the customer\'s photos', 'Waiting for the courier', 'Waiting for new stock', 'Waiting for the parcel to come back']
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Put on hold</DialogTitle>
          <DialogDescription>Say what it waits for, so anyone can pick it up later. Release it when it can go on.</DialogDescription>
        </DialogHeader>
        <form id="hold-form" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) onSave(reason.trim()) }} className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {quick.map((q) => <button key={q} type="button" onClick={() => setReason(q)} className="rounded-md border px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">{q}</button>)}
          </div>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={300} placeholder="Why is it on hold?" aria-label="Why is it on hold?" autoFocus />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="hold-form" disabled={!reason.trim() || busy} data-testid="hold-save"><Pause /> Put on hold</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FixDialog({ open, busy, onClose, onSave }: { open: boolean; busy: boolean; onClose: () => void; onSave: (resolution: string) => void }) {
  const [text, setText] = useState('')
  useEffect(() => { if (open) setText('') }, [open])
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Mark fixed</DialogTitle>
          <DialogDescription>What was done? It stays on the ticket. Nothing is sent to the customer.</DialogDescription>
        </DialogHeader>
        <form id="fix-form" onSubmit={(e) => { e.preventDefault(); onSave(text.trim()) }}>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={1000} placeholder="Sent a new ring, refunded ৳1,250, …" aria-label="What was done" autoFocus />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="fix-form" disabled={busy} data-testid="fix-save"><CircleCheck /> Mark fixed</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- the AI's rules
const COLLECT: Array<{ key: keyof TicketRules['collect']; label: string; hint: string }> = [
  { key: 'photos', label: 'Photos of the product', hint: 'For a damaged, wrong or missing item: clear photos before the ticket opens' },
  { key: 'order_number', label: 'Order number', hint: 'Unless the chat already has the order' },
  { key: 'phone', label: 'Mobile number', hint: 'The number they ordered with (WhatsApp chats already have it)' },
  { key: 'wants', label: 'What they want', hint: 'A refund, a replacement, an exchange or a return' },
]

function RulesCard() {
  const qc = useQueryClient()
  const rules = useQuery({ queryKey: ['ticket-rules'], queryFn: ticketRules })
  const [draft, setDraft] = useState<TicketRules | null>(null)
  useEffect(() => { if (rules.data) setDraft(rules.data) }, [rules.data])
  const save = useMutation({
    mutationFn: (p: TicketRules) => ticketRulesSave(p),
    onSuccess: (r) => { qc.setQueryData(['ticket-rules'], r); toast.success('Saved. The AI uses it from the next chat.') },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  if (rules.isLoading || !draft) return rules.error ? <ErrorState error={rules.error} onRetry={() => void rules.refetch()} /> : <LoadingState shape="settings" />
  const changed = JSON.stringify(draft) !== JSON.stringify(rules.data)
  return (
    <section className="max-w-2xl rounded-xl border bg-card" data-testid="ticket-rules">
      <div className="border-b p-4">
        <h3 className="text-[13px] font-medium">Before the ticket opens, the AI asks for</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">It asks once, in the customer's language. If they don't answer, the ticket opens anyway with what there is.</p>
      </div>
      <ul className="divide-y">
        {COLLECT.map((c) => (
          <li key={c.key} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-[13px]">{c.label}</p>
              <p className="text-xs text-muted-foreground">{c.hint}</p>
            </div>
            <Switch checked={draft.collect[c.key]} onCheckedChange={(v) => setDraft({ ...draft, collect: { ...draft.collect, [c.key]: v } })} aria-label={c.label} />
          </li>
        ))}
      </ul>
      <div className="space-y-2 border-t p-4">
        <Label htmlFor="ticket-instructions" className="text-[13px] font-medium">Your instructions for tickets</Label>
        <p className="text-xs text-muted-foreground">Anything else the AI should do or say when a customer reports a problem.</p>
        <Textarea id="ticket-instructions" value={draft.instructions} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} rows={4} maxLength={1000}
          placeholder="Ask for an unboxing video for a damaged item. Returns are taken within 3 days of delivery. Never promise a refund." className="text-[13px]" />
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{draft.instructions.length}/1000</span>
          <Button size="sm" disabled={!changed || save.isPending} onClick={() => save.mutate(draft)} data-testid="rules-save">Save</Button>
        </div>
      </div>
    </section>
  )
}
