// The shop's own documents (AI assistant → Training → Knowledge files): FAQs, policies, size guides, care notes.
// Each document is cut into short passages at its headings and paragraphs; for every answer the passages closest
// to what the customer asked (shared words first, then shared letters, any spelling) go to the model as facts.
import { generate, via } from './gemini.ts'
import { grams, words } from './routing.ts'
import type { GeminiCtx } from './vision.ts'

export interface KnowledgeDoc { id?: string; title: string; body: string }
export interface Passage { doc: string; heading: string | null; text: string }

const MAX_PASSAGE = 900

/**
 * A line that reads like a heading: "# Returns", "Delivery:", "RETURN POLICY", "1. Payment", a short line over more
 * text ("Returns"), or an FAQ question over its answer ("Do you deliver outside Dhaka?").
 */
const isHeading = (line: string, hasMore: boolean) => {
  const t = line.trim()
  if (!t || t.length > 120) return false
  const wc = t.split(/\s+/).length
  if (/^#{1,6}\s/.test(t)) return true
  if (/[:：]$/.test(t) && wc <= 8) return true
  // All capitals (Bangla has no capitals, so it never counts as shouting).
  if (/\p{Lu}/u.test(t) && !/\p{Ll}/u.test(t) && wc <= 6) return true
  if (/^\d{1,2}[.)]\s+\S/.test(t) && wc <= 8) return true
  if (hasMore && wc <= 6 && !/[.?!।,;]$/.test(t)) return true
  if (hasMore && wc <= 15 && /[?？]$/.test(t)) return true
  return false
}
const cleanHeading = (line: string) => line.trim().replace(/^#{1,6}\s+/, '').replace(/[:：]$/, '').trim().slice(0, 120)

/** A document as passages of at most ~900 characters, each carrying the heading it sits under. */
export function chunkDocument(doc: KnowledgeDoc, max = MAX_PASSAGE): Passage[] {
  const out: Passage[] = []
  let heading: string | null = null
  let buf = ''
  const flush = () => {
    const t = buf.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
    if (t) out.push({ doc: doc.title, heading, text: t })
    buf = ''
  }
  const paragraphs = doc.body.replace(/\r\n?/g, '\n').split(/\n\s*\n/)
  for (const para of paragraphs) {
    const lines = para.split('\n')
    // A heading on its own (or as the paragraph's first line) starts a new passage.
    if (lines.length && isHeading(lines[0], lines.length > 1 || lines[0].trim().startsWith('#'))) {
      flush()
      heading = cleanHeading(lines[0])
      lines.shift()
    }
    const text = lines.join('\n').trim()
    if (!text) continue
    if (buf && buf.length + text.length + 2 > max) flush()
    if (text.length > max) {
      // A long paragraph: cut at sentence ends (। . ? !) near the limit.
      let rest = text
      while (rest.length > max) {
        const cut = Math.max(rest.lastIndexOf('। ', max), rest.lastIndexOf('. ', max), rest.lastIndexOf('? ', max), rest.lastIndexOf('! ', max), rest.lastIndexOf('\n', max))
        const at = cut > max * 0.4 ? cut + 1 : max
        buf = rest.slice(0, at)
        flush()
        rest = rest.slice(at).trim()
      }
      buf = rest
    } else {
      buf = buf ? `${buf}\n\n${text}` : text
    }
  }
  flush()
  return out
}

/** Share of the asked trigrams found in the passage (catches spelling variants: "delivary", "returnn"). */
function gramContainment(asked: Set<string>, passage: Set<string>): number {
  if (!asked.size) return 0
  let g = 0
  for (const x of asked) if (passage.has(x)) g++
  return g / asked.size
}

interface PreparedDocs { passages: Passage[]; sets: Array<{ p: Passage; w: Set<string>; g: Set<string> }> }
/**
 * The documents cut into passages with their words and letters, kept while the server runs: they change only when the
 * shop edits them, and preparing 30 documents took about 80 ms of every answer (24 Dec 2026). The key is the documents'
 * full text, so a cached copy is only ever used for exactly the same documents.
 */
const PREPARED = new Map<string, PreparedDocs>()
const PREPARED_MAX = 16
function preparedDocs(docs: KnowledgeDoc[]): PreparedDocs {
  const key = docs.map((d) => `${d.title}\u0000${d.body}`).join('\u0001')
  const hit = PREPARED.get(key)
  if (hit) {
    PREPARED.delete(key)
    PREPARED.set(key, hit)
    return hit
  }
  const passages = docs.flatMap((d) => chunkDocument(d))
  const sets = passages.map((p) => ({ p, w: words(`${p.heading ?? ''} ${p.text} ${p.doc}`), g: grams(`${p.heading ?? ''} ${p.text}`) }))
  const out = { passages, sets }
  PREPARED.set(key, out)
  if (PREPARED.size > PREPARED_MAX) PREPARED.delete(PREPARED.keys().next().value as string)
  return out
}

/**
 * The passages closest to the customer's latest messages, best first (at most `max`, only real matches). Only the
 * asked words the documents use count ("return" in "return korte chai, koto din?"), rarer words more: a Banglish
 * question still finds an English policy, and filler words never decide.
 */
export function rankPassages(docs: KnowledgeDoc[], asked: string[], max = 5, min = 0.35): Array<Passage & { score: number }> {
  const text = asked.join(' ').slice(-600)
  if (!text.trim() || !docs.length) return []
  const { passages, sets } = preparedDocs(docs)
  if (!passages.length) return []
  const a = words(text)
  const ga = grams(text)
  const df = new Map<string, number>()
  for (const w of a) df.set(w, sets.filter((x) => x.w.has(w)).length)
  const used = [...a].filter((w) => (df.get(w) ?? 0) > 0)
  const weight = (w: string) => Math.log(1 + passages.length / (df.get(w) ?? 1))
  const total = used.reduce((n, w) => n + weight(w), 0)
  return sets
    .map(({ p, w, g }) => {
      const words = total ? used.filter((x) => w.has(x)).reduce((n, x) => n + weight(x), 0) / total : 0
      const letters = gramContainment(ga, g)
      // No shared word at all: only a close spelling of most of the question counts.
      const score = used.length ? 0.75 * words + 0.25 * letters : 0.5 * letters
      return { ...p, score: Math.round(score * 1000) / 1000 }
    })
    .filter((x) => x.score >= min)
    .sort((x, y) => y.score - x.score)
    .slice(0, max)
}

/** Largest PDF the model reads (base64 of about 4 MB). */
export const MAX_PDF_BASE64 = 6 * 1024 * 1024

/**
 * A PDF the store uploads as a knowledge file, read once by the AI model (Gemini or OpenAI) into plain text; the
 * team checks and edits the text before saving it.
 */
export async function readPdf(g: GeminiCtx, data: string): Promise<string> {
  const out = await generate({
    ...via(g), temperature: 0, maxOutputTokens: 8192, thinking: 0, timeoutMs: 60_000,
    contents: [{ role: 'user', parts: [
      { inlineData: { mimeType: 'application/pdf', data } },
      { text: 'Copy out all the text of this document as plain text, in its own language and order. Keep headings on their own lines and keep lists and tables readable (one row per line). Do not add anything of your own: no summary, no comments, no markdown fences.' },
    ] }],
  }, g.fetch)
  return out.text.replace(/^```[a-z]*\n?|```$/g, '').replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, 100_000)
}
