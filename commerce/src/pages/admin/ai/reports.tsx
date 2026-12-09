import { useUrlState } from '@/hooks/use-url-state'
import { cn } from '@/lib/utils'
import { ActivityTab } from '@/pages/admin/inbox-assistant'
import InboxReportsPage from '@/pages/admin/inbox-reports'

const VIEWS = [['reports', 'Chat reports'], ['activity', 'Agent activity']] as const

/** AI Messaging → Reports: the chat figures for a period, and every answer the AI sales agent gave with what it looked up. */
export default function AiReportsPage() {
  const [s, update] = useUrlState({ view: 'reports' })
  const view = s.view === 'activity' ? 'activity' : 'reports'
  return (
    <div className="space-y-4">
      <div className="-mx-1 flex gap-1 overflow-x-auto border-b px-1 no-scrollbar" role="tablist" aria-label="Reports">
        {VIEWS.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={view === value} onClick={() => update({ view: value })}
            className={cn('-mb-px shrink-0 border-b-2 border-transparent px-2.5 py-2 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground sm:px-3', view === value && 'border-primary font-medium text-foreground')}>
            {label}
          </button>
        ))}
      </div>
      {view === 'reports' ? <InboxReportsPage /> : <ActivityTab />}
    </div>
  )
}
