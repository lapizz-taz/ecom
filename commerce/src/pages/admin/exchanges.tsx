import { useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Can } from '@/components/common/permission-gate'
import { PageHeader } from '@/components/common/page-header'
import { Button } from '@/components/ui/button'
import { ExchangesPanel, NewExchangeDialog } from '@/features/orders/exchanges-panel'

// Approved Orders → Exchanges: every exchange of a delivered order, from making it to receiving what came back.
export default function ExchangesPage() {
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        className="mb-1 flex-row items-center justify-between gap-2 sm:mb-5 sm:items-end"
        title="Exchanges"
        description={<span className="hidden sm:inline">The customer wants another size or product: make the exchange, book it, receive what comes back.</span>}
        actions={<Can permission="orders.create"><Button size="sm" onClick={() => setCreating(true)}><Plus /> New exchange</Button></Can>}
      />
      <ExchangesPanel onNew={() => setCreating(true)} />
      {creating && <NewExchangeDialog open onOpenChange={setCreating} onDone={() => void queryClient.invalidateQueries({ queryKey: ['exchanges'] })} />}
    </div>
  )
}
