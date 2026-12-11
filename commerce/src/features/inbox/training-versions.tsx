import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Eye, GitCompareArrows, History, MoreHorizontal, Pencil, Play, RotateCcw, Rocket, Save, Trash2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  trainingGet, trainingPublish, trainingRename, trainingRestore, trainingSave, trainingTrash, trainingUntrash, type TrainingVersion, type TrainingView, trainingView,
  type TrashedVersion, versionsNotInstalled,
} from '@/services/ai-training'
import { changesText, compareTraining, CONFIG_LABELS, type DiffLine, show } from './training-diff'

const STATUS: Record<TrainingVersion['status'], { label: string; variant: 'success' | 'neutral' | 'info'; hint: string }> = {
  PUBLISHED: { label: 'Published', variant: 'success', hint: 'Customers are answered from this version' },
  DRAFT: { label: 'Draft', variant: 'info', hint: 'Saved, never live' },
  ARCHIVED: { label: 'Earlier', variant: 'neutral', hint: 'Was published before' },
}

const useTraining = () => useQuery({ queryKey: ['ai-training'], queryFn: trainingView, retry: (n, e) => !versionsNotInstalled(e) && n < 2 })

/** After anything that changes the training's versions: the pages that show the draft read it again. */
function useRefresh() {
  const qc = useQueryClient()
  return (next?: TrainingView) => {
    if (next) qc.setQueryData(['ai-training'], next)
    for (const key of ['ai-training', 'ai-settings', 'ai-setup', 'ai-examples', 'ai-trainer', 'ai-knowledge', 'ai-product-map']) void qc.invalidateQueries({ queryKey: [key] })
  }
}

type Ask = { mode: 'save' | 'publish'; version?: TrainingVersion } | { mode: 'rename'; version: TrainingVersion }

