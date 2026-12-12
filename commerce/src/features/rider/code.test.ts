import { describe, expect, it } from 'vitest'
import { codeFrom } from './code'

describe('codeFrom', () => {
  it('reads the code from a typed code, a label barcode or the QR link', () => {
    expect(codeFrom(' dlx7k3m9qab ')).toBe('DLX7K3M9QAB')
    expect(codeFrom('https://fullfilio.com/t/DLX7K3M9QAB')).toBe('DLX7K3M9QAB')
    expect(codeFrom('https://shop.example.com/t/dlx7k3m9qab?x=1')).toBe('DLX7K3M9QAB')
    expect(codeFrom('ATH-1000')).toBe('ATH-1000')
    expect(codeFrom('')).toBe('')
  })
})
