import { useQuery } from '@tanstack/react-query'
import { MessagesSquare, PlugZap } from 'lucide-react'
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { ErrorState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useAuth } from '@/features/auth/auth-context'
import { AiManagementList, AiQueueTabs } from '@/features/inbox/ai-management-list'
import { ConversationList } from '@/features/inbox/conversation-list'
import { CustomerPanel } from '@/features/inbox/customer-panel'
import { MessagingTabs } from '@/features/inbox/messaging-tabs'
import { OrderDraftDialog } from '@/features/inbox/order-draft'
import { Thread } from '@/features/inbox/thread'
import { PlatformIcon } from '@/features/inbox/ui'
import { inAiWorkspace } from '@/features/shell/ai-nav'
import { useUrlState } from '@/hooks/use-url-state'
import { cn } from '@/lib/utils'
import { aiInboxCounts, type AiTab } from '@/services/ai-assistant'
import { type InboxFilters, type InboxPlatform, inboxOverview } from '@/services/inbox'
import { PageLoading } from '@/features/shell/page-skeletons'

const QUEUES: AiTab[] = ['ALL', 'ACTIVE', 'ORDER_REQUEST', 'UNREPLIED', 'TICKET', 'RESOLVED', 'PREORDER', 'PAYMENT', 'SPAM']

/**
 * The inbox: every chat from the connected channels. Two views of it, both in the menu under Messaging and in the tab
 * row: Messages (the team reads and replies, as always) and, while the AI assistant is on, Unified Inbox (what the
 * assistant is doing with each chat: Active, Order requests, Unreplied, Tickets, Resolved and the rest, as tabs across
 * the top; called AI Management until 9 Dec 2026). Both open the same conversation, with the same history.
 */
