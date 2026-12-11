import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BRANDS, brandOf, brandSrc } from './brand-logo'

const PUBLIC = join(__dirname, '../../../public')

describe('brand icons', () => {
  it('has the owner’s file for every brand and service, SVG where there is one and PNG for the rest', () => {
    expect(BRANDS).toHaveLength(21)
    for (const b of BRANDS) expect(existsSync(join(PUBLIC, brandSrc(b))), b).toBe(true)
    const svg = ['facebook', 'instagram', 'messenger', 'meta', 'tiktok', 'shopify', 'woocommerce', 'sms', 'cloud-calling', 'website-api', 'courier-history']
    for (const b of BRANDS) expect(brandSrc(b).endsWith(svg.includes(b) ? '.svg' : '.png'), b).toBe(true)
  })

  it('serves SVG files with no script or outside link in them', () => {
    for (const b of BRANDS.filter((x) => brandSrc(x).endsWith('.svg'))) {
      const s = readFileSync(join(PUBLIC, brandSrc(b)), 'utf8')
      expect(s, b).not.toMatch(/<script|javascript:|on[a-z]+=|href="http/i)
    }
  })

  it('maps the names the app uses to a brand, and nothing else', () => {
    expect(brandOf('STEADFAST')).toBe('steadfast')
    expect(brandOf('pathao')).toBe('pathao')
    expect(brandOf('Carry Bee')).toBe('carrybee')
    expect(brandOf('carrybee')).toBe('carrybee')
    expect(brandOf('REDX')).toBe('redx')
    expect(brandOf('WHATSAPP')).toBe('whatsapp')
    expect(brandOf('bkash')).toBe('bkash')
    expect(brandOf('PayStation')).toBe('paystation')
    expect(brandOf('SHOPIFY')).toBe('shopify')
    expect(brandOf('woo')).toBe('woocommerce')
    expect(brandOf('WOOCOMMERCE')).toBe('woocommerce')
    expect(brandOf('FACEBOOK')).toBe('facebook')
    expect(brandOf('INSTAGRAM')).toBe('instagram')
    expect(brandOf('Meta Business Suite')).toBe('meta-business-suite')
    expect(brandOf('sslcommerz')).toBe('sslcommerz')
    expect(brandOf('GOOGLE')).toBe('google-ads')
    for (const other of ['nagad', 'WEB', 'OTHER', '', null, undefined]) expect(brandOf(other)).toBeNull()
  })
})
