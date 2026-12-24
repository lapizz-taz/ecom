import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MediaStore, wavInfo } from './media.ts'
import { Recordings } from './recordings.ts'

/** A PCM WAV of `seconds` of silence. */
export function wav(seconds: number, rate = 8000, channels = 1, bits = 16): Uint8Array {
  const data = Math.round(seconds * rate) * channels * (bits / 8)
  const b = new Uint8Array(44 + data)
  const v = new DataView(b.buffer)
  const put = (at: number, s: string) => { for (let i = 0; i < 4; i++) b[at + i] = s.charCodeAt(i) }
  put(0, 'RIFF'); v.setUint32(4, 36 + data, true); put(8, 'WAVE'); put(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true); v.setUint32(24, rate, true)
  v.setUint32(28, rate * channels * (bits / 8), true); v.setUint16(32, channels * (bits / 8), true); v.setUint16(34, bits, true)
  put(36, 'data'); v.setUint32(40, data, true)
  return b
}

const dirs: string[] = []
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'vd-')); dirs.push(d); return d }
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })

describe('wavInfo', () => {
  it('accepts only 8 kHz mono 16-bit PCM with sound in it', () => {
    expect(wavInfo(wav(2))?.seconds).toBe(2)
    expect(wavInfo(wav(2, 44100))).toBeNull()
    expect(wavInfo(wav(2, 8000, 2))).toBeNull()
    expect(wavInfo(wav(0.01))).toBeNull()
    expect(wavInfo(new TextEncoder().encode('<html>not audio</html>'.padEnd(80)))).toBeNull()
  })
})

describe('the tune on disk', () => {
  const media = { code: 7, record: false, tune: 100, notice: null }

  it('downloads a new version once, keeps it, and removes the old one', async () => {
    const dir = await temp()
    await writeFile(join(dir, 'tune-7-99.wav'), wav(1))
    let links = 0, downloads = 0
    const store = new MediaStore(dir, '/var/lib/voicedrive/sounds/', async () => { links++; return { url: 'https://storage.example/t.wav' } },
      (async () => { downloads++; return new Response(wav(3) as BodyInit) }) as typeof fetch)
    const [a, b] = await Promise.all([store.prepare('c1', media, 'tune'), store.prepare('c2', media, 'tune')])
    expect(a).toBe('sound:/var/lib/voicedrive/sounds/tune-7-100')
    expect(b).toBe(a)
    expect(await store.prepare('c3', media, 'tune')).toBe(a)
    expect({ links, downloads }).toEqual({ links: 1, downloads: 1 })
    expect((await readdir(dir)).sort()).toEqual(['tune-7-100.wav'])
  })

  it('a wrong file, a failed download or no file leaves the call without a tune', async () => {
    const dir = await temp()
    const mp3 = new MediaStore(dir, '/s', async () => ({ url: 'https://x' }), (async () => new Response('ID3 not a wav'.padEnd(200))) as typeof fetch)
    expect(await mp3.prepare('c1', media, 'tune')).toBeNull()
    const down = new MediaStore(dir, '/s', async () => ({ url: 'https://x' }), (async () => new Response('no', { status: 403 })) as typeof fetch)
    expect(await down.prepare('c1', media, 'tune')).toBeNull()
    const none = new MediaStore(dir, '/s', async () => ({ url: null }))
    expect(await none.prepare('c1', media, 'tune')).toBeNull()
    expect(await none.prepare('c1', { ...media, tune: null }, 'tune')).toBeNull()
    expect(await readdir(dir)).toEqual([])
  })
})

describe('recordings', () => {
  const ID = '11111111-2222-4333-8444-555555555555'
  const encode = async (src: string, dst: string) => { await writeFile(dst, `mp3 of ${(await readFile(src)).length} bytes`) }

  it('makes an MP3, uploads it once to the signed link, reports it and removes both files', async () => {
    const dir = await temp()
    await writeFile(join(dir, `vdrec-${ID}.wav`), wav(4))
    const puts: Array<{ url: string; type: string | null }> = []
    const done: unknown[] = []
    const rec = new Recordings(dir, {
      recordingTarget: async () => ({ upload: { path: `m/recordings/2026-12/${ID}.mp3`, url: 'https://storage.example/upload?token=t' } }),
      recordingDone: async (...a) => { done.push(a) },
    }, encode, (async (url: string, init: RequestInit) => { puts.push({ url, type: new Headers(init.headers).get('content-type') }); return new Response('{}') }) as typeof fetch)
    expect(await rec.process(ID, false)).toBe(true)
    expect(puts).toEqual([{ url: 'https://storage.example/upload?token=t', type: 'audio/mpeg' }])
    expect(done).toEqual([[ID, `m/recordings/2026-12/${ID}.mp3`, 'mp3 of 64044 bytes'.length, 4]])
    expect(await readdir(dir)).toEqual([])
  })

  it('keeps the MP3 when the upload fails and finishes on the next try; drops files nobody wants', async () => {
    const dir = await temp()
    await writeFile(join(dir, `vdrec-${ID}.wav`), wav(2))
    let fail = true
    const rec = new Recordings(dir, {
      recordingTarget: async () => ({ upload: { path: 'p.mp3', url: 'https://u' } }), recordingDone: async () => undefined,
    }, encode, (async () => (fail ? new Response('down', { status: 503 }) : new Response('{}'))) as typeof fetch)
    expect(await rec.process(ID, false)).toBe(false)
    expect(await readdir(dir)).toEqual([`vdrec-${ID}.mp3`])
    fail = false
    await rec.sweep()
    expect(await readdir(dir)).toEqual([])

    await writeFile(join(dir, `vdrec-${ID}.wav`), wav(2))
    const unwanted = new Recordings(dir, { recordingTarget: async () => ({ upload: null }), recordingDone: async () => { throw new Error('no') } }, encode)
    expect(await unwanted.process(ID, false)).toBe(true)
    expect(await readdir(dir)).toEqual([])
  })
})
