import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { docKind, docxToText, docxXmlToText, toBase64 } from './doc-text'

// Knowledge files read in the browser: which files are read here (text, Word) and which on the server (PDF), and a
// Word document's paragraphs, tabs, line breaks, tables and special characters.

describe('knowledge files: reading a document in the browser', () => {
  it('knows the kinds of file', () => {
    expect(docKind({ name: 'FAQ.TXT' })).toBe('text')
    expect(docKind({ name: 'sizes.csv' })).toBe('text')
    expect(docKind({ name: 'policy.docx' })).toBe('docx')
    expect(docKind({ name: 'policy.pdf' })).toBe('pdf')
    expect(docKind({ name: 'scan.png', type: 'image/png' })).toBeNull()
    expect(docKind({ name: 'old.doc' })).toBeNull()
  })

  it('a Word document: paragraphs on their own lines, tabs, breaks, table cells, entities and Bangla kept', () => {
    const xml = '<w:document><w:body>'
      + '<w:p><w:r><w:t>Returns</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>Within 3 days &amp; unused.</w:t><w:br/><w:t>Call us first.</w:t></w:r></w:p>'
      + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Size</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Chest</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
      + '<w:p><w:r><w:t xml:space="preserve">ডেলিভারি</w:t><w:tab/><w:t>২-৩ দিন</w:t></w:r></w:p>'
      + '</w:body></w:document>'
    const text = docxXmlToText(xml)
    expect(text).toContain('Returns\nWithin 3 days & unused.\nCall us first.')
    expect(text).toContain('ডেলিভারি\t২-৩ দিন')
    expect(text).not.toContain('<')
    const bytes = zipSync({ 'word/document.xml': strToU8(xml), '[Content_Types].xml': strToU8('<Types/>') })
    expect(docxToText(bytes)).toBe(text)
    expect(() => docxToText(zipSync({ 'other.xml': strToU8('<x/>') }))).toThrow(/no text/)
  })

  it('base64 for the PDF upload, in pieces (large files do not overflow)', () => {
    const big = new Uint8Array(100_000).map((_, i) => i % 256)
    expect(atob(toBase64(big)).length).toBe(100_000)
    expect(toBase64(strToU8('hi'))).toBe('aGk=')
  })
})
