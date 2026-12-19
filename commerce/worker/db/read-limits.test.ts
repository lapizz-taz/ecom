// Security audit run 7, group H: one request cannot make the shared Cloudflare database build a huge
// response (#6), a live-update filter is one plain condition (#51), and an upsert's conflict columns
// must be a unique rule (#29).
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { validFilter } from './realtime.ts'
import { parseSelect } from './rest/parse.ts'
import { handleRest } from './rest/index.ts'
import { MAX_ROWS } from './rest/select.ts'
import { asUser, createStaff, freshDatabase, MERCHANT_1 } from './testing.ts'
import { conflictTarget, mustTable } from './writer.ts'

describe('read limits on the Cloudflare database', () => {
  it('refuses a select nested more than six levels deep', () => {
    expect(() => parseSelect('id,a(id,b(id,c(id)))')).not.toThrow()
    let deep = 'id'
    for (let i = 0; i < 8; i++) deep = `id,x${i}(${deep})`
    expect(() => parseSelect(deep)).toThrow(/nested too deeply/)
  })

  it('refuses !inner embeds nested deeper than the app uses, or too many of them (X-e4e0d13d6e)', () => {
    const sql = freshDatabase()
    const owner = asUser(sql, createStaff(sql, 'OWNER'))
    const get = (select: string) => handleRest(sql, owner, { method: 'GET', path: 'orders', search: `select=${select}`, headers: {}, body: null })
    expect(get('id,order_items!inner(id)').status).toBe(200)
    expect(get('id,order_items!inner(id,orders!inner(id))').status).toBe(200)
    const deep = get('id,order_items!inner(id,orders!inner(id,order_items!inner(id)))')
    expect(deep.status).toBe(400)
    expect(deep.body).toMatch(/nested too deeply/)
    const many = get('id,a:order_items!inner(id),b:order_items!inner(id),c:order_items!inner(id),d:order_items!inner(id),e:order_items!inner(id)')
    expect(many.status).toBe(400)
    expect(many.body).toMatch(/too many !inner/)
  })

  it('returns at most MAX_ROWS rows at the top level, whatever limit is asked', () => {
    const sql = freshDatabase()
    for (let i = 0; i < MAX_ROWS + 5; i++) {
      sql.run('INSERT INTO customers (id, merchant_id, full_name, phone) VALUES (?, ?, ?, ?)', [randomUUID(), MERCHANT_1, `Customer ${i}`, `017${String(i).padStart(8, '0')}`])
    }
    const owner = asUser(sql, createStaff(sql, 'OWNER'))
    for (const search of ['select=id', `select=id&limit=${MAX_ROWS * 5}`]) {
      const res = handleRest(sql, owner, { method: 'GET', path: 'customers', search, headers: {}, body: null })
      expect(res.status).toBe(200)
      expect(JSON.parse(res.body!).length).toBe(MAX_ROWS)
    }
  })
})

describe('live-update filters', () => {
  it('take one plain condition and nothing else', () => {
    expect(validFilter(undefined)).toBeNull()
    expect(validFilter('merchant_id=eq.4d1b')).toBe('merchant_id=eq.4d1b')
    expect(validFilter('status=in.(NEW,PAID)')).toBe('status=in.(NEW,PAID)')
    for (const bad of [
      'id=eq.1&select=*,orders(*,order_items(*))',
      'or=(id.eq.1,id.eq.2)',
      'id=eq.1&orders.limit=1000',
      'id=like.*',
      'status=in.(a,(b))',
      'id=eq.x(y)',
      42,
    ]) expect(validFilter(bad)).toBe(false)
  })
})

describe('upsert conflict columns', () => {
  it('must be the primary key or a unique rule', () => {
    const t = mustTable('customers')
    expect(conflictTarget(t, t.pk)).toBe(true)
    for (const u of t.unique) expect(conflictTarget(t, u)).toBe(true)
    expect(conflictTarget(t, ['phone'])).toBe(t.unique.some((u) => u.length === 1 && u[0] === 'phone'))
    expect(conflictTarget(t, ['full_name'])).toBe(false)
    expect(conflictTarget(t, [])).toBe(false)
  })

  it('an upsert on a column that is not unique is refused as Postgres refuses it', () => {
    const sql = freshDatabase()
    const owner = asUser(sql, createStaff(sql, 'OWNER'))
    const post = (onConflict: string) => handleRest(sql, owner, {
      method: 'POST', path: 'coupons', search: `on_conflict=${onConflict}`,
      headers: { prefer: 'resolution=ignore-duplicates' },
      body: JSON.stringify({ merchant_id: MERCHANT_1, code: 'EID10', discount_type: 'PERCENTAGE', discount_value: 10 }),
    })
    // A column that is not unique (here the discount) cannot be used to ask "does this value exist anywhere?".
    const res = post('discount_value')
    expect(res.status).toBe(400)
    expect(res.body).toMatch(/42P10/)
    // The real unique rule still works.
    const ok = post('merchant_id,code')
    expect(ok.status, ok.body ?? '').not.toBe(400)
  })
})
