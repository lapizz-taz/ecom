import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, Download, EyeOff, Lock, MessageSquareReply, MessagesSquare, Radio, Search, Send, ShieldCheck, Tag, Trash2 } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { PRICE_WAYS, type PriceWay, priceWay, withPriceWay } from '../../../supabase/functions/_shared/inbox/comment-price.ts'
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { CheckDialog, Choice, DefaultsDialog, PostDialog, PostThumb } from '@/features/inbox/comment-replies-parts'
import { CommentTestPanel } from '@/features/inbox/comment-test-panel'
import { MessagingTabs } from '@/features/inbox/messaging-tabs'
import { PlatformIcon } from '@/features/inbox/ui'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatNumber, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  type CommentActivity, type CommentSettingsView, commentSettings, commentSettingsSave, loadPosts, type PostRow, postSettingsList, type PostTab,
} from '@/services/comment-replies'
import { inboxOverview } from '@/services/inbox'

const TABS: Array<{ value: PostTab; label: string; count: (c: { all: number; custom: number; off: number; live: number; ads: number }) => number }> = [
  { value: 'ALL', label: 'All posts', count: (c) => c.all },
  { value: 'CUSTOM', label: 'Customized', count: (c) => c.custom },
  { value: 'OFF', label: 'Turned off', count: (c) => c.off },
  { value: 'LIVE', label: 'Live videos', count: (c) => c.live },
  { value: 'ADS', label: 'Ads', count: (c) => c.ads },
]
const MODE_BADGE: Record<PostRow['mode'], { label: string; variant: 'neutral' | 'info' | 'warning' }> = {
  DEFAULT: { label: 'Using defaults', variant: 'neutral' }, CUSTOM: { label: 'Customized', variant: 'info' }, OFF: { label: 'Turned off', variant: 'warning' },
}
const PAGE = 20
const notInstalled = (e: unknown) => /inbox_comment_settings|PGRST202|42883|does not exist|Could not find the function/i.test(toUserMessage(e))

