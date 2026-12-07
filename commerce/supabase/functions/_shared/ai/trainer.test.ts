import { describe, expect, it } from 'vitest'
import { productMapSection } from './prompt.ts'
import {
  checkScore, describeChange, gradePrompt, PRACTICE, proposePrompt, readGrades, readProposal, stagedOverrides, type TrainerState, validChange,
} from './trainer.ts'

const state: TrainerState = {
  shop_name: 'Sonar',
  settings: { reply_language: 'AUTO', order_after: 'PENDING', can_take_orders: true, can_track_orders: true, can_change_orders: true, pause_minutes: 60,
    handoff_message: 'Someone from our team will get back to you.', shop_notes: 'Closed on Friday.', handover_notes: '' },
}

describe('teach by chatting: the owner\'s words become one change', () => {
  it('reads a rule, an answer and a setting from the model', () => {
    expect(readProposal('{"kind":"RULE","title":"Delivery outside Dhaka too","text":"When asked the delivery charge, also say outside Dhaka.","target":"shop_notes","reply":"Done."}', 'x'))
      .toEqual({ change: { kind: 'RULE', title: 'Delivery outside Dhaka too', payload: { text: 'When asked the delivery charge, also say outside Dhaka.', target: 'shop_notes' } }, reply: 'Done.' })
    expect(readProposal('{"kind":"ANSWER","question":"Gift wrap ache?","answer":"Ji apu, free!"}', 'x').change)
      .toMatchObject({ kind: 'ANSWER', payload: { question: 'Gift wrap ache?', answer: 'Ji apu, free!' } })
    expect(readProposal('{"kind":"SETTING","key":"reply_language","value":"BANGLISH","title":"Reply in Banglish"}', 'x').change)
      .toEqual({ kind: 'SETTING', title: 'Reply in Banglish', payload: { key: 'reply_language', value: 'BANGLISH' } })
  })
  it('anything the database would refuse becomes a rule in the owner\'s own words', () => {
    const r = readProposal('{"kind":"SETTING","key":"enabled","value":true}', 'Always greet with salam')
    expect(r.change).toEqual({ kind: 'RULE', title: 'Always greet with salam', payload: { text: 'Always greet with salam', target: 'shop_notes' } })
    expect(r.reply).toBe('Got it. New rule: Always greet with salam.')
    expect(readProposal('not json', 'Be brief').change.kind).toBe('RULE')
    expect(validChange({ kind: 'SETTING', title: '', payload: { key: 'reply_language', value: 'FR' } })).toBe(false)
    expect(validChange({ kind: 'SETTING', title: '', payload: { key: 'pause_minutes', value: 30 } })).toBe(true)
  })
  it('the prompt lists the settings it may change with their values now', () => {
    const p = proposePrompt('Reply in Banglish', state)
    expect(p.system).toContain('reply_language (Reply language): now "AUTO"; allowed AUTO | BN | EN | BANGLISH')
    expect(p.system).toContain('"Sonar"')
    expect(p.user).toBe('The owner says: Reply in Banglish')
  })
  it('a change in plain words', () => {
    expect(describeChange({ kind: 'SETTING', title: '', payload: { key: 'order_after', value: 'CONFIRM' } })).toBe('Orders the assistant takes: are approved at once')
    expect(describeChange({ kind: 'RULE', title: '', payload: { text: 'Wholesale goes to the team', target: 'handover_notes' } })).toBe('Hand over when: Wholesale goes to the team')
  })
})

describe('trying the changes before Go live', () => {
  it('rules join the notes, answers become approved answers, settings override', () => {
    const r = stagedOverrides([
      { kind: 'RULE', title: '', payload: { text: 'Say thanks first.', target: 'shop_notes' } },
      { kind: 'RULE', title: '', payload: { text: 'Wholesale goes to the team.', target: 'handover_notes' } },
      { kind: 'ANSWER', title: '', payload: { question: 'Gift wrap?', answer: 'Free!' } },
      { kind: 'SETTING', title: '', payload: { key: 'reply_language', value: 'BANGLISH' } },
      { kind: 'SETTING', title: '', payload: { key: 'can_take_orders', value: 'false' } },
      { kind: 'SETTING', title: '', payload: { key: 'pause_minutes', value: 5 } },
    ], state.settings)
    expect(r.overrides).toEqual({
      shop_notes: 'Closed on Friday.\n- Say thanks first.', handover_notes: '- Wholesale goes to the team.', reply_language: 'BANGLISH', can_take_orders: false,
    })
    expect(r.extra_examples).toEqual([{ customer: 'Gift wrap?', reply: 'Free!' }])
    expect(stagedOverrides([], state.settings)).toEqual({ overrides: {}, extra_examples: [] })
  })
})

describe('the Full check', () => {
  it('practice chats cover the customer\'s journey', () => {
    expect(new Set(PRACTICE.map((p) => p.stage))).toEqual(new Set(['hello', 'product', 'delivery', 'payment', 'order', 'after_order', 'other', 'not_bought']))
  })
  it('grades are matched back to the chats; a missing one gets a middle score', () => {
    const g = readGrades('{"results":[{"i":2,"score":140,"verdict":"Good","teach":null},{"i":1,"score":35,"verdict":"Made up a charge","teach":"Say Dhaka ৳60, outside ৳120"},{"i":9,"score":1}]}', 3)
    expect(g).toEqual([
      { score: 35, verdict: 'Made up a charge', teach: 'Say Dhaka ৳60, outside ৳120' },
      { score: 100, verdict: 'Good', teach: null },
      { score: 50, verdict: 'Not graded', teach: null },
    ])
    expect(checkScore(g)).toBe(62)
    expect(checkScore([])).toBe(0)
    const p = gradePrompt([{ question: 'COD?', reply: 'Ji', handoff: false }, { question: 'Wholesale?', reply: '', handoff: true }], 'Payment: Cash on delivery.')
    expect(p.user).toContain('1. Customer: COD?\n   Assistant: Ji')
    expect(p.user).toContain('(it handed the chat to the team)')
    expect(p.user).toContain('Payment: Cash on delivery.')
  })
})

describe('the product map in the assistant\'s prompt', () => {
  it('lists the groups with their words, or nothing', () => {
    expect(productMapSection([{ name: 'Ring', words: ['angti', 'আংটি'], count: 13 }, { name: 'Belt', words: [], count: 1 }]))
      .toBe('WHAT THE SHOP SELLS (product groups and the words customers use for them; search_products with these words finds the group\'s products; prices and stock come from the tools)\n- Ring (13 products): angti, আংটি\n- Belt (1 product)')
    expect(productMapSection([])).toBe('')
    expect(productMapSection(undefined)).toBe('')
  })
})
