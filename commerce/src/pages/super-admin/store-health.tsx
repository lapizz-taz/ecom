import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { HeartPulse, Phone } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { BrandLogo } from '@/components/brand/brand-logo'
import { FormDialog } from '@/components/common/form-dialog'
import { PageHeader } from '@/components/common/page-header'
import { SearchInput } from '@/components/common/search-input'
import { StatCard, StatGroup } from '@/components/common/stat-card'
import { CardsSkeleton, EmptyState, ErrorState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { usePlatform } from '@/features/platform/platform-context'
import { type HealthTab, inTab, LEVEL, OUTCOMES, outcomeLabel, SIGNAL_TONE, signalText, sortRows, whatsappLink } from '@/features/platform/store-health'
import { useUrlState } from '@/hooks/use-url-state'
import { formatDate, formatNumber, timeAgo } from '@/lib/format'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { logStoreHealthCall, type StoreHealthOutcome, type StoreHealthRow, storeHealth } from '@/services/platform'

const TABS: Array<{ key: HealthTab; label: string }> = [
  { key: 'call', label: 'Needs a call' },
  { key: 'upgrade', label: 'Upgrade chances' },
  { key: 'all', label: 'All stores' },
]

function LogCall({ row, onClose }: { row: StoreHealthRow; onClose: () => void }) {
  const qc = useQueryClient()
  const [outcome, setOutcome] = useState<StoreHealthOutcome>('REACHED')
  const [note, setNote] = useState('')
  const [snooze, setSnooze] = useState('14')
  const save = useMutation({
    mutationFn: () => logStoreHealthCall(row.id, outcome, note.trim(), Number(snooze)),
    onSuccess: () => {
      toast.success(`Call to ${row.name} saved`)
      void qc.invalidateQueries({ queryKey: ['platform-store-health'] })
      onClose()
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Log a call to ${row.name}`}
      description="Saved on the store and as a note on its page, with your name."
      submitLabel="Save" onSubmit={() => save.mutate()} busy={save.isPending}>
      <div className="grid gap-1.5">
        <Label>What happened</Label>
        <Select value={outcome} onValueChange={(v) => setOutcome(v as StoreHealthOutcome)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{OUTCOMES.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="health-note">Note</Label>
        <Textarea id="health-note" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="What they said, what we promised" />
      </div>
      <div className="grid gap-1.5">
        <Label>Look again</Label>
        <Select value={snooze} onValueChange={setSnooze}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="0">Keep it on the list</SelectItem>
            <SelectItem value="3">In 3 days</SelectItem>
            <SelectItem value="7">In 7 days</SelectItem>
            <SelectItem value="14">In 14 days</SelectItem>
            <SelectItem value="30">In 30 days</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">Until then it leaves Needs a call and Upgrade chances; All stores still shows it.</p>
      </div>
    </FormDialog>
  )
}

function StoreRow({ row, canCall, onLog }: { row: StoreHealthRow; canCall: boolean; onLog: () => void }) {
  const wa = whatsappLink(row.phone)
  const level = LEVEL[row.level]
  return (
    <li className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-start sm:gap-4">
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link to={`/super-admin/merchants/${row.id}`} className="font-medium hover:underline">{row.name}</Link>
          <Badge variant={level.variant}>{level.label}</Badge>
          {row.upgrade && <Badge variant="info">Upgrade chance</Badge>}
          <span className="font-mono text-xs text-muted-foreground">
            #{row.number} · {row.plan ? `${row.plan.name}${row.plan.status === 'TRIALING' ? ' (trial)' : ''}` : 'No plan'}
          </span>
        </div>
        {row.signals.length > 0 ? (
          <ul className="space-y-1">
            {row.signals.map((s) => (
              <li key={s.code} className="flex items-start gap-2 text-sm">
                <span className={cn('mt-[7px] size-1.5 shrink-0 rounded-full', SIGNAL_TONE[s.kind])} aria-hidden />
                <span>{signalText(s)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">Nothing to worry about.</p>}
        <p className="text-xs text-muted-foreground">
          <span className="font-mono tabular-nums">{formatNumber(row.orders_30d)}</span> orders in 30 days
          {' '}(<span className="font-mono tabular-nums">{formatNumber(row.orders_prev_30d)}</span> before)
          {' · '}{row.last_active_at ? `last signed in ${timeAgo(row.last_active_at)}` : 'never signed in'}
          {' · '}{row.last_order_at ? `last order ${timeAgo(row.last_order_at)}` : 'no order yet'}
          {' · '}joined {formatDate(row.created_at)}
          {row.account_manager && <> · manager {row.account_manager}</>}
        </p>
        {row.contact && (
          <p className="text-xs text-muted-foreground">
            Called {timeAgo(row.contact.at)}{row.contact.by && <> by {row.contact.by}</>}: <span className="text-foreground">{outcomeLabel(row.contact.outcome)}</span>
            {row.snoozed && row.contact.snooze_until && <> · look again {formatDate(row.contact.snooze_until)}</>}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {row.phone && (
          <Button asChild size="sm" variant="outline">
            <a href={`tel:${row.phone}`} aria-label={`Call ${row.name}`}><Phone /> Call</a>
          </Button>
        )}
        {wa && (
          <Button asChild size="sm" variant="outline">
            <a href={wa} target="_blank" rel="noopener noreferrer"><BrandLogo brand="whatsapp" size={16} decorative /> WhatsApp</a>
          </Button>
        )}
        {canCall && <Button size="sm" onClick={onLog}>Log call</Button>}
      </div>
    </li>
  )
}

export default function StoreHealthPage() {
  const { can } = usePlatform()
  const [state, update] = useUrlState({ tab: 'call', q: '' })
  const tab = (TABS.some((t) => t.key === state.tab) ? state.tab : 'call') as HealthTab
  const [logging, setLogging] = useState<StoreHealthRow | null>(null)
  const q = useQuery({ queryKey: ['platform-store-health'], queryFn: storeHealth, refetchInterval: 5 * 60_000 })
  const rows = useMemo(() => q.data?.stores ?? [], [q.data])

  const counts = useMemo(() => ({
    call: rows.filter((r) => inTab(r, 'call')).length,
    upgrade: rows.filter((r) => inTab(r, 'upgrade')).length,
    all: rows.length,
    atRisk: rows.filter((r) => r.level === 'AT_RISK').length,
    watch: rows.filter((r) => r.level === 'WATCH').length,
    called: rows.filter((r) => r.contact && Date.now() - new Date(r.contact.at).getTime() < 14 * 86_400_000).length,
  }), [rows])

  const shown = useMemo(() => {
    const needle = state.q.trim().toLowerCase()
    return sortRows(rows.filter((r) => inTab(r, tab)
      && (!needle || r.name.toLowerCase().includes(needle) || String(r.number) === needle || (r.owner_email ?? '').toLowerCase().includes(needle))))
  }, [rows, tab, state.q])

  return (
    <div className="space-y-4">
      <PageHeader title="Store health"
        description="Stores that may leave and stores that may upgrade, with why. Counted from each store's own orders, sign-ins, bookings and plan; demo stores left out." />
      {q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data ? <CardsSkeleton count={4} /> : (
        <>
          <StatGroup>
            <StatCard label="At risk" value={formatNumber(counts.atRisk)} tone={counts.atRisk ? 'negative' : 'default'}
              hint="Stopped ordering or signing in, payment past due, or cancelling" onClick={() => update({ tab: 'call' })} />
            <StatCard label="Watch" value={formatNumber(counts.watch)} tone={counts.watch ? 'warning' : 'default'}
              hint="Orders falling, setup not finished, a broken connection" onClick={() => update({ tab: 'call' })} />
            <StatCard label="Upgrade chances" value={formatNumber(counts.upgrade)} hint="Near the plan's order, product or staff limit"
              onClick={() => update({ tab: 'upgrade' })} />
            <StatCard label="Called in 14 days" value={formatNumber(counts.called)} hint={`${formatNumber(counts.all)} stores in all`} />
          </StatGroup>

          <div className="flex flex-wrap items-center gap-2">
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
              {TABS.map((t) => (
                <Button key={t.key} size="sm" variant={tab === t.key ? 'default' : 'outline'} onClick={() => update({ tab: t.key })}>
                  {t.label}<span className="ml-1 font-mono tabular-nums opacity-70">{formatNumber(counts[t.key])}</span>
                </Button>
              ))}
            </div>
            <SearchInput className="sm:ml-auto" value={state.q} onChange={(v) => update({ q: v })} placeholder="Store, number or owner e-mail" />
          </div>

          <Card className="gap-0 overflow-hidden p-0">
            {shown.length === 0 ? (
              <EmptyState icon={<HeartPulse />}
                title={tab === 'call' ? 'No store needs a call now' : tab === 'upgrade' ? 'No store is near its plan limit' : 'No stores'}
                description={tab === 'all' ? undefined : 'Stores resting after a call come back on the day you chose.'} />
            ) : (
              <ul className="divide-y">
                {shown.map((r) => <StoreRow key={r.id} row={r} canCall={can('merchants', 'edit')} onLog={() => setLogging(r)} />)}
              </ul>
            )}
          </Card>
          <p className="text-xs text-muted-foreground">
            A signal is a reason to call, not a verdict. Sign-ins count from when Fullfilio was open in a browser tab. Updated {timeAgo(q.data.at)}.
          </p>
        </>
      )}
      {logging && <LogCall row={logging} onClose={() => setLogging(null)} />}
    </div>
  )
}
