import { History } from 'lucide-react'
import { PageHead } from '@/features/ai-messaging/parts'
import { TrainingVersions } from '@/features/inbox/training-versions'

/**
 * AI Messaging → Version Control (11 Dec 2026, at the owner's word: "new tab version control, and there will be a
 * trash option"): which version of the training customers are answered from, Publish, every saved version (open,
 * compare, test, restore, rename), and the trash. A version moved to the trash waits there 14 days, can be put back
 * any time before that, and is then deleted for good; the version customers get can never be trashed.
 */
export default function AiVersionsPage() {
  return (
    <div className="space-y-4">
      <PageHead icon={<History />} title="Version Control"
        description="Every version of your AI training: publish one, go back to an older one, or move the ones you no longer need to the trash." />
      <TrainingVersions />
    </div>
  )
}
