// Turns any audio file the browser can play (MP3, M4A, WAV, OGG …) into the WAV a phone line
// plays: 8 kHz, mono, 16-bit. Done in the browser, so the gateway only ever gets one format,
// and a 5-minute tune is under 5 MB.
export const PHONE_RATE = 8000
export const MAX_INPUT_BYTES = 25 * 1024 * 1024

/** A PCM WAV file (16-bit, mono) of these samples (-1…1). */
export function encodeWav(samples: Float32Array, rate = PHONE_RATE): Uint8Array {
  const data = samples.length * 2
  const out = new Uint8Array(44 + data)
  const v = new DataView(out.buffer)
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i) }
  text(0, 'RIFF'); v.setUint32(4, 36 + data, true); text(8, 'WAVE')
  text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  text(36, 'data'); v.setUint32(40, data, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return out
}

/** Brings the loudest point to about -1 dB, so a quiet file is not lost on a phone line. */
export function normalise(samples: Float32Array, target = 0.89): Float32Array {
  let peak = 0
  for (const s of samples) peak = Math.max(peak, Math.abs(s))
  if (peak < 1e-4) return samples
  const gain = target / peak
  return samples.map((s) => s * gain)
}

export interface PhoneAudio { wav: Blob; seconds: number; trimmed: boolean }

/** Decodes the file, keeps at most `maxSeconds`, mixes to mono at 8 kHz and makes a WAV. */
export async function toPhoneWav(file: File, maxSeconds: number): Promise<PhoneAudio> {
  if (file.size > MAX_INPUT_BYTES) throw new Error('The file is larger than 25 MB. Choose a shorter one.')
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  const ctx = new Ctx()
  let decoded: AudioBuffer
  try {
    decoded = await ctx.decodeAudioData(await file.arrayBuffer())
  } catch {
    throw new Error('This file could not be read as audio. Try an MP3, M4A or WAV file.')
  } finally {
    void ctx.close()
  }
  const seconds = Math.min(decoded.duration, maxSeconds)
  if (seconds < 0.5) throw new Error('The audio is shorter than half a second.')
  const frames = Math.ceil(seconds * PHONE_RATE)
  const offline = new OfflineAudioContext(1, frames, PHONE_RATE)
  const source = offline.createBufferSource()
  source.buffer = decoded
  source.connect(offline.destination)
  source.start(0, 0, seconds)
  const rendered = await offline.startRendering()
  const wav = encodeWav(normalise(rendered.getChannelData(0)))
  return { wav: new Blob([wav as BlobPart], { type: 'audio/wav' }), seconds, trimmed: decoded.duration > maxSeconds + 0.05 }
}
