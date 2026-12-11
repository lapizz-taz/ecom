import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Filter, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Field } from '@/components/common/field'
import { FormDialog } from '@/components/common/form-dialog'
import { EmptyState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PageHead, Waiting } from '@/features/ai-messaging/parts'
import { useDebounce } from '@/hooks/use-debounce'
import { toUserMessage } from '@/lib/errors'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { aiSegmentDelete, aiSegmentPreview, aiSegments, aiSegmentSave, LEAD_STATUS, type LeadStatus, type Segment, type SegmentFilter, segmentText } from '@/services/ai-messaging'
import type { InboxPlatform } from '@/services/inbox'
import { brandIn, BrandName } from '@/components/brand/brand-logo'

const PLATFORMS: Array<[InboxPlatform, string]> = [['FACEBOOK', 'Messenger'], ['INSTAGRAM', 'Instagram'], ['WHATSAPP', 'WhatsApp'], ['WEB', 'Website chat']]
const LEADS = Object.keys(LEAD_STATUS) as LeadStatus[]

/** A row of choices where several can be on. */
function Chips<T extends string>({ options, value, onChange }: { options: Array<[T, string]>; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(([k, label]) => {
        const on = value.includes(k)
        return (
          <button key={k} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}
            className={cn('rounded-[6px] border px-2.5 py-1 text-sm', on ? 'border-transparent bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:text-foreground')}>
            <BrandName brand={brandIn(label)}>{label}</BrandName>
          </button>
        )
      })}
    </div>
  )
}

