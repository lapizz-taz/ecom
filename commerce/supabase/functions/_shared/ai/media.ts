// Photos and voice notes for Gemini: what a customer sent (WhatsApp media through the Graph API with the channel's
// token; Messenger and Instagram files from Meta's CDN address) and the shop's product photos, made small first.
import type { InboxGraph } from '../inbox/meta.ts'
import type { AiMessage, InlineMedia } from './types.ts'
import { isPublicHttpUrl, readCapped, safeFetch } from '../net.ts'

/** Gemini takes inline files up to 20 MB per request; a photo or a voice note is kept under this. */
export const MAX_MEDIA_BYTES = 8 * 1024 * 1024

export function base64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

/** The kinds Gemini reads; voice notes from WhatsApp are OGG Opus, Messenger's are MP4 (AAC). */
export function geminiMime(mime: string | null | undefined, kind: 'image' | 'audio'): string | null {
  const m = (mime ?? '').split(';')[0].trim().toLowerCase()
  if (kind === 'image') return /^image\/(jpeg|jpg|png|webp|heic|heif)$/.test(m) ? m.replace('jpg', 'jpeg') : m.startsWith('image/') ? 'image/jpeg' : null
  if (/^audio\/(ogg|opus|mpeg|mp3|wav|x-wav|aac|flac|aiff|mp4|m4a|x-m4a|amr)$/.test(m)) return m === 'audio/opus' ? 'audio/ogg' : m === 'audio/x-wav' ? 'audio/wav' : m === 'audio/m4a' || m === 'audio/x-m4a' ? 'audio/mp4' : m
  if (m === 'video/mp4') return 'audio/mp4'
  // A browser's own recording, when it could not be turned into WAV (Gemini's documented audio types are above).
  if (m === 'audio/webm' || m === 'video/webm') return 'audio/webm'
  return kind === 'audio' && m === 'application/octet-stream' ? 'audio/ogg' : null
}

/**
 * What a voice note really is, from its first bytes (a file server's label can be wrong, and Messenger's voice clips
 * are MP4 files whatever they are called): MP4 (AAC inside), OGG, MP3, WAV, FLAC, plain AAC, WebM, AMR; null when
 * unknown.
 */
export function sniffAudio(bytes: Uint8Array): string | null {
  const at = (i: number, s: string) => [...s].every((c, k) => bytes[i + k] === c.charCodeAt(0))
  if (bytes.length < 12) return null
  if (at(4, 'ftyp')) return 'audio/mp4'
  if (at(0, 'OggS')) return 'audio/ogg'
  if (at(0, 'RIFF') && at(8, 'WAVE')) return 'audio/wav'
  if (at(0, 'fLaC')) return 'audio/flac'
  if (at(0, 'FORM') && at(8, 'AIF')) return 'audio/aiff'
  if (at(0, '#!AMR')) return 'audio/amr'
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'audio/webm'
  if (at(0, 'ID3')) return 'audio/mp3'
  // A frame's sync bits: AAC (ADTS, layer bits 00) or MP3.
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return 'audio/aac'
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mp3'
  return null
}

async function fetchCapped(url: string, f: typeof fetch, headers: Record<string, string> = {}): Promise<{ bytes: Uint8Array; mime: string } | null> {
  // Public web addresses only, each redirect checked again, and the body read only up to the limit (#38).
  if (!isPublicHttpUrl(url, { allowHttp: true })) return null
  let r: Response
  try {
    r = await safeFetch(url, { headers, signal: AbortSignal.timeout(20_000) }, { allowHttp: true, fetchImpl: f })
  } catch {
    return null
  }
  if (!r.ok) {
    await r.body?.cancel().catch(() => undefined)
    return null
  }
  try {
    const bytes = await readCapped(r, MAX_MEDIA_BYTES)
    return { bytes, mime: r.headers.get('content-type') ?? 'application/octet-stream' }
  } catch {
    return null
  }
}

/** The first photo or voice note of a customer message, as Gemini takes it; null when there is none or it is too large. */
export async function customerMedia(m: AiMessage, graph: InboxGraph | null, f: typeof fetch = fetch): Promise<InlineMedia | null> {
  const a = (m.attachments ?? []).find((x) => x.type === 'image' || x.type === 'audio')
  if (!a) return null
  const kind = a.type === 'image' ? 'image' : 'audio'
  let file: { bytes: Uint8Array; mime: string } | null = null
  if (a.media_id && graph) {
    const meta = await graph.get<{ url: string; mime_type?: string; file_size?: number }>(a.media_id)
    if ((meta.file_size ?? 0) > MAX_MEDIA_BYTES) return null
    const d = await graph.download(meta.url)
    file = { bytes: d.bytes, mime: meta.mime_type ?? d.mime }
  } else if (a.url) {
    file = await fetchCapped(a.url, f)
  }
  if (!file || file.bytes.length > MAX_MEDIA_BYTES) return null
  const mime = (kind === 'audio' ? sniffAudio(file.bytes) : null) ?? geminiMime(a.mime ?? file.mime, kind) ?? geminiMime(file.mime, kind)
  return mime ? { mime, data: base64(file.bytes) } : null
}

/** A product photo at about 400 px wide: Shopify's CDN and Supabase Storage resize on request. */
export function smallImageUrl(url: string, width = 400): string {
  try {
    const u = new URL(url)
    if (u.hostname.endsWith('cdn.shopify.com') || u.hostname.endsWith('shopify.com')) {
      u.searchParams.set('width', String(width))
      return u.toString()
    }
    if (u.pathname.includes('/storage/v1/object/public/')) {
      u.pathname = u.pathname.replace('/storage/v1/object/public/', '/storage/v1/render/image/public/')
      u.searchParams.set('width', String(width))
      u.searchParams.set('resize', 'contain')
      return u.toString()
    }
    return url
  } catch {
    return url
  }
}

export async function productImage(url: string, f: typeof fetch = fetch): Promise<InlineMedia | null> {
  const file = await fetchCapped(smallImageUrl(url), f).catch(() => null) ?? await fetchCapped(url, f).catch(() => null)
  if (!file) return null
  const mime = geminiMime(file.mime, 'image')
  return mime ? { mime, data: base64(file.bytes) } : null
}
