import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { PLATFORM } from '@/features/inbox/ui'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { aiAccess, type AiChannelHold, aiChannelHoldClear, aiChannelHolds, type AiProductSend, aiProductsSave, aiResumeSave, aiSettingsSave, aiSettingsView, type AiSettingsView, RESUME_CHOICES } from '@/services/ai-assistant'
import { showOf } from '@/features/inbox/show-products'
import { commentSettings, commentSettingsSave, type CommentSettingsView } from '@/services/comment-replies'
import { BrandLogo, BrandLogoFor, brandOf } from '@/components/brand/brand-logo'

/** Fullfilio's AI for this business: on or off, in plain switches. Each one is saved the moment it is pressed. */
export const AI_NAME = 'Fullfilio AI'

/** The two switches at the top of AI Controls, each with what it is doing now. */
export function topSwitches(v: AiSettingsView, comments: CommentSettingsView | null): {
  chats: { on: boolean; working: boolean; text: string }
  comments: { on: boolean; working: boolean; text: string; available: boolean }
} {
  const live = v.channels.filter((c) => c.on && c.live).length
  const chats = !v.settings.enabled ? { on: false, working: false, text: 'Off: your team answers every chat' }
    : !v.platform.ready ? { on: true, working: false, text: 'On, but the AI is not available yet' }
      : live > 0 ? { on: true, working: true, text: `On: answering chats on ${live} channel${live === 1 ? '' : 's'}` }
        : { on: true, working: false, text: 'On, but no channel is chosen below' }
  if (!comments) return { chats, comments: { on: false, working: false, text: 'Not set up for this business yet', available: false } }
  const pub = comments.settings.public.on
  const priv = comments.settings.private.on
  const text = pub && priv ? 'On: replies under the comment and in their inbox' : pub ? 'On: replies under the comment' : priv ? 'On: replies in their inbox'
    : 'Off: your team answers comments'
  return { chats, comments: { on: pub || priv, working: pub || priv, text, available: true } }
}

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

/**
 * One setting: its name (with a brand logo when it is a channel) and a short hint on the left, the control on the right.
 * `stack`: a wide control (a dropdown) goes under the text on a phone, so the text keeps the whole width.
 */
function Row({ label, icon, hint, children, stack }: { label: string; icon?: React.ReactNode; hint?: string; children: React.ReactNode; stack?: boolean }) {
  return (
    <div className={cn('flex min-h-12 gap-x-4 gap-y-2 py-2.5', stack ? 'flex-col sm:flex-row sm:items-center sm:justify-between' : 'items-center justify-between')}>
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-2 text-sm">{icon}<span className="truncate">{label}</span></span>
        {hint && <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{hint}</span>}
      </span>
      <span className={cn('shrink-0', stack && 'sm:w-auto')}>{children}</span>
    </div>
  )
}

/** One of the two switches at the top: its name, what it is doing now, and the switch. */
function TopSwitch({ id, label, about, state, checked, disabled, onChange }: {
  id: string; label: string; about: string; state: { working: boolean; on: boolean; text: string }; checked: boolean; disabled: boolean; onChange: (on: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-md border p-4" data-testid={id}>
      <div className="min-w-0">
        <p className="text-base font-medium">{label}</p>
        <p className="mt-1 flex items-start gap-1.5 text-sm" data-testid={`${id}-status`}>
          <span className={cn('mt-[7px] size-1.5 shrink-0 rounded-full', state.working ? 'bg-emerald-500' : state.on ? 'bg-amber-500' : 'bg-muted-foreground/50')} aria-hidden />
          <span className={state.working ? '' : 'text-muted-foreground'}>{state.text}</span>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{about}</p>
      </div>
      <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} className="mt-0.5 shrink-0" />
    </div>
  )
}

/** A date and time in Bangladesh, "14 Dec, 8:40 pm". */
const dhakaTime = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso))

/**
 * A Page Meta held in the last 3 days: what happened, how long safe sending lasts, and (managers) a way to turn it off by
 * hand (the owner, 14 Dec 2026). Turned off, the Page sends as chosen again until Meta's next hold turns it back on.
 */
/**
 * After a hold, a store that sends products one by one (or Smart) is offered Carousel: the fewest messages (up to 10
 * products in one), so the Page is less likely to be paused again (the owner, 14 Dec 2026). Null when it already is.
 */
export function carouselTip(send: AiProductSend): string | null {
  if (send === 'ONE_BY_ONE') return 'You send products one by one: about 2 messages per product, so 10 products are about 20 messages. Carousel sends up to 10 in one message.'
  if (send === 'SMART') return 'You send products Smart: the first 3 one by one, then a carousel (about 7 messages). Carousel sends up to 10 in one message.'
  return null
}

