import { useQuery } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'
import { useAuth } from '@/features/auth/auth-context'
import { hasAccess, MESSAGING_SETUP } from '@/lib/access'
import { cn } from '@/lib/utils'
import { aiInboxCounts } from '@/services/ai-assistant'

/**
 * Messaging: Messages (the team's inbox), Unified Inbox (what the AI assistant is doing with each chat, while it is
 * on), comments, auto replies and the connected channels. The AI sales agent's pages (trainer, comment replies,
 * product map, reports, automations) live in the AI Messaging workspace, whose own menu lists them, so no tab row
 * shows there.
 */
export function MessagingTabs({ unread, comments }: { unread?: number; comments?: number }) {
  const { can } = useAuth()
  const { pathname, search } = useLocation()
  // The same answer the menu uses (admin-layout asks for it on every page).
  const ai = useQuery({ queryKey: ['ai-inbox-counts'], queryFn: aiInboxCounts, enabled: can('inbox.view'), staleTime: 20_000 })
  if (pathname.startsWith('/admin/ai')) return null
  const aiOn = !!ai.data?.enabled
  const onAi = aiOn && pathname === '/admin/inbox' && new URLSearchParams(search).get('view') === 'ai'
  const tabs = [
    { to: '/admin/inbox', label: 'Messages', show: can('inbox.view'), badge: unread, on: pathname === '/admin/inbox' && !onAi },
    { to: '/admin/inbox?view=ai', label: 'Unified Inbox', show: can('inbox.view') && aiOn, on: onAi },
    { to: '/admin/inbox/comments', label: 'Comments', show: can('inbox.view'), badge: comments },
    { to: '/admin/inbox/auto-replies', label: 'Auto Replies', show: hasAccess(can, MESSAGING_SETUP) },
    { to: '/admin/inbox/channels', label: 'Channels', show: hasAccess(can, MESSAGING_SETUP) },
  ].filter((t) => t.show)
  return (
    <nav className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5 no-scrollbar" aria-label="Messaging">
      {tabs.map((t) => {
        const on = t.on ?? pathname === t.to
        return (
          <Link key={t.to} to={t.to} aria-current={on ? 'page' : undefined}
            className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground sm:px-3', on && 'bg-background text-foreground shadow-xs')}>
            {t.label}
            {!!t.badge && <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground tabular-nums">{t.badge}</span>}
          </Link>
        )
      })}
    </nav>
  )
}
