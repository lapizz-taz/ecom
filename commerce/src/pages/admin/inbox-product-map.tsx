import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Download, History, Map as MapIcon, Plus, Search, Sparkles, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PostThumb, WordInput } from '@/features/inbox/comment-replies-parts'
import { MessagingTabs } from '@/features/inbox/messaging-tabs'
import { PublishBar } from '@/features/inbox/training-versions'
import { buildGroups, describeMapChange } from '@/features/inbox/product-map-build'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, formatNumber, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { type MapGroup, type MapProduct, productMapSave, productMapView, type ProductMapView, productRecommend } from '@/services/ai-trainer'
import { inboxOverview } from '@/services/inbox'
import { Expand } from '@/components/ui/expand'

const notInstalled = (e: unknown) => /ai_product_map|PGRST202|42883|does not exist|Could not find the function/i.test(toUserMessage(e))
const NONE = '__none__'

/** AI assistant → AI Product Map: the shop's products in groups with the words customers use for them. */
export default function InboxProductMapPage() {
  const qc = useQueryClient()
  const overview = useQuery({ queryKey: ['inbox-overview'], queryFn: inboxOverview, staleTime: 60_000 })
  const q = useQuery({ queryKey: ['ai-product-map'], queryFn: productMapView, retry: (n, e) => !notInstalled(e) && n < 2 })
  const [draft, setDraft] = useState<MapGroup[] | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState('')
  const [confirmBuild, setConfirmBuild] = useState(false)
  const v = q.data
  useEffect(() => { if (v && draft === null) setDraft(v.groups) }, [v, draft])
  const groups = draft ?? v?.groups ?? []
  const dirty = !!v && JSON.stringify(groups) !== JSON.stringify(v.groups)
  const save = useMutation({
    mutationFn: () => productMapSave(groups.filter((g) => g.name.trim()), describeMapChange(v?.groups ?? [], groups)),
    onSuccess: (nv) => { qc.setQueryData(['ai-product-map'], nv); setDraft(nv.groups); toast.success('Product map saved') },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const byId = useMemo(() => new Map((v?.products ?? []).map((p) => [p.id, p])), [v])
  const placed = useMemo(() => new Set(groups.flatMap((g) => g.product_ids)), [groups])
  const loose = (v?.products ?? []).filter((p) => !placed.has(p.id))
  const f = filter.trim().toLowerCase()
  const shown = groups.map((g, i) => ({ g, i })).filter(({ g }) => !f || g.name.toLowerCase().includes(f) || g.words.some((w) => w.includes(f))
    || g.product_ids.some((id) => byId.get(id)?.name.toLowerCase().includes(f)))

  const setGroup = (i: number, g: MapGroup) => setDraft(groups.map((x, j) => (j === i ? g : x)))
  const move = (id: string, to: number | null) => setDraft(groups.map((g, j) => ({ ...g, product_ids: j === to ? [...g.product_ids.filter((x) => x !== id), id] : g.product_ids.filter((x) => x !== id) })))
  const build = () => {
    const next = buildGroups(v?.products ?? [])
    setDraft(next)
    setOpen(new Set())
    setConfirmBuild(false)
    toast.success(`${next.length} groups made: check them, then Save`)
  }

  const head = (
    <>
      <MessagingTabs unread={overview.data?.counts.unread} comments={overview.data?.comments?.awaiting} />
      <div className="space-y-0.5">
        <h1 className="flex items-center gap-2 text-lg font-medium"><MapIcon className="size-5 shrink-0" /> AI Product Map</h1>
        <p className="text-xs text-muted-foreground">Your products in groups with the words customers use for them, so the AI finds the right ones however they ask (ring, angti, আংটি).</p>
      </div>
      {/* The groups are part of the training: a change is a draft until it is published. */}
      <PublishBar />
    </>
  )
  if (q.isLoading) return <div className="space-y-4">{head}<LoadingState /></div>
  if (q.error || !v) {
    return (
      <div className="space-y-4">
        {head}
        {notInstalled(q.error) ? <EmptyState icon={<MapIcon />} title="This page is not ready for your store yet" description="Please contact Fullfilio support." />
          : <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {head}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <Card className="min-w-0" data-testid="product-groups">
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <CardTitle>Product groups</CardTitle>
                <CardDescription className="tabular-nums">
                  {formatNumber(groups.length)} {groups.length === 1 ? 'group' : 'groups'} · {formatNumber(placed.size)} of {formatNumber(v.products.length)} products placed
                  {v.updated_at && !dirty ? ` · saved ${timeAgo(v.updated_at)}` : ''}
                </CardDescription>
              </div>
              {v.can_manage && (
                <div className="flex flex-wrap gap-2">
                  {confirmBuild ? (
                    <span className="flex items-center gap-1.5 text-xs">Replace your groups?
                      <Button size="sm" onClick={build}>Replace</Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmBuild(false)}>Keep</Button>
                    </span>
                  ) : (
                    <Button size="sm" variant="outline" disabled={!v.products.length} onClick={() => (groups.length ? setConfirmBuild(true) : build())}><Sparkles /> Make groups for me</Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => { setDraft([...groups, { name: '', words: [], product_ids: [] }]); setOpen(new Set([...open, `new-${groups.length}`])) }}><Plus /> Add group</Button>
                </div>
              )}
            </div>
            {!!groups.length && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-40 flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search groups, words or products" aria-label="Search groups" className="h-8 pl-8" />
                </div>
                <Button size="sm" variant="ghost" onClick={() => setOpen(new Set(groups.map((_, i) => `${i}`)))}>Expand all</Button>
                <Button size="sm" variant="ghost" onClick={() => setOpen(new Set())}>Collapse all</Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="px-0">
            {!groups.length ? (
              <EmptyState icon={<MapIcon />} title="No groups yet"
                description={v.products.length ? 'Make groups for me sorts your products by what they are, with the words customers use. Check them, then Save.' : 'Add products to your catalog first.'} />
            ) : (
              <ul className="divide-y border-t">
                {shown.map(({ g, i }) => {
                  const key = g.name ? `${i}` : `new-${i}`
                  const isOpen = open.has(`${i}`) || open.has(key) || !!f
                  return (
                    <li key={i} data-testid="product-group">
                      <div className="flex items-center gap-2 px-4 py-2.5">
                        <button type="button" aria-expanded={isOpen} aria-label={isOpen ? `Collapse ${g.name}` : `Expand ${g.name}`} className="text-muted-foreground hover:text-foreground"
                          onClick={() => { const n = new Set(open); if (isOpen) { n.delete(`${i}`); n.delete(key) } else n.add(`${i}`); setOpen(n) }}>
                          <ChevronRight className={cn('size-4 transition-transform duration-300 ease-out motion-reduce:transition-none', isOpen && 'rotate-90')} />
                        </button>
                        {v.can_manage ? (
                          <Input value={g.name} onChange={(e) => setGroup(i, { ...g, name: e.target.value.slice(0, 60) })} placeholder="Group name" aria-label="Group name"
                            className="h-8 max-w-56 border-transparent bg-transparent px-1.5 font-medium shadow-none hover:border-input focus-visible:border-input" />
                        ) : <span className="text-sm font-medium">{g.name}</span>}
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">{g.product_ids.length}</span>
                        <span className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground sm:block">{g.words.slice(0, 6).join(', ')}</span>
                        {v.can_manage && <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label={`Remove ${g.name || 'group'}`} onClick={() => setDraft(groups.filter((_, j) => j !== i))}><Trash2 /></Button>}
                      </div>
                      <Expand open={isOpen}>
                        <div className="space-y-3 bg-muted/30 px-4 py-3 sm:pl-10">
                          <div className="space-y-1.5">
                            <p className="text-xs text-muted-foreground">Words customers use (English, Banglish, Bangla)</p>
                            {v.can_manage ? <WordInput label={`Words for ${g.name}`} words={g.words} onChange={(w) => setGroup(i, { ...g, words: w.slice(0, 30) })} placeholder="Type a word and press Enter" />
                              : <p className="text-sm">{g.words.join(', ') || '—'}</p>}
                          </div>
                          {g.product_ids.length ? (
                            <ul className="grid gap-1.5 sm:grid-cols-2">
                              {g.product_ids.map((id) => byId.get(id)).filter((p): p is MapProduct => !!p).map((p) => (
                                <ProductLine key={p.id} p={p} groups={groups} at={i} can={v.can_manage} onMove={(to) => move(p.id, to)} />
                              ))}
                            </ul>
                          ) : <p className="text-xs text-muted-foreground">No products in this group yet: move some here from another group or from Not in a group.</p>}
                        </div>
                      </Expand>
                    </li>
                  )
                })}
              </ul>
            )}
            {!!loose.length && !!groups.length && (
              <div className="space-y-2 border-t px-4 pt-3">
                <p className="text-sm font-medium">Not in a group <span className="font-mono text-xs text-muted-foreground">{loose.length}</span></p>
                <ul className="grid gap-1.5 sm:grid-cols-2">
                  {loose.slice(0, 60).map((p) => <ProductLine key={p.id} p={p} groups={groups} at={null} can={v.can_manage} onMove={(to) => move(p.id, to)} />)}
                </ul>
                {loose.length > 60 && <p className="text-xs text-muted-foreground">And {loose.length - 60} more.</p>}
              </div>
            )}
          </CardContent>
        </Card>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-4">
          <Recommend view={v} groups={groups} dirty={dirty} />
        </aside>
      </div>

      {dirty && v.can_manage && (
        // Like the other pages' save bars: at the foot of the page while you scroll, and above the phone while it floats there.
        <div className="sticky bottom-0 z-10 -mx-1 border-t bg-background/95 px-1 py-3 backdrop-blur in-data-[phone-bar]:bottom-20" data-testid="map-save-bar">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto min-w-0 text-sm text-muted-foreground">{describeMapChange(v.groups, groups)}</span>
            <Button variant="ghost" onClick={() => setDraft(v.groups)}>Discard</Button>
            <Button disabled={save.isPending || groups.some((g) => !g.name.trim())} onClick={() => save.mutate()}>{save.isPending && <Spinner />} Save</Button>
          </div>
        </div>
      )}
    </div>
  )
}

function ProductLine({ p, groups, at, can, onMove }: { p: MapProduct; groups: MapGroup[]; at: number | null; can: boolean; onMove: (to: number | null) => void }) {
  return (
    <li className="flex min-w-0 items-center gap-2 rounded-lg border bg-card p-1.5">
      <PostThumb src={p.image_url} className="size-8" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{p.name}</span>
        <span className="block truncate text-[11px] text-muted-foreground">{[p.category, p.price != null ? formatMoney(p.price) : null].filter(Boolean).join(' · ')}</span>
      </span>
      {can && (
        <Select value={at === null ? NONE : String(at)} onValueChange={(x) => onMove(x === NONE ? null : Number(x))}>
          <SelectTrigger size="sm" aria-label={`Group of ${p.name}`} className="h-7 w-28 shrink-0 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not in a group</SelectItem>
            {groups.map((g, i) => <SelectItem key={i} value={String(i)}>{g.name || 'New group'}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
    </li>
  )
}

function Recommend({ view, groups, dirty }: { view: ProductMapView; groups: MapGroup[]; dirty: boolean }) {
  const [text, setText] = useState('')
  const run = useMutation({ mutationFn: (q: string) => productRecommend(q) })
  const download = () => {
    const byId = new Map(view.products.map((p) => [p.id, p.name]))
    const data = { groups: groups.map((g) => ({ name: g.name, words: g.words, products: g.product_ids.map((id) => ({ id, name: byId.get(id) ?? null })) })) }
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'product-map.json' })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <>
      <Card data-testid="recommend">
        <CardHeader className="space-y-1">
          <CardTitle>Recommend</CardTitle>
          <CardDescription>What would the AI show a customer? Type their words.{dirty ? ' Uses the saved map: save to try your changes.' : ''}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) run.mutate(text.trim()) }}>
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="What is the customer looking for?" aria-label="What is the customer looking for?" />
            <Button type="submit" disabled={!text.trim() || run.isPending}>{run.isPending ? <Spinner /> : <Search />} Search</Button>
          </form>
          <div className="flex flex-wrap gap-1">
            {['ekta angti dekhan', 'কানের দুল আছে?', 'gift er jonno kichu', 'red saree'].map((x) => (
              <button key={x} type="button" onClick={() => { setText(x); run.mutate(x) }} className="rounded-[5px] bg-muted px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground">{x}</button>
            ))}
          </div>
          {run.error && <p className="text-xs text-red-600">{toUserMessage(run.error)}</p>}
          {run.data && (
            <div className="space-y-2" data-testid="recommend-result">
              <p className="text-xs text-muted-foreground">
                {run.data.groups.length ? <>Groups: {run.data.groups.map((g) => <Badge key={g.name} variant="info" className="mr-1">{g.name} · “{g.word}”</Badge>)}</> : 'No group matched: the catalog search alone.'}
              </p>
              {run.data.products.length ? (
                <ul className="space-y-1.5">
                  {run.data.products.map((p) => (
                    <li key={p.product_id} className="flex items-center gap-2">
                      <PostThumb src={p.image_url} className="size-9" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">{p.name}</span>
                        <span className="block text-[11px] text-muted-foreground">{p.group ? `${p.group} · ` : ''}{p.price_min != null ? formatMoney(p.price_min) : ''}{p.price_max != null && p.price_max !== p.price_min ? `–${formatMoney(p.price_max)}` : ''}</span>
                      </span>
                      <Badge variant={p.in_stock ? 'success' : 'neutral'}>{p.in_stock ? 'In stock' : 'Out of stock'}</Badge>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted-foreground">No products found.</p>}
            </div>
          )}
          <Button size="sm" variant="outline" className="w-full" disabled={!groups.length} onClick={download}><Download /> Download JSON</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><History className="size-4 text-muted-foreground" /> Recent changes</CardTitle></CardHeader>
        <CardContent className="px-0">
          {view.changes.length ? (
            <ul className="divide-y">
              {view.changes.map((c) => (
                <li key={c.id} className="px-4 py-2 text-sm">
                  <p className="break-words">{c.summary}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">{c.groups} groups · {c.products} products · {c.by ?? 'Someone'} · {timeAgo(c.created_at)}</p>
                </li>
              ))}
            </ul>
          ) : <p className={cn('px-4 text-sm text-muted-foreground')}>Nothing saved yet.</p>}
        </CardContent>
      </Card>
    </>
  )
}
