// VoiceDrive gateway controller: connects Asterisk (ARI) to the VoiceDrive app.
import { chown, readFile, rename, writeFile } from 'node:fs/promises'
import { HttpApi } from './api.ts'
import { AriClient } from './ari.ts'
import { CallManager } from './calls.ts'
import { loadConfig } from './config.ts'
import { collectHealth } from './health.ts'
import { log } from './log.ts'
import { MediaStore } from './media.ts'
import { Recordings } from './recordings.ts'
import { renderTrunks } from './trunks.ts'

const cfg = loadConfig()
const ari = new AriClient(cfg.ariUrl, cfg.ariUser, cfg.ariPassword)
const api = new HttpApi(cfg.apiUrl, cfg.gatewayToken)
const media = new MediaStore(cfg.soundsDir, cfg.asteriskSoundsDir, (callId, kind) => api.media(callId, kind))
const recordings = new Recordings(cfg.recordingsDir, api)
const calls = new CallManager(ari, api, undefined, { media, recorder: recordings })
recordings.start()
let asteriskVersion = 'unknown'
let lastTrunkSync: { at: string; trunks: number; error?: string } | null = null

/** Writes the trunks file and reloads PJSIP only when it changed. */
async function syncTrunks(): Promise<void> {
  try {
    const trunks = await api.trunks()
    const conf = renderTrunks(trunks)
    const current = await readFile(cfg.trunksFile, 'utf8').catch(() => '')
    if (conf !== current) {
      await writeFile(`${cfg.trunksFile}.tmp`, conf, { mode: 0o640 })
      // Asterisk must be able to read it; nobody else needs to (it holds trunk passwords).
      if (cfg.trunksOwner) await chown(`${cfg.trunksFile}.tmp`, cfg.trunksOwner.uid, cfg.trunksOwner.gid)
      await rename(`${cfg.trunksFile}.tmp`, cfg.trunksFile)
      await ari.request('PUT', '/asterisk/modules/res_pjsip.so')
      await ari.request('PUT', '/asterisk/modules/res_pjsip_outbound_registration.so').catch(() => undefined)
      log('info', 'trunks updated', { trunks: trunks.length })
    }
    lastTrunkSync = { at: new Date().toISOString(), trunks: trunks.length }
  } catch (error) {
    lastTrunkSync = { at: new Date().toISOString(), trunks: 0, error: (error as Error).message }
    log('error', 'trunk sync failed', { error: (error as Error).message })
  }
}

async function ping(): Promise<void> {
  let trunks: Array<{ name: string; state: string }> = []
  let softphonesOnline = 0
  let asterisk: Record<string, unknown>
  try {
    const info = await ari.request<{ system?: { version?: string }; status?: { startup_time?: string; last_reload_time?: string } }>('GET', '/asterisk/info')
    asteriskVersion = info?.system?.version ?? asteriskVersion
    // Asterisk answers 404 while it has no PJSIP endpoint at all (a new gateway before its first trunk):
    // that is an empty list, not a failed check, or the gateway would never show as online.
    const endpoints = await ari.request<Array<{ resource: string; state: string }>>('GET', '/endpoints/PJSIP')
      .catch((error: Error) => { if (/ → 404 /.test(error.message)) return []; throw error })
    trunks = endpoints.filter((e) => e.resource.startsWith('vdtrunk-')).map((e) => ({ name: e.resource, state: e.state }))
    softphonesOnline = endpoints.filter((e) => /^vd\d+x\d+$/.test(e.resource) && e.state === 'online').length
    // Every call reaches the controller through the "voicedrive" app's event socket. Asterisk answering REST is not
    // enough: if it no longer lists the app, calls would fail, so say so and connect again.
    const registered = await ari.request('GET', '/applications/voicedrive')
      .then(() => true, (error: Error) => (/ → 404 /.test(error.message) ? false : null))
    if (registered === false) {
      log('warn', 'voicedrive app missing in Asterisk', { listening: ari.listening })
      ari.reconnect('the app was not registered in Asterisk')
    }
    asterisk = registered === false
      ? { ok: false, startedAt: info?.status?.startup_time ?? null, error: 'Asterisk answers, but calls cannot reach the controller (its event connection is down); reconnecting by itself' }
      : { ok: true, startedAt: info?.status?.startup_time ?? null, reloadedAt: info?.status?.last_reload_time ?? null, events: registered }
  } catch (error) {
    // Still check in, so Super Admin sees "Asterisk is not answering" instead of the whole gateway offline.
    asterisk = { ok: false, error: (error as Error).message.slice(0, 160) }
    log('error', 'Asterisk check failed', { error: (error as Error).message })
  }
  const health = await collectHealth({
    recordingsDir: cfg.recordingsDir, healthDir: cfg.healthDir, publicHost: cfg.publicHost, httpsPort: cfg.httpsPort, turnPort: cfg.turnPort,
  }).catch((error: Error) => ({ error: error.message.slice(0, 160) }))
  if ('services' in health) (health.services as Record<string, unknown>).asterisk = asterisk
  try {
    await api.ping(`Asterisk ${asteriskVersion}`, { trunks, softphonesOnline, activeCalls: calls.activeCalls, trunkSync: lastTrunkSync, health })
  } catch (error) {
    log('error', 'health ping failed', { error: (error as Error).message })
  }
}

ari.listen('voicedrive', (e) => void calls.onEvent(e), () => { void syncTrunks(); void ping() })
setInterval(() => void syncTrunks(), cfg.trunkSyncSeconds * 1000)
setInterval(() => void ping(), cfg.pingSeconds * 1000)
log('info', 'VoiceDrive controller started', { api: cfg.apiUrl, ari: cfg.ariUrl })

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { log('info', 'stopping', { sig }); process.exit(0) })
