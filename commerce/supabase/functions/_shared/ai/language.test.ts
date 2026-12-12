import { describe, expect, it } from 'vitest'
import { detectLanguage, replyLanguage } from './language.ts'

// The owner's live chat, 12 Dec 2026: "Amk kichu bracelet dekhan" (Banglish) got the price, the button and the question
// in Bangla script, because none of its words were known and Bangla messages from earlier in the day decided.
describe('a customer writing Banglish is answered in Banglish', () => {
  it('"Amk kichu bracelet dekhan" is Banglish', () => {
    expect(detectLanguage('Amk kichu bracelet dekhan')).toBe('BANGLISH')
    expect(detectLanguage('Agei dilam to')).toBe('BANGLISH')
    expect(detectLanguage('E thakbe')).toBe('BANGLISH')
  })

  it('after Bangla script earlier, a sentence in English letters is never answered in Bangla script', () => {
    const earlier = ['ব্রেসলেট আছে?', 'দাম কত?']
    expect(replyLanguage('AUTO', 'BN', [...earlier, 'Amk kichu bracelet dekhan'])).toBe('BANGLISH')
    // Even words it does not know: three of them in English letters are not Bangla script.
    expect(replyLanguage('AUTO', 'BN', [...earlier, 'Hoga mala dhuru bapu'])).toBe('BANGLISH')
  })

  it('a name, a number or an address in English letters keeps the Bangla chat in Bangla', () => {
    const earlier = ['ব্রেসলেট আছে?', 'অর্ডার করতে চাই']
    expect(replyLanguage('AUTO', 'BN', [...earlier, 'Nusrat Jahan'])).toBe('BN')
    expect(replyLanguage('AUTO', 'BN', [...earlier, 'House 12, Road 5, Mirpur, Dhaka'])).toBe('BN')
    expect(replyLanguage('AUTO', 'BN', [...earlier, '01301734510'])).toBe('BN')
  })

  it('"Apne pls English e Kotha booen" switches to English', () => {
    expect(replyLanguage('AUTO', 'BANGLISH', ['Amk kichu bracelet dekhan', 'Apne pls English e Kotha booen'])).toBe('EN')
  })
})
