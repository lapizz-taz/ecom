import {
  Activity, Banknote, BarChart3, Bot, Bug, CreditCard, Database, Globe2, HeartPulse, Landmark, LayoutDashboard, LifeBuoy, type LucideIcon, Megaphone, Plug, ScrollText,
  Radio, Receipt, Settings2, ShieldCheck, Siren, Store, ToggleRight, UsersRound, Wallet, Workflow,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { brandIcon } from '@/components/brand/brand-logo'

export interface PlatformNavItem {
  module: string
  label: string
  to: string
  /** A lucide icon, or an official logo for a service that has one (brandIcon). */
  icon: LucideIcon | ((p: { className?: string }) => ReactNode)
}

/** The Super Admin sidebar, in the agreed order. */
export const PLATFORM_NAV: PlatformNavItem[] = [
  { module: 'overview', label: 'Overview', to: '/super-admin', icon: LayoutDashboard },
  { module: 'merchants', label: 'Merchants', to: '/super-admin/merchants', icon: Store },
  { module: 'merchants', label: 'Store Health', to: '/super-admin/store-health', icon: HeartPulse },
  { module: 'merchants', label: 'Live & Capacity', to: '/super-admin/live', icon: Radio },
  { module: 'merchants', label: 'Domains', to: '/super-admin/domains', icon: Globe2 },
  { module: 'employees', label: 'Employees & Roles', to: '/super-admin/employees', icon: UsersRound },
  { module: 'subscriptions', label: 'Subscriptions & Plans', to: '/super-admin/subscriptions', icon: CreditCard },
  { module: 'subscriptions', label: 'Billing & Payments', to: '/super-admin/billing', icon: Receipt },
  { module: 'subscriptions', label: 'Fullfilio Payments', to: '/super-admin/subscriptions?tab=payments', icon: Banknote },
  { module: 'finance', label: 'Income & Expenses', to: '/super-admin/finance', icon: Landmark },
  { module: 'credits', label: 'Credits & Wallets', to: '/super-admin/credits', icon: Wallet },
  { module: 'sms', label: 'SMS Management', to: '/super-admin/sms', icon: brandIcon('sms') },
  { module: 'bd_courier', label: 'BD Courier Integration', to: '/super-admin/bd-courier', icon: brandIcon('courier-history') },
  { module: 'integrations', label: 'Other Integrations', to: '/super-admin/integrations', icon: Plug },
  { module: 'features', label: 'Features & Access', to: '/super-admin/features', icon: ToggleRight },
  { module: 'support', label: 'Support & Issues', to: '/super-admin/support', icon: LifeBuoy },
  { module: 'support', label: 'AI Chats', to: '/super-admin/ai-chats', icon: Bot },
  { module: 'pbx', label: 'Cloud Calling', to: '/super-admin/pbx', icon: brandIcon('cloud-calling') },
  { module: 'usage', label: 'Usage & Analytics', to: '/super-admin/usage', icon: BarChart3 },
  { module: 'automation', label: 'Automation Rules', to: '/super-admin/automation', icon: Workflow },
  { module: 'health', label: 'System Health', to: '/super-admin/health', icon: Activity },
  { module: 'health', label: 'Error Tracker', to: '/super-admin/errors', icon: Bug },
  { module: 'incidents', label: 'Incident Management', to: '/super-admin/incidents', icon: Siren },
  { module: 'notifications', label: 'Notifications', to: '/super-admin/notifications', icon: Megaphone },
  { module: 'audit', label: 'Audit Logs', to: '/super-admin/audit', icon: ScrollText },
  { module: 'security', label: 'Security Center', to: '/super-admin/security', icon: ShieldCheck },
  { module: 'data', label: 'Data Management', to: '/super-admin/data', icon: Database },
  { module: 'settings', label: 'Global Settings', to: '/super-admin/settings', icon: Settings2 },
]

export const MERCHANT_STATUS = {
  ONBOARDING: { label: 'Onboarding', variant: 'info' },
  ACTIVE: { label: 'Active', variant: 'success' },
  SUSPENDED: { label: 'Suspended', variant: 'warning' },
  CLOSED: { label: 'Closed', variant: 'neutral' },
} as const
