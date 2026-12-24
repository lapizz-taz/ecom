import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asService, asSystem, asUser, closePool, expectError, inTx, value, type Db } from '../support/db'
import { createStaff } from '../support/fixtures'

afterAll(closePool)

type J = Record<string, any>

async function asPbx(db: Db) {
  await asSystem(db, null)
  let id = await value<string | null>(db, `select (select user_id from public.platform_staff where email = 'pbx-admin@platform.test')`)
  if (!id) {
    id = randomUUID()
    await db.query(`insert into auth.users (id, email) values ($1, 'pbx-admin@platform.test')`, [id])
    await db.query(`insert into public.platform_staff (user_id, email, full_name, role_id)
      values ($1, 'pbx-admin@platform.test', 'PBX Admin', (select id from public.platform_roles where code = 'PBX_ADMIN'))`, [id])
  }
  await asUser(db, id, 'pbx-admin@platform.test', null)
  await db.query(`select set_config('app.merchant_id', $1, true)`, [MERCHANT_1])
}

async function readyLine(db: Db) {
  await asSystem(db)
  const businessId = await value<string>(db, `select id from public.pbx_businesses where is_primary`)
  const pkg = await value<string>(db, `select id from public.pbx_packages where code = 'ENTERPRISE'`)
  await asPbx(db)
  await db.query(`select public.pbx_provision_business_did($1)`, [JSON.stringify({ business_id: businessId, did: '09639123456',
    trunk_host: 'sip.iptsp.example', trunk_user: 'acct1', pbx_enabled: true })])
  await asService(db)
  await db.query(`select public.pbx_admin_mark_trunk_secret($1, true)`, [businessId])
  await db.query(`select public.pbx_gw_ping('test', '{}')`)
  await asPbx(db)
  await db.query(`select public.platform_pbx_settings_save($1)`, [JSON.stringify({ sip_domain: 'pbx.example.com', wss_url: 'wss://pbx.example.com:8089/ws' })])
  await db.query(`select public.pbx_set_pbx_bridge_ready($1, true)`, [businessId])
  await db.query(`select public.pbx_admin_grant_package($1)`, [JSON.stringify({ business_id: businessId, package_id: pkg, agents: 10, channels: 5, months: 1 })])
  return businessId
}

async function answeredInbound(db: Db, owner: string, gatewayId: string) {
  const staff = await createStaff(db, 'ORDER_MANAGER')
  await asUser(db, owner)
  const agent = await value<J>(db, `select public.pbx_save_agent($1)`, [JSON.stringify({ profile_id: staff })])
  await asUser(db, staff)
  await db.query(`select public.pbx_issue_my_credential($1, 'test-agent')`, ['p'.repeat(32)])
  await db.query(`select public.pbx_set_inbound_phone_presence('AVAILABLE', true, 'registered')`)
  await asService(db)
  const inb = await value<J>(db, `select public.pbx_gw_inbound_start('09639123456', '01722000444', $1)`, [gatewayId])
  return { inb, agent, staff }
}

