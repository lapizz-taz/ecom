import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asService, asSystem, asUser, closePool, expectError, inTx, value, type Db } from '../support/db'

afterAll(closePool)

// SQL 67 (26 Dec 2026, the owner's readiness check before iHelpBD's line): a line company may check our server's
// IP address instead of a password, and may send calls from more than one address.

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
const provision = (db: Db, businessId: string, p: J) =>
  db.query(`select public.pbx_provision_business_did($1)`, [JSON.stringify({ business_id: businessId, did: '09639123456', trunk_host: 'SIP.iHelp.example', ...p })])
async function trunks(db: Db) {
  await asService(db)
  return value<J[]>(db, `select public.pbx_gw_trunks()`)
}

describe('Cloud Calling lines checked by IP address', () => {
  it('an IP-checked line reaches the gateway with no password; a password line waits for its password', () =>
    inTx(async (db) => {
      await asSystem(db)
      const businessId = await value<string>(db, `select id from public.pbx_businesses where is_primary`)
      const merchant = await value<string>(db, `select merchant_id from public.pbx_businesses where id = $1`, [businessId])
      await asPbx(db)
      await provision(db, businessId, { trunk_user: 'acct1', pbx_enabled: true })
      expect((await trunks(db)).filter((t) => t.businessId === businessId)).toEqual([])

      await asPbx(db)
      await provision(db, businessId, { trunk_auth: 'ip', trunk_user: '', trunk_register: true, trunk_match: '203.0.113.10, 198.51.100.0/24\nSIP.iHelp.example' })
      const t = (await trunks(db)).find((x) => x.businessId === businessId)!
      expect(t).toMatchObject({ auth: 'IP', register: false, user: null, host: 'sip.ihelp.example' })
      expect(t.match).toEqual(['198.51.100.0/24', '203.0.113.10', 'sip.ihelp.example'])

      // Marked tested without a password once the gateway checks in; the line check agrees.
      await asService(db)
      await db.query(`select public.pbx_gw_ping('test', '{}')`)
      await asPbx(db)
      await db.query(`select public.pbx_set_pbx_bridge_ready($1, true)`, [businessId])
      const check = await value<J>(db, `select public.platform_pbx_check($1)`, [merchant])
      expect(check.checks.find((c: J) => c.key === 'secret')).toMatchObject({ ok: true, detail: "No password: the line company checks our server's IP address" })
      const line = await value<J>(db, `select public.platform_pbx_setup($1, '{}'::jsonb)`, [merchant])
      expect(line).toMatchObject({ trunk_auth: 'IP', trunk_match: ['198.51.100.0/24', '203.0.113.10', 'sip.ihelp.example'] })

      // Back to a password line: off the gateway again until the password is saved; changing it needs a new test.
      await asPbx(db)
      await provision(db, businessId, { trunk_auth: 'PASSWORD', trunk_user: 'acct1' })
      expect((await trunks(db)).filter((x) => x.businessId === businessId)).toEqual([])
      await asSystem(db)
      expect(await value(db, `select bridge_ready from public.pbx_businesses where id = $1`, [businessId])).toBe(false)
    }))

  it('refuses TLS, a bad address and more than 10 addresses; other saves keep the addresses', () =>
    inTx(async (db) => {
      await asSystem(db)
      const businessId = await value<string>(db, `select id from public.pbx_businesses where is_primary`)
      await asPbx(db)
      await expectError(db, `select public.pbx_provision_business_did($1)`,
        [JSON.stringify({ business_id: businessId, did: '09639123456', trunk_host: 'sip.ihelp.example', trunk_transport: 'tls' })], /TLS lines are not supported/)
      await expectError(db, `select public.pbx_provision_business_did($1)`,
        [JSON.stringify({ business_id: businessId, did: '09639123456', trunk_host: 'sip.ihelp.example', trunk_match: ['10.0.0.1; drop'] })], /not an IP address/)
      await expectError(db, `select public.pbx_provision_business_did($1)`,
        [JSON.stringify({ business_id: businessId, did: '09639123456', trunk_host: 'sip.ihelp.example', trunk_match: Array.from({ length: 11 }, (_, i) => `10.0.0.${i + 1}`) })], /up to 10/)
      await expectError(db, `select public.pbx_provision_business_did($1)`,
        [JSON.stringify({ business_id: businessId, did: '09639123456', trunk_host: 'sip.ihelp.example', trunk_auth: 'TOKEN' })], /how the line company checks us/)

      await provision(db, businessId, { trunk_match: ['203.0.113.10'] })
      await provision(db, businessId, { dial_format: 'E164' })
      await asSystem(db)
      expect(await value(db, `select trunk_match from public.pbx_businesses where id = $1`, [businessId])).toEqual(['203.0.113.10'])
      expect(await value(db, `select trunk_auth from public.pbx_businesses where id = $1`, [businessId])).toBe('PASSWORD')
    }))
})
