import { useQuery } from '@tanstack/react-query'
import { GraduationCap } from 'lucide-react'
import { ErrorState } from '@/components/common/states'
import { AiSetup } from '@/features/inbox/ai-setup'
import { TrainingConfigCard } from '@/features/inbox/training-config'
import { PublishBar, TrainingVersions } from '@/features/inbox/training-versions'
import { useUrlState } from '@/hooks/use-url-state'
import { cn } from '@/lib/utils'
import InboxTrainerPage from '@/pages/admin/inbox-trainer'
import { SettingsTab, TestChat, useMedia } from '@/pages/admin/inbox-assistant'
import { aiSettingsView, aiSetupView } from '@/services/ai-assistant'
import { PageLoading } from '@/features/shell/page-skeletons'

const TABS = [
  ['plan', 'Training plan'],
  ['business', 'Business information'],
  ['behaviour', 'Behaviour and rules'],
  ['versions', 'Version history'],
] as const
type Tab = (typeof TABS)[number][0]

/**
 * AI Messaging → AI Trainer: everything the owner teaches the AI sales agent, in one place. The plan and teaching by
 * chatting, the business's own answers (delivery, payment, returns), how the agent behaves, and the versions of
 * all of it: what is edited here is a draft until it is published, and customers are answered by the published one.
 */
export default function AiTrainerPage() {
  const [s, update] = useUrlState({ tab: '' })
  const wide = useMedia('(min-width: 1280px)')
  const view = useQuery({ queryKey: ['ai-settings'], queryFn: aiSettingsView })
  const setup = useQuery({ queryKey: ['ai-setup'], queryFn: aiSetupView, retry: false })
  if (view.isLoading || setup.isLoading) return <PageLoading />
  if (view.error) return <ErrorState error={view.error} onRetry={() => view.refetch()} />
  const v = view.data!
  const setupDone = !setup.data || !!setup.data.done_at
  // The business questions and the versions are for the people who set the agent up; others read how it behaves.
  const tabs = TABS.filter(([value]) => v.can_manage ? (value !== 'business' || (!setup.error && !!setup.data)) : value === 'behaviour')
  const asked = (s.tab === 'setup' ? 'business' : s.tab === 'settings' ? 'behaviour' : s.tab) || (v.can_manage ? (setupDone ? 'plan' : 'business') : 'behaviour')
  const tab = (tabs.some(([value]) => value === asked) ? asked : tabs[0][0]) as Tab
  // The plan has its own side column; beside the answers and the behaviour the test chat stays open.
  const panel = wide && v.can_manage && (tab === 'business' || tab === 'behaviour')

  return (
    <div className="space-y-4">
      <div className="space-y-0.5">
        <h1 className="flex items-center gap-2 text-lg font-medium"><GraduationCap className="size-5 shrink-0" /> AI Trainer</h1>
        <p className="text-sm text-muted-foreground">Teach your AI sales agent about your business and how to answer. Changes here are a draft: customers get the version you published.</p>
      </div>
      <div className="-mx-1 flex gap-1 overflow-x-auto border-b px-1 no-scrollbar" role="tablist" aria-label="AI Trainer">
        {tabs.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => update({ tab: value })}
            className={cn('-mb-px shrink-0 border-b-2 border-transparent px-2.5 py-2 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground sm:px-3', tab === value && 'border-primary font-medium text-foreground')}>
            {label}
          </button>
        ))}
      </div>
      {tab !== 'versions' && <PublishBar />}
      <div className={cn(panel && 'grid grid-cols-[minmax(0,1fr)_380px] items-start gap-4')}>
        <div className="@container min-w-0 space-y-4">
          {tab === 'plan' && <InboxTrainerPage embedded />}
          {tab === 'business' && <AiSetup />}
          {tab === 'behaviour' && <><TrainingConfigCard /><SettingsTab v={v} setupDone={setupDone} onSetup={() => update({ tab: 'business' })} /></>}
          {tab === 'versions' && <TrainingVersions />}
        </div>
        {panel && <aside className="sticky top-20 h-[calc(100dvh-6rem)] min-h-[480px] in-data-[phone-bar]:h-[calc(100dvh-11rem)]"><TestChat v={v} docked /></aside>}
      </div>
    </div>
  )
}
