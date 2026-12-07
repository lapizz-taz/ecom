import { unzipSync } from 'fflate'

// Text out of a document the store uploads as a knowledge file: plain text, Markdown and CSV as they are, a Word
// document (.docx) from its document.xml, here in the browser. A PDF is read by the AI model on the server instead.

export type DocKind = 'text' | 'docx' | 'pdf'

export function docKind(file: { name: string; type?: string }): DocKind | null {
  const name = file.name.toLowerCase()
  if (/\.(txt|md|markdown|csv|tsv)$/.test(name) || (file.type ?? '').startsWith('text/')) return 'text'
  if (name.endsWith('.docx') || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx'
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf'
  return null
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()] ?? m)

/** The text of a Word document's main part: paragraphs on their own lines, tabs and line breaks kept. */
export function docxXmlToText(xml: string): string {
  return decode(xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:(br|cr)\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function docxToText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === 'word/document.xml' })
  const xml = files['word/document.xml']
  if (!xml) throw new Error('This Word file has no text in it')
  return docxXmlToText(new TextDecoder().decode(xml))
}

/** Plain text, Markdown, CSV or Word as text; null for a PDF (read on the server). */
export async function readDocText(file: File): Promise<string | null> {
  const kind = docKind(file)
  if (kind === 'pdf') return null
  if (kind === 'text') return (await file.text()).replace(/\r\n?/g, '\n').trim()
  if (kind === 'docx') return docxToText(new Uint8Array(await file.arrayBuffer()))
  throw new Error('Use a .txt, .md, .csv, .docx or .pdf file, or paste the text')
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
