import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UserCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { PageHead, Panel, Waiting } from '@/features/ai-messaging/parts'
import { toUserMessage } from '@/lib/errors'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { aiAssignmentSave, aiAssignNow, aiTeam, type AssignMode, type Assignment } from '@/services/ai-messaging'

const MODES: Array<{ key: AssignMode; title: string; text: string }> = [
  { key: 'OFF', title: 'By hand', text: 'Nobody gets a chat by itself. Team members take chats, or a manager gives them.' },
  { key: 'ROUND_ROBIN', title: 'In turn', text: 'Each new chat goes to the next person in the list, so everyone gets the same number.' },
  { key: 'LEAST_BUSY', title: 'Fewest open chats', text: 'Each new chat goes to whoever has the fewest open chats at that moment.' },
]

/** One switch with its explanation. */
function Rule({ label, hint, checked, onChange, disabled }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start gap-3 py-2.5', disabled && 'opacity-60')}>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} className="mt-0.5" />
      <span className="min-w-0"><span className="block text-sm font-medium">{label}</span><span className="block text-sm text-muted-foreground">{hint}</span></span>
    </label>
  )
}

/**
 * AI Messaging → Agent Assignment: how chats nobody has are shared out between the team: by hand, in turn, or to whoever
 * has the fewest open chats; only people who are checked in, and never more than a set number each.
 */
export default function AiAssignmentPage() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['ai-team', 'today'], queryFn: () => aiTeam() })
  const [a, setA] = useState<Assignment | null>(null)
  useEffect(() => { if (q.data && !a) setA(q.data.assignment) }, [q.data, a])
  const save = useMutation({
    mutationFn: () => aiAssignmentSave(a!),
    onSuccess: (r) => { setA(r); toast.success('Sharing rule saved'); void qc.invalidateQueries({ queryKey: ['ai-team'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const now = useMutation({
    mutationFn: aiAssignNow,
    onSuccess: (r) => { toast.success(r.assigned ? `${formatNumber(r.assigned)} chat${r.assigned === 1 ? '' : 's'} shared out` : 'Nobody free to take a chat'); void qc.invalidateQueries({ queryKey: ['ai-team'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const d = q.data
  const set = (patch: Partial<Assignment>) => setA((old) => (old ? { ...old, ...patch } : old))
  const off = a?.mode === 'OFF'
  const changed = !!d && !!a && JSON.stringify(a) !== JSON.stringify(d.assignment)

  return (
    <div className="space-y-4">
      <PageHead icon={<UserCheck />} title="Agent Assignment" description="Decide who gets a chat when it arrives, or when the AI hands it to your team.">
        {d && a && <Button size="sm" disabled={!changed || save.isPending} onClick={() => save.mutate()}>{save.isPending && <Spinner />} Save</Button>}
      </PageHead>
      {!d || !a ? <Waiting loading={q.isLoading || (!!d && !a)} error={q.error} onRetry={() => q.refetch()} icon={<UserCheck />} sql="SQL 15" /> : (
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title="How chats are shared out">
            <div className="grid gap-2" role="radiogroup" data-testid="assign-mode">
              {MODES.map((m) => (
                <button key={m.key} type="button" role="radio" aria-checked={a.mode === m.key} onClick={() => set({ mode: m.key })}
                  className={cn('rounded-lg border px-3 py-2.5 text-left', a.mode === m.key ? 'border-primary bg-primary/5' : 'hover:bg-muted/50')}>
                  <span className="block text-sm font-medium">{m.title}</span>
                  <span className="block text-sm text-muted-foreground">{m.text}</span>
                </button>
              ))}
            </div>
            <div className="mt-3 divide-y">
              <Rule label="New chats" hint="A customer writes for the first time." checked={a.new_chat} onChange={(v) => set({ new_chat: v })} disabled={off} />
              <Rule label="Chats the AI hands over" hint="Unreplied, tickets, pre-orders and advance payments: the AI stopped and a person is needed." checked={a.handover} onChange={(v) => set({ handover: v })} disabled={off} />
              <Rule label="Only people who are checked in" hint={d.attendance ? 'Uses today\'s attendance: someone checked out or not yet in gets no chats.' : 'Your store does not record attendance yet (HRM), so nobody would count as checked in.'}
                checked={a.only_checked_in} onChange={(v) => set({ only_checked_in: v })} disabled={off} />
              <label className={cn('flex flex-wrap items-center gap-3 py-2.5', off && 'opacity-60')}>
                <span className="min-w-0 flex-1"><span className="block text-sm font-medium">Most open chats per person</span><span className="block text-sm text-muted-foreground">Someone at this number gets no more until they close some. Empty for no limit.</span></span>
                <Input type="number" min={1} max={500} className="w-24" disabled={off} value={a.max_open ?? ''} onChange={(e) => set({ max_open: e.target.value === '' ? null : Math.max(1, Math.min(500, Number(e.target.value) || 1)) })} />
              </label>
            </div>
          </Panel>
          <div className="grid content-start gap-4">
            <Panel title="Who takes part" hint="Team members whose role may reply in the inbox.">
              {d.members.length === 0 ? <p className="text-sm text-muted-foreground">Nobody on the team can answer chats yet.</p> : (
                <ul className="divide-y" data-testid="assign-members">
                  {d.members.map((m) => {
                    const on = a.members.includes(m.user_id)
                    const paused = a.paused.includes(m.user_id)
                    return (
                      <li key={m.user_id} className="flex flex-wrap items-center gap-3 py-2">
                        <label className="flex min-w-0 flex-1 items-center gap-3">
                          <Checkbox checked={on} onCheckedChange={(v) => set({ members: v ? [...a.members, m.user_id] : a.members.filter((x) => x !== m.user_id), paused: v ? a.paused : a.paused.filter((x) => x !== m.user_id) })} />
                          <span className="min-w-0"><span className="block truncate text-sm font-medium">{m.name}</span><span className="block text-xs text-muted-foreground">{m.role} · {formatNumber(m.open_chats)} open chat{m.open_chats === 1 ? '' : 's'}</span></span>
                        </label>
                        {on && <Button size="sm" variant={paused ? 'secondary' : 'ghost'} aria-pressed={paused} onClick={() => set({ paused: paused ? a.paused.filter((x) => x !== m.user_id) : [...a.paused, m.user_id] })}>{paused ? 'Paused' : 'Pause'}</Button>}
                      </li>
                    )
                  })}
                </ul>
              )}
            </Panel>
            <Panel title="Chats nobody has" hint="Open chats with no team member on them.">
              <div className="flex flex-wrap items-center gap-3">
                <p className="min-w-0 flex-1 text-sm"><b className="font-mono text-base font-medium tabular-nums">{formatNumber(d.unassigned.open)}</b> open, {formatNumber(d.unassigned.waiting)} waiting for a reply.</p>
                <Button size="sm" variant="outline" disabled={d.assignment.mode === 'OFF' || changed || now.isPending || d.unassigned.open === 0} onClick={() => now.mutate()}>{now.isPending && <Spinner />} Share them out now</Button>
              </div>
              {changed && <p className="mt-2 text-xs text-muted-foreground">Save the rule first.</p>}
              <p className="mt-2 text-xs text-muted-foreground">A manager can always give a chat to someone by hand in Unified Inbox; that is written down too (Team Overview → Latest hand-outs).</p>
            </Panel>
          </div>
        </div>
      )}
    </div>
  )
}
