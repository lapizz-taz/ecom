import { describe, expect, it } from 'vitest'
import { badWordCounts, findBadWord, findOwnWord, foldBangla, maskWord } from './badwords.ts'

const caught = (text: string) => findBadWord(text)
const lang = (text: string) => findBadWord(text)?.lang

describe('bad words: English, however it is written', () => {
  it.each([
    'fuck', 'FUCK you', 'what the fuck is this', 'f u c k', 'f.u.c.k', 'f-u-c-k', 'f_u_c_k', 'fuuuuuck', 'fuk', 'phuck', 'motherfucker',
    'fucking scam', 'f*ck', 'f**k', 'f#ck', 'fu*k', 'sh1t', '$hit', 'shiiit', 'bullshit', 'b!tch', 'bitches', 'a$$hole', 'asshole',
    'dickhead', 'son of a bitch', 'slut!', 'whore', 'porn', 'suck my d', '𝐟𝐮𝐜𝐤', 'ｆｕｃｋ', 'f​uck', 'fu ck', 'sh it', 'F U C K !!!',
  ])('"%s"', (text) => {
    expect(caught(text)?.lang).toBe('en')
  })
})

describe('bad words: Banglish and Hindi', () => {
  it.each([
    'khanki', 'khankir pola', 'KHANKIIII', 'magi', 'magir dokan', 'bokachoda', 'boka choda', 'tor bal', 'bal er product', 'baler page',
    'shuorer baccha', 'shuorer bacca', 'kuttar bachcha', 'haramjada', 'haramzada', 'harami', 'randi', 'gandu', 'putki', 'chudbo',
    'chudmarani', 'bessha', 'bainchod', 'tor dhon', 'chodna', 'pod mara kha', 'podmarani',
  ])('Banglish "%s"', (text) => {
    expect(caught(text)?.lang).toBe('banglish')
  })
  it.each(['madarchod', 'bhenchod', 'behenchod', 'bhosdike', 'chutiya'])('Hindi "%s"', (text) => {
    expect(lang(text)).toBe('hindi')
  })
  it('a phrase made of words that are bad on their own is caught too', () => {
    expect(caught('maa ki chut')).not.toBeNull()
  })
})

describe('bad words: Bangla script, with its endings and spellings', () => {
  it.each([
    'খানকি', 'খানকির পোলা', 'মাগী', 'মাগি', 'মাগির দোকান', 'চুদি', 'চোদা', 'বালের প্রোডাক্ট', 'বাল', 'বোকাচোদা', 'শুয়োরের বাচ্চা',
    'সুয়োরের বাচ্চা', 'কুত্তার বাচ্চা', 'হারামজাদা', 'হারামজাদী', 'হারামি', 'হারামী', 'বেশ্যা', 'মাদারচোদ', 'চুতমারানি', 'গান্ডু',
    'বেজন্মা', 'খানকি‌র', 'বাইনচোদ', 'তোর পোঁদে', 'পোদ মারা',
  ])('"%s"', (text) => {
    expect(caught(text)?.lang).toBe('bn')
  })
  it('the middle finger, with a skin tone', () => {
    expect(caught('🖕🏽')).toMatchObject({ label: '🖕' })
  })
})

describe('bad words: what a shop\'s customers write is left alone', () => {
  it.each([
    'price koto?', 'দাম কত?', 'বালা টা কত?', 'bala ta koto apu', 'balish ache?', 'balance koto', 'Scunthorpe', 'class', 'assassin',
    'glass bottle', 'চোদ্দ দিনে ডেলিভারি হবে?', 'চৌদ্দ তারিখে পাঠাবেন', 'হারাম জিনিস বিক্রি করেন?', 'gud product', 'dhonnobad', 'nice',
    'pass', 'bass guitar', 'cocktail ring', 'kutta food ache?', 'pagol naki', 'bhalo', 'ভালো', 'ball', '@Rahim dekh', 'Inbox plz',
    'এটা কি স্টকে আছে?', 'Eid er chuti te delivery hobe?', 'chuti', 'magic', 'nude lipstick ache?', 'XXXL size ache?', 'is hit the best?',
    'Shitzu dog chain', 'চুড়ি কত?', 'churi koto', 'বালিশ কভার', 'বালু', 'বালতি', 'My name is Ashit', 'shiitake', 'it is ok',
    'dhonnobad apu', 'ধন্যবাদ', 'pod e join korben?', 'পদ্ম ফুলের প্রিন্ট',
  ])('"%s"', (text) => {
    expect(caught(text)).toBeNull()
  })
})

describe('the shop\'s own words', () => {
  it('finds a word however it is written, in English or Bangla', () => {
    expect(findOwnWord('FAKE product!!!', ['fake'])).toBe('fake')
    expect(findOwnWord('f4ke', ['fake'])).toBe('fake')
    expect(findOwnWord('f a k e', ['fake'])).toBe('fake')
    expect(findOwnWord('এটা ভুয়া', ['ভুয়া'])).toBe('ভুয়া')
    expect(findOwnWord('original product', ['fake', 'scam'])).toBeNull()
    expect(findOwnWord('anything', [])).toBeNull()
  })
})

describe('labels and folding', () => {
  it('hides the middle of a word for the log', () => {
    expect(maskWord('fuck')).toBe('f**k')
    expect(maskWord('suck my')).toBe('s**k m*')
    expect(maskWord(foldBangla('খানকি'))).toBe('খ…')
  })
  it('the same Bangla word in its spellings folds to one', () => {
    expect(foldBangla('মাগী')).toBe(foldBangla('মাগি'))
    expect(foldBangla('সুয়োর')).toBe(foldBangla('শুয়োর'))
    expect(foldBangla('হারামযাদা')).toBe(foldBangla('হারামজাদা'))
  })
  it('counts the list by language', () => {
    const n = badWordCounts()
    expect(n.en).toBeGreaterThan(20)
    expect(n.bn).toBeGreaterThan(20)
    expect(n.banglish).toBeGreaterThan(30)
    expect(n.hindi).toBeGreaterThan(10)
  })
})
