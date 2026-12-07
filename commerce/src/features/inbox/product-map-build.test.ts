import { describe, expect, it } from 'vitest'
import type { MapProduct } from '@/services/ai-trainer'
import { buildGroups, describeMapChange, productType } from './product-map-build'

const p = (id: string, name: string, category: string | null = null, tags: string[] = []): MapProduct => ({ id, name, category, brand: null, tags, price: 100, image_url: null })

describe('product kinds from names', () => {
  it('the longest key wins and a word inside another is not it', () => {
    expect(productType('Golden Moon Ring')?.name).toBe('Ring')
    expect(productType('Pearl Drop Earrings')?.name).toBe('Earring')
    expect(productType('Apple smart watch series 9')?.name).toBe('Smart watch')
    expect(productType('Leather Watch')?.name).toBe('Watch')
    expect(productType('Gold chain necklace')?.name).toBe('Necklace')
    expect(productType('Cushion cover 16x16')?.name).toBe('Pillow')
    expect(productType('Jamdani Saree')?.name).toBe('Saree')
    expect(productType('Cotton 3 piece')?.name).toBe('Three-piece')
    expect(productType('Something else')).toBeNull()
  })
})

describe('Make groups for me', () => {
  it('groups by kind, then category, then a shared last word, then Other; biggest first', () => {
    const groups = buildGroups([
      p('1', 'Moon Ring'), p('2', 'Star Ring'), p('3', 'Silver Rings set'), p('4', 'Pearl Earrings'),
      p('5', 'Silk Scarf Blue'), p('6', 'Velvet Box', 'Gift box'), p('7', 'Wooden Coaster'), p('8', 'Ceramic Coaster'), p('9', 'Mystery item'),
      p('10', 'Kundan Set', null, ['necklace']),
    ])
    expect(groups.map((g) => [g.name, g.product_ids])).toEqual([
      ['Ring', ['1', '2', '3']], ['Coaster', ['7', '8']], ['Earring', ['4']], ['Gift box', ['6']], ['Hijab', ['5']], ['Necklace', ['10']], ['Other', ['9']],
    ])
    expect(groups[0].words).toEqual(['ring', 'angti', 'আংটি'])
  })
  it('describes what changed for Recent changes', () => {
    expect(describeMapChange([], [{ name: 'Ring', words: [], product_ids: ['1'] }])).toBe('Made 1 group')
    expect(describeMapChange(
      [{ name: 'Ring', words: ['ring'], product_ids: ['1', '2'] }, { name: 'Old', words: [], product_ids: [] }],
      [{ name: 'Ring', words: ['ring', 'angti'], product_ids: ['1'] }, { name: 'Necklace', words: [], product_ids: ['2'] }],
    )).toBe('Added Necklace; removed Old; placed 1 product; added 1 word')
  })
})
