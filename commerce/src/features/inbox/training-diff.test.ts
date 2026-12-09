import { describe, expect, it } from 'vitest'
import type { TrainingSnapshot } from '@/services/ai-training'
import { changesText, compareTraining } from './training-diff'

const base: TrainingSnapshot = {
  settings: { greeting: 'Assalamu alaikum!', reply_language: 'AUTO', can_take_orders: true, config: { tone: 'FRIENDLY' }, knowledge: { return_days: 3 } },
  examples: [{ id: 'e1', customer: 'COD ache?', reply: 'Ji, ache.', note: null, category: null, explanation: null }],
  documents: [{ id: 'd1', title: 'Return policy', body: 'Returns within 3 days.' }],
  product_map: [{ name: 'Ring', words: ['ring', 'angti'], product_ids: ['p1', 'p2'] }],
}

describe('comparing two versions of the AI training', () => {
  it('finds nothing between a version and itself', () => {
    expect(compareTraining(base, structuredClone(base))).toEqual([])
  })

  it('names what was added, changed and removed, with the words before and after', () => {
    const next: TrainingSnapshot = {
      settings: { greeting: 'Hello!', reply_language: 'AUTO', can_take_orders: false, config: { tone: 'FORMAL', never_say: 'No same-day promise.' }, knowledge: { return_days: 7 } },
      examples: [{ id: 'e1', customer: 'COD ache?', reply: 'Ji, sara desh e ache.', note: null, category: null, explanation: null },
        { id: 'e2', customer: 'Gift wrap?', reply: 'Free.', note: null, category: null, explanation: null }],
      documents: [],
      product_map: [{ name: 'Ring', words: ['ring', 'angti'], product_ids: ['p1'] }, { name: 'Bracelet', words: [], product_ids: [] }],
    }
    const lines = compareTraining(base, next)
    const find = (label: string) => lines.find((l) => l.label === label)
    expect(find('Reply tone')).toMatchObject({ area: 'Behaviour', kind: 'changed', before: 'FRIENDLY', after: 'FORMAL' })
    expect(find('Things it never says')).toMatchObject({ kind: 'added', after: 'No same-day promise.' })
    expect(find('Greeting')).toMatchObject({ kind: 'changed', before: 'Assalamu alaikum!', after: 'Hello!' })
    expect(find('Takes orders')).toMatchObject({ before: 'Yes', after: 'No' })
    expect(find('Return days')).toMatchObject({ area: 'Business information', before: '3', after: '7' })
    expect(find('COD ache?')).toMatchObject({ area: 'Approved answers', kind: 'changed', after: 'Ji, sara desh e ache.' })
    expect(find('Gift wrap?')).toMatchObject({ kind: 'added' })
    expect(find('Return policy')).toMatchObject({ area: 'Documents', kind: 'removed' })
    expect(find('Ring')).toMatchObject({ area: 'Product map', kind: 'changed', before: '2 products · ring, angti', after: '1 product · ring, angti' })
    expect(find('Bracelet')).toMatchObject({ kind: 'added' })
    expect(lines.some((l) => l.label === 'Reply language')).toBe(false)
  })

  it('puts the stored summary in a few words', () => {
    expect(changesText({ settings: ['greeting', 'config.tone'], examples: { added: 1, removed: 0, changed: 2 }, documents: { added: 0, removed: 1, changed: 0 }, total: 6 }))
      .toBe('2 settings, 1 answer added, 2 answers changed, 1 document removed')
    expect(changesText({ total: 0 })).toBe('')
    expect(changesText(null)).toBe('')
  })
})
