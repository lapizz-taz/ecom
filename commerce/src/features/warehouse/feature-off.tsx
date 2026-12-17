import { Power } from 'lucide-react'
import { Link } from 'react-router'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/auth-context'

/** A page switched off in Settings → Packing: what it is, and where to turn it on (for those who may change settings). */
export function FeatureOff({ title, what }: { title: string; what: string }) {
  const { can } = useAuth()
  return (
    <div className="space-y-4">
      <PageHeader title={title} />
      <div className="rounded-md border bg-card">
        <EmptyState icon={<Power />} title={`${title} is turned off`}
          description={can('settings.manage') ? `${what} Turn it on in Settings → Packing.` : `${what} Ask the owner or a manager to turn it on in Settings → Packing.`}
          action={can('settings.manage') && <Button size="sm" asChild><Link to="/admin/settings?tab=packing">Open Settings → Packing</Link></Button>} />
      </div>
    </div>
  )
}
