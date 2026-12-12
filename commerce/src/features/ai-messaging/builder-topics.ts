// AI Agent Builder: the questions it offers. Each is a part of the setup, offered only while it is not set up yet
// (the owner: "which are not set up, it will show only that one"). When everything is set up, a few general ones
// stay, for changing things later.
import type { AiSettingsView, AiSetupView } from '@/services/ai-assistant'

export interface BuilderTopic { id: string; label: string; prompt: string; done: boolean; required?: boolean }

const has = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== '')

export function builderTopics(setup: AiSetupView | null, v: AiSettingsView): BuilderTopic[] {
  const k = setup?.knowledge ?? {}
  const zones = setup?.delivery.zones ?? []
  const s = v.settings
  return [
    { id: 'sells', label: 'What you sell', required: true, prompt: 'Help me tell the AI what my shop sells.', done: has(k.sells) },
    { id: 'delivery', label: 'Delivery charges and time', required: true,
      prompt: 'Help me set my inside Dhaka and outside Dhaka delivery charges and delivery time.',
      done: zones.length > 0 && zones.some((z) => has(z.estimated_days)) },
    { id: 'payment', label: 'Cash on delivery and advance', required: true,
      prompt: 'Help me set my cash on delivery rules and when an advance payment is needed.', done: has(k.payment_methods) },
    { id: 'returns', label: 'Returns and exchanges', required: true, prompt: 'Help me set my return and exchange policy.',
      done: k.return_days !== undefined && k.return_days !== null },
    { id: 'voice', label: 'Reply language and your shop’s voice', prompt: 'Help me choose the reply language and how my shop talks to customers.', done: has(k.style_example) },
    { id: 'answers', label: 'Questions customers ask most', prompt: 'Help me add the questions my customers ask most, with my answers.', done: v.examples >= 5 },
    { id: 'greeting', label: 'Greeting for new chats', prompt: 'Help me write a greeting for new chats.', done: has(s.greeting) },
    { id: 'handover', label: 'When to pass a chat to your team', prompt: 'Help me tell the AI when to pass a chat to my team.', done: has(s.handover_notes) },
    { id: 'parcel', label: 'Opening the parcel before paying', prompt: 'Help me set whether customers can open the parcel before paying.', done: has(k.open_parcel) },
    { id: 'pickup', label: 'Pickup from your shop', prompt: 'Help me set whether customers can pick up orders from my shop.', done: k.pickup !== undefined && k.pickup !== null },
    { id: 'preorder', label: 'Pre-orders', prompt: 'Help me set pre-orders for products that run out of stock.', done: has(k.preorder) },
  ]
}

/** What the builder offers after the setup is done: changing things, and fixing a wrong reply. */
export const LATER_PROMPTS = [
  'Change my delivery charges',
  'Add a rule for the AI',
  'The AI gave a customer a wrong reply. Here it is: ',
  'Add an offer the AI should tell customers about',
]
