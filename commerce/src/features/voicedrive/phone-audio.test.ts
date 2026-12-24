import { describe, expect, it } from 'vitest'
import { wavInfo } from '../../../pbx-gateway/controller/src/media.ts'
import { encodeWav, normalise, PHONE_RATE } from './phone-audio'

describe('phone audio', () => {
  it('makes the exact WAV the gateway accepts (8 kHz mono 16-bit)', () => {
    const tone = Float32Array.from({ length: PHONE_RATE * 2 }, (_, i) => Math.sin((i / PHONE_RATE) * 2 * Math.PI * 440) * 0.5)
    const wav = encodeWav(tone)
    expect(wav.length).toBe(44 + PHONE_RATE * 2 * 2)
    expect(wavInfo(wav)).toEqual({ seconds: 2, dataBytes: PHONE_RATE * 4 })
  })

  it('clips out-of-range samples instead of wrapping them', () => {
    const wav = encodeWav(Float32Array.from([2, -2, 0]))
    const v = new DataView(wav.buffer)
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([32767, -32768, 0])
  })

  it('brings a quiet file up to about -1 dB and leaves silence alone', () => {
    const quiet = normalise(Float32Array.from([0.1, -0.05, 0.02]))
    expect(Math.max(...quiet.map(Math.abs))).toBeCloseTo(0.89, 5)
    expect([...normalise(new Float32Array(4))]).toEqual([0, 0, 0, 0])
  })
})