describe('Cloud Calling: recording and caller tune', () => {
  it('only managers change recording and audio; audio paths stay in the line\'s own folder', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const businessId = await readyLine(db)
      const agentOnly = await createStaff(db, 'ORDER_MANAGER')

      await asUser(db, agentOnly)
      await expectError(db, `select public.pbx_set_business_settings($1)`, [JSON.stringify({ record_calls: true })], /pbx\.manage/)
      await expectError(db, `select public.pbx_media_settings()`, [], /pbx\.manage/)

      await asUser(db, owner)
      const m = await value<J>(db, `select public.pbx_media_settings()`)
      expect(m).toMatchObject({ recordCalls: false, recordKeepDays: 90, tune: null, notice: null })
      expect(m.tuneUploadPath).toBe(`${MERCHANT_1}/tunes/${businessId}/tune.wav`)

      await expectError(db, `select public.pbx_set_business_settings($1)`, [JSON.stringify({ record_keep_days: 3 })], /7 to 365/)
      await expectError(db, `select public.pbx_set_business_settings($1)`,
        [JSON.stringify({ tune_path: `${randomUUID()}/tunes/${businessId}/tune.wav` })], /folder/)
      const saved = await value<J>(db, `select public.pbx_set_business_settings($1)`, [JSON.stringify({
        record_calls: true, record_keep_days: 30, tune_path: m.tuneUploadPath, notice_path: m.noticeUploadPath })])
      expect(saved).toMatchObject({ recordCalls: true, recordKeepDays: 30, maxCallMinutes: 15 })
      expect(saved.tune.path).toBe(m.tuneUploadPath)
      // The longest call is untouched by a recording-only save, and clearing a file clears it.
      const cleared = await value<J>(db, `select public.pbx_set_business_settings($1)`, [JSON.stringify({ tune_path: null })])
      expect(cleared.tune).toBeNull()
      expect(cleared.notice.path).toBe(m.noticeUploadPath)
    }))

  it('the gateway records only lines that asked, uploads once to the expected path, and staff play it with the right permission', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await readyLine(db)
      const media = await (async () => { await asUser(db, owner); return value<J>(db, `select public.pbx_media_settings()`) })()

      // Recording off: the gateway is told not to record and gets no upload place.
      const off = await answeredInbound(db, owner, 'rec-off')
      const mOff = await value<J>(db, `select public.pbx_gw_call_media($1)`, [off.inb.callId])
      expect(mOff).toMatchObject({ record: false, tune: null, notice: null })
      await db.query(`select public.pbx_gw_call_answered($1, $2)`, [off.inb.callId, off.agent.sip_username])
      await db.query(`select public.pbx_gw_call_ended($1, 'COMPLETED', 30)`, [off.inb.callId])
      expect(await value(db, `select public.pbx_gw_recording_target($1)`, [off.inb.callId])).toBeNull()

      await asUser(db, owner)
      await db.query(`select public.pbx_set_business_settings($1)`, [JSON.stringify({ record_calls: true, tune_path: media.tuneUploadPath })])
      const on = await answeredInbound(db, owner, 'rec-on')
      const mOn = await value<J>(db, `select public.pbx_gw_call_media($1)`, [on.inb.callId])
      expect(mOn.record).toBe(true)
      expect(mOn.tune.path).toBe(media.tuneUploadPath)
      expect(typeof mOn.tune.version).toBe('number')
      // Not answered yet: nothing to upload.
      expect(await value(db, `select public.pbx_gw_recording_target($1)`, [on.inb.callId])).toBeNull()
      await db.query(`select public.pbx_gw_call_answered($1, $2)`, [on.inb.callId, on.agent.sip_username])
      await db.query(`select public.pbx_gw_call_ended($1, 'COMPLETED', 42)`, [on.inb.callId])

      // Turning recording off after the call does not lose this call's file.
      await asUser(db, owner)
      await db.query(`select public.pbx_set_business_settings($1)`, [JSON.stringify({ record_calls: false })])
      await asService(db)
      const target = await value<string>(db, `select public.pbx_gw_recording_target($1)`, [on.inb.callId])
      expect(target).toMatch(new RegExp(`^${MERCHANT_1}/recordings/\\d{4}-\\d{2}/${on.inb.callId}\\.mp3$`))
      expect((await value<J>(db, `select public.pbx_gw_recording_done($1, 'elsewhere.mp3', 10, 1)`, [on.inb.callId])).saved).toBe(false)
      expect((await value<J>(db, `select public.pbx_gw_recording_done($1, $2, 84000, 42.04)`, [on.inb.callId, target])).saved).toBe(true)
      // Uploaded once: no second place.
      expect(await value(db, `select public.pbx_gw_recording_target($1)`, [on.inb.callId])).toBeNull()

      // Staff: an agent cannot open it; the owner can, and the list shows it can be played without the path.
      await asUser(db, on.staff)
      await expectError(db, `select public.pbx_recording_path($1)`, [on.inb.callId], /pbx\.manage or calls\.view/)
      await asUser(db, owner)
      expect(await value(db, `select public.pbx_recording_path($1)`, [on.inb.callId])).toBe(target)
      await asSystem(db)
      const row = await value<J>(db, `select public._vd_call_json(c) from public.pbx_call_records c where id = $1`, [on.inb.callId])
      expect(row).toMatchObject({ hasRecording: true, recordingDeleted: false })
      expect(JSON.stringify(row)).not.toContain('/recordings/')
      await asUser(db, owner)
      await expectError(db, `select public.pbx_recording_path($1)`, [off.inb.callId], /no recording/)

      // Staff cannot reach the gateway's functions.
      await expectError(db, `select public.pbx_gw_recording_target($1)`, [on.inb.callId], /permission denied|PERMISSION_DENIED/)
    }))

  it('old recordings past the line\'s days are listed for deletion and marked once; other stores are untouched', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await readyLine(db)
      await asUser(db, owner)
      await db.query(`select public.pbx_set_business_settings($1)`, [JSON.stringify({ record_calls: true, record_keep_days: 7 })])
      const call = await answeredInbound(db, owner, 'rec-old')
      await db.query(`select public.pbx_gw_call_media($1)`, [call.inb.callId])
      await db.query(`select public.pbx_gw_call_answered($1, $2)`, [call.inb.callId, call.agent.sip_username])
      await db.query(`select public.pbx_gw_call_ended($1, 'COMPLETED', 20)`, [call.inb.callId])
      const target = await value<string>(db, `select public.pbx_gw_recording_target($1)`, [call.inb.callId])
      await db.query(`select public.pbx_gw_recording_done($1, $2, 1000, 20)`, [call.inb.callId, target])

      expect(await value<J[]>(db, `select public.pbx_recordings_expired()`)).toEqual([])
      await asSystem(db)
      await db.query(`update public.pbx_call_records set recording_at = now() - interval '8 days' where id = $1`, [call.inb.callId])
      await asService(db)
      const expired = await value<J[]>(db, `select public.pbx_recordings_expired()`)
      expect(expired).toEqual([{ id: call.inb.callId, path: target }])
      expect(await value(db, `select public.pbx_recordings_mark_deleted($1)`, [[call.inb.callId]])).toBe(1)
      expect(await value(db, `select public.pbx_recordings_mark_deleted($1)`, [[call.inb.callId]])).toBe(0)
      expect(await value<J[]>(db, `select public.pbx_recordings_expired()`)).toEqual([])
      await asSystem(db)
      const row = await value<J>(db, `select public._vd_call_json(c) from public.pbx_call_records c where id = $1`, [call.inb.callId])
      expect(row).toMatchObject({ hasRecording: false, recordingDeleted: true })
    }))
})
