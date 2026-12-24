// Finished call recordings: WAV from Asterisk → small MP3 → the app's private storage.
//
// Asterisk writes vdrec-<call id>.wav into a folder this process shares. After the call
// the file is made into a 16 kbit/s mono MP3 (lame; about 120 KB a minute), uploaded
// through a signed link the app gives only for lines that record, reported, and both
// files are deleted. A failed step is tried again every few minutes, from the files
// left on disk, so a restart loses nothing; after 7 days a file is given up and removed.
import { execFile } from 'node:child_process'
import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { log } from './log.ts'
import { wavInfo } from './media.ts'

export interface RecordingApi {
  recordingTarget(callId: string): Promise<{ upload: { path: string; url: string } | null }>
  recordingDone(callId: string, path: string, bytes: number, seconds: number): Promise<unknown>
}
export type Encoder = (wav: string, mp3: string) => Promise<void>

const NAME = /^vdrec-([0-9a-f-]{36})\.(wav|mp3)$/
const GIVE_UP_MS = 7 * 24 * 3600_000

export const lame: Encoder = (wav, mp3) => new Promise((resolve, reject) => {
  execFile('lame', ['--quiet', '-m', 'm', '-b', '16', wav, mp3], { timeout: 120_000 }, (error) => (error ? reject(error) : resolve()))
})

export class Recordings {
  private readonly dir: string
  private readonly api: RecordingApi
  private readonly encode: Encoder
  private readonly put: typeof fetch
  private readonly busy = new Set<string>()

  constructor(dir: string, api: RecordingApi, encode: Encoder = lame, put: typeof fetch = fetch) {
    this.dir = dir
    this.api = api
    this.encode = encode
    this.put = put
  }

  /** Starts the background retry of anything left on disk. */
  start(everyMs = 300_000) {
    setTimeout(() => void this.sweep(), 30_000).unref?.()
    setInterval(() => void this.sweep(), everyMs).unref?.()
  }

  /** A recorded call ended: upload it once Asterisk has closed the file. */
  done(callId: string): void {
    void this.process(callId, true)
  }

  async sweep(): Promise<void> {
    const ids = new Set<string>()
    for (const f of await readdir(this.dir).catch(() => [] as string[])) {
      const m = NAME.exec(f)
      if (m) ids.add(m[1])
    }
    for (const id of ids) await this.process(id, false)
  }

  /** @returns true when the recording is uploaded (or was not wanted) and the files are gone. */
  async process(callId: string, justEnded: boolean): Promise<boolean> {
    if (this.busy.has(callId)) return false
    this.busy.add(callId)
    const wav = join(this.dir, `vdrec-${callId}.wav`)
    const mp3 = join(this.dir, `vdrec-${callId}.mp3`)
    try {
      if (justEnded) await this.settled(wav)
      const age = await stat(wav).catch(() => stat(mp3)).then((s) => Date.now() - s.mtimeMs, () => null)
      if (age === null) return true
      if (age > GIVE_UP_MS) {
        log('error', 'recording not uploaded in 7 days; removed', { callId })
        await this.clean(wav, mp3)
        return true
      }
      let seconds = 0
      const head = await readFile(wav).catch(() => null)
      if (head) seconds = wavInfo(head)?.seconds ?? head.length / 16_000
      const target = await this.api.recordingTarget(callId)
      if (!target.upload) {
        // Not wanted (the line does not record, the call was not answered) or already saved.
        await this.clean(wav, mp3)
        return true
      }
      if (head) {
        await this.encode(wav, mp3)
        await rm(wav, { force: true })   // the MP3 is what goes up; keep it for a retry
      }
      const body = await readFile(mp3)
      if (!seconds) seconds = (body.length * 8) / 16_000
      const res = await this.put(target.upload.url, {
        method: 'PUT', body, headers: { 'Content-Type': 'audio/mpeg', 'x-upsert': 'true', 'Cache-Control': 'max-age=3600' },
        signal: AbortSignal.timeout(120_000),
      })
      if (!res.ok) throw new Error(`upload answered ${res.status}: ${(await res.text()).slice(0, 160)}`)
      await this.api.recordingDone(callId, target.upload.path, body.length, Math.round(seconds * 10) / 10)
      await this.clean(wav, mp3)
      log('info', 'recording uploaded', { callId, bytes: body.length, seconds: Math.round(seconds) })
      return true
    } catch (error) {
      log('warn', 'recording not uploaded yet, will retry', { callId, error: (error as Error).message })
      return false
    } finally {
      this.busy.delete(callId)
    }
  }

  /** Waits until Asterisk stops writing (the size holds still), at most about 10 s. */
  private async settled(file: string) {
    let last = -1
    for (let i = 0; i < 20; i++) {
      const size = await stat(file).then((s) => s.size, () => -1)
      if (size >= 0 && size === last) return
      last = size
      await new Promise((r) => setTimeout(r, 500))
    }
  }

  private async clean(...files: string[]) {
    for (const f of files) await rm(f, { force: true })
  }
}
