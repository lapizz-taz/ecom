// What a store may read about the AI's work: never which provider or model answered, and never a provider's error
// (the owner, 18 Dec 2026: a store saw "Anthropic did not accept …" in its inbox). Super Admin reads both on the run.

/** A store's words for an AI model that could not answer (test chat, Try it). */
export const AI_UNAVAILABLE_FOR_STORE = 'The AI could not answer right now. Try again in a minute; if it keeps happening, contact Fullfilio support.'

interface Step { tool: string; args?: Record<string, unknown> }

/** The steps of an answer as a store sees them: no step about which model answered, no model in a step's args. */
export function storeSteps<T extends Step>(steps: T[]): T[] {
  return steps.filter((s) => s.tool !== 'model').map((s) => {
    if (!s.args || !('model' in s.args)) return s
    const { model: _model, ...args } = s.args
    return { ...s, args }
  })
}
