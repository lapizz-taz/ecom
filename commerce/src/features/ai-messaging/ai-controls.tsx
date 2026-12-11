import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { PLATFORM } from '@/features/inbox/ui'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { aiAccess, aiResumeSave, aiSettingsSave, aiSettingsView, type AiSettingsView, RESUME_CHOICES } from '@/services/ai-assistant'
import { commentSettings, commentSettingsSave, type CommentSettingsView } from '@/services/comment-replies'

/** Fullfilio's AI for this business: on or off, in plain switches. Each one is saved the moment it is pressed. */
export const AI_NAME = 'Fullfilio AI'

/** What the AI is doing now, in a few words (the line beside the panel's title). */
export function aiStatus(v: AiSettingsView, comments: CommentSettingsView | null): { on: boolean; text: string } {
  const live = v.channels.filter((c) => c.on && c.live).length
  const chats = v.settings.enabled && live > 0
  const replies = !!comments && (comments.settings.public.on || comments.settings.private.on)
  if (!v.platform.ready) return { on: false, text: 'Not available yet' }
  if (chats && replies) return { on: true, text: `Answering chats on ${live} channel${live === 1 ? '' : 's'}, and comments` }
  if (chats) return { on: true, text: `Answering chats on ${live} channel${live === 1 ? '' : 's'}` }
  if (v.settings.enabled) return { on: false, text: 'On, but no channel is chosen' }
  if (replies) return { on: true, text: 'Answering comments only' }
  return { on: false, text: 'Off: your team answers everything' }
}

function Row({ label, hint, children, indent }: { label: string; hint?: string; children: React.ReactNode; indent?: boolean }) {
  return (
    <div className={cn('flex min-h-11 items-center justify-between gap-4 py-2', indent && 'pl-4')}>
      <span className="min-w-0">
        <span className="block text-sm">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <span className="shrink-0">{children}</span>
    </div>
  )
}

