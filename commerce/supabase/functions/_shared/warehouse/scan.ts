// AI rack photos (SQL 34, 16 Dec 2026): a photo of a warehouse rack against the store's own catalog. The model first
// reads the photo with the catalog as text and says which products it sees, on which shelf (1 = the bottom) and where
// in the photo; then the likely ones are checked against their own product photos (at most 8, one request each), so a
// look-alike is not saved as the product. The team reviews every find before it is saved: nothing here writes.
import { type Content, generate, via } from '../ai/gemini.ts'
import type { GeminiCtx } from '../ai/vision.ts'
import type { InlineMedia } from '../ai/types.ts'

export interface CatalogItem {
  product_id: string
  name: string
  sku: string | null
  category: string | null
  image: string | null
  variants: Array<{ id: string; title: string }>
}

export interface Box { x: number; y: number; w: number; h: number }

export interface Found {
  product_id: string
  variant_id: string | null
  name: string
  variant: string | null
  image: string | null
  shelf: number | null
  box: Box | null
  confidence: number
  /** Compared with the product's own photo (false: only read from the rack photo). */
  checked: boolean
}

export interface ScanResult { description: string; found: Found[] }

/** Products compared photo to photo (each is one more outgoing request). */
export const CHECK_LIMIT = 8
/** Below this the find is not shown. */
export const MIN_CONFIDENCE = 0.35

const parseJson = <T>(text: string): T | null => {
  try {
    return JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim()) as T
  } catch {
    return null
  }
}

const clamp = (n: number) => Math.min(1, Math.max(0, n))

/** A box the model gives as [ymin, xmin, ymax, xmax] out of 1000 → parts of the photo; nonsense → null. */
export function toBox(raw: unknown): Box | null {
  if (!Array.isArray(raw) || raw.length !== 4 || raw.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return null
  const [ymin, xmin, ymax, xmax] = (raw as number[]).map((n) => clamp(n / 1000))
  const w = xmax - xmin
  const h = ymax - ymin
  if (w <= 0.005 || h <= 0.005) return null
  const r = (n: number) => Math.round(n * 10000) / 10000
  return { x: r(xmin), y: r(ymin), w: r(w), h: r(h) }
}

function catalogLines(catalog: CatalogItem[]): string {
  return catalog.map((c, i) => `${i + 1}. ${c.name}${c.category ? ` | ${c.category}` : ''}${c.sku ? ` | SKU ${c.sku}` : ''}${c.variants.length > 1 ? ` | sizes/colours: ${c.variants.slice(0, 8).map((v) => v.title).join(', ')}` : ''}`).join('\n')
}

interface FirstItem { n?: number; variant?: string | null; shelf?: number | null; box?: unknown; confidence?: number }

/** Reads the rack photo with the catalog and, where it can, checks the finds against the products' own photos. */
export async function scanRack(
  g: GeminiCtx,
  photo: InlineMedia,
  rack: { name: string; shelves: number },
  catalog: CatalogItem[],
  loadImage: (url: string) => Promise<InlineMedia | null>,
): Promise<ScanResult> {
  if (!catalog.length) return { description: '', found: [] }
  const first: Content[] = [{ role: 'user', parts: [
    { inlineData: { mimeType: photo.mime, data: photo.data } },
    { text: `This is a photo of rack "${rack.name}" in a shop's warehouse. The rack has ${rack.shelves} shelf level(s); shelf 1 is the BOTTOM one, ${rack.shelves} the top.
Which of this shop's products can you see on it? Catalog, one product per line:
${catalogLines(catalog)}

Answer as JSON only: {"description": "what the rack holds, under 15 words", "items": [{"n": catalog line number, "variant": "size or colour if you can tell, else null", "shelf": shelf number 1 to ${rack.shelves} or null, "box": [ymin, xmin, ymax, xmax] where it is in the photo, each 0 to 1000, "confidence": 0 to 1}]}.
List a product once, at the place where most of it is. Only products from the catalog; [] when none can be seen. Boxes, bags or labels you cannot read: leave them out.` },
  ] }]
  const out = await generate({ ...via(g), contents: first, json: true, temperature: 0.1, maxOutputTokens: 1500, thinking: 0, timeoutMs: 40_000 }, g.fetch)
  const parsed = parseJson<{ description?: string; items?: FirstItem[] }>(out.text)
  const seen = new Set<string>()
  let found: Found[] = []
  for (const it of parsed?.items ?? []) {
    const c = catalog[Number(it.n) - 1]
    if (!c || seen.has(c.product_id)) continue
    seen.add(c.product_id)
    const variant = it.variant ? c.variants.find((v) => v.title.toLowerCase() === String(it.variant).trim().toLowerCase()) ?? null : null
    const shelf = Number.isInteger(it.shelf) && Number(it.shelf) >= 1 && Number(it.shelf) <= rack.shelves ? Number(it.shelf) : null
    found.push({ product_id: c.product_id, variant_id: variant?.id ?? null, name: c.name, variant: variant?.title ?? null, image: c.image,
      shelf, box: toBox(it.box), confidence: clamp(Number(it.confidence) || 0.5), checked: false })
  }
  found.sort((a, b) => b.confidence - a.confidence)
  found = found.slice(0, 40)

  // The best finds against their own photos: the model says which really are on the rack.
  const toCheck = found.filter((f) => f.image).slice(0, CHECK_LIMIT)
  if (toCheck.length) {
    const loaded = (await Promise.all(toCheck.map(async (f) => ({ f, img: await loadImage(f.image!).catch(() => null) })))).filter((x) => x.img)
    if (loaded.length) {
      const parts: Content['parts'] = [{ text: `Rack "${rack.name}" (shelf 1 = bottom of ${rack.shelves}):` }, { inlineData: { mimeType: photo.mime, data: photo.data } }]
      loaded.forEach((x, i) => parts.push({ text: `Product ${i + 1}: ${x.f.name}` }, { inlineData: { mimeType: x.img!.mime, data: x.img!.data } }))
      parts.push({ text: `For each product photo, is that same product on the rack photo (the same design, not only the same kind)? Answer as JSON only: {"products": [{"k": product number, "on_rack": true or false, "confidence": 0 to 1, "shelf": 1 to ${rack.shelves} or null, "box": [ymin, xmin, ymax, xmax] 0 to 1000 or null}]}` })
      const second = await generate({ ...via(g), contents: [{ role: 'user', parts }], json: true, temperature: 0.1, maxOutputTokens: 800, thinking: 0, timeoutMs: 40_000 }, g.fetch)
      const checks = parseJson<{ products?: Array<{ k?: number; on_rack?: boolean; confidence?: number; shelf?: number | null; box?: unknown }> }>(second.text)?.products ?? []
      for (const ch of checks) {
        const x = loaded[Number(ch.k) - 1]
        if (!x) continue
        x.f.checked = true
        x.f.confidence = ch.on_rack === false ? 0 : clamp(Number(ch.confidence) || x.f.confidence)
        if (Number.isInteger(ch.shelf) && Number(ch.shelf) >= 1 && Number(ch.shelf) <= rack.shelves) x.f.shelf = Number(ch.shelf)
        x.f.box = toBox(ch.box) ?? x.f.box
      }
    }
  }
  return {
    description: (parsed?.description ?? '').slice(0, 200),
    found: found.filter((f) => f.confidence >= MIN_CONFIDENCE).sort((a, b) => (b.shelf ?? 0) - (a.shelf ?? 0) || b.confidence - a.confidence),
  }
}
