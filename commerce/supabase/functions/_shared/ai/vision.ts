// Customer photos and screenshots against the real catalog. A large catalog is narrowed first from text (each
// product's name, category, tags and a written description of its main photo, made once in the background), then
// Gemini compares the customer's photo with the candidates' own photos. Two that look alike come back as
// ambiguous, so the assistant shows both and asks.
import { type AiProvider, type Content, generate, type GeminiFetch, type ProviderCall, via } from './gemini.ts'
import type { BriefItem, InlineMedia, PhotoMatch, ToolEnv } from './types.ts'
import { callsMade } from '../calls.ts'

/** The model the assistant uses: Super Admin's first provider with its key, then the others in order when it fails. */
export interface GeminiCtx { apiKey: string; model: string; provider?: AiProvider; baseUrl?: string; fallbacks?: ProviderCall[]; fetch?: GeminiFetch }

export interface MatchResult {
  matches: Array<PhotoMatch & { image_url: string | null; why: string }>
  ambiguous: boolean
  /** What the photo shows, in a few words (for the reply and the log). */
  description: string
  /**
   * Whether the shop sells this kind of thing at all (a ring in a jewellery shop: true; earphones there: false). Null
   * when the model did not say. Only a clear false, with no product even close, tells the customer "not our product".
   */
  sold?: boolean | null
}

/** Up to this many products are compared photo by photo; above it the text shortlist comes first. */
const DIRECT_LIMIT = 24
const SHORTLIST = 12
/** Outgoing requests a photo match may bring a server call up to (Cloudflare stops a call at 50; the answer still has to be sent and saved). */
const PHOTO_CALLS = 30

const parseJson = <T>(text: string): T | null => {
  try {
    return JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim()) as T
  } catch {
    return null
  }
}

/** How the model says whether the shop sells this kind of thing at all. */
const SOLD_HERE = '"sold_here": is the thing in the customer photo a kind of product this shop sells at all, judging by the catalog (a ring when the shop sells rings: true, even if it is not one of these exact products; earphones when the shop sells jewellery: false)?'

