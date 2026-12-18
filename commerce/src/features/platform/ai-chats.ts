// Super Admin → AI Chats: how a run's model reads ("GEMINI gemini-3.5-flash-lite" → Gemini · gemini-3.5-flash-lite).

const PROVIDER_NAMES: Record<string, string> = {
  GEMINI: 'Gemini', OPENAI: 'OpenAI', ANTHROPIC: 'Claude', GROQ: 'Groq', OPENROUTER: 'OpenRouter', CUSTOM: 'Custom',
}

/** The provider and model of a run. Runs before 18 Dec 2026 saved the first model's name only (no provider). */
export function modelLabel(model: string | null | undefined): { provider: string | null; model: string } | null {
  const text = (model ?? '').trim()
  if (!text) return null
  const m = /^([A-Z_]+)\s+(\S.*)$/.exec(text)
  if (m && PROVIDER_NAMES[m[1]]) return { provider: PROVIDER_NAMES[m[1]], model: m[2] }
  if (/^gemini-/i.test(text)) return { provider: 'Gemini', model: text }
  if (/^claude-/i.test(text)) return { provider: 'Claude', model: text }
  if (/^(gpt-|o\d)/i.test(text)) return { provider: 'OpenAI', model: text }
  return { provider: null, model: text }
}

/** "Gemini · gemini-3.5-flash-lite", or the model alone. */
export const modelText = (model: string | null | undefined) => {
  const l = modelLabel(model)
  return l ? (l.provider ? `${l.provider} · ${l.model}` : l.model) : ''
}
