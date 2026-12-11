import { useMutation, useQuery } from '@tanstack/react-query'
import { ImageOff, Search, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { badWordCounts } from '../../../supabase/functions/_shared/inbox/badwords.ts'
import { PRICE_WAYS, type PriceWay, priceWay, withPriceWay } from '../../../supabase/functions/_shared/inbox/comment-price.ts'
import { EmptyState, Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { toUserMessage } from '@/lib/errors'
import { formatMoney } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  type CommentCheckRow, commentCheck, type CommentSettings, type CommentSettingsView, commentSettingsSave, type PostProduct, type PostRow,
  postSettingsSave, productSearch, type RemovalAction, type ReplySettings,
} from '@/services/comment-replies'
import { PlatformIcon } from './ui'

export const ACTION_LABEL: Record<RemovalAction, string> = { DELETE: 'Delete', HIDE: 'Hide', OFF: 'Off' }

/** The built-in list's size by language, for the settings (the list itself runs in the inbox function). */
export const BAD_WORDS = badWordCounts()

export function PostThumb({ src, className }: { src: string | null; className?: string }) {
  return src
    ? <img src={src} alt="" className={cn('shrink-0 rounded-md bg-muted object-cover', className)} loading="lazy" referrerPolicy="no-referrer" />
    : <span className={cn('flex shrink-0 items-center justify-center rounded-md border bg-muted/50 text-muted-foreground', className)}><ImageOff className="size-4" /></span>
}

/** A short choice as a row of buttons (Delete / Hide / Off). */
export function Choice<T extends string>({ value, options, onChange, disabled, label }: {
  value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; disabled?: boolean; label: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={disabled} onClick={() => onChange(o.value)}
          className={cn('rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50',
            value === o.value && 'bg-background text-foreground shadow-xs')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

const REMOVE_OPTIONS: Array<{ value: RemovalAction; label: string }> = [{ value: 'DELETE', label: 'Delete' }, { value: 'HIDE', label: 'Hide' }, { value: 'OFF', label: 'Off' }]

/** Words typed one by one (Enter or a comma adds one), shown as chips. */
export function WordInput({ words, onChange, placeholder, disabled, label }: { words: string[]; onChange: (w: string[]) => void; placeholder: string; disabled?: boolean; label: string }) {
  const [text, setText] = useState('')
  const add = (raw: string) => {
    const next = raw.split(',').map((w) => w.trim().toLowerCase()).filter((w) => w && w.length <= 60)
    if (next.length) onChange([...new Set([...words, ...next])].slice(0, 100))
    setText('')
  }
  return (
    <div className="space-y-2">
      <Input aria-label={label} value={text} disabled={disabled} placeholder={placeholder} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ',') && text.trim()) { e.preventDefault(); add(text) } }} onBlur={() => text.trim() && add(text)} />
      {!!words.length && (
        <div className="flex flex-wrap gap-1">
          {words.map((w) => (
            <span key={w} className="inline-flex items-center gap-1 rounded-[5px] bg-muted px-1.5 py-0.5 text-xs">
              {w}
              {!disabled && <button type="button" aria-label={`Remove ${w}`} className="text-muted-foreground hover:text-foreground" onClick={() => onChange(words.filter((x) => x !== w))}><X className="size-3" /></button>}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function Section({ title, hint, children, right }: { title: string; hint?: ReactNode; children?: ReactNode; right?: ReactNode }) {
  return (
    <section className="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-sm font-medium">{title}</h3>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  )
}

/** A public or private reply: on or off, written by the AI or the shop's own text. */
export function ReplyFields({ kind, value, onChange, ai, disabled, idPrefix }: {
  kind: 'public' | 'private'; value: ReplySettings; onChange: (v: ReplySettings) => void; ai: boolean; disabled?: boolean; idPrefix: string
}) {
  const pub = kind === 'public'
  return (
    <Section
      title={pub ? 'Public replies' : 'Private replies'}
      hint={pub ? 'A reply under each comment, seen by everyone.' : 'A message to the person who commented. Meta allows one per comment, within 7 days; their answer starts a chat in Messages.'}
      right={<Switch checked={value.on} disabled={disabled} aria-label={pub ? 'Public replies' : 'Private replies'} onCheckedChange={(on) => onChange({ ...value, on })} />}>
      {value.on && (
        <div className="space-y-3">
          <RadioGroup value={value.mode} onValueChange={(m) => onChange({ ...value, mode: m as ReplySettings['mode'] })} disabled={disabled} className="gap-2 sm:grid-cols-2">
            <Label htmlFor={`${idPrefix}-ai`} className="flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 font-normal has-[:checked]:border-primary">
              <RadioGroupItem id={`${idPrefix}-ai`} value="AI" className="mt-0.5" />
              <span className="space-y-0.5"><span className="block text-sm">The AI writes it</span>
                <span className="block text-xs text-muted-foreground">From the post, its products and your shop's facts, in the customer's language.</span></span>
            </Label>
            <Label htmlFor={`${idPrefix}-text`} className="flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 font-normal has-[:checked]:border-primary">
              <RadioGroupItem id={`${idPrefix}-text`} value="TEXT" className="mt-0.5" />
              <span className="space-y-0.5"><span className="block text-sm">My own text</span>
                <span className="block text-xs text-muted-foreground">The same words every time.</span></span>
            </Label>
          </RadioGroup>
          {value.mode === 'AI' && !ai && (
            <p className="text-xs text-amber-700 dark:text-amber-400">The AI model is not connected yet (Super Admin). Until it is, your text below goes instead, if you write one.</p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-words`} className="text-xs">{value.mode === 'TEXT' ? 'Your reply' : 'If the AI cannot answer, send this (optional)'}</Label>
            <Textarea id={`${idPrefix}-words`} rows={2} maxLength={1000} disabled={disabled} value={value.text}
              placeholder={pub ? 'Thanks {name}! We sent the details to your inbox.' : 'Hi {name}! Thanks for your comment. Here are the details…'}
              onChange={(e) => onChange({ ...value, text: e.target.value })} />
            <p className="text-xs text-muted-foreground">{'{name}'} is the person's first name.</p>
          </div>
          {pub && value.mode === 'AI' && (
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>May say the price in public<span className="block text-xs text-muted-foreground">Off: the price goes in the private message only, and the reply says to check the inbox.</span></span>
              <Switch checked={!!value.say_price} disabled={disabled} onCheckedChange={(say) => onChange({ ...value, say_price: say })} />
            </label>
          )}
        </div>
      )}
    </Section>
  )
}

/**
 * Where a customer who asks the price gets it: in their inbox, under the comment, or both. One choice that sets the
 * public and private replies below it (they stay there for the details).
 */
export function PriceWayField({ pub, priv, onChange, disabled, idPrefix }: {
  pub: ReplySettings; priv: ReplySettings; onChange: (v: { public: ReplySettings; private: ReplySettings }) => void; disabled?: boolean; idPrefix: string
}) {
  const way = priceWay(pub, priv)
  return (
    <Section title="When a customer asks the price"
      hint="“Price?”, “pp”, “inbox”, “DM me”: the AI reads what each comment asks, in any words, and the price goes where you choose.">
      <RadioGroup value={way ?? ''} onValueChange={(v) => onChange(withPriceWay(pub, priv, v as PriceWay))} disabled={disabled} aria-label="Where the price goes" className="gap-2 sm:grid-cols-3">
        {PRICE_WAYS.map((w) => (
          <Label key={w.value} htmlFor={`${idPrefix}-${w.value}`} className="flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 font-normal has-[:checked]:border-primary">
            <RadioGroupItem id={`${idPrefix}-${w.value}`} value={w.value} className="mt-0.5" />
            <span className="space-y-0.5"><span className="block text-sm">{w.title}</span>
              <span className="block text-xs text-muted-foreground">{w.hint}</span></span>
          </Label>
        ))}
      </RadioGroup>
      {!way && <p className="text-xs text-muted-foreground">{pub.on || priv.on ? 'Now: your own mix of the replies below.' : 'Now: no replies. Choosing one turns them on.'}</p>}
    </Section>
  )
}

// ------------------------------------------------------------------ Edit defaults
export function DefaultsDialog({ view, onClose, onSaved }: { view: CommentSettingsView; onClose: () => void; onSaved: (v: CommentSettingsView) => void }) {
  const [d, setD] = useState<CommentSettings>(() => structuredClone(view.settings))
  const r = d.removal
  const setR = (patch: Partial<CommentSettings['removal']>) => setD({ ...d, removal: { ...r, ...patch } })
  const save = useMutation({
    mutationFn: () => commentSettingsSave({ public: d.public, private: d.private, removal: d.removal, live_videos: d.live_videos, channel_ids: d.channel_ids }),
    onSuccess: (v) => { toast.success('Defaults saved'); onSaved(v) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const words = BAD_WORDS
  const commentChannels = view.channels
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Defaults for every post</DialogTitle>
          <DialogDescription>For posts you have now and future ones. A post can have its own settings under Post settings.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Section title="Automatic comment removal" hint="Checked first, on every comment and every reply in a thread, before any reply goes out."
            right={<Switch checked={r.on} aria-label="Automatic comment removal" onCheckedChange={(on) => setR({ on })} />}>
            {r.on && (
              <div className="space-y-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm">Bad words and spam</p>
                    <p className="text-xs text-muted-foreground">
                      English, Bangla, Banglish and Hindi, however they are spelt: f*ck, f u c k, sh1t, খা**কি, kh**kir… The list has {words.en + words.bn + words.banglish + words.hindi} words
                      ({words.en} English, {words.bn} Bangla, {words.banglish} Banglish, {words.hindi} Hindi) with their endings.
                      Adverts for somewhere else are removed the same way: a link with selling words ("Cheaper here: bit.ly/…"), a WhatsApp or Telegram group invite.
                    </p>
                  </div>
                  <Choice label="Bad words" value={r.bad_words} options={REMOVE_OPTIONS} onChange={(v) => setR({ bad_words: v })} />
                </div>
                {r.bad_words !== 'OFF' && (
                  <label className="flex items-center justify-between gap-3 text-sm">
                    <span>The AI also catches insults and spam the list misses<span className="block text-xs text-muted-foreground">Threats, slurs and abuse written without a listed word, and adverts for other pages, scams and offers of money. Complaints and bad reviews stay.{!view.ai.available && ' Works once the AI model is connected.'}</span></span>
                    <Switch checked={r.ai_check} onCheckedChange={(on) => setR({ ai_check: on })} />
                  </label>
                )}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm">Links<span className="block text-xs text-muted-foreground">Another shop's page, a website, wa.me, bit.ly</span></span>
                  <Choice label="Links" value={r.links} options={REMOVE_OPTIONS} onChange={(v) => setR({ links: v })} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm">Phone numbers<span className="block text-xs text-muted-foreground">01XXXXXXXXX, +880, Bangla digits too</span></span>
                  <Choice label="Phone numbers" value={r.phones} options={REMOVE_OPTIONS} onChange={(v) => setR({ phones: v })} />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm">Your own words<span className="block text-xs text-muted-foreground">A competitor's name, "fake", "scam"… caught however they are written</span></span>
                    <Choice label="Your own words" value={r.words_action} options={REMOVE_OPTIONS.filter((o) => o.value !== 'OFF') as Array<{ value: 'DELETE' | 'HIDE'; label: string }>}
                      onChange={(v) => setR({ words_action: v })} />
                  </div>
                  <WordInput label="Your own words" words={r.words} onChange={(w) => setR({ words: w })} placeholder="Type a word and press Enter" />
                </div>
                <div className="space-y-2">
                  <span className="text-sm">Allowed words<span className="block text-xs text-muted-foreground">Words the bad-word list should leave alone, such as a product's name</span></span>
                  <WordInput label="Allowed words" words={r.allow} onChange={(w) => setR({ allow: w })} placeholder="Type a word and press Enter" />
                </div>
              </div>
            )}
          </Section>
          <PriceWayField idPrefix="d-way" pub={d.public} priv={d.private} onChange={(v) => setD({ ...d, public: v.public, private: v.private })} />
          <ReplyFields kind="public" idPrefix="d-pub" value={d.public} ai={view.ai.available} onChange={(v) => setD({ ...d, public: v })} />
          <ReplyFields kind="private" idPrefix="d-priv" value={d.private} ai={view.ai.available} onChange={(v) => setD({ ...d, private: v })} />
          <Section title="Live videos" hint="Replies to comments on live videos too. Comments come fast during a live. Removal always works, and a live video given its own replies in Post settings always gets them."
            right={<Switch checked={d.live_videos} aria-label="Replies on live videos" onCheckedChange={(on) => setD({ ...d, live_videos: on })} />} />
          {commentChannels.length > 1 && (
            <Section title="Pages and accounts" hint="Where these defaults run. None ticked: all of them.">
              <div className="grid gap-2 sm:grid-cols-2">
                {commentChannels.map((ch) => (
                  <label key={ch.id} className="flex items-center gap-2 rounded-lg border p-2 text-sm">
                    <Checkbox checked={d.channel_ids.includes(ch.id)}
                      onCheckedChange={(on) => setD({ ...d, channel_ids: on ? [...d.channel_ids, ch.id] : d.channel_ids.filter((x) => x !== ch.id) })} />
                    <PlatformIcon as="page" platform={ch.platform} />
                    <span className="truncate">{ch.name}</span>
                  </label>
                ))}
              </div>
            </Section>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending && <Spinner />} Save defaults</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------------ a post's own settings
type PostChoice = 'DEFAULT' | 'CUSTOM' | 'OFF'

export function PostDialog({ post, defaults, ai, onClose, onSaved }: {
  post: PostRow; defaults: CommentSettings; ai: boolean; onClose: () => void; onSaved: () => void
}) {
  const hasOwnReplies = post.mode === 'CUSTOM' && (Object.keys(post.public_reply).length > 0 || Object.keys(post.private_reply).length > 0)
  const [choice, setChoice] = useState<PostChoice>(post.mode === 'OFF' ? 'OFF' : hasOwnReplies ? 'CUSTOM' : 'DEFAULT')
  const [pub, setPub] = useState<ReplySettings>({ ...defaults.public, ...post.public_reply } as ReplySettings)
  const [priv, setPriv] = useState<ReplySettings>({ ...defaults.private, ...post.private_reply } as ReplySettings)
  const [products, setProducts] = useState<PostProduct[]>(post.products)
  const [note, setNote] = useState(post.note ?? '')
  const save = useMutation({
    mutationFn: () => {
      const about = { product_ids: products.map((p) => p.product_id), note: note.trim() || null }
      const extra = !!(about.product_ids.length || about.note)
      if (choice === 'OFF') return postSettingsSave({ channel_id: post.channel_id, post_external_id: post.external_id, mode: 'OFF', ...about })
      if (choice === 'CUSTOM') return postSettingsSave({ channel_id: post.channel_id, post_external_id: post.external_id, mode: 'CUSTOM', public: pub, private: priv, ...about })
      // The defaults, with what the post is about (kept as the post's own settings).
      return postSettingsSave({ channel_id: post.channel_id, post_external_id: post.external_id, mode: extra ? 'CUSTOM' : 'DEFAULT', ...about })
    },
    onSuccess: () => { toast.success('Post settings saved'); onSaved() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Post settings</DialogTitle>
          <DialogDescription className="flex items-start gap-2.5 pt-1">
            <PostThumb src={post.image_url} className="size-12" />
            <span className="line-clamp-3 text-left text-xs">{post.caption || 'No caption'}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Section title="Replies on this post">
            <RadioGroup value={choice} onValueChange={(v) => setChoice(v as PostChoice)} className="gap-2">
              {([['DEFAULT', 'Same as the defaults', 'Whatever Automate all posts says'], ['CUSTOM', 'Its own replies', 'Different public and private replies for this post'],
                ['OFF', 'Turned off', 'No replies here. Comments with bad words are still removed.']] as const).map(([v, t, h]) => (
                <Label key={v} htmlFor={`pc-${v}`} className="flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 font-normal has-[:checked]:border-primary">
                  <RadioGroupItem id={`pc-${v}`} value={v} className="mt-0.5" />
                  <span><span className="block text-sm">{t}</span><span className="block text-xs text-muted-foreground">{h}</span></span>
                </Label>
              ))}
            </RadioGroup>
          </Section>
          {choice === 'CUSTOM' && (
            <>
              <PriceWayField idPrefix="p-way" pub={pub} priv={priv} onChange={(v) => { setPub(v.public); setPriv(v.private) }} />
              <ReplyFields kind="public" idPrefix="p-pub" value={pub} ai={ai} onChange={setPub} />
              <ReplyFields kind="private" idPrefix="p-priv" value={priv} ai={ai} onChange={setPriv} />
            </>
          )}
          {choice !== 'OFF' && (
            <Section title="What this post is about" hint="The replies take the price and stock from these products, and the AI reads your note. With no product chosen, a price is given only for a product the caption names in full.">
              <ProductPicker value={products} onChange={setProducts} />
              <div className="space-y-1.5">
                <Label htmlFor="post-note" className="text-xs">Note for the AI</Label>
                <Textarea id="post-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Eid offer: 10% off until Friday. Only 5 left." />
              </div>
            </Section>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending && <Spinner />} Save</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ProductPicker({ value, onChange }: { value: PostProduct[]; onChange: (p: PostProduct[]) => void }) {
  const [q, setQ] = useState('')
  const found = useQuery({ queryKey: ['comment-products', q], queryFn: () => productSearch(q), enabled: q.trim().length >= 2, staleTime: 30_000 })
  const add = (p: PostProduct) => { if (!value.some((x) => x.product_id === p.product_id) && value.length < 20) onChange([...value, p]); setQ('') }
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Find a product" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a product to add" className="pl-8" />
        {q.trim().length >= 2 && (
          <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-56 overflow-y-auto rounded-lg border bg-popover p-1 shadow-md">
            {found.isLoading ? <p className="p-2 text-xs text-muted-foreground">Searching…</p>
              : found.data?.length ? found.data.map((p) => (
                <button key={p.product_id} type="button" onClick={() => add(p)} className="flex w-full items-center gap-2 rounded-md p-1.5 text-left text-sm hover:bg-muted">
                  <PostThumb src={p.image_url} className="size-8" />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{p.price_min != null ? formatMoney(p.price_min) : ''}</span>
                </button>
              )) : <p className="p-2 text-xs text-muted-foreground">No product found</p>}
          </div>
        )}
      </div>
      {!!value.length && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((p) => (
            <li key={p.product_id} className="inline-flex items-center gap-1.5 rounded-lg border py-1 pr-1.5 pl-1 text-xs">
              <PostThumb src={p.image_url} className="size-6" />
              <span className="max-w-40 truncate">{p.name}</span>
              <button type="button" aria-label={`Remove ${p.name}`} onClick={() => onChange(value.filter((x) => x.product_id !== p.product_id))} className="text-muted-foreground hover:text-foreground"><X className="size-3" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ Check it with practice comments
export function CheckDialog({ post, onClose }: { post: PostRow; onClose: () => void }) {
  const q = useQuery({ queryKey: ['comment-check', post.channel_id, post.external_id], queryFn: () => commentCheck({ channel_id: post.channel_id, post_id: post.external_id }), staleTime: Infinity, retry: false })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Check with practice comments</DialogTitle>
          <DialogDescription>What your settings do with comments customers often write, and with your Page's latest real ones, on this post. Nothing is posted.</DialogDescription>
        </DialogHeader>
        {q.isLoading ? <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><Spinner /> Trying each comment…</div>
          : q.error ? <p className="py-6 text-sm text-red-600">{toUserMessage(q.error)}</p>
          : q.data?.results.length ? (
            <ul className="divide-y rounded-lg border" data-testid="comment-check-results">
              {q.data.results.map((row, i) => <CheckRow key={i} row={row} />)}
            </ul>
          ) : <EmptyState title="Nothing to check" />}
      </DialogContent>
    </Dialog>
  )
}

function CheckRow({ row }: { row: CommentCheckRow }) {
  const r = row.result
  return (
    <li className="grid gap-2 p-3 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div className="min-w-0 space-y-0.5">
        <p className="break-words">“{row.text}”</p>
        <p className="text-xs text-muted-foreground">{row.about}{row.real ? '' : ' · practice'}</p>
      </div>
      <div className="min-w-0 space-y-1">
        <Outcome result={r} compact />
      </div>
    </li>
  )
}

/** What happens to a comment: removed (and why), or the replies; or why nothing goes. */
export function Outcome({ result: r, compact }: { result: CommentCheckRow['result']; compact?: boolean }) {
  if (r.removal) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-red-800">
        <p className="text-sm font-medium">{r.removal.action === 'DELETE' ? 'Deleted' : 'Hidden'}</p>
        <p className="text-xs">{r.removal.reason}</p>
      </div>
    )
  }
  if (!r.public && !r.private) {
    return <p className="text-xs text-muted-foreground">No reply{r.notes.length ? `: ${r.notes.join('; ')}` : ''}</p>
  }
  return (
    <div className={cn('space-y-1.5', !compact && 'space-y-2')}>
      {r.public && <Reply label="Public reply" by={r.public.by} text={r.public.text} />}
      {r.private && <Reply label="Private message" by={r.private.by} text={r.private.text} />}
      {!compact && !!r.notes.length && <p className="text-xs text-muted-foreground">{r.notes.join('; ')}</p>}
    </div>
  )
}

function Reply({ label, by, text }: { label: string; by: 'AI' | 'TEXT'; text: string }) {
  return (
    <div className="rounded-lg bg-muted/60 px-2.5 py-2">
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">{label} <Badge variant="neutral" className="px-1 py-0 text-[10px]">{by === 'AI' ? 'AI' : 'Your text'}</Badge></p>
      <p className="text-sm break-words whitespace-pre-wrap">{text}</p>
    </div>
  )
}
