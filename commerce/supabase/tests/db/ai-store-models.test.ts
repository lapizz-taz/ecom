import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, expectError, inTx, MERCHANT_1, value } from '../support/db'
import { createPlatformStaff, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 55: Super Admin chooses which AI models a store uses (null = all models).
type View = { stores: Array<{ id: string; models: string[] | null }> }

describe('AI models per store', () => {
  it('a Super Admin chooses a store\'s models; the server reads only that store\'s; empty means all models again', () =>
    inTx(async (db) => {
      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'staff@platform.example', null)
      const view = await value<View>(db, `select public.platform_ai_models($1, $2::text[], 'Pays for Haiku only')`,
        [MERCHANT_1, ['ANTHROPIC:claude-haiku-5-5', ' ANTHROPIC:claude-haiku-5-5 ', 'GEMINI:gemini-3.5-flash-lite']])
      // Each once, in the order chosen (the store may not be in the list yet: it has no AI history).
      const row = view.stores.find((s) => s.id === MERCHANT_1)
      if (row) expect(row.models).toEqual(['ANTHROPIC:claude-haiku-5-5', 'GEMINI:gemini-3.5-flash-lite'])

      await asService(db, MERCHANT_1)
      expect(await value(db, `select public.ai_store_models()`)).toEqual(['ANTHROPIC:claude-haiku-5-5', 'GEMINI:gemini-3.5-flash-lite'])
      // Another store keeps all models.
      await asSystem(db, null)
      const other = await value<string>(db, `insert into public.merchants (name) values ('Other shop') returning id`)
      await asService(db, other)
      expect(await value(db, `select public.ai_store_models()`)).toBeNull()

      await asUser(db, admin, 'staff@platform.example', null)
      await db.query(`select public.platform_ai_models($1, '{}'::text[])`, [MERCHANT_1])
      await asService(db, MERCHANT_1)
      expect(await value(db, `select public.ai_store_models()`)).toBeNull()
    }))

  it('only a Super Admin may choose; a store and a billing employee cannot; nonsense is refused', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await expectError(db, `select public.platform_ai_models($1, $2::text[])`, [MERCHANT_1, ['ANTHROPIC:claude-opus-5-5']], /PERMISSION|permission|not allowed/i)
      await expectError(db, `select public.ai_store_models()`, [], /permission|denied|system/i)
      const billing = await createPlatformStaff(db, 'BILLING_MANAGER')
      await asUser(db, billing, 'billing@platform.example', null)
      await expectError(db, `select public.platform_ai_models($1, $2::text[])`, [MERCHANT_1, ['ANTHROPIC:claude-opus-5-5']], /only a Super Admin/)
      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'staff@platform.example', null)
      await expectError(db, `select public.platform_ai_models($1, $2::text[])`, [MERCHANT_1, ['claude; drop table']], /not a model/)
      await expectError(db, `select public.platform_ai_models($1, $2::text[])`, [MERCHANT_1, ['MYSTERY:model-1']], /not a model/)
      // The change is in the audit log.
      await db.query(`select public.platform_ai_models($1, $2::text[], 'test')`, [MERCHANT_1, ['ANTHROPIC:claude-opus-5-5']])
      await asSystem(db, null)
      expect(await value(db, `select count(*)::int from public.platform_audit_logs where action = 'ai.store_models' and merchant_id = $1`, [MERCHANT_1])).toBe(1)
    }))
})
