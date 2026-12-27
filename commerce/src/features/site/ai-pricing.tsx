import { Check } from 'lucide-react'
import { Link } from 'react-router'
import { cn } from '@/lib/utils'
import type { SignupAddon, SignupPlan } from '@/services/onboarding'

const taka = (n: number) => `৳${Number(n).toLocaleString('en-IN')}`

/** How much less the add-on costs than the same plan on its own, in whole percent (0 when it is not cheaper). */
export function addonSaving(addonPrice: number, planPrice: number | undefined): number {
  if (!planPrice || planPrice <= 0) return 0
  const s = Math.round((1 - Number(addonPrice) / Number(planPrice)) * 100)
  return s > 0 ? s : 0
}

/** What every AI Messaging plan does; each line is a feature in the app. */
export const AI_INCLUDES = [
  'Answers on Messenger, Instagram and WhatsApp',
  'Bangla, Banglish or English, as the customer writes',
  'Shows products with photos and prices',
  'Takes the order in the chat',
  'Tracks the customer\'s own orders',
  'Replies to comments and removes bad ones',
  'Unified Inbox, with your team taking over any chat',
  'Learns from your team\'s own replies',
]

/**
 * The AI Messaging plans (SQL 69): the price on its own, and the add-on price with an Order Management plan when the
 * platform has set one. Shared by the home page's pricing and the AI Messaging page.
 */
export function AiPlanCards({ plans, addons, loading }: { plans: SignupPlan[]; addons: SignupAddon[]; loading?: boolean }) {
  const ai = plans.filter((p) => p.product === 'AI')
  const highlight = ai.length > 1 ? ai[ai.length - 1].code : ai[0]?.code
  return (
    <div className={cn('grid gap-4', ai.length >= 2 ? 'md:grid-cols-2' : '')}>
      {loading && [0, 1].map((i) => <div key={i} className="h-80 rounded-2xl border border-(--s-line) bg-(--s-tint)" />)}
      {ai.map((p) => {
        const addon = addons.find((a) => a.plan_code === p.code)
        const replies = p.limits?.ai_replies
        const on = p.code === highlight
        return (
          <div key={p.code} className={cn('flex flex-col rounded-2xl border p-6', on ? 'border-(--s-accent)/60 bg-(--s-card) shadow-(--s-card-shadow) ring-1 ring-(--s-accent)/30' : 'border-(--s-line) bg-(--s-card) shadow-(--s-card-shadow)')}>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[15px] font-medium">{p.name}</p>
              {replies ? <span className="font-mono text-[12px] text-(--s-muted)">{Number(replies).toLocaleString('en-IN')} AI replies a month</span> : null}
            </div>
            <p className="mt-4"><span className="text-[36px] font-medium tracking-tight tabular-nums">{taka(p.price)}</span><span className="text-[13px] text-(--s-muted)"> / month on its own</span></p>
            {addon && (
              <p className="mt-2 text-[13px] text-(--s-accent)">{taka(addon.price)} / month added to an Order Management plan{addonSaving(addon.price, p.price) > 0 && ` (${addonSaving(addon.price, p.price)}% less)`}</p>
            )}
            {p.description && <p className="mt-2 text-[13px] text-(--s-muted)">{p.description}</p>}
            <ul className="mt-6 flex-1 space-y-2 text-[13px] text-(--s-fg2)">
              {AI_INCLUDES.map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-(--s-accent)" strokeWidth={1.75} />{f}</li>)}
            </ul>
            <Link to={`/start?plan=${encodeURIComponent(p.code)}`}
              className={cn('mt-6 rounded-[7px] px-4 py-2.5 text-center text-sm font-medium btn-3d', on ? 'bg-(--s-cta) text-(--s-cta-fg) hover:bg-(--s-cta-hover) btn-3d-site' : 'border border-(--s-line-strong) text-(--s-fg2) hover:bg-(--s-tint) btn-3d-site-ghost')}>Choose {p.name}</Link>
          </div>
        )
      })}
    </div>
  )
}

/** One line under the Order Management plans: AI Messaging can be added to any of them. */
export function AiAddonLine({ addons, plans = [] }: { addons: SignupAddon[]; plans?: SignupPlan[] }) {
  const ai = addons.filter((a) => a.product === 'AI')
  if (!ai.length) return null
  // One figure when every add-on saves the same share against its own plan.
  const savings = [...new Set(ai.map((a) => addonSaving(a.price, plans.find((p) => p.code === a.plan_code)?.price)))]
  const saving = savings.length === 1 ? savings[0] : 0
  return (
    <div className="mt-6 flex flex-col items-start justify-between gap-3 rounded-2xl border border-(--s-line) bg-(--s-panel) px-5 py-4 sm:flex-row sm:items-center">
      <p className="text-[13px] text-(--s-fg2)">
        <span className="font-medium text-(--s-fg)">Add AI Messaging to any plan{saving > 0 && `, ${saving}% less than on its own`}</span>{' '}
        {ai.map((a, i) => <span key={a.code}>{i > 0 && ' · '}{a.name} {taka(a.price)} / month</span>)}
      </p>
      <Link to="/ai-messaging" className="shrink-0 text-[13px] font-medium text-(--s-accent) hover:underline">What AI Messaging does</Link>
    </div>
  )
}
