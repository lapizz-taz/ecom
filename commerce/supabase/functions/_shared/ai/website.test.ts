import { describe, expect, it } from 'vitest'
import { deniesWebsite, websitePrompt, websiteText } from './website.ts'

describe('deniesWebsite', () => {
  it('catches "no website" in Banglish, English and Bangla', () => {
    for (const t of ['Amader kono website nei', 'Na apu, amader website nai.', "We don't have a website", 'We have no online store',
      'দুঃখিত, আমাদের কোনো ওয়েবসাইট নেই।', 'ওয়েবসাইট নাই']) expect(deniesWebsite(t, 'https://shop.com')).toBe(true)
  })
  it('leaves other replies alone', () => {
    for (const t of ['Ji, amader website: https://shop.com', 'Eta order korte chan?', 'Website e giye order korte parben', 'Delivery charge ৳60'])
      expect(deniesWebsite(t, 'https://shop.com')).toBe(false)
  })
  it('a reply that says there is none is a denial even with the address in it (the leak of 11 Dec 2026 had both)', () => {
    expect(deniesWebsite('Na apu, amader kono website nei. https://shop.com', 'https://shop.com')).toBe(true)
  })
})

describe('websitePrompt and websiteText', () => {
  it('names the address only when one is connected', () => {
    expect(websitePrompt({ url: 'https://shop.com', platform: 'WOOCOMMERCE' })).toContain('https://shop.com (its WooCommerce store')
    expect(websitePrompt(null)).toContain('The shop has no website')
    expect(websitePrompt(null)).toContain('Never make up a link')
  })
  it('writes the sentence in the customer language', () => {
    expect(websiteText('BANGLISH', 'https://shop.com')).toBe('Ji, amader website: https://shop.com\nEkhane shob product dekhte parben. Chaile ekhanei order korte parben.')
    expect(websiteText('BN', 'https://shop.com')).toContain('আমাদের ওয়েবসাইট: https://shop.com')
    expect(websiteText('EN', 'https://shop.com')).toContain('here is our website: https://shop.com')
  })
})
