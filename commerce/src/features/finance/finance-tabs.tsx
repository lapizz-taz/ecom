import { type SectionTab, SectionTabs } from '@/components/common/section-tabs'

/** Every finance page, as tabs on each of them (the menu keeps the main ones; the rest are found here and by name). */
export const FINANCE_TABS: SectionTab[] = [
  { label: 'Dashboard', to: '/admin/finance' },
  { label: 'COD wallet', to: '/admin/finance/cod-wallet' },
  { label: 'Income & expense', to: '/admin/finance/income-expense' },
  { label: 'Accounts & bank', to: '/admin/finance/accounts' },
  { label: 'Cash flow', to: '/admin/finance/cash-flow' },
  { label: 'Profit & loss', to: '/admin/finance/profit-loss' },
  { label: 'Refunds', to: '/admin/finance/refunds' },
]

export function FinanceTabs() {
  return <SectionTabs tabs={FINANCE_TABS} label="Finance pages" />
}