function SegmentDialog({ open, segment, labels, onClose }: { open: boolean; segment: Segment | null; labels: string[]; onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [f, setF] = useState<SegmentFilter>({})
  useEffect(() => {
    if (open) { setName(segment?.name ?? ''); setF(segment?.filter ?? {}) }
  }, [open, segment])
  const slow = useDebounce(f, 400)
  const empty = Object.values(f).every((v) => v === undefined || v === false || (Array.isArray(v) && !v.length))
  const size = useQuery({ queryKey: ['ai-segment-preview', slow], queryFn: () => aiSegmentPreview(slow), enabled: open && !empty })
  const save = useMutation({
    mutationFn: () => aiSegmentSave({ id: segment?.id, name, filter: f }),
    onSuccess: () => { toast.success('Segment saved'); void qc.invalidateQueries({ queryKey: ['ai-segments'] }); void qc.invalidateQueries({ queryKey: ['ai-contacts'] }); onClose() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const set = (patch: Partial<SegmentFilter>) => setF((old) => ({ ...old, ...patch }))
  const days = (v: string) => (v === '' ? undefined : Number(v))
  return (
    <FormDialog open={open} onOpenChange={(o) => !o && onClose()} title={segment ? 'Change segment' : 'New segment'} wide
      description="A segment is a saved choice of contacts. It is counted fresh each time, so new contacts that fit join it."
      submitLabel="Save segment" onSubmit={() => save.mutate()} busy={save.isPending} disabled={!name.trim() || empty}>
      <Field label="Name" required><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Buyers on Messenger" /></Field>
      <Field label="Channel"><Chips options={PLATFORMS} value={f.platforms ?? []} onChange={(v) => set({ platforms: v.length ? v : undefined })} /></Field>
      {labels.length > 0 && <Field label="Has any of these labels"><Chips options={labels.map((l) => [l, l] as [string, string])} value={f.labels ?? []} onChange={(v) => set({ labels: v.length ? v : undefined })} /></Field>}
      <Field label="Lead status"><Chips options={LEADS.map((l) => [l, LEAD_STATUS[l].label] as [LeadStatus, string])} value={f.lead ?? []} onChange={(v) => set({ lead: v.length ? v : undefined })} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Order made in the chat">
          <Select value={f.has_order ?? 'ANY'} onValueChange={(v) => set({ has_order: v === 'ANY' ? undefined : (v as 'YES' | 'NO') })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="ANY">Either</SelectItem><SelectItem value="YES">Has an order</SelectItem><SelectItem value="NO">No order yet</SelectItem></SelectContent>
          </Select>
        </Field>
        <Field label="Last wrote">
          <Select value={f.active_days ? `A${f.active_days}` : f.inactive_days ? `I${f.inactive_days}` : 'ANY'}
            onValueChange={(v) => set({ active_days: v.startsWith('A') && v !== 'ANY' ? days(v.slice(1)) : undefined, inactive_days: v.startsWith('I') ? days(v.slice(1)) : undefined })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ANY">Any time</SelectItem>
              <SelectItem value="A1">In the last day</SelectItem><SelectItem value="A7">In the last 7 days</SelectItem><SelectItem value="A30">In the last 30 days</SelectItem>
              <SelectItem value="I7">Not for 7 days or more</SelectItem><SelectItem value="I30">Not for 30 days or more</SelectItem><SelectItem value="I90">Not for 90 days or more</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Chips options={[['phone', 'Gave a mobile number'], ['ads', 'Came from an ad']]} value={[...(f.has_phone ? ['phone'] : []), ...(f.from_ads ? ['ads'] : [])]}
          onChange={(v) => set({ has_phone: v.includes('phone') || undefined, from_ads: v.includes('ads') || undefined })} />
      </div>
      <p className="rounded-lg border px-3 py-2 text-sm" data-testid="segment-size">
        {empty ? 'Choose at least one thing the contacts have in common.' : size.data
          ? <><b className="font-mono font-medium tabular-nums">{formatNumber(size.data.contacts)}</b> contacts now · {formatNumber(size.data.reachable)} can get a broadcast now · {formatNumber(size.data.opted_out)} opted out</>
          : 'Counting…'}
      </p>
    </FormDialog>
  )
}

/** AI Messaging → Segments: saved choices of contacts, for the contact list and for broadcasts. */
export default function AiSegmentsPage() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['ai-segments'], queryFn: aiSegments })
  const [editing, setEditing] = useState<Segment | null>(null)
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState<Segment | null>(null)
  const d = q.data
  return (
    <div className="space-y-4">
      <PageHead icon={<Filter />} title="Segments" description="Group your contacts by what they have in common, then look at them or send them a broadcast.">
        {d?.can_manage && <Button size="sm" disabled={d.segments.length >= d.max} onClick={() => { setEditing(null); setOpen(true) }}><Plus /> New segment</Button>}
      </PageHead>
      {!d ? <Waiting loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} icon={<Filter />} sql="SQL 15" /> : d.segments.length === 0 ? (
        <EmptyState icon={<Filter />} title="No segments yet" description={`You have ${formatNumber(d.all.contacts)} contacts. A segment picks some of them, for example everyone on Messenger who has no order yet.`} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="segments">
          {d.segments.map((s) => (
            <li key={s.id} className="grid content-start gap-3 rounded-xl border p-4">
              <div className="min-w-0">
                <h2 className="truncate font-medium">{s.name}</h2>
                <p className="text-sm text-muted-foreground first-letter:uppercase">{segmentText(s.filter)}</p>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-sm">
                {([['Contacts', s.size.contacts], ['Reachable now', s.size.reachable], ['Opted out', s.size.opted_out]] as Array<[string, number]>).map(([k, n]) => (
                  <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-mono text-base tabular-nums">{formatNumber(n)}</dd></div>
                ))}
              </dl>
              <div className="flex flex-wrap gap-1.5">
                <Button asChild size="sm" variant="outline"><Link to={`/admin/ai/contacts?segment=${s.id}`}>See contacts</Link></Button>
                {d.can_manage && <Button asChild size="sm" variant="outline"><Link to={`/admin/ai/broadcast?segment=${s.id}`}>Broadcast</Link></Button>}
                {d.can_manage && <Button size="sm" variant="ghost" onClick={() => { setEditing(s); setOpen(true) }}>Change</Button>}
                {d.can_manage && <Button size="sm" variant="ghost" onClick={() => setRemoving(s)}>Delete</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <SegmentDialog open={open} segment={editing} labels={d?.labels ?? []} onClose={() => setOpen(false)} />
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Delete "${removing?.name ?? ''}"?`} destructive confirmLabel="Delete segment"
        description="The contacts stay. Broadcasts already sent to it stay as a record."
        onConfirm={async () => {
          try { await aiSegmentDelete(removing!.id); toast.success('Segment deleted'); await qc.invalidateQueries({ queryKey: ['ai-segments'] }) } catch (e) { toast.error(toUserMessage(e)) }
          setRemoving(null)
        }} />
    </div>
  )
}
