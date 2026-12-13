import { useQuery } from '@tanstack/react-query'
import { BellRing, Truck } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { PageHeader } from '@/components/common/page-header'
import { SectionTabs } from '@/components/common/section-tabs'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/auth-context'
import { useMerchantFeatures } from '@/features/billing/use-features'
import { approvals, ownDeliverySettings } from '@/services/own-delivery'
import { FULLFILIO_DELIVERY, useTurnOnOwnDelivery } from './turn-on'

export const OD = '/admin/own-delivery'

const TABS = [
  { label: 'Overview', to: OD },
  { label: 'Parcels', to: `${OD}/parcels` },
  { label: 'Approvals', to: `${OD}/approvals`, permission: 'own_delivery.view' },
  { label: 'Dispatch', to: `${OD}/dispatch`, permission: 'own_delivery.dispatch' },
  { label: 'Runs', to: `${OD}/runs` },
  { label: 'Riders', to: `${OD}/riders` },
  { label: 'Returns', to: `${OD}/returns` },
  { label: 'Cash', to: `${OD}/cash`, permission: 'own_delivery.cash' },
  { label: 'Reports', to: `${OD}/reports` },
  { label: 'Settings', to: `${OD}/settings` },
]

/** The business's Own Delivery settings; asked only once the platform has the feature on for this business. */
export function useOwnDelivery() {
  const features = useMerchantFeatures()
  const on = features.isOn('own_delivery')
  const q = useQuery({ queryKey: ['own-delivery', 'settings'], queryFn: ownDeliverySettings, enabled: on, staleTime: 60_000 })
  return { ...q, featureOn: on, isLoading: features.loading || (on && q.isLoading) }
}

/** Requests waiting for the office, refreshed every 10 seconds while a page is open. */
export function usePendingApprovals(enabled = true) {
  return useQuery({ queryKey: ['own-delivery', 'approvals', 'PENDING'], queryFn: () => approvals('PENDING'), enabled, refetchInterval: 10_000 })
}

/**
 * Every Own Delivery page: the title, the row of its pages and, for dispatch staff, a notice while riders wait for
 * approval. Until the business switches Own Delivery on, the pages say so (the Settings page itself stays open).
 */
export function OdPage({ title, description, actions, children, wide }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  const { can } = useAuth()
  const { pathname } = useLocation()
  const settings = useOwnDelivery()
  const onSettings = pathname.replace(/\/+$/, '') === `${OD}/settings`
  const active = !!settings.data?.active
  const pending = usePendingApprovals(active && can('own_delivery.dispatch') && !pathname.startsWith(`${OD}/approvals`))
  const brand = settings.data?.brand_name
  const turnOn = useTurnOnOwnDelivery()

  let body: ReactNode = children
  if (settings.isLoading) body = <LoadingState />
  else if (settings.error) body = <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
  else if (!active && (!onSettings || !settings.featureOn)) {
    body = (
      <EmptyState icon={<Truck />} title={settings.data?.feature ? 'Own Delivery is switched off' : 'Own Delivery is not available yet'}
        description={settings.data?.feature
          ? `One click turns on ${FULLFILIO_DELIVERY} with everything set up. Then add your riders.`
          : 'Fullfilio has not switched Own Delivery on for this business yet.'}
        action={settings.data?.feature && can('own_delivery.manage')
          ? <Button size="sm" onClick={() => turnOn.mutate(settings.data)} disabled={turnOn.isPending}>{turnOn.isPending ? 'Turning on…' : 'Turn on'}</Button>
          : undefined} />
    )
  }

  return (
    <div className={wide ? 'space-y-4' : 'mx-auto max-w-6xl space-y-4'}>
      <PageHeader title={title} description={description ?? (brand ? `Own Delivery · ${brand}` : 'Own Delivery')} actions={actions} className="mb-2" />
      <SectionTabs tabs={TABS} label="Own Delivery pages" active={pathname.startsWith(`${OD}/parcels/`) ? `${OD}/parcels` : undefined} />
      {(pending.data?.pending ?? 0) > 0 && (
        <Link to={`${OD}/approvals`} className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 hover:bg-amber-100">
          <BellRing className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">{pending.data!.pending === 1 ? 'A rider is waiting for approval' : `${pending.data!.pending} riders are waiting for approval`}</span>
          <span className="font-medium">Review</span>
        </Link>
      )}
      {body}
    </div>
  )
}
