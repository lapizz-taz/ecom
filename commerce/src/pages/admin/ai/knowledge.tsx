import { useQuery } from '@tanstack/react-query'
import { BookOpen } from 'lucide-react'
import { ErrorState } from '@/components/common/states'
import { TrainedImages } from '@/features/inbox/trained-images'
import { PublishBar } from '@/features/inbox/training-versions'
import { TrainingTab } from '@/pages/admin/inbox-assistant'
import { aiSettingsView } from '@/services/ai-assistant'
import { PageLoading } from '@/features/shell/page-skeletons'

/**
 * AI Messaging → AI Knowledge: what the AI sales agent answers from, besides the products themselves. The store's
 * products as the agent sees them, the answers the team approved, the questions it could not answer and the
 * business's own documents (FAQ, policies, size guides).
 */
export default function AiKnowledgePage() {
  const view = useQuery({ queryKey: ['ai-settings'], queryFn: aiSettingsView })
  if (view.isLoading) return <PageLoading />
  if (view.error) return <ErrorState error={view.error} onRetry={() => view.refetch()} />
  return (
    <div className="space-y-4">
      <div className="space-y-0.5">
        <h1 className="flex items-center gap-2 text-lg font-medium"><BookOpen className="size-5 shrink-0" /> AI Knowledge</h1>
        <p className="text-sm text-muted-foreground">Your products, your approved answers and your documents: what the agent may answer from. Prices, stock and delivery charges always come from your store.</p>
      </div>
      <PublishBar />
      <TrainingTab v={view.data!} />
      <TrainedImages />
    </div>
  )
}