function HoldNotice({ hold: h, manage, send, onCarousel, switching }: {
  hold: AiChannelHold; manage: boolean; send: AiProductSend; onCarousel: () => void; switching: boolean
}) {
  const qc = useQueryClient()
  const [asking, setAsking] = useState(false)
  const clear = useMutation({
    mutationFn: () => aiChannelHoldClear(h.id),
    onSuccess: (rows) => { qc.setQueryData(['ai-channel-holds'], rows); toast.success(`Safe sending is off for ${h.name}`) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm" data-testid="ai-hold" role="status">
      <p className="flex items-center gap-1.5 font-medium">
        <BrandLogoFor value={PLATFORM[h.platform]?.label ?? h.platform} size={16} />
        {h.held_now ? `Meta has paused messages from ${h.name} right now` : `Meta paused messages from ${h.name} on ${dhakaTime(h.last_hold_at)}`}
      </p>
      <p className="text-xs text-muted-foreground">
        {h.held_now ? 'Nothing is sent there for about 20 minutes; Fullfilio AI tries again by itself. ' : ''}
        Safe sending is on for this Page until {dhakaTime(h.limit_until)}: at most 15 messages to one customer in 15 minutes, and products that do not fit go in one carousel with their photos. Other Pages send normally. Check Page Quality in Meta Business Suite.
      </p>
      {carouselTip(send) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" data-testid="ai-hold-carousel">
          <span className="min-w-0 flex-1">{carouselTip(send)}</span>
          {manage && (
            <button type="button" className="rounded-md bg-primary px-2.5 py-1 font-medium text-primary-foreground disabled:opacity-60" disabled={switching}
              onClick={onCarousel} data-testid="ai-hold-carousel-yes">
              {switching ? 'Switching…' : 'Switch to Carousel'}
            </button>
          )}
        </div>
      )}
      {manage && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          {!asking ? (
            <button type="button" className="rounded-md border bg-background px-2.5 py-1 font-medium hover:bg-muted" onClick={() => setAsking(true)} data-testid="ai-hold-off">
              Turn off safe sending
            </button>
          ) : (
            <>
              <span>Send as you chose on {h.name} again? If Meta pauses it again, safe sending comes back by itself.</span>
              <button type="button" className="rounded-md bg-primary px-2.5 py-1 font-medium text-primary-foreground disabled:opacity-60" disabled={clear.isPending}
                onClick={() => clear.mutate()} data-testid="ai-hold-off-yes">
                {clear.isPending ? 'Turning off…' : 'Turn off'}
              </button>
              <button type="button" className="rounded-md px-2 py-1 hover:bg-muted" onClick={() => setAsking(false)}>Cancel</button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function AiControls() {
  const qc = useQueryClient()
  const view = useQuery({ queryKey: ['ai-settings'], queryFn: aiSettingsView })
  const comments = useQuery({ queryKey: ['comment-settings'], queryFn: commentSettings, retry: false })
  const access = useQuery({ queryKey: ['ai-access'], queryFn: aiAccess })
  const holds = useQuery({ queryKey: ['ai-channel-holds'], queryFn: aiChannelHolds, refetchInterval: 60_000 })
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
  // The hold notice's "Switch to Carousel": the same save as Showing products, with every other choice kept.
  const saveCarousel = useMutation({
    mutationFn: () => aiProductsSave({ ...showOf(view.data?.settings.products), send: 'CAROUSEL_LIMIT' }),
    onSuccess: (next) => { qc.setQueryData(['ai-settings'], next); toast.success('Products go in a carousel now') },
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
  const top = topSwitches(v, c)
  const hasResume = 'resume_after_minutes' in v.settings
  const setChannel = (id: string, on: boolean) =>
    saveAi.mutate({ channel_ids: on ? [...new Set([...v.settings.channel_ids, id])] : v.settings.channel_ids.filter((x) => x !== id) })
  // Turned on with no channel chosen: every connected channel is chosen, so one switch is enough to start.
  const setChats = (enabled: boolean) => {
    const connected = v.channels.filter((ch) => ch.status !== 'DISCONNECTED').map((ch) => ch.id)
    const none = !v.channels.some((ch) => ch.on && ch.status !== 'DISCONNECTED')
    saveAi.mutate(enabled && none && connected.length ? { enabled, channel_ids: connected } : { enabled })
  }
  // One switch for both kinds of comment reply (which of the two goes is under Advanced settings).
  const setComments = (on: boolean) => c && saveComments.mutate({ public: { ...c.settings.public, on }, private: { ...c.settings.private, on } })

  return (
    <section className="space-y-4" data-testid="ai-controls" aria-label={`${AI_NAME}: on and off`}>
      {!allowed && (
        <p className="rounded-md bg-muted/60 px-3 py-2 text-sm" data-testid="ai-status">
          Switched off for your business by Fullfilio. AI Messaging is not part of your plan right now, so the AI answers no chats. Your team's inbox works as before. Contact Fullfilio to switch it on.
        </p>
      )}
      {allowed && !v.platform.ready && (
        <p className="rounded-md bg-muted/60 px-3 py-2 text-sm">The AI is not available yet: Fullfilio has not switched it on for stores.</p>
      )}
      {(holds.data ?? []).map((h) => (
        <HoldNotice key={h.id} hold={h} manage={manage} send={showOf(v.settings.products).send}
          onCarousel={() => saveCarousel.mutate()} switching={saveCarousel.isPending} />
      ))}
      <div className="grid gap-3 md:grid-cols-2">
        <TopSwitch id="ai-replies" label="AI replies" about="Fullfilio AI answers customers in Messenger, Instagram, WhatsApp and the website chat."
          state={top.chats} checked={v.settings.enabled} disabled={!manage || busy} onChange={setChats} />
        <TopSwitch id="ai-comment-replies" label="AI comment replies" about="Fullfilio AI answers comments on your Facebook and Instagram posts."
          state={top.comments} checked={top.comments.on} disabled={!c || !c.can_manage || !allowed || busy} onChange={setComments} />
      </div>

      <div className="rounded-md border p-4 sm:p-5" data-testid="ai-advanced">
        <h2 className="text-sm font-medium">Advanced settings</h2>
        <p className="text-xs text-muted-foreground">Each change is saved when you press it.</p>
        <div className="mt-2 grid gap-x-10 lg:grid-cols-2">
          <div>
            <h3 className="mt-2 border-b pb-1.5 text-xs text-muted-foreground">Chats</h3>
            <div className="divide-y">
              {v.channels.map((ch) => (
                <Row key={ch.id}
                  // The channel's own logo before its name; one with no logo (the website chat) says what it is in words.
                  label={brandOf(PLATFORM[ch.platform]?.label) ? ch.name : `${PLATFORM[ch.platform]?.label ?? ch.platform}: ${ch.name}`}
                  icon={<BrandLogoFor value={PLATFORM[ch.platform]?.label ?? ch.platform} size={18} decorative={false} />}
                  hint={ch.status === 'DISCONNECTED' ? 'Not connected. Connect it again in Messaging → Channels' : !v.settings.enabled ? 'Starts when AI replies is on' : undefined}>
                  <Switch aria-label={`Answer on ${PLATFORM[ch.platform]?.label ?? ch.platform}: ${ch.name}`} checked={ch.on} disabled={!manage || busy || ch.status === 'DISCONNECTED'} onCheckedChange={(on) => setChannel(ch.id, on)} />
                </Row>
              ))}
              {v.channels.length === 0 && (
                <p className="py-2 text-xs text-muted-foreground">No channel is connected yet. <Link to="/admin/inbox/channels" className="text-primary hover:underline">Connect a Page</Link></p>
              )}
              {hasResume && (
                <Row stack label="If your team does not answer" hint="A chat the AI handed to your team comes back to the AI after this long.">
                  <Select value={String(v.settings.resume_after_minutes ?? 0)} onValueChange={(x) => saveResume.mutate(Number(x))} disabled={!manage || busy}>
                    <SelectTrigger className="h-9 w-full text-sm sm:h-8 sm:w-[12rem]" aria-label="When your team has not answered"><SelectValue /></SelectTrigger>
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
            <h3 className="mt-2 flex items-center gap-1.5 border-b pb-1.5 text-xs text-muted-foreground"><BrandLogo brand="facebook" size={14} decorative /><BrandLogo brand="instagram" size={14} decorative />Comments</h3>
            {!c ? (
              <p className="py-3 text-xs text-muted-foreground">{comments.isLoading ? 'Loading…' : 'Comment replies are not set up for this business yet.'}</p>
            ) : (
              <div className="divide-y">
                <Row label="Reply under comments" hint="A public reply on the post.">
                  <Switch aria-label="Reply under comments" checked={c.settings.public.on} disabled={!c.can_manage || !allowed || busy}
                    onCheckedChange={(on) => saveComments.mutate({ public: { ...c.settings.public, on } })} />
                </Row>
                <Row label="Send the answer to their inbox" hint="One private message per comment.">
                  <Switch aria-label="Send the answer to their inbox" checked={c.settings.private.on} disabled={!c.can_manage || !allowed || busy}
                    onCheckedChange={(on) => saveComments.mutate({ private: { ...c.settings.private, on } })} />
                </Row>
                <Row label="Remove bad comments" hint="Bad words, links and numbers are hidden or deleted.">
                  <Switch aria-label="Remove bad comments" checked={c.settings.removal.on} disabled={!c.can_manage || busy}
                    onCheckedChange={(on) => saveComments.mutate({ removal: { on } })} />
                </Row>
                <p className="py-2.5 text-xs text-muted-foreground">Wording, price and each post's settings: <Link to="/admin/ai/comment-reply" className="text-primary hover:underline">Comment Reply</Link></p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