async function shortlist(g: GeminiCtx, photo: InlineMedia, brief: BriefItem[]): Promise<{ ids: string[]; description: string; sold: boolean | null }> {
  const lines = brief.map((b, i) => `${i + 1}. ${b.name}${b.category ? ` | ${b.category}` : ''}${b.tags?.length ? ` | ${b.tags.slice(0, 6).join(', ')}` : ''}${b.caption ? ` | ${b.caption}` : ''}${b.linked?.length ? ` | customers' photos of it: ${b.linked.join('; ')}` : ''}`).join('\n')
  const contents: Content[] = [{ role: 'user', parts: [
    { inlineData: { mimeType: photo.mime, data: photo.data } },
    { text: `A customer sent this photo (it may be a screenshot from Facebook or another shop). Which products from this shop's catalog could it be? Catalog, one product per line:\n${lines}\n\nAnswer as JSON: {"description": "what the photo shows in under 15 words", "candidates": [line numbers of up to ${SHORTLIST} products that could match, best first], "sold_here": true or false}. Use [] if nothing in the catalog is similar. ${SOLD_HERE}` },
  ] }]
  const out = await generate({ ...via(g), contents, json: true, temperature: 0.1, maxOutputTokens: 400, thinking: 0, timeoutMs: 25_000 }, g.fetch)
  const parsed = parseJson<{ description?: string; candidates?: number[]; sold_here?: unknown }>(out.text)
  const ids = (parsed?.candidates ?? []).map((n) => brief[Number(n) - 1]?.product_id).filter((x): x is string => !!x)
  return { ids: [...new Set(ids)].slice(0, SHORTLIST), description: parsed?.description ?? '', sold: typeof parsed?.sold_here === 'boolean' ? parsed.sold_here : null }
}

/** The customer's photo against the catalog: the likely products, best first. */
export async function matchPhoto(g: GeminiCtx, env: ToolEnv, photo: InlineMedia, brief: BriefItem[]): Promise<MatchResult> {
  // A product with its own photo, or with customers' photos the team linked to it (Train AI).
  const withImage = brief.filter((b) => b.image_url || b.linked?.length)
  let candidates = withImage
  let description = ''
  let sold: boolean | null = null
  if (withImage.length > DIRECT_LIMIT) {
    const s = await shortlist(g, photo, withImage)
    description = s.description
    sold = s.sold
    candidates = s.ids.map((id) => withImage.find((b) => b.product_id === id)!).filter(Boolean)
  }
  if (!candidates.length) return { matches: [], ambiguous: false, description, sold }
  // Each candidate's photo is one outgoing request, and a server call has a fixed number of them: with few left,
  // fewer candidates are compared (the best of the shortlist first), so the answer can still be sent and saved.
  const made = callsMade()
  if (made > 0) candidates = candidates.slice(0, Math.max(3, Math.min(candidates.length, PHOTO_CALLS - made)))

  // The customers' photos the team linked to these products: compared too, so a photo like one the team taught is found.
  const linked = env.linkedPhotos ? await env.linkedPhotos(candidates.map((c) => c.product_id)).catch(() => []) : []
  const loaded = (await Promise.all(candidates.map(async (c) => ({
    c,
    img: c.image_url ? await env.image(c.image_url).catch(() => null) : null,
    taught: linked.filter((l) => l.product_id === c.product_id).slice(0, 3),
  })))).filter((x) => x.img || x.taught.length)
  if (!loaded.length) return { matches: [], ambiguous: false, description, sold }
  const parts: Content['parts'] = [{ text: 'Customer photo:' }, { inlineData: { mimeType: photo.mime, data: photo.data } }]
  loaded.forEach((x, i) => {
    parts.push({ text: `Product ${i + 1}: ${x.c.name}` })
    if (x.img) parts.push({ inlineData: { mimeType: x.img.mime, data: x.img.data } })
    for (const t of x.taught) {
      const more = [t.variant && t.variant !== 'Default' ? `it shows the ${t.variant} one` : '', t.notes ? `how to tell: ${t.notes.slice(0, 200)}` : ''].filter(Boolean).join('; ')
      parts.push({ text: `A customer's photo of product ${i + 1} (the shop confirmed it is this product${more ? `; ${more}` : ''}):` })
      parts.push({ inlineData: { mimeType: t.mime, data: t.data } })
    }
  })
  parts.push({ text: `Which of these products is the item in the customer photo? Look at shape, color, material, pattern and details, not the background or the person wearing it. Answer as JSON: {"description": "what the customer photo shows in under 15 words", "matches": [{"product": product number, "confidence": 0 to 1, "why": "under 12 words"}]} with at most 3 products that really could be it, best first, and "sold_here": true or false. Use an empty list if none of them is it. ${SOLD_HERE}` })
  const out = await generate({ ...via(g), contents: [{ role: 'user', parts }], json: true, temperature: 0.1, maxOutputTokens: 500, thinking: 0, timeoutMs: 30_000 }, g.fetch)
  const parsed = parseJson<{ description?: string; matches?: Array<{ product: number; confidence: number; why?: string }>; sold_here?: unknown }>(out.text)
  if (typeof parsed?.sold_here === 'boolean') sold = parsed.sold_here
  const matches = (parsed?.matches ?? [])
    .map((m) => {
      const x = loaded[Number(m.product) - 1]
      return x ? { product_id: x.c.product_id, name: x.c.name, image_url: x.c.image_url, confidence: Math.max(0, Math.min(1, Number(m.confidence) || 0)), why: m.why ?? '' } : null
    })
    .filter((m): m is NonNullable<typeof m> => !!m && m.confidence >= 0.3)
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3)
  return { matches, ambiguous: isAmbiguous(matches.map((m) => m.confidence)), description: parsed?.description || description, sold }
}

/** Two products close in confidence, or no confident one: ask the customer instead of guessing. */
export function isAmbiguous(confidences: number[]): boolean {
  if (!confidences.length) return false
  const [a, b = 0] = confidences
  return a < 0.6 || (b >= 0.45 && a - b < 0.2)
}

/** A short written description of a product photo, for the text shortlist (made in the background). */
export async function describeProductPhoto(g: GeminiCtx, name: string, image: InlineMedia): Promise<string> {
  const out = await generate({
    ...via(g), temperature: 0.1, maxOutputTokens: 160, thinking: 0, timeoutMs: 25_000,
    contents: [{ role: 'user', parts: [
      { inlineData: { mimeType: image.mime, data: image.data } },
      { text: `This is the shop's photo of the product "${name}". Describe the product itself in one line of under 25 words for matching customers' photos: type, colors, material, shape, pattern, stones or prints, and anything distinctive. No marketing words.` },
    ] }],
  }, g.fetch)
  return out.text.replace(/\s+/g, ' ').trim().slice(0, 400)
}
