import { Building2, ChevronLeft, ChevronRight, ClipboardList, Inbox, MessageSquare, PackageCheck, PieChart, ShieldCheck, SlidersHorizontal, Tag, Truck, UserRound, Wallet } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { PageHeader } from '@/components/common/page-header'
import { useAuth } from '@/features/auth/auth-context'
import { AdvancedSettings } from '@/features/settings/advanced-settings'
import { DeliverySettings } from '@/features/settings/delivery-settings'
import { FinanceCategories } from '@/features/settings/finance-categories'
import { FraudSettings } from '@/features/settings/fraud-settings'
import { MerchantProfile } from '@/features/settings/merchant-profile'
import { NotificationSettings } from '@/features/settings/notification-settings'
import { OperationsSettings } from '@/features/settings/operations-settings'
import { OrderSourcesSettings } from '@/features/settings/order-sources'
import { PackingSettings } from '@/features/settings/packing-settings'
import { PaymentSettings } from '@/features/settings/payment-settings'
import { SettingsPanel } from '@/features/settings/setting-form'
import { StoreSettings } from '@/features/settings/store-settings'
import { cn } from '@/lib/utils'

interface Section { key: string; label: string; hint: string; icon: ReactNode; permission?: string; to?: string; render?: () => ReactNode }

const SECTIONS: Section[] = [
  { key: 'store', label: 'Business profile', hint: 'Name, logo, contact and address', icon: <Building2 />, render: () => <StoreSettings /> },
  { key: 'merchant', label: 'Merchant profile', hint: 'The owner and the business on paper', icon: <UserRound />, render: () => <MerchantProfile /> },
  { key: 'delivery', label: 'Delivery', hint: 'Zones, charges and free delivery', icon: <Truck />, render: () => <DeliverySettings /> },
  { key: 'payments', label: 'Payments', hint: 'How customers pay', icon: <Wallet />, render: () => <PaymentSettings /> },
  { key: 'fraud', label: 'Fraud & advance', hint: 'Courier checks and advance payment', icon: <ShieldCheck />, render: () => <FraudSettings /> },
  { key: 'operations', label: 'Orders & operations', hint: 'Numbers, approval and automation', icon: <ClipboardList />, render: () => <OperationsSettings /> },
  { key: 'notifications', label: 'Customer messages', hint: 'What customers are told, and when', icon: <MessageSquare />, render: () => <NotificationSettings /> },
  { key: 'sources', label: 'Order sources', hint: 'Where orders come from', icon: <Inbox />, render: () => <OrderSourcesSettings /> },
  { key: 'finance', label: 'Finance categories', hint: 'Income and expense categories', icon: <PieChart />, permission: 'finance.view', render: () => <FinanceCategories /> },
  { key: 'packing', label: 'Packing', hint: 'Packing mode and the warehouse map', icon: <PackageCheck />, render: () => <PackingSettings /> },
  { key: 'labels', label: 'Label builder', hint: 'Parcel labels and invoices', icon: <Tag />, to: '/admin/label-builder' },
  { key: 'advanced', label: 'Advanced', hint: 'Everything else', icon: <SlidersHorizontal />, render: () => <AdvancedSettings /> },
]

const href = (s: Section) => s.to ?? `/admin/settings?tab=${s.key}`

/*
 * Settings as one settings panel (12 Dec 2026, from the owner's reference picture): on a computer the sections stand in a
 * list with their icons on the left and the open one's settings on the right, each a row (its name on the left, the
 * control on the right, a hairline under it); on a phone the list comes first and a section opens on its own, with a way
 * back. Every section and setting is the same as before; ?tab= still opens one (links from elsewhere keep working).
 */
export default function SettingsPage() {
  const { can } = useAuth()
  const [params] = useSearchParams()
  const sections = SECTIONS.filter((s) => !s.permission || can(s.permission))
  const asked = params.get('tab')
  if (asked === 'labels') return <Navigate to="/admin/label-builder" replace />
  // ?tab=labels was the Label builder's tab: it opens the builder as before.
  const open = sections.find((s) => s.key === asked && s.render) ?? sections[0]
  const chosen = !!asked
  const description = can('settings.manage')
    ? 'Changes apply at once to checkout, fraud checks and automation. Every change is in the audit log.'
    : 'You can see the settings but not change them.'

  return (
    <div>
      <PageHeader title="Settings" description={description} className={cn(chosen && 'max-lg:hidden')} />

      {/* Phone and tablet: the list, then the section on its own. */}
      <div className="lg:hidden">
        {chosen ? (
          <div>
            <Link to="/admin/settings" className="mb-3 inline-flex h-9 items-center gap-1 rounded-md pr-2 text-sm text-muted-foreground hover:text-foreground">
              <ChevronLeft className="size-4" /> Settings
            </Link>
            <h1 className="text-xl font-medium tracking-[-0.01em]">{open.label}</h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">{open.hint}</p>
            <div className="settings-panel mt-4 overflow-hidden rounded-xl border bg-card">
              <SettingsPanel.Provider value>{open.render?.()}</SettingsPanel.Provider>
            </div>
          </div>
        ) : (
          <nav aria-label="Settings sections" className="overflow-hidden rounded-xl border bg-card">
            {sections.map((s) => (
              <Link key={s.key} to={href(s)}
                className="flex min-h-14 items-center gap-3 border-b border-separator px-4 py-2.5 last:border-b-0 active:bg-muted [&>svg:first-child]:size-[18px] [&>svg:first-child]:text-muted-foreground">
                {s.icon}
                <span className="min-w-0 flex-1">
                  <span className="block text-sm">{s.label}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{s.hint}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" />
              </Link>
            ))}
          </nav>
        )}
      </div>

      {/* Computer: one panel, the list on the left, the section's rows on the right. */}
      <div className="hidden overflow-hidden rounded-xl border bg-card lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="flex flex-col gap-0.5 border-r border-separator bg-muted/30 p-2">
          {sections.map((s) => {
            const active = s.key === open.key
            return (
              <Link key={s.key} to={href(s)} aria-current={active ? 'page' : undefined}
                className={cn('flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors [&>svg]:size-4 [&>svg]:shrink-0',
                  active ? 'bg-background font-medium text-foreground shadow-[0_0_0_1px_var(--color-separator)]' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
                {s.icon}<span className="truncate">{s.label}</span>
              </Link>
            )
          })}
        </nav>
        <section className="settings-panel min-w-0" aria-labelledby="settings-section-title">
          <header className="border-b border-separator px-7 py-5">
            <h2 id="settings-section-title" className="text-[17px] font-medium tracking-[-0.01em]">{open.label}</h2>
            <p className="mt-0.5 text-[13px] text-muted-foreground">{open.hint}</p>
          </header>
          <SettingsPanel.Provider value>{open.render?.()}</SettingsPanel.Provider>
        </section>
      </div>
    </div>
  )
}
