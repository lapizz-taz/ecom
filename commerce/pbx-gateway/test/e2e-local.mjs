// Gateway end-to-end test (local only, never production). A real Chromium runs SIP.js (softphone-harness.ts)
// against the gateway's Asterisk, which talks to the fake IPTSP. Checks every call path and the billing.
//
// Needs: the local database (setup-local.sql), PostgREST, local-api.ts, the gateway Asterisk and controller,
// and the fake IPTSP container. See test/README-local.md for how to start them.
//
// Env: LOCAL_API (default http://127.0.0.1:54321), SUPABASE_ANON_KEY, OWNER_JWT (owner@example.com),
//      HARNESS_JS (the bundled softphone-harness.ts), PGURL (the local database), FAKE_CONTAINER (default vd-fake).
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const API = process.env.LOCAL_API ?? 'http://127.0.0.1:54321'
const ANON = process.env.SUPABASE_ANON_KEY
const USER = process.env.OWNER_JWT
const PGURL = process.env.PGURL ?? 'postgres://postgres:postgres@localhost:5432/vdlocal'
const FAKE = process.env.FAKE_CONTAINER ?? 'vd-fake'
const MERCHANT = '00000000-0000-4000-8000-000000000001'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
}

/** One row (or value) from the local database, as the database owner acting for merchant 1. */
function sql(query) {
  const out = execFileSync('psql', [PGURL, '-Atq', '-c', `select set_config('app.merchant_id', '${MERCHANT}', false)`, '-c', query], { encoding: 'utf8' })
  return out.trim().split('\n').slice(1).join('\n').trim()
}
/** A statement run as the local platform PBX admin (setup-local.sql creates them). */
function adminSql(query) {
  const claims = JSON.stringify({ sub: '00000000-0000-4000-8000-0000000000a1', role: 'authenticated', email: 'pbx-admin@platform.example' })
  execFileSync('psql', [PGURL, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c',
    `begin; set local role authenticated; select set_config('request.jwt.claims', '${claims}', true); ${query}; commit;`], { encoding: 'utf8' })
}
const sqlJson = (query) => JSON.parse(sql(`select coalesce(to_jsonb(x), 'null') from (${query}) x`) || 'null')
const balance = () => Number(sql(`select public._vd_balance(id) from public.pbx_businesses where merchant_id = '${MERCHANT}' and is_primary`))

