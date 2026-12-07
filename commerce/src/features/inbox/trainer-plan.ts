// AI Trainer → Your setup plan: the steps of a customer's journey, what customers often ask at each, and what the
// store has set up for it (from ai_trainer_view's facts), with where to do each thing. The readiness is the share
// of the needed checks that are done (the optional ones are shown, not counted).
import type { TrainerFacts } from '@/services/ai-trainer'

export type StageId = 'hello' | 'product' | 'delivery' | 'payment' | 'order' | 'after_order' | 'other' | 'not_bought' | 'comments' | 'before_live' | 'turn_on'

export interface PlanCheck { id: string; label: string; done: boolean; to: string; optional?: boolean; note?: string }
export interface PlanStage { id: StageId; title: string; asks: string[]; checks: PlanCheck[]; done: number; total: number }

const SETUP = '/admin/inbox/assistant?tab=setup'
const SETTINGS = '/admin/inbox/assistant?tab=settings'
const TRAINING = '/admin/inbox/assistant?tab=training'

export function trainerPlan(f: TrainerFacts): { stages: PlanStage[]; readiness: number; done: number; total: number } {
  const k = new Set(f.knowledge)
  const described = f.products ? f.products_described / f.products : 0
  const raw: Array<Omit<PlanStage, 'done' | 'total'>> = [
    { id: 'hello', title: 'Says hello or comes from an ad', asks: ['Hi', 'Assalamualaikum', 'Is this available?'], checks: [
      { id: 'voice', label: 'An example reply in your shop\'s voice', done: k.has('style_example'), to: SETUP },
      { id: 'welcome', label: 'A welcome for new chats', done: f.welcome_automation, to: '/admin/inbox/automations', optional: true },
      { id: 'ads', label: 'Knows which ad or post a chat came from', done: true, to: '/admin/inbox/automations', note: 'Works by itself' },
    ] },
    { id: 'product', title: 'Asks about a product', asks: ['Price koto?', 'Ki ki color ache?', 'Size ki ki ache?'], checks: [
      { id: 'sells', label: 'What you sell', done: k.has('sells'), to: SETUP },
      { id: 'products', label: 'Products in your catalog', done: f.products > 0, to: '/admin/products' },
      { id: 'map', label: 'Product groups with the words customers use', done: f.map_groups > 0, to: '/admin/inbox/product-map' },
      { id: 'photos', label: 'Product photos described, for photo questions', done: f.products > 0 && described >= 0.5, to: TRAINING, optional: true,
        note: f.products ? `${f.products_described} of ${f.products}` : undefined },
    ] },
    { id: 'delivery', title: 'Asks about delivery', asks: ['Delivery charge koto?', 'Dhakar baire koto din lage?'], checks: [
      { id: 'zones', label: 'Delivery charges by area', done: f.delivery_zones > 0, to: SETUP },
      { id: 'no_delivery', label: 'Places you do not deliver to', done: k.has('no_delivery'), to: SETUP, optional: true },
    ] },
    { id: 'payment', title: 'Asks how to pay', asks: ['Cash on delivery ache?', 'bKash e advance dite hobe?'], checks: [
      { id: 'payment', label: 'Payment methods', done: k.has('payment_methods'), to: SETUP },
      { id: 'advance', label: 'When an advance is needed', done: k.has('advance_rule') || k.has('advance_note'), to: SETUP, optional: true },
    ] },
    { id: 'order', title: 'Wants to order', asks: ['Ami order korte chai', 'Kivabe order korbo?'], checks: [
      { id: 'take', label: 'Takes orders in the chat', done: f.can_take_orders, to: SETTINGS },
      { id: 'after', label: f.order_after === 'CONFIRM' ? 'Its orders are approved at once' : 'Its orders go to Web Orders for your team to call', done: true, to: SETTINGS },
      { id: 'preorder', label: 'Pre-orders for products that run out', done: k.has('preorder'), to: SETUP, optional: true },
    ] },
    { id: 'after_order', title: 'After the order', asks: ['Amar order kothay?', 'Kobe pabo?', 'Address change korte chai'], checks: [
      { id: 'track', label: 'Tracks orders', done: f.can_track_orders, to: SETTINGS },
      { id: 'change', label: 'Changes orders before they are packed', done: f.can_change_orders, to: SETTINGS, optional: true },
    ] },
    { id: 'other', title: 'Other questions', asks: ['Return kora jabe?', 'Hate niye dekhe nite parbo?', 'Gift wrap hobe?'], checks: [
      { id: 'returns', label: 'Returns and exchanges', done: k.has('return_days'), to: SETUP },
      { id: 'answers', label: 'At least 5 approved answers', done: f.approved_answers >= 5, to: TRAINING, note: `${f.approved_answers} now` },
      { id: 'open', label: 'Opening the parcel before paying', done: k.has('open_parcel'), to: SETUP, optional: true },
      { id: 'docs', label: 'Your own documents (FAQ, size guide)', done: f.documents > 0, to: TRAINING, optional: true },
    ] },
    { id: 'not_bought', title: 'Did not buy', asks: ['Pore janabo', 'Dam onek beshi', '(no answer)'], checks: [
      { id: 'follow', label: 'A follow-up for chats that went quiet', done: f.follow_up || f.no_reply_automation, to: '/admin/inbox/auto-replies?tab=follow-up' },
    ] },
    { id: 'comments', title: 'Comments on your posts', asks: ['Price?', 'Inbox plz', '(a bad word)'], checks: [
      { id: 'removal', label: 'Comments with bad words are removed', done: f.comment_removal, to: '/admin/inbox/comment-replies' },
      { id: 'replies', label: 'Replies to comments, in public or private', done: f.comment_public || f.comment_private, to: '/admin/inbox/comment-replies' },
    ] },
    { id: 'before_live', title: 'Before you go live', asks: [], checks: [
      { id: 'tried', label: 'Tried it in Test your assistant', done: f.preview_runs_30d > 0, to: '/admin/inbox/assistant' },
      { id: 'check', label: 'Full check scored 70 or more', done: (f.last_check?.score ?? 0) >= 70, to: '#full-check',
        note: f.last_check ? `Last: ${f.last_check.score}` : undefined },
      { id: 'assignee', label: 'Who gets the chats it hands over', done: f.handoff_assignee, to: SETUP, optional: true },
      { id: 'missed', label: 'Questions it could not answer, taught', done: f.unanswered_14d === 0, to: TRAINING, optional: true,
        note: f.unanswered_14d ? `${f.unanswered_14d} in 14 days` : undefined },
    ] },
    { id: 'turn_on', title: 'Turn it on for customers', asks: [], checks: [
      { id: 'model', label: 'The AI model is connected', done: f.platform_ready, to: '/admin/support', note: f.platform_ready ? undefined : 'Fullfilio support does this' },
      { id: 'setup', label: 'Setup finished', done: f.setup_done, to: SETUP },
      { id: 'on', label: 'On for your channels', done: f.ai_on && f.ai_channels > 0, to: SETTINGS },
    ] },
  ]
  const stages = raw.map((s) => {
    const needed = s.checks.filter((c) => !c.optional)
    return { ...s, done: needed.filter((c) => c.done).length, total: needed.length }
  })
  const done = stages.reduce((n, s) => n + s.done, 0)
  const total = stages.reduce((n, s) => n + s.total, 0)
  return { stages, readiness: total ? Math.round((done / total) * 100) : 0, done, total }
}

export const STAGE_TITLE: Record<string, string> = {
  hello: 'Says hello', product: 'A product', delivery: 'Delivery', payment: 'Payment', order: 'Wants to order', after_order: 'After the order',
  other: 'Other questions', not_bought: 'Did not buy', comments: 'Comments', before_live: 'Before going live', turn_on: 'Turning it on', unanswered: 'Could not answer before',
}
