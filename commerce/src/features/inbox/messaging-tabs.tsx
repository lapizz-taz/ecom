import { Link, useLocation } from 'react-router'
import { useAuth } from '@/features/auth/auth-context'
import { hasAccess, MESSAGING_SETUP } from '@/lib/access'
import { cn } from '@/lib/utils'

/** Messaging: the Unified Inbox, comments and comment replies, chat reports, the AI assistant, its trainer and product map, auto replies, automations and the connected channels. */
export function MessagingTabs({ unread, comments }: { unread?: number; comments?: number }) {
  const { can } = useAuth()
  const { pathname } = useLocation()
  const tabs = [
    { to: '/admin/inbox', label: 'Unified Inbox', show: can('inbox.view'), badge: unread },
    { to: '/admin/inbox/comments', label: 'Comments', show: can('inbox.view'), badge: comments },
    { to: '/admin/inbox/comment-replies', label: 'Comment replies', show: hasAccess(can, MESSAGING_SETUP) },
    { to: '/admin/inbox/reports', label: 'Chat reports', show: can('inbox.manage') },
    { to: '/admin/inbox/assistant', label: 'AI assistant', show: hasAccess(can, MESSAGING_SETUP) },
    { to: '/admin/inbox/trainer', label: 'AI Trainer', show: hasAccess(can, MESSAGING_SETUP) },
    { to: '/admin/inbox/product-map', label: 'AI Product Map', show: hasAccess(can, MESSAGING_SETUP) },
    { to: '/admin/inbox/auto-replies', label: 'Auto Replies', show: hasAccess(can, MESSAGING_SETUP) },
    { to: '/admin/inbox/automations', label: 'Automations', show: hasAccess(can, MESSAGING_SETUP) },
    { to: '/admin/inbox/channels', label: 'Channels', show: hasAccess(can, MESSAGING_SETUP) },
  ].filter((t) => t.show)
  return (
    <nav className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5 no-scrollbar" aria-label="Messaging">
      {tabs.map((t) => {
        const on = pathname === t.to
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
