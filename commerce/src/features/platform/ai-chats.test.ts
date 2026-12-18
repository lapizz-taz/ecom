import { describe, expect, it } from 'vitest'
import { modelLabel, modelText } from './ai-chats'

describe('the model of an AI reply', () => {
  it('reads the provider and model the server saves', () => {
    expect(modelLabel('GEMINI gemini-3.5-flash-lite')).toEqual({ provider: 'Gemini', model: 'gemini-3.5-flash-lite' })
    expect(modelText('ANTHROPIC claude-haiku-5-5')).toBe('Claude · claude-haiku-5-5')
    expect(modelText('OPENROUTER openai/gpt-4.1-mini')).toBe('OpenRouter · openai/gpt-4.1-mini')
  })
  it('names the provider of an older run that saved the model only', () => {
    expect(modelText('gemini-3.5-flash-lite')).toBe('Gemini · gemini-3.5-flash-lite')
    expect(modelText('llama-3.3-70b-versatile')).toBe('llama-3.3-70b-versatile')
  })
  it('has nothing for a run with no model', () => {
    expect(modelLabel(null)).toBeNull()
    expect(modelText('')).toBe('')
  })
})
