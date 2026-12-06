import { useQuery } from '@tanstack/react-query'
import { Bot, Search, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/features/auth/auth-context'
import { useDebounce } from '@/hooks/use-debounce'
import { formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
  type AiInboxCounts, type AiInboxItem, aiInboxList, type AiIntent, type AiQueue, TICKET_KIND_LABEL, TICKET_STATUS_LABEL,
} from '@/services/ai-assistant'
import type { InboxPlatform } from '@/services/inbox'
import { ChatAvatar, chatTime, PLATFORM, shortAgo, Waiting } from './ui'

/** The five places a conversation with the assistant can be, in the order the team works through them. */
export const AI_QUEUES: Array<{ value: AiQueue; label: string; hint: string; people?: boolean }> = [
  { value: 'ACTIVE', label: 'Active', hint: 'The assistant is answering a product question or collecting order details.' },
  { value: 'ORDER_REQUEST', label: 'Order requests', hint: 'The customer confirmed and the assistant made the order. It waits in Web Orders for your team.', people: true },
  { value: 'UNREPLIED', label: 'Unreplied', hint: 'It could not answer from your store or approved answers, sent your handoff message and waits for your reply.', people: true },
  { value: 'TICKET', label: 'Tickets', hint: 'Customers reported a problem: a damaged, missing or wrong item, a delivery issue, a return.', people: true },
  { value: 'RESOLVED', label: 'Resolved', hint: 'Answered or followed up. Kept for review and for teaching the assistant.' },
]

const INTENT: Record<AiIntent, string> = {
  PRODUCT: 'Product question', ORDER: 'Order', TRACKING: 'Tracking an order', CHANGE: 'Changing an order', PROBLEM: 'Reported a problem', OTHER: 'Question',
}

/** What the people of the team need to look at: order requests, unreplied chats and tickets. */
export const aiAttention = (c: AiInboxCounts | null | undefined) => (c ? c.ORDER_REQUEST + c.UNREPLIED + c.TICKET : 0)

export function AiManagementList({ counts, queue, onQueue, selected, onSelect, platforms }: {
  counts: AiInboxCounts | null | undefined
  queue: AiQueue
  onQueue: (q: AiQueue) => void
  selected: string | null
  onSelect: (id: string) => void
  platforms: InboxPlatform[]
}) {
  const { can } = useAuth()
  const [q, setQ] = useState('')
  const [platform, setPlatform] = useState<InboxPlatform | ''>('')
  const search = useDebounce(q, 300)
  const list = useQuery({
    queryKey: ['ai-inbox-list', queue, search, platform],
    queryFn: () => aiInboxList({ queue, q: search || undefined, platform: platform || undefined, limit: 100 }),
    refetchInterval: 8_000, placeholderData: (p) => p,
  })
  const current = AI_QUEUES.find((x) => x.value === queue) ?? AI_QUEUES[0]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 border-b p-3">
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-sm font-medium">AI Management</h2>
          {can('inbox.manage') && (
            <Button asChild size="icon-sm" variant="ghost" aria-label="AI assistant settings and training">
              <Link to="/admin/inbox/assistant"><Settings2 /></Link>
            </Button>
          )}
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number or message" className="h-8 pl-8 text-sm" aria-label="Search AI conversations" />
        </div>
        <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-0.5" role="tablist" aria-label="AI Management">
          {AI_QUEUES.map((t) => {
            const n = counts?.[t.value] ?? 0
            const on = queue === t.value
            return (
              <button key={t.value} type="button" role="tab" aria-selected={on} onClick={() => onQueue(t.value)}
                className={cn('inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground', on && 'bg-background text-foreground shadow-xs')}>
                {t.people && n > 0 && <span className="size-1.5 rounded-full bg-primary" aria-hidden />}
                {t.label}
                {n > 0 && <span className="font-mono text-[11px] opacity-70 tabular-nums">{n}</span>}
              </button>
            )
          })}
        </div>
        <p className="text-xs text-muted-foreground">{current.hint}</p>
        {platforms.length > 1 && (
          <div className="flex gap-1 overflow-x-auto no-scrollbar">
            <Chip on={!platform} onClick={() => setPlatform('')}>All</Chip>
            {platforms.map((p) => <Chip key={p} on={platform === p} onClick={() => setPlatform(platform === p ? '' : p)}>{PLATFORM[p].short}</Chip>)}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.isLoading ? (
          <div className="flex justify-center py-10"><Spinner /></div>
        ) : !list.data?.items.length ? (
          <div className="flex flex-col items-center gap-2 px-6 py-14 text-center text-sm text-muted-foreground">
            <Bot className="size-6" />
            {search ? 'Nothing matches this search.' : EMPTY[queue]}
          </div>
        ) : (
          <ul>
            {list.data.items.map((c) => (
              <li key={c.id} className="border-b">
                <button type="button" onClick={() => onSelect(c.id)}
                  className={cn('flex w-full min-w-0 gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/50', selected === c.id && 'bg-muted')}>
                  <ChatAvatar name={c.customer_name} src={c.customer_avatar} platform={c.platform} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{c.customer_name ?? c.customer_phone ?? 'Customer'}</span>
                      <span className="ml-auto shrink-0 text-[11px] text-muted-foreground tabular-nums">{chatTime(c.last_message_at)}</span>
                    </span>
                    <span className={cn('mt-0.5 line-clamp-1 text-xs', c.unread_count > 0 ? 'text-foreground' : 'text-muted-foreground')}>
                      {c.last_message_direction === 'OUT' && <span className="text-muted-foreground">You: </span>}
                      {c.last_message_preview || '…'}
                    </span>
                    <Meta c={c} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {list.data && list.data.total > list.data.items.length && (
          <p className="px-3 py-3 text-center text-xs text-muted-foreground">Showing the newest {list.data.items.length} of {list.data.total}. Search to find older ones.</p>
        )}
      </div>
    </div>
  )
}

const EMPTY: Record<AiQueue, string> = {
  ACTIVE: 'No conversation with the assistant right now. New messages on its channels appear here.',
  ORDER_REQUEST: 'No order requests waiting. Orders the assistant takes appear here until your team approves them.',
  UNREPLIED: 'Nothing waiting for a person. Questions the assistant cannot answer appear here.',
  TICKET: 'No open tickets. Problems customers report appear here.',
  RESOLVED: 'Nothing resolved yet.',
}

/** A small square-cornered status label. */
export function Tag({ children, tone = 'default', className }: { children: React.ReactNode; tone?: 'default' | 'attention' | 'done'; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-[4px] border px-1 py-px text-[10px] leading-none whitespace-nowrap',
      tone === 'attention' ? 'border-primary/30 text-primary' : tone === 'done' ? 'text-muted-foreground' : 'text-foreground/80', className)}>
      {children}
    </span>
  )
}

function Meta({ c }: { c: AiInboxItem }) {
  const a = c.ai
  const line = (children: React.ReactNode) => <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">{children}</span>
  switch (a.queue) {
    case 'ORDER_REQUEST':
      return line(<>
        <Tag tone="attention">Order {a.order?.number ?? ''}</Tag>
        {a.order && <span className="font-mono tabular-nums">{formatMoney(a.order.total)}</span>}
        <span className="truncate">{a.order?.approved ? 'Approved' : 'Waiting for approval'}</span>
      </>)
    case 'UNREPLIED':
      return line(<>
        <Tag tone="attention">Handoff sent{a.handoff_sent_at ? (shortAgo(a.handoff_sent_at) === 'now' ? ' just now' : ` ${shortAgo(a.handoff_sent_at)} ago`) : ''}</Tag>
        <span className="min-w-0 truncate">{a.reason ?? (a.mode === 'HUMAN' ? 'Taken over' : '')}</span>
        {c.awaiting_since && <Waiting since={c.awaiting_since} className="ml-auto text-[10px]" />}
      </>)
    case 'TICKET':
      return line(<>
        <Tag tone="attention">Ticket {a.ticket?.number ?? ''}</Tag>
        {a.ticket && <span className="truncate">{TICKET_KIND_LABEL[a.ticket.kind]} · {TICKET_STATUS_LABEL[a.ticket.status]}</span>}
        {c.awaiting_since && <Waiting since={c.awaiting_since} className="ml-auto text-[10px]" />}
      </>)
    case 'RESOLVED':
      return line(<>
        <Tag tone="done">Resolved</Tag>
        <span className="truncate">{a.resolved_by_name ? `by ${a.resolved_by_name}` : a.replies ? 'Answered by the assistant' : ''}</span>
      </>)
    default:
      return line(<>
        <Tag>{a.collecting ? (a.pending_kind === 'CHANGE_ORDER' ? 'Confirming a change' : 'Collecting order details') : a.intent ? INTENT[a.intent] : 'Answering'}</Tag>
        {a.paused && <span>Paused after a team reply</span>}
        {!a.paused && a.replies > 0 && <span className="font-mono tabular-nums">{a.replies} {a.replies === 1 ? 'reply' : 'replies'}</span>}
      </>)
  }
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cn('shrink-0 rounded-[6px] border px-2.5 py-0.5 text-xs', on ? 'border-foreground/40 bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
      {children}
    </button>
  )
}