export default function InboxPage() {
  const { can } = useAuth()
  const [state, update] = useUrlState({
    c: '', status: 'OPEN', platform: '', kind: 'MESSAGE', label: '', assigned: '', unread: '', starred: '', awaiting: '', orders: '', tagged: '', sort: '',
    view: '', queue: 'ALL',
  })
  const [orderDraft, setOrderDraft] = useState(false)
  const [panel, setPanel] = useState(true)
  const [mobilePanel, setMobilePanel] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const clearDraft = useCallback(() => setDraft(null), [])
  const overview = useQuery({ queryKey: ['inbox-overview'], queryFn: inboxOverview, refetchInterval: 20_000 })
  const aiCounts = useQuery({ queryKey: ['ai-inbox-counts'], queryFn: aiInboxCounts, refetchInterval: 15_000, enabled: can('inbox.view') })
  const aiOn = !!aiCounts.data?.enabled
  // AI Messaging → Unified Inbox: the assistant's lists fill the page (the workspace's own menu is the way around, so
  // no Messaging tab row and no channel chips over it).
  const location = useLocation()
  const inAi = inAiWorkspace(location.pathname)
  const showAi = aiOn && (state.view === 'ai' || inAi)
  const queue = (QUEUES.includes(state.queue as AiTab) ? state.queue : 'ALL') as AiTab

  const filters: InboxFilters = {
    status: state.status as InboxFilters['status'], platform: state.platform as InboxFilters['platform'], kind: state.kind as InboxFilters['kind'],
    label: state.label, assigned: state.assigned as InboxFilters['assigned'], unread: state.unread === '1', starred: state.starred === '1',
    awaiting: state.awaiting === '1', has_order: state.orders === '1', tagged: state.tagged === '1', sort: state.sort as InboxFilters['sort'],
  }
  const setFilters = (f: InboxFilters) => update({
    status: f.status ?? 'OPEN', platform: f.platform ?? '', kind: f.kind ?? 'MESSAGE', label: f.label ?? '', assigned: f.assigned ?? '',
    unread: f.unread ? '1' : '', starred: f.starred ? '1' : '', awaiting: f.awaiting ? '1' : '', orders: f.has_order ? '1' : '',
    tagged: f.tagged ? '1' : '', sort: f.sort ?? '',
  }, { resetPage: false })
  // Opening a chat from the list is a step in the browser's history, so the phone's own back (the Android back
  // gesture, Safari's edge swipe) closes the chat and stays on this list, Unified Inbox included (24 Dec 2026, the
  // owner: back left the Unified Inbox altogether). Moving from one chat to another replaces that step.
  const navigate = useNavigate()
  const pushedChat = !!(location.state as { inboxChat?: boolean } | null)?.inboxChat
  const open = (id: string) => update({ c: id }, state.c ? { resetPage: false } : { resetPage: false, push: true, state: { inboxChat: true } })
  // On a phone the chat slides in over the list and slides back out (24 Dec 2026, the owner: "smooth to get out");
  // the list stays underneath, so it keeps its place. While it slides out the chat it showed stays drawn. The slide
  // follows the address, so the in-app back, the swipe and the phone's back all get it.
  const [leaving, setLeaving] = useState<string | null>(null)
  const chatPane = useRef<HTMLElement>(null)
  const shownId = state.c || leaving
  const lastChat = useRef(state.c)
  const noSlide = useRef(false)
  useEffect(() => {
    const prev = lastChat.current
    lastChat.current = state.c
    if (state.c) { setLeaving(null); return }
    const skip = noSlide.current
    noSlide.current = false
    if (!prev || skip || window.matchMedia('(min-width: 1024px)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setLeaving(prev)
    window.setTimeout(() => setLeaving((l) => (l === prev ? null : l)), 220)
  }, [state.c])
  const back = (instant = false) => {
    if (!state.c) return
    noSlide.current = instant
    if (pushedChat) navigate(-1)
    else update({ c: '' }, { resetPage: false })
  }
  const swipe = useSwipeBack(chatPane, () => back(true))
  const sendDraft = (text: string) => { setDraft(text); setMobilePanel(false) }

  if (overview.isLoading) return <PageLoading />
  if (overview.error) return <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
  const channels = overview.data!.channels.filter((c) => c.status !== 'DISCONNECTED')
  const platforms = [...new Set(channels.map((c) => c.platform))] as InboxPlatform[]

  return (
    <div className="space-y-3">
      {!inAi && <div className="flex flex-wrap items-center justify-between gap-3">
        <MessagingTabs unread={overview.data!.counts.unread} comments={overview.data!.comments?.awaiting} />
        <div className="hidden items-center gap-2 md:flex">
          {channels.map((c) => (
            <span key={c.id} className={cn('inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-0.5 text-xs', c.status === 'FAILED' && 'border-destructive/50 text-destructive')} title={c.status_error ?? undefined}>
              <PlatformIcon platform={c.platform} size={14} /> {c.name}
            </span>
          ))}
        </div>
      </div>}

      {channels.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center">
          <span className="flex gap-2">
            <PlatformIcon platform="FACEBOOK" size={28} /><PlatformIcon platform="INSTAGRAM" size={28} /><PlatformIcon platform="WHATSAPP" size={28} />
          </span>
          <h2 className="text-base font-medium">Bring every customer message into one inbox</h2>
          <p className="max-w-md text-sm text-muted-foreground">
            Connect your Facebook Page, Instagram account and WhatsApp number. Messages, and comments on your posts and ads, arrive here; reply, send products and create orders without leaving the chat.
          </p>
          {can('inbox.manage') && <Button asChild><Link to="/admin/inbox/channels" className="gap-1.5"><PlugZap /> Connect a channel</Link></Button>}
        </div>
      ) : (
        // Ends at the screen's bottom edge: header, page padding, the tabs row and its gap above (+ the panel's frame and border on lg).
        <div className={cn('flex min-h-[480px] flex-col overflow-hidden rounded-xl border bg-card',
          // Without the tabs row over it (inside AI Messaging) the inbox takes that space too.
          inAi ? 'h-[calc(100dvh-4.75rem)] sm:h-[calc(100dvh-6.25rem)] lg:h-[calc(100dvh-7.25rem-2px)]' : 'h-[calc(100dvh-7.75rem)] sm:h-[calc(100dvh-9.25rem)] lg:h-[calc(100dvh-10.25rem-2px)]')}>
          {showAi && (
            <AiQueueTabs counts={aiCounts.data} queue={queue} onQueue={(q) => update({ queue: q }, { resetPage: false })} className={cn(state.c && 'hidden lg:flex')} />
          )}
          <div className="relative grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_auto]">
            <aside className="min-h-0 border-r" aria-hidden={state.c ? true : undefined}>
              {showAi
                ? <AiManagementList queue={queue} selected={state.c || null} onSelect={open} platforms={platforms} />
                : <ConversationList overview={overview.data} selected={state.c || null} onSelect={open} filters={filters} onFilters={setFilters} />}
            </aside>
            <section ref={chatPane} {...swipe}
              className={cn('min-w-0 min-h-0',
                shownId ? 'absolute inset-0 z-10 bg-card lg:static lg:z-auto' : 'hidden lg:block',
                state.c && !leaving && 'chat-in', leaving && !state.c && 'chat-out')}>
              {shownId ? (
                <Thread id={shownId} onBack={() => back()} draft={draft} onDraft={clearDraft}
                  onInsert={sendDraft} onOrderDraft={() => setOrderDraft(true)}
                  onTogglePanel={() => (window.matchMedia('(min-width: 1280px)').matches ? setPanel((p) => !p) : setMobilePanel(true))} />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
                  <MessagesSquare className="size-8" /> Pick a conversation
                </div>
              )}
            </section>
            {state.c && panel && (
              <aside className="hidden min-h-0 w-80 border-l xl:block">
                <CustomerPanel id={state.c} onDraft={sendDraft} onOpen={open} onOrderDraft={() => setOrderDraft(true)} />
              </aside>
            )}
          </div>
        </div>
      )}

      <Sheet open={mobilePanel && !!state.c} onOpenChange={setMobilePanel}>
        <SheetContent side="right" className="w-full p-0 sm:max-w-sm">
          <SheetTitle className="sr-only">Customer</SheetTitle>
          {state.c && <CustomerPanel id={state.c} onDraft={sendDraft} onOpen={(id) => { open(id); setMobilePanel(false) }} onClose={() => setMobilePanel(false)}
            onOrderDraft={() => { setMobilePanel(false); setOrderDraft(true) }} />}
        </SheetContent>
      </Sheet>
      {state.c && <OrderDraftDialog conversationId={state.c} open={orderDraft} onOpenChange={setOrderDraft} />}
    </div>
  )
}

/**
 * Swipe from the left edge to go back to the list on a phone, as in the phone's own apps: the chat follows the finger
 * and slides away past a third of the screen, or springs back.
 */
function useSwipeBack(pane: RefObject<HTMLElement | null>, onBack: () => void) {
  const start = useRef<{ x: number; y: number; dx: number; on: boolean } | null>(null)
  const reset = (el: HTMLElement) => { el.style.transition = 'transform 220ms cubic-bezier(0.23, 1, 0.32, 1)'; el.style.transform = '' }
  return {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0]
      if (window.matchMedia('(min-width: 1024px)').matches || t.clientX > 28) { start.current = null; return }
      start.current = { x: t.clientX, y: t.clientY, dx: 0, on: false }
    },
    onTouchMove: (e: React.TouchEvent) => {
      const s = start.current
      const el = pane.current
      if (!s || !el) return
      const t = e.touches[0]
      const dx = t.clientX - s.x
      if (!s.on) {
        // Only a sideways move to the right takes it; scrolling the messages up and down is left alone.
        if (Math.abs(t.clientY - s.y) > Math.abs(dx) || dx < 8) { if (Math.abs(t.clientY - s.y) > 10) start.current = null; return }
        s.on = true
      }
      s.dx = Math.max(0, dx)
      el.style.transition = 'none'
      el.style.transform = `translateX(${s.dx}px)`
    },
    onTouchEnd: () => {
      const s = start.current
      const el = pane.current
      start.current = null
      if (!s?.on || !el) return
      if (s.dx > el.clientWidth / 3) {
        el.style.transition = 'transform 200ms cubic-bezier(0.4, 0, 1, 1)'
        el.style.transform = 'translateX(100%)'
        // Already off screen: the list is shown at once, and the pane's own position is cleared after.
        window.setTimeout(() => { onBack(); requestAnimationFrame(() => { el.style.transition = ''; el.style.transform = '' }) }, 200)
      } else reset(el)
    },
  }
}
