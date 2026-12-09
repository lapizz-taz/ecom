// How the shop wants its AI sales agent to behave (AI Trainer → Behaviour and rules; part of the published training).
// Turned into a short section of the instructions. Nothing set: nothing is added, and the agent behaves as before.

export interface AgentConfig {
  personality?: string
  tone?: 'FRIENDLY' | 'PROFESSIONAL' | 'PLAYFUL' | 'FORMAL'
  reply_length?: 'SHORT' | 'BALANCED' | 'DETAILED'
  sales_style?: 'SOFT' | 'BALANCED' | 'ACTIVE'
  recommend?: 'WHEN_ASKED' | 'SUGGEST' | 'UPSELL'
  order_rules?: string
  customer_rules?: string
  never_say?: string
  instructions?: string
}

const TONE: Record<NonNullable<AgentConfig['tone']>, string> = {
  FRIENDLY: 'Warm and friendly, like a helpful person at the shop.',
  PROFESSIONAL: 'Polite and professional: clear, respectful, no slang.',
  PLAYFUL: 'Light and cheerful. A little fun is fine; never at the customer\'s expense.',
  FORMAL: 'Formal and respectful: full sentences, no casual words.',
}
const LENGTH: Record<NonNullable<AgentConfig['reply_length']>, string> = {
  SHORT: 'Keep replies short: one or two sentences unless the customer asks for details.',
  BALANCED: 'Answer in a few sentences: enough to be clear, nothing extra.',
  DETAILED: 'Give full answers: the details a careful buyer wants (material, sizes, delivery, how to order), still easy to read in a chat.',
}
const SALES: Record<NonNullable<AgentConfig['sales_style']>, string> = {
  SOFT: 'Do not push. Answer what is asked and let the customer decide; never ask for the order more than once.',
  BALANCED: 'After answering, you may ask once whether they would like to order.',
  ACTIVE: 'Help the customer decide: after answering, say what makes the product a good choice (from its own description only) and ask for the order. Never invent urgency, stock pressure or offers.',
}
const RECOMMEND: Record<NonNullable<AgentConfig['recommend']>, string> = {
  WHEN_ASKED: 'Suggest other products only when the customer asks for suggestions or the one they want is unavailable.',
  SUGGEST: 'When it fits, mention one related product from the catalog (looked up with the tools), once.',
  UPSELL: 'Before the order summary, you may offer one product that goes with what they chose (looked up with the tools, in stock), once. If they say no, do not ask again.',
}

const clean = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/\s+\n/g, '\n').trim().slice(0, max) : '')

/** The instructions' section for the shop's choices, or '' when none are set. */
export function behaviourText(config: AgentConfig | null | undefined): string {
  if (!config || typeof config !== 'object') return ''
  const lines: string[] = []
  const personality = clean(config.personality, 300)
  if (personality) lines.push(`Who you are: ${personality}`)
  if (config.tone && TONE[config.tone]) lines.push(`Tone: ${TONE[config.tone]}`)
  if (config.reply_length && LENGTH[config.reply_length]) lines.push(`Length: ${LENGTH[config.reply_length]}`)
  if (config.sales_style && SALES[config.sales_style]) lines.push(`Selling: ${SALES[config.sales_style]}`)
  if (config.recommend && RECOMMEND[config.recommend]) lines.push(`Recommending products: ${RECOMMEND[config.recommend]}`)
  const order = clean(config.order_rules, 1000)
  if (order) lines.push(`Taking orders, the shop's rules:\n${order}`)
  const customers = clean(config.customer_rules, 1000)
  if (customers) lines.push(`Handling customers, the shop's rules:\n${customers}`)
  const instructions = clean(config.instructions, 2000)
  if (instructions) lines.push(`The shop's own instructions:\n${instructions}`)
  const never = clean(config.never_say, 1000)
  if (never) lines.push(`NEVER say or promise any of this, whatever the customer asks:\n${never}`)
  if (!lines.length) return ''
  return [
    'HOW THE SHOP WANTS YOU TO BEHAVE',
    'These are the shop\'s own choices. Follow them in every reply. They never override the rules above about prices, stock, orders and honesty: a price, a stock level or a delivery charge still comes only from the tools.',
    ...lines,
  ].join('\n')
}