/** Name and note for a version being saved, published or renamed. */
function NameDialog({ ask, view, onClose }: { ask: Ask; view: TrainingView; onClose: () => void }) {
  const refresh = useRefresh()
  const next = (view.versions[0]?.number ?? 0) + 1
  const draftText = changesText(view.unpublished)
  const [name, setName] = useState(ask.mode === 'rename' ? ask.version.name : ask.version ? ask.version.name : '')
  const [note, setNote] = useState(ask.mode === 'rename' ? ask.version.note ?? '' : ask.version ? ask.version.note ?? '' : draftText ? `Changed: ${draftText}.` : '')
  const go = useMutation({
    mutationFn: () => ask.mode === 'rename' ? trainingRename(ask.version.id, name.trim(), note.trim())
      : ask.mode === 'save' ? trainingSave(name.trim(), note.trim())
        : trainingPublish(ask.version?.id ?? null, name.trim(), note.trim()),
    onSuccess: (v) => {
      refresh(v)
      toast.success(ask.mode === 'rename' ? 'Saved' : ask.mode === 'save' ? 'Saved as a draft version. Customers still get the published one.' : `Published. Customers are now answered from Version ${v.published?.number}.`)
      onClose()
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const publishingOld = ask.mode === 'publish' && !!ask.version
  const title = ask.mode === 'rename' ? `Rename Version ${ask.version.number}`
    : ask.mode === 'save' ? 'Save the draft as a version'
      : publishingOld ? `Publish Version ${ask.version!.number}?` : 'Publish your draft?'
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {ask.mode === 'rename' ? 'The name and note help you find this version later. Its training does not change.'
              : ask.mode === 'save' ? 'A saved version is not live. Test it in Fullfilio AI, then publish it when you are happy.'
                : publishingOld ? `Customers will be answered from Version ${ask.version!.number} at once. What you are editing now is kept as a draft version first, so nothing is lost.`
                  : `It becomes Version ${next} and customers are answered from it at once. ${view.published ? `Version ${view.published.number} stays in the history.` : ''}`}
          </DialogDescription>
        </DialogHeader>
        {!publishingOld && (
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="tv-name">Version name</Label>
              <Input id="tv-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)}
                placeholder={ask.mode === 'rename' ? '' : `Version ${next}, for example "Updated delivery answers"`} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="tv-note">What changed</Label>
              <Textarea id="tv-note" value={note} maxLength={1000} rows={3} onChange={(e) => setNote(e.target.value)} placeholder="A line for your team (optional)" />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={go.isPending || (ask.mode === 'rename' && !name.trim())} onClick={() => go.mutate()}>
            {go.isPending ? <Spinner /> : ask.mode === 'publish' ? <Rocket /> : <Save />} {ask.mode === 'publish' ? 'Publish' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The line across the AI Trainer, AI Knowledge and AI Product Map pages: which version customers get, and whether
 * the draft has changes that are not live yet, with Publish.
 */
export function PublishBar({ className }: { className?: string }) {
  const q = useTraining()
  const [ask, setAsk] = useState<Ask | null>(null)
  if (!q.data) return null
  const v = q.data
  const waiting = v.unpublished?.total ?? 0
  return (
    <div data-testid="publish-bar" className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-sm', waiting > 0 && 'border-amber-500/40 bg-amber-500/5', className)}>
      <span className="min-w-0 flex-1">
        {!v.published ? <><b className="font-medium">Nothing is published yet.</b> Customers are answered from what you see here until you publish your first version.</>
          : waiting > 0 ? <><b className="font-medium">{waiting} change{waiting === 1 ? '' : 's'} not published.</b> Customers still get Version {v.published.number} ({v.published.name}). <span className="text-muted-foreground">{changesText(v.unpublished)}</span></>
            : <>Customers are answered from <b className="font-medium">Version {v.published.number}</b> ({v.published.name}). Your draft has no other changes.</>}
      </span>
      <Button asChild variant="ghost" size="sm"><Link to="/admin/ai/chat-reply?version=draft"><Play /> Test the draft</Link></Button>
      {v.can_manage && (waiting > 0 || !v.published) && <Button size="sm" onClick={() => setAsk({ mode: 'publish' })}><Rocket /> Publish</Button>}
      {ask && <NameDialog ask={ask} view={v} onClose={() => setAsk(null)} />}
    </div>
  )
}

/** AI Trainer → Version history. */
export function TrainingVersions() {
  const q = useTraining()
  const refresh = useRefresh()
  const [ask, setAsk] = useState<Ask | null>(null)
  const [open, setOpen] = useState<TrainingVersion | null>(null)
  const [compare, setCompare] = useState<{ a: string; b: string } | null>(null)
  const [restoring, setRestoring] = useState<TrainingVersion | null>(null)
  const [trashing, setTrashing] = useState<TrainingVersion | null>(null)
  const trash = useMutation({
    mutationFn: (version: TrainingVersion) => trainingTrash(version.id),
    onSuccess: (v, version) => {
      refresh(v)
      toast.success(`Version ${version.number} is in the trash. It is deleted in ${v.trash_days ?? 14} days; until then you can put it back.`)
      setTrashing(null)
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const untrash = useMutation({
    mutationFn: (version: TrashedVersion) => trainingUntrash(version.id),
    onSuccess: (v, version) => {
      refresh(v)
      toast.success(`Version ${version.number} is back with your versions.`)
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const restore = useMutation({
    mutationFn: (version: TrainingVersion) => trainingRestore(version.id),
    onSuccess: (v, version) => {
      refresh(v)
      toast.success(`Version ${v.versions[0]?.number} was made from Version ${version.number} and is your draft now. Test it, then publish it.`)
      setRestoring(null)
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  if (q.isLoading) return <LoadingState />
  if (q.error || !q.data) {
    return versionsNotInstalled(q.error)
      ? <EmptyState icon={<History />} title="Versions are not installed yet" description="Run the latest SQL in Supabase (SQL 12), then reload this page." />
      : <ErrorState error={q.error} onRetry={() => q.refetch()} />
  }
  const v = q.data
  const waiting = v.unpublished?.total ?? 0

  return (
    <div className="space-y-4">
      <PublishBar />
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          Every version is a complete copy of the training at that time: how the agent behaves, your business answers, the approved answers, your documents and the product map.
          {v.unsaved && waiting > 0 ? ' Your draft has changes that are in no saved version yet.' : ''}
        </p>
        {v.can_manage && <Button variant="outline" size="sm" disabled={!v.unsaved} onClick={() => setAsk({ mode: 'save' })}><Save /> Save draft as a version</Button>}
        {v.versions.length > 0 && <Button variant="outline" size="sm" onClick={() => setCompare({ a: v.published?.id ?? v.versions[v.versions.length - 1].id, b: 'draft' })}><GitCompareArrows /> Compare</Button>}
      </div>

      {v.versions.length === 0 ? (
        <EmptyState icon={<History />} title="No versions yet" description="Publish your draft to make Version 1. From then on, what you edit stays a draft until you publish again." />
      ) : (
        <ul className="divide-y rounded-xl border" data-testid="training-versions">
          {v.versions.map((ver) => {
            const st = STATUS[ver.status]
            const changed = changesText(ver.changes)
            return (
              <li key={ver.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3" data-testid="training-version">
                <span className="mt-0.5 w-10 shrink-0 font-mono text-sm tabular-nums text-muted-foreground">v{ver.number}</span>
                <div className="min-w-0 flex-1 basis-56 space-y-0.5">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="min-w-0 break-words">{ver.name}</span>
                    <Badge variant={st.variant} title={st.hint}>{st.label}</Badge>
                    {ver.based_on_number && <span className="text-xs font-normal text-muted-foreground">from Version {ver.based_on_number}</span>}
                  </p>
                  {ver.note && <p className="text-sm break-words text-muted-foreground">{ver.note}</p>}
                  <p className="text-xs text-muted-foreground">
                    {changed ? `Changed: ${changed}` : ver.number === 1 ? 'The first version' : 'Same training as the version before'}
                    {' · '}{ver.counts.examples} answer{ver.counts.examples === 1 ? '' : 's'}, {ver.counts.documents} document{ver.counts.documents === 1 ? '' : 's'}, {ver.counts.groups} product group{ver.counts.groups === 1 ? '' : 's'}
                  </p>
                </div>
                <div className="shrink-0 text-xs text-muted-foreground sm:text-right">
                  <p title={formatDateTime(ver.created_at)}>Made {timeAgo(ver.created_at)}{ver.created_by_name ? ` by ${ver.created_by_name}` : ''}</p>
                  {ver.published_at && <p title={formatDateTime(ver.published_at)}>Published {timeAgo(ver.published_at)}{ver.published_by_name ? ` by ${ver.published_by_name}` : ''}</p>}
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`Actions for Version ${ver.number}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setOpen(ver)}><Eye /> Open</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setCompare({ a: ver.id, b: v.published && v.published.id !== ver.id ? v.published.id : 'draft' })}><GitCompareArrows /> Compare with…</DropdownMenuItem>
                    <DropdownMenuItem asChild><Link to={`/admin/ai/chat-reply?version=${ver.id}`}><Play /> Test in Fullfilio AI</Link></DropdownMenuItem>
                    {v.can_manage && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => setRestoring(ver)}><RotateCcw /> {ver.status === 'ARCHIVED' ? 'Restore as a new version' : 'New version from this one'}</DropdownMenuItem>
                        {ver.status !== 'PUBLISHED' && <DropdownMenuItem onSelect={() => setAsk({ mode: 'publish', version: ver })}><Rocket /> Publish this version</DropdownMenuItem>}
                        <DropdownMenuItem onSelect={() => setAsk({ mode: 'rename', version: ver })}><Pencil /> Rename</DropdownMenuItem>
                        {/* The trash (SQL 19): any version but the one customers are answered from. */}
                        {v.trash && ver.status !== 'PUBLISHED' && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => setTrashing(ver)}><Trash2 /> Move to trash</DropdownMenuItem>
                          </>
                        )}
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            )
          })}
        </ul>
      )}

      {v.trash && (
        <section className="space-y-2" data-testid="training-trash">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="flex items-center gap-2 text-sm font-medium"><Trash2 className="size-4 text-muted-foreground" /> Trash</h3>
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">
              A version in the trash is kept for {v.trash_days ?? 14} days, then deleted for good. Put it back any time before that.
            </p>
          </div>
          {v.trash.length === 0 ? (
            <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
              The trash is empty. To remove an old version, open its ⋯ menu and choose Move to trash.
            </p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {v.trash.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid="trashed-version">
                  <span className="w-10 shrink-0 font-mono text-sm tabular-nums text-muted-foreground">v{t.number}</span>
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="text-sm font-medium break-words">{t.name}</p>
                    <p className="text-xs text-muted-foreground" title={formatDateTime(t.trashed_at)}>
                      Moved to the trash {timeAgo(t.trashed_at)}{t.trashed_by_name ? ` by ${t.trashed_by_name}` : ''}
                    </p>
                  </div>
                  <span className={cn('shrink-0 text-xs tabular-nums', t.days_left <= 2 ? 'text-destructive' : 'text-muted-foreground')} title={`Deleted on ${formatDateTime(t.delete_at)}`}>
                    {t.days_left <= 0 ? 'Deleted today' : `Deleted in ${t.days_left} day${t.days_left === 1 ? '' : 's'}`}
                  </span>
                  {v.can_manage && (
                    <Button variant="outline" size="sm" disabled={untrash.isPending} onClick={() => untrash.mutate(t)}><Undo2 /> Put back</Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {v.audit.length > 0 && (
        <details className="rounded-xl border px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">Who did what</summary>
          <ul className="mt-2 grid gap-1 text-muted-foreground" data-testid="training-audit">
            {v.audit.map((a, i) => (
              <li key={i} className="flex flex-wrap gap-x-2">
                <span className="text-foreground">{AUDIT[a.action] ?? a.action}{a.version_number ? ` Version ${a.version_number}` : ''}</span>
                {a.detail && <span className="min-w-0 break-words">· {a.detail}</span>}
                <span className="ml-auto shrink-0 text-xs" title={formatDateTime(a.at)}>{a.by_name ?? 'Fullfilio'} · {timeAgo(a.at)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {ask && <NameDialog ask={ask} view={v} onClose={() => setAsk(null)} />}
      {open && <VersionDialog version={open} onClose={() => setOpen(null)} />}
      {compare && <CompareDialog view={v} start={compare} onClose={() => setCompare(null)} />}
      {trashing && (
        <Dialog open onOpenChange={(o) => !o && setTrashing(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Move Version {trashing.number} to the trash?</DialogTitle>
              <DialogDescription>
                {trashing.name} leaves your list of versions and waits in the trash for {v.trash_days ?? 14} days. You can put it back any time before that.
                After {v.trash_days ?? 14} days it is deleted for good. Customers are not affected{v.published ? `: they keep getting Version ${v.published.number}` : ''}.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setTrashing(null)}>Cancel</Button>
              <Button variant="destructive" disabled={trash.isPending} onClick={() => trash.mutate(trashing)}>{trash.isPending ? <Spinner /> : <Trash2 />} Move to trash</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {restoring && (
        <Dialog open onOpenChange={(o) => !o && setRestoring(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Make a new version from Version {restoring.number}?</DialogTitle>
              <DialogDescription>
                Version {(v.versions[0]?.number ?? 0) + (v.unsaved ? 2 : 1)} is made with the training of Version {restoring.number} ({restoring.name}) and becomes your draft.
                {v.unsaved ? ' What you are editing now is saved as a draft version first.' : ''} No version is deleted, and customers keep getting
                {v.published ? ` Version ${v.published.number}` : ' the current training'} until you publish.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setRestoring(null)}>Cancel</Button>
              <Button disabled={restore.isPending} onClick={() => restore.mutate(restoring)}>{restore.isPending ? <Spinner /> : <RotateCcw />} Make the new version</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

const AUDIT: Record<string, string> = { SAVED: 'Saved', PUBLISHED: 'Published', RESTORED: 'Made', RENAMED: 'Renamed', AUTOSAVED: 'Kept the draft as', INITIAL: 'First version:',
  TRASHED: 'Moved to the trash:', UNTRASHED: 'Put back from the trash:', DELETED: 'Deleted' }

function Lines({ lines }: { lines: DiffLine[] }) {
  if (!lines.length) return <p className="py-6 text-center text-sm text-muted-foreground">These two have the same training.</p>
  const areas = [...new Set(lines.map((l) => l.area))]
  return (
    <div className="grid gap-4" data-testid="training-compare">
      {areas.map((area) => (
        <section key={area} className="grid gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">{area}</h3>
          <ul className="divide-y rounded-lg border">
            {lines.filter((l) => l.area === area).map((l, i) => (
              <li key={i} className="grid gap-1 px-3 py-2 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  <span className="min-w-0 break-words">{l.label}</span>
                  <Badge variant={l.kind === 'added' ? 'success' : l.kind === 'removed' ? 'danger' : 'warning'}>{l.kind === 'added' ? 'Added' : l.kind === 'removed' ? 'Removed' : 'Changed'}</Badge>
                </p>
                {l.before !== undefined && <p className="max-h-24 overflow-y-auto break-words whitespace-pre-wrap text-muted-foreground"><span className="text-xs">Before: </span>{l.before}</p>}
                {l.after !== undefined && <p className="max-h-24 overflow-y-auto break-words whitespace-pre-wrap"><span className="text-xs text-muted-foreground">{l.before !== undefined ? 'After: ' : ''}</span>{l.after}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function CompareDialog({ view, start, onClose }: { view: TrainingView; start: { a: string; b: string }; onClose: () => void }) {
  const [a, setA] = useState(start.a)
  const [b, setB] = useState(start.b)
  const left = useQuery({ queryKey: ['ai-training-version', a], queryFn: () => trainingGet(a) })
  const right = useQuery({ queryKey: ['ai-training-version', b], queryFn: () => trainingGet(b), staleTime: b === 'draft' ? 0 : undefined })
  const options = [{ id: 'draft', label: 'Your draft (what you are editing)' }, ...view.versions.map((x) => ({ id: x.id, label: `Version ${x.number} · ${x.name}${x.status === 'PUBLISHED' ? ' (published)' : ''}` }))]
  const pick = (value: string, set: (v: string) => void, label: string) => (
    <div className="grid min-w-0 flex-1 gap-1.5">
      <Label>{label}</Label>
      <Select value={value} onValueChange={set}>
        <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  )
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Compare two versions</DialogTitle>
          <DialogDescription>Everything that is different from the first one to the second.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-end gap-2">
          {pick(a, setA, 'From')}
          <ArrowRight className="mb-2.5 size-4 shrink-0 text-muted-foreground" />
          {pick(b, setB, 'To')}
        </div>
        {left.isLoading || right.isLoading ? <LoadingState />
          : left.error || right.error ? <ErrorState error={left.error ?? right.error} onRetry={() => { void left.refetch(); void right.refetch() }} />
            : <Lines lines={compareTraining(left.data!.snapshot, right.data!.snapshot)} />}
      </DialogContent>
    </Dialog>
  )
}

/** One version, opened: how the agent behaved, its answers, documents and product groups at that time. */
function VersionDialog({ version, onClose }: { version: TrainingVersion; onClose: () => void }) {
  const q = useQuery({ queryKey: ['ai-training-version', version.id], queryFn: () => trainingGet(version.id) })
  const s = q.data?.snapshot
  const fact = (label: string, value: unknown) => {
    const text = show(value)
    return text ? <div key={label} className="grid gap-0.5"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words whitespace-pre-wrap">{text}</dd></div> : null
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Version {version.number} · {version.name}</DialogTitle>
          <DialogDescription>{STATUS[version.status].hint}. Made {formatDateTime(version.created_at)}{version.created_by_name ? ` by ${version.created_by_name}` : ''}.</DialogDescription>
        </DialogHeader>
        {q.isLoading ? <LoadingState /> : q.error || !s ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
          <div className="grid gap-5 text-sm" data-testid="training-version-open">
            <section className="grid gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">Behaviour</h3>
              <dl className="grid gap-2 sm:grid-cols-2">
                {Object.entries(CONFIG_LABELS).map(([k, label]) => fact(label, (s.settings.config as Record<string, unknown> | undefined)?.[k]))}
                {fact('Reply language', s.settings.reply_language)}
                {fact('Greeting', s.settings.greeting)}
                {fact('Handoff message', s.settings.handoff_message)}
                {fact('Notes for the assistant', s.settings.shop_notes)}
                {fact('When your team takes over', s.settings.handover_notes)}
              </dl>
            </section>
            <section className="grid gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">Approved answers ({s.examples.length})</h3>
              {s.examples.length === 0 ? <p className="text-muted-foreground">None.</p> : (
                <ul className="max-h-56 divide-y overflow-y-auto rounded-lg border">
                  {s.examples.map((e) => <li key={e.id} className="grid gap-0.5 px-3 py-2"><span className="font-medium break-words">{e.customer}</span><span className="break-words text-muted-foreground">{e.reply}</span></li>)}
                </ul>
              )}
            </section>
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">Documents ({s.documents.length})</h3>
              <p className="break-words">{s.documents.map((d) => d.title).join(', ') || <span className="text-muted-foreground">None.</span>}</p>
            </section>
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">Product map ({s.product_map.length} groups)</h3>
              <p className="break-words">{s.product_map.map((g) => `${g.name} (${g.product_ids.length})`).join(', ') || <span className="text-muted-foreground">None.</span>}</p>
            </section>
          </div>
        )}
        <DialogFooter>
          <Button asChild variant="outline"><Link to={`/admin/ai/chat-reply?version=${version.id}`}><Play /> Test this version</Link></Button>
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