async function call(path, body) {
  const r = await fetch(`${API}${path}`, { method: 'POST', headers: { apikey: ANON, authorization: `Bearer ${USER}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const text = await r.text()
  if (!r.ok) throw new Error(`${path} → ${r.status} ${text}`)
  return text ? JSON.parse(text) : null
}
const rpc = (name, args = {}) => call(`/rest/v1/rpc/${name}`, args)
const presence = (status) => rpc('pbx_set_inbound_phone_presence', { p_status: status, p_registered: true, p_registration_state: 'Registered', p_user_agent: 'e2e' })

const server = createServer((req, res) => {
  if (req.url === '/harness.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(readFileSync(process.env.HARNESS_JS)); return }
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end('<!doctype html><meta charset="utf-8"><title>softphone</title><script src="/harness.js"></script>')
}).listen(5180, '127.0.0.1')

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] })
const page = await (await browser.newContext({ permissions: ['microphone'] })).newPage()
page.on('console', (m) => { if (m.type() === 'error') console.log('  browser:', m.text()) })
await page.goto('http://127.0.0.1:5180/')

const events = () => page.evaluate(() => window.vdEvents())
async function waitEvent(match, since, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const e = (await events()).slice(since)
    if (e.some((x) => (typeof match === 'string' ? x === match : match.test(x)))) return true
    await sleep(200)
  }
  return false
}
async function waitRow(query, done, ms = 8000) {
  const end = Date.now() + ms
  let row = null
  while (Date.now() < end) {
    row = sqlJson(query)
    if (row && done(row)) return row
    await sleep(300)
  }
  return row
}
const CALL = (where) => `select id, direction, status, billed_seconds, cost_tk, vat_tk, charged_tk, hangup_cause, reject_reason, agent_extension from public.pbx_call_records where ${where} order by requested_at desc limit 1`

try {
  // ---------------------------------------------------------------- softphone
  const creds = await call('/functions/v1/voicedrive', { action: 'getMyWebRtcCredentials', userAgent: 'e2e' })
  check('softphone credentials from the app', !!creds?.password && /^wss?:\/\//.test(creds.wssUrl), creds?.sipUri)
  const domain = creds.sipUri.split('@')[1]
  await page.evaluate((c) => window.vdStart(c), creds)
  check('softphone registers with the gateway', await waitEvent('reg:Registered', 0, 10000))
  await presence('AVAILABLE')
  const start = balance()

  // ---------------------------------------------------------------- outgoing, answered
  let n = (await events()).length
  const req1 = await rpc('pbx_start_manual_call', { p_phone: '01711000111', p_callback_of: null })
  check('outgoing call requested in the app', !!req1?.id && !!req1?.dial, `dial ${req1?.dial}`)
  await page.evaluate(([d, dom, id]) => window.vdCall(d, dom, id), [req1.dial, domain, req1.id])
  check('outgoing call answered by the customer', await waitEvent('out:Established', n, 15000))
  await sleep(2500)
  const stats = await page.evaluate(() => window.vdStats())
  check('audio both ways on the outgoing call', !!stats && stats.received > 20 && stats.sent > 20, JSON.stringify(stats))
  check('customer hangs up, call ends', await waitEvent('out:Terminated', n, 15000))
  const r1 = await waitRow(CALL(`id = '${req1.id}'`), (r) => r.status === 'COMPLETED' && r.charged_tk != null)
  check('outgoing call recorded as completed', r1?.status === 'COMPLETED', JSON.stringify(r1))
  const secs = Number(r1?.billed_seconds ?? -1)
  check('gateway timed the talk (about 4 s)', secs >= 3 && secs <= 6, `${secs} s`)
  const expected = Math.round((secs * 0.40 / 60) * 1.15 * 10000) / 10000
  check('charge = seconds × 0.40 tk/min + 15% VAT', Math.abs(Number(r1?.charged_tk) - expected) < 0.0002, `${r1?.charged_tk} tk, expected ${expected}`)
  const ledger1 = sqlJson(`select count(*)::int n, sum(amount_tk) s from public.pbx_ledger where call_id = '${req1.id}'`)
  check('charged once in the ledger', ledger1?.n === 1 && Math.abs(Number(ledger1.s) + Number(r1?.charged_tk)) < 0.0002, JSON.stringify(ledger1))
  const after1 = balance()
  check('balance went down by the charge', Math.abs(start - after1 - Number(r1?.charged_tk)) < 0.0002, `${start} → ${after1}`)

  // ---------------------------------------------------------------- outgoing, busy
  await sleep(1000)
  n = (await events()).length
  const req2 = await rpc('pbx_start_manual_call', { p_phone: '01811000222', p_callback_of: null })
  await page.evaluate(([d, dom, id]) => window.vdCall(d, dom, id), [req2.dial, domain, req2.id])
  const ended2 = await waitEvent('out:Terminated', n, 15000)
  const est2 = (await events()).slice(n).includes('out:Established')
  check('busy customer: call ends without being answered', ended2 && !est2)
  const r2 = await waitRow(CALL(`id = '${req2.id}'`), (r) => !['REQUESTED', 'RINGING', 'ANSWERED'].includes(r.status))
  check('busy call recorded as busy and not charged', r2?.status === 'BUSY' && !Number(r2?.charged_tk), JSON.stringify(r2))

  // ---------------------------------------------------------------- outgoing, never requested
  await sleep(1000)
  n = (await events()).length
  const fakeId = randomUUID()
  await page.evaluate(([d, dom, id]) => window.vdCall(d, dom, id), ['01711000111', domain, fakeId]).catch(() => undefined)
  const ended3 = await waitEvent('out:Terminated', n, 15000)
  const est3 = (await events()).slice(n).includes('out:Established')
  check('a call nobody requested is refused', ended3 && !est3)
  check('the refused call costs nothing', Math.abs(balance() - after1) < 0.0002 && !sql(`select 1 from public.pbx_call_records where id = '${fakeId}'`))

  // ---------------------------------------------------------------- incoming, answered
  await sleep(1000)
  n = (await events()).length
  const before4 = sql(`select coalesce(max(requested_at)::text, '') from public.pbx_call_records where direction = 'INBOUND'`)
  execFileSync('docker', ['exec', FAKE, 'asterisk', '-rx', 'channel originate Local/call@out extension s@hold'])
  check('incoming call rings the softphone with its call id', await waitEvent(/^invite:[0-9a-f-]{36}$/, n, 15000))
  check('incoming call answered', await waitEvent('in:Established', n, 10000))
  await sleep(2500)
  const stats4 = await page.evaluate(() => window.vdStats())
  check('audio both ways on the incoming call', !!stats4 && stats4.received > 20 && stats4.sent > 20, JSON.stringify(stats4))
  check('caller hangs up, call ends', await waitEvent('in:Terminated', n, 15000))
  const r4 = await waitRow(CALL(`direction = 'INBOUND' and requested_at::text > '${before4}'`), (r) => r.status === 'COMPLETED')
  check('incoming call recorded with the agent', r4?.status === 'COMPLETED' && r4?.agent_extension === '101', JSON.stringify(r4))

  // ---------------------------------------------------------------- incoming, nobody available
  await presence('AWAY')
  await sleep(1000)
  n = (await events()).length
  const before5 = sql(`select coalesce(max(requested_at)::text, '') from public.pbx_call_records where direction = 'INBOUND'`)
  execFileSync('docker', ['exec', FAKE, 'asterisk', '-rx', 'channel originate Local/call@out extension s@hold'])
  const r5 = await waitRow(CALL(`direction = 'INBOUND' and requested_at::text > '${before5}'`), (r) => !['REQUESTED', 'RINGING', 'ANSWERED'].includes(r.status), 20000)
  const rang5 = (await events()).slice(n).some((x) => x.startsWith('invite:'))
  check('incoming call with nobody available is a missed call', r5?.status === 'NO_ANSWER' && !rang5, JSON.stringify(r5))
  const missed = await rpc('pbx_get_recent_missed_inbound_calls', {}).catch((e) => ({ error: e.message }))
  const list = Array.isArray(missed) ? missed : missed?.items ?? missed?.calls ?? []
  check('missed call listed in Missed & Callback', Array.isArray(list) && list.some((c) => c.id === r5?.id), Array.isArray(list) ? `${list.length} listed` : JSON.stringify(missed).slice(0, 200))

  // ---------------------------------------------------------------- calling back the missed call
  await presence('AVAILABLE')
  await sleep(1000)
  n = (await events()).length
  const cb = await rpc('pbx_start_manual_call', { p_phone: null, p_callback_of: r5.id })
  check('call back the missed caller from the app', !!cb?.id && cb?.dial === '01722000444', `dial ${cb?.dial}`)
  await page.evaluate(([d, dom, id]) => window.vdCall(d, dom, id), [cb.dial, domain, cb.id])
  check('callback answered and ended', (await waitEvent('out:Established', n, 15000)) && (await waitEvent('out:Terminated', n, 15000)))
  const rcb = await waitRow(`select kind, callback_of, status, charged_tk from public.pbx_call_records where id = '${cb.id}'`, (r) => r.status === 'COMPLETED' && r.charged_tk != null)
  check('callback recorded against the missed call and charged', rcb?.kind === 'CALLBACK' && rcb?.callback_of === r5.id && Number(rcb?.charged_tk) > 0, JSON.stringify(rcb))

  // ---------------------------------------------------------------- the balance runs out during a call
  // 0.095 tk at 0.46 tk/min (VAT included) buys 12 seconds; the customer would talk for a minute.
  adminSql(`select public.platform_pbx_adjust_balance('${MERCHANT}', ${(0.095 - balance()).toFixed(4)}, 'End-to-end test: leave 0.095 tk')`)
  const low = balance()
  check('balance set to 0.095 tk for the test', Math.abs(low - 0.095) < 0.0002, `${low} tk`)
  await sleep(1000)
  n = (await events()).length
  const req6 = await rpc('pbx_start_manual_call', { p_phone: '01911000333', p_callback_of: null })
  await page.evaluate(([d, dom, id]) => window.vdCall(d, dom, id), [req6.dial, domain, req6.id])
  check('long call answered', await waitEvent('out:Established', n, 15000))
  check('gateway cuts the call when the money runs out', await waitEvent('out:Terminated', n, 30000))
  const r6 = await waitRow(CALL(`id = '${req6.id}'`), (r) => r.status === 'COMPLETED' && r.charged_tk != null)
  const s6 = Number(r6?.billed_seconds ?? -1)
  check('cut at about 12 seconds', s6 >= 10 && s6 <= 13, `${s6} s`)
  check('never charged more than the balance', Number(r6?.charged_tk) <= low + 0.0001 && balance() >= -0.0001, `charged ${r6?.charged_tk}, balance now ${balance()}`)

  // ---------------------------------------------------------------- too little balance to start a call
  await sleep(1000)
  n = (await events()).length
  let refusedInApp = null
  const req7 = await rpc('pbx_start_manual_call', { p_phone: '01711000111', p_callback_of: null }).catch((e) => { refusedInApp = e.message; return null })
  if (req7) {
    await page.evaluate(([d, dom, id]) => window.vdCall(d, dom, id), [req7.dial, domain, req7.id])
    const ended7 = await waitEvent('out:Terminated', n, 15000)
    const r7 = await waitRow(CALL(`id = '${req7.id}'`), (r) => r.status !== 'REQUESTED')
    check('no balance: the call is refused and costs nothing', ended7 && !(await events()).slice(n).includes('out:Established') && r7?.status === 'REJECTED' && !Number(r7?.charged_tk),
      `refused at the gateway: ${r7?.reject_reason}`)
  } else {
    check('no balance: the app refuses to start the call', /balance|top.?up|recharge/i.test(refusedInApp ?? ''), refusedInApp?.slice(0, 160))
  }
  adminSql(`select public.platform_pbx_adjust_balance('${MERCHANT}', 50, 'End-to-end test: top the balance back up')`)

  // ---------------------------------------------------------------- caller tune and recording (SQL 65)
  const WORK = process.env.VD_WORK
  const ariAuth = 'Basic ' + Buffer.from(`voicedrive:${process.env.ARI_PASSWORD}`).toString('base64')
  const playback = async (id) => {
    const r = await fetch(`http://127.0.0.1:8088/ari/playbacks/${id}`, { headers: { authorization: ariAuth } })
    return r.ok ? r.json() : null
  }
  const media = await rpc('pbx_media_settings', {})
  for (const [kind, freq, secs] of [['tune', 440, 3], ['notice', 660, 1.5]]) {
    const file = `${WORK}/storage/pbx-audio/${media[`${kind}UploadPath`]}`
    mkdirSync(dirname(file), { recursive: true })
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${secs}`, '-ar', '8000', '-ac', '1', '-acodec', 'pcm_s16le', file])
  }
  const saved = await rpc('pbx_set_business_settings', { p: { record_calls: true, tune_path: media.tuneUploadPath, notice_path: media.noticeUploadPath } })
  check('recording, tune and notice saved for the line', saved?.recordCalls === true && !!saved?.tune && !!saved?.notice)
  const mp3 = (path) => {
    const f = `${WORK}/storage/pbx-audio/${path}`
    if (!existsSync(f)) return null
    const b = readFileSync(f)
    return { bytes: b.length, mp3: (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) }
  }
  const leftOver = (id) => readdirSync(`${WORK}/recordings`).filter((f) => f.includes(id))

  // Incoming: the agent picks up after 3 s; meanwhile the caller should hear the tune.
  await presence('AVAILABLE')
  await page.evaluate(() => { window.vdAnswerAfterMs = 3000 })
  await sleep(1000)
  n = (await events()).length
  const before10 = sql(`select coalesce(max(requested_at)::text, '') from public.pbx_call_records where direction = 'INBOUND'`)
  execFileSync('docker', ['exec', FAKE, 'asterisk', '-rx', 'channel originate Local/call@out extension s@hold'])
  check('tune line: incoming call rings the agent', await waitEvent(/^invite:/, n, 15000))
  const c10 = await waitRow(CALL(`direction = 'INBOUND' and requested_at::text > '${before10}'`), (r) => !!r.id)
  let tune = null
  for (let i = 0; i < 20 && !tune; i++) { tune = await playback(`vdp-${c10.id}-1`); if (!tune) await sleep(150) }
  check('the caller hears the tune while the agent rings', !!tune && /tune-\d+-\d+$/.test(tune.media_uri ?? '') && ['playing', 'queued'].includes(tune.state), JSON.stringify(tune))
  check('the agent picks up', await waitEvent('in:Established', n, 10000))
  let notice = null
  for (let i = 0; i < 10 && !notice; i++) { notice = await playback(`vdn-${c10.id}`); if (!notice) await sleep(100) }
  check('the recording notice plays into the joined call', !!notice && /notice-\d+-\d+$/.test(notice.media_uri ?? ''), JSON.stringify(notice))
  check('the tune stopped when the agent picked up', !(await playback(`vdp-${c10.id}-1`)))
  check('tune call ends', await waitEvent('in:Terminated', n, 20000))
  const rec10 = await waitRow(`select recording_path, recording_seconds::float s, recording_bytes from public.pbx_call_records where id = '${c10.id}'`, (r) => !!r.recording_path, 45000)
  const f10 = rec10?.recording_path ? mp3(rec10.recording_path) : null
  check('incoming recording uploaded as an MP3 and saved on the call', !!f10?.mp3 && f10.bytes === Number(rec10.recording_bytes) && rec10.s > 1 && rec10.s < 8,
    `${JSON.stringify(rec10)} ${JSON.stringify(f10)}`)
  check('the gateway kept no copy', leftOver(c10.id).length === 0, leftOver(c10.id).join(','))
  await page.evaluate(() => { window.vdAnswerAfterMs = 0 })

  // Outgoing, recorded.
  await sleep(1000)
  n = (await events()).length
  const req11 = await rpc('pbx_start_manual_call', { p_phone: '01711000111', p_callback_of: null })
  await page.evaluate(([d, dom, id]) => window.vdCall(d, dom, id), [req11.dial, domain, req11.id])
  check('recorded outgoing call answered', await waitEvent('out:Established', n, 15000))
  check('recorded outgoing call ends', await waitEvent('out:Terminated', n, 15000))
  const rec11 = await waitRow(`select recording_path, recording_seconds::float s from public.pbx_call_records where id = '${req11.id}'`, (r) => !!r.recording_path, 45000)
  const f11 = rec11?.recording_path ? mp3(rec11.recording_path) : null
  check('outgoing recording uploaded (about 4 s)', !!f11?.mp3 && rec11.s >= 2.5 && rec11.s <= 7, `${JSON.stringify(rec11)} ${JSON.stringify(f11)}`)
  check('only lines that record: the path is the store\'s own folder', String(rec11?.recording_path ?? '').startsWith(`${MERCHANT}/recordings/`))

  // Off again: the next calls ring plainly and are not recorded.
  await rpc('pbx_set_business_settings', { p: { record_calls: false, tune_path: null, notice_path: null } })
  await sleep(1000)
  n = (await events()).length
  const req12 = await rpc('pbx_start_manual_call', { p_phone: '01711000111', p_callback_of: null })
  await page.evaluate(([d, dom, id]) => window.vdCall(d, dom, id), [req12.dial, domain, req12.id])
  await waitEvent('out:Terminated', n, 20000)
  await sleep(4000)
  const rec12 = sqlJson(`select recording_wanted, recording_path from public.pbx_call_records where id = '${req12.id}'`)
  check('recording off: the call is not recorded', rec12?.recording_wanted === false && rec12?.recording_path === null && leftOver(req12.id).length === 0, JSON.stringify(rec12))

  // ---------------------------------------------------------------- the agent does not pick up
  await presence('AVAILABLE')
  await page.evaluate(() => { window.vdAutoAnswer = false })
  await sleep(1000)
  n = (await events()).length
  const before8 = sql(`select coalesce(max(requested_at)::text, '') from public.pbx_call_records where direction = 'INBOUND'`)
  execFileSync('docker', ['exec', FAKE, 'asterisk', '-rx', 'channel originate Local/call@out extension s@hold'])
  check('incoming call rings the agent', await waitEvent(/^invite:/, n, 15000))
  const r8 = await waitRow(CALL(`direction = 'INBOUND' and requested_at::text > '${before8}'`), (r) => !['REQUESTED', 'RINGING', 'ANSWERED'].includes(r.status), 60000)
  check('nobody picks up: a missed call after the ring time', r8?.status === 'NO_ANSWER' && !(await events()).slice(n).includes('in:Established'), JSON.stringify(r8))
  await page.evaluate(() => { window.vdAutoAnswer = true })

  // ---------------------------------------------------------------- the phone was closed without telling the app
  await presence('AVAILABLE')
  await page.evaluate(() => window.vdStop())
  await sleep(1500)
  const before9 = sql(`select coalesce(max(requested_at)::text, '') from public.pbx_call_records where direction = 'INBOUND'`)
  const t9 = Date.now()
  execFileSync('docker', ['exec', FAKE, 'asterisk', '-rx', 'channel originate Local/call@out extension s@hold'])
  const r9 = await waitRow(CALL(`direction = 'INBOUND' and requested_at::text > '${before9}'`), (r) => !['REQUESTED', 'RINGING', 'ANSWERED'].includes(r.status), 60000)
  check('a closed phone: the caller ends up as a missed call, not stuck ringing', r9?.status === 'NO_ANSWER', `${JSON.stringify(r9)}; after ${Math.round((Date.now() - t9) / 1000)} s`)
} catch (error) {
  check('test ran to the end', false, error.message)
} finally {
  await page.evaluate(() => window.vdHangup()).catch(() => undefined)
  await browser.close()
  server.close()
  const failed = results.filter((r) => !r.ok).length
  console.log(`\n${results.length - failed} passed, ${failed} failed`)
  process.exitCode = failed ? 1 : 0
}