/** Messaging → Comment replies: what happens by itself to comments on your Facebook and Instagram posts. */
export default function InboxCommentRepliesPage() {
  const qc = useQueryClient()
  const overview = useQuery({ queryKey: ['inbox-overview'], queryFn: inboxOverview, staleTime: 60_000 })
  const q = useQuery({ queryKey: ['comment-settings'], queryFn: commentSettings, retry: (n, e) => !notInstalled(e) && n < 2 })
  const [editing, setEditing] = useState(false)
  // The posts the list shows, and the one picked for Test a comment (or the first).
  const [posts, setPosts] = useState<PostRow[]>([])
  const [testPost, setTestPost] = useState<PostRow | null>(null)
  const set = (v: CommentSettingsView) => qc.setQueryData(['comment-settings'], v)
  const quick = useMutation({
    mutationFn: commentSettingsSave,
    onSuccess: set,
    onError: (e) => toast.error(toUserMessage(e)),
  })

  const head = (
    <>
      <MessagingTabs unread={overview.data?.counts.unread} comments={overview.data?.comments?.awaiting} />
      <div className="space-y-0.5">
        <h1 className="flex items-center gap-2 text-lg font-medium"><MessageSquareReply className="size-5 shrink-0" /> Comment Reply</h1>
        <p className="text-xs text-muted-foreground">Comments on your Facebook and Instagram posts: bad words removed at once, public replies and private messages sent by themselves.</p>
      </div>
    </>
  )
  if (q.isLoading) return <div className="space-y-4">{head}<LoadingState /></div>
  if (q.error) {
    return (
      <div className="space-y-4">
        {head}
        {notInstalled(q.error)
          ? <EmptyState icon={<MessageSquareReply />} title="Comment replies are not installed yet" description="Run the latest SQL in Supabase (SQL 7), then reload this page." />
          : <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      </div>
    )
  }
  const v = q.data!
  const can = v.can_manage
  // Test a comment starts on the newest post that gets replies: its own replies, or the defaults (not on a live video while live videos are off).
  const replies = (p: PostRow) => p.mode === 'CUSTOM' || (p.mode === 'DEFAULT' && (!p.is_live || v.settings.live_videos))
  const current = testPost ?? posts.find(replies) ?? posts[0] ?? null
  const testPick = (p: PostRow) => {
    setTestPost(p)
    document.getElementById('comment-test-aside')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="space-y-4">
      {head}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <div className="min-w-0 space-y-4">
          <AutomateCard view={v} post={current} disabled={!can || quick.isPending} onToggle={(patch) => quick.mutate(patch)} onEdit={() => setEditing(true)} />
          <PostSettings view={v} onPosts={setPosts} onTest={testPick} />
        </div>
        <aside className="min-w-0 space-y-4 xl:sticky xl:top-4" id="comment-test-aside">
          <CommentTestPanel posts={posts} post={current} onPost={setTestPost} />
        </aside>
      </div>
      <Activity rows={v.recent} />
      {editing && <DefaultsDialog view={v} onClose={() => setEditing(false)} onSaved={(nv) => { set(nv); setEditing(false) }} />}
    </div>
  )
}

function Row({ icon, title, hint, right, children }: { icon: ReactNode; title: string; hint: string; right: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4">{icon}</span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
        {children}
      </div>
      <div className="shrink-0 pt-0.5">{right}</div>
    </div>
  )
}

function AutomateCard({ view: v, post: firstPost, disabled, onToggle, onEdit }: {
  view: CommentSettingsView; post: PostRow | null; disabled: boolean; onToggle: (patch: Parameters<typeof commentSettingsSave>[0]) => void; onEdit: () => void
}) {
  const s = v.settings
  const r = s.removal
  const on = s.public.on || s.private.on || r.on
  const [checking, setChecking] = useState(false)
  const removalSummary = r.on
    ? [r.bad_words !== 'OFF' && `bad words: ${r.bad_words === 'DELETE' ? 'deleted' : 'hidden'}`, r.links !== 'OFF' && `links: ${r.links === 'DELETE' ? 'deleted' : 'hidden'}`,
      r.phones !== 'OFF' && `phone numbers: ${r.phones === 'DELETE' ? 'deleted' : 'hidden'}`, r.words.length > 0 && `${r.words.length} word${r.words.length === 1 ? '' : 's'} of yours`]
      .filter(Boolean).join(' · ') || 'Nothing chosen'
    : 'Off'
  const aiNote = !v.ai.available && ((s.public.on && s.public.mode === 'AI') || (s.private.on && s.private.mode === 'AI'))
  const way = priceWay(s.public, s.private)
  return (
    <Card data-testid="automate-all-posts">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2">Automate all posts {on ? <Badge variant="success">On</Badge> : <Badge variant="neutral">Off</Badge>}</CardTitle>
          <CardDescription>Defaults for the posts you have now and future ones.</CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!firstPost} onClick={() => setChecking(true)}><ShieldCheck /> Check with practice comments</Button>
          {v.can_manage && <Button size="sm" onClick={onEdit}>Edit defaults</Button>}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="divide-y">
          <Row icon={<Tag />} title="When a customer asks the price" right={null}
            hint={way ? PRICE_WAYS.find((w) => w.value === way)!.hint
              : s.public.on || s.private.on ? 'Now: your own mix of the replies below. Choose one to set them.' : '“Price?”, “pp”, “inbox”, “DM me”: choose where the price goes. This turns the replies on.'}>
            <Choice label="Where the price goes" value={way ?? ('' as PriceWay)} disabled={disabled}
              options={PRICE_WAYS.map((w) => ({ value: w.value, label: w.title }))} onChange={(w) => onToggle(withPriceWay(s.public, s.private, w))} />
          </Row>
          <Row icon={<MessagesSquare />} title="Public replies" hint={s.public.on ? (s.public.mode === 'AI' ? 'The AI replies under each comment' : `Your text: “${s.public.text.slice(0, 80)}”`) : 'No reply under comments'}
            right={<Switch checked={s.public.on} disabled={disabled || (!s.public.on && s.public.mode === 'TEXT' && !s.public.text.trim())} aria-label="Public replies"
              onCheckedChange={(on) => onToggle({ public: { ...s.public, on } })} />} />
          <Row icon={<Send />} title="Private replies" hint={s.private.on ? (s.private.mode === 'AI' ? 'The AI messages each person privately' : `Your text: “${s.private.text.slice(0, 80)}”`) : 'No private messages'}
            right={<Switch checked={s.private.on} disabled={disabled || (!s.private.on && s.private.mode === 'TEXT' && !s.private.text.trim())} aria-label="Private replies"
              onCheckedChange={(on) => onToggle({ private: { ...s.private, on } })} />} />
          <Row icon={<Trash2 />} title="Automatic comment removal" hint={`Comments with bad words in English, Bangla or Banglish are deleted at once. ${r.on ? `Now: ${removalSummary}.` : ''}`}
            right={<Switch checked={r.on} disabled={disabled} aria-label="Automatic comment removal" onCheckedChange={(on) => onToggle({ removal: { on } })} />} />
          <Row icon={<Radio />} title="Live videos" hint={s.live_videos ? 'Replies on live videos too' : 'No replies on live videos, unless one has its own (removal still works)'}
            right={<Switch checked={s.live_videos} disabled={disabled} aria-label="Live videos" onCheckedChange={(on) => onToggle({ live_videos: on })} />} />
        </div>
        {aiNote && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">The AI model is not connected yet (Super Admin → Integrations → AI model). AI replies wait; removal by the word list works now.</p>}
        <StatGroup>
          <StatCard label="Deleted" value={formatNumber(v.stats.deleted)} hint="last 7 days" />
          <StatCard label="Hidden" value={formatNumber(v.stats.hidden)} hint="last 7 days" />
          <StatCard label="Public replies" value={formatNumber(v.stats.public)} hint="last 7 days" />
          <StatCard label="Private messages" value={formatNumber(v.stats.private)} hint="last 7 days" />
        </StatGroup>
        {!v.channels.length && <p className="text-xs text-muted-foreground">Connect a Facebook Page or Instagram account with comments on under Messaging → Channels.</p>}
        {!v.can_manage && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="size-3.5" /> Only managers can change these.</p>}
      </CardContent>
      {checking && firstPost && <CheckDialog post={firstPost} onClose={() => setChecking(false)} />}
    </Card>
  )
}

function PostSettings({ view, onPosts, onTest }: { view: CommentSettingsView; onPosts: (p: PostRow[]) => void; onTest: (p: PostRow) => void }) {
  const qc = useQueryClient()
  const channels = view.channels
  const [channel, setChannel] = useState<string>(channels[0]?.id ?? '')
  const [tab, setTab] = useState<PostTab>('ALL')
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [editing, setEditing] = useState<PostRow | null>(null)
  useEffect(() => { const t = setTimeout(() => setTerm(search.trim()), 300); return () => clearTimeout(t) }, [search])
  const list = useQuery({
    queryKey: ['post-settings', channel, tab, term, limit],
    queryFn: () => postSettingsList({ channel_id: channel || null, tab, q: term || undefined, limit }),
    enabled: !!channel,
    placeholderData: (prev) => prev,
  })
  const load = useMutation({
    mutationFn: () => loadPosts(channel),
    onSuccess: (r) => { toast.success(r.loaded ? `${r.loaded} posts loaded` : 'No new posts'); void qc.invalidateQueries({ queryKey: ['post-settings'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  useEffect(() => { if (list.data) onPosts(list.data.posts) }, [list.data, onPosts])
  if (!channels.length) return null
  const d = list.data
  return (
    <Card data-testid="post-settings">
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle>Post settings</CardTitle>
            <CardDescription>Give a post its own replies, the products it is about, or turn replies off there.</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {channels.length > 1 && (
              <Select value={channel} onValueChange={(c) => { setChannel(c); setLimit(PAGE) }}>
                <SelectTrigger size="sm" aria-label="Page" className="w-48"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {channels.map((c) => <SelectItem key={c.id} value={c.id}><span className="flex items-center gap-2"><PlatformIcon as="page" platform={c.platform} />{c.name}</span></SelectItem>)}
                </SelectContent>
              </Select>
            )}
            {view.can_manage && <Button size="sm" variant="outline" disabled={load.isPending} onClick={() => load.mutate()}>{load.isPending ? <Spinner /> : <Download />} Load latest posts</Button>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="no-scrollbar inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5" role="tablist" aria-label="Posts">
            {TABS.map((t) => (
              <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} onClick={() => { setTab(t.value); setLimit(PAGE) }}
                className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap text-muted-foreground hover:text-foreground',
                  tab === t.value && 'bg-background text-foreground shadow-xs')}>
                {t.label} {d && <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{t.count(d.counts)}</span>}
              </button>
            ))}
          </div>
          <div className="relative min-w-40 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search loaded posts" aria-label="Search loaded posts" className="h-8 pl-8" />
          </div>
        </div>
      </CardHeader>
      <CardContent className="px-0">
        {list.isLoading ? <LoadingState />
          : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} />
          : d?.posts.length ? (
            <ul className="divide-y">
              {d.posts.map((p) => (
                <li key={`${p.channel_id}:${p.external_id}`} className="flex gap-3 px-4 py-3" data-testid="post-row">
                  <PostThumb src={p.image_url} className="size-14" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <PlatformIcon as="page" platform={p.platform} />
                      <span>{p.posted_at ? formatDate(p.posted_at) : 'Date unknown'}</span>
                      <Badge variant={MODE_BADGE[p.mode].variant}>{MODE_BADGE[p.mode].label}</Badge>
                      {p.is_live && <Badge variant="danger">Live</Badge>}
                      {p.is_ad && <Badge variant="violet">Ad</Badge>}
                    </div>
                    <p className="line-clamp-2 text-sm break-words">{p.caption || <span className="text-muted-foreground">No caption</span>}</p>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="tabular-nums">{formatNumber(p.inbox_comments)} {p.inbox_comments === 1 ? 'comment' : 'comments'} here{p.last_comment_at ? ` · last ${timeAgo(p.last_comment_at)}` : ''}</span>
                      {!!p.products.length && <span>{p.products.length} {p.products.length === 1 ? 'product' : 'products'}</span>}
                      {p.note && <span className="max-w-60 truncate">Note: {p.note}</span>}
                      {p.permalink && <a href={p.permalink} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">View post</a>}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row sm:items-start">
                    {view.can_manage && <Button size="sm" variant="outline" onClick={() => setEditing(p)}>Change</Button>}
                    <Button size="sm" variant="ghost" onClick={() => onTest(p)}>Test</Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Bot />} title={tab === 'ALL' && !term ? 'No posts yet' : 'No posts here'}
              description={tab === 'ALL' && !term ? 'Posts show here when their first comment comes in. Load your latest posts to set them up now.' : undefined} />
          )}
        {d && d.total > d.posts.length && (
          <div className="flex justify-center px-4 pt-3"><Button size="sm" variant="ghost" disabled={list.isFetching} onClick={() => setLimit((n) => n + PAGE)}>{list.isFetching && <Spinner />} Show more</Button></div>
        )}
      </CardContent>
      {editing && (
        <PostDialog post={editing} defaults={view.settings} ai={view.ai.available} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void qc.invalidateQueries({ queryKey: ['post-settings'] }) }} />
      )}
    </Card>
  )
}

const ACTIVITY_ICON: Record<NonNullable<CommentActivity['action']> | 'NONE', ReactNode> = {
  DELETE: <Trash2 />, HIDE: <EyeOff />, PUBLIC: <MessagesSquare />, PRIVATE: <Send />, NONE: <Bot />,
}
function activityTitle(a: CommentActivity): string {
  if (a.kind === 'MODERATION') return a.status === 'FAILED' ? `Could not ${a.action === 'DELETE' ? 'delete' : 'hide'}` : a.action === 'DELETE' ? 'Deleted' : 'Hidden'
  if (a.status === 'SKIPPED') return 'No reply'
  if (a.status === 'FAILED') return a.action === 'PRIVATE' ? 'Private message failed' : a.action === 'PUBLIC' ? 'Public reply failed' : 'Not answered'
  return a.action === 'PRIVATE' ? 'Private message sent' : 'Replied in public'
}

function Activity({ rows }: { rows: CommentActivity[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Activity</CardTitle>
        <CardDescription>The latest comments removed and answered by themselves. Deleted comments stay readable under Comments → Deleted.</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {rows.length ? (
          <ul className="divide-y" data-testid="comment-activity">
            {rows.map((a) => (
              <li key={a.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                <span className={cn('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-3.5',
                  a.kind === 'MODERATION' && a.status === 'DONE' && 'bg-red-50 text-red-700',
                  a.status === 'FAILED' && 'bg-amber-50 text-amber-800')}>{ACTIVITY_ICON[a.action ?? 'NONE']}</span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{activityTitle(a)}</span>
                    {a.platform && <PlatformIcon as="page" platform={a.platform} size={14} />}
                    <span className="text-xs text-muted-foreground">{a.name ?? 'Customer'}</span>
                  </p>
                  {a.comment && <p className="truncate text-xs text-muted-foreground">“{a.comment}”</p>}
                  {a.detail && <p className="truncate text-xs text-muted-foreground">{a.detail}</p>}
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(a.created_at)}</span>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="Nothing yet" description="Removed and answered comments show here." className="py-8" />}
      </CardContent>
    </Card>
  )
}
