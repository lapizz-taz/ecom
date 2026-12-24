// The line's caller tune and recording notice, kept on the gateway's disk.
//
// The app says which version a line has (with each allowed call); a version not on
// disk yet is fetched once through a 10-minute signed link, checked (an 8 kHz mono
// 16-bit WAV, as the admin page makes it) and saved as <kind>-<code>-<version>.wav in
// a folder Asterisk reads. Older versions of the same file are removed. Anything that
// goes wrong leaves the call as it was: no tune, no notice, never a failed call.
import { readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { log } from './log.ts'

export type MediaKind = 'tune' | 'notice'
export interface CallMedia { code: number; record: boolean; tune: number | null; notice: number | null }
export interface MediaLink { url: string | null; version?: number; code?: number }

export const MAX_AUDIO_BYTES = 6 * 1024 * 1024   // about 6½ minutes of 8 kHz mono

/** Reads a WAV header; null unless it is PCM 16-bit mono at 8 kHz with audio in it. */
export function wavInfo(buf: Uint8Array): { seconds: number; dataBytes: number } | null {
  if (buf.length < 44) return null
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const tag = (at: number) => String.fromCharCode(buf[at], buf[at + 1], buf[at + 2], buf[at + 3])
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  let at = 12
  let fmt: { format: number; channels: number; rate: number; bits: number; byteRate: number } | null = null
  while (at + 8 <= buf.length) {
    const id = tag(at)
    const size = view.getUint32(at + 4, true)
    const body = at + 8
    if (id === 'fmt ' && size >= 16 && body + 16 <= buf.length) {
      fmt = { format: view.getUint16(body, true), channels: view.getUint16(body + 2, true), rate: view.getUint32(body + 4, true),
        byteRate: view.getUint32(body + 8, true), bits: view.getUint16(body + 14, true) }
    } else if (id === 'data') {
      if (!fmt || fmt.format !== 1 || fmt.channels !== 1 || fmt.rate !== 8000 || fmt.bits !== 16) return null
      const dataBytes = Math.min(size, buf.length - body)
      if (dataBytes < 1600) return null   // under 0.1 s: nothing to hear
      return { seconds: dataBytes / fmt.byteRate, dataBytes }
    }
    at = body + size + (size % 2)
  }
  return null
}

export class MediaStore {
  private readonly dir: string
  private readonly asteriskDir: string
  private readonly link: (callId: string, kind: MediaKind) => Promise<MediaLink>
  private readonly download: typeof fetch
  private readonly inflight = new Map<string, Promise<string | null>>()

  /**
   * @param dir          where this process writes the files
   * @param asteriskDir  the same folder as Asterisk sees it (played by absolute path)
   * @param link         asks the app for a signed download link
   */
  constructor(dir: string, asteriskDir: string, link: (callId: string, kind: MediaKind) => Promise<MediaLink>, download: typeof fetch = fetch) {
    this.dir = dir
    this.asteriskDir = asteriskDir.replace(/\/+$/, '')
    this.link = link
    this.download = download
  }

  private name(kind: MediaKind, code: number, version: number) { return `${kind}-${code}-${version}` }

  /** The Asterisk media URI for this call's tune or notice, or null when there is none (or it could not be had). */
  prepare(callId: string, media: CallMedia | undefined, kind: MediaKind): Promise<string | null> {
    const version = media?.[kind]
    if (!media || version == null || !Number.isInteger(media.code) || !Number.isInteger(version)) return Promise.resolve(null)
    const name = this.name(kind, media.code, version)
    const running = this.inflight.get(name)
    if (running) return running
    const job = this.fetchOnce(callId, kind, media.code, version, name).finally(() => this.inflight.delete(name))
    this.inflight.set(name, job)
    return job
  }

  private async fetchOnce(callId: string, kind: MediaKind, code: number, version: number, name: string): Promise<string | null> {
    const file = join(this.dir, `${name}.wav`)
    const uri = `sound:${this.asteriskDir}/${name}`
    if (await stat(file).then((s) => s.isFile() && s.size > 44, () => false)) return uri
    try {
      const link = await this.link(callId, kind)
      if (!link.url) return null
      const res = await this.download(link.url, { signal: AbortSignal.timeout(8_000) })
      if (!res.ok) throw new Error(`download answered ${res.status}`)
      const declared = Number(res.headers.get('content-length') ?? 0)
      if (declared > MAX_AUDIO_BYTES) throw new Error(`file is ${declared} bytes, over the limit`)
      const buf = new Uint8Array(await res.arrayBuffer())
      if (buf.length > MAX_AUDIO_BYTES) throw new Error(`file is ${buf.length} bytes, over the limit`)
      const info = wavInfo(buf)
      if (!info) throw new Error('not an 8 kHz mono 16-bit WAV')
      await writeFile(`${file}.tmp`, buf, { mode: 0o644 })
      await rename(`${file}.tmp`, file)
      await this.removeOld(kind, code, name)
      log('info', 'audio saved', { kind, code, version, seconds: Math.round(info.seconds * 10) / 10 })
      return uri
    } catch (error) {
      log('warn', 'audio not available; the call goes on without it', { kind, code, version, error: (error as Error).message })
      return null
    }
  }

  private async removeOld(kind: MediaKind, code: number, keep: string) {
    const prefix = `${kind}-${code}-`
    for (const f of await readdir(this.dir).catch(() => [] as string[])) {
      if (f.startsWith(prefix) && f.endsWith('.wav') && f !== `${keep}.wav`) await rm(join(this.dir, f), { force: true })
    }
  }
}
