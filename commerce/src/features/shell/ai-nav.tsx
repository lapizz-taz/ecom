import {
  BadgeDollarSign, BarChart3, BookOpen, Bot, Boxes, Building2, CalendarClock, ChartNoAxesCombined, Coins, Contact, Filter, GraduationCap, History, Inbox, LayoutDashboard,
  MessageCircleReply, Package, Plug, Power, Receipt, Send, Settings, ShoppingBag, Store, Target, Ticket, TrendingUp, UserCheck, UserPlus, Users, UsersRound, Wand2, Workflow,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { type Access, hasAccess, MESSAGING_SETUP } from '@/lib/access'
import type { NavCounts } from './nav-config'
import { BrandLogo } from '@/components/brand/brand-logo'
import { LogoMark } from '@/components/brand/logo'

/**
 * AI Messaging: a workspace of its own, apart from the normal Messaging menu. Its menu is ten rows: the dashboard,
 * Unified Inbox (the inbox itself, filling the page; added 9 Dec 2026 at the owner's word, as in the main menu),
 * AI Agent Builder (managers; 12 Dec 2026), AI Controls and Version Control (managers; 11 Dec 2026), and five groups that open to show their pages (since 9 Dec 2026, at the owner's word: the flat list of 22 pages was
 * too long). Every page is still in it, under the group it was listed with; Credits sits with Billing under Settings.
 * On a computer (11 Dec 2026, at the owner's word, like LazyChat's Conversation menu) the menu lists the groups and the
 * open group's pages stand in a panel of their own beside it (AiPagesPanel in sidebar.tsx); on a phone they open under the row.
 */
export interface AiNavItem {
  label: string
  to: string
  icon: ReactNode
  permission?: Access
  /** A count beside the page's name (Unified Inbox: the chats that wait for a person). */
  badge?: (c: NavCounts) => number | undefined
}

export interface AiNavGroup {
  label: string
  /** The group's own icon, on its row (its pages are listed by name only). */
  icon: ReactNode
  items: AiNavItem[]
}

export const AI_HOME = '/admin/ai'

/** Who may open the workspace: managers, and staff who work with both chats and orders. */
export const AI_WORKSPACE: Access = MESSAGING_SETUP

const MANAGE: Access = 'inbox.manage'

export const AI_NAV: AiNavGroup[] = [
  {
    // One page: a group with a single page is a plain link, not a row that opens.
    label: 'Dashboard', icon: <LayoutDashboard />,
    items: [{ label: 'Dashboard', to: AI_HOME, icon: <LayoutDashboard /> }],
  },
  {
    // The same Unified Inbox as under Messaging in the main menu (the AI assistant's lists), without leaving the workspace.
    label: 'Unified Inbox', icon: <Inbox />,
    items: [{
      label: 'Unified Inbox', to: `${AI_HOME}/inbox`, icon: <Inbox />,
      badge: (c) => (c.ai && c.ai.ORDER_REQUEST + c.ai.UNREPLIED + (c.ai.PREORDER ?? 0) + (c.ai.PAYMENT ?? 0) + c.ai.TICKET) || undefined,
    }],
  },
  {
    // Tickets right under Unified Inbox (1 Jan 2027, the owner's word): problems customers report, worked to fixed.
    label: 'Tickets', icon: <Ticket />,
    items: [{ label: 'Tickets', to: `${AI_HOME}/tickets`, icon: <Ticket />, badge: (c) => c.ai?.TICKET || undefined }],
  },
  {
    // The AI sales agent set up by chatting, with Auto-Train from the team's own replies (12 Dec 2026, at the owner's word).
    label: 'AI Agent Builder', icon: <Wand2 />,
    items: [{ label: 'AI Agent Builder', to: `${AI_HOME}/builder`, icon: <Wand2 />, permission: MANAGE }],
  },
  {
    // Fullfilio AI on and off, how it replies and how it shows products, on one page (11 Dec 2026, at the owner's word).
    label: 'AI Controls', icon: <Power />,
    items: [{ label: 'AI Controls', to: `${AI_HOME}/controls`, icon: <Power />, permission: MANAGE }],
  },
  {
    // The training's versions on a page of their own (11 Dec 2026, at the owner's word): which version customers get,
    // Publish, every saved version, and the trash (a trashed version is deleted after 14 days).
    label: 'Version Control', icon: <History />,
    items: [{ label: 'Version Control', to: `${AI_HOME}/versions`, icon: <History />, permission: MANAGE }],
  },
  {
    label: 'AI Sales Agent', icon: <Bot />,
    items: [
      { label: 'AI Trainer', to: `${AI_HOME}/trainer`, icon: <GraduationCap /> },
      // Was "Chat Reply" (renamed 12 Dec 2026, at the owner's word): the test chat with the shop's own assistant.
      { label: 'Fullfilio AI', to: `${AI_HOME}/chat-reply`, icon: <LogoMark className="size-4 rounded-[4px] dark:ring-0" /> },
      { label: 'Comment Reply', to: `${AI_HOME}/comment-reply`, icon: <MessageCircleReply /> },
      { label: 'Meta Ads', to: `${AI_HOME}/meta-ads`, icon: <BrandLogo brand="meta" size={16} decorative /> },
      { label: 'Meta Conversation', to: `${AI_HOME}/meta-conversations`, icon: <BrandLogo brand="messenger" size={16} decorative /> },
      { label: 'AI Knowledge', to: `${AI_HOME}/knowledge`, icon: <BookOpen /> },
      { label: 'AI Product Map', to: `${AI_HOME}/product-map`, icon: <Boxes /> },
    ],
  },
  {
    label: 'Sales Funnel', icon: <Target />,
    items: [
      { label: 'Performance', to: `${AI_HOME}/performance`, icon: <ChartNoAxesCombined />, permission: MANAGE },
      { label: 'Lead Center', to: `${AI_HOME}/leads`, icon: <Target /> },
      { label: 'Orders', to: `${AI_HOME}/orders`, icon: <ShoppingBag /> },
      { label: 'Auto Funnel', to: `${AI_HOME}/auto-funnel`, icon: <Workflow /> },
    ],
  },
  {
    label: 'Growth', icon: <TrendingUp />,
    items: [
      { label: 'Contacts', to: `${AI_HOME}/contacts`, icon: <Contact /> },
      { label: 'Segments', to: `${AI_HOME}/segments`, icon: <Filter />, permission: MANAGE },
      { label: 'Broadcast', to: `${AI_HOME}/broadcast`, icon: <Send />, permission: MANAGE },
      { label: 'Reports', to: `${AI_HOME}/reports`, icon: <BarChart3 />, permission: MANAGE },
    ],
  },
  {
    label: 'My Team', icon: <UsersRound />,
    items: [
      { label: 'Team Overview', to: `${AI_HOME}/team`, icon: <UsersRound />, permission: MANAGE },
      { label: 'Agent Assignment', to: `${AI_HOME}/assignment`, icon: <UserCheck />, permission: MANAGE },
      { label: 'Team Performance', to: `${AI_HOME}/team-performance`, icon: <Users />, permission: MANAGE },
    ],
  },
  {
    label: 'Settings', icon: <Settings />,
    items: [
      { label: 'Business Settings', to: `${AI_HOME}/business`, icon: <Building2 />, permission: MANAGE },
      { label: 'Credits', to: `${AI_HOME}/credits`, icon: <Coins />, permission: MANAGE },
      { label: 'Billing', to: `${AI_HOME}/billing`, icon: <Receipt />, permission: MANAGE },
    ],
  },
]

/**
 * A business on an AI Messaging plan (SQL 69, 27 Dec 2026, the owner's word: "those who take only AI Messaging see only
 * the AI Messaging dashboard") has no main menu: the pages it needs to set itself up are this group of the workspace.
 */
export const AI_ONLY_GROUP: AiNavGroup = {
  label: 'Your store', icon: <Store />,
  items: [
    { label: 'Pages and chats', to: '/admin/inbox/channels', icon: <Plug />, permission: MESSAGING_SETUP },
    { label: 'Shopify or WooCommerce', to: '/admin/channels', icon: <Store />, permission: 'settings.view' },
    { label: 'Products', to: '/admin/products', icon: <Package />, permission: 'products.view' },
    { label: 'Team', to: '/admin/users', icon: <UserPlus />, permission: 'users.manage' },
    { label: 'Plan and billing', to: '/admin/settings/billing', icon: <Receipt />, permission: 'settings.view' },
  ],
}

const groupsFor = (aiOnly: boolean) => (aiOnly ? [...AI_NAV, AI_ONLY_GROUP] : AI_NAV)

/** The whole menu before the AI is set up (12 Dec 2026, at the owner's word): its turn-on page, nothing else. */
export const AI_LOCKED_GROUP: AiNavGroup = {
  label: 'Fullfilio AI', icon: <LogoMark className="size-4 rounded-[4px] dark:ring-0" />,
  items: [{ label: 'Fullfilio AI', to: AI_HOME, icon: <LogoMark className="size-4 rounded-[4px] dark:ring-0" /> }],
}

/** Icons kept for pages that show them outside the menu (the dashboard's shortcuts). */
export const AI_ICONS = { orders: <ShoppingBag />, bookings: <CalendarClock />, money: <BadgeDollarSign /> }

export const inAiWorkspace = (pathname: string) => pathname === AI_HOME || pathname.startsWith(`${AI_HOME}/`)

/** The workspace menu one person sees: the pages they may open, groups without any left out. */
export function visibleAiNav(can: (permission: string) => boolean, aiOnly = false): AiNavGroup[] {
  return groupsFor(aiOnly).map((g) => ({ ...g, items: g.items.filter((i) => hasAccess(can, i.permission)) })).filter((g) => g.items.length)
}

/** The workspace page that is open: the longest link the address starts with. */
export function currentAiLink(pathname: string, aiOnly = false): string | null {
  const links = groupsFor(aiOnly).flatMap((g) => g.items.map((i) => i.to))
  return links.filter((to) => pathname === to || (to !== AI_HOME && pathname.startsWith(`${to}/`))).sort((a, b) => b.length - a.length)[0] ?? null
}

/** The group the open page is listed in (the group that is open when the menu is first shown). */
export function currentAiGroup(pathname: string, aiOnly = false): string | null {
  const here = currentAiLink(pathname, aiOnly)
  return here ? groupsFor(aiOnly).find((g) => g.items.some((i) => i.to === here))?.label ?? null : null
}
