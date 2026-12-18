/**
 * Super Admin → AI Chats (18 Dec 2026, the owner: "see our clients' messages, and for each reply which model was used").
 * Pick a store, then a chat: every message in order, and under each AI reply the provider and model that wrote it.
 * Tries that failed are listed with their real error, which the store never sees. Read only; opening a chat is written
 * to the audit log. Needs Support view for that store.
 */
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Bot, MessagesSquare } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { PageHeader } from '@/components/common/page-header'
import { SearchInput } from '@/components/common/search-input'
import { CardsSkeleton, EmptyState, ErrorState } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { modelText } from '@/features/platform/ai-chats'
import { useUrlState } from '@/hooks/use-url-state'
import { formatNumber, timeAgo } from '@/lib/format'
import { cn } from '@/lib/utils'
import { aiChat, type AiChatMessage, type AiChatRun, aiChats, aiChatStores } from '@/services/platform'

const PLATFORM: Record<string, string> = { MESSENGER: 'Messenger', FACEBOOK: 'Messenger', INSTAGRAM: 'Instagram', WHATSAPP: 'WhatsApp', WEB: 'Website chat' }
const time = (at: string) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function Bubble({ m }: { m: AiChatMessage }) {
  const mine = m.direction === 'OUT'
  const who = m.by === 'CUSTOMER' ? null : m.by === 'AI' ? 'AI' : m.by === 'AUTOMATION' ? 'Automation' : m.staff ?? 'Team'
  return (
    <div className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
      <div className={cn('max-w-[85%] space-y-1 sm:max-w-[70%]')}>
        <div className={cn('rounded-md px-3 py-2 text-sm', mine ? (m.by === 'AI' ? 'bg-primary/10' : 'bg-muted') : 'border bg-background')}>
          {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
          {m.attachments.map((a, i) => (
            a.type === 'image' && a.url
              ? <a key={i} href={a.url} target="_blank" rel="noreferrer noopener" className="mt-1 block"><img src={a.url} alt={a.name ?? 'Photo'} className="max-h-48 rounded" loading="lazy" referrerPolicy="no-referrer" /></a>
              : <p key={i} className="text-xs text-muted-foreground">[{a.type === 'audio' ? 'voice note' : a.type ?? 'file'}]</p>
          ))}
          {!m.body && !m.attachments.length && <p className="text-xs text-muted-foreground">(no text)</p>}
        </div>
        <p className={cn('flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground', mine && 'justify-end')}>
          {who && <span className={cn(m.by === 'AI' && 'font-medium text-foreground')}>{who}</span>}
          {m.by === 'AI' && <span className="font-mono">{modelText(m.model) || 'model not recorded'}</span>}
          <span className="font-mono">{time(m.created_at)}</span>
          {m.status === 'FAILED' && <span className="text-destructive">Not sent{m.error ? `: ${m.error}` : ''}</span>}
        </p>
      </div>
    </div>
  )
}

function Runs({ runs }: { runs: AiChatRun[] }) {
  const failed = runs.filter((r) => r.status === 'FAILED')
  if (!failed.length) return null
  return (
    <div className="space-y-1 rounded-md border border-dashed p-3">
      <p className="text-xs font-medium">Tries that failed ({failed.length}) <span className="font-normal text-muted-foreground">· the store sees only "the AI could not answer"</span></p>
      <ul className="space-y-1">
        {failed.slice(-10).map((r) => (
          <li key={r.id} className="text-xs">
            <span className="font-mono text-muted-foreground">{time(r.created_at)}</span>
            {' '}<span className="font-mono">{modelText(r.model)}</span>
            {r.error && <span className="text-destructive">: {r.error}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const q = useQuery({ queryKey: ['platform-ai-chat', id], queryFn: () => aiChat(id) })
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  if (!q.data) return <CardsSkeleton />
  const t = q.data
  const used = [...new Set(t.messages.filter((m) => m.by === 'AI').map((m) => modelText(m.model)).filter(Boolean))]
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" className="lg:hidden" onClick={onBack}><ArrowLeft className="size-4" /> Chats</Button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{t.customer_name || 'Customer'}</p>
          <p className="text-xs text-muted-foreground">{t.store} · {PLATFORM[t.platform ?? ''] ?? t.platform}{t.channel ? ` · ${t.channel}` : ''}</p>
        </div>
        {t.queue && <Badge variant="neutral">{t.queue.toLowerCase().replace(/_/g, ' ')}</Badge>}
      </div>
      {used.length > 0 && <p className="text-xs text-muted-foreground">Answered by: <span className="font-mono text-foreground">{used.join(', ')}</span></p>}
      <Runs runs={t.runs} />
      <div className="space-y-3">
        {t.messages.length ? t.messages.map((m) => <Bubble key={m.id} m={m} />) : <p className="text-sm text-muted-foreground">No messages.</p>}
      </div>
    </div>
  )
}

export default function AiChatsPage() {
  const [url, update] = useUrlState({ store: '', chat: '' })
  const { store, chat } = url
  const setStore = useCallback((v: string) => update({ store: v, chat: '' }), [update])
  const setChat = (v: string) => update({ chat: v })
  const [search, setSearch] = useState('')
  const stores = useQuery({ queryKey: ['platform-ai-chat-stores'], queryFn: aiChatStores })
  // The first store with chats, when none is chosen yet.
  useEffect(() => { if (!store && stores.data?.length) setStore(stores.data[0].merchant_id) }, [store, stores.data, setStore])
  const list = useQuery({ queryKey: ['platform-ai-chats', store, search], queryFn: () => aiChats(store, search), enabled: !!store })
  const current = useMemo(() => stores.data?.find((s) => s.merchant_id === store), [stores.data, store])

  return (
    <div className="space-y-4">
      <PageHeader title="AI Chats" description="Read stores' AI chats and see which AI model wrote each reply. Read only; opening a chat is written to the audit log." />
      {stores.error ? <ErrorState error={stores.error} onRetry={() => stores.refetch()} />
        : !stores.data ? <CardsSkeleton />
        : !stores.data.length ? <EmptyState icon={<MessagesSquare />} title="No AI chats yet" description="Chats appear here once a store's AI assistant has talked with a customer." />
        : (
          <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
            <Card className={cn('space-y-3 p-3', chat && 'hidden lg:block')}>
              <Select value={store} onValueChange={setStore}>
                <SelectTrigger aria-label="Store"><SelectValue placeholder="Choose a store" /></SelectTrigger>
                <SelectContent>
                  {stores.data.map((s) => <SelectItem key={s.merchant_id} value={s.merchant_id}>{s.name} <span className="text-muted-foreground">· {formatNumber(s.chats)}</span></SelectItem>)}
                </SelectContent>
              </Select>
              {current && (
                <p className="text-xs text-muted-foreground">
                  {formatNumber(current.chats)} chats · {formatNumber(current.replies_7d)} AI answers in 7 days{current.failed_7d ? ` · ${formatNumber(current.failed_7d)} failed` : ''}
                </p>
              )}
              <SearchInput value={search} onChange={setSearch} placeholder="Customer or message" />
              {list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} />
                : !list.data ? <CardsSkeleton />
                : !list.data.length ? <p className="py-6 text-center text-sm text-muted-foreground">No chats found.</p>
                : (
                  <ul className="-mx-3 divide-y">
                    {list.data.map((c) => (
                      <li key={c.id}>
                        <button type="button" onClick={() => setChat(c.id)}
                          className={cn('w-full px-3 py-2.5 text-left hover:bg-muted/60', chat === c.id && 'bg-muted')}>
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-sm font-medium">{c.customer_name || 'Customer'}</span>
                            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{c.last_at ? timeAgo(c.last_at) : ''}</span>
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">{c.direction === 'OUT' ? 'You: ' : ''}{c.preview}</span>
                          <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span>{PLATFORM[c.platform ?? ''] ?? c.platform}</span>
                            {c.models.slice(0, 2).map((m) => <span key={m} className="inline-flex items-center gap-1 font-mono"><Bot className="size-3" />{modelText(m)}</span>)}
                            {c.failed > 0 && <span className="text-destructive">{c.failed} failed</span>}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
            </Card>
            <Card className={cn('min-w-0 p-4', !chat && 'hidden lg:block')}>
              {chat ? <Thread id={chat} onBack={() => setChat('')} /> : <EmptyState icon={<MessagesSquare />} title="Choose a chat" description="Its messages show here, with the AI model of each reply." />}
            </Card>
          </div>
        )}
    </div>
  )
}
