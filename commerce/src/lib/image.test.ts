import { describe, expect, it } from 'vitest'
import { thumbUrl } from './image'

describe('thumbUrl', () => {
  it('asks Shopify for a small copy, keeping its version', () => {
    expect(thumbUrl('https://cdn.shopify.com/s/files/1/0/files/ring.jpg?v=1700000000', 40))
      .toBe('https://cdn.shopify.com/s/files/1/0/files/ring.jpg?v=1700000000&width=80')
    expect(thumbUrl('https://cdn.shopify.com/s/files/ring.jpg?width=2000', 40)).toBe('https://cdn.shopify.com/s/files/ring.jpg?width=80')
  })
  it('leaves other addresses and broken ones alone', () => {
    expect(thumbUrl('https://example.com/img/ring.jpg', 40)).toBe('https://example.com/img/ring.jpg')
    expect(thumbUrl('/media/ring.jpg', 40)).toBe('/media/ring.jpg')
  })
})