export function AiControls() {
  const qc = useQueryClient()
  const view = useQuery({ queryKey: ['ai-settings'], queryFn: aiSettingsView })
  const comments = useQuery({ queryKey: ['comment-settings'], queryFn: commentSettings, retry: false })
  const access = useQuery({ queryKey: ['ai-access'], queryFn: aiAccess })
  const v = view.data
  const c = comments.data ?? null

  const saveAi = useMutation({
    mutationFn: (patch: Parameters<typeof aiSettingsSave>[0]) => aiSettingsSave(patch),
    onSuccess: (next) => { qc.setQueryData(['ai-settings'], next); void qc.invalidateQueries({ queryKey: ['ai-inbox-counts'] }); toast.success('Saved') },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const saveResume = useMutation({
    mutationFn: (minutes: number) => aiResumeSave(minutes || null),
    onSuccess: (next) => { qc.setQueryData(['ai-settings'], next); toast.success('Saved') },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const saveComments = useMutation({
    mutationFn: (patch: Parameters<typeof commentSettingsSave>[0]) => commentSettingsSave(patch),
    onSuccess: (next) => { qc.setQueryData(['comment-settings'], next); toast.success('Saved') },
    onError: (e) => toast.error(toUserMessage(e)),
  })

  if (!v) return null
  const allowed = access.data?.allowed !== false
  const manage = v.can_manage && allowed
  const busy = saveAi.isPending || saveResume.isPending || saveComments.isPending
  const status = aiStatus(v, c)
  const hasResume = 'resume_after_minutes' in v.settings
  const setChannel = (id: string, on: boolean) =>
    saveAi.mutate({ channel_ids: on ? [...new Set([...v.settings.channel_ids, id])] : v.settings.channel_ids.filter((x) => x !== id) })

  return (
    <section className="rounded-xl border p-4 sm:p-5" data-testid="ai-controls" aria-label={`${AI_NAME}: on and off`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-sm font-medium">{AI_NAME}</h2>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="ai-status">
          <span className={cn('size-1.5 rounded-full', status.on ? 'bg-emerald-500' : 'bg-muted-foreground/50')} aria-hidden />
          {allowed ? status.text : 'Switched off for your business by Fullfilio'}
        </p>
        <Link to="/admin/ai/trainer?tab=settings" className="ml-auto text-xs text-primary hover:underline">All settings</Link>
      </div>
      {!allowed && (
        <p className="mt-3 rounded-md bg-muted/60 px-3 py-2 text-sm">
          AI Messaging is not part of your plan right now, so the AI answers no chats. Your team's inbox works as before. Contact Fullfilio to switch it on.
        </p>
      )}
      {allowed && !v.platform.ready && (
        <p className="mt-3 rounded-md bg-muted/60 px-3 py-2 text-sm">The AI is not available yet: Fullfilio has not switched it on for stores.</p>
      )}
      <div className="mt-2 grid gap-x-10 lg:grid-cols-2">
        <div>
          <h3 className="mt-2 border-b pb-1.5 text-xs text-muted-foreground">Chats</h3>
          <div className="divide-y">
            <Row label="Answer customers in chats" hint="Messenger, Instagram, WhatsApp and the website chat, on the channels below.">
              <Switch aria-label="Answer customers in chats" checked={v.settings.enabled} disabled={!manage || busy} onCheckedChange={(enabled) => saveAi.mutate({ enabled })} />
            </Row>
            {v.channels.map((ch) => (
              <Row key={ch.id} indent label={`${PLATFORM[ch.platform]?.label ?? ch.platform}: ${ch.name}`}
                hint={ch.status === 'DISCONNECTED' ? 'Not connected: connect it again under Messaging → Channels' : !v.settings.enabled ? 'Waits for the switch above' : undefined}>
                <Switch aria-label={`Answer on ${ch.name}`} checked={ch.on} disabled={!manage || busy || ch.status === 'DISCONNECTED'} onCheckedChange={(on) => setChannel(ch.id, on)} />
              </Row>
            ))}
            {v.channels.length === 0 && (
              <p className="py-2 pl-4 text-xs text-muted-foreground">No channel is connected yet. <Link to="/admin/inbox/channels" className="text-primary hover:underline">Connect a Page</Link></p>
            )}
            {hasResume && (
              <Row label="When your team has not answered" hint="A chat the AI passed to your team goes back to the AI after this long, and it answers the customer again.">
                <Select value={String(v.settings.resume_after_minutes ?? 0)} onValueChange={(x) => saveResume.mutate(Number(x))} disabled={!manage || busy}>
                  <SelectTrigger className="h-8 w-[13.5rem] text-sm" aria-label="When your team has not answered"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {RESUME_CHOICES.map(([m, label]) => <SelectItem key={m} value={String(m)}>{label}</SelectItem>)}
                    {!RESUME_CHOICES.some(([m]) => m === (v.settings.resume_after_minutes ?? 0)) && (
                      <SelectItem value={String(v.settings.resume_after_minutes)}>After {v.settings.resume_after_minutes} minutes</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </Row>
            )}
          </div>
        </div>
        <div>
          <h3 className="mt-2 border-b pb-1.5 text-xs text-muted-foreground">Comments on Facebook and Instagram</h3>
          {!c ? (
            <p className="py-3 text-xs text-muted-foreground">{comments.isLoading ? 'Loading…' : 'Comment replies are not set up for this business yet.'}</p>
          ) : (
            <div className="divide-y">
              <Row label="Reply under comments" hint="A public answer under the customer's comment.">
                <Switch aria-label="Reply under comments" checked={c.settings.public.on} disabled={!c.can_manage || !allowed || busy}
                  onCheckedChange={(on) => saveComments.mutate({ public: { ...c.settings.public, on } })} />
              </Row>
              <Row label="Send the answer to their inbox" hint="One private message for each comment.">
                <Switch aria-label="Send the answer to their inbox" checked={c.settings.private.on} disabled={!c.can_manage || !allowed || busy}
                  onCheckedChange={(on) => saveComments.mutate({ private: { ...c.settings.private, on } })} />
              </Row>
              <Row label="Remove bad comments" hint="Bad words, and the links, numbers or words you chose, are deleted or hidden.">
                <Switch aria-label="Remove bad comments" checked={c.settings.removal.on} disabled={!c.can_manage || busy}
                  onCheckedChange={(on) => saveComments.mutate({ removal: { on } })} />
              </Row>
              <p className="py-2 text-xs text-muted-foreground"><Link to="/admin/ai/comment-reply" className="text-primary hover:underline">Comment Reply</Link> has the wording, the price choice and each post's own settings.</p>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
