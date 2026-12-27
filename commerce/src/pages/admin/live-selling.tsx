import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ImageOff, MessageCircle, Plus, Radio, ShoppingBag, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Field } from '@/components/common/field'
import { PageHeader } from '@/components/common/page-header'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { BrandLogo } from '@/components/brand/brand-logo'
import { ProductPicker } from '@/features/inbox/product-picker'
import { useUrlState } from '@/hooks/use-url-state'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, formatNumber, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import type { AiProductHit } from '@/services/ai-assistant'
import {
  type ClaimStatus, DEFAULT_DM, type LiveClaimView, type LiveCodeView, liveClaimUpdate, liveEnd, liveList, liveSave, type LiveSessionView, liveView,
} from '@/services/live'

/**
 * Facebook Live selling (SQL 33, 15 Dec 2026). Before or during a live, the store sets product codes ("R12" = Moon
 * Ring). Comments on the live video that name a code become claims, each customer gets one private message asking for
 * their details, and this page counts what is claimed per code. A claim becomes an order in New Order.
 */
export default function LiveSellingPage() {
  const [{ s }, setUrl] = useUrlState({ s: '' })
  return s ? <SessionView id={s} /> : <Sessions onOpen={(id) => setUrl({ s: id })} />
}

// ---------------------------------------------------------------- the list
function Sessions({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useQuery({ queryKey: ['live-list'], queryFn: liveList })
  const [starting, setStarting] = useState(false)
  if (list.isLoading) return <LoadingState shape="cards" />
  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />
  const d = list.data!
  const active = d.sessions.filter((x) => x.status === 'ACTIVE')
  const past = d.sessions.filter((x) => x.status === 'ENDED')
  return (
    <div className="space-y-4">
      <PageHeader title="Live selling" description="Customers comment a product code during your Facebook or Instagram live. Each comment becomes a claim, they get a message asking for their details, and you see what sold."
        actions={d.can_manage && d.channels.length > 0 ? <Button onClick={() => setStarting(true)} data-testid="live-start"><Plus /> Start a live</Button> : undefined} />
      {d.channels.length === 0 && (
        <EmptyState icon={<Radio />} title="Connect a Facebook Page first" description="Live selling reads the comments on your Page's live videos."
          action={<Button asChild variant="outline"><Link to="/admin/inbox/channels">Open Channels</Link></Button>} />
      )}
      {d.channels.length > 0 && d.sessions.length === 0 && (
        <EmptyState icon={<Radio />} title="No lives yet"
          description={d.can_manage ? 'Start a live here before you go live: add the codes you will say on camera, like R12 for a ring.' : 'A manager starts a live here before going live.'} />
      )}
      {active.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {active.map((x) => (
            <button key={x.id} type="button" onClick={() => onOpen(x.id)} data-testid="live-active"
              className="rounded-xl border bg-card p-4 text-left transition-colors hover:bg-muted/40">
              <div className="flex items-center gap-2 text-xs font-medium text-[color:var(--d-bad,#d23f3b)]">
                <span className="size-2 animate-pulse rounded-full bg-current motion-reduce:animate-none" aria-hidden /> Live now
              </div>
              <p className="mt-1.5 text-base font-medium">{x.title}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                <BrandLogo brand={x.platform === 'INSTAGRAM' ? 'instagram' : 'facebook'} size={14} decorative /> {x.channel_name}
                {!x.post_external_id && ' · waiting for the first comment on your next live video'}
              </p>
              <p className="mt-3 font-mono text-sm tabular-nums">{formatNumber(x.claims)} claims · {formatNumber(x.ordered)} orders</p>
            </button>
          ))}
        </div>
      )}
      {past.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Earlier lives</CardTitle></CardHeader>
          <CardContent className="divide-y p-0">
            {past.map((x) => (
              <button key={x.id} type="button" onClick={() => onOpen(x.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm hover:bg-muted/40">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{x.title}</span>
                  <span className="text-xs text-muted-foreground">{x.channel_name} · {timeAgo(x.started_at)}</span>
                </span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{x.claims} claims · {x.ordered} orders</span>
              </button>
            ))}
          </CardContent>
        </Card>
      )}
      {starting && <SessionForm channels={d.channels} posts={d.live_posts} onClose={() => setStarting(false)} onSaved={(id) => { setStarting(false); onOpen(id) }} />}
    </div>
  )
}

// ---------------------------------------------------------------- start or change a live
interface CodeRow { key: string; code: string; product: { product_id: string; name: string } | null; variant_id: string | null; max_qty: string }
const newRow = (): CodeRow => ({ key: crypto.randomUUID(), code: '', product: null, variant_id: null, max_qty: '' })

function SessionForm({ channels, posts, existing, onClose, onSaved }: {
  channels: Array<{ id: string; name: string; platform: string }>
  posts: Array<{ channel_id: string; external_id: string; caption: string | null; at: string }>
  existing?: LiveSessionView
  onClose: () => void
  onSaved: (id: string) => void
}) {
  const qc = useQueryClient()
  const s = existing?.session
  const [channel, setChannel] = useState(s?.channel_id ?? channels[0]?.id ?? '')
  const [post, setPost] = useState(s?.post_external_id ?? 'NEXT')
  const [title, setTitle] = useState(s?.title ?? '')
  const [dm, setDm] = useState(s?.dm_text ?? DEFAULT_DM)
  const [pub, setPub] = useState(s?.public_text ?? '')
  const [rows, setRows] = useState<CodeRow[]>(() => existing?.codes.length
    ? existing.codes.map((c) => ({ key: c.id, code: c.code, product: { product_id: c.product_id, name: c.product_name }, variant_id: c.variant_id, max_qty: c.max_qty ? String(c.max_qty) : '' }))
    : [newRow()])
  const pagePosts = posts.filter((p) => p.channel_id === channel)
  const save = useMutation({
    mutationFn: () => liveSave({
      id: s?.id, channel_id: channel, post_external_id: post === 'NEXT' ? null : post, title, dm_text: dm, public_text: pub || null,
      codes: rows.filter((r) => r.code.trim() || r.product).map((r) => ({
        code: r.code, product_id: r.product?.product_id ?? '', variant_id: r.variant_id, max_qty: r.max_qty ? Number(r.max_qty) : null,
      })),
    }),
    onSuccess: (id) => {
      toast.success(s ? 'Live updated' : 'Live started. Comments with these codes now become claims.')
      void qc.invalidateQueries({ queryKey: ['live-list'] })
      void qc.invalidateQueries({ queryKey: ['live', id] })
      onSaved(id)
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const update = (key: string, patch: Partial<CodeRow>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{s ? 'Change this live' : 'Start a live'}</DialogTitle>
          <DialogDescription>Say each code on camera with its product. Customers comment the code and their size, like "R12 7".</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name of the live" required><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Friday night rings" maxLength={120} /></Field>
          <Field label="Page">
            <Select value={channel} onValueChange={(v) => { setChannel(v); setPost('NEXT') }} disabled={!!s}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{channels.map((c) => <SelectItem key={c.id} value={c.id}>{c.platform === 'INSTAGRAM' ? 'Instagram' : 'Facebook'}: {c.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Which video" className="sm:col-span-2"
            hint={post === 'NEXT' ? 'The first comment on this Page\'s next live video connects it. Start this before you go live.' : 'A live video this Page already has comments on.'}>
            <Select value={post} onValueChange={setPost} disabled={!!s?.post_external_id}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="NEXT">The next live video on this Page</SelectItem>
                {pagePosts.map((p) => <SelectItem key={p.external_id} value={p.external_id}>{(p.caption || 'Live video').slice(0, 60)} · {timeAgo(p.at)}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Product codes</p>
          {rows.map((r) => (
            <div key={r.key} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[88px_1fr_96px_32px] sm:items-start" data-testid="live-code-row">
              <Input aria-label="Code" value={r.code} onChange={(e) => update(r.key, { code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) })}
                placeholder="R12" className="font-mono uppercase" />
              {r.product
                ? (
                  <p className="flex min-h-9 items-center gap-2 text-sm">
                    <span className="truncate font-medium">{r.product.name}</span>
                    <button type="button" className="text-xs text-primary hover:underline" onClick={() => update(r.key, { product: null, variant_id: null })}>Change</button>
                  </p>
                )
                : <ProductPicker value={null} onPick={(p: AiProductHit | null) => p && update(r.key, { product: { product_id: p.product_id, name: p.name }, variant_id: null })} />}
              <Input aria-label="Sell up to" inputMode="numeric" value={r.max_qty} onChange={(e) => update(r.key, { max_qty: e.target.value.replace(/\D/g, '').slice(0, 5) })} placeholder="Sell up to" />
              <Button variant="ghost" size="icon" aria-label="Remove this code" onClick={() => setRows((all) => (all.length > 1 ? all.filter((x) => x.key !== r.key) : [newRow()]))}><Trash2 /></Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setRows((all) => [...all, newRow()])}><Plus /> Add a code</Button>
          <p className="text-xs text-muted-foreground">Sell up to is optional; without it, only the stock limits the claims.</p>
        </div>

        <Field label="Message each customer gets" hint="{name} is their first name, {items} what they claimed. Meta allows one message per comment.">
          <Textarea rows={3} value={dm} onChange={(e) => setDm(e.target.value)} maxLength={640} />
        </Field>
        <Field label="Reply under their comment (optional)" hint="Leave it empty for no reply under the comment.">
          <Input value={pub} onChange={(e) => setPub(e.target.value)} placeholder="Got it {name}! Check your inbox." maxLength={300} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !title.trim() || !channel} data-testid="live-save">{s ? 'Save' : 'Start the live'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- one live
const STATUS: Record<ClaimStatus, { label: string; tone: string }> = {
  NEW: { label: 'Waiting', tone: 'bg-[color:var(--d-info,#2142e7)]/10 text-[color:var(--d-info,#2142e7)]' },
  NEEDS_SIZE: { label: 'Needs size', tone: 'bg-amber-500/12 text-amber-700 dark:text-amber-400' },
  SOLD_OUT: { label: 'Sold out', tone: 'bg-muted text-muted-foreground' },
  ORDERED: { label: 'Ordered', tone: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400' },
  CANCELLED: { label: 'Cancelled', tone: 'bg-muted text-muted-foreground line-through' },
}
const FILTERS: Array<{ value: 'ALL' | ClaimStatus; label: string }> = [
  { value: 'ALL', label: 'All' }, { value: 'NEW', label: 'Waiting' }, { value: 'NEEDS_SIZE', label: 'Needs size' },
  { value: 'ORDERED', label: 'Ordered' }, { value: 'SOLD_OUT', label: 'Sold out' }, { value: 'CANCELLED', label: 'Cancelled' },
]

function SessionView({ id }: { id: string }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const view = useQuery({
    queryKey: ['live', id], queryFn: () => liveView(id),
    // The counter moves while the live is on.
    refetchInterval: (q) => (q.state.data?.session.status === 'ACTIVE' ? 5000 : false),
  })
  const list = useQuery({ queryKey: ['live-list'], queryFn: liveList, enabled: !!view.data?.can_manage })
  const [editing, setEditing] = useState(false)
  const [ending, setEnding] = useState(false)
  const [filter, setFilter] = useState<'ALL' | ClaimStatus>('ALL')
  const end = useMutation({
    mutationFn: () => liveEnd(id),
    onSuccess: () => { setEnding(false); toast.success('Live ended. Claims stay here to turn into orders.'); void qc.invalidateQueries({ queryKey: ['live', id] }); void qc.invalidateQueries({ queryKey: ['live-list'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const claim = useMutation({
    mutationFn: ({ id: c, p }: { id: string; p: Parameters<typeof liveClaimUpdate>[1] }) => liveClaimUpdate(c, p),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['live', id] }),
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const shown = useMemo(() => (view.data?.claims ?? []).filter((c) => filter === 'ALL' || c.status === filter), [view.data, filter])
  if (view.isLoading) return <LoadingState shape="figures" />
  if (view.error) return <ErrorState error={view.error} onRetry={() => void view.refetch()} />
  const d = view.data!
  const s = d.session
  const live = s.status === 'ACTIVE'
  const variantsOf = (code: string) => d.codes.find((c) => c.code === code)?.variants ?? []
  return (
    <div className="space-y-4">
      <PageHeader back={{ to: '/admin/inbox/live', label: 'Live selling' }} title={s.title}
        description={<span className="flex flex-wrap items-center gap-1.5">
          {live ? <span className="flex items-center gap-1.5 font-medium text-[color:var(--d-bad,#d23f3b)]"><span className="size-2 animate-pulse rounded-full bg-current motion-reduce:animate-none" aria-hidden /> Live now</span> : <span>Ended {s.ended_at ? timeAgo(s.ended_at) : ''}</span>}
          <span>·</span>
          <BrandLogo brand={s.platform === 'INSTAGRAM' ? 'instagram' : 'facebook'} size={14} decorative /> {s.channel_name}
          {!s.post_external_id && live && <span>· waiting for the first comment on your next live video</span>}
          {s.post?.permalink && <a className="text-primary hover:underline" href={s.post.permalink} target="_blank" rel="noreferrer">· Open the video</a>}
        </span>}
        actions={d.can_manage && live ? (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setEditing(true)}>Change codes</Button>
            <Button variant="outline" onClick={() => setEnding(true)} data-testid="live-end">End live</Button>
          </div>
        ) : undefined} />

      <StatGroup>
        <StatCard label="Claims" value={formatNumber(d.totals.claims)} hint={`${formatNumber(d.totals.customers)} customers`} />
        <StatCard label="Waiting for an order" value={formatNumber(d.totals.waiting)} tone={d.totals.waiting ? 'warning' : 'default'} onClick={() => setFilter('NEW')} />
        <StatCard label="Orders made" value={formatNumber(d.totals.ordered)} hint={formatMoney(d.totals.ordered_value)} onClick={() => setFilter('ORDERED')} />
        <StatCard label="Claimed value" value={formatMoney(d.totals.value)} />
        <StatCard label="Sold out" value={formatNumber(d.totals.sold_out)} onClick={() => setFilter('SOLD_OUT')} />
      </StatGroup>

      <Card>
        <CardHeader><CardTitle className="text-sm">Codes</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {d.codes.map((c) => <CodeTile key={c.id} c={c} />)}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-sm">Claims</CardTitle>
          <div className="no-scrollbar flex gap-1 overflow-x-auto" role="tablist" aria-label="Show claims">
            {FILTERS.map((f) => {
              const n = f.value === 'ALL' ? d.claims.length : d.claims.filter((c) => c.status === f.value).length
              return (
                <button key={f.value} type="button" role="tab" aria-selected={filter === f.value} onClick={() => setFilter(f.value)}
                  className={cn('shrink-0 rounded-md px-2.5 py-1 text-xs transition-colors', filter === f.value ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60')}>
                  {f.label} <span className="font-mono tabular-nums">{n}</span>
                </button>
              )
            })}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {shown.length === 0
            ? <p className="px-4 py-8 text-center text-sm text-muted-foreground">{d.claims.length === 0 ? (live ? 'Claims appear here as customers comment a code.' : 'Nobody claimed anything in this live.') : 'None here.'}</p>
            : (
              <ul className="divide-y">
                {shown.map((c) => (
                  <ClaimRow key={c.id} c={c} canOrder={d.can_order} variants={variantsOf(c.code)} busy={claim.isPending}
                    onSize={(variant_id) => claim.mutate({ id: c.id, p: { variant_id } })}
                    onCancel={() => claim.mutate({ id: c.id, p: { status: c.status === 'CANCELLED' ? 'NEW' : 'CANCELLED' } })}
                    onOrder={() => navigate(`/admin/orders/new?live=${c.id}`)} />
                ))}
              </ul>
            )}
        </CardContent>
      </Card>

      {editing && list.data && (
        <SessionForm channels={list.data.channels} posts={list.data.live_posts} existing={d} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />
      )}
      <Dialog open={ending} onOpenChange={setEnding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>End this live?</DialogTitle>
            <DialogDescription>New comments stop becoming claims. The claims so far stay here, so you can still make their orders.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEnding(false)}>Keep it on</Button>
            <Button onClick={() => end.mutate()} disabled={end.isPending}>End live</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function CodeTile({ c }: { c: LiveCodeView }) {
  const left = c.max_qty != null ? Math.max(0, c.max_qty - c.taken) : null
  const pct = c.max_qty ? Math.min(100, Math.round((100 * c.taken) / c.max_qty)) : null
  return (
    <div className="flex gap-3 rounded-lg border p-3" data-testid="live-code">
      {c.image_url
        ? <img src={c.image_url} alt="" className="size-12 shrink-0 rounded-md object-cover" loading="lazy" />
        : <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"><ImageOff className="size-4" /></span>}
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-2">
          <span className="font-mono text-sm font-medium">{c.code}</span>
          <span className="truncate text-sm">{c.product_name}</span>
        </p>
        <p className="mt-0.5 font-mono text-xs text-muted-foreground tabular-nums">
          {formatNumber(c.taken)} claimed{c.max_qty != null ? ` of ${formatNumber(c.max_qty)}` : ''} · {formatNumber(c.ordered)} ordered · {formatMoney(c.price)}
        </p>
        {pct != null && (
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-label={`${left} left`}>
            <div className={cn('h-full rounded-full transition-[width] duration-500', left === 0 ? 'bg-muted-foreground' : 'bg-primary')} style={{ width: `${pct}%` }} />
          </div>
        )}
        {left === 0 && <p className="mt-1 text-xs text-muted-foreground">Sold out in this live</p>}
      </div>
    </div>
  )
}

function ClaimRow({ c, canOrder, variants, busy, onSize, onCancel, onOrder }: {
  c: LiveClaimView; canOrder: boolean; variants: Array<{ id: string; title: string }>; busy: boolean
  onSize: (variantId: string) => void; onCancel: () => void; onOrder: () => void
}) {
  const st = STATUS[c.status]
  const open = c.status === 'NEW' || c.status === 'NEEDS_SIZE'
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4" data-testid="live-claim">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{c.customer_name ?? 'Customer'}</span>
          <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium', st.tone)}>{st.label}</span>
          {c.replied && open && <Badge variant="outline" className="text-[11px]">Replied</Badge>}
          <span className="text-xs text-muted-foreground">{timeAgo(c.created_at)}</span>
        </p>
        <p className="mt-0.5 text-sm">
          <span className="font-mono text-xs">{c.code}</span> {c.product_name}
          {c.variant_title && c.variant_title !== 'Default' ? <span className="text-muted-foreground"> · {c.variant_title}</span> : c.option_text ? <span className="text-muted-foreground"> · wrote "{c.option_text}"</span> : null}
          <span className="font-mono text-muted-foreground tabular-nums"> × {c.quantity}</span>
        </p>
        {c.comment_text && <p className="mt-0.5 truncate text-xs text-muted-foreground">"{c.comment_text}"</p>}
        {c.dm_status === 'FAILED' && <p className="mt-0.5 text-xs text-destructive">The message did not go: {c.dm_error ?? 'Meta refused it'}. Reply from the comment.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {c.status === 'NEEDS_SIZE' && canOrder && variants.length > 1 && (
          <Select onValueChange={onSize} disabled={busy}>
            <SelectTrigger size="sm" className="w-32" aria-label="Choose the size"><SelectValue placeholder="Choose size" /></SelectTrigger>
            <SelectContent>{variants.map((v) => <SelectItem key={v.id} value={v.id}>{v.title}</SelectItem>)}</SelectContent>
          </Select>
        )}
        {(c.chat_id || c.comment_conversation_id) && (
          <Button asChild variant="ghost" size="sm">
            <Link to={`/admin/inbox?c=${c.chat_id ?? c.comment_conversation_id}`}><MessageCircle /> {c.chat_id ? 'Chat' : 'Comment'}</Link>
          </Button>
        )}
        {c.order_id && c.order_number && (
          <Button asChild variant="ghost" size="sm"><Link to={`/admin/orders/${c.order_id}`}><ShoppingBag /> {c.order_number}</Link></Button>
        )}
        {open && canOrder && <Button size="sm" onClick={onOrder} data-testid="live-make-order">Make order</Button>}
        {canOrder && (open || c.status === 'CANCELLED') && (
          <Button variant="ghost" size="icon" aria-label={c.status === 'CANCELLED' ? 'Bring back' : 'Cancel this claim'} onClick={onCancel} disabled={busy}>
            {c.status === 'CANCELLED' ? <Plus /> : <X />}
          </Button>
        )}
      </div>
    </li>
  )
}
